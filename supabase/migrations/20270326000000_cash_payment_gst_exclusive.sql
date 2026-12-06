-- 20270326 · Cash payments at the cash price — GST exclusive (Tom, 3 Dec 2026:
-- when cash is recorded as a payment — the GST component is removed … the invoice
-- amount drops, but more importantly — it is recorded separately as a cash payments
-- folder — GST exclusive).
--
-- What is recorded, in ONE transaction (invoice_record_cash_payment):
--
--   1. The GST component of what the invoice still owes is taken off by a CREDIT
--      NOTE (credit_notes, reason cash_price, GST only: subtotal 0, gst = total).
--      The invoice subtotal / gst / total are NEVER rewritten — the trigger
--      that makes an issued invoice immutable stands, and the reduction is a
--      dated, attributable record of its own.
--   2. The cash is an ordinary payment (method cash) for the GST-exclusive
--      amount, through invoice_record_payment — still the one writer of payments.
--   3. The credit note is linked to that payment (credit_notes.payment_id), and a
--      `cash_price_adjustment` event is written.
--
-- Both figures are computed HERE, under the invoice row lock, from the invoice
-- and the Settings GST rate. The amount from the browser is only checked against the
-- server figure; a different figure is refused and nothing is written.
--
-- The cash price settles the WHOLE of what the invoice still owes (an invoice
-- part-paid by bank can be finished in cash; a part payment in cash is recorded
-- without the tick). So an invoice carrying a cash-price credit is always `paid`,
-- and no open invoice ever has one — which is why the card checkout, the chase
-- sweeps and the customer portal, which all read open invoices as total − paid,
-- need no change. Undo of that cash payment removes its credit note; Undo of an
-- earlier payment on the same invoice is refused until the cash one is undone.
--
-- The ledger (TypeScript twin: lib/invoicing/ledger.ts):
--   invoiced = Σ issued+ invoices − Σ CORRECTION credit notes. A cash-price credit
--              is not netted here: that amount was given up, and netting it would
--              put it back on the final invoice.
--   balance  = adjusted_contract − paid − Σ cash-price credit notes − written off
--
-- How cash sales are reported for GST is a matter for the accountant; this file
-- records exactly what was invoiced, what was taken off and what was received.
--
-- Depends on 20270325 (the `wo` term). Converges on a re-run. Ends with the
-- read-back and its ledger row.
set lock_timeout = '15s';

-- ---- 1. schema ---------------------------------------------------------------------------
alter table public.credit_notes add column if not exists payment_id uuid references public.payments (id) on delete restrict;
comment on column public.credit_notes.payment_id is
  '20270326: the cash payment a cash-price credit note (reason cash_price) was recorded with.';
-- One cash-price credit per payment; also the index for the FK.
create unique index if not exists credit_notes_payment_once on public.credit_notes (payment_id) where payment_id is not null;

-- Drop-first so a re-run converges (no DO block: the SQL editor splits on them).
alter table public.credit_notes drop constraint if exists credit_notes_amounts_nonneg;
alter table public.credit_notes add constraint credit_notes_amounts_nonneg
  check (subtotal_ex_cents >= 0 and gst_cents >= 0 and total_inc_cents >= 0);
alter table public.credit_notes drop constraint if exists credit_notes_cash_price_is_gst_only;
alter table public.credit_notes add constraint credit_notes_cash_price_is_gst_only
  check (reason <> 'cash_price' or (subtotal_ex_cents = 0 and total_inc_cents > 0));

-- ---- 2. invoice_record_payment: what an invoice owes is net of its credit notes ----------
-- Body copied from 20270155; the only change is `v_credit` in the balance and in
-- the paid test. With no credit note (every invoice before this file) it is 0 and
-- the function behaves exactly as before.
create or replace function public.invoice_record_payment(
  p_invoice_id uuid, p_method text, p_amount_cents integer,
  p_reference text default '', p_received_on date default null
) returns text language plpgsql security definer set search_path = public as $$
declare v public.invoices%rowtype; v_paid bigint; v_balance bigint; v_receipt text;
        v_new_status public.invoice_status; v_issue text; v_from_draft boolean := false;
        v_credit bigint;
begin
  if not public.is_staff() then return 'error:not_staff'; end if;
  if p_method not in ('bank_transfer', 'cash', 'other') then
    return 'error:stripe_via_webhook';
  end if;
  select * into v from public.invoices where id = p_invoice_id for update;
  if not found then return 'error:not_found'; end if;

  -- Paid before it was sent: issue it here, silently, then take the money.
  if v.status = 'draft' then
    v_issue := public.invoice_issue(p_invoice_id);
    if v_issue <> 'ok:issued' then return v_issue; end if;   -- e.g. error:nothing_to_invoice
    select * into v from public.invoices where id = p_invoice_id for update;
    v_from_draft := true;
  end if;

  if v.status not in ('issued', 'sent', 'viewed', 'partially_paid') then
    return 'error:not_payable';
  end if;

  select coalesce(sum(amount_cents), 0) into v_paid
    from public.payments where invoice_id = p_invoice_id and status = 'succeeded';
  select coalesce(sum(total_inc_cents), 0) into v_credit
    from public.credit_notes where invoice_id = p_invoice_id;
  v_balance := v.total_inc_cents - v_credit - v_paid;
  if p_amount_cents is null or p_amount_cents <= 0 then return 'error:bad_amount'; end if;
  if p_amount_cents > round(v_balance * 1.05) then return 'error:exceeds_balance'; end if;

  v_receipt := public.receipt_allocate_number();
  insert into public.payments (invoice_id, amount_cents, paid_on, method, status,
                               received_at, recorded_by, reference, receipt_number)
    values (p_invoice_id, p_amount_cents,
            coalesce(p_received_on, (now() at time zone 'Australia/Melbourne')::date),
            p_method, 'succeeded', now(), auth.uid(),
            coalesce(p_reference, ''), v_receipt);

  v_new_status := case when v_paid + p_amount_cents >= v.total_inc_cents - v_credit
                       then 'paid'::public.invoice_status
                       else 'partially_paid'::public.invoice_status end;
  if v.status is distinct from v_new_status then
    update public.invoices set status = v_new_status where id = p_invoice_id;
  end if;

  perform public.invoice_event(p_invoice_id, 'payment_received', 'staff',
    jsonb_build_object('method', p_method, 'amount_cents', p_amount_cents,
                       'receipt', v_receipt, 'reference', coalesce(p_reference, ''),
                       'overpaid', v_paid + p_amount_cents > v.total_inc_cents - v_credit,
                       'paid_before_send', v_from_draft));
  return 'ok:' || v_new_status::text;
end $$;

revoke execute on function public.invoice_record_payment(uuid, text, integer, text, date) from public, anon;
grant execute on function public.invoice_record_payment(uuid, text, integer, text, date) to authenticated;

-- ---- 3. the cash payment -----------------------------------------------------------------
-- p_remove_gst false = an ordinary cash payment, any amount up to the balance,
-- exactly as invoice_record_payment with method cash always was.
-- p_remove_gst true  = the cash price: GST off what is still owed, cash for the
-- rest, the invoice paid in full. A refusal AFTER a write raises, so a draft that
-- was issued on the way in is rolled back with everything else.
create or replace function public.invoice_record_cash_payment(
  p_invoice_id uuid, p_amount_cents integer,
  p_reference text default '', p_received_on date default null,
  p_remove_gst boolean default true
) returns text language plpgsql security definer set search_path = public as $$
declare v public.invoices%rowtype; v_paid bigint; v_credit bigint; v_balance bigint;
        v_rate numeric; v_gst integer; v_cash bigint; v_issue text; v_res text;
        v_cn uuid; v_payment uuid; v_issued_here boolean := false;
begin
  if not public.is_staff() then return 'error:not_staff'; end if;
  if not coalesce(p_remove_gst, false) then
    return public.invoice_record_payment(p_invoice_id, 'cash', p_amount_cents, p_reference, p_received_on);
  end if;

  select * into v from public.invoices where id = p_invoice_id for update;
  if not found then return 'error:not_found'; end if;
  if v.status = 'draft' then
    v_issue := public.invoice_issue(p_invoice_id);
    if v_issue <> 'ok:issued' then return v_issue; end if;
    select * into v from public.invoices where id = p_invoice_id for update;
    v_issued_here := true;
  end if;
  if v.status not in ('issued', 'sent', 'viewed', 'partially_paid') then
    return case when v.status = 'paid' then 'error:already_paid' else 'error:not_payable' end;
  end if;

  select coalesce(sum(amount_cents), 0) into v_paid
    from public.payments where invoice_id = p_invoice_id and status = 'succeeded';
  select coalesce(sum(total_inc_cents), 0) into v_credit
    from public.credit_notes where invoice_id = p_invoice_id;
  v_balance := v.total_inc_cents - v_credit - v_paid;

  v_rate := public.invoice_setting_num('{gstRatePct}', 10);
  v_gst := public.gst_from_inc_cents(greatest(v_balance, 0), v_rate);
  v_cash := v_balance - v_gst;

  -- Refusals. A draft issued above must not stay issued when nothing is recorded.
  if v_balance <= 0 or v_gst <= 0 or v_cash <= 0 or p_amount_cents is distinct from v_cash::integer then
    if v_issued_here then
      raise exception 'cash_price_refused: expected % cents, got %', v_cash, p_amount_cents;
    end if;
    return case when v_balance <= 0 then 'error:already_paid'
                when v_gst <= 0 or v_cash <= 0 then 'error:bad_amount'
                else 'error:cash_price_amount' end;
  end if;

  insert into public.credit_notes (invoice_id, reason, lines, subtotal_ex_cents, gst_cents, total_inc_cents, created_by)
    values (p_invoice_id, 'cash_price',
            jsonb_build_array(jsonb_build_object(
              'description', 'Cash price adjustment — GST taken off',
              'gst_cents', v_gst, 'balance_before_cents', v_balance, 'gst_rate_pct', v_rate)),
            0, v_gst, v_gst, auth.uid())
    returning id into v_cn;

  v_res := public.invoice_record_payment(p_invoice_id, 'cash', v_cash::integer, p_reference, p_received_on);
  if v_res <> 'ok:paid' then
    raise exception 'cash_price_refused: the payment was not recorded as paid in full (%)', v_res;
  end if;

  select id into v_payment from public.payments
   where invoice_id = p_invoice_id and method = 'cash' and status = 'succeeded'
     and recorded_by is not distinct from auth.uid()
   order by created_at desc, id desc limit 1;
  update public.credit_notes set payment_id = v_payment where id = v_cn;

  perform public.invoice_event(p_invoice_id, 'cash_price_adjustment', 'staff',
    jsonb_build_object('credit_note_id', v_cn, 'payment_id', v_payment,
                       'amount_cents', v_gst, 'cash_cents', v_cash,
                       'balance_before_cents', v_balance, 'gst_rate_pct', v_rate));
  return 'ok:' || v_payment::text;
end $$;

revoke execute on function public.invoice_record_cash_payment(uuid, integer, text, date, boolean) from public, anon;
grant execute on function public.invoice_record_cash_payment(uuid, integer, text, date, boolean) to authenticated;

-- ---- 4. undo takes the cash-price credit with it -----------------------------------------
-- Body copied from 20270256 §4. Changes: the refusal when another payment settled
-- the invoice at the cash price, the delete of the credit note of this payment, and
-- the paid test net of whatever credit notes remain.
create or replace function public.invoice_payment_undo(p_payment_id uuid, p_reason text default 'undo')
returns text language plpgsql security definer set search_path = public as $$
declare p public.payments%rowtype; v public.invoices%rowtype; v_paid bigint; v_to public.invoice_status;
        v_credit bigint; v_removed bigint;
begin
  if not public.is_staff() then return 'error:not_staff'; end if;
  select * into p from public.payments where id = p_payment_id for update;
  if not found then return 'error:not_found'; end if;
  if p.status <> 'succeeded' then return 'error:not_reversible'; end if;
  if p.method = 'stripe_card' then return 'error:stripe_refund_only'; end if;
  if p.receipt_sent_at is not null then return 'error:receipt_sent'; end if;
  if p.received_at < now() - interval '10 minutes' then return 'error:undo_expired'; end if;

  select * into v from public.invoices where id = p.invoice_id for update;
  -- The invoice was finished at the cash price by ANOTHER payment: undo that one first,
  -- or an open invoice would be left carrying a GST credit.
  if exists (select 1 from public.credit_notes c
              where c.invoice_id = v.id and c.reason = 'cash_price' and c.payment_id is distinct from p.id) then
    return 'error:cash_price_settled';
  end if;

  update public.payments
     set status = 'reversed', reversed_at = now(), reversed_by = auth.uid(),
         reversal_reason = coalesce(nullif(trim(p_reason), ''), 'undo')
   where id = p_payment_id;

  -- The cash-price credit of this payment goes with it; the event below keeps the figure.
  with gone as (
    delete from public.credit_notes c
     where c.payment_id = p.id and c.reason = 'cash_price'
     returning c.total_inc_cents
  )
  select coalesce(sum(total_inc_cents), 0) into v_removed from gone;

  select coalesce(sum(amount_cents), 0) into v_paid
    from public.payments where invoice_id = v.id and status = 'succeeded';
  select coalesce(sum(total_inc_cents), 0) into v_credit
    from public.credit_notes where invoice_id = v.id;
  v_to := case
    when v_paid >= v.total_inc_cents - v_credit then 'paid'::public.invoice_status
    when v_paid > 0 then 'partially_paid'::public.invoice_status
    when p.invoice_status_before in ('issued', 'sent', 'viewed') then p.invoice_status_before
    when exists (select 1 from public.invoice_events e where e.invoice_id = v.id and e.type = 'viewed') then 'viewed'::public.invoice_status
    when exists (select 1 from public.invoice_events e where e.invoice_id = v.id and e.type = 'sent') then 'sent'::public.invoice_status
    else 'issued'::public.invoice_status end;
  if v.status is distinct from v_to then
    update public.invoices set status = v_to where id = v.id;
  end if;

  perform public.invoice_event(v.id, 'payment_reversed', 'staff',
    jsonb_build_object('payment_id', p.id, 'amount_cents', p.amount_cents, 'method', p.method,
                       'receipt', p.receipt_number, 'reason', coalesce(nullif(trim(p_reason), ''), 'undo'),
                       'from_status', v.status, 'to_status', v_to,
                       'cash_price_credit_removed_cents', v_removed));
  return 'ok:' || v_to::text;
end $$;
revoke execute on function public.invoice_payment_undo(uuid, text) from public, anon;
grant execute on function public.invoice_payment_undo(uuid, text) to authenticated;

-- ---- 5. the ledger: cash-price credits come off the balance, not off invoiced ----------
-- Body copied from 20270325 §3; the changes are `cn` (corrections only), `cash`
-- and the balance. Same signature, same six columns.
create or replace function public.invoice_ledger(p_estimate_id uuid)
returns table (accepted_total_cents bigint, variations_cents bigint,
               adjusted_contract_cents bigint, invoiced_cents bigint,
               paid_cents bigint, balance_cents bigint)
language sql stable security definer set search_path = public as $$
  with est as (
    select coalesce(e.accepted_total_cents, e.total_cents, 0)::bigint as accepted
      from public.estimates e where e.id = p_estimate_id
  ),
  vars as (
    select coalesce(sum(case when v.credit then -v.price_cents else v.price_cents end), 0)::bigint as vars
      from public.wo_variations v
      join public.work_orders w on w.id = v.work_order_id
     where w.estimate_id = p_estimate_id
       and v.status in ('customer_approved', 'contractor_accepted')
       and v.price_cents is not null
  ),
  inv as (
    select coalesce(sum(i.total_inc_cents), 0)::bigint as invoiced
      from public.invoices i
     where i.estimate_id = p_estimate_id
       and i.status not in ('draft', 'void')
  ),
  -- Correction credit notes free their amount to be invoiced again.
  cn as (
    select coalesce(sum(c.total_inc_cents), 0)::bigint as credits
      from public.credit_notes c
      join public.invoices i on i.id = c.invoice_id
     where i.estimate_id = p_estimate_id and c.reason <> 'cash_price'
  ),
  -- 20270326: GST taken off for cash — given up, never billed again.
  cash as (
    select coalesce(sum(c.total_inc_cents), 0)::bigint as cash_credits
      from public.credit_notes c
      join public.invoices i on i.id = c.invoice_id
     where i.estimate_id = p_estimate_id and c.reason = 'cash_price'
  ),
  pay as (
    select coalesce(sum(p.amount_cents), 0)::bigint as paid
      from public.payments p
      join public.invoices i on i.id = p.invoice_id
     where i.estimate_id = p_estimate_id and p.status = 'succeeded'
  ),
  -- 20270325: what each written-off invoice still owed — given up, not owed.
  wo as (
    select coalesce(sum(greatest(
             i.total_inc_cents
             - coalesce((select sum(c.total_inc_cents) from public.credit_notes c where c.invoice_id = i.id), 0)
             - coalesce((select sum(p.amount_cents) from public.payments p
                          where p.invoice_id = i.id and p.status = 'succeeded'), 0), 0)), 0)::bigint as written_off
      from public.invoices i
     where i.estimate_id = p_estimate_id and i.status = 'written_off'
  )
  select est.accepted, vars.vars, est.accepted + vars.vars,
         inv.invoiced - cn.credits, pay.paid,
         est.accepted + vars.vars - pay.paid - cash.cash_credits - wo.written_off
    from est, vars, inv, cn, cash, pay, wo
$$;

revoke execute on function public.invoice_ledger(uuid) from public, anon, authenticated;

-- ---- 6. the customer invoice says what was taken off ------------------------------------
-- Body copied from 20261218; the only change is the `credit_cents` key, so the
-- sheet can show Cash price adjustment and a balance of $0.
create or replace function public.invoice_by_token(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v public.invoices%rowtype; v_led record; v_snap jsonb; v_prev text;
begin
  select * into v from public.invoices where token = p_token;
  if not found then return null; end if;
  -- Drafts exist only for STAFF eyes (Preview as customer during the final
  -- check, §7.3) — for anyone else an unissued invoice simply does not exist.
  if v.status = 'draft' and not public.is_staff() then return null; end if;

  select e.sent_snapshot into v_snap from public.estimates e where e.id = v.estimate_id;
  select * into v_led from public.invoice_ledger(v.estimate_id);

  select string_agg(i.number || ' ' || initcap(i.kind::text), ', ' order by i.issued_on)
    into v_prev
    from public.invoices i
   where i.estimate_id = v.estimate_id and i.id <> v.id
     and i.status not in ('draft', 'void') and i.number is not null;

  return jsonb_build_object(
    'number', v.number,
    'kind', v.kind::text,
    'status', v.status::text,
    'issued_on', v.issued_on,
    'due_on', v.due_on,
    'subtotal_ex_cents', v.subtotal_ex_cents,
    'gst_cents', v.gst_cents,
    'total_inc_cents', v.total_inc_cents,
    'has_pdf', v.pdf_path is not null,
    'billed_to', (select coalesce(e.accepted_name, '') from public.estimates e where e.id = v.estimate_id),
    'job_address', coalesce(v_snap->>'jobAddress', ''),
    'job_title', coalesce(v_snap->>'jobTitle', ''),
    'lines', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'description', l.description,
               'amount_ex_cents', l.amount_ex_cents,
               'source', l.source,
               'qty', l.qty,
               'approved_on', (select vv.customer_responded_at::date
                                 from public.wo_variations vv
                                where l.source = 'variation' and vv.id::text = l.source_ref)
             ) order by l.sort), '[]'::jsonb)
        from public.invoice_lines l where l.invoice_id = v.id
    ),
    'payments', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'amount_cents', p.amount_cents,
               'surcharge_cents', p.surcharge_cents,
               'method', p.method,
               'paid_on', p.paid_on,
               'receipt_number', p.receipt_number
             ) order by p.created_at), '[]'::jsonb)
        from public.payments p where p.invoice_id = v.id and p.status = 'succeeded'
    ),
    'paid_cents', (
      select coalesce(sum(p.amount_cents), 0)
        from public.payments p where p.invoice_id = v.id and p.status = 'succeeded'
    ),
    -- 20270326: credit notes on this invoice (the cash price adjustment). The
    -- amount only — no reason text, no internal note.
    'credit_cents', (
      select coalesce(sum(c.total_inc_cents), 0)
        from public.credit_notes c where c.invoice_id = v.id
    ),
    -- Deposit/progress carry the same ledger context as the final so the
    -- customer document can say what remains payable (Tom, 1 Sep).
    'adjusted_contract_cents', case when v.kind in ('final', 'deposit', 'progress') then v_led.adjusted_contract_cents end,
    -- Once this invoice is issued it is itself inside ledger.invoiced — back it out.
    'previously_invoiced_cents', case when v.kind in ('final', 'deposit', 'progress')
                                      then greatest(v_led.invoiced_cents - v.total_inc_cents, 0) end,
    'previous_numbers', case when v.kind in ('final', 'deposit', 'progress') then coalesce(v_prev, '') end,
    'entity', (select value from public.settings where key = 'invoicing_entity'),
    'bank', (select value from public.settings where key = 'invoicing_bank')
  );
end $$;

revoke execute on function public.invoice_by_token(text) from public;
grant execute on function public.invoice_by_token(text) to anon, authenticated;

-- ---- read-back: compare every value to its _expect_ ---------------------------------------
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'credit_notes' and column_name = 'payment_id') as payment_id_column, true as _expect_payment_id_column,
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'credit_notes_payment_once') as payment_once_index, true as _expect_payment_once_index,
  (select count(*) from pg_constraint where conname in ('credit_notes_amounts_nonneg', 'credit_notes_cash_price_is_gst_only'))::int as credit_checks, 2 as _expect_credit_checks,
  (select relrowsecurity from pg_class where oid = 'public.credit_notes'::regclass) as credit_notes_rls, true as _expect_credit_notes_rls,
  has_table_privilege('authenticated', 'public.credit_notes', 'insert') as credit_notes_client_insert, false as _expect_credit_notes_client_insert,
  (select count(*) from pg_proc where proname = 'invoice_record_payment')::int as record_payment_fns, 1 as _expect_record_payment_fns,
  (select position('v.total_inc_cents - v_credit - v_paid' in prosrc) > 0 from pg_proc where proname = 'invoice_record_payment') as payment_nets_credit, true as _expect_payment_nets_credit,
  (select position('public.invoice_issue(p_invoice_id)' in prosrc) > 0 from pg_proc where proname = 'invoice_record_payment') as payment_still_issues_drafts, true as _expect_payment_still_issues_drafts,
  has_function_privilege('authenticated', 'public.invoice_record_payment(uuid, text, integer, text, date)', 'execute') as record_payment_auth, true as _expect_record_payment_auth,
  (select count(*) from pg_proc where proname = 'invoice_record_cash_payment')::int as cash_fns, 1 as _expect_cash_fns,
  has_function_privilege('authenticated', 'public.invoice_record_cash_payment(uuid, integer, text, date, boolean)', 'execute') as cash_auth, true as _expect_cash_auth,
  has_function_privilege('anon', 'public.invoice_record_cash_payment(uuid, integer, text, date, boolean)', 'execute') as cash_anon, false as _expect_cash_anon,
  (select position('cash_price_settled' in prosrc) > 0 from pg_proc where proname = 'invoice_payment_undo') as undo_knows_cash_price, true as _expect_undo_knows_cash_price,
  has_function_privilege('authenticated', 'public.invoice_payment_undo(uuid, text)', 'execute') as undo_auth, true as _expect_undo_auth,
  (select position('cash.cash_credits' in prosrc) > 0 and position('wo.written_off' in prosrc) > 0 from pg_proc where proname = 'invoice_ledger') as ledger_nets_both, true as _expect_ledger_nets_both,
  has_function_privilege('authenticated', 'public.invoice_ledger(uuid)', 'execute') as ledger_auth, false as _expect_ledger_auth,
  (select position('credit_cents' in prosrc) > 0 from pg_proc where proname = 'invoice_by_token') as token_has_credit, true as _expect_token_has_credit,
  has_function_privilege('anon', 'public.invoice_by_token(text)', 'execute') as token_anon, true as _expect_token_anon,
  exists (select 1 from public._prod_migrations where name = '20270325000000_invoice_write_off_balance.sql') as write_off_migration_first, true as _expect_write_off_migration_first;

insert into public._prod_migrations(name) values ('20270326000000_cash_payment_gst_exclusive.sql') on conflict (name) do nothing;

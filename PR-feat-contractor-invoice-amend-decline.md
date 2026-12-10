## What this does
1. **Contractor portal:** a contractor can **Amend** or **Cancel** an invoice they have sent, until the office approves it.
2. **Payments → Contractors:** the office can **Decline** a sent invoice, or **Cancel invoice** on one already approved (not paid), with a reason note. The contractor reads the reason in the portal and gets it by text, fixes the invoice and sends it again under the same number.

## How
All four are one move: the invoice steps **back to draft**, which already counts as not invoiced everywhere, so no money figure or reader changed and there is no new status.
- One writer: `contractor_invoice_return(id, action, reason)`. The guard admits `submitted → draft` / `approved → draft` only under `app.ci_return`. Paid never moves; a bonus invoice is refused; an office return needs a reason. The reason is on the row, never in `wo_events`.
- A payment claim is amended by replacement (`contractor_invoice_request(…, p_replace_id)`): bounded with the old one left out, same number. The sign-off invoice comes back as the draft and is resubmitted under its own number.
- A sent-back invoice sits under **With the contractor** with the reason; a returned RCTI draft no longer waits under To approve.
- New automation (Settings → Automations): **Invoice sent back to the painter** (text, on by default).

## ⚠️ Order: paste the SQL BEFORE merging
The Payments page reads the four new columns. Merge only once `20270329000000_contractor_invoice_return.sql` is in `public._prod_migrations`. The migration is backward compatible with the code on main (the claim RPC keeps its named arguments), so pasting first is safe.

## Proof
- `e2e/contractor-invoice-return.spec.ts` 7/7, with `e2e/contractor-invoicing.spec.ts` and `e2e/payments-contractors.spec.ts`: **23 passed** on the test project (migration applied there).
- Unit: full suite green; `npx eslint --max-warnings 4 .` clean; `tsc` clean; `help:index --check` current.
- Not run: the full e2e suite and the customer-journey suite (CI will).

## Manual test script
1. As a contractor: Invoicing → **+ New invoice**, send a $ amount claim. Open it → **Amend invoice**, change the amount, **Send amended invoice**. Same CI number, new amount.
2. As the office: Payments → Contractors → that row under To approve → **Decline**, write a reason, **Decline invoice**. Row moves to With the contractor with the reason. The contractor gets a text.
3. As the contractor: Invoicing shows **Sent back by the office** with the reason. Open it, fix, send again. Back under To approve, same number.
4. Office: **Approve**, then **Cancel invoice** with a reason. Contractor: open it → **Cancel invoice** → **Yes, cancel it**. It is gone and the job's amount is free to invoice again.
5. A paid invoice shows neither button on either side.

## SQL for production (`supabase/migrations/20270329000000_contractor_invoice_return.sql`)
Read the last result row: every value must equal its `_expect_` neighbour.

```sql
-- =============================================================================
-- 20270329 · Contractor invoices: amend, cancel, decline (Tom, 11 Dec 2026).
--
--   1. A contractor can AMEND or CANCEL an invoice they have sent, until the
--      office approves it.
--   2. The office can DECLINE a sent invoice, or CANCEL an approved one, with a
--      reason note the contractor reads before sending it again.
--
-- All four are the same move: the invoice steps BACK TO DRAFT. A draft already
-- counts as not invoiced everywhere (contractor_invoice_invoiced_cents and
-- every screen leave drafts out), so nothing that adds up money changes
-- and no new status is needed. What is new:
--
--   · four columns that say who sent it back, how, when and why;
--   · contractor_invoice_return(id, action, reason) — the ONE writer of that
--     step. The guard admits submitted → draft and approved → draft only while
--     app.ci_return is on, which that function (and the amend path of
--     contractor_invoice_request) sets transaction-locally. Paid never moves.
--     A bonus invoice is refused: painter_bonuses has one writer.
--   · contractor_invoice_request gains p_replace_id: an amended payment claim
--     replaces the one it amends — same number, new figures — in one
--     transaction. Every check runs BEFORE the old row is touched, because a
--     refusal here is a returned string, not a rollback.
--
-- The invoice keeps its number through every round. The reason is on the row,
-- never in wo_events: a customer can read the events on their own job.
--
-- ADDITIVE: four nullable/defaulted columns, one new function, the guard
-- (20270262 body + the step-backs + one refusal), contractor_invoice_request
-- (20270218 body + the replace block). Converges on a re-run.
-- =============================================================================
set lock_timeout = '15s';

-- ---- 1. who sent it back, how, when, why ------------------------------------
alter table public.contractor_invoices
  add column if not exists returned_at   timestamptz,
  add column if not exists returned_by   text,
  add column if not exists return_action text,
  add column if not exists return_reason text not null default '';

-- Drop-first so a re-run converges (no DO block: the SQL editor splits them badly).
alter table public.contractor_invoices drop constraint if exists contractor_invoices_returned_by_chk;
alter table public.contractor_invoices
  add constraint contractor_invoices_returned_by_chk
  check (returned_by is null or returned_by in ('contractor', 'office'));
alter table public.contractor_invoices drop constraint if exists contractor_invoices_return_action_chk;
alter table public.contractor_invoices
  add constraint contractor_invoices_return_action_chk
  check (return_action is null or return_action in ('amend', 'cancel', 'decline'));
alter table public.contractor_invoices drop constraint if exists contractor_invoices_return_reason_len_chk;
alter table public.contractor_invoices
  add constraint contractor_invoices_return_reason_len_chk
  check (char_length(return_reason) <= 500);

comment on column public.contractor_invoices.return_reason is
  '20270329: the office''s note when it declined or cancelled this invoice. Written only by contractor_invoice_return; read by the contractor (RLS: own rows) and staff. Never copied into wo_events.';

-- ---- 2. the guard: the 20270262 body, plus the step back to draft ------------
create or replace function public.contractor_invoice_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.is_demo then return old; end if;   -- 20270262: rows on the practice job are not money
    if old.status <> 'draft' and current_user <> 'service_role' then
      raise exception 'only draft contractor invoices can be deleted';
    end if;
    return old;
  end if;

  if current_user = 'service_role' then return new; end if;

  if new.status is distinct from old.status then
    if not ( (old.status = 'draft'     and new.status = 'submitted')
          or (old.status = 'submitted' and new.status = 'approved')
          or (old.status = 'approved'  and new.status = 'paid')
          -- ⚑9 RCTI: the platform issues on behalf of the contractor.
          or (old.status = 'draft'     and new.status = 'approved' and old.rcti)
          -- 20270258: Undo of a one-press Approve / Paid, and only from the Undo functions.
          or (old.status = 'approved'  and new.status = 'submitted' and coalesce(current_setting('app.ci_undo', true), '') = 'on')
          or (old.status = 'paid'      and new.status = 'approved'  and coalesce(current_setting('app.ci_undo', true), '') = 'on')
          -- 20270329: amend / cancel / decline, and only from contractor_invoice_return (or the amend path of _request).
          or (old.status = 'submitted' and new.status = 'draft' and coalesce(current_setting('app.ci_return', true), '') = 'on')
          or (old.status = 'approved'  and new.status = 'draft' and coalesce(current_setting('app.ci_return', true), '') = 'on') ) then
      raise exception 'contractor invoice cannot move % -> %', old.status, new.status;
    end if;
    -- 20270329: a payment claim that came back is REPLACED (contractor_invoice_request
    -- with p_replace_id), never re-submitted in place — submit and the RCTI approve
    -- would both recompute it as the whole remainder of the job.
    if old.status = 'draft' and old.auto_draft_source = 'claim' then
      raise exception 'a returned payment claim is replaced, not resubmitted';
    end if;
  end if;

  -- Frozen once it stops being a draft (the transition row itself may write
  -- the submit-time recompute, which is why the check is on OLD status).
  if old.status <> 'draft' and (
       new.offer_cents           is distinct from old.offer_cents
    or new.variation_delta_cents is distinct from old.variation_delta_cents
    or new.deduction_lines       is distinct from old.deduction_lines
    or new.subtotal_ex_cents     is distinct from old.subtotal_ex_cents
    or new.gst_cents             is distinct from old.gst_cents
    or new.total_inc_cents       is distinct from old.total_inc_cents
    or new.claimed_ex_cents      is distinct from old.claimed_ex_cents
    or new.number                is distinct from old.number
    or new.entity_snapshot       is distinct from old.entity_snapshot ) then
    raise exception 'a submitted contractor invoice is immutable';
  end if;

  return new;
end $$;

-- ---- 3. the one step back ---------------------------------------------------
-- Internal: takes a submitted / approved row back to draft and lets go of what
-- it was carrying. Called by contractor_invoice_return and by the amend path of
-- contractor_invoice_request — both have already decided the caller may.
create or replace function public.contractor_invoice_step_back(
  p_id uuid, p_by text, p_action text, p_reason text
) returns void language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.ci_return', 'on', true);
  update public.contractor_invoices
     set status = 'draft',
         submitted_at = null, approved_at = null, approved_by = null,
         -- The document is re-rendered when it is sent again.
         invoice_pdf_path = null,
         returned_at = now(), returned_by = p_by, return_action = p_action,
         return_reason = left(trim(coalesce(p_reason, '')), 500)
   where id = p_id;
  perform set_config('app.ci_return', 'off', true);
  -- Approved expenses it was reimbursing ride on the next invoice instead.
  update public.contractor_expenses set invoice_id = null
   where invoice_id = p_id and status = 'approved';
end $$;
revoke execute on function public.contractor_invoice_step_back(uuid, text, text, text) from public, anon, authenticated;

-- p_action:
--   amend    the contractor takes back an invoice they sent (submitted only)
--   cancel   the contractor: a sent invoice (submitted), or a claim already back
--            with them (draft) — a payment claim is removed, the sign-off
--            invoice goes back to the draft the platform made;
--            the office: a sent or approved invoice, reason required
--   decline  the office: a sent invoice, reason required
-- Answers ok:draft (it is back with the contractor) or ok:removed.
create or replace function public.contractor_invoice_return(
  p_id uuid, p_action text, p_reason text default ''
) returns text language plpgsql security definer set search_path = public as $$
declare v public.contractor_invoices%rowtype; v_cid uuid; v_staff boolean;
        v_reason text := trim(coalesce(p_reason, '')); v_by text;
begin
  if p_action is null or p_action not in ('amend', 'cancel', 'decline') then return 'error:bad_action'; end if;

  select * into v from public.contractor_invoices where id = p_id for update;
  if not found then return 'error:not_found'; end if;

  v_staff := public.is_staff();
  v_cid := public.current_contractor_id();

  if p_action = 'decline' then
    if not v_staff then return 'error:not_staff'; end if;
    v_by := 'office';
  elsif p_action = 'amend' then
    if v_cid is null or v.contractor_id is distinct from v_cid then return 'error:not_yours'; end if;
    v_by := 'contractor';
  elsif v_staff then
    v_by := 'office';
  elsif v_cid is not null and v.contractor_id = v_cid then
    v_by := 'contractor';
  else
    return 'error:not_yours';
  end if;

  if v.status = 'paid' then return 'error:already_paid'; end if;
  -- A bonus invoice is moved by painter_bonuses only (one evaluator, one writer).
  if v.auto_draft_source = 'bonus' then return 'error:bonus'; end if;

  if v_by = 'office' then
    if char_length(v_reason) < 3 then return 'error:reason_required'; end if;
    if p_action = 'decline' and v.status <> 'submitted' then return 'error:not_submitted'; end if;
    if v.status not in ('submitted', 'approved') then return 'error:not_submitted'; end if;
  else
    if v.status = 'approved' then return 'error:already_approved'; end if;
    if v.status = 'draft' then
      -- Only a claim that is already back with them can be cancelled from draft.
      if not (p_action = 'cancel' and v.auto_draft_source = 'claim') then return 'error:not_submitted'; end if;
    end if;
    v_reason := '';   -- the note belongs to the office; a change the contractor makes carries none
  end if;

  if v.status <> 'draft' then
    perform public.contractor_invoice_step_back(p_id, v_by, p_action, v_reason);
  end if;

  -- No reason and no amounts in the event: the customer can read the events on their own job.
  insert into public.wo_events (work_order_id, type, actor, actor_kind, meta)
    values (v.work_order_id, 'contractor_invoice_returned', auth.uid(),
            case when v_by = 'office' then 'staff' else 'contractor' end,
            jsonb_build_object('contractor_invoice_id', p_id, 'action', p_action, 'by', v_by,
                               'was', v.status::text, 'number', v.number));

  -- The contractor cancelling their own payment claim removes it; what it
  -- claimed is simply uninvoiced again. The sign-off invoice stays as the draft.
  if v_by = 'contractor' and p_action = 'cancel' and v.auto_draft_source = 'claim' then
    delete from public.contractor_invoices where id = p_id;
    return 'ok:removed';
  end if;

  return 'ok:draft';
end $$;
revoke execute on function public.contractor_invoice_return(uuid, text, text) from public, anon;
grant execute on function public.contractor_invoice_return(uuid, text, text) to authenticated;

-- ---- 4. a payment claim, or the amendment of one (20270218 body) -------------
-- ONE change: p_replace_id. The claim it names — one of their own, on the
-- same job, sent (submitted) or already back with them (draft) — is replaced by
-- this one under the same number. Its figure is left out of already-invoiced
-- for the bound, and it is only removed once every check has passed.
drop function if exists public.contractor_invoice_request(uuid, text, numeric, jsonb, date);
create or replace function public.contractor_invoice_request(
  p_work_order_id uuid, p_mode text, p_value numeric,
  p_lines jsonb default null, p_invoice_date date default null,
  p_replace_id uuid default null
) returns text language plpgsql security definer set search_path = public as $$
declare v_wo public.work_orders%rowtype; v_c public.contractors%rowtype; v_cid uuid;
        v_a record; v_prev integer; v_remaining integer; v_amount integer;
        v_gst integer; v_terms integer; v_id uuid; v_reimb record;
        v_line jsonb; v_sum bigint := 0; v_n integer := 0; v_today date;
        v_old public.contractor_invoices%rowtype; v_number text;
begin
  select * into v_wo from public.work_orders where id = p_work_order_id;
  if not found then return 'error:not_found'; end if;
  v_cid := public.current_contractor_id();
  if v_cid is null or v_wo.contractor_id is distinct from v_cid then return 'error:not_yours'; end if;
  select * into v_c from public.contractors where id = v_cid;

  -- 20270329: the claim this one amends.
  if p_replace_id is not null then
    select * into v_old from public.contractor_invoices where id = p_replace_id for update;
    if not found then return 'error:not_found'; end if;
    if v_old.contractor_id is distinct from v_cid or v_old.work_order_id is distinct from p_work_order_id
       or v_old.auto_draft_source <> 'claim' then
      return 'error:not_yours';
    end if;
    if v_old.status not in ('draft', 'submitted') then return 'error:already_' || v_old.status::text; end if;
  end if;

  if coalesce(trim(v_c.company_name), '') = '' then return 'error:profile_incomplete:company_name'; end if;
  if coalesce(trim(v_c.address), '') = '' then return 'error:profile_incomplete:address'; end if;
  if length(regexp_replace(coalesce(v_c.abn, ''), '\D', '', 'g')) <> 11 then
    return 'error:profile_incomplete:abn';
  end if;
  if coalesce(trim(v_c.bank_bsb), '') = '' or coalesce(trim(v_c.bank_account_last4), '') = '' then
    return 'error:profile_incomplete:bank';
  end if;

  if exists (select 1 from public.wo_variations v
              where v.work_order_id = p_work_order_id
                and v.credit and v.needs_manual_deduction and v.deduction_cents is null
                and v.status in ('customer_approved', 'contractor_accepted')) then
    return 'error:deduction_pending';
  end if;

  select * into v_a from public.contractor_invoice_amounts(p_work_order_id);
  v_prev := public.contractor_invoice_invoiced_cents(p_work_order_id)
            -- the sent claim being amended is about to stop counting
            - case when p_replace_id is not null and v_old.status = 'submitted' then v_old.claimed_ex_cents else 0 end;
  v_remaining := v_a.total_inc_cents - v_prev;     -- ex GST, like the offer
  if v_remaining <= 0 then return 'error:nothing_remaining'; end if;

  if p_mode = 'percent' then
    if p_value is null or p_value <= 0 or p_value > 100 then return 'error:bad_percent'; end if;
    v_amount := least(round(v_a.total_inc_cents * p_value / 100.0)::integer, v_remaining);
  elsif p_mode = 'fixed' then
    if p_value is null or p_value <= 0 then return 'error:bad_amount'; end if;
    v_amount := round(p_value * 100)::integer;  -- ex-GST dollars in, cents stored
    if v_amount > v_remaining then return 'error:exceeds_remaining'; end if;
  else
    return 'error:bad_mode';
  end if;
  if v_amount <= 0 then return 'error:bad_amount'; end if;

  if p_lines is not null then
    if jsonb_typeof(p_lines) <> 'array' then return 'error:bad_lines'; end if;
    for v_line in select * from jsonb_array_elements(p_lines) loop
      v_n := v_n + 1;
      if v_n > 12 then return 'error:bad_lines'; end if;
      if coalesce(trim(v_line ->> 'label'), '') = '' or length(v_line ->> 'label') > 200 then
        return 'error:bad_lines';
      end if;
      if (v_line ->> 'cents') !~ '^[0-9]+$' or (v_line ->> 'cents')::bigint <= 0 then
        return 'error:bad_lines';
      end if;
      v_sum := v_sum + (v_line ->> 'cents')::bigint;
    end loop;
    if v_n = 0 then return 'error:bad_lines'; end if;
    if v_sum <> v_amount then return 'error:lines_mismatch'; end if;
  end if;

  v_today := (now() at time zone 'Australia/Melbourne')::date;
  if p_invoice_date is not null and abs(p_invoice_date - v_today) > 31 then
    return 'error:bad_date';
  end if;

  -- GST on top when registered; the net amount only when not.
  v_gst := case when v_c.gst_registered
                then public.gst_on_ex_cents(v_amount::bigint,
                       public.invoice_setting_num('{gstRatePct}', 10))::integer
                else 0 end;
  v_terms := coalesce(public.invoice_setting_num('{contractorTermsDays}', 7)::integer, 7);

  -- 20270329: every check has passed — the amended claim goes now. It steps
  -- back first (which lets go of its expenses, so the sweep below finds them),
  -- then is removed; its number is carried onto the replacement.
  if p_replace_id is not null then
    v_number := v_old.number;
    if v_old.status = 'submitted' then
      perform public.contractor_invoice_step_back(p_replace_id, 'contractor', 'amend', '');
    end if;
    delete from public.contractor_invoices where id = p_replace_id;
  end if;

  -- Approved expenses ride along as at-cost reimbursement lines (6c) —
  -- folded into the insert itself: the guard freezes money fields once born.
  select * into v_reimb from public.contractor_expense_sweep(p_work_order_id, v_cid);

  insert into public.contractor_invoices
      (work_order_id, contractor_id, auto_draft_source,
       offer_cents, variation_delta_cents, deduction_lines,
       previously_invoiced_cents, claim_pct,
       claimed_ex_cents, subtotal_ex_cents, gst_cents, total_inc_cents,
       reimbursement_lines, reimbursement_cents,
       status, submitted_at, number, due_on, rcti,
       gst_registered_at_submit, entity_snapshot,
       lines, invoice_date)
    values
      (p_work_order_id, v_cid, 'claim',
       0, 0, '[]'::jsonb,
       v_prev, case when p_mode = 'percent' then p_value end,
       v_amount,
       v_amount + (v_reimb.r_cents - v_reimb.r_gst),
       v_gst + v_reimb.r_gst,
       v_amount + v_gst + v_reimb.r_cents,
       v_reimb.r_lines, v_reimb.r_cents,
       'submitted', now(), coalesce(v_number, public.ci_allocate_number()),
       coalesce(p_invoice_date, v_today) + v_terms,
       v_c.rcti_agreement_signed_at is not null,
       v_c.gst_registered,
       jsonb_build_object(
         'company_name', v_c.company_name, 'abn', v_c.abn, 'address', v_c.address,
         'bank_bsb', v_c.bank_bsb, 'bank_last4', v_c.bank_account_last4),
       coalesce(p_lines, '[]'::jsonb), coalesce(p_invoice_date, v_today))
    returning id into v_id;

  update public.contractor_expenses set invoice_id = v_id
   where id = any(v_reimb.r_ids);

  insert into public.wo_events (work_order_id, type, actor, actor_kind, meta)
    values (p_work_order_id, 'contractor_invoice_submitted', auth.uid(), 'contractor',
            jsonb_build_object('contractor_invoice_id', v_id, 'claim', true,
                               'lines', v_n, 'invoice_date', coalesce(p_invoice_date, v_today),
                               'amended', p_replace_id is not null));

  return 'ok:' || v_id::text;
end $$;
revoke execute on function public.contractor_invoice_request(uuid, text, numeric, jsonb, date, uuid) from public, anon;
grant execute on function public.contractor_invoice_request(uuid, text, numeric, jsonb, date, uuid) to authenticated;

-- ---- read-back (compare each value with its _expect_ before calling it live) --
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'contractor_invoices'
      and column_name in ('returned_at', 'returned_by', 'return_action', 'return_reason'))::int as return_columns, 4 as _expect_return_columns,
  (select count(*) from pg_constraint where conname in ('contractor_invoices_returned_by_chk', 'contractor_invoices_return_action_chk', 'contractor_invoices_return_reason_len_chk'))::int as return_checks, 3 as _expect_return_checks,
  (select position('app.ci_return' in prosrc) > 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'contractor_invoice_guard') as guard_return_branch, true as _expect_guard_return_branch,
  (select position('app.ci_undo' in prosrc) > 0 and position('immutable' in prosrc) > 0 and position('old.is_demo' in prosrc) > 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'contractor_invoice_guard') as guard_keeps_undo_freeze_demo, true as _expect_guard_keeps_undo_freeze_demo,
  (select tgenabled from pg_trigger where tgname = 'contractor_invoices_guard') as guard_enabled, 'O' as _expect_guard_enabled,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'contractor_invoice_request')::int as request_overloads, 1 as _expect_request_overloads,
  has_function_privilege('authenticated', 'public.contractor_invoice_request(uuid, text, numeric, jsonb, date, uuid)', 'execute') as request_auth, true as _expect_request_auth,
  has_function_privilege('anon', 'public.contractor_invoice_request(uuid, text, numeric, jsonb, date, uuid)', 'execute') as request_anon, false as _expect_request_anon,
  has_function_privilege('authenticated', 'public.contractor_invoice_return(uuid, text, text)', 'execute') as return_auth, true as _expect_return_auth,
  has_function_privilege('anon', 'public.contractor_invoice_return(uuid, text, text)', 'execute') as return_anon, false as _expect_return_anon,
  has_function_privilege('authenticated', 'public.contractor_invoice_step_back(uuid, text, text, text)', 'execute') as step_back_auth, false as _expect_step_back_auth;

insert into public._prod_migrations(name) values ('20270329000000_contractor_invoice_return.sql') on conflict (name) do nothing;
```

🤖 Generated with [Claude Code](https://claude.com/claude-code)

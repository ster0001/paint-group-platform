-- 20270325 · Write off the unpaid balance of one invoice (Tom, 3 Dec 2026:
-- Update so we can write off payments).
--
-- Ruling: a write-off gives up the UNPAID BALANCE of one invoice, with a reason.
-- Money already received on it stays paid; the remainder is neither owed nor
-- still to invoice; the job can reach paid in full; the amount shows on the job
-- as Written off and comes off the profit of the job (lib/invoicing/jobProfit.ts).
--
-- What was already here (20261112 §9): `invoice_write_off(invoice, reason)` moves an
-- open invoice (issued / sent / viewed / partially_paid — the matrix already allows
-- all four) to `written_off` and stores the reason. Two things were missing:
--
--   1. Nobody could call it. 20270201 revoked it from `authenticated` as an
--      internal helper because no screen used it. It is granted again below.
--   2. The ledger did not know. `balance = adjusted − paid`, so a written-off
--      unpaid part of that invoice still read as owing on the job for ever.
--
-- The model (TypeScript twin: lib/invoicing/ledger.ts `writtenOffCents`):
--
--   written off (job) = Σ over written-off invoices of what each still owed
--                       = greatest(total − its credit notes − succeeded payments on it, 0)
--   balance           = adjusted_contract − paid − written off
--   invoiced          = unchanged: a written-off invoice still counts as invoiced
--                       (status not in draft/void), so the final never bills it again.
--
-- The figure is DERIVED from the invoice status and its payments on every read,
-- on both sides, so it cannot drift. `written_off_cents / _at / _by` are the
-- RECORD of the moment (what was given up, when, by whom) and are written only
-- by the RPC, under the invoice row lock.
--
-- No undo: `written_off` has no way out in invoice_transitions, on purpose.
--
-- Converges on a re-run. Ends with the read-back and its ledger row.
set lock_timeout = '15s';

-- ---- 1. the record of the moment ---------------------------------------------------------
alter table public.invoices add column if not exists written_off_cents integer;
alter table public.invoices add column if not exists written_off_at timestamptz;
alter table public.invoices add column if not exists written_off_by uuid references auth.users (id) on delete set null;
comment on column public.invoices.written_off_cents is
  '20270325: what the invoice still owed when it was written off (inc GST). A record; the ledger derives the live figure from status + payments.';

-- Drop-first so a re-run converges (no DO block: the SQL editor splits on them).
alter table public.invoices drop constraint if exists invoices_written_off_cents_nonneg;
alter table public.invoices add constraint invoices_written_off_cents_nonneg
  check (written_off_cents is null or written_off_cents >= 0);

create index if not exists invoices_written_off_by_idx on public.invoices (written_off_by) where written_off_by is not null;

-- Invoices written off before this file (the RPC existed, if only for the service
-- role): record what they owed. Guarded — a second run finds nothing to do.
update public.invoices i
   set written_off_cents = greatest(
         i.total_inc_cents
         - coalesce((select sum(c.total_inc_cents) from public.credit_notes c where c.invoice_id = i.id), 0)
         - coalesce((select sum(p.amount_cents) from public.payments p
                      where p.invoice_id = i.id and p.status = 'succeeded'), 0), 0)::integer
 where i.status = 'written_off' and i.written_off_cents is null;

-- ---- 2. the one writer -------------------------------------------------------------------
create or replace function public.invoice_write_off(p_invoice_id uuid, p_reason text)
returns text language plpgsql security definer set search_path = public as $$
declare v public.invoices%rowtype; v_paid bigint; v_credit bigint; v_owed bigint; v_reason text;
begin
  if not public.is_staff() then return 'error:not_staff'; end if;
  v_reason := trim(coalesce(p_reason, ''));
  if char_length(v_reason) < 3 then return 'error:reason_required'; end if;
  select * into v from public.invoices where id = p_invoice_id for update;
  if not found then return 'error:not_found'; end if;
  if v.status not in ('issued', 'sent', 'viewed', 'partially_paid') then
    return 'error:not_writeoffable';
  end if;

  select coalesce(sum(amount_cents), 0) into v_paid
    from public.payments where invoice_id = p_invoice_id and status = 'succeeded';
  select coalesce(sum(total_inc_cents), 0) into v_credit
    from public.credit_notes where invoice_id = p_invoice_id;
  v_owed := greatest(v.total_inc_cents - v_credit - v_paid, 0);
  if v_owed <= 0 then return 'error:nothing_to_write_off'; end if;

  update public.invoices
     set status = 'written_off', written_off_reason = v_reason,
         written_off_cents = v_owed::integer, written_off_at = now(), written_off_by = auth.uid()
   where id = p_invoice_id;
  perform public.invoice_event(p_invoice_id, 'written_off', 'staff',
    jsonb_build_object('reason', v_reason, 'number', v.number,
                       'amount_cents', v_owed, 'paid_cents', v_paid,
                       'total_inc_cents', v.total_inc_cents, 'from_status', v.status));
  return 'ok:written_off';
end $$;

revoke execute on function public.invoice_write_off(uuid, text) from public, anon;
grant execute on function public.invoice_write_off(uuid, text) to authenticated;

-- ---- 3. the ledger knows -----------------------------------------------------------------
-- Body copied from 20261112 §8; the changes are the `wo` term and the balance.
-- Same signature, same six columns — every caller keeps working.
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
  cn as (
    select coalesce(sum(c.total_inc_cents), 0)::bigint as credits
      from public.credit_notes c
      join public.invoices i on i.id = c.invoice_id
     where i.estimate_id = p_estimate_id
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
         est.accepted + vars.vars - pay.paid - wo.written_off
    from est, vars, inv, cn, pay, wo
$$;

revoke execute on function public.invoice_ledger(uuid) from public, anon, authenticated;

-- ---- read-back: compare every value to its _expect_ ---------------------------------------
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'invoices'
     and column_name in ('written_off_cents', 'written_off_at', 'written_off_by'))::int as new_columns, 3 as _expect_new_columns,
  exists (select 1 from pg_constraint where conname = 'invoices_written_off_cents_nonneg') as nonneg_check, true as _expect_nonneg_check,
  (select count(*) from public.invoice_transitions where to_status = 'written_off')::int as write_off_transitions, 4 as _expect_write_off_transitions,
  (select count(*) from pg_proc where proname = 'invoice_write_off')::int as write_off_fns, 1 as _expect_write_off_fns,
  (select position('written_off_cents = v_owed' in prosrc) > 0 from pg_proc where proname = 'invoice_write_off') as records_amount, true as _expect_records_amount,
  has_function_privilege('authenticated', 'public.invoice_write_off(uuid, text)', 'execute') as write_off_auth, true as _expect_write_off_auth,
  has_function_privilege('anon', 'public.invoice_write_off(uuid, text)', 'execute') as write_off_anon, false as _expect_write_off_anon,
  (select position('wo.written_off' in prosrc) > 0 from pg_proc where proname = 'invoice_ledger') as ledger_nets_write_off, true as _expect_ledger_nets_write_off,
  has_function_privilege('authenticated', 'public.invoice_ledger(uuid)', 'execute') as ledger_auth, false as _expect_ledger_auth,
  has_function_privilege('authenticated', 'public.invoice_ledger_staff(uuid)', 'execute') as ledger_staff_auth, true as _expect_ledger_staff_auth,
  (select count(*) from public.invoices where status = 'written_off' and written_off_cents is null)::int as unrecorded_write_offs, 0 as _expect_unrecorded_write_offs;

insert into public._prod_migrations(name) values ('20270325000000_invoice_write_off_balance.sql') on conflict (name) do nothing;

-- 20270324 · The office mark on an estimate: Estimate booked / Not interested
-- (Tom, 3 Dec 2026).
--
-- Tom: Add in the estimates page to be able to update the status to estimate
-- booked — this to show clearly on the estimates list and Add a not
-- interested status for jobs we do not want from Paint Home enquiries.
--
-- RULED: a MARK beside the status, not new estimate_status enum values. The
-- status machine (draft → sent → accepted / declined / expired) is untouched,
-- and so is everything that reads it. The mark says what the OFFICE has decided:
--   · estimate_booked — a visit / estimate appointment is booked for this lead;
--   · not_interested  — a job we do not want. Our own chasing stops (the
--     estimate sequence sweep and the CRM follow-up / lapsed work items skip
--     it — lib/estimate/officeMark.ts). The customer is told nothing and the
--     status does not move.
--
-- ONE WRITER: estimate_set_office_mark(estimate, mark). Staff only; null
-- clears; not_interested is refused on an accepted estimate (a signed job is
-- not a job we do not want). The three columns are NOT in the authenticated
-- column grant (20260903), so no route can set them directly. Each change
-- writes an estimate_events row, type office_mark_changed —
-- estimate_events.type is free text (20260815: no check constraint), so
-- nothing needs extending.
--
-- Converges on a re-run. No table created, so no new RLS policy.
set lock_timeout = '15s';

alter table public.estimates
  add column if not exists office_mark    text,
  add column if not exists office_mark_at timestamptz,
  add column if not exists office_mark_by uuid;

-- Drop-then-add so a re-run converges without a DO block (the SQL editor
-- splitter breaks on those). Both are cheap: the columns are new and sparse.
alter table public.estimates drop constraint if exists estimates_office_mark_check;
alter table public.estimates add constraint estimates_office_mark_check
  check (office_mark is null or office_mark in ('estimate_booked', 'not_interested'));

alter table public.estimates drop constraint if exists estimates_office_mark_by_fkey;
alter table public.estimates add constraint estimates_office_mark_by_fkey
  foreign key (office_mark_by) references auth.users (id) on delete set null;

create index if not exists estimates_office_mark_idx
  on public.estimates (office_mark) where office_mark is not null;
create index if not exists estimates_office_mark_by_idx
  on public.estimates (office_mark_by) where office_mark_by is not null;

create or replace function public.estimate_set_office_mark(p_estimate_id uuid, p_mark text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_e    public.estimates%rowtype;
  v_mark text := nullif(btrim(coalesce(p_mark, '')), '');
begin
  if not public.is_staff() then return 'error:not_staff'; end if;
  if v_mark is not null and v_mark not in ('estimate_booked', 'not_interested') then
    return 'error:bad_mark';
  end if;

  select * into v_e from public.estimates where id = p_estimate_id for update;
  if not found then return 'error:not_found'; end if;
  if v_mark = 'not_interested' and v_e.status = 'accepted' then return 'conflict:accepted'; end if;
  if v_e.office_mark is not distinct from v_mark then return 'ok'; end if; -- no-op, no event

  update public.estimates
     set office_mark    = v_mark,
         office_mark_at = case when v_mark is null then null else now() end,
         office_mark_by = case when v_mark is null then null else auth.uid() end
   where id = p_estimate_id;

  insert into public.estimate_events (estimate_id, type, payload)
    values (p_estimate_id, 'office_mark_changed',
            jsonb_build_object('to', v_mark, 'from', v_e.office_mark, 'by', auth.uid()));

  return 'ok';
end;
$$;
revoke all on function public.estimate_set_office_mark(uuid, text) from public, anon;
grant execute on function public.estimate_set_office_mark(uuid, text) to authenticated;

-- ---- read-back: ONE row, compare each value to its _expect_ ------------------
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'estimates' and column_name in ('office_mark', 'office_mark_at', 'office_mark_by')) as columns_present, 3 as _expect_columns_present,
  (select count(*) from pg_constraint where conrelid = 'public.estimates'::regclass and conname in ('estimates_office_mark_check', 'estimates_office_mark_by_fkey')) as constraints_present, 2 as _expect_constraints_present,
  (select count(*) from pg_indexes where schemaname = 'public' and indexname in ('estimates_office_mark_idx', 'estimates_office_mark_by_idx')) as indexes_present, 2 as _expect_indexes_present,
  (select prosecdef from pg_proc where oid = 'public.estimate_set_office_mark(uuid, text)'::regprocedure) as rpc_definer, true as _expect_rpc_definer,
  (select has_function_privilege('authenticated', 'public.estimate_set_office_mark(uuid, text)', 'execute')) as rpc_authenticated, true as _expect_rpc_authenticated,
  (select has_function_privilege('anon', 'public.estimate_set_office_mark(uuid, text)', 'execute')) as rpc_anon, false as _expect_rpc_anon,
  (select has_column_privilege('authenticated', 'public.estimates', 'office_mark', 'update')) as column_writable_directly, false as _expect_column_writable_directly,
  (select count(*) from public.estimates where office_mark is not null) as marked_estimates, '0 on the first run' as _expect_marked_estimates;

insert into public._prod_migrations(name) values ('20270324000000_estimates_office_mark.sql') on conflict (name) do nothing;

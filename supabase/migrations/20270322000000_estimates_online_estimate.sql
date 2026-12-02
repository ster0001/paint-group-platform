-- 20270322 · Online estimate on an estimate (Tom, 3 Dec 2026).
--
-- Tom: add tick box in the estimates settings page to say online estimate
-- (quote without visit) which shows up as a chip next to the Paint Group chip
-- to say online estimate, so we know which estimates require site visits and
-- which do not.
--
--   · estimates.online_estimate — a plain flag, default false.
--   · A BEFORE INSERT trigger ticks it for every estimate the customer wizard
--     creates (source = customer_intake), so the wizard insert names no new
--     column and cannot break if the deploy lands before this paste.
--   · estimate_set_online(estimate, online) — the staff switch behind the tick
--     box in the builder Job settings · staff only card. Staff only. The
--     column is NOT added to the authenticated column grant (20260903): the RPC
--     is the one writer, the same shape as estimate_set_reporting_excluded.
--   · ONE-TIME backfill: existing customer-wizard estimates are ticked, only
--     while this file has no row in _prod_migrations, so a second paste never
--     re-ticks an estimate staff have since unticked.
--
-- Converges on a re-run. No table created, so no new RLS policy: the column
-- rides the existing estimates policies.
set lock_timeout = '15s';

alter table public.estimates
  add column if not exists online_estimate boolean not null default false;

-- The list filters nothing by it yet; the partial index keeps which estimates
-- are online cheap without indexing every false.
create index if not exists estimates_online_estimate_idx
  on public.estimates (id) where online_estimate;

-- ---- the wizard estimates are born ticked ---------------------------------
-- Trigger function: no grant (it runs as the owner).
create or replace function public.estimates_online_default()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.source = 'customer_intake' then
    new.online_estimate := true;
  end if;
  return new;
end;
$$;
revoke all on function public.estimates_online_default() from public, anon, authenticated;

drop trigger if exists estimates_online_default on public.estimates;
create trigger estimates_online_default
  before insert on public.estimates
  for each row execute function public.estimates_online_default();

-- ---- the staff switch --------------------------------------------------------
create or replace function public.estimate_set_online(p_estimate_id uuid, p_online boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_staff() then return 'error:not_staff'; end if;
  if p_online is null then return 'error:bad_value'; end if;
  update public.estimates set online_estimate = p_online where id = p_estimate_id;
  if not found then return 'error:not_found'; end if;
  return 'ok';
end;
$$;
revoke all on function public.estimate_set_online(uuid, boolean) from public, anon;
grant execute on function public.estimate_set_online(uuid, boolean) to authenticated;

-- ---- one-time backfill -------------------------------------------------------
update public.estimates
   set online_estimate = true
 where source = 'customer_intake'
   and online_estimate = false
   and not exists (select 1 from public._prod_migrations where name = '20270322000000_estimates_online_estimate.sql');

-- ---- read-back: ONE row, compare each value to its _expect_ ------------------
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'estimates' and column_name = 'online_estimate' and is_nullable = 'NO') as column_present, 1 as _expect_column_present,
  (select count(*) from pg_indexes where schemaname = 'public' and indexname = 'estimates_online_estimate_idx') as index_present, 1 as _expect_index_present,
  (select count(*) from pg_trigger where tgrelid = 'public.estimates'::regclass and tgname = 'estimates_online_default' and not tgisinternal) as trigger_present, 1 as _expect_trigger_present,
  (select prosecdef from pg_proc where oid = 'public.estimate_set_online(uuid, boolean)'::regprocedure) as rpc_definer, true as _expect_rpc_definer,
  (select has_function_privilege('authenticated', 'public.estimate_set_online(uuid, boolean)', 'execute')) as rpc_authenticated, true as _expect_rpc_authenticated,
  (select has_function_privilege('anon', 'public.estimate_set_online(uuid, boolean)', 'execute')) as rpc_anon, false as _expect_rpc_anon,
  (select has_column_privilege('authenticated', 'public.estimates', 'online_estimate', 'update')) as column_writable_directly, false as _expect_column_writable_directly,
  (select count(*) from public.estimates where source = 'customer_intake') as wizard_estimates,
  (select count(*) from public.estimates where source = 'customer_intake' and online_estimate) as wizard_estimates_ticked, 'equal to wizard_estimates on the first run' as _expect_wizard_estimates_ticked,
  (select count(*) from public.estimates where online_estimate and source is distinct from 'customer_intake') as other_estimates_ticked, '0 on the first run (staff ticks afterwards)' as _expect_other_estimates_ticked;

insert into public._prod_migrations(name) values ('20270322000000_estimates_online_estimate.sql') on conflict (name) do nothing;

-- Payments: dated notes on the money of a job (Tom, 3 Dec 2026).
--
-- Tom asked for a notes column in the by-job-stage area of the invoice page, to
-- add dated notes: a line the office writes against a job while chasing its
-- money (3 Dec - promised Friday). Append-only: the date is created_at, shown as
-- a Melbourne short date; delete exists for a mistake.
--
--   public.job_money_notes   one row per note, hanging off the accepted estimate
--                            (the row key of the Payments page).
--
-- Staff only. No customer, contractor or anon access of any kind: the select
-- policy is is_staff(), there is no insert/update/delete policy, and the table
-- grants writes to nobody - the two definer RPCs below are the only writers.
--
-- No is_demo column: like wo_booking_notes and estimate_messages, the table is
-- never read as a list on its own - the Payments page reads it only for the
-- estimate ids it already holds, and those came through realOnly().
--
-- Converging: create ... if not exists / or replace / drop-first; safe to paste twice.
set lock_timeout = '15s';

create table if not exists public.job_money_notes (
  id          uuid primary key default gen_random_uuid(),
  estimate_id uuid not null references public.estimates (id) on delete cascade,
  body        text not null,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete set null,
  constraint job_money_notes_body_len check (char_length(body) between 1 and 500)
);

create index if not exists job_money_notes_estimate_idx
  on public.job_money_notes (estimate_id, created_at desc);

alter table public.job_money_notes enable row level security;

drop policy if exists job_money_notes_staff_read on public.job_money_notes;
create policy job_money_notes_staff_read on public.job_money_notes
  for select to authenticated
  using (public.is_staff());

revoke all on public.job_money_notes from public, anon, authenticated;
grant select on public.job_money_notes to authenticated;

-- ---- write: add ---------------------------------------------------------------
create or replace function public.job_money_note_add(p_estimate_id uuid, p_body text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_body text := btrim(coalesce(p_body, ''));
  v_id   uuid;
begin
  if not public.is_staff() then return 'error:not_staff'; end if;
  if char_length(v_body) = 0 then return 'error:no_note'; end if;
  if char_length(v_body) > 500 then return 'error:note_too_long'; end if;
  if not exists (select 1 from public.estimates e where e.id = p_estimate_id) then return 'error:note_job_missing'; end if;
  insert into public.job_money_notes (estimate_id, body, created_by)
  values (p_estimate_id, v_body, auth.uid())
  returning id into v_id;
  return 'ok:' || v_id::text;
end $$;
revoke all on function public.job_money_note_add(uuid, text) from public, anon;
grant execute on function public.job_money_note_add(uuid, text) to authenticated;

-- ---- write: delete (a mistake) ------------------------------------------------
create or replace function public.job_money_note_delete(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then return 'error:not_staff'; end if;
  delete from public.job_money_notes where id = p_id;
  if not found then return 'error:note_missing'; end if;
  return 'ok:' || p_id::text;
end $$;
revoke all on function public.job_money_note_delete(uuid) from public, anon;
grant execute on function public.job_money_note_delete(uuid) to authenticated;

-- ---- read: the newest note per job and how many, in one round trip ------------
-- Invoker on purpose: the staff-only policy on the table decides what comes back,
-- so anyone who is not staff gets no rows rather than an error.
create or replace function public.job_money_notes_latest()
returns table (estimate_id uuid, body text, created_at timestamptz, note_count integer)
language sql stable security invoker set search_path = public as $$
  select distinct on (n.estimate_id)
         n.estimate_id, n.body, n.created_at,
         (count(*) over (partition by n.estimate_id))::integer as note_count
    from public.job_money_notes n
   order by n.estimate_id, n.created_at desc, n.id
$$;
revoke all on function public.job_money_notes_latest() from public, anon;
grant execute on function public.job_money_notes_latest() to authenticated;

-- ---- read-back: compare each value to its _expect_ ----------------------------
select
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'job_money_notes') as note_table, 1 as _expect_note_table,
  (select relrowsecurity from pg_class where oid = 'public.job_money_notes'::regclass) as rls_on, true as _expect_rls_on,
  (select string_agg(policyname || ':' || cmd, ', ' order by policyname) from pg_policies where schemaname = 'public' and tablename = 'job_money_notes') as policies, 'job_money_notes_staff_read:SELECT' as _expect_policies,
  (select count(*) from pg_indexes where schemaname = 'public' and indexname = 'job_money_notes_estimate_idx') as estimate_index, 1 as _expect_estimate_index,
  (select count(*) from pg_constraint where conrelid = 'public.job_money_notes'::regclass and conname = 'job_money_notes_body_len') as body_check, 1 as _expect_body_check,
  (select has_table_privilege('authenticated', 'public.job_money_notes', 'select')) as authenticated_select, true as _expect_authenticated_select,
  (select has_table_privilege('authenticated', 'public.job_money_notes', 'insert')) as authenticated_insert, false as _expect_authenticated_insert,
  (select has_table_privilege('authenticated', 'public.job_money_notes', 'delete')) as authenticated_delete, false as _expect_authenticated_delete,
  (select has_table_privilege('anon', 'public.job_money_notes', 'select')) as anon_select, false as _expect_anon_select,
  (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname in ('job_money_note_add', 'job_money_note_delete', 'job_money_notes_latest')) as functions, 3 as _expect_functions,
  (select has_function_privilege('authenticated', 'public.job_money_note_add(uuid, text)', 'execute')) as add_authenticated, true as _expect_add_authenticated,
  (select has_function_privilege('anon', 'public.job_money_note_add(uuid, text)', 'execute')) as add_anon, false as _expect_add_anon,
  (select has_function_privilege('authenticated', 'public.job_money_note_delete(uuid)', 'execute')) as delete_authenticated, true as _expect_delete_authenticated,
  (select has_function_privilege('anon', 'public.job_money_note_delete(uuid)', 'execute')) as delete_anon, false as _expect_delete_anon,
  (select has_function_privilege('authenticated', 'public.job_money_notes_latest()', 'execute')) as latest_authenticated, true as _expect_latest_authenticated,
  (select has_function_privilege('anon', 'public.job_money_notes_latest()', 'execute')) as latest_anon, false as _expect_latest_anon;

insert into public._prod_migrations(name) values ('20270321000000_job_money_notes.sql') on conflict (name) do nothing;

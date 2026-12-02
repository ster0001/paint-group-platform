-- 20270327 · The job panel may read the standard day again (found 3 Dec 2026).
--
-- 20270201 (security advisor hardening) listed timesheet_day_setting() among
-- the helpers only other definer functions call, and revoked it from
-- authenticated. One screen calls it from a staff session: the Payments job
-- panel (app/invoicing/data.ts loadBookedLabour), to price booked days. Since
-- then that read has answered 42501 and the panel has shown its own warning,
-- One list on this tab could not be loaded, with the standard day missing from
-- the labour figure. Found on the test project while proving the cash price;
-- whether production shows it is for the read-back below to say.
--
-- The function returns three settings values (day start, day finish, break
-- minutes) and writes nothing. It is granted to authenticated, not to anon.
-- Converges on a re-run.
set lock_timeout = '15s';

revoke execute on function public.timesheet_day_setting() from public, anon;
grant execute on function public.timesheet_day_setting() to authenticated;

-- ---- read-back: ONE row, compare each value to its _expect_ ------------------
select
  has_function_privilege('authenticated', 'public.timesheet_day_setting()', 'execute') as staff_may_call, true as _expect_staff_may_call,
  has_function_privilege('anon', 'public.timesheet_day_setting()', 'execute') as anon_may_call, false as _expect_anon_may_call,
  (select prosecdef from pg_proc where oid = 'public.timesheet_day_setting()'::regprocedure) as definer, true as _expect_definer;

insert into public._prod_migrations(name) values ('20270327000000_timesheet_day_setting_staff_grant.sql') on conflict (name) do nothing;

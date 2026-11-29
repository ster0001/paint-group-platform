-- The Paint Home jobs back on the site (Tom, 29 Nov 2026).
--
-- 20270319 added showcase_jobs.show_on_painthome, default OFF, and from that
-- deploy Paint Home lists only ticked jobs. Nothing was ticked, so every job
-- and guide price left painthome.com.au at once: the three home-page cards
-- fell back to the bracketed sample cards and /work was empty. Tom asked for
-- the properties to be pushed back live again.
--
-- This ticks every PUBLISHED HOME job - exactly the set Paint Home listed the
-- day before (its /work showed every published home job; its cards were the
-- ones priced under the phone-close ceiling, which the card rule still
-- applies). Commercial jobs are never ticked. Unpublished jobs are left off.
--
-- ONE-TIME: it runs only while this file has no row in _prod_migrations, so a
-- second paste never re-ticks a job Tom has since unticked in Settings.
--
-- No schema, policy, trigger or grant changes.
set lock_timeout = '15s';

update public.showcase_jobs
   set show_on_painthome = true
 where property_type = 'home'
   and published = true
   and show_on_painthome = false
   and not exists (select 1 from public._prod_migrations where name = '20270320000000_showcase_painthome_backfill.sql');

-- ---- read-back: compare each value to its _expect_ ----------------------------
select
  (select count(*) from public.showcase_jobs where published and property_type = 'home') as published_home_jobs,
  (select count(*) from public.showcase_jobs where published and property_type = 'home' and show_on_painthome) as ticked_home_jobs, 'equal to published_home_jobs on the first run' as _expect_ticked_home_jobs,
  (select count(*) from public.showcase_jobs where show_on_painthome and property_type <> 'home') as ticked_business_jobs, 0 as _expect_ticked_business_jobs,
  (select count(*) from public.showcase_jobs where show_on_painthome and not published) as ticked_unpublished_from_this_file, 'unchanged by this file' as _note;

insert into public._prod_migrations(name) values ('20270320000000_showcase_painthome_backfill.sql') on conflict (name) do nothing;

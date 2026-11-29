-- Paint Home SEO foundations (26 Nov 2026) - ruling P9 REPLACED by Tom, 29 Nov 2026.
--
-- P9 (24 Oct) gave every job page to Paint Group in search. Tom now wants
-- Paint Home to rank, so a chosen set of jobs becomes the Paint Home site own
-- pages: listed on its /work, indexable with a Paint Home canonical, in its
-- sitemap. Which jobs is DATA, not code (D2): one boolean per showcase job,
-- ticked by Tom in Settings (the job editor, or Settings - Paint Home website).
--
--   showcase_jobs.show_on_painthome  boolean not null default false
--
-- Default OFF for every job, old and new: nothing is switched on by this file
-- and no price cut-off is invented. Until a job is ticked, /work on Paint Home
-- lists none.
--
-- No policy, trigger or grant changes: the column rides the existing RLS on
-- the table (showcase_jobs_public_read, published = true) and its existing
-- table-level select grant. The pages filter the published rows in code
-- (lib/showcase/queries.ts paintHomeJobs), so no index is needed.
--
-- Converging: add column if not exists; safe to paste twice.
set lock_timeout = '15s';

alter table public.showcase_jobs add column if not exists show_on_painthome boolean not null default false;
comment on column public.showcase_jobs.show_on_painthome is 'Tom, 29 Nov 2026 (replaces ruling P9): this job is Paint Home''s own page: on its /work, indexable there with a Paint Home canonical. Home jobs only (lib/showcase/queries.ts paintHomeJobs). Default off; Tom ticks the jobs.';

-- ---- read-back: compare each value to its _expect_ ----------------------------
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'showcase_jobs' and column_name = 'show_on_painthome' and data_type = 'boolean' and is_nullable = 'NO') as flag_column, 1 as _expect_flag_column,
  (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'showcase_jobs' and column_name = 'show_on_painthome') as flag_default, 'false' as _expect_flag_default,
  (select count(*) from public.showcase_jobs where show_on_painthome) as ticked_now, 0 as _expect_ticked_now_on_first_run,
  (select has_table_privilege('anon', 'public.showcase_jobs', 'select')) as anon_can_read, true as _expect_anon_can_read;

insert into public._prod_migrations(name) values ('20270319000000_showcase_show_on_painthome.sql') on conflict (name) do nothing;

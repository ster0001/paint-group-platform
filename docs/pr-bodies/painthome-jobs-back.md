# Paint Home: the jobs and guide prices back on the site

Tom, 29 Nov 2026: "all of the properties on the paint home page have now disappeared from the jobs and guide prices, please can this be pushed back live again".

## What happened
#517 (Paint Home SEO foundations) made Paint Home list only jobs ticked **Show on Paint Home**, with nothing ticked by default. So from that deploy painthome.com.au showed three empty sample cards under "Real jobs. Real prices." and an empty `/work` (seen live: 0 job links on Paint Home, 15 on Paint Group). The jobs themselves are untouched and still on Paint Group.

## Fix: one paste, no code change
`supabase/migrations/20270320000000_showcase_painthome_backfill.sql` ticks every **published home job**, which is exactly what Paint Home listed the day before. Commercial and unpublished jobs are not ticked. It runs once: a second paste never re-ticks a job you have since unticked.

The site reads the tick live, so the jobs are back as soon as the paste finishes. Merging this PR is only so the repo records what ran.

```sql
set lock_timeout = '15s';

update public.showcase_jobs
   set show_on_painthome = true
 where property_type = 'home'
   and published = true
   and show_on_painthome = false
   and not exists (select 1 from public._prod_migrations where name = '20270320000000_showcase_painthome_backfill.sql');

select
  (select count(*) from public.showcase_jobs where published and property_type = 'home') as published_home_jobs,
  (select count(*) from public.showcase_jobs where published and property_type = 'home' and show_on_painthome) as ticked_home_jobs, 'equal to published_home_jobs on the first run' as _expect_ticked_home_jobs,
  (select count(*) from public.showcase_jobs where show_on_painthome and property_type <> 'home') as ticked_business_jobs, 0 as _expect_ticked_business_jobs,
  (select count(*) from public.showcase_jobs where show_on_painthome and not published) as ticked_unpublished_from_this_file, 'unchanged by this file' as _note;

insert into public._prod_migrations(name) values ('20270320000000_showcase_painthome_backfill.sql') on conflict (name) do nothing;
```

Read-back: `ticked_home_jobs` should equal `published_home_jobs`, and `ticked_business_jobs` should be 0.

## Or by hand, no paste
Settings → Company → Paint Home website → Project cards → tick **Show on Paint Home** on each job. Same result, live at once.

## What ticking also does (from #517)
A ticked job becomes the Paint Home site's own page in Google: Paint Home is named as the original and the Paint Group copy points to it. Ticking every home job does that for all of them. Untick any job you would rather keep as Paint Group's in search.

## Proof
- The paste-safety unit test (`lib/sql/migrationPaste.test.ts`) passes. Not run against a database by me.
- No e2e: no code changed.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

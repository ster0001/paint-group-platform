# Paint Home SEO foundations (Phase 1): /work open to Google, sitemap, old-address redirects, branded 404

Brief: `claude-code-brief-painthome-seo-foundations.md` (26 Nov 2026). **One migration, already live on production** (below). `lib/pricing/**` untouched.

> **Order matters.** The public job reads select the new column by name and drop their error, so if this deploys before the column exists, no job shows on either site. Done 29 Nov: pasted and the ledger read.
>
> **After the deploy, Paint Home's /work and its three cards are empty until you tick jobs** (Settings → Paint Home website → Show on Paint Home). Nothing is ticked by default, as the brief asks.

## What changed

1. **`/work` on Paint Home is indexable with its own canonical.** It inherited the marketing layout's noindex and had no canonical. Privacy, Terms and Warranty get a self-referencing canonical. Both come from one module, `lib/marketing/seo.ts`, keyed on the brand; Paint Group pages get nothing from it, so `new.paintgroup.com.au` is unchanged.
2. **Sitemap.** Paint Home lists home, `/work` and the three legal pages. `lastmod` is a real change date or absent (it was today's date on every request).
3. **Old WordPress addresses** redirect for good on the Paint Home host only: `/guarantee` → `/warranty`, `/contact-us` → `/#contact`, `/portfolio*` → `/work`, `/blog*` → `/`, `/referral` → `/`. One table, `lib/marketing/legacyRedirects.ts`; a new address is one row.
4. **404.** One title, "Page not found | Paint Home", Paint Home's nav and footer, links to home and `/work`. The live page carried two titles and the first was "Paint Group Platform".
5. **`<html lang="en-AU">`** on every host.
6. **Structured data.** Paint Home's LocalBusiness gains hours, logo, image, email, price band and a suburb list from its listed jobs; `sameAs` appears once the two profile addresses are entered in Settings → Brands (two new fields). No rating or review markup. `/work`: BreadcrumbList + ItemList. Job pages: BreadcrumbList; the Article names the brand whose site it is.
7. **Images and headings.** Alt text on the hero, painter photos, video stills and every job photo (generated from caption, stage, job and suburb). Job names on `/work` are H2; FAQ questions are H3.

## P9 replaced (Tom, 29 Nov 2026)

8. **A job ticked "Show on Paint Home" is Paint Home's own page.** New column `showcase_jobs.show_on_painthome` (default off), ticked in the job editor or inline in Settings → Paint Home website. One rule (`lib/showcase/queries.ts paintHomeJobs`) feeds Paint Home's `/work`, its cards, "More jobs", its sitemap, its schema and the job a Paint Home customer is sent in a message.
9. **On Paint Home:** a ticked job is `index, follow` with its own canonical and is in the sitemap; an unticked job's address is a 404.
10. **On Paint Group:** every job still loads. A ticked job names the Paint Home address as its canonical and is left out of the Paint Group sitemap. This is the first of the brief's two options ("a Paint Group canonical pointing the other way"); the other was to leave those jobs off Paint Group. `new.paintgroup.com.au` is still noindex.

## Migration — `20270319000000_showcase_show_on_painthome.sql`

**LIVE on production 29 Nov 2026 09:11Z** (ledger row read back; column is boolean, not null, default false). Also on the test project (`scripts/c1/apply-migrations.mjs`, which caught the test project up on the two `20270318` files as well). Note: `20270318000000_paint_home_go_live_wording.sql`, already on `main`, has no production ledger row.

```sql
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
```

## Not done, on purpose

- **Two reference docs were missing** (`painthome-go-live-check-25nov.md`, `seo-audit-and-deployment-plan.md`). Tom said to build without them (27 Nov).
- **Brand leaks that are data, not code:** Adi R's quote and one Google review name Paint Group. Neither was edited.
- **Rich Results Test** needs the deployed pages; not run.

## For Tom

Which jobs to tick (D2) · D6 title and H1 (already editable: Settings → Website copy → Paint Home → meta title, hero H1) · D11 `/referral` · the two social addresses · Adi R's quote and the replacement review · the hero photo's description is generic ("A freshly painted Melbourne home, by Paint Home").

## Proof

- Unit (29 Nov, this commit): 466 files, 4,550 passed, 2 skipped. Phase 1 run on 27 Nov: 464 files, 4,538 passed, 2 skipped (`npm test`), including the new `lib/marketing/seo.test.ts`. Golden tests green.
- Lint: `npx eslint --max-warnings 4 .` → 0 errors, 4 warnings (all four were there before).
- **e2e for the P9 replacement (ticked and unticked job pages, the sitemap with job pages, the Paint Group canonical) has NOT run.** The local run on 29 Nov was refused: main's CI run 46241904054 holds the test project. This PR's own e2e job is the proof; both specs are on the CI list and the test project has the column.
- e2e on the C1 test stack, 27 Nov, Phase 1 only: `e2e/marketing/painthome-seo.spec.ts` 16/16 (8 tests × phone 390 × 780 and laptop 1470) and `e2e/marketing/painthome-launch.spec.ts` 2/2. Both are now on the CI list.
- `e2e/marketing/painthome.spec.ts` run alongside: tests 1, 1b, 2 green; **3, 4 and 5 red**. Read from the failures, none comes from this change: 3 = the staff chat dock is open over the Brands Save button (waiting chats left in the test project); 4 = a leftover row already holds `featured_rank_painthome = 1` (unique key 23505); 5 = the copy preview's `src` is `?preview=0`, not `/painthome?…`. Not checked against `main`. That spec is not on the CI list.
- `PAINTHOME_INDEXABLE` is not set on the test stack, so the e2e proves the canonical and that robots follows the switch (noindex there). "index, follow" with the switch on is proven by the unit test and is to be read on the live page after deploy (manual check, step 1).
- Lighthouse (mobile, live site, 26 Nov, before this change): `/` score 58, LCP 3.8 s (the hero photo, already `priority` and preloaded), TBT 2,640 ms of which about 2.8 s of main-thread time is unattributed; `/work/2-bedroom-apartment-malvern-east` score 99, LCP 2.0 s. The 13-second reading did not reproduce. No one-line fix; the blocking time needs its own look.

Manual check: `docs/testing/painthome-seo-foundations-manual.md`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

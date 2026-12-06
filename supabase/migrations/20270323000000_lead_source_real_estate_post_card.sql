-- 20270323 · Two more enquiry sources: Real estate, Post card (Tom, 3 Dec 2026).
--
-- Tom: Add option in enquiry source for real estate and post card.
--
-- The vocabulary lives in ONE function, public.lead_source_keys() (20270175),
-- mirrored by SOURCES in lib/crm/attribution.ts — same keys, same order;
-- lib/estimate/dashboardCapture.test.ts reads THIS file (the newest definition)
-- and compares. This file only replaces that function.
--
-- The check constraints estimates_lead_source_check and
-- accounts_lead_source_check CALL the function
-- (`lead_source = any (public.lead_source_keys())`), so they accept the two new
-- keys from the moment the function is replaced and need no change here. The
-- first-touch trigger (crm_first_touch_sets_lead_source) reads the same
-- function. Nothing is removed, so no existing row can fall outside the list.
--
-- No table, policy, trigger or grant changes. lead_source_keys() is a helper
-- called by constraints and definer functions; it keeps whatever privileges it
-- had (create or replace preserves them).
set lock_timeout = '15s';

create or replace function public.lead_source_keys()
returns text[] language sql immutable as $$
  select array['referral', 'repeat_customer', 'paid_google', 'organic_search', 'paid_social',
               'social', 'email', 'sign_or_vehicle', 'phone', 'direct', 'real_estate', 'post_card',
               'other', 'unknown'];
$$;

-- ---- read-back: ONE row, compare each value to its _expect_ ------------------
select
  (select array_length(public.lead_source_keys(), 1)) as keys, 14 as _expect_keys,
  (select 'real_estate' = any (public.lead_source_keys())) as has_real_estate, true as _expect_has_real_estate,
  (select 'post_card' = any (public.lead_source_keys())) as has_post_card, true as _expect_has_post_card,
  (select count(*) from pg_constraint where conname in ('estimates_lead_source_check', 'accounts_lead_source_check') and pg_get_constraintdef(oid) like '%lead_source_keys()%') as constraints_reading_the_function, 2 as _expect_constraints_reading_the_function,
  (select count(*) from public.estimates where lead_source is not null and not (lead_source = any (public.lead_source_keys()))) as estimates_outside_the_list, 0 as _expect_estimates_outside_the_list,
  (select count(*) from public.accounts where lead_source is not null and not (lead_source = any (public.lead_source_keys()))) as accounts_outside_the_list, 0 as _expect_accounts_outside_the_list;

insert into public._prod_migrations(name) values ('20270323000000_lead_source_real_estate_post_card.sql') on conflict (name) do nothing;

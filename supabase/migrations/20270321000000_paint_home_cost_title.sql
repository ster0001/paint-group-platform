-- =============================================================================
-- Paint Home home page title and description (Tom approved, 1 Dec 2026)
--   The home page is to rank for the search: how much does it cost to paint my house.
--   Two rows of the painthome copy set, changed to the words now in
--   lib/marketing/copy/painthome.ts. The seed (20270299000000) is not edited.
--   Each update is GUARDED on the wording it replaces (the seeded line, or for
--   the description the 20270318 line too): a row the office has reworded in
--   Settings, Paint Home website, is left as it is.
-- Converging: a re-run finds the new words and changes nothing.
-- Read-back at the end: done is the rows now carrying the new words (2 when
-- neither had been edited by hand); left_old must be 0.
-- =============================================================================
set lock_timeout = '15s';

update public.site_content set value = 'How Much Does It Cost to Paint My House? See Your Price Online | Paint Home', updated_at = now()
  where audience = 'painthome' and section = 'meta' and key = 'title_tag'
    and value = 'Paint Home | Your qualified local painters';

update public.site_content set value = 'How much does it cost to paint a house in Melbourne? See what finished jobs cost, then price your own home online in about ten minutes. Confirmed on one short call.', updated_at = now()
  where audience = 'painthome' and section = 'meta' and key = 'meta_description'
    and value in (
      'Apartments, units and smaller homes across Melbourne, priced online in about ten minutes and confirmed on one short call. No site visit, no waiting.',
      'Apartments, units and smaller homes across Melbourne, priced online in about ten minutes and confirmed on one short call. Most jobs need no site visit.');

-- ---- read-back ---------------------------------------------------------------
select
  (select count(*) from public.site_content where audience = 'painthome' and section = 'meta' and ((key = 'title_tag' and value = 'How Much Does It Cost to Paint My House? See Your Price Online | Paint Home') or (key = 'meta_description' and value = 'How much does it cost to paint a house in Melbourne? See what finished jobs cost, then price your own home online in about ten minutes. Confirmed on one short call.'))) as done, 2 as _expect_done,
  (select count(*) from public.site_content where audience = 'painthome' and section = 'meta' and ((key = 'title_tag' and value = 'Paint Home | Your qualified local painters') or (key = 'meta_description' and value like 'Apartments, units and smaller homes across Melbourne, priced online%'))) as left_old, 0 as _expect_left_old;

insert into public._prod_migrations(name) values ('20270321000000_paint_home_cost_title.sql') on conflict (name) do nothing;

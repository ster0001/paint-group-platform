# Paint Home: the home page title leads with "How much does it cost to paint my house?"

Tom approved the title on 1 Dec 2026. The home page is to rank for that search; the cost section (#519) is the answer, and this is the strongest signal pointing at it.

- **Title:** How Much Does It Cost to Paint My House? See Your Price Online | Paint Home
- **Description:** How much does it cost to paint a house in Melbourne? See what finished jobs cost, then price your own home online in about ten minutes. Confirmed on one short call.
- **H1 unchanged** ("Your qualified local painters."): it is the brand line, and no new wording has been approved.
- Both are editable in Settings → Paint Home website.

## Migration (Tom pastes on production)
`supabase/migrations/20270321000000_paint_home_cost_title.sql`: two guarded updates of `site_content`. Read-back must show `done = 2`, `left_old = 0`. The live title does not change until this is pasted, because the seeded rows sit over the code default.

`20270318000000_paint_home_go_live_wording.sql` is also still unapplied on production (ledger read 1 Dec). Order does not matter: the description update accepts either earlier wording.

## Proof
- Unit: `lib/marketing/copy/painthome.test.ts`, `lib/sql/migrationPaste.test.ts`.
- `e2e/marketing/painthome.spec.ts` title assertion updated; NOT run (the test project is held by main's CI runs, and the migration is not applied to the test project).

## Manual test
After the paste and deploy: open painthome.com.au, the browser tab reads the new title; view source shows the new description.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

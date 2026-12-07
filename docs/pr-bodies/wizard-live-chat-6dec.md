# Wizard live chat, the new-enquiry alert, and no automatic online-estimate tick (Tom, 6 Dec) — ONE migration

## ⚠ SQL for Tom — paste before merging, compare the read-back row to its `_expect_` values
`supabase/migrations/20270328000000_wizard_live_chat_auto_lines.sql`

If the code deploys first: the welcome line and the offline line are refused by the database (reported, the customer still gets their range and their message still lands), and wizard estimates keep arriving ticked. Nothing else breaks. Applied on the TEST project; not on production.

The read-back's last two columns say how many staff logins get the new alert by email and by text. **If the text count is 0, nobody is texted** until a login has the Text box ticked for "New online enquiry — details given" (Settings → Staff logins) and a mobile on it.

## What it does
1. **Online estimate is never ticked automatically.** The trigger from 20270322 is dropped and the wizard estimates it ticked are unticked, once. The tick box stays.
2. **New-enquiry alert (`office_lead_details`).** When a customer gives name, mobile and email in the online quote and is shown a range, the office is emailed AND texted, at any hour, once per estimate. Routing starts as each login's visit-request ticks.
3. **The estimate's chat is live on the wizard.** A Chat button at the bottom right of the range screen and of the quote stage draws the estimate's own thread: what the office writes from the estimate's Chat tab arrives within seconds with a count and a preview, and the customer answers in place.
4. **Welcome line.** The moment the range shows, one line goes on that chat in the estimator's name. It names the button on screen ("Get my quote range" while the quote stage is on, else "Tighten my price"). No email or text.
5. **Offline line.** A customer who writes while the office is closed gets one stored "we are offline" line per closed stretch; the office is still emailed (E8, unchanged).

Automatic lines are `via = 'auto'`. The six reads that ask "has a person replied?" filter them out and the CRM mirror skips them, so neither line can make an unanswered customer look answered. Wording and switches: Settings → Automations.

## Open points for Tom
- **Two chat doors after the range.** The header's existing "talk to us" (the website chat) is untouched, and the new Chat button is the estimate's thread. Both reach the office. Say if you want the header one removed after the range.
- **Before the range there is no estimate**, so the office cannot start a chat with someone who has not yet given their details; the website chat in the header covers that stage as before.
- The welcome line uses the real button name rather than the literal words "tighten my price".
- The unticking is of every wizard estimate, both brands — the trigger ticked both.

## Proof
- Unit: 472 files, all passed (4,654 tests). Typecheck clean apart from the two `LayoutProps` errors this clone has. Lint 0 errors, 4 existing warnings.
- `next build` passes.
- e2e: **NOT RUN.** `e2e/customer-journey/wizard-live-chat.spec.ts` (new, an anonymous customer on the real wizard) and the two changed specs were refused by the run lock — CI's main run held the test project. The PR's own e2e run is the proof.
- Not looked at by eye: the Chat button's position and look on a phone and a laptop.
- Until this merges, `tom-batch-3dec-estimates.spec.ts` on main will be red ("born an online estimate"): the test project already has this migration.

Manual test: `docs/manual-tests/wizard-live-chat-6dec.md`.

## Added 8 Dec — the staff chat pop-up

Tom: "the chat function at our end with the beeping noise". `office_lead_details` is now one of the alert keys `/api/agent/inbox` turns into a dock row, so the pop-up chimes on a new online enquiry and the office answers from there. The spec answers from the pop-up instead of writing the line directly.

Production: `20270328000000_wizard_live_chat_auto_lines.sql` is in the ledger (applied 7 Dec 20:28Z, read back 8 Dec).

🤖 Generated with [Claude Code](https://claude.com/claude-code)

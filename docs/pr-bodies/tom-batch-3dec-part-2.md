# Tom's batch, 3 Dec — part 2 (SEVEN migrations — merge only after all seven ledger rows are read)

Stacked on part 1 (`feat/tom-batch-3dec`). Merge part 1 first.

## ⚠ Deploy order
This code SELECTS new columns. If it deploys before the SQL is applied: the estimates list and the builder fail to load (20270322, 20270324), follow-up cards and the estimate follow-up sweep stop (20270324), Payments shows "database is behind the app" (20270326) and "notes could not be loaded" (20270321). **Paste all seven, read `public._prod_migrations`, then merge.**

## SQL for Tom — paste in this order, compare each read-back row to its `_expect_` values
1. `supabase/migrations/20270321000000_job_money_notes.sql`
2. `supabase/migrations/20270322000000_estimates_online_estimate.sql`
3. `supabase/migrations/20270323000000_lead_source_real_estate_post_card.sql`
4. `supabase/migrations/20270324000000_estimates_office_mark.sql`
5. `supabase/migrations/20270325000000_invoice_write_off_balance.sql`
6. `supabase/migrations/20270326000000_cash_payment_gst_exclusive.sql` (needs 5)
7. `supabase/migrations/20270327000000_timesheet_day_setting_staff_grant.sql`

All seven are applied on the TEST project (apply-migrations.mjs, 384 total). None is applied to production.

## What it does
- **Estimates:** "Online estimate" tick (builder → Job settings) and chip on the list; wizard enquiries are born ticked. Enquiry sources gain Real estate and Post card; a customer wizard enquiry with no recorded arrival is set to Direct. "Estimate booked" / "Not interested" are an office MARK beside the status (not a status); Not interested stops our follow-up cards and messages and tells the customer nothing.
- **Payments notes:** dated notes per job on the table, the By-job-stage cards and the job panel.
- **Past end date:** a job past its work order's end date with money on no sent invoice is flagged on Payments, on CRM Today (Money) and on the Schedule.
- **Write-offs:** write off the unpaid balance of one invoice with a reason; shown as Written off; comes off Still owing and off profit (ex GST). No undo.
- **Cash price:** a cash payment with the tick on takes the GST component of the unpaid balance off by a recorded credit note and records the rest as paid in full, in one transaction; listed under Activity → "Cash payments (GST exclusive)". The invoice's stored totals and `gst_cents` are never rewritten. The cash price always settles the whole invoice; a part payment in cash is recorded with the tick off. *How cash sales are reported for GST is a matter for your accountant; the system records exactly what was invoiced, what was taken off and what was received.*
- **Found on the way (20270327):** staff lost EXECUTE on `timesheet_day_setting()` in 20270201; the job panel calls it, so the panel showed "One list on this tab could not be loaded" on the test project. Production not checked — the read-back row says whether it was affected.

## Open points for Tom
- Past-end-date flags EVERY such job, however old (capped at the 500 most recently finished). Old closed jobs with un-invoiced money will appear; each can be dismissed. Say if you want a cut-off date.
- Not interested is per estimate, on any brand (not only Paint Home).
- "Multiple boxes on search for the same property" is parked at Tom's word.

## Proof
- Unit on the combined branch: 471 files, 4643 passed. Typecheck clean apart from the two `LayoutProps` errors this clone has without Next's generated types. Lint 0 errors, 4 existing warnings.
- e2e on the test stack (C1), combined branch, one run: **23 passed, 1 failed** — `tom-batch-3dec-money`, `-notes`, `-estimates`, `tom-batch-3dec`, `ledger-parity`, `estimates-list` all green. Separately `payments-actions` 9/9.
- The one red is `e2e/payments-full-loop.spec.ts`, which is NOT on the CI list and is stale against main: it looks for buttons named "✓ Paid $…" and "Cash or part", and main says "One-click paid" and "Record a payment". The first was corrected here and the spec then ran through deposit, send, message, paid/undo/paid, supplier, contractor and the final invoice before stopping at the second. Not fixed further.
- NOT run: the customer-journey suite (CI is the proof). NOT looked at by eye in a browser: the layout of the notes column, the cash payments section, the pills and the Schedule strip.
- The SQL has run only on the test project.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

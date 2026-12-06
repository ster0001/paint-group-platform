# Tom's batch, 3 Dec — part 1 (no migration)

**CRM**
- One date: the record offers **Follow-up date**; "Snooze until" is gone (an old live snooze shows as a removable chip).
- **Latest discussions** in the status card at the top of the customer record (last six calls, notes, messages).
- "Not this one" reads **Stop follow-up**.
- Marking a customer **Lost** removes the follow-up date and snooze, drops their reminder / quiet-quote / lapsed-estimate cards from Today, and stops the estimate follow-up messages.
- A quick **×** on a reminder: on the record's flag and on its Today card.

**Chat**
- The dock pops open and chimes once per customer message; minimising it sticks until a new message arrives.
- An email reply that lands on an estimate chat alerts the office like a typed chat line. Carries the unpushed `feat/sms-replies-into-chat` commit (text replies reach the chat and alert the office).

**Payments**
- A paid invoice shows **Received** and **Balance due — paid in full**.
- "Nothing due yet" over paid invoices reads **Paid to date · $X still to invoice**.
- Customer phone and email on the job panel and on the invoice.
- **GST-free purchase** tick on the add-cost and edit-cost forms.

**Estimate builder**
- **Walls** is the first surface tile.

## Proof
- Unit: 468 files, 4576 passed. Typecheck clean apart from the two `LayoutProps` errors this clone has without Next's generated types.
- e2e on the test stack (C1): `e2e/tom-batch-3dec.spec.ts` + `e2e/crm-desk-check-close.spec.ts` — 6 passed. Both added to the CI list. `crm-desk-check-close` was red before this branch (its fixture tripped `estimates_finish_required_when_sent`); fixture fixed.
- NOT run: the customer-journey suite, and `text-reply-into-chat.spec.ts` from the carried commit — CI is the proof for those.
- Not checked by eye in a browser: the Payments changes and the Walls tile (no e2e covers them yet).

## Not in this PR (part 2)
Write-offs, cash/GST, notes column on Payments, same-property search rows, online-estimate tick + chip, enquiry sources (real estate, post card, wizard auto-fill), "estimate booked" and "not interested", chat reminder switch, jobs past their end date flagged to invoice.

No migration. Manual test: `docs/manual-tests/tom-batch-3dec.md`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

# Main's e2e reds, 1 Dec: one app fault, nine stale specs, the out-of-area visit screen retired

Main's e2e job has been red on every run since 29 Nov (runs 46253861210, 46392711526, 46403020041: 10 to 13 failures). This reads each failure, fixes it, and parks the one that needs a ruling.

## The app fault
**The staff chat dock did not open or chime for a waiting website visitor.** Since the website chat began asking for contact details (26 Nov) the chat's own ask was the conversation's last message, so the inbox reported the chat as answered and the row showed our question, not the customer's. `lastForInbox` (`lib/agent/handoff.ts`) now skips the ask and its thank-you; `/api/agent/inbox` uses it. Unit-tested.

## Stale specs (no app change)
- `aftercare-r1-r3-r4`, `estimate-end-e9-e12`, `estimate-sequence-e2-e7`: the seeded quotes had no account. Since 26 Nov a marketing email with no account is not sent and the chat row follows the email. Each seed now creates an account and removes it.
- `out-of-area` (homepage) and `painthome-launch` test 3: the locator "Address" also matched the "Address suggestions" list. Exact match.
- `out-of-area` (typed by hand): the one-press laptop has no Continue on the first screen. The test presses the answer when there is no button.
- `success-urls` test 4: `getByRole("alert")` also matched Next's empty route announcer.
- `quote-stage-v10-s6`: expected three columns; the laptop stage has been two since 26 Nov.
- `site-chat-lead` test 2: waited for a reply that a handed-off chat does not send.
- `visit-requests` last test: took its estimate from the parked Werribee customer; now from another of the run's own.

## Retired (Tom, 1 Dec: "No, retire it")
The "We don't currently visit Werribee" screen and its message step are gone, with their test. Since the out-of-area stop (29 Nov) a customer could not reach them through the wizard. `/estimate/visit` now sends an out-of-area estimate to the page with the map; `e2e/visit-booking-api.spec.ts` test 8 proves it. Help updated (`visit-zones/staff`, `visit-booking/staff`). An older or staff-built estimate at an out-of-area address gets the map page too when its customer asks for a visit.

## Not fixed
`reach-and-chat` "the footer strip's visit door": first attempt fails with "That code has expired", passes on CI's retry (listed flaky). Cause not found.

## Proof
- Local, C1 test stack, no retries: the eleven red spec files, 63 passed / 5 failed before the second round; then out-of-area 4/4, site-chat-lead 3/3, reach-and-chat dock test green, visit-requests 4 passed / 1 skipped.
- Not run as one full suite locally. This PR's e2e job is that proof.
- No migration.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

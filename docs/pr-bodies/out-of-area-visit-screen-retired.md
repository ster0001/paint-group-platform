# Out of area has one page: the "We don't currently visit" screen is retired

Tom, 1 Dec 2026 ("No, retire it"). Follows #522, which parked the Werribee test.

- **The screen and its message step are gone** from the visit page. Since the out-of-area stop (29 Nov) a customer could not reach them through the wizard.
- **`/estimate/visit` sends an out-of-area estimate to the page with the map.** That covers an older estimate, or one the office built, at an out-of-area address.
- **The message screen stays** for the other doors that lead to it.
- **Specs:** the parked Werribee test is removed; `e2e/visit-booking-api.spec.ts` test 8 now sets up its out-of-area estimate directly (the wizard no longer lets a customer get there) and expects the map page.
- **Help:** `visit-zones/staff`, `visit-booking/staff`; the Settings line under Check an address.

## Proof
- Unit 4,571 passed / 2 skipped; typecheck and lint clean.
- Local C1, no retries: out-of-area 4/4, visit-booking 1/1, visit-requests 4/4.
- `visit-booking-api` test 8 with its new set-up has NOT run: the test project was held by main's CI run 46504286231. That spec is not on the ci.yml e2e list, so this PR's e2e job will not run it either.
- No migration.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

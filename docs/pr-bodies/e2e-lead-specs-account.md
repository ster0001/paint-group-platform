# e2e: the two lead-automation specs seed a lead the way the product makes one

Main's e2e has been red on two tests since #512 (every marketing send carries its opt-out):

- `e2e/customer-journey/lead-sequence-l1-l3.spec.ts` — L2 reaches the anonymous lead's page…
- `e2e/customer-journey/nurture-l4-r5.spec.ts` — 1 · L4 names the showcase job in their suburb

Seen in the live log of main run 46241904054 (commit 2d19615). That log shows only part of the run, so there may be other reds this does not touch.

## Why
Since #512 a marketing email with no customer account is not sent: it has no unsubscribe link to carry. Both specs seeded a lead estimate with no account, so the L2 / L4 email was suppressed and the chat message that rides with it was never written. A real lead has an account: `/api/wizard/submit` finds or creates one from the captured email (`ensureAccountAndProperty`).

## Fix (specs only, no product code, no migration)
- Both specs seed the lead with an account and remove it afterwards.
- L1–L3 also asserts the L2 email was not suppressed and carries "Unsubscribe".

## Proof
- Lint and typecheck clean.
- **Not run locally:** the run lock REFUSED (held by CI run 46241904054, 57 minutes in). This PR's e2e job is the proof. It is also the first e2e run that includes the out-of-area stop (#513, #514), whose own main runs were cancelled in the queue.

## For Tom: one product gap, not changed here
If a lead ever has no account (the account link at submit is best-effort), the lead sweep claims the step first, the email is suppressed, the chat message is skipped, and nothing retries. That lead silently never gets that follow-up. Say if you want the chat message to post anyway, or the step left unclaimed.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

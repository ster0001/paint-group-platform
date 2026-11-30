# Paint Home: the footer's Services links open the address box, not the estimator

Tom, 30 Nov 2026: "make sure all links on the paint home website to the old wizard form are removed. When clicking links in the services [column] in the footer they all link to the old wizard."

## What was wrong
The four Services links in the Paint Home footer (Apartments & units, Interiors, Exteriors, Bigger jobs), on every Paint Home page, opened `/estimate` with no address. For anyone who had used the estimator before, that reopened their last half-finished estimate ("Welcome back") instead of starting a price.

I crawled the home page, `/work`, a job page, Privacy, Terms, Warranty and the not-found page on the live site: those four were the only links straight into the estimator.

## Fix
All four now go to the address box at the top of the home page (`/#top`), which is how every other "See my price" on Paint Home starts. No Paint Home page links straight into `/estimate` any more. One file (`Footer.tsx`), no migration.

## Reading to check
"The old wizard" is my reading of what you saw: the estimator opened without an address, or resuming an earlier draft. If you meant a different screen, tell me which and I will look again.

## Side effect
Leads from these links used to be tagged `painthome_home_footer`. They now arrive through the hero box and are tagged as hero leads.

## Not changed, but noticed
On Paint Home pages other than the home page, the nav and call-bar **See my price** buttons and the footer's Reviews and Questions links are bare `#top` / `#reviews` / `#faq`, so they do nothing there. Say if you want those pointed at the home page too.

## Proof
- New test, written first: `e2e/marketing/painthome-launch.spec.ts` test 3, anonymous visitor, phone and laptop.
- Typecheck, `eslint --max-warnings 4` and the marketing unit tests pass.
- Seen on the built app against the test stack (`painthome.localhost`): on the home page, `/work`, Privacy, Terms, Warranty and the not-found page there are 0 links into the estimator and all four Services links are `/#top`; clicking **Interiors** from `/work` lands on the home page with the address box in view.
- **e2e NOT run locally:** the run lock REFUSED (held by CI run 46392711526, 42 minutes in). The spec is on the CI list, so this PR's e2e job is the proof.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

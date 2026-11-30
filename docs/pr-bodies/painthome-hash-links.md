# See my price, Reviews and Questions work from every page

Follow-up to #520 (Tom, 30 Nov 2026: "yes fix please").

## What was wrong
On pages other than the home page (the jobs page, a job, Privacy, Terms, Warranty, the not-found page), these links pointed at a section of the page you were already on, so they did nothing:
- **See my price** in the nav, and in the bar at the bottom of a phone
- **Reviews** and **Questions** in the footer

## Fix
Off the home page they now open that part of the home page (`/#top`, `/#reviews`, `/#faq`). On the home page they are unchanged. The Paint Group and business sites use the same nav, call bar and footer, so they are fixed too (including the Paint Group footer's "For business"). No migration.

## Proof
- `e2e/marketing/painthome-launch.spec.ts` test 3 extended first: every Paint Home page, phone and laptop.
- Typecheck and `eslint --max-warnings 4` pass.
- Seen on the built app against the test stack (`painthome.localhost`): on `/work`, Privacy, Terms, Warranty and the not-found page all five links name the home page and no bare section link is left; clicking **Questions** from Privacy lands on the home page at Common questions.
- **Not seen:** the Paint Group and business sites were not opened; they share the components.
- **e2e NOT run locally:** the run lock REFUSED (held by CI run 46392711526, 51 minutes in). This PR's e2e job is the proof.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

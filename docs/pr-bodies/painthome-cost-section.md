# Paint Home home page answers "how much does it cost to paint my house"

Tom, 29 Nov 2026. No migration. `lib/pricing/**` untouched.

## What changed

1. **A cost section on the Paint Home home page** (`#cost`, straight after the three job cards). Heading: "How much does it cost to paint a house in Melbourne?". Under it, every job ticked **Show on Paint Home** that has a price range, grouped Inside / Outside, lowest first, each linking to its own page. The ranges are the jobs' own: no average, no "from" figure, never one number, never "exact". Paint Home only; with no priced job the section is not drawn.
2. **An eleventh FAQ question,** "How much does it cost to paint my house?", which also goes into the page's FAQ schema. The FAQ holds twelve now (was ten).
3. **The words are editable:** Settings → Paint Home website → the words → "What it costs (Paint Home)". Defaults live in code and are used when nothing is saved, so no SQL.

## Not changed

- **The page title, description and H1.** That wording is Tom's (D6) and is already editable in the same screen. The title is the strongest single signal for this search; suggested: "How Much Does It Cost to Paint My House? See Your Price Online | Paint Home".
- The heading is a question, which Paint Home's other headings avoid by rule. It is the search phrase, so it stays a question; change it in Settings if the tone matters more.

## Proof

- Unit: 468 files, 4,567 passed, 2 skipped. Typecheck clean. Lint 0 errors, 4 warnings (the same four as `main`).
- **e2e has NOT run locally.** `e2e/marketing/painthome-seo.spec.ts` gained test 9 for this (the section lists a ticked fixture job with its range, not an unticked one; the question is in the FAQ and its schema; the homes site has no such section), and `painthome.spec.ts` now expects eleven FAQs. The run on 29 Nov was refused: CI run 46253861210 holds the test project. This PR's own e2e job is the proof (the SEO spec is on the CI list). The same lock has meant the P9 tests added in #517 have not been seen green either.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

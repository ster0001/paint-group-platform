# Paint Home sitemap test: a ticked job belongs in the sitemap

Main's e2e went red on `painthome-launch.spec.ts:41` (run 47638985321). The site is right; the test was stale.

- **The stale line.** Test 2 asserted the Paint Home sitemap names no job page. That was ruling P9; since P9 was replaced (29 Nov 2026) a job ticked "show on Paint Home" is Paint Home's own page and is listed. It only failed now because a ticked job (`look-2921a4`) is sitting in the test project.
- **What it asserts instead.** A job page has one home: every job the Paint Home sitemap names is absent from the Paint Group sitemap. True whether the test project holds none or several. (`painthome-seo.spec.ts` test 3 already proves a ticked job is listed and an unticked one is not.)
- **The leak.** `e2e/_look-showcase.spec.ts` (look-only, not on the CI list) deleted its published job on its last line, so a look that stopped half-way left it. The delete now runs in `finally` and throws if it fails.

No app code, no migration, no help file.

## Proof
- typecheck clean; lint clean on both files.
- Local e2e REFUSED once: the test project is held by main CI run 47916778643. Not retried. This PR's own e2e run is the proof (`painthome-launch.spec.ts` is on the CI list).

## Left
- The row `look-2921a4` is still in the test project. Harmless to the fixed test; not deleted by me.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

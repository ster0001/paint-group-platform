# Wizard surfaces screen: a tap takes a surface out, and says so (Tom, 8 Dec) — no migration

## Why
Tom: enquiries from the Paint Home wizard keep choosing window frames and cornices. Read-only on production, last 30 days: of 21 interior enquiries, 11 had the full pre-ticked set, 5 were cornices only, 3 cornices + window frames, 1 ceilings + cornices, 1 everything but ceilings. Not bots (23 connections, 21 phones, 1–4 minutes each). The surfaces screen pre-ticks every chip, but its line said "Tap a surface and watch it paint in" — customers tapped what they wanted and switched it off. Cornices have no chip, so they were always left.

## What changed
1. The line reads "Everything is included. Tap anything you don't want painted."
2. On that screen a ticked chip is a solid tick; a tapped-out chip is dashed, struck through and says "Not painting".
3. The cornices go with the ceilings (`paintedSurfaces`).
4. With nothing ticked, Continue waits and says why; `quickLookToState` never writes an empty surface list.

Phone and laptop share the screen, so both change. The data model (`quick.excluded`) is unchanged. The nine affected enquiries are NOT corrected — their scope needs checking by hand.

## Proof
See the session report for unit, lint and e2e results.

Manual test: `docs/manual-tests/wizard-surfaces-tap-8dec.md`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

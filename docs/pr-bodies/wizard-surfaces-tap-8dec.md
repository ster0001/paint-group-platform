# Wizard surfaces screen: the customer ticks what they want (Tom, 8 Dec) — no migration

## Why
Tom: enquiries from the Paint Home wizard keep choosing window frames and cornices. Read-only on production, last 30 days: of 21 interior enquiries, 11 had the full pre-ticked set, 5 were cornices only, 3 cornices + window frames, 1 ceilings + cornices, 1 everything but ceilings. Not bots (23 connections, 21 phones, 1–4 minutes each). The surfaces screen pre-ticks every chip, but its line said "Tap a surface and watch it paint in" — customers tapped what they wanted and switched it off. Cornices have no chip, so they were always left.

## What changed
Tom, after the first version (which kept the ticks and reworded): "have the customer tick all the areas they want painted instead … that's what customers are expecting … both in desktop and mobile view".
1. Choosing a job starts the surfaces screen with NOTHING ticked. Heading "What do you want painted?", line "Tap everything you want painted."
2. An **Everything** chip ticks the lot in one tap (and clears it).
3. Continue waits until something is ticked, and says why.
4. The cornices go with the ceilings (`paintedSurfaces`); `quickLookToState` never writes an empty surface list.

Phone and laptop are the same screen, so both change. The staff-only older layout (`QuickLook.tsx`) is untouched. The data model (`quick.excluded`) is unchanged; one optional flag `quick.surfacesPicked`. Every e2e walker that relied on the pre-ticked set now calls `ensureSurfacesTicked`. The nine affected enquiries are NOT corrected — their scope needs checking by hand.

## Proof
See the session report for unit, lint and e2e results.

Manual test: `docs/manual-tests/wizard-surfaces-tap-8dec.md`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

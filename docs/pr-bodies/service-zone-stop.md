# Out of our area = no online quote, and a page with the map

Tom, 29 Nov 2026: "I haven't fixed a radius for Paint Group. Put a stop on any customers being able to organise a quote if they are out of our zone (the same as the distance we travel for estimates). As soon as they put their address in, if it is out of our zone, take them to a page which says we aren't in their area yet with a map of our current operating area."

## What changed
- **The zone is the visit zones list** (Settings → Company → Visit zones). A suburb marked **Out of area**, or any address outside Victoria, is out. Zones 1 to 5 and Pre-arranged are in. A Victorian suburb the list does not know is NOT turned away (it still raises the amber "unmapped suburb" item when a visit is asked for).
- **The stop happens at the address**, for customers on both shopfronts:
  - picking an address on the homepage (hero, closing box, job pages);
  - picking an address on the estimator's first screen;
  - typing the suburb and postcode by hand and tapping Continue.
- **The page** `/estimate/not-in-your-area`: "We aren't in your area yet", and a map with every covered suburb shaded, drawn from the live list (484 suburbs on the test project). Move a suburb in Settings and the map and the stop both follow. Nothing about the address is in the URL.
- **It cannot be skipped**: the submit route asks the same question again and answers with the existing out-of-area screen.
- Staff in the internal wizard keep the inline note and are not redirected.
- If our own read of the list fails, nobody is turned away; the failure is reported.

## No migration
Nothing to paste.

## Proof
- Unit: `lib/visits/operatingArea.test.ts` (14 tests: in, out, interstate, unmapped, failed read, the guardrail, the map model). Full unit suite 4,548 passed; typecheck (via `next build`) and `eslint --max-warnings 4` clean.
- Seen in the browser on the test stack (built app): the page at laptop and phone width, 484 discs, labels; `/api/wizard/area-check` answered Geelong 3220 false, Glen Waverley 3150 true, Mornington 3931 true, an unknown Victorian suburb true, an empty suburb 400.
- **e2e NOT run locally.** `e2e/customer-journey/out-of-area.spec.ts` (written first, anonymous customer, four tests) was REFUSED twice by the run lock: the test project was held by CI run 46241904054. It is in `e2e/customer-journey`, so this PR's own e2e job runs it. That run is the proof; read it before merging.

## Not verified / for Tom
1. **The real map under the shading.** Where `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY` is present the shading is laid over a Google map (streets, the bay). The test stack has no key, so only the plain drawing was seen. If the key's website restrictions do not include paintgroup.com.au and painthome.com.au, the page quietly keeps the plain drawing.
2. **Pre-arranged suburbs count as in the zone** (we do travel there, by arrangement). Say if they should be stopped too.
3. The page has no "tell me when you reach my area" form. Out-of-area people are no longer saved as leads at this point, because they never reach a contact screen.
4. Estimates that already exist for an out-of-area address are untouched.

Manual test: `docs/testing/service-zone-stop-manual.md`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

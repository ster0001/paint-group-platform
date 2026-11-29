# Out-of-area stop: manual test (29 Nov 2026)

No migration. Uses Settings → Company → Visit zones as it stands.

1. **Homepage, out of area.** On paintgroup.com.au type `10 Moorabool Street Geelong` and pick the suggestion. You should land on **We aren't in your area yet** with a map; the shaded part is Melbourne's covered suburbs. The address bar reads `/estimate/not-in-your-area` with nothing after it.
2. **Homepage, in area.** Type an address in Glen Waverley and pick it. The estimator opens as before.
3. **Estimator first screen, picked.** Open `/estimate`, type a Geelong address, pick it: same page as step 1.
4. **Estimator first screen, typed by hand.** Type an address without picking, put `Geelong` and `3220` in the two boxes, tap Continue: same page. Then try `Murrumbeena` `3163`: the second screen opens.
5. **Interstate.** Pick a Sydney address on the homepage: same page.
6. **Paint Home.** Repeat step 1 on painthome.com.au: the page wears the Paint Home mark.
7. **The map follows Settings.** In Visit zones move one edge suburb to Out of area, reload the page, and its patch is gone. Move it back.
8. **The real map.** If the page shows streets and the bay under the shading, the Google browser key accepts this site. If it shows the plain drawing, add the site to the key's website restrictions (Settings → Movements shows whether the key is present).
9. **Staff.** In the internal `/wizard`, an out-of-area address shows the inline note and does not leave the page.

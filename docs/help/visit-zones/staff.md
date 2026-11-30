---
feature: visit-zones
role: staff
title: Decide which suburbs can book a site visit, and in which zone
summary: Settings → Visit zones is the list of every Victorian suburb with its status — a bookable zone, pre-arranged, or out of area — the far-edge tick, who covers each zone, and a box to check what a customer at any address would be offered.
verified_at_commit: 857c0e4f15b5a63358f101dc7440da29a82fa976
---

## What this is for
When a customer asks for a site visit, their property address decides what they see: the free times in one of the five zones, a request-a-time form (pre-arranged areas), or the page that says we are not in their area yet, with the map (out of area). This screen is where that decision lives. Change a suburb here and the next customer gets the new answer straight away.

## Before you start
- You are signed in as office staff. Open **Settings → Company → Visit zones**.
- The list was seeded from the approved zone map (draft 2, 5 October 2026) and your suburb rulings. Rows you ruled on show **Reviewed: Yes**; the rest were placed by the map outline and show **Not yet**.

## Steps
1. **See who covers each zone.** The five cards at the top show each zone, how many suburbs it holds, and the estimator whose week it books into. Pick a name in the drop-down to change it. A zone has one estimator at a time.
2. **Find a suburb.** Type a suburb or postcode in the search box, or tap a filter chip (Zone 1 to 5, Pre-arranged, Out of area, Not yet reviewed, Far edge).
3. **Move a suburb.** Change the status drop-down on its row. The message under the list confirms it, and the change is live for the next customer.
4. **Move several at once.** Tick the rows, then use **Move selected to…**.
5. **Mark the far edge.** Tick **Far edge** on a suburb at the outer edge of Zone 3 or Zone 4. A far-edge Zone 4 visit is never offered back to back with a far-edge Zone 3 visit.
6. **Approve in bulk.** Filter to **Not yet reviewed**, look down the list, then tap **Approve everything shown**. Approving changes nothing but the Reviewed mark.
7. **Add a suburb.** Fill in suburb, postcode and status under **Add a suburb**. Suburb and postcode together make the row: Glen Waverley 3150 (Zone 1) and Wheelers Hill 3150 (Zone 3) are two rows.
8. **Check an address.** Type a suburb and postcode under **Check an address** and tap **Check**. It tells you exactly what a customer there would be offered right now. This never records anything.
9. **Answer an unmapped suburb.** If a customer types a Victorian suburb the list does not know, they are sent to request a time and an amber box appears at the top of this screen (and a **Suburb** card on CRM Today). Choose **Add as…** to give it a status, or **Dismiss** if it was a typo. Both clear the Today card.

## What the colours and labels mean
- **Zone 1 to Zone 5** — the customer books one of that zone's slots.
- **Pre-arranged** — no calendar; the customer asks for days that suit and you confirm a time.
- **Out of area** — no online quote at all (since 29 Nov 2026). As soon as a customer enters an address in an out-of-area suburb, or anywhere outside Victoria, on the homepage or in the estimator, they are taken to a page that says **We aren't in your area yet** with a map of where we work. An older estimate that already exists for an out-of-area address goes to the same page when its customer asks for a site visit (since 1 Dec 2026): no calendar, no time request and no message box.
- **The customer's map** is drawn from this list: every suburb that is a zone or pre-arranged is shaded. Move a suburb in or out of **Out of area** and the map and the stop both change for the next customer.
- **Far edge** — the outer-edge suburbs of Zone 3 and Zone 4 that are kept apart in the day.
- **Reviewed: Not yet** (amber) — placed by the map outline, not yet looked at by you.
- **Amber box at the top** — suburbs customers typed that are not in the list, waiting for a status.

## If something goes wrong
- **A red line says the zones could not be loaded.** The database is behind the app. Run the newest migration, then reload.
- **A suburb is not in the list.** Add it under **Add a suburb**. If a customer already hit it, it is in the amber box; adding it there also clears the Today card.
- **The same suburb name is in two places.** That is two postcodes with one name (Hillside 3037 near Sydenham, Hillside 3875 in Gippsland). Each row is its own decision.

- **A customer says they were turned away but should not have been.** Check their suburb and postcode under **Check an address**. If it says Out of area, change the suburb's status; they can then enter the address again. A suburb the list does not know is never turned away: it shows in the amber box instead.

## Related
- `estimator/staff` — the online estimate the customer books from.
- `crm/staff` — CRM Today, where the unmapped-suburb card appears.

---
feature: scheduling
role: staff
title: Offer a job to a painter and manage the booking on the scheduling board
summary: How the Schedule tab works — drag an accepted job onto a contractor's row to send a 24-hour offer, or onto an employed painter's row to assign it (several painters, one lead), handle proposals and reschedule requests, cancel or move a booking, and what the customer receives.
walkthrough: media/staff-walkthrough.gif
sources: app/pc/schedule, lib/scheduling, lib/workorder/appointmentEmail.ts
verified_at_commit: 327435ea3a
---

## What this is for
The scheduling board is where an accepted job gets a painter and dates. Every issued work order that has no booking sits in the **Unscheduled** tray, longest wait at the top. You drag it onto a contractor's row, confirm the offer, and the contractor has 24 hours to accept, propose another date or decline. Nothing reaches the customer until the contractor accepts. Once they do, the job turns green on the board and the customer gets their booking confirmation.

## Before you start
- The job must have an issued work order. Accept the estimate and issue the work order and it appears in the tray on its own. Older jobs accepted before work orders were automatic carry a label saying so.
- The contractor must be onboarded under **Contractors** in the sidebar and show a **READY** chip on their row. A contractor with lapsed insurance cannot be offered a job; the board refuses.
- Know the final walkthrough date and time. The offer sheet will not send until you either confirm the walkthrough with the client or tick that no walkthrough is required.
- Open the board from **Projects** in the sidebar, then the **Schedule** tab (the address is /pc/schedule).

## Steps

### Sending an offer
1. Open **Projects → Schedule**. The tray on the left lists **Unscheduled** jobs: reference, finish chip, title, address, estimated days and hours, and the contractor's price. **They are ordered by how long they have been waiting** — the job accepted longest ago is at the top, the most recently accepted at the bottom, so the next one to book is always the first one you see. The **search box above the list** narrows it by title, reference or suburb; clear it to see them all again. Each contractor has a row on the timeline with a capacity chip such as **0/1 ON**. Use **2W / 4W / 8W**, **Zoom** and **Jump to** to move around, and **Contractors** to filter by tier or hand-pick rows. **Ready for work only** hides contractors without current insurance — employed painters always stay on the board, because they are assigned rather than offered.
   ![](media/staff-01.png)
2. Drag the job card onto the contractor's row, landing on the start day. **While you drag, the day you are over lights up with its date (for example THU 24 SEP), and the card under your pointer shows the start and end it will book** (in working days), so you can see you are on the right day before letting go. If the row turns red, that contractor has blocked those days out; you can still send, but they told you they are unavailable.
3. The **Send this offer?** sheet opens. Check the job, contractor and dates. **The start date is a date box you can change**: if the drop landed a day out, fix it here rather than dragging again. A date the painter does not work moves to their next working day, and the end date follows. Adjust **Length** with − and +, and read **Their price**. Add a **Note for the contractor** if there is something they must know before accepting; they see it on the offer. Tick **Quality check required on this job** if the job needs one.
4. Confirm the **Final walkthrough** with the client: enter the date and time, or tap the suggested date (the last day on site) and add the time. If the job has no customer walkthrough, tick **Walkthrough not required** instead. The sheet will not send without one of these.
   ![](media/staff-02.png)
5. Tap **Send offer**. The toast reads "Offer sent — the contractor has 24 hours to respond." The job leaves the tray and appears on the row as an amber hatched block with a countdown, and the walkthrough shows as a **WALK** pin.
   ![](media/staff-03.png)
6. Click the block at any time to see its details: dates, reference, price, finish and **Expires in**. From here you can **Cancel this offer** with a reason, which returns the job to the tray, or **Open the job — stage view**.
   ![](media/staff-04.png)

### Who to offer it to: the traffic light on every lane
1. Every lane carries the painter's status in words — **GREEN**, **YELLOW**, **NEW**, **ORANGE**, **RED** — and the lanes are in that order, Green first (Yellow and New together). You still choose; nothing is offered automatically.
2. **RED · NO OFFERS** means an offer to them will be refused until the owner records "Spoken with, offers allowed" on their page (Contractors → name → Status and bonus). The re-offer picker on PC Command leaves them out for the same reason.
3. A Red employed painter cannot be set as lead on a new job either — same clearance.

### When the contractor proposes a different date
7. A proposal appears at the top of the tray under **Needs your decision**, with the contractor's name, **PROPOSED A NEW DATE**, the date they want and their note. Ring the customer first, then tap **Approve** or **Reject**. The amber countdown on this card is your clock, not theirs; it turns red when overdue.
   ![](media/staff-05.png)
8. **Approve** books the job on the proposed date: the block turns green and the toast reads "Approved — the new date is locked in." **Reject** releases the job back to the tray so you can offer it to someone else.
   ![](media/staff-06.png)

### When the contractor accepts
9. The block turns green (**Accepted**). The customer's booking confirmation email goes out at this point, using the template under **Settings → Messaging**: painter's name, the start window, and the walkthrough date and time if booked. When a booking is created by approving a proposal instead, the overnight sweep sends the confirmation.

### When a booked contractor asks to move the job
10. The request appears under **Needs your decision** as **WANTS TO MOVE THE JOB**, showing the current date, the date they want and their reason. Ring the customer, then tap **Approve** to move the job or **Keep original** to refuse. The toast for a refusal reads "Refused — the job stays on its original date." The contractor sees the outcome on their job page.
    ![](media/staff-07.png)

### Cancelling or moving a booking
11. Click a green block, type the reason (it goes on the record), then tap **Cancel this booking**. The job returns to the tray with a red **WE CANCELLED** note, and the contractor loses the booking, so give them a call too.
    ![](media/staff-08.png)
12. To reassign, drag an existing block onto another contractor's row. The **Move this booking?** sheet opens; confirming cancels the old booking and sends a fresh 24-hour offer to the new contractor.

### Changing the finish date of a job under way
A job in progress (a cyan block) cannot be dragged: the painter has started, so its start date stays where it is. Its last day can still move.
1. Click the job's block. The sheet shows **Finish date — the job has started, so the start stays**, with a date box holding the current last day.
2. Pick the new last day. The line underneath reads **Last day …**; if you picked a day the painter does not work (a weekend, unless they work Saturdays or Sundays), it moves to their next working day and says so.
3. Tap **Save finish date**. The message reads "Finish date moved to … The final walkthrough moved with it." The block on the board grows or shrinks to the new day.
The booking, the job's own dates, the painter's job page, their Google Calendar and a booked final walkthrough (same time, new day) all follow. The same box is on a green (accepted) block's sheet when only the last day needs to change. A date before the job started is refused: "That's before the job started — pick a later day."
For a job with employed painters, open each painter's block and change the second date of **… days on this job**; once the job is running and their first day has passed, their start date box is locked.

### When an offer lapses
13. An offer not answered within 24 hours is withdrawn on its own. The tray shows a banner, "1 offer came back to you", and the job card carries an amber note naming the contractor who did not accept. Offer it to someone else.
    ![](media/staff-09.png)

### Blocking days out
14. Tap **+ Block out days**, or drag across empty space on a contractor's row, choose the contractor and days, add an optional reason and tap **Block them out**. The contractor sees the block in their calendar. Office blocks can be removed from the block's detail sheet; days the contractor blocked themselves can only be cleared by them.

### A second visit on a job already booked
Sometimes a painter has to break off a job for a day or two — a small job in between — and come back to it later. The job needs a **second run of days** on the board, not a new booking.
1. Drag across **empty space** on the painter's row, over the days of the return visit. The sheet that opens has three tabs at the top: **Block out**, **Extra visit** and **Hold**. Tap **Extra visit**.
2. Under **Which project**, type two or more letters of the job's reference, title, address or the customer's name. Every project is searched, whatever its status — a finished job counts, for a touch-up — and open jobs list first. Tap the result; **Change** picks a different one. With the box empty, the jobs already on this painter's row are offered as quick picks. You can add as many visits to a row as you need, for the same project or different ones.
3. Add a note if it helps ("back to finish the ceilings") and tap **Add the visit**. The job appears on the row in its colour (green, or cyan while in progress), labelled **EXTRA VISIT** with a dotted left edge. The painter sees the days in their portal calendar; on a project they are not otherwise on, the day shows as **Extra visit** with your note.
4. Drag the visit along the row to move it (**Move this visit?** → **Move visit**). Click it and tap **Remove this visit** to take it off; the job's own booking is untouched. An extra visit does not change the painter's price — it is more days on a job they already have.

### Holding days while the client decides
When a client is close to saying yes and you want to keep the painter's week for them, **hold** the days. A hold is internal: it is bright pink on the board, the painter never sees it, and nothing is sent to anyone.
1. Either drag across empty space on the painter's row and tap the **Hold** tab, or drag the job from the tray onto the row as usual and, on the **Send this offer?** sheet, tap **Hold these dates instead — waiting on the client**.
2. From the empty-space sheet you can pick the job the client is deciding on under **Waiting on which job** (or leave it as **No job yet** for a lead with no work order) and add a note ("Sarah confirming by Friday"). Tap **Hold these days**.
3. The row shows a **bright pink block** reading **HELD · WAITING ON CLIENT**. It is a reminder that something has to happen with it. A week before the first held day it also appears on **Today** as **Held dates** so it is not forgotten.
4. When the client says yes, click the pink block and tap **Book it now** — the usual offer or assign sheet opens on the held dates. Booking the job (to this painter or anyone else) clears the hold on its own.
5. When the client says no, click the block, type a reason if you like, and tap **Release this hold**. The days are free again. A hold can also be dragged along its row to other days.
6. Dropping a different job onto held days is allowed: the ghost reads **DAYS HELD — DROP TO BOOK OVER THE HOLD** and the sheet says so. The hold stays until you release it.

### Assigning a job to an employed painter
15. A row that reads **EMPLOYEE** belongs to one of Paint Group's own painters. They are never offered a job — you assign it. Drag the job onto their row exactly as you would for a contractor. The sheet reads **Assign this job?** and shows the time budget (days and hours) instead of a price. Confirm the final walkthrough with the client as usual, then tap **Assign job**.
16. The job goes straight into their calendar: a green block with a **dashed outline** and **NOT YET SEEN** until the painter opens it and taps **Accept**. Nothing waits on that tap — the customer's booking confirmation goes out now, and the painter gets a text and email telling them to open the work order and tap Accept.
17. To put more than one painter on the job, click the block and use **Add a painter**. Each painter gets their own block on their own row, with a **1 OF 3** style chip. Exactly one painter is the **lead** — the ★ on their block — and the lead is the name the customer sees. The first painter you drop is the lead; change it from any crew member's block with **Make … the lead painter**. Each painter's days are their own: open their block and use the **… days on this job** date pair to change when they start and finish, then **Save days** — the two painters need not be on site over the same days. The job's span follows the crew (earliest start to latest finish), and the painter is texted to accept the new days. If the new days clash with another booking or time off, type an override reason first.
18. To move one painter's days, drag their block along their row: **Move these days?** → **Move days**. Their Accept is cleared and they are told to accept again. To take a painter off the job, open their block, type a reason and tap **Take … off this job** — future days only; anything they have already ticked stays on the job. The lead cannot be taken off while others remain: name another lead first.
19. If the painter is already on another job, or is on leave, an RDO or sick those days, the sheet refuses and names the other job or the kind of day. Type an **Override reason** and assign again if you mean it — the reason goes on the job's event log.

- **View estimate from the tray.** Every card in the Unscheduled tray carries a **View estimate ›** link to the builder; pressing it never starts a drag. The builder's top-left link then reads **Back to the schedule** and returns you to the same window of dates, with the board scrolled to where you left it — the same for **Open the work order** on a booking's sheet.
- **Their price follows the builder's contractor rate until the job is sent out.** Open the accepted estimate's revision (Revise scope), change **Contractor rate ($/hr)** in the job settings and press Save: the message says *painter's price updated*, and the tray card and the **Their price** line on the offer sheet show the new figure. Any revision changes on the job are repriced at the same rate. Once a painter has the job (offered, accepted or assigned), the rate they were given stands: the save says *painter already has this job, their price unchanged*.
- **Days are working days.** A job's span on the board is counted in working days: weekends are skipped, so a 7-day job dropped on a Monday ends the following Tuesday, and the booking sheet says so under the dates. A painter who has ticked "works Saturdays" or "works Sundays" on their profile keeps those days. The suggested final-walkthrough date is the last working day on site.

## What the colours and labels mean
- **Amber hatched block with countdown** — offered, waiting on the contractor (24 hours).
- **Green block** — accepted; the booking is confirmed and the customer has been told.
- **Green block, dashed outline, NOT YET SEEN** — assigned to an employed painter who has not yet tapped Accept. **★** marks the lead painter; **2 OF 3** says how many painters share the job.
- **Cyan block** — the job is in progress.
- **Grey hatched block** — contractor unavailable (blocked out by them or by the office).
- **Bright pink block, HELD · WAITING ON CLIENT** — the office is holding these days while the client decides. Not a booking; the painter cannot see it. Book it or release it.
- **A job's colour with a dotted left edge, EXTRA VISIT** — a second run of days on a job the painter is already booked on.
- **Needs your decision** card, amber border — a proposal or reschedule request waiting on you; **red border / OVERDUE** — you have not answered within the time shown.
- **WE CANCELLED — …** (red) on a tray card — the office cancelled a booking; the reason follows.
- **… DIDN'T ACCEPT WITHIN 24 HOURS — MOVED BACK** (amber) on a tray card — the offer lapsed.
- **READY** on a contractor row — insurance valid, can be offered work. **SUSPENDED** — cannot be offered work. **EMPLOYEE** — one of our own painters; jobs are assigned, not offered.
- **Past end date — to invoice (N)**, amber strip above the board — jobs whose finish date has passed with part of the job not yet on a sent invoice (since 3 Dec 2026). Press a job to open it on the Payments page, check it is finished, and send the final invoice. The strip is not shown when there are none.
- **Amber outline with Invoice?** on a block — the same job, when its block is in the dates on screen. Press **Invoice?** to open it on the Payments page. If the job is still running, change its finish date from the block and the mark goes.
- **0/1 ON**, **2/1 OVER** — jobs on the row against the painters on their crew; OVER means they are double-booked.

## If something goes wrong
- **"This contractor has blocked these days out."** You can still send, but expect a decline or a proposal. Better to pick different days or another row.
- **The send fails with a message about the walkthrough.** Enter both a date and a time, or tick **Walkthrough not required**.
- **The contractor cannot be offered a job.** Check **Contractors** in the sidebar: their insurance has lapsed or they are suspended. They upload a new certificate in their portal profile.
- **A pink hold is still there after the job was booked.** It clears on its own only when the job it names is booked. A hold with no job, or one for a different job, is released by hand from the block.
- **A job you expected is not in the tray.** It has a live offer or an accepted booking already (look along the rows), or its work order has not been issued.
- **"This job has started, so its start date stays."** You tried to move the start of a running job. Change the finish date from the job's block instead.
- **The customer did not get a confirmation.** Check **Settings → Messaging** is configured and the automation is on; the overnight sweep resends anything missed.

## Related
- [Reconcile and pay contractor invoices](../self-invoicing/staff.md)

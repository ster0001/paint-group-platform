# Manual test — a painter sees nothing about a bonus until one is approved (9 Dec 2026)

Before you start: no migration. For the induction wording to change on production, run the induction seed once after the merge (the last step).

## A contractor on Green
1. Sign in as a contractor who is on Green and open **Home**.
   - The **Your status** card reads **Priority jobs · Paid in 3 business days**. The words "Bonus eligible" are gone.
2. Tap the card. On **My status**:
   - The **Clean jobs in a row** card shows the streak and their best. There is no **Next bonus review** line and no "3 of 4" pill.
   - **What you get on Green** lists Priority on new jobs, Paid within 3 business days of sign-off, Quality checks only when we choose.
   - Tap a job dot for a job under 16 hours: it shows the hours only, with no "not for a bonus" note.
   - Open **How the colours work**: the Green row has no bonus wording.

## A painter on another colour
3. Sign in as a painter on Yellow, Orange, Red or New. **What you get** shows the Green lines greyed with "Unlocks on Green"; none of them mentions a bonus.

## An employed lead painter on Green
4. Home card reads "N clean jobs in a row". **What you get on Green** shows **Quality checks only when we choose**.

## What has not changed
5. Office side: PC Command → Contractors still counts bonus reviews due, and the painter's page still shows the bonus counter and the reviews, with Tell Tom / Approve / Decline.
6. Approve a bonus: the painter still gets the text with the amount, and **Invoicing** still shows **Bonus approved — Claim now** (an employee: "It will be in your next pay run").

## Induction (after the seed)
7. Run `SEED_ALLOW_PRODUCTION=1 npx tsx scripts/seed-induction.ts --prod` from the main checkout.
8. Open a painter's induction, Module 6: tick line 4 starts "Green: priority on new jobs, paid within 3 business days of sign-off. Yellow: normal." Module 11's slides stop at Expenses.

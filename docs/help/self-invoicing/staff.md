---
feature: self-invoicing
role: staff
title: Approve and pay contractor invoices on Payments → Contractors
summary: What the office sees when a contractor submits an invoice or progress claim, how the figures are drafted and reconciled to the job, and how Approve, Paid (with the bank reference and date) and the remittance work on Payments → Contractors.
walkthrough: media/staff-walkthrough.gif
sources: app/invoicing, lib/invoicing
verified_at_commit: 1eea2f4e0b
---

## What this is for
Contractors do not type invoices. The platform drafts each one from the job: the offer amount on the work order, plus approved variations, minus credits and any deduction the office set, minus what the contractor has already claimed. The contractor checks and submits; the office approves and records the payment. Nothing here moves money. The bank transfer happens in your banking, and **Paid** records it and sends the contractor a remittance advice.

## Before you start
- Open **Payments** from the sidebar and press the **Contractors** card. The address is /invoicing?tab=con. (Old links to the Payables tab land here.)
- Any manual deduction on a variation (a credit for scope removed after work started) must be set on the job before the contractor can submit. Until it is, their submit is held with "the office is finalising a pay adjustment".
- Have your bank reference ready if you want it on the remittance: **Paid, with reference…** asks for it and the payment date.

## Steps
1. Open **Payments → Contractors**. The card shows how many invoices wait for approval and what is approved to pay. The rows are in sections, worst first: **Past the pay-by date**, **To approve**, **Approved, to pay**, **With the contractor**, **Paid**. Each row has the company and invoice number, the job's address and stage, and what the customer has paid on that job. A progress claim says **claim 25%** under the invoice number.
   ![](media/staff-01.png)
2. Check the invoice against the job: the offer amount on the work order, the approved variations, and any deductions (press **Query** to message the painter on the work order). If the figures come from the job (a variation or its deduction), fix it on the job. If the invoice itself is wrong (the wrong job, the wrong amount on a claim, lines that do not match the work), press **Decline**, write the reason for the contractor and press **Decline invoice**. The row moves to **With the contractor** with your reason on it, the contractor is sent a text with the reason, and they fix it and send it again under the same invoice number.
3. Press **Approve**. The row moves to **Approved, to pay** and a bar at the bottom offers **Undo** for a few seconds. The contractor sees **Approved — payment coming**.
   ![](media/staff-02.png)
4. Make the bank transfer in your banking. Then press **✓ Paid** to record it as paid today, or **Paid, with reference…** to enter the bank reference and the date it went. The row moves to **Paid** and a remittance number is issued. The remittance advice goes to the contractor once the Undo has closed; their invoice page shows the payment date, reference and a **Download remittance advice** button.
   ![](media/staff-03.png)
5. To take back an invoice you have already approved (and not yet paid), press **Cancel invoice** on its row under **Approved, to pay**, write the reason and confirm. The approval comes off and it goes back to the contractor the same way as a declined one.
6. Press the address on a row to open the job panel: the contractor's invoices sit under **Money out and profit** with the customer invoices, the costs and the job's gross profit.

## How the figures reconcile
- **Contract work** is the contractor payment recorded on the work order when the offer was sent.
- **Approved variations** are variations the customer approved and the contractor accepted, at the contractor's rate.
- **Less —** lines are credits for scope removed. Where work had already started, the office sets the figure on the variation and it appears to the contractor as "set by the office" with your note.
- **Less previously invoiced** takes off progress claims already submitted on the same job, so a job is never invoiced twice.
- **GST** is added **on top** of the agreed amount when the contractor was registered at the time they submitted (the offer, say 38.5 hours at $65 = $2,502.50, is the ex-GST subtotal and the invoice totals $2,752.75); the document then reads **TAX INVOICE**. Unregistered contractors submit an **INVOICE** for the agreed amount with no GST. What is "left to invoice" on a job is always counted in ex-GST figures, so a registered painter's GST never eats into their agreed amount.
- Approved contractor expenses ride on their next invoice as separate at-cost reimbursement lines.
- **RCTI**: a contractor who has signed the recipient-created tax invoice agreement shows an **RCTI** chip. Their drafts wait under **To approve** and are approved by the office without the contractor submitting; the figures are set at that moment.

## What the colours and labels mean
- **To approve** (blue) — submitted, or an RCTI drafted for them: waiting on the office.
- **Approved, to pay** (orange) — approved and owed; it shows the pay-by date.
- **Past the pay-by date** (red) — approved, unpaid and past the agreed terms. Always first.
- **Paid** (green) — payment recorded; the remittance goes once the Undo has closed.
- **Green · 3 business days** — a Green painter's fast terms. **Held — reason** — the office put them back on the normal terms; **Release** undoes the hold.
- **claim NN%** — a progress claim, not a sign-off invoice.
- **Declined 11 Dec: reason** / **Cancelled 11 Dec: reason** (orange, under the invoice number) — you sent it back; it sits under **With the contractor** until they send it again. **Taken back by the contractor … to amend** — they pulled it back themselves before you approved it.
- The stage on the row (**In progress** and the others) — where the job is, so you can judge whether a claim is reasonable.

## If something goes wrong
- **The contractor says they cannot submit.** Either their company profile is incomplete (they fix it under Profile in the portal) or a variation credit is waiting on your deduction figure. Set it on the job and their button appears.
- **The amount does not match what you expected.** Compare against the work order offer and the variations on the job. You cannot edit the invoice: correct the job if the job is wrong, then **Decline** the invoice with the reason so they send it again.
- **You approved the wrong invoice.** Press **Undo** on the bar straight away. If the bar has gone, press **Cancel invoice** on the row and write the reason; do not mark it paid.
- **An invoice you were about to approve has gone from To approve.** The contractor amended or cancelled it. An amended one comes back under **To approve** with the same number; a cancelled claim is removed.
- **Decline or Cancel invoice is not on the row.** A paid invoice cannot be sent back (undo the payment first, within its window), and a **Bonus** row is changed from the painter's bonus.
- **The remittance PDF is missing.** It renders shortly after the Undo closes; refresh. If it still has not attached after a few minutes, check the error monitor.

## Related
- [Offer a job to a painter and manage the booking](../scheduling/staff.md)

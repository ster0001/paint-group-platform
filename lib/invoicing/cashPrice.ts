/**
 * The cash price (Tom, 3 Dec 2026: "when cash is recorded as a payment — the
 * GST component is removed"). Pure; the TypeScript twin of the figures
 * `invoice_record_cash_payment` (20270326) computes under the invoice lock.
 *
 *   GST taken off = the GST component of what the invoice still owes
 *                   (gst.ts `gstFromIncCents` — the one rounding rule)
 *   cash to take  = what it still owes − the GST taken off
 *
 * The server recomputes both and refuses a different amount: this module only
 * lets the sheet show the figure before the press. The invoice itself is never
 * rewritten — the GST taken off is a credit note (reason `cash_price`) and the
 * cash is an ordinary payment, so the invoice then reads paid in full.
 */
import { gstFromIncCents } from "./gst";

export type CashPrice = {
  /** What the invoice owed before (inc GST). */
  balanceCents: number;
  /** The GST component taken off — the credit note. */
  gstOffCents: number;
  /** The cash the customer hands over (GST exclusive). */
  cashCents: number;
};

export function cashPrice(balanceCents: number, gstRatePct = 10): CashPrice {
  const balance = Math.max(0, balanceCents);
  const gstOffCents = gstFromIncCents(balance, gstRatePct);
  return { balanceCents: balance, gstOffCents, cashCents: balance - gstOffCents };
}

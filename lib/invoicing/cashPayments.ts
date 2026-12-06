/**
 * "Cash payments (GST exclusive)" — the section in the Activity block of
 * /invoicing (Tom, 3 Dec 2026: "it is recorded separately as a cash payments
 * folder — GST exclusive"). Pure: the page hands over rows it already read for
 * the job money page; every sum on the section is added up HERE.
 *
 * One row per cash payment that stands (succeeded). `gstOffCents` is the
 * cash-price credit note recorded with it (invoice_record_cash_payment); a cash
 * payment taken without the tick shows none. The folder is by Australian
 * financial year (1 July – 30 June) of the day the money was received; the
 * totals are the whole year's, whatever the page chooses to list.
 */
import { CASH_PRICE_REASON, type DeriveCreditNote, type DerivePayment } from "./derive";

export type CashInvoiceRef = { id: string; number: string | null; estimateId: string };
export type CashJobRef = { estimateId: string; address: string; customer: string | null };

export type CashPaymentRow = {
  paymentId: string;
  /** Melbourne calendar day the cash was received (payments.paid_on). */
  paidOn: string | null;
  invoiceId: string;
  invoiceNumber: string | null;
  estimateId: string;
  address: string;
  customer: string | null;
  /** The cash received — GST exclusive when GST was taken off. */
  receivedCents: number;
  /** The GST taken off the invoice for this payment (its credit note); 0 when none was. */
  gstOffCents: number;
};

export type CashPaymentsView = {
  /** The financial year shown, by the calendar year it ENDS in (2027 = 1 Jul 2026 – 30 Jun 2027). */
  fyEnding: number;
  /** Every financial year with a cash payment, newest first — always includes `fyEnding`. */
  years: number[];
  /** Newest first, cut to `limit`. */
  rows: CashPaymentRow[];
  /** Every cash payment in the year, listed or not. */
  count: number;
  /** The year's totals — over `count` rows, not just the listed ones. */
  receivedCents: number;
  gstOffCents: number;
};

/** The financial year a Melbourne calendar day falls in, by the year it ends in. */
export function fyEndingOf(ymd: string): number {
  const [y, m] = ymd.split("-").map(Number);
  return m >= 7 ? y + 1 : y;
}

export function cashPaymentsView(input: {
  payments: readonly DerivePayment[];
  creditNotes: readonly DeriveCreditNote[];
  invoices: readonly CashInvoiceRef[];
  jobs: readonly CashJobRef[];
  /** Melbourne today (yyyy-mm-dd) — decides the default year. */
  today: string;
  /** The year asked for; anything else falls back to today's. */
  fyEnding?: number | null;
  /** How many rows to list (the totals are unaffected). Default 100. */
  limit?: number;
}): CashPaymentsView {
  const invoiceById = new Map(input.invoices.map((i) => [i.id, i]));
  const jobById = new Map(input.jobs.map((j) => [j.estimateId, j]));
  const gstOffByPayment = new Map<string, number>();
  for (const c of input.creditNotes) {
    if (c.reason !== CASH_PRICE_REASON || !c.paymentId) continue;
    gstOffByPayment.set(c.paymentId, (gstOffByPayment.get(c.paymentId) ?? 0) + c.totalIncCents);
  }

  const all: CashPaymentRow[] = [];
  for (const p of input.payments) {
    if (p.method !== "cash" || p.status !== "succeeded" || !p.id) continue;
    // An invoice the page did not read is a demo job's (realOnly) — it is not in the folder.
    const inv = invoiceById.get(p.invoiceId);
    if (!inv) continue;
    const job = jobById.get(inv.estimateId);
    all.push({
      paymentId: p.id, paidOn: p.paidOn, invoiceId: inv.id, invoiceNumber: inv.number, estimateId: inv.estimateId,
      address: job?.address ?? "", customer: job?.customer ?? null,
      receivedCents: p.amountCents, gstOffCents: gstOffByPayment.get(p.id) ?? 0,
    });
  }

  const current = fyEndingOf(input.today);
  const yearOf = (r: CashPaymentRow) => fyEndingOf(r.paidOn ?? input.today);
  const years = [...new Set([current, ...all.map(yearOf)])].sort((a, b) => b - a);
  const fyEnding = input.fyEnding && years.includes(input.fyEnding) ? input.fyEnding : current;
  const inYear = all.filter((r) => yearOf(r) === fyEnding)
    .sort((a, b) => (b.paidOn ?? "").localeCompare(a.paidOn ?? "") || b.paymentId.localeCompare(a.paymentId));
  return {
    fyEnding, years,
    rows: inYear.slice(0, Math.max(0, input.limit ?? 100)),
    count: inYear.length,
    receivedCents: inYear.reduce((s, r) => s + r.receivedCents, 0),
    gstOffCents: inYear.reduce((s, r) => s + r.gstOffCents, 0),
  };
}

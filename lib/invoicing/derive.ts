/**
 * Screen derivations for the §7 invoicing surfaces — every figure the job
 * money view and the /invoicing dashboard show comes from here (or from
 * ledger.ts / the invoice_ledger_staff RPC). Components format; they never
 * compute. The caller supplies `now`; calendar days are taken in Melbourne
 * (`melbourneToday`), and "overdue" is ledger.ts `isOverdue` — midday on the
 * day after the due date. This module never reads the clock.
 */

import type { InvoiceStatus } from "./stateMachine";
import { OPEN_STATUSES } from "./stateMachine";
import { CASH_PRICE_REASON, isOverdue } from "./ledger";
import { melbourneDatePlus } from "@/lib/time/workingDays";

/** The Melbourne calendar day of `now` (yyyy-mm-dd) — never toISOString().slice(0, 10). */
export const melbourneToday = (now: Date): string => melbourneDatePlus(now, 0);

export type InvoiceKind = "deposit" | "progress" | "final" | "variation" | "standalone";

export type DeriveInvoice = {
  id: string;
  estimateId: string;
  kind: InvoiceKind;
  status: InvoiceStatus;
  totalIncCents: number;
  dueOn: string | null;
  issuedOn: string | null;
  /**
   * Credit notes recorded against this invoice (inc GST) — today only the cash
   * price adjustment (20270326). They come off what the invoice still owes;
   * the invoice's own totals are never rewritten. Absent = none loaded.
   */
  creditCents?: number;
};

export type DerivePayment = {
  /** The payment row, when the reader loaded it (the cash list links a credit note to its payment). */
  id?: string;
  /** bank_transfer | cash | stripe_card | other, when the reader loaded it. */
  method?: string | null;
  invoiceId: string;
  amountCents: number;
  status: string; // pending | succeeded | failed | refunded
  /** Melbourne calendar day the payment landed (paid_on). */
  paidOn: string | null;
};

const succeededFor = (payments: readonly DerivePayment[], invoiceId: string) =>
  payments.filter((p) => p.invoiceId === invoiceId && p.status === "succeeded");

export function invoicePaidCents(
  invoice: Pick<DeriveInvoice, "id">,
  payments: readonly DerivePayment[],
): number {
  return succeededFor(payments, invoice.id).reduce((a, p) => a + p.amountCents, 0);
}

/**
 * What ONE invoice still owes: its total, less its credit notes, less the money
 * received. A written-off invoice owes nothing — the unpaid part was given up
 * (20270325) and is reported by `invoiceWrittenOffCents`, never chased.
 */
export function invoiceBalanceCents(
  invoice: DeriveInvoice,
  payments: readonly DerivePayment[],
): number {
  if (invoice.status === "written_off") return 0;
  return invoice.totalIncCents - (invoice.creditCents ?? 0) - invoicePaidCents(invoice, payments);
}

/**
 * The amount given up on a written-off invoice: what it still owed when it was
 * written off — total, less credit notes, less the money received on it. Zero
 * for every other status. The SQL twin is the `wo` term of `invoice_ledger`.
 */
export function invoiceWrittenOffCents(
  invoice: DeriveInvoice,
  payments: readonly DerivePayment[],
): number {
  if (invoice.status !== "written_off") return 0;
  return Math.max(0, invoice.totalIncCents - (invoice.creditCents ?? 0) - invoicePaidCents(invoice, payments));
}

export { CASH_PRICE_REASON };

export type DeriveCreditNote = {
  id?: string;
  invoiceId: string;
  /** The cash payment a cash-price credit belongs to. */
  paymentId?: string | null;
  reason: string;
  totalIncCents: number;
  createdAt?: string | null;
};

/** Per invoice: every credit note added up, and the cash-price ones on their own. */
export function creditsByInvoice(notes: readonly DeriveCreditNote[]): Map<string, { creditCents: number; cashPriceCents: number }> {
  const out = new Map<string, { creditCents: number; cashPriceCents: number }>();
  for (const n of notes) {
    const cur = out.get(n.invoiceId) ?? { creditCents: 0, cashPriceCents: 0 };
    cur.creditCents += n.totalIncCents;
    if (n.reason === CASH_PRICE_REASON) cur.cashPriceCents += n.totalIncCents;
    out.set(n.invoiceId, cur);
  }
  return out;
}

/** Whole days from `a` to `b` (both yyyy-mm-dd); positive when b is later. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);
}

export function invoiceIsOverdue(
  invoice: DeriveInvoice,
  payments: readonly DerivePayment[],
  now: Date,
): boolean {
  return isOverdue(
    {
      status: invoice.status,
      dueOn: invoice.dueOn,
      totalIncCents: invoice.totalIncCents - (invoice.creditCents ?? 0),
      paidCents: invoicePaidCents(invoice, payments),
    },
    now,
  );
}

// ---------------------------------------------------------------------------
// Dashboard pulse tiles (§7.2)
// ---------------------------------------------------------------------------

export type DashboardTiles = {
  outstandingCents: number;
  outstandingCount: number;
  outstandingJobs: number;
  overdueCents: number;
  overdueCount: number;
  overdueOldestDays: number;
  dueThisWeekCents: number;
  dueThisWeekCount: number;
  collectedFortnightCents: number;
  /** Daily collected cents, oldest→today, 14 entries — the sparkline. */
  collectedSpark: number[];
};

export function dashboardTiles(
  invoices: readonly DeriveInvoice[],
  payments: readonly DerivePayment[],
  now: Date,
): DashboardTiles {
  const todayIso = melbourneToday(now);
  let outstandingCents = 0, outstandingCount = 0;
  let overdueCents = 0, overdueCount = 0, overdueOldestDays = 0;
  let dueThisWeekCents = 0, dueThisWeekCount = 0;
  const jobs = new Set<string>();

  for (const inv of invoices) {
    if (!OPEN_STATUSES.includes(inv.status)) continue;
    const balance = invoiceBalanceCents(inv, payments);
    if (balance <= 0) continue;
    outstandingCents += balance;
    outstandingCount += 1;
    jobs.add(inv.estimateId);
    if (invoiceIsOverdue(inv, payments, now)) {
      overdueCents += balance;
      overdueCount += 1;
      overdueOldestDays = Math.max(overdueOldestDays, daysBetween(inv.dueOn!, todayIso));
    } else if (inv.dueOn && daysBetween(todayIso, inv.dueOn) <= 7) {
      dueThisWeekCents += balance;
      dueThisWeekCount += 1;
    }
  }

  const spark = new Array<number>(14).fill(0);
  let collectedFortnightCents = 0;
  for (const p of payments) {
    if (p.status !== "succeeded" || !p.paidOn) continue;
    const ago = daysBetween(p.paidOn, todayIso);
    if (ago < 0 || ago > 13) continue;
    collectedFortnightCents += p.amountCents;
    spark[13 - ago] += p.amountCents;
  }

  return {
    outstandingCents, outstandingCount, outstandingJobs: jobs.size,
    overdueCents, overdueCount, overdueOldestDays,
    dueThisWeekCents, dueThisWeekCount,
    collectedFortnightCents, collectedSpark: spark,
  };
}

// ---------------------------------------------------------------------------
// Aged receivables (§7.2) — current / 1–7 / 8–14 / 15–30 / 30+
// ---------------------------------------------------------------------------

export function agedBucketsCents(
  invoices: readonly DeriveInvoice[],
  payments: readonly DerivePayment[],
  now: Date,
): [number, number, number, number, number] {
  const todayIso = melbourneToday(now);
  const buckets: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  for (const inv of invoices) {
    if (!OPEN_STATUSES.includes(inv.status)) continue;
    const balance = invoiceBalanceCents(inv, payments);
    if (balance <= 0) continue;
    const days = invoiceIsOverdue(inv, payments, now)
      ? daysBetween(inv.dueOn!, todayIso)
      : 0;
    const idx = days <= 0 ? 0 : days <= 7 ? 1 : days <= 14 ? 2 : days <= 30 ? 3 : 4;
    buckets[idx] += balance;
  }
  return buckets;
}

// ---------------------------------------------------------------------------
// Request-payment preview (§7.1 sheet) — mirror of the SQL in
// invoice_request_payment: round(adjusted × pct / 100). The DRAFT itself is
// still computed by the server; this exists so the sheet can show the figure
// without a round trip, from lib/invoicing and nowhere else.
// ---------------------------------------------------------------------------

export function requestPreviewCents(adjustedContractCents: number, pct: number): number {
  return Math.round((adjustedContractCents * pct) / 100);
}

// ---------------------------------------------------------------------------
// Payables (Step 5) — the other direction of money, same discipline: every
// figure on the Payables tab derives HERE from contractor_invoices rows;
// nothing on screen sums anything itself.
// ---------------------------------------------------------------------------

export type DeriveContractorInvoice = {
  status: string; // ci_status
  totalIncCents: number;
  dueOn: string | null; // yyyy-mm-dd
  /** Recipient-created: a draft RCTI waits on the office, not the contractor. */
  rcti?: boolean | null;
  /** 20270329: set when the invoice stepped back to draft (amend / cancel / decline) — it waits on the contractor, RCTI or not. */
  returnedAt?: string | null;
};

/**
 * Waiting for the office to approve: submitted by the contractor, or an RCTI
 * the platform drafted for them (recipient-created — nothing to wait for from
 * the contractor). The old Payables tab approved both (Dashboard.tsx:447).
 */
export const ciAwaitsApproval = (c: { status: string; rcti?: boolean | null; returnedAt?: string | null }) => c.status === "submitted" || (c.status === "draft" && !!c.rcti && !c.returnedAt);

export type PayablesTiles = {
  toApproveCents: number;
  toApproveCount: number;
  /** Approved and due within the next 7 days (or with no due date — owed now). */
  toPayWeekCents: number;
  toPayWeekCount: number;
  approvedCents: number;
  approvedCount: number;
};

export function payablesTiles(
  cis: readonly DeriveContractorInvoice[],
  todayIso: string,
): PayablesTiles {
  // Payments merge 8b: the same rule as the Contractors block (a draft RCTI is the office's to approve).
  const submitted = cis.filter(ciAwaitsApproval);
  const approved = cis.filter((c) => c.status === "approved");
  const dueSoon = approved.filter(
    (c) => c.dueOn == null || daysBetween(todayIso, c.dueOn) <= 7,
  );
  const sum = (rows: readonly DeriveContractorInvoice[]) =>
    rows.reduce((s, c) => s + c.totalIncCents, 0);
  return {
    toApproveCents: sum(submitted),
    toApproveCount: submitted.length,
    toPayWeekCents: sum(dueSoon),
    toPayWeekCount: dueSoon.length,
    approvedCents: sum(approved),
    approvedCount: approved.length,
  };
}

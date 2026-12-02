import type { SupabaseClient } from "@supabase/supabase-js";
import { realOnly } from "@/lib/demo/scope";
import type { WoStage } from "@/lib/workorder/stages";
import type { DerivePayment, InvoiceKind } from "./derive";
import { jobMoneyRow, type JobMoneyInvoice } from "./jobMoney";
import type { LedgerVariation } from "./ledger";
import type { InvoiceStatus } from "./stateMachine";
import { melbourneToday } from "./derive";

/**
 * Jobs past their end date that still have money to raise (Tom, 3 Dec 2026:
 * "any jobs that are past their end date are flagged in the calendar to be
 * checked and invoiced in the system").
 *
 * The RULE is lib/invoicing/jobMoney.ts `pastEndToInvoice`, read off the same
 * `jobMoneyRow` the Payments page draws — this file only fetches the work
 * orders whose end date has passed, hands each to that row, and keeps the ones
 * the row flags. Two readers, one list: the work queue's
 * `job_past_end_uninvoiced` item (lib/crm/work-queue.ts) and the Schedule's
 * flag and strip (app/pc/schedule). Nothing is stored.
 */

export type PastEndJob = {
  workOrderId: string;
  estimateId: string;
  accountId: string | null;
  woRef: string;
  address: string;
  customer: string | null;
  /** yyyy-mm-dd — the work order's booked finish day. */
  endDate: string;
  /** Contract money on no invoice yet. */
  uninvoicedCents: number;
  /** Still owing on draft invoices — raised, never sent. */
  notSentCents: number;
};

const END_DAY = new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
/** "Tue 1 Dec" — a yyyy-mm-dd is already a Melbourne calendar day, so it is formatted in UTC (no zone shift). */
export const pastEndDayLabel = (ymd: string): string => END_DAY.format(new Date(`${ymd}T00:00:00Z`)).replace(",", "");

/** The most recently finished jobs the read looks at; a full read is reported, never silent. */
export const PAST_END_CAP = 500;

export type PastEndRow = {
  id: string; estimate_id: string; wo_ref: string; stage: WoStage; start_date: string | null; end_date: string;
  wo_variations: { status: string; price_cents: number | null; credit: boolean | null }[] | null;
  estimates: {
    account_id: string | null; status: string; title: string | null; accepted_name: string | null;
    accepted_total_cents: number | null; total_cents: number | null; job_address: string | null;
    invoices: {
      id: string; kind: InvoiceKind; status: InvoiceStatus; number: string | null; total_inc_cents: number;
      due_on: string | null; issued_on: string | null; created_at: string;
      payments: { amount_cents: number; status: string; paid_on: string | null }[] | null;
    }[] | null;
  } | null;
};

/** Pure: the rows the read returned → the jobs the rule flags, soonest-finished last (longest waiting first). */
export function pastEndJobs(rows: readonly PastEndRow[], now: Date): PastEndJob[] {
  const today = melbourneToday(now);
  const out: PastEndJob[] = [];
  for (const w of rows) {
    const e = w.estimates;
    // A job whose estimate is no longer accepted is not a job to invoice (there is no cancelled work-order stage).
    if (!e || e.status !== "accepted" || !w.end_date || w.end_date >= today) continue;
    const invoices: JobMoneyInvoice[] = (e.invoices ?? []).map((i) => ({
      id: i.id, estimateId: w.estimate_id, kind: i.kind, status: i.status, totalIncCents: i.total_inc_cents,
      dueOn: i.due_on, issuedOn: i.issued_on, number: i.number, createdAt: i.created_at,
    }));
    const payments: DerivePayment[] = (e.invoices ?? []).flatMap((i) =>
      (i.payments ?? []).map((p) => ({ invoiceId: i.id, amountCents: p.amount_cents, status: p.status, paidOn: p.paid_on })));
    const variations: LedgerVariation[] = (w.wo_variations ?? []).map((v) => ({ status: v.status, priceCents: v.price_cents, credit: v.credit ?? false }));
    const address = e.job_address || e.title || w.wo_ref;
    const row = jobMoneyRow({
      estimateId: w.estimate_id, address, customer: e.accepted_name, woRef: w.wo_ref, contractor: null,
      woStage: w.stage, startDate: w.start_date, endDate: w.end_date, workOrderId: w.id,
      acceptedTotalCents: e.accepted_total_cents ?? e.total_cents ?? 0, variations,
    }, invoices, payments, now);
    if (!row.pastEnd) continue;
    out.push({
      workOrderId: w.id, estimateId: w.estimate_id, accountId: e.account_id, woRef: w.wo_ref, address, customer: e.accepted_name,
      endDate: w.end_date, uninvoicedCents: row.uninvoicedCents, notSentCents: row.notSentCents,
    });
  }
  return out.sort((a, b) => a.endDate.localeCompare(b.endDate) || a.address.localeCompare(b.address));
}

/**
 * One round trip: every real work order whose end date is before today, with
 * the estimate, its invoices and their payments, and the job's variations —
 * what `jobMoneyRow` needs and nothing more. Staff session (RLS). A failed
 * read is an `error`, never an empty list.
 */
export async function loadPastEndJobs(supabase: SupabaseClient, now: Date): Promise<{ jobs: PastEndJob[]; error: string | null; truncated: boolean }> {
  const today = melbourneToday(now);
  const { data, error } = await realOnly(supabase.from("work_orders")
    .select("id, estimate_id, wo_ref, stage, start_date, end_date, wo_variations(status, price_cents, credit), estimates(account_id, status, title, accepted_name, accepted_total_cents, total_cents, job_address:sent_snapshot->>jobAddress, invoices(id, kind, status, number, total_inc_cents, due_on, issued_on, created_at, payments(amount_cents, status, paid_on)))"))
    .lt("end_date", today)
    .order("end_date", { ascending: false }).order("id")
    .limit(PAST_END_CAP);
  if (error) return { jobs: [], error: error.message, truncated: false };
  const rows = (data ?? []) as unknown as PastEndRow[];
  return { jobs: pastEndJobs(rows, now), error: null, truncated: rows.length >= PAST_END_CAP };
}

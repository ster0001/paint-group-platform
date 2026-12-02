/**
 * Tom, 3 Dec 2026: "any jobs that are past their end date are flagged in the
 * calendar to be checked and invoiced in the system". The rule
 * (`pastEndToInvoice`), the row that carries it, and the list the Schedule and
 * the work queue read (`pastEndJobs`). Fictional streets and names.
 */
import { describe, expect, it } from "vitest";
import { melbourneInstant } from "@/lib/time/businessHours";
import { jobMoneyRow, pastEndToInvoice, type JobMoneyInvoice, type JobMoneyJob } from "./jobMoney";
import { pastEndDayLabel, pastEndJobs, type PastEndRow } from "./pastEndJobs";
import type { DerivePayment } from "./derive";

/** Thu 3 Dec 2026, 8:10 am Melbourne — before 10 am, when the UTC date is still the 2nd. */
const NOW = melbourneInstant(2026, 12, 3, 8, 10);
const TODAY = "2026-12-03";

describe("pastEndToInvoice — the one rule", () => {
  const base = { endDate: "2026-12-02", uninvoicedCents: 0, draftCents: 0, paidInFull: false };

  it("flags a job that ended yesterday with contract money on no invoice", () => {
    expect(pastEndToInvoice({ ...base, uninvoicedCents: 250_000 }, TODAY)).toBe(true);
  });
  it("flags a job whose final is only a draft", () => {
    expect(pastEndToInvoice({ ...base, draftCents: 250_000 }, TODAY)).toBe(true);
  });
  it("does not flag a job that ends today — the day is not over", () => {
    expect(pastEndToInvoice({ ...base, endDate: TODAY, uninvoicedCents: 250_000 }, TODAY)).toBe(false);
  });
  it("does not flag a job that ends in the future, or has no end date", () => {
    expect(pastEndToInvoice({ ...base, endDate: "2026-12-10", uninvoicedCents: 250_000 }, TODAY)).toBe(false);
    expect(pastEndToInvoice({ ...base, endDate: null, uninvoicedCents: 250_000 }, TODAY)).toBe(false);
  });
  it("never flags a job invoiced in full or paid in full", () => {
    expect(pastEndToInvoice(base, TODAY)).toBe(false);
    expect(pastEndToInvoice({ ...base, paidInFull: true, uninvoicedCents: 1 }, TODAY)).toBe(false);
  });
});

describe("the Payments row carries the flag", () => {
  const job = (extra: Partial<JobMoneyJob> = {}): JobMoneyJob => ({
    estimateId: "e1", address: "6 Lorikeet Lane, Northcote", customer: "Fictional Customer", woRef: "WO-0001", contractor: null,
    woStage: "in_progress", startDate: "2026-11-25", endDate: "2026-12-02", acceptedTotalCents: 1_000_000, variations: [], ...extra,
  });
  const inv = (id: string, kind: JobMoneyInvoice["kind"], status: JobMoneyInvoice["status"], totalIncCents: number): JobMoneyInvoice => ({
    id, estimateId: "e1", kind, status, totalIncCents, dueOn: "2026-12-20", issuedOn: status === "draft" ? null : "2026-11-20",
    number: status === "draft" ? null : `INV-${id}`, createdAt: "2026-11-20T00:00:00Z",
  });
  const pay = (invoiceId: string, amountCents: number): DerivePayment => ({ invoiceId, amountCents, status: "succeeded", paidOn: "2026-11-21" });

  it("deposit paid, the rest on no invoice, ended yesterday → flagged, with the end date", () => {
    const row = jobMoneyRow(job(), [inv("d", "deposit", "paid", 300_000)], [pay("d", 300_000)], NOW);
    expect(row.pastEnd).toBe(true);
    expect(row.endDate).toBe("2026-12-02");
    expect(row.uninvoicedCents).toBe(700_000);
    expect(row.notSentCents).toBe(0);
  });
  it("the final drafted but not sent → still flagged; the draft is what is not sent", () => {
    const row = jobMoneyRow(job(), [inv("d", "deposit", "paid", 300_000), inv("f", "final", "draft", 700_000)], [pay("d", 300_000)], NOW);
    expect(row.uninvoicedCents).toBe(0);
    expect(row.notSentCents).toBe(700_000);
    expect(row.pastEnd).toBe(true);
  });
  it("the final sent → not flagged (it is now a chase, not a check)", () => {
    const row = jobMoneyRow(job(), [inv("d", "deposit", "paid", 300_000), inv("f", "final", "issued", 700_000)], [pay("d", 300_000)], NOW);
    expect(row.pastEnd).toBe(false);
  });
  it("paid in full → never flagged", () => {
    const row = jobMoneyRow(job({ woStage: "closed" }), [inv("f", "final", "paid", 1_000_000)], [pay("f", 1_000_000)], NOW);
    expect(row.section).toBe("paid_in_full");
    expect(row.pastEnd).toBe(false);
  });
  it("still running (ends tomorrow) → not flagged", () => {
    expect(jobMoneyRow(job({ endDate: "2026-12-04" }), [], [], NOW).pastEnd).toBe(false);
  });
  it("carries the newest note and the count through untouched", () => {
    const row = jobMoneyRow(job({ latestNote: { body: "promised Friday", at: "2026-12-02T22:00:00Z" }, noteCount: 3 }), [], [], NOW);
    expect(row.latestNote).toEqual({ body: "promised Friday", at: "2026-12-02T22:00:00Z" });
    expect(row.noteCount).toBe(3);
    expect(jobMoneyRow(job(), [], [], NOW).latestNote).toBeNull();
    expect(jobMoneyRow(job(), [], [], NOW).noteCount).toBe(0);
  });
});

describe("pastEndJobs — the list the Schedule and the work queue read", () => {
  const row = (over: Partial<PastEndRow> = {}, est: Partial<NonNullable<PastEndRow["estimates"]>> = {}): PastEndRow => ({
    id: "w1", estimate_id: "e1", wo_ref: "WO-0001", stage: "in_progress", start_date: "2026-11-25", end_date: "2026-12-02",
    wo_variations: [],
    estimates: {
      account_id: "a1", status: "accepted", title: "Interior repaint", accepted_name: "Fictional Customer",
      accepted_total_cents: 1_000_000, total_cents: 1_000_000, job_address: "6 Lorikeet Lane, Northcote", invoices: [], ...est,
    },
    ...over,
  });
  const invoice = (id: string, kind: "deposit" | "final", status: "draft" | "issued" | "paid", total: number, paidCents = 0) => ({
    id, kind, status, number: null, total_inc_cents: total, due_on: "2026-12-20", issued_on: status === "draft" ? null : "2026-11-20",
    created_at: "2026-11-20T00:00:00Z", payments: paidCents ? [{ amount_cents: paidCents, status: "succeeded", paid_on: "2026-11-21" }] : [],
  });

  it("lists a job past its end date with nothing invoiced, carrying the figures from the Payments row", () => {
    expect(pastEndJobs([row()], NOW)).toEqual([{
      workOrderId: "w1", estimateId: "e1", accountId: "a1", woRef: "WO-0001", address: "6 Lorikeet Lane, Northcote",
      customer: "Fictional Customer", endDate: "2026-12-02", uninvoicedCents: 1_000_000, notSentCents: 0,
    }]);
  });
  it("counts an approved variation as contract still to invoice", () => {
    const jobs = pastEndJobs([row({ wo_variations: [{ status: "customer_approved", price_cents: 50_000, credit: false }] },
      { invoices: [invoice("f", "final", "issued", 1_000_000)] })], NOW);
    expect(jobs.map((j) => j.uninvoicedCents)).toEqual([50_000]);
  });
  it("leaves out a job invoiced in full, paid in full, not yet ended, or no longer accepted", () => {
    expect(pastEndJobs([
      row({ id: "w2" }, { invoices: [invoice("f", "final", "issued", 1_000_000)] }),
      row({ id: "w3" }, { invoices: [invoice("f", "final", "paid", 1_000_000, 1_000_000)] }),
      row({ id: "w4", end_date: TODAY }),
      row({ id: "w5" }, { status: "declined" }),
      row({ id: "w6", estimates: null }),
    ], NOW)).toEqual([]);
  });
  it("orders the longest-finished first", () => {
    const jobs = pastEndJobs([row({ id: "late", end_date: "2026-12-01" }), row({ id: "older", end_date: "2026-11-10" })], NOW);
    expect(jobs.map((j) => j.workOrderId)).toEqual(["older", "late"]);
  });
  it("names the day without a zone shift", () => {
    expect(pastEndDayLabel("2026-12-02")).toBe("Wed 2 Dec");
  });
});

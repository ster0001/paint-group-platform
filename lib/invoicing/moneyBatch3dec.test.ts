/**
 * Tom's 3 Dec 2026 money batch — write-offs (20270325) and the cash price
 * (20270326). Every new sum, in the module that owns it:
 *
 *   ledger.ts        the job balance nets what was written off and the GST
 *                    taken off for cash; "invoiced" does not re-open either
 *   derive.ts        what ONE invoice still owes, and what was written off
 *   jobMoney.ts      the job row: paid part + written-off part, full write-off,
 *                    paid in full, never "uninvoiced"
 *   jobProfit.ts     a write-off comes off the job value (ex GST); a cash price
 *                    does not move it
 *   cashPrice.ts     the two figures of a cash payment
 *   cashPayments.ts  the "Cash payments (GST exclusive)" section and its totals
 *
 * The SQL twins are pinned to the same rules by text at the bottom; the live
 * comparison is e2e/ledger-parity.spec.ts.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { melbourneInstant } from "@/lib/time/businessHours";
import { activityFeed } from "./activity";
import { cashPaymentsView, fyEndingOf } from "./cashPayments";
import { cashPrice } from "./cashPrice";
import { creditsByInvoice, invoiceBalanceCents, invoiceIsOverdue, invoiceWrittenOffCents, type DeriveCreditNote, type DeriveInvoice, type DerivePayment } from "./derive";
import { gstFromIncCents } from "./gst";
import { jobMoneyPage, jobMoneyRow, withCreditNotes, type JobMoneyInvoice, type JobMoneyJob } from "./jobMoney";
import { jobProfit, type ProfitInput } from "./jobProfit";
import { cashPriceCreditCents, ledger, writtenOffCents } from "./ledger";
import { canTransition } from "./stateMachine";

const NOW = melbourneInstant(2026, 12, 3, 10, 0);

const job = (over: Partial<JobMoneyJob> = {}): JobMoneyJob => ({
  estimateId: "e1", address: "1 Fictional St, Preston", customer: "Sam Example", woRef: "WO-1", contractor: null,
  woStage: "closed", startDate: null, acceptedTotalCents: 1_100_000, variations: [], ...over,
});
const inv = (id: string, kind: JobMoneyInvoice["kind"], status: JobMoneyInvoice["status"], totalIncCents: number, over: Partial<JobMoneyInvoice> = {}): JobMoneyInvoice => ({
  id, estimateId: "e1", kind, status, totalIncCents, dueOn: "2026-11-01", issuedOn: "2026-10-20",
  number: status === "draft" ? null : `INV-${id}`, createdAt: `2026-10-20T00:00:0${id.length}Z`, ...over,
});
const pay = (id: string, invoiceId: string, amountCents: number, over: Partial<DerivePayment> = {}): DerivePayment =>
  ({ id, invoiceId, amountCents, status: "succeeded", paidOn: "2026-11-20", method: "bank_transfer", ...over });
const cashNote = (invoiceId: string, paymentId: string, totalIncCents: number): DeriveCreditNote =>
  ({ id: `cn-${paymentId}`, invoiceId, paymentId, reason: "cash_price", totalIncCents });

describe("write-offs — the unpaid balance of one invoice (20270325)", () => {
  it("the matrix lets every open status be written off, and nothing comes back", () => {
    for (const from of ["issued", "sent", "viewed", "partially_paid"] as const) expect(canTransition(from, "written_off")).toBe(true);
    expect(canTransition("paid", "written_off")).toBe(false);
    expect(canTransition("draft", "written_off")).toBe(false);
    for (const to of ["issued", "sent", "viewed", "partially_paid", "paid", "void", "draft"] as const) expect(canTransition("written_off", to)).toBe(false);
  });

  it("one invoice: it owes nothing once written off, and the amount given up is what it still owed", () => {
    const d: DeriveInvoice = { id: "a", estimateId: "e1", kind: "final", status: "written_off", totalIncCents: 550_000, dueOn: "2026-11-01", issuedOn: "2026-10-20" };
    const pays = [pay("p1", "a", 200_000), pay("p2", "a", 99_999, { status: "reversed" })];
    expect(invoiceBalanceCents(d, pays)).toBe(0);
    expect(invoiceWrittenOffCents(d, pays)).toBe(350_000);          // 5,500 − 2,000 received; the reversed payment counts nowhere
    expect(invoiceIsOverdue(d, pays, NOW)).toBe(false);              // never chased
    expect(invoiceWrittenOffCents({ ...d, status: "sent" }, pays)).toBe(0);
    expect(invoiceWrittenOffCents(d, [pay("p3", "a", 600_000)])).toBe(0);   // floored — an overpaid invoice gives up nothing
  });

  it("paid part + written-off part: the paid money stays paid, the rest is neither owed nor uninvoiced", () => {
    // $11,000 job: deposit $5,500 paid; final $5,500, $2,000 received then the rest written off.
    const invoices = [inv("dep", "deposit", "paid", 550_000), inv("fin", "final", "written_off", 550_000)];
    const pays = [pay("p1", "dep", 550_000), pay("p2", "fin", 200_000)];
    const r = jobMoneyRow(job(), invoices, pays, NOW);
    expect(r.contractCents).toBe(1_100_000);                         // the contract is what was signed
    expect(r.paidCents).toBe(750_000);
    expect(r.writtenOffCents).toBe(350_000);
    expect(r.balanceCents).toBe(0);                                  // 11,000 − 7,500 − 3,500
    expect(r.uninvoicedCents).toBe(0);                               // the written-off invoice was invoiced
    expect(r.collectableCents).toBe(0);
    expect(r.overdueCents).toBe(0);
    expect(r.section).toBe("paid_in_full");
    expect(r.health).toBe("paid");
    expect(r.next).toBeNull();
    expect(r.slots.final.state).toBe("none");                        // the written-off final is not a slot to chase
  });

  it("full write-off of the only invoice on a closed job: nothing owed, the job leaves the owing sections", () => {
    const r = jobMoneyRow(job({ acceptedTotalCents: 220_000 }), [inv("only", "final", "written_off", 220_000)], [], NOW);
    expect(r.paidCents).toBe(0);
    expect(r.writtenOffCents).toBe(220_000);
    expect(r.balanceCents).toBe(0);
    expect(r.uninvoicedCents).toBe(0);
    expect(r.section).toBe("paid_in_full");
  });

  it("before the write-off the same job is owing — the write-off is what moves it", () => {
    const r = jobMoneyRow(job(), [inv("dep", "deposit", "paid", 550_000), inv("fin", "final", "partially_paid", 550_000)],
      [pay("p1", "dep", 550_000), pay("p2", "fin", 200_000)], NOW);
    expect(r.balanceCents).toBe(350_000);
    expect(r.writtenOffCents).toBe(0);
    expect(r.section).toBe("overdue");
  });

  it("a written-off deposit with the final still to come: only the remainder is uninvoiced", () => {
    const r = jobMoneyRow(job({ woStage: "in_progress", startDate: "2026-11-20" }), [inv("dep", "deposit", "written_off", 110_000)], [], NOW);
    expect(r.writtenOffCents).toBe(110_000);
    expect(r.uninvoicedCents).toBe(990_000);
    expect(r.balanceCents).toBe(990_000);
    expect(r.slots.deposit.state).toBe("none");                      // not "no deposit invoice raised"
    expect(r.section).not.toBe("paid_in_full");
  });

  it("the ledger twin: balance nets the unpaid part of a written-off invoice; invoiced still counts it", () => {
    const l = ledger({
      acceptedTotalCents: 1_100_000, variations: [],
      invoices: [{ id: "dep", status: "paid", totalIncCents: 550_000 }, { id: "fin", status: "written_off", totalIncCents: 550_000 }],
      payments: [{ invoiceId: "dep", status: "succeeded", amountCents: 550_000 }, { invoiceId: "fin", status: "succeeded", amountCents: 200_000 }],
    });
    expect(l.invoicedCents).toBe(1_100_000);
    expect(l.paidCents).toBe(750_000);
    expect(l.writtenOffCents).toBe(350_000);
    expect(l.balanceCents).toBe(0);
    expect(writtenOffCents([{ id: "x", status: "written_off", totalIncCents: 40_000 }], [])).toBe(40_000);
  });

  it("profit: a write-off comes off the job value by its EX-GST amount", () => {
    const base: ProfitInput = { contractIncCents: 1_100_000, offerCents: 400_000, contractorVariationCents: 0, costs: [], materialsCostIds: new Set(), materialCosts: [], expenses: [], started: false };
    const before = jobProfit(base);
    const after = jobProfit({ ...base, writtenOffCents: 330_000 });   // $3,300 inc GST given up
    expect(before.valueExCents).toBe(1_000_000);
    expect(after.valueExCents).toBe(700_000);                         // $3,000 ex GST less
    expect(before.grossProfitCents - after.grossProfitCents).toBe(330_000 - gstFromIncCents(330_000));
    expect(after.totalCostsCents).toBe(before.totalCostsCents);       // costs do not move
  });

  it("the activity line carries the amount and the reason", () => {
    const [line] = activityFeed(
      [{ id: "ev1", invoiceId: "fin", type: "written_off", meta: { amount_cents: 350_000, reason: "Customer in liquidation" }, createdAt: "2026-12-03T00:00:00Z" }],
      [{ id: "fin", number: "INV-0102", kind: "final", estimateId: "e1" }]);
    expect(line.title).toBe("Unpaid balance written off");
    expect(line.amountCents).toBe(350_000);
    expect(line.detail).toBe("Customer in liquidation");
  });
});

describe("the cash price — GST taken off, recorded beside the invoice (20270326)", () => {
  it("the two figures: GST component of what is owed, and the cash that settles it", () => {
    expect(cashPrice(1_100_000)).toEqual({ balanceCents: 1_100_000, gstOffCents: 100_000, cashCents: 1_000_000 });
    expect(cashPrice(123_457)).toEqual({ balanceCents: 123_457, gstOffCents: 11_223, cashCents: 112_234 });   // the one rounding rule (gst.ts)
    expect(cashPrice(60_000).gstOffCents).toBe(gstFromIncCents(60_000));
    expect(cashPrice(0)).toEqual({ balanceCents: 0, gstOffCents: 0, cashCents: 0 });
    expect(cashPrice(-500).cashCents).toBe(0);
    const c = cashPrice(987_654, 15);
    expect(c.gstOffCents + c.cashCents).toBe(987_654);                // nothing is lost between the two
  });

  it("one invoice: total less the credit less the cash is nothing owing — the stored totals never move", () => {
    const notes = [cashNote("a", "p1", 100_000)];
    const by = creditsByInvoice([...notes, { invoiceId: "a", reason: "correction", totalIncCents: 5_000 }]);
    expect(by.get("a")).toEqual({ creditCents: 105_000, cashPriceCents: 100_000 });
    const [d] = withCreditNotes([inv("a", "final", "paid", 1_100_000)], notes, [pay("p1", "a", 1_000_000, { method: "cash" })]);
    expect(d.totalIncCents).toBe(1_100_000);
    expect(d.creditCents).toBe(100_000);
    expect(d.cashPriceCreditCents).toBe(100_000);
    expect(d.cashPriceReceivedCents).toBe(1_000_000);
    expect(invoiceBalanceCents(d, [pay("p1", "a", 1_000_000)])).toBe(0);
    // Without the credit note the same rows read as $1,000 of GST still owing — why the read must not be dropped.
    expect(invoiceBalanceCents(inv("a", "final", "paid", 1_100_000), [pay("p1", "a", 1_000_000)])).toBe(100_000);
  });

  it("an overdue test nets the credit (an invoice is never overdue for GST that was taken off)", () => {
    const d: DeriveInvoice = { id: "a", estimateId: "e1", kind: "final", status: "partially_paid", totalIncCents: 110_000, dueOn: "2026-11-01", issuedOn: "2026-10-20", creditCents: 10_000 };
    expect(invoiceIsOverdue(d, [pay("p1", "a", 100_000)], NOW)).toBe(false);
    expect(invoiceIsOverdue({ ...d, creditCents: 0 }, [pay("p1", "a", 100_000)], NOW)).toBe(true);
  });

  it("the job: an invoice part paid by bank and finished in cash reads paid in full at the lower amount", () => {
    // $11,000 job. Deposit $5,500 by bank. Final $5,500: $1,100 by bank, the other $4,400 at the cash price → $4,000 cash, $400 GST off.
    const cp = cashPrice(440_000);
    expect(cp).toEqual({ balanceCents: 440_000, gstOffCents: 40_000, cashCents: 400_000 });
    const page = jobMoneyPage({
      jobs: [job()],
      invoices: [inv("dep", "deposit", "paid", 550_000), inv("fin", "final", "paid", 550_000)],
      payments: [pay("p1", "dep", 550_000), pay("p2", "fin", 110_000), pay("p3", "fin", cp.cashCents, { method: "cash" })],
      creditNotes: [cashNote("fin", "p3", cp.gstOffCents)],
      contractorInvoices: [], materials: { vendors: [], intake: [], costs: [], materialCosts: [] }, now: NOW,
    });
    const r = page.rows[0];
    expect(r.contractCents).toBe(1_100_000);
    expect(r.paidCents).toBe(1_060_000);
    expect(r.cashPriceCreditCents).toBe(40_000);
    expect(r.cashPriceReceivedCents).toBe(400_000);
    expect(r.balanceCents).toBe(0);
    expect(r.uninvoicedCents).toBe(0);                                // the GST taken off never comes back as "still to invoice"
    expect(r.section).toBe("paid_in_full");
    expect(r.slots.final.state).toBe("paid");
    expect(page.blocks.customers.outstandingCents).toBe(0);
  });

  it("the same job WITHOUT its credit note loaded still shows the GST owing (the read is not optional)", () => {
    const r = jobMoneyRow(job(), [inv("dep", "deposit", "paid", 550_000), inv("fin", "final", "paid", 550_000)],
      [pay("p1", "dep", 550_000), pay("p2", "fin", 110_000), pay("p3", "fin", 400_000, { method: "cash" })], NOW);
    expect(r.balanceCents).toBe(40_000);
    expect(r.section).not.toBe("paid_in_full");
  });

  it("the ledger twin: a cash-price credit comes off the balance and is NOT netted from invoiced (never re-billed)", () => {
    const l = ledger({
      acceptedTotalCents: 1_100_000, variations: [],
      invoices: [{ id: "dep", status: "paid", totalIncCents: 550_000 }],
      payments: [{ invoiceId: "dep", status: "succeeded", amountCents: 500_000 }],
      creditNotes: [{ invoiceId: "dep", reason: "cash_price", totalIncCents: 50_000 }, { invoiceId: "dep", reason: "Wrong line billed", totalIncCents: 7_000 }],
      creditNoteTotalsIncCents: [3_000],
    });
    expect(l.cashPriceCreditCents).toBe(50_000);
    expect(l.invoicedCents).toBe(550_000 - 7_000 - 3_000);            // corrections only
    expect(l.balanceCents).toBe(1_100_000 - 500_000 - 50_000);
    expect(cashPriceCreditCents([{ reason: "other", totalIncCents: 9 }])).toBe(0);
  });

  it("with no credit notes and no write-offs the ledger is exactly what it was", () => {
    const l = ledger({ acceptedTotalCents: 1_000_000, variations: [], invoices: [{ status: "issued", totalIncCents: 300_000 }], creditNoteTotalsIncCents: [25_000], payments: [{ status: "succeeded", amountCents: 80_000 }] });
    expect(l).toMatchObject({ invoicedCents: 275_000, paidCents: 80_000, balanceCents: 920_000, writtenOffCents: 0, cashPriceCreditCents: 0 });
  });

  it("profit: a cash price takes only GST off, so the job value excluding GST does not move", () => {
    const base: ProfitInput = { contractIncCents: 1_100_000, offerCents: 400_000, contractorVariationCents: 0, costs: [], materialsCostIds: new Set(), materialCosts: [], expenses: [], started: false };
    const whole = jobProfit({ ...base, cashPriceCreditCents: 100_000, cashPriceReceivedCents: 1_000_000 });   // the whole job in cash
    expect(whole.valueExCents).toBe(1_000_000);
    const part = jobProfit({ ...base, cashPriceCreditCents: 40_000, cashPriceReceivedCents: 400_000 });       // $4,400 of it in cash
    expect(part.valueExCents).toBe(1_000_000);
    expect(part.grossProfitCents).toBe(jobProfit(base).grossProfitCents);
    // An awkward figure may differ by the rounding of one GST split, never more.
    const odd = jobProfit({ ...base, contractIncCents: 1_234_567, cashPriceCreditCents: cashPrice(333_333).gstOffCents, cashPriceReceivedCents: cashPrice(333_333).cashCents });
    expect(Math.abs(odd.valueExCents - jobProfit({ ...base, contractIncCents: 1_234_567 }).valueExCents)).toBeLessThanOrEqual(1);
  });

  it("the activity line", () => {
    const [line] = activityFeed([{ id: "ev", invoiceId: "fin", type: "cash_price_adjustment", meta: { amount_cents: 40_000 }, createdAt: "2026-12-03T00:00:00Z" }], []);
    expect(line.title).toBe("Cash price — GST taken off the invoice");
    expect(line.amountCents).toBe(40_000);
  });
});

describe("Cash payments (GST exclusive) — the Activity section", () => {
  const invoices = [{ id: "a", number: "INV-0001", estimateId: "e1" }, { id: "b", number: "INV-0002", estimateId: "e2" }, { id: "c", number: null, estimateId: "e1" }];
  const jobs = [{ estimateId: "e1", address: "1 Fictional St", customer: "Sam Example" }, { estimateId: "e2", address: "2 Made-up Rd", customer: null }];
  const payments: DerivePayment[] = [
    pay("p1", "a", 1_000_000, { method: "cash", paidOn: "2026-11-20" }),                 // cash price
    pay("p2", "b", 55_000, { method: "cash", paidOn: "2026-12-01" }),                    // cash, no tick
    pay("p3", "a", 70_000, { method: "bank_transfer", paidOn: "2026-11-21" }),           // not cash
    pay("p4", "b", 80_000, { method: "cash", status: "reversed", paidOn: "2026-11-22" }),// undone
    pay("p5", "c", 200_000, { method: "cash", paidOn: "2026-06-30" }),                   // last financial year
    pay("p6", "demo-invoice", 999_999, { method: "cash", paidOn: "2026-11-23" }),        // its invoice was not read (a demo job)
  ];
  const creditNotes = [cashNote("a", "p1", 100_000), cashNote("c", "p5", 20_000), { invoiceId: "b", paymentId: "p2", reason: "correction", totalIncCents: 1 }];
  const view = (over: Partial<Parameters<typeof cashPaymentsView>[0]> = {}) => cashPaymentsView({ payments, creditNotes, invoices, jobs, today: "2026-12-03", ...over });

  it("the financial year runs 1 July to 30 June", () => {
    expect(fyEndingOf("2026-06-30")).toBe(2026);
    expect(fyEndingOf("2026-07-01")).toBe(2027);
    expect(fyEndingOf("2027-01-15")).toBe(2027);
  });

  it("this year's cash payments, newest first, each with the GST taken off; the totals are added up here", () => {
    const v = view();
    expect(v.fyEnding).toBe(2027);
    expect(v.years).toEqual([2027, 2026]);
    expect(v.rows.map((r) => r.paymentId)).toEqual(["p2", "p1"]);
    expect(v.rows[1]).toEqual({
      paymentId: "p1", paidOn: "2026-11-20", invoiceId: "a", invoiceNumber: "INV-0001", estimateId: "e1",
      address: "1 Fictional St", customer: "Sam Example", receivedCents: 1_000_000, gstOffCents: 100_000,
    });
    expect(v.rows[0].gstOffCents).toBe(0);                            // a correction credit is not a cash price
    expect(v.count).toBe(2);
    expect(v.receivedCents).toBe(1_055_000);
    expect(v.gstOffCents).toBe(100_000);
  });

  it("another year on request; an unknown year falls back to today's", () => {
    const last = view({ fyEnding: 2026 });
    expect(last.rows.map((r) => r.paymentId)).toEqual(["p5"]);
    expect(last.receivedCents).toBe(200_000);
    expect(last.gstOffCents).toBe(20_000);
    expect(view({ fyEnding: 1999 }).fyEnding).toBe(2027);
  });

  it("the list is bounded; the totals are still the whole year's", () => {
    const v = view({ limit: 1 });
    expect(v.rows).toHaveLength(1);
    expect(v.count).toBe(2);
    expect(v.receivedCents).toBe(1_055_000);
  });

  it("no cash payments: an empty year, zero totals, the current year still offered", () => {
    const v = cashPaymentsView({ payments: [], creditNotes: [], invoices, jobs, today: "2026-12-03" });
    expect(v).toMatchObject({ fyEnding: 2027, years: [2027], rows: [], count: 0, receivedCents: 0, gstOffCents: 0 });
  });
});

describe("the SQL twins say the same thing (migration text)", () => {
  const read = (f: string) => readFileSync(resolve(process.cwd(), "supabase/migrations", f), "utf8");
  const WO = read("20270325000000_invoice_write_off_balance.sql");
  const CASH = read("20270326000000_cash_payment_gst_exclusive.sql");
  const fn = (src: string, name: string) => {
    const at = src.indexOf(`create or replace function public.${name}(`);
    expect(at, `${name} is defined`).toBeGreaterThan(-1);
    return src.slice(at, src.indexOf("$$;", at));   // the body closes at the first `$$;` after it opens
  };

  it("both converge, start with the lock timeout and end by registering themselves", () => {
    for (const [src, name] of [[WO, "20270325000000_invoice_write_off_balance.sql"], [CASH, "20270326000000_cash_payment_gst_exclusive.sql"]] as const) {
      expect(src).toContain("set lock_timeout = '15s';");
      expect(src).not.toMatch(/^\s*create (table|index|unique index) (?!if not exists)/mi);
      expect(src).not.toMatch(/add column (?!if not exists)/i);
      expect(src).toMatch(/_expect_/);
      expect(src.trimEnd().endsWith(`insert into public._prod_migrations(name) values ('${name}') on conflict (name) do nothing;`)).toBe(true);
    }
  });

  it("write-off: staff only, reason required, the amount is the server's, callable by a staff session again", () => {
    const body = fn(WO, "invoice_write_off");
    expect(body).toContain("if not public.is_staff() then return 'error:not_staff'");
    expect(body).toContain("char_length(v_reason) < 3");
    expect(body).toContain("v_owed := greatest(v.total_inc_cents - v_credit - v_paid, 0)");
    expect(body).toContain("written_off_cents = v_owed::integer, written_off_at = now(), written_off_by = auth.uid()");
    expect(body).toContain("for update");
    expect(WO).toContain("grant execute on function public.invoice_write_off(uuid, text) to authenticated;");
  });

  it("the ledger: the same written-off and cash-price terms as ledger.ts, internal as before", () => {
    for (const src of [WO, CASH]) {
      const body = fn(src, "invoice_ledger");
      expect(body).toContain("i.status = 'written_off'");
      expect(body).toContain("i.status not in ('draft', 'void')");
      expect(body).toContain("p.status = 'succeeded'");
      expect(src).toContain("revoke execute on function public.invoice_ledger(uuid) from public, anon, authenticated;");
    }
    const body = fn(CASH, "invoice_ledger");
    expect(body).toContain("c.reason <> 'cash_price'");               // corrections are netted from invoiced
    expect(body).toContain("c.reason = 'cash_price'");                // cash-price credits come off the balance
    expect(body).toContain("est.accepted + vars.vars - pay.paid - cash.cash_credits - wo.written_off");
    expect(fn(WO, "invoice_ledger")).toContain("est.accepted + vars.vars - pay.paid - wo.written_off");
  });

  it("the cash payment: one function, figures from the server's own GST rule, the invoice totals untouched", () => {
    const body = fn(CASH, "invoice_record_cash_payment");
    expect(body).toContain("if not public.is_staff() then return 'error:not_staff'");
    expect(body).toContain("v_gst := public.gst_from_inc_cents(greatest(v_balance, 0), v_rate);");
    expect(body).toContain("v_cash := v_balance - v_gst;");
    expect(body).toContain("p_amount_cents is distinct from v_cash::integer");     // the browser's figure is only checked
    expect(body).toContain("insert into public.credit_notes");
    expect(body).toContain("'cash_price'");
    expect(body).toContain("public.invoice_record_payment(p_invoice_id, 'cash', v_cash::integer");
    expect(body).not.toMatch(/update public\.invoices/);                           // never rewrites the invoice
    expect(CASH).not.toMatch(/set\s+gst_cents\s*=/);
    expect(CASH).toContain("grant execute on function public.invoice_record_cash_payment(uuid, integer, text, date, boolean) to authenticated;");
  });

  it("recording a payment keeps every rule of 20270155 and nets the credit notes", () => {
    const body = fn(CASH, "invoice_record_payment");
    expect(body).toContain("v_issue := public.invoice_issue(p_invoice_id);");
    expect(body).toContain("return 'error:stripe_via_webhook'");
    expect(body).toContain("if p_amount_cents > round(v_balance * 1.05) then return 'error:exceeds_balance'");
    expect(body).toContain("v_balance := v.total_inc_cents - v_credit - v_paid;");
    expect(body).toContain("v_paid + p_amount_cents >= v.total_inc_cents - v_credit");
  });

  it("undo removes its own cash-price credit and refuses to strand another payment's", () => {
    const body = fn(CASH, "invoice_payment_undo");
    expect(body).toContain("return 'error:cash_price_settled'");
    expect(body).toMatch(/delete from public\.credit_notes c\s+where c\.payment_id = p\.id and c\.reason = 'cash_price'/);
    expect(body).toContain("if p.receipt_sent_at is not null then return 'error:receipt_sent'");
    expect(body).toContain("interval '10 minutes'");
  });

  it("the customer's invoice carries the amount taken off and nothing internal", () => {
    const body = fn(CASH, "invoice_by_token");
    expect(body).toContain("'credit_cents'");
    expect(body).not.toContain("c.reason,");
    expect(body).not.toContain("written_off_reason");
    expect(CASH).toContain("grant execute on function public.invoice_by_token(text) to anon, authenticated;");
  });
});

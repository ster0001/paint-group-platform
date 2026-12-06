import { expect, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { credentials, missingCreds, signIn, test, userIdFor } from "./helpers";
import { rpcAs, rpcAsJson, serviceClient } from "./fixtures/woLoop";
import { cleanupPaymentsJobs, isoDay, makePaymentsJob, type PaymentsJob } from "./fixtures/paymentsJobs";

/**
 * Tom, 3 Dec — the money batch. Needs migrations 20270325 and 20270326 on the
 * database under test.
 *
 *   1. Write-offs ("Update so we can write off payments"): the UNPAID balance of
 *      one invoice is written off with a reason. Money already received stays
 *      paid, the job shows "Written off", and it leaves the owing sections.
 *   2. Cash at the cash price ("when cash is recorded as a payment — the GST
 *      component is removed … recorded separately as a cash payments folder —
 *      GST exclusive"): the GST comes off by a credit note, the invoice itself is
 *      untouched, it reads paid in full at the ex-GST amount, and the payment is
 *      listed under Activity → "Cash payments (GST exclusive)".
 *
 * Driven through the real pages as staff; the database is read back after each.
 * Everything made here is removed in afterAll (credit notes first — they hold
 * their invoice and their payment).
 */
const staff = credentials("STAFF");
const contractor = credentials("CONTRACTOR");
const db: SupabaseClient | null = serviceClient();
const stamp = `M3${Date.now().toString(36).slice(-6).toUpperCase()}`;
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const made: PaymentsJob[] = [];

const money = (cents: number) => `$${(cents / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const panel = (page: Page) => page.getByTestId("pm-panel");

async function job(label: string, opts: Parameters<typeof makePaymentsJob>[4]) {
  const j = await makePaymentsJob(db!, contractor!.email, stamp, label, opts);
  made.push(j);
  return j;
}
type Inv = { id: string; kind: string; status: string; number: string | null; token: string; subtotal_ex_cents: number; gst_cents: number; total_inc_cents: number; written_off_reason: string; written_off_cents: number | null; written_off_by: string | null };
const invoicesOf = async (j: PaymentsJob): Promise<Inv[]> => {
  const { data, error } = await db!.from("invoices")
    .select("id, kind, status, number, token, subtotal_ex_cents, gst_cents, total_inc_cents, written_off_reason, written_off_cents, written_off_by")
    .eq("estimate_id", j.f.estimateId).order("created_at");
  if (error) throw error;
  return data as Inv[];
};
const invoiceOf = async (j: PaymentsJob, kind: string) => (await invoicesOf(j)).find((i) => i.kind === kind)!;
const ledgerOf = async (j: PaymentsJob) =>
  (await rpcAsJson<Record<string, number>[]>(staff!, "invoice_ledger_staff", { p_estimate_id: j.f.estimateId }))[0];

test.describe("Money batch — a customer can't reach it", () => {
  test("an anonymous session is refused by the write-off and the cash payment", async () => {
    const visitor = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    expect((await visitor.auth.signInAnonymously()).error).toBeNull();
    const nobody = "00000000-0000-4000-8000-000000000000";
    for (const [fn, args] of [
      ["invoice_write_off", { p_invoice_id: nobody, p_reason: "not mine to write off" }],
      ["invoice_record_cash_payment", { p_invoice_id: nobody, p_amount_cents: 100 }],
    ] as const) {
      const { data, error } = await visitor.rpc(fn, args);
      expect(error?.code === "42501" || data === "error:not_staff", `${fn} answered ${JSON.stringify(data ?? error)}`).toBe(true);
    }
    // The credit notes themselves are staff-only (RLS): a customer session reads none.
    const { data: notes } = await visitor.from("credit_notes").select("id").limit(1);
    expect(notes ?? []).toHaveLength(0);
  });
});

test.describe("Money batch — as staff (Tom, 3 Dec)", () => {
  test.setTimeout(240_000);
  test.skip(!staff || !contractor, missingCreds("STAFF"));
  test.skip(!db, "set SUPABASE_SERVICE_ROLE_KEY to build the fixture jobs");

  test.afterAll(async () => {
    if (!db || process.env.E2E_KEEP) return;
    for (const j of made) {
      const ids = (await invoicesOf(j)).map((i) => i.id);
      if (!ids.length) continue;
      // credit_notes → invoices and → payments are RESTRICT: they go first.
      const { error } = await db.from("credit_notes").delete().in("invoice_id", ids);
      if (error) throw new Error(`credit notes cleanup: ${error.message}`);
    }
    await cleanupPaymentsJobs(db, made);
  });

  test("write off a part-paid invoice: the paid part stays, the job shows Written off and leaves the owing sections", async ({ page }) => {
    // $11,000 job, closed. Deposit $5,500 paid. Final $5,500: $2,000 received, $3,500 never coming.
    const j = await job("Writeoff", { contractCents: 1_100_000, stage: "closed", invoices: [
      { kind: "deposit", status: "paid", total: 550_000, due: isoDay(-30), paid: true },
      { kind: "final", status: "partially_paid", total: 550_000, due: isoDay(-5) },
    ] });
    const final = await invoiceOf(j, "final");
    const { error: payErr } = await db!.from("payments").insert({ invoice_id: final.id, amount_cents: 200_000, method: "bank_transfer", status: "succeeded", paid_on: isoDay(-8) });
    if (payErr) throw payErr;
    const staffId = await userIdFor(staff!);
    expect(Number((await ledgerOf(j)).balance_cents)).toBe(350_000);

    await signIn(page, staff!, /home|estimates|today|quote|crm|invoicing/);
    // Owing before: it is on the page's active views.
    await page.goto(`/invoicing?view=table&q=${encodeURIComponent(j.address)}`);
    await expect(page.locator(".pm .tr", { hasText: j.address })).toBeVisible({ timeout: 30_000 });

    await page.goto(`/invoicing/job/${j.f.estimateId}`);
    await expect(panel(page).getByTestId("money-strip")).toContainText(`Still owing${money(350_000)}`, { timeout: 30_000 });
    const card = panel(page).locator('.inv[data-kind="final"]');

    // The prompt takes the reason; the confirm states the amount.
    const dialogs: string[] = [];
    page.on("dialog", (d) => { dialogs.push(d.message()); void d.accept(d.type() === "prompt" ? "Customer in liquidation" : undefined); });
    await card.getByTestId("write-off").click();
    await expect.poll(async () => (await invoiceOf(j, "final")).status, { timeout: 30_000 }).toBe("written_off");
    expect(dialogs.join(" | ")).toContain(`Write off the unpaid ${money(350_000)}`);
    expect(dialogs.join(" | ")).toContain(`The ${money(200_000)} already received stays as paid.`);
    expect(dialogs.join(" | ")).toContain("cannot be undone");

    // The record: the server's amount, the reason, who; the invoice's own figures untouched.
    const after = await invoiceOf(j, "final");
    expect(after).toMatchObject({ written_off_cents: 350_000, written_off_reason: "Customer in liquidation", written_off_by: staffId, total_inc_cents: 550_000, gst_cents: final.gst_cents });
    const { data: events } = await db!.from("invoice_events").select("type, meta").eq("invoice_id", final.id).eq("type", "written_off");
    expect(events).toHaveLength(1);
    expect((events![0] as { meta: Record<string, unknown> }).meta).toMatchObject({ amount_cents: 350_000, paid_cents: 200_000, reason: "Customer in liquidation" });

    // The job panel: paid $7,500, nothing owing, Written off $3,500.
    await page.reload();
    await expect(panel(page).getByTestId("money-written-off")).toContainText(`Written off ${money(350_000)}`, { timeout: 30_000 });
    await expect(panel(page).getByTestId("money-strip")).toContainText(`Paid${money(750_000)}`);
    await expect(panel(page).getByTestId("money-strip")).toContainText(`Still owing${money(0)}`);
    await expect(card.getByTestId("tag-written-off")).toBeVisible();
    await expect(card).toContainText("Customer in liquidation");
    await expect(card.getByTestId("write-off")).toHaveCount(0);            // no second write-off, no undo
    // Profit: the job value drops by the ex-GST of what was written off ($3,500 → $3,181.82).
    await page.goto(`/invoicing/job/${j.f.estimateId}?jt=out`);
    await expect(panel(page).locator(".sum")).toContainText(`Job value, excluding GST${money(1_000_000 - 318_182)}`, { timeout: 30_000 });

    // It left the owing sections: off the active table, back only under Show paid.
    await page.goto(`/invoicing?view=table&q=${encodeURIComponent(j.address)}`);
    await expect(page.getByTestId("pm-headline")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".pm .tr", { hasText: j.address })).toHaveCount(0);
    await page.goto(`/invoicing?view=chase&q=${encodeURIComponent(j.address)}`);
    await expect(page.getByTestId("pm-headline")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".pm .job", { hasText: j.address })).toHaveCount(0);
    await page.goto(`/invoicing?view=table&paid=1&q=${encodeURIComponent(j.address)}`);
    await expect(page.locator(".pm .tr", { hasText: j.address })).toContainText("Paid in full", { timeout: 30_000 });

    // The SQL ledger agrees: nothing owed, and the written-off invoice still counts as invoiced.
    const led = await ledgerOf(j);
    expect(Number(led.balance_cents)).toBe(0);
    expect(Number(led.invoiced_cents)).toBe(1_100_000);
    expect(Number(led.paid_cents)).toBe(750_000);
    // It cannot be written off twice, and a reason is required.
    expect(await rpcAs(staff!, "invoice_write_off", { p_invoice_id: final.id, p_reason: "again" })).toBe("error:not_writeoffable");
  });

  test("cash at the cash price: GST off by a credit note, paid in full at the ex-GST amount, listed under Cash payments (GST exclusive)", async ({ page, browser }) => {
    // $11,000 job under way. Deposit $5,500 paid by bank. Final $5,500 sent — paid in cash: $5,000, $500 GST taken off.
    const j = await job("Cashprice", { contractCents: 1_100_000, stage: "in_progress", startDate: isoDay(-3), invoices: [
      { kind: "deposit", status: "paid", total: 550_000, due: isoDay(-20), paid: true },
      { kind: "final", status: "sent", total: 550_000, due: isoDay(5) },
    ] });
    const final = await invoiceOf(j, "final");

    // The server refuses a figure that is not its own, and writes nothing.
    expect(await rpcAs(staff!, "invoice_record_cash_payment", { p_invoice_id: final.id, p_amount_cents: 499_999 })).toBe("error:cash_price_amount");
    const { data: none } = await db!.from("credit_notes").select("id").eq("invoice_id", final.id);
    expect(none ?? []).toHaveLength(0);

    await signIn(page, staff!, /home|estimates|today|quote|crm|invoicing/);
    await page.goto(`/invoicing/job/${j.f.estimateId}`);
    const card = panel(page).locator('.inv[data-kind="final"]');
    await expect(card).toBeVisible({ timeout: 30_000 });
    await card.getByRole("button", { name: "Record a payment" }).click();
    const sheet = page.getByRole("dialog", { name: "Record a payment" });
    await sheet.getByRole("button", { name: "Cash", exact: true }).click();

    // The tick is on for cash; the amount is the GST-exclusive balance and cannot be typed over.
    const tick = sheet.getByRole("switch", { name: "Cash price — take the GST off this invoice" });
    await expect(tick).toHaveAttribute("aria-checked", "true");
    await expect(sheet.getByLabel("Amount received")).toHaveValue("5000.00");
    await expect(sheet.getByTestId("cash-price-line")).toContainText(`Owing ${money(550_000)}, less GST ${money(50_000)}: ${money(500_000)} in cash settles it.`);
    // Off: the full amount again. On again: back to the cash price.
    await tick.click();
    await expect(sheet.getByLabel("Amount received")).toHaveValue("5500.00");
    await tick.click();
    await expect(sheet.getByLabel("Amount received")).toHaveValue("5000.00");
    const notify = sheet.getByRole("switch", { name: "Send notification of payment" });
    if ((await notify.getAttribute("aria-checked")) === "true") await notify.click();
    await sheet.getByRole("button", { name: "Record payment" }).click();
    await expect(page.getByTestId("pm-toast")).toContainText(`Cash price: ${money(50_000)} GST taken off, the invoice is paid in full.`, { timeout: 20_000 });

    // The records: the invoice's stored figures are untouched; one cash payment; one GST-only credit note tied to it.
    await expect.poll(async () => (await invoiceOf(j, "final")).status, { timeout: 20_000 }).toBe("paid");
    const after = await invoiceOf(j, "final");
    expect(after).toMatchObject({ total_inc_cents: 550_000, gst_cents: final.gst_cents, subtotal_ex_cents: final.subtotal_ex_cents });
    const { data: pays } = await db!.from("payments").select("id, method, status, amount_cents").eq("invoice_id", final.id);
    expect(pays).toHaveLength(1);
    expect(pays![0]).toMatchObject({ method: "cash", status: "succeeded", amount_cents: 500_000 });
    const { data: notes } = await db!.from("credit_notes").select("reason, subtotal_ex_cents, gst_cents, total_inc_cents, payment_id").eq("invoice_id", final.id);
    expect(notes).toEqual([{ reason: "cash_price", subtotal_ex_cents: 0, gst_cents: 50_000, total_inc_cents: 50_000, payment_id: (pays![0] as { id: string }).id }]);
    const { data: events } = await db!.from("invoice_events").select("type, meta").eq("invoice_id", final.id).eq("type", "cash_price_adjustment");
    expect(events).toHaveLength(1);
    expect((events![0] as { meta: Record<string, unknown> }).meta).toMatchObject({ amount_cents: 50_000, cash_cents: 500_000, balance_before_cents: 550_000 });

    // The job: paid in full at the lower amount, the adjustment in words.
    await page.reload();
    await expect(panel(page).getByTestId("money-strip")).toContainText(`Paid${money(1_050_000)}`, { timeout: 30_000 });
    await expect(panel(page).getByTestId("money-strip")).toContainText(`Still owing${money(0)}`);
    await expect(panel(page).getByTestId("money-cash-price")).toContainText(`Cash price adjustment −${money(50_000)}`);
    await expect(card.getByTestId("cash-price-note")).toContainText(money(50_000));
    await expect(card.locator(".tag.paid, .tag.cash")).toBeVisible();
    await expect(panel(page)).toContainText("Paid in full");

    // The invoice page reads paid in full, with the adjustment as its own line.
    await page.goto(`/invoicing/inv/${final.id}`);
    await expect(page.getByTestId("doc-total")).toContainText(money(550_000), { timeout: 30_000 });
    await expect(page.getByTestId("doc-cash-credit")).toContainText(`−${money(50_000)}`);
    await expect(page.getByTestId("doc-balance")).toContainText("paid in full");
    await expect(page.getByTestId("doc-balance")).toContainText(money(0));

    // Activity → "Cash payments (GST exclusive)": the row, the GST taken off, and a total.
    await page.goto("/invoicing?tab=act&call=1");
    const folder = page.getByTestId("cash-payments");
    await expect(folder.getByRole("heading", { name: "Cash payments (GST exclusive)" })).toBeVisible({ timeout: 30_000 });
    const row = folder.locator(`[data-testid="cash-payment-row"][data-invoice="${final.id}"]`);
    await expect(row).toContainText(j.address);
    await expect(row).toContainText("Cashprice Customer");
    await expect(row).toContainText(after.number!);
    await expect(row.getByTestId("cash-received-amount")).toHaveText(money(500_000));
    await expect(row.getByTestId("cash-gst-off-amount")).toHaveText(`GST taken off ${money(50_000)}`);
    await expect(folder.getByTestId("cash-payments-total")).toContainText("GST taken off");

    // The SQL ledger agrees: nothing owed, and the GST taken off is NOT back on "to invoice".
    const led = await ledgerOf(j);
    expect(Number(led.balance_cents)).toBe(0);
    expect(Number(led.invoiced_cents)).toBe(1_100_000);
    expect(Number(led.paid_cents)).toBe(1_050_000);

    // The customer's own copy: the adjustment as a plain line, a balance of $0 — not the GST still owing.
    const customer = await (await browser.newContext()).newPage();
    await customer.goto(`/i/${after.token}`);
    const doc = customer.getByTestId("invoice-sheet");
    await expect(doc).toBeVisible({ timeout: 30_000 });
    await expect(doc.getByTestId("total-inc")).toHaveText(money(550_000));
    await expect(doc.getByTestId("gst-amount")).toHaveText(money(final.gst_cents));   // the invoice's GST is not rewritten
    await expect(doc.getByTestId("cash-price-adjustment")).toContainText("Cash price adjustment");
    await expect(doc.getByTestId("cash-price-adjustment")).toContainText(`−${money(50_000)}`);
    await expect(doc.getByTestId("balance-due")).toContainText(money(0));
    await expect(doc).not.toContainText("cash_price");
    await customer.context().close();
  });
});

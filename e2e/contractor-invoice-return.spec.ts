import { expect, type Page } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  contractorIdForEmail, createLoopFixture, destroyLoopFixture,
  serviceClient, rpcAs, type LoopFixture,
} from "./fixtures/woLoop";
import { credentials, missingCreds, signIn, test } from "./helpers";

/**
 * Amend · cancel · decline (Tom, 11 Dec 2026), AS THE CONTRACTOR and AS THE OFFICE.
 *
 *   1. a contractor can amend or cancel an invoice they have sent, until the
 *      office approves it;
 *   2. the office can decline a sent invoice, or cancel an approved one, with a
 *      reason the contractor reads before they send it again.
 *
 * Either way the invoice steps back to a draft through ONE function
 * (contractor_invoice_return), keeps its number, and stops counting as invoiced.
 */

const db: SupabaseClient | null = serviceClient();
const staff = credentials("STAFF");
const contractor = credentials("CONTRACTOR");

const ciRowOn = (page: Page, id: string) => page.locator(`.pm .prow[data-ci="${id}"]`);
const sectionOf = (page: Page, title: string) => page.locator(".pm section.sec", { has: page.getByRole("heading", { name: title, exact: true }) });

type Ci = {
  id: string; status: string; number: string | null; claimed_ex_cents: number; auto_draft_source: string;
  returned_by: string | null; return_action: string | null; return_reason: string;
};
async function invoicesOn(workOrderId: string): Promise<Ci[]> {
  const { data, error } = await db!.from("contractor_invoices")
    .select("id, status, number, claimed_ex_cents, auto_draft_source, returned_by, return_action, return_reason")
    .eq("work_order_id", workOrderId).order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []) as Ci[];
}

let claimJob: LoopFixture | null = null;   // a claim, amended, declined, cancelled
let signoffJob: LoopFixture | null = null; // the sign-off invoice
let contractorId = "";
let claimId = "";
let claimNumber = "";

const DECLINE_REASON = "This one is for the fence, not the house. Please split it.";
const CANCEL_REASON = "Approved by mistake, the amount needs another look.";

async function sendBack(page: Page, id: string, button: "Decline" | "Cancel invoice", reason: string) {
  await ciRowOn(page, id).getByRole("button", { name: button, exact: true }).click();
  const sheet = page.getByRole("dialog", { name: /Send .* back|Cancel .*/ });
  await sheet.getByLabel("Reason for the contractor").fill(reason);
  await sheet.getByTestId("ci-return-confirm").click();
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  if (!db || !staff || !contractor) return;
  contractorId = (await contractorIdForEmail(db, contractor.email))!;
  claimJob = await createLoopFixture(db, contractorId, [{ heading: "Front", labels: ["Walls"] }]);
  signoffJob = await createLoopFixture(db, contractorId, [{ heading: "Rear", labels: ["Walls"] }]);
  await db.from("work_orders").update({ contractor_payment_cents: 200_000 }).eq("id", claimJob.workOrderId);
  await db.from("work_orders").update({ contractor_payment_cents: 90_000 }).eq("id", signoffJob.workOrderId);
  await db.from("contractors").update({
    abn: "12 345 678 901", address: "1 Test St, Melbourne", gst_registered: false, rcti_agreement_signed_at: null,
  }).eq("id", contractorId);
});

test.afterAll(async () => {
  if (!db || !staff || !contractor) return;
  await destroyLoopFixture(db, claimJob);
  await destroyLoopFixture(db, signoffJob);
});

test.describe("contractor invoices — amend, cancel, decline", () => {
  test.skip(!db, "set SUPABASE_SERVICE_ROLE_KEY to build the fixtures");
  test.skip(!staff, missingCreds("STAFF"));
  test.skip(!contractor, missingCreds("CONTRACTOR"));

  test("the contractor amends a sent invoice: new figure, same number, one invoice", async ({ page }) => {
    const sent = await rpcAs(contractor!, "contractor_invoice_request", {
      p_work_order_id: claimJob!.workOrderId, p_mode: "fixed", p_value: 500,
    });
    expect(sent).toMatch(/^ok:/);
    claimId = sent.slice(3);
    claimNumber = (await invoicesOn(claimJob!.workOrderId))[0].number!;
    expect(claimNumber).toMatch(/^CI-\d{4,}$/);

    await signIn(page, contractor!, /\/portal/);
    await page.goto(`/portal/money/${claimId}`);
    await expect(page.getByTestId("ci-status")).toContainText("With the office");
    await page.getByTestId("ci-amend").click();

    // The form opens on what was sent.
    await expect(page.getByTestId("claim-dollars")).toHaveValue("500.00");
    await page.getByTestId("claim-dollars").fill("600");
    await expect(page.getByTestId("send-claim")).toContainText("$600.00");
    await page.getByTestId("send-claim").click();

    await expect.poll(async () => (await invoicesOn(claimJob!.workOrderId)).map((c) => `${c.status}:${c.claimed_ex_cents}:${c.number}`), { timeout: 20_000 })
      .toEqual([`submitted:60000:${claimNumber}`]);
    claimId = (await invoicesOn(claimJob!.workOrderId))[0].id;
    await page.waitForURL(new RegExp(`/portal/money/${claimId}$`), { timeout: 15_000 });
    await expect(page.getByTestId("ci-total")).toContainText("$600.00");
  });

  test("an amended figure is still bounded by what is left on the job", async () => {
    // $2,000 job, this invoice is the only one: $2,100 is refused and the sent invoice is untouched.
    expect(await rpcAs(contractor!, "contractor_invoice_request", {
      p_work_order_id: claimJob!.workOrderId, p_mode: "fixed", p_value: 2100, p_replace_id: claimId,
    })).toBe("error:exceeds_remaining");
    expect((await invoicesOn(claimJob!.workOrderId)).map((c) => `${c.id}:${c.status}:${c.claimed_ex_cents}`)).toEqual([`${claimId}:submitted:60000`]);
  });

  test("who may do what: only the office declines, and never without a reason", async () => {
    expect(await rpcAs(contractor!, "contractor_invoice_return", { p_id: claimId, p_action: "decline", p_reason: "no" })).toBe("error:not_staff");
    expect(await rpcAs(staff!, "contractor_invoice_return", { p_id: claimId, p_action: "decline", p_reason: " " })).toBe("error:reason_required");
    expect(await rpcAs(staff!, "contractor_invoice_return", { p_id: claimId, p_action: "amend", p_reason: "" })).toBe("error:not_yours");
    expect((await invoicesOn(claimJob!.workOrderId))[0].status).toBe("submitted");
  });

  test("the office declines it with a reason: it leaves To approve and the reason stays on the row", async ({ page }) => {
    await signIn(page, staff!, /\/(home|estimates)/);
    await page.goto("/invoicing?tab=con");
    await expect(sectionOf(page, "To approve").locator(`[data-ci="${claimId}"]`)).toBeVisible({ timeout: 30_000 });

    await sendBack(page, claimId, "Decline", DECLINE_REASON);

    const back = sectionOf(page, "With the contractor").locator(`[data-ci="${claimId}"]`);
    await expect(back).toBeVisible({ timeout: 20_000 });
    await expect(back.getByTestId("ci-returned")).toContainText("Declined");
    await expect(back.getByTestId("ci-returned")).toContainText(DECLINE_REASON);
    await expect(back.getByRole("button", { name: "Approve" })).toHaveCount(0);

    const [row] = await invoicesOn(claimJob!.workOrderId);
    expect(row).toMatchObject({ status: "draft", number: claimNumber, returned_by: "office", return_action: "decline", return_reason: DECLINE_REASON });
  });

  test("the contractor reads the reason, fixes the invoice and sends it again under the same number", async ({ page }) => {
    await signIn(page, contractor!, /\/portal/);
    await page.goto("/portal/money");
    const card = page.getByTestId(`ci-${claimId}`);
    await expect(card).toContainText("Sent back by the office");
    await expect(card).toContainText(DECLINE_REASON);

    await card.getByRole("link").first().click();
    await expect(page.getByTestId("ci-return-note")).toContainText(DECLINE_REASON);
    await expect(page.getByTestId("ci-status")).toContainText("Sent back");
    // A sent-back invoice does not count as invoiced: the whole job is open again.
    await expect(page.getByTestId("request-claim")).toContainText("$2,000.00 left to invoice");

    await page.getByTestId("claim-dollars").fill("550");
    await page.getByTestId("send-claim").click();
    await expect.poll(async () => (await invoicesOn(claimJob!.workOrderId)).map((c) => `${c.status}:${c.claimed_ex_cents}:${c.number}`), { timeout: 20_000 })
      .toEqual([`submitted:55000:${claimNumber}`]);
    claimId = (await invoicesOn(claimJob!.workOrderId))[0].id;
  });

  test("the office cancels an approved invoice with a reason; the contractor then cancels it for good", async ({ page }) => {
    expect(await rpcAs(staff!, "contractor_invoice_approve", { p_id: claimId })).toBe("ok:approved");
    // Approved is the office's: the contractor can no longer pull it back themselves.
    expect(await rpcAs(contractor!, "contractor_invoice_return", { p_id: claimId, p_action: "cancel", p_reason: "" })).toBe("error:already_approved");

    await signIn(page, staff!, /\/(home|estimates)/);
    await page.goto("/invoicing?tab=con");
    await expect(sectionOf(page, "Approved, to pay").locator(`[data-ci="${claimId}"]`)).toBeVisible({ timeout: 30_000 });
    await sendBack(page, claimId, "Cancel invoice", CANCEL_REASON);
    const back = sectionOf(page, "With the contractor").locator(`[data-ci="${claimId}"]`);
    await expect(back.getByTestId("ci-returned")).toContainText(CANCEL_REASON, { timeout: 20_000 });
    expect((await invoicesOn(claimJob!.workOrderId))[0]).toMatchObject({ status: "draft", returned_by: "office", return_action: "cancel" });

    await signIn(page, contractor!, /\/portal/);
    await page.goto(`/portal/money/${claimId}`);
    await expect(page.getByTestId("ci-return-note")).toContainText(CANCEL_REASON);
    await page.getByTestId("ci-cancel").click();
    await page.getByTestId("ci-cancel-confirm").click();
    await page.waitForURL(/\/portal\/money$/, { timeout: 15_000 });
    await expect.poll(async () => (await invoicesOn(claimJob!.workOrderId)).length, { timeout: 20_000 }).toBe(0);
  });

  test("the sign-off invoice: taken back to amend, resubmitted under its own number; a paid one never moves", async () => {
    const drafted = await db!.rpc("contractor_invoice_draft", { p_work_order_id: signoffJob!.workOrderId });
    expect(String(drafted.data)).toMatch(/^ok:/);
    const id = String(drafted.data).slice(3);
    expect(await rpcAs(contractor!, "contractor_invoice_submit", { p_id: id })).toBe("ok:submitted");
    const number = (await invoicesOn(signoffJob!.workOrderId))[0].number;

    expect(await rpcAs(contractor!, "contractor_invoice_return", { p_id: id, p_action: "amend", p_reason: "" })).toBe("ok:draft");
    expect((await invoicesOn(signoffJob!.workOrderId))[0]).toMatchObject({ id, status: "draft", number, returned_by: "contractor", return_action: "amend" });

    // The agreed amount moved while it was back with them: the resubmit carries the new figure.
    await db!.from("work_orders").update({ contractor_payment_cents: 95_000 }).eq("id", signoffJob!.workOrderId);
    expect(await rpcAs(contractor!, "contractor_invoice_submit", { p_id: id })).toBe("ok:submitted");
    expect((await invoicesOn(signoffJob!.workOrderId))[0]).toMatchObject({ id, status: "submitted", number, claimed_ex_cents: 95_000 });

    // Cancel by the contractor puts the platform's draft back; it is not deleted.
    expect(await rpcAs(contractor!, "contractor_invoice_return", { p_id: id, p_action: "cancel", p_reason: "" })).toBe("ok:draft");
    expect(await rpcAs(contractor!, "contractor_invoice_submit", { p_id: id })).toBe("ok:submitted");

    expect(await rpcAs(staff!, "contractor_invoice_approve", { p_id: id })).toBe("ok:approved");
    expect(await rpcAs(staff!, "contractor_invoice_mark_paid", { p_id: id, p_reference: "EFT-RETURN-01" })).toBe("ok:paid");
    expect(await rpcAs(staff!, "contractor_invoice_return", { p_id: id, p_action: "cancel", p_reason: "too late" })).toBe("error:already_paid");
    expect(await rpcAs(contractor!, "contractor_invoice_return", { p_id: id, p_action: "amend", p_reason: "" })).toBe("error:already_paid");
  });
});

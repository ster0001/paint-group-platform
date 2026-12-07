import { expect } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { serviceClient } from "./fixtures/woLoop";
import { credentials, missingCreds, signIn, test } from "./helpers";

/**
 * Tom's batch, 3 Dec 2026 — the estimates items.
 *
 *   E1  "Online estimate (quote without a visit)": a tick in the builder's Job
 *       settings card, a chip beside the brand pill on the estimates list, and
 *       every customer-wizard estimate born ticked (migration 20270322).
 *   E3  Two more enquiry sources in the picker: Real estate, Post card (20270323).
 *   E4  "Estimate booked" and E5 "Not interested": the OFFICE MARK — a solid pill
 *       in the Status cell, set from the row, never a status change (20270324).
 *
 * Staff-only screens: the estimates list and the builder have no customer view
 * to drive, so these run as staff. What a customer can do with the columns is
 * asserted at the database instead — the mark and the tick are writable only
 * through their staff RPCs.
 *
 * Everything this file creates is removed in afterAll.
 */
const db: SupabaseClient | null = serviceClient();
const staff = credentials("STAFF");
const run = randomBytes(4).toString("hex");
const TAG = `b3est${run}`;

const estimates: Record<string, string> = {};

async function plant(key: string, row: Record<string, unknown>): Promise<string> {
  const { data, error } = await db!.from("estimates").insert({
    title: `Batch three ${key} ${TAG}`, level_of_finish: 3, total_cents: 420_000,
    builder_state: { blocks: [], contact: { first_name: "Batch", last_name: `${key}${run}`, email: `pg.e2e.b3est.${key}.${run}@example.com` } },
    ...row,
  }).select("id").single();
  if (error) throw new Error(`estimate insert (${key}): ${error.message}`);
  estimates[key] = data.id as string;
  return data.id as string;
}

const markOf = async (id: string) => {
  const { data, error } = await db!.from("estimates").select("office_mark, office_mark_at, office_mark_by, online_estimate, status").eq("id", id).single();
  if (error) throw new Error(error.message);
  return data as { office_mark: string | null; office_mark_at: string | null; office_mark_by: string | null; online_estimate: boolean; status: string };
};

test.describe("Tom's batch 3 Dec · estimates: online estimate, enquiry sources, office mark", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!db || !staff, missingCreds("STAFF"));

  test.beforeAll(async () => {
    const now = new Date().toISOString();
    await plant("draft", { status: "draft", source: "manual" });
    await plant("sent", { status: "sent", source: "manual", sent_at: now, lead_source: "referral" });
    await plant("accepted", { status: "accepted", source: "manual", sent_at: now, viewed_at: now, accepted_at: now, lead_source: "referral" });
    // The customer wizard's own source tag. Born UNTICKED since 6 Dec 2026 (Tom: "please remove auto ticking");
    // `ticked` is the same kind of estimate with the box ticked by the office, for the chip.
    await plant("wizard", { status: "draft", source: "customer_intake" });
    await plant("ticked", { status: "draft", source: "customer_intake" });
    const up = await db!.from("estimates").update({ online_estimate: true }).eq("id", estimates.ticked);
    if (up.error) throw new Error(`tick the online estimate: ${up.error.message}`);
  });

  test.afterAll(async () => {
    if (!db) return;
    const ids = Object.values(estimates);
    if (ids.length) await db.from("estimates").delete().in("id", ids);
  });

  test("nothing is born an online estimate — not a customer-wizard estimate, not a staff one (Tom, 6 Dec 2026)", async () => {
    expect((await markOf(estimates.wizard)).online_estimate).toBe(false);
    expect((await markOf(estimates.draft)).online_estimate).toBe(false);
  });

  test("the list shows the Online estimate chip beside the brand pill on the ticked row only", async ({ page }) => {
    await signIn(page, staff!, /home|estimates|today|quote|crm/);
    await page.goto(`/estimates?q=${TAG}`);
    await expect(page.getByTestId(`estimate-online-${estimates.ticked}`)).toHaveText("Online estimate");
    await expect(page.getByTestId(`estimate-online-${estimates.wizard}`)).toHaveCount(0);
    await expect(page.getByTestId(`status-${estimates.draft}`)).toBeVisible();
    await expect(page.getByTestId(`estimate-online-${estimates.draft}`)).toHaveCount(0);
  });

  test("Estimate booked is set from the row, shows as a solid pill, and does not move the status", async ({ page }) => {
    await signIn(page, staff!, /home|estimates|today|quote|crm/);
    await page.goto(`/estimates?q=${TAG}`);
    const id = estimates.sent;
    await expect(page.getByTestId(`office-mark-${id}`)).toHaveCount(0);
    await page.getByTestId(`office-mark-select-${id}`).selectOption("estimate_booked");
    await expect(page.getByTestId(`office-mark-${id}`)).toHaveText("Estimate booked");
    await expect(page.getByTestId(`office-mark-${id}`)).toHaveAttribute("data-mark", "estimate_booked");
    await expect.poll(async () => (await markOf(id)).office_mark, { timeout: 15_000 }).toBe("estimate_booked");
    const row = await markOf(id);
    expect(row.status).toBe("sent");
    expect(row.office_mark_at).toBeTruthy();
    expect(row.office_mark_by).toBeTruthy();
    // The change is on the estimate's own event log.
    const ev = await db!.from("estimate_events").select("type, payload").eq("estimate_id", id).eq("type", "office_mark_changed");
    expect(ev.error).toBeNull();
    expect(ev.data?.[0]?.payload).toMatchObject({ to: "estimate_booked", from: null });
    // It survives a reload — it is the row's, not the browser's.
    await page.reload();
    await expect(page.getByTestId(`office-mark-${id}`)).toHaveText("Estimate booked");
    await expect(page.getByTestId(`status-${id}`)).toHaveText(/sent/i);
  });

  test("Not interested is set from the row, and clears again", async ({ page }) => {
    await signIn(page, staff!, /home|estimates|today|quote|crm/);
    await page.goto(`/estimates?q=${TAG}`);
    const id = estimates.draft;
    await page.getByTestId(`office-mark-select-${id}`).selectOption("not_interested");
    await expect(page.getByTestId(`office-mark-${id}`)).toHaveText("Not interested");
    await expect.poll(async () => (await markOf(id)).office_mark, { timeout: 15_000 }).toBe("not_interested");
    expect((await markOf(id)).status).toBe("draft");

    await page.getByTestId(`office-mark-select-${id}`).selectOption("");
    await expect(page.getByTestId(`office-mark-${id}`)).toHaveCount(0);
    await expect.poll(async () => (await markOf(id)).office_mark, { timeout: 15_000 }).toBeNull();
    // Left marked for the rest of the run: the next test reads the pill in the builder's bar.
    await page.getByTestId(`office-mark-select-${id}`).selectOption("not_interested");
    await expect.poll(async () => (await markOf(id)).office_mark, { timeout: 15_000 }).toBe("not_interested");
  });

  test("an accepted estimate cannot be marked Not interested — on the row or at the database", async ({ page }) => {
    await signIn(page, staff!, /home|estimates|today|quote|crm/);
    await page.goto(`/estimates?q=${TAG}`);
    const id = estimates.accepted;
    const select = page.getByTestId(`office-mark-select-${id}`);
    await expect(select.locator('option[value="not_interested"]')).toBeDisabled();
    await expect(select.locator('option[value="estimate_booked"]')).toBeEnabled();
    // The service key carries no staff claim, so the RPC refuses it outright — the mark has one door.
    const viaService = await db!.rpc("estimate_set_office_mark", { p_estimate_id: id, p_mark: "not_interested" });
    expect(viaService.error).toBeNull();
    expect(viaService.data).toBe("error:not_staff");
    expect((await markOf(id)).office_mark).toBeNull();
  });

  test("ticking Online estimate in the builder puts the chip on the list; the bar shows the mark", async ({ page }) => {
    await signIn(page, staff!, /home|estimates|today|quote|crm/);
    const id = estimates.draft;
    await page.goto(`/quote?id=${id}`);
    await expect(page.getByTestId("estimate-bar-office-mark")).toHaveText("Not interested");
    await expect(page.getByTestId("estimate-bar-online")).toHaveCount(0);
    const tick = page.getByTestId("online-estimate");
    await expect(tick).not.toBeChecked();
    await tick.check();
    await expect(page.getByTestId("online-estimate-msg")).toContainText("Online estimate on the list");
    await expect.poll(async () => (await markOf(id)).online_estimate, { timeout: 15_000 }).toBe(true);

    await page.goto(`/estimates?q=${TAG}`);
    await expect(page.getByTestId(`estimate-online-${id}`)).toHaveText("Online estimate");

    // And back off again.
    await page.goto(`/quote?id=${id}`);
    await expect(page.getByTestId("estimate-bar-online")).toBeVisible();
    await page.getByTestId("online-estimate").uncheck();
    await expect(page.getByTestId("online-estimate-msg")).toContainText("no longer an online estimate");
    await expect.poll(async () => (await markOf(id)).online_estimate, { timeout: 15_000 }).toBe(false);
  });

  test("the lead-source picker offers Real estate and Post card, and the database takes them", async ({ page }) => {
    await signIn(page, staff!, /home|estimates|today|quote|crm/);
    await page.goto(`/quote?id=${estimates.draft}`);
    const picker = page.getByTestId("lead-source-picker");
    await expect(picker.locator('option[value="real_estate"]')).toHaveText("Real estate");
    await expect(picker.locator('option[value="post_card"]')).toHaveText("Post card");
    // The check constraint reads lead_source_keys(): both new keys are accepted, a made-up one is not.
    for (const key of ["real_estate", "post_card"]) {
      const up = await db!.from("estimates").update({ lead_source: key }).eq("id", estimates.sent);
      expect(up.error, key).toBeNull();
    }
    const bad = await db!.from("estimates").update({ lead_source: "carrier_pigeon" }).eq("id", estimates.sent);
    expect(bad.error?.message ?? "").toMatch(/estimates_lead_source_check/);
  });
});

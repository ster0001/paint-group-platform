import { expect } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { credentials, signIn, gotoTodayWith, test } from "./helpers";
import { serviceClient } from "./fixtures/woLoop";

/**
 * Tom, 3 Dec — the CRM follow-up batch.
 *
 *   1. One date. The record offers "Follow-up date" and no "Snooze until".
 *   2. The latest discussions sit in the status card at the top of the record.
 *   3. "Not this one" reads "Stop follow-up".
 *   4. Marking a customer lost takes their follow-up date off.
 *   5. A reminder has a quick × — on the record's flag and on its Today card.
 *
 * Everything this creates hangs off accounts it made itself and is removed in
 * afterAll (the runner's rules also sweep `pg.e2e.*@example.com`).
 */

const db: SupabaseClient | null = serviceClient();
const staff = credentials("STAFF");
const run = randomBytes(4).toString("hex");
const accounts: string[] = [];

async function seedAccount(tag: string): Promise<{ id: string; name: string }> {
  const name = `Batch3Dec ${tag} ${run}`;
  const { data, error } = await db!.from("accounts")
    .insert({ email: `pg.e2e.batch3dec.${tag}.${run}@example.com`, name, account_type: "residential" })
    .select("id").single();
  if (error) throw new Error(`account insert: ${error.message}`);
  accounts.push(data.id as string);
  return { id: data.id as string, name };
}

test.describe("CRM follow-ups: one date, quick ×, lost clears them (Tom, 3 Dec)", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!db || !staff, "needs SUPABASE_SERVICE_ROLE_KEY + E2E_STAFF_* creds");

  test.afterAll(async () => {
    const sb = db!;
    for (const id of accounts) {
      await sb.from("work_item_dismissals").delete().eq("account_id", id);
      await sb.from("messages").delete().eq("account_id", id);
      await sb.from("crm_events").delete().eq("account_id", id);
      await sb.from("accounts").delete().eq("id", id);
    }
  });

  test("the record has one date, shows the discussion at the top, and × takes the date off", async ({ page }) => {
    test.setTimeout(180_000);
    const a = await seedAccount("one");
    await signIn(page, staff!, /home|estimates|today|quote|crm/);
    await page.goto(`/crm/customers/${a.id}`);
    await expect(page.getByTestId("status-card")).toBeVisible({ timeout: 30_000 });

    // 1 · one date
    await expect(page.getByText("Follow-up date", { exact: true })).toBeVisible();
    await expect(page.getByText("Snooze until")).toHaveCount(0);
    await expect(page.getByTestId("snooze-date")).toHaveCount(0);

    // 2 · a logged call's note reaches the status card
    const sheet = page.getByTestId("log-sheet").first();
    const note = `Deciding after the weekend ${run}`;
    await sheet.locator("textarea").fill(note);
    await sheet.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByTestId("status-discussions")).toContainText(note, { timeout: 30_000 });

    // 5 · set the date, then the × on the flag removes it
    await page.locator(".panel").getByRole("button", { name: "Tomorrow" }).first().click();
    await expect(page.getByTestId("flag-followup")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("flag-followup").getByTestId("clear-reminder-x").click();
    await expect(page.getByTestId("flag-followup")).toHaveCount(0, { timeout: 30_000 });
    const { data, error } = await db!.from("accounts").select("followup_due_at").eq("id", a.id).single();
    expect(error).toBeNull();
    expect(data?.followup_due_at).toBeNull();
  });

  test("a due reminder on Today says Stop follow-up and leaves on one tap of ×", async ({ page }) => {
    test.setTimeout(180_000);
    const a = await seedAccount("today");
    const due = await db!.from("accounts").update({ followup_due_at: new Date(Date.now() - 2 * 3_600_000).toISOString(), followup_note: "Call back" }).eq("id", a.id);
    if (due.error) throw new Error(`seed reminder: ${due.error.message}`);
    await signIn(page, staff!, /home|estimates|today|quote|crm/);
    const card = page.locator(".qitem", { hasText: `${a.name} — follow-up reminder due` });
    const found = await gotoTodayWith(page, "/crm/today?who=all&f=followups", card);
    expect(found, "the reminder card is on Today").toBeGreaterThan(0);
    await expect(card.getByRole("button", { name: "Stop follow-up" })).toBeVisible();
    await expect(card.getByRole("button", { name: "Not this one" })).toHaveCount(0);
    await card.getByTestId("clear-reminder-x").click();
    await expect(card).toHaveCount(0, { timeout: 30_000 });
    const { data, error } = await db!.from("accounts").select("followup_due_at").eq("id", a.id).single();
    expect(error).toBeNull();
    expect(data?.followup_due_at).toBeNull();
  });

  test("marking a customer lost removes their follow-up date and their Today card", async ({ page }) => {
    test.setTimeout(180_000);
    const a = await seedAccount("lost");
    const due = await db!.from("accounts").update({ followup_due_at: new Date(Date.now() - 2 * 3_600_000).toISOString() }).eq("id", a.id);
    if (due.error) throw new Error(`seed reminder: ${due.error.message}`);
    await signIn(page, staff!, /home|estimates|today|quote|crm/);
    await page.goto(`/crm/customers/${a.id}`);
    await expect(page.getByTestId("flag-followup")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("state-lost").click();
    await page.getByTestId("lost-form").getByRole("button", { name: "Mark lost" }).click();
    await expect(page.getByTestId("flag-followup")).toHaveCount(0, { timeout: 30_000 });
    const { data, error } = await db!.from("accounts").select("followup_due_at, relationship_state").eq("id", a.id).single();
    expect(error).toBeNull();
    expect(data?.relationship_state).toBe("lost");
    expect(data?.followup_due_at).toBeNull();
    const card = page.locator(".qitem", { hasText: `${a.name} — follow-up reminder due` });
    expect(await gotoTodayWith(page, "/crm/today?who=all&f=followups", card)).toBe(0);
  });
});

import { expect } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { serviceClient } from "../fixtures/woLoop";
import { credentials, signIn, test, userIdFor } from "../helpers";
import { driveNoPlanWizard } from "./drive";
import { officeOpenAt } from "../../lib/messaging/officeHours";

/**
 * Tom, 6 Dec 2026 — the wizard's live chat and the new-enquiry alert, as an
 * ANONYMOUS customer on the real wizard.
 *
 *   1. A wizard estimate is NOT born an online estimate any more.
 *   2. The moment the range shows, a welcome line is on their chat in the
 *      estimator's name — drawn on the range screen as a bubble with a preview —
 *      and it is an AUTOMATIC line (`via = 'auto'`), not a person's reply.
 *   3. The office is told that a customer gave their details and saw a range:
 *      one alert per estimate, by email AND by text, at any hour.
 *   4. A line the office writes on the estimate's chat reaches the customer's
 *      wizard page within a few seconds, and their answer lands on the same
 *      thread and alerts the office (E8).
 *   5. Out of hours the customer's message is answered by ONE stored "we are
 *      offline" line, however many messages they send; in hours by none.
 *
 * The office's line in (4) is written from the staff chat pop-up, where the
 * new enquiry is a row (Tom, 8 Dec: "the chat function at our end with the
 * beeping noise"). Everything hangs off the anonymous user this run created,
 * which the runner's teardown removes; the staff login's routing is put back.
 */
const db = serviceClient();
const staff = credentials("STAFF");
const run = randomBytes(3).toString("hex");
const KEYS = ["office_lead_details", "office_estimate_chat", "lead_range_welcome_chat", "estimate_chat_offline_reply"];

test.describe("Wizard live chat + the new-enquiry alert (Tom, 6 Dec 2026)", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!db, "set SUPABASE_SERVICE_ROLE_KEY");
  test.skip(!staff, "set E2E_STAFF_EMAIL / E2E_STAFF_PASSWORD");
  let savedMessaging: Record<string, unknown> | null = null;
  let messagingTouched = false;
  let staffId = "";
  let savedNotify: unknown = null;
  let savedPhone: string | null = null;
  let profileTouched = false;
  let estimateId = "";

  test.beforeAll(async () => {
    // Every switch this spec reads is ON, whatever the test project was left with.
    const { data, error } = await db!.from("settings").select("value").eq("key", "messaging").maybeSingle();
    if (error) throw new Error(error.message);
    savedMessaging = (data as { value: Record<string, unknown> } | null)?.value ?? null;
    const base = savedMessaging ?? {};
    // The four wordings are REMOVED, not blanked: a saved blank is "switched off", a missing one is the default.
    const { leadRangeWelcomeChat: _w, estimateChatOfflineReply: _o, officeLeadDetailsSubject: _s, officeLeadDetailsBody: _b, ...rest } = base;
    void _w; void _o; void _s; void _b;
    const up = await db!.from("settings").upsert({ key: "messaging", value: {
      ...rest, disabled: ((base.disabled as string[] | undefined) ?? []).filter((k) => !KEYS.includes(k)),
    } }, { onConflict: "key" });
    if (up.error) throw new Error(up.error.message);
    messagingTouched = true;
    // The staff login is routed for the new alert by email AND text, and has a mobile to text.
    staffId = (await userIdFor(staff!)) ?? "";
    const prof = await db!.from("profiles").select("staff_notify, phone").eq("id", staffId).single();
    if (prof.error) throw prof.error;
    savedNotify = (prof.data as { staff_notify: unknown }).staff_notify;
    savedPhone = (prof.data as { phone: string | null }).phone;
    const ticked = await db!.from("profiles").update({
      staff_notify: { ...((savedNotify as Record<string, unknown> | null) ?? {}), office_lead_details: ["email", "sms"], office_estimate_chat: ["email", "sms"] },
      phone: savedPhone || "0400000123",
    }).eq("id", staffId);
    if (ticked.error) throw ticked.error;
    profileTouched = true;
  });

  test.afterAll(async () => {
    if (!db) return;
    if (messagingTouched) {
      if (savedMessaging === null) await db.from("settings").delete().eq("key", "messaging");
      else await db.from("settings").upsert({ key: "messaging", value: savedMessaging }, { onConflict: "key" });
    }
    if (profileTouched) await db.from("profiles").update({ staff_notify: savedNotify, phone: savedPhone }).eq("id", staffId);
    if (estimateId) {
      const { data: msgs } = await db.from("estimate_messages").select("id").eq("estimate_id", estimateId);
      const ids = ((msgs ?? []) as { id: string }[]).map((m) => m.id);
      if (ids.length) await db.from("staff_notifications").delete().eq("event_key", "office_estimate_chat").in("entity_id", ids);
      await db.from("staff_notifications").delete().eq("event_key", "office_lead_details").eq("entity_id", estimateId);
      await db.from("automation_claims").delete().eq("automation_key", "lead_range_welcome_chat").eq("entity_id", estimateId);
    }
  });

  test("the range brings a welcome line, tells the office by email and text, and the office's next line arrives live", async ({ page, browser }) => {
    test.setTimeout(360_000);
    const mobile = `04${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    const email = `live.chat.${run}@example.com`;
    await driveNoPlanWizard(page, { stopAtReveal: true, suburb: "Glen Waverley", postcode: "3150", email, mobile, contactName: `Livia Chat${run}` });
    estimateId = (await page.getByTestId("reveal").getAttribute("data-estimate-id")) ?? "";
    expect(estimateId).toBeTruthy();

    // 1 · not an online estimate by itself
    const est = await db!.from("estimates").select("online_estimate, source, share_token").eq("id", estimateId).single();
    if (est.error) throw est.error;
    expect(est.data.source).toBe("customer_intake");
    expect(est.data.online_estimate).toBe(false);
    expect(String(est.data.share_token ?? "").length).toBeGreaterThanOrEqual(24);

    // 2 · the welcome line: on the thread as an automatic line, on the range screen as a preview
    await expect.poll(async () => {
      const { data, error } = await db!.from("estimate_messages").select("body, via, direction").eq("estimate_id", estimateId);
      if (error) throw new Error(error.message);
      return data;
    }, { timeout: 20_000 }).toHaveLength(1);
    const welcome = await db!.from("estimate_messages").select("body, via, direction").eq("estimate_id", estimateId).single();
    if (welcome.error) throw welcome.error;
    expect(welcome.data.via).toBe("auto");
    expect(welcome.data.direction).toBe("staff");
    expect(welcome.data.body).toContain("Hi Livia,");
    expect(welcome.data.body).toMatch(/Get my quote range|Tighten my price/);
    const teaser = page.getByTestId("est-chat-teaser");
    await expect(teaser).toBeVisible({ timeout: 20_000 });
    await expect(teaser).toContainText("Hi Livia,");
    await expect(page.getByTestId("est-chat-badge")).toHaveText("1");
    // …and it is not a person's message: nothing was copied into the CRM thread
    const mirrored = await db!.from("messages").select("id").eq("estimate_id", estimateId).eq("provider", "portal");
    if (mirrored.error) throw mirrored.error;
    expect(mirrored.data).toHaveLength(0);

    // 3 · the office: once, by email and by text
    await expect.poll(async () => {
      const { data, error } = await db!.from("staff_notifications").select("recipients").eq("event_key", "office_lead_details").eq("entity_id", estimateId);
      if (error) throw new Error(error.message);
      return (data ?? []).length;
    }, { timeout: 20_000 }).toBe(1);
    const fired = await db!.from("staff_notifications").select("recipients").eq("event_key", "office_lead_details").eq("entity_id", estimateId).single();
    if (fired.error) throw fired.error;
    const mine = ((fired.data as { recipients: { profile_id: string; channel: string }[] }).recipients).filter((r) => r.profile_id === staffId).map((r) => r.channel).sort();
    expect(mine).toEqual(["email", "sms"]);

    // 4 · the office writes on the estimate's chat; the customer's wizard page shows it without a reload
    await teaser.click();
    await expect(page.getByTestId("est-chat-panel")).toBeVisible();
    await expect(page.getByTestId("est-chat-staff")).toHaveCount(1);
    await page.getByTestId("est-chat-close").click();
    await expect(page.getByTestId("est-chat-badge")).toHaveCount(0);
    const line = `Hi Livia, are the ceilings in? ${run}`;
    // Tom, 8 Dec: "the chat function at our end with the beeping noise" — the new enquiry is a
    // row in the staff chat pop-up, and the office answers from there.
    const staffCtx = await browser.newContext();
    try {
      const sp = await staffCtx.newPage();
      await signIn(sp, staff!, /\/(home|dashboard|crm|estimates|pc)/);
      await sp.goto("/crm/today");
      const row = sp.getByTestId("dock-row").filter({ hasText: "Livia · " }).filter({ hasText: "New online enquiry" }).first(); // the row carries the first name; teardown leaves no older Livia
      await expect(row).toBeVisible({ timeout: 40_000 });
      await expect(row).toContainText("New online enquiry");
      await row.click();
      await expect(sp.getByTestId("dock-log")).toContainText("Hi Livia,", { timeout: 20_000 });
      await sp.getByTestId("dock-input").fill(line);
      await sp.getByTestId("dock-send").click();
      await expect(sp.getByTestId("dock-msg-staff").filter({ hasText: line })).toBeVisible({ timeout: 20_000 });
    } finally {
      await staffCtx.close();
    }
    await expect(page.getByTestId("est-chat-teaser")).toContainText(line, { timeout: 20_000 });
    await expect(page.getByTestId("est-chat-badge")).toHaveText("1");
    await page.getByTestId("est-chat-bubble").click();
    await expect(page.getByTestId("est-chat-staff").last()).toContainText(line);

    // …and the customer answers in place
    const reply = `Yes please, ceilings too ${run}`;
    const open = officeOpenAt(new Date());
    await page.getByTestId("est-chat-text").fill(reply);
    await page.getByTestId("est-chat-send").click();
    await expect(page.getByTestId("est-chat-customer").last()).toContainText(reply, { timeout: 20_000 });
    const mineRow = await db!.from("estimate_messages").select("id").eq("estimate_id", estimateId).eq("direction", "customer").single();
    if (mineRow.error) throw mineRow.error;
    const told = await db!.from("staff_notifications").select("id").eq("event_key", "office_estimate_chat").eq("entity_id", mineRow.data.id);
    if (told.error) throw told.error;
    expect(told.data).toHaveLength(1);

    // 5 · out of hours: one stored "we are offline" line however many messages; in hours: none
    await page.getByTestId("est-chat-text").fill(`And the hallway ${run}`);
    await page.getByTestId("est-chat-send").click();
    await expect(page.getByTestId("est-chat-customer")).toHaveCount(2, { timeout: 20_000 });
    const stillOpen = officeOpenAt(new Date());
    const offline = await db!.from("estimate_messages").select("body").eq("estimate_id", estimateId).eq("via", "auto").ilike("body", "%We are offline right now%");
    if (offline.error) throw offline.error;
    if (!open && !stillOpen) {
      expect(offline.data).toHaveLength(1);
      await expect(page.getByTestId("est-chat-staff").filter({ hasText: "We are offline right now" })).toHaveCount(1);
      await expect(page.getByTestId("est-chat-closed-note")).toHaveCount(0);
    } else if (open && stillOpen) {
      expect(offline.data).toHaveLength(0);
    }
  });
});

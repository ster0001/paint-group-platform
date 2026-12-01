import { expect } from "@playwright/test";
import { createHmac, randomBytes } from "node:crypto";
import { serviceClient } from "../fixtures/woLoop";
import { test } from "../helpers";

/**
 * Tom, 1 Dec 2026: "if a customer replies to a text message it sends it back
 * in our chat box instead of in the CRM."
 *
 * Before: a text reply reached the estimate chat only when we had texted that
 * mobile ABOUT an estimate in the last 30 days; any other reply sat in the CRM
 * alone. Now a reply from a mobile we know goes on the chat of that customer's
 * newest estimate, where the customer (anonymous, on their page) and the
 * office's chat box read it.
 *
 *  1. No text was ever sent about the estimate → the reply is on its chat.
 *  2. Twilio retries the same message → it is on the chat once.
 */
const db = serviceClient();
const run = randomBytes(4).toString("hex");
const TWILIO_TOKEN = process.env.TWILIO_AUTH_TOKEN ?? "";
const SITE = process.env.E2E_BASE_URL ?? "";
const DIGITS = String(parseInt(run.slice(0, 6), 16)).padStart(8, "0").slice(0, 8);
const MOBILE = `+614${DIGITS}`;
const EMAIL = `pg.e2e.txt.${run}@example.com`;

const SNAPSHOT = {
  version: 1, estRef: `EST-T${run}`,
  company: { name: "Paint Group Pty Ltd", addressLine1: "1 Example St", addressLine2: "Melbourne VIC", phone: "(03) 9000 0000", abn: "11 222 333 444", email: "hello@example.com", estimatorName: "", estimatorTitle: "", estimatorPhone: "", logoUrl: "" },
  contactName: "Tess Texts", contactEmail: EMAIL, jobTitle: "Interior repaint", jobAddress: "9 Reply Street, Fairfield VIC 3078",
  gstRatePct: 10, depositPct: 10, lineItems: [], options: [], inclusions: [], exclusions: [], terms: "",
  discountMode: "pct", discountPct: 0, discountFixedCents: 0, baseSubtotalCents: 200000,
  proof: { rating: "5.0", reviews: "93+", liability: "$20M", warranty: "2-year", accreditations: [] },
  areas: [{ id: "1", title: "Lounge", descriptionHtml: "", priceCents: 200000, surfaces: [{ label: "Walls", coats: 2, product: "" }], photos: [] }],
  paints: [],
};

test.describe("A text reply lands in the chat box", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!db, "service key needed");
  // The webhook refuses an unsigned post; the spec signs with the token the app under test verifies with.
  test.skip(!TWILIO_TOKEN || !SITE, "needs TWILIO_AUTH_TOKEN (to sign like Twilio) and E2E_BASE_URL");
  let accountId = "";
  let olderId = "";
  let estId = "";
  const token = `txt${run}${randomBytes(10).toString("hex")}`;

  const estimateRow = (title: string, createdAt: string, shareToken: string) => ({
    title, status: "sent", source: "manual", level_of_finish: 3, share_token: shareToken, account_id: accountId,
    created_at: createdAt, sent_at: createdAt, total_cents: 220000,
    builder_state: { blocks: [], modSel: { "Level of Finish": "FIN-3" }, materials: {}, contact: { name: "Tess Texts", email: EMAIL, phone: MOBILE } }, sent_snapshot: SNAPSHOT,
  });

  test.beforeAll(async () => {
    const acc = await db!.from("accounts").insert({ email: EMAIL, name: `Tess Texts ${run}`, phone: MOBILE }).select("id").single();
    if (acc.error) throw new Error(acc.error.message);
    accountId = acc.data.id as string;
    // Two estimates on the customer, and NO text sent about either: the reply belongs on the newest.
    const older = await db!.from("estimates").insert(estimateRow(`Text reply older ${run}`, new Date(Date.now() - 40 * 86_400_000).toISOString(), `txo${run}${randomBytes(10).toString("hex")}`)).select("id").single();
    if (older.error) throw new Error(older.error.message);
    olderId = older.data.id as string;
    const est = await db!.from("estimates").insert(estimateRow(`Text reply ${run}`, new Date(Date.now() - 3_600_000).toISOString(), token)).select("id").single();
    if (est.error) throw new Error(est.error.message);
    estId = est.data.id as string;
  });
  test.afterAll(async () => {
    if (!db) return;
    const ids = [estId, olderId].filter(Boolean);
    if (ids.length) {
      const { data: chat } = await db.from("estimate_messages").select("id").in("estimate_id", ids);
      const chatIds = (chat ?? []).map((r) => r.id as string);
      if (chatIds.length) await db.from("staff_notifications").delete().eq("event_key", "office_estimate_chat").in("entity_id", chatIds);
      await db.from("estimate_messages").delete().in("estimate_id", ids);
      await db.from("estimate_events").delete().in("estimate_id", ids);
      await db.from("messages").delete().in("estimate_id", ids);
      await db.from("crm_events").delete().in("estimate_id", ids);
    }
    await db.from("messages").delete().like("provider_message_id", `%${run}%`);
    if (accountId) await db.from("crm_events").delete().eq("account_id", accountId);
    if (ids.length) await db.from("estimates").delete().in("id", ids);
    if (accountId) await db.from("accounts").delete().eq("id", accountId);
  });

  test("a reply from a customer's mobile is on the chat of their newest estimate, once", async ({ request, browser }) => {
    const url = `${SITE.replace(/\/$/, "")}/api/sms/inbound`;
    const params = { From: MOBILE, To: "+61485065878", Body: `Friday morning works ${run}`, MessageSid: `SMtxt${run}` };
    const signed = url + Object.keys(params).sort().map((k) => k + params[k as keyof typeof params]).join("");
    const sig = createHmac("sha1", TWILIO_TOKEN).update(signed).digest("base64");
    const res = await request.post(url, { form: params, headers: { "x-twilio-signature": sig } });
    expect(res.status()).toBe(200);
    // Twilio retries: the same MessageSid again posts nothing new.
    const again = await request.post(url, { form: params, headers: { "x-twilio-signature": sig } });
    expect(again.status()).toBe(200);

    await expect.poll(async () => {
      const { data: rows, error } = await db!.from("estimate_messages").select("estimate_id, direction, body, via").in("estimate_id", [estId, olderId]);
      if (error) throw new Error(error.message);
      return rows ?? [];
    }, { timeout: 15_000 }).toEqual([{ estimate_id: estId, direction: "customer", body: `Friday morning works ${run}`, via: "sms" }]);

    // The customer, anonymous, on their estimate: the chat shows their text as theirs.
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(`/e/${token}#chat`);
    const pop = page.getByTestId("chat-pop");
    await expect(pop).toBeVisible({ timeout: 30_000 });
    await expect(pop.locator(".chatrow.mine .chatbody")).toHaveText([`Friday morning works ${run}`]);
    await ctx.close();
  });
});

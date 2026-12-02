import { expect, type Page } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { credentials, missingCreds, signIn, test } from "./helpers";
import { accessTokenFor, serviceClient } from "./fixtures/woLoop";
import { cleanupPaymentsJobs, isoDay, makePaymentsJob, type PaymentsJob } from "./fixtures/paymentsJobs";

/**
 * Tom's batch, 3 Dec 2026 — two things on the Payments page and the Schedule.
 *
 *  · "Add a notes column in the by job stage area of the invoice to be able to
 *    add dates notes": a dated note added on a By-job-stage card shows as
 *    "3 Dec — text" on the card, in the All jobs table and in the job panel,
 *    where every note is listed newest first and a mistake can be deleted.
 *  · "Any jobs that are past their end date are flagged in the calendar to be
 *    checked and invoiced in the system": a job whose end date was yesterday
 *    with no final invoice wears "Finished <day> — check and invoice" on
 *    /invoicing, is listed on the Schedule's "Past end date — to invoice"
 *    strip, and is a "check and invoice" item on Today. A job invoiced in
 *    full is not.
 *  · job_money_notes is staff-only: read through the customer's and the
 *    contractor's OWN sessions it returns nothing, and neither can write.
 *
 * Needs migration 20270321000000_job_money_notes.sql on the test project.
 */
const staff = credentials("STAFF");
const contractor = credentials("CONTRACTOR");
const customer = credentials("CUSTOMER");
const db: SupabaseClient | null = serviceClient();
const stamp = `N3D${Date.now().toString(36).slice(-5).toUpperCase()}`;
const made: PaymentsJob[] = [];

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

/** "3 Dec" — today as a note is dated: the Melbourne calendar day, never the UTC one. */
const noteDay = () => new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", timeZone: "Australia/Melbourne" }).format(new Date());
const panel = (page: Page) => page.getByTestId("pm-panel");

async function setEndDate(job: PaymentsJob, endDate: string) {
  const { error } = await db!.from("work_orders").update({ end_date: endDate }).eq("id", job.f.workOrderId);
  if (error) throw error;
}

test.describe("Payments notes and the past-end-date flag — as staff", () => {
  test.describe.configure({ mode: "serial" });
  test.setTimeout(240_000);
  test.skip(!staff || !contractor, missingCreds("STAFF"));
  test.skip(!db, "set SUPABASE_SERVICE_ROLE_KEY to build the fixtures");

  let flagged: PaymentsJob;
  let invoiced: PaymentsJob;

  test.beforeAll(async () => {
    // $10,000 job, deposit paid, nothing else raised, booked to finish YESTERDAY → to check and invoice.
    flagged = await makePaymentsJob(db!, contractor!.email, stamp, "Flag", {
      contractCents: 1_000_000, stage: "in_progress", startDate: isoDay(-6),
      invoices: [{ kind: "deposit", status: "sent", total: 300_000, due: isoDay(-8), paid: true }],
    });
    made.push(flagged);
    await setEndDate(flagged, isoDay(-1));
    // The same job with its final SENT: every dollar is on a sent invoice → never flagged.
    invoiced = await makePaymentsJob(db!, contractor!.email, stamp, "Sent", {
      contractCents: 1_000_000, stage: "in_progress", startDate: isoDay(-6),
      invoices: [
        { kind: "deposit", status: "sent", total: 300_000, due: isoDay(-8), paid: true },
        { kind: "final", status: "sent", total: 700_000, due: isoDay(7) },
      ],
    });
    made.push(invoiced);
    await setEndDate(invoiced, isoDay(-1));
  });

  test.afterAll(async () => {
    if (!db || process.env.E2E_KEEP) return;
    // The notes go with their estimate (on delete cascade); deleted by name first so nothing rides on that.
    for (const j of made) await db.from("job_money_notes").delete().eq("estimate_id", j.f.estimateId);
    for (const j of made) await db.from("work_item_dismissals").delete().like("item_key", `job_past_end_uninvoiced:work_order:${j.f.workOrderId}:%`);
    await cleanupPaymentsJobs(db, made);
  });

  test("a dated note: added on a By-job-stage card, shown on the card, in the table and in the panel", async ({ page }) => {
    const id = flagged.f.estimateId;
    const street = flagged.address.split(",")[0];
    await signIn(page, staff!, /home|estimates|today|quote|crm|invoicing/);

    // By job stage: the card has a "+ note" control and no note yet.
    await page.goto(`/invoicing?view=board&q=${stamp}`);
    const card = page.locator(".pm .mini", { hasText: street });
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId(`money-note-${id}`)).toHaveCount(0);
    await card.getByTestId("money-note-add").click();
    await card.getByTestId("money-note-input").fill("promised Friday");
    await card.getByTestId("money-note-save").click();
    await expect(page.getByTestId(`money-note-${id}`)).toHaveText(new RegExp(`^${noteDay()} — promised Friday`), { timeout: 20_000 });

    // One row, written by the RPC, stamped with who wrote it.
    const { data: rows, error } = await db!.from("job_money_notes").select("body, created_by").eq("estimate_id", id);
    if (error) throw error;
    expect(rows).toHaveLength(1);
    expect((rows![0] as { body: string }).body).toBe("promised Friday");
    expect((rows![0] as { created_by: string | null }).created_by).toBeTruthy();

    // All jobs: a Notes column, the same line.
    await page.goto(`/invoicing?view=table&q=${stamp}`);
    await expect(page.locator(".pm .tr.head")).toContainText("Notes");
    const tableRow = page.locator(".pm .tr:not(.head):not(.grp)", { hasText: street });
    await expect(tableRow.getByTestId(`money-note-${id}`)).toContainText(`${noteDay()} — promised Friday`);

    // The panel lists every note, newest first; a second is added there, then deleted as a mistake.
    await tableRow.getByRole("link", { name: flagged.address }).click();
    await expect(panel(page)).toBeVisible({ timeout: 20_000 });
    const notes = panel(page).getByTestId("money-notes-panel");
    await expect(notes.getByTestId("money-note-item")).toHaveCount(1);
    await expect(notes.getByTestId("money-note-item").first()).toContainText("promised Friday");
    await notes.getByTestId("money-note-add").click();
    await notes.getByTestId("money-note-input").fill("rang again, no answer");
    await notes.getByTestId("money-note-save").click();
    await expect(notes.getByTestId("money-note-item")).toHaveCount(2, { timeout: 20_000 });
    await expect(notes.getByTestId("money-note-item").first()).toContainText("rang again, no answer");
    await expect(notes.getByTestId("money-note-item").first()).toContainText(noteDay());
    // The row behind the panel now shows the newest, and says there are two.
    await expect(tableRow.getByTestId(`money-note-${id}`)).toContainText("rang again, no answer");
    await expect(tableRow.getByTestId(`money-note-${id}`)).toContainText("2 notes");

    await notes.getByTestId("money-note-item").first().getByTestId("money-note-delete").click();
    await expect(notes.getByTestId("money-note-item")).toHaveCount(1, { timeout: 20_000 });
    await expect(notes.getByTestId("money-note-item").first()).toContainText("promised Friday");
  });

  test("an empty note is refused, and so is one over 500 characters (the server decides)", async () => {
    const token = await accessTokenFor(staff!);
    const add = (body: string) => fetch(`${URL_}/rest/v1/rpc/job_money_note_add`, {
      method: "POST", headers: { apikey: ANON, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_estimate_id: flagged.f.estimateId, p_body: body }),
    }).then((r) => r.json());
    expect(await add("   ")).toBe("error:no_note");
    expect(await add("x".repeat(501))).toBe("error:note_too_long");
  });

  test("past its end date with no final invoice: flagged on /invoicing, on the Schedule and on Today; a job invoiced in full is not", async ({ page }) => {
    const street = flagged.address.split(",")[0];
    await signIn(page, staff!, /home|estimates|today|quote|crm|invoicing/);

    // Payments, All jobs: the flagged job says so; the invoiced one does not.
    await page.goto(`/invoicing?view=table&q=${stamp}`);
    const flag = page.getByTestId(`past-end-${flagged.f.estimateId}`);
    await expect(flag).toBeVisible({ timeout: 30_000 });
    await expect(flag).toHaveText(/^Finished .+ — check and invoice$/);
    await expect(flag).toHaveAttribute("title", "Past its end date — check and invoice");
    await expect(page.locator(".pm .tr:not(.head):not(.grp)", { hasText: invoiced.address.split(",")[0] })).toBeVisible();
    await expect(page.getByTestId(`past-end-${invoiced.f.estimateId}`)).toHaveCount(0);

    // By job stage: the same words on the card.
    await page.goto(`/invoicing?view=board&q=${stamp}`);
    await expect(page.getByTestId(`past-end-${flagged.f.estimateId}`)).toContainText("check and invoice", { timeout: 30_000 });
    await expect(page.getByTestId(`past-end-${invoiced.f.estimateId}`)).toHaveCount(0);

    // The Schedule: the strip lists it, linking to the job on the Payments page.
    await page.goto("/pc/schedule");
    const strip = page.getByTestId("past-end-strip");
    await expect(strip).toBeVisible({ timeout: 30_000 });
    await expect(strip).toContainText(/Past end date — to invoice \(\d+\)/);
    const link = strip.getByTestId("past-end-job").filter({ hasText: street });
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute("href", `/invoicing?job=${flagged.f.estimateId}`);
    await expect(strip.getByTestId("past-end-job").filter({ hasText: invoiced.address.split(",")[0] })).toHaveCount(0);

    // Today: one "check and invoice" item under Money. The test project's Today runs to several pages — walk them.
    let found = false;
    for (let p = 1; p <= 8 && !found; p++) {
      await page.goto(`/crm/today?f=money&who=all&page=${p}`);
      await page.getByTestId("who-chips").waitFor();
      const item = page.locator(".qitem", { hasText: `${flagged.address} — finished` });
      found = (await item.count()) > 0;
      if (found) {
        await expect(item).toContainText("check and invoice");
        await expect(item).toContainText("$7,000");
        await expect(item.getByTestId("item-action")).toHaveAttribute("href", `/invoicing?job=${flagged.f.estimateId}`);
      }
    }
    expect(found, "the past-end job is a work item on Today").toBe(true);

    // The item's link opens the job panel, which carries the flag too.
    await page.goto(`/invoicing?job=${flagged.f.estimateId}`);
    await expect(panel(page).getByTestId("past-end-panel")).toContainText("check and invoice", { timeout: 30_000 });
  });
});

test.describe("job_money_notes is staff-only — read through each role's own session", () => {
  test.skip(!staff || !contractor || !customer, missingCreds("CUSTOMER"));
  test.skip(!db, "set SUPABASE_SERVICE_ROLE_KEY to build the fixtures");

  let job: PaymentsJob;
  let noteId = "";

  test.beforeAll(async () => {
    job = await makePaymentsJob(db!, contractor!.email, stamp, "Rls", { contractCents: 500_000, stage: "in_progress", startDate: isoDay(-2) });
    // The fixture note is written by the service client: this spec is about who can READ it.
    const { data, error } = await db!.from("job_money_notes").insert({ estimate_id: job.f.estimateId, body: `${stamp} staff eyes only` }).select("id").single();
    if (error) throw error;
    noteId = (data as { id: string }).id;
  });

  test.afterAll(async () => {
    if (!db || process.env.E2E_KEEP) return;
    await db.from("job_money_notes").delete().eq("estimate_id", job.f.estimateId);
    await cleanupPaymentsJobs(db, [job]);
  });

  const headers = (token: string) => ({ apikey: ANON, Authorization: `Bearer ${token}`, "Content-Type": "application/json" });

  test("staff read the note through their own session (so an empty answer below means denied, not absent)", async () => {
    const token = await accessTokenFor(staff!);
    const rows = await fetch(`${URL_}/rest/v1/job_money_notes?select=id&id=eq.${noteId}`, { headers: headers(token) }).then((r) => r.json());
    expect(rows).toEqual([{ id: noteId }]);
  });

  test("the customer and the contractor read nothing, from the table or from the latest-note RPC", async () => {
    for (const who of [customer!, contractor!]) {
      const token = await accessTokenFor(who);
      const rows = await fetch(`${URL_}/rest/v1/job_money_notes?select=id,body`, { headers: headers(token) }).then((r) => r.json());
      expect(rows, `${who.email} reading job_money_notes`).toEqual([]);
      const latest = await fetch(`${URL_}/rest/v1/rpc/job_money_notes_latest`, { method: "POST", headers: headers(token), body: "{}" }).then((r) => r.json());
      expect(latest, `${who.email} calling job_money_notes_latest`).toEqual([]);
    }
  });

  test("and cannot write one: not through the RPCs, not by inserting or deleting a row", async () => {
    for (const who of [customer!, contractor!]) {
      const token = await accessTokenFor(who);
      const add = await fetch(`${URL_}/rest/v1/rpc/job_money_note_add`, {
        method: "POST", headers: headers(token), body: JSON.stringify({ p_estimate_id: job.f.estimateId, p_body: "not mine to write" }),
      }).then((r) => r.json());
      expect(add).toBe("error:not_staff");
      const del = await fetch(`${URL_}/rest/v1/rpc/job_money_note_delete`, {
        method: "POST", headers: headers(token), body: JSON.stringify({ p_id: noteId }),
      }).then((r) => r.json());
      expect(del).toBe("error:not_staff");
      const insert = await fetch(`${URL_}/rest/v1/job_money_notes`, {
        method: "POST", headers: headers(token), body: JSON.stringify({ estimate_id: job.f.estimateId, body: "direct insert" }),
      });
      expect(insert.status).toBeGreaterThanOrEqual(400);
      await fetch(`${URL_}/rest/v1/job_money_notes?id=eq.${noteId}`, { method: "DELETE", headers: headers(token) });
    }
    const { data, error } = await db!.from("job_money_notes").select("id, body").eq("estimate_id", job.f.estimateId);
    if (error) throw error;
    expect(data).toEqual([{ id: noteId, body: `${stamp} staff eyes only` }]);
  });
});

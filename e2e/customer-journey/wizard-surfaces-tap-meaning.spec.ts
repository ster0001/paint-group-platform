import { expect, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { test } from "../helpers";
import { serviceClient } from "../fixtures/woLoop";

/**
 * Tom, 8 Dec 2026 — "people are choosing window frames and cornices … this
 * can't be a coincidence". It was not: the surfaces screen started with every
 * surface ticked but said "Tap a surface and watch it paint in", so a customer
 * tapped what they WANTED and switched it off. 9 of 21 interior enquiries in
 * 30 days arrived as cornices (which has no chip) with or without the window
 * frames. Tom: "have the customer tick all the areas they want painted … as it
 * seems that's what customers are expecting".
 *
 * As an ANONYMOUS customer on a phone, and again on a laptop:
 *   1. nothing is ticked to start, and the screen asks for what they WANT;
 *   2. with nothing ticked Continue waits and says why;
 *   3. a tap ticks a surface; "Everything" ticks the lot in one tap;
 *   4. the customer who taps walls and ceilings gets walls and ceilings.
 * That the cornices go with the ceilings is the unit test's (quick-look.test.ts):
 * the cornices have no chip to look at.
 */
const db = serviceClient();

const run = randomBytes(3).toString("hex");
const suburb = `E2E Surfaces ${run}`;
const at = (page: Page, id: string) => expect(page.locator(`[data-mobile-screen='${id}']`).first()).toBeVisible({ timeout: 15_000 });

/** The surfaces screen's promises — the same on a phone and on a laptop (they are the same screen). */
async function surfacesScreen(page: Page) {
  const screen = page.locator("[data-mobile-screen='surfaces']");
  // 1 · nothing ticked; the words ask for what they want
  await expect(screen).toContainText("What do you want painted?");
  await expect(screen).toContainText("Tap everything you want painted.");
  await expect(screen).not.toContainText("watch it paint in");
  const keys = ["walls", "ceilings", "skirting", "doors", "windows"];
  for (const k of keys) await expect(page.getByTestId(`ql-surface-${k}`)).toHaveAttribute("aria-pressed", "false");
  // 2 · nothing ticked cannot continue, and says why
  await expect(page.getByTestId("ql-next")).toBeDisabled();
  await expect(page.getByTestId("ql-why")).toContainText("Nothing ticked yet");
  // 3 · Everything ticks the lot, and unticks the lot
  await page.getByTestId("ql-surface-all").click();
  for (const k of keys) await expect(page.getByTestId(`ql-surface-${k}`)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("ql-next")).toBeEnabled();
  await page.getByTestId("ql-surface-all").click();
  for (const k of keys) await expect(page.getByTestId(`ql-surface-${k}`)).toHaveAttribute("aria-pressed", "false");
  // 4 · the customer who taps what they want gets what they tapped
  await page.getByTestId("ql-surface-walls").click();
  await page.getByTestId("ql-surface-ceilings").click();
  await expect(page.getByTestId("ql-surface-walls")).toHaveAttribute("data-state", "painting");
  await expect(page.getByTestId("ql-surface-ceilings")).toHaveAttribute("aria-pressed", "true");
  for (const k of ["skirting", "doors", "windows"]) await expect(page.getByTestId(`ql-surface-${k}`)).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("ql-next")).toBeEnabled();
  await page.getByTestId("ql-next").click();
}

/** The same walk on either size: inside, a 3-bed single-storey house, the whole interior — to the surfaces screen. */
async function toSurfaces(page: Page, baseURL: string) {
  const u = new URL(baseURL);
  const phRoot = `${u.protocol}//painthome.localhost${u.port ? `:${u.port}` : ""}`;
  const parts = new URLSearchParams({ street: "14 Acacia Street", suburb, state: "VIC", postcode: "3070", address: `14 Acacia Street, ${suburb} VIC 3070`, mode: "home", src: "homepage_hero", scope: "interior" });
  await page.goto(`${phRoot}/estimate?${parts.toString()}`);
  await page.getByTestId("consent-decline").click({ timeout: 3_000 }).catch(() => {});
  await expect(page.locator("[data-ready='1']")).toBeAttached({ timeout: 20_000 });
  await at(page, "what");
  await page.getByTestId("ql-jobtype-interior").click();
  await at(page, "property");
  await page.getByTestId("ql-kind-house").click();
  await at(page, "beds");
  await page.getByTestId("ql-bedrooms-3").click();
  await at(page, "storeys");
  await page.getByTestId("ql-storeys-single").click();
  await at(page, "job");
  await page.getByTestId("ql-scope-whole").click();
  await at(page, "surfaces");
}

test.afterAll(async () => {
  if (!db) return;
  const { data: rows, error } = await db.from("wizard_drafts").select("estimate_id").eq("suburb", suburb);
  if (error) throw new Error(error.message);
  await db.from("wizard_drafts").delete().eq("suburb", suburb);
  for (const r of rows ?? []) if (r.estimate_id) await db.from("estimates").delete().eq("id", r.estimate_id);
});

test.describe("Wizard surfaces screen — the customer ticks what they want, on a phone (Tom, 8 Dec 2026)", () => {
  test.use({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });
  test("nothing starts ticked, the customer ticks what they want, and nothing ticked cannot continue", async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    await toSurfaces(page, baseURL!);
    await surfacesScreen(page);
    await at(page, "rooms");
  });
});

test.describe("Wizard surfaces screen — the customer ticks what they want, on a laptop (Tom, 8 Dec 2026)", () => {
  test.use({ viewport: { width: 1366, height: 900 } });
  test("the same screen, the same promises", async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    await toSurfaces(page, baseURL!);
    await surfacesScreen(page);
    await at(page, "rooms");
  });
});

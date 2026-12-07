import { expect, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { test } from "../helpers";
import { serviceClient } from "../fixtures/woLoop";

/**
 * Tom, 8 Dec 2026 — "people are choosing window frames and cornices … this
 * can't be a coincidence". It was not: the surfaces screen starts with every
 * surface ticked but said "Tap a surface and watch it paint in", so a customer
 * tapped what they WANTED and switched it off. 9 of 21 interior enquiries in
 * 30 days arrived as cornices (which has no chip) with or without the window
 * frames.
 *
 * As an ANONYMOUS customer on a phone:
 *   1. the screen says everything is included and a tap takes a surface OUT;
 *   2. a ticked chip and an unticked chip say so in words a screen reader gets;
 *   3. with nothing left ticked Continue waits and says why — the job can no
 *      longer leave this screen as "cornices only".
 * That the cornices go with the ceilings is the unit test's (quick-look.test.ts):
 * the cornices have no chip to look at.
 */
const db = serviceClient();

test.describe("Wizard surfaces screen — a tap takes a surface out, and says so (Tom, 8 Dec 2026)", () => {
  test.use({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });
  const run = randomBytes(3).toString("hex");
  const suburb = `E2E Surfaces ${run}`;
  test.afterAll(async () => {
    if (!db) return;
    const { data: rows, error } = await db.from("wizard_drafts").select("estimate_id").eq("suburb", suburb);
    if (error) throw new Error(error.message);
    await db.from("wizard_drafts").delete().eq("suburb", suburb);
    for (const r of rows ?? []) if (r.estimate_id) await db.from("estimates").delete().eq("id", r.estimate_id);
  });
  const at = (page: Page, id: string) => expect(page.locator(`[data-mobile-screen='${id}']`)).toBeVisible({ timeout: 10_000 });

  test("everything starts ticked, the screen says a tap takes it out, and nothing ticked cannot continue", async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const u = new URL(baseURL!);
    const phRoot = `${u.protocol}//painthome.localhost${u.port ? `:${u.port}` : ""}`;
    const parts = new URLSearchParams({ street: "14 Acacia Street", suburb, state: "VIC", postcode: "3070", address: `14 Acacia Street, ${suburb} VIC 3070`, mode: "home", src: "homepage_hero", scope: "interior" });
    await page.goto(`${phRoot}/estimate?${parts.toString()}`);
    await page.getByTestId("consent-decline").click({ timeout: 3_000 }).catch(() => {});
    await expect(page.locator("[data-ready='1']")).toBeAttached({ timeout: 20_000 });
    await at(page, "what");
    await page.getByTestId("ql-jobtype-interior").tap();
    await at(page, "property");
    await page.getByTestId("ql-kind-house").tap();
    await at(page, "beds");
    await page.getByTestId("ql-bedrooms-3").tap();
    await at(page, "storeys");
    await page.getByTestId("ql-storeys-single").tap();
    await at(page, "job");
    await page.getByTestId("ql-scope-whole").tap();
    await at(page, "surfaces");

    // 1 · the words: everything is in; a tap takes it out. The old line is gone.
    const screen = page.locator("[data-mobile-screen='surfaces']");
    await expect(screen).toContainText("Everything is included");
    await expect(screen).toContainText("don't want painted");
    await expect(screen).not.toContainText("watch it paint in");

    // 2 · all five start ticked, and each chip says which way it is
    const keys = ["walls", "ceilings", "skirting", "doors", "windows"];
    for (const k of keys) {
      await expect(page.getByTestId(`ql-surface-${k}`)).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId(`ql-surface-${k}`)).toHaveAttribute("data-state", "painting");
    }
    await page.getByTestId("ql-surface-windows").tap();
    await expect(page.getByTestId("ql-surface-windows")).toHaveAttribute("data-state", "not-painting");
    await expect(page.getByTestId("ql-surface-windows")).toContainText("Not painting");
    await expect(page.getByTestId("ql-next")).toBeEnabled();

    // 3 · the customer who taps everything they want: nothing is left, and Continue waits and says why
    for (const k of keys.filter((x) => x !== "windows")) await page.getByTestId(`ql-surface-${k}`).tap();
    await expect(page.getByTestId("ql-next")).toBeDisabled();
    await expect(page.getByTestId("ql-why")).toContainText("Nothing is ticked");
    await page.getByTestId("ql-surface-walls").tap();
    await expect(page.getByTestId("ql-next")).toBeEnabled();
    await page.getByTestId("ql-next").tap();
    await at(page, "rooms");
  });
});

import { test, expect, type Page } from "@playwright/test";
import { openQuickLook, fillQuickAddress, quickNext } from "./drive";

/**
 * Tom, 29 Nov 2026: a customer outside the operating area cannot organise a
 * quote. "The same as the distance we travel for estimates" = the visit zones
 * list. The moment the address is known and it is out of area, the customer is
 * on a page that says we aren't in their area yet, with a map of where we are.
 *
 * As an ANONYMOUS customer, three ways an address arrives:
 *   1. typed by hand on the wizard's first screen (the test stack has no
 *      Google key, so this is the REAL server answer from the seeded list:
 *      Geelong 3220 is out of area, Murrumbeena 3163 is Zone 1);
 *   2. picked from the suggestions on the wizard (lookup mocked at the
 *      network edge, as homepage-skeleton.spec does);
 *   3. picked on the homepage's address field.
 *
 * Creates nothing: an out-of-area customer never reaches a submit, and the
 * in-area case stops on the second screen.
 */
const OUT = "/estimate/not-in-your-area";

async function mockLookup(page: Page, inServiceArea: boolean) {
  await page.route("**/api/places/autocomplete", (route) =>
    route.fulfill({ json: { suggestions: [{ placeId: "mock-geelong", main: "10 Moorabool Street", secondary: "Geelong VIC 3220" }] } }));
  await page.route("**/api/places/details", (route) =>
    route.fulfill({ json: { address: { street: "10 Moorabool Street", suburb: "Geelong", state: "VIC", postcode: "3220", formatted: "10 Moorabool Street, Geelong VIC 3220" }, inServiceArea } }));
}

async function expectOutOfAreaPage(page: Page) {
  await page.waitForURL((u) => u.pathname === OUT, { timeout: 30_000 });
  // Nothing about the address rides the URL.
  expect(new URL(page.url()).search).toBe("");
  await expect(page.getByTestId("out-of-area")).toBeVisible();
  await expect(page.getByRole("heading", { name: /We aren.t in your area yet/ })).toBeVisible();
  // The map of the current area: drawn from the live list, one disc per covered suburb.
  await expect(page.getByTestId("area-map")).toBeVisible();
  expect(await page.getByTestId("area-map-discs").locator("circle").count()).toBeGreaterThan(100);
  await expect(page.getByTestId("area-map").getByText("Melbourne", { exact: true })).toBeAttached();
}

test("the server's own answer: Geelong is out, Glen Waverley is in, an unknown Victorian suburb is not turned away", async ({ page }) => {
  await openQuickLook(page); // an anonymous session, same origin
  const ask = (suburb: string, postcode: string) => page.evaluate(async ([s, p]) => {
    const r = await fetch("/api/wizard/area-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ suburb: s, postcode: p }) });
    return { status: r.status, body: await r.json() as { inServiceArea?: boolean | null } };
  }, [suburb, postcode]);
  expect(await ask("Geelong", "3220")).toEqual({ status: 200, body: { inServiceArea: false } });
  expect(await ask("Glen Waverley", "3150")).toEqual({ status: 200, body: { inServiceArea: true } });
  expect(await ask("Zzyzx Park", "3999")).toEqual({ status: 200, body: { inServiceArea: true } });
  expect((await ask("", "3220")).status).toBe(400);
});

test("typed by hand: an out-of-area suburb goes to the page with the map; an in-area one carries on", async ({ page }) => {
  test.setTimeout(120_000);
  await openQuickLook(page);
  await fillQuickAddress(page, { suburb: "Geelong", postcode: "3220" });
  // The one-press screens (a phone, and a laptop since 26 Nov 2026) have no Continue on the first screen:
  // the answer itself moves on. The grouped laptop screens keep the button.
  const next = page.getByTestId("ql-next");
  if (await next.count()) {
    await expect(next).toBeEnabled({ timeout: 30_000 });
    await next.click();
  } else {
    await page.locator("[data-mobile-screen] .wzm-screen [aria-pressed='true']").first().click();
  }
  await expectOutOfAreaPage(page);

  // Back does not return to a form that would only send them here again.
  await openQuickLook(page);
  await fillQuickAddress(page);
  await quickNext(page);
  await expect(page.locator("[data-quick-step='start']")).toHaveCount(0);
  expect(new URL(page.url()).pathname).not.toBe(OUT);
});

test("picked from the suggestions on the wizard: out of area stops at once", async ({ page }) => {
  await mockLookup(page, false);
  await openQuickLook(page);
  await page.getByPlaceholder(/Your address/).fill("10 Moorabool");
  await page.getByRole("button", { name: /10 Moorabool Street/ }).click();
  await expectOutOfAreaPage(page);
});

test.describe("the homepage field", () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  test("picking an out-of-area address on the homepage goes to the page with the map, never the wizard", async ({ page }) => {
    await mockLookup(page, false);
    await page.goto("/");
    await page.getByTestId("consent-decline").click();
    const field = page.getByTestId("fieldwrap-hero");
    await field.getByLabel("Address", { exact: true }).fill("10 Moorabool");
    await page.getByRole("option", { name: /10 Moorabool Street/ }).first().click();
    await expectOutOfAreaPage(page);
  });
});

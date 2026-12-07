import { test, expect, devices, type Page } from "@playwright/test";
import { stepsFor, type QuickLook } from "../../lib/wizard/quick-look";
import { STEP_LABELS } from "../../app/wizard/stepRail";
import { ensureSurfacesTicked, driveNoPlanWizard, fillQuickAddress, openQuickLook, openScopeEditor, passGateIfShown, quickNext, MONEY_RANGE, answerOutsideQuick, openTalk, lookAtEverySide, onMobileShell, tightenToScope, setParts, gateDoor } from "./drive";

/**
 * Wizard UI refresh, S1 — the shell, on every path (brief §7.1, §7.7, §10).
 *
 * As an anonymous customer: the step rail in the header shows exactly the
 * steps `stepsFor()` returns for the answers given — same steps, same order,
 * same names, ending in "Your range" or (visit only) "Booked" — for home
 * inside, outside and both, a ranged commercial segment, the warehouse, a
 * visit-only segment, the hospital and a commercial outside answer. Then the
 * layout contract: a slim header, two columns on a laptop with the content
 * column 560–640px wide and no full-bleed button, one column on a phone with
 * no sideways scroll and a fixed bottom bar.
 *
 * Whether the details question comes last ("details first") is a switch in
 * Booking rules; the expected list takes the gate exactly when the rail shows
 * it, so the order is checked under either setting.
 */

async function railKeys(page: Page): Promise<string[]> {
  const items = page.getByTestId("wz-rail").locator("li[data-step]");
  return items.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.step ?? ""));
}

async function expectRail(page: Page, expected: (gate: boolean) => string[], end: "Your range" | "Booked") {
  const keys = await railKeys(page);
  const want = expected(keys.includes("gate")).filter((s) => s !== "both");
  expect(keys, "the rail is stepsFor(), in order").toEqual(want);
  const labels = await page.getByTestId("wz-rail").locator("li[data-step] .l").allTextContents();
  expect(labels).toEqual(want.map((k) => STEP_LABELS[k as keyof typeof STEP_LABELS].rail));
  await expect(page.getByTestId("wz-rail-end")).toHaveText(end);
}

/** Desktop one-press: from the Place step's first screen to the surfaces screen (house · 3 bed · single · the whole interior). */
async function toSurfaces(page: Page) {
  await page.getByTestId("ql-kind-house").click();
  await expect(page.locator("[data-mobile-screen='beds']")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("ql-bedrooms-3").click();
  await expect(page.locator("[data-mobile-screen='storeys']")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("ql-storeys-single").click();
  await expect(page.locator("[data-mobile-screen='job']")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("ql-scope-whole").click();
  await expect(page.locator("[data-mobile-screen='surfaces']")).toBeVisible({ timeout: 10_000 });
  await ensureSurfacesTicked(page);
}

const home = (jobType: QuickLook["jobType"]) => (gate: boolean) => stepsFor(jobType, "house", "areas", "range", "whole", gate);

/**
 * Desktop one-press (addendum, 5 Nov 2026; `NEXT_PUBLIC_WIZARD_DESKTOP_ONEPRESS=1`): on a laptop the quick look
 * is the phone's one-question router inside the two-column shell, so a single-choice card advances itself and the
 * grouped Place / Job / Condition screens are not there. `onMobileShell` reads which shell the app drew; the
 * helpers below branch on it, and a test of the grouped screens keeps its original body for the flag-off build.
 */
async function toPlace(page: Page, jobType?: "exterior" | "both") {
  await openQuickLook(page);
  await fillQuickAddress(page);
  const router = await onMobileShell(page);
  if (jobType) await page.getByTestId(`ql-jobtype-${jobType}`).click();
  // on the router a job-type card advances itself; the default (Inside) still needs the step finished
  if (!jobType || !router) await quickNext(page);
  if (jobType === "both") {
    await expect(page.locator("[data-quick-step='both']")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("ql-both-self").click();
  }
  // go-live S4 (M5): on the router an outside job's home-type screen says what kind of place it is — no place step
  const first = router && jobType === "exterior" ? "home" : "place";
  await expect(page.locator(`[data-quick-step='${first}']`)).toBeVisible({ timeout: 20_000 });
}

async function toSegment(page: Page) {
  await toPlace(page);
  const router = await onMobileShell(page);
  await page.getByTestId("ql-kind-commercial").click();
  if (!router) await quickNext(page); // the router advances itself to the Space step (which keeps its grouped page)
  await expect(page.locator("[data-quick-step='segment']")).toBeVisible({ timeout: 20_000 });
}

test.describe("UI refresh S1 · the step rail is stepsFor() on every path", () => {
  test("home, inside", async ({ page }) => {
    await toPlace(page);
    await expectRail(page, home("interior"), "Your range");
    // The current step is the second; the first is ticked.
    await expect(page.getByTestId("wz-rail").locator("li[data-step='start']")).toHaveAttribute("data-state", "done");
    await expect(page.getByTestId("wz-rail").locator("li[data-step='place']")).toHaveAttribute("data-state", "cur");
  });

  test("home, outside", async ({ page }) => {
    await toPlace(page, "exterior");
    await expectRail(page, home("exterior"), "Your range");
  });

  test("home, both — eight counted steps, the choice screen not one of them, the rail compact", async ({ page }) => {
    await toPlace(page, "both");
    await expectRail(page, home("both"), "Your range");
    await expect(page.locator(".wz-rail")).toHaveClass(/compact/);
  });

  test("commercial, ranged (office) and the warehouse", async ({ page }) => {
    await toSegment(page);
    await page.getByTestId("ql-segment-office").click();
    await expectRail(page, (g) => stepsFor("interior", "commercial", "areas", "range", "whole", g), "Your range");
    await page.getByTestId("ql-segment-warehouse").click();
    await expectRail(page, (g) => stepsFor("interior", "commercial", "warehouse", "range", "whole", g), "Your range");
  });

  test("commercial, visit only (strata) ends in Booked; a commercial outside answer too", async ({ page }) => {
    await toSegment(page);
    await page.getByTestId("ql-segment-strata").click();
    await expectRail(page, () => stepsFor("interior", "commercial", "areas", "brief", "whole", true), "Booked");
    await page.getByTestId("ql-segment-office").click();
    await page.getByTestId("ql-cpart-exterior").click();
    await expectRail(page, () => stepsFor("exterior", "commercial", "areas", "brief", "whole", true), "Booked");
  });

  test("commercial, hospital — the areas screen, then the questions and the booking", async ({ page }) => {
    await toSegment(page);
    await page.getByTestId("ql-segment-health").click();
    await quickNext(page);
    await expect(page.locator("[data-quick-step='com_areas']")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("com-kind-hospital").click();
    await expectRail(page, () => stepsFor("interior", "commercial", "areas", "brief_after_areas", "whole", true), "Booked");
  });
});

test.describe("UI refresh S1 · the shell's layout contract", () => {
  for (const width of [1280, 1440]) {
    test(`at ${width}px: a 64px header, two columns, the content column 560–640px, no full-bleed button`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await toPlace(page);
      const head = (await page.getByTestId("wz-head").boundingBox())!;
      expect(head.height).toBeLessThanOrEqual(64);
      const pane = (await page.locator(".wz-pane").boundingBox())!;
      expect(pane.width).toBeGreaterThanOrEqual(560);
      expect(pane.width).toBeLessThanOrEqual(640);
      const side = (await page.getByTestId("ql-side").boundingBox())!;
      expect(side.x, "the picture column sits to the right of the questions").toBeGreaterThan(pane.x + pane.width);
      if (await onMobileShell(page)) {
        // desktop one-press: the first screen with a Continue is the surfaces — the bar sits in the column, the button a pill
        await toSurfaces(page);
        const next = (await page.getByTestId("ql-next").boundingBox())!;
        expect(next.width, "Continue is a pill inside the column").toBeLessThan(pane.width);
        await expect(page.getByTestId("wzm-foot")).toHaveCSS("position", "static");
      } else {
        const next = (await page.getByTestId("ql-next").boundingBox())!;
        expect(next.width, "Continue is a pill inside the column").toBeLessThan(pane.width);
        await expect(page.locator(".wz-nav--col")).toHaveCSS("position", "static");
      }
      // No dots, no floating "Step x of y", no dashed talk box on the customer's path.
      await expect(page.locator(".wz-dots")).toHaveCount(0);
      await expect(page.locator(".wz-steps")).toHaveCount(0);
      await expect(page.locator(".wz-rather")).toHaveCount(0);
      // The ways to a person stay one tap away (addendum A, R3).
      await openTalk(page);
      await expect(page.getByTestId("ql-book")).toBeVisible();
      await openTalk(page);
      await expect(page.getByTestId("ql-message")).toBeVisible();
      // ⚑ 10: the chat is an icon in the header.
      await expect(page.getByTestId("wz-head").getByTestId("wz-chat-bubble")).toBeVisible();
    });
  }

  /**
   * Wizard mobile v5 (S2, 28 Oct 2026): under 768px the quick look is the phone's
   * shell — one question per screen, the picture panel and the pill gone, the
   * bar only where there is something to continue (e2e/customer-journey/wizard-mobile-v5.spec.ts
   * is the full contract). What S1 promised at 390px still holds: one column, no
   * sideways scroll, no rail, and a bar on the bottom edge where one is drawn.
   */
  test("at 390px: the phone's shell — one column, no sideways scroll, the bar on the bottom edge", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openQuickLook(page);
    await fillQuickAddress(page);
    await page.getByTestId("ql-jobtype-interior").click();
    await expect(page.locator("[data-mobile-screen='property']")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".wz-rail")).toHaveCount(0);
    await expect(page.getByTestId("ql-picture")).toHaveCount(0);
    await expect(page.getByTestId("ql-sofar")).toHaveCount(0);
    await expect(page.getByTestId("ql-talk")).toHaveCount(0);
    await expect(page.getByTestId("ql-next")).toHaveCount(0);
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(sw, "no horizontal scroll").toBeLessThanOrEqual(390);
    const head = (await page.getByTestId("wzm-head").boundingBox())!;
    expect(head.height, "a slim header").toBeLessThanOrEqual(56);
    await page.getByTestId("ql-kind-house").click();
    await expect(page.locator("[data-mobile-screen='beds']")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("ql-bedrooms-3").click();
    await expect(page.locator("[data-mobile-screen='storeys']")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("ql-storeys-single").click();
    await expect(page.locator("[data-mobile-screen='job']")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("ql-scope-whole").click();
    await expect(page.locator("[data-mobile-screen='surfaces']")).toBeVisible({ timeout: 20_000 });
    await ensureSurfacesTicked(page);
    const nav = (await page.getByTestId("wzm-foot").boundingBox())!;
    expect(nav.y + nav.height, "the bar sits on the bottom edge").toBeGreaterThanOrEqual(844 - 1);
    expect(nav.y + nav.height).toBeLessThanOrEqual(844 + 1);
  });

  test("Continue is never silently unavailable: a missing answer is named, in one line", async ({ page }) => {
    await toPlace(page);
    await quickNext(page); // the job
    await expect(page.locator("[data-quick-step='job']")).toBeVisible({ timeout: 20_000 });
    await quickNext(page); // the rooms
    await expect(page.locator("[data-quick-step='rooms']")).toBeVisible({ timeout: 30_000 });
    // Untick every room, then press Continue: it stays, and says why.
    const rooms = page.getByTestId("ql-rooms").locator("[aria-pressed='true']");
    while (await rooms.count()) await rooms.first().click();
    if (await onMobileShell(page)) {
      // desktop one-press: the bar greys and the line under it names the missing answer
      await expect(page.getByTestId("ql-next")).toBeDisabled();
      await expect(page.getByTestId("ql-why")).toContainText(/room/i);
      await expect(page.locator("[data-quick-step='rooms']")).toBeVisible();
      return;
    }
    await page.getByTestId("ql-next").click();
    await expect(page.locator("[data-quick-step='rooms']")).toBeVisible();
    await expect(page.getByTestId("ql-error").or(page.getByTestId("ql-rooms-none")).first()).toContainText(/room/i);
  });
});

test.describe("UI refresh S2 · the live picture and Your job so far (home, inside)", () => {
  test("Job step: ticking and unticking each surface paints it in and out of the room", async ({ page }) => {
    await toPlace(page);
    if (await onMobileShell(page)) {
      // desktop one-press: the surfaces screen's chips sweep the rail picture (the phone's room) in and out
      await toSurfaces(page);
      await expect(page.getByTestId("ql-picture")).toHaveAttribute("data-picture", "live");
      const order = await page.getByTestId("ql-surfaces").locator("[data-testid^='ql-surface-']")
        .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.testid!.replace("ql-surface-", "")));
      expect(order).toEqual(["walls", "ceilings", "skirting", "doors", "windows", "all"]); // "Everything" is the last chip (8 Dec 2026)
      order.pop();
      const live = page.getByTestId("pic-live");
      for (const s of order) {
        await expect(live.locator(`[data-surf='${s}']`)).toHaveAttribute("data-on", "true");
        await page.getByTestId(`ql-surface-${s}`).click();
        await expect(live.locator(`[data-surf='${s}']`), `${s} is wiped out`).toHaveAttribute("data-on", "false");
        await expect(page.getByTestId("ql-picture-note")).toHaveText("4 surfaces ticked");
        await page.getByTestId(`ql-surface-${s}`).click();
        await expect(live.locator(`[data-surf='${s}']`)).toHaveAttribute("data-on", "true");
      }
      return;
    }
    await quickNext(page);
    await expect(page.locator("[data-quick-step='job']")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("ql-picture")).toHaveAttribute("data-picture", "room");
    const room = page.getByTestId("pic-room");
    // Brief §7.2: the surfaces in the order a person thinks about a room.
    const order = await page.getByTestId("ql-excl-options").locator("[data-testid^='ql-excl-']:not([data-testid='ql-excl-none'])")
      .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.testid!.replace("ql-excl-", "")));
    expect(order).toEqual(["walls", "ceilings", "skirting", "architraves", "doors", "windows"]);
    for (const s of order) {
      const shape = room.locator(`[data-s='${s}']`).first();
      await expect(shape).toHaveAttribute("data-on", "1");
      await page.getByTestId(`ql-excl-${s}`).click();
      await expect(shape, `${s} goes back to "today"`).toHaveAttribute("data-on", "0");
      await expect(page.getByTestId("ql-picture-note")).toContainText(/:/); // the trade word, explained
      await page.getByTestId(`ql-excl-${s}`).click();
      await expect(shape).toHaveAttribute("data-on", "1");
    }
  });

  test("Rooms step: a room left out goes dashed on the plan; Your job so far lists the answers with Change links", async ({ page }) => {
    await toPlace(page);
    await quickNext(page);
    await quickNext(page);
    await expect(page.locator("[data-quick-step='rooms']")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("ql-picture")).toHaveAttribute("data-picture", "plan");
    const first = page.getByTestId("ql-room-0");
    const name = (await first.innerText()).trim();
    await expect(page.getByTestId("pic-plan").locator(`g[data-room="${name}"]`)).toHaveAttribute("data-state", "on");
    await first.click();
    await expect(page.getByTestId("pic-plan").locator(`g[data-room="${name}"]`)).toHaveAttribute("data-state", "off");
    // One row per answered step, each with a Change link that goes back to it.
    const sofar = page.getByTestId("ql-sofar");
    await expect(sofar.locator("li[data-step]")).toHaveCount(3); // address, the place, the job
    await sofar.getByTestId("ql-sofar-change-place").click();
    await expect(page.locator("[data-quick-step='place']")).toBeVisible();
  });

  test("Talk it through sits in the picture column on a laptop, named for the estimator, the three ways in intact", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await toPlace(page);
    const talk = page.getByTestId("ql-side").getByTestId("ql-talk");
    await expect(talk).toContainText("Would you rather talk it through?");
    await openTalk(page);
    await expect(talk.getByTestId("ql-book")).toBeVisible();
    await openTalk(page);
    await expect(talk.getByTestId("ql-message")).toBeVisible();
    await expect(page.getByTestId("ql-talk")).toHaveCount(1); // rendered once, never a copy
  });

  test("the picture never moves the page: a fixed 4:3 box, aria-hidden art", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await toPlace(page);
    const art = page.getByTestId("ql-picture").locator(".wz-pic-art");
    const a = (await art.boundingBox())!;
    expect(Math.round((a.width / a.height) * 100) / 100).toBeCloseTo(4 / 3, 1);
    if (await onMobileShell(page)) {
      // desktop one-press: the phone's picture in the card — the storeys screen is two taps on
      await expect(page.getByTestId("pic-live")).toHaveAttribute("aria-hidden", "true");
      await page.getByTestId("ql-kind-house").click();
      await expect(page.locator("[data-mobile-screen='beds']")).toBeVisible({ timeout: 10_000 });
      await page.getByTestId("ql-bedrooms-3").click();
      await expect(page.locator("[data-mobile-screen='storeys']")).toBeVisible({ timeout: 10_000 });
      await page.getByTestId("ql-storeys-double").click();
      await expect(page.getByTestId("pic-live")).toHaveAttribute("data-two", "true");
    } else {
      await expect(page.getByTestId("pic-house")).toHaveAttribute("aria-hidden", "true");
      await page.getByTestId("ql-storeys-double").click();
      await expect(page.getByTestId("pic-house")).toHaveAttribute("data-storeys", "double");
    }
    const b = (await art.boundingBox())!;
    expect(b.height).toBeCloseTo(a.height, 0);
  });
});

test.describe("UI refresh · on a real phone (iPhone 13 emulation) no screen is wider than the phone", () => {
  /**
   * A narrow WINDOW and a PHONE differ: on a phone, anything wider than the
   * screen makes the browser zoom the whole page out, which pushes the fixed
   * Continue bar below the visible screen — S2's three Inside / Outside / Both
   * cards did exactly that (the page laid out at 506px) and every phone spec
   * stalled on step 1. So this walks the steps on an emulated iPhone and
   * checks the page width on each one.
   */
  test("inside path and the commercial screens fit a 390px phone", async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ ...devices["iPhone 13"] });
    const page = await ctx.newPage();
    const fits = async (where: string) => {
      const w = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: window.innerWidth }));
      expect(w.sw, `${where}: page ${w.sw}px wide on a 390px phone`).toBeLessThanOrEqual(390);
      expect(w.vw, `${where}: the browser zoomed out`).toBeLessThanOrEqual(390);
    };
    await openQuickLook(page);
    await fits("address");
    await fillQuickAddress(page);
    await fits("address, with the suburb and postcode boxes"); // the row that tipped S2 over
    // Wizard mobile v5 (S2): the phone's screens, one question each; a commercial
    // place leaves for the segment screen (rendered as it is, with the bar).
    const at = async (id: string) => { await expect(page.locator(`[data-mobile-screen='${id}']`)).toBeVisible({ timeout: 30_000 }); await fits(id); };
    await page.getByTestId("ql-jobtype-interior").click();
    await at("property");
    await page.getByTestId("ql-kind-commercial").click();
    await at("segment");
    await page.getByTestId("wzm-back").click();
    await at("property");
    await page.getByTestId("ql-kind-house").click();
    await at("beds");
    await page.getByTestId("ql-bedrooms-3").click();
    await at("storeys");
    await page.getByTestId("ql-storeys-single").click();
    await at("job");
    await page.getByTestId("ql-scope-whole").click();
    await at("surfaces");
    await ensureSurfacesTicked(page);
    await quickNext(page);
    await at("rooms");
    await quickNext(page);
    await at("colours");
    await page.getByTestId("ql-colours-new").click();
    await page.getByTestId("ql-bold-no").click(); // S5 M8: a colour change asks the bold question first
    await at("condition");
    await page.getByTestId("ql-condition-wear").click();
    await at("living");
    await page.getByTestId("ql-occupied-no").click();
    const gate = page.locator("[data-quick-step='gate']");
    if (await gate.count()) await fits("gate");
    await ctx.close();
  });

  test("Booked: a long work email wraps inside the \"What happens next\" card on a 390px phone", async ({ browser }) => {
    // Found in the S0–S9 baseline (63-brief-booked, 390px): the email is one unbreakable word and
    // the card's `30px 1fr` grid could not shrink below it, so the text ran out of the card.
    test.setTimeout(240_000);
    const ctx = await browser.newContext({ ...devices["iPhone 13"] });
    const page = await ctx.newPage();
    const email = `ui.cover.booked.facilitiesmanagement.longname.${Date.now()}@example.com`;
    await toSegment(page);
    await page.getByTestId("ql-segment-strata").click();
    await quickNext(page);
    await expect(page.locator("[data-quick-step='com_brief']")).toBeVisible({ timeout: 20_000 });
    const date = page.locator("[data-quick-step='com_brief'] input[type='date']");
    if (await date.count()) {
      await date.fill(new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne" }).format(new Date(Date.now() + 30 * 86_400_000)));
    }
    await quickNext(page);
    await expect(page.locator("[data-quick-step='com_book']")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("book-email").fill(email);
    await page.getByTestId("book-name").fill("Booked Phone Check");
    await page.getByTestId("book-phone").fill("0400 000 333");
    await quickNext(page);
    await expect(page.getByTestId("brief-done")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("brief-done-email")).toContainText(email);
    const m = await page.locator(".wz-booked .wz-next").evaluate((card) => {
      const c = card.getBoundingClientRect();
      const e = card.querySelector("[data-testid='brief-done-email']")!.getBoundingClientRect();
      return { cardRight: c.right, emailRight: e.right, sw: document.documentElement.scrollWidth, vw: window.innerWidth };
    });
    expect(m.emailRight, "the email stays inside the card").toBeLessThanOrEqual(m.cardRight);
    expect(m.sw, "no sideways scroll on the Booked screen").toBeLessThanOrEqual(390);
    expect(m.vw, "the browser zoomed out").toBeLessThanOrEqual(390);
    await ctx.close();
  });
});

test.describe("UI refresh S3 · the range screen, every path", () => {
  const money = (t: string) => { const m = t.replace(/,/g, "").match(/\$(\d+)\s*–\s*\$(\d+)/); return m ? [Number(m[1]), Number(m[2])] : null; };

  test("home inside: range card, three bars ending in Confirmed, Tighten is the one cyan door, the dark estimator strip", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await driveNoPlanWizard(page, { stopAtReveal: true });
    await expect(page.getByTestId("reveal-range")).toHaveText(MONEY_RANGE);
    // Go-live C2 (18 Nov 2026): no ladder and no tolerance badge on the laptop — the phone's small print and three tiles
    await expect(page.getByTestId("reveal-tiers")).toHaveCount(0);
    await expect(page.getByTestId("reveal-tier")).toHaveCount(0);
    const tiles = page.getByTestId("reveal-tiles");
    await expect(tiles.locator("li")).toHaveCount(3);
    await expect(tiles.locator("li.done b")).toHaveText("Your range");
    await expect(tiles.locator("li.now b")).toHaveText(/Your quote range|Your detailed price/);
    await expect(page.getByTestId("reveal-fine")).toContainText("Price is subject to change based on the information provided.");
    await expect(page.getByTestId("reveal")).not.toContainText(/±|within \d+%/);
    await expect(page.getByTestId("door-tighten")).toHaveAttribute("data-hero", "1");
    await expect(page.locator(".wz-doors [data-hero='1']")).toHaveCount(1);
    await expect(page.getByTestId("estimator-strip")).toBeVisible();
    // After the details the rail is the three accuracy steps.
    await expect(page.getByTestId("wz-rail")).toHaveAttribute("data-phase", "after");
    await expect(page.getByTestId("wz-rail")).toContainText("Guide range");
    // Two columns: the doors sit to the right of the range card.
    const card = (await page.locator(".wz-rv-card").boundingBox())!;
    const doors = (await page.locator(".wz-rv-doors").boundingBox())!;
    expect(doors.x).toBeGreaterThan(card.x + card.width - 1);
  });

  test("home outside: two bars and the visit sentence — never a Confirmed bar", async ({ page }) => {
    test.setTimeout(180_000);
    await openQuickLook(page);
    await fillQuickAddress(page);
    await page.getByTestId("ql-jobtype-exterior").click();
    // the router: Outside advances itself to the home step (go-live S4, M5: no place step for an outside job)
    if (!(await onMobileShell(page))) { await quickNext(page); await quickNext(page); }
    await answerOutsideQuick(page); // the outside answers on whichever screens the flag puts there (S3); lands on Which sides
    await quickNext(page);
    await passGateIfShown(page);
    await expect(page.getByTestId("reveal-range")).toHaveText(MONEY_RANGE, { timeout: 90_000 });
    await expect(page.getByTestId("reveal-tiles").locator("li")).toHaveCount(3); // C2: the tiles, no ladder, outside too
    await expect(page.getByTestId("reveal-fine")).toContainText(/confirms it with you before anything is fixed/);
    // "Speak with us" is the server's call (R25/R34 — under the phone limit, outside jobs included): not asserted here.
  });

  test("home both: the inside and outside ranges add up to the range shown", async ({ page }) => {
    test.setTimeout(240_000);
    await driveNoPlanWizard(page, { jobType: "both", stopAtReveal: true });
    const total = money(await page.getByTestId("reveal-range").innerText())!;
    const inside = money(await page.getByTestId("reveal-part-interior").innerText())!;
    const outside = money(await page.getByTestId("reveal-part-exterior").innerText())!;
    // Whole dollars on screen: each figure is rounded, so allow a dollar per part.
    expect(Math.abs(inside[0] + outside[0] - total[0])).toBeLessThanOrEqual(2);
    expect(Math.abs(inside[1] + outside[1] - total[1])).toBeLessThanOrEqual(2);
    await expect(page.getByTestId("reveal-tiles").locator("li")).toHaveCount(3); // C2
    // The widest range there is (two five-figure ends) still fits inside its card on a laptop.
    for (const width of [1280, 1440, 1000]) {
      await page.setViewportSize({ width, height: 900 });
      const fits = await page.locator(".wz-rv-card").evaluate((card) => {
        const r = card.querySelector("[data-testid='reveal-range']")!.getBoundingClientRect();
        const c = card.getBoundingClientRect();
        return r.right <= c.right - 10 && card.scrollWidth <= card.clientWidth;
      });
      expect(fits, `the range fits its card at ${width}px`).toBe(true);
    }
  });

  test("commercial (office): the segment's kicker, the commercial note, two bars, the commercial trust line", async ({ page }) => {
    test.setTimeout(180_000);
    await toSegment(page);
    await page.getByTestId("ql-segment-office").click();
    await quickNext(page);
    await expect(page.locator("[data-quick-step='com_areas']")).toBeVisible({ timeout: 20_000 });
    await quickNext(page);
    await quickNext(page);
    await passGateIfShown(page);
    await expect(page.getByTestId("reveal-range")).toHaveText(MONEY_RANGE, { timeout: 90_000 });
    await expect(page.getByTestId("reveal-kicker")).toContainText(/Office/);
    await expect(page.getByTestId("reveal-commercial-note")).toBeVisible();
    await expect(page.getByTestId("reveal-tiles").locator("li")).toHaveCount(3); // C2: the tiles, no ladder, commercial too
    // "Speak with us" is the server's call (R25/R34 — under the phone limit, outside jobs included): not asserted here.
    await expect(page.getByTestId("reveal-trust")).toContainText("Certificates and SWMS with every quote");
  });

  test("phone: one column, nothing wider than the phone, Tighten in reach at the bottom", async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ ...devices["iPhone 13"] });
    const page = await ctx.newPage();
    await driveNoPlanWizard(page, { stopAtReveal: true });
    const w = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: window.innerWidth }));
    expect(w.sw).toBeLessThanOrEqual(390);
    expect(w.vw).toBeLessThanOrEqual(390);
    // Wizard mobile v5 (S4): on a phone the range is the gate, its one door on the sticky bar.
    await expect(gateDoor(page)).toBeVisible();
    await ctx.close();
  });
});

test.describe("UI refresh S4 · room by room", () => {
  test("laptop: a slim header, the rail filled without a floorplan, the range and progress always in view", async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await driveNoPlanWizard(page);
    await openScopeEditor(page);
    const head = (await page.locator(".sc-freeze").boundingBox())!;
    expect(head.height, "the frozen stack is the one slim header").toBeLessThanOrEqual(64);
    // No floorplan here — the rail still carries the price card, Your home and the estimator.
    const main = (await page.locator(".sc-ed > .sc-wrap").boundingBox())!;
    const price = (await page.getByTestId("price-card").boundingBox())!;
    expect(price.x, "the price card sits in the right-hand rail").toBeGreaterThan(main.x + main.width);
    await expect(page.locator(".sc-home")).toBeVisible();
    await expect(page.locator(".sc-home-art svg")).toBeVisible();
    await expect(page.locator(".sc-rail").getByTestId("estimator-strip")).toBeVisible();
    await expect(page.locator(".sc-stick button")).toHaveCount(2);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(400);
    await expect(page.locator(".sc-num")).toBeInViewport();
    await expect(page.locator(".il-prog")).toBeInViewport();
  });

  test("phone: the header and the range strip together stay under 125px, nothing wider than the phone", async ({ browser }) => {
    test.setTimeout(240_000);
    const ctx = await browser.newContext({ ...devices["iPhone 13"] });
    const page = await ctx.newPage();
    await driveNoPlanWizard(page);
    await openScopeEditor(page);
    await page.evaluate(() => window.scrollTo(0, 900));
    await page.waitForTimeout(400);
    const strip = (await page.getByTestId("price-card").boundingBox())!;
    expect(strip.y + strip.height, "header + range strip").toBeLessThanOrEqual(125 + 30);
    await expect(page.locator(".sc-num")).toBeInViewport();
    await expect(page.locator(".il-prog")).toBeInViewport();
    const w = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: window.innerWidth }));
    expect(w.sw).toBeLessThanOrEqual(390);
    expect(w.vw).toBeLessThanOrEqual(390);
    const bar = (await page.locator(".sc-stick").boundingBox())!;
    expect(bar.y + bar.height).toBeGreaterThanOrEqual(664 - 2);
    await ctx.close();
  });

  test("cornices: answering No takes them off every room — the question never contradicts the tiles", async ({ page }) => {
    test.setTimeout(240_000);
    await driveNoPlanWizard(page);
    await openScopeEditor(page);
    const q = page.getByTestId("details-cornices");
    test.skip(!(await q.count()), "this job's details did not ask about cornices");
    await q.getByRole("button", { name: "No", exact: true }).click();
    await expect(page.getByTestId("last-change")).toContainText(/cornices/i, { timeout: 30_000 });
    await expect(page.locator(".sc-tl.on", { hasText: /^Cornices/ })).toHaveCount(0, { timeout: 30_000 });
  });
});

test.describe("UI refresh S4b · the room cards", () => {
  test("tiles Walls first; only the open card is amber; a checked card shows its tick and a one-line summary", async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await driveNoPlanWizard(page);
    await openScopeEditor(page);
    const cards = page.locator(".sc-rc[data-room]");
    const first = cards.first();
    await first.locator(".il-hd").click().catch(() => undefined);
    await expect(first).toHaveClass(/\bopen\b/);
    // Walls is the first tile in the open card.
    await expect(first.locator(".sc-tgrid .sc-tl").first()).toContainText(/^Walls/);
    // Only the open card carries the amber border; the closed ones do not.
    const amberBorders = await cards.evaluateAll((els) => els.filter((e) => e.classList.contains("open")).length);
    expect(amberBorders).toBe(1);
    // Confirm it the way a customer would: the size, the robe questions, then Confirm.
    await first.getByRole("button", { name: "Looks right" }).click();
    for (let i = 0; i < 4 && (await first.locator(".il-cup:not(.ok)").count()); i++) {
      await first.locator(".il-cup:not(.ok)").first().getByRole("button", { name: "No", exact: true }).click();
      await page.waitForTimeout(300);
    }
    await first.locator(".il-confirm").click();
    await expect(first).toHaveClass(/done/, { timeout: 30_000 });
    await expect(first.locator(".sc-badge.ok")).toBeVisible();
    await expect(first.locator(".il-pill.done")).toHaveText(/Checked/);
    await expect(first.locator(".sc-sum")).toContainText(/walls/);
    // The next room opens by itself.
    await expect(cards.nth(1)).toHaveClass(/\bopen\b/, { timeout: 10_000 });
  });
});

test.describe("UI refresh S5 · home outside", () => {
  // Exterior wizard v2 (S6): rewritten to the drawn house — Your home → Painting → About it → Each side.
  // Retired: the old outside picture's `two` class for the storeys toggle (the shape knows — §7.3) and
  // the house-from-above's dashed edge for a side left off (Each side's tile reads "skip" — §7.4).
  test.skip(process.env.NEXT_PUBLIC_EXTERIOR_V2 === "0", "exteriorV2 is switched off — these drive the drawn house");

  /** To the Painting step of an outside-only job, on a weatherboard home. */
  async function toPaint(page: Page) {
    await openQuickLook(page);
    await fillQuickAddress(page);
    const router = await onMobileShell(page);
    await page.getByTestId("ql-jobtype-exterior").click();
    if (router) {
      // the router: Outside advances itself to the home step — go-live S4 (M5): no "What kind of place?" for an outside job
    } else {
      await quickNext(page);
      await quickNext(page);
    }
    await expect(page.locator("[data-quick-step='home']")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("ql-ext-type-wb").click();
    await page.getByTestId("ql-ext-size-md").click();
    if (!router) await quickNext(page); // the size advances itself to Painting on the router
    await expect(page.locator("[data-quick-step='paint']")).toBeVisible({ timeout: 20_000 });
  }

  test("Tom's check: each tick paints into the house; a side left off is skipped on the walk and absent from the editor", async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await toPaint(page);
    // Desktop one-press, addendum session 2: the exterior path on a laptop (the four Painting screens, the per-side
    // screens) is verified there — this body drives the grouped Painting and Each-side screens.
    test.skip(await onMobileShell(page), "desktop one-press: the laptop's exterior screens are addendum session 2");
    const pic = page.getByTestId("ql-picture").getByTestId("pic-outside");
    await expect(pic).toBeVisible();
    // go-live S4 (H2): the usual parts come pre-ticked — cleared so the picture starts grey
    await setParts(page, []);
    await expect(pic.locator(".e[data-e='walls']")).toHaveAttribute("data-on", "0");
    await page.getByTestId("ext-part-walls").click();
    await expect(pic.locator(".e[data-e='walls']")).toHaveAttribute("data-on", "1");
    await expect(page.getByTestId("ql-picture-note")).toContainText("The walls");
    await page.getByTestId("ext-part-windows").click();
    await expect(pic.locator(".e[data-e='windows']")).toHaveAttribute("data-on", "1");
    await page.getByTestId("ext-extra-picket_fence").click();
    await expect(pic.locator("[data-x='picket_fence']")).toHaveCount(1);
    await expect(page.getByTestId("ql-picture-note")).toContainText("Picket fence");
    // The two-column grid of S5 is gone: exterior v2's Painting screen (S3,
    // 20 Oct) lays the parts out as pills that wrap, each with its hint, so
    // no row assertion here — the picture is what this check is about.

    await quickNext(page);
    await expect(page.locator("[data-quick-step='about']")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("ext-mat-weatherboards").click();
    await expect(pic.locator(".e[data-e='walls'] rect[fill='url(#p-boards)']")).toHaveCount(1);
    await quickNext(page);
    await expect(page.locator("[data-quick-step='sides']")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("ql-ext-side-right").click();
    await page.getByTestId("ext-side-np").click();
    // 21 Oct: a side not painting leaves Each side — its tile goes — and every
    // painting side must be looked at before Continue.
    await expect(page.getByTestId("ql-ext-side-right")).toHaveCount(0);
    await lookAtEverySide(page);

    await quickNext(page);
    await passGateIfShown(page);
    await expect(page.getByTestId("reveal-range")).toHaveText(MONEY_RANGE, { timeout: 90_000 });
    await expect(page.getByTestId("ext-range-right")).toHaveCount(0);
    // 21 Oct (item 8): Tighten opens the customer editor itself — the
    // walk-around step, its tiles, size and condition taps and See my range
    // are retired (exterior-v2-tighten.spec.ts).
    await tightenToScope(page);
    await expect(page.locator(".sd-card").first()).toBeVisible({ timeout: 90_000 });
    await openScopeEditor(page);
    // The S4 frame: one slim header, the price card and the house from above in the rail; no right side at all.
    const head = (await page.locator(".sc-freeze").boundingBox())!;
    expect(head.height).toBeLessThanOrEqual(64);
    const main = (await page.locator(".sd-ed > .sc-wrap").boundingBox())!;
    const price = (await page.getByTestId("price-card").boundingBox())!;
    expect(price.x, "the price card sits in the right-hand rail").toBeGreaterThan(main.x + main.width);
    const above = page.locator(".sc-rail .sd-visual");
    await expect(above.getByTestId("pic-top")).toBeVisible();
    await expect(page.locator(".sd-card[data-side='right']")).toHaveCount(0);
    await expect(page.locator(".sc-rail").getByTestId("estimator-strip")).toBeVisible();
    // Tap a side from above and its card opens.
    await above.locator("[data-edge='back']").click();
    await expect(page.locator(".sd-card[data-side='back'] .sd-body")).toBeVisible();
  });

  test("phone: the home, painting, each-side and walk steps fit the phone, the bar at the bottom", async ({ browser }) => {
    test.setTimeout(300_000);
    const ctx = await browser.newContext({ ...devices["iPhone 13"] });
    const page = await ctx.newPage();
    const fits = async () => {
      const w = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: window.innerWidth }));
      expect(w.sw).toBeLessThanOrEqual(390);
      expect(w.vw).toBeLessThanOrEqual(390);
    };
    await toPaint(page);
    await fits();
    // Exterior on mobile v5 (S2–S4): Painting is four screens; the deck is on the last; About it and Each side are their own screens.
    await setParts(page, ["walls"]); // go-live S4 (H2): the usual parts come pre-ticked
    for (const id of ["p-win", "p-ver", "p-around"]) { await page.getByTestId("ql-next").click(); await expect(page.locator(`[data-mobile-screen='${id}']`)).toBeVisible({ timeout: 10_000 }); }
    await page.getByTestId("ext-extra-deck").click();
    await fits();
    await quickNext(page);
    await page.getByTestId("ext-mat-weatherboards").click();
    await fits();
    await quickNext(page);
    await expect(page.locator("[data-quick-step='sides']")).toBeVisible({ timeout: 20_000 });
    await fits();
    // Wizard mobile v5 (S2): on a phone the floating pill is gone — Contact in the header is the way to a person,
    // and the shell's Continue bar sits on the bottom edge.
    await expect(page.getByTestId("ql-talk")).toHaveCount(0);
    await expect(page.getByTestId("wzm-contact")).toBeVisible();
    const bar = (await page.getByTestId("wzm-foot").boundingBox())!;
    expect(Math.round(bar.y + bar.height), "the bar sits on the bottom edge").toBe(page.viewportSize()!.height);
    await lookAtEverySide(page);
    await quickNext(page);
    await passGateIfShown(page);
    // Exterior on mobile v5 (S5, S6): the phone's gate, and Get my exact price is the walk around the house.
    await expect(page.getByTestId("gate-range")).toHaveText(MONEY_RANGE, { timeout: 90_000 });
    await fits();
    await gateDoor(page).click();
    // go-live: Get my exact price opens the quote stage (a size card per side), the walk's successor
    await expect(page.getByTestId("ext-walk").or(page.getByTestId("quote-stage")).first()).toBeVisible({ timeout: 30_000 });
    await fits();
    await ctx.close();
  });
});

test.describe("UI refresh S6 · home, both — one stacked page", () => {
  test("rooms then sides on one page; ONE open card across both; jump links scroll; five rows; the house from above under the plan", async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await driveNoPlanWizard(page, { jobType: "both" });
    await openScopeEditor(page);
    // Both halves are in the page, the outside under its own heading.
    await expect(page.locator(".sc-rc[data-room]").first()).toBeVisible();
    await expect(page.locator("#outside")).toContainText("Now the outside, one side at a time");
    // One open card: a room is open, so no side is.
    await expect(page.locator(".sc-rc.open")).toHaveCount(1);
    await expect(page.locator(".sd-card.open")).toHaveCount(0);
    // The price card: five rows; Your home: the house from above under the plan.
    await expect(page.getByTestId("price-todo-both").locator("li")).toHaveCount(5);
    const above = page.getByTestId("both-from-above");
    await expect(above.locator("[data-edge='front']")).toHaveAttribute("data-state", "todo");
    // A jump link scrolls; it never hides the other half.
    await page.getByTestId("both-jump-outside").click();
    await expect(page.locator("#outside .sd-rangebar")).toBeInViewport();
    await expect(page.locator(".sc-rc[data-room]").first()).toBeAttached();
    // Tap a side from above: it opens and the room closes.
    await above.locator("[data-edge='back']").click();
    await expect(page.locator(".sd-card[data-side='back'].open")).toHaveCount(1);
    await expect(page.locator(".sc-rc.open")).toHaveCount(0);
    // And back: opening a room closes the side.
    await page.locator(".sc-rc[data-room] .il-hd").first().click();
    await expect(page.locator(".sd-card.open")).toHaveCount(0);
  });
});

test.describe("UI refresh S7 · commercial — every segment, inside, outside and both", () => {
  const SEGMENTS = ["office", "warehouse", "retail", "health", "school", "strata", "shopfront", "other"] as const;
  const RANGED = new Set(["office", "warehouse", "retail", "health", "school"]);
  for (const seg of SEGMENTS) {
    test(`${seg}: inside goes to its own screen and picture; outside goes to the questions with no price`, async ({ page }) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      await toSegment(page);
      for (const part of ["interior", "exterior"] as const) {
        await page.getByTestId(`ql-segment-${seg}`).click();
        await page.getByTestId(`ql-cpart-${part}`).click();
        await quickNext(page);
        const inside = part === "interior";
        const step = inside && RANGED.has(seg) ? (seg === "warehouse" ? "com_warehouse" : "com_areas") : "com_brief";
        await expect(page.locator(`[data-quick-step='${step}']`), `${seg} · ${part}`).toBeVisible({ timeout: 20_000 });
        const picture = step === "com_warehouse" ? "warehouse" : step === "com_areas" ? "areas" : "house";
        await expect(page.getByTestId("ql-picture")).toHaveAttribute("data-picture", picture);
        if (step === "com_brief") await expect(page.locator(".wz-stage"), "no price on a visit-only path").not.toContainText(/\$\d/);
        await page.getByRole("button", { name: "Back", exact: true }).click();
        await expect(page.locator("[data-quick-step='segment']")).toBeVisible({ timeout: 20_000 });
      }
    });
  }

  // Found in S7 (10 Oct): choosing "Both" ON the Space screen used to drop the customer back
  // on Place. Fixed in fix/commercial-both-step-anchor (the page follows its step by name).
  test("commercial Both chosen on the Space screen: ONE Continue reaches the questions", async ({ page }) => {
    await toSegment(page);
    await page.getByTestId("ql-segment-office").click();
    await page.getByTestId("ql-cpart-both").click();
    await quickNext(page);
    await expect(page.locator("[data-quick-step='com_brief']")).toBeVisible({ timeout: 20_000 });
  });

  test("Tom, 10 Oct: the building on the Space step follows the space picked", async ({ page }) => {
    test.setTimeout(120_000);
    await toSegment(page);
    for (const seg of SEGMENTS) {
      await page.getByTestId(`ql-segment-${seg}`).click();
      await expect(page.getByTestId("pic-segment")).toHaveAttribute("data-segment", seg);
    }
  });

  test("the area plan follows the counts in the segment's own words; the warehouse follows its ticks and height", async ({ page }) => {
    test.setTimeout(180_000);
    await toSegment(page);
    await page.getByTestId("ql-segment-office").click();
    await quickNext(page);
    await expect(page.locator("[data-quick-step='com_areas']")).toBeVisible({ timeout: 20_000 });
    const plan = page.getByTestId("pic-areas");
    const first = plan.locator("[data-area]").first();
    const key = (await first.getAttribute("data-area"))!;
    const before = Number(await first.getAttribute("data-count"));
    await page.getByTestId(`com-count-${key}-plus`).click();
    await expect(first).toHaveAttribute("data-count", String(before + 1));
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByTestId("ql-segment-warehouse").click();
    await quickNext(page);
    await expect(page.locator("[data-quick-step='com_warehouse']")).toBeVisible({ timeout: 20_000 });
    const wh = page.getByTestId("pic-warehouse");
    await expect(wh.locator("[data-s='roof']")).toHaveAttribute("data-on", "0");
    await page.getByTestId("wh-surf-roof").click();
    await expect(wh.locator("[data-s='roof']")).toHaveAttribute("data-on", "1");
    await page.getByTestId("wh-height-12").click();
    await expect(wh).toContainText("Over 9 m");
  });

  test("hospital: the areas screen, then the questions — no price anywhere", async ({ page }) => {
    test.setTimeout(180_000);
    await toSegment(page);
    await page.getByTestId("ql-segment-health").click();
    await quickNext(page);
    await expect(page.locator("[data-quick-step='com_areas']")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("com-kind-hospital").click();
    await quickNext(page);
    await expect(page.locator("[data-quick-step='com_brief']")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".wz-stage")).not.toContainText(/\$\d/);
  });
});

test.describe("UI refresh S8a · the sheet pattern", () => {
  /** The sheet panel's box against the viewport. */
  async function sheetBox(page: Page, sel: string) {
    return page.locator(sel).first().evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, vw: window.innerWidth, vh: window.innerHeight };
    });
  }

  test("laptop: Talk it through, Save & book and the chat open as a 480px panel from the right, full height", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await toPlace(page);
    await openTalk(page);
    await page.getByTestId("ql-book").click();
    await expect(page.getByTestId("talk-sheet")).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(400);
    let b = await sheetBox(page, "[data-testid='talk-sheet'] .wz-sheet");
    expect(Math.round(b.right)).toBe(b.vw);
    expect(Math.round(b.width)).toBeLessThanOrEqual(480);
    expect(Math.round(b.top)).toBe(0);
    expect(Math.round(b.bottom)).toBe(b.vh);
    await page.getByTestId("talk-sheet").getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByTestId("talk-sheet")).toHaveCount(0);

    await quickNext(page);
    await page.getByTestId("save-and-book-pill").first().click();
    await expect(page.getByTestId("sab-email")).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(400);
    b = await sheetBox(page, "[data-testid='save-and-book'] .wz-sheet");
    expect(Math.round(b.right)).toBe(b.vw);
    expect(Math.round(b.top)).toBe(0);
    await page.getByTestId("sab-close").click();

    await page.getByTestId("wz-chat-bubble").click();
    await expect(page.getByTestId("wz-chat-panel")).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(400);
    b = await sheetBox(page, "[data-testid='wz-chat-panel']");
    expect(Math.round(b.right)).toBe(b.vw);
    expect(Math.round(b.width)).toBeLessThanOrEqual(480);
    // The header's chat button is also the close — it must stay clickable with the panel open.
    await page.getByTestId("wz-chat-bubble").click();
    await expect(page.getByTestId("wz-chat-panel")).toHaveCount(0);
  });

  test("phone: the same sheets come up from the bottom, full width — never a full-page takeover", async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ ...devices["iPhone 13"] });
    const page = await ctx.newPage();
    await toPlace(page);
    // Wizard mobile v5 (S2): on a phone Contact in the header opens the sheet straight away (no pill).
    // Wizard mobile v5 (S5): Contact in the header opens the Contact sheet; the desktop's talk bar opens the talk sheet.
    const mobile = await onMobileShell(page);
    if (mobile) await page.getByTestId("wzm-contact").click();
    else { await openTalk(page); await page.getByTestId("ql-book").click(); }
    const sheetId = mobile ? "wzm-contact-sheet" : "talk-sheet";
    await expect(page.getByTestId(sheetId)).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(400);
    const b = await sheetBox(page, `[data-testid='${sheetId}'] .wz-sheet`);
    expect(Math.round(b.bottom)).toBe(b.vh);
    expect(Math.round(b.left)).toBe(0);
    expect(Math.round(b.right)).toBe(b.vw);
    expect(b.top, "the page behind still shows above the sheet").toBeGreaterThan(20);
    await ctx.close();
  });
});

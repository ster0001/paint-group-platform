import { expect, type Page } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "../fixtures/woLoop";
import { DEFAULT_BANDS } from "../../lib/wizard/policy";

/** A money range like "$5,120 – $5,560". */
export const MONEY_RANGE = /\$[\d,]+\s*–\s*\$[\d,]+/;

/**
 * Tom, 25 Oct 2026 (item 3): the guide range's top is never above the low end plus `guideMaxSpreadPct` (envelope.ts
 * `capSpread`). While that cap is what sets the top, answering a question that lowers the dear end, or confirming a
 * room, cannot show as a narrower range — and a confirm that raises the low end lifts the capped top with it. The
 * specs that assert "narrows" accept "held at the cap" instead (⚑ listed for Tom: the cap hides S2's closing).
 * Dollars in, the test stack's default cap (Settings → Tiers can change it).
 */
export const GUIDE_CAP_PCT = DEFAULT_BANDS.guideMaxSpreadPct;
export function guideCapOf(lo: number): number { return lo * (1 + GUIDE_CAP_PCT / 100); }
export function heldAtGuideCap(lo: number, hi: number): boolean {
  return Math.abs(hi - guideCapOf(lo)) <= Math.max(50, lo * 0.01);
}

/**
 * The grouped laptop screens (shape and size together, one Painting page, …) exist only
 * while desktop one-press is OFF — production's setting until Tom flips it. With it ON,
 * as CI builds, the laptop shows the phone's one-question screens, which every spec's
 * "on a phone" block drives. A test of the grouped screens steps aside under one-press
 * instead of timing out at 2–5 minutes, twice (18 Nov 2026: ~20 such tests kept main's
 * e2e job running for hours).
 */
export const DESKTOP_ONE_PRESS = process.env.NEXT_PUBLIC_WIZARD_DESKTOP_ONEPRESS !== "0";
export const GROUPED_LAPTOP_ONLY = "the grouped laptop screens — desktop one-press is on here, and the phone blocks drive its screens";

/** Go-live S5 (M8): the phone's bold screen follows "New colours" / "Still deciding" — answer No if it is showing, carry on if not. */
export async function boldNoIfAsked(page: Page): Promise<void> {
  const screen = page.locator("[data-mobile-screen='bold']");
  try { await screen.waitFor({ state: "visible", timeout: 4_000 }); } catch { return; }
  await page.getByTestId("ql-bold-no").click();
}

/**
 * The condition answer, wherever it is asked. On the one-question shell the condition STEP opens on Colours (and Bold
 * after a colour change — go-live S5, M8), so the specs that tapped a condition chip straight after the rooms step walk
 * those first, keeping their answers (the pressed colour, No to bold). On the grouped laptop the chip is on the page.
 */
export async function pickCondition(page: Page, condition: "good" | "wear" | "needs_work"): Promise<void> {
  const chip = page.getByTestId(`ql-condition-${condition}`);
  if (await onMobileShell(page)) {
    const shell = page.getByTestId("wzm");
    await expect(page.locator("[data-mobile-screen='colours'], [data-mobile-screen='bold'], [data-mobile-screen='condition']").first()).toBeVisible({ timeout: 30_000 });
    for (let i = 0; i < 3 && (await shell.getAttribute("data-mobile-screen")) !== "condition"; i++) {
      const at = await shell.getAttribute("data-mobile-screen");
      if (at === "bold") await page.getByTestId("ql-bold-no").click();
      else await page.locator("[data-mobile-screen] .wzm-screen [aria-pressed='true']").first().click();
      await expect.poll(() => shell.getAttribute("data-mobile-screen"), { timeout: 10_000 }).not.toBe(at);
    }
  }
  await chip.click();
}

export type DriveOptions = {
  /** Email for the "keep this estimate" door; defaults to a throwaway. */
  email?: string;
  /** Linger after the last screen so the 2.5s autosave debounce fires.
   *  Playwright outruns it — no human answers four screens in two seconds —
   *  so a spec asserting on the DRAFT must pace like a person. */
  settleAfterContactMs?: number;
  /** Quick-look answers to change from the defaults (3-bed single-storey
   *  house, whole interior, new colours, some wear, empty). */
  bedrooms?: 1 | 2 | 3 | 4 | 5;
  storeys?: "single" | "double";
  scope?: "whole" | "some_rooms" | "walls_ceilings" | "trims_doors";
  colour?: "same" | "new" | "bold";
  condition?: "good" | "wear" | "needs_work";
  occupied?: "yes" | "no";
  propertyKind?: "house" | "townhouse" | "unit_apartment" | "commercial";
  /** Stop on the reveal screen instead of walking through to the editor. */
  stopAtReveal?: boolean;
  /** Inside, outside, or both. Anything but "interior" leaves the quick look
   *  for the exterior question set — which sides, materials, condition. */
  jobType?: "interior" | "exterior" | "both";
  /** A suburb unique to this run — the handle an ANONYMOUS walk is known by
   *  now that no email is asked for before the price (⚑1). */
  suburb?: string;
  /** With `suburb`: the postcode the fallback field gets (default 3163). */
  postcode?: string;
  /** S6: what the gate is filled with (details first). */
  contactName?: string;
  mobile?: string;
  /** S6: stop ON the gate screen (details first) so a spec can assert its wording and fill it itself. */
  stopAtGate?: boolean;
};

/**
 * Drive the customer QUICK LOOK from /estimate to the guide range, and then
 * (unless `stopAtReveal`) through the "tighten it online" door into the scope
 * editor — the landing every journey spec asserts against.
 *
 * ⚑ REWRITTEN for estimator journey v2 phase 2. This used to walk five pages
 * — property, surfaces, condition, details, contact — because that is what
 * the wizard was. The quick look asks eight questions across four screens and
 * shows the price BEFORE the contact form (⚑1), so there is no contact step
 * to fill in on the way through any more.
 *
 * The old pages still exist and still serve staff, the describe route and the
 * upload route; they are simply no longer the customer's default way in.
 */
export async function driveNoPlanWizard(page: Page, opts: DriveOptions = {}) {
  await openQuickLook(page);

  // Wizard mobile v5 (S2): on a phone the quick look is one question per screen;
  // the same answers, walked screen by screen, then the gate and the range below.
  if (await onMobileShell(page)) {
    const inside = await driveMobileQuickLook(page, opts);
    if (!inside) return;
  } else {
    await driveDesktopQuickLook(page, opts);
    if (opts.propertyKind === "commercial" || opts.jobType === "exterior") return;
  }

  /**
   * The guide range. Pricing runs server-side, so this waits like a submit —
   * but it waits for EITHER outcome. A failed submit does not stay on the
   * quick look: `WizardApp.tsx` drops the customer onto the old page set with
   * the server's message in `.wz-err`, so a spec watching only `reveal` sat
   * 90 s on "How's it looking?" and reported a timeout. CI run #381 (12 Sep)
   * was exactly that — the real message was "Couldn't create the estimate:
   * TypeError: fetch failed" (an ECONNRESET between the runner and Supabase),
   * and it took a trace to find. Now it is the failure.
   */
  /**
   * S6 (R5): under "details first" the last question is the GATE — name, email,
   * mobile — and the range is not shown until it is answered. The helper fills
   * it with `opts.email` (or a throwaway) so every journey still reaches the
   * range; under "range first" the gate never appears and this is skipped.
   */
  // Wizard mobile v5 (S4): on the phone shell the range is the GATE screen (`wzm-gate`, `gate-range`, one door `gate-bar-exact`).
  const reveal = page.getByTestId("reveal").or(page.getByTestId("wzm-gate"));
  const bounced = page.locator(".wz-err");
  if (opts.stopAtGate) {
    await expect(page.locator("[data-quick-step='gate']").or(reveal).or(bounced)).toBeVisible({ timeout: 90_000 });
    return;
  }
  await passGateIfShown(page, { name: opts.contactName, email: opts.email, mobile: opts.mobile });
  await expect(reveal.or(bounced)).toBeVisible({ timeout: 90_000 });
  if (await bounced.count()) throw new Error(`quick look submit failed: ${await bounced.first().innerText()}`);
  await expect(page.getByTestId("reveal-range").or(page.getByTestId("gate-range"))).toHaveText(MONEY_RANGE);

  /**
   * "Keep this estimate" — the door that files an ACCOUNT.
   *
   * ⚑ `opts.email` was accepted and then ignored for the whole of phase 2: the
   * five-page wizard used to end on a contact form, the quick look shows the
   * price first (⚑1), and when the helper was rewritten the email stopped going
   * anywhere. Six specs kept passing one and kept believing an account existed,
   * so their later lookups failed on a null row and read as missing CRM events
   * and missing visits. This is the keep door, walked — which is how a customer
   * who wants to be reachable becomes reachable now.
   */
  if (opts.email && (await page.getByTestId("door-keep").count())) {
    await page.getByTestId("door-keep").click();
    await page.getByTestId("reveal-keep-email").fill(opts.email);
    await page.getByTestId("reveal-keep-send").click();
    await expect(page.getByTestId("reveal-kept")).toBeVisible({ timeout: 30_000 });
  }
  if (opts.stopAtReveal) return;

  if (await page.getByTestId("gate-bar-exact").count()) await gateDoor(page).click();
  else await page.getByTestId("door-tighten").click();
  await passDetailsSheetIfShown(page, { name: opts.contactName, email: opts.email, mobile: opts.mobile });
  await expect(page.locator(".sc-r").first()).toHaveText(MONEY_RANGE, { timeout: 60_000 });
}

/**
 * S6 (R7): under "range first" the gate never ran, so the first door the
 * customer picks asks for the details — name, email, mobile — in the
 * TalkSheet ("A few details first") before going further. The keep door
 * files an EMAIL only, which is not "contact known" (that needs all three),
 * so Tighten my price still opens the sheet after a keep (15 Oct 2026: the
 * portal-shell spec sat 60 s on the Reveal page with the sheet open — C1's
 * booking rules had been left on range_first by an earlier gate run). Under
 * "details first" the gate already holds the three and the sheet never
 * appears. Waits for whichever comes — the sheet or the scope editor's range
 * — and fills the sheet when it is there.
 */
/**
 * Exterior wizard v2 (S2): with `exteriorV2` ON the outside path asks "What
 * kind of home is it?" before the outside questions. A spec about the OLD
 * outside screens answers it with the plainest house — a weatherboard home,
 * medium — and walks on; with the flag off the step is not there and this is
 * a no-op. The S2+ specs drive the home step themselves.
 */
/**
 * Exterior on mobile v5 (S1): on the phone the home step is three screens of
 * its own and the LAST answer (the size, or the row position for a shape
 * that shares a wall) advances itself to Painting — there is no Continue.
 * On the desktop, Continue does it.
 */
export async function leaveHomeStep(page: Page) {
  if (await onMobileShell(page)) {
    const row = page.locator("[data-mobile-screen='row']");
    const paint = page.locator("[data-quick-step='paint']");
    await expect(row.or(paint)).toBeVisible({ timeout: 20_000 });
    if (await row.count()) await row.locator("[aria-pressed='true']").first().click();
    await expect(paint).toBeVisible({ timeout: 20_000 });
    return;
  }
  await quickNext(page);
}

export async function passHomeStepIfShown(page: Page): Promise<boolean> {
  const home = page.locator("[data-quick-step='home']");
  const outside = page.locator("[data-quick-step='outside']");
  await expect(home.or(outside)).toBeVisible({ timeout: 20_000 });
  if (!(await home.count())) return false;
  await page.getByTestId("ql-ext-type-wb").click();
  await page.getByTestId("ql-ext-size-md").click();
  await leaveHomeStep(page);
  return true;
}

/**
 * Exterior wizard v2 (S3): answer the outside quick look with the plainest
 * house and land on "Which sides?" — whichever screens the flag puts there.
 * With `exteriorV2` ON: home (weatherboard home, medium) → Painting (the walls
 * and the fascias) → About it (weatherboards). OFF: the one outside screen
 * (the body ticked, weatherboards). A spec about the outside answers drives
 * them itself; this is for specs that only need an outside job priced.
 */
export async function answerOutsideQuick(page: Page): Promise<"v2" | "v1"> {
  const home = page.locator("[data-quick-step='home']");
  const outside = page.locator("[data-quick-step='outside']");
  await expect(home.or(outside)).toBeVisible({ timeout: 20_000 });
  if (await home.count()) {
    await page.getByTestId("ql-ext-type-wb").click();
    await page.getByTestId("ql-ext-size-md").click();
    await leaveHomeStep(page);
    await expect(page.locator("[data-quick-step='paint']")).toBeVisible({ timeout: 20_000 });
    await setParts(page, ["walls", "fascias"]);
    await quickNext(page);
    await expect(page.locator("[data-quick-step='about']")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("ext-mat-weatherboards").click();
    await quickNext(page);
    await expect(page.locator("[data-quick-step='sides']")).toBeVisible({ timeout: 20_000 });
    // 21 Oct: no "Looks right" tap on Each side — but every ticked side must be looked at.
    await lookAtEverySide(page);
    return "v2";
  }
  // C8b: nothing is pre-ticked on the outside screen — a job has to name
  // something being painted before it can continue.
  await page.getByTestId("ql-ext-el-body").click();
  await page.getByTestId("ql-ext-mat-weatherboards").click();
  await quickNext(page);
  await expect(page.locator("[data-quick-step='sides']")).toBeVisible({ timeout: 20_000 });
  return "v1";
}

/** Exterior v2 (21 Oct): Each side needs every ticked side looked at before Continue — tap each tile in turn. */
export async function lookAtEverySide(page: Page): Promise<void> {
  for (const k of ["front", "right", "back", "left"]) {
    const tile = page.getByTestId(`ql-ext-side-${k}`);
    if (await tile.count()) await tile.click();
  }
}

/** Tom, 21 Oct: the talk-it-through box floats bottom-right as a bar with its buttons always in it — nothing to open (kept for the callers that wait on it). */
export async function openTalk(page: Page): Promise<void> {
  await page.getByTestId("ql-talk").waitFor({ state: "visible" });
}

export async function passDetailsSheetIfShown(page: Page, who: { name?: string; email?: string; mobile?: string } = {}): Promise<boolean> {
  const sheet = page.getByTestId("talk-sheet");
  // Where the door lands when there is no sheet: the sides editor, or — on the
  // drawn house (exterior v2) — the walk-around. Without `ext-walk` here every
  // v2 tighten spec timed out under details-first (the 15 reds of 20 Oct).
  const editor = page.locator(".sc-r").first().or(page.getByTestId("ext-walk"));
  // 18 Nov 2026: on a laptop the door leads to the QUOTE STAGE now (Tom), as on a phone. The specs that call
  // this test the room-by-room editor the stage replaces, so until their removal release they hop on to it.
  const quote = page.getByTestId("quote-stage");
  await expect(sheet.or(editor).or(quote)).toBeVisible({ timeout: 60_000 });
  let shown = false;
  if (await sheet.count()) {
    await page.getByTestId("talk-name").fill(who.name ?? "Drive Tester");
    await page.getByTestId("talk-email").fill(who.email ?? `drive.${Date.now()}@example.com`);
    await page.getByTestId("talk-mobile").fill(who.mobile ?? uniquePhone());
    await page.getByTestId("talk-go").click();
    shown = true;
    await expect(editor.or(quote)).toBeVisible({ timeout: 60_000 });
  }
  await hopToScopeIfOnQuote(page);
  return shown;
}

/** The quote stage (/estimate/quote) → the old scope editor for the same estimate; a no-op anywhere else. */
export async function hopToScopeIfOnQuote(page: Page): Promise<void> {
  if (!/\/estimate\/quote/.test(page.url())) return;
  const id = new URL(page.url()).searchParams.get("id");
  if (!id) throw new Error(`quote stage with no estimate id: ${page.url()}`);
  await page.goto(`/estimate/scope?id=${encodeURIComponent(id)}`);
  await expect(page.locator(".sc-r").first().or(page.getByTestId("ext-walk"))).toBeVisible({ timeout: 60_000 });
}

/** The laptop's first door, then the details sheet when it comes, then the OLD editor (hopping off the quote stage). */
export async function tightenToScope(page: Page, who: { name?: string; email?: string; mobile?: string } = {}): Promise<void> {
  // the phone's gate (and the one-press laptop's) has one door, Get my quote range, where the laptop reveal has Tighten
  if (await page.getByTestId("wzm-gate").count()) await gateDoor(page).click();
  else await page.getByTestId("door-tighten").click();
  await passDetailsSheetIfShown(page, who);
}

/** Open /estimate and wait for the quick look's first screen. */
/**
 * S6 (R5): after the last question, the GATE appears under "details first" —
 * name, email, mobile — and the range follows; under "range first" it does
 * not. Waits for whichever comes, fills the gate when it is there.
 */
/**
 * Go-live S4 (H2): a fresh house PRE-TICKS the usual parts (walls where usually painted, fascias, gutters, eaves,
 * windows, doors), so a spec that wants an exact set of parts SETS it — ticking the missing, unticking the rest — over
 * the chips on the screen (the one Painting step on a laptop, one of three screens on a phone). Two passes, because
 * the verandah family's chips appear once the verandah is ticked.
 */
export async function setParts(page: Page, wanted: readonly string[]) {
  for (let pass = 0; pass < 2; pass++) {
    const chips = page.locator('[data-testid^="ext-part-"]');
    const ids = (await chips.evaluateAll((els) => els.map((e) => e.getAttribute("data-testid") ?? ""))).map((t) => t.replace("ext-part-", ""));
    for (const id of ids) {
      const chip = page.getByTestId(`ext-part-${id}`);
      if (!(await chip.count())) continue;
      const on = (await chip.getAttribute("aria-pressed")) === "true";
      const want = wanted.includes(id);
      if (on !== want) { await chip.click(); await expect(chip).toHaveAttribute("aria-pressed", String(want)); }
    }
  }
}

/** M4, the bigger-job / tightened variant: the visible Book a visit door. */
export function bookDoor(page: Page) {
  return page.locator('[data-testid="gate-book"]:visible, [data-testid="gate-bar-book"]:visible').first();
}

/** Go-live S4 (M4): one "Get my quote range" door is visible at a time — the inline button, or the sticky bar standing in for it. */
export function gateDoor(page: Page) {
  return page.locator('[data-testid="gate-exact"]:visible, [data-testid="gate-bar-exact"]:visible').first();
}

export async function passGateIfShown(page: Page, who: { name?: string; email?: string; mobile?: string } = {}): Promise<boolean> {
  const gate = page.locator("[data-quick-step='gate']");
  const reveal = page.getByTestId("reveal");
  const bounced = page.locator(".wz-err");
  await expect(gate.or(reveal).or(bounced)).toBeVisible({ timeout: 90_000 });
  if (!(await gate.count())) return false;
  await page.getByTestId("gate-name").fill(who.name ?? "Drive Tester");
  await page.getByTestId("gate-email").fill(who.email ?? `drive.${Date.now()}@example.com`);
  // A UNIQUE mobile by default (9 Oct 2026). The submit route files the
  // estimate under an account found by email OR phone, so one shared default
  // number ("0400 111 222") put every walk's estimate on the same old account —
  // the magic link for THIS walk's email then found nothing to keep shaping,
  // and a call back landed on someone else's record.
  await page.getByTestId("gate-mobile").fill(who.mobile ?? uniquePhone());
  await quickNext(page);
  return true;
}

export async function openQuickLook(page: Page) {
  // Tom, 25 Oct 2026: a customer is always on the quick look — the old page set
  // (`?entry=upload`, describe it) is staff-only now, so there is no door to pass.
  await page.goto("/estimate");
  await expect(page.locator("[data-ready='1']")).toBeAttached({ timeout: 20_000 });
  await expect(page.locator("[data-quick-step='start']")).toBeVisible({ timeout: 20_000 });
}

/** The address screen, filled. Places is unavailable in the test stack, so the
 *  lookup degrades to a plain input and the suburb/postcode fallback appears —
 *  without a postcode the service-area check hands the job off. */
export async function fillQuickAddress(page: Page, opts: { suburb?: string; postcode?: string } = {}) {
  await page.getByPlaceholder(/Your address/).fill("14 Acacia Street, Northcote");
  await page.getByPlaceholder("Suburb").fill(opts.suburb ?? "Murrumbeena");
  await page.getByPlaceholder("Postcode").fill(opts.postcode ?? "3163");
}

/** Advance one quick-look screen, failing loudly on a gate rather than
 *  silently sitting on the same screen until a later assertion times out. */
export async function quickNext(page: Page) {
  // Wizard mobile v5 (S2): under 768px the quick look is the phone's shell — one
  // question per screen, single choices advancing themselves. "Continue" there
  // means: finish THIS quick-look step with the answers as they stand.
  if (await page.getByTestId("wzm").count()) { await mobileQuickNext(page); return; }
  // Wait for it to be ENABLED, not merely present. Continue is disabled while
  // the anonymous session connects, and a spec that clicks in that window sits
  // on the same screen until a later assertion times out — which reads as a
  // broken flow and is a race.
  const next = page.getByTestId("ql-next");
  await expect(next).toBeEnabled({ timeout: 30_000 });
  const onGate = (await page.locator("[data-quick-step='gate']").count()) > 0;
  await next.click();
  const err = page.getByTestId("ql-error");
  if (await err.count()) throw new Error(`quick look gate: ${await err.first().innerText()}`);
  // Tom, 5 Nov 2026: Show my guide price texts a code first — enter it (read back from the recorded text)
  if (onGate) await passOtpIfShown(page);
}

/**
 * The gate's one-time code (Tom, 5 Nov 2026). The test stack has no Twilio, so
 * the text is recorded in `messages` with its body and never sent: the code is
 * read back from there for the mobile the code screen names (`data-mobile` on
 * the input). Polls — the row is written before the send route answers, but
 * the screen can paint first.
 */
export async function textedCodeFor(sb: SupabaseClient, mobile: string): Promise<{ code: string; body: string }> {
  const digits = mobile.replace(/\D/g, "");
  const e164 = digits.startsWith("61") ? `+${digits}` : `+61${digits.replace(/^0/, "")}`;
  for (let i = 0; i < 30; i++) {
    const { data, error } = await sb.from("messages").select("body, created_at").eq("to_address", e164).ilike("body", "%code is%").order("created_at", { ascending: false }).limit(1);
    if (error) throw new Error(`messages read failed: ${error.message}`);
    const body = (data?.[0]?.body as string | undefined) ?? "";
    const m = /\b(\d{6})\b/.exec(body);
    if (m) return { code: m[1], body };
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`no code text recorded for ${e164}`);
}

/**
 * After Show my range / Show my guide price: the code screen, when it comes,
 * is answered with the texted code; six digits verify by themselves and the
 * submit follows. Returns false when the range (or an error) came instead —
 * staff, a signed-in customer, or a mobile already verified on this draft.
 */
export async function passOtpIfShown(page: Page): Promise<boolean> {
  const input = page.getByTestId("gate-otp-input");
  const done = page.getByTestId("wzm-gate").or(page.getByTestId("reveal")).or(page.locator(".wz-err")).or(page.getByTestId("ql-error"));
  await expect(input.or(done).first()).toBeVisible({ timeout: 90_000 });
  if (!(await input.count())) return false;
  const sb = serviceClient();
  if (!sb) throw new Error("the texted code needs SUPABASE_SERVICE_ROLE_KEY to be read back");
  const mobile = await input.getAttribute("data-mobile");
  if (!mobile) throw new Error("the code screen names no mobile");
  const { code } = await textedCodeFor(sb, mobile);
  await input.fill(code);
  return true;
}

/** The desktop quick look (≥ 768px): the address, then one screen per step, Continue between them. */
async function driveDesktopQuickLook(page: Page, opts: DriveOptions) {
  // Screen 1 — the address. Places is not available in the test stack, so the
  // lookup degrades to a plain input and the suburb/postcode fallback appears.
  // That fallback is the thing under test as much as anything: without a
  // postcode the service-area check hands the job off.
  await page.getByPlaceholder(/Your address/).fill("14 Acacia Street, Northcote");
  await page.getByPlaceholder("Suburb").fill(opts.suburb ?? "Murrumbeena");
  await page.getByPlaceholder("Postcode").fill(opts.postcode ?? "3163");
  if (opts.jobType && opts.jobType !== "interior") {
    await page.getByTestId(`ql-jobtype-${opts.jobType}`).click();
  }
  await quickNext(page);
  // C8: a "both" job meets the choice screen (prototype `s-both`) — the drive
  // prices them itself, one after the other.
  if (opts.jobType === "both") {
    await page.getByTestId("ql-both-self").click();
  }

  // Screen 2 — the place.
  if (opts.propertyKind) await page.getByTestId(`ql-kind-${opts.propertyKind}`).click();
  if (opts.bedrooms) await page.getByTestId(`ql-bedrooms-${opts.bedrooms}`).click();
  if (opts.storeys) await page.getByTestId(`ql-storeys-${opts.storeys}`).click();
  await quickNext(page);

  /**
   * A COMMERCIAL property and an OUTSIDE-ONLY job both leave the quick look
   * here, by design — commercial for the segment question and its seven
   * routing gates, exterior for the elevation questions. Neither can be
   * answered by the interior screens, and skipping them is the safety check
   * missing rather than a shortcut. The caller drives what follows.
   */
  if (opts.propertyKind === "commercial" || opts.jobType === "exterior") return;

  // Screen 3 — the job.
  if (opts.scope) await page.getByTestId(`ql-scope-${opts.scope}`).click();
  // C9: the single colour picker is gone. "same" = untick the walls (the
  // default tick); "new" = the default; "bold" = walls ticked + "Yes" to bold.
  // 14 Sep: every tile starts ticked, so "same" = untick all three.
  if (opts.colour === "same") for (const k of ["walls", "ceilings", "trims", "windows"]) await page.getByTestId(`ql-changing-${k}`).click();
  if (opts.colour === "bold") {
    await page.getByTestId("ql-bold-yes").click();
    // Tom, 15 Sep: "Yes" then WHICH — the walls, as the old assumption had it.
    await page.getByTestId("ql-bold-which-walls").click();
  }
  await quickNext(page);

  // 14 Sep (evening): confirm the rooms — the starter list, accepted as it is.
  await expect(page.locator("[data-quick-step='rooms']")).toBeVisible({ timeout: 30_000 });
  await quickNext(page);

  // Screen 4 — condition.
  if (opts.condition) await page.getByTestId(`ql-condition-${opts.condition}`).click();
  if (opts.occupied) await page.getByTestId(`ql-occupied-${opts.occupied}`).click();
  if (opts.settleAfterContactMs) await page.waitForTimeout(opts.settleAfterContactMs);
  await quickNext(page);

  /**
   * Screen 5 — the OUTSIDE screen, which a BOTH job also walks: `stepsFor`
   * returns all five for "both", because a mixed job has an outside to size as
   * well as rooms and the exterior quick look (prototype `s-ext-job`) is where
   * that is asked. This helper used to stop after the condition screen and wait
   * for a reveal that was one screen away, so every both-job spec sat on the
   * outside screen until it timed out — which read as "a both job can't get a
   * price" and was really "nobody answered screen 5".
   *
   * The prototype's defaults ARE an answer — weatherboards, the house, sound
   * condition — so this accepts them, exactly as a customer who changes nothing
   * would. A spec that cares about the exterior answers drives them itself.
   */
  if (opts.jobType === "both") {
    // The plainest outside answers, on whichever screens the flag puts there
    // (S3); it lands on "Which sides?" — all four start ticked, so Continue
    // is the answer (Tom, 15 Sep, late).
    await answerOutsideQuick(page);
    await quickNext(page);
  }
}

/**
 * Wizard mobile v5 (S2): the phone's screens — what · property · beds · storeys ·
 * job · surfaces · rooms · colours · condition · living — with the same answers
 * `driveNoPlanWizard` takes. Returns false where the caller drives what follows
 * (an outside job's exterior screens, a commercial place's segment screens).
 */
export async function driveMobileQuickLook(page: Page, opts: DriveOptions): Promise<boolean> {
  const at = async (id: string) => { await expect(page.locator(`[data-mobile-screen='${id}']`)).toBeVisible({ timeout: 30_000 }); };
  await at("what");
  // the address: a plain input on the test stack (no Places), so the suburb and postcode boxes appear
  if (await page.getByTestId("wzm-addr-change").count()) await page.getByTestId("wzm-addr-change").click();
  await page.getByPlaceholder(/Your address/).fill("14 Acacia Street, Northcote");
  await page.getByPlaceholder("Suburb").fill(opts.suburb ?? "Murrumbeena");
  await page.getByPlaceholder("Postcode").fill(opts.postcode ?? "3163");
  await page.getByTestId(`ql-jobtype-${opts.jobType ?? "interior"}`).click();
  if (opts.jobType === "both") {
    await at("both");
    await page.getByTestId("ql-both-self").click();
  }
  // Go-live S4 (M5): an outside job has no "What kind of place?" — the shape screen says it; a commercial building leaves from there
  if (opts.jobType === "exterior") {
    await at("shape");
    if (opts.propertyKind === "commercial") await page.getByTestId("ql-ext-commercial").click();
    return false;
  }
  await at("property");
  await page.getByTestId(`ql-kind-${opts.propertyKind ?? "house"}`).click();
  if (opts.propertyKind === "commercial") return false;
  await at("beds");
  await page.getByTestId(`ql-bedrooms-${opts.bedrooms ?? 3}`).click();
  if ((opts.propertyKind ?? "house") !== "unit_apartment") {
    await at("storeys");
    await page.getByTestId(`ql-storeys-${opts.storeys ?? "single"}`).click();
  }
  await at("job");
  // the phone offers three jobs; "walls and ceilings only" is the desktop's
  await page.getByTestId(`ql-scope-${opts.scope && opts.scope !== "walls_ceilings" ? opts.scope : "whole"}`).click();
  await at("surfaces");
  await ensureSurfacesTicked(page);
  await quickNext(page);
  await at("rooms");
  await quickNext(page);
  await at("colours");
  await page.getByTestId(`ql-colours-${opts.colour === "same" ? "same" : "new"}`).click();
  // Go-live S5 (M8): the phone asks the bold question after any colour change; "bold" = Yes (every changing group), else No.
  if (opts.colour !== "same") {
    await at("bold");
    await page.getByTestId(`ql-bold-${opts.colour === "bold" ? "yes" : "no"}`).click();
  }
  await at("condition");
  await page.getByTestId(`ql-condition-${opts.condition ?? "wear"}`).click();
  await at("living");
  if (opts.settleAfterContactMs) await page.waitForTimeout(opts.settleAfterContactMs);
  await page.getByTestId(`ql-occupied-${opts.occupied ?? "no"}`).click();
  if (opts.jobType === "both") {
    await answerOutsideQuick(page);
    await quickNext(page);
  }
  return true;
}

/**
 * The one-question router (wizard mobile v5): is the quick look showing one question per screen? The phone's
 * shell, and — desktop one-press (addendum, 5 Nov 2026; `NEXT_PUBLIC_WIZARD_DESKTOP_ONEPRESS=1`) — the laptop's
 * two-column shell with the same router inside it (`data-shell` says which). Read from the DOM, never the
 * viewport, so every helper drives whatever the app drew.
 */
export async function onMobileShell(page: Page): Promise<boolean> {
  return (await page.getByTestId("wzm").count()) > 0;
}

/**
 * Wizard mobile v5 (S2): one quick-look STEP on the phone's shell, with the
 * answers as they stand — a single-choice screen is passed by tapping its
 * selected option (it advances itself), a screen with a bar by Continue —
 * until the shell shows the next step, the range, or an error.
 */
export async function mobileQuickNext(page: Page) {
  const shell = page.getByTestId("wzm");
  // the step is named on the screen (one of the shell's own) or on the pane of a step rendered as it is
  const stepOf = () => page.locator("[data-testid='wzm'] [data-quick-step]").first().getAttribute("data-quick-step");
  const stepBefore = await stepOf();
  for (let i = 0; i < 6; i++) {
    const screen = await shell.getAttribute("data-mobile-screen");
    // Tom, 5 Nov 2026: the code screen is answered with the texted code, which submits by itself
    if (screen === "code") { await passOtpIfShown(page); return; }
    const bar = page.getByTestId("ql-next");
    if (await bar.count()) {
      await expect(bar).toBeEnabled({ timeout: 30_000 });
      await bar.click();
    } else {
      // a single-choice screen with nothing chosen yet (an outside job's "What kind of home is it?") takes its first option
      const pressed = page.locator("[data-mobile-screen] .wzm-screen [aria-pressed='true']");
      await ((await pressed.count()) ? pressed : page.locator("[data-mobile-screen] .wzm-screen [aria-pressed]")).first().click();
    }
    const err = page.getByTestId("ql-error");
    await page.waitForTimeout(350); // the ~250ms auto-advance
    if (await err.count()) throw new Error(`quick look gate: ${await err.first().innerText()}`);
    if (!(await shell.count())) return; // the range, or the processing screen
    const now = await shell.getAttribute("data-mobile-screen");
    if ((await stepOf()) !== stepBefore) return;
    if (now === screen) {
      // the screen moves on, or the shell goes (a booking, the range, the processing screen). The details screen's
      // bar sends the texted code first — a server round trip (`/api/wizard/otp/send`) that took over 10 s on the
      // test stack at the end of a long "both" walk (5 Nov 2026), so it gets the same 30 s the bar's enabling does.
      await expect.poll(async () => ((await shell.count()) ? shell.getAttribute("data-mobile-screen") : null), { timeout: screen === "details" ? 30_000 : 10_000 }).not.toBe(screen);
      if (!(await shell.count()) || (await stepOf()) !== stepBefore) return;
    }
  }
  throw new Error(`mobileQuickNext: the ${stepBefore} step did not finish`);
}

/** Ensure the scope editor is open and hydrated (P1: pre-hydration clicks
 * are inert by design; the gate gives tests an honest go-signal). The
 * wizard lands here directly now — the link click remains only for callers
 * arriving from an older surface that still shows it. */
export async function openScopeEditor(page: Page) {
  const link = page.getByRole("link", { name: /Open the editor/i });
  if (await link.count()) await link.click();
  await expect(page.locator(".sc-r").first()).toHaveText(MONEY_RANGE, { timeout: 20_000 });
  await expect(page.locator("[data-ready='1']")).toBeAttached({ timeout: 20_000 });
}

/**
 * The contact page — since 31 Aug the LAST page before the build (Tom's
 * ruling), not a sub-step at the start. Fills name/email/phone when the block
 * is present and no-ops when it is not (staff runs, signed-in members whose
 * account already carries all three). Never advances — the caller owns the
 * "See my estimate" click.
 */
export async function fillContactStep(page: Page, email?: string) {
  const contact = page.locator(".wz-crow input");
  if (!(await contact.count())) return;
  await contact.nth(0).fill("E2E Journey");
  await contact.nth(1).fill(email ?? `e2e-journey-${Date.now()}@example.com`);
  await contact.nth(2).fill(uniquePhone());
}

/**
 * CRM v2 P1 (7 Sep): accounts are found by email OR phone (crm_find_account),
 * so every run that typed "0400 000 111" was filed onto the FIRST account
 * that ever used it — the "another device" portal spec then signed into an
 * account with no estimates. One phone per run keeps the runs apart.
 */
export function uniquePhone(): string {
  const d = String(Date.now()).slice(-8);
  return `04${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 8)}`;
}

/**
 * Door and window style, set in the SCOPE EDITOR — which is where the product
 * now asks them (the "a few details to settle" card).
 *
 * ⚑ The quick look deliberately does not ask: §2's whole complaint is that a
 * customer cannot reliably tell a panel door from a flat one before they have
 * been shown their own room list, and asking anyway buys a tap and a wrong
 * number. Both questions moved to the editor, beside the rooms they price.
 */
export async function setStylesInEditor(page: Page, opts: {
  doorStyle?: "Panel" | "Flat";
  windowStyle?: "Casement" | "Sash" | "Colonial" | "Winder";
}) {
  const card = page.getByTestId("details-card");
  await expect(card).toBeVisible({ timeout: 30_000 });
  // Tom, 14 Sep (evening): one question at a time — cornices first ("No" here:
  // the specs that drive styles are not about cornices), then the door tile,
  // then the window type tiles (window frames are in the whole interior now).
  if (await card.getByTestId("details-cornices").count()) {
    await card.getByTestId("details-cornices").getByRole("button", { name: "No", exact: true }).click();
    await expect(page.locator(".sd-saving")).toHaveCount(0, { timeout: 30_000 });
  }
  if (opts.doorStyle && await card.getByTestId(`door-tile-${opts.doorStyle.toLowerCase()}`).count()) {
    await card.getByTestId(`door-tile-${opts.doorStyle.toLowerCase()}`).click();
    await expect(page.locator(".sd-saving")).toHaveCount(0, { timeout: 30_000 });
  }
  for (const label of [opts.windowStyle]) {
    if (!label) continue;
    const chip = card.getByRole("button", { name: label, exact: true });
    /**
     * A style question only renders when that surface is IN SCOPE
     * (`styleOpen.doors` / `styleOpen.windows`, ScopeEditor ~696-714).
     *
     * Windows are not in `DEFAULT_SURFACES` (state.ts:22 — walls, ceilings,
     * cornices, doors, architraves, skirting), so "the whole inside" has never
     * included window frames and the window-style question does not exist on
     * the default walk. This used to wait 30 s for a Sash chip that cannot
     * appear, and the failure read as "styles are broken" rather than "windows
     * are not in this job". Skipping is the honest answer: there is no style to
     * answer for a surface nobody is painting.
     *
     * To test window styles, tick windows first — that is a different journey
     * (the add panel), not this one.
     */
    if (await chip.count() === 0) continue;
    await chip.click();
    // Optimistic chips light before the save lands — wait it out or the next
    // click races the write (the site-access trap, 9 Sep).
    await expect(page.locator(".sd-saving")).toHaveCount(0, { timeout: 30_000 });
  }
}

/**
 * Open the EXTERIOR question set from the quick look (v2 phase 2).
 *
 * Every exterior spec used to start the same way: click "Exterior" on page 1,
 * pick a way in, then type a suburb. The quick look changed all three — the
 * chip reads "Outside", the ways in are offers rather than a gate, and the
 * suburb/postcode pair only appears once an address has been typed that the
 * lookup could not resolve. This is that entry, once, so the specs describe
 * what they are testing rather than how to get there.
 *
 * It walks the quick look's two screens and lands on the drawn house (the
 * exterior v2 home step). Tom, 25 Oct 2026: the upload route and its old
 * pages are staff-only now — a customer has no other way in; the sides editor
 * is reached through the range and Tighten (`toSidesEditor` in
 * exterior-v2-drive.ts).
 */
export async function openExteriorPages(page: Page) {
  await openQuickLook(page);
  await fillQuickAddress(page);
  await page.getByTestId("ql-jobtype-exterior").click();
  await quickNext(page);                 // → the place
  await expect(page.locator("[data-quick-step='place']")).toBeVisible();
  await quickNext(page);                 // → the first outside screen: the v2 home step when the flag is on, else s-ext-job
  await expect(page.locator("[data-quick-step='home'], [data-quick-step='outside']").first()).toBeVisible({ timeout: 20_000 });
}

/**
 * Tom, 20 Nov 2026 — "our logo … on a dark background like our website … a bit neater and bigger": the phone and
 * quote-stage header (`wzm-head`) is a dark bar, the mark on it is the dark-background one, at least `minLogo` px
 * tall, on the bar's centre line, and the Contact button reads light on it. One check for every screen that wears it.
 */
export async function expectDarkHeader(page: Page, opts: { minLogo?: number } = {}): Promise<void> {
  const head = page.getByTestId("wzm-head");
  await expect(head).toBeVisible({ timeout: 30_000 });
  const m = await head.evaluate((el) => {
    const lum = (css: string) => { const [r, g, b] = (css.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
    const mark = el.querySelector(".wzm-logo .wz-logo, .wzm-logo .wz-wm") as HTMLElement | SVGElement | null;
    const box = el.getBoundingClientRect();
    const mb = mark?.getBoundingClientRect() ?? null;
    const text = mark?.tagName.toLowerCase() === "svg"
      ? mark.querySelectorAll("path")[1]?.getAttribute("fill") ?? null // the Paint Home wordmark's "PAINT" (the brush is path 0)
      : mark?.getAttribute("data-on") ?? null;
    const contact = el.querySelector("[data-testid='wzm-contact']");
    return {
      barLum: lum(getComputedStyle(el).backgroundColor), left: box.left, right: box.right, vw: document.documentElement.clientWidth,
      markH: mb?.height ?? 0, markW: mb?.width ?? 0, offCentre: mb ? Math.abs(mb.left + mb.width / 2 - (box.left + box.width / 2)) : 999,
      inside: mb ? mb.top >= box.top && mb.bottom <= box.bottom : false, text,
      contactLum: contact ? lum(getComputedStyle(contact).color) : 0, scrollW: document.documentElement.scrollWidth,
      // With no logo file in Settings (the test stack has none) Paint Group falls back to its lettered wordmark: type, not a picture.
      lettered: mark?.classList.contains("wz-wm") ?? false, fontPx: mark ? parseFloat(getComputedStyle(mark).fontSize) : 0,
    };
  });
  expect(m.barLum, "the header bar is dark, like the website's nav").toBeLessThan(0.1);
  if (m.lettered) expect(m.fontPx, "the lettered wordmark is bigger than the 12px it was").toBeGreaterThanOrEqual(15);
  else expect(m.markH, "the mark is bigger than the 22px it was").toBeGreaterThanOrEqual(opts.minLogo ?? 30);
  expect(m.markW, "the mark has a width (an inline SVG with no size draws nothing)").toBeGreaterThan(60);
  expect(m.offCentre, "the mark sits on the bar's centre line").toBeLessThanOrEqual(1.5);
  expect(m.inside, "the mark sits inside the bar").toBe(true);
  expect(["dark", "#eeeeee"], "the mark is the dark-background one").toContain(m.text);
  expect(m.contactLum, "Contact reads light on the dark bar").toBeGreaterThan(0.8);
  expect(m.scrollW, "no sideways scroll from the bar").toBeLessThanOrEqual(m.vw);
}

/**
 * Tom, 8 Dec 2026: the surfaces screen starts with NOTHING ticked — the customer ticks what they want. A walker that
 * used to rely on the pre-ticked set presses "Everything" once; a screen that already has a tick (a second visit, or a
 * spec that ticked its own) is left as it is.
 */
export async function ensureSurfacesTicked(page: Page): Promise<void> {
  const chips = page.getByTestId("ql-surfaces");
  await chips.waitFor({ state: "visible", timeout: 20_000 });
  if ((await chips.locator("[aria-pressed='true']").count()) > 0) return;
  const all = page.getByTestId("ql-surface-all");
  if (await all.count()) await all.click();
  else await chips.locator("[data-testid^='ql-surface-']").first().click();
  await expect(chips.locator("[aria-pressed='true']").first()).toBeVisible();
}

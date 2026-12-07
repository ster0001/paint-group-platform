/**
 * 14 Sep — the guide range is an ENVELOPE: best case to worst case over the
 * questions the quick look did not ask. Answering one can only narrow it —
 * the low end never falls, the high end never rises. (Tom's complaint: one
 * detail answer used to lift the low end $750 because a percentage band
 * narrowed around a midpoint.)
 *
 * Also the job screen (Tom, 14 Sep): every colour tile starts ticked, and
 * the preset decides which tiles exist.
 */
import { test, expect } from "@playwright/test";
import { ensureSurfacesTicked, fillQuickAddress, MONEY_RANGE, openQuickLook, quickNext, passGateIfShown, tightenToScope, onMobileShell, guideCapOf } from "./drive";

const parseRange = (text: string): [number, number] => {
  const m = text.match(/\$([\d,]+)\s*–\s*\$([\d,]+)/);
  if (!m) throw new Error(`no range in "${text}"`);
  return [Number(m[1].replace(/,/g, "")), Number(m[2].replace(/,/g, ""))];
};

test("the colour tiles follow the job preset and start ticked", async ({ page }) => {
  test.setTimeout(120_000);
  await openQuickLook(page);
  await fillQuickAddress(page);
  await quickNext(page);
  await quickNext(page); // the place, defaults
  await expect(page.locator("[data-quick-step='job']")).toBeVisible({ timeout: 30_000 });
  if (await onMobileShell(page)) {
    // Desktop one-press (19 Nov 2026): the laptop runs the phone's screens. The preset decides which surfaces the
    // SURFACES screen offers (the positive list, every one ticked); unticking the window frames takes them out; walls
    // and ceilings only has nothing to untick and goes straight to the rooms.
    await page.getByTestId("ql-scope-trims_doors").click();
    await expect(page.locator("[data-mobile-screen='surfaces']")).toBeVisible({ timeout: 20_000 });
    await ensureSurfacesTicked(page);
    await expect(page.getByTestId("ql-surface-walls")).toHaveCount(0);
    await expect(page.getByTestId("ql-surface-ceilings")).toHaveCount(0);
    // wizard mobile v5 S7: five chips — the architraves ride on Doors, no chip of their own
    for (const k of ["windows", "doors", "skirting"]) await expect(page.getByTestId(`ql-surface-${k}`)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("ql-surface-architraves")).toHaveCount(0);
    await page.getByTestId("wzm-back").click();
    await expect(page.locator("[data-mobile-screen='job']")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("ql-scope-whole").click();
    await expect(page.locator("[data-mobile-screen='surfaces']")).toBeVisible({ timeout: 20_000 });
    await ensureSurfacesTicked(page);
    for (const k of ["walls", "ceilings", "windows", "doors", "skirting"]) await expect(page.getByTestId(`ql-surface-${k}`)).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("ql-surface-windows").click();
    await expect(page.getByTestId("ql-surface-windows")).toHaveAttribute("aria-pressed", "false");
    await page.getByTestId("ql-surface-windows").click();
    await expect(page.getByTestId("ql-surface-windows")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("wzm-back").click();
    await expect(page.locator("[data-mobile-screen='job']")).toBeVisible({ timeout: 20_000 });
    // the shell's job screen offers three presets (whole, some rooms, trims) — no "walls and ceilings only" (a desktop preset)
    await expect(page.getByTestId("ql-scope-walls_ceilings")).toHaveCount(0);
    // …so walls and ceilings alone is the whole interior with the trims unticked — the editor check below still holds
    await page.getByTestId("ql-scope-whole").click();
    await expect(page.locator("[data-mobile-screen='surfaces']")).toBeVisible({ timeout: 20_000 });
    await ensureSurfacesTicked(page);
    for (const k of ["skirting", "doors", "windows"]) {
      await page.getByTestId(`ql-surface-${k}`).click();
      await expect(page.getByTestId(`ql-surface-${k}`)).toHaveAttribute("aria-pressed", "false");
    }
    await quickNext(page);
    await expect(page.locator("[data-quick-step='rooms']")).toBeVisible({ timeout: 30_000 });
  } else {
  for (const k of ["walls", "ceilings", "trims"]) await expect(page.getByTestId(`ql-changing-${k}`)).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("ql-scope-walls_ceilings").click();
  await expect(page.getByTestId("ql-changing-trims")).toHaveCount(0);
  await expect(page.getByTestId("ql-changing-walls")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("ql-scope-trims_doors").click();
  // Tom, 14 Sep (evening): the exclusions after a preset — Tom, 15 Sep: INLINE under it, no popup.
  await expect(page.getByTestId("ql-excl")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("ql-excl-windows")).toBeVisible();
  await expect(page.getByTestId("ql-excl-walls")).toHaveCount(0);
  await page.getByTestId("ql-excl-none").click();
  await expect(page.getByTestId("ql-changing-walls")).toHaveCount(0);
  await expect(page.getByTestId("ql-changing-ceilings")).toHaveCount(0);
  await expect(page.getByTestId("ql-changing-trims")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("ql-changing-windows")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("ql-scope-whole").click();
  await expect(page.getByTestId("ql-excl")).toBeVisible();
  // Excluding the window frames takes their colour tile away (item 6); the line above the tiles says so (item 5).
  await page.getByTestId("ql-excl-windows").click();
  await expect(page.getByTestId("ql-excl-line")).toContainText(/Not painting: window frames/i);
  await expect(page.getByTestId("ql-changing-windows")).toHaveCount(0);
  for (const k of ["walls", "ceilings", "trims"]) await expect(page.getByTestId(`ql-changing-${k}`)).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("ql-excl-none").click();
  for (const k of ["walls", "ceilings", "trims", "windows"]) await expect(page.getByTestId(`ql-changing-${k}`)).toHaveAttribute("aria-pressed", "true");

  // Tom, 14 Sep (item 16): the preset decides which surfaces each room starts
  // with — walls and ceilings only never ticks a door; the whole interior does.
  await page.getByTestId("ql-scope-walls_ceilings").click(); // no popup: nothing to exclude from walls and ceilings
  await quickNext(page);
  await expect(page.locator("[data-quick-step='rooms']")).toBeVisible({ timeout: 30_000 }); // 14 Sep (evening): confirm the rooms
  }
  await quickNext(page);
  await quickNext(page);
  await passGateIfShown(page); // S6: the details-first question sits before the range
  await expect(page.getByTestId("reveal-range")).toContainText(MONEY_RANGE, { timeout: 90_000 });
  await tightenToScope(page);
  await expect(page).toHaveURL(/\/estimate\/scope\?id=/, { timeout: 60_000 });
  await expect(page.locator("[data-ready='1']")).toBeAttached({ timeout: 20_000 });
  const first = page.locator(".sc-rc[data-room]").first();
  await first.locator(".il-hd").click().catch(() => undefined);
  await expect(first.locator(".sc-tl.on", { hasText: /wall/i }).first()).toBeVisible();
  await expect(first.locator(".sc-tl.on", { hasText: /door/i })).toHaveCount(0);
});

test("answering a detail question narrows the range and never lifts the low end past the old high", async ({ page }) => {
  test.setTimeout(300_000);
  await openQuickLook(page);
  await fillQuickAddress(page);
  await quickNext(page);
  await quickNext(page);
  await quickNext(page);
  await expect(page.locator("[data-quick-step='rooms']")).toBeVisible({ timeout: 30_000 }); // 14 Sep (evening): confirm the rooms
  await quickNext(page);
  await expect(page.locator("[data-quick-step='condition']")).toBeVisible({ timeout: 30_000 });
  await quickNext(page);
  await passGateIfShown(page); // S6: the details-first question sits before the range
  await expect(page.getByTestId("reveal-range")).toContainText(MONEY_RANGE, { timeout: 90_000 });
  const [lo0, hi0] = parseRange((await page.getByTestId("reveal-range").textContent()) ?? "");
  // The reveal says which assumptions still hold the envelope open.
  await page.getByTestId("reveal-assumed-toggle").click();
  await expect(page.locator("[data-testid^='reveal-open-']").first()).toBeVisible();

  await tightenToScope(page);
  await expect(page).toHaveURL(/\/estimate\/scope\?id=/, { timeout: 60_000 });
  const id = page.url().match(/id=([0-9a-f-]{36})/)![1];
  const post = (body: Record<string, unknown>) => page.evaluate(async ({ id, body }) => {
    const r = await fetch(`/api/estimates/${id}/wizard-edit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, view: "customer" }) });
    const j = await r.json();
    // A refused edit used to come back as `open: undefined` and fail three lines later with no cause.
    return { ok: r.ok, status: r.status, error: j.error as string | undefined, lo: j.rangeLoCents / 100, hi: j.rangeHiCents / 100, open: (j.openQuestions ?? []) as string[] };
  }, { id, body });

  // The first room's id — never assume it is 1 on a stack that reuses trees.
  const firstArea = Number(await page.locator(".sc-rc[data-room]").first().getAttribute("data-room"));
  const before = await post({ action: "room_size_ok", areaId: firstArea });
  expect(before.error, `room_size_ok refused: ${before.status} ${before.error ?? ""}`).toBeUndefined();
  expect(before.lo).toBeGreaterThanOrEqual(lo0 - 50); // same envelope the reveal showed (one room size confirmed since)
  // a confirm raises the low end, and while the guide cap sets the top it rises with it (drive.ts guideCapOf)
  expect(before.hi).toBeLessThanOrEqual(Math.max(hi0, guideCapOf(before.lo)) + 50);
  expect(before.open).toContain("doors");

  // The dear answer: the low end may rise, the high end may not.
  const panel = await post({ action: "set_door_style", style: "panel" });
  expect(panel.open).not.toContain("doors");
  expect(panel.lo).toBeGreaterThanOrEqual(before.lo);
  expect(panel.hi).toBeLessThanOrEqual(Math.max(before.hi, guideCapOf(panel.lo)) + 50);
  expect(panel.lo).toBeLessThanOrEqual(before.hi);

  // Confirming rooms only ever narrows: the residual is a slope.
  let prev = panel;
  for (const areaId of [5, 9, 13]) {
    const next = await post({ action: "room_size_ok", areaId });
    expect(Number.isFinite(next.lo), `room ${areaId} answered`).toBe(true);
    expect(next.lo).toBeGreaterThanOrEqual(prev.lo);
    expect(next.hi, "the top never rises — except as the guide cap follows a rising low end").toBeLessThanOrEqual(Math.max(prev.hi, guideCapOf(next.lo)) + 50);
    prev = next;
  }
});

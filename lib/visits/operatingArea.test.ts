import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { inOperatingArea, OUT_OF_AREA_PATH } from "./operatingArea";
import { areaMapModel, areaOverlaySvg, DISC_RADIUS_KM } from "./areaMap";
import { evaluateGuardrails, DEFAULT_POLICY, type GuardrailAnswers } from "@/lib/wizard/policy";

/**
 * The operating area (Tom, 29 Nov 2026): out of the visit zones = no online
 * quote. Driven over the review CSV the seed writes, like zones.test.ts.
 */
const lines = readFileSync(resolve(__dirname, "../../docs/briefs/data/visit-zones-review.csv"), "utf8").split(/\r?\n/).filter((l) => l.trim());
const header = lines[0].split(",");
const ROWS = lines.slice(1).map((l) => Object.fromEntries(header.map((h, i) => [h, l.split(",")[i] ?? ""])))
  .map((r, i) => ({ id: `r${i}`, suburb: r.suburb, postcode: r.postcode, status: r.proposed_status, far_edge: false, reviewed: true, basis: "", lat: Number(r.lat), lng: Number(r.lng) }));

/** The one read resolveZone makes: `.from("visit_suburbs").select().ilike("suburb", name).limit()`. */
function fakeDb(opts: { fail?: boolean } = {}): SupabaseClient {
  return {
    from: () => ({
      select: () => ({
        ilike: (_col: string, name: string) => ({
          limit: async () => opts.fail
            ? { data: null, error: { message: "permission denied" } }
            : { data: ROWS.filter((r) => r.suburb.toLowerCase() === name), error: null },
        }),
      }),
    }),
  } as unknown as SupabaseClient;
}

describe("inOperatingArea", () => {
  it("a bookable zone and a pre-arranged suburb are in", async () => {
    expect(await inOperatingArea(fakeDb(), { suburb: "Glen Waverley", postcode: "3150", state: "VIC" })).toBe(true);
    const pre = ROWS.find((r) => r.status === "pre_arranged")!;
    expect(await inOperatingArea(fakeDb(), { suburb: pre.suburb, postcode: pre.postcode, state: "VIC" })).toBe(true);
  });
  it("an out-of-area suburb is out", async () => {
    expect(await inOperatingArea(fakeDb(), { suburb: "Geelong", postcode: "3220", state: "VIC" })).toBe(false);
    expect(await inOperatingArea(fakeDb(), { suburb: "Ballarat", postcode: "3350", state: "VIC" })).toBe(false);
  });
  it("another state is out, with or without a suburb", async () => {
    expect(await inOperatingArea(fakeDb(), { suburb: "Bondi", postcode: "2026", state: "NSW" })).toBe(false);
    expect(await inOperatingArea(fakeDb(), { suburb: "", postcode: "2026", state: "NSW" })).toBe(false);
  });
  it("a Victorian suburb the list does not know is NOT turned away", async () => {
    expect(await inOperatingArea(fakeDb(), { suburb: "Zzyzx Park", postcode: "3999", state: "VIC" })).toBe(true);
  });
  it("no suburb = cannot say", async () => {
    expect(await inOperatingArea(fakeDb(), { suburb: " ", postcode: "3150", state: "VIC" })).toBeNull();
  });
  it("a refused read throws; it is never read as out of area", async () => {
    await expect(inOperatingArea(fakeDb({ fail: true }), { suburb: "Geelong", postcode: "3220", state: "VIC" })).rejects.toThrow(/visit_suburbs read failed/);
  });
  it("the page path carries no address", () => {
    expect(OUT_OF_AREA_PATH).toBe("/estimate/not-in-your-area");
  });
});

describe("the guardrail", () => {
  const clean: GuardrailAnswers = { jobType: "interior", propertyKind: "house", heritageListed: "no", bodyCorporate: "no", builtPre1970: "no", asbestosSuspected: "no", damageTier: 1, postcode: "3220" };
  it("out of the operating area is outside_area, before anything is priced or judged", () => {
    const d = evaluateGuardrails(clean, 500_000, 95, false, DEFAULT_POLICY, [], false, true);
    expect(d.outcome).toBe("outside_area");
    expect(d.reasons).toEqual(["outside_service_area"]);
    expect(d.canAccept).toBe(false);
  });
});

describe("areaMapModel", () => {
  const inArea = ROWS.filter((r) => r.status !== "out_of_area");
  const m = areaMapModel(inArea)!;
  it("draws one disc per covered suburb, all inside the picture", () => {
    expect(m.discs).toHaveLength(inArea.length);
    for (const d of m.discs) {
      expect(d.x).toBeGreaterThan(0); expect(d.x).toBeLessThan(m.width);
      expect(d.y).toBeGreaterThan(0); expect(d.y).toBeLessThan(m.height);
    }
  });
  it("a disc is about a suburb wide on the ground, and round", () => {
    const kmHigh = (m.bounds.north - m.bounds.south) * 111.32;
    expect(m.r / m.height).toBeCloseTo(DISC_RADIUS_KM / kmHigh, 2);
  });
  it("labels Melbourne and never crowds two labels together", () => {
    expect(m.labels.map((l) => l.text)).toContain("Melbourne");
    for (const a of m.labels) for (const b of m.labels) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(m.width / 9);
  });
  it("north is up and east is right", () => {
    const melb = inArea.findIndex((r) => r.suburb === "Melbourne"), frank = inArea.findIndex((r) => r.suburb === "Frankston");
    expect(m.discs[frank].y).toBeGreaterThan(m.discs[melb].y);
    expect(m.discs[frank].x).toBeGreaterThan(m.discs[melb].x);
  });
  it("no covered suburbs = no map", () => {
    expect(areaMapModel([])).toBeNull();
  });
  it("the overlay is the same discs, nothing else", () => {
    expect((areaOverlaySvg(m, "#000").match(/<circle/g) ?? []).length).toBe(inArea.length);
  });
});

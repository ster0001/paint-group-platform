import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { colourKey, homeSubline, perksFor, tipsFor } from "./copy";
import type { Colour } from "./evaluate";

/**
 * Tom, 9 Dec 2026: a bonus is at Paint Group's discretion. A painter is told
 * about one only once it has been approved (the claim card and its text) —
 * never that a colour makes them "eligible", and never how far they are from
 * a review. These words are the painter's Home card and My status.
 */
const COLOURS: Colour[] = ["new", "green", "yellow", "orange", "red"];
const ROOT = resolve(__dirname, "../..");

describe("the painter's status words never mention a bonus", () => {
  for (const lead of [false, true]) {
    for (const colour of COLOURS) {
      test(`${colour}${lead ? " · employed lead" : ""}`, () => {
        const words = [
          homeSubline(colour, 6, 4, lead),
          ...perksFor(colour, lead).map((p) => p.text),
          ...tipsFor(colour, null), ...tipsFor(colour, "checks"), ...tipsFor(colour, "reminders"), ...tipsFor(colour, "callbacks"),
          ...colourKey(lead).flatMap((k) => [k.rule, k.gets]),
        ];
        for (const w of words) expect(w).not.toMatch(/bonus/i);
      });
    }
  }

  test("Green still says something to an employed lead, on Home and in What you get", () => {
    expect(homeSubline("green", 6, 4, true)).toBe("6 clean jobs in a row");
    expect(homeSubline("green", 1, 4, true)).toBe("1 clean job in a row");
    expect(perksFor("green", true).length).toBeGreaterThan(0);
    expect(perksFor("green", true).every((p) => p.state === "on")).toBe(true);
  });

  test("the status screens and their loader do not read or draw the bonus counter", () => {
    for (const f of ["app/portal/status/page.tsx", "app/portal/status/JobDots.tsx", "app/portal/StatusCard.tsx", "lib/painterStatus/mine.ts"]) {
      const src = readFileSync(resolve(ROOT, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(src, f).not.toMatch(/bonus/i);
    }
  });

  test("the induction a painter reads and ticks does not promise a bonus", () => {
    expect(readFileSync(resolve(ROOT, "docs/induction/induction-v1.md"), "utf8")).not.toMatch(/bonus/i);
    const en = JSON.parse(readFileSync(resolve(ROOT, "docs/induction/translations/en.json"), "utf8")) as { strings: Record<string, string> };
    for (const v of Object.values(en.strings)) expect(v).not.toMatch(/bonus/i);
  });
});

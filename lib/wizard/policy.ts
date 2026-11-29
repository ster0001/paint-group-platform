/**
 * Step 8 (W4): the customer-layer policy — range bands, guardrails and the
 * walkthrough rule. Pure functions over Settings values; every number here
 * is Tom's to change in Settings, not a constant (business inputs §2).
 *
 * The ORDER of evaluation is the safety design, most severe first:
 *
 *   1. HARD STOPS   lead paint (pre-1970 + deteriorated) and asbestos —
 *                   no price is ever shown; an assessment comes first.
 *   2. OUTSIDE AREA politely out of the service area (postcode list).
 *   3. HANDOFF      commercial / heritage / body-corporate — a human calls;
 *                   the wizard prices none of these.
 *   4. BELOW FLOOR  under the minimum job — polite minimum message.
 *   5. REVEAL       a range (never a point price), whose width follows the
 *                   accuracy score; acceptance only inside the sign-off
 *                   ladder (v2 ruling, wizard-rebuild-plan-v2 §0): interior
 *                   <= $6k at >= 90%, straightforward exterior <= $12k at
 *                   >= 85%, everything else "Confirm my price — book the
 *                   visit". Never for a job carrying requires_site_check.
 */

import { routeCommercial, type CommercialSegment } from "./commercial";
import type { Segment } from "./segments";

/** v2 (19 Aug 2026): supersedes v1's $7k/$15k/80–90 ladder. The $15k
 * always-walkthrough rule is DELETED — the per-jobtype caps replace it.
 * All four numbers are Settings values (wizard_policy). */
export type WizardPolicySettings = {
  interiorSelfServeCapCents: number;
  interiorSelfServeMinAccuracyPct: number;
  exteriorSelfServeCapCents: number;
  exteriorSelfServeMinAccuracyPct: number;
  minJobCents: number;
  /**
   * ⚑7 (Tom, 9 Sep) — remote confirmation: the job an estimator may fix
   * WITHOUT going to look at it. "Interior only, ≤ $12,000, fifty jobs then
   * review."
   *
   * This is the plan's whole "quote it without seeing it" capability (§5), so
   * it is a deliberately narrow door: over the cap, or with any exterior, the
   * desk check still happens but its recommendation is a visit. The cap is a
   * Settings value because widening it is a business decision Tom makes with
   * fifty jobs of evidence, not a deploy.
   */
  remoteConfirmCapCents: number;
  /** ⚑7 — exterior never, in v1. `false` opens it, and is Tom's call to make. */
  remoteConfirmInteriorOnly: boolean;
  /**
   * Tom, 27 Oct 2026: Paint Home's phone-close ceiling — the top of the range a
   * Paint Home job may reach and still be confirmed on one call; over it, the
   * hand-off to the Paint Group team. $25,000 ("I keep getting this is too big
   * to price"). Its own number: ⚑7's remote-confirmation cap above stays the
   * office desk-check rule ($12,000, interior only) and is NOT Paint Home's.
   * The Paint Home project cards read the same ceiling.
   */
  paintHomeCapCents: number;
  /**
   * Tom, 25 Oct 2026: an EXTERIOR range reaches 5% further under its price
   * than the band alone — "the pricing usually sits at the lower end of the
   * range, and I want some flexibility for it to be 5% cheaper if required".
   * The low end only; the top of the range, the central price, the tiers and
   * the caps are untouched. Interior ranges keep the plain band.
   */
  exteriorUnderPct: number;
};

export const DEFAULT_POLICY: WizardPolicySettings = {
  interiorSelfServeCapCents: 600_000,
  interiorSelfServeMinAccuracyPct: 90,
  exteriorSelfServeCapCents: 1_200_000,
  exteriorSelfServeMinAccuracyPct: 85,
  minJobCents: 200_000,
  // ⚑7's own numbers, as the plan proposed them.
  remoteConfirmCapCents: 1_200_000,
  remoteConfirmInteriorOnly: true,
  paintHomeCapCents: 2_500_000,
  exteriorUnderPct: 5,
};

export type BandSettings = {
  tightMin: number; tightPct: number;
  midMin: number; midPct: number;
  widePct: number;
  /**
   * Tom, 25 Oct 2026 (item 3): the widest a GUIDE range may be, as a percentage
   * of its low end — "6000–10000 should be more like 6000–8400", which is the
   * low end plus 40%. The envelope's dear end is pulled down to it; the low end
   * never moves. 0 turns the cap off.
   */
  guideMaxSpreadPct: number;
};

/**
 * D1 (Tom, 18 Nov 2026 — go-live brief §4): the range's half-width is 15% with nothing settled, 12% with
 * every room settled at its typical size, 8% with every room measured, and never under 8% — only 14 of
 * 31 guide ranges held, so nothing tighter is defensible until 50 wizard jobs have real hours. The same
 * three numbers band the accuracy score where that path still runs (>=90 → tight, 70–89 → mid, else wide).
 * Guide spread capped at +40% over the low end (Tom, 25 Oct 2026). All of it edits under Settings → Tiers.
 */
export const DEFAULT_BANDS: BandSettings = { tightMin: 90, tightPct: 8, midMin: 70, midPct: 12, widePct: 15, guideMaxSpreadPct: 40 };

const num = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback;

export function policyFromSettings(value: unknown): WizardPolicySettings {
  const v = (value ?? {}) as Record<string, unknown>;
  return {
    interiorSelfServeCapCents: num(v.interiorSelfServeCapCents, DEFAULT_POLICY.interiorSelfServeCapCents),
    interiorSelfServeMinAccuracyPct: num(v.interiorSelfServeMinAccuracyPct, DEFAULT_POLICY.interiorSelfServeMinAccuracyPct),
    exteriorSelfServeCapCents: num(v.exteriorSelfServeCapCents, DEFAULT_POLICY.exteriorSelfServeCapCents),
    exteriorSelfServeMinAccuracyPct: num(v.exteriorSelfServeMinAccuracyPct, DEFAULT_POLICY.exteriorSelfServeMinAccuracyPct),
    minJobCents: num(v.minJobCents, DEFAULT_POLICY.minJobCents),
    remoteConfirmCapCents: num(v.remoteConfirmCapCents, DEFAULT_POLICY.remoteConfirmCapCents),
    remoteConfirmInteriorOnly: typeof v.remoteConfirmInteriorOnly === "boolean"
      ? v.remoteConfirmInteriorOnly
      : DEFAULT_POLICY.remoteConfirmInteriorOnly,
    exteriorUnderPct: Math.max(0, num(v.exteriorUnderPct, DEFAULT_POLICY.exteriorUnderPct)),
    paintHomeCapCents: num(v.paintHomeCapCents, DEFAULT_POLICY.paintHomeCapCents),
  };
}

export function bandsFromSettings(value: unknown): BandSettings {
  const v = (value ?? {}) as Record<string, unknown>;
  return {
    tightMin: num(v.tightMin, DEFAULT_BANDS.tightMin),
    tightPct: num(v.tightPct, DEFAULT_BANDS.tightPct),
    midMin: num(v.midMin, DEFAULT_BANDS.midMin),
    widePct: num(v.widePct, DEFAULT_BANDS.widePct),
    midPct: num(v.midPct, DEFAULT_BANDS.midPct),
    guideMaxSpreadPct: num(v.guideMaxSpreadPct, DEFAULT_BANDS.guideMaxSpreadPct),
  };
}

/** The ± percentage the customer's range uses for a given accuracy score. */
export function rangeBandPct(accuracyPct: number, bands: BandSettings = DEFAULT_BANDS): number {
  if (accuracyPct >= bands.tightMin) return bands.tightPct;
  if (accuracyPct >= bands.midMin) return bands.midPct;
  return bands.widePct;
}

/** The customer-facing range, rounded outward to whole tens of dollars —
 * a range that looks machine-precise invites false confidence. */
export function rangeFromTotal(totalCents: number, pct: number, underPct = 0): { loCents: number; hiCents: number } {
  // `underPct` (Tom, 25 Oct 2026) stretches the LOW end only — the exterior
  // 5% under; the top of the range is the band's alone.
  const lo = totalCents * (1 - (pct + underPct) / 100);
  const hi = totalCents * (1 + pct / 100);
  return {
    loCents: Math.floor(lo / 1000) * 1000,
    hiCents: Math.ceil(hi / 1000) * 1000,
  };
}

/** Pull a settings row's value out of the already-loaded settings list. */
export function settingValue(settings: Array<{ key: string; value: unknown }>, key: string): unknown {
  return settings.find((s) => s.key === key)?.value ?? null;
}

/** Service-area postcodes from the settings row; empty = not configured. */
export function serviceAreaFromSettings(value: unknown): string[] {
  const v = (value ?? {}) as { postcodes?: unknown };
  return Array.isArray(v.postcodes) ? v.postcodes.filter((p): p is string => typeof p === "string") : [];
}

/** GuardrailAnswers from a wizard state. A missing customer block (internal
 * mode previews) evaluates as a clean residential house. */
export function answersFromState(s: {
  jobType: "interior" | "exterior" | "both";
  details: { damageTier: number };
  /** R2: the exterior condition answer maps onto the damage tier, so
   * peeling + pre-1970 trips the SAME lead hard stop interior damage does. */
  exterior?: { condition: "good" | "weathered" | "peeling" | null } | null;
  customer: {
    postcode: string;
    propertyKind: "house" | "townhouse" | "unit_apartment" | "commercial";
    commercialKind?: CommercialKind | null;
    commercialSegment?: CommercialSegment | null;
    commercialGates?: Record<string, "yes" | "no"> | null;
    heritageListed: "yes" | "no" | "unsure";
    bodyCorporate: "yes" | "no" | "unsure";
    builtPre1970: "yes" | "no" | "unsure";
    asbestosSuspected: "yes" | "no" | "unsure";
  } | null;
  /** C12: the segment screens' answers; only `kind` matters to the door. */
  commercial?: { kind?: string | null } | null;
}, /** C12: the loaded `commercial_segments` rows; the mirror when absent. */ segments?: Segment[]): GuardrailAnswers {
  const exteriorTier = s.exterior?.condition === "peeling" ? 3
    : s.exterior?.condition === "weathered" ? 2
    : s.exterior?.condition === "good" ? 1 : null;
  return {
    jobType: s.jobType,
    propertyKind: s.customer?.propertyKind ?? "house",
    commercialKind: s.customer?.commercialKind ?? null,
    commercialSegment: s.customer?.commercialSegment ?? null,
    commercialGates: s.customer?.commercialGates ?? {},
    // C12: the door is decided ONCE, here, from the row — the ladder below
    // reads the answer and never consults the table itself.
    commercialRoute: s.customer?.propertyKind === "commercial" && s.customer.commercialSegment
      ? routeCommercial(s.customer.commercialSegment, { segments, kind: s.commercial?.kind ?? null, jobType: s.jobType }).route
      : null,
    heritageListed: s.customer?.heritageListed ?? "no",
    bodyCorporate: s.customer?.bodyCorporate ?? "no",
    builtPre1970: s.customer?.builtPre1970 ?? "no",
    asbestosSuspected: s.customer?.asbestosSuspected ?? "no",
    damageTier: s.jobType === "exterior" && exteriorTier != null
      ? exteriorTier
      : Math.max(s.details.damageTier, exteriorTier ?? 0),
    // null = postcode was never collected (internal previews have no customer
    // block) - the service-area check does not apply. "" = a customer left it
    // blank, which the check treats as outside.
    postcode: s.customer ? s.customer.postcode : null,
  };
}

/** Tom, 8 Sep 2026: the three sorts of commercial job the wizard asks about. */
export type CommercialKind = "small_interior" | "large_interior" | "strata";

export type GuardrailAnswers = {
  jobType: "interior" | "exterior" | "both";
  propertyKind: "house" | "townhouse" | "unit_apartment" | "commercial";
  /** Only meaningful when propertyKind is commercial; null = never asked
   * (an older session, the assistant) — treated as "a person looks". */
  commercialKind?: CommercialKind | null;
  /** Phase 7: the segment, and the routing gates. */
  commercialSegment?: CommercialSegment | null;
  /** Phase 7a's gate answers — kept on old drafts, no longer a wall (C12). */
  commercialGates?: Record<string, "yes" | "no"> | null;
  /** C12: which door the segment row opened — "range" prices (a person
   * confirms), "brief" hands off. Null when the segment is unknown. */
  commercialRoute?: "range" | "brief" | null;
  heritageListed: "yes" | "no" | "unsure";
  bodyCorporate: "yes" | "no" | "unsure";
  builtPre1970: "yes" | "no" | "unsure";
  asbestosSuspected: "yes" | "no" | "unsure";
  damageTier: number;
  /** null = not collected (internal mode) - the area check is skipped. */
  postcode: string | null;
};

/** The customer-facing wording for each blocking outcome - shared by submit
 * and the edit route so an outcome reads the same wherever it is decided. */
export const GUARDRAIL_MESSAGES: Record<string, string> = {
  hard_stop: "Homes of this age and condition need a lead-safe or asbestos assessment before any painting is priced. We'll be in touch to arrange it — there's no obligation.",
  handoff: "This one needs a person rather than a calculator — we'll look at what you've sent and come back to you within one business day.",
  outside_area: "It looks like you're outside the area we currently service — we've kept your details and will let you know if that changes.",
  below_floor: "Smaller jobs are priced from our minimum call-out — we'll confirm the price with you directly.",
};

export type GuardrailOutcome =
  | "reveal"
  | "hard_stop"
  | "outside_area"
  | "handoff"
  | "below_floor";

export type GuardrailDecision = {
  outcome: GuardrailOutcome;
  /** Machine-readable reasons, most severe first — the lead row records them
   * and the adversarial script asserts on them. */
  reasons: string[];
  walkthroughRequired: boolean;
  canAccept: boolean;
};

export function evaluateGuardrails(
  a: GuardrailAnswers,
  totalCents: number | null,
  accuracyPct: number,
  requiresSiteCheck: boolean,
  policy: WizardPolicySettings = DEFAULT_POLICY,
  serviceAreaPostcodes: string[] = [],
  /** True when the submitter is a signed-in TRADE account (office-granted).
   * The commercial / body-corp / heritage handoff exists to stop ANONYMOUS
   * visitors self-serving jobs a human must scope — a vetted trade customer
   * building commercial estimates is the customer that tier was never meant
   * for (Tom, 28 Aug: the commercial portal handed its own user off). Those
   * three become soft flags on the visit tier instead. The asbestos and
   * lead-paint rules are SAFETY rules and never relax for anyone. */
  tradeActor = false,
  /** Tom, 29 Nov 2026: the address is outside the OPERATING AREA — the visit
   * zones list says `out_of_area` (lib/visits/operatingArea.ts). The caller
   * resolves it; this engine only applies it, in the same place and with the
   * same answer as the postcode list. */
  outOfOperatingArea = false,
): GuardrailDecision {
  const reasons: string[] = [];

  // ---- 1. hard stops: never price, never negotiate --------------------------
  if (a.asbestosSuspected === "yes") reasons.push("asbestos_suspected");
  if (a.builtPre1970 === "yes" && a.damageTier >= 2) reasons.push("lead_paint_disturbance");
  if (reasons.length) {
    return { outcome: "hard_stop", reasons, walkthroughRequired: true, canAccept: false };
  }

  // ---- 2. service area ------------------------------------------------------
  // An empty list means the area check is not configured yet — allow, so the
  // internal proving window is never blocked by an unconfigured setting. A
  // null postcode means it was never collected (internal mode) — the check
  // does not apply; only a customer-entered postcode is judged.
  if (outOfOperatingArea) {
    return { outcome: "outside_area", reasons: ["outside_service_area"], walkthroughRequired: true, canAccept: false };
  }
  if (a.postcode !== null) {
    const pc = a.postcode.trim();
    if (serviceAreaPostcodes.length > 0 && (!pc || !serviceAreaPostcodes.includes(pc))) {
      return { outcome: "outside_area", reasons: ["outside_service_area"], walkthroughRequired: true, canAccept: false };
    }
  }

  // ---- 3. human handoffs ----------------------------------------------------
  // Tom, 8 Sep 2026: commercial is not one thing. A few rooms or offices is
  // priced by the wizard like any interior (a person still signs it off —
  // the visit tier); a large space or a strata / body-corporate building
  // is seen first. No answer (older session, the assistant) = a person.
  if (a.propertyKind === "commercial") {
    /**
     * Phase 7 (commercial pricing strategy §"The routing gate"): when the
     * segment question has been answered, the GATES decide — any single one
     * sends the job to an appointment, with no scoring and no override.
     *
     * The older `commercialKind` answer (Tom, 8 Sep) is kept as the fallback
     * for every session that predates the segment question, and for the
     * assistant, which does not ask it. Two routes to the same decision is one
     * too many, so the gates win wherever they exist.
     */
    if (a.commercialSegment != null) {
      /**
       * C12: the SEGMENT ROW decides (addendum §4). `commercialRoute` was
       * resolved by answersFromState from the table; when a caller built the
       * answers by hand it is resolved here from the mirror. The gates are no
       * longer consulted — height and equipment are sized in the tree, hours
       * is a loading, induction and committees live on the brief.
       */
      const route = a.commercialRoute ?? routeCommercial(a.commercialSegment, { jobType: a.jobType }).route;
      if (route === "range") reasons.push("commercial_range");
      else reasons.push("commercial_brief");
    } else if (a.commercialKind === "small_interior") reasons.push("commercial_small");
    else if (a.commercialKind === "large_interior") reasons.push("commercial_large");
    else if (a.commercialKind === "strata") reasons.push("commercial_strata");
    else reasons.push("commercial_property");
  }
  if (a.heritageListed !== "no") reasons.push(a.heritageListed === "yes" ? "heritage_listed" : "heritage_unsure");
  if (a.bodyCorporate === "yes") reasons.push("body_corporate");
  if (a.asbestosSuspected === "unsure") reasons.push("asbestos_unsure");
  // Tom, 7 Sep (late): the wizard no longer asks the build year (the office
  // looks it up), so "unsure" is the normal answer and never hands off. A
  // definite "yes" (staff, the assistant) keeps the lead-paint hard stop above.
  // "heritage_unsure" alone is not worth losing the lead over when everything
  // else is clean — only definite answers hand off on their own. For a trade
  // actor, commercial/body-corp/heritage are soft too (see the parameter
  // note). Tom, 7 Sep 2026: "Not sure" about asbestos is a flag for the visit
  // (never an online accept), not a dead end — now that nothing is
  // pre-selected, honest people pick it, and a person on site settles it.
  // asbestos YES and lead_paint_possible stay hard for everyone.
  //
  // Audit 9.5: the SAME site asked two ways produced two different outcomes.
  // The kind question pushes `commercial_strata` (:277); the segment question
  // pushes `commercial_gate_strata` (:272, from ALWAYS_APPOINTMENT in
  // commercial.ts). Only the first was soft for a trade actor, so a trade
  // customer who answered the segment question got a hard hand-off and one who
  // answered the kind question did not. The gate names join the set.
  //
  // Only the two SEGMENT-driven gates join it — healthcare and strata are
  // "what sort of site is this", the same class of answer as the kind question.
  // The other four (height, equipment, hours, stages) come from the customer's
  // own answers about physical conditions, and those need a person whoever is
  // asking: a boom lift costs the same on a trade account.
  const softForActor = new Set(
    tradeActor
      ? ["heritage_unsure", "asbestos_unsure", "heritage_listed", "commercial_property", "commercial_small", "commercial_large", "commercial_strata", "commercial_gate_strata", "commercial_gate_healthcare", "commercial_range", "commercial_brief", "body_corporate"]
      : ["heritage_unsure", "asbestos_unsure", "commercial_small", "commercial_range"],
  );
  const hardReasons = reasons.filter((r) => !softForActor.has(r));
  if (hardReasons.length) {
    return { outcome: "handoff", reasons, walkthroughRequired: true, canAccept: false };
  }

  // ---- 4. minimum job -------------------------------------------------------
  // A zero total is NOT a small job - it means nothing could be measured
  // (e.g. an exterior whose photos couldn't be read). That needs a person,
  // never the minimum-call-out message.
  if (totalCents != null && totalCents <= 0) {
    return { outcome: "handoff", reasons: ["nothing_priced"], walkthroughRequired: true, canAccept: false };
  }
  if (totalCents != null && totalCents < policy.minJobCents) {
    return { outcome: "below_floor", reasons: ["below_minimum"], walkthroughRequired: false, canAccept: false };
  }

  // ---- 5. reveal, inside the v2 sign-off ladder -----------------------------
  // Self-serve = interior <= cap at >= 90%, OR straightforward exterior
  // <= cap at >= 85% (straightforwardness itself rides requiresSiteCheck:
  // double storey, peeling, rot, custom surfaces and flags all set it).
  // A mixed interior+exterior job is always the visit tier. Never a blocked
  // state — the visit tier is an offer with the calendar right there.
  // A COPY, not an alias. Everything below pushes onto softReasons, and `reasons`
  // is still read afterwards (:346) — sharing the array makes "what the customer
  // told us" and "what the ladder added" the same list, so a later read cannot
  // tell them apart. Nothing today depends on the difference; this stops the
  // next thing that does from being wrong quietly.
  const softReasons = [...reasons]; // e.g. heritage_unsure — noted for staff, not blocking
  let walkthrough = requiresSiteCheck;
  // An unsure asbestos answer is settled by a person on site, never online.
  if (reasons.includes("asbestos_unsure")) walkthrough = true;
  if (requiresSiteCheck) softReasons.push("site_check_required");
  /**
   * ⚑11 (Tom, 9 Sep): "Trade self-acceptance: never in v1."
   *
   * Not only for a trade job that would otherwise have handed off — for EVERY
   * trade job. The relaxation above already put commercial, body-corporate and
   * heritage work on the visit tier; a plain trade interior under the cap
   * could still accept its own price online, which is the exposure the ruling
   * closes. Volume is exactly what makes a trade account worth having and
   * exactly what makes an unchecked price expensive: the same wrong assumption
   * goes out forty times.
   *
   * The price still SHOWS as a range — nothing here hides a number. A person
   * signs it off before acceptance, which is §7's own rule: "a person confirms
   * every trade price before work starts (v1)."
   */
  if (tradeActor) {
    walkthrough = true;
    softReasons.push("trade_signoff");
  }
  // A small commercial job is priced online but a person confirms it on
  // site before anything is booked (Tom, 8 Sep) — the visit tier.
  if (reasons.includes("commercial_small")) walkthrough = true;
  // C12 (§4.15): commercial NEVER reaches fix-online. A range segment shows
  // a guide range and a person confirms it — `walkthroughRequired` is what
  // `mayFixOnline` reads, so this one line is the rule.
  if (reasons.includes("commercial_range") || reasons.includes("commercial_brief")) walkthrough = true;
  const isExteriorish = a.jobType !== "interior";
  if (a.jobType === "both") {
    walkthrough = true; softReasons.push("mixed_scope");
  }
  // Tom, 21 Aug: "remove accept estimate from the bottom of the exterior
  // wizard for now — all exterior jobs will require a job sign-off by the
  // estimator." So ANY exterior work takes the visit tier, whatever the
  // size or the accuracy score. The caps below still run: they only ever
  // add reasons, never remove them.
  if (isExteriorish) {
    walkthrough = true; softReasons.push("exterior_signoff");
  }
  const cap = isExteriorish ? policy.exteriorSelfServeCapCents : policy.interiorSelfServeCapCents;
  const minAcc = isExteriorish ? policy.exteriorSelfServeMinAccuracyPct : policy.interiorSelfServeMinAccuracyPct;
  if (totalCents != null && totalCents > cap) {
    walkthrough = true; softReasons.push("over_self_serve_cap");
  }
  if (accuracyPct < minAcc) {
    walkthrough = true; softReasons.push("accuracy_below_bar");
  }

  return {
    outcome: "reveal",
    reasons: softReasons,
    walkthroughRequired: walkthrough,
    canAccept: !walkthrough,
  };
}

/**
 * Tom, 7 Sep 2026: a blocking outcome says WHY in plain words. "This one
 * deserves a person" with no reason read as a broken wizard the first time
 * a floorplan run landed on it; the reason is always one of these.
 */
const WHY: Record<string, string> = {
  commercial_property: "Commercial properties are priced by a person — the scope and access are different from a home.",
  commercial_large: "A larger commercial space is priced on site — the scope, access and working hours are different from a home, so a person comes and sees it.",
  commercial_strata: "Strata and body-corporate work is priced on site — common areas, access and the owners corporation's requirements are confirmed by a person first.",
  heritage_listed: "A heritage listing changes what paints and methods are allowed, so a person confirms the details.",
  body_corporate: "Body-corporate work needs the owners corporation's requirements confirmed first.",
  lead_paint_possible: "A home that may be pre-1970 and in real need of repair is checked for lead paint before anything is priced.",
  asbestos_suspected: "Where asbestos sheeting is possible, an assessment comes before any painting is priced.",
  lead_paint_disturbance: "Paint of this age and condition is checked for lead before anything is priced.",
  nothing_priced: "We couldn't read any rooms from what was uploaded, so there was nothing to price yet — the quick questions (three taps) work every time.",
  outside_service_area: "The address is outside the area we currently cover.",
  below_minimum: "The job is smaller than our minimum call-out, so we confirm the price directly.",
  trade_signoff: "Trade pricing is signed off by one of our estimators before work starts — you'll see the range now and the fixed price from us shortly.",
  /**
   * Phase 7 — the routing gates. The brief is explicit that a gate must SAY
   * WHY: "we'll need to see it" with no reason reads as a brush-off, and a
   * facilities manager who knows exactly why we're coming will trust us more
   * for saying it. So every gate has its own line, in the customer's terms
   * rather than the estimator's.
   */
  commercial_gate_healthcare: "Hospitals, aged care and medical rooms are priced on site — infection control, clearances and approvals shape the job more than the paint does.",
  commercial_gate_strata: "Strata and common property is priced on site — the owners corporation's requirements and the common areas are confirmed by a person first.",
  commercial_gate_height: "Some of this work is above safe ladder height, which changes both the method and the cost — so we look at it rather than guess.",
  commercial_gate_equipment: "This one needs a lift, scaffold or boom. Hire is a real cost we quote rather than estimate, so a person sizes it up first.",
  commercial_gate_hours: "Work outside normal hours is negotiated rather than calculated, so we talk it through before putting a number on it.",
  commercial_gate_stages: "Coming back in stages carries setup cost a calculator can't see, so we plan it with you first.",
  commercial_gate_compliance: "Site inductions, permits and paperwork take real time before a brush is lifted — a person confirms what's needed.",
  commercial_gate_occupied: "Painting around people in use needs protection, staging and supervision that a home repaint doesn't, so we see it first.",
  commercial_gate_committee: "Where a committee or building owner approves the work, we're quoting a process rather than a person — so we do it properly, in person.",
  commercial_gates_unanswered: "We still need a few answers about the site before we can price it — one of our estimators will pick it up with you.",
  commercial_range: "A commercial job is priced online as a guide range, and a person confirms it before anything is fixed.",
  commercial_brief: "This kind of place is priced on site — a short brief gets us ready, then you pick a time for a visit.",
};

export function guardrailWhy(reasons: string[]): string | null {
  for (const r of reasons) if (WHY[r]) return WHY[r];
  return null;
}


// ---------------------------------------------------------------------------
// ⚑7 — remote confirmation
// ---------------------------------------------------------------------------

export type RemoteConfirmVerdict = {
  /** True when an estimator may fix this price without going to look at it. */
  eligible: boolean;
  /** Why not, in the estimator's own words. "" when eligible. */
  reason: string;
};

/**
 * May this job be confirmed from the desk?
 *
 * Plan §5: "Start it on interiors under a cap you're comfortable with,
 * measure fifty, then widen." So the door is narrow on purpose, and the two
 * things that close it are the two the plan names — an exterior anywhere in
 * the job, and a total over the cap.
 *
 * A job that fails is NOT dropped: the desk check still happens, and the
 * estimator's recommendation becomes a visit. That distinction is the whole
 * point of the mechanism — somebody still looks at every job, they just do
 * not always drive to it.
 */
export function remoteConfirmVerdict(
  totalCents: number,
  hasExterior: boolean,
  policy: WizardPolicySettings = DEFAULT_POLICY,
): RemoteConfirmVerdict {
  if (policy.remoteConfirmInteriorOnly && hasExterior) {
    return { eligible: false, reason: "it has exterior work — v1 confirms interiors only" };
  }
  if (totalCents > policy.remoteConfirmCapCents) {
    const cap = Math.round(policy.remoteConfirmCapCents / 100).toLocaleString("en-AU");
    return { eligible: false, reason: `it is over the $${cap} remote-confirmation cap` };
  }
  return { eligible: true, reason: "" };
}

/** Has an Exterior block — the test every exterior-only rule reads, so none spells it differently. */
export function hasExteriorBlock(blocks: unknown[]): boolean {
  return blocks.some((b) => (b as { kind?: unknown; type?: unknown }).kind === "area" && (b as { type?: unknown }).type === "Exterior");
}

/** The extra reach under the price for these blocks: the policy's exterior under-percentage when an Exterior area is among them, else 0. */
export function underPctFor(blocks: unknown[], policy: Pick<WizardPolicySettings, "exteriorUnderPct"> = DEFAULT_POLICY): number {
  return hasExteriorBlock(blocks) ? policy.exteriorUnderPct : 0;
}

import {
  DEFAULT_SURFACES, defaultExterior, defaultWizardState,
  type WizardState, type WizardSurfaceKey,
} from "./state";
import { exteriorV2On } from "./ui-flags";

/**
 * The QUICK LOOK — estimator journey v2 §3, phase 2 of the build sequence.
 *
 * The plan's first target: *"under a minute, under ten taps from landing to a
 * number. Today it's 25-30 answers."* This module is the eight answers that
 * replace them, and the mapping from those eight onto the full wizard state
 * the engine has always priced.
 *
 * The rule that shapes everything here: **the customer answers what they can
 * see, and we derive the rest.** They know how many bedrooms they have and
 * whether the place looks tired. They do not know how many coats a trim needs,
 * what a bonding primer is, or what their ceiling height is to the nearest
 * 300 mm. So the quick look asks the first kind of question and NEVER the
 * second — everything else is an honest default, shown back to them on the
 * reveal screen as an assumption they can tap and change.
 *
 * Nothing in here computes money. It produces answers; `lib/pricing` prices
 * them, exactly as it does for a job that came from a floorplan.
 */

/** The eight answers. Every one of them is a tap. */
export type QuickLook = {
  /** Screen 1 — with the address. */
  jobType: "interior" | "exterior" | "both";
  /** Screen 2 — the place. */
  propertyKind: "house" | "townhouse" | "unit_apartment" | "commercial";
  bedrooms: number;
  storeys: "single" | "double";
  /** Screen 3 — the job. */
  scope: ScopePreset;
  /** DERIVED from `changing` + `bold` + `undecided` (C9, `colourFromChanges`); kept because everything downstream reads it. */
  colour: ColourIntent;
  /** C9 (v2.3): "What's changing colour?" — tick what is getting a new colour. */
  changing: { walls: boolean; ceilings: boolean; trims: boolean; windows: boolean };
  /** Tom, 14 Sep (evening): the surfaces the customer ticked as NOT being painted, after the preset. */
  excluded: InteriorExcludable[];
  /** Tom, 8 Dec 2026: set once the job choice has started the surfaces unticked (see applyJobChoice). */
  surfacesPicked?: boolean;
  /** "Any of them going much lighter, or a bold colour?" */
  bold: boolean;
  /** Tom, 15 Sep: "Which ones?" — the changing groups the bold answer is about. */
  boldGroups: ChangingKey[];
  /** "Still choosing colours?" — priced as new colours; they decide later. */
  undecided: boolean;
  /** Screen 4 — condition. */
  condition: ConditionBand;
  occupied: "yes" | "no";
  /** 14 Sep: "Some rooms" — which starter rooms, by name. Null = all of them. */
  rooms: string[] | null;
};

export type ScopePreset = "whole" | "some_rooms" | "walls_ceilings" | "trims_doors";
export type ColourIntent = "same" | "new" | "bold";
export type ConditionBand = "good" | "wear" | "needs_work";

/**
 * The defaults a customer never has to touch.
 *
 * Three bedrooms, single storey, whole interior, new colours, some wear is
 * the median Australian repaint — so someone who taps nothing but "Continue"
 * four times still gets a defensible number. That is what "nine taps on
 * defaults" in §3 means: the taps are for people who differ from the median,
 * not a toll everyone pays.
 */
export const DEFAULT_QUICK_LOOK: QuickLook = {
  jobType: "interior",
  propertyKind: "house",
  bedrooms: 3,
  storeys: "single",
  scope: "whole",
  colour: "new",
  // Tom, 14 Sep: everything ticked to start — the customer unticks what is
  // staying the same colour, rather than ticking what is changing.
  changing: { walls: true, ceilings: true, trims: true, windows: true },
  excluded: [],
  bold: false,
  boldGroups: [],
  undecided: false,
  condition: "wear",
  occupied: "no",
  rooms: null,
};

export type Choice<T> = { value: T; label: string; hint?: string };

export const JOB_TYPES: Choice<QuickLook["jobType"]>[] = [
  { value: "interior", label: "Inside" },
  { value: "exterior", label: "Outside" },
  { value: "both", label: "Both" },
];

export const PROPERTY_KINDS: Choice<QuickLook["propertyKind"]>[] = [
  { value: "house", label: "House" },
  { value: "townhouse", label: "Townhouse" },
  { value: "unit_apartment", label: "Unit or apartment" },
  { value: "commercial", label: "Commercial", hint: "Office, shop, strata, industrial" },
];

export const STOREYS: Choice<QuickLook["storeys"]>[] = [
  { value: "single", label: "Single storey" },
  { value: "double", label: "Two storeys", hint: "Adds the stairwell and upper hall" },
];

export const SCOPE_PRESETS: Choice<ScopePreset>[] = [
  { value: "whole", label: "The whole interior", hint: "Walls, ceilings, skirtings, doors, frames and window frames — the usual full repaint" },
  { value: "some_rooms", label: "Some rooms", hint: "You'll pick which ones next" },
  { value: "walls_ceilings", label: "Walls and ceilings only" },
  { value: "trims_doors", label: "Doors, windows and trims", hint: "Doors, window frames, architraves and skirtings" },
];

/** C9 — the three tiles. The engine derives a colour intent per group from them. */
export const CHANGING_GROUPS: Choice<"walls" | "ceilings" | "trims" | "windows">[] = [
  { value: "walls", label: "Walls" },
  { value: "ceilings", label: "Ceilings" },
  { value: "trims", label: "Doors and trims" },
  { value: "windows", label: "Window frames" },
];

/**
 * The job-wide intent the rest of the wizard still reads (`condition.tier`,
 * the restatement, the assume list), derived from the tiles: anything
 * changing or undecided is "new"; bold only counts when something IS changing.
 */
export function colourFromChanges(q: Pick<QuickLook, "changing" | "bold" | "undecided">): ColourIntent {
  const anyChanging = q.undecided || q.changing.walls || q.changing.ceilings || q.changing.trims || q.changing.windows;
  if (!anyChanging) return "same";
  return q.bold ? "bold" : "new";
}

/**
 * Tom, 14 Sep: the job preset decides WHICH colour tiles exist. "Walls and
 * ceilings only" has no trims to change colour; "Doors, skirtings and trims
 * only" has no walls or ceilings. Picking a preset ticks every tile it
 * shows (`changingForScope`) and unticks the ones it hides.
 */
export const CHANGING_KEYS = ["walls", "ceilings", "trims", "windows"] as const;
export type ChangingKey = (typeof CHANGING_KEYS)[number];
/** The inside surfaces a customer can tick as NOT being painted (the zod enum in state.ts is the same list). */
export type InteriorExcludable = "walls" | "ceilings" | "cornices" | "doors" | "architraves" | "skirting" | "windows";
/** Tom, 14 Sep (evening): the surfaces a preset paints, minus what the customer excluded. */
export function paintedSurfaces(scope: ScopePreset, excluded: readonly string[] = []): WizardSurfaceKey[] {
  // Tom, 8 Dec 2026: the cornices go with the ceilings. They have no chip of their own, so an excluded ceiling used to
  // leave "cornices" behind — and a customer who unticked everything arrived as a cornices-only job.
  const out = excluded.includes("ceilings") ? [...excluded, "cornices"] : excluded;
  return SCOPE_SURFACES[scope].filter((k) => !out.includes(k));
}
/** The "anything NOT being painted?" options a preset offers (items 3, 7): none for walls-and-ceilings. */
export function exclusionOptions(scope: ScopePreset): Choice<InteriorExcludable>[] {
  if (scope === "walls_ceilings") return [];
  const all: Choice<InteriorExcludable>[] = [
    { value: "windows", label: "Window frames" }, { value: "doors", label: "Doors" }, { value: "skirting", label: "Skirting boards" },
    { value: "walls", label: "Walls" }, { value: "ceilings", label: "Ceilings" }, { value: "architraves", label: "Architraves" },
  ];
  return scope === "trims_doors" ? all.filter((o) => ["windows", "doors", "architraves", "skirting"].includes(o.value)) : all;
}
export function toggleExcluded(current: readonly InteriorExcludable[], key: InteriorExcludable): InteriorExcludable[] {
  return current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
}
/** A colour tile shows only while its surfaces are still being painted (item 6). */
export function visibleChanging(scope: ScopePreset, excluded: readonly string[] = []): ChangingKey[] {
  const on = new Set(paintedSurfaces(scope, excluded));
  const out: ChangingKey[] = [];
  if (on.has("walls")) out.push("walls");
  if (on.has("ceilings")) out.push("ceilings");
  if (on.has("doors") || on.has("architraves") || on.has("skirting")) out.push("trims");
  if (on.has("windows")) out.push("windows");
  return out;
}
export function changingForScope(scope: ScopePreset, excluded: readonly string[] = []): QuickLook["changing"] {
  const on = new Set<ChangingKey>(visibleChanging(scope, excluded));
  return { walls: on.has("walls"), ceilings: on.has("ceilings"), trims: on.has("trims"), windows: on.has("windows") };
}

export function toggleChanging(q: Pick<QuickLook, "changing">, key: ChangingKey): QuickLook["changing"] {
  return { ...q.changing, [key]: !q.changing[key] };
}

/** Tom, 15 Sep: the bold groups that are still being painted AND changing colour — an unticked group drops out. */
export function boldGroupsOf(q: Pick<QuickLook, "bold" | "boldGroups" | "changing" | "scope" | "excluded">): ChangingKey[] {
  if (!q.bold) return [];
  const visible = visibleChanging(q.scope, q.excluded ?? []);
  return (q.boldGroups ?? []).filter((k) => q.changing[k] && visible.includes(k));
}

/** The per-surface keys a bold group stands for — what the editor's dark-to-light card ticks. */
const BOLD_GROUP_SURFACES: Record<ChangingKey, WizardSurfaceKey[]> = {
  walls: ["walls"], ceilings: ["ceilings"], trims: ["doors", "architraves", "skirting"], windows: ["windows"],
};
export function boldSurfaceKeys(q: Parameters<typeof boldGroupsOf>[0]): WizardSurfaceKey[] {
  return boldGroupsOf(q).flatMap((k) => BOLD_GROUP_SURFACES[k]);
}

/**
 * Tom, 25 Oct 2026 (item 2): the surfaces the drawn room paints DEEP BLUE —
 * the ones ticked as going much lighter or bold, as the room picture names
 * them (its cornices ride with the ceilings, as they do for painting).
 */
export function boldPictureSurfaces(q: Parameters<typeof boldGroupsOf>[0]): string[] {
  const keys = boldSurfaceKeys(q) as string[];
  return keys.includes("ceilings") ? [...keys, "cornices"] : keys;
}

export const COLOUR_INTENTS: Choice<ColourIntent>[] = [
  { value: "same", label: "The same colours again", hint: "Colour-matched, a freshen up. Typically 1 coat" },
  { value: "new", label: "New colours", hint: "(Typically 2 coats.) Also tick this if it's a colour match that hasn't been painted in a long time, or you think it needs 2 coats" },
  { value: "bold", label: "Going much lighter, or a bold colour", hint: "An undercoat first, then two coats" },
];

export const CONDITION_BANDS: Choice<ConditionBand>[] = [
  { value: "good", label: "Good — just tired", hint: "Sound surfaces, a light sand and it's ready" },
  { value: "wear", label: "Some wear", hint: "Scuffs, marks, the odd hairline crack or nail hole" },
  { value: "needs_work", label: "Needs work", hint: "Flaking, cracked plaster, water marks, damage" },
];

export const OCCUPIED: Choice<QuickLook["occupied"]>[] = [
  { value: "no", label: "No, it'll be empty" },
  { value: "yes", label: "Yes, we'll be there", hint: "We work room by room and pack down each day" },
];

/** The surfaces each preset ticks. */
const SCOPE_SURFACES: Record<ScopePreset, WizardSurfaceKey[]> = {
  // Tom, 14 Sep (evening, item 1): the whole interior includes the window frames.
  whole: [...DEFAULT_SURFACES, "windows"],
  // "Some rooms" narrows the ROOMS, not the surfaces — which rooms is the
  // first thing the tighten stage asks. Ticking fewer surfaces here would
  // quietly answer a different question than the one they were asked.
  some_rooms: [...DEFAULT_SURFACES, "windows"],
  walls_ceilings: ["walls", "ceilings", "cornices"],
  // Tom, 14 Sep (evening, item 2): window frames ride with the doors and trims.
  trims_doors: ["doors", "architraves", "skirting", "windows"],
};

/**
 * Condition band → the engine's damage tier.
 *
 * The engine has four tiers (0 none · 1 minor · 2 a few areas of concern · 3
 * desperate); the customer is offered three, because a homeowner cannot tell
 * 2 from 3 by eye and asking them to is how you get a wrong answer confidently
 * given.
 *
 * "Needs work" maps to 2, NOT 3 — **Tom's decision, 10 Sep**, taking the
 * recommendation. At quick-look resolution "flaking, cracked plaster, water
 * marks" is a job with real preparation in it, not a restoration, and the guide
 * range must not overstate. Tier 3 stays reachable where it is actually earned:
 * the per-room spots in the tighten stage, where the customer points at the
 * damage and a photo settles it. Settled — not an open question.
 */
const CONDITION_DAMAGE_TIER: Record<ConditionBand, number> = {
  good: 0,
  wear: 1,
  needs_work: 2,
};

/** Colour intent → the stored `condition.tier` (whose name predates it). */
const COLOUR_TIER: Record<ColourIntent, WizardState["condition"]["tier"]> = {
  same: "fresh",
  new: "change",
  bold: "dark_to_light",
};

/**
 * The quick look, as a state the engine can price.
 *
 * `base` is the state already in flight — a resumed draft, a member's prefill,
 * a saved spec — so this REPLACES only what the quick look asked and leaves
 * everything else exactly as it was. Overwriting the whole object here would
 * throw away a typed address or a prefilled email, which is the bug every
 * previous seed-shaped function in this codebase has had at least once.
 */
export function quickLookToState(q: QuickLook, base?: WizardState): WizardState {
  const s = base ?? defaultWizardState();
  const interior = q.jobType !== "exterior";

  return {
    ...s,
    jobType: q.jobType,
    // The answers as tapped, so autosave and resume can put them back — the
    // derived state below cannot be read backwards into eight chips.
    quickLook: q,
    // The no-plan path: the starter list builds the room tree from these.
    // C8b: an EXTERIOR session never writes them — bedrooms are not asked on
    // that path and nothing may read them there; the exterior seeds sides,
    // not rooms (`entryPatch` has always cleared them on this branch).
    // Tom, 14 Sep: a floorplan uploaded ON the quick look (the place screen)
    // is the plan path — the rooms come off the plan, not the starter list.
    noPlan: interior && (s.planRunIds?.length ?? 0) === 0 && !(s.listingUrl ?? "").trim(),
    basics: interior ? {
      bedrooms: Math.max(1, Math.min(8, Math.round(q.bedrooms))),
      storeys: q.storeys,
      // Not asked. "Unsure" is the honest answer and it is what the starter
      // list already treats as "size it from the room types".
      sizeBand: "unsure",
      // Not asked, and deliberately FALSE: living + separate kitchen is the
      // smaller of the two layouts, and the starter list's own rule is that
      // under-scoping is a conversation in the editor while over-scoping is a
      // wrong quote. The tighten stage's room list is where this gets fixed,
      // with the room in front of them.
      openPlanKitchenLiving: false,
    } : null,
    customer: {
      ...(s.customer ?? {
        email: "", suburb: "", postcode: "",
        commercialGates: {},
        heritageListed: "unsure" as const,
        bodyCorporate: "unsure" as const,
        builtPre1970: "unsure" as const,
        asbestosSuspected: "unsure" as const,
        propertyKind: q.propertyKind,
      }),
      propertyKind: q.propertyKind,
      /**
       * The four questions the quick look does NOT ask, left at "unsure".
       *
       * This is safe by design, not by luck: the policy ladder treats
       * `asbestos_unsure` and `heritage_unsure` as SOFT (Tom, 7 Sep — "not
       * sure about asbestos is a flag for the visit, never an online accept,
       * not a dead end"), and it no longer asks the build year at all because
       * the office looks it up. So the range still shows, the job still
       * flags, and nobody self-accepts on an unanswered hazard question.
       *
       * A definite "yes" — from staff, the assistant, or the detailed pages —
       * still hard-stops exactly as it always did. We are declining to guess,
       * not declining to check.
       */
      heritageListed: s.customer?.heritageListed ?? "unsure",
      bodyCorporate: s.customer?.bodyCorporate ?? "unsure",
      builtPre1970: s.customer?.builtPre1970 ?? "unsure",
      asbestosSuspected: s.customer?.asbestosSuspected ?? "unsure",
    },
    /**
     * A job with an outside to it needs an `exterior` block or the sides never
     * get built from answers — the same thing `entryPatch` did for the old
     * "answer a few questions" route. `noPhotos` is what says "size it from
     * what they told us" rather than from an elevation read.
     *
     * ⚑ It does NOT name the sides. Which sides are being painted is the
     * exterior question set's job, and a job that never answered it prices all
     * four — the fault behind "I asked for front, left and back and it gave me
     * the right side too". A `both` job therefore still has to walk the
     * exterior pages; the quick look only settles the inside.
     */
    exterior: q.jobType === "interior"
      ? s.exterior
      : { ...(s.exterior ?? defaultExterior()), noPhotos: true },
    // Nothing left ticked is not a job (the surfaces screen stops there since 8 Dec 2026); a draft saved before that
    // with everything unticked keeps its last valid surfaces rather than failing the submit on an empty list.
    surfaces: interior ? (paintedSurfaces(q.scope, q.excluded ?? []).length > 0 ? paintedSurfaces(q.scope, q.excluded ?? []) : s.surfaces) : s.surfaces,
    condition: {
      ...s.condition,
      tier: COLOUR_TIER[colourFromChanges(q)],
      // Tom, 15 Sep: the bold answer names its groups ("Which ones?"), and
      // those seed the per-surface dark-to-light list the editor's card
      // shows — it used to be empty here while every changing group priced
      // bold, so the walls were assumed and nothing asked.
      darkToLightSurfaces: q.bold ? boldSurfaceKeys(q) : [],
      ...(q.bold && boldGroupsOf(q).includes("ceilings") ? { darkToLightCeilings: "all" as const } : {}),
      // C9 — the per-group answers the derivation reads (systems-view.ts
      // `groupIntents`). `colourAnswered` is what switches them on.
      colourAnswered: true,
      changingGroups: { ...q.changing },
      boldColour: q.bold,
      boldGroups: { walls: false, ceilings: false, trims: false, windows: false, ...Object.fromEntries(boldGroupsOf(q).map((k) => [k, true])) },
      coloursUndecided: q.undecided,
      ceilingsChangingColour: q.changing.ceilings || q.undecided,
    },
    details: {
      ...s.details,
      damageTier: CONDITION_DAMAGE_TIER[q.condition],
      occupied: q.occupied,
      /**
       * Door style, window style and ceiling height stay "unsure".
       *
       * These are the three questions §2 complains about most: a customer
       * cannot answer them reliably, and each one asked badly costs a tap and
       * buys a wrong number. "Unsure" is a real value the engine already
       * handles — it prices the honest middle and flags the assumption — and
       * all three are on the assume list under the range, one tap away for
       * anyone who does know.
       */
      doorStyle: s.details.doorStyle,
      windowStyle: s.details.windowStyle,
      ceilingHeight: s.details.ceilingHeight,
    },
  };
}

/**
 * The restatement under the range: *"Based on a 3-bedroom, single-storey
 * house, the whole interior, new colours, some wear. If that's about right,
 * this is about right."*
 *
 * It exists because a range with no premise is a number the customer cannot
 * check. Reading their own answers back is the cheapest possible way to catch
 * a mis-tap before it becomes a complaint about the price.
 */
/** Tom, 15 Sep: the bold groups are named when they are a subset of what is changing. */
function boldSentence(q: QuickLook, changing: readonly ChangingKey[], named: string): string {
  const bold = boldGroupsOf(q);
  const word = (k: ChangingKey) => (k === "trims" ? "doors and trims" : k === "windows" ? "window frames" : k);
  if (bold.length === 0 || bold.length === changing.length) {
    return named === "throughout" ? "a much lighter or bolder colour throughout" : `a much lighter or bolder colour on the ${named}`;
  }
  const rest = changing.filter((k) => !bold.includes(k)).map(word).join(", ").replace(/, ([^,]*)$/, " and $1");
  return `a much lighter or bolder colour on the ${bold.map(word).join(", ").replace(/, ([^,]*)$/, " and $1")} and new colours on the ${rest}`;
}

export function restatement(q: QuickLook): string {
  const kind = q.propertyKind === "unit_apartment" ? "unit"
    : q.propertyKind === "commercial" ? "commercial place"
    : q.propertyKind;
  const storeys = q.storeys === "double" ? "two-storey" : "single-storey";
  const scope = q.jobType === "exterior" ? "the outside"
    : q.scope === "whole" ? "the whole interior"
    : q.scope === "some_rooms" ? "some of the rooms"
    : q.scope === "walls_ceilings" ? "walls and ceilings"
    : "doors and trims";
  const changing = (["walls", "ceilings", "trims", "windows"] as const).filter((k) => q.changing[k] && visibleChanging(q.scope, q.excluded ?? []).includes(k));
  const named = changing.length === visibleChanging(q.scope, q.excluded ?? []).length && changing.length >= 3 ? "throughout" : changing.map((k) => (k === "trims" ? "doors and trims" : k === "windows" ? "window frames" : k)).join(", ").replace(/, ([^,]*)$/, " and $1");
  const colour = q.undecided ? "colours still being chosen"
    : changing.length === 0 ? "the same colours"
    : q.bold ? boldSentence(q, changing, named)
    : (named === "throughout" ? "new colours throughout" : `new colours on the ${named}`);
  const cond = q.condition === "good" ? "good condition"
    : q.condition === "wear" ? "some wear"
    : "needing some work";
  return `Based on a ${q.bedrooms}-bedroom, ${storeys} ${kind}, ${scope}, ${colour}, ${cond}. If that's about right, this is about right.`;
}

/**
 * "What we've assumed · TAP TO CHANGE".
 *
 * Every line is something we decided FOR them. Showing it is the whole
 * argument for being allowed to decide it: a hidden assumption is a trap, a
 * listed one is a shortcut they can take back. `step` is the quick-look
 * screen a line jumps to; `rung` is the tighten rung, for the things that
 * cannot be answered until there is a room list to answer them against.
 */
export type Assumption = { key: string; what: string; why: string; step?: number; rung?: string };

export function assumedList(q: QuickLook): Assumption[] {
  const rooms: Assumption = {
    key: "rooms",
    what: `A typical ${q.bedrooms}-bedroom ${q.storeys === "double" ? "two-storey " : ""}layout`,
    why: "Room sizes from our averages for a place this size — the biggest single thing you can tighten.",
    rung: "rooms",
  };
  const out: Assumption[] = [rooms];

  if (q.jobType !== "exterior") {
    out.push({
      key: "systems",
      what: "The coats and preparation for each surface",
      why: "Worked out from your colours and condition answers, not guessed — check it and change any line.",
      rung: "systems",
    });
    out.push({
      key: "height",
      what: "Ceilings between 2.4 and 3 m until you tell us",
      why: "Tom, 14 Sep: the low end of the range prices 2.4 m ceilings and the high end 3 m. Tap the height on the tighten screen and every room reprices at yours.",
      rung: "rooms",
    });
    out.push({
      key: "openings",
      what: "Typical doors and windows",
      why: "Counted from the room list at average numbers, in the usual styles.",
      rung: "rooms",
    });
    // Tom, 14 Sep: two coats on trims as standard; the range carries three.
    if (q.changing.trims || q.undecided) {
      out.push({
        key: "trims",
        what: "Skirtings, doors and trims at two coats",
        why: "Standard for a colour change. Three if the woodwork was last painted in oil and you want water-based — the tighten screen asks.",
        rung: "systems",
      });
    }
  }

  out.push({
    key: "access",
    what: "Straightforward access and setup",
    why: "Parking at the door, no lift booking, nothing to work around. Tell us if that's not it.",
    rung: "access",
  });
  out.push({
    key: "hazards",
    what: "No asbestos or lead to deal with",
    why: "We haven't asked yet — a person checks this before any price is fixed.",
  });
  out.push({
    key: "excluded",
    what: "No scaffolding or structural repairs",
    why: "Access equipment and anything structural are quoted separately if they turn out to be needed.",
  });
  return out;
}

/** Every quick-look screen, in order. */
/**
 * C8: `both` is the choice screen (prototype `s-both`) — "price them yourself,
 * one after the other" or "book an estimator for both". It asks nothing about
 * the job, so `stepCount` leaves it out of the promise on screen 1.
 */
/**
 * C12: a COMMERCIAL place takes the segment screen (prototype `s-commercial`)
 * after the place screen, then the segment's two screens (`s-com-areas`,
 * `s-com-job`) — the areas and job pattern, rendered from the row.
 */
export const QUICK_LOOK_STEPS = ["start", "both", "place", "segment", "com_areas", "com_warehouse", "com_job", "com_brief", "com_book", "job", "rooms", "condition", "home", "paint", "about", "outside", "sides", "gate"] as const;
export type QuickLookStep = (typeof QUICK_LOOK_STEPS)[number];

/**
 * Which screens a job type actually walks.
 *
 * An OUTSIDE-ONLY job skips the interior scope preset and the colour question —
 * it has no rooms — and takes the exterior quick look (`s-ext-job`) instead.
 * A BOTH job walks all five: the inside is answered, then the outside.
 *
 * ⚑ This is what replaced the hand-off to the old five-page exterior question
 * set. It was "for now" while the per-elevation allowances (§8) did not exist;
 * they do now, so the reason is gone.
 */
/**
 * How many screens this branch actually has, in words — the screen-1 promise.
 *
 * AUDIT 9.3(b): the copy read "Four quick screens" on every branch while
 * `stepsFor` returned three for Outside and five for Both. Typed counts and
 * computed counts drift; this is the only place either is allowed to come from.
 */
const COUNT_WORD = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"] as const; // 21 Oct: a both job with the drawn house is nine question screens
export function stepCount(jobType: QuickLook["jobType"], propertyKind: QuickLook["propertyKind"] = "house", pattern: CommercialPattern = "areas", door: CommercialDoor = "range", scope: ScopePreset = "whole", gate: boolean = false): string {
  const n = stepsFor(jobType, propertyKind, pattern, door, scope, gate).filter((s) => s !== "both").length;
  return COUNT_WORD[n] ?? String(n);
}

/** C13: which commercial pattern the chosen row renders — the areas + job screens, or the warehouse screen. */
export type CommercialPattern = "areas" | "warehouse";
/**
 * C14: which door the segment opened — `range` walks the pattern's screens
 * to a reveal; `brief` walks the brief and the booking; `brief_after_areas`
 * is a hospital, whose kind is asked on the areas screen and then leaves.
 */
export type CommercialDoor = "range" | "brief" | "brief_after_areas";

/**
 * C12: a commercial job walks start → place → segment, then (inside, on a
 * range segment) the areas and job screens. Outside and both leave on the
 * segment screen — every commercial exterior is priced on site — so those
 * branches END there; `quickNext` hands off rather than advancing.
 */
/**
 * Visit booking S6 (R5): with the gate order "details first", the last quick-look
 * question is the GATE — full name, email, mobile — and the range is not shown
 * (nor returned by the server) until it is answered. "Range first" (R6, the
 * switch in Booking rules) leaves the steps as they were and asks for the
 * details on the range screen instead (R7). A commercial brief never prices,
 * so it never meets the gate.
 */
const withGate = (steps: QuickLookStep[], gate: boolean): QuickLookStep[] => (gate ? [...steps, "gate"] : steps);

export function stepsFor(jobType: QuickLook["jobType"], propertyKind: QuickLook["propertyKind"] = "house", pattern: CommercialPattern = "areas", door: CommercialDoor = "range", scope: ScopePreset = "whole", gate: boolean = false): QuickLookStep[] {
  // 14 Sep (evening): every inside job confirms its rooms before the gate — the plan's rooms
  // or the starter list, with add and remove. ("Some rooms" used to be the only one asked.)
  void scope;
  const rooms: QuickLookStep[] = ["rooms"];
  if (propertyKind === "commercial") {
    // C14: every commercial exterior, and every brief segment, walks the
    // brief and the booking; a hospital leaves from the areas screen.
    if (door === "brief_after_areas") return ["start", "place", "segment", "com_areas", "com_brief", "com_book"];
    if (door === "brief" || jobType !== "interior") {
      return jobType === "both"
        ? ["start", "both", "place", "segment", "com_brief", "com_book"]
        : ["start", "place", "segment", "com_brief", "com_book"];
    }
    return withGate(["start", "place", "segment", pattern === "warehouse" ? "com_warehouse" : "com_areas", "com_job"], gate);
  }
  // Tom, 15 Sep (late): "Which sides?" is its own screen, just before the gate —
  // the outside's version of the rooms-confirm step.
  // Exterior wizard v2 (behind `exteriorV2`): "What kind of home is it?" (S2),
  // then "Tap everything we're painting" and "Tell us about what you ticked"
  // (S3) replace the one outside screen; "Which sides?" stays until S4's
  // per-side confirm replaces it. The old `outside` step is kept for resume.
  const outside: QuickLookStep[] = exteriorV2On() ? ["home", "paint", "about", "sides"] : ["outside", "sides"];
  if (jobType === "exterior") return withGate(["start", "place", ...outside], gate);
  if (jobType === "both") return withGate(["start", "both", "place", "job", ...rooms, "condition", ...outside], gate);
  return withGate(["start", "place", "job", ...rooms, "condition"], gate);
}

/**
 * Tom, 30 Sep: on the rooms step a typed name IS the room — "Dining", "Kids
 * bath", "Front hall" — so the kind (which sizes it from the typicals) is
 * read off the words, and the kind tiles become an optional correction. A
 * name nothing matches sizes as a bedroom: the middle of the typicals, and
 * the estimator confirms every room's size at the gate anyway.
 */
export const ADD_ROOM_TYPES: Array<{ value: string; label: string }> = [
  { value: "hallway", label: "Hallway" }, { value: "bedroom", label: "Bedroom" }, { value: "bathroom", label: "Bathroom" }, { value: "dining", label: "Dining" },
  { value: "living", label: "Living" }, { value: "kitchen", label: "Kitchen" }, { value: "laundry", label: "Laundry" }, { value: "study", label: "Study" },
  { value: "wc", label: "WC" }, { value: "storage", label: "Storage" }, { value: "garage", label: "Garage" },
];
const ROOM_TYPE_WORDS: Array<[RegExp, string]> = [
  [/\b(wc|toilet|powder|loo)\b/i, "wc"],
  [/\b(bath|ensuite|ens|shower)/i, "bathroom"],
  [/\b(bed|master|nursery|kids?|guest)\b/i, "bedroom"],
  [/\b(kitchen|kitchenette|scullery)\b/i, "kitchen"],
  [/\b(dining|meals|breakfast)\b/i, "dining"],
  [/\b(living|lounge|family|rumpus|theatre|theater|media|sitting|sunroom|sun room)\b/i, "living"],
  [/\b(laundry|utility)\b/i, "laundry"],
  [/\b(study|office|library)\b/i, "study"],
  [/\b(hall|hallway|entry|entrance|foyer|passage|landing|stair)/i, "hallway"],
  [/\b(garage|carport)\b/i, "garage"],
  [/\b(store|storage|robe|wir|pantry|cupboard|linen|walk-in)/i, "storage"],
];
export function roomTypeForName(name: string): string {
  const n = name.trim();
  if (!n) return "bedroom";
  const exact = ADD_ROOM_TYPES.find((t) => t.label.toLowerCase() === n.toLowerCase() || t.value === n.toLowerCase());
  if (exact) return exact.value;
  for (const [re, type] of ROOM_TYPE_WORDS) if (re.test(n)) return type;
  return "bedroom";
}

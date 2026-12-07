"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CONDITION_BANDS, OCCUPIED, roomTypeForName, visibleChanging, type QuickLook, type QuickLookStep, type ScopePreset } from "@/lib/wizard/quick-look";
import {
  COLOUR_CHOICES, EXTRA_ROOMS, JOB_CHOICES, MOBILE_SCREEN_KEY, applyColourChoice, applyJobChoice, colourChoiceOf, detailsReady,
  detailsWhy, mobileProgress, mobileScreensFor, paintScreenParts, roomChips, roomsTicked, surfaceChips, surfacesTicked, toggleListedRoom, toggleSurface, toggleAllSurfaces, AROUND_EXTRAS,
  extraSizeRows, extraSizesWithDefaults, sideOfScreen, MOBILE_SIDE_SHORT, type MobileScreen, type PaintScreenId,
} from "@/lib/wizard/mobileScreens";
import { EXT_ACCESS, EXT_COLOURS, EXT_WINDOW_TYPES, toggleAccess } from "@/lib/wizard/exterior-quick-look";
import { EXTERIOR_SIDE_KEYS, WALL_MATERIALS, typicalFor as typicalOf, type ExteriorSideKey, type WallMaterial } from "@/lib/wizard/exterior-typicals";
import { GABLE_FILL, POST_KIND, WALL_MATERIAL_LABEL } from "./ExteriorAbout";
import { WINDOW_DRAWINGS } from "@/app/estimate/scope/StyleTiles";
import { jobTypesFor, propertyKindsFor, type WizardBrand } from "@/lib/wizard/brand";
import type { ExteriorQuickLook } from "@/lib/wizard/exterior-quick-look";
import {
  EXTRA_LABEL, PART_LABEL, confirmSide, exteriorV2Answered, paintedSides, partsOnSide, postCount, setSideCounts, setSideMaterial, setSidePaint, sideAddableParts, sideListParts, sideMaterial,
  toggleExtra, togglePart, toggleSidePart,
} from "@/lib/wizard/exterior-model";
import type { InteriorExcludable } from "@/lib/wizard/quick-look";
import { elevationCaption, outsideSheetChips, pictureStateFor, ribbonFor } from "@/lib/wizard/mobilePicture";
import MobileStrip, { type StripChip } from "./MobileStrip";
import OtpCode, { type OtpHandlers, type OtpUi } from "./OtpCode";
import { brandFor } from "@/lib/marketing/brand";
import { breakpointNow, sendWizardEvent, stepCompletedBy } from "@/lib/wizard/wizardEvents";
import { AddRoomInline } from "./QuickLook";
import PictureCard from "./PictureCard";
import JobSoFar from "./JobSoFar";
import TalkCard from "./TalkCard";
import { TypeThumb } from "./pictures/Elevation";
import { SIZE_OPTIONS, houseOfShape } from "./ExteriorHome";
import { reseedSides } from "@/lib/wizard/exterior-model";
import { EXTERIOR_SHAPE_KEYS, typicalFor, type ExteriorTypicalRow } from "@/lib/wizard/exterior-typicals";
import type { ExteriorPart, ExteriorV2 } from "@/lib/wizard/state";

/**
 * Wizard mobile v5, session 2 — the phone's shell and its screens (brief §2;
 * the prototype `docs/mockups/painthome-wizard-v5.html` at 390px is the
 * reference and wins where the two disagree).
 *
 * Under 768px the quick look is one question per screen: a header of back
 * chevron · logo · Contact pill, a 3px bar, the live strip (a placeholder
 * here — session 3 draws the thumbnail and the ribbon in it), the heading,
 * at most one grey line, the options. A single choice advances itself
 * ~250ms after the tap (R7, D10); surfaces, rooms and details carry a
 * bottom bar that clears the safe area. No sticky picture panel and no
 * floating talk pill on a phone (§3) — the pill's three doors live behind
 * Contact (the Contact sheet itself is session 5; for now it opens the talk
 * sheet). Desktop (≥ 768px) never renders this file.
 *
 * It OWNS nothing the desktop does not: the answers are the quick look's on
 * the wizard state, the step list is `stepsFor()`, Continue is WizardApp's
 * `quickNext` (its validation, autosave tag and submit), Back its
 * `quickBack`. This file only splits a step into screens
 * (lib/wizard/mobileScreens.ts) and keeps WHICH screen of the step is
 * showing — in state, and in localStorage beside the resume record so a
 * reload lands on the same screen. A step this file does not split is
 * rendered as it is (`renderStep`, the desktop's QuickLook in `shell="mobile"`
 * mode) with the bar underneath.
 *
 * Desktop one-press (addendum, Tom 5 Nov 2026; `wizardDesktopOnePress`): with
 * `desktop` set the SAME router renders inside the laptop's two-column shell
 * — the question in the left column (no phone header, bar or strip; the
 * header pills are WizardApp's), the right rail with the picture card (the
 * phone's picture, with its roller), "Your job so far" and the estimator.
 * The differences are a prop, never a second copy: the auto-advance is
 * 260ms (D-D1), each card carries a small key number (D-D2) and a grey key
 * hint sits under the options; 1–9 pick, Enter is Continue when it is
 * enabled, ← is Back, nothing fires while typing in a field, and the name is
 * focused when the details open. A step WizardApp does not split (the "both"
 * doors, the commercial screens, the old outside screen) stays on the
 * grouped page shell, so `renderStep` is never reached here on a laptop.
 */
export type DesktopRail = {
  suburb: string | null;
  estimatorName: string | null;
  phone: string | null;
  onBook: () => void;
  onMessage: () => void;
  /** "Change" on a row of Your job so far — WizardApp's `quickGo`. */
  onGo: (step: QuickLookStep) => void;
  planRooms: Array<{ name: string; roomType: string }> | null;
  planPreviewUrl: string | null;
  planPending: boolean;
};

/** The screen remembered when this page loaded (MOBILE_SCREEN_KEY), shared by every router instance — see its use below. */
let screenAtPageLoad: string | null | undefined;
function rememberScreenAtPageLoad(): void {
  if (screenAtPageLoad !== undefined) return;
  try { screenAtPageLoad = window.localStorage.getItem(MOBILE_SCREEN_KEY); } catch { screenAtPageLoad = null; }
}
function forgetScreenAtPageLoad(): void { screenAtPageLoad = null; }

export default function MobileQuickLook({
  brand, logo, steps, step, quick, onQuick, outside, onOutside, exteriorTypicals = [], address, contact, onContact, roomNames, addedRooms, onAddRoom, onRemoveAdded,
  error, busy, canContinue, whyNot, onNext, onBack, canBack, onContactOpen, renderStep, resumed, onStartAgain, otp, otpOn, desktop = null,
}: {
  /** Desktop one-press: the laptop's rail (set) or the phone's own chrome (null). */
  desktop?: DesktopRail | null;
  /** Tom, 5 Nov 2026: the gate's texted code — the state and the four handlers WizardApp owns (null = no gate, or staff). */
  otp: OtpUi | null;
  otpOn: (OtpHandlers & { onBegin: () => Promise<"sent" | "verified" | "failed"> }) | null;
  /** S3: the outside answers, for the house in the strip; the sheet's chips tick the exterior brief's parts through it. */
  outside: ExteriorQuickLook;
  /** Exterior on mobile v5 (S1): the typicals the drawn house and the shape cards read (`exterior_typicals`). */
  exteriorTypicals?: ReadonlyArray<ExteriorTypicalRow>;
  onOutside: (patch: Partial<ExteriorQuickLook>) => void;
  brand: WizardBrand;
  logo: ReactNode;
  /** `stepsFor()` for the answers so far — the order of record. */
  steps: readonly QuickLookStep[];
  step: QuickLookStep;
  quick: QuickLook;
  onQuick: (patch: Partial<QuickLook>) => void;
  /** The address chip: the words, whether it is enough to price (a pick, or a suburb and postcode), and the field to change it. */
  address: { text: string; known: boolean; field: ReactNode };
  /** The details screen (the quick look's gate); null when the session asks for details on the range instead (R6/R7). */
  contact: { name: string; email: string; phone: string } | null;
  onContact: (c: { name: string; email: string; phone: string }) => void;
  /** §2.3: the generated rooms (the plan's, or the starter list's names) and the ones added by hand. */
  roomNames: readonly string[];
  addedRooms: ReadonlyArray<{ name: string; roomType: string }>;
  onAddRoom: (room: { name: string; roomType: string }) => void;
  onRemoveAdded: (index: number) => void;
  error: string | null;
  busy: boolean;
  /** Whether Continue may go (the session is connected, nothing uploading); the screen adds its own rule. */
  canContinue: boolean;
  whyNot: string | null;
  /** WizardApp's quickNext / quickBack — validation, autosave and submit stay there. */
  onNext: () => void;
  onBack: () => void;
  canBack: boolean;
  /** The Contact pill (R6), with the screen it was tapped on (brief §8 `contact_opened {step}`). Session 5 replaces the sheet it opens. */
  onContactOpen: (screenId: string) => void;
  /** A step this shell does not split, rendered as it is. */
  renderStep: () => ReactNode;
  /** "Welcome back — …" after a resume, and Start again. */
  resumed: string | null;
  onStartAgain: () => void;
}) {
  const screens = mobileScreensFor(steps, quick, outside, exteriorTypicals);
  const stepScreens = screens.filter((s) => s.step === step);
  // Which screen of THIS step is showing. On a new step: the first one going
  // forward, the last one coming back, the remembered one after a reload.
  // Which screen of the step: kept WITH its step, so a render between a step change and the layout effect below never
  // shows another step's screen at this step's index (C1, 30 Oct: the sides step was briefly on "Left" at About it's last
  // index, and the look-confirms-it effect checked the left side unseen).
  const [subState, setSubState] = useState<{ step: QuickLookStep; sub: number }>({ step, sub: 0 });
  const sub = subState.step === step ? subState.sub : 0;
  const setSub = (n: number) => setSubState({ step, sub: n });
  const pendingRef = useRef<"first" | "last" | null>(null);
  const moveRef = useRef<"first" | "last">("first");
  const stepRef = useRef<QuickLookStep | null>(null);
  // The remembered screen, read ONCE at mount: a resume lands its step after the first paint (the draft loads
  // asynchronously), and the first paint has by then written ITS screen over the remembered one — so the
  // resumed step must consult what was there at mount, not the store (C1, 29 Oct: an outside reload at
  // "size" came back on "shape"). A move of the customer's own clears it.
  // Held per PAGE LOAD, not per instance (19 Nov 2026): with desktop one-press on, a phone's hydration render
  // mounts the laptop's router first (the mobile media query is false on the server snapshot), which wrote
  // "what" over the remembered screen before the phone's own router mounted — so a phone came back to the
  // place step's first screen instead of "beds" (estimates-full-loop-s7).
  useLayoutEffect(() => {
    rememberScreenAtPageLoad();
  }, []);
  useLayoutEffect(() => {
    if (stepRef.current === step) return;
    stepRef.current = step;
    const want = pendingRef.current;
    pendingRef.current = null;
    if (want) moveRef.current = want;
    if (want === "first") { setSub(0); return; }
    if (want === "last") { setSub(Math.max(0, stepScreens.length - 1)); return; }
    // No move of our own (a mount, a resume): the remembered screen, if it is one of this step's.
    let stored: string | null = screenAtPageLoad ?? null;
    if (stored == null) { try { stored = window.localStorage.getItem(MOBILE_SCREEN_KEY); } catch { stored = null; } }
    // a reload on the code screen lands on the details: Continue asks the server again (a verified mobile goes straight on)
    if (stored === "code") stored = "details";
    const at = stored ? stepScreens.findIndex((s) => s.id === stored) : -1;
    if (at >= 0) forgetScreenAtPageLoad();
    setSub(at >= 0 ? at : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stepScreens is derived from step + answers; the step is the trigger
  }, [step]);
  // Go-live S4 (M5): a step with no screens of its own on this path — the place step on an outside house — is passed
  // straight through in the direction of travel, so the shell never shows an empty step.
  useEffect(() => {
    if (stepScreens.length > 0) return;
    if (moveRef.current === "last") { pendingRef.current = "last"; onBack(); return; }
    pendingRef.current = "first"; onNext();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the step is the trigger; onNext/onBack are the parent's stable handlers
  }, [step, stepScreens.length]);
  const current: MobileScreen = stepScreens[Math.min(sub, Math.max(0, stepScreens.length - 1))] ?? { id: step, step, advance: "bar", heading: null, sub: null };
  const index = Math.max(0, screens.findIndex((s) => s.id === current.id));
  const first = index === 0;
  const last = sub >= stepScreens.length - 1;

  // Every screen: top of the page, the screen remembered, the event written (§8).
  // Leaving a screen forward also completes it (Estimates tab session 1).
  const prevScreenRef = useRef<string | null>(null);
  useEffect(() => {
    window.scrollTo({ top: 0 });
    try { window.localStorage.setItem(MOBILE_SCREEN_KEY, current.id); } catch { /* private mode: the resume lands on the step's first screen */ }
    sendWizardEvent("wizard_step_viewed", { step: current.id, breakpoint: breakpointNow() });
    const done = stepCompletedBy(prevScreenRef.current, current.id, screens.map((s) => s.id));
    if (done) sendWizardEvent("wizard_step_completed", { step: done, breakpoint: breakpointNow() });
    prevScreenRef.current = current.id;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- screens is the order the screen moved along; the screen is the trigger
  }, [current.id]);

  // R7 / D10: a single choice advances itself ~250ms after the tap (260ms on a laptop — D-D1).
  const advanceMs = desktop ? 260 : 250;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const go = () => {
    forgetScreenAtPageLoad();
    if (!last) { setSub(sub + 1); return; }
    pendingRef.current = "first";
    onNext();
  };
  // The timer fires after the answer has re-rendered the screen list (a commercial place has one
  // place screen, a house three), so it must call THAT render's `go`, never the tap's.
  const goRef = useRef(go);
  useEffect(() => { goRef.current = go; });
  const pick = (patch: Partial<QuickLook>) => {
    onQuick(patch);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => goRef.current(), advanceMs);
  };
  // Exterior on mobile v5 (S1): an outside answer (the exterior brief's `v2`, or the colour) that advances itself, like `pick`.
  const pickOutside = (patch: Partial<ExteriorQuickLook>) => {
    onOutside(patch);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => goRef.current(), advanceMs);
  };
  const back = () => {
    if (timer.current) clearTimeout(timer.current);
    forgetScreenAtPageLoad();
    if (current.id === "code") otpOn?.onChange();
    if (sub > 0) { setSub(sub - 1); return; }
    if (!canBack) return;
    pendingRef.current = "last";
    onBack();
  };

  const [changingAddress, setChangingAddress] = useState(false);
  // Go-live S4 (M1): the address chip stands in for the field only when the address was already known on ARRIVING at the
  // screen (a resume, a return). Typing the address never swaps the field for the chip under the customer's thumb, so the
  // job cards below never move.
  // (derived state, set during render: where the address BECAME known — "mount" for a hand-off or resume; cleared on leaving the screen)
  const [knownOn, setKnownOn] = useState<string | null>(address.known ? "mount" : null);
  const [prevKnown, setPrevKnown] = useState(address.known);
  if (address.known !== prevKnown) { setPrevKnown(address.known); setKnownOn(address.known ? current.id : null); }
  const [seenScreen, setSeenScreen] = useState(current.id);
  if (seenScreen !== current.id) { setSeenScreen(current.id); if (knownOn === "what") setKnownOn("left"); }
  const showAddressChip = address.known && knownOn !== "what" && !changingAddress;
  const ticked = roomsTicked(quick, roomNames, addedRooms);
  const ready = current.id === "details" ? Boolean(contact && detailsReady(contact))
    : current.id === "code" ? Boolean(otp && otp.code.length === 6)
    : current.id === "rooms" ? ticked > 0
    // S2 (plan §2 5d): Continue needs at least one part or extra overall by the last Painting screen (the step's own rule)
    : current.id === "p-around" ? Boolean(outside.v2 && exteriorV2Answered(outside.v2))
    : true;
  // Go-live S4: WHY Continue waits, on the screen it waits on — never a greyed button with no reason (H2, M2). The first
  // Painting screen names a blank house without blocking it (windows and doors are on the next screen).
  // Tom, 8 Dec 2026: with every surface unticked there is no job — Continue waits here and says why.
  const noSurfaces = current.id === "surfaces" && surfacesTicked(quick) === 0;
  const localWhy: string | null =
    current.id === "p-around" && outside.v2 && !exteriorV2Answered(outside.v2) ? "Tick at least one part — go back if it's on an earlier screen."
    : current.id === "p-house" && outside.v2 && !paintScreenParts("p-house", outside.v2).some((p) => outside.v2!.parts.includes(p)) ? "Nothing ticked here yet — tap the parts we're painting, or carry on to windows and doors."
    : current.id === "details" && contact && !detailsReady(contact) ? detailsWhy(contact)
    : noSurfaces ? "Nothing ticked yet — tap what you want painted."
    : null;
  // S4 (plan §2 screen 9): the side screens' bar — "Looks right — next side" on a painted side, "Next side" on one not painting; the
  // last side reads "Looks right" (or Continue when it is not painting). Looking at a side checks it (the effect below).
  const sideAt = sideOfScreen(current.id);
  const sidePainted = sideAt != null && Boolean(outside.v2?.sides[sideAt]?.paint);
  const barLabel = current.id === "details" || current.id === "code" ? "Show my range" : step === "com_book" ? "Book it"
    : sideAt ? (sidePainted ? "Looks right — next side" : last ? "Continue" : "Next side")
    : "Continue";
  useEffect(() => {
    if (!sideAt || !outside.v2) return;
    const sd = outside.v2.sides[sideAt];
    if (sd?.paint && !sd.confirmed) onOutside({ v2: confirmSide(outside.v2, sideAt) });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the side shown changes, or its tick / paint state
  }, [sideAt, outside.v2?.sides[sideAt ?? "front"]?.paint, outside.v2?.sides[sideAt ?? "front"]?.confirmed]);
  const [addOpenFor, setAddOpenFor] = useState<string | null>(null);
  // S3 (brief §3): one picture state for the strip and the sheet; the ribbon from the answers so far.
  const surfacesAt = screens.findIndex((s) => s.id === "surfaces");
  const surfacesReached = surfacesAt >= 0 && index >= surfacesAt;
  // Exterior on mobile v5 (S7; v2 brief 7.8): a BOTH job walks the inside screens then the exterior ones — from the first
  // exterior step the strip is the house, and the chips, the sheet and the elevation are the outside's.
  const exteriorNow = quick.jobType === "exterior" || (quick.jobType === "both" && EXTERIOR_STEPS.has(step));
  const pictureQuick: QuickLook = exteriorNow && quick.jobType !== "exterior" ? { ...quick, jobType: "exterior" } : quick;
  const picture = pictureStateFor(pictureQuick, outside, surfacesReached);
  const ribbon = ribbonFor({ quick, outside, screens, index, roomsTicked: ticked, rows: exteriorTypicals, outsideNow: exteriorNow });
  const toggleInside = (key: InteriorExcludable) => {
    const next = toggleSurface(quick, key);
    onQuick(next);
    sendWizardEvent("surface_toggled", { surface: key, on: !(next.excluded ?? []).includes(key) });
  };
  // Exterior on mobile v5 (S2): a part ticked on a Painting screen, on the sheet's picture or on a sheet chip — one toggle.
  const togglePaintPart = (p: ExteriorPart) => {
    if (!outside.v2) return;
    const wasOn = outside.v2.parts.includes(p);
    onOutside({ v2: togglePart(outside.v2, p) });
    sendWizardEvent("surface_toggled", { surface: p, on: !wasOn });
  };
  // S4: on a side screen the sheet's chips are THIS SIDE's parts (the whole-house ones that land here, on or taken off, plus the ones added here).
  const sideTypical = outside.v2 ? typicalOf(outside.v2.propertyType, exteriorTypicals) : null;
  const outsideChips = exteriorNow && outside.v2
    ? (sideAt && sideTypical
      ? (() => { const on = new Set(partsOnSide(outside.v2, sideAt, sideTypical)); return sideListParts(outside.v2, sideAt, sideTypical).map((part) => ({ key: part, label: PART_LABEL[part], part, on: on.has(part) })); })()
      : outsideSheetChips(outside.v2))
    : null;
  const toggleSideChip = (p: ExteriorPart) => {
    if (!outside.v2 || !sideAt || !sideTypical) return;
    onOutside({ v2: toggleSidePart(outside.v2, sideAt, p, sideTypical) });
    sendWizardEvent("surface_toggled", { surface: p, on: !partsOnSide(outside.v2, sideAt, sideTypical).includes(p) });
  };
  const sheetChips: StripChip[] | null = exteriorNow
    ? outsideChips
    : surfacesReached ? surfaceChips(quick).map((c) => ({ key: c.key, label: c.label, on: c.on })) : null;
  const toggleSheetChip = (key: string) => {
    if (exteriorNow) {
      const chip = outsideChips?.find((c) => c.key === key);
      if (chip) { if (sideAt) toggleSideChip(chip.part); else togglePaintPart(chip.part); }
      return;
    }
    toggleInside(key as InteriorExcludable);
  };
  // Exterior on mobile v5 (plan §3): from the first shape the strip's thumbnail is the DRAWN HOUSE, the front, drawn again in the sheet.
  const elevation = exteriorNow && outside.v2
    ? { v2: outside.v2, rows: exteriorTypicals, side: sideAt ?? ("front" as const), caption: elevationCaption(outside.v2, exteriorTypicals), onPart: sideAt ? toggleSideChip : togglePaintPart, compass: sideAt != null }
    : null;
  const showBar = current.advance === "bar";
  const pct = mobileProgress(index, screens.length);

  // ── Desktop one-press: the keyboard layer, the key numbers, the focus and the rail (a laptop only) ──
  const rootRef = useRef<HTMLDivElement | null>(null);
  const backRef = useRef(back);
  useEffect(() => { backRef.current = back; });
  const autoNow = current.advance === "auto";
  useEffect(() => {
    if (!desktop) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName ?? "";
      const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(el?.isContentEditable);
      if (e.key === "Enter") {
        // a focused button or link handles its own Enter; a textarea keeps its newline
        if (tag === "TEXTAREA" || tag === "BUTTON" || tag === "A") return;
        const btn = rootRef.current?.querySelector<HTMLButtonElement>("[data-testid='ql-next']");
        if (btn && !btn.disabled) { e.preventDefault(); btn.click(); }
        return;
      }
      if (inField) return; // typing in a field never picks or goes back
      if (e.key === "ArrowLeft") { e.preventDefault(); backRef.current(); return; }
      if (/^[1-9]$/.test(e.key) && autoNow) {
        const opts = rootRef.current?.querySelectorAll<HTMLButtonElement>(".wzm-screen .wzm-opt");
        const b = opts?.[Number(e.key) - 1];
        if (b && !b.disabled) { e.preventDefault(); b.click(); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [desktop, autoNow]);
  // the name is focused when the details open (brief §1.3). Tom, 26 Nov 2026: ONCE, on arriving — the effect used to
  // hang off the `desktop` prop object, which WizardApp rebuilds when the rail's words change (emptying the mobile or
  // the email does that), so clearing either box threw the cursor back into the name.
  const onDesktop = !!desktop;
  useEffect(() => {
    if (!onDesktop || current.id !== "details") return;
    const t = setTimeout(() => rootRef.current?.querySelector<HTMLInputElement>("[data-testid='gate-name']")?.focus(), 60);
    return () => clearTimeout(t);
  }, [onDesktop, current.id]);
  // how many cards this screen offers, for the hint ("1 2 3 choose")
  const [optCount, setOptCount] = useState(0);
  useLayoutEffect(() => {
    if (!desktop) return;
    setOptCount(rootRef.current?.querySelectorAll(".wzm-screen .wzm-opt").length ?? 0);
  }, [desktop, current.id, step]);
  /** D-D2: the small key number top-right of a card — a laptop only, always shown. */
  const key = (n: number): ReactNode => (desktop && n <= 9 ? <kbd className="wzm-key" aria-hidden="true">{n}</kbd> : null);
  // the rail: the phone's picture (its roller, its variants) in the laptop's picture card, except on the exterior steps
  // (the drawn house is the card's own) and the rooms screen (the floor plan stays — a room left out goes dashed)
  const live = desktop && !EXTERIOR_STEPS.has(step) && current.id !== "rooms" ? { state: picture, count: surfacesReached ? surfacesTicked(quick) : null } : null;
  const planList = desktop ? [
    ...roomNames.map((name) => ({ name, roomType: desktop.planRooms?.find((r) => r.name === name)?.roomType ?? roomTypeForName(name), state: (!quick.rooms || quick.rooms.includes(name) ? "on" : "off") as "on" | "off" })),
    ...addedRooms.map((r) => ({ name: r.name, roomType: r.roomType, state: "on" as const })),
  ] : [];

  const screenSection = (
        <section className="wzm-screen" key={current.id} data-quick-step={!desktop && current.heading != null ? step : undefined}>
          {current.stage && <p className="wzm-stage" data-testid="wzm-stage">{current.stage}</p>}
          {current.heading && <h1 id="wzm-h1" data-testid="wzm-h1">{current.id === "code" && otp ? `Enter the code we texted to ${otp.masked}` : current.heading}</h1>}
          {current.sub && <p className="wzm-sub" data-testid="wzm-sub">{current.sub}</p>}

          {current.id === "what" && (
            <>
              {showAddressChip ? (
                <div className="wzm-addr" data-testid="wzm-addr">
                  <span>{address.text}</span>
                  <button type="button" onClick={() => setChangingAddress(true)} data-testid="wzm-addr-change">Change</button>
                </div>
              ) : (
                <div className="wzm-addrfield" data-testid="wzm-addr-field">{address.field}</div>
              )}
              <div className="wzm-opts two" role="group" aria-labelledby="wzm-h1" data-testid="ql-jobtype">
                {jobTypesFor(brand).map((o, i) => (
                  <button key={o.value} type="button" className={`wzm-opt ${quick.jobType === o.value ? "on" : ""}`} aria-pressed={quick.jobType === o.value}
                    data-testid={`ql-jobtype-${o.value}`} onClick={() => pick({ jobType: o.value })}>
                    <JobIcon kind={o.value} />
                    <span><span className="t">{o.label}</span><span className="d">{JOB_LINE[o.value]}</span></span>
                    {key(i + 1)}
                  </button>
                ))}
              </div>
            </>
          )}

          {current.id === "property" && (
            <div className="wzm-opts" role="group" aria-labelledby="wzm-h1" data-testid="ql-kind">
              {propertyKindsFor(brand).map((o, i) => (
                <button key={o.value} type="button" className={`wzm-opt ${quick.propertyKind === o.value ? "on" : ""}`} aria-pressed={quick.propertyKind === o.value}
                  data-testid={`ql-kind-${o.value}`} onClick={() => pick({ propertyKind: o.value })}>
                  <KindIcon kind={o.value} />
                  <span><span className="t">{o.label}</span>{o.hint && <span className="d">{o.hint}</span>}</span>
                  {key(i + 1)}
                </button>
              ))}
            </div>
          )}

          {current.id === "beds" && (
            <div className="wzm-nums" data-testid="ql-bedrooms">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" className={`wzm-opt ${quick.bedrooms === n ? "on" : ""}`} aria-pressed={quick.bedrooms === n}
                  data-testid={`ql-bedrooms-${n}`} onClick={() => pick({ bedrooms: n })}>{n === 5 ? "5+" : n}{key(n)}</button>
              ))}
            </div>
          )}

          {current.id === "storeys" && (
            <div className="wzm-opts two" role="group" aria-labelledby="wzm-h1" data-testid="ql-storeys">
              {([["single", "One"], ["double", "Two"]] as const).map(([value, label], i) => (
                <button key={value} type="button" className={`wzm-opt ${quick.storeys === value ? "on" : ""}`} aria-pressed={quick.storeys === value}
                  data-testid={`ql-storeys-${value}`} onClick={() => pick({ storeys: value })}>
                  <StoreyIcon two={value === "double"} />
                  <span className="t">{label}</span>
                  {key(i + 1)}
                </button>
              ))}
            </div>
          )}

          {current.id === "job" && (
            <div className="wzm-opts" role="group" aria-labelledby="wzm-h1" data-testid="ql-scope">
              {JOB_CHOICES.map((o, i) => (
                <button key={o.value} type="button" className={`wzm-opt ${quick.scope === o.value ? "on" : ""}`} aria-pressed={quick.scope === o.value}
                  // the same job again keeps the surfaces and rooms as ticked; a different one pre-ticks afresh (§2.6)
                  data-testid={`ql-scope-${o.value}`} onClick={() => pick(o.value === quick.scope && quick.surfacesPicked ? {} : applyJobChoice(o.value as ScopePreset, roomNames))}>
                  <span><span className="t">{o.label}</span><span className="d">{o.hint}</span></span>
                  {key(i + 1)}
                </button>
              ))}
            </div>
          )}

          {current.id === "surfaces" && (
            <div className="wzm-chips wzm-chips-inout" data-testid="ql-surfaces">
              {/* Tom, 8 Dec 2026: nothing is ticked to start — the customer ticks what they want, and a ticked chip
                  carries a solid tick. "Everything" is the one-tap full repaint. */}
              {surfaceChips(quick).map((c) => (
                <button key={c.key} type="button" className={`wzm-chip ${c.on ? "on" : ""}`} aria-pressed={c.on} data-state={c.on ? "painting" : "not-painting"}
                  data-testid={`ql-surface-${c.key}`} onClick={() => toggleInside(c.key)}>{c.label}</button>
              ))}
              {surfaceChips(quick).length > 1 && (
                <button type="button" className={`wzm-chip all ${surfaceChips(quick).every((c) => c.on) ? "on" : ""}`} aria-pressed={surfaceChips(quick).every((c) => c.on)}
                  data-testid="ql-surface-all" onClick={() => { const next = toggleAllSurfaces(quick); onQuick(next); sendWizardEvent("surface_toggled", { surface: "all", on: (next.excluded ?? []).length === 0 }); }}>Everything</button>
              )}
            </div>
          )}

          {current.id === "rooms" && (
            <>
              <div className="wzm-chips" data-testid="ql-rooms">
                {roomChips(quick, roomNames, addedRooms).map((c) => {
                  const testId = c.kind === "listed" ? `ql-room-${c.index}` : c.kind === "extra" ? `ql-room-extra-${c.name.toLowerCase()}` : `ql-room-added-${c.index}`;
                  const toggle = () => {
                    if (c.kind === "listed") onQuick(toggleListedRoom(quick, roomNames, c.name));
                    else if (c.on) onRemoveAdded(c.index);
                    else onAddRoom(EXTRA_ROOMS.find((e) => e.name === c.name) ?? { name: c.name, roomType: "bedroom" });
                  };
                  return (
                    <button key={`${c.kind}-${c.name}`} type="button" className={`wzm-chip ${c.on ? "on" : ""}`} aria-pressed={c.on} data-testid={testId} onClick={toggle}>{c.name}</button>
                  );
                })}
              </div>
              <AddRoomInline onAdd={onAddRoom} label="+ Another room" />
            </>
          )}

          {current.id === "colours" && (
            <div className="wzm-opts" role="group" aria-labelledby="wzm-h1" data-testid="ql-colours">
              {COLOUR_CHOICES.map((o, i) => (
                <button key={o.value} type="button" className={`wzm-opt ${colourChoiceOf(quick) === o.value ? "on" : ""}`} aria-pressed={colourChoiceOf(quick) === o.value}
                  data-testid={`ql-colours-${o.value}`} onClick={() => pick(applyColourChoice(quick, o.value))}>
                  <span className={`wzm-sw wzm-sw--${o.value}`} aria-hidden="true" />
                  <span><span className="t">{o.label}</span><span className="d">{o.hint}</span></span>
                  {key(i + 1)}
                </button>
              ))}
            </div>
          )}

          {current.id === "bold" && (
            // Go-live S5 (M8, ⚑ D7): the phone asks the laptop's bold question. "Yes" marks every group that is changing
            // colour as bold (the laptop's "Which ones?" is not asked here); "No" prices them as a plain colour change.
            <div className="wzm-opts" role="group" aria-labelledby="wzm-h1" data-testid="ql-bold">
              {([{ value: "no", label: "No", hint: "A similar depth of colour" }, { value: "yes", label: "Yes", hint: "We allow an undercoat under the new colour" }] as const).map((o, i) => {
                const on = (quick.bold ? "yes" : "no") === o.value;
                return (
                  <button key={o.value} type="button" className={`wzm-opt ${on ? "on" : ""}`} aria-pressed={on} data-testid={`ql-bold-${o.value}`}
                    onClick={() => pick(o.value === "yes" ? { bold: true, boldGroups: visibleChanging(quick.scope, quick.excluded ?? []) } : { bold: false, boldGroups: [] })}>
                    <span><span className="t">{o.label}</span><span className="d">{o.hint}</span></span>
                    {key(i + 1)}
                  </button>
                );
              })}
            </div>
          )}

          {current.id === "condition" && (
            <div className="wzm-opts" role="group" aria-labelledby="wzm-h1" data-testid="ql-condition">
              {CONDITION_BANDS.map((o, i) => (
                <button key={o.value} type="button" className={`wzm-opt ${quick.condition === o.value ? "on" : ""}`} aria-pressed={quick.condition === o.value}
                  data-testid={`ql-condition-${o.value}`} onClick={() => pick({ condition: o.value })}>
                  <span className={`wzm-sw wzm-sw--${o.value}`} aria-hidden="true" />
                  <span><span className="t">{CONDITION_WORDS[o.value].t}</span><span className="d">{CONDITION_WORDS[o.value].d}</span></span>
                  {key(i + 1)}
                </button>
              ))}
            </div>
          )}

          {current.id === "living" && (
            <div className="wzm-opts two" role="group" aria-labelledby="wzm-h1" data-testid="ql-occupied">
              {OCCUPIED.map((o, i) => (
                <button key={o.value} type="button" className={`wzm-opt ${quick.occupied === o.value ? "on" : ""}`} aria-pressed={quick.occupied === o.value}
                  data-testid={`ql-occupied-${o.value}`} onClick={() => pick({ occupied: o.value })}>
                  <span className="t">{o.label}</span>
                  {key(i + 1)}
                </button>
              ))}
            </div>
          )}

          {/* Exterior on mobile v5, session 1 (plan §2 screens 2–4): Your home, one question a screen. The answers are the
              exterior brief's `v2` (ExteriorHome's `houseOfShape` / `reseedSides`), so the desktop step, the autosave and
              the submit see exactly what they always did. */}
          {current.id === "shape" && (
            <div className="wzm-opts two wzm-shapes" role="group" aria-labelledby="wzm-h1" data-testid="ql-ext-type">
              {EXTERIOR_SHAPE_KEYS.map((k, i) => {
                const on = outside.v2?.propertyType === k;
                return (
                  <button key={k} type="button" className={`wzm-opt ${on ? "on" : ""}`} aria-pressed={on} data-testid={`ql-ext-type-${k}`}
                    // the same shape again keeps the house as it is (its size, its parts); a different one is a fresh house of that shape
                    onClick={() => pickOutside({ v2: on && outside.v2 ? outside.v2 : houseOfShape(k, outside.v2, exteriorTypicals) })}>
                    <TypeThumb shape={k} rows={exteriorTypicals} />
                    <span className="t">{typicalFor(k, exteriorTypicals).name}</span>
                    {key(i + 1)}
                  </button>
                );
              })}
            </div>
          )}
          {current.id === "shape" && (
            // Go-live S4 (M5): "What kind of place?" is not asked outside — the shapes say it; a commercial building leaves from here
            <p className="wzm-hint wzm-hint--left"><button type="button" className="wzm-linkish" data-testid="ql-ext-commercial" onClick={() => pick({ propertyKind: "commercial" })}>Painting a commercial building instead?</button></p>
          )}
          {current.id === "size" && outside.v2 && <SizeChoices v2={outside.v2} rows={exteriorTypicals} onPick={(v2) => pickOutside({ v2 })} keyOf={key} />}
          {current.id === "row" && outside.v2 && <RowChoices v2={outside.v2} rows={exteriorTypicals} onPick={(v2) => pickOutside({ v2 })} keyOf={key} />}

          {/* Exterior on mobile v5, session 3 (plan §2 screens 6a–6n, 7, 8): About it, one card a screen, only for the ticked parts;
              the answers are the brief's `v2.wall` / `gableFill` / `windowType` / `garageCars` / `postKind` / `extraSizes` and the
              outside quick look's `colour` and `access`, as the desktop card writes them. */}
          {current.id === "a-walls" && outside.v2 && (
            <Options keyOf={key} name="ext-mat" value={outside.v2.wall.down} onPick={(m) => pickOutside({ v2: { ...outside.v2!, wall: { ...outside.v2!.wall, down: m } } })}
              options={WALL_MATERIALS.map((m) => ({ value: m, label: WALL_MATERIAL_LABEL[m], hint: m === "vertical_timber" ? "Usually stained, not painted" : null }))} />
          )}
          {current.id === "a-wallsUp" && outside.v2 && (
            <Options keyOf={key} name="ext-mat-up" value={outside.v2.wall.up ?? "same"} onPick={(m) => pickOutside({ v2: { ...outside.v2!, wall: { ...outside.v2!.wall, up: m === "same" ? null : m } } })}
              options={[{ value: "same" as const, label: "Same as downstairs", hint: null }, ...WALL_MATERIALS.map((m) => ({ value: m as WallMaterial | "same", label: WALL_MATERIAL_LABEL[m], hint: null }))]} />
          )}
          {current.id === "a-brick" && outside.v2 && (
            <Options keyOf={key} two name="ext-brick" value={outside.v2.wall.brickPainted} onPick={(v) => pickOutside({ v2: { ...outside.v2!, wall: { ...outside.v2!.wall, brickPainted: v } } })}
              options={[{ value: "yes" as const, label: "Yes, painted", hint: null }, { value: "no" as const, label: "No, bare brick", hint: null }]} />
          )}
          {current.id === "a-timber" && outside.v2 && (
            <Options keyOf={key} two name="ext-timber" value={outside.v2.wall.timberPainted ?? "no"} onPick={(v) => pickOutside({ v2: { ...outside.v2!, wall: { ...outside.v2!.wall, timberPainted: v } } })}
              options={[{ value: "no" as const, label: "Stained", hint: null }, { value: "yes" as const, label: "Painted", hint: null }]} />
          )}
          {current.id === "a-gable" && outside.v2 && (
            <Options keyOf={key} name="ext-gable" value={outside.v2.gableFill} onPick={(f) => pickOutside({ v2: { ...outside.v2!, gableFill: f } })}
              options={GABLE_FILL.map((o) => ({ value: o.value, label: o.label, hint: o.hint ?? null }))} />
          )}
          {current.id === "a-win" && outside.v2 && (
            <div className="wzm-opts two wzm-wins" role="group" aria-labelledby="wzm-h1" data-testid="ql-ext-win">
              {EXT_WINDOW_TYPES.map((o, i) => {
                const on = outside.v2!.windowType === o.value;
                const drawing = o.value === "casement" || o.value === "sash" || o.value === "colonial" || o.value === "winder" ? WINDOW_DRAWINGS[o.value] : null;
                return (
                  <button key={o.value} type="button" className={`wzm-opt ${on ? "on" : ""}`} aria-pressed={on} data-testid={`ql-ext-win-${o.value}`}
                    onClick={() => pickOutside({ v2: { ...outside.v2!, windowType: o.value } })}>
                    {drawing && <span className="wzm-win" aria-hidden="true">{drawing}</span>}
                    <span><span className="t">{o.label}</span>{o.hint && <span className="d">{o.hint}</span>}</span>
                    {key(i + 1)}
                  </button>
                );
              })}
            </div>
          )}
          {current.id === "a-garage" && outside.v2 && (
            <Options keyOf={key} two name="ext-garage" value={outside.v2.garageCars == null ? null : (String(outside.v2.garageCars) as "1" | "2")} onPick={(v) => pickOutside({ v2: { ...outside.v2!, garageCars: v === "2" ? 2 : 1 } })}
              options={[{ value: "1" as const, label: "Single", hint: null }, { value: "2" as const, label: "Double", hint: null }]} />
          )}
          {current.id === "a-posts" && outside.v2 && (
            <Options keyOf={key} name="ext-posts" value={outside.v2.postKind} onPick={(k) => pickOutside({ v2: { ...outside.v2!, postKind: k } })}
              options={POST_KIND.map((o) => ({ value: o.value, label: o.label, hint: o.value === "lace" ? "Lacework priced by your estimator" : null }))} />
          )}
          {current.id === "a-extras" && outside.v2 && <ExtraSizes v2={outside.v2} onChange={(v2) => onOutside({ v2 })} />}
          {current.id === "a-colours" && (
            <Options keyOf={key} name="ql-ext-colour" value={outside.colour} onPick={(colour) => pickOutside({ colour })}
              options={EXT_COLOURS.map((o) => ({ value: o.value, label: o.label, hint: o.hint ?? null }))} />
          )}
          {current.id === "a-access" && (
            <>
              <div className="wzm-chips" data-testid="ql-ext-access">
                {EXT_ACCESS.map((o) => {
                  const on = outside.access.includes(o.value);
                  return (
                    <button key={o.value} type="button" className={`wzm-chip ${on ? "on" : ""}`} aria-pressed={on} data-testid={`ql-ext-access-${o.value}`}
                      onClick={() => onOutside({ access: toggleAccess(outside.access, o.value) })}>{o.label}</button>
                  );
                })}
              </div>
              {outside.access.includes("lift") && (
                <p className="wzm-note" data-testid="ext-lift-note">Nothing for scaffolding or a lift is in this price. If the job needs one we quote it with you before we start, as a separate line — never a surprise on the invoice.</p>
              )}
            </>
          )}

          {/* Exterior on mobile v5, session 2 (plan §2 screens 5a–5d): Painting, one group a screen; the chips are the brief's parts
              (`togglePart`) and extras (`toggleExtra`); nothing is pre-ticked (C8b); the drawn house in the strip sweeps each tick in. */}
          {(current.id === "p-house" || current.id === "p-win" || current.id === "p-ver") && outside.v2 && (
            <>
              {/* the bare-brick note is About it's walls screen's grey line (R8: one grey line here) */}
              <div className="wzm-chips" data-testid={`ext-group-${current.id}`}>
                {paintScreenParts(current.id as PaintScreenId, outside.v2).map((p) => {
                  const on = outside.v2!.parts.includes(p);
                  return (
                    <button key={p} type="button" className={`wzm-chip ${on ? "on" : ""}`} aria-pressed={on} data-testid={`ext-part-${p}`} onClick={() => togglePaintPart(p)}>{PART_LABEL[p]}</button>
                  );
                })}
              </div>
            </>
          )}
          {current.id === "p-around" && outside.v2 && (
            <div className="wzm-chips" data-testid="ext-extras">
              {AROUND_EXTRAS.map((e) => {
                const on = outside.v2!.extras.includes(e);
                return (
                  <button key={e} type="button" className={`wzm-chip ${on ? "on" : ""}`} aria-pressed={on} data-testid={`ext-extra-${e}`}
                    onClick={() => { if (outside.v2) onOutside({ v2: toggleExtra(outside.v2, e) }); }}>{EXTRA_LABEL[e]}</button>
                );
              })}
            </div>
          )}

          {/* Exterior on mobile v5, session 4 (plan §2 screens 9a–9d): one screen per side; the answers are the brief's per-side
              `off` / `add` / `material` / `paint` through the desktop step's own helpers. */}
          {sideAt && outside.v2 && sideTypical && (
            <SideScreen v2={outside.v2} side={sideAt} t={sideTypical} onChange={(v2) => onOutside({ v2 })} onToggle={toggleSideChip}
              addOpen={addOpenFor === sideAt} onAddOpen={(o) => setAddOpenFor(o ? sideAt : null)} />
          )}

          {current.id === "details" && contact && (
            <>
              {/* Tom, 28 Oct 2026 (D17): the full name — first and last — never a first name alone. */}
              <label className="wzm-field"><span>Full name</span>
                <input value={contact.name} placeholder="First and last name" autoComplete="name" data-testid="gate-name" onChange={(e) => onContact({ ...contact, name: e.target.value })} /></label>
              <label className="wzm-field"><span>Mobile</span>
                <input type="tel" inputMode="tel" value={contact.phone} placeholder="04" autoComplete="tel" data-testid="gate-mobile" onChange={(e) => onContact({ ...contact, phone: e.target.value })} /></label>
              <label className="wzm-field"><span>Email</span>
                <input type="email" inputMode="email" value={contact.email} placeholder="For your quote" autoComplete="email" data-testid="gate-email" onChange={(e) => onContact({ ...contact, email: e.target.value })} /></label>
              {/* Tom, 5 Nov 2026: no marketing tick — the consent line is in the bar, above the button (go-live S4, M3) */}
            </>
          )}

          {current.id === "code" && otp && otpOn && (
            // "Wrong number? Change it" goes BACK to the details (24 Nov 2026): the handler only reset the code, so the link
            // left the customer on the code screen with a number they had just said was wrong
            <OtpCode otp={otp} on={{ ...otpOn, onChange: () => { otpOn.onChange(); if (sub > 0) setSub(sub - 1); } }} />
          )}

          {current.heading == null && <div className="wzm-generic">{renderStep()}</div>}

          {current.heading != null && error && <div className="wz-err" data-testid="ql-error">{error}</div>}
        </section>
  );

  // Go-live S4 (M3): the bar's height follows its contents (a reason line, the consent, the button) — the page's bottom
  // padding follows the bar, so nothing on the screen ever sits under it.
  const footRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = footRef.current, root = rootRef.current;
    if (!el || !root || typeof ResizeObserver === "undefined") return;
    const write = () => root.style.setProperty("--wzm-foot-h", `${Math.ceil(el.getBoundingClientRect().height)}px`);
    write();
    const ro = new ResizeObserver(write);
    ro.observe(el);
    return () => { ro.disconnect(); root.style.removeProperty("--wzm-foot-h"); };
  }, [showBar, current.id]);
  const foot = showBar && (
        <div className="wzm-foot" data-testid="wzm-foot" ref={footRef}>
          {whyNot && (!canContinue || busy) && <p className="wzm-why" data-testid="ql-why" role="status">{whyNot}</p>}
          {localWhy && !(whyNot && (!canContinue || busy)) && <p className="wzm-why" data-testid="ql-why" role="status">{localWhy}</p>}
          {/* Go-live S4 (M3): the consent line sits ABOVE the button, in the bar, so the button never covers it */}
          {current.id === "details" && <p className="wzm-note wzm-consent" data-testid="gate-consent">By entering these details you agree to receive pricing for your property from {brandFor(brand === "painthome" ? "painthome" : "home").name}, and we may contact you to discuss your quote. <a href="/privacy" target="_blank" rel="noopener">Privacy policy</a></p>}
          {/* Desktop one-press: Continue is never silently unavailable (UI refresh S1) — the missing answer is named */}
          {desktop && current.id === "rooms" && ticked === 0 && <p className="wzm-why" data-testid="ql-why" role="status">Tick at least one room, or add one.</p>}
          <button key={error ?? "ok"} type="button" className={`wzm-cta ${error ? "wz-shake" : ""}`} disabled={!ready || !canContinue || noSurfaces || busy || Boolean(otp?.busy)} data-testid="ql-next"
            onClick={() => {
              forgetScreenAtPageLoad(); pendingRef.current = "first";
              // Tom, 5 Nov 2026: Continue on the details texts the code (or learns the mobile is already verified and goes on)
              if (current.id === "details" && otpOn) {
                void otpOn.onBegin().then((r) => { if (r === "sent") setSub(sub + 1); else if (r === "verified") onNext(); });
                return;
              }
              if (current.id === "code" && otp && otpOn) { otpOn.onVerify(otp.code); return; }
              if (!last) { setSub(sub + 1); return; }
              onNext();
            }}>
            {busy || otp?.busy ? (step === "com_book" ? "Booking…" : current.id === "details" ? "Sending the code…" : "Working it out…") : barLabel}
          </button>
          {current.id === "details" && <p className="wzm-hint" data-testid="wzm-hint">We text you a code first</p>}
        </div>
  );

  if (desktop) {
    // The laptop: the question in the left column, the rail on the right — WizardApp draws the header pills over it.
    return (
      <div className="wz-stage wzm wzm--desk" data-testid="wzm" data-shell="desktop" data-mobile-screen={current.id} ref={rootRef}>
        <div className="wz-wrap wz-quick wz-pane" data-quick-step={current.heading != null ? step : undefined}>
          {resumed && (
            <div className="wz-resume" data-testid="wz-resume">
              <span>Welcome back — {resumed}. Everything you answered is still here.</span>
              <button type="button" className="wz-linkish" onClick={onStartAgain} data-testid="wz-start-again">Start again</button>
            </div>
          )}
          {!(first && !canBack) && (
            <button type="button" className="wzm-back wzm-back--desk" onClick={back} data-testid="wzm-back"><span aria-hidden="true">‹</span> Back</button>
          )}
          {screenSection}
          {foot}
          {current.id !== "code" && (
            <p className="wzm-keys" data-testid="wzm-keys">
              {autoNow
                ? <>{Array.from({ length: Math.min(9, optCount) }, (_, i) => <b key={i}>{i + 1}</b>)} choose · <b>←</b> back</>
                : <><b>Enter</b> {current.id === "details" ? "show my range" : "continue"} · <b>←</b> back</>}
            </p>
          )}
        </div>
        <aside className="wz-side" data-testid="ql-side" aria-label="Your job">
          <PictureCard step={step} quick={quick} outside={outside} suburb={desktop.suburb} rooms={planList} planPreviewUrl={desktop.planPreviewUrl} planPending={desktop.planPending}
            exteriorTypicals={exteriorTypicals} segmentName={null} live={live}
            onExtPart={outside.v2 ? (part) => togglePaintPart(part) : undefined} sideAt={sideAt ?? "front"} />
          <JobSoFar steps={steps} at={step} quick={quick} outside={outside} address={address.text} roomCount={ticked} segmentName={null} areaCount={0} briefCount={0}
            onGo={desktop.onGo} includeCurrent={sub > 0} />
          <TalkCard estimatorName={desktop.estimatorName} phone={desktop.phone} onBook={desktop.onBook} onMessage={desktop.onMessage} brand={brand} />
        </aside>
      </div>
    );
  }

  return (
    <div className="wzm" data-testid="wzm" data-shell="phone" data-mobile-screen={current.id} ref={rootRef}>
      <header className="wzm-head" data-testid="wzm-head">
        <button type="button" className="wzm-back" aria-label="Back" disabled={first && !canBack} onClick={back} data-testid="wzm-back">‹</button>
        <span className="wzm-logo">{logo}</span>
        <button type="button" className="wzm-contact" onClick={() => onContactOpen(current.id)} data-testid="wzm-contact">Contact</button>
      </header>
      <div className="wzm-bar" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <i style={{ width: `${pct}%` }} data-testid="wzm-bar" />
      </div>
      {/* §3 — the live strip: the thumbnail, the ribbon, and the sheet behind it. */}
      <MobileStrip state={picture} ribbon={ribbon} chips={sheetChips} onToggle={toggleSheetChip} elevation={elevation} />

      <main className={`wzm-main ${showBar ? "has-bar" : ""}`}>
        {resumed && (
          <div className="wz-resume" data-testid="wz-resume">
            <span>Welcome back — {resumed}. Everything you answered is still here.</span>
            <button type="button" className="wz-linkish" onClick={onStartAgain} data-testid="wz-start-again">Start again</button>
          </div>
        )}
        {/* `data-quick-step` names the step for the specs: on a screen of our own it is here; a step rendered as it is carries its own pane. */}
        {screenSection}
      </main>

      {foot}
    </div>
  );
}

/** The exterior brief's steps — a both job's second half. */
const EXTERIOR_STEPS = new Set<QuickLookStep>(["home", "paint", "about", "sides", "outside"]);
const JOB_LINE: Record<QuickLook["jobType"], string> = { interior: "Rooms, walls, ceilings, trims", exterior: "Walls, eaves, trims, doors", both: "Inside first, then outside" };
const CONDITION_WORDS: Record<QuickLook["condition"], { t: string; d: string }> = {
  good: { t: "Good, just tired", d: "Light sand and go" },
  wear: { t: "Some wear", d: "Scuffs, nail holes, the odd crack" },
  needs_work: { t: "Needs work", d: "Flaking, cracked plaster, water marks" },
};

/* The prototype's line icons, as they are. */
function JobIcon({ kind }: { kind: QuickLook["jobType"] }) {
  if (kind === "exterior") return <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 20h20M4 20V9l8-6 8 6v11" /><path d="M9 20v-5h6v5" /></svg>;
  if (kind === "both") return <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10l9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" /><path d="M12 3v18" /></svg>;
  return <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10l9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" /><path d="M9 21v-6h6v6" /></svg>;
}
function KindIcon({ kind }: { kind: QuickLook["propertyKind"] }) {
  if (kind === "townhouse") return <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 20V9l5-4 5 4v11M12 20V9l5-4 5 4v11" /></svg>;
  if (kind === "unit_apartment") return <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="1" /><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2" /></svg>;
  if (kind === "commercial") return <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21h18M4 21V8h16v13M4 8l2-4h12l2 4" /><path d="M9 21v-5h6v5" /></svg>;
  return <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11l9-8 9 8v9H3z" /></svg>;
}
function StoreyIcon({ two }: { two: boolean }) {
  return two
    ? <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9l9-6 9 6v12H3z" /><path d="M3 14h18" /></svg>
    : <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 13l9-7 9 7v7H3z" /></svg>;
}

/** Exterior on mobile v5 (S1), screen 3: the five size pills with the m² / bedroom hint (ExteriorHome's words). */
function SizeChoices({ v2, rows, onPick, keyOf = () => null }: { v2: ExteriorV2; rows: ReadonlyArray<ExteriorTypicalRow>; onPick: (v2: ExteriorV2) => void; keyOf?: (n: number) => ReactNode }) {
  return (
    <div className="wzm-opts" role="group" aria-labelledby="wzm-h1" data-testid="ql-ext-size">
      {SIZE_OPTIONS.map((o, i) => {
        const on = v2.sizeBand === o.value;
        return (
          <button key={o.value} type="button" className={`wzm-opt ${on ? "on" : ""}`} aria-pressed={on} data-testid={`ql-ext-size-${o.value}`}
            onClick={() => { const next = { ...v2, sizeBand: o.value }; onPick({ ...next, sides: reseedSides(next, rows) }); }}>
            <span><span className="t">{o.label}</span><span className="d">{o.hint}</span></span>
            {keyOf(i + 1)}
          </button>
        );
      })}
    </div>
  );
}

/** Exterior on mobile v5 (S1), screen 4: where it is in the row — only for a shape that usually shares a wall (ExteriorHome's options). */
function RowChoices({ v2, rows, onPick, keyOf = () => null }: { v2: ExteriorV2; rows: ReadonlyArray<ExteriorTypicalRow>; onPick: (v2: ExteriorV2) => void; keyOf?: (n: number) => ReactNode }) {
  const t = typicalFor(v2.propertyType, rows);
  const one = t.sharedSides.length === 1;
  const pick = (rowPosition: NonNullable<ExteriorV2["rowPosition"]>) => { const next = { ...v2, rowPosition }; onPick({ ...next, sides: reseedSides(next, rows) }); };
  const rows_: Array<[NonNullable<ExteriorV2["rowPosition"]>, string, string | null]> = [
    ["mid", one ? `Shares the ${t.sharedSides[0]} wall` : "In the middle of the row", one ? null : "Shares both sides"],
    ...(t.sharedSides.includes("left") ? [["left", "End of the row — left side open", null] as [NonNullable<ExteriorV2["rowPosition"]>, string, string | null]] : []),
    ...(t.sharedSides.includes("right") ? [["right", "End of the row — right side open", null] as [NonNullable<ExteriorV2["rowPosition"]>, string, string | null]] : []),
    ["both", "Stands alone", "All four sides"],
  ];
  return (
    <div className="wzm-opts" role="group" aria-labelledby="wzm-h1" data-testid="ql-ext-row">
      {rows_.map(([value, label, hint], i) => (
        <button key={value} type="button" className={`wzm-opt ${v2.rowPosition === value ? "on" : ""}`} aria-pressed={v2.rowPosition === value} data-testid={`ql-ext-row-${value}`} onClick={() => pick(value)}>
          <span><span className="t">{label}</span>{hint && <span className="d">{hint}</span>}</span>
          {keyOf(i + 1)}
        </button>
      ))}
    </div>
  );
}

/** Exterior on mobile v5 (S3): a single-choice About it screen — the brief's options as the phone's option tiles, advancing itself. */
function Options<T extends string>({ name, options, value, onPick, two = false, keyOf = () => null }: {
  name: string; options: ReadonlyArray<{ value: T; label: string; hint: string | null }>; value: T | null; onPick: (v: T) => void; two?: boolean;
  /** Desktop one-press: the key number for the nth card (a laptop only). */
  keyOf?: (n: number) => ReactNode;
}) {
  return (
    <div className={`wzm-opts ${two ? "two" : ""}`} role="group" aria-labelledby="wzm-h1" data-testid={name}>
      {options.map((o, i) => {
        const on = value === o.value;
        return (
          <button key={o.value} type="button" className={`wzm-opt ${on ? "on" : ""}`} aria-pressed={on} data-testid={`${name}-${o.value}`} onClick={() => onPick(o.value)}>
            <span><span className="t">{o.label}</span>{o.hint && <span className="d">{o.hint}</span>}</span>
            {keyOf(i + 1)}
          </button>
        );
      })}
    </div>
  );
}

/** Exterior on mobile v5 (S3), screen 6's sizes: a stepper per extra that takes one (the prototype's − N +), the defaults written on entry. */
function ExtraSizes({ v2, onChange }: { v2: ExteriorV2; onChange: (v2: ExteriorV2) => void }) {
  const rows = extraSizeRows(v2);
  const keys = rows.map((r) => r.key).join(",");
  useEffect(() => {
    const next = extraSizesWithDefaults(v2);
    if (next) onChange({ ...v2, extraSizes: next });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per set of extras on entering the screen; the taps write the rest
  }, [keys]);
  const set = (key: string, n: number) => onChange({ ...v2, extraSizes: { ...v2.extraSizes, [key]: Math.round(n * 10) / 10 } });
  return (
    <div className="wzm-steps" data-testid="ext-sizes">
      {rows.map((r) => {
        const value = v2.extraSizes[r.key] > 0 ? v2.extraSizes[r.key] : r.initial;
        return (
          <div className="wzm-step" key={r.key} data-testid={`ext-size-${r.key}`}>
            <div className="l">{r.label}<small>{r.unit}</small></div>
            <div className="stp">
              <button type="button" aria-label={`Less ${r.label.toLowerCase()}`} data-testid={`ext-size-${r.key}-minus`} onClick={() => set(r.key, Math.max(r.min, value - r.step))}>−</button>
              <b data-testid={`ext-size-${r.key}-value`}>{value}</b>
              <button type="button" aria-label={`More ${r.label.toLowerCase()}`} data-testid={`ext-size-${r.key}-plus`} onClick={() => set(r.key, Math.min(500, value + r.step))}>+</button>
            </div>
          </div>
        );
      })}
      {v2.extras.includes("wall") && (
        <div className="wzm-chips" data-testid="ext-wallmat">
          {([["brick", "Brick wall"], ["render", "Rendered wall"]] as const).map(([value, label]) => {
            const on = (v2.extraWallMaterial ?? "brick") === value;
            return <button key={value} type="button" className={`wzm-chip ${on ? "on" : ""}`} aria-pressed={on} data-testid={`ext-wallmat-${value}`} onClick={() => onChange({ ...v2, extraWallMaterial: value })}>{label}</button>;
          })}
        </div>
      )}
    </div>
  );
}

/** Exterior on mobile v5 (S4), screens 9a–9d: the side tabs, this side's parts, "+ Add something", its walls, and Not painting. */
function SideScreen({ v2, side, t, onChange, onToggle, addOpen, onAddOpen }: {
  v2: ExteriorV2; side: ExteriorSideKey; t: ReturnType<typeof typicalOf>; onChange: (v2: ExteriorV2) => void; onToggle: (p: ExteriorPart) => void;
  addOpen: boolean; onAddOpen: (open: boolean) => void;
}) {
  const sd = v2.sides[side];
  const on = new Set(partsOnSide(v2, side, t));
  const listed = sideListParts(v2, side, t);
  const addable = sideAddableParts(v2, side, t);
  const two = t.storeys === 2;
  const painted = Boolean(sd?.paint);
  const state = (k: ExteriorSideKey) => (k === side ? "now" : v2.sides[k] && !v2.sides[k]!.paint ? "np" : v2.sides[k]?.confirmed ? "done" : "todo");
  return (
    <>
      <div className="wzm-sidetabs" data-testid="wzm-sidetabs" aria-hidden="true">
        {EXTERIOR_SIDE_KEYS.map((k) => <span key={k} data-state={state(k)} data-testid={`wzm-side-${k}`}>{MOBILE_SIDE_SHORT[k]}</span>)}
      </div>
      {painted && (
        <>
          <div className="wzm-chips" data-testid="ext-side-parts">
            {listed.map((p) => (
              <button key={p} type="button" className={`wzm-chip ${on.has(p) ? "on" : ""}`} aria-pressed={on.has(p)} data-testid={`ext-sidepart-${p}`} onClick={() => onToggle(p)}>{PART_LABEL[p]}</button>
            ))}
            <button type="button" className="wzm-chip add" data-testid="ext-side-add-open" aria-expanded={addOpen} onClick={() => onAddOpen(!addOpen)}>{addOpen ? "Done adding" : "+ Add something"}</button>
          </div>
          {addOpen && (
            <div className="wzm-chips wzm-addchips" data-testid="ext-side-add">
              {addable.map((p) => (
                <button key={p} type="button" className="wzm-chip" aria-pressed={false} data-testid={`ext-side-addpart-${p}`} onClick={() => { onToggle(p); onAddOpen(false); }}>{PART_LABEL[p]}</button>
              ))}
              {addable.length === 0 && <span className="wzm-note">Everything is already on this side.</span>}
            </div>
          )}
          {/* Tom, 2 Nov 2026: the windows and doors are counted HERE, before the gate — the drawn house follows each tap (the thumbnail and the sheet). */}
          {sd && (on.has("windows") || on.has("doors") || on.has("posts")) && (
            <div className="wzm-steps" data-testid="ext-side-counts">
              {([["windows", "win", "Windows", sd.windows, 60], ["doors", "door", "Doors", sd.doors, 20], ["posts", "posts", "Posts / columns", sd.posts ?? postCount(sd.w), 40]] as const).filter(([k]) => on.has(k)).map(([k, id, label, value, max]) => (
                <div className="wzm-step" key={k} data-testid={`ext-side-${id}`}>
                  <div className="l">{label}<small>on this side</small></div>
                  <div className="stp">
                    <button type="button" aria-label={`Fewer ${label.toLowerCase()}`} disabled={value <= 0} onClick={() => onChange(setSideCounts(v2, side, { [k]: value - 1 }))}>−</button>
                    <b data-testid={`ext-side-${id}-n`}>{value}</b>
                    <button type="button" aria-label={`More ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(setSideCounts(v2, side, { [k]: value + 1 }))}>+</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {on.has("walls") && (
            <>
              <p className="wzm-qhead">{two ? "Downstairs walls on this side" : "Walls on this side"}</p>
              <div className="wzm-chips" data-testid="ext-side-mat">
                {WALL_MATERIALS.map((m) => {
                  const cur = sideMaterial(v2, side, t) === m;
                  return <button key={m} type="button" className={`wzm-chip ${cur ? "on" : ""}`} aria-pressed={cur} data-testid={`ext-side-mat-${m}`}
                    onClick={() => onChange(setSideMaterial(v2, side, m === (v2.wall.down ?? t.usualWalls) ? null : m))}>{WALL_MATERIAL_LABEL[m]}</button>;
                })}
              </div>
              {two && (
                <>
                  <p className="wzm-qhead">Upstairs walls on this side</p>
                  <div className="wzm-chips" data-testid="ext-side-matup">
                    {WALL_MATERIALS.map((m) => {
                      const cur = sideMaterial(v2, side, t, "up") === m;
                      const houseUp = v2.wall.up ?? v2.wall.down ?? t.usualWalls;
                      return <button key={m} type="button" className={`wzm-chip ${cur ? "on" : ""}`} aria-pressed={cur} data-testid={`ext-side-matup-${m}`}
                        onClick={() => onChange(setSideMaterial(v2, side, m === houseUp ? null : m, "up"))}>{WALL_MATERIAL_LABEL[m]}</button>;
                    })}
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
      <button type="button" className={`wzm-np ${painted ? "" : "on"}`} aria-pressed={!painted} data-testid="ext-side-np" onClick={() => onChange(setSidePaint(v2, side, !painted))}>
        <span>Not painting this side</span><i aria-hidden="true" />
      </button>
      {!painted && paintedSides(v2).length === 0 && <p className="wzm-note" data-testid="ext-sides-none">Every side is off — add at least one back.</p>}
    </>
  );
}

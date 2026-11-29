"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useAddressLookup, type AddressSuggestion, type PickedAddress } from "@/app/components/useAddressLookup";
import Chip from "./Chip";
import { goOutOfArea } from "@/app/components/outOfArea";
import { track } from "@/lib/analytics";
import type { Mode, Scope } from "@/lib/marketing/estimateLink";
import {
  GHOST_EXAMPLES, GHOST_GAP_MS, GHOST_START_DELAY_MS, applyGhostStep, ghostInitialFor, ghostSchedule, stopGhost,
  type GhostExample, type GhostState,
} from "@/lib/marketing/ghostEstimator";
import { useAudience } from "./Audience";

/**
 * The universal address field (brief §1, §4.2) — used in the hero, the
 * closing CTA and the project page. Residential and commercial are pushed
 * equally: the home/business choice is a pair of chips INSIDE the field,
 * never a page-level toggle.
 *
 * Tom's rule (4 Sep): this component knows nothing about the wizard. It
 * hands `onSubmit(address, mode, scope)` to the page, and the page decides
 * where to go and fires `see_price` before navigating.
 *
 * Suggestions come from the ONE lookup brain the wizard uses
 * (app/components/useAddressLookup) — never a second copy. Events fired
 * here carry `where` only; the typed text never leaves with an event (§5).
 *
 * `ghost` (hero only): the self-typing estimator. The schedule and state
 * machine are lib/marketing/ghostEstimator (tested); this plays it after
 * first paint, stops it for good the instant the visitor touches the field
 * or a chip, and never starts it under reduced motion.
 *
 * Paint Home (brief §4–5): `chips="scope"` shows Inside / Outside instead of
 * the home/business pair — a SCOPE (`interior | exterior`), residential
 * only, firing `scope_interior` / `scope_exterior`; the ghost lights the
 * example's scope chip the way it lights the mode chip elsewhere.
 */
export type FieldLabels = { placeholder?: string; button?: string; chipsLabel?: string; chipHome?: string; chipBusiness?: string; chipInterior?: string; chipExterior?: string };

export default function AddressField({
  where,
  showChips = false,
  chips = "mode",
  initialMode,
  ghost = false,
  examples,
  labels = {},
  onSubmit,
}: {
  where: "hero" | "bottom" | "project";
  showChips?: boolean;
  /** Which pair the chips are: the home/business intent (default) or Paint Home's inside/outside scope. */
  chips?: "mode" | "scope";
  /** Session 8: defaults to the site's audience (business site → business chip), still unlocked. */
  initialMode?: Mode;
  ghost?: boolean;
  /** Session 8 §4: the self-typing examples, from site content, this audience's mode only. */
  examples?: readonly GhostExample[];
  labels?: FieldLabels;
  /** `picked` (Tom, 25 Oct 2026): the resolved address when a suggestion was chosen or the top match resolved on submit — the hand-off carries its suburb and postcode. */
  onSubmit: (address: string, mode: Mode, scope: Scope, picked: PickedAddress | null) => void;
}) {
  const { audience } = useAudience();
  const restMode: Mode = initialMode ?? (audience === "business" ? "business" : "home");
  const list = examples && examples.length ? examples : GHOST_EXAMPLES.filter((e) => e.mode === restMode);
  const [value, setValue] = useState("");
  const [picked, setPicked] = useState<PickedAddress | null>(null);
  const [mode, setMode] = useState<Mode>(restMode);
  const [scope, setScope] = useState<Scope>("interior");
  const typedOnce = useRef(false);
  const { suggestions, open, setOpen, lookup, resolve } = useAddressLookup();
  const inputId = useId();

  // ---- the ghost loop -------------------------------------------------------
  const [g, setG] = useState<GhostState>(() => ghostInitialFor(restMode));
  const gRef = useRef<GhostState>(ghostInitialFor(restMode));
  const timers = useRef<number[]>([]);
  const stoppedRef = useRef(false);

  useEffect(() => {
    if (!ghost) return;
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const clearTimers = () => { timers.current.forEach((t) => window.clearTimeout(t)); timers.current = []; };
    const commit = (next: GhostState) => { gRef.current = next; setG(next); };
    const playExample = (index: number) => {
      if (stoppedRef.current || list.length === 0) return;
      const steps = ghostSchedule(list[index % list.length]);
      for (const step of steps) {
        timers.current.push(window.setTimeout(() => {
          if (stoppedRef.current) return;
          commit(applyGhostStep(gRef.current, step, list.length));
          if (step.kind === "clear") {
            timers.current.push(window.setTimeout(() => playExample(gRef.current.index), GHOST_GAP_MS));
          }
        }, step.at));
      }
    };
    // After first paint: the H1 is the LCP element and the loop must not delay it.
    timers.current.push(window.setTimeout(() => playExample(0), GHOST_START_DELAY_MS));
    return clearTimers;
    // `list` is the site's fixed example set for this render of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ghost]);

  function stopGhostNow() {
    if (!ghost || stoppedRef.current) return;
    stoppedRef.current = true;
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    const next = stopGhost(gRef.current, restMode);
    gRef.current = next; setG(next);
    setMode(restMode);
    track("ghost_stopped", { where });
  }

  // Stopped is a STATE (stopGhost sets status "stopped"); the ref is only for the timers.
  const ghosting = ghost && (g.status === "typing" || g.status === "result" || g.status === "fading");
  const shownValue = ghosting ? g.text : value;
  const shownMode: Mode = ghosting ? g.mode : mode;
  const shownScope: Scope = ghosting ? g.scope : scope;
  const resultOn = ghosting && g.status === "result" && g.result;

  function onChange(text: string) {
    stopGhostNow();
    setValue(text);
    setPicked(null);
    if (!typedOnce.current && text.trim()) {
      typedOnce.current = true;
      track("address_typed", { where });
    }
    lookup(text);
  }

  async function pick(s: AddressSuggestion) {
    const resolved = await resolve(s);
    // Tom, 29 Nov 2026: outside the operating area stops here, on the page with the map.
    if (resolved?.inServiceArea === false) { goOutOfArea(); return; }
    setValue(resolved ? resolved.address.formatted : [s.main, s.secondary].filter(Boolean).join(", "));
    setPicked(resolved?.address ?? null);
    track("address_selected", { where });
  }

  /**
   * Tom, 25 Oct 2026: See my price with words but no pick used to hand over
   * the words alone, and the wizard answered "We couldn't look that address
   * up". Now the top suggestion (when the list has one) is resolved first,
   * so the suburb and postcode travel with the address.
   */
  async function submit(scopeNow: Scope = scope) {
    let p = picked;
    let text = value.trim();
    if (!p && suggestions.length > 0) {
      const r = await resolve(suggestions[0]);
      if (r?.inServiceArea === false) { goOutOfArea(); return; }
      if (r) { p = r.address; text = r.address.formatted; setValue(text); setPicked(p); }
    }
    onSubmit(text, mode, scopeNow, p);
  }

  function choose(next: Mode) {
    stopGhostNow();
    setMode(next);
    track(next === "home" ? "mode_home" : "mode_business", { where });
  }
  function chooseScope(next: Scope) {
    stopGhostNow();
    setScope(next);
    track(next === "interior" ? "scope_interior" : "scope_exterior", { where });
    // Tom, 5 Nov 2026: with an address in the box, Inside / Outside IS the go — no second tap on See my price
    if (value.trim()) { setOpen(false); void submit(next); }
  }

  return (
    <>
      {/* Wizard mobile v5 §7: on a phone the hero's field stacks and the suggestions OVERLAY the chips
          (this wrapper is the positioning box there; `display: contents` everywhere else, so nothing moves). */}
      <div className="fieldwrap" data-testid={`fieldwrap-${where}`}>
      <form
        className={`field${ghosting && g.status === "typing" ? " typing" : ""}`}
        autoComplete="off"
        onPointerDown={stopGhostNow}
        onSubmit={(e) => {
          e.preventDefault();
          stopGhostNow();
          setOpen(false);
          void submit();
        }}
      >
        <svg className="pin" aria-hidden="true" width="18" height="22" viewBox="0 0 18 22" fill="none"><path d="M9 21s7-6.6 7-12A7 7 0 0 0 2 9c0 5.4 7 12 7 12Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/><circle cx="9" cy="9" r="2.6" stroke="currentColor" strokeWidth="1.8"/></svg>
        <input
          id={inputId}
          placeholder={ghosting ? "" : labels.placeholder || "Type your address"}
          aria-label="Address"
          data-ev="address_typed"
          data-ghosting={ghosting ? "true" : undefined}
          value={shownValue}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => { stopGhostNow(); if (suggestions.length) setOpen(true); }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
        />
        <button className="btn btn-cyan" type="submit" data-ev="see_price">{labels.button || "See my price →"}</button>
      </form>

      {ghost && (
        <div className={`ghost${resultOn ? " on" : ""}`} aria-hidden="true" data-testid="ghost-result">
          {g.result && (
            <>
              <span className="gaddr">{g.result.address}</span>
              <span className="garrow">→</span>
              <span className="gprice">{g.result.price}</span>
              <span className="gtime">{g.result.time}</span>
            </>
          )}
        </div>
      )}

      <div id={`${inputId}-suggest`} className={`suggest${open && suggestions.length ? " open" : ""}`} role="listbox" aria-label="Address suggestions">
        {open && suggestions.map((s) => (
          <button
            key={s.placeId}
            type="button"
            role="option"
            aria-selected={false}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void pick(s)}
          >
            <b>{s.main}</b>{s.secondary && <span> {s.secondary}</span>}
          </button>
        ))}
      </div>
      </div>

      {showChips && chips === "mode" && (
        <div className="chips" role="group" aria-label="This is">
          <span className="mono" style={{ color: "var(--color-muted)" }}>{labels.chipsLabel || "This is"}</span>
          <Chip pressed={shownMode === "home"} data-mode="home" data-ev="mode_home" onClick={() => choose("home")}>{labels.chipHome || "My home"}</Chip>
          <Chip pressed={shownMode === "business"} data-mode="business" data-ev="mode_business" onClick={() => choose("business")}>{labels.chipBusiness || "A business or property I manage"}</Chip>
        </div>
      )}
      {showChips && chips === "scope" && (
        <div className="chips" role="group" aria-label="Painting" data-testid="scope-chips">
          <span className="mono" style={{ color: "var(--color-muted)" }}>{labels.chipsLabel || "Painting"}</span>
          <Chip pressed={shownScope === "interior"} data-scope="interior" data-ev="scope_interior" onClick={() => chooseScope("interior")}>{labels.chipInterior || "Inside"}</Chip>
          <Chip pressed={shownScope === "exterior"} data-scope="exterior" data-ev="scope_exterior" onClick={() => chooseScope("exterior")}>{labels.chipExterior || "Outside"}</Chip>
        </div>
      )}
    </>
  );
}

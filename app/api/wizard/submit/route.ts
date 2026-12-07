import { NextResponse } from "next/server";
import { alertOfficeOfLeadDetails, welcomeOnRange } from "@/lib/estimates/autoChat";
import { leadIdentityFilter } from "@/lib/wizard/leadIdentity";
import { loadExteriorTypicals } from "@/lib/wizard/exterior-typicals-db";
import { parseAddressText } from "@/lib/wizard/addressText";
import { DEFAULT_BOOKING_RULES, speakWithUsFor } from "@/lib/visits/schedule";
import { paintHomeTier } from "@/lib/wizard/brand";
import { buildLeadSnapshot } from "@/lib/estimate/leadSnapshot";
import { recordLeadSnapshot } from "@/lib/estimate/leadRecord";
import { loadBookingRules } from "@/lib/visits/scheduleDb";
import { z } from "zod";
import { attributionSchema } from "@/lib/crm/attribution";
import { buildEvent, dedupeKey } from "@/lib/crm/events";
import { createHash } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getWizardActor } from "@/lib/supabase/guards";
import { mobileVerified, normaliseMobile } from "@/lib/wizard/otp";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildDraft, type DraftArea, type DraftResult } from "@/lib/extract/draft";
import { EXTERIOR_ALLOWANCES_KEY, exteriorAllowancesFrom } from "@/lib/wizard/exterior-allowances";
import { elevationReadSchema, mergeSitePlanWidths, sitePlanReadSchema, type SitePlanRead } from "@/lib/extract/elevation";
import { computeEnvelope, envelopeToAreaNodes, type ElevationRead } from "@/lib/extract/exterior";
import { extractionSchema } from "@/lib/extract/schema";
import { SCOPE_VERSION, type Alias, type ScopeRule } from "@/lib/extract/scope";
import type { DefectRate } from "@/lib/capture/commit";
import { adjustmentsFrom, loadPricingContext } from "@/lib/pricing/context";
import { PAINT_SYSTEMS_KEY, paintSystemsFrom } from "@/lib/pricing/systems";
import { applyWizardAnswers, filterSurfacesByTicks } from "@/lib/wizard/merge";
import { applyCupboardDefaults, type LooseBlock as LooseRoomBlock } from "@/lib/wizard/rooms-loop";
import { ceilingHeightFrom, wizardStateSchema, type WizardSurfaceKey } from "@/lib/wizard/state";
import { backfillTypicalSizes, commercialExtraction, markStarterProvenance, starterExtraction, starterRoomList, type TypicalSizeRow } from "@/lib/wizard/starter";
import { DEFAULT_SEGMENTS, commercialRoomList, commercialSurfaceKeys, isWarehouse, loadSegments, segmentByKey } from "@/lib/wizard/segments";
import { warehouseFloorArea, warehouseRoomList } from "@/lib/wizard/warehouse";
import { parseMeasuredTree, seedFromMeasuredTree, type MeasuredTree } from "@/lib/wizard/measured-tree";
import { commercialWidenFor } from "@/lib/wizard/commercial";
import { envelopeFor } from "@/lib/wizard/envelope";
import { pickedRooms } from "@/lib/wizard/some-rooms";
import { holdDaysFromSettings } from "@/lib/wizard/confirmation-actions";
import { applyOpenSpace, commercialPricingFrom, hourLoadingFor } from "@/lib/pricing/commercial";
import { ACCESS_ALLOWED_NOTE, applyConditionPricing, applyExteriorAnswers, type MeasuredSides } from "@/lib/wizard/exteriorAnswers";
import { defaultSidesLoop } from "@/lib/wizard/sides";
import { customerPayload, editorPayload } from "@/lib/wizard/view";
import { exteriorWhatWeDo, paintSystemsView } from "@/lib/wizard/systems-view";
import { resolveEstimator } from "@/lib/wizard/estimator";
import {
  GUARDRAIL_MESSAGES, answersFromState, bandsFromSettings, evaluateGuardrails, guardrailWhy,
  policyFromSettings, serviceAreaFromSettings, settingValue,
  underPctFor,
} from "@/lib/wizard/policy";
import { requiresSiteCheck } from "@/lib/wizard/ladder";
import { reportError } from "@/lib/monitoring/report";
import { inOperatingArea } from "@/lib/visits/operatingArea";
import { ensureAccountAndProperty } from "@/lib/accounts/link";
import { recordConsent } from "@/lib/accounts/consent";
import { reconcileRoomAllowances, type AllowanceBlock } from "@/lib/wizard/allowances";
import { builderContactFrom, upsertWizardContact } from "@/lib/wizard/contactCard";
import { isTestEmail, normaliseEmail } from "@/lib/accounts/identity";
import { sendMagicLink } from "@/lib/portal/auth";
import { automationOn, renderTemplate } from "@/lib/messaging/config";
import { loadMessaging } from "@/lib/messaging/load";
import { bypassesWizardLimits } from "@/lib/portal/limits";

/**
 * POST /api/wizard/submit — W2: wizard completion + extraction result merge
 * into a generated estimate.
 *
 * The same boundary as the apply route, held harder: the body is ANSWERS
 * only (the zod-validated wizard state). The tree is rebuilt here from the
 * STORED extraction readings (or the starter list), merged with the answers
 * by lib/wizard/merge, and priced by lib/pricing — a client cannot post a
 * room, a quantity or a price of its own choosing.
 *
 * Internal mode (Step 7): staff-gated, returns point price + margin.
 * The customer layer (Step 8) adds the email gate, range bands and
 * guardrails on top of this same route's plumbing.
 */

export const runtime = "nodejs";
export const maxDuration = 60;

const bodySchema = z.object({
  state: wizardStateSchema,
  /** 2.4: where this visitor came from, captured in the browser on arrival.
   *  Optional and best-effort — an estimate never fails over attribution. */
  attribution: attributionSchema.nullable().optional(),
});

export async function POST(request: Request) {
  // Identity FIRST — never parse or process a body for a caller we'd refuse.
  const supabase = await createClient();
  const actor = await getWizardActor(supabase);
  if (actor.kind === "none") return NextResponse.json({ error: "Staff only." }, { status: 403 });

  let raw: unknown;
  try { raw = await request.json(); } catch {
    return NextResponse.json({ error: "Bad JSON." }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      { error: issue?.message ?? "Invalid input.", path: issue?.path ?? [] },
      { status: 400 },
    );
  }
  const state = parsed.data.state;

  // Staff submit either mode (internal, or a customer-mode preview). An
  // anonymous customer submits ONLY customer mode, through the service
  // client — they hold no table access of their own.
  if (actor.kind === "customer" && state.mode !== "customer") {
    return NextResponse.json({ error: "Staff only." }, { status: 403 });
  }
  const user = actor.user;
  let db: SupabaseClient = supabase;
  if (actor.kind === "customer") {
    const svc = createServiceClient();
    if (!svc) return NextResponse.json({ error: "The estimate wizard isn't available just now." }, { status: 503 });
    db = svc;
  }

  // ---- rate limiting (real customers only, before any expensive work) ------
  const ipHash = createHash("sha256")
    .update(`${request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown"}::${process.env.WIZARD_IP_SALT ?? "pg-wizard"}`)
    .digest("hex").slice(0, 32);
  // 3a-6: a verified session email ALWAYS wins over whatever the client
  // typed — the magic link proved that inbox; a form field proves nothing.
  // On the staff path the contact block is the identity; on the customer path
  // it is their own verified email, then whatever they typed.
  const email = (actor.kind === "customer" && actor.verifiedEmail)
    ? actor.verifiedEmail
    : (state.customer?.email.trim().toLowerCase()
       || state.contact.email.trim().toLowerCase()
       || "");
  /**
   * Visit booking S6 (R5): under "details first" the range is NOT returned until
   * the gate is answered — full name, email and mobile. The version is the
   * SESSION's (frozen on its draft at first save, so a switch mid-session
   * changes nothing for it), never the browser's claim; a session with no
   * draft yet follows the current rule. Tested at the API, not just the page.
   */
  let gateVersion: "details_first" | "range_first" | null = null;
  if (actor.kind === "customer" && state.mode === "customer") {
    const { data: draftRow, error: draftErr } = await db.from("wizard_drafts").select("gate_version").eq("user_id", actor.user.id).is("converted_at", null).order("last_seen_at", { ascending: false }).limit(1).maybeSingle();
    if (draftErr) reportError(draftErr, { where: "wizard.submit.gateVersion", bestEffort: true });
    const recorded = (draftRow as { gate_version?: string | null } | null)?.gate_version;
    gateVersion = recorded === "details_first" || recorded === "range_first" ? recorded : (await loadBookingRules(db).catch(() => DEFAULT_BOOKING_RULES)).gateOrder;
    const gateDone = Boolean(state.contact.name.trim().length >= 2 && /.+@.+\..+/.test(state.contact.email.trim()) && state.contact.phone.replace(/\D/g, "").length >= 10);
    if (gateVersion === "details_first" && !gateDone && !actor.verifiedEmail) {
      return NextResponse.json({ error: "Enter your details to see your guide price.", code: "gate_required" }, { status: 409 });
    }
    /**
     * Tom, 5 Nov 2026: the price is shown only after the mobile is proven. The
     * code is sent and checked by /api/wizard/otp/* (migration 20270308); this
     * is the one place that refuses a submit without it. Staff and signed-in
     * portal customers never meet the gate, so never meet the code.
     */
    if (gateVersion === "details_first" && !actor.verifiedEmail) {
      const digits = normaliseMobile(state.contact.phone);
      const verified = digits ? await mobileVerified(db, actor.user.id, digits) : false;
      if (!verified) {
        return NextResponse.json({ error: "Enter the code we texted to your mobile to see your price.", code: "otp_required" }, { status: 409 });
      }
    }
    // A walk faster than the 2.5-second autosave debounce reaches the range
    // with no session row at all (the e2e drive does; a quick human can). The
    // gate report counts sessions, so the row is made here — without `state`,
    // which has exactly one writer (the draft route); the estimate carries the
    // answers. It is converted a few lines below like any other.
    if (!draftRow) {
      const now = new Date().toISOString();
      const { error: mkErr } = await db.from("wizard_drafts").insert({
        user_id: actor.user.id, gate_version: gateVersion,
        mode: state.customer?.propertyKind === "commercial" ? "business" : "home",
        job_type: state.jobType ?? null, suburb: state.customer?.suburb ?? null, postcode: state.customer?.postcode ?? null,
        ...(state.contact.name.trim() ? { name: state.contact.name.trim() } : {}),
        ...(email ? { email } : {}),
        ...(state.contact.phone.trim() ? { phone: state.contact.phone.trim() } : {}),
        last_screen: gateVersion === "details_first" ? "quick:gate" : "quick:reveal",
        ...(gateVersion === "details_first" ? { gate_shown_at: now } : {}),
        started_at: now, last_seen_at: now, bucket: "online_now",
      });
      if (mkErr) reportError(mkErr, { where: "wizard.submit.sessionRow", bestEffort: true });
    }
  }
  // The account's gates (§3): trade = unlimited; flags.unlimited = the
  // office unblock. Looked up by the identity email; missing table or no
  // account = standard limits.
  type LimitAccountRow = { account_type: "residential" | "trade"; flags: Record<string, unknown> | null };
  let limitAccount: LimitAccountRow | null = null;
  if (actor.kind === "customer" && email) {
    const { data: acctRow } = await db.from("accounts")
      .select("account_type, flags").eq("email", email).maybeSingle();
    // A named type, not `typeof limitAccount` — the typeof form re-reads the
    // NARROWED type (null at that point) and poisons every later use to never.
    limitAccount = (acctRow as LimitAccountRow | null) ?? null;
  }
  /**
   * C15 (§8.3): a quote on a MEASURED property seeds from the property's
   * tree — the estimator's confirmed rooms, sizes and surfaces — and asks
   * nothing that is already on file. Only the caller's own property counts:
   * a customer actor must be a member of the account the property belongs
   * to; the id alone grants nothing.
   */
  let measured: MeasuredTree | null = null;
  let measuredPropertyId: string | null = null;
  let measuredAccountId: string | null = null;
  if (state.jobType !== "exterior" && state.propertyId) {
    const { data: prop } = await db.from("properties")
      .select("id, account_id, measured_tree, measured_at").eq("id", state.propertyId).maybeSingle();
    if (prop?.id) {
      let own = actor.kind !== "customer";
      if (!own) {
        const { data: member } = await db.from("account_users")
          .select("account_id").eq("profile_id", user.id).eq("account_id", prop.account_id as string).maybeSingle();
        own = member != null;
      }
      if (own) {
        measured = parseMeasuredTree(prop.measured_tree, prop.measured_at as string | null);
        measuredPropertyId = prop.id as string;
        measuredAccountId = (prop.account_id as string | null) ?? null;
        // The property's account is the one this quote belongs to — its
        // gates (trade = unlimited, the trade sign-off) apply whatever email
        // the member signed in with.
        if (measuredAccountId) {
          const { data: owner } = await db.from("accounts").select("account_type, flags").eq("id", measuredAccountId).maybeSingle();
          if (owner) limitAccount = owner as LimitAccountRow;
        }
      }
    }
  }

  // Trade actors (account_type only — the flags.unlimited unblock lifts
  // LIMITS, never the commercial handoff) price commercial work on the
  // visit tier instead of handing off (28 Aug: the commercial portal was
  // handing its own vetted users off).
  const tradeActor = limitAccount?.account_type === "trade";
  if (actor.kind === "customer" && !bypassesWizardLimits(limitAccount)) {
    const { data: limitRow } = await db.from("settings").select("value").eq("key", "wizard_limits").maybeSingle();
    const limits = (limitRow?.value ?? {}) as { maxEstimatesPerVisitor?: number; holdMessage?: string };
    const max = typeof limits.maxEstimatesPerVisitor === "number" ? limits.maxEstimatesPerVisitor : 2;
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    // Tom, 2 Nov 2026: the cap blocks the SAME visitor with the SAME details — a visitor who gave an email is
    // identified by that email alone; the IP hash identifies only an emailless run (⚑1 phase 2: a desktop range
    // read before any details). Counting `email OR ip_hash` put a new customer on a shared connection — or the same
    // person with new details — against the first run's count. `lib/wizard/leadIdentity.ts` is the one filter.
    const { count, error: countError } = await db.from("wizard_leads")
      .select("id", { count: "exact", head: true })
      .or(leadIdentityFilter(email, ipHash))
      .neq("outcome", "rate_limited")
      .gte("created_at", since);
    if (countError) {
      // A guard that cannot see its evidence refuses; it never assumes zero.
      reportError(countError, { where: "wizard.submit.rateLimitCount" });
      return NextResponse.json({ error: "The estimate wizard isn't available just now." }, { status: 503 });
    }
    if ((count ?? 0) >= max) {
      await db.from("wizard_leads").insert({
        user_id: user.id, email, ip_hash: ipHash,
        suburb: state.customer?.suburb ?? null, postcode: state.customer?.postcode ?? null,
        job_type: state.jobType, outcome: "rate_limited", reasons: ["rate_limited"],
      }).then((r) => { if (r.error) reportError(r.error, { where: "wizard.leads.rateLimited", bestEffort: true }); });
      return NextResponse.json({
        outcome: "rate_limited",
        message: limits.holdMessage ?? "Looks like you're busy — talk to us and we'll set you up properly.",
      }, { status: 429 });
    }
  }

  const [{ data: rulesRows }, { data: aliasRows }, { data: defectRows }, { data: typicalRows }] = await Promise.all([
    db.from("room_type_scope_rules").select("room_type, surface_type, is_option, requires_confirm, notes").eq("version", SCOPE_VERSION),
    db.from("room_name_aliases").select("alias, room_type").eq("version", SCOPE_VERSION),
    db.from("defect_prep_rates").select("defect_type, unit, hours_sev1, hours_sev2, hours_sev3").eq("version", SCOPE_VERSION),
    db.from("room_type_defaults").select("room_type, typical_length_m, typical_width_m").eq("version", 3),
  ]);
  const rules = (rulesRows ?? []) as ScopeRule[];
  const aliases = (aliasRows ?? []) as Alias[];
  const defectRates = (defectRows ?? []) as DefectRate[];
  const typicals = (typicalRows ?? []) as TypicalSizeRow[];
  /**
   * C12: a commercial job's rooms come from its SEGMENT ROW (counts × typicals
   * and the also-areas), so the row is loaded here and read by the extraction,
   * the ladder (`answersFromState`) and the reveal's widening alike — one read,
   * one truth. A key the table does not know is a 400, never a guess.
   */
  const isCommercialJob = state.customer?.propertyKind === "commercial" && state.commercial != null;
  const segments = isCommercialJob ? await loadSegments(db) : DEFAULT_SEGMENTS;
  const segment = isCommercialJob ? segmentByKey(segments, state.commercial!.segment) : null;
  if (isCommercialJob && !segment) {
    return NextResponse.json({ error: "We don't recognise that kind of place — pick the closest one again." }, { status: 400 });
  }

  const height = ceilingHeightFrom(state.details.ceilingHeight);
  const warnings: string[] = [];
  const areas: DraftArea[] = [];
  const skipped: DraftResult["skipped"] = [];
  const deferred: DraftResult["deferred"] = [];
  let assumedCount = 0;
  let nextId = 1;
  const sourceIds: string[] = [];
  const appliedRunIds: string[] = [];
  let planSourcePath: string | null = null;
  /** Defect observations that actually reached the stored readings — the
   * server's own evidence, never the client's photo count. */
  let observedDefects = 0;
  /** E2: elevation/site-plan readings gathered from facade runs and from
   * plan pages the classifier routed to the exterior readers. */
  const elevationReads: ElevationRead[] = [];
  let sitePlanRead: SitePlanRead | null = null;
  let facadeSourceId: string | null = null;
  let facadeSourcePath: string | null = null;

  const wantsInterior = state.jobType !== "exterior";

  if (!wantsInterior) {
    // Exterior-only: the envelope is measured from its own sources (E1 rule),
    // and the drafting routes for it are still to be wired. The estimate is
    // created empty with the site-check deferral carrying the work forward.
  } else if (measured) {
    // ---- C15: the measured tree, as the seed --------------------------------
    const seeded = seedFromMeasuredTree(measured, () => nextId++);
    areas.push(...seeded);
    if (seeded.length === 0) {
      warnings.push("The property's file holds no inside rooms — the rooms were seeded from scratch.");
    }
  } else if (segment && state.commercial && isWarehouse(segment)) {
    // ---- C13: the warehouse pattern — one floor, the offices, the flags ----
    const commercialPricing = commercialPricingFrom(settingValue((await loadPricingContext(db)).settings, "commercial_pricing"));
    const floor = warehouseFloorArea(() => nextId++, state.commercial, commercialPricing);
    areas.push(floor.area);
    deferred.push(...floor.deferred);
    const rooms = warehouseRoomList(state.commercial, segmentByKey(segments, "office"));
    if (rooms.length) {
      const x = commercialExtraction(rooms, { heightM: null, windows: false });
      const draft = buildDraft(x, rules, aliases, { startId: nextId, defectRates });
      markStarterProvenance(draft.areas);
      areas.push(...draft.areas);
      skipped.push(...draft.skipped);
      deferred.push(...draft.deferred);
      assumedCount += draft.assumedCount;
    }
    assumedCount += 1;
  } else if (segment && state.commercial) {
    // ---- C12: the commercial starter — counts × typicals, the open space ----
    const rooms = commercialRoomList(segment, state.commercial);
    const priced = rooms.filter((r) => !r.outside);
    const x = commercialExtraction(priced, {
      heightM: height.assumed ? null : height.heightM,
      windows: state.surfaces.includes("windows"),
    });
    const draft = buildDraft(x, rules, aliases, { startId: nextId, defectRates });
    markStarterProvenance(draft.areas);
    // §4.12: the open areas' ceilings (only plaster is painted), their wall
    // height in height mode, and one EWP line above the threshold.
    const commercialPricing = commercialPricingFrom(settingValue((await loadPricingContext(db)).settings, "commercial_pricing"));
    const flagged = applyOpenSpace(draft.areas, {
      openNames: new Set(priced.filter((r) => r.open).map((r) => r.name)),
      ceiling: state.commercial.ceiling,
      mode: segment.config.openMode ?? "size",
      height: state.commercial.openHeight,
      pricing: commercialPricing,
    });
    areas.push(...draft.areas);
    skipped.push(...draft.skipped);
    deferred.push(...draft.deferred, ...flagged);
    // An also-area configured as outside is a flag for the estimator, never
    // a price — every commercial exterior is priced on site.
    for (const r of rooms.filter((r) => r.outside)) {
      deferred.push({ room: r.name, areaId: null, count: 1, kind: "commercial_outside", what: `${r.name} — outside`, needs: "outside areas are priced on site, never from a form" });
    }
    // A ticked surface with no rate (handrails, pinboard surrounds, a sprayed
    // exposed ceiling) is named for the estimator rather than guessed at.
    for (const label of commercialSurfaceKeys(segment, state.commercial).unmapped) {
      deferred.push({ room: "Whole job", areaId: null, count: 1, kind: "commercial_surface", what: label, needs: "no rate for this yet — your estimator prices it with the estimate" });
    }
    assumedCount += draft.assumedCount;
  } else if (state.noPlan || state.planRunIds.length === 0) {
    // ---- no-plan path: the starter list from the quick basics --------------
    if (!state.basics) {
      return NextResponse.json({ error: "The quick basics are needed when there is no floorplan." }, { status: 400 });
    }
    // 14 Sep: "Some rooms" — only the rooms the customer ticked are seeded.
    // Tom, 14 Sep (evening): the confirm step's ticks decide the starter rooms for every preset.
    const list = state.quickLook?.rooms
      ? pickedRooms(starterRoomList(state.basics), state.quickLook.rooms)
      : starterRoomList(state.basics);
    const x = starterExtraction(list, typicals, {
      heightM: height.assumed ? null : height.heightM,
      bedrooms: state.basics.bedrooms,
      sizeBand: state.basics.sizeBand,
    });
    const draft = buildDraft(x, rules, aliases, { startId: nextId, defectRates });
    markStarterProvenance(draft.areas);
    areas.push(...draft.areas);
    skipped.push(...draft.skipped);
    deferred.push(...draft.deferred);
    assumedCount += draft.assumedCount;
  } else {
    // ---- plan path: rebuild from the stored readings, one run per page -----
    const { data: runs } = await db
      .from("extraction_runs")
      .select("id, status, created_by, raw_output, estimate_sources ( id, storage_path, estimate_id )")
      .in("id", state.planRunIds);

    for (const runId of state.planRunIds) {
      const run = (runs ?? []).find((r) => r.id === runId);
      if (!run) { warnings.push("One uploaded page could not be found and was skipped."); continue; }
      // OWNERSHIP: the service client bypasses RLS, so a customer's runs must
      // be checked against the actor here - same rule as the read route. A
      // guessed or leaked run UUID must never surface someone else's plan.
      if (actor.kind === "customer" && (run as { created_by?: string | null }).created_by !== user.id) {
        warnings.push("One uploaded page could not be found and was skipped.");
        continue;
      }
      if (run.status === "applied") { warnings.push("One page was already applied to another estimate and was skipped."); continue; }

      const source = (run as unknown as {
        estimate_sources: { id: string; storage_path: string; estimate_id: string | null } | null;
      }).estimate_sources;
      // A source already pinned to another estimate is never claimed — its
      // file belongs to that estimate (and is deleted with it).
      if (source?.estimate_id) {
        warnings.push("One page belongs to another estimate and was skipped.");
        continue;
      }

      if (!run.raw_output) { warnings.push("One page had not finished reading and was skipped."); continue; }
      const reading = extractionSchema.safeParse(run.raw_output);
      if (!reading.success) {
        // Not a floorplan reading — the classifier may have routed this page
        // to the E2 exterior readers instead. Their output feeds the envelope.
        const sp = sitePlanReadSchema.safeParse(run.raw_output);
        if (sp.success) {
          if (!sitePlanRead || sp.data.confidence > sitePlanRead.confidence) sitePlanRead = sp.data;
          if (source) sourceIds.push(source.id);
          appliedRunIds.push(run.id);
          continue;
        }
        const el = elevationReadSchema.safeParse(run.raw_output);
        if (el.success) {
          elevationReads.push(el.data);
          if (source) sourceIds.push(source.id);
          appliedRunIds.push(run.id);
          continue;
        }
        warnings.push("One page's reading was unusable and was skipped.");
        continue;
      }

      if (source) {
        sourceIds.push(source.id);
        if (!planSourcePath) planSourcePath = source.storage_path;
      }

      // The stated height overrides the reading for every room (Tom's rule:
      // asked once, applied everywhere). "Not sure" keeps whatever the plan
      // printed — usually nothing, which assumes 2.4 m and tags H.
      const withHeight = height.assumed
        ? reading.data
        : { ...reading.data, ceiling_height_m: height.heightM };

      observedDefects += reading.data.defect_observations?.length ?? 0;

      const draft = buildDraft(withHeight, rules, aliases, {
        startId: nextId, sourceId: source?.id ?? null, defectRates,
        holdGarage: true, // Tom, 14 Sep (item 23)
        planRead: true, // Tom, 7 Oct 2026: carport / sauna / store never come off a plan
      });
      areas.push(...draft.areas);
      skipped.push(...draft.skipped);
      deferred.push(...draft.deferred);
      assumedCount += draft.assumedCount;
      appliedRunIds.push(run.id);
      nextId = Math.max(nextId, ...areas.flatMap((a) => [a.id, ...a.surfaces.map((s) => s.id)])) + 1;
    }

    if (areas.length === 0 && state.jobType !== "exterior") {
      return NextResponse.json(
        { error: "Nothing could be generated from the uploaded plan.", skipped, warnings },
        { status: 422 },
      );
    }
    // Plan-read rooms are often undimensioned (WC, bathroom, laundry): pre-size
    // them from their typicals, flagged to confirm (features #4 + #5).
    backfillTypicalSizes(areas, typicals);
    // Tom, 14 Sep (evening): the confirm step's ticks — a room the customer
    // unticked never reaches the price. A filter that would empty the list is ignored.
    if (state.quickLook?.rooms && state.jobType !== "exterior") {
      const keep = new Set(state.quickLook.rooms.map((n) => n.toLowerCase()));
      const kept = areas.filter((a) => a.type === "Exterior" || keep.has(String(a.name).toLowerCase()));
      if (kept.some((a) => a.type !== "Exterior")) {
        const dropped = new Set(areas.filter((a) => !kept.includes(a)).map((a) => a.id));
        areas.splice(0, areas.length, ...kept);
        for (let i = deferred.length - 1; i >= 0; i--) if (deferred[i].areaId != null && dropped.has(Number(deferred[i].areaId))) deferred.splice(i, 1);
      }
    }
  }
  // Tom, 14 Sep (evening): rooms added on the confirm step — a type and a name, sized from the typicals.
  if (state.addedRooms.length && state.jobType !== "exterior") {
    // Tom, 15 Sep: "I am only able to add 1 room". The ids were handed out
    // from a counter that had not moved past the starter rooms, so the added
    // rooms arrived carrying the same ids as Bed 1 and Bed 2 — the second one
    // shared a card id with an existing room and could never be confirmed.
    nextId = Math.max(nextId, ...areas.flatMap((a) => [a.id, ...a.surfaces.map((s) => s.id)])) + 1;
    const x = starterExtraction(
      state.addedRooms.map((r) => ({ name: r.name, roomType: r.roomType, storey: "Ground" as const })),
      typicals,
      { heightM: height.assumed ? null : height.heightM, bedrooms: state.basics?.bedrooms ?? 0, sizeBand: state.basics?.sizeBand ?? null },
    );
    const draft = buildDraft(x, rules, aliases, { startId: nextId, defectRates });
    markStarterProvenance(draft.areas);
    areas.push(...draft.areas);
    deferred.push(...draft.deferred);
    assumedCount += draft.assumedCount;
    nextId = Math.max(nextId, ...areas.flatMap((a) => [a.id, ...a.surfaces.map((s) => s.id)])) + 1;
  }

  // ---- facade photos: elevation readings for the envelope (E2) -------------
  const facadeSourceIds: string[] = [];
  if (state.facadeRunIds.length) {
    const { data: facadeRuns } = await db
      .from("extraction_runs")
      .select("id, status, created_by, raw_output, estimate_sources ( id, storage_path, estimate_id )")
      .in("id", state.facadeRunIds);
    for (const run of facadeRuns ?? []) {
      // Same ownership rule as the plan runs above.
      if (actor.kind === "customer" && (run as { created_by?: string | null }).created_by !== user.id) {
        warnings.push("One facade photo could not be found and was skipped.");
        continue;
      }
      const source = (run as unknown as {
        estimate_sources: { id: string; storage_path: string; estimate_id: string | null } | null;
      }).estimate_sources;
      if (source?.estimate_id) { warnings.push("One facade photo belongs to another estimate and was skipped."); continue; }
      if (source) {
        facadeSourceIds.push(source.id);
        if (!facadeSourceId) { facadeSourceId = source.id; facadeSourcePath = source.storage_path; }
      }
      const parsedEl = run.raw_output ? elevationReadSchema.safeParse(run.raw_output) : { success: false as const };
      if (parsedEl.success) {
        elevationReads.push(parsedEl.data);
        appliedRunIds.push(run.id as string);
      } else if (state.jobType !== "interior") {
        warnings.push("One facade photo hasn't been read yet — its wall stays a site measurement.");
      }
    }
  }

  nextId = areas.length
    ? Math.max(...areas.flatMap((a) => [a.id, ...a.surfaces.map((s) => s.id)])) + 1
    : 1;

  // The damage-photo count is a client claim; the readings are the evidence.
  // If the photos never made it into the defect reader (upload failed, or the
  // no-plan path had no run to attach them to), the merge must raise the
  // "damage to price" deferral rather than trust the count.
  const effectiveState = state.details.damageTier >= 2 && state.details.damagePhotoCount > 0 && observedDefects === 0
    ? { ...state, details: { ...state.details, damagePhotoCount: 0 } }
    : state;
  if (effectiveState !== state) {
    warnings.push("The damage photos didn't reach the defect reader — the damage is flagged for review instead.");
  }

  // ---- the wizard's answers, applied over the drafted tree -----------------
  // Tom's coat/prep table rides in from Settings (⚑2 — every number in the
  // derivation is his to change without a deploy). loadPricingContext is
  // cached and is awaited again below for the pricing itself, so this costs
  // nothing but has to happen HERE: the merge is where coats are stamped.
  const paintSystems = paintSystemsFrom(
    settingValue((await loadPricingContext(db)).settings, PAINT_SYSTEMS_KEY),
  );
  const merged = applyWizardAnswers(
    { areas, skipped, assumedCount, deferred }, effectiveState, () => nextId++, paintSystems,
  );

  if (merged.areas.length === 0 && wantsInterior) {
    return NextResponse.json(
      { error: "Every room was skipped — nothing is left to price.", skipped: merged.skipped, warnings },
      { status: 422 },
    );
  }

  // ---- E2: the exterior envelope, measured from its own sources ------------
  // Elevation photos (+ site-plan edge widths) -> computeEnvelope. What
  // measures becomes priced Exterior nodes; what doesn't stays deferred and
  // the job carries requires_site_check — never derived from interior rooms.
  const wantsExterior = state.jobType !== "interior";
  const tickedSurfaces = new Set<WizardSurfaceKey>(effectiveState.surfaces);
  let envelope: ReturnType<typeof computeEnvelope> | null = null;
  if (wantsExterior && (elevationReads.length > 0 || sitePlanRead)) {
    envelope = computeEnvelope(mergeSitePlanWidths(elevationReads, sitePlanRead));
    // A2: the page-2 ticks govern the envelope's lines too — an unticked
    // substrate (gutters not being done) never becomes a priced line.
    const envNodes = filterSurfacesByTicks(
      envelopeToAreaNodes(envelope, () => nextId++, facadeSourceId),
      tickedSurfaces,
    );
    if (envNodes.length) {
      merged.areas.push(...envNodes);
      // Specific deferrals replace the blanket "exterior envelope" one.
      merged.deferred = merged.deferred.filter((d) => d.what !== "exterior envelope");
    }
    for (const el of envelope.elevations) {
      for (const d of el.deferred) {
        merged.deferred.push({
          room: `Exterior - ${el.name}`, areaId: null, what: d.what, count: 1, needs: d.needs,
          ...(/width measurement required/i.test(d.needs) ? { kind: "exterior_width" } : {}),
        });
      }
    }
    // Segment-level site-check entries are covered above; the whole-house
    // verdict is a structured field, not a string prefix to sniff.
    if (envelope.wholeHouseCheck) {
      merged.deferred.push({ room: "Exterior", areaId: null, what: "site check", count: 1, needs: envelope.wholeHouseCheck });
    }
  }

  // The exterior scaffold + answers, shared with the DRAFT pricer (C15 step
  // 3): lib/wizard/exteriorAnswers.ts is the one place "storeys give every
  // side its height" lives, so a drop-out is valued by the same rules as the
  // estimate they would have received.
  // What the sources DID read, side by side, for any elevation the envelope
  // could not price (a height without a width, an edge without a photo).
  // These beat the typical-size constants in applyExteriorAnswers.
  const measuredSides: MeasuredSides = {};
  const sideOf = (el: string): keyof MeasuredSides | null => (el === "rear" ? "back" : el === "front" || el === "left" || el === "right" ? el : null);
  if (sitePlanRead) {
    for (const e of sitePlanRead.edges) {
      const k = sideOf(e.side);
      if (k && e.lengthM != null && e.basis !== "none" && e.confidence >= 0.6 && !measuredSides[k]?.L) measuredSides[k] = { ...measuredSides[k], L: e.lengthM };
    }
  }
  for (const r of elevationReads) {
    const k = sideOf(r.elevation);
    if (!k) continue;
    const h = Math.max(0, ...r.cladding.filter((c) => c.heightM != null && c.heightBasis !== "none" && c.confidence >= 0.6).map((c) => c.heightM as number));
    if (h > 0 && !measuredSides[k]?.H) measuredSides[k] = { ...measuredSides[k], H: Math.round(h * 10) / 10 };
  }
  // The rate card and Settings are needed by the exterior allowances below as
  // well as by the pricing that follows, so the context loads first.
  const [ctx, exteriorTypicals] = await Promise.all([loadPricingContext(db), loadExteriorTypicals(db, "wizard.submit.exteriorTypicals")]);
  applyExteriorAnswers(
    merged, effectiveState, () => nextId++, tickedSurfaces, measuredSides,
    // ⚑ My proposed figures until Tom's own land — Settings → Estimates →
    // Exterior access. Every job that uses one is flagged for correction.
    exteriorAllowancesFrom(settingValue(ctx.settings, EXTERIOR_ALLOWANCES_KEY)),
    exteriorTypicals,
  );

  // Tom, 31 Aug: condition answers PRICE from the first reveal — the same
  // modifier/allowance the loop's Condition card applies, applied up front so
  // the opening number is the worst case, not a jump at the end.
  const conditionModSel = applyConditionPricing(merged, effectiveState, () => nextId++, ctx);
  // Tom, 7 Sep: the engine's own per-room allowances (colour match, ceilings only).
  merged.areas = reconcileRoomAllowances(merged.areas as unknown as AllowanceBlock[], { tier: effectiveState.condition.tier, rateItems: ctx.rateItems }, () => nextId++).blocks as unknown as typeof merged.areas;
  // Tom, 7 Oct 2026: cupboards start answered — kitchen / vanity / laundry No, robe doors Yes.
  merged.areas = applyCupboardDefaults(merged.areas as unknown as LooseRoomBlock[], new Set(ctx.rateItems.map((r) => r.code)), () => nextId++) as unknown as typeof merged.areas;

  // The exterior loop's Condition & access card: the paintwork arrives
  // pre-answered only when the wizard asked it (it does not on the drawn
  // house); rot was never asked. Tom, 21 Oct (item 11): ACCESS IS ASKED in the
  // editor — it used to arrive pre-answered "none" from About it's default, so
  // the card settled after the rot and nobody was ever asked about access.
  // The wizard's own access answer still prices its allowance in the tree.
  const ext = effectiveState.exterior;
  const sidesLoopSeed = (effectiveState.jobType !== "interior" && ext)
    ? {
        ...defaultSidesLoop(),
        cond: {
          cond: ext.condition ?? null,
          rot: null,
          acc: null,
        },
        // A deck/fence/pergola ticked in the wizard already answers the
        // loop's "anything freestanding?" card.
        ...(Object.values(ext.extras).some((v) => v === true) || ext.targets.some((t) => t !== "house") ? { extrasAns: "some" as const } : {}),
      }
    : null;

  // Tom, 7 Sep: the wizard's contact lands on the estimate's Contact card AND
  // in Contacts — automatically, for every customer run with a name or email.
  const wizardContact = state.mode === "customer" && (state.contact.name.trim() || state.contact.email.trim())
    ? builderContactFrom({
        name: state.contact.name, email: email || state.contact.email, phone: state.contact.phone,
        address: state.address ? { street: state.address.street, suburb: state.address.suburb, state: state.address.state, postcode: state.address.postcode } : null,
      })
    : null;
  if (wizardContact) {
    const contactId = await upsertWizardContact(db, wizardContact);
    if (contactId) wizardContact.id = contactId;
  }

  const commercialLoading = segment && state.commercial
    ? hourLoadingFor({ hours: state.commercial.hours, occ: state.commercial.occ, operating: isWarehouse(segment) && state.commercial.operating }, commercialPricingFrom(settingValue(ctx.settings, "commercial_pricing")))
    : 1;
  const accessPriced = state.jobType !== "interior" && !!state.exterior
    && (state.exterior.storeys === "double" || state.exterior.access.some((a) => a === "steep" || a === "tight"));
  const builderState: Record<string, unknown> = {
    blocks: merged.areas,
    aiDeferred: merged.deferred,
    ...(wizardContact ? { contact: wizardContact } : {}),
    ...(Object.keys(conditionModSel).length ? { modSel: conditionModSel } : {}),
    // Tom, 15 Sep: access was priced (second storey, steep block, tight
    // access) → the work order's access note starts with the allowance line.
    ...(accessPriced ? { accessNote: ACCESS_ALLOWED_NOTE } : {}),
    ...(sidesLoopSeed ? { sidesLoop: sidesLoopSeed } : {}),
    // C12 (§4.14): the commercial loading — one multiplier on production
    // hours, from the hours and occupied answers and the Settings row. Absent
    // on every residential estimate, so nothing there changes.
    ...(commercialLoading !== 1 ? { hourLoading: commercialLoading } : {}),
    ...(segment && state.commercial ? {
      commercial: { segment: segment.key, name: segment.name, hours: state.commercial.hours, occ: state.commercial.occ, hourLoading: commercialLoading },
    } : {}),
    // A1: a picked Places address flows straight onto the estimate document
    // (the builder's Job Address card), in the builder's own shape.
    ...(state.address ? {
      jobAddress: {
        address: state.address.street,
        city: state.address.suburb,
        state: state.address.state,
        postal: state.address.postcode,
      },
    } : state.customer?.suburb || state.customer?.postcode ? {
      // Visit booking S3 (6 Oct 2026): a TYPED address — no Places pick — still
      // needs to reach the estimate, or the booking page cannot tell which zone
      // the property is in. The suburb and postcode are the typed fallback
      // fields; the street is whatever parses out of the typed line.
      jobAddress: {
        address: parseAddressText(state.title)?.street || state.title.trim(),
        city: state.customer.suburb ?? "",
        state: "VIC",
        postal: state.customer.postcode ?? "",
      },
    } : {}),
    // The full answers ride along: the editor's add-room re-applies them, and
    // the customer layer's range bands recompute from them. The EFFECTIVE
    // state is stored - if the server neutralised the damage-photo claim, the
    // snapshot must not resurrect it on a later add_room re-merge.
    wizard: { version: 1, state: effectiveState, submittedAt: new Date().toISOString() },
  };

  // ---- price and judge BEFORE anything is revealed -------------------------
  const payload = editorPayload(merged.areas, ctx, adjustmentsFrom(builderState), merged.deferred);

  const isCustomerMode = state.mode === "customer";
  const policy = policyFromSettings(settingValue(ctx.settings, "wizard_policy"));
  const bands = bandsFromSettings(settingValue(ctx.settings, "wizard_bands"));
  const serviceArea = serviceAreaFromSettings(settingValue(ctx.settings, "service_area"));
  // AUDIT 9.1: this used to pass `wantsExterior`, which is not the question.
  // ONE derivation (lib/wizard/ladder.ts), used for the decision, the proving
  // snapshot and the column written at the end of this route — so the three can
  // never disagree the way they did. effectiveState, not state: a failed defect
  // read must not count as a condition photo.
  const siteCheck = requiresSiteCheck({ state: effectiveState });
  // Tom, 29 Nov 2026: the operating area is the visit zones list. The first
  // screen sends an out-of-area customer to the map page; this is the same
  // question asked again where it cannot be skipped (a typed address while
  // the lookup was down, a stale tab). A failed read is reported and never
  // counts as "out of area".
  let outOfOperatingArea = false;
  if (isCustomerMode && actor.kind === "customer") {
    try {
      const where = state.address
        ? { suburb: state.address.suburb, postcode: state.address.postcode, state: state.address.state }
        : { suburb: state.customer?.suburb ?? "", postcode: state.customer?.postcode ?? "", state: "VIC" };
      outOfOperatingArea = (await inOperatingArea(db, where)) === false;
    } catch (e) {
      reportError(e, { where: "wizard.submit.operatingArea" });
    }
  }
  const decision = evaluateGuardrails(
    answersFromState(state, segments),
    payload.totals.totalCents,
    payload.accuracyPct,
    siteCheck,
    policy,
    serviceArea,
    tradeActor,
    outOfOperatingArea,
  );

  // The proving-window baseline (Step 9): the wizard's ORIGINAL numbers,
  // frozen at submit. The /proving dashboard reprices the live estimate
  // later and measures how far staff corrected it — the gate's exit metric
  // (median staff correction < $150) can only exist if the starting point
  // is recorded now.
  (builderState.wizard as Record<string, unknown>).snapshot = {
    totalCents: payload.totals.totalCents,
    accuracyPct: payload.accuracyPct,
    marginCents: payload.totals.marginCents,
    contractorHours: payload.totals.contractorHours,
    areaCount: payload.rooms.length,
    deferredCount: payload.deferred.length,
    outcome: decision.outcome,
    walkthroughRequired: decision.walkthroughRequired,
    // AUDIT 9.1: the derived flag itself, recorded alongside the decision it
    // fed. Before C2 the snapshot could say walkthroughRequired:false for a job
    // the database flagged — the calibration baseline inherited that lie, and
    // there was no way to tell an affected row from a sound one afterwards.
    requiresSiteCheck: siteCheck,
    reasons: decision.reasons,
  };

  // Customer mode with a blocking outcome: the estimate is STILL created
  // (staff follow the lead up with the data in hand) but no price crosses
  // the wire — the guardrail response carries only the outcome.
  // The estimate's name everywhere (list, builder, customer doc) is the FIRST
  // LINE of the address — "12 Acacia Street", never "Oakleigh South 3167"
  // (Tom, 30 Aug). Suburb + postcode is only the fallback when no street was
  // given (plain typing without a Places pick stores no structured address).
  const streetLine = state.address?.street.trim() || state.address?.formatted.split(",")[0]?.trim() || "";
  const title = isCustomerMode
    ? streetLine || [state.customer?.suburb, state.customer?.postcode].filter(Boolean).join(" ") || "Customer enquiry"
    : state.title.trim() || streetLine || "Wizard estimate";
  let sourceTag = isCustomerMode ? "customer_intake" : "wizard";
  const baseRow: Record<string, unknown> = {
    title, status: "draft", builder_state: builderState, source: sourceTag,
    // Paint Home brief §5: the shopfront, from the session's state; the database carries it to the work order and the invoice.
    ...(state.brand === "painthome" ? { brand: "painthome" } : {}),
    // C15: the property the quote is for, so the fixed price's tree lands on it.
    ...(measuredPropertyId ? { property_id: measuredPropertyId } : {}),
    // Tom, 7 Sep: the estimates list reads total_cents, which only the builder
    // wrote — a wizard estimate showed no price there until staff saved it.
    total_cents: payload.totals.totalCents,
    ...(actor.kind === "customer" ? { created_by: user.id } : {}),
  };
  let insert = await db.from("estimates").insert(baseRow).select("id").single();
  // Match the CONSTRAINT NAME, not the word "source" - an unrelated error
  // mentioning a source column must not silently retag the estimate.
  if (insert.error && !isCustomerMode && /estimates_source_check/.test(insert.error.message)) {
    // Migration 20260915 (source check) hasn't run yet — degrade gracefully.
    sourceTag = state.noPlan ? "manual" : "ai_floorplan";
    warnings.push("Saved with the old source tag — run migration 20260915000000_wizard_source.sql to enable source=wizard.");
    insert = await db.from("estimates").insert({ ...baseRow, source: sourceTag }).select("id").single();
  }
  if (insert.error || !insert.data) {
    reportError(insert.error, { where: "wizard.submit.insert" });
    return NextResponse.json({ error: `Couldn't create the estimate: ${insert.error?.message}` }, { status: 500 });
  }
  const estimateId = insert.data.id as string;

  // The lead row — every real customer attempt, whatever the outcome. Tom,
  // 7 Sep: a STAFF-run customer-mode wizard (the office building it with the
  // customer on the phone) links the account and sends the sign-in link too,
  // so the customer can keep shaping the same estimate. The lead row and the
  // visitor cap stay customer-only.
  const verifiedEmail = "verifiedEmail" in actor ? actor.verifiedEmail : null;
  if (state.mode === "customer" && email.includes("@")) {
    if (actor.kind === "customer") {
    const leadOutcome = decision.outcome === "reveal"
      ? (decision.walkthroughRequired ? "walkthrough_only" : "revealed")
      : decision.outcome === "outside_area" ? "outside_area"
      : decision.outcome === "below_floor" ? "below_floor"
      : decision.outcome; // handoff | hard_stop
    await db.from("wizard_leads").insert({
      user_id: user.id, estimate_id: estimateId, email, ip_hash: ipHash,
      suburb: state.customer?.suburb ?? null, postcode: state.customer?.postcode ?? null,
      job_type: state.jobType, outcome: leadOutcome, reasons: decision.reasons,
    }).then((r) => { if (r.error) reportError(r.error, { where: "wizard.leads.insert", bestEffort: true }); });
    }

    // 3a-1: the save is the account seed — find-or-create the account by the
    // captured email (plus the property when a real street address was
    // picked) and link the estimate into the chain. Best-effort: an identity
    // hiccup must never cost a customer their estimate. Links the ESTIMATE
    // only — membership waits for the verified magic-link flow (3a-2).
    try {
      // C15: a quote started from a member's measured property links to THAT
      // property and its account — never to an account found by the
      // sign-in email, which for a team member is not the organisation's.
      const linked = measuredPropertyId && measuredAccountId
        ? { accountId: measuredAccountId, propertyId: measuredPropertyId }
        : await ensureAccountAndProperty(db, {
        email,
        // The staff path now always has these; the customer path fills them in
        // later from the portal.
        name: state.contact.name.trim() || null,
        phone: state.contact.phone.trim() || null,
        address: state.address
          ? {
              street: state.address.street,
              suburb: state.address.suburb,
              state: state.address.state,
              postcode: state.address.postcode,
            }
          : undefined,
      });
      if (linked.accountId) {
        const link = await db.from("estimates")
          .update({ account_id: linked.accountId, property_id: linked.propertyId })
          .eq("id", estimateId);
        if (link.error) reportError(link.error, { where: "wizard.account.link", bestEffort: true });
        // Item 4: the request IS the agreement to hear about this project (the
        // line under the contact fields says so). Once per account; best-effort.
        void recordConsent(db, linked.accountId, "project", "wizard_request", { estimateId });
        // S6: the optional marketing tick on the gate (unticked by default, as the registration rule requires).
        if (state.marketingOptIn) void recordConsent(db, linked.accountId, "marketing", "wizard_request", { estimateId });

        // 2.4 · first touch, written ONCE per account. The dedupe key is the
        // account, so a customer's second and third estimates never overwrite
        // where they originally came from — that is the whole point of first
        // touch. Best-effort: attribution never costs anyone their estimate.
        // Tom, 3 Dec 2026: "can enquiry source automatically be updated from
        // customers that use the wizard". A wizard enquiry with NO recorded
        // arrival (no tag, no referrer, storage blocked) used to leave the
        // account's lead source blank; it now records "direct". Same dedupe
        // key, so an account that already has a first touch keeps it.
        const first = parsed.data.attribution?.first ?? null;
        // Only the customer's own session falls back: a staff-run wizard (the
        // office building it on the phone) says nothing about how the customer
        // found us, so staff pick the source in the builder as before.
        const touch = first
          ? { at: first.at, source: first.source, detail: [first.detail, first.path].filter(Boolean).join(" · ").slice(0, 200) }
          : actor.kind === "customer"
            ? { at: new Date().toISOString(), source: "direct" as const, detail: "wizard, no referrer recorded" }
            : null;
        if (touch) {
          try {
            const args = buildEvent({
              type: "first_touch_recorded",
              accountId: linked.accountId,
              estimateId,
              source: "system",
              occurredAt: touch.at,
              payload: { source: touch.source, detail: touch.detail },
              dedupeKey: dedupeKey("first_touch", linked.accountId),
            });
            const logged = await db.rpc("crm_log_event", args);
            if (logged.error) reportError(logged.error, { where: "wizard.attribution.firstTouch", bestEffort: true });
          } catch (e) {
            reportError(e, { where: "wizard.attribution.build", bestEffort: true });
          }
        }

        // Colour advice wanted (Tom, 1 Sep): the wizard's "looking for advice"
        // tick becomes a CRM event so the office follows up. Best-effort,
        // dedupe-keyed per estimate.
        if (effectiveState.paint?.colourHelp === "advice") {
          try {
            const args = buildEvent({
              type: "colour_advice_requested",
              accountId: linked.accountId,
              estimateId,
              source: "customer",
              payload: { brands: effectiveState.paint.brands ?? [] },
              dedupeKey: dedupeKey("colour_advice", estimateId),
            });
            const logged = await db.rpc("crm_log_event", args);
            if (logged.error) reportError(logged.error, { where: "wizard.colourAdvice", bestEffort: true });
          } catch (e) {
            reportError(e, { where: "wizard.colourAdvice.build", bestEffort: true });
          }
        }

        // 3a-2, the A1 promise: "Your estimate is saved. We've sent a link to
        // your email — use it any time to come back to your project." Only on
        // outcomes a customer can act on; best-effort — a mail hiccup never
        // costs the save. Hard stops and handoffs stay staff-led.
        // A signed-in member is already in their account — no sign-in link
        // needed; the estimate simply appears on their Home.
        // Settings → Automations: "Estimate saved — sign-in link".
        const { messaging: savedMsg, company: savedCo } = await loadMessaging(db);
        if (decision.outcome === "reveal" && !isTestEmail(email) && !verifiedEmail && automationOn(savedMsg, "wizard_saved_link")) {
          const savedVars = {
            company_name: savedCo.name || "Paint Group",
            next_step: decision.walkthroughRequired
              ? "We'll confirm your price with a free visit whenever suits you."
              : "Come back any time to look it over or pick things up where you left off.",
          };
          // Awaited: a fire-and-forget promise can be dropped when the
          // serverless invocation ends with the response.
          await sendMagicLink({
            email,
            // Phase 1 (6 Sep plan): the link lands IN the estimate, not on a
            // page that points at it.
            next: `/estimate/scope?id=${estimateId}`,
            subject: renderTemplate(savedMsg.wizardSavedSubject, savedVars),
            intro: renderTemplate(savedMsg.wizardSavedBody, savedVars),
            buttonLabel: "Open my account",
          }).catch((err: unknown) => {
            reportError(err, { where: "wizard.account.savedEmail", bestEffort: true });
            return null;
          });
        }
      }
    } catch (err) {
      reportError(err, { where: "wizard.account.ensure", bestEffort: true });
    }
  }

  // One key per storey the draft actually has, so capture's storey switcher
  // can reach every floor. One height across them (Tom's one-height rule) —
  // and only when the height was STATED; an assumed 2.4 stays an assumption
  // on the nodes, settled by the editor's confirm chip.
  const storeyKeys = [...new Set(merged.areas.map((a) => a.storey || "ground"))];
  const storeyHeights = height.assumed || storeyKeys.length === 0
    ? null
    : Object.fromEntries(storeyKeys.map((s) => [s, height.heightM]));

  await Promise.all([
    appliedRunIds.length
      ? db.from("extraction_runs").update({ status: "applied" }).in("id", appliedRunIds)
      : Promise.resolve(),
    sourceIds.length || facadeSourceIds.length || state.conditionSourceIds.length
      // Belt and braces: the ownership check above plus is-null here, so a
      // concurrent claim can't repoint another estimate's plan. R5 adds the
      // run-less condition photos, which nothing used to claim at all.
      ? db.from("estimate_sources").update({ estimate_id: estimateId })
          .in("id", [...sourceIds, ...facadeSourceIds, ...state.conditionSourceIds])
          .is("estimate_id", null).eq("created_by", user.id)
      : Promise.resolve(),
    // A7: damage/property photos ride under runs/{runId}/photos/ — claim them
    // too, so the evidence cascades with the estimate instead of orphaning.
    ...appliedRunIds.map((rid) =>
      db.from("estimate_sources").update({ estimate_id: estimateId })
        .like("storage_path", `runs/${rid}/photos/%`).is("estimate_id", null)
        .then(() => undefined, () => undefined),
    ),
    // Best-effort until migration 20260913/14 has run everywhere.
    storeyHeights
      ? db.from("estimates").update({ storey_heights: storeyHeights }).eq("id", estimateId)
          .then(() => undefined, () => undefined)
      : Promise.resolve(),
    // S6 (§4.7): the range was shown; the gate was completed when the details came with it.
    ...(actor.kind === "customer" && state.mode === "customer" ? [
      db.from("wizard_drafts").update({
        range_shown_at: new Date().toISOString(),
        ...(state.contact.name.trim() && state.contact.email.trim() && state.contact.phone.trim() ? { gate_completed_at: new Date().toISOString() } : {}),
        ...(gateVersion ? { gate_version: gateVersion } : {}),
      }).eq("user_id", actor.user.id).is("range_shown_at", null).then((r) => { if (r.error) reportError(r.error, { where: "wizard.submit.gateStamp", bestEffort: true }); }),
    ] : []),
    // C15 · the draft is no longer a drop-out — settled HERE, server-side,
    // not only from the browser. The client also posts converted:true after
    // the response, but a customer who closes the tab during the processing
    // screen never hears the response: their estimate exists while their
    // draft stays "abandoned", and the funnel would chase somebody who
    // finished. Found live on the very first real run (Tom's own, 30 Aug:
    // estimate 00:44:40, draft untouched after 00:44:41, converted never set).
    // The gate's details ride along (19 Nov 2026): the draft autosave that would carry them
    // skips a converted draft, and it usually lands after this — so Online now and Today
    // named a priced customer by their suburb. Forward only, as the autosave writes them.
    db.from("wizard_drafts")
      .update({
        converted_at: new Date().toISOString(), estimate_id: estimateId,
        ...(state.contact.name.trim() ? { name: state.contact.name.trim() } : {}),
        ...(normaliseEmail(state.contact.email) ? { email: normaliseEmail(state.contact.email) } : {}),
        ...(state.contact.phone.trim() ? { phone: state.contact.phone.trim() } : {}),
      })
      .eq("user_id", user.id)
      .is("converted_at", null)
      .then((r) => { if (r.error) reportError(r.error, { where: "wizard.submit.draftConvert", bestEffort: true }); }),
    // v2 ladder ruling: a STRAIGHTFORWARD exterior (single storey, condition
    // good/weathered, the exterior question set answered) may self-serve
    // under its cap — so only a NON-straightforward exterior carries
    // requires_site_check from birth. Double storey, peeling, a missing
    // question set (the staff path), or a mixed interior+exterior job all
    // still flag it; editor actions (custom surfaces, rot, geometry flags)
    // add it later. Needs the column grant from migration 20260917 on the
    // staff path — report a refusal loudly rather than letting the safety
    // flag silently stay false.
    // Tom, 7 Sep: condition photos = estimator sign-off before any price is
    // fixed, interior or exterior — the customer sees the pending flag and
    // cannot accept online until a person has looked.
    // The SAME value the decision and the snapshot used (audit 9.1) — this
    // expression used to be a second, drifting copy of the rule.
    siteCheck
      ? db.from("estimates").update({ requires_site_check: true }).eq("id", estimateId)
          .then((r) => { if (r.error) reportError(r.error, { where: "wizard.submit.requiresSiteCheck", bestEffort: true, extra: { estimateId } }); })
      : Promise.resolve(),
    // The reconciled envelope row — what was measured, from what, at what
    // confidence — for the cross-check UI and the E2 scorer. Best-effort.
    envelope
      ? db.from("exterior_envelopes").upsert({
          estimate_id: estimateId,
          footprint_source: "floorplan",
          perimeter_m: sitePlanRead?.perimeterM ?? null,
          perimeter_origin: sitePlanRead ? "site_plan" : null,
          perimeter_confidence: sitePlanRead?.confidence ?? null,
          storeys: sitePlanRead?.storeys ?? null,
          wall_height_m: envelope.elevations.reduce<number | null>(
            (max, e) => (e.heightM != null && (max == null || e.heightM > max) ? e.heightM : max), null),
          wall_height_methods: {
            elevations: envelope.elevations.map((e) => ({
              name: e.name, widthM: e.widthM, heightM: e.heightM,
              surfaces: e.surfaces.length, deferred: e.deferred.length,
            })),
            requiresSiteCheck: envelope.requiresSiteCheck,
          },
        }, { onConflict: "estimate_id" }).then(() => undefined, () => undefined)
      : Promise.resolve(),
  ]);

  // ---- guardrail outcomes: no price crosses the wire -----------------------
  if (isCustomerMode && decision.outcome !== "reveal") {
    return NextResponse.json({
      outcome: decision.outcome,
      message: GUARDRAIL_MESSAGES[decision.outcome] ?? GUARDRAIL_MESSAGES.handoff,
      // Tom, 7 Sep: the reason, in plain words — never a mystery hand-off.
      why: guardrailWhy(decision.reasons),
      canRetry: decision.reasons.includes("nothing_priced"),
    });
  }

  // The pinned plan, through a short-lived signed URL (private bucket).
  // Exterior-only jobs pin the first facade photo instead.
  let planUrl: string | null = null;
  const pinPath = planSourcePath ?? facadeSourcePath;
  if (pinPath) {
    const { data: signed } = await db.storage.from("estimate-sources").createSignedUrl(pinPath, 3600);
    planUrl = signed?.signedUrl ?? null;
  }

  if (isCustomerMode) {
    /**
     * C8 (⚑25, addendum §4.18): a "both" job is two trees under one session —
     * rooms and sides — and the reveal shows a range for each. Each half is
     * priced on its own by the same `editorPayload` the whole job uses (so
     * neither reprices the other), and banded by its own accuracy. The
     * whole-job range stays the headline; the parts are shown beneath it.
     */
    const isBoth = merged.areas.some((a) => a.type === "Exterior") && merged.areas.some((a) => a.type !== "Exterior");
    const parts = isBoth
      ? {
          interior: editorPayload(merged.areas.filter((a) => a.type !== "Exterior"), ctx, adjustmentsFrom(builderState), merged.deferred.filter((d) => d.areaId == null || merged.areas.some((a) => a.type !== "Exterior" && Number(a.id) === d.areaId))),
          exterior: editorPayload(merged.areas.filter((a) => a.type === "Exterior"), ctx, adjustmentsFrom(builderState), merged.deferred.filter((d) => d.areaId != null && merged.areas.some((a) => a.type === "Exterior" && Number(a.id) === d.areaId))),
        }
      : null;
    // C9 — "What we'll do": the same derivation the editor and the finish
    // line read, so the reveal's panel cannot disagree with either.
    // C8b: an OUTSIDE job gets the exterior derivation's own lines — walls by
    // material, windows by type, doors, fascias, gutters, eaves, not included —
    // and never the interior lines; a "both" job gets both sets.
    const doLines = [
      ...(effectiveState.jobType === "exterior" ? [] : paintSystemsView(effectiveState, merged.areas, paintSystems)
        .map((l) => ({ group: l.group as string, title: l.title, sentence: l.sentence, coats: l.coats, undercoat: l.undercoat, review: l.review, note: l.note }))),
      ...(effectiveState.jobType !== "interior" ? exteriorWhatWeDo(effectiveState, paintSystems) : []),
    ];
    // C11 — who confirms this price, resolved once for the strip on the reveal.
    const who = await resolveEstimator(db, ctx.settings, effectiveState.customer?.postcode ?? null);
    // The customer's view: a range, inclusions, confidence — and nothing else.
    const cp = customerPayload(payload, merged.areas, decision, bands, parts, doLines,
        who.name ? { name: who.name, phone: who.phone, covers: who.covers } : null,
        // C12 (⚑20): the commercial widening, from the same state and rows.
        // 14 Sep: the first range is the ENVELOPE — best case to worst case
        // over the questions the quick look did not ask; nothing confirmed yet.
        (() => {
          const widen = commercialWidenFor(effectiveState, ctx.settings, segments);
          // Tom, 25 Oct 2026: an exterior envelope reaches 5% further under (policy.exteriorUnderPct); a "both" job's exterior half only.
          const env = (areas: typeof merged.areas) => envelopeFor({ blocks: areas as unknown as Parameters<typeof envelopeFor>[0]["blocks"], state: effectiveState, ctx, adj: adjustmentsFrom(builderState), bands, widenPct: widen.widenPct, underPct: underPctFor(areas, policy), confirmed: null });
          // Tom, 14 Sep: a "both" job prices each half's envelope; the headline is their sum.
          const holdDays = holdDaysFromSettings(settingValue(ctx.settings, "wizard_hold_days"));
          return isBoth
            ? { ...widen, holdDays, envelopeParts: { interior: env(merged.areas.filter((a) => a.type !== "Exterior")), exterior: env(merged.areas.filter((a) => a.type === "Exterior")) } }
            : { ...widen, holdDays, envelope: env(merged.areas) };
        })());
    // Visit booking S4 (R25/R34): "Speak with us" is decided HERE, from the top
    // of the range and the Booking rules caps; the range is kept on the
    // estimate so the call-request route can check it again (section 8, test 16).
    const bookingRules = await loadBookingRules(db).catch(() => DEFAULT_BOOKING_RULES);
    const speakWithUs = speakWithUsFor(effectiveState.jobType, cp.rangeHiCents, bookingRules);
    // Paint Home brief §5: the phone-close tier, decided HERE from the top of the range, the policy
    // ceiling and the same guardrail decision — the browser only draws the door or the hand-off.
    const paintHome = state.brand === "painthome"
      ? { ...paintHomeTier({ hiCents: cp.rangeHiCents, capCents: policy.paintHomeCapCents, reasons: decision.reasons, requiresSiteCheck: siteCheck }), capCents: policy.paintHomeCapCents }
      : null;
    await db.from("estimates").update({ builder_state: { ...builderState, guideRange: { loCents: cp.rangeLoCents, hiCents: cp.rangeHiCents, jobType: effectiveState.jobType } } }).eq("id", estimateId)
      .then((r) => { if (r.error) reportError(r.error, { where: "wizard.submit.guideRange", bestEffort: true }); });
    // Automations A‑F (Tom, 11 Nov 2026): the range just priced, kept as the lead's
    // SNAPSHOT on the draft, with a share token — /e/[token] renders it with the
    // chat before any estimate is sent. Best-effort: the range on screen never waits on it.
    let chatToken: string | null = null;
    if (actor.kind === "customer") {
      const leadSnap = buildLeadSnapshot({
        rangeLoCents: cp.rangeLoCents, rangeHiCents: cp.rangeHiCents, parts: cp.parts ?? null,
        jobType: effectiveState.jobType, contactName: state.contact.name,
        address: state.address?.formatted || [streetLine, state.customer?.suburb, state.customer?.postcode].filter(Boolean).join(", "),
        biggerJob: paintHome?.tier === "visit", now: new Date(),
      });
      if (leadSnap) {
        const kept = await recordLeadSnapshot(db, estimateId, leadSnap);
        if (kept.error) reportError(new Error(kept.error), { where: "wizard.submit.leadSnapshot", bestEffort: true, extra: { estimateId } });
        chatToken = kept.token;
        // Tom, 6 Dec 2026: the moment the range shows — a line on their chat in the estimator's name (the wizard
        // draws that chat from `chatToken`), and the office emailed AND texted once their details are in. Each is
        // once per estimate (a re-price claims nothing new) and best-effort: neither can cost the customer the range.
        const brand = state.brand === "painthome" ? "painthome" as const : "paintgroup" as const;
        const c = state.contact;
        const detailsIn = c.name.trim().length >= 2 && /.+@.+\..+/.test(c.email.trim()) && c.phone.replace(/\D/g, "").length >= 10;
        await Promise.all([
          kept.token ? welcomeOnRange(db, { estimateId, firstName: leadSnap.firstName, brand }) : Promise.resolve(),
          detailsIn ? alertOfficeOfLeadDetails(db, {
            estimateId, firstName: leadSnap.firstName, address: leadSnap.address, rangeLoCents: cp.rangeLoCents, rangeHiCents: cp.rangeHiCents,
            phone: c.phone.trim(), email: c.email.trim(),
          }) : Promise.resolve(),
        ]);
      }
    }
    // A website chat this visitor opened before the range ("Send a message", R3)
    // now belongs with the estimate, so staff see one conversation per customer.
    await db.from("agent_conversations").update({ estimate_id: estimateId }).eq("created_by", actor.user.id).is("estimate_id", null)
      .then((r) => { if (r.error) reportError(r.error, { where: "wizard.submit.linkChat", bestEffort: true }); });
    return NextResponse.json({ estimateId, planUrl, speakWithUs, ...(paintHome ? { paintHome } : {}), ...(chatToken ? { chatToken } : {}), ...cp });
  }

  return NextResponse.json({
    estimateId,
    source: sourceTag,
    openAt: `/quote?id=${estimateId}`,
    planUrl,
    skipped: merged.skipped,
    warnings,
    ...payload,
  });
}

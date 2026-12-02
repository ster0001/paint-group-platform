import { redirect } from "next/navigation";
import { ticksBySurfaceKey, type SurfaceState } from "@/lib/workorder/surfaces";
import { signPhotos, type WOPhotoRow } from "@/lib/workorder/photos";
import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import PhotoGrid from "@/app/account/(portal)/project/PhotoGrid";
import QuoteBuilder from "./QuoteBuilder";
import PackPane from "./PackPane";
import EstimateStrip from "./EstimateStrip";
import { loadPackBundle } from "./pack-load";
import AssistantDrawer from "./AssistantDrawer";
import ImportedHistory, { type ImportedHistoryRow } from "./ImportedHistory";
import { DEFAULT_COMPANY, type CompanyProfile } from "./company";
import { documentCompanyForBrand } from "@/lib/messaging/brand";
import EstimateFunnelBar from "./EstimateFunnelBar";
import { DEFAULT_INCLUSION_TEMPLATES, DEFAULT_EXCLUSION_TEMPLATES, INCLUSION_TEMPLATES_KEY, EXCLUSION_TEMPLATES_KEY, type InclusionTemplate } from "@/lib/estimate/inclusionTemplates";
import { parseBackTo } from "@/lib/navigation/backTo";
import { estimateDocuments } from "@/lib/wizard/documents";
import type { ExistingRevisionVariation } from "./RevisionPanel";
import { reportError } from "@/lib/monitoring/report";

export const dynamic = "force-dynamic";

// Staff-only quote builder. Loads the active rate card + reference data on the
// server (staff can read it under RLS), then hands it to the interactive client
// component, which prices live using the pricing engine.
export default async function QuotePage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string; template?: string; view?: string; from?: string; mode?: string; tab?: string; variation?: string }>;
}) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (profile?.role !== "staff") {
    return (
      <main className="mx-auto max-w-2xl p-6">
        <h1 className="text-xl font-semibold">Staff only</h1>
        <p className="mt-2 text-sm text-gray-500">
          The quote builder is available to staff accounts only.
        </p>
      </main>
    );
  }

  const { data: card } = await supabase
    .from("rate_cards")
    .select("id, version")
    .eq("is_active", true)
    .single();

  const { id, template, view, from, mode, tab, variation } = await searchParams;
  const initialView = view === "workorder" || view === "customer" ? view : undefined;
  // Where the top-left link goes. Validated, because `from` comes off the URL —
  // see lib/navigation/backTo.ts. Null falls back to the estimates list.
  const backTo = parseBackTo(from);

  // Addendum A2 — ?mode=revision opens the SAME builder over the job's working
  // scope. The estimate must be accepted; the clone is made on first open; and
  // pricing uses the estimate's OWN rate card, never the active one (a signed
  // job must not silently reprice on a newer card).
  const revisionMode = mode === "revision" && !!id;
  let revisionScope: { accepted: unknown; working: unknown } | null = null;
  let effectiveCard: { id: string; version: number | null } | null =
    card ? { id: card.id, version: card.version } : null;
  if (revisionMode) {
    const { data: est } = await supabase
      .from("estimates").select("rate_card_id, rate_card_version, status").eq("id", id!).maybeSingle();
    if (!est) {
      return (
        <main className="mx-auto max-w-2xl p-6">
          <h1 className="text-xl font-semibold">Estimate not found</h1>
        </main>
      );
    }
    const { data: ws } = await supabase.rpc("wo_open_working_scope", { p_estimate_id: id! });
    const scope = (ws ?? null) as { error?: string; accepted_state?: unknown; working_state?: unknown } | null;
    if (!scope || scope.error) {
      const why =
        scope?.error === "not_accepted"
          ? "Revisions open once the estimate is accepted — until then, edit the estimate itself."
          : scope?.error === "no_work_order"
            ? "This job has no work order yet — accept the estimate first."
            : "The working scope couldn't be opened.";
      return (
        <main className="mx-auto max-w-2xl p-6">
          <h1 className="text-xl font-semibold">No revision to open</h1>
          <p className="mt-2 text-sm text-gray-500">{why}</p>
        </main>
      );
    }
    revisionScope = { accepted: scope.accepted_state ?? {}, working: scope.working_state ?? {} };
    if (est.rate_card_id) {
      effectiveCard = { id: est.rate_card_id as string, version: (est.rate_card_version as number | null) ?? null };
    }
  }

  // Everything below is independent — fetch it all in one round-trip. The single
  // `settings` fetch also carries the company profile and any saved templates, so
  // we don't query settings three separate times.
  const [rateItems, modifiers, products, settings, lineItems, areaNames, estimateRes, workOrderRes, contractorsRes, presentationsRes, typicalRes] = await Promise.all([
    supabase.from("rate_items").select("*").eq("rate_card_id", effectiveCard?.id ?? "").order("category").order("sub_category"),
    supabase.from("modifiers").select("*").eq("active", true),
    supabase.from("products").select("*"),
    supabase.from("settings").select("*"),
    supabase.from("line_items").select("*").order("type").order("name"),
    supabase.from("area_names").select("area, type").order("type").order("area"),
    id ? supabase.from("estimates").select("id, number, title, brand, builder_state, share_token, status, sent_at, viewed_at, accepted_at, accepted_name, accepted_signature, valid_until, presentation_id, lead_source, sent_snapshot, selected_options, source, external_ref, total_cents, subtotal_cents, level_of_finish, declined_at, created_at, account_id, reporting_excluded_at, reporting_excluded_reason, online_estimate, office_mark").eq("id", id).single() : Promise.resolve({ data: null }),
    id ? supabase.from("work_orders").select("*").eq("estimate_id", id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("contractors").select("id, profiles(name)").eq("active", true),
    supabase.from("presentations").select("id, name, is_default, presentation_blocks(kind, position, enabled, content)").order("name"),
    // Typical room sizes power the review gate's "what would this unmeasured
    // room cost" estimate. Degrades to {} before the 20260912 migration.
    supabase.from("room_type_defaults").select("room_type, typical_length_m, typical_width_m").eq("version", 3),
  ]);
  const typicalSizes = Object.fromEntries(
    ((typicalRes.data as Array<{ room_type: string; typical_length_m: number; typical_width_m: number }> | null) ?? [])
      .map((r) => [r.room_type, { L: r.typical_length_m, W: r.typical_width_m }]),
  );
  type PresRow = { id: string; name: string; is_default: boolean; presentation_blocks: { kind: string; position: number; enabled: boolean; content: unknown }[] };
  const presentations = ((presentationsRes.data as PresRow[] | null) ?? []).map((p) => ({
    id: p.id, name: p.name,
    blocks: (p.presentation_blocks ?? []).slice().sort((a, b) => a.position - b.position).map((b) => ({ kind: b.kind, position: b.position, enabled: b.enabled, content: b.content })),
  }));
  type ContractorRow = { id: string; profiles: { name: string | null } | null };
  const contractors = ((contractorsRes.data as ContractorRow[] | null) ?? []).map((c) => ({ id: c.id, name: c.profiles?.name || "Contractor" }));

  const settingsRows = (settings.data as { key: string; value: unknown }[] | null) ?? [];
  const companyRow = settingsRows.find((s) => s.key === "company_profile");
  const company0: CompanyProfile = { ...DEFAULT_COMPANY, ...((companyRow?.value as Partial<CompanyProfile>) ?? {}) };
  // Estimates tab session 6 (R3): a Paint Home estimate wears Paint Home's name, phone and marks here too,
  // the same overlay /e applies — never a Paint Group logo on a Paint Home estimate.
  const estimateBrand = (estimateRes.data as { brand?: string | null } | null)?.brand === "painthome" ? "painthome" : "paintgroup";
  const company: CompanyProfile = documentCompanyForBrand(company0, estimateBrand);
  // "What's included" templates — fall back to built-in defaults until customised.
  const inclusionRow = settingsRows.find((s) => s.key === INCLUSION_TEMPLATES_KEY);
  const inclusionTemplates: InclusionTemplate[] = Array.isArray(inclusionRow?.value) && (inclusionRow!.value as unknown[]).length
    ? (inclusionRow!.value as InclusionTemplate[])
    : DEFAULT_INCLUSION_TEMPLATES;
  const exclusionRow = settingsRows.find((s) => s.key === EXCLUSION_TEMPLATES_KEY);
  const exclusionTemplates: InclusionTemplate[] = Array.isArray(exclusionRow?.value) && (exclusionRow!.value as unknown[]).length
    ? (exclusionRow!.value as InclusionTemplate[])
    : DEFAULT_EXCLUSION_TEMPLATES;
  const termsRow = settingsRows.find((s) => s.key === "terms_conditions");
  const terms = typeof termsRow?.value === "string" ? termsRow.value : "";

  // Load an existing saved quote (?id=), or start a NEW estimate pre-filled from
  // a saved template (?template=). A template opens with no id, so saving it
  // creates a fresh estimate rather than overwriting the template.
  type Initial = { id: string | null; number?: number | null; title: string | null; builder_state: unknown; share_token?: string | null; status?: string | null; sent_at?: string | null; viewed_at?: string | null; accepted_at?: string | null; accepted_name?: string | null; accepted_signature?: string | null; valid_until?: string | null; presentation_id?: string | null; lead_source?: string | null; selected_options?: string[] | null; source?: string | null; external_ref?: Record<string, unknown> | null; reporting_excluded_at?: string | null; reporting_excluded_reason?: string | null; online_estimate?: boolean | null; office_mark?: string | null };
  let initial: Initial | null = null;
  if (id) {
    if (estimateRes.data) initial = estimateRes.data as Initial;
    // Airtable history (16 Sep 2026): a record, not a scope. The builder is
    // never opened over it — there is nothing to open, and nothing may
    // re-price it (acceptance 7).
    if (initial?.source === "airtable") {
      return <ImportedHistory row={estimateRes.data as unknown as ImportedHistoryRow} backTo={backTo?.href ?? "/estimates"} />;
    }
    // Revision: the builder edits the WORKING SCOPE, not the estimate row.
    if (initial && revisionMode && revisionScope) {
      initial = { ...initial, builder_state: revisionScope.working };
    }
  } else if (template) {
    const tRow = settingsRows.find((s) => s.key === "estimate_templates");
    const list = Array.isArray(tRow?.value) ? (tRow!.value as { id: string; name: string; builder_state: unknown }[]) : [];
    const t = list.find((x) => x.id === template);
    if (t) initial = { id: null, title: "", builder_state: t.builder_state };
  }

  // Requested / proposed / confirmed, from the live offer. Derived, not stored.
  const woId = (workOrderRes.data as { id?: string } | null)?.id;
  const [{ data: liveOffer }, { data: tickRows }, { data: photoRows }] = await Promise.all([
    woId
      ? supabase.from("booking_offers").select("state")
          .eq("work_order_id", woId).in("state", ["offered", "proposed", "accepted"])
          .order("offered_at", { ascending: false }).limit(1).maybeSingle()
      : Promise.resolve({ data: null }),
    // The live ticks and the photos from site. The job sheet is a document, not
    // a status board — but the office reading it needs to see what has actually
    // been done and what came back from the painter's phone.
    woId
      ? supabase.from("wo_surfaces").select("surface_key, state").eq("work_order_id", woId)
      : Promise.resolve({ data: null }),
    woId
      ? supabase.from("wo_photos")
          .select("id, work_order_id, kind, area, caption, storage_path, created_at, variation_id")
          .eq("work_order_id", woId).order("created_at", { ascending: false }).limit(60)
      : Promise.resolve({ data: null }),
  ]);

  const woTicks = ticksBySurfaceKey(
    ((tickRows as { surface_key: string | null; state: SurfaceState }[] | null) ?? []),
  );

  // Revision-drafted variations already on the job — the panel shows what's
  // pending signature and what's signed (new drafts only carry the beyond).
  const { data: revVarRows } = revisionMode && woId
    ? await supabase.from("wo_variations")
        .select("id, revision_block_ref, status, price_cents, credit, est_hours, customer_token, signed_name, comment, released_at, contractor_accepted_at")
        .eq("work_order_id", woId).not("revision_block_ref", "is", null)
        .order("created_at", { ascending: true })
    : { data: null };
  // Tom, 7 Oct 2026 (12A Cavell Court): opened from a painter's request on the
  // job page, the builder prices THAT request — the change drafted here is
  // written into the painter's own row (20270222), so it moves on their portal
  // and on the console instead of sitting at "with the office" for ever.
  const requestId = revisionMode && woId && variation && /^[0-9a-f-]{36}$/i.test(variation) ? variation : null;
  // 12 Oct 2026: NOT an embed — `profiles:raised_by(name)` asked PostgREST for a
  // wo_variations → profiles relationship that does not exist (raised_by
  // references auth.users), so this read failed on every load since 7 Oct, the
  // request was never adopted, and every "Price it in the builder" drafted a
  // SECOND row beside the painter's. The name is its own read, by the same id.
  const { data: requestRow, error: requestError } = requestId
    ? await supabase.from("wo_variations")
        .select("id, comment, category, status, created_at, raised_by")
        .eq("id", requestId).eq("work_order_id", woId!).maybeSingle()
    : { data: null, error: null };
  // A request that cannot be read is reported, and the builder opens without
  // it — the office can still price; the row just won't be adopted.
  if (requestError) reportError(requestError, { where: "quote.page.revisionRequest", extra: { requestId }, bestEffort: true });
  const request = requestRow as { id: string; comment: string; category: string; status: string; created_at: string; raised_by: string | null } | null;
  const { data: raiserRow, error: raiserError } = request?.raised_by
    ? await supabase.from("profiles").select("name").eq("id", request.raised_by).maybeSingle()
    : { data: null, error: null };
  // The name only words the banner ("Pricing Qudrat's request") — without it
  // the banner says "the painter's", and the request is still adopted.
  if (raiserError) reportError(raiserError, { where: "quote.page.revisionRequestRaiser", extra: { requestId }, bestEffort: true });
  const revisionRequest = request
    ? { id: request.id, comment: request.comment, category: request.category, status: request.status,
        raisedBy: (raiserRow as { name: string | null } | null)?.name ?? null, raisedAt: request.created_at }
    : null;
  const woPhotos = await signPhotos(supabase, (photoRows as WOPhotoRow[] | null) ?? []);
  // Tom, 7 Sep: the customer's own photos (condition, facade) — the
  // estimator signs off any extra prep from them before the price is fixed.
  const customerPhotos = id ? await estimateDocuments(supabase, id, { includeFacades: true }) : null;
  const offerState = (liveOffer as { state?: string } | null)?.state;
  const bookingState =
    offerState === "accepted" ? "confirmed"
    : offerState === "proposed" ? "proposed"
    : offerState === "offered" ? "requested"
    : "none";

  /**
   * C7b — THE PACK IS A TAB, not a second screen.
   *
   * Present only when the estimate actually has wizard data: an in-house or
   * assistant-built estimate has no pack to read, and a tab that opens on
   * "there's nothing here" is worse than no tab. The test is the same one the
   * pack itself applies — a parsable wizard snapshot on `builder_state`.
   *
   * The Scope tab is the existing editor, rendered exactly as before. Nothing
   * about QuoteBuilder changes; the shell decides which pane to show.
   */
  const wizardState = (initial?.builder_state as { wizard?: { state?: unknown } } | null)?.wizard?.state;
  const hasWizard = wizardState != null && typeof wizardState === "object";
  const activeTab = hasWizard && tab === "pack" ? "pack" : "scope";
  /**
   * C7b — the pack, read ONCE. The strip above the tabs and the Pack tab both
   * render this bundle, so the figures a person reads on the way in are the
   * figures the pack shows when they open it. Only a wizard estimate has one.
   */
  const bundle = hasWizard && id ? await loadPackBundle(supabase, id) : null;
  const funnelBar = id && initial ? (
    <EstimateFunnelBar supabase={supabase} estimateId={id} number={(initial as { number?: number | null }).number ?? null}
      brand={(initial as { brand?: string | null }).brand ?? null} source={(initial as { source?: string | null }).source ?? null}
      onlineEstimate={initial.online_estimate === true} officeMark={initial.office_mark ?? null} />
  ) : null;
  const strip0 = bundle ? <EstimateStrip bundle={bundle} /> : null;
  const strip = <>{funnelBar}{strip0}</>;
  const estimateTabs = hasWizard && id ? (
    <div className="mx-auto flex max-w-6xl gap-1 border-b border-gray-200 px-6 pt-4" data-testid="estimate-tabs">
      <Link
        href={`/quote?id=${id}&tab=pack`}
        data-testid="estimate-tab-pack"
        className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium ${
          activeTab === "pack" ? "border-gray-900 text-gray-900" : "border-transparent text-gray-500 hover:text-gray-800"
        }`}
      >
        Pack
        <span className="rounded-full bg-cyan-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-cyan-800">wizard</span>
      </Link>
      <Link
        href={`/quote?id=${id}`}
        data-testid="estimate-tab-scope"
        className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
          activeTab === "scope" ? "border-gray-900 text-gray-900" : "border-transparent text-gray-500 hover:text-gray-800"
        }`}
      >
        Scope
      </Link>
    </div>
  ) : null;

  if (activeTab === "pack" && bundle) {
    return (
      <>
        {strip}
        {estimateTabs}
        <PackPane bundle={bundle} />
      </>
    );
  }

  // The embedded assistant writes the row; a changed builder_state remounts
  // the builder on the fresh state (router.refresh() from the drawer).
  const builderKey = fingerprint(JSON.stringify(initial?.builder_state ?? null));
  // A signed PaintScout job (Part B): the scope is the office's to revise, but
  // the price is the signed one — every figure is an override and the engine
  // never re-prices it. The strip says so and links the source documents.
  const ps = initial?.source === "paintscout" ? (initial.external_ref ?? {}) : null;
  const psStr = (k: string) => (ps && typeof ps[k] === "string" ? (ps[k] as string) : "");
  const importedStrip = ps ? (
    <div className="mx-auto max-w-6xl px-6 pt-4" data-testid="paintscout-strip">
      <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
        <b>Imported from PaintScout</b> — quote {psStr("quote_no") || "?"}, signed as priced there. Every surface and line carries its PaintScout price and hours as overrides; nothing here is re-priced by the rate card.
        {psStr("quote_url") && <> <a href={psStr("quote_url")} target="_blank" rel="noreferrer" className="underline" data-testid="paintscout-quote-link">Quote ↗</a></>}
        {psStr("work_order_url") && <> · <a href={psStr("work_order_url")} target="_blank" rel="noreferrer" className="underline">Work order ↗</a></>}
        {ps.hours_pending === true && <> · <b data-testid="hours-pending">Hours to confirm</b> — the per-area hours were not in the feed; type them from the PaintScout work order.</>}
      </div>
    </div>
  ) : null;
  return (
    <>
    {strip}
    {importedStrip}
    {estimateTabs}
    <>
    {/* Live-progress phone in the builder preview (20 Sep): the feed the
        renderProgressPreviewAction returns is the portal's JobTimeline, which
        renders the PhotoGrid client component. A client reference only exists
        where a SERVER component imports a client one, so this page — the
        route's server entry — must reference PhotoGrid or the action's payload
        cannot be resolved in the browser. Renders nothing with no photos. */}
    <PhotoGrid photos={[]} />
    <QuoteBuilder
      key={builderKey}
      provenanceEdges={hasWizard}
      initialView={initialView}
      backTo={backTo}
      rateCardId={effectiveCard?.id ?? null}
      rateCardVersion={effectiveCard?.version ?? null}
      mode={revisionMode ? "revision" : "estimate"}
      revisionBaseline={revisionScope?.accepted ?? null}
      revisionVariations={(revVarRows ?? []) as ExistingRevisionVariation[]}
      revisionRequest={revisionRequest}
      rateItems={rateItems.data ?? []}
      modifiers={modifiers.data ?? []}
      products={products.data ?? []}
      settings={settings.data ?? []}
      lineItems={lineItems.data ?? []}
      areaNames={areaNames.data ?? []}
      initial={initial}
      company={company}
      inclusionTemplates={inclusionTemplates}
      exclusionTemplates={exclusionTemplates}
      typicalSizes={typicalSizes}
      terms={terms}
      workOrder={workOrderRes.data ?? null}
      woTicks={woTicks}
      woPhotos={woPhotos}
      customerPhotos={customerPhotos}
      bookingState={bookingState}
      contractors={contractors}
      presentations={presentations}
    />
    </>
    {!revisionMode && <AssistantDrawer estimateId={id ?? null} />}
    </>
  );
}

/** djb2 over the serialised state — a cheap, stable key. */
function fingerprint(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

"use client";

import { BubbleInput } from "@/app/components/materials/MaterialBubbles";
import { AUTO_VIA } from "@/lib/estimates/autoChatRules";
import { useRouter } from "next/navigation";

import { registerBuilder } from "./builderBridge";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  priceSurface,
  priceLine,
  priceEstimateTotals,
  chargeOutCents,
  jobModifier,
  productNameFor as pricingProductNameFor,
  itemIndex,
  productIndex,
  resolveRates,
  depositCents as pricingDepositCents,
  type PricingContext,
  type Adjustments,
  type AreaInput,
  type SurfaceInput,
  type LineInput,
  type BlockInput,
} from "@/lib/pricing/estimate";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import EstimatorNotes from "@/app/components/estimator-notes/EstimatorNotes";
import NumInput from "@/app/components/NumInput";
import { useSaveBeforeLeave, type LeaveChoice } from "@/app/components/useSaveBeforeLeave";
import { formatEstimateNumber } from "@/lib/estimate/number";
import type { BackTo } from "@/lib/navigation/backTo";
import EstimateHeader from "./EstimateHeader";
import EstimateActivity from "./EstimateActivity";
import RichTextEditor from "@/app/components/RichTextEditor";
import CustomerEstimate from "@/app/e/[token]/CustomerEstimate";
import { toEstimateSignature } from "@/lib/estimate/signature";
import { renderProgressPreviewAction, type ProgressPreviewRender } from "./progressPreviewAction";
import ProgressPhone from "@/app/e/[token]/ProgressPhone";
import { DEFAULT_PROOF, ESTIMATE_DOCS_BUCKET, CLEANING_ID, CLEANING_TITLE, PREPARATION_DESCRIPTION, PREPARATION_ID, PREPARATION_TITLE, estimateDocUrl, type CustomerSnapshot, type SnapshotArea, type SnapshotLine, type SnapshotPaint, type SnapshotSurface } from "@/lib/customer/snapshot";
import { lineSurfaceKey, lineWorkOrderArea } from "@/lib/workorder/lineArea";
import { type InclusionTemplate } from "@/lib/estimate/inclusionTemplates";
import WorkOrderDoc, { type WOEdit } from "@/app/w/WorkOrderDoc";
import ColourPicker from "@/app/components/ColourPicker";
import { orderLitres, type WorkOrderDoc as WODoc, type WOMaterial, type WOArea, type WOOptionFragment } from "@/lib/workorder/snapshot";
import { aggregateMaterials, lookupColourEntry, materialColourKey, paintOptions, type MaterialSurfaceRow } from "@/lib/workorder/materials";
import type { WoStage } from "@/lib/workorder/stages";
import { finishFromModifier } from "@/lib/workorder/finish";
import { conditionExtraHours } from "@/lib/workorder/conditionAllowance";
import OfferPanel from "./OfferPanel";
import { linkEstimateAccountAction, replyToEstimateChatAction, sendEstimateAction, setReportingExcludedAction, setOnlineEstimateAction, type DeliveryOutcome, addAcceptedOptionAction } from "./actions";
import SendDialog, { type SendDelivery } from "./SendDialog";
import { LEAD_SOURCE_OPTIONS, LEAD_SOURCE_REQUIRED, isLeadSource, type LeadSource } from "@/lib/estimate/leadSource";
import { reviewGate, REVIEW_GATE_CENTS, type AiDeferred } from "@/lib/estimate/reviewGate";
import { DEFAULT_MESSAGING, MESSAGING_KEY, type MessagingSettings } from "@/lib/messaging/config";
import { depositPctFromSettings } from "@/lib/invoicing/settings";
import { issueWorkOrderAction, setWorkOrderScheduleAction } from "./workOrderActions";
import type { SurfaceState } from "@/lib/workorder/surfaces";
import type { WOPhoto } from "@/lib/workorder/photos";
import type { EstimateDocuments } from "@/lib/wizard/documents";
import { PHOTO_REVIEW_KIND } from "@/lib/wizard/merge";
import { acceptAttr, checkUpload, mediaKindOf } from "@/lib/uploads/validate";
import { isVideoUrl, videoExtensionForMime } from "@/lib/media/video";
import { downscale, SCREEN_MAX_EDGE } from "@/lib/uploads/downscale";
import { reportIfError, errorMessage } from "@/lib/monitoring/report";
import RevisionPanel, { type ExistingRevisionVariation, type RevisionRequest } from "./RevisionPanel";
import InvoiceSheet, { type SheetLine } from "@/app/i/[token]/InvoiceSheet";
import "@/app/i/[token]/invoice.css";
import "./invoice-preview-print.css";
import { saveWorkingScopeAction } from "./revisionActions";
import { diffRevision, type RevisionState } from "@/lib/revision/diff";
import { revertChange } from "@/lib/revision/revert";
import { withSignedReversals } from "@/lib/revision/signedReversal";
import { PAY_NOTE, revisionSaveWarnings } from "@/lib/revision/saveWarnings";

type WorkOrderRow = {
  id: string; wo_ref: string; status: string; contractor_id: string | null; start_date: string | null;
  access_notes: string; crew_notes: string; share_token: string; contractor_payment_cents: number | null;
  area_finish?: Record<string, string> | null;
  colours: Record<string, { name?: string; status?: string }>; hours_overrides: Record<string, number>;
  wo_snapshot: unknown; issued_at: string | null;
  stage?: WoStage | null; stage_entered_at?: string | null; blocked_reason?: string | null;
  end_date?: string | null;
};
import type { CompanyProfile, Contact, JobAddress } from "./company";
import type { Product, RateItem } from "@/lib/pricing/types";
import { ALLOWANCE_DEFS } from "@/lib/capture/commit";

/** What the surface picker needs of a row — real rate items and the hour allowances alike. */
type PickerItem = Pick<RateItem, "code" | "unit">;
/** Tom, 7 Sep: the capture view's hour-and-a-note allowances, offered from the builder's picker too. */
const ALLOWANCE_FOLDER = "Plastering & sealing (hours)";
/** Hour-and-a-note lines (plastering, raw timber, the engine's colour-match /
 *  ceilings-only allowances) carry no paint: never a Materials row (Tom, 7 Sep). */
const isAllowanceLine = (s: { code: string; allowance?: boolean }) =>
  s.allowance === true || /\ballowance$/i.test(s.code) || ALLOWANCE_DEFS.some((d) => d.code === s.code);

type MediaItem = { path: string; url: string };
type Modifier = { code: string; group_name: string; label: string; multiplier: number };
type Setting = { key: string; value: { value: number } | number | null };
type LineItemRef = { name: string; type: string; pricing_method: string; description?: string | null };
type AreaNameRef = { area: string; type: "interior" | "exterior" };

type Surface = {
  id: number;
  code: string;
  internalLabel: string;  // staff-facing label (defaults to the substrate code)
  clientLabel: string;    // customer-facing label shown on the estimate
  coats: number;
  count: number;
  /** A6: window rates only — small/medium/large rate multiplier. Absent or
   * "medium" prices unchanged; staff-only (the wizard always writes medium). */
  size?: "small" | "medium" | "large" | null;
  hidden: boolean; // priced into the total, but omitted from the customer's copy
  /**
   * Tom, 16 Sep 2026: this ONE substrate offered as an option. The walls and
   * ceilings stay in the estimate; the doors, architraves and skirting of the
   * same room become a ticked extra under "Optional extras", priced but
   * outside the total until the customer adds them. Absent on older rows.
   */
  isOption?: boolean;
  media: MediaItem[];
  // per-surface measurement override — e.g. one wall that is half render, half
  // weatherboard: each surface gets its own size instead of the area dimensions.
  measureL: number | null; // length (m)
  measureH: number | null; // height / width (m), for area (m²) substrates
  /**
   * Tom, 17 Sep 2026: a walls row measured as ONE wall (width × height) instead
   * of the room's perimeter × height — a feature wall, or a single wall that
   * needs extra coats, priced on its own. "wall" reads measureL as the width
   * and measureH as the height; absent = the room measure, as before.
   */
  measureMode?: "wall" | null;
  qtyOverride: number | null;
  rateOverride: number | null; // productivity (units/hr) or hours/item
  paintingHrOverride: number | null;
  prepHr: number;
  priceOverride: number | null; // $ — overrides the surface total (labour absorbs the difference)
  productName: string | null;
  color: string; // per-surface colour NAME override (empty = follow the Materials colour)
  colorHex: string; // swatch hex for the override
  coverageOverride: number | null;
  volumeOverride: number | null;
  unitPriceOverride: number | null; // $/L
  crewNote: string;
  // advanced (customer-facing display + rate) options
  hideQty: boolean;
  showCoats: boolean;
  showPrice: boolean;
  useCustomRate: boolean;
  customRate: number | null; // $/hr
  open: boolean;
};
type AreaType = "room" | "surface";
type Area = {
  id: number;
  kind: "area";
  name: string;
  type: "Interior" | "Exterior";
  areaType: AreaType;
  L: number;
  W: number;
  H: number;
  isOption: boolean; // sits outside the total until the customer adds it
  description: string; // rich-text (HTML) — the only body text the customer sees for this area
  open: boolean; // staff builder: expanded (editing) vs collapsed folder
  media: MediaItem[];
  surfaces: Surface[];
  /**
   * Things the CUSTOMER named that no rate row covers — "security bars",
   * "the bungalow out the back". The online estimate records them against the
   * area and never prices them (a customer must not buy something we have not
   * scoped); until 8 Sep 2026 they then went nowhere a person could see, so
   * Tom's "security bars" line vanished. They now sit in their own panel
   * above the areas, amber until the estimator prices them or clears them.
   */
  customerCustom?: string[];
  /**
   * The confirm loop's own flag (lib/wizard/rooms-loop.ts `customer.confirmed`):
   * true once the customer confirmed this room or side from their card.
   * Read here for the green/amber edge only; the builder never writes it.
   */
  customer?: { confirmed?: boolean };
};
type LineBlock = {
  id: number;
  kind: "line";
  name: string;
  type: "Interior" | "Exterior";
  mode: "hourly" | "quantity" | "custom";
  hours: number;
  rate: number; // $/hr
  qty: number;
  unitPrice: number; // $
  custom: number; // $
  cost: number; // $ (materials/passthrough cost for margin)
  woHours: number; // hours for work order (contractor) on quantity/custom lines
  description: string; // rich-text (HTML) description shown on the estimate; seeded from the line-item template
  clientNote: string;
  crewNote: string;
  hidden: boolean; // priced but omitted from the customer's copy
  isOption: boolean; // sits outside the total until the customer adds it
  // A 3rd-party cost (carpentry, scaffolding): flagged so the books can be
  // reconciled — we must be invoiced by the subcontractor and paid by the
  // customer for it. NB: admin tracking of invoiced-vs-paid is still to build.
  subcontractorExpense: boolean;
  media: MediaItem[];
  open: boolean;
  detailsOpen: boolean;
  /** Tom, 29 Sep: materials linked to this line — priced with it, on the
   * painter's sheet and the customer's paint cards. Absent on older saves. */
  materials?: LineMaterial[];
};
/** A product tied to a line item, with the litres it needs and (optionally) its colour. */
type LineMaterial = {
  id: number;
  productName: string;
  litres: number;
  /** $ per litre typed over the catalogue price; null = catalogue price. */
  unitPriceOverride: number | null;
  sheen: string;
  colourName: string;
  colourHex: string;
  /** What it is for, in the estimator's words — the customer's usage chip. */
  note: string;
};
type Block = Area | LineBlock;
type SurfaceCalc = {
  qty: number; item?: RateItem; rate: number; isItem: boolean; chargeCents: number;
  paintingHr: number; prepHr: number; labourCents: number; volume: number;
  unitPriceCents: number; matCostCents: number; matPriceCents: number; totalCents: number;
};

const fmt = (c: number) => "$" + (c / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt0 = (c: number) => "$" + Math.round(c / 100).toLocaleString("en-AU");
// Unguessable base62 token for the customer link, minted once per estimate.
const genShareToken = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(28)), (n) => "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"[n % 62]).join("");
let nextId = 1;

// New estimates start with no inclusions — staff apply a "What's included"
// template (managed in Settings) or type their own bullets in the builder.
const DEFAULT_INCLUSIONS: string[] = [];
const SHEEN_LEVELS = ["Flat", "Matt", "Egg Shell", "Satin", "Low Sheen", "Semi Gloss", "Gloss", "High Gloss"];

// Relative times for the chat thread.
function relTime(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24); return `${d}d ago`;
}

// Quantity for a surface, from the AREA's dimensions and Room/Surface geometry.
// A surface can still override with a direct m²/lineal/count value.
const unitLabel = (item?: RateItem) =>
  !item ? "" : item.unit === "Hours Per Item" ? "items" : item.unit === "Lineal Metres" ? "m" : "m²";

/** Colour match on a substrate (Tom, 23 Aug): flagged, with codes when known. */
type ColourMatch = { required: boolean; code: string; brand: string; canSize: string };

/** Tom, 7 Sep: the estimator's sign-off on the customer's condition photos. */
type PhotoReview = { signedOffAt: string; photos: number };
/** Tom, 16 Sep: a product shown to the customer that no substrate row drives — a stain blocker, a primer. */
type ExtraPaint = { productName: string; usage: string };

export default function QuoteBuilder({
  rateCardId,
  rateCardVersion,
  rateItems,
  modifiers,
  products,
  settings,
  lineItems,
  areaNames,
  initial,
  company,
  inclusionTemplates = [],
  exclusionTemplates = [],
  terms = "",
  workOrder = null,
  woTicks = {},
  woPhotos = [],
  customerPhotos = null,
  bookingState = "none",
  contractors = [],
  initialView,
  backTo = null,
  presentations = [],
  typicalSizes = {},
  provenanceEdges = false,
  mode = "estimate",
  revisionBaseline = null,
  revisionVariations = [],
  revisionRequest = null,
}: {
  rateCardId: string | null;
  rateCardVersion: number | null;
  rateItems: RateItem[];
  modifiers: Modifier[];
  products: Product[];
  settings: Setting[];
  lineItems: LineItemRef[];
  areaNames: AreaNameRef[];
  initial: { id: string | null; number?: number | null; title: string | null; builder_state: unknown; share_token?: string | null; status?: string | null; sent_at?: string | null; viewed_at?: string | null; accepted_at?: string | null; accepted_name?: string | null; accepted_signature?: string | null; valid_until?: string | null; presentation_id?: string | null; lead_source?: string | null; sent_snapshot?: unknown; selected_options?: string[] | null; reporting_excluded_at?: string | null; reporting_excluded_reason?: string | null; online_estimate?: boolean | null } | null;
  company: CompanyProfile;
  inclusionTemplates?: InclusionTemplate[];
  exclusionTemplates?: InclusionTemplate[];
  terms?: string;
  workOrder?: WorkOrderRow | null;
  /** Live ticks from wo_surfaces, keyed by surface key — see WorkOrderDoc. */
  woTicks?: Record<string, SurfaceState>;
  /** Site photos, already signed server-side (the bucket is private). */
  woPhotos?: WOPhoto[];
  /** The customer's own photos on file (condition, facade), signed URLs. */
  customerPhotos?: EstimateDocuments | null;
  bookingState?: "none" | "requested" | "proposed" | "confirmed";
  contractors?: { id: string; name: string }[];
  initialView?: "builder" | "customer" | "workorder";
  /** Top-left link target, from ?from= — see lib/navigation/backTo.ts. */
  backTo?: BackTo | null;
  presentations?: { id: string; name: string; blocks: { kind: string; position: number; enabled: boolean; content: unknown }[] }[];
  typicalSizes?: Record<string, { L: number; W: number }>;
  /**
   * C7b (brief 3.3): on a wizard estimate every area gets a coloured left
   * edge — green where the customer confirmed it, amber where our assumption
   * still stands. The shell decides (it knows whether there is wizard data);
   * an in-house estimate has no customer to have confirmed anything, so no edge.
   */
  provenanceEdges?: boolean;
  /**
   * "revision" (addendum A2): the SAME builder, loaded with the job's working
   * scope instead of the estimate. Edits save to wo_working_scopes only — the
   * accepted estimate row is DB-frozen — and the diff against the accepted
   * baseline becomes engine-priced variations. Shared component + mode prop,
   * per CLAUDE.md; never a fork.
   */
  mode?: "estimate" | "revision";
  /** The accepted builder_state the revision diffs against. */
  revisionBaseline?: unknown;
  /** Revision-drafted variations already on the job (for the panel). */
  revisionVariations?: ExistingRevisionVariation[];
  /** The painter's raised request this revision prices (?variation=), if any. */
  revisionRequest?: RevisionRequest | null;
}) {
  const chargeFor = (t: string) => chargeOutCents(t, rateItems, hourlyRateOverride);

  const itemByKey = useMemo(() => {
    const m = new Map<string, RateItem>();
    for (const r of rateItems) m.set(`${r.category}::${r.code}`, r);
    return m;
  }, [rateItems]);
  const productByName = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of products) m.set(p.name, p);
    return m;
  }, [products]);
  // substrates grouped into folders (sub-category) per Interior/Exterior
  const subGroups = useMemo(() => {
    const g: Record<string, Record<string, PickerItem[]>> = { Interior: {}, Exterior: {} };
    for (const r of rateItems) {
      const cat = r.category === "Exterior" ? "Exterior" : "Interior";
      const sub = r.sub_category ?? "Other";
      ((g[cat] ||= {})[sub] ||= []).push(r);
    }
    // Plastering and raw-timber sealing price as prep hours, no rate row
    // needed (lib/capture/commit ALLOWANCE_DEFS) — the same lines capture writes.
    for (const cat of ["Interior", "Exterior"]) g[cat][ALLOWANCE_FOLDER] = ALLOWANCE_DEFS.map((d) => ({ code: d.code, unit: "Hours" }));
    return g;
  }, [rateItems]);
  const modGroups = useMemo(() => {
    const g: Record<string, Modifier[]> = {};
    for (const m of modifiers) (g[m.group_name] ||= []).push(m);
    return g;
  }, [modifiers]);

  const loaded = (initial?.builder_state ?? null) as { blocks?: Block[]; modSel?: Record<string, string>; contact?: Contact; jobAddress?: JobAddress; materials?: Record<string, string>; materialColours?: Record<string, { name: string; hex: string }>; sheens?: Record<string, string>; depositPct?: number; inclusions?: string[]; exclusions?: string[]; discountPct?: number; discountMode?: "pct" | "fixed"; discountFixedCents?: number; hourlyRateOverride?: number | null; contractorRateOverride?: number | null; preparationOverrideCents?: number | null; preparationHours?: number | null; cleaningHours?: number | null; adminNotes?: string; internalMaterials?: string[]; swms?: { path: string; name: string } | null; aiDeferred?: AiDeferred[]; idealPainters?: number | null; colourMatches?: Record<string, ColourMatch>; photoReview?: PhotoReview | null; extraPaints?: ExtraPaint[] } | null;
  // Deferred plan-reader decisions ride builder_state so the review gate can
  // price them; the builder carries them through saves — and, since 7 Sep,
  // RESOLVES one of them: the estimator's sign-off on the customer's photos.
  const [aiDeferred, setAiDeferred] = useState<AiDeferred[]>(() => loaded?.aiDeferred ?? []);
  const [photoReview, setPhotoReview] = useState<PhotoReview | null>(() => loaded?.photoReview ?? null);
  const photoDeferral = aiDeferred.find((d) => d.kind === PHOTO_REVIEW_KIND) ?? null;
  const customerPhotoList = useMemo(() => [...(customerPhotos?.plan && customerPhotos.plan.kind !== "floorplan" && customerPhotos.plan.kind !== "site_plan" ? [customerPhotos.plan] : []), ...(customerPhotos?.photos ?? [])], [customerPhotos]);
  function signOffPhotos() {
    setAiDeferred((ds) => ds.filter((d) => d.kind !== PHOTO_REVIEW_KIND));
    setPhotoReview({ signedOffAt: new Date().toISOString(), photos: customerPhotoList.length });
  }
  const [blocks, setBlocks] = useState<Block[]>(() => {
    const b = loaded?.blocks;
    if (b && b.length) {
      const ids = b.flatMap((x) => [x.id, ...(x.kind === "area" ? x.surfaces.map((s) => s.id) : [])]);
      nextId = Math.max(nextId, ...ids) + 1;
      return b;
    }
    return [newArea()];
  });
  /** Every customer-named extra still waiting on a person, with its area. */
  const customerAsks = useMemo(
    () => blocks.flatMap((b) => (b.kind === "area" && b.customerCustom?.length
      ? b.customerCustom.map((text, index) => ({ areaId: b.id, areaName: b.name, text, index }))
      : [])),
    [blocks],
  );
  /** Take one off the area — the estimator has priced it, or it isn't real.
   * The matching review-gate deferral goes with it, or the gate would keep
   * refusing a send for something already dealt with. */
  const clearCustomerAsk = (areaId: number, index: number, text: string) => {
    setBlocks((bs) => bs.map((b) => (b.kind === "area" && b.id === areaId
      ? { ...b, customerCustom: (b.customerCustom ?? []).filter((_, i) => i !== index) }
      : b)));
    setAiDeferred((ds) => ds.filter((d) => !(d.kind === "custom_surface" && d.what.includes(text))));
  };
  const [modSel, setModSel] = useState<Record<string, string>>(() => loaded?.modSel ?? {});
  // Ideal crew size (Tom, 23 Aug) — the scheduler divides the estimated hours
  // by it to land the job with the right number of days.
  const [idealPainters, setIdealPainters] = useState<number | null>(() => loaded?.idealPainters ?? null);
  // Materials — the GLOBAL paint choice per surface type, keyed "${type}::${code}".
  // A surface with productName === null follows this global default (falling back
  // to the rate card's default_product); a surface with productName set is PINNED
  // (a deliberate per-area override) and a global change skips it. Because a new
  // surface starts null, areas added after a global change inherit the current
  // default automatically.
  const [materials, setMaterials] = useState<Record<string, string>>(() => loaded?.materials ?? {});
  // Global colour per surface type (same cascade model as the product): choose the
  // walls colour once and every un-pinned wall follows it; a per-surface colour wins.
  const [materialColours, setMaterialColours] = useState<Record<string, { name: string; hex: string }>>(() => loaded?.materialColours ?? {});
  // Colour match per substrate (Tom, 23 Aug): flagged here, codes given here
  // or left for the painter to supply on the job. Keyed like materialColours.
  const [colourMatches, setColourMatches] = useState<Record<string, ColourMatch>>(() => loaded?.colourMatches ?? {});
  const materialKey = (type: string, code: string) => `${type}::${code}`;
  const colourFor = (type: string, s: Surface): { name: string; hex: string } =>
    s.color ? { name: s.color, hex: s.colorHex || "" } : materialColours[materialKey(type, s.code)] ?? { name: "", hex: "" };
  // Effective product NAME for a surface: pin → global → rate-card default.
  // Delegates to lib/pricing so product resolution has one definition, not two.
  const productNameFor = (type: string, s: Surface): string | null =>
    pricingProductNameFor(type, s as unknown as SurfaceInput, materials, itemByKey);
  const [contact, setContact] = useState<Contact | null>(() => loaded?.contact ?? null);
  const [jobAddress, setJobAddress] = useState<JobAddress | null>(() => loaded?.jobAddress ?? null);
  // Deposit payable on acceptance, as a % of the GST-inclusive total. Defaults to 50%.
  // A saved estimate keeps its own deposit %; a NEW one reads the Settings
  // value (Tom's 24 Aug ruling: no percentage literals — one source of truth).
  const [depositPct, setDepositPct] = useState<number>(
    () => loaded?.depositPct ?? depositPctFromSettings(settings),
  );
  // Presentation tick — which presentation (if any) injects into the customer view.
  const [presentationId, setPresentationId] = useState<string | null>(initial?.presentation_id ?? null);
  // Lead source (dashboard 0a): where this job came from. Pre-filled from the
  // account's first touch by the database; a staff pick fills the account when
  // it has none. Required before Send — the server refuses without it.
  const [leadSource, setLeadSource] = useState<LeadSource | null>(isLeadSource(initial?.lead_source) ? initial.lead_source : null);
  // 20270184: a test job (or a duplicate) left out of every dashboard number. Saved on the spot, not with the builder.
  // Tom, 3 Dec 2026: "Online estimate (quote without a visit)" — server-owned, saved by its own RPC the moment it is ticked.
  const [onlineEstimate, setOnlineEstimate] = useState<boolean>(initial?.online_estimate === true);
  const [onlineEstimateMsg, setOnlineEstimateMsg] = useState<string>("");
  const toggleOnlineEstimate = async (next: boolean) => {
    if (!initial?.id) return;
    setOnlineEstimate(next); setOnlineEstimateMsg("Saving…");
    const r = await setOnlineEstimateAction({ estimateId: initial.id, online: next });
    if (!r.ok) { setOnlineEstimate(!next); setOnlineEstimateMsg(r.error); return; }
    setOnlineEstimateMsg(next ? "Saved — shows as Online estimate on the list." : "Saved — no longer an online estimate.");
  };
  const [reportingExcluded, setReportingExcluded] = useState<boolean>(Boolean(initial?.reporting_excluded_at));
  const [reportingExcludedMsg, setReportingExcludedMsg] = useState<string>("");
  const toggleReportingExcluded = async (next: boolean) => {
    if (!initial?.id) return;
    setReportingExcluded(next); setReportingExcludedMsg("Saving…");
    const r = await setReportingExcludedAction({ estimateId: initial.id, excluded: next, reason: next ? "test job" : undefined });
    if (!r.ok) { setReportingExcluded(!next); setReportingExcludedMsg(r.error); return; }
    setReportingExcludedMsg(next ? "Left out of the dashboard from now on." : "Counted on the dashboard again.");
  };
  // The list is loaded with the page, then REFRESHED whenever this tab regains
  // focus or the picker is opened — a presentation made in Settings a minute
  // ago must be offered without a reload (Tom, 3 Sep: "make sure any future
  // presentations show up"). Same select as the server page, under staff RLS.
  const [presList, setPresList] = useState(presentations);
  const refreshPresentations = useCallback(async () => {
    const { data } = await createClient()
      .from("presentations")
      .select("id, name, is_default, presentation_blocks(kind, position, enabled, content)")
      .order("name");
    if (!data) return;
    type Row = { id: string; name: string; presentation_blocks: { kind: string; position: number; enabled: boolean; content: unknown }[] | null };
    setPresList((data as Row[]).map((p) => ({
      id: p.id, name: p.name,
      blocks: (p.presentation_blocks ?? []).slice().sort((a, b) => a.position - b.position),
    })));
  }, []);
  useEffect(() => {
    const onFocus = () => { void refreshPresentations(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshPresentations]);
  const presentationDoc = () => {
    const p = presList.find((x) => x.id === presentationId);
    if (!p) return null;
    const blocks = p.blocks.filter((b) => b.enabled).sort((a, z) => a.position - z.position).map((b) => ({ kind: b.kind, content: b.content }));
    return blocks.length ? { blocks } : null;
  };
  // What's included / not included — one bullet per line, shown to the customer.
  const [inclusions, setInclusions] = useState<string[]>(() => loaded?.inclusions ?? DEFAULT_INCLUSIONS);
  const [exclusions, setExclusions] = useState<string[]>(() => loaded?.exclusions ?? []);
  // Calculations panel — a global $/hr override (blank = use the rate card) and a
  // percentage discount applied to the ex-GST subtotal (shown on the estimate).
  const [hourlyRateOverride, setHourlyRateOverride] = useState<number | null>(() => loaded?.hourlyRateOverride ?? null);
  // The Preparation line's amount (cents) when the estimator has typed one; null = Settings default.
  const [preparationOverrideCents, setPreparationOverrideCents] = useState<number | null>(() => loaded?.preparationOverrideCents ?? null);
  // Tom, 17 Sep: contractor time on the Preparation line (hours; null = none).
  const [preparationHours, setPreparationHours] = useState<number | null>(() => loaded?.preparationHours ?? null);
  // Go-live brief §3 (18 Nov 2026): cleaning hours — null = the job-size scale, a number = the estimator's own (0 = none).
  const [cleaningHours, setCleaningHours] = useState<number | null>(() => loaded?.cleaningHours ?? null);
  // Tom, 17 Sep: admin notes for the estimator — staff only, never on the
  // customer's copy or the work order. Lives in builder_state.
  const [adminNotes, setAdminNotes] = useState<string>(() => loaded?.adminNotes ?? "");
  // Movements Session 7 (ruling 12, 17): the internal Materials & sundries list — one line per
  // item the painter needs that isn't paint. Staff only, never on the customer's copy; at issue
  // (and on every sync) the lines become the job's wo_material_lines (source = estimate).
  const [internalMaterials, setInternalMaterials] = useState<string[]>(() => (Array.isArray(loaded?.internalMaterials) ? loaded!.internalMaterials!.filter((x) => typeof x === "string") : []));
  // Tom, 18 Sep: this job's SWMS (a PDF in presentation-docs), downloadable by
  // the customer beside the public liability card. null = none attached.
  const [swms, setSwms] = useState<{ path: string; name: string } | null>(() => loaded?.swms ?? null);
  // What we pay the contractor per hour (margin only, never shown to the customer).
  // Blank falls back to the settings default.
  const [contractorRateOverride, setContractorRateOverride] = useState<number | null>(() => loaded?.contractorRateOverride ?? null);
  // Sheen per MATERIAL ROW (Tom, 5 Sep 2026): keyed like materialColours,
  // "${type}::${code}", and saved with the estimate. It used to be keyed by
  // product name and written to the products table, so changing the sheen on
  // one row moved every row on the same paint — on every estimate, past and
  // future. The catalogue's products.finish is now only the default a row
  // starts from (Settings → Products still edits that).
  const [sheens, setSheens] = useState<Record<string, string>>(() => loaded?.sheens ?? {});
  const sheenForKey = (key: string, productName: string): string => sheens[key] ?? productByName.get(productName)?.finish ?? "";
  // Tom, 7 Oct: a NAMED group of surfaces (its own Materials row) may carry its
  // own sheen; the substrate's sheen is the fallback.
  const sheenFor = (type: string, s: Surface): string => {
    const label = s.clientLabel.trim();
    const named = label && label !== s.code ? sheens[`${materialKey(type, s.code)}::${label}`] : undefined;
    return named ?? sheenForKey(materialKey(type, s.code), productNameFor(type, s) ?? "");
  };
  const [discountMode, setDiscountMode] = useState<"pct" | "fixed">(() => loaded?.discountMode ?? "pct");
  const [discountPct, setDiscountPct] = useState<number>(() => loaded?.discountPct ?? 0);
  const [discountFixedCents, setDiscountFixedCents] = useState<number>(() => loaded?.discountFixedCents ?? 0);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [quoteId, setQuoteId] = useState<string | null>(initial?.id ?? null);
  // estimates.number — set by trigger on insert (migration 20270204), read back on the first save.
  const [estimateNumber, setEstimateNumber] = useState<number | null>(initial?.number ?? null);
  /** Capture on an unsaved estimate saves first — this is that moment. */
  const [capturing, setCapturing] = useState(false);
  const router = useRouter();
  // Customer-view / send state. The share_token is minted on first save so the
  // link is stable; the estimate stays a draft until Sent, and locks on accept.
  const [shareToken, setShareToken] = useState<string | null>(initial?.share_token ?? null);
  const [estStatus, setEstStatus] = useState<string>(initial?.status ?? "draft");
  const [sentAt, setSentAt] = useState<string | null>(initial?.sent_at ?? null);
  const [validUntil, setValidUntil] = useState<string | null>(initial?.valid_until ?? null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  // Pre-send dialog + the per-channel outcome shown in the share modal after.
  const [sendDialogOpen, setSendDialogOpen] = useState(false);
  const [sendingNow, setSendingNow] = useState(false);
  const [deliveryOutcome, setDeliveryOutcome] = useState<DeliveryOutcome | null>(null);
  const revision = mode === "revision";
  // In revision mode "accepted" is exactly why we're here — the working scope
  // is editable while the estimate row itself stays DB-frozen.
  const locked = estStatus === "accepted" && !revision;
  // Email/SMS wording templates, managed in Settings → Messaging. The settings
  // prop is typed for numeric pricing rows, so widen it to read this jsonb row.
  const messaging: MessagingSettings = useMemo(
    () => ({
      ...DEFAULT_MESSAGING,
      ...(((settings as { key: string; value: unknown }[]).find((s) => s.key === MESSAGING_KEY)?.value as Partial<MessagingSettings>) ?? {}),
    }),
    [settings],
  );
  // Three views on the same record: Builder | Customer view | Work order.
  // Deep-linkable: the scheduling board sends staff straight to the work order
  // tab, which is the only place a job can be issued.
  /**
   * A saved estimate opens on the ESTIMATE view — the snapshot the customer is
   * looking at — and editing is a deliberate act via "Edit estimate". A brand
   * new estimate has nothing to show yet, so it opens in the builder.
   */
  // Always open on the builder itself — a saved estimate used to open in the
  // customer view, which meant an extra click before any editing. A
  // ?view=customer / ?view=workorder deep-link still wins.
  const [viewMode, setViewMode] = useState<"builder" | "customer" | "workorder">(
    initialView ?? "builder",
  );
  // Editing is off until asked for, so nobody changes a live quote by accident.
  // A revision exists to be edited, so it opens hot.
  const [editing, setEditing] = useState(!initial?.id || mode === "revision");

  /**
   * The published customer document. This — not a live rebuild of the current
   * form state — is what both the customer and staff look at, so the two can
   * never disagree. Saving republishes it, so it's held in state and refreshed
   * there rather than needing a page reload.
   */
  // Tom, 16 Sep: the options the customer ticked (and staff added since) on an accepted job.
  const [selectedOptions, setSelectedOptions] = useState<string[]>(() => initial?.selected_options ?? []);
  const [optionMsg, setOptionMsg] = useState("");
  const [sentSnapshot, setSentSnapshot] = useState<CustomerSnapshot | null>(
    (initial?.sent_snapshot as CustomerSnapshot | null) ?? null,
  );
  const customerView = viewMode === "customer";
  const workOrderView = viewMode === "workorder";
  // Revision mode, INVOICE tab: print the previewed sheet alone. The body
  // attribute switches invoice-preview-print.css on for the print and is
  // taken off again when the dialog closes (afterprint), with a fallback.
  const downloadPreviewPdf = () => {
    document.body.setAttribute("data-print-invoice", "1");
    const done = () => document.body.removeAttribute("data-print-invoice");
    window.addEventListener("afterprint", done, { once: true });
    window.setTimeout(done, 60_000);
    window.print();
  };
  // Work order editable fields — persisted to the work_orders row once it exists
  // (created on acceptance); before that the Work order tab is a live preview.
  const [woContractorId, setWoContractorId] = useState<string | null>(workOrder?.contractor_id ?? null);
  const [woStartDate, setWoStartDate] = useState<string | null>(workOrder?.start_date ?? null);
  // Tom, 15 Sep: an outside job that priced access (second storey, steep or
  // tight) arrives with the note already written; staff edit from there.
  const [woAccessNotes, setWoAccessNotes] = useState<string>(workOrder?.access_notes ?? (loaded as { accessNote?: string } | null)?.accessNote ?? "");
  const [woCrewNotes, setWoCrewNotes] = useState<string>(workOrder?.crew_notes ?? "");
  const [woColours, setWoColours] = useState<Record<string, { name: string; hex: string; status: "tbc" | "confirmed" }>>(() => {
    const c = (workOrder?.colours ?? {}) as Record<string, { name?: string; hex?: string; status?: string }>;
    const out: Record<string, { name: string; hex: string; status: "tbc" | "confirmed" }> = {};
    for (const k of Object.keys(c)) out[k] = { name: c[k]?.name ?? "", hex: c[k]?.hex ?? "", status: c[k]?.status === "confirmed" ? "confirmed" : "tbc" };
    return out;
  });
  const [woHours, setWoHours] = useState<Record<string, number>>(() => workOrder?.hours_overrides ?? {});
  // Per-area finish exceptions: { areaId: "PG-4" }. Anything absent inherits the
  // job's level, so the common case stays empty.
  const [woAreaFinish, setWoAreaFinish] = useState<Record<string, string>>(() => (workOrder?.area_finish ?? {}) as Record<string, string>);
  const [woIssuing, setWoIssuing] = useState(false);
  const [woLink, setWoLink] = useState<string | null>(null);
  // Persist a work-order field change (only when the row exists, i.e. accepted).
  const patchWorkOrder = async (patch: Record<string, unknown>) => {
    if (!workOrder) return;
    // contractor_id and start_date are server-owned since R2 — they move through
    // a validated action. Everything else here is hand-edited content (colours,
    // crew notes, hours overrides) and still writes directly under RLS.
    const { contractor_id, start_date, ...rest } = patch as {
      contractor_id?: string | null; start_date?: string | null;
    } & Record<string, unknown>;

    if (contractor_id !== undefined || start_date !== undefined) {
      const r = await setWorkOrderScheduleAction({
        workOrderId: workOrder.id,
        contractorId: contractor_id ?? null,
        startDate: start_date ?? null,
      });
      if (!r.ok) setSaveMsg(r.message);
    }
    if (Object.keys(rest).length > 0) {
      // Colours, crew notes and hours overrides. These are what the contractor
      // works to, so a dropped write is a real problem — and R2's column
      // lockdown means a permission error here is exactly how it would show up.
      const r = await createClient().from("work_orders").update(rest).eq("id", workOrder.id);
      if (!reportIfError(r, { where: "workorder.patch", extra: { fields: Object.keys(rest) } })) {
        setSaveMsg(`Couldn't save the work order — ${errorMessage(r.error)}`);
      }
    }
  };
  // Folder navigation: null = the list; otherwise we've drilled into an area,
  // a surface within an area, or a line item. "Done" pops back up a level.
  type View =
    | { type: "area"; id: number }
    | { type: "line"; id: number }
    | { type: "surface"; areaId: number; sid: number };
  const [view, setView] = useState<View | null>(null);
  // Drilling INTO a folder opens it at the top; coming back OUT lands where
  // you were (Tom, 29 Sep: "when you come out of a substrate or line item, it
  // stays in the same place in the estimate to save scrolling down again").
  // The position is remembered per level — the list, and each area — because
  // the list unmounts while a folder is open, so the browser has nothing to
  // restore on its own.
  const scrollMemo = useRef<Map<string, number>>(new Map());
  const prevViewKey = useRef<string>("list");
  const viewKey = view === null ? "list" : view.type === "area" ? `area:${view.id}` : view.type === "surface" ? `surface:${view.areaId}:${view.sid}` : `line:${view.id}`;
  useEffect(() => {
    const from = prevViewKey.current;
    if (from === viewKey) return;
    prevViewKey.current = viewKey;
    const remembered = scrollMemo.current.get(viewKey);
    // Coming back up to a level seen before restores it after the list has
    // painted; anything else (a fresh folder) starts at the top.
    if (remembered != null && remembered > 0) {
      scrollMemo.current.delete(viewKey);
      requestAnimationFrame(() => window.scrollTo({ top: remembered }));
    } else {
      window.scrollTo({ top: 0 });
    }
  }, [viewKey]);
  /** Every drill-down goes through here so the level being left remembers its scroll. */
  const goView = (next: View | null) => {
    scrollMemo.current.set(prevViewKey.current, window.scrollY);
    setView(next);
  };
  const [areaPickerOpen, setAreaPickerOpen] = useState(false);
  // Surface (substrate) folder picker: which area, and whether adding new or changing an existing surface.
  const [surfacePicker, setSurfacePicker] = useState<{ areaId: number; sid: number | null } | null>(null);
  // Drag-and-drop reorder of blocks (areas + line items).
  const [dragId, setDragId] = useState<number | null>(null);
  const [dragEnabledId, setDragEnabledId] = useState<number | null>(null);
  const [overId, setOverId] = useState<number | null>(null);
  const moveBlock = (fromId: number, toId: number) =>
    setBlocks((bs) => {
      const from = bs.findIndex((b) => b.id === fromId);
      const to = bs.findIndex((b) => b.id === toId);
      if (from < 0 || to < 0 || from === to) return bs;
      const copy = [...bs];
      const [moved] = copy.splice(from, 1);
      const insertAt = copy.findIndex((b) => b.id === toId);
      copy.splice(from < to ? insertAt + 1 : insertAt, 0, moved);
      return copy;
    });
  // Tom, 10 Sep: reordering on a phone or iPad. HTML5 drag events never fire
  // from a finger, so the grip also understands a HOLD: keep a finger (or a
  // pen) still on it for a second and the row lifts — slide it over another
  // row and let go. Moving before the second is up is a scroll, not a drag,
  // and cancels the hold. A mouse keeps the native drag it always had.
  const HOLD_MS = 1000;
  const holdTimer = useRef<number | null>(null);
  const holdStart = useRef<{ x: number; y: number } | null>(null);
  const touchDrag = useRef<{ id: number; over: number | null } | null>(null);
  const clearHold = () => {
    if (holdTimer.current != null) window.clearTimeout(holdTimer.current);
    holdTimer.current = null;
    holdStart.current = null;
  };
  const gripDown = (id: number) => (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.pointerType === "mouse") { setDragEnabledId(id); return; }
    clearHold();
    holdStart.current = { x: e.clientX, y: e.clientY };
    const el = e.currentTarget;
    const pointerId = e.pointerId;
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null;
      touchDrag.current = { id, over: null };
      setDragId(id);
      try { el.setPointerCapture(pointerId); } catch { /* the finger already lifted */ }
      if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate?.(30);
    }, HOLD_MS);
  };
  const gripMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    const d = touchDrag.current;
    if (d) {
      e.preventDefault();
      const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-block-id]");
      const over = under ? Number(under.dataset.blockId) : null;
      if (over !== d.over) { d.over = over; setOverId(over != null && over !== d.id ? over : null); }
      // Near the top or bottom of the screen the page creeps so a long list can be crossed.
      const edge = 72;
      if (e.clientY < edge) window.scrollBy(0, -12);
      else if (e.clientY > window.innerHeight - edge) window.scrollBy(0, 12);
      return;
    }
    if (holdStart.current && Math.hypot(e.clientX - holdStart.current.x, e.clientY - holdStart.current.y) > 8) clearHold();
  };
  const gripUp = (drop: boolean) => (e: React.PointerEvent<HTMLSpanElement>) => {
    const d = touchDrag.current;
    if (d) {
      touchDrag.current = null;
      if (drop && d.over != null && d.over !== d.id) moveBlock(d.id, d.over);
      setDragId(null); setOverId(null);
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      return;
    }
    clearHold();
    if (e.pointerType === "mouse") setDragEnabledId(null);
  };
  const [saveMsg, setSaveMsg] = useState("");
  const [saving, setSaving] = useState(false);
  /** Embedded assistant bridge (see builderBridge.ts): unsaved edits are
   *  flushed before an assistant turn; the page remounts this builder after. */
  const savedStateRef = useRef<string>("");
  const dirtyRef = useRef<() => boolean>(() => false);
  const [templateModal, setTemplateModal] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [statusMenu, setStatusMenu] = useState(false);
  const [declineModal, setDeclineModal] = useState(false);
  const [declineReason, setDeclineReason] = useState("");
  const [statusBusy, setStatusBusy] = useState(false);
  const [materialsOpen, setMaterialsOpen] = useState(true);
  // Tom, 16 Sep: paints added by hand to "The paint we're supplying" (a primer,
  // a stain blocker) — shown to the customer, never priced, never a surface.
  const [extraPaints, setExtraPaints] = useState<ExtraPaint[]>(() => (Array.isArray(loaded?.extraPaints) ? loaded!.extraPaints! : []));
  /** Tom, 18 Sep: narrows every paint dropdown in Materials. */
  const [paintSearch, setPaintSearch] = useState("");
  const [extraPick, setExtraPick] = useState("");
  // Right-column tools bar: Activity / Chat / Calculations / Follow-ups.
  const [rightTab, setRightTab] = useState<null | "activity" | "chat" | "calc" | "followups">(null);
  const [questions, setQuestions] = useState<{ message: string; created_at: string }[]>([]);
  const [messages, setMessages] = useState<{ id: string; direction: "staff" | "customer"; body: string; author_name: string | null; created_at: string; via?: string | null }[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const [chatMsg, setChatMsg] = useState("");

  function newArea(preset?: { name: string; type: "Interior" | "Exterior" }): Area {
    const type = preset?.type ?? "Interior";
    return {
      id: nextId++,
      kind: "area",
      name: preset?.name ?? "New area",
      type,
      areaType: type === "Exterior" ? "surface" : "room",
      L: 0, W: 0, H: 2.4, isOption: false, description: "", open: true, media: [], surfaces: [],
    };
  }
  function newSurface(): Surface {
    return {
      id: nextId++, code: "", internalLabel: "", clientLabel: "", coats: 2, count: 1, hidden: false, isOption: false, media: [], measureL: null, measureH: null, qtyOverride: null,
      rateOverride: null, paintingHrOverride: null, prepHr: 0, priceOverride: null, productName: null, color: "", colorHex: "",
      coverageOverride: null, volumeOverride: null, unitPriceOverride: null, crewNote: "",
      hideQty: false, showCoats: false, showPrice: false, useCustomRate: false, customRate: null,
      open: false,
    };
  }
  function newLine(): LineBlock {
    return { id: nextId++, kind: "line", name: "", type: "Interior", mode: "hourly", hours: 0, rate: 85, qty: 1, unitPrice: 0, custom: 0, cost: 0, woHours: 0, description: "", clientNote: "", crewNote: "", hidden: false, isOption: false, subcontractorExpense: false, media: [], open: true, detailsOpen: false, materials: [] };
  }

  const patchBlock = (id: number, patch: Partial<Area> | Partial<LineBlock>) =>
    setBlocks((bs) => bs.map((b) => (b.id === id ? ({ ...b, ...patch } as Block) : b)));
  const patchSurface = (areaId: number, sid: number, patch: Partial<Surface>) =>
    setBlocks((bs) =>
      bs.map((b) =>
        b.id === areaId && b.kind === "area"
          ? { ...b, surfaces: b.surfaces.map((s) => (s.id === sid ? { ...s, ...patch } : s)) }
          : b,
      ),
    );
  /**
   * The coat count a substrate arrives with, off the rate card's own
   * default_coats column (21 Aug: unpainted brick is sealer + two topcoats,
   * so it must land on 3 without anyone remembering). The column has existed
   * since rate card v7 and was read by nothing; two is still the fallback.
   */
  const defaultCoatsFor = (type: string, code: string): number => {
    const cat = type === "Exterior" ? "Exterior" : "Interior";
    const n = itemByKey.get(`${cat}::${code}`)?.default_coats;
    return typeof n === "number" && n >= 1 && n <= 6 ? n : 2;
  };
  // Choose a substrate for a surface. Seeds the internal/client labels and, on the
  // FIRST selection, appends the substrate's label to the area's client Description.
  const selectSubstrate = (areaId: number, sid: number, code: string) =>
    setBlocks((bs) =>
      bs.map((b) => {
        if (b.id !== areaId || b.kind !== "area") return b;
        const prev = b.surfaces.find((s) => s.id === sid);
        const firstPick = !prev?.code && !!code;
        // Tom, 16 Sep: "Change" to a different substrate renames it for the
        // customer too — the labels follow the new pick every time the code
        // changes (a re-pick of the same code keeps whatever was typed).
        const changed = !!prev?.code && !!code && prev.code !== code;
        const surfaces = b.surfaces.map((s) =>
          s.id === sid
            ? {
                ...s, code,
                internalLabel: changed ? code : (s.internalLabel || code),
                clientLabel: changed ? code : (s.clientLabel || code),
                // Only on the first pick — re-picking must not silently undo
                // an estimator's own coat count.
                coats: firstPick ? defaultCoatsFor(b.type, code) : s.coats,
              }
            : s,
        );
        let description = b.description ?? "";
        if (firstPick) {
          const line = `<p>${code}</p>`;
          description = description.trim() ? description + line : line;
        } else if (changed && prev) {
          // The customer-facing description carries one line per substrate as
          // picked; swap the old name for the new where it still reads verbatim.
          for (const oldName of [prev.clientLabel, prev.code]) {
            if (oldName && description.includes(`<p>${oldName}</p>`)) {
              description = description.replace(`<p>${oldName}</p>`, `<p>${code}</p>`);
              break;
            }
          }
        }
        return { ...b, surfaces, description };
      }),
    );
  // Add a brand-new surface with a chosen substrate (from the folder picker) and
  // append its label to the area description.
  const addSurfaceWithCode = (areaId: number, code: string): number => {
    // Tom, 7 Sep: an hour allowance from the picker starts at one prep hour
    // with the crew-note field for WHERE — the shape capture commits.
    const allowance = ALLOWANCE_DEFS.find((d) => d.code === code) ?? null;
    const surf: Surface = {
      ...newSurface(), code, internalLabel: allowance?.label ?? code, clientLabel: allowance?.label ?? code, open: true,
      ...(allowance ? { prepHr: 1, hideQty: true, showCoats: false, crewNote: allowance.stamp } : {}),
    };
    setBlocks((bs) =>
      bs.map((b) => {
        if (b.id !== areaId || b.kind !== "area") return b;
        surf.coats = allowance ? 1 : defaultCoatsFor(b.type, code);
        const line = `<p>${code}</p>`;
        const description = (b.description ?? "").trim() ? b.description + line : line;
        return { ...b, surfaces: [...b.surfaces, surf], description };
      }),
    );
    return surf.id;
  };
  const removeBlock = (id: number) => setBlocks((bs) => bs.filter((b) => b.id !== id));
  const duplicateBlock = (id: number) =>
    setBlocks((bs) => {
      const i = bs.findIndex((b) => b.id === id);
      if (i < 0) return bs;
      const b = bs[i];
      const clone: Block =
        b.kind === "area"
          ? { ...b, id: nextId++, name: `${b.name} (copy)`, surfaces: b.surfaces.map((s) => ({ ...s, id: nextId++ })) }
          : { ...b, id: nextId++ };
      return [...bs.slice(0, i + 1), clone, ...bs.slice(i + 1)];
    });
  const duplicateSurface = (areaId: number, sid: number) =>
    setBlocks((bs) =>
      bs.map((b) => {
        if (b.id !== areaId || b.kind !== "area") return b;
        const i = b.surfaces.findIndex((s) => s.id === sid);
        if (i < 0) return b;
        const clone = { ...b.surfaces[i], id: nextId++ };
        return { ...b, surfaces: [...b.surfaces.slice(0, i + 1), clone, ...b.surfaces.slice(i + 1)] };
      }),
    );

  const finishChosen = !!modSel["Level of Finish"];

  // ---- pricing ----
  // All arithmetic lives in lib/pricing. This component only assembles the
  // inputs and renders what comes back — it must never compute a cent itself,
  // because the server has to be able to reproduce the same numbers.
  const pricingCtx: PricingContext = useMemo(
    () => ({ rateItems, products, modifiers, settings }),
    [rateItems, products, modifiers, settings],
  );
  const adjustments: Adjustments = useMemo(
    () => ({ modSel, materials, discountPct, discountMode, discountFixedCents, hourlyRateOverride, contractorRateOverride, preparationOverrideCents, preparationHours, cleaningHours }),
    [modSel, materials, discountPct, discountMode, discountFixedCents, hourlyRateOverride, contractorRateOverride, preparationOverrideCents, preparationHours, cleaningHours],
  );
  const rates = useMemo(() => resolveRates(pricingCtx, adjustments), [pricingCtx, adjustments]);
  // What is still assumed on this estimate, priced and ordered - the $150 gate.
  const review = useMemo(
    () => reviewGate(blocks as unknown as Parameters<typeof reviewGate>[0], pricingCtx, adjustments, typicalSizes, aiDeferred),
    [blocks, pricingCtx, adjustments, typicalSizes, aiDeferred],
  );
  const gstRate = rates.gstRate;
  const contractorHourlyCents = rates.contractorHourlyCents;

  const itemsIdx = useMemo(() => itemIndex(rateItems), [rateItems]);
  const productsIdx = useMemo(() => productIndex(products), [products]);
  const jobMod = useMemo(() => jobModifier(modifiers, modSel), [modifiers, modSel]);

  /** Thin adapter: the module's result plus the rate item the UI labels with. */
  const surfaceCalc = (area: Area, s: Surface): SurfaceCalc => {
    const r = priceSurface(
      area as unknown as AreaInput,
      s as unknown as SurfaceInput,
      pricingCtx,
      adjustments,
      rates,
      itemsIdx,
      productsIdx,
      jobMod,
    );
    return { ...r, item: itemsIdx.get(`${area.type}::${s.code}`) };
  };
  const lineCalc = (l: LineBlock) => priceLine(l as unknown as LineInput, { productsByName: productByName, markup: rates.markup });

  const totals = useMemo(() => {
    const t = priceEstimateTotals(blocks as unknown as BlockInput[], pricingCtx, adjustments);
    // Same field names the component has always used, so nothing below changes.
    return {
      subtotal: t.subtotalCents,
      sundries: t.sundriesCents,
      sundriesDefault: t.sundriesDefaultCents,
      preparationHours: t.preparationHours,
      preparationHoursCents: t.preparationHoursCents,
      cleaningHours: t.cleaningHours,
      cleaningHoursCents: t.cleaningHoursCents,
      allowanceDefaults: t.allowanceDefaults,
      cleaningRateCents: t.cleaningRateCents,
      discountCents: t.discountCents,
      netSubtotal: t.netSubtotalCents,
      gst: t.gstCents,
      total: t.totalCents,
      contractorHours: t.contractorHours,
      contractorOffer: t.contractorOfferCents,
      materialsCost: t.materialsCostCents,
      margin: t.marginCents,
      thirdPartyPrice: t.thirdPartyPriceCents,
      thirdPartyCost: t.thirdPartyCostCents,
    };
  }, [blocks, pricingCtx, adjustments]);

  // What the working scope IS right now: the loaded scope with the live fields
  // over it — the same shape save() writes. 28 Logan St, 12 Oct 2026: this
  // was built from a hand-picked list that left out preparationHours, so an
  // untouched job with Preparation hours read "Pricing adjustments changed ·
  // 4 hr" against its own accepted scope.
  const revisionCurrentState = useMemo(
    () => ({ ...(loaded ?? {}), blocks, ...adjustments }) as RevisionState,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loaded is the mount-time scope
    [blocks, adjustments],
  );

  // Revision preview: the live diff of what's on screen vs the accepted
  // baseline, priced by the same engine. Display only — the server action
  // recomputes from the SAVED scope before any variation is written.
  const revisionDiff = useMemo(() => {
    if (!revision || !revisionBaseline) return null;
    // A section whose SIGNED change was taken back out still owes the
    // customer a credit — it stays on the list until that is drafted.
    return withSignedReversals(
      diffRevision(revisionBaseline as RevisionState, revisionCurrentState, pricingCtx),
      revisionVariations,
      revisionBaseline as RevisionState,
      revisionCurrentState,
    );
  }, [revision, revisionBaseline, revisionCurrentState, pricingCtx, revisionVariations]);

  // Tom, 12–13 Oct 2026: before a revision save moves the contractor's hours
  // or their hourly RATE, say so — and where it goes. A rate change never goes
  // to the customer; an hours change always does (Save & draft), then to the
  // painter. Figures are the engine's, against the scope as last saved.
  const contractorRateCents = rates.contractorRateOverride != null ? Math.round(rates.contractorRateOverride * 100) : rates.contractorHourlyCents;
  const savedContractorRef = useRef<{ hours: number; offer: number; rate: number } | null>(null);
  if (savedContractorRef.current === null) savedContractorRef.current = { hours: totals.contractorHours, offer: totals.contractorOffer, rate: contractorRateCents };
  async function saveRevisionChecked(): Promise<{ id: string | null; token: string | null } | null> {
    const before = savedContractorRef.current;
    if (revision && before) {
      const notes = revisionSaveWarnings(before, { hours: totals.contractorHours, offer: totals.contractorOffer, rate: contractorRateCents });
      if (notes.length && !window.confirm(`${notes.join("\n\n")}\n\nSave now?`)) return null;
    }
    return save();
  }

  // Undo ONE change (Tom, 12 Oct 2026): the panel row's section goes back to
  // the accepted scope, every other change stays, and the working scope is
  // saved straight after so the row is gone for good, not just on screen.
  const [revertSaveTick, setRevertSaveTick] = useState(0);
  function revertRevisionChange(blockRef: string) {
    if (!revisionBaseline) return;
    const next = revertChange(revisionBaseline as RevisionState, revisionCurrentState, blockRef);
    if (blockRef === "adjustments") {
      setModSel((next.modSel as Record<string, string> | undefined) ?? {});
      setMaterials((next.materials as Record<string, string> | undefined) ?? {});
      setDiscountPct((next.discountPct as number | undefined) ?? 0);
      setDiscountMode((next.discountMode as "pct" | "fixed" | undefined) ?? "pct");
      setDiscountFixedCents((next.discountFixedCents as number | undefined) ?? 0);
      setHourlyRateOverride((next.hourlyRateOverride as number | null | undefined) ?? null);
      setContractorRateOverride((next.contractorRateOverride as number | null | undefined) ?? null);
      setPreparationOverrideCents((next.preparationOverrideCents as number | null | undefined) ?? null);
      setPreparationHours((next.preparationHours as number | null | undefined) ?? null);
      setCleaningHours((next.cleaningHours as number | null | undefined) ?? null);
    } else {
      setBlocks((next.blocks as Block[] | undefined) ?? []);
      goView(null);
    }
    setRevertSaveTick((t) => t + 1);
  }
  // The save runs on the render AFTER the revert, so it reads the reverted state.
  useEffect(() => {
    if (revertSaveTick > 0) void save();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire once per revert, never on save's identity
  }, [revertSaveTick]);
  // "Edit" on a row: open that area / line, or the Job settings card.
  function editRevisionChange(blockRef: string) {
    const m = /^block:(-?\d+(?:\.\d+)?)$/.exec(blockRef);
    const b = m ? blocks.find((x) => x.id === Number(m[1])) : undefined;
    if (b) { goView({ type: b.kind === "area" ? "area" : "line", id: b.id }); return; }
    goView(null);
    requestAnimationFrame(() => document.querySelector('[data-testid="job-settings"]')?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  // How many photos each variation already carries — the revision panel's
  // send buttons are gated on this (a change goes out WITH a photo).
  const variationPhotoCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const p of woPhotos) {
      if (p.variationId) m[p.variationId] = (m[p.variationId] ?? 0) + 1;
    }
    return m;
  }, [woPhotos]);

  // Margin % over our own wo
  // Margin % over our own work — 3rd-party charges are outside the gross margin.
  const marginBase = totals.subtotal - totals.thirdPartyPrice;
  const marginPct = marginBase > 0 ? (totals.margin / marginBase) * 100 : 0;
  const salesRateCents = totals.contractorHours > 0 ? Math.round(totals.subtotal / totals.contractorHours) : 0;

  // Fingerprint of what a save would write; equal to the last save (or the
  // load) means nothing to flush.
  // presentationId is part of the fingerprint (3 Sep): ticking a presentation
  // used to leave the builder "Saved ✓", so nothing wrote it and the Estimate
  // tab kept showing the last published copy — without the presentation.
  const builderFingerprint = JSON.stringify({ blocks, modSel, contact, jobAddress, materials, materialColours, sheens, colourMatches, depositPct, inclusions, exclusions, discountPct, discountMode, discountFixedCents, hourlyRateOverride, contractorRateOverride, preparationOverrideCents, preparationHours, cleaningHours, adminNotes, internalMaterials, swms, aiDeferred, idealPainters, presentationId, leadSource, photoReview, extraPaints });

  useEffect(() => { if (!savedStateRef.current) savedStateRef.current = builderFingerprint; }, [builderFingerprint]);
  // A new estimate (no row yet) with edits is unsaved work too (29 Sep) — the
  // fingerprint is recorded on the first render, so "changed since" is enough.
  dirtyRef.current = () => Boolean(savedStateRef.current) && builderFingerprint !== savedStateRef.current;
  const unsaved = Boolean(savedStateRef.current) && builderFingerprint !== savedStateRef.current;

  // Live-progress phone in the builder's customer preview (Tom, 20 Sep: "I want
  // to see it in the estimate view"). The phone's feed is the portal's own
  // JobTimeline — a Server Component — so the client cannot render it. The
  // server action renders the same ProgressSection the customer page uses,
  // from the doc this preview is showing (the sent snapshot, or the live
  // build), and hands the node back. Debounced: a burst of edits is one call,
  // and every state change happens inside the timer, never in the effect body.
  const [progressData, setProgressData] = useState<ProgressPreviewRender | null>(null);
  useEffect(() => {
    let cancelled = false;
    const t = window.setTimeout(() => {
      if (!quoteId) { setProgressData(null); return; }
      const doc = !unsaved && sentSnapshot ? sentSnapshot : buildCustomerDoc(shareToken ?? "PREVIEW00");
      if ((doc.presentation?.blocks?.length ?? 0) === 0) { setProgressData(null); return; }
      void renderProgressPreviewAction({
        estimateId: quoteId,
        contactName: doc.contactName ?? "",
        jobAddress: doc.jobAddress ?? "",
        areas: (doc.areas ?? []).map((a) => ({ title: a.title, photos: a.photos ?? [] })),
        paints: (doc.paints ?? []).map((pt) => ({ name: pt.name, brand: pt.brand, category: pt.category, role: pt.role, isPrep: pt.isPrep })),
      }).then((data) => { if (!cancelled) setProgressData(data); }).catch(() => { if (!cancelled) setProgressData(null); });
    }, 600);
    return () => { cancelled = true; window.clearTimeout(t); };
    // buildCustomerDoc reads the same state builderFingerprint hashes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [builderFingerprint, quoteId, sentSnapshot, unsaved, shareToken]);
  // Ticking a presentation IS the instruction to publish it — save at once,
  // so the customer's copy and the Estimate tab carry it without anyone
  // remembering the Save button (Tom, 3 Sep).
  const lastSavedPresRef = useRef<string | null>(initial?.presentation_id ?? null);
  useEffect(() => {
    if (!quoteId || locked || revision) return;
    if (presentationId === lastSavedPresRef.current) return;
    lastSavedPresRef.current = presentationId;
    void save();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presentationId]);
  useEffect(() => {
    registerBuilder({ save: () => save(), dirty: () => dirtyRef.current() });
    return () => registerBuilder(null);
  });
  // Tom, 17 Sep: clicking away with unsaved work saves first, then opens the
  // page that was clicked. Tom, 29 Sep: "add a reminder to save if you leave
  // the page without saving" — the click now pauses on a small prompt (Save
  // and continue / Leave without saving / Stay) instead of saving silently,
  // so a new estimate that has no row yet gets the reminder too. A failed
  // save stays here with its message showing.
  const [leaveAsk, setLeaveAsk] = useState<((choice: LeaveChoice) => void) | null>(null);
  useSaveBeforeLeave({
    dirty: () => !locked && dirtyRef.current(),
    save: async () => { await save(); return !dirtyRef.current(); },
    ask: () => new Promise<LeaveChoice>((resolve) => { setLeaveAsk(() => (c: LeaveChoice) => { setLeaveAsk(null); resolve(c); }); }),
  });
  async function save(): Promise<{ id: string | null; token: string | null }> {
    if (locked) { setSaveMsg("This estimate is accepted and locked."); return { id: quoteId, token: shareToken }; }

    // Revision mode: the whole save goes to the WORKING SCOPE. The estimate
    // row is DB-frozen (estimates_frozen trigger) and stays byte-identical.
    if (revision) {
      if (!quoteId) { setSaveMsg("No estimate id."); return { id: null, token: shareToken }; }
      setSaving(true);
      setSaveMsg("");
      try {
        const result = await saveWorkingScopeAction({
          estimateId: quoteId,
          // Tom, 24 Sep: the computed job sheet rides the working state too
          // (`woDoc`, the shape acceptance freezes) so the server can fold
          // the COLOURS chosen here into the live job — the customer's
          // colour card and the painter's sheet read the snapshot, not this.
          state: { ...(loaded ?? {}), blocks, modSel, contact, jobAddress, materials, materialColours, sheens, colourMatches, depositPct, inclusions, exclusions, discountPct, discountMode, discountFixedCents, hourlyRateOverride, contractorRateOverride, preparationOverrideCents, preparationHours, cleaningHours, adminNotes, internalMaterials, swms, aiDeferred, idealPainters, photoReview, woDoc: computeWorkOrderDoc() },
        });
        // Tom, 24 Sep: the painter's price follows the working scope's contractor rate until the job is sent out.
        const payNote = !result.ok ? "" : PAY_NOTE[result.pay ?? ""] ?? "";
        const colourNote = !result.ok || !result.colours?.startsWith("ok:synced") ? "" : " · colours updated on the job for the customer and the painter";
        setSaveMsg(result.ok ? `Saved ✓ (working scope)${payNote}${colourNote}` : result.message);
        // The working scope is now what the screen shows — the leave guard
        // and the "unsaved" banner read this. Without it every link click
        // after a revision save was held forever (29 Sep).
        if (result.ok) {
          savedStateRef.current = builderFingerprint;
          savedContractorRef.current = { hours: totals.contractorHours, offer: totals.contractorOffer, rate: contractorRateCents };
        }
      } finally {
        setSaving(false);
      }
      return { id: quoteId, token: shareToken };
    }

    setSaving(true);
    setSaveMsg("");
    const supabase = createClient();
    const finishCode = modSel["Level of Finish"];
    const token = shareToken ?? genShareToken();
    // Tom, 22 Oct 2026: the title starts as the address but is the estimator's to change
    // (Interior / Exterior tell two jobs at one address apart) — a typed title is kept.
    const addressTitle = jobAddress ? [jobAddress.address, jobAddress.city].map((x) => (x ?? "").trim()).filter(Boolean).join(", ") : "";
    const savedTitle = title.trim() || addressTitle || "Untitled quote";
    if (savedTitle !== title) setTitle(savedTitle);
    // On update we deliberately DON'T touch status — a sent estimate stays sent,
    // and its refreshed sent_snapshot is what the customer sees live.
    const base = {
      // Tom, 16 Sep: the title IS the job address once one is on the estimate;
      // a typed title only stands while there is no address.
      title: savedTitle,
      rate_card_id: rateCardId,
      rate_card_version: rateCardVersion,
      level_of_finish: finishCode ? Number(finishCode.split("-")[1]) : null,
      size_band: modSel["Job Size"] || null,
      subtotal_cents: totals.subtotal,
      total_cents: totals.total,
      // woDoc: the contractor-safe work-order document, recomputed on every save.
      // accept_estimate copies it straight onto the new work order, so an accepted
      // job is bookable on the scheduling board immediately instead of waiting for
      // someone to remember to press Issue.
      // R4 (diagnostic §2a): SPREAD what was loaded before writing the builder's
      // keys — the old fixed key list silently dropped builder_state.wizard
      // (the answers + proving snapshot), prepPack, sidesLoop and interiorLoop
      // on every staff save. Keys the builder owns still overwrite.
      builder_state: { ...(loaded ?? {}), blocks, modSel, contact, jobAddress, materials, materialColours, sheens, colourMatches, depositPct, inclusions, exclusions, discountPct, discountMode, discountFixedCents, hourlyRateOverride, contractorRateOverride, preparationOverrideCents, preparationHours, cleaningHours, adminNotes, internalMaterials, swms, aiDeferred, idealPainters, photoReview, extraPaints, woDoc: computeWorkOrderDoc(), woOptions: computeWorkOrderOptions() },
      share_token: token,
      presentation_id: presentationId,
      lead_source: leadSource,
      sent_snapshot: buildCustomerDoc(token),
    };
    try {
      let id = quoteId;
      if (id) {
        const { error } = await supabase.from("estimates").update(base).eq("id", id);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from("estimates").insert({ ...base, status: "draft" }).select("id, number").single();
        if (error) throw error;
        id = data.id;
        setQuoteId(id);
        if (typeof data.number === "number") setEstimateNumber(data.number);
        window.history.replaceState(null, "", `/quote?id=${id}`);
      }
      setShareToken(token);
      // Republished — keep the on-screen estimate in step without a reload.
      setSentSnapshot(base.sent_snapshot);
      setSaveMsg("Saved ✓");
      savedStateRef.current = builderFingerprint;
      // 3a: a contact email joins the estimate to its customer account —
      // fire-and-forget; a save never waits on (or fails with) the link.
      if (id && contact?.email) {
        void linkEstimateAccountAction({ estimateId: id }).catch(() => undefined);
      }
      return { id, token };
    } catch (e) {
      setSaveMsg(e instanceof Error ? e.message : "Save failed");
      return { id: quoteId, token: shareToken };
    } finally {
      setSaving(false);
    }
  }

  function openSendDialog() {
    if (!finishChosen) { setSaveMsg("Choose a level of finish before sending."); return; }
    if (!leadSource) { setSaveMsg(LEAD_SOURCE_REQUIRED); return; }
    setSendDialogOpen(true);
  }

  async function sendToCustomer(delivery: SendDelivery) {
    setSendingNow(true);
    try {
      const { id, token } = await save(); // persists token + live doc
      if (!id || !token) return;
      const nowIso = new Date().toISOString();
      const until = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
      // Guarded transition through the server: an accepted quote is locked, and a
      // stale tab can't re-send something that has moved on. Email/SMS delivery
      // rides along and comes back as a per-channel outcome.
      const r = await sendEstimateAction({ estimateId: id, expectedStatus: estStatus, validUntil: until, ...delivery });
      if (!r.ok) { setSaveMsg(r.message); return; }
      setEstStatus("sent");
      setSentAt(sentAt ?? nowIso);
      setValidUntil(until);
      setSendDialogOpen(false);
      setDeliveryOutcome(r.delivery ?? null);
      setShareUrl(`${window.location.origin}/e/${token}`);
    } finally {
      setSendingNow(false);
    }
  }

  // Load the customer messages for the Chat tab (Activity reads the CRM log itself: EstimateActivity).
  async function loadActivity() {
    if (!quoteId) return;
    const supabase = createClient();
    const [{ data: q }, { data: msgs }] = await Promise.all([
      supabase.from("estimate_questions").select("message, created_at").eq("estimate_id", quoteId).order("created_at", { ascending: false }).limit(50),
      supabase.from("estimate_messages").select("id, direction, body, author_name, created_at, via").eq("estimate_id", quoteId).order("created_at").limit(200),
    ]);
    setQuestions((q as typeof questions) ?? []);
    setMessages((msgs as typeof messages) ?? []);
  }
  const openRightTab = (tab: typeof rightTab) => {
    const next = rightTab === tab ? null : tab;
    setRightTab(next);
    if (next === "chat") loadActivity();
  };

  // Poll the chat while it's open, so a customer reply appears without a manual
  // refresh (the customer page polls the same way).
  useEffect(() => {
    if (rightTab !== "chat" || !quoteId) return;
    const t = setInterval(loadActivity, 15000);
    return () => clearInterval(t);
  }, [rightTab, quoteId]);

  async function sendChatReply() {
    const body = chatDraft.trim();
    if (!body || !quoteId) return;
    setChatSending(true);
    setChatMsg("");
    try {
      const res = await replyToEstimateChatAction({ estimateId: quoteId, body });
      if (!res.ok) { setChatMsg(res.message ?? "Couldn't send."); return; }
      setChatDraft("");
      // Note delivery — a customer with no phone/email, or missing keys, is not
      // a failure of the message itself.
      const d = res.delivery;
      const bits: string[] = [];
      if (d?.email) bits.push(d.email.status === "sent" ? "emailed" : d.email.status === "not_configured" ? "email off" : "email failed");
      if (d?.sms) bits.push(d.sms.status === "sent" ? "texted" : d.sms.status === "not_configured" ? "SMS off" : "SMS failed");
      setChatMsg(bits.length ? `Sent · ${bits.join(" · ")}` : "Sent");
      await loadActivity();
    } finally {
      setChatSending(false);
    }
  }

  // Save the current build as a reusable template (stored in settings, not as an
  // estimate) so a new estimate can be started from it later.
  // Manual status change (feature #6). Goes through the server-owned RPC —
  // staff never write the status column directly. A move to 'declined'
  // carries the reason. The estimate must be saved first (needs an id).
  async function changeStatus(next: string, reason?: string) {
    if (!quoteId) { setSaveMsg("Save the estimate first."); return; }
    setStatusBusy(true);
    setSaveMsg("");
    try {
      const { data, error } = await createClient().rpc("set_estimate_status", {
        p_estimate_id: quoteId, p_status: next, p_reason: reason ?? null,
      });
      if (error) throw error;
      const res = String(data ?? "");
      if (res.startsWith("ok:")) {
        setEstStatus(next);
        setSaveMsg(`Marked ${next} ✓`);
      } else if (res === "conflict:accepted") {
        setSaveMsg("This estimate is accepted and signed — its status is locked.");
      } else {
        setSaveMsg(`Couldn't change status (${res}).`);
      }
    } catch (e) {
      setSaveMsg(e instanceof Error ? e.message : "Status change failed");
    } finally {
      setStatusBusy(false);
      setStatusMenu(false);
      setDeclineModal(false);
      setDeclineReason("");
    }
  }

  async function saveTemplate(name: string) {
    setSaving(true);
    setSaveMsg("");
    const supabase = createClient();
    try {
      const { data } = await supabase.from("settings").select("value").eq("key", "estimate_templates").maybeSingle();
      const list = Array.isArray(data?.value) ? (data!.value as unknown[]) : [];
      const tpl = { id: crypto.randomUUID(), name: name.trim(), createdAt: new Date().toISOString(), builder_state: { blocks, modSel, contact, jobAddress, materials, materialColours, depositPct, inclusions, exclusions, discountPct, discountMode, discountFixedCents, hourlyRateOverride, contractorRateOverride, preparationOverrideCents } };
      const { error } = await supabase.from("settings").upsert({ key: "estimate_templates", value: [...list, tpl] }, { onConflict: "key" });
      if (error) throw error;
      setSaveMsg("Template saved ✓");
    } catch (e) {
      setSaveMsg(e instanceof Error ? e.message : "Template save failed");
    } finally {
      setSaving(false);
      setTemplateModal(false);
      setTemplateName("");
    }
  }

  // Materials rows — one per distinct surface type (type::code) used anywhere in
  // the quote. Auto-builds from the blocks: add a new substrate to any area and a
  // row appears; the row's product cascades to every un-pinned surface of that type.
  /**
   * The Materials card, one row per NAME (Tom, 7 Oct 2026, 9 Broadway: "I
   * updated the names of Baseboards / Back gable / Cladded wall / Base Boards
   * to separate them, and they are still combined").
   *
   * Surfaces group by substrate, then by client label. The substrate's own
   * row (the surfaces still called by the substrate's name — else the first
   * named group) is the BASE row: its product, sheen and colour are the
   * estimate-wide defaults (`materials` / `sheens` / `materialColours`, keyed
   * `Type::Code` as always). Every other name is its own row whose product and
   * colour are PINNED onto exactly those surfaces (`productName` / `color`,
   * the per-surface overrides the surface editor has always had) and whose
   * sheen is keyed `Type::Code::Label`. So "Weatherboards" is listed on its
   * own, and "Cladded wall" can be a different stain in a different colour.
   */
  type MaterialRow = {
    key: string; baseKey: string; base: boolean; type: "Interior" | "Exterior"; code: string; label: string;
    surfaceIds: Set<string>; count: number; customCount: number; colourPins: number;
    /** Named rows: the product pinned on the group (null = follows the base row). */
    product: string | null;
    /** Named rows: the colour pinned on the group (null = follows the base row). */
    colour: { name: string; hex: string } | null;
  };
  const materialRows = useMemo<MaterialRow[]>(() => {
    const groups = new Map<string, Map<string, MaterialRow>>(); // baseKey → label ("" = plain) → row
    for (const b of blocks) {
      if (b.kind !== "area") continue;
      for (const s of b.surfaces) {
        // Tom, 7 Sep: no paint in an allowance — the ceilings-only / colour-match
        // rows and plastering never make a Materials row.
        if (!s.code || isAllowanceLine(s)) continue;
        const baseKey = `${b.type}::${s.code}`;
        const trimmed = s.clientLabel.trim();
        const label = trimmed && trimmed !== s.code ? trimmed : "";
        const byLabel = groups.get(baseKey) ?? new Map<string, MaterialRow>();
        const row = byLabel.get(label) ?? {
          key: label ? `${baseKey}::${label}` : baseKey, baseKey, base: false, type: b.type, code: s.code,
          label: label || s.code, surfaceIds: new Set<string>(), count: 0, customCount: 0, colourPins: 0,
          product: s.productName, colour: s.color ? { name: s.color, hex: s.colorHex || "" } : null,
        };
        row.surfaceIds.add(`${b.id}:${s.id}`);
        row.count += 1;
        if (s.productName != null) row.customCount += 1;
        if (s.color) row.colourPins += 1;
        byLabel.set(label, row);
        groups.set(baseKey, byLabel);
      }
    }
    const rows: MaterialRow[] = [];
    for (const byLabel of groups.values()) {
      const ordered = [...byLabel.entries()].sort(([a], [z]) => (a === "" ? -1 : z === "" ? 1 : a.localeCompare(z))).map(([, r]) => r);
      ordered[0].base = true;
      ordered[0].key = ordered[0].baseKey; // the base row keeps the substrate key whatever it is called
      rows.push(...ordered);
    }
    return rows.sort((a, z) => a.type.localeCompare(z.type) || a.code.localeCompare(z.code) || (a.base ? -1 : z.base ? 1 : a.label.localeCompare(z.label)));
  }, [blocks]);
  /** Patch every surface a Materials row stands for. */
  const patchRowSurfaces = (row: MaterialRow, patch: Partial<Surface>) =>
    setBlocks((bs) =>
      bs.map((b) =>
        b.kind === "area" && b.type === row.type
          ? { ...b, surfaces: b.surfaces.map((s) => (row.surfaceIds.has(`${b.id}:${s.id}`) ? { ...s, ...patch } : s)) }
          : b,
      ),
    );
  // Reset every pinned (custom) surface of a row back to the global default.
  const clearMaterialPins = (row: MaterialRow) => patchRowSurfaces(row, { productName: null });
  // Tom, 7 Oct: "change once, applies everywhere" holds for colour too — the
  // base row's colour clears its surfaces' per-area colour overrides (9
  // Broadway: weatherboard areas pinned to Merbau kept it after the row was
  // set to Ironstone, and nothing on screen said so).
  const clearColourPins = (row: MaterialRow) => patchRowSurfaces(row, { color: "", colorHex: "" });

  const mainBlocks = blocks.filter((b) => !b.isOption);
  const optionBlocks = blocks.filter((b) => b.isOption);
  // In customer view, hidden line items drop out of the document entirely.
  const visibleToCustomer = (b: Block) => !customerView || !(b.kind === "line" && b.hidden);
  // The area's price is its INCLUDED substrates; an optional substrate is
  // priced on its own and offered under "Optional extras" (Tom, 16 Sep).
  const areaPriceCents = (b: Area) => b.surfaces.reduce((n, s) => n + (s.isOption ? 0 : surfaceCalc(b, s).totalCents), 0);
  const areaOptionCents = (b: Area) => b.surfaces.reduce((n, s) => n + (s.isOption ? surfaceCalc(b, s).totalCents : 0), 0);
  const optionSurfacesOf = (b: Area) => b.surfaces.filter((s) => s.isOption && s.code && !s.hidden);
  /** "Lounge — Doors, Architraves, Skirting": what the customer ticks. */
  const surfaceOptionTitle = (b: Area) =>
    `${b.name || "Area"} — ${optionSurfacesOf(b).map((s) => s.clientLabel || s.code).join(", ")}`;
  const surfaceOptionId = (b: Area) => `${b.id}:surfaces`;
  /** Included areas that carry at least one optional substrate: one option card each. */
  const surfaceOptionAreas = blocks.filter((b): b is Area => b.kind === "area" && !b.isOption && optionSurfacesOf(b).length > 0);
  const includeSurfacesAgain = (areaId: number) =>
    setBlocks((bs) => bs.map((b) => (b.id === areaId && b.kind === "area" ? { ...b, surfaces: b.surfaces.map((x) => ({ ...x, isOption: false })) } : b)));

  // Distinct products actually used in the included areas → customer paint cards.
  const roleForCategory = (cat: string): string => {
    if (/deck/i.test(cat)) return "Decking";
    if (/walls/i.test(cat)) return "Walls";
    if (/ceiling/i.test(cat)) return "Ceilings";
    if (/trim|door/i.test(cat)) return "Trim & doors";
    if (/texture|membrane/i.test(cat)) return "Texture";
    if (/prep|primer/i.test(cat)) return "Preparation";
    if (/clear|floor/i.test(cat)) return "Clear & floors";
    return "";
  };
  function computePaints(): SnapshotPaint[] {
    // Grouped by product + sheen (Tom, 5 Sep): "Wash & Wear · Low Sheen" for
    // the walls and "Wash & Wear · Gloss" for the trim are two cards.
    const used = new Map<string, Map<string, Set<string>>>(); // product||sheen → surfaceLabel → area titles
    const sheenByGroup = new Map<string, string>();
    const productByGroup = new Map<string, string>();
    const colourByProduct = new Map<string, { name: string; hex: string }>(); // first resolved colour per group
    // Tom (25 Aug): every colour on the job is LISTED on its paint card, with
    // its areas — and a colour-matched substrate says so to the customer.
    // product → "name|hex|match" → { colour, match, areas }
    const coloursByProduct = new Map<string, Map<string, { name: string; hex: string; match: boolean; areas: Set<string> }>>();
    for (const b of blocks) {
      if (b.kind !== "area" || b.isOption) continue; // only included areas
      const areaTitle = b.name || "Area";
      for (const s of b.surfaces) {
        if (!s.code || s.hidden || s.isOption) continue; // an optional substrate is not on the job yet
        const productName = productNameFor(b.type, s);
        if (!productName) continue;
        const sheen = sheenFor(b.type, s);
        const pname = `${productName}||${sheen}`;
        productByGroup.set(pname, productName);
        sheenByGroup.set(pname, sheen);
        const label = s.clientLabel || s.code;
        if (!used.has(pname)) used.set(pname, new Map());
        const bySurf = used.get(pname)!;
        if (!bySurf.has(label)) bySurf.set(label, new Set());
        bySurf.get(label)!.add(areaTitle);
        const col = colourFor(b.type, s);
        if (col.name && !colourByProduct.get(pname)?.name) colourByProduct.set(pname, col);
        const match = Boolean(colourMatches[materialKey(b.type, s.code)]?.required);
        if (col.name || match) {
          if (!coloursByProduct.has(pname)) coloursByProduct.set(pname, new Map());
          const groups = coloursByProduct.get(pname)!;
          const gkey = `${col.name}|${col.hex}|${match ? 1 : 0}`;
          if (!groups.has(gkey)) groups.set(gkey, { name: col.name, hex: col.hex, match, areas: new Set() });
          groups.get(gkey)!.areas.add(areaTitle);
        }
      }
    }
    const paints: SnapshotPaint[] = [];
    for (const [gkey, bySurf] of used) {
      const pname = productByGroup.get(gkey) ?? gkey;
      const p = productByName.get(pname);
      const usage: string[] = [];
      for (const [label, areas] of bySurf) {
        usage.push(areas.size > 1 ? `${label} · ${areas.size} areas` : `${label} · ${[...areas][0]}`);
      }
      const brand = p?.brand ?? "";
      const category = p?.category ?? "";
      const visible = p?.customer_visible ?? false;
      // display name — strip a leading brand prefix (brand is shown separately)
      let display = pname;
      if (brand && display.toLowerCase().startsWith(brand.toLowerCase() + " ")) display = display.slice(brand.length + 1);
      paints.push({
        name: display,
        brand,
        category,
        role: roleForCategory(category),
        finish: sheenByGroup.get(gkey) ?? "",
        colourName: colourByProduct.get(gkey)?.name ?? "",
        colourHex: colourByProduct.get(gkey)?.hex ?? "",
        blurb: visible ? (p?.blurb ?? "") : "",
        properties: visible ? (p?.properties ?? []) : [],
        guarantee: visible ? (p?.guarantee ?? "") : "",
        photoUrl: p?.photo_url ?? p?.image_url ?? "",
        customerVisible: visible,
        isPrep: /prep|primer/i.test(category),
        // Tom, 7 Oct: every surface and every area — the first three / six
        // used to be it, so a renamed "Base boards" never reached the card.
        usage,
        colours: [...(coloursByProduct.get(gkey)?.values() ?? [])].map((g) => ({
          name: g.name, hex: g.hex, match: g.match, areas: [...g.areas],
        })),
      });
    }
    // Tom, 29 Sep: a line item's linked materials, with the line (or the
    // note) as the usage — after the substrate cards, before the hand-adds.
    const lineUses: ExtraPaint[] = [];
    for (const b of blocks) {
      if (b.kind !== "line" || b.isOption || b.hidden) continue;
      for (const m of b.materials ?? []) {
        if (!m.productName) continue;
        lineUses.push({ productName: m.productName, usage: m.note.trim() || b.name || "Line item" });
      }
    }
    // Tom, 16 Sep: the paints added by hand. A product already on a card is
    // not repeated; the estimator's note is its usage chip.
    for (const x of [...lineUses, ...extraPaints]) {
      const pname = x.productName.trim();
      if (!pname || paints.some((c) => c.name === pname || `${c.brand} ${c.name}`.trim() === pname)) continue;
      const p = productByName.get(pname);
      const brand = p?.brand ?? "";
      const category = p?.category ?? "";
      const visible = p?.customer_visible ?? false;
      let display = pname;
      if (brand && display.toLowerCase().startsWith(brand.toLowerCase() + " ")) display = display.slice(brand.length + 1);
      paints.push({
        name: display, brand, category,
        role: roleForCategory(category) || "Preparation",
        finish: p?.finish ?? "",
        colourName: "", colourHex: "",
        blurb: visible ? (p?.blurb ?? "") : "",
        properties: visible ? (p?.properties ?? []) : [],
        guarantee: visible ? (p?.guarantee ?? "") : "",
        photoUrl: p?.photo_url ?? p?.image_url ?? "",
        customerVisible: visible,
        isPrep: /prep|primer|sealer|undercoat|block/i.test(`${category} ${pname}`),
        usage: [x.usage.trim() || "Where needed"],
        colours: [],
      });
    }
    paints.sort((a, z) => (a.isPrep ? 1 : 0) - (z.isPrep ? 1 : 0));
    return paints;
  }

  // Build the customer-safe document from the CURRENT state — no margin, costs,
  // contractor rates, hidden surfaces/items or internal notes. Used both for the
  // live "Customer view" preview and written to sent_snapshot on every save.
  /** The count the customer sees for a surface: only per-item substrates
   *  (the rate item is "Hours Per Item"), and only a real count. A typed
   *  quantity override still shows the count of items, not the hours. */
  const countFor = (b: Area, s: Surface): number | null =>
    surfaceCalc(b, s).isItem && Number.isFinite(s.count) && s.count > 0 ? Math.round(s.count) : null;
  /** The measured quantity for the painter's sheet: the priced quantity and
   *  the rate item's unit as the painter reads it (m² for the M2 units, lm for
   *  Lineal Metres). Null for per-item surfaces and anything unmeasured. */
  const measureFor = (calc: SurfaceCalc): { qty: number; unit: "m²" | "lm" } | null => {
    if (calc.isItem || !calc.item || !(calc.qty > 0)) return null;
    const u = calc.item.unit ?? "";
    const unit = /lineal/i.test(u) ? "lm" : /m2|m²/i.test(u) ? "m²" : null;
    return unit ? { qty: Math.round(calc.qty * 10) / 10, unit } : null;
  };

  function buildCustomerDoc(token: string): CustomerSnapshot {
    const areas: SnapshotArea[] = [];
    const lineItemsDoc: SnapshotLine[] = [];
    const options: SnapshotLine[] = [];
    for (const b of blocks) {
      if (b.kind === "area") {
        // An optional area is one option, whole. An INCLUDED area lists its
        // included substrates and, when some are optional, offers those as one
        // option of their own ("Lounge — Doors, Skirting"), Tom 16 Sep.
        // Per-item substrates (doors, windows, posts…) carry their count so the
        // customer sees how many we counted in each room (Tom, 18 Sep).
        const surfaces = b.surfaces
          .filter((s) => s.code && !s.hidden && (b.isOption || !s.isOption))
          .map((s): SnapshotSurface => {
            const count = countFor(b, s);
            return { label: s.clientLabel || s.code, coats: s.coats, product: productNameFor(b.type, s) || "", ...(count != null ? { count } : {}) };
          });
        const photos = [
          ...(b.media ?? []).map((m) => m.url),
          ...b.surfaces.filter((s) => !s.hidden && (b.isOption || !s.isOption)).flatMap((s) => (s.media ?? []).map((m) => m.url)),
        ];
        const wholePrice = b.surfaces.reduce((n, s) => n + surfaceCalc(b, s).totalCents, 0);
        const entry: SnapshotArea = { id: String(b.id), title: b.name || "Area", descriptionHtml: b.description ?? "", priceCents: b.isOption ? wholePrice : areaPriceCents(b), surfaces, photos };
        if (b.isOption) options.push({ id: entry.id, title: entry.title, descriptionHtml: entry.descriptionHtml, priceCents: entry.priceCents });
        else {
          areas.push(entry);
          const opt = optionSurfacesOf(b);
          if (opt.length) {
            const list = opt.map((s) => `<li>${s.clientLabel || s.code}${(countFor(b, s) ?? 0) > 1 ? ` × ${countFor(b, s)}` : ""}${s.coats ? ` (${s.coats} ${s.coats === 1 ? "coat" : "coats"})` : ""}</li>`).join("");
            options.push({ id: surfaceOptionId(b), title: surfaceOptionTitle(b), descriptionHtml: `<ul>${list}</ul>`, priceCents: areaOptionCents(b) });
          }
        }
      } else {
        if (b.hidden) continue;
        const line: SnapshotLine = { id: String(b.id), title: b.name || "Line item", descriptionHtml: b.description ?? "", priceCents: lineCalc(b).priceCents };
        if (b.isOption) options.push(line);
        else lineItemsDoc.push(line);
      }
    }
    return {
      version: 1,
      company: {
        name: company.name, addressLine1: company.addressLine1, addressLine2: company.addressLine2, phone: company.phone,
        abn: company.abn, email: company.email, estimatorName: company.estimatorName, estimatorTitle: company.estimatorTitle,
        estimatorPhone: company.estimatorPhone, logoUrl: company.logoUrl, logoUrlLight: company.logoUrlLight,
      },
      estRef: token.slice(0, 8).toUpperCase(),
      contactName: contact ? [contact.first_name, contact.last_name].filter(Boolean).join(" ") || contact.company || "" : "",
      contactEmail: contact?.email ?? "",
      contactName2: contact?.secondary_name ?? "",
      contactEmail2: contact?.secondary_email ?? "",
      jobAddress: jobAddress ? [jobAddress.address, jobAddress.city, jobAddress.state, jobAddress.postal].filter(Boolean).join(", ") : "",
      jobTitle: title || "Painting estimate",
      gstRatePct: Math.round(gstRate * 100),
      depositPct,
      baseSubtotalCents: totals.subtotal,
      // The allowance PLUS the contractor's set-up time (Tom, 17 Sep) — one line.
      // Go-live brief §3: the cleaning hours ride this line too until Session 5 gives Cleaning its own (H1), so the parts add up.
      preparation: totals.sundries + totals.preparationHoursCents + totals.cleaningHoursCents > 0
        ? { id: PREPARATION_ID, title: PREPARATION_TITLE, descriptionHtml: `<p>${PREPARATION_DESCRIPTION}</p>`, priceCents: totals.sundries + totals.preparationHoursCents + totals.cleaningHoursCents }
        : null,
      areas, lineItems: lineItemsDoc, options,
      paints: computePaints(),
      inclusions: inclusions.map((t) => t.trim()).filter(Boolean),
      exclusions: exclusions.map((t) => t.trim()).filter(Boolean),
      presentation: presentationDoc(),
      swms: swms ? { url: estimateDocUrl(swms.path), label: swms.name } : null,
      terms,
      discountMode,
      discountPct: discountPct || 0,
      discountFixedCents: discountFixedCents || 0,
      proof: DEFAULT_PROOF,
    };
  }

  // Build the work-order (job sheet) document live from the current estimate.
  // Contractor-safe: no customer pricing/margin, no surname/email.
  /**
   * The job-sheet pieces for a chosen slice of the scope. The job sheet itself
   * takes the included scope; `computeWorkOrderOptions` takes each option's
   * slice through the SAME code, so what the customer ticks reaches the crew
   * priced, coloured and coated exactly as it would have been (Tom, 16 Sep).
   */
  /** The order rows a line item's linked materials contribute (Tom, 29 Sep). */
  function lineMaterialRows(b: LineBlock): MaterialSurfaceRow[] {
    return (b.materials ?? [])
      .filter((m) => m.productName && m.litres > 0)
      .map((m) => ({
        product: m.productName,
        finish: m.sheen || undefined,
        volume: m.litres,
        photoUrl: productByName.get(m.productName)?.photo_url ?? productByName.get(m.productName)?.image_url ?? "",
        colourName: m.colourName,
        colourHex: m.colourHex,
        match: null,
      }));
  }
  function computeWorkOrderParts(areaFilter: (b: Area) => boolean, pick: (b: Area, s: Surface) => boolean, lineFilter: (b: LineBlock) => boolean = (b) => !b.isOption) {
    // Materials aggregate per PRODUCT × COLOUR (ruling 1, 30 Aug): two rooms
    // in different colours with the same product are two order lines. The
    // per-surface truth also rides each doc surface (colourName/colourKey).
    const matRows: MaterialSurfaceRow[] = [];
    const areasDoc: WOArea[] = [];
    // The job's contractor-facing standard, derived from the priced level of
    // finish. Null when the estimate's level has no PG equivalent.
    const jobFinishCode = finishFromModifier(modSel["Level of Finish"]);
    // The priced Condition, so the painter's sheet can say how much extra
    // prep the job carries (Tom, 3 Sep). The hours below ALREADY include it —
    // priceSurface multiplies painting hours by the job modifier — this only
    // splits the slice back out for the eye.
    const conditionMod = modSel["Condition"] ? modifiers.find((m) => m.code === modSel["Condition"]) ?? null : null;
    const conditionMult = conditionMod?.multiplier ?? 1;
    let conditionHoursTotal = 0;
    for (const b of blocks) {
      if (b.kind !== "area" || !areaFilter(b)) continue;
      const surfaces: WOArea["surfaces"] = [];
      for (const s of b.surfaces) {
        if (!s.code || s.hidden || !pick(b, s)) continue;
        const pname = isAllowanceLine(s) ? "" : (productNameFor(b.type, s) || "");
        const calc = surfaceCalc(b, s);
        const col = pname ? colourFor(b.type, s) : { name: "", hex: "" };
        if (pname) {
          const cm = colourMatches[materialKey(b.type, s.code)];
          matRows.push({
            product: pname,
            finish: sheenFor(b.type, s),
            volume: calc.volume,
            photoUrl: productByName.get(pname)?.photo_url ?? productByName.get(pname)?.image_url ?? "",
            colourName: col.name,
            colourHex: col.hex,
            match: cm?.required ? { code: cm.code ?? "", brand: cm.brand ?? "", canSize: cm.canSize ?? "" } : null,
          });
        }
        const key = `${b.id}:${s.id}`;
        // A typed painting-hours override bypasses the modifier entirely, so
        // it carries no condition slice — the figure is the estimator's own.
        const conditionHours = s.paintingHrOverride == null ? conditionExtraHours(calc.paintingHr, conditionMult) : 0;
        conditionHoursTotal += conditionHours;
        // The same count the customer's page shows (per-item substrates only),
        // so the painter's sheet can say "Doors × 4" (Tom, 14 Oct 2026).
        const count = countFor(b, s);
        // A measured surface carries its size — "38.4 m²", "14 lm" — the
        // same quantity it was priced on (Tom, 15 Oct 2026: "no measurements
        // on the work orders"). Per-item surfaces carry `count` instead.
        const measure = measureFor(calc);
        surfaces.push({
          key, label: s.clientLabel || s.code, code: s.code, coats: s.coats, product: pname,
          ...(count != null ? { count } : {}),
          ...(measure ?? {}),
          finish: pname ? sheenFor(b.type, s) : undefined,
          colourName: col.name, colourHex: col.hex,
          colourKey: pname ? materialColourKey(pname, col.name) : undefined,
          ...(pname && calc.volume > 0 ? { litres: Math.round(calc.volume * 100) / 100 } : {}),
          prep: s.crewNote || "",
          hours: woHours[key] ?? Number((calc.paintingHr + calc.prepHr).toFixed(2)),
          paintingHours: Number(calc.paintingHr.toFixed(2)),
          prepHours: Number(calc.prepHr.toFixed(2)),
          conditionHours,
          status: "not_started",
        });
      }
      const photos = [
        ...(b.media ?? []).map((m) => m.url),
        ...b.surfaces.filter((s) => !s.hidden && pick(b, s)).flatMap((s) => (s.media ?? []).map((m) => m.url)),
      ];
      const areaOverride = woAreaFinish[String(b.id)] || null;
      // The estimator's own dimensions, metres, for the painter's sheet. A
      // single plane (areaType "surface") is L × H, so its width is 0.
      const dimsL = Number(b.L) || 0, dimsW = b.areaType === "surface" ? 0 : Number(b.W) || 0, dimsH = Number(b.H) || 0;
      areasDoc.push({
        id: String(b.id),
        title: b.name || "Area",
        side: b.type === "Exterior" ? "exterior" : "interior",
        ...(dimsL > 0 || dimsW > 0 || dimsH > 0 ? { dims: { l: dimsL, w: dimsW, h: dimsH } } : {}),
        surfaces,
        photos,
        finishCode: areaOverride ?? jobFinishCode,
        finishOverridden: Boolean(areaOverride && areaOverride !== jobFinishCode),
      });
    }
    // Line items' linked materials: same aggregation, keyed by product × colour.
    for (const b of blocks) {
      if (b.kind === "line" && lineFilter(b)) matRows.push(...lineMaterialRows(b));
    }
    const materials: WOMaterial[] = aggregateMaterials(matRows, {
      orderLitres,
      // confirmed/TBC stays on the work order; legacy rows keyed by bare product
      statusFor: (key, product) => lookupColourEntry(woColours, key, product)?.status ?? "tbc",
    });
    return { areasDoc, materials, conditionHoursTotal, conditionMod, jobFinishCode };
  }

  function computeWorkOrderDoc(): WODoc {
    // The included scope: never an optional area, never an optional substrate
    // — those ride `woOptions` and are merged in when the customer ticks them.
    const { areasDoc, materials, conditionHoursTotal, conditionMod, jobFinishCode } =
      computeWorkOrderParts((b) => !b.isOption, (_b, s) => !s.isOption);
    // Tom, 17 Sep: the Preparation line's contractor time rides the work order
    // as its own area, FIRST, so the painter's sheet, the offer's hours sum and
    // the pay all carry it without a special case anywhere downstream.
    // Since 18 Nov 2026 the hours are the engine's: the estimator's figure, or the job-size scale.
    const prepHours = totals.preparationHours > 0 ? totals.preparationHours : 0;
    const cleanHours = totals.cleaningHours > 0 ? totals.cleaningHours : 0;
    const prepArea: WOArea[] = prepHours > 0 ? [{
      id: PREPARATION_ID,
      title: PREPARATION_TITLE,
      surfaces: [{
        key: `${PREPARATION_ID}:setup`,
        label: "Site set-up, fillers and consumables",
        coats: 0, product: "", prep: "",
        hours: woHours[`${PREPARATION_ID}:setup`] ?? Number(prepHours.toFixed(2)),
        paintingHours: 0, prepHours: Number(prepHours.toFixed(2)), conditionHours: 0,
        status: "not_started",
      }],
      photos: [],
      finishCode: null,
      finishOverridden: false,
    }] : [];
    // Go-live brief §3: cleaning rides the work order as its own area, after Preparation, so the painter's
    // sheet, the offer's hours and the pay carry it.
    const cleanArea: WOArea[] = cleanHours > 0 ? [{
      id: CLEANING_ID,
      title: CLEANING_TITLE,
      surfaces: [{
        key: `${CLEANING_ID}:clean`,
        label: "End-of-job clean of the work areas",
        coats: 0, product: "", prep: "",
        hours: woHours[`${CLEANING_ID}:clean`] ?? Number(cleanHours.toFixed(2)),
        paintingHours: 0, prepHours: Number(cleanHours.toFixed(2)), conditionHours: 0,
        status: "not_started",
      }],
      photos: [],
      finishCode: null,
      finishOverridden: false,
    }] : [];
    // A line item's crew time rides the work order the same way, one area per
    // line, after the rooms (5 Milton St, 10 Nov 2026 — see lineArea.ts).
    const lineAreas = blocks.flatMap((b) => {
      if (b.kind !== "line" || b.isOption) return [];
      const a = lineWorkOrderArea(b, lineCalc(b).hours, woHours[lineSurfaceKey(b.id)]);
      return a ? [a] : [];
    });
    return {
      version: 1,
      woRef: workOrder?.wo_ref ?? `WO-${(shareToken ?? "PREVIEW0").slice(0, 8).toUpperCase()}`,
      status: workOrder?.status ?? "draft",
      jobTitle: title || "Painting works",
      jobAddress: jobAddress ? [jobAddress.address, jobAddress.city, jobAddress.state, jobAddress.postal].filter(Boolean).join(", ") : "",
      contactFirstName: contact?.first_name ?? "",
      contactPhone: contact?.phone ?? "",
      startDate: woStartDate,
      accessNotes: woAccessNotes,
      crewNotes: woCrewNotes,
      levelOfFinish: (modifiers.find((m) => m.code === modSel["Level of Finish"])?.label ?? "").replace(/\s*\(×[^)]*\)\s*$/, "").trim(),
      finishCode: jobFinishCode,
      condition: conditionMod
        ? {
            code: conditionMod.code,
            label: conditionMod.label.replace(/\s*\(×[^)]*\)\s*$/, "").trim(),
            multiplier: conditionMod.multiplier,
            extraHours: Math.round(conditionHoursTotal * 100) / 100,
          }
        : null,
      contractorName: contractors.find((c) => c.id === woContractorId)?.name ?? "",
      contractorPaymentCents: totals.contractorOffer,
      materials, areas: [...prepArea, ...cleanArea, ...areasDoc, ...lineAreas],
      exclusions: exclusions.map((t) => t.trim()).filter(Boolean),
      inclusions: inclusions.map((t) => t.trim()).filter(Boolean),
      company: { name: company.name, phone: company.phone, logoUrl: company.logoUrl },
      idealPainters,
    };
  }

  /**
   * One contractor-safe fragment per option the customer can tick — the
   * optional areas, the optional line items (pay, and since 10 Nov 2026 the
   * line's own area when it has hours — lineArea.ts) and each room's optional
   * substrates. Saved as
   * `builder_state.woOptions`; the database merges the ticked ones into the
   * work order at acceptance (`wo_apply_selected_options`, migration
   * 20270149) and when staff add one later (`estimate_add_option`).
   * Keys match the customer snapshot's option ids exactly.
   */
  function computeWorkOrderOptions(): Record<string, WOOptionFragment> {
    const out: Record<string, WOOptionFragment> = {};
    const payFor = (bs: Block[]) =>
      priceEstimateTotals(bs as unknown as BlockInput[], pricingCtx, adjustments).contractorOfferCents;
    for (const b of blocks) {
      if (b.kind === "line") {
        if (!b.isOption) continue;
        const lineMaterials = aggregateMaterials(lineMaterialRows(b), {
          orderLitres,
          statusFor: (key, product) => lookupColourEntry(woColours, key, product)?.status ?? "tbc",
        });
        const lineArea = lineWorkOrderArea(b, lineCalc(b).hours, woHours[lineSurfaceKey(b.id)]);
        out[String(b.id)] = { id: String(b.id), title: b.name || "Line item", areas: lineArea ? [lineArea] : [], materials: lineMaterials, contractorPaymentCents: payFor([{ ...b, isOption: false }]), conditionHours: 0 };
        continue;
      }
      if (b.isOption) {
        const parts = computeWorkOrderParts((x) => x.id === b.id, () => true, () => false);
        out[String(b.id)] = {
          id: String(b.id), title: b.name || "Area", areas: parts.areasDoc, materials: parts.materials,
          contractorPaymentCents: payFor([{ ...b, isOption: false, surfaces: b.surfaces.map((s) => ({ ...s, isOption: false })) }]),
          conditionHours: Math.round(parts.conditionHoursTotal * 100) / 100,
        };
        continue;
      }
      const opt = optionSurfacesOf(b);
      if (!opt.length) continue;
      const parts = computeWorkOrderParts((x) => x.id === b.id, (_x, s) => s.isOption === true, () => false);
      out[surfaceOptionId(b)] = {
        id: surfaceOptionId(b), title: surfaceOptionTitle(b), areas: parts.areasDoc, materials: parts.materials,
        contractorPaymentCents: payFor([{ ...b, surfaces: opt.map((s) => ({ ...s, isOption: false })) }]),
        conditionHours: Math.round(parts.conditionHoursTotal * 100) / 100,
      };
    }
    return out;
  }

  // Tom, 16 Sep: an option the customer asks for AFTER accepting. The server
  // adds it to the accepted total, the final invoice and the work order in
  // one call; this only shows the answer.
  async function addAcceptedOption(optionId: string) {
    if (!quoteId) return;
    setOptionMsg("Adding…");
    const r = await addAcceptedOptionAction({ estimateId: quoteId, optionId });
    if (r.ok) setSelectedOptions((prev) => (prev.includes(optionId) ? prev : [...prev, optionId]));
    setOptionMsg(r.message);
  }

  const woEdit: WOEdit = {
    contractors,
    contractorId: woContractorId,
    onContractor: (id) => { setWoContractorId(id); patchWorkOrder({ contractor_id: id }); },
    onStart: (d) => { setWoStartDate(d); patchWorkOrder({ start_date: d }); },
    onAccess: (n) => { setWoAccessNotes(n); patchWorkOrder({ access_notes: n }); },
    onCrewNotes: (n) => { setWoCrewNotes(n); patchWorkOrder({ crew_notes: n }); },
    // Keyed by the material row's colourKey (product×colour) since ruling 1;
    // legacy work orders carry bare-product keys and read through the same
    // fallback, but every WRITE lands on the row's own key.
    onColour: (colourKey, patch) => {
      setWoColours((m) => {
        const cur = m[colourKey] ?? { name: "", hex: "", status: "tbc" as const };
        const next = { ...m, [colourKey]: { name: patch.name ?? cur.name, hex: patch.hex ?? cur.hex, status: patch.status ?? cur.status } };
        patchWorkOrder({ colours: next });
        return next;
      });
    },
    onHours: (key, hours) => {
      setWoHours((m) => {
        const next = { ...m };
        if (hours == null) delete next[key]; else next[key] = hours;
        patchWorkOrder({ hours_overrides: next });
        return next;
      });
    },
    onAreaFinish: (areaId, code) => {
      setWoAreaFinish((m) => {
        const next = { ...m };
        // Null means "back to the job's level" — store nothing rather than a
        // duplicate of the default, so changing the job level still cascades.
        if (!code) delete next[areaId]; else next[areaId] = code;
        patchWorkOrder({ area_finish: next });
        return next;
      });
    },
  };

  /**
   * Self-heal for work orders created before the builder started saving its
   * document (or accepted from an estimate last saved before that change).
   *
   * Writes straight to work_orders, so the accepted-estimate lock doesn't apply
   * — the lock protects the CUSTOMER's quote, and this is the crew's document.
   * Runs once, silently: nobody should have to know this step exists.
   */
  const healedRef = useRef(false);
  useEffect(() => {
    if (healedRef.current) return;
    if (!workOrder || workOrder.wo_snapshot) return;
    healedRef.current = true;
    // Same server path as the Issue button — no document or money from here.
    void issueWorkOrderAction({ workOrderId: workOrder.id });
  }, [workOrder]);

  async function issueWorkOrder() {
    if (!workOrder) return;
    setWoIssuing(true);
    // The server builds the snapshot and the payment from the estimate's saved
    // document — this button sends neither.
    const r = await issueWorkOrderAction({ workOrderId: workOrder.id });
    setWoIssuing(false);
    if (r.ok) setWoLink(`${window.location.origin}/w/${workOrder.share_token}`);
    else setSaveMsg(r.message);
  }


  // ---- folder screens (drilled-in views) ----
  const renderAreaFolder = (b: Area) => (
    <AreaCard
      area={b}
      calc={(s) => surfaceCalc(b, s)}
      onDone={() => goView(null)}
      onPatch={(patch) => patchBlock(b.id, patch)}
      onOpenSurface={(sid) => goView({ type: "surface", areaId: b.id, sid })}
      onAddSurface={() => setSurfacePicker({ areaId: b.id, sid: null })}
      onRemoveSurface={(sid) => patchBlock(b.id, { surfaces: b.surfaces.filter((x) => x.id !== sid) })}
      onDuplicateSurface={(sid) => duplicateSurface(b.id, sid)}
      onDuplicate={() => duplicateBlock(b.id)}
      onRemove={() => { removeBlock(b.id); goView(null); }}
    />
  );
  const renderLineFolder = (b: LineBlock) => (
    <LineCard
      line={b}
      calc={lineCalc(b)}
      products={products}
      lineItems={lineItems}
      chargeFor={chargeFor}
      onDone={() => goView(null)}
      onPatch={(patch) => patchBlock(b.id, patch)}
      onDuplicate={() => duplicateBlock(b.id)}
      onRemove={() => { removeBlock(b.id); goView(null); }}
    />
  );

  // ---- list row (Level 0): a closed folder. Click anywhere on it to open. ----
  const renderFolderRow = (b: Block) => {
    const title = b.kind === "area" ? b.name || "Untitled area" : b.name || "Line item";
    const price = b.kind === "area" ? areaPriceCents(b) : lineCalc(b).priceCents;
    const optionCents = b.kind === "area" && !b.isOption ? areaOptionCents(b) : 0;
    const areaSubtitle =
      b.kind === "area"
        ? b.surfaces.filter((s) => s.code && !s.isOption).map((s) => s.clientLabel || s.code).join(", ")
          + (b.kind === "area" && optionSurfacesOf(b).length ? ` · optional: ${optionSurfacesOf(b).map((s) => s.clientLabel || s.code).join(", ")}` : "")
          || "No surfaces yet"
        : "";
    const lineDesc = b.kind === "line" ? b.description ?? "" : "";
    const lineHasDesc = !!lineDesc && lineDesc.replace(/<[^>]*>/g, "").trim() !== "";
    const open = () => goView(b.kind === "area" ? { type: "area", id: b.id } : { type: "line", id: b.id });
    const stop = (e: React.MouseEvent) => e.stopPropagation();
    return (
      <section
        onClick={open}
        // C7b (brief 3.3): the one addition to the editor — a coloured left
        // edge per area on a wizard estimate. Green = the customer confirmed
        // it from their card; amber = our assumption still stands. Lines and
        // in-house estimates get no edge.
        data-provenance={provenanceEdges && b.kind === "area" ? (b.customer?.confirmed === true ? "confirmed" : "assumed") : undefined}
        className={`cursor-pointer rounded-xl border border-gray-200 bg-white hover:border-gray-400 hover:bg-gray-50 ${
          provenanceEdges && b.kind === "area"
            ? b.customer?.confirmed === true ? "border-l-4 border-l-emerald-500" : "border-l-4 border-l-amber-400"
            : ""
        }`}
      >
        <div className="flex items-start gap-2 p-3">
          <span className="text-2xl leading-none">📁</span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate font-medium">{title}</span>
              {b.isOption && <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] uppercase text-gray-500">Optional</span>}
            </div>
            {b.kind === "area" ? (
              <div className="truncate text-xs text-gray-500">{areaSubtitle}</div>
            ) : lineHasDesc ? (
              <div className="rte mt-1 text-xs text-gray-600" dangerouslySetInnerHTML={{ __html: lineDesc }} />
            ) : (
              <div className="text-xs text-gray-400">Line item — no description yet</div>
            )}
          </div>
          <div className="whitespace-nowrap text-right text-sm font-semibold tabular-nums">
            {fmt(price)}
            {optionCents > 0 && <span className="block text-[11px] font-normal text-gray-400" data-testid={`area-optional-${b.id}`}>+ {fmt(optionCents)} optional</span>}
          </div>
          <label onClick={stop} className="flex items-center gap-1 text-xs text-gray-500" title="Optional add-on">
            <input type="checkbox" checked={b.isOption} onChange={(e) => patchBlock(b.id, { isOption: e.target.checked })} /> Opt
          </label>
          <button onClick={(e) => { stop(e); duplicateBlock(b.id); }} className="px-1 text-lg text-gray-400 hover:text-gray-700" title="Duplicate">⧉</button>
          <button onClick={(e) => { stop(e); removeBlock(b.id); }} className="px-1 text-gray-400 hover:text-red-600" title="Remove">×</button>
        </div>
      </section>
    );
  };
  const renderSummary = (b: Block) => (
    <BlockSummary
      key={b.id}
      title={b.kind === "area" ? b.name || "Untitled area" : b.name || "Line item"}
      descriptionHtml={b.description ?? ""}
      priceCents={b.kind === "area" ? areaPriceCents(b) : lineCalc(b).priceCents}
      isOption={b.isOption}
      customerView={customerView}
      onOpen={() => {}}
      onToggleOption={(v) => patchBlock(b.id, { isOption: v })}
      onDuplicate={() => duplicateBlock(b.id)}
      onRemove={() => removeBlock(b.id)}
    />
  );
  // Build mode: each block is draggable by its grip handle so staff can reorder.
  const renderDraggable = (b: Block) => (
    <div
      key={b.id}
      data-block-id={b.id}
      draggable={dragEnabledId === b.id}
      onDragStart={(e) => { setDragId(b.id); e.dataTransfer.effectAllowed = "move"; }}
      onDragEnd={() => { setDragId(null); setDragEnabledId(null); setOverId(null); }}
      onDragOver={(e) => { if (dragId != null && dragId !== b.id) { e.preventDefault(); setOverId(b.id); } }}
      onDrop={(e) => { e.preventDefault(); if (dragId != null) moveBlock(dragId, b.id); setOverId(null); }}
      className={`flex items-stretch gap-1 rounded-xl transition ${dragId === b.id ? "opacity-40" : ""} ${overId === b.id && dragId !== b.id ? "ring-2 ring-blue-400" : ""}`}
    >
      <span
        onPointerDown={gripDown(b.id)}
        onPointerMove={gripMove}
        onPointerUp={gripUp(true)}
        onPointerCancel={gripUp(false)}
        onContextMenu={(e) => e.preventDefault()}
        style={{ touchAction: "none", WebkitUserSelect: "none", userSelect: "none", WebkitTouchCallout: "none" } as React.CSSProperties}
        className={`mt-3 flex h-7 w-6 shrink-0 cursor-grab items-center justify-center rounded text-lg leading-none hover:bg-gray-100 hover:text-gray-600 active:cursor-grabbing ${dragId === b.id ? "bg-blue-100 text-blue-600" : "text-gray-300"}`}
        title="Drag to reorder — on a phone, hold for a second then slide"
        aria-label="Drag to reorder"
        data-testid={`grip-${b.id}`}
      >⠿</span>
      <div className="min-w-0 flex-1">{renderFolderRow(b)}</div>
    </div>
  );

  // The drilled-in folder screen for the current view (null → show the list).
  let folderEl: React.ReactNode = null;
  if (!customerView && view) {
    if (view.type === "surface") {
      const area = blocks.find((b) => b.id === view.areaId && b.kind === "area") as Area | undefined;
      const s = area?.surfaces.find((x) => x.id === view.sid);
      if (area && s) {
        const c = surfaceCalc(area, s);
        folderEl = (
          <SurfaceEditor
            surface={s}
            item={c.item}
            calc={c}
            products={products}
            materialDefault={materials[materialKey(area.type, s.code)] ?? c.item?.default_product ?? null}
            chargeFor={chargeFor}
            areaType={area.type}
            areaName={area.name || "area"}
            onChangeSelection={() => setSurfacePicker({ areaId: area.id, sid: s.id })}
            onPatch={(patch) => patchSurface(area.id, s.id, patch)}
            onDone={() => goView({ type: "area", id: area.id })}
            onRemove={() => { patchBlock(area.id, { surfaces: area.surfaces.filter((x) => x.id !== s.id) }); goView({ type: "area", id: area.id }); }}
          />
        );
      }
    } else {
      const b = blocks.find((x) => x.id === view.id);
      if (b?.kind === "area" && view.type === "area") folderEl = renderAreaFolder(b);
      else if (b?.kind === "line" && view.type === "line") folderEl = renderLineFolder(b);
    }
  }

  return (
    <main className="mx-auto max-w-6xl p-6">
      {leaveAsk && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="leave-title" data-testid="leave-prompt">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h2 id="leave-title" className="text-lg font-semibold text-gray-900">You haven&rsquo;t saved this {revision ? "working scope" : "estimate"}</h2>
            <p className="mt-1 text-sm text-gray-600">Leaving now loses the changes since the last save. Save first, or leave without saving.</p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => leaveAsk("stay")} className="rounded-md border border-gray-300 px-3 py-2 text-sm hover:bg-gray-50" data-testid="leave-stay">Stay here</button>
              <button type="button" onClick={() => leaveAsk("leave")} className="rounded-md border border-red-300 px-3 py-2 text-sm text-red-700 hover:bg-red-50" data-testid="leave-discard">Leave without saving</button>
              <button type="button" onClick={() => leaveAsk("save")} className="rounded-md bg-gray-900 px-3 py-2 text-sm font-medium text-white hover:bg-gray-700" data-testid="leave-save">Save and continue</button>
            </div>
          </div>
        </div>
      )}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3 rounded-xl bg-ink px-5 py-4 text-white">
        <div>
          {/* Where you came from, not always the estimates list — you may have
              arrived here from a job to set its colours. */}
          <Link
            href={backTo?.href ?? "/estimates"}
            className="text-sm font-medium text-gray-400 hover:text-white"
            data-testid="builder-back"
          >
            ← {backTo?.label ?? "Estimates"}
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            {/* Tom, 29 Sep: the estimate number, to the left of the address. */}
            {estimateNumber != null && (
              <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-lg font-semibold tracking-wider text-gray-200" data-testid="builder-estimate-number">#{formatEstimateNumber(estimateNumber)}</span>
            )}
            <h1 className="text-2xl font-semibold tracking-tight">{title || "New estimate"}</h1>
            {/* Tom, 7 Sep (item 12): the status, at the very top, in the dark box. */}
            {(() => {
              const viewed = Boolean(initial?.viewed_at);
              const s = estStatus;
              const [label, cls] =
                s === "accepted" ? ["Accepted", "bg-emerald-500 text-white"]
                : s === "declined" ? ["Declined", "bg-rose-500 text-white"]
                : s === "expired" ? ["Lapsed — past its valid date", "bg-amber-400 text-black"]
                : s === "sent" ? (viewed ? ["Sent · viewed by the customer", "bg-sky-400 text-black"] : ["Sent · not opened yet", "bg-sky-200 text-sky-900"])
                : quoteId ? ["Not sent yet", "bg-white/15 text-white"] : ["New — not saved", "bg-white/15 text-white"];
              return <span className={`rounded-full px-3 py-1 text-xs font-semibold tracking-wide ${cls}`} data-testid="builder-status">{label}</span>;
            })()}
          </div>
          <p className="text-sm text-gray-400">
            Rate card v{rateCardVersion ?? "?"} · live pricing
            {quoteId ? " · saved draft" : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* View switcher — Builder | Customer view | Work order (mono labels) */}
          <div className="inline-flex overflow-hidden rounded-md border border-line2" style={{ fontFamily: "var(--font-mono, monospace)" }}>
            {([
              { key: "builder", label: "BUILDER" },
              // In revision mode the customer tab IS the invoice preview —
              // what the final invoice will read once changes are signed.
              { key: "customer", label: revision ? "INVOICE" : "ESTIMATE" },
              { key: "workorder", label: "WORK ORDER" },
            ] as const).map((t) => (
              <button
                key={t.key}
                onClick={() => { if (t.key === "builder") setEditing(true); setViewMode(t.key); goView(null); }}
                className={`px-3 py-2 text-[11px] font-medium tracking-wider ${viewMode === t.key ? "bg-accent text-accentink" : "text-gray-300 hover:bg-white/5"}`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {/* The property's money: add, request or delete payment requests
              (Tom, 25 Aug — every way into a job offers its Payments tab). */}
          {initial?.id && (
            <a
              href={`/invoicing/job/${initial.id}`}
              className="rounded-md border border-line2 px-3 py-2 text-[11px] font-medium tracking-wider text-gray-300 hover:bg-white/5"
              style={{ fontFamily: "var(--font-mono, monospace)" }}
              title="Payments, invoices and costs for this job"
              data-testid="payments-tab"
            >
              PAYMENTS
            </a>
          )}
          {/* On-site room-loop capture — a different way IN to this same estimate.
              ⚑ Tom, 10 Sep: "the capture button disappeared on a new estimate at
              the top — you have to click Capture in the estimate view page." It
              was gated on `initial?.id`, so a brand-new estimate never showed
              it: capture needs a row to write rooms into, and a new estimate has
              none until it is saved. That is our problem to solve, not the
              estimator's — the button saves first and then opens capture. */}
          {!locked && !revision && (
            <button
              type="button"
              disabled={capturing}
              onClick={async () => {
                // Unsaved edits would be lost on the way to capture (29 Sep) —
                // save first whenever there is something to save.
                if (quoteId && !dirtyRef.current()) { router.push(`/quote/capture?id=${quoteId}`); return; }
                setCapturing(true);
                const { id } = await save();
                if (id) router.push(`/quote/capture?id=${id}`);
                else setCapturing(false); // save() already said why
              }}
              className="rounded-md border border-line2 px-3 py-2 text-[11px] font-medium tracking-wider text-gray-300 hover:bg-white/5 disabled:opacity-50"
              style={{ fontFamily: "var(--font-mono, monospace)" }}
              title="On-site room-loop capture"
              data-testid="capture-button"
            >
              {capturing ? "SAVING…" : "CAPTURE"}
            </button>
          )}
          {locked && (
            <>
              <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-medium text-emerald-700">Accepted · locked</span>
              {/* The accepted estimate is the signed truth; changes happen in
                  the revision builder over the working scope (addendum A2). */}
              {quoteId && (
                <a
                  href={`/quote?id=${quoteId}&mode=revision`}
                  className="rounded-md bg-amber-500 px-3 py-2 text-sm font-medium text-black hover:bg-amber-400"
                  data-testid="open-revision"
                  title="Edit the working scope — the diff becomes signed variations"
                >
                  Revise scope
                </a>
              )}
            </>
          )}
          {revision && (
            <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-700" data-testid="revision-badge">
              Revision · working scope
            </span>
          )}
          {!locked && !revision && quoteId && (
            <div className="relative">
              <button
                onClick={() => setStatusMenu((v) => !v)}
                disabled={statusBusy}
                className={`rounded-full px-3 py-1 text-xs font-medium capitalize disabled:opacity-50 ${
                  estStatus === "sent" ? "bg-sky-100 text-sky-700"
                  : estStatus === "declined" ? "bg-rose-100 text-rose-700"
                  : estStatus === "expired" ? "bg-amber-100 text-amber-700"
                  : "bg-gray-200 text-gray-700"
                }`}
                title="Click to change the status"
              >
                {statusBusy ? "…" : estStatus} ▾
              </button>
              {statusMenu && (
                <div className="absolute left-0 top-8 z-50 w-40 rounded-lg border border-gray-200 bg-white py-1 text-sm shadow-lg">
                  {(["draft", "sent", "declined", "expired"] as const).map((s) => (
                    <button
                      key={s}
                      onClick={() => (s === "declined" ? (setStatusMenu(false), setDeclineModal(true)) : changeStatus(s))}
                      className={`block w-full px-3 py-1.5 text-left capitalize text-gray-700 hover:bg-gray-50 ${s === estStatus ? "font-semibold" : ""}`}
                    >
                      {s}{s === estStatus ? " ·" : ""}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {viewMode === "builder" && !locked && (
            <>
              <input
                className="w-48 rounded-md border border-line2 bg-graphite px-3 py-2 text-sm text-white placeholder-gray-500"
                placeholder="Job title (starts as the address)"
                title="The job title — it starts as the address; add Interior, Exterior or a stage so two jobs at one address read apart"
                aria-label="Job title"
                data-testid="builder-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <button
                onClick={() => { void (revision ? saveRevisionChecked() : save()); }}
                disabled={saving}
                className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accentink hover:bg-paint disabled:opacity-50"
                data-testid="builder-save"
              >
                {saving ? "Saving…" : revision ? "Save working scope" : quoteId ? "Save" : "Save draft"}
              </button>
              {!revision && (
                <>
                  <button
                    onClick={openSendDialog}
                    disabled={saving}
                    className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                    title={estStatus === "draft" ? "Save + mark sent, and get the customer link" : "Update the sent estimate"}
                  >
                    {estStatus === "draft" ? "Send to customer" : "Update sent"}
                  </button>
                  <button
                    onClick={() => { setTemplateName(title.trim()); setTemplateModal(true); }}
                    className="rounded-md border border-line2 px-3 py-2 text-sm font-medium text-gray-200 hover:bg-white/5"
                    title="Save this build as a reusable template"
                  >
                    Save as template
                  </button>
                  <a href="/estimates" className="rounded-md border border-line2 px-3 py-2 text-sm font-medium text-gray-200 hover:bg-white/5">
                    New
                  </a>
                </>
              )}
            </>
          )}
          {saveMsg && (
            <span className={`text-sm ${saveMsg.startsWith("Saved") ? "text-green-600" : "text-red-600"}`}>{saveMsg}</span>
          )}
        </div>
      </div>

      {customerView && (
        /* ---- live customer view: the same dark page the customer opens ---- */
        <div className="mt-4">
          <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md px-3 py-2 text-xs ${revision ? "bg-amber-50 text-amber-800" : "bg-blue-50 text-blue-700"}`}>
            <span>
              <span className="font-semibold">
                {revision ? "The final invoice, previewed" : sentSnapshot && !unsaved ? "The customer's copy" : sentSnapshot ? "Unsaved changes — previewing your edits" : "Not published yet"}
              </span>
              <span>
                {revision
                  ? " · the working scope as the customer's invoice will read once every change is signed. Their live page keeps the accepted figures until then."
                  : sentSnapshot && !unsaved
                    ? " · exactly what they see at their link. Editing republishes it."
                    : sentSnapshot
                      ? " · the customer still sees the last published copy. Save to publish these changes."
                      : " · a preview. Sending publishes this to the customer."}
              </span>
            </span>
            {!locked && !revision && (
              <button
                onClick={() => { setEditing(true); setViewMode("builder"); }}
                className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                Edit estimate
              </button>
            )}
            {revision && (
              <span className="flex items-center gap-2">
                {/* Tom, 5 Nov: the previewed invoice as a PDF. The browser's print
                    of this page is the PDF — invoice-preview-print.css leaves only
                    the sheet on the paper, the same rules /i/[token] prints with. */}
                <button
                  onClick={downloadPreviewPdf}
                  className="rounded-md border border-amber-400 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100"
                  data-testid="download-invoice-pdf"
                  title="Save the sheet below as a PDF (your browser's print dialog, choose Save as PDF)"
                >
                  ⤓ Download as PDF
                </button>
                <button
                  onClick={() => setViewMode("builder")}
                  className="rounded-md bg-amber-500 px-3 py-1.5 text-xs font-medium text-black hover:bg-amber-400"
                  data-testid="back-to-revision"
                >
                  Back to the builder
                </button>
              </span>
            )}
          </div>
          {revision ? (() => {
            /* THE INVOICE, previewed (Tom, 25 Aug): the same white A4 sheet as
               /i/[token] — whose Chromium print IS the PDF — fed LIVE from the
               working scope. Same component, so preview, page and paper agree. */
            const snap = buildCustomerDoc(shareToken ?? "PREVIEW00");
            const plain = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
            const asLine = (title2: string, html: string, cents: number): SheetLine => ({
              description: plain(html) ? `${title2} — ${plain(html)}` : title2,
              amount_ex_cents: cents, source: "estimate_snapshot", qty: null, approved_on: null,
            });
            const sheetLines: SheetLine[] = [
              ...(snap.preparation ? [asLine(snap.preparation.title, snap.preparation.descriptionHtml, snap.preparation.priceCents)] : []),
              ...snap.areas.map((a) => asLine(a.title, a.descriptionHtml, a.priceCents)),
              ...snap.lineItems.map((l) => asLine(l.title, l.descriptionHtml, l.priceCents)),
            ];
            const linesSum = sheetLines.reduce((n, l) => n + l.amount_ex_cents, 0);
            const sundriesResidual = snap.baseSubtotalCents - linesSum;
            if (sundriesResidual > 0) {
              sheetLines.push({ description: PREPARATION_TITLE, amount_ex_cents: sundriesResidual, source: "estimate_snapshot", qty: null, approved_on: null });
            }
            if (totals.discountCents > 0) {
              sheetLines.push({ description: "Discount", amount_ex_cents: -totals.discountCents, source: "adjustment", qty: null, approved_on: null });
            }
            const signedCount = revisionVariations.filter(
              (v) => v.status === "customer_approved" || v.status === "contractor_accepted").length;
            const unsigned = revisionDiff?.changes.length ?? 0;
            return (
              <div className="invoice-view" data-testid="invoice-preview">
                <div className="sheet-wrap">
                  <InvoiceSheet
                    doc={{
                      number: null, kind: "final", status: "draft",
                      issued_on: null, due_on: null,
                      subtotal_ex_cents: totals.netSubtotal,
                      gst_cents: totals.gst,
                      total_inc_cents: totals.total,
                      billed_to: snap.contactName,
                      job_address: snap.jobAddress,
                      job_title: snap.jobTitle,
                      lines: sheetLines, payments: [], paid_cents: 0,
                      adjusted_contract_cents: null,
                      previously_invoiced_cents: null, previous_numbers: null,
                    }}
                    entity={{
                      tradingName: company.name,
                      address: [company.addressLine1, company.addressLine2].filter(Boolean).join(", "),
                      abn: company.abn,
                    }}
                    bank={{ accountName: company.bankName, bank: company.bank, bsb: company.bsb, acc: company.acc }}
                    extraNote={
                      <div className="status-note no-print" data-testid="live-preview-note">
                        Live from the working scope — every edit updates these figures.
                        {signedCount > 0 ? ` ${signedCount} signed change${signedCount === 1 ? "" : "s"} built in.` : ""}
                        {unsigned > 0 ? ` ${unsigned} change${unsigned === 1 ? "" : "s"} shown here still need${unsigned === 1 ? "s" : ""} the customer's signature before reaching their invoice.` : ""}
                      </div>
                    }
                  />
                </div>
              </div>
            );
          })() : (
          <div className="cv overflow-hidden rounded-xl border border-gray-200">
            {/* Published snapshot when there is one — this is literally the
                customer's copy. Only an unsent estimate falls back to a live
                build, because there is nothing published yet. */}
            <CustomerEstimate
              snapshot={!unsaved && sentSnapshot ? (sentSnapshot as ReturnType<typeof buildCustomerDoc>) : buildCustomerDoc(shareToken ?? "PREVIEW00")}
              validUntil={validUntil}
              sentAt={sentAt}
              preview
              // Tom, 11 Nov 2026: the customer's copy of a signed estimate downloads signed.
              signature={!unsaved && sentSnapshot && initial?.status === "accepted"
                ? toEstimateSignature({ signature: initial.accepted_signature, name: initial.accepted_name, at: initial.accepted_at })
                : null}
              progressPreview={progressData
                ? <ProgressPhone token={null} preview={progressData.preview} feed={progressData.feed} />
                : null}
            />

          </div>
          )}
        </div>
      )}

      {workOrderView && (
        /* ---- work order: live job sheet, editable; issued to a contractor link ---- */
        <div className="mt-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-blue-50 px-3 py-2 text-xs text-blue-700">
            <span><span className="font-semibold">Work order</span> · {workOrder ? "created on acceptance — edits save automatically" : "live preview — a work order is created when the estimate is accepted"}</span>
            {workOrder && (
              <button onClick={issueWorkOrder} disabled={woIssuing} className="rounded-md bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700 disabled:opacity-50">
                {woIssuing ? "Issuing…" : workOrder.issued_at ? "Re-issue + copy link" : "Issue to contractor"}
              </button>
            )}
          </div>
          {woLink && (
            <div className="mb-3 flex items-center gap-2 rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              <span className="font-semibold">Contractor link:</span>
              <a href={woLink} target="_blank" rel="noreferrer" className="truncate underline">{woLink}</a>
              <button onClick={() => navigator.clipboard?.writeText(woLink)} className="rounded border border-emerald-300 px-2 py-0.5">Copy</button>
            </div>
          )}
          <OfferPanel
            workOrderId={workOrder?.id ?? null}
            contractorId={woContractorId}
            contractorName={contractors.find((c) => c.id === woContractorId)?.name ?? ""}
            defaultStart={woStartDate}
            issued={Boolean(workOrder?.issued_at)}
          />
          <div className="mt-4 overflow-hidden rounded-xl border border-gray-200">
            <WorkOrderDoc
              doc={computeWorkOrderDoc()}
              edit={woEdit}
              ticks={woTicks}
              photos={woPhotos}
              stage={workOrder?.stage ?? null}
              booking={workOrder ? {
                state: bookingState, startDate: workOrder.start_date, endDate: workOrder.end_date ?? null,
              } : null}
            />
          </div>
        </div>
      )}

      {/* Editing something the customer is already looking at is worth saying out
          loud — saving republishes their copy underneath them. */}
      {editing && sentSnapshot && !customerView && !workOrderView && !locked && !revision && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <span>
            <span className="font-semibold">Editing a published estimate</span>
            <span> · the customer can already see this quote. Saving republishes it to their link.</span>
          </span>
          <button
            onClick={() => setViewMode("customer")}
            className="rounded-md border border-amber-300 bg-white px-2.5 py-1 font-medium hover:bg-amber-100"
          >
            Back to the estimate
          </button>
        </div>
      )}

      {/* Tom, 4 Oct: estimator notes AT THE TOP — typed or spoken, internal,
          read again on the project's PC command page. Never on the customer's
          copy or the work order; the component loads its list staff-side. */}
      {!folderEl && !customerView && !workOrderView && (
        <div className="mt-6">
          <EstimatorNotes estimateId={quoteId} surface="builder" who="PC command" />
        </div>
      )}

      {/* The estimate header (company / estimator / banking / contact) only shows
          in build mode, and not when drilled into a folder. */}
      {!folderEl && !customerView && !workOrderView && (
        <div className="mt-6">
          <EstimateHeader
            docTitle={revision ? "Invoice" : "Estimate"}
            company={company}
            contact={contact}
            jobAddress={jobAddress}
            onContact={setContact}
            onJobAddress={(a) => {
              setJobAddress(a);
              // Auto-name the quote from the first line of the address, unless
              // the estimator has already typed a name of their own.
              const firstLine = a?.address?.trim() ?? "";
              if (firstLine && title.trim() === "") setTitle(firstLine);
            }}
            estimateId={estimateNumber != null ? formatEstimateNumber(estimateNumber) : quoteId ? "Unnumbered" : "New"}
            dateStr={new Date().toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}
          />
        </div>
      )}

      {viewMode === "builder" && revision && revisionDiff && quoteId && (
        <div className="mt-4">
          <RevisionPanel
            estimateId={quoteId}
            diff={revisionDiff}
            existing={revisionVariations}
            saveFirst={saveRevisionChecked}
            onViewInvoice={() => setViewMode("customer")}
            workOrderId={workOrder?.id ?? null}
            photoCounts={variationPhotoCounts}
            request={revisionRequest}
            onRevert={revertRevisionChange}
            onEdit={editRevisionChange}
          />
        </div>
      )}

      {viewMode === "builder" && (
      <div className={`mt-6 grid grid-cols-1 gap-6 ${folderEl ? "" : "lg:grid-cols-[1fr_300px]"}`}>
        <div className="space-y-4">
          {folderEl ? (
            /* ---------- drilled-in folder screen (area / surface / line) ---------- */
            folderEl
          ) : (
            /* ---------- the list of folders ---------- */
            <>
              {/* Tom, 17 Sep: admin notes for the estimator — anything the office
                  knows that helps price the job. Staff only; saved with the estimate,
                  never on the customer's copy or the work order. */}
              {!customerView && (
                <section className="rounded-xl border border-gray-200 bg-white p-4" data-testid="admin-notes">
                  <h2 className="text-sm font-semibold">Admin notes <span className="font-normal text-gray-400">· staff only · for the estimator</span></h2>
                  <textarea
                    className="mt-2 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-gray-900 focus:outline-none"
                    rows={adminNotes.trim() ? Math.min(8, Math.max(2, adminNotes.split("\n").length + 1)) : 2}
                    placeholder="Anything that helps the quote — access, what the customer said on the phone, budget, what to watch for on site…"
                    value={adminNotes}
                    onChange={(e) => setAdminNotes(e.target.value)}
                    aria-label="Admin notes for the estimator"
                    data-testid="admin-notes-input"
                    disabled={locked}
                  />
                </section>
              )}
              {!customerView && (
                <section className="rounded-xl border border-gray-200 bg-white p-4" data-testid="internal-materials">
                  <h2 className="text-sm font-semibold">Materials &amp; sundries <span className="font-normal text-gray-400">· internal · one bubble per order, commas between items, tap to edit · never on the customer&rsquo;s copy</span></h2>
                  <p className="mt-1 text-xs text-gray-500">What the painter needs that isn&rsquo;t paint — caulk, filler, tape, sheets, a plank hire. Each line becomes a chip in the Movements tray when the job is issued.</p>
                  <div className="mt-2 text-sm">
                    <BubbleInput
                      value={internalMaterials}
                      onChange={(next) => setInternalMaterials(next.map((x) => x.trim()).filter(Boolean))}
                      disabled={locked}
                      placeholder="Gap filler, interior filler, exterior filler, brushes, rollers — Enter makes it an order"
                      label="Materials and sundries, internal"
                      inputTestId="internal-materials-input"
                    />
                  </div>
                </section>
              )}
              {!customerView && (
                <section className="rounded-xl border border-gray-200 bg-white p-4" data-testid="job-settings">
                  <h2 className="text-sm font-semibold">Job settings <span className="font-normal text-gray-400">· staff only</span></h2>
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {["Condition", "Access", "Level of Finish", "Job Size", "Staging"].map((group) => (
                      <label key={group} className="block text-xs">
                        <span className={group === "Level of Finish" ? "font-semibold text-gray-900" : "text-gray-500"}>
                          {group}{group === "Level of Finish" ? " *" : ""}
                        </span>
                        <select
                          className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                          value={modSel[group] ?? ""}
                          onChange={(e) => setModSel((s) => ({ ...s, [group]: e.target.value }))}
                        >
                          <option value="">{group === "Level of Finish" ? "— required —" : "— none —"}</option>
                          {(modGroups[group] ?? []).map((m) => (
                            <option key={m.code} value={m.code}>{m.label} (×{m.multiplier})</option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                  <label className="mt-3 block text-xs sm:max-w-xs">
                    <span className="text-gray-500">Ideal number of painters <span className="text-gray-400">· the scheduler sizes the booking from this</span></span>
                    <NumInput
                      min={1} max={20} step={1} inputMode="numeric"
                      className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                      value={idealPainters}
                      placeholder="e.g. 2"
                      onCommit={(n) => setIdealPainters(n != null && n > 0 ? Math.min(20, Math.round(n)) : null)}
                      data-testid="ideal-painters"
                    />
                    {idealPainters && totals.contractorHours > 0 && (
                      <span className="mt-1 block text-[11px] text-gray-500">
                        ≈ {Math.max(1, Math.ceil(totals.contractorHours / (8 * idealPainters)))} day{Math.max(1, Math.ceil(totals.contractorHours / (8 * idealPainters))) === 1 ? "" : "s"} on site at {totals.contractorHours.toFixed(1)} h
                      </span>
                    )}
                  </label>
                  <label className="mt-3 block text-xs sm:max-w-xs">
                    <span className="text-gray-500">Lead source <span className="text-gray-400">· where this job came from; required before sending</span></span>
                    <select
                      className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                      value={leadSource ?? ""}
                      onChange={(e) => setLeadSource(isLeadSource(e.target.value) ? e.target.value : null)}
                      data-testid="lead-source-picker"
                    >
                      <option value="">— required —</option>
                      {LEAD_SOURCE_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                    </select>
                  </label>
                  {initial?.id && (
                    <label className="mt-3 flex items-start gap-2 text-xs sm:max-w-md">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={onlineEstimate}
                        onChange={(e) => { void toggleOnlineEstimate(e.target.checked); }}
                        data-testid="online-estimate"
                      />
                      <span className="text-gray-500">
                        Online estimate (quote without a visit) <span className="text-gray-400">· shows as a chip on the estimates list, so you can tell which estimates still need a site visit</span>
                        {onlineEstimateMsg && <span className="ml-2 text-gray-700" data-testid="online-estimate-msg">{onlineEstimateMsg}</span>}
                      </span>
                    </label>
                  )}
                  {initial?.id && (
                    <label className="mt-3 flex items-start gap-2 text-xs sm:max-w-md">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={reportingExcluded}
                        onChange={(e) => { void toggleReportingExcluded(e.target.checked); }}
                        data-testid="reporting-excluded"
                      />
                      <span className="text-gray-500">
                        Leave out of the dashboard <span className="text-gray-400">· a test job or a duplicate: nothing on Home counts it, the estimate and its job stay put</span>
                        {reportingExcludedMsg && <span className="ml-2 text-gray-700" data-testid="reporting-excluded-msg">{reportingExcludedMsg}</span>}
                        {reportingExcluded && initial?.reporting_excluded_reason && !reportingExcludedMsg && <span className="ml-2 text-gray-700">· {initial.reporting_excluded_reason}</span>}
                      </span>
                    </label>
                  )}
                  {presList.length > 0 && (
                    <label className="mt-3 block text-xs">
                      <span className="text-gray-500">Presentation <span className="text-gray-400">· injects capability/proof blocks into the customer view</span></span>
                      <select
                        className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm sm:max-w-xs"
                        value={presentationId ?? ""}
                        onFocus={() => { void refreshPresentations(); }}
                        onChange={(e) => setPresentationId(e.target.value || null)}
                        data-testid="presentation-picker"
                      >
                        <option value="">— none —</option>
                        {presList.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                      {presentationId && unsaved && (
                        <span className="mt-1 block text-[11px] text-amber-600" data-testid="presentation-unsaved">
                          Saving… the presentation goes live on the customer&rsquo;s copy with this save.
                        </span>
                      )}
                    </label>
                  )}
                  {/* Tom, 18 Sep: the SWMS for THIS job — a PDF the customer downloads
                      beside the public liability card. The presentation's own
                      capability cards stay generic; this one is per estimate. */}
                  <SwmsAttachment value={swms} onChange={setSwms} estimateId={quoteId} disabled={locked} />
                </section>
              )}

              {/* Materials — the global paint control. Change a product here and it
                  cascades to every area using that surface type; a per-area override
                  (pinned) is skipped and shown as "custom" with a one-tap reset. */}
              {!customerView && materialRows.length > 0 && (
                <section className="rounded-xl border border-gray-200 bg-white p-4">
                  <button onClick={() => setMaterialsOpen((v) => !v)} className="flex w-full items-center justify-between text-left" data-testid="materials-toggle" aria-expanded={materialsOpen}>
                    <h2 className="text-sm font-semibold">
                      Materials <span className="font-normal text-gray-400">· one product per surface type — change once, applies everywhere</span>
                    </h2>
                    <span className="text-gray-400">{materialsOpen ? "▾" : "▸"}</span>
                  </button>
                  {materialsOpen && (
                    <>
                    {/* Tom, 18 Sep: the catalogue is long. One box narrows every
                        paint dropdown below; the paint already chosen on a row
                        always stays in its own list, so filtering can never
                        silently swap a product. Tom, 8 Oct: every list offers the
                        whole catalogue (Interior and Exterior), so the box is
                        how you get to the one you want. */}
                    <input
                      type="search"
                      className="mt-3 w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                      placeholder="Search all paints — name, brand or finish, e.g. Dulux, low sheen"
                      aria-label="Search the paint list"
                      value={paintSearch}
                      onChange={(e) => setPaintSearch(e.target.value)}
                      data-testid="paint-search"
                    />
                    <div className="mt-3 divide-y divide-gray-100">
                      {materialRows.map((r) => {
                        const globalName = materials[r.baseKey] ?? itemByKey.get(r.baseKey)?.default_product ?? "";
                        // A named row shows its pinned product, else the base row's.
                        const shownName = r.base ? globalName : (r.product ?? globalName);
                        // Every paint (Tom, 8 Oct: no Int/Ext pigeon-holing),
                        // narrowed by the search box, A-Z — and the paint
                        // already chosen is kept whatever the search says. The
                        // rule lives in lib/workorder/materials.ts with its own
                        // tests, because getting it wrong changes what a job is
                        // quoted with.
                        const opts = paintOptions(products, { chosen: shownName, search: paintSearch });
                        const sheenValue = r.base ? sheenForKey(r.baseKey, globalName) : (sheens[r.key] ?? sheenForKey(r.baseKey, shownName));
                        const colourValue = r.base
                          ? (materialColours[r.baseKey]?.name ? materialColours[r.baseKey] : null)
                          : (r.colour ?? (materialColours[r.baseKey]?.name ? materialColours[r.baseKey] : null));
                        return (
                          <div key={r.key} className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2${r.base ? "" : " pl-4"}`} data-testid={`material-row-${r.key}`} data-base={r.base ? "true" : "false"}>
                            <div className={`flex shrink-0 items-center gap-1.5 ${r.base ? "w-40" : "w-36"}`}>
                              <span className="text-sm font-medium text-gray-900" data-testid={`material-row-label-${r.key}`} title={r.label !== r.code ? `Substrate: ${r.code}` : undefined}>{r.label}</span>
                              <span className={`rounded px-1 py-0.5 text-[10px] font-medium ${r.type === "Exterior" ? "bg-orange-100 text-orange-700" : "bg-sky-100 text-sky-700"}`}>
                                {r.type === "Exterior" ? "Ext" : "Int"}
                              </span>
                            </div>
                            <select
                              className="min-w-[12rem] flex-1 rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                              value={r.base ? globalName : (r.product ?? "")}
                              data-testid={`paint-pick-${r.key}`}
                              onChange={(e) => r.base
                                ? setMaterials((m) => ({ ...m, [r.baseKey]: e.target.value }))
                                : patchRowSurfaces(r, { productName: e.target.value || null })}
                            >
                              {r.base && globalName === "" && <option value="">— choose a product —</option>}
                              {!r.base && <option value="">— same as {r.code}{globalName ? ` · ${globalName}` : ""} —</option>}
                              {/* A default_product that's not in the catalogue must still
                                  DISPLAY as itself — a <select> with no matching option
                                  silently shows the first product, which is how every trim
                                  once read "Dulux Wash and Wear" (Tom, 30 Aug). */}
                              {shownName !== "" && !opts.some((p) => p.name === shownName) && (
                                <option value={shownName}>{shownName} (not in catalogue)</option>
                              )}
                              {opts.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
                            </select>
                            {shownName && (
                              <select
                                className="w-32 shrink-0 rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                                value={sheenValue}
                                onChange={(e) => setSheens((m) => ({ ...m, [r.key]: e.target.value }))}
                                title={r.base ? "Finish / sheen for this surface type (this estimate only)" : `Finish / sheen for ${r.label} (this estimate only)`}
                                data-testid={`sheen-${r.key}`}
                              >
                                <option value="">— sheen —</option>
                                {sheenValue && !SHEEN_LEVELS.includes(sheenValue) && <option value={sheenValue}>{sheenValue}</option>}
                                {SHEEN_LEVELS.map((s) => <option key={s} value={s}>{s}</option>)}
                              </select>
                            )}
                            {shownName && (
                              <span data-testid={`material-colour-${r.key}`}>
                                <ColourPicker
                                  value={colourValue}
                                  onChange={(c) => {
                                    if (r.base) { setMaterialColours((m) => ({ ...m, [r.baseKey]: c })); clearColourPins(r); }
                                    else patchRowSurfaces(r, { color: c.name, colorHex: c.hex });
                                  }}
                                  compact
                                />
                              </span>
                            )}
                            {!r.base && r.colour && (
                              <button onClick={() => clearColourPins(r)} className="text-[11px] font-medium text-blue-600 hover:text-blue-800" data-testid={`colour-pins-reset-${r.key}`}>
                                same colour as {r.code}
                              </button>
                            )}
                            {r.base && shownName && (
                              <label className="flex items-center gap-1.5 text-[11px] text-gray-600" title="This colour needs a colour match — codes here, or the painter supplies them on the job">
                                <input type="checkbox" checked={Boolean(colourMatches[r.baseKey]?.required)}
                                  data-testid={`colour-match-${r.baseKey}`}
                                  onChange={(e) => setColourMatches((m) => ({
                                    ...m, [r.baseKey]: { required: e.target.checked, code: m[r.baseKey]?.code ?? "", brand: m[r.baseKey]?.brand ?? "", canSize: m[r.baseKey]?.canSize ?? "" },
                                  }))} />
                                Colour match
                              </label>
                            )}
                            {r.base && shownName && colourMatches[r.baseKey]?.required && (
                              <div className="flex w-full flex-wrap items-center gap-2 pl-40 text-xs" data-testid={`colour-match-fields-${r.baseKey}`}>
                                <input className="w-32 rounded-md border border-gray-300 px-2 py-1 text-xs" placeholder="Colour code"
                                  value={colourMatches[r.baseKey]?.code ?? ""}
                                  onChange={(e) => setColourMatches((m) => ({ ...m, [r.baseKey]: { ...(m[r.baseKey] ?? { required: true, code: "", brand: "", canSize: "" }), code: e.target.value } }))} />
                                <input className="w-32 rounded-md border border-gray-300 px-2 py-1 text-xs" placeholder="Paint brand"
                                  value={colourMatches[r.baseKey]?.brand ?? ""}
                                  onChange={(e) => setColourMatches((m) => ({ ...m, [r.baseKey]: { ...(m[r.baseKey] ?? { required: true, code: "", brand: "", canSize: "" }), brand: e.target.value } }))} />
                                <input className="w-24 rounded-md border border-gray-300 px-2 py-1 text-xs" placeholder="Can size"
                                  value={colourMatches[r.baseKey]?.canSize ?? ""}
                                  onChange={(e) => setColourMatches((m) => ({ ...m, [r.baseKey]: { ...(m[r.baseKey] ?? { required: true, code: "", brand: "", canSize: "" }), canSize: e.target.value } }))} />
                                <span className="text-[11px] text-gray-500">
                                  {colourMatches[r.baseKey]?.code ? "Code on the job sheet." : "Leave the code blank and the painter supplies it — the job can't go to sign-off until it's in."}
                                </span>
                              </div>
                            )}
                            {r.base && r.customCount > 0 && (
                              <div className="flex items-center gap-2">
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                                  {r.customCount} area{r.customCount > 1 ? "s" : ""} custom
                                </span>
                                <button
                                  onClick={() => clearMaterialPins(r)}
                                  className="text-[11px] font-medium text-blue-600 hover:text-blue-800"
                                >
                                  reset to default
                                </button>
                              </div>
                            )}
                            {r.base && r.colourPins > 0 && (
                              <div className="flex items-center gap-2" data-testid={`colour-pins-${r.key}`}>
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                                  {r.colourPins} area{r.colourPins > 1 ? "s" : ""} own colour
                                </span>
                                <button onClick={() => clearColourPins(r)} className="text-[11px] font-medium text-blue-600 hover:text-blue-800" data-testid={`colour-pins-reset-${r.key}`}>
                                  use this colour everywhere
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {/* Tom, 16 Sep: a paint no surface row drives — a stain blocker, a
                          primer — shown on the customer's "The paint we're supplying". */}
                      <div className="pt-3" data-testid="extra-paints">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Also shown to the customer</div>
                        {extraPaints.map((x, i) => (
                          <div key={`${x.productName}-${i}`} className="flex flex-wrap items-center gap-2 py-1.5 text-sm" data-testid={`extra-paint-${i}`}>
                            <span className="w-40 shrink-0 truncate font-medium text-gray-900" title={x.productName}>{x.productName}</span>
                            <input
                              className="min-w-[12rem] flex-1 rounded-md border border-gray-300 px-2 py-1 text-xs"
                              placeholder="Used for… e.g. stain blocking on the ceiling"
                              value={x.usage}
                              onChange={(e) => setExtraPaints((list) => list.map((y, k) => (k === i ? { ...y, usage: e.target.value } : y)))}
                              data-testid={`extra-paint-usage-${i}`}
                            />
                            <button onClick={() => setExtraPaints((list) => list.filter((_, k) => k !== i))} className="px-1 text-gray-400 hover:text-red-600" title="Remove" aria-label={`Remove ${x.productName}`}>×</button>
                          </div>
                        ))}
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <select
                            className="min-w-[12rem] flex-1 rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                            value={extraPick}
                            onChange={(e) => setExtraPick(e.target.value)}
                            data-testid="extra-paint-pick"
                          >
                            <option value="">— choose a paint to show (primer, stain blocker…) —</option>
                            {/* The same search box and A-Z as the rows above (Tom, 8 Oct). */}
                            {paintOptions(products, { chosen: extraPick, search: paintSearch })
                              .filter((p) => !extraPaints.some((x) => x.productName === p.name))
                              .map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
                          </select>
                          <button
                            onClick={() => { if (!extraPick) return; setExtraPaints((list) => [...list, { productName: extraPick, usage: "" }]); setExtraPick(""); }}
                            disabled={!extraPick}
                            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-300"
                            data-testid="extra-paint-add"
                          >
                            + Add a paint
                          </button>
                        </div>
                      </div>
                    </div>
                    </>
                  )}
                </section>
              )}

              {/* Tom, 8 Sep 2026: "when I added a line item that wasn't in the
                  list (security bars) it hasn't mentioned it anywhere in the
                  estimate as an unpriced option for me to pick up." The
                  customer's own words, against the area they said it about,
                  amber until a person prices it — and the send gate already
                  refuses to let it through unnoticed. */}
              {!customerView && customerAsks.length > 0 && (
                <section className="rounded-xl border border-amber-400 bg-amber-50 p-4" data-testid="customer-asks-panel">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold">
                      Asked for by the customer
                      <span className="ml-1 rounded-full bg-amber-500 px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-white">
                        {customerAsks.length} unpriced
                      </span>
                    </h2>
                  </div>
                  <p className="mt-1 text-xs text-gray-700">
                    Nothing here is on our rate card, so the estimate does not price any of it and the customer cannot
                    accept online. Add each one as a line on its area (or as a priced line item), then clear it.
                  </p>
                  <ul className="mt-3 space-y-2">
                    {customerAsks.map((a) => (
                      <li key={`${a.areaId}:${a.index}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-white px-3 py-2"
                        data-testid="customer-ask">
                        <span className="text-sm">
                          <b className="font-semibold">&ldquo;{a.text}&rdquo;</b>
                          <span className="ml-2 text-xs text-gray-500">on {a.areaName}</span>
                        </span>
                        <span className="flex gap-2">
                          <button type="button" data-testid="customer-ask-price"
                            className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-gray-50"
                            onClick={() => setSurfacePicker({ areaId: a.areaId, sid: null })}>
                            Add a line on {a.areaName}
                          </button>
                          <button type="button" data-testid="customer-ask-clear"
                            className="rounded-md bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-700"
                            onClick={() => clearCustomerAsk(a.areaId, a.index, a.text)}>
                            Priced / not needed ✓
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Tom, 7 Sep: the customer's photos are an estimator sign-off —
                  clearly labelled, above the areas, until a person has looked
                  and priced any extra preparation. Nothing here goes to the customer. */}
              {!customerView && (customerPhotoList.length > 0 || photoDeferral) && (
                <section className={`rounded-xl border p-4 ${photoDeferral ? "border-amber-400 bg-amber-50" : "border-gray-200 bg-white"}`} data-testid="customer-photos-panel">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold">
                      Customer photos{" "}
                      {photoDeferral
                        ? <span className="ml-1 rounded-full bg-amber-500 px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-white">Needs estimator sign-off</span>
                        : photoReview
                          ? <span className="ml-1 rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-white">Signed off</span>
                          : null}
                    </h2>
                    {photoDeferral && (
                      <button type="button" onClick={signOffPhotos} className="rounded-md bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-700" data-testid="photos-sign-off">
                        Signed off — prep priced ✓
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-gray-600">
                    {photoDeferral
                      ? `The customer attached ${photoDeferral.count} photo${photoDeferral.count === 1 ? "" : "s"} of the condition. Look at them, add any extra preparation (prep hours, allowances) to the areas below, then sign off — the customer's range shows "pending estimator sign-off" until you do.`
                      : photoReview
                        ? `Signed off ${new Date(photoReview.signedOffAt).toLocaleDateString("en-AU")} — the customer's price no longer waits on the photos.`
                        : "Photos the customer attached with their estimate."}
                  </p>
                  {customerPhotoList.length > 0 ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {customerPhotoList.map((p, i) => (
                        <a key={i} href={p.url} target="_blank" rel="noreferrer" className="block h-24 w-24 overflow-hidden rounded-md border border-gray-200 bg-gray-100" title={p.label}>
                          {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived storage URL */}
                          <img src={p.url} alt={p.label} className="h-full w-full object-cover" />
                        </a>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-amber-700">The photos didn&rsquo;t reach the file store — ask the customer to re-send them, or arrange a visit.</p>
                  )}
                </section>
              )}
              {/* Each area/line is a closed folder — click to open it (drag the grip
                  to reorder); in customer view it's the read-only document card. */}
              {/* The Preparation line sits above every area and line item (Tom, 15 Sep 2026):
                  the per-job allowance for set-up, fillers and consumables — always in the
                  subtotal, now visible, and editable here (blank = the Settings default). */}
              {(totals.sundries + totals.preparationHoursCents > 0 || !customerView) && (
                <PreparationCard
                  priceCents={totals.sundries + totals.preparationHoursCents}
                  defaultCents={totals.sundriesDefault}
                  overrideCents={preparationOverrideCents}
                  hours={preparationHours}
                  defaultHours={totals.allowanceDefaults.prepHours}
                  effectiveHours={totals.preparationHours}
                  hoursCents={totals.preparationHoursCents}
                  customerView={customerView}
                  onCommit={setPreparationOverrideCents}
                  onCommitHours={setPreparationHours}
                />
              )}
              {/* Go-live brief §3 (18 Nov 2026): the Cleaning line — hours from the job-size scale, at the cleaning rate. */}
              {!customerView && (
                <CleaningCard
                  hours={cleaningHours}
                  defaultHours={totals.allowanceDefaults.cleaningHours}
                  effectiveHours={totals.cleaningHours}
                  priceCents={totals.cleaningHoursCents}
                  rateCents={totals.cleaningRateCents}
                  onCommitHours={setCleaningHours}
                />
              )}
              {mainBlocks.filter(visibleToCustomer).map((b) => (customerView ? renderSummary(b) : renderDraggable(b)))}

              {locked && quoteId && (sentSnapshot?.options?.length ?? 0) > 0 && (
                <section className="rounded-xl border border-gray-200 bg-white p-4" data-testid="accepted-options">
                  <h2 className="text-sm font-semibold">Options on this accepted job</h2>
                  <p className="mt-1 text-xs text-gray-500">
                    What the customer ticked is on the work order. Add one they have asked for since — it goes on the job sheet, the painter&rsquo;s tick list, the accepted total and the final invoice.
                  </p>
                  <ul className="mt-3 divide-y divide-gray-100">
                    {sentSnapshot!.options.map((o) => {
                      const on = selectedOptions.includes(o.id);
                      return (
                        <li key={o.id} className="flex items-center justify-between gap-3 py-2 text-sm" data-testid={`accepted-option-${o.id}`} data-selected={on ? "true" : "false"}>
                          <span className="min-w-0 flex-1 truncate">{o.title}</span>
                          <span className="tabular-nums text-gray-600">{fmt(o.priceCents)}</span>
                          {on ? (
                            <span className="rounded bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">On the job ✓</span>
                          ) : (
                            <button onClick={() => addAcceptedOption(o.id)} className="rounded border border-gray-300 px-2 py-0.5 text-xs font-medium hover:bg-gray-50" data-testid={`accepted-option-add-${o.id}`}>Add to job</button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {optionMsg && <p className="mt-2 text-xs text-gray-600" data-testid="accepted-options-msg">{optionMsg}</p>}
                </section>
              )}

              {(optionBlocks.filter(visibleToCustomer).length > 0 || surfaceOptionAreas.length > 0) && (
                <section className="rounded-xl border border-dashed border-gray-300 bg-white p-4" data-testid="optional-extras">
                  <h2 className="text-sm font-semibold">
                    Optional extras{" "}
                    <span className="font-normal text-gray-400">— not included in the total unless added</span>
                  </h2>
                  <div className="mt-3 space-y-4">
                    {optionBlocks.filter(visibleToCustomer).map((b) => (customerView ? renderSummary(b) : renderDraggable(b)))}
                    {/* Tom, 16 Sep: the optional SUBSTRATES of an included room, one card
                        per room. The customer ticks it on their page; here the one
                        button puts them back in the estimate. */}
                    {surfaceOptionAreas.map((b) => (
                      <section key={`opt-${b.id}`} className="rounded-xl border border-gray-200 bg-white p-4" data-testid={`surface-option-${b.id}`}>
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="font-medium">{surfaceOptionTitle(b)}</span>
                              <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] uppercase text-gray-500">Optional</span>
                            </div>
                            <div className="mt-1 text-xs text-gray-500">
                              {optionSurfacesOf(b).map((s) => `${s.clientLabel || s.code} · ${s.coats} ${s.coats === 1 ? "coat" : "coats"}`).join(" · ")}
                            </div>
                          </div>
                          <div className="whitespace-nowrap text-right text-base font-semibold tabular-nums">{fmt(areaOptionCents(b))}</div>
                        </div>
                        {!customerView && (
                          <div className="mt-3 flex items-center gap-2 border-t border-gray-100 pt-2">
                            <button onClick={() => goView({ type: "area", id: b.id })} className="rounded-md bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-700">Edit {b.name || "area"} →</button>
                            <button onClick={() => includeSurfacesAgain(b.id)} className="text-xs text-gray-500 hover:text-gray-900 hover:underline" data-testid={`surface-option-include-${b.id}`}>Put back in the estimate</button>
                          </div>
                        )}
                      </section>
                    ))}
                  </div>
                </section>
              )}

              {!customerView && (
                <div className="flex gap-3">
                  <button onClick={() => setAreaPickerOpen(true)} className="rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-700">
                    + Add area
                  </button>
                  <button onClick={() => { const l = newLine(); setBlocks((bs) => [...bs, l]); goView({ type: "line", id: l.id }); }} className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium hover:bg-gray-50">
                    + Add line item
                  </button>
                </div>
              )}

              {/* What's included / Not included — one bullet per line. These flow
                  straight into the customer's "Included in your price" and
                  "Not included" lists. */}
              {!customerView && (
                <section className="rounded-xl border border-gray-200 bg-white p-4">
                  <h2 className="text-sm font-semibold">
                    What&apos;s included / excluded <span className="font-normal text-gray-400">· one bullet per line — shown to the customer</span>
                  </h2>
                  <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {/* Included */}
                    <div className="text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-emerald-700">Included in your price</span>
                        {inclusionTemplates.length > 0 && (
                          <select
                            className="rounded-md border border-gray-300 px-1.5 py-1 text-[11px]"
                            value=""
                            onChange={(e) => {
                              const t = inclusionTemplates.find((x) => x.id === e.target.value);
                              if (!t) return;
                              setInclusions((cur) => {
                                const have = new Set(cur.map((i) => i.trim()));
                                const base = cur.length === 1 && cur[0].trim() === "" ? [] : cur;
                                return [...base, ...t.items.filter((i) => !have.has(i.trim()))];
                              });
                            }}
                          >
                            <option value="">+ Template…</option>
                            {inclusionTemplates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                          </select>
                        )}
                      </div>
                      <textarea
                        rows={6}
                        className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                        placeholder={"All surface preparation\nPremium paints and materials\nDaily clean-up"}
                        value={inclusions.join("\n")}
                        onChange={(e) => setInclusions(e.target.value.split("\n"))}
                      />
                    </div>
                    {/* Excluded */}
                    <div className="text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-gray-600">Not included</span>
                        {exclusionTemplates.length > 0 && (
                          <select
                            className="rounded-md border border-gray-300 px-1.5 py-1 text-[11px]"
                            value=""
                            onChange={(e) => {
                              const t = exclusionTemplates.find((x) => x.id === e.target.value);
                              if (!t) return;
                              setExclusions((cur) => {
                                const have = new Set(cur.map((i) => i.trim()));
                                const base = cur.length === 1 && cur[0].trim() === "" ? [] : cur;
                                return [...base, ...t.items.filter((i) => !have.has(i.trim()))];
                              });
                            }}
                          >
                            <option value="">+ Template…</option>
                            {exclusionTemplates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                          </select>
                        )}
                      </div>
                      <textarea
                        rows={6}
                        className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                        placeholder={"Plaster repairs beyond minor filling\nFurniture removal"}
                        value={exclusions.join("\n")}
                        onChange={(e) => setExclusions(e.target.value.split("\n"))}
                      />
                    </div>
                  </div>
                </section>
              )}
            </>
          )}
        </div>

        {/* right panel — quote + margin (staff only, build mode) */}
        <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
          {!finishChosen && (
            <div className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-700">
              Showing Level 3 pricing. <strong>Choose a level of finish</strong> before sending.
            </div>
          )}
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <h2 className="text-sm font-semibold">Quote</h2>
            <dl className="mt-3 space-y-1.5 text-sm">
              <Row label="Preparation" value={fmt(totals.sundries + totals.preparationHoursCents)} muted />
              <Row label="Cleaning" value={fmt(totals.cleaningHoursCents)} muted />
              <Row label="Subtotal" value={fmt(totals.subtotal)} />
              <Row label={`GST (${Math.round(gstRate * 100)}%)`} value={fmt(totals.gst)} muted />
              <div className="flex justify-between border-t border-gray-200 pt-2 text-base font-semibold">
                <span>Total</span><span>{fmt(totals.total)}</span>
              </div>
              <div className="!mt-2 flex items-center justify-between gap-2 border-t border-gray-100 pt-2">
                <span className="flex items-center gap-1 text-gray-500">
                  Deposit
                  <NumInput
                    min={0} max={100} value={depositPct} empty={0}
                    onCommit={(n) => setDepositPct(Math.min(100, Math.max(0, n ?? 0)))}
                    className="w-14 rounded-md border border-gray-300 px-1.5 py-1 text-right text-sm tabular-nums"
                  />
                  %
                </span>
                <span className="font-semibold tabular-nums">{fmt(pricingDepositCents(totals.total, depositPct))}</span>
              </div>
              <div className="!mt-3 grid grid-cols-2 gap-2 text-center">
                <Stat label="Total hours" value={totals.contractorHours.toFixed(2)} />
                <Stat label="Sales rate" value={`${fmt0(salesRateCents)}/hr`} />
              </div>
            </dl>
          </div>
          <div className="rounded-xl border border-gray-900 bg-gray-900 p-4 text-white">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Margin</h2>
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-gray-300">Staff only</span>
            </div>
            <dl className="mt-3 space-y-1.5 text-sm">
              <Row label={`Contractor (${totals.contractorHours.toFixed(1)} hr)`} value={"−" + fmt(totals.contractorOffer)} dark />
              <Row label="Materials cost" value={"−" + fmt(totals.materialsCost)} dark />
              {(totals.thirdPartyCost > 0 || totals.thirdPartyPrice > 0) && (
                <div className="flex justify-between border-t border-white/10 pt-1.5" title="3rd-party lines (carpentry, scaffolding etc.) sit outside the gross margin — we're invoiced by the supplier and paid by the customer for them.">
                  <span className="text-gray-400">3rd party cost <span className="text-[10px]">· outside margin</span></span>
                  <span className="text-gray-400">−{fmt(totals.thirdPartyCost)}</span>
                </div>
              )}
              <div className="flex items-baseline justify-between border-t border-white/15 pt-2">
                <span className="text-sm font-semibold">Margin</span>
                <span className={`text-lg font-bold ${totals.margin >= 0 ? "text-green-400" : "text-red-400"}`}>
                  {fmt(totals.margin)}<span className="ml-1 text-xs font-normal text-gray-400">{marginPct.toFixed(0)}%</span>
                </span>
              </div>
            </dl>
          </div>

          {/* Tools bar — Activity / Chat / Calculations / Follow-ups */}
          <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
            {[
              { key: "activity", icon: "📈", label: "Activity" },
              { key: "chat", icon: "💬", label: "Chat" },
              { key: "calc", icon: "🧮", label: "Calculations" },
              { key: "followups", icon: "🔔", label: "Follow-ups" },
            ].map((row) => (
              <div key={row.key} className="border-b border-gray-100 last:border-b-0">
                <button
                  onClick={() => openRightTab(row.key as typeof rightTab)}
                  className="flex w-full items-center justify-between px-3 py-2.5 text-sm font-medium hover:bg-gray-50"
                  data-testid={`tools-${row.key}`}
                >
                  <span className="flex items-center gap-2"><span aria-hidden>{row.icon}</span>{row.label}</span>
                  <span className="text-gray-400">{rightTab === row.key ? "▾" : "▸"}</span>
                </button>

                {rightTab === row.key && (
                  <div className="border-t border-gray-100 px-3 py-3 text-sm">
                    {/* Estimates tab session 6 (R16): the Activity reads the CRM log (EstimateActivity). */}
                    {row.key === "activity" && (
                      !quoteId ? <p className="text-xs text-gray-500">Save the estimate to start tracking activity.</p>
                      : <EstimateActivity estimateId={quoteId} />
                    )}

                    {row.key === "chat" && (
                      <div>
                        {!quoteId ? <p className="text-xs text-gray-500">Save and send the estimate to message the customer.</p> : (() => {
                          // The two-way thread plus any legacy one-way questions,
                          // in one timeline.
                          const thread = [
                            ...messages.map((m) => ({ side: m.direction, body: m.body, at: m.created_at, who: m.direction === "staff" ? (m.via === AUTO_VIA ? `${m.author_name || "Us"} · automatic` : (m.author_name || "You")) : "Customer" })),
                            ...questions.map((q) => ({ side: "customer" as const, body: q.message, at: q.created_at, who: "Customer" })),
                          ].sort((a, b) => a.at.localeCompare(b.at));
                          return (
                            <>
                              {thread.length === 0
                                ? <p className="text-xs text-gray-500">No messages yet. Say hello — the customer gets a text and an email that link straight back here.</p>
                                : (
                                  <div className="max-h-72 space-y-2 overflow-y-auto pr-0.5">
                                    {thread.map((m, i) => {
                                      const mine = m.side === "staff";
                                      return (
                                        <div key={i} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                                          <div className={`max-w-[85%] rounded-2xl px-3 py-1.5 ${mine ? "rounded-br-sm bg-emerald-600 text-white" : "rounded-bl-sm bg-gray-100 text-gray-800"}`}>
                                            <div className="whitespace-pre-wrap break-words text-[13px] leading-snug">{m.body}</div>
                                            <div className={`mt-0.5 text-[10px] ${mine ? "text-emerald-100" : "text-gray-400"}`}>{m.who} · {relTime(m.at)}</div>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              <div className="mt-2 flex items-end gap-1.5">
                                <textarea
                                  rows={2}
                                  value={chatDraft}
                                  onChange={(e) => setChatDraft(e.target.value)}
                                  onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); sendChatReply(); } }}
                                  placeholder="Message the customer…"
                                  className="flex-1 resize-none rounded-md border border-gray-300 px-2 py-1.5 text-[13px]"
                                />
                                <button
                                  onClick={sendChatReply}
                                  disabled={chatSending || chatDraft.trim() === ""}
                                  className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                                >
                                  {chatSending ? "…" : "Send"}
                                </button>
                              </div>
                              <p className="mt-1 text-[11px] text-gray-400">
                                {chatMsg || "They'll get a text + email linking back to this chat. ⌘/Ctrl+Enter to send."}
                              </p>
                            </>
                          );
                        })()}
                      </div>
                    )}

                    {row.key === "calc" && (
                      <div className="space-y-3">
                        <label className="block text-xs">
                          <span className="text-gray-500">Charge-out rate ($/hr) · blank uses the rate card</span>
                          <NumInput
                            min={0} value={hourlyRateOverride}
                            placeholder={String((chargeFor("Interior") / 100).toFixed(0))}
                            onCommit={(n) => setHourlyRateOverride(n)}
                            className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                          />
                        </label>
                        <div className="text-xs">
                          <label className="block">
                            <span className="text-gray-500">Contractor rate ($/hr) · what you pay the crew (margin only)</span>
                            <NumInput
                              min={0} value={contractorRateOverride} data-testid="contractor-rate"
                              placeholder={String((contractorHourlyCents / 100).toFixed(0))}
                              onCommit={(n) => setContractorRateOverride(n)}
                              className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                            />
                          </label>
                          <div className="mt-1 flex items-center justify-between text-[11px] text-gray-400">
                            <span>Contractor offer: {fmt(totals.contractorOffer)}</span>
                            {contractorRateOverride != null && (
                              <button onClick={() => setContractorRateOverride(null)} className="font-medium text-blue-600 hover:text-blue-800">↺ reset</button>
                            )}
                          </div>
                        </div>
                        <div className="text-xs">
                          <div className="flex items-center justify-between">
                            <span className="text-gray-500">Discount · shown on the estimate</span>
                            <div className="inline-flex overflow-hidden rounded-md border border-gray-300">
                              <button
                                onClick={() => setDiscountMode("pct")}
                                className={`px-2 py-0.5 text-[11px] font-medium ${discountMode === "pct" ? "bg-gray-900 text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}
                              >%</button>
                              <button
                                onClick={() => setDiscountMode("fixed")}
                                className={`px-2 py-0.5 text-[11px] font-medium ${discountMode === "fixed" ? "bg-gray-900 text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}
                              >$</button>
                            </div>
                          </div>
                          {discountMode === "pct" ? (
                            <NumInput
                              min={0} max={100} value={discountPct || null} placeholder="e.g. 10" empty={0}
                              onCommit={(n) => setDiscountPct(Math.min(100, Math.max(0, n ?? 0)))}
                              className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                            />
                          ) : (
                            <NumInput
                              min={0} value={discountFixedCents ? discountFixedCents / 100 : null} placeholder="e.g. 500" empty={0}
                              onCommit={(n) => setDiscountFixedCents(Math.max(0, Math.round((n ?? 0) * 100)))}
                              className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                            />
                          )}
                        </div>
                        {totals.discountCents > 0 && (
                          <div className="flex justify-between rounded-md bg-emerald-50 px-2 py-1.5 text-xs text-emerald-700">
                            <span>Discount{discountMode === "pct" ? ` (${discountPct}%)` : ""}</span>
                            <span className="font-semibold tabular-nums">−{fmt(totals.discountCents)}</span>
                          </div>
                        )}
                        {hourlyRateOverride != null && (
                          <button onClick={() => setHourlyRateOverride(null)} className="text-[11px] font-medium text-blue-600 hover:text-blue-800">↺ reset hourly rate to rate card</button>
                        )}
                      </div>
                    )}

                    {row.key === "followups" && (
                      <p className="text-xs text-gray-500">Automated follow-ups are coming soon — reminders sent to the customer while an estimate is awaiting a decision. This is where you&apos;ll set them up.</p>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </aside>
      </div>
      )}

      {sendDialogOpen && (
        <SendDialog
          contact={contact}
          company={company}
          messaging={messaging}
          estimateTitle={title}
          totalCents={totals.total}
          isResend={estStatus !== "draft"}
          sending={sendingNow || saving}
          reviewItems={review.items}
          reviewTotalCents={review.totalImpactCents}
          reviewGateCents={REVIEW_GATE_CENTS}
          onSend={sendToCustomer}
          onClose={() => setSendDialogOpen(false)}
        />
      )}

      {shareUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setShareUrl(null)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-semibold">Sent — customer link</h2>
            <p className="mt-1 text-xs text-gray-500">Text or email this to the customer. Any edits you save later show on the same link.</p>
            {deliveryOutcome && (
              <div className="mt-3 space-y-1">
                {(["email", "sms"] as const).map((ch) => {
                  const o = deliveryOutcome[ch];
                  if (!o) return null;
                  const label = ch === "email" ? "Email" : "Text message";
                  return (
                    <p key={ch} className={`text-sm ${o.status === "sent" ? "text-emerald-700" : "text-amber-700"}`}>
                      {o.status === "sent" && `✓ ${label} sent`}
                      {o.status === "not_configured" && `${label} not sent — ${ch === "email" ? "email" : "SMS"} isn't set up yet (needs the ${ch === "email" ? "Resend" : "Twilio"} keys).`}
                      {o.status === "suppressed" && `${label} not sent — ${o.message ?? "the customer switched this off in their account"}.`}
                      {o.status === "error" && `${label} failed — ${o.message ?? "unknown error"}`}
                    </p>
                  );
                })}
              </div>
            )}
            <div className="mt-4 flex items-center gap-2">
              <input readOnly value={shareUrl} className="flex-1 rounded-md border border-gray-300 px-3 py-2 text-sm" onFocus={(e) => e.target.select()} />
              <button onClick={() => navigator.clipboard?.writeText(shareUrl)} className="rounded-md bg-gray-900 px-3 py-2 text-sm font-medium text-white hover:bg-gray-700">Copy</button>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <a href={shareUrl} target="_blank" rel="noreferrer" className="rounded-md border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50">Open</a>
              <button onClick={() => setShareUrl(null)} className="rounded-md bg-gray-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-gray-700">Done</button>
            </div>
          </div>
        </div>
      )}

      {areaPickerOpen && (
        <AreaPicker
          areaNames={areaNames}
          onPick={(preset) => {
            // Tom, 30 Sep: a picked or typed room opens straight away — the
            // picker closes and the new area is the folder on screen.
            const area = newArea(preset);
            setBlocks((bs) => [...bs, area]);
            setAreaPickerOpen(false);
            goView({ type: "area", id: area.id });
          }}
          onClose={() => setAreaPickerOpen(false)}
        />
      )}

      {surfacePicker && (() => {
        const area = blocks.find((b) => b.id === surfacePicker.areaId && b.kind === "area") as Area | undefined;
        if (!area) return null;
        return (
          <SurfacePicker
            subGroups={subGroups[area.type]}
            onPick={(code) => {
              if (surfacePicker.sid == null) {
                /**
                 * ⚑ Tom, 10 Sep: "just add the substrate which is clicked
                 * straight to the list."
                 *
                 * It used to ADD the surface and then open its folder to
                 * adjust — so picking Colonial windows put you inside a
                 * colonial-window editor you had not asked for, and on an iPad
                 * that folder's first field took focus and threw the keyboard
                 * up over the screen. Two complaints, one cause.
                 *
                 * The folder is still one tap away on the row itself, which is
                 * where you go when you actually want to change something.
                 */
                addSurfaceWithCode(surfacePicker.areaId, code);
              } else {
                selectSubstrate(surfacePicker.areaId, surfacePicker.sid, code);
              }
              setSurfacePicker(null);
            }}
            onClose={() => setSurfacePicker(null)}
          />
        );
      })()}

      {declineModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setDeclineModal(false)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-semibold">Mark this estimate declined</h2>
            <p className="mt-1 text-sm text-gray-500">Why did they decide not to go ahead? This helps us learn what to change.</p>
            <textarea
              className="mt-3 w-full rounded-md border border-gray-300 p-2 text-sm"
              rows={3}
              placeholder="e.g. Went with a cheaper quote · timing didn't suit · scope changed"
              value={declineReason}
              onChange={(e) => setDeclineReason(e.target.value)}
              autoFocus
            />
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setDeclineModal(false)} className="rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-600 hover:border-gray-500">Cancel</button>
              <button
                onClick={() => changeStatus("declined", declineReason.trim() || undefined)}
                disabled={statusBusy}
                className="rounded-md bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {statusBusy ? "Saving…" : "Mark declined"}
              </button>
            </div>
          </div>
        </div>
      )}

      {templateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setTemplateModal(false)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-semibold">Save as template</h2>
            <p className="mt-1 text-xs text-gray-500">Saves the areas, surfaces, line items and job settings so you can start a future estimate from this.</p>
            <input
              autoFocus
              className="mt-4 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              placeholder="Template name (e.g. Standard 3-bed interior)"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && templateName.trim()) saveTemplate(templateName); }}
            />
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setTemplateModal(false)} className="rounded-md border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50">Cancel</button>
              <button onClick={() => saveTemplate(templateName)} disabled={!templateName.trim() || saving} className="rounded-md bg-gray-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-gray-700 disabled:opacity-50">
                {saving ? "Saving…" : "Save template"}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

/**
 * Focus a search box on a MOUSE, never on a touch screen.
 *
 * ⚑ Tom, 10 Sep: "every time I click on a substrate to add, it comes up with
 * the keyboard on my iPad — I just want it to add the substrate." `autoFocus`
 * on a picker's search field is a real convenience with a keyboard already in
 * front of you: open it, start typing. On an iPad it throws a keyboard over
 * half the screen for a list you were going to TAP.
 *
 * `pointer: fine` is the honest test — it asks what the person is pointing
 * with, not how wide their screen is, so a laptop in a narrow window still
 * gets the focus and a big tablet does not.
 */
function useFocusIfMouse<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia?.("(pointer: fine)").matches) ref.current?.focus();
  }, []);
  return ref;
}

// ---------------- Add-area picker ----------------
function AreaPicker({
  areaNames, onPick, onClose,
}: {
  areaNames: AreaNameRef[];
  onPick: (preset?: { name: string; type: "Interior" | "Exterior" }) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const groups: { label: "Interior" | "Exterior"; names: string[] }[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pick = (t: "interior" | "exterior") =>
      areaNames.filter((a) => a.type === t && (!q || a.area.toLowerCase().includes(q))).map((a) => a.area);
    return [
      { label: "Interior", names: pick("interior") },
      { label: "Exterior", names: pick("exterior") },
    ];
  }, [areaNames, query]);

  const areaSearchRef = useFocusIfMouse<HTMLInputElement>();
  const add = (name: string, type: "Interior" | "Exterior") => onPick({ name, type });
  // Tom, 30 Sep: a typed name IS a room. Enter (or the button) adds it under
  // that name and opens it; an exact match on a standard area uses that one.
  const typed = query.trim();
  const exact = typed ? areaNames.find((a) => a.area.toLowerCase() === typed.toLowerCase()) : undefined;
  const addTyped = () => {
    if (!typed) return;
    if (exact) add(exact.area, exact.type === "exterior" ? "Exterior" : "Interior");
    else add(typed, "Interior");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8" onClick={onClose}>
      <div
        className="mt-4 w-full max-w-2xl rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold">Add an area</h2>
            <p className="text-xs text-gray-500">Pick a standard area, or type a name and press Enter. The room opens straight away.</p>
          </div>
          <button onClick={onClose} className="rounded-md px-2 py-1 text-2xl leading-none text-gray-400 hover:text-gray-700" aria-label="Close">×</button>
        </div>

        <div className="px-5 pt-4">
          <input
            ref={areaSearchRef}
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            placeholder="Type a room name, or search…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTyped(); } }}
            data-testid="area-picker-input"
          />
          {typed && (
            <button
              type="button"
              onClick={addTyped}
              className="mt-2 w-full rounded-md bg-gray-900 px-3 py-2 text-left text-sm font-medium text-white hover:bg-gray-700"
              data-testid="area-picker-add-typed"
            >
              + Add &ldquo;{exact ? exact.area : typed}&rdquo; and open it
            </button>
          )}
        </div>

        <div className="max-h-[55vh] space-y-5 overflow-y-auto px-5 py-4">
          {groups.map((g) =>
            g.names.length === 0 ? null : (
              <div key={g.label}>
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400">{g.label}</div>
                <div className="flex flex-wrap gap-2">
                  {g.names.map((name) => (
                    <button
                      key={name}
                      onClick={() => add(name, g.label)}
                      className="rounded-full border border-gray-300 px-3 py-1.5 text-sm hover:border-gray-900 hover:bg-gray-900 hover:text-white"
                      data-testid={`area-picker-${name}`}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </div>
            ),
          )}
          {groups.every((g) => g.names.length === 0) && (
            <p className="text-sm text-gray-500">No standard area is called “{query}” — press Enter to add it under that name.</p>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-gray-200 px-5 py-4">
          <button
            onClick={() => add("New area", "Interior")}
            className="rounded-md border border-gray-300 px-3 py-2 text-sm font-medium hover:bg-gray-50"
          >
            + Blank area
          </button>
          <button onClick={onClose} className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium hover:bg-gray-50">
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- Surface (substrate) folder picker ----------------
// Two levels of folders: pick a category (Walls, Ceilings, Doors…), then a
// substrate inside it. Built for fast on-site quoting instead of a long dropdown.
function SurfacePicker({
  subGroups, onPick, onClose,
}: {
  subGroups: Record<string, PickerItem[]>;
  onPick: (code: string) => void;
  onClose: () => void;
}) {
  const [folder, setFolder] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const surfaceSearchRef = useFocusIfMouse<HTMLInputElement>();
  // Tom, 3 Dec: Walls is the top-left tile; the rest stay alphabetical.
  const folders = useMemo(() => Object.keys(subGroups).sort((a, b) => {
    const wa = /^walls?$/i.test(a.trim()) ? 0 : 1, wb = /^walls?$/i.test(b.trim()) ? 0 : 1;
    return wa - wb || a.localeCompare(b);
  }), [subGroups]);
  const q = query.trim().toLowerCase();
  const searchHits = q
    ? Object.entries(subGroups).flatMap(([sub, items]) =>
        items.filter((r) => r.code.toLowerCase().includes(q)).map((r) => ({ sub, r })))
    : [];

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8" onClick={onClose}>
      <div className="mt-4 w-full max-w-2xl rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <div className="flex items-center gap-2">
            {folder && (
              <button onClick={() => setFolder(null)} className="rounded-md px-2 py-1 text-sm font-medium text-gray-500 hover:text-gray-900">← Folders</button>
            )}
            <div>
              <h2 className="text-lg font-semibold">{folder ?? "Choose a surface"}</h2>
              <p className="text-xs text-gray-500">{folder ? "Pick the substrate to add." : "Open a folder, or search."}</p>
            </div>
          </div>
          <button onClick={onClose} className="rounded-md px-2 py-1 text-2xl leading-none text-gray-400 hover:text-gray-700" aria-label="Close">×</button>
        </div>

        <div className="px-5 pt-4">
          <input
            ref={surfaceSearchRef}
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            placeholder="Search all surfaces…"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setFolder(null); }}
          />
        </div>

        <div className="max-h-[55vh] overflow-y-auto px-5 py-4">
          {q ? (
            searchHits.length ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {searchHits.map(({ sub, r }) => (
                  <button key={`${sub}:${r.code}`} onClick={() => onPick(r.code)}
                    className="flex items-center justify-between rounded-lg border border-gray-200 px-3 py-2 text-left text-sm hover:border-gray-900 hover:bg-gray-50">
                    <span><span className="font-medium">{r.code}</span> <span className="text-gray-400">· {sub}</span></span>
                    <span className="text-xs text-gray-400">{r.unit}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-sm text-gray-500">No surfaces match “{query}”.</p>
            )
          ) : folder ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {subGroups[folder].map((r) => (
                <button key={r.code} onClick={() => onPick(r.code)}
                  className="flex items-center justify-between rounded-lg border border-gray-200 px-3 py-2 text-left text-sm hover:border-gray-900 hover:bg-gray-50">
                  <span className="font-medium">{r.code}</span>
                  <span className="text-xs text-gray-400">{r.unit}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {folders.map((sub) => (
                <button key={sub} onClick={() => setFolder(sub)}
                  className="flex flex-col items-start gap-1 rounded-xl border border-gray-200 p-3 text-left hover:border-gray-900 hover:bg-gray-50">
                  <span className="text-2xl">📁</span>
                  <span className="text-sm font-medium leading-tight">{sub}</span>
                  <span className="text-[11px] text-gray-400">{subGroups[sub].length} surface{subGroups[sub].length === 1 ? "" : "s"}</span>
                </button>
              ))}
              {folders.length === 0 && <p className="text-sm text-gray-500">No surfaces available for this area type.</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------- Area folder screen ----------------
function AreaCard({
  area, calc, onDone, onPatch, onOpenSurface, onAddSurface, onRemoveSurface, onDuplicateSurface, onDuplicate, onRemove,
}: {
  area: Area;
  calc: (s: Surface) => SurfaceCalc;
  onDone: () => void;
  onPatch: (patch: Partial<Area>) => void;
  onOpenSurface: (sid: number) => void;
  onAddSurface: () => void;
  onRemoveSurface: (sid: number) => void;
  onDuplicateSurface: (sid: number) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  // per-area totals (matches PaintScout's Area Hours / Area Price + breakdown)
  // The TOTAL row is what is in the estimate; optional substrates (Tom, 16
  // Sep) are summed on their own line beneath it.
  const at = area.surfaces.reduce(
    (a, s) => {
      if (s.isOption) return a;
      const c = calc(s);
      return { hrs: a.hrs + c.paintingHr + c.prepHr, prep: a.prep + c.prepHr, paint: a.paint + c.paintingHr, mat: a.mat + c.matPriceCents, labour: a.labour + c.labourCents, price: a.price + c.totalCents };
    },
    { hrs: 0, prep: 0, paint: 0, mat: 0, labour: 0, price: 0 },
  );
  const optionalSurfaces = area.surfaces.filter((s) => s.isOption);
  const atOpt = optionalSurfaces.reduce(
    (a, s) => {
      const c = calc(s);
      return { hrs: a.hrs + c.paintingHr + c.prepHr, prep: a.prep + c.prepHr, paint: a.paint + c.paintingHr, mat: a.mat + c.matPriceCents, labour: a.labour + c.labourCents, price: a.price + c.totalCents };
    },
    { hrs: 0, prep: 0, paint: 0, mat: 0, labour: 0, price: 0 },
  );
  const setSurfaceOption = (sid: number, v: boolean) =>
    onPatch({ surfaces: area.surfaces.map((x) => (x.id === sid ? { ...x, isOption: v } : x)) });
  const nc = "px-2 py-2 text-right tabular-nums";
  const money = (cents: number) => (cents / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4">
      {/* back bar */}
      <div className="mb-3 flex items-center justify-between">
        <button onClick={onDone} className="flex items-center gap-1 text-sm font-medium text-gray-600 hover:text-gray-900">← All areas</button>
        <div className="flex items-center gap-2">
          <button onClick={onDuplicate} className="px-1 text-lg text-gray-400 hover:text-gray-700" title="Duplicate area" aria-label="Duplicate area">⧉</button>
          <button onClick={onRemove} className="px-1 text-gray-400 hover:text-red-600" aria-label="Remove area">×</button>
          <button onClick={onDone} className="rounded-md bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-700">Done</button>
        </div>
      </div>

      {/* header: title + area price/hours + type + option */}
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <input
            className="w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm font-medium"
            value={area.name}
            placeholder="Area name (e.g. Right Side upper)"
            onChange={(e) => onPatch({ name: e.target.value })}
          />
          <div className="mt-1 truncate text-xs text-gray-500">
            {area.surfaces.filter((s) => s.code).map((s) => s.clientLabel || s.code).join(", ") || "No surfaces yet"}
          </div>
        </div>
        <div className="rounded-lg bg-gray-50 px-3 py-1.5 text-right">
          <div className="text-[10px] uppercase tracking-wide text-gray-400">Area price</div>
          <div className="text-sm font-semibold tabular-nums" data-testid="area-price">{fmt(at.price)}</div>
          <div className="text-[11px] tabular-nums text-gray-400">{at.hrs.toFixed(2)} hr</div>
          {optionalSurfaces.length > 0 && (
            <div className="text-[11px] tabular-nums text-gray-400" data-testid="area-optional-price">+ {fmt(atOpt.price)} optional</div>
          )}
        </div>
        <select
          className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
          value={area.type}
          onChange={(e) => {
            const t = e.target.value as Area["type"];
            onPatch({ type: t, areaType: t === "Exterior" ? "surface" : "room", surfaces: area.surfaces.map((s) => ({ ...s, code: "" })) });
          }}
        >
          <option>Interior</option><option>Exterior</option>
        </select>
        <label className="flex items-center gap-1 whitespace-nowrap text-xs text-gray-500" title="Show as an optional add-on, outside the total">
          <input type="checkbox" checked={area.isOption} onChange={(e) => onPatch({ isOption: e.target.checked })} /> Option
        </label>
      </div>

      {/* dimensions */}
      <div className="mt-2 flex flex-wrap items-end gap-2 rounded-lg bg-gray-50 p-2">
        <F label="Measure as">
          <select
            className="rounded-md border border-gray-300 px-1 py-1.5 text-sm"
            value={area.areaType}
            onChange={(e) => onPatch({ areaType: e.target.value as AreaType })}
          >
            <option value="room">Room (4 walls)</option>
            <option value="surface">Surface (single plane)</option>
          </select>
        </F>
        <F label="Length m">
          <NumInput min={0} step={0.1} className="w-20 rounded-md border border-gray-300 px-2 py-1.5 text-sm"
            value={area.L || null} empty={0} onCommit={(n) => onPatch({ L: n ?? 0 })} />
        </F>
        {area.areaType === "room" && (
          <F label="Width m">
            <NumInput min={0} step={0.1} className="w-20 rounded-md border border-gray-300 px-2 py-1.5 text-sm"
              value={area.W || null} empty={0} onCommit={(n) => onPatch({ W: n ?? 0 })} />
          </F>
        )}
        <F label="Height m">
          <NumInput min={0} step={0.1} className="w-20 rounded-md border border-gray-300 px-2 py-1.5 text-sm"
            value={area.H || null} empty={0} onCommit={(n) => onPatch({ H: n ?? 0 })} />
        </F>
        <span className="pb-1.5 text-[11px] text-gray-400">
          {area.areaType === "room" ? "walls = perimeter × height · ceilings = L × W" : "plane = length × height"}
        </span>
      </div>

      {/* Estimate table */}
      <div className="mt-4">
        <div className="mb-1 text-[10px] uppercase tracking-wide text-gray-400">Estimate</div>
        <div className="overflow-x-auto rounded-lg border border-gray-200">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="bg-blue-600 text-left text-xs font-semibold text-white">
                <th className="px-2 py-2">Description</th>
                <th className="px-2 py-2 text-right">Qty</th>
                <th className="px-2 py-2 text-right">Prep (hr)</th>
                <th className="px-2 py-2 text-right">Painting (hr)</th>
                <th className="px-2 py-2 text-right">Total (hr)</th>
                <th className="px-2 py-2 text-right">Materials ($)</th>
                <th className="px-2 py-2 text-right">Labor ($)</th>
                <th className="px-2 py-2 text-right">Total ($)</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {area.surfaces.map((s) => {
                const c = calc(s);
                return (
                  <tr key={s.id} onClick={() => onOpenSurface(s.id)} className={`cursor-pointer border-t border-gray-200 hover:bg-blue-50/40 ${s.isOption ? "bg-gray-50/70 text-gray-500" : ""}`} title="Open surface" data-testid={`surface-row-${s.id}`} data-option={s.isOption ? "true" : "false"}>
                    <td className="px-2 py-2">
                      <span className="flex items-center gap-2 text-left">
                        {/* Tom, 16 Sep: the option tick, next to every substrate. Ticked =
                            this substrate is an optional item the customer can add. */}
                        <label
                          onClick={(e) => e.stopPropagation()}
                          className="flex shrink-0 flex-col items-center text-[9px] font-medium uppercase text-gray-500"
                          title={s.code ? "Tick to offer this substrate as an option — outside the total until the customer adds it" : "Choose a substrate first"}
                        >
                          <input
                            type="checkbox"
                            checked={s.isOption === true}
                            disabled={!s.code}
                            onChange={(e) => setSurfaceOption(s.id, e.target.checked)}
                            aria-label={`Offer ${s.clientLabel || s.code || "this surface"} as an option`}
                            data-testid={`surface-option-toggle-${s.id}`}
                          />
                          Option
                        </label>
                        <span className="text-gray-400">📁</span>
                        <span>
                          <span className="font-medium">{s.clientLabel || s.code || "New surface"}</span>
                          {s.isOption && (
                            <span className="ml-1.5 rounded bg-gray-200 px-1 py-0.5 text-[9px] font-medium uppercase text-gray-600" title="Offered as an option — outside the total until the customer adds it">Optional</span>
                          )}
                          {s.productName != null && (
                            <span className="ml-1.5 rounded bg-amber-100 px-1 py-0.5 text-[9px] font-medium text-amber-700" title={`Custom product: ${s.productName}`}>custom</span>
                          )}
                          <span className="block text-[11px] text-gray-400">
                            {s.code
                              ? c.isItem
                                ? `${s.internalLabel || s.code}${s.count > 1 ? ` · ${s.count}` : ""}`
                                : `${c.qty.toFixed(0)} ${unitLabel(c.item)}`
                              : "choose a substrate"}
                          </span>
                          {/* Tom, 17 Sep: a walls row measured as the room (L × W × H) or as
                              ONE wall (W × H) — a feature wall or a wall needing extra coats,
                              priced on its own. Only on walls, only in a room-measured area. */}
                          {s.code && !c.isItem && /wall/i.test(s.code) && area.areaType === "room" && (
                            <span className="mt-1 flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()} data-testid={`wall-measure-${s.id}`}>
                              <span className="inline-flex overflow-hidden rounded border border-gray-300 text-[10px] font-semibold">
                                <button
                                  type="button"
                                  className={`px-1.5 py-0.5 ${s.measureMode !== "wall" ? "bg-gray-900 text-white" : "text-gray-500 hover:bg-gray-100"}`}
                                  title="Measure as the room: perimeter × height"
                                  data-testid={`wall-measure-room-${s.id}`}
                                  onClick={() => onPatch({ surfaces: area.surfaces.map((x) => (x.id === s.id ? { ...x, measureMode: null, measureL: null, measureH: null } : x)) })}
                                >Room L×W×H</button>
                                <button
                                  type="button"
                                  className={`px-1.5 py-0.5 ${s.measureMode === "wall" ? "bg-gray-900 text-white" : "text-gray-500 hover:bg-gray-100"}`}
                                  title="Measure as one wall: width × height — a feature wall, or a wall with extra coats"
                                  data-testid={`wall-measure-wall-${s.id}`}
                                  onClick={() => onPatch({ surfaces: area.surfaces.map((x) => (x.id === s.id ? { ...x, measureMode: "wall", measureH: x.measureH ?? (area.H || null) } : x)) })}
                                >Single wall W×H</button>
                              </span>
                              {s.measureMode === "wall" && (
                                <>
                                  <label className="flex items-center gap-1 text-[11px] text-gray-500">W
                                    <NumInput min={0} step={0.1} className="w-14 rounded-md border border-gray-300 px-1 py-0.5 text-right text-[12px] tabular-nums"
                                      value={s.measureL} placeholder="m" aria-label="Wall width (m)" data-testid={`wall-width-${s.id}`}
                                      onCommit={(n) => onPatch({ surfaces: area.surfaces.map((x) => (x.id === s.id ? { ...x, measureL: n } : x)) })} />
                                  </label>
                                  <label className="flex items-center gap-1 text-[11px] text-gray-500">H
                                    <NumInput min={0} step={0.1} className="w-14 rounded-md border border-gray-300 px-1 py-0.5 text-right text-[12px] tabular-nums"
                                      value={s.measureH} placeholder="m" aria-label="Wall height (m)" data-testid={`wall-height-${s.id}`}
                                      onCommit={(n) => onPatch({ surfaces: area.surfaces.map((x) => (x.id === s.id ? { ...x, measureH: n } : x)) })} />
                                  </label>
                                  <label className="flex items-center gap-1 text-[11px] text-gray-500">Coats
                                    <select className="rounded-md border border-gray-300 px-1 py-0.5 text-[12px]" value={s.coats} aria-label="Coats on this wall" data-testid={`wall-coats-${s.id}`}
                                      onChange={(e) => onPatch({ surfaces: area.surfaces.map((x) => (x.id === s.id ? { ...x, coats: Number(e.target.value) } : x)) })}>
                                      {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
                                    </select>
                                  </label>
                                </>
                              )}
                            </span>
                          )}
                        </span>
                      </span>
                    </td>
                    <td className={nc}>{c.isItem ? s.count : c.qty ? c.qty.toFixed(0) : ""}</td>
                    <td className={nc}>{c.prepHr ? c.prepHr.toFixed(2) : ""}</td>
                    <td className={nc}>{c.paintingHr ? c.paintingHr.toFixed(2) : ""}</td>
                    <td className={nc}>{s.code ? (c.prepHr + c.paintingHr).toFixed(2) : ""}</td>
                    <td className={nc}>{money(c.matPriceCents)}</td>
                    <td className={nc}>{money(c.labourCents)}</td>
                    <td className={`${nc} font-semibold`}>{money(c.totalCents)}</td>
                    <td className="whitespace-nowrap px-1 py-2 text-right">
                      {/* A6: compact S/M/L on window rows — a rate multiplier. */}
                      {/window/i.test(c.item?.sub_category ?? "") && (
                        <span className="mr-1 inline-flex overflow-hidden rounded border border-gray-300 align-middle">
                          {(["small", "medium", "large"] as const).map((sz) => (
                            <button
                              key={sz}
                              onClick={(e) => {
                                e.stopPropagation();
                                onPatch({ surfaces: area.surfaces.map((x) => (x.id === s.id ? { ...x, size: sz === "medium" ? null : sz } : x)) });
                              }}
                              className={`px-1.5 py-0.5 text-[10px] font-semibold ${
                                (s.size ?? "medium") === sz ? "bg-gray-900 text-white" : "text-gray-500 hover:bg-gray-100"
                              }`}
                              title={sz === "small" ? "Small window · ×0.8" : sz === "large" ? "Large window · ×1.2" : "Medium window · standard rate"}
                            >
                              {sz[0].toUpperCase()}
                            </button>
                          ))}
                        </span>
                      )}
                      {s.hidden && <span className="mr-1 rounded bg-amber-100 px-1 py-0.5 text-[9px] font-medium text-amber-700">Hidden</span>}
                      <button onClick={(e) => { e.stopPropagation(); onDuplicateSurface(s.id); }} className="px-1 text-gray-400 hover:text-gray-700" title="Duplicate surface">⧉</button>
                      <button onClick={(e) => { e.stopPropagation(); onRemoveSurface(s.id); }} className="px-1 text-gray-400 hover:text-red-600" title="Remove surface">×</button>
                    </td>
                  </tr>
                );
              })}
              <tr className="border-t border-dashed border-gray-300">
                <td colSpan={9} className="px-2 py-2 text-center">
                  <button onClick={onAddSurface} className="text-sm font-semibold text-blue-600 hover:text-blue-800">+ Add Surface</button>
                </td>
              </tr>
              <tr className="border-t-2 border-gray-300 font-semibold">
                <td className="px-2 py-2">TOTAL</td>
                <td className={nc} />
                <td className={nc}>{at.prep.toFixed(2)}</td>
                <td className={nc}>{at.paint.toFixed(2)}</td>
                <td className={nc}>{at.hrs.toFixed(2)}</td>
                <td className={nc}>{money(at.mat)}</td>
                <td className={nc}>{money(at.labour)}</td>
                <td className={nc}>{money(at.price)}</td>
                <td />
              </tr>
              {optionalSurfaces.length > 0 && (
                <tr className="border-t border-gray-200 text-gray-500" data-testid="area-optional-row">
                  <td className="px-2 py-2">OPTIONAL <span className="font-normal">— not in the total unless the customer adds it</span></td>
                  <td className={nc} />
                  <td className={nc}>{atOpt.prep.toFixed(2)}</td>
                  <td className={nc}>{atOpt.paint.toFixed(2)}</td>
                  <td className={nc}>{atOpt.hrs.toFixed(2)}</td>
                  <td className={nc}>{money(atOpt.mat)}</td>
                  <td className={nc}>{money(atOpt.labour)}</td>
                  <td className={`${nc} font-semibold`}>{money(atOpt.price)}</td>
                  <td />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Description — sits below the estimate, above the photos */}
      <div className="mt-4">
        <div className="mb-1 text-[10px] uppercase tracking-wide text-gray-400">
          Description <span className="normal-case text-gray-400">· shown to the customer</span>
        </div>
        <RichTextEditor
          value={area.description ?? ""}
          onChange={(html) => onPatch({ description: html })}
          placeholder="Describe this area for the customer… (substrate labels are added automatically as you pick them)"
        />
      </div>

      {/* Room photos */}
      <div className="mt-3 border-t border-gray-200 pt-3">
        <div className="mb-1 text-[10px] uppercase tracking-wide text-gray-400">Room photos</div>
        <MediaUploader items={area.media ?? []} onChange={(m) => onPatch({ media: m })} />
      </div>
    </section>
  );
}

// The customer-facing card for an area or line: title + description + price.
// This is exactly what the customer sees; staff get edit controls below it,
// which vanish in customer view (and when the estimate is sent).
/** The pinned Preparation line: title + wording fixed, amount editable in build mode. */
/**
 * Tom, 18 Sep 2026: "add a separate attachment in the estimate to that
 * particular job with a SWMS sheet". One PDF per estimate, stored in the
 * presentations' public-read / staff-write bucket under swms/<estimate>/…,
 * remembered in builder_state.swms and published to the snapshot on save.
 * Validation is the shared upload rule (PDF, size cap); the bucket enforces
 * the same limits server-side.
 */
function SwmsAttachment({ value, onChange, estimateId, disabled }: {
  value: { path: string; name: string } | null;
  onChange: (v: { path: string; name: string } | null) => void;
  estimateId: string | null;
  disabled: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <div className="mt-3 text-xs" data-testid="swms-attachment">
      <span className="text-gray-500">SWMS for this job <span className="text-gray-400">· a PDF the customer can download beside our public liability</span></span>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {value ? (
          <>
            <a href={estimateDocUrl(value.path)} target="_blank" rel="noreferrer" className="rounded-md border border-gray-300 px-2 py-1 font-medium text-gray-800 hover:bg-gray-50" data-testid="swms-current">
              📄 {value.name}
            </a>
            {!disabled && (
              <button type="button" className="text-gray-500 underline hover:text-red-600" onClick={() => onChange(null)} data-testid="swms-remove">Remove</button>
            )}
          </>
        ) : (
          <span className="text-gray-400">None attached.</span>
        )}
        {!disabled && (
          <label className="inline-flex cursor-pointer items-center gap-2">
            <span className="rounded-md border border-gray-300 px-2 py-1 font-medium hover:bg-gray-50">{busy ? "Uploading…" : value ? "Replace PDF" : "Attach SWMS (PDF)"}</span>
            <input
              type="file"
              accept={acceptAttr("document")}
              className="hidden"
              data-testid="swms-file"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                const bad = checkUpload(f, "document");
                if (bad) { setErr(bad); return; }
                setBusy(true); setErr("");
                try {
                  const supabase = createClient();
                  const safe = f.name.replace(/[^a-zA-Z0-9._-]/g, "_");
                  const path = `swms/${estimateId ?? "draft"}/${Date.now()}-${safe}`;
                  const { error } = await supabase.storage.from(ESTIMATE_DOCS_BUCKET).upload(path, f, { upsert: true, contentType: f.type || "application/pdf" });
                  if (error) throw error;
                  onChange({ path, name: f.name });
                } catch (x) {
                  setErr(x instanceof Error ? x.message : "Upload failed");
                }
                setBusy(false);
              }}
            />
          </label>
        )}
        {err && <span className="text-red-600" data-testid="swms-error">{err}</span>}
      </div>
      {value && <span className="mt-1 block text-[11px] text-gray-500">Goes to the customer&rsquo;s copy with the next save.</span>}
    </div>
  );
}

function PreparationCard({ priceCents, defaultCents, overrideCents, hours, defaultHours, effectiveHours, hoursCents, customerView, onCommit, onCommitHours }: {
  /** The whole line as the customer sees it: the allowance PLUS the contractor time. */
  priceCents: number;
  defaultCents: number;
  overrideCents: number | null;
  /** Tom, 17 Sep: contractor time on the line (hours). Since 18 Nov 2026 null = the job-size scale, 0 = none. */
  hours: number | null;
  /** What the job-size scale gives this job (go-live brief §3). */
  defaultHours: number;
  /** The hours the engine priced — the estimator's, or the scale's. */
  effectiveHours: number;
  hoursCents: number;
  customerView: boolean;
  onCommit: (cents: number | null) => void;
  onCommitHours: (hours: number | null) => void;
}) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4" data-testid="preparation-line">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="font-medium">{PREPARATION_TITLE}</div>
          <div className="mt-1 text-sm text-gray-600">{PREPARATION_DESCRIPTION}</div>
        </div>
        {customerView ? (
          <div className="whitespace-nowrap text-right text-base font-semibold tabular-nums">{fmt(priceCents)}</div>
        ) : (
          <label className="flex shrink-0 items-center gap-1 text-base font-semibold tabular-nums">
            <span className="text-gray-400">$</span>
            <NumInput
              min={0} step={1}
              value={overrideCents == null ? null : Math.round(overrideCents) / 100}
              placeholder={(defaultCents / 100).toFixed(0)}
              onCommit={(n) => onCommit(n == null ? null : Math.round(n * 100))}
              className="w-24 rounded-md border border-gray-300 px-2 py-1 text-right text-base font-semibold tabular-nums"
              aria-label="Preparation amount (ex GST)"
              data-testid="preparation-amount"
            />
          </label>
        )}
      </div>
      {!customerView && (
        <div className="mt-2 flex items-center gap-2 text-xs text-gray-500">
          {overrideCents == null
            ? <span data-testid="preparation-default-note">From the job-size scale for this job ({fmt(defaultCents)} sundries). Type an amount to change it for this estimate only.</span>
            : <><span>Your figure — the job-size scale gives {fmt(defaultCents)}.</span><button type="button" onClick={() => onCommit(null)} className="underline hover:text-gray-800" data-testid="preparation-reset">Use default</button></>}
        </div>
      )}
      {!customerView && (
        /* Tom, 17 Sep: time for the contractor — goes on the work order as its
           own Preparation area, into the offer's hours and the pay. */
        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-gray-100 pt-3 text-sm">
          <label className="flex items-center gap-2">
            <span className="text-gray-600">Contractor time</span>
            <NumInput
              min={0} step={0.5}
              value={hours}
              placeholder={String(defaultHours)}
              onCommit={(n) => onCommitHours(n == null ? null : Math.max(0, n))}
              className="w-20 rounded-md border border-gray-300 px-2 py-1 text-right tabular-nums"
              aria-label="Preparation contractor time (hours)"
              data-testid="preparation-hours"
            />
            <span className="text-gray-500">hr</span>
            {hours != null && (
              <button type="button" onClick={() => onCommitHours(null)} className="text-xs underline hover:text-gray-800" data-testid="preparation-hours-reset">Back to the scale ({defaultHours} h)</button>
            )}
          </label>
          <span className="text-xs text-gray-500" data-testid="preparation-hours-hint">
            {hours == null
              ? <>{defaultHours} h from the job-size scale — {fmt(hoursCents)} on this line at the charge-out rate, and on the contractor&rsquo;s work order as a Preparation area. Type hours to change it for this estimate only.</>
              : effectiveHours > 0
                ? <>Your figure: {effectiveHours} h on the contractor&rsquo;s work order and {fmt(hoursCents)} on this line at the charge-out rate.</>
                : <>Your figure: no set-up time on this job.</>}
          </span>
        </div>
      )}
    </section>
  );
}

/** Go-live brief §3 (18 Nov 2026): the Cleaning line — the scale's hours at the cleaning rate (Settings → Site allowances), the estimator's own when typed. Staff view only; the customer's line is Session 5 (H1). */
function CleaningCard({ hours, defaultHours, effectiveHours, priceCents, rateCents, onCommitHours }: {
  hours: number | null;
  defaultHours: number;
  effectiveHours: number;
  priceCents: number;
  rateCents: number;
  onCommitHours: (hours: number | null) => void;
}) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4" data-testid="cleaning-line">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="font-medium">{CLEANING_TITLE}</div>
          <div className="mt-1 text-sm text-gray-600">End-of-job clean of the work areas, at the cleaning rate ({fmt(rateCents)}/h).</div>
        </div>
        <div className="whitespace-nowrap text-right text-base font-semibold tabular-nums" data-testid="cleaning-amount">{fmt(priceCents)}</div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-gray-100 pt-3 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-gray-600">Contractor time</span>
          <NumInput
            min={0} step={0.5}
            value={hours}
            placeholder={String(defaultHours)}
            onCommit={(n) => onCommitHours(n == null ? null : Math.max(0, n))}
            className="w-20 rounded-md border border-gray-300 px-2 py-1 text-right tabular-nums"
            aria-label="Cleaning contractor time (hours)"
            data-testid="cleaning-hours"
          />
          <span className="text-gray-500">hr</span>
          {hours != null && (
            <button type="button" onClick={() => onCommitHours(null)} className="text-xs underline hover:text-gray-800" data-testid="cleaning-hours-reset">Back to the scale ({defaultHours} h)</button>
          )}
        </label>
        <span className="text-xs text-gray-500" data-testid="cleaning-hours-hint">
          {hours == null
            ? <>{defaultHours} h from the job-size scale. It rides the contractor&rsquo;s work order as a Cleaning area and the offer&rsquo;s hours.</>
            : effectiveHours > 0 ? <>Your figure: {effectiveHours} h.</> : <>Your figure: no cleaning on this job.</>}
        </span>
      </div>
    </section>
  );
}

function BlockSummary({
  title, descriptionHtml, priceCents, isOption, customerView, onOpen, onToggleOption, onDuplicate, onRemove,
}: {
  title: string;
  descriptionHtml: string;
  priceCents: number;
  isOption: boolean;
  customerView: boolean;
  onOpen: () => void;
  onToggleOption: (v: boolean) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  const hasDesc = !!descriptionHtml && descriptionHtml.replace(/<[^>]*>/g, "").trim() !== "";
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-medium">{title}</span>
            {isOption && <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] uppercase text-gray-500">Optional</span>}
          </div>
          {hasDesc ? (
            <div className="rte mt-1 text-sm text-gray-600" dangerouslySetInnerHTML={{ __html: descriptionHtml }} />
          ) : (
            !customerView && <div className="mt-1 text-xs text-gray-400">No description yet — click Edit details to add surfaces.</div>
          )}
        </div>
        <div className="whitespace-nowrap text-right text-base font-semibold tabular-nums">{fmt(priceCents)}</div>
      </div>
      {!customerView && (
        <div className="mt-3 flex items-center gap-2 border-t border-gray-100 pt-2">
          <button onClick={onOpen} className="rounded-md bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-700">Edit details →</button>
          <label className="flex items-center gap-1 text-xs text-gray-500" title="Show as an optional add-on, outside the total">
            <input type="checkbox" checked={isOption} onChange={(e) => onToggleOption(e.target.checked)} /> Optional
          </label>
          <div className="ml-auto flex items-center gap-1">
            <button onClick={onDuplicate} className="px-1 text-lg text-gray-400 hover:text-gray-700" title="Duplicate" aria-label="Duplicate">⧉</button>
            <button onClick={onRemove} className="px-1 text-gray-400 hover:text-red-600" title="Remove" aria-label="Remove">×</button>
          </div>
        </div>
      )}
    </section>
  );
}

function SurfaceEditor({
  surface: s, item, calc, products, materialDefault, chargeFor, areaType, areaName, onChangeSelection, onPatch, onDone, onRemove,
}: {
  surface: Surface;
  item?: RateItem;
  calc: SurfaceCalc;
  products: Product[];
  materialDefault: string | null;
  chargeFor: (t: string) => number;
  areaType: "Interior" | "Exterior";
  areaName: string;
  onChangeSelection: () => void;
  onPatch: (patch: Partial<Surface>) => void;
  onDone: () => void;
  onRemove: () => void;
}) {
  const isItem = calc.isItem;
  const [paintSearch, setPaintSearch] = useState("");
  const surfacePaints = paintOptions(products, { chosen: s.productName ?? "", search: paintSearch });
  const inp = "w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm";
  const num = (v: number, on: (n: number | null) => void, ph?: string) => (
    <NumInput className={inp} placeholder={ph} value={Number.isFinite(v) ? v : null} onCommit={on} />
  );
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4">
      {/* back bar */}
      <div className="mb-3 flex items-center justify-between">
        <button onClick={onDone} className="flex items-center gap-1 text-sm font-medium text-gray-600 hover:text-gray-900">← {areaName}</button>
        <div className="flex items-center gap-2">
          <button onClick={onRemove} className="px-1 text-gray-400 hover:text-red-600" title="Remove surface" aria-label="Remove surface">×</button>
          <button onClick={onDone} className="rounded-md bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-700">Done</button>
        </div>
      </div>
      <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Edit Surface — {s.clientLabel || s.code || "new"}</div>

      {/* substrate + labels */}
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        <F label="Surface">
          <button onClick={onChangeSelection} className="flex w-full items-center justify-between rounded-md border border-gray-300 px-2 py-1.5 text-left text-sm hover:border-gray-900">
            <span className={s.code ? "font-medium" : "text-gray-400"}>{s.code || "Choose a surface"}</span>
            <span className="text-xs text-blue-600">Change ›</span>
          </button>
        </F>
        <F label="Internal Label">
          <input className={inp} value={s.internalLabel} placeholder={s.code || "Internal"} onChange={(e) => onPatch({ internalLabel: e.target.value })} />
        </F>
        <F label="Client Label">
          <input className={inp} value={s.clientLabel} placeholder={s.code || "Shown to customer"} onChange={(e) => onPatch({ clientLabel: e.target.value })} />
        </F>
      </div>

      {!item ? (
        <p className="mt-3 text-xs text-gray-500">Choose a surface to set rates and materials.</p>
      ) : (
        <>
          {/* Measurements — per-surface size override (interior & exterior). */}
          {!isItem && (
            <div className="mt-3 border-t border-gray-200 pt-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Measurements</div>
              <p className="mt-0.5 text-[11px] text-gray-400">
                Set this surface&apos;s size directly — e.g. one wall that is half render, half weatherboard. Leave blank to use the area size.
              </p>
              <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <F label="Length (m)">{num(s.measureL ?? NaN, (n) => onPatch({ measureL: n }), "auto")}</F>
                {item.unit !== "Lineal Metres" && (
                  <F label="Height / width (m)">{num(s.measureH ?? NaN, (n) => onPatch({ measureH: n }), "auto")}</F>
                )}
                <F label={`${item.unit === "Lineal Metres" ? "Length" : "Area"} (${unitLabel(item)})`}>
                  <div className="px-2 py-1.5 text-sm tabular-nums text-gray-600">{calc.qty.toFixed(2)} {unitLabel(item)}</div>
                </F>
              </div>
            </div>
          )}

          {/* Rate — pre-filled from the data set, all manually adjustable */}
          <div className="mt-3 border-t border-gray-200 pt-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Rate</div>
            <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <F label="Quantity">
                <NumInput className={inp} value={s.qtyOverride ?? Number(calc.qty.toFixed(isItem ? 0 : 1))}
                  onCommit={(n) => onPatch({ qtyOverride: n })} />
              </F>
              <F label={isItem ? "Rate (hrs/item)" : "Rate (units/hr)"}>
                <NumInput className={inp} value={s.rateOverride ?? Number(calc.rate.toFixed(3))}
                  onCommit={(n) => onPatch({ rateOverride: n })} />
              </F>
              <F label="Coats">
                <select className={inp} value={s.coats} onChange={(e) => onPatch({ coats: Number(e.target.value) })}>
                  {[1, 2, 3, 4].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </F>
              <F label="Prep (hr)">{num(s.prepHr, (n) => onPatch({ prepHr: n ?? 0 }))}</F>
              <F label={`Painting (hr)${s.paintingHrOverride == null ? " · auto" : ""}`}>
                <NumInput className={inp} value={s.paintingHrOverride ?? Number(calc.paintingHr.toFixed(2))}
                  onCommit={(n) => onPatch({ paintingHrOverride: n })} />
              </F>
              <F label={`Calculated Price ($)${s.priceOverride == null ? " · auto" : ""}`}>
                <NumInput className={inp} value={s.priceOverride ?? Number((calc.totalCents / 100).toFixed(2))}
                  onCommit={(n) => onPatch({ priceOverride: n })} />
              </F>
            </div>
            {isItem && (
              <div className="mt-2 flex items-end gap-4">
                <div className="max-w-[8rem]">
                  <F label="Count (items)">{num(s.count, (n) => onPatch({ count: n ?? 0 }))}</F>
                </div>
                {/* A6: window size — a multiplier on the window rate. */}
                {/window/i.test(item.sub_category ?? "") && (
                  <F label="Window size">
                    <div className="flex gap-1">
                      {(["small", "medium", "large"] as const).map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => onPatch({ size: sz === "medium" ? null : sz })}
                          className={`rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                            (s.size ?? "medium") === sz
                              ? "border-gray-900 bg-gray-900 text-white"
                              : "border-gray-300 text-gray-600 hover:border-gray-500"
                          }`}
                          title={sz === "small" ? "×0.8 on the window rate" : sz === "large" ? "×1.2 on the window rate" : "standard rate"}
                        >
                          {sz[0].toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </F>
                )}
              </div>
            )}
          </div>

          {/* Materials — estimated paint, editable */}
          <div className="mt-3 border-t border-gray-200 pt-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Product · Estimated paint</div>
            <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <F label={`Product${s.productName != null ? " · custom" : ""}`}>
                {/* Tom, 8 Oct: type to find — every paint in the catalogue, A-Z,
                    and the one already chosen never filtered away. */}
                <input
                  type="search"
                  className={`${inp} mb-1`}
                  placeholder="Search paints…"
                  aria-label="Search the paints for this surface"
                  value={paintSearch}
                  onChange={(e) => setPaintSearch(e.target.value)}
                  data-testid="surface-paint-search"
                />
                <select className={inp} value={s.productName ?? ""} onChange={(e) => onPatch({ productName: e.target.value || null })} data-testid="surface-paint-pick" aria-label="Product">
                  <option value="">— Default · {materialDefault || "none"} —</option>
                  {s.productName != null && !surfacePaints.some((p) => p.name === s.productName) && (
                    <option value={s.productName}>{s.productName} (not in catalogue)</option>
                  )}
                  {surfacePaints.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
                </select>
                {s.productName != null && (
                  <button onClick={() => onPatch({ productName: null })} className="mt-1 text-[11px] font-medium text-blue-600 hover:text-blue-800">
                    ↺ reset to default
                  </button>
                )}
              </F>
              <F label={`Colour${s.color ? " · override" : ""}`}>
                <ColourPicker value={s.color ? { name: s.color, hex: s.colorHex || "" } : null} onChange={(c) => onPatch({ color: c.name, colorHex: c.hex })} />
                {s.color && (
                  <button onClick={() => onPatch({ color: "", colorHex: "" })} className="mt-1 text-[11px] font-medium text-blue-600 hover:text-blue-800">↺ follow Materials colour</button>
                )}
              </F>
              <F label="Coverage (per L)">{num(s.coverageOverride ?? NaN, (n) => onPatch({ coverageOverride: n }), "auto")}</F>
              <F label="Volume (L)">
                <NumInput className={inp} value={s.volumeOverride ?? Number(calc.volume.toFixed(2))}
                  onCommit={(n) => onPatch({ volumeOverride: n })} />
              </F>
              <F label="Unit Price ($/L)">{num(s.unitPriceOverride ?? NaN, (n) => onPatch({ unitPriceOverride: n }), "auto")}</F>
              <F label="Total ($)"><div className="px-2 py-1.5 text-sm tabular-nums text-gray-600">{fmt(calc.matPriceCents)}</div></F>
            </div>
            <div className="mt-1 text-[11px] text-gray-400">Materials cost {fmt(calc.matCostCents)} · charged {fmt(calc.matPriceCents)}</div>
          </div>

          {/* Notes */}
          <div className="mt-3 border-t border-gray-200 pt-3">
            <div className="mb-1 text-[10px] uppercase tracking-wide text-gray-400">Crew note · work order only</div>
            <RichTextEditor value={s.crewNote ?? ""} onChange={(html) => onPatch({ crewNote: html })} placeholder="Notes for the crew…" />
          </div>

          {/* Advanced options */}
          <div className="mt-3 border-t border-gray-200 pt-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Advanced Options</div>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <Check checked={s.hidden} onChange={(v) => onPatch({ hidden: v })} label="Hide From Customer" hint="Still priced; shows on the work order" />
              <Check checked={s.isOption === true} onChange={(v) => onPatch({ isOption: v })} label="Offer As An Option" hint="Outside the total; the customer ticks it to add it" />
              <Check checked={s.hideQty} onChange={(v) => onPatch({ hideQty: v })} label="Hide Quantity From Customer" />
              <Check checked={s.showCoats} onChange={(v) => onPatch({ showCoats: v })} label="Show Coats" />
              <Check checked={s.showPrice} onChange={(v) => onPatch({ showPrice: v })} label="Show Price" />
              <Check checked={s.useCustomRate} onChange={(v) => onPatch({ useCustomRate: v })} label="Use Custom Hourly Rate" />
              {s.useCustomRate && (
                <F label="Custom rate ($/hr)">
                  <NumInput className={inp} value={s.customRate ?? Number((chargeFor(areaType) / 100).toFixed(2))}
                  onCommit={(n) => onPatch({ customRate: n })} />
                </F>
              )}
            </div>
          </div>

          {/* Photos */}
          <div className="mt-3 border-t border-gray-200 pt-3">
            <div className="mb-1 text-[10px] uppercase tracking-wide text-gray-400">Photos</div>
            <MediaUploader items={s.media ?? []} onChange={(m) => onPatch({ media: m })} />
          </div>
        </>
      )}
    </section>
  );
}

function Check({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex items-start gap-2 text-sm text-gray-700">
      <input type="checkbox" className="mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint && <span className="block text-[11px] text-gray-400">{hint}</span>}
      </span>
    </label>
  );
}

// ---------------- Line item folder screen ----------------
function LineCard({
  line: l, calc, products, lineItems, chargeFor, onDone, onPatch, onDuplicate, onRemove,
}: {
  line: LineBlock;
  calc: { priceCents: number; hours: number; costCents: number; materialsCostCents: number; materialsPriceCents: number };
  products: Product[];
  lineItems: LineItemRef[];
  chargeFor: (t: string) => number;
  onDone: () => void;
  onPatch: (patch: Partial<LineBlock>) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  const num = (v: number, on: (n: number) => void) => (
    <NumInput className="w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm" value={v || null} empty={0} onCommit={(n) => on(n ?? 0)} />
  );
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4">
      {/* back bar */}
      <div className="mb-3 flex items-center justify-between">
        <button onClick={onDone} className="flex items-center gap-1 text-sm font-medium text-gray-600 hover:text-gray-900">← All areas</button>
        <div className="flex items-center gap-2">
          <button onClick={onDuplicate} className="px-1 text-lg text-gray-400 hover:text-gray-700" title="Duplicate line item" aria-label="Duplicate line item">⧉</button>
          <button onClick={onRemove} className="px-1 text-gray-400 hover:text-red-600" aria-label="Remove line item">×</button>
          <button onClick={onDone} className="rounded-md bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-700">Done</button>
        </div>
      </div>

      {/* Tom, 5 Sep: the heading is typed straight in (a line item from
          scratch), and the template list is a shortcut that fills the
          heading, type and description — either way the heading stays
          editable afterwards. */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded bg-gray-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-gray-500">Line item</span>
        <input
          className="min-w-[200px] flex-1 rounded-md border border-gray-300 px-2 py-1.5 text-sm font-medium"
          value={l.name}
          onChange={(e) => onPatch({ name: e.target.value })}
          placeholder="Heading shown on the estimate"
          aria-label="Line item heading"
          data-testid="line-heading"
        />
        {l.hidden && <span className="whitespace-nowrap rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">Hidden</span>}
        <span className="whitespace-nowrap text-sm font-medium tabular-nums">{fmt(calc.priceCents)}</span>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <span className="text-xs text-gray-500">Start from a template</span>
        <select
          className="flex-1 rounded-md border border-gray-300 px-1 py-1.5 text-sm"
          aria-label="Line item template"
          value={lineItems.some((x) => x.name === l.name) ? l.name : ""}
          onChange={(e) => {
            const li = lineItems.find((x) => x.name === e.target.value);
            if (!li) return;
            const type = (li.type as LineBlock["type"]) ?? l.type;
            onPatch({
              name: li.name, type,
              mode: li?.pricing_method === "Custom" ? "custom" : "hourly",
              rate: chargeFor(type) / 100,
              // Attach the template's pre-written description (staff can then edit it).
              ...(li ? { description: li.description ?? "" } : {}),
            });
          }}
        >
          <option value="">— pick one —</option>
          {lineItems.map((li) => <option key={li.name} value={li.name}>{li.name} ({li.type})</option>)}
        </select>
      </div>

      <div className="mt-3">
        <div className="flex gap-4 text-sm">
          {(["hourly", "quantity", "custom"] as const).map((m) => (
            <label key={m} className="flex items-center gap-1.5">
              <input type="radio" checked={l.mode === m} onChange={() => onPatch({ mode: m })} />
              <span className="capitalize">{m === "hourly" ? "Hourly rate" : m}</span>
            </label>
          ))}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {l.mode === "hourly" && (
            <>
              <F label="Hours">{num(l.hours, (n) => onPatch({ hours: n }))}</F>
              <F label="$ / hr">{num(l.rate, (n) => onPatch({ rate: n }))}</F>
              <F label="Price"><div className="px-2 py-1.5 text-sm font-medium tabular-nums">{fmt(calc.priceCents)}</div></F>
            </>
          )}
          {l.mode === "quantity" && (
            <>
              <F label="Quantity">{num(l.qty, (n) => onPatch({ qty: n }))}</F>
              <F label="$ / unit">{num(l.unitPrice, (n) => onPatch({ unitPrice: n }))}</F>
              <F label="Price"><div className="px-2 py-1.5 text-sm font-medium tabular-nums">{fmt(calc.priceCents)}</div></F>
              <F label="Hrs (work order)">{num(l.woHours, (n) => onPatch({ woHours: n }))}</F>
              <F label="Cost">{num(l.cost, (n) => onPatch({ cost: n }))}</F>
            </>
          )}
          {l.mode === "custom" && (
            <>
              <F label="Price $">{num(l.custom, (n) => onPatch({ custom: n }))}</F>
              <F label="Hrs (work order)">{num(l.woHours, (n) => onPatch({ woHours: n }))}</F>
              <F label="Cost">{num(l.cost, (n) => onPatch({ cost: n }))}</F>
            </>
          )}
          <F label="Type">
            <select className="w-full rounded-md border border-gray-300 px-1 py-1.5 text-sm" value={l.type} onChange={(e) => onPatch({ type: e.target.value as LineBlock["type"] })}>
              <option>Interior</option><option>Exterior</option>
            </select>
          </F>
        </div>
      </div>

      <LineMaterials line={l} products={products} calc={calc} onPatch={onPatch} />

      <div className="mt-3">
        <div className="mb-1 text-[10px] uppercase tracking-wide text-gray-400">Description (shown on the estimate)</div>
        <RichTextEditor
          value={l.description ?? ""}
          onChange={(html) => onPatch({ description: html })}
          placeholder="Describe this line item for the customer…"
        />
      </div>

      <div className="mt-3 border-t border-gray-200 pt-3">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-1.5 text-gray-600">
            <input type="checkbox" checked={l.isOption} onChange={(e) => onPatch({ isOption: e.target.checked })} /> Option (add-on)
          </label>
          <label className="flex items-center gap-1.5 text-gray-600">
            <input type="checkbox" checked={l.hidden} onChange={(e) => onPatch({ hidden: e.target.checked })} /> Hidden from customer
          </label>
          <label className="flex items-center gap-1.5 text-gray-600" title="Carpentry, scaffolding etc. supplied by a 3rd party — tracked so we're invoiced and paid to balance the books. Shown separately in the Margin box and kept out of the gross margin.">
            <input type="checkbox" checked={l.subcontractorExpense} onChange={(e) => onPatch({ subcontractorExpense: e.target.checked })} /> 3rd party cost
          </label>
          <button type="button" onClick={() => onPatch({ detailsOpen: !l.detailsOpen })} className="font-medium text-gray-500 hover:text-gray-800">
            {l.detailsOpen ? "▾ Crew note & photos" : "▸ Crew note & photos"}
          </button>
        </div>
        {l.detailsOpen && (
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-0.5 text-xs">
              <span className="text-gray-400">Crew note (work order only)</span>
              <textarea rows={2} className="rounded-md border border-gray-300 px-2 py-1.5 text-sm" value={l.crewNote} onChange={(e) => onPatch({ crewNote: e.target.value })} />
            </label>
            <div className="sm:col-span-2">
              <div className="mb-1 text-[10px] uppercase tracking-wide text-gray-400">Photos</div>
              <MediaUploader items={l.media ?? []} onChange={(m) => onPatch({ media: m })} />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Tom, 29 Sep: "update all line items to allow to add materials to link to
 * that line item". Each row is a catalogue product with the litres it needs;
 * the line's price carries them at cost + the materials markup (lib/pricing
 * `priceLine`), the painter's sheet orders them under the line's heading and
 * the customer's paint cards list them with the note as the usage chip.
 */
function LineMaterials({ line: l, products, calc, onPatch }: {
  line: LineBlock;
  products: Product[];
  calc: { materialsCostCents: number; materialsPriceCents: number };
  onPatch: (patch: Partial<LineBlock>) => void;
}) {
  const rows = l.materials ?? [];
  const [search, setSearch] = useState("");
  const setRows = (next: LineMaterial[]) => onPatch({ materials: next });
  const patchRow = (id: number, patch: Partial<LineMaterial>) => setRows(rows.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  const add = () => setRows([...rows, { id: Date.now() + Math.floor(Math.random() * 1000), productName: "", litres: 0, unitPriceOverride: null, sheen: "", colourName: "", colourHex: "", note: "" }]);
  const opts = (chosen: string) => paintOptions(products, { chosen, search });
  return (
    <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 p-3" data-testid="line-materials">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[10px] uppercase tracking-wide text-gray-400">Materials for this line</div>
          <div className="text-[11px] text-gray-500">
            {rows.length === 0
              ? "None linked — the line prices as typed."
              : `Cost ${fmt(calc.materialsCostCents)} · charged ${fmt(calc.materialsPriceCents)} on top of the line`}
          </div>
        </div>
        <button type="button" onClick={add} className="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium hover:bg-gray-100" data-testid="line-material-add">+ Add material</button>
      </div>
      {rows.length > 0 && (
        <input
          className="mt-2 w-full rounded-md border border-gray-300 px-2 py-1 text-xs"
          placeholder="Filter the catalogue…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Filter products"
        />
      )}
      {rows.map((m, i) => {
        const product = products.find((p) => p.name === m.productName);
        const list = opts(m.productName);
        return (
          <div key={m.id} className="mt-2 rounded-md border border-gray-200 bg-white p-2" data-testid={`line-material-${i}`}>
            <div className="flex flex-wrap items-center gap-2">
              <select
                className="min-w-[12rem] flex-1 rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                value={m.productName}
                onChange={(e) => patchRow(m.id, { productName: e.target.value })}
                aria-label="Product"
                data-testid={`line-material-product-${i}`}
              >
                {m.productName === "" && <option value="">— choose a product —</option>}
                {m.productName !== "" && !list.some((p) => p.name === m.productName) && <option value={m.productName}>{m.productName} (not in catalogue)</option>}
                {list.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
              </select>
              <label className="flex items-center gap-1 text-xs text-gray-600">
                <NumInput className="w-20 rounded-md border border-gray-300 px-2 py-1.5 text-sm" value={m.litres || null} empty={0} onCommit={(n) => patchRow(m.id, { litres: n ?? 0 })} data-testid={`line-material-litres-${i}`} />
                L
              </label>
              <label className="flex items-center gap-1 text-xs text-gray-600" title="Price per litre — blank uses the catalogue price">
                $/L
                <NumInput className="w-20 rounded-md border border-gray-300 px-2 py-1.5 text-sm" value={m.unitPriceOverride} empty={null} onCommit={(n) => patchRow(m.id, { unitPriceOverride: n })} placeholder={product ? (product.price_per_litre / 100).toFixed(2) : ""} />
              </label>
              {m.productName && (
                <select
                  className="w-28 shrink-0 rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                  value={m.sheen}
                  onChange={(e) => patchRow(m.id, { sheen: e.target.value })}
                  aria-label="Sheen"
                >
                  <option value="">— sheen —</option>
                  {m.sheen && !SHEEN_LEVELS.includes(m.sheen) && <option value={m.sheen}>{m.sheen}</option>}
                  {SHEEN_LEVELS.map((sh) => <option key={sh} value={sh}>{sh}</option>)}
                </select>
              )}
              {m.productName && (
                <ColourPicker value={m.colourName ? { name: m.colourName, hex: m.colourHex } : null} onChange={(c) => patchRow(m.id, { colourName: c.name, colourHex: c.hex })} compact />
              )}
              <button type="button" onClick={() => setRows(rows.filter((x) => x.id !== m.id))} className="px-1 text-gray-400 hover:text-red-600" aria-label="Remove material">×</button>
            </div>
            <input
              className="mt-1.5 w-full rounded-md border border-gray-300 px-2 py-1 text-xs"
              placeholder="What it's for (shown to the customer as the usage, e.g. “Feature wall, entry”)"
              value={m.note}
              onChange={(e) => patchRow(m.id, { note: e.target.value })}
              aria-label="Usage note"
            />
          </div>
        );
      })}
    </div>
  );
}

function MediaUploader({ items, onChange }: { items: MediaItem[]; onChange: (m: MediaItem[]) => void }) {
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [err, setErr] = useState("");
  const list = items ?? [];

  async function onFiles(files: FileList | null) {
    if (!files || !files.length) return;
    const picked = Array.from(files);
    // Check the whole selection first: uploading half a batch and then failing
    // leaves the user guessing which photos made it.
    // A video is checked by the video rule (200 MB, MP4/MOV/WEBM) and goes up
    // as it is; a photo is shrunk below (Tom, 19 Oct 2026: customers' WhatsApp
    // clips belong on the estimate beside the photos).
    for (const f of picked) {
      const bad = checkUpload(f, mediaKindOf(f));
      if (bad) { setErr(`${f.name}: ${bad}`); return; }
    }
    setBusy({ done: 0, total: picked.length });
    setErr("");
    const supabase = createClient();
    try {
      // Tom, 10 Sep: "photo uploads are slow when adding them in the estimate."
      // Two things, neither of which changes what the customer sees: every
      // photo goes up at once instead of one after another, and each is
      // shrunk in the browser to what a screen can show (lib/uploads/downscale)
      // — a 5 MB phone photo becomes ~600 KB with no visible difference. A
      // photo the browser can't decode (HEIC on Chrome) goes up as it is.
      const added = await Promise.all(picked.map(async (f) => {
        const video = mediaKindOf(f) === "video";
        const blob = video ? null : await downscale(f, SCREEN_MAX_EDGE);
        const body: Blob = blob ?? f;
        // The extension is how every reader tells a video from a photo
        // (lib/media/video.ts), so a clip MUST carry a video one — from its
        // type first, its name second (a WhatsApp save can arrive typeless).
        const nameExt = (f.name.split(".").pop() || "").toLowerCase();
        const ext = blob ? "jpg" : video ? (videoExtensionForMime(f.type) ?? (nameExt || "mp4")) : (nameExt || "jpg");
        const path = `${crypto.randomUUID()}.${ext}`;
        const { error } = await supabase.storage.from("estimate-media").upload(path, body, {
          contentType: blob ? "image/jpeg" : f.type || undefined, cacheControl: "31536000",
        });
        if (error) throw error;
        setBusy((b) => (b ? { ...b, done: b.done + 1 } : b));
        const { data } = supabase.storage.from("estimate-media").getPublicUrl(path);
        return { path, url: data.publicUrl } as MediaItem;
      }));
      onChange([...list, ...added]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(null);
    }
  }
  async function remove(m: MediaItem) {
    const supabase = createClient();
    await supabase.storage.from("estimate-media").remove([m.path]);
    onChange(list.filter((x) => x.path !== m.path));
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {list.map((m) => (
          <div key={m.path} className="relative" data-testid="estimate-media-item" data-media={isVideoUrl(m.url) ? "video" : "image"}>
            {isVideoUrl(m.url) ? (
              // A player, so the estimator can check it is the right clip.
              <video src={m.url} controls playsInline preload="metadata" className="h-16 w-24 rounded border border-gray-200 bg-black object-cover" aria-label="Video" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={m.url} alt="" className="h-16 w-16 rounded border border-gray-200 object-cover" />
            )}
            <button
              onClick={() => remove(m)}
              className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full border border-gray-300 bg-white text-[10px] text-gray-500 hover:text-red-600"
              aria-label={isVideoUrl(m.url) ? "Remove video" : "Remove photo"}
            >
              ×
            </button>
          </div>
        ))}
        <label className="flex h-16 w-16 cursor-pointer items-center justify-center rounded border border-dashed border-gray-300 text-center text-[11px] text-gray-400 hover:bg-white">
          {busy ? (busy.total > 1 ? `${busy.done}/${busy.total}` : "…") : "+ Photo / video"}
          <input type="file" accept={`${acceptAttr("image")},${acceptAttr("video")}`} multiple className="hidden" disabled={!!busy} data-testid="estimate-media-input" onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />
        </label>
      </div>
      {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
    </div>
  );
}

function F({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-0.5">
      <span className="text-[10px] uppercase tracking-wide text-gray-400">{label}</span>
      {children}
    </label>
  );
}
function Row({ label, value, muted, dark }: { label: string; value: string; muted?: boolean; dark?: boolean }) {
  return (
    <div className={`flex justify-between ${muted ? "text-gray-400" : dark ? "text-gray-300" : ""}`}>
      <dt>{label}</dt><dd className="tabular-nums">{value}</dd>
    </div>
  );
}
function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-gray-50 p-2">
      <div className="text-[11px] text-gray-400">{label}</div>
      <div className="text-sm font-semibold tabular-nums">{value}</div>
    </div>
  );
}

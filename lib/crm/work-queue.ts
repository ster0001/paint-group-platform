import { AUTO_VIA } from "@/lib/estimates/autoChatRules";
import type { SupabaseClient } from "@supabase/supabase-js";
import { inSlices as sliceRead, type SliceError } from "@/lib/supabase/inSlices";
import { isQuiet } from "./states";
import { loadCrmThresholds, type CrmThresholds } from "./thresholds";
import { invoiceIsOverdue, invoiceBalanceCents, melbourneToday, type DeriveInvoice, type DerivePayment } from "@/lib/invoicing/derive";
import { loadPastEndJobs, pastEndDayLabel, type PastEndJob } from "@/lib/invoicing/pastEndJobs";
import { OPEN_STATUSES } from "@/lib/invoicing/stateMachine";
import { bucketPill, journeyLine, journeyWho, pageLabel, type WizardBucket } from "@/lib/wizard/journey";
import {
  DEFAULT_POLICY, policyFromSettings, remoteConfirmVerdict, settingValue,
  type WizardPolicySettings,
} from "@/lib/wizard/policy";
import { sortQueue } from "@/lib/wizard/confirmation";
import { DEFAULT_TURNAROUND_SETTING, isOverdue, turnaroundFromSettings, type TurnaroundSetting } from "@/lib/wizard/confirmation-actions";
import { CLOSE_HOUR, addBusinessHours, melbourneInstant, melbourneParts, nextBusinessMorning } from "@/lib/time/businessHours";
import { melbourneDatePlus, nextYearHolidaysMissing } from "@/lib/time/workingDays";
import { mergeBookingRules } from "@/lib/visits/schedule";
import { ZONE_WORDS } from "@/lib/visits/zoneWords";
import { loadEstimateStages, STAGE_DRAFT_COLUMNS, STAGE_ESTIMATE_COLUMNS, type StageDraftRow, type StageEstimateRow } from "./estimateStageLoad";
import { parseLeadSnapshot } from "@/lib/estimate/leadSnapshot";
import { chasingStopped } from "@/lib/estimate/officeMark";
import { leadRangeWords, streetOf } from "@/lib/automations/leadSequence";
import { customerCheckins, dayLabel, jobDays } from "@/lib/workorder/jobRhythm";
import { melbourneDayStartUtc } from "@/lib/workorder/console";
import { openHolds } from "@/lib/scheduling/holds";
import { qaCheckLabel } from "@/lib/workorder/qaSchedule";
import { PRE_START_WINDOW_DAYS } from "@/lib/workorder/stages";
import { realOnly } from "@/lib/demo/scope";
import { itemLocation, jobMoved, kindLabel as movementKindLabel, needsOrder as movementNeedsOrder } from "@/lib/movements/evaluate";
import { jobRef } from "@/lib/movements/sync";
import { movementsSettingsFrom, type MovementAssignee, type MovementKind, type MovementRow, type MovementStatus, type MovementsSettings, type PlaceKind } from "@/lib/movements/types";

/**
 * The work queue (shell brief §3) — the one answer to "what needs a human?".
 *
 * Derived, never stored. A work item is a fact about the world, computed:
 * Sarah's question is outstanding because no reply has been sent, not because
 * a task row exists. Reply to her and the item disappears — nothing to tick.
 * There is no work_items table, and a PR that adds one fails review.
 *
 * The durable rule this file enforces for every module, including ones not
 * designed yet: a module that needs to tell a person something emits a work
 * item here — one source function plus a registry entry. It does not build
 * its own list, badge, inbox or queue. Two implementations of "what needs
 * attention" is a single-source violation.
 *
 * Today, the tab badge and every filter chip all call `buildWorkQueue`. The
 * chips are filters over the same computed list, never separate queries.
 */

// ---- item shape (brief §3.2) ----------------------------------------------

export const WORK_ITEM_KINDS = [
  "message_unanswered",
  "message_unmatched",
  "followup_due",
  "snooze_expired",
  "callback_requested",
  "approval_pending",
  "invoice_action",
  /**
   * Tom, 3 Dec 2026: "any jobs that are past their end date are flagged in the
   * calendar to be checked and invoiced". The work order's end date has passed
   * and contract money is on no invoice, or only on a draft. The rule is
   * lib/invoicing/jobMoney.ts `pastEndToInvoice`; raising and sending the
   * invoice clears it.
   */
  "job_past_end_uninvoiced",
  "visit_rebook",
  /**
   * Estimates tab & funnel, session 2 (master plan C1, R5): a visit is done and no
   * estimate has gone to that customer since. Ours to send within 2 days of the
   * visit; sending one (any estimate for the customer, after the visit) clears it.
   */
  "estimate_after_visit",
  "variation_pending",
  "signoff_due",
  "broadcast_incomplete",
  "consent_missing",
  /** Assistant S6: a customer asked for a change on a SENT estimate. */
  "change_request",
  /** Assistant S7: a customer is waiting for a person in a live chat. */
  "handoff_requested",
  /** Visit booking addendum A §4.1: a Victorian suburb the zone list does not know. */
  "unmapped_suburb",
  /** Visit booking addendum A §4.4: a request (time / visit before the range / call) waiting for a reply. */
  "visit_request",
  /** Visit booking addendum A §4.4: it is November and next year's public holidays are not in Settings yet. */
  "holidays_next_year",
  /** S5 (R22): the customer declined the calendar invitation; the visit is cancelled and the slot reopened. */
  "visit_declined",
  /** S5 (R27): Tom moved the visit in Google Calendar; the platform did not follow — confirm the new time with the customer. */
  "visit_moved_in_google",
  /** S5 (4.6): Google Calendar writes keep failing for an estimator. */
  "gcal_sync_failed",
  /** S5 (4.6): a zone's estimator has no connected Google Calendar we can write to, so customers there cannot book. */
  "estimator_calendar_missing",
  /** Buckets brief §4: a wizard session that asked for a call or a visit (A). */
  "wizard_ready",
  /** Buckets brief §4: a wizard session that asked a question or for help (B). */
  "wizard_help",
  /** Standards Step 2 (⚑17): a painter has not confirmed the finish standards after the grace period. */
  "standards_unsigned",
  /** Call backs Step 3 (brief §8): the final walk-through flagged an area — is a call back required? */
  "walkthrough_flagged",
  /** Call backs: open with no return visit booked. */
  "callback_unbooked",
  /** Call backs: the return visit is today or tomorrow. */
  "callback_visit_soon",
  /** Call backs: the painter marked it fixed — confirm and close. */
  "callback_fixed",
  /** Buckets brief §4: priced, idle, nothing asked (C+). */
  "wizard_priced",
  /** CRM v2 P1: a sent estimate passed its valid_until — chase or close? Lapsed is not lost (decision 8.11). */
  "estimate_lapsed",
  /** CRM v2 P4: a "delayed until" date has passed — the note says what to do. */
  "delay_ended",
  /** Tom, 7 Sep: a customer attached condition photos — an estimator signs off the prep before the price is fixed. */
  "photo_review",
  /**
   * Estimator journey v2 §5 (⚑7, 9 Sep): a customer finished their estimate
   * and asked us to fix the price. THE point of the plan — a job quoted
   * without anybody driving to it. Before this the customer's "finalise my
   * price" wrote a prep pack and raised nothing anyone would ever see.
   */
  "desk_check",
  /** Lead L8 (17 Nov 2026): a lead tightened their range and booked nothing — the estimator calls; a phone-closable job closes on the call. */
  "lead_tightened_call",
  /** Session 1 (16 Sep): automatic job messages the office chose to approve first. */
  "message_approval",
  /** Airtable handover (16 Sep): a signed PaintScout job arrived through the Zap with its price but no per-area hours — type them from the PaintScout work order. */
  "hours_to_confirm",
  /**
   * Employed painters (S3, ruling 11): an employee flagged "can't make it"
   * on a scheduled day — or marked sick over one. The assignment stays as
   * it was; the office reassigns. Critical: a job with nobody on it.
   */
  "employee_reassign",
  /** S7 (brief §3.9): an assignment nobody has tapped Accept on, starting within a day — ring them. */
  "employee_unaccepted",
  /** S7: an employee asked for leave or an RDO — approve or decline before the day. */
  "leave_request",
  /**
   * Tom, 25 Sep 2026: ring the customer part-way through a job — half way on
   * a 3–6 day job, 35% and 70% on a longer one. High importance: a customer
   * mid-job with a question nobody asked for is how a review goes wrong.
   */
  "job_checkin",
  /** Tom, 25 Sep 2026: a 1–2 day job is done — ring and check they are happy. */
  "job_followup",
  /**
   * Tom, 1 Oct 2026: the office is HOLDING a painter's days (pink on the
   * board) while the client decides, and the days are now close. Book it or
   * release it — the hold is the reminder, this is the nudge.
   */
  "hold_pending",
  /**
   * Painter status Step 7 (brief §8): a painter dropped to Orange (ring them)
   * or Red (the owner is told too and must clear them before new offers); a
   * bonus review is due ("Tell Tom"); a qualifying job changed after a review
   * was raised (owner reviews); a Green painter's fast payment is on hold.
   */
  "painter_orange",
  "painter_red",
  "bonus_due",
  "bonus_changed",
  "payment_hold",
  /**
   * Tom, 8 Oct 2026: a quality check on its day — "the quality check being
   * the main check at the end of the job before the walk through". Recording
   * the check clears it. (Site check-ins are site_visit_due, 9 Oct.)
   */
  "qa_check_due",
  /** Tom, 8 Oct 2026: a dated quality check whose final walkthrough was cancelled and not rebooked — the check stays put; rebook the final or move it. */
  "qa_check_final_cancelled",
  /**
   * Tom, 19 Oct 2026: "if a quality check is required, it needs to be visible
   * at the top of the page in PC command to book in the quality check before
   * the final walk through". The main check on an open job, from booking until
   * its day: undated, dated with no final booked, or booked. Drawn as the
   * strip at the top of PC Command; recording the check clears it.
   */
  "qa_check_to_book",
  /** Tom, 9 Oct 2026: a painter wrote in a project's Messages box and nobody in the office has read it yet. Reading the thread clears it. */
  "painter_message",
  /**
   * Tom, 9 Oct 2026: a site check-in (wo_site_visits, 20270248) on its day —
   * Felipe's own visit, never a check, never a hold. "Mark visited" clears it.
   */
  "site_visit_due",
  /** Induction Step 3b (14 Oct 2026): a painter asked for more materials from the job. The office reply clears it. */
  "material_request",
  /** Induction Step 3b: a painter asked for a day to be marked no work (rained off). Confirm or decline clears it. */
  "no_work_requested",
  /** Induction Step 3b (ruling I5): an active contractor with no public liability certificate on file. Verifying one clears it. */
  "insurance_missing",
  /**
   * Subcontractor agreement (agreement brief §7, 21 Oct 2026). Two facts from
   * agreement_statuses(), never stored: an active contractor with no signed,
   * unexpired agreement (a new one, whose offers wait; an existing one asked
   * and in or past the grace window; an existing one not asked yet), and a
   * signed one inside its renewal window or past its expiry. Request signature
   * or an upload clears the first; the next signature clears the second.
   */
  "agreement_unsigned",
  "agreement_expiring",
  /**
   * Movements (brief §6, Session 3, 20 Oct 2026). Nine facts about what has to move, all
   * derived from `movements` + the register by `lib/movements/evaluate.ts` — never stored:
   *   movements_unplanned  a job starts within planningHorizonDays and still has tray chips
   *   order_unplaced       a needsOrder movement is due within 2 days and nobody has ticked Ordered
   *   delivery_unconfirmed a supplier delivery due today is still only booked at deliveryConfirmBy
   *   movement_overdue     past its due date and not done
   *   movement_problem     status problem
   *   equipment_stranded   an item's location is stranded (on site at a closed job)
   *   hire_off_due         a hire_off due today or tomorrow, not done
   *   job_moved            the job's dates moved after the chip was placed (ruling 4: flag, never shift)
   *   materials_changed_after_order  the Materials rows or the line changed after Ordered ✓
   */
  "movements_unplanned",
  "order_unplaced",
  "delivery_unconfirmed",
  "movement_overdue",
  "movement_problem",
  "equipment_stranded",
  "hire_off_due",
  "job_moved",
  "materials_changed_after_order",
  /**
   * Tom, 26 Oct 2026 (28 Logan Street): colour-match codes no longer hold the
   * walkthrough — the painter hands the customer the phone with codes still to
   * come, and THIS is how the office knows. Derived from the work order (the
   * same wo_colour_match_outstanding the gate used to read); keying the codes
   * on either side clears it.
   */
  "colour_match_outstanding",
] as const;

export type WorkItemKind = (typeof WORK_ITEM_KINDS)[number];

export type WorkItemBucket = "overdue" | "today" | "waiting";

export type SubjectRef = {
  type: "account" | "estimate" | "invoice" | "work_order" | "visit" | "event" | "campaign_queue" | "thread" | "wizard_session" | "contractor";
  id: string;
};

export type WorkItem = {
  /** P7: the customer's owner (accounts.owner_id), for the mine / everyone scope. */
  ownerId?: string | null;
  /** Deterministic and stable across recomputes — §3.4. Same fact, same key,
   *  every time, or dismissals and read-state break. */
  key: string;
  kind: WorkItemKind;
  /** Null only where the record genuinely has no account — an invoice on one
   *  of the pre-spine estimates that never captured contact. The brief types
   *  this as required; reality on this database does not, and pretending
   *  otherwise would silently drop real money items. */
  accountId: string | null;
  subjectRef: SubjectRef;
  title: string;
  /** One line of context, drawn from the record. */
  detail: string;
  /** When it became outstanding. */
  since: string;
  /** When it goes overdue. Null = no deadline, it just waits. */
  dueAt: string | null;
  bucket: WorkItemBucket;
  priority: number;
  /**
   * C7b — what is at stake, in cents, when the record knows it.
   *
   * The evaluator has always HAD this: `finish()` takes it as a
   * `PriorityInput` and folds it into `priority`, which is what orders the
   * queue. It then threw the number away, so a surface that wanted to SHOW
   * the figure had to go and fetch it again — a second query against the same
   * rows the queue had just read, which is exactly the duplication C7b exists
   * to remove. Keeping it costs one assignment.
   *
   * Null where the record genuinely has no figure (a message, a consent gap),
   * not as a stand-in for "not looked up".
   */
  valueCents: number | null;
  /** Exactly one action. An item offering three choices is an item nobody
   *  has decided the shape of. */
  action: { label: string; href: string };
};

// ---- keys (§3.4) -----------------------------------------------------------

export function itemKey(kind: WorkItemKind, subjectType: SubjectRef["type"], subjectId: string, discriminator: string): string {
  return `${kind}:${subjectType}:${subjectId}:${discriminator}`;
}

// ---- priority (§3.6) -------------------------------------------------------

/**
 * Which kinds the customer can see going unanswered. An unanswered question
 * beats an internal approval; chasing our own money or approving our own
 * campaign is ours to schedule.
 */
const CUSTOMER_VISIBLE: ReadonlySet<WorkItemKind> = new Set([
  "message_unanswered",
  "callback_requested",
  "visit_rebook",
  "estimate_after_visit",
  "signoff_due",
  "change_request",
  "handoff_requested",
  "wizard_ready",
  "wizard_help",
  "visit_request",
  "visit_declined",
  "visit_moved_in_google",
  "photo_review",
  "job_checkin",
  "job_followup",
]);

export function isCustomerVisible(kind: WorkItemKind): boolean {
  return CUSTOMER_VISIBLE.has(kind);
}

/**
 * Where a kind is WORKED (Tom, 6 Oct 2026: "move all job check-ins out of the
 * CRM system and into PC Command"). Still one evaluator and one set of
 * dismissals — a kind homed on "pc" is built here, keyed here and dismissed
 * through crm_dismiss_work_item like any other; it is simply shown on the PC
 * console (`buildPcWorkItems`) and left off Today, the tab badge and the home
 * dashboard (`crmItems`). Two queues would be a single-source violation; two
 * SCREENS over one queue is not.
 */
export type WorkItemHome = "crm" | "pc";
const PC_HOMED: ReadonlySet<WorkItemKind> = new Set(["job_checkin", "job_followup", "standards_unsigned", "walkthrough_flagged", "callback_unbooked", "callback_visit_soon", "callback_fixed", "painter_orange", "painter_red", "bonus_due", "bonus_changed", "payment_hold", "qa_check_due", "qa_check_final_cancelled", "qa_check_to_book", "painter_message", "site_visit_due", "material_request", "no_work_requested", "insurance_missing", "agreement_unsigned", "agreement_expiring", "colour_match_outstanding",
  "movements_unplanned", "order_unplaced", "delivery_unconfirmed", "movement_overdue", "movement_problem", "equipment_stranded", "hire_off_due", "job_moved", "materials_changed_after_order"]);
export function homeOf(kind: WorkItemKind): WorkItemHome {
  return PC_HOMED.has(kind) ? "pc" : "crm";
}
/** The items the CRM shows: everything not homed on the PC console. */
export function crmItems(items: readonly WorkItem[]): WorkItem[] {
  return items.filter((i) => homeOf(i.kind) === "crm");
}
/** The items PC Command shows. */
export function pcItems(items: readonly WorkItem[]): WorkItem[] {
  return items.filter((i) => homeOf(i.kind) === "pc");
}

/**
 * ⚑7.2 — these weights are defaults chosen to be defensible, not ruled. They
 * live in one object so Tom's ruling is a one-line change and not a hunt.
 */
export const KIND_WEIGHT: Record<WorkItemKind, number> = {
  painter_red: 28,
  painter_orange: 24,
  bonus_changed: 16,
  bonus_due: 12,
  payment_hold: 16,
  standards_unsigned: 14,
  walkthrough_flagged: 24,
  callback_unbooked: 18,
  callback_visit_soon: 10,
  callback_fixed: 18,
  unmapped_suburb: 16,
  visit_request: 24,
  holidays_next_year: 8,
  visit_declined: 22,
  visit_moved_in_google: 20,
  gcal_sync_failed: 14,
  estimator_calendar_missing: 18,
  message_unanswered: 26,
  callback_requested: 24,
  message_unmatched: 18,
  visit_rebook: 22,
  estimate_after_visit: 22,
  signoff_due: 20,
  snooze_expired: 16,
  followup_due: 14,
  invoice_action: 18,
  job_past_end_uninvoiced: 17,
  variation_pending: 16,
  approval_pending: 10,
  broadcast_incomplete: 6,
  consent_missing: 4,
  change_request: 24,
  handoff_requested: 30,
  wizard_ready: 26,
  wizard_help: 28,
  photo_review: 24,
  // A customer was promised a fixed price by the next working day and is
  // waiting on it. Ranks with the other promised-to-customer work.
  desk_check: 26,
  lead_tightened_call: 22,
  wizard_priced: 12,
  estimate_lapsed: 18,
  delay_ended: 20,
  // A customer or painter is expecting this message; it outranks a campaign step.
  message_approval: 20,
  // A job cannot be offered to a painter with no hours on it.
  hours_to_confirm: 18,
  // A booked day with no painter on it — outranks every internal chase.
  employee_reassign: 32,
  // A job starting tomorrow that its painter may not know about — a phone call.
  employee_unaccepted: 26,
  // A yes/no before the day, and then the board is right.
  leave_request: 12,
  // Payroll waits on this, but a day, not an hour.
  // Tom, 25 Sep: mid-job check-ins are HIGH importance — top of the customer band.
  job_checkin: 30,
  // A courtesy call after a short job; ranks with the other follow-ups.
  job_followup: 14,
  // Days reserved for a client who hasn't said yes — chase them before the painter loses the week.
  hold_pending: 16,
  // A visit on site today — the day's plan, not a fire.
  qa_check_due: 20,
  // Felipe is booked for a check with no final behind it — sort it before the day.
  qa_check_final_cancelled: 18,
  // A required check with no slot yet — book it before the final, ahead of the day's plan.
  qa_check_to_book: 24,
  // A painter on site is waiting on an answer — ranks with a customer's unanswered message.
  painter_message: 26,
  // Felipe's own visit on the day — the day's plan, like a check.
  site_visit_due: 20,
  material_request: 28,
  no_work_requested: 30,
  insurance_missing: 12,
  // The agreement: with insurance_missing — paperwork that stops offers, below the day's fires.
  agreement_unsigned: 12,
  agreement_expiring: 10,
  // Movements (brief §6): alongside material_request 28; stranded gear, a problem and an
  // unconfirmed delivery at the top of the internal band — a painter on site waiting on
  // something is the day's fire. The brief said "~40"; 31 is the ceiling, because
  // employee_reassign (32, a booked day with nobody on it) outranks every internal kind
  // (work-queue-employee.test.ts) — Session 3 decision, for Tom to overrule.
  movements_unplanned: 24,
  order_unplaced: 29,
  delivery_unconfirmed: 31,
  movement_overdue: 30,
  movement_problem: 31,
  equipment_stranded: 31,
  hire_off_due: 26,
  job_moved: 28,
  materials_changed_after_order: 28,
  colour_match_outstanding: 27,
};

export type PriorityInput = {
  kind: WorkItemKind;
  /** Value at stake in cents, when the record knows it. */
  valueCents: number | null;
  /** Days past dueAt (0 when not yet due). */
  overdueDays: number;
  /** A dated commitment recorded to the customer — "breakdown by the 10th". */
  promisedToCustomer: boolean;
};

/**
 * One pure function. Two rules that aren't negotiable, both under test:
 *  - A promise made to a customer outranks value. The promise band (+100) is
 *    unreachable by the value term, which is capped at 25.
 *  - Anything customer-visible outranks anything internal at equal urgency:
 *    the visibility band (+40) exceeds the whole spread of kind weights.
 */
export function priorityOf(input: PriorityInput): number {
  let score = KIND_WEIGHT[input.kind];
  if (isCustomerVisible(input.kind)) score += 40;
  if (input.promisedToCustomer) score += 100;
  score += Math.min(Math.max(input.overdueDays, 0), 14) * 2;
  if (input.valueCents != null) score += Math.min(input.valueCents / 100_000, 25); // $1k → 1 point, capped
  return score;
}

// ---- buckets ---------------------------------------------------------------

const MELBOURNE_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Australia/Melbourne", year: "numeric", month: "2-digit", day: "2-digit",
});

/** The office's calendar day, not the server's. */
export function melbourneDay(d: Date): string {
  return MELBOURNE_DAY.format(d);
}

/**
 * Overdue = the deadline day has passed; today = it is that day (or the item
 * is actionable now with no deadline); waiting = the ball is with them.
 */
export function bucketFor(dueAt: string | null, now: Date): WorkItemBucket {
  if (!dueAt) return "today";
  const due = new Date(dueAt);
  const dueDay = melbourneDay(due);
  const nowDay = melbourneDay(now);
  if (dueDay < nowDay) return "overdue";
  if (dueDay > nowDay) return "waiting";
  return "today";
}

export function overdueDays(dueAt: string | null, now: Date): number {
  if (!dueAt) return 0;
  const ms = now.getTime() - new Date(dueAt).getTime();
  return ms > 0 ? Math.floor(ms / 86_400_000) : 0;
}

// ---- filter groups (Today's chips, §4.2) -----------------------------------

export const FILTER_GROUPS = ["all", "messages", "followups", "approvals", "money"] as const;
export type FilterGroup = (typeof FILTER_GROUPS)[number];

export const GROUP_OF_KIND: Record<WorkItemKind, Exclude<FilterGroup, "all">> = {
  painter_red: "followups",
  painter_orange: "followups",
  bonus_due: "approvals",
  bonus_changed: "approvals",
  payment_hold: "money",
  standards_unsigned: "approvals",
  walkthrough_flagged: "approvals",
  callback_unbooked: "followups",
  callback_visit_soon: "followups",
  callback_fixed: "approvals",
  unmapped_suburb: "followups",
  visit_request: "followups",
  holidays_next_year: "approvals",
  visit_declined: "followups",
  visit_moved_in_google: "followups",
  gcal_sync_failed: "approvals",
  estimator_calendar_missing: "approvals",
  message_unanswered: "messages",
  message_unmatched: "messages",
  callback_requested: "messages",
  followup_due: "followups",
  snooze_expired: "followups",
  visit_rebook: "followups",
  estimate_after_visit: "followups",
  approval_pending: "approvals",
  variation_pending: "approvals",
  signoff_due: "approvals",
  broadcast_incomplete: "approvals",
  consent_missing: "approvals",
  invoice_action: "money",
  job_past_end_uninvoiced: "money",
  change_request: "messages",
  handoff_requested: "messages",
  wizard_ready: "followups",
  wizard_help: "followups",
  wizard_priced: "followups",
  photo_review: "approvals",
  // It is a price to approve and send, not a follow-up to chase.
  desk_check: "approvals",
  lead_tightened_call: "followups",
  estimate_lapsed: "followups",
  delay_ended: "followups",
  message_approval: "approvals",
  hours_to_confirm: "approvals",
  employee_reassign: "followups",
  employee_unaccepted: "followups",
  leave_request: "approvals",
  job_checkin: "followups",
  job_followup: "followups",
  hold_pending: "followups",
  qa_check_due: "followups",
  qa_check_final_cancelled: "followups",
  qa_check_to_book: "followups",
  painter_message: "messages",
  site_visit_due: "followups",
  material_request: "approvals",
  no_work_requested: "approvals",
  insurance_missing: "followups",
  agreement_unsigned: "followups",
  agreement_expiring: "followups",
  movements_unplanned: "followups",
  order_unplaced: "approvals",
  delivery_unconfirmed: "followups",
  movement_overdue: "followups",
  movement_problem: "followups",
  equipment_stranded: "followups",
  hire_off_due: "followups",
  job_moved: "approvals",
  materials_changed_after_order: "approvals",
  colour_match_outstanding: "followups",
};

// ---- source: customer check-ins on a running job (Tom, 25 Sep 2026) ----------

export type JobCheckinRow = {
  id: string; wo_ref: string; stage: string; start_date: string | null; end_date: string | null;
  wo_snapshot: { jobTitle?: string | null; jobAddress?: string | null } | null;
  estimates: { account_id: string | null; accepted_name: string | null; title: string | null } | null;
  contractors: { company_name: string | null; works_saturday: boolean | null; works_sunday: boolean | null; profiles: { name: string | null } | null } | null;
};

const MELB_DAY_KEY = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne", year: "numeric", month: "2-digit", day: "2-digit" });
const melbInstant = (date: string, hour: number, minute = 0) => {
  const [y, m, d] = date.split("-").map(Number);
  return melbourneInstant(y, m, d, hour, minute);
};

/**
 * The office's check-ins with the customer, derived from the booking and the
 * stage — never stored (the one-work-queue rule). The moments come from
 * lib/workorder/jobRhythm.ts, the same planner the painter's reminder texts
 * use, so "half way" means the same day to both.
 *
 *   · mid-job (3+ day jobs): listed from the morning of that day while the
 *     job is under way; due by 5 pm; gone when the job closes or the office
 *     dismisses it from the queue;
 *   · after a 1–2 day job: due the next business morning after the last
 *     booked day, once the job has passed that day; kept for ten days.
 */
export function buildJobCheckinItems(rows: readonly JobCheckinRow[], now: Date): WorkItem[] {
  const items: WorkItem[] = [];
  const today = MELB_DAY_KEY.format(now);
  for (const w of rows) {
    if (w.stage === "offered") continue;
    const days = jobDays(w.start_date, w.end_date, {
      worksSaturday: Boolean(w.contractors?.works_saturday), worksSunday: Boolean(w.contractors?.works_sunday),
    });
    if (days.length === 0) continue;
    const customer = w.estimates?.accepted_name?.trim() || w.estimates?.title?.trim() || "The customer";
    const where = w.wo_snapshot?.jobAddress || w.wo_snapshot?.jobTitle || w.wo_ref;
    const painter = w.contractors?.profiles?.name || w.contractors?.company_name || null;
    const href = `/pc/wo/${w.id}`;
    for (const c of customerCheckins(days)) {
      if (c.kind === "mid") {
        if (w.stage === "closed") continue;
        if (today < c.date) continue;               // not yet that day
        if (c.date < days[0]) continue;
        const dueAt = melbInstant(c.date, 17).toISOString();
        items.push(finish({
          key: itemKey("job_checkin", "work_order", w.id, c.id),
          kind: "job_checkin",
          accountId: w.estimates?.account_id ?? null,
          subjectRef: { type: "work_order", id: w.id },
          title: `${customer} — mid-job check-in (${c.pct}% through, ${dayLabel(days, c.date)})`,
          detail: `${w.wo_ref} · ${where}${painter ? ` · ${painter} on site` : ""}. Ring them: how is it going, anything they have noticed? HIGH IMPORTANCE.`,
          since: melbInstant(c.date, 8).toISOString(),
          dueAt,
          action: { label: "Ring them", href },
        }, { valueCents: null, promisedToCustomer: false }, now));
      } else {
        // After the job: once its last booked day has passed (or it closed).
        if (w.stage !== "closed" && today <= c.date) continue;
        const due = nextBusinessMorning(melbInstant(c.date, CLOSE_HOUR));
        if (now.getTime() - due.getTime() > 10 * 86_400_000) continue;   // ten days, then it is history
        items.push(finish({
          key: itemKey("job_followup", "work_order", w.id, c.id),
          kind: "job_followup",
          accountId: w.estimates?.account_id ?? null,
          subjectRef: { type: "work_order", id: w.id },
          title: `${customer} — job done, check they are happy`,
          detail: `${w.wo_ref} · ${where} · a ${days.length}-day job${painter ? ` by ${painter}` : ""}. A quick call: happy with everything, anything to put right?`,
          since: melbInstant(c.date, 17).toISOString(),
          dueAt: due.toISOString(),
          action: { label: "Ring them", href },
        }, { valueCents: null, promisedToCustomer: false }, now));
      }
    }
  }
  return items;
}

// ---- source: employee_reassign (employed painters S3, ruling 11) ------------

export type CantMakeItEventRow = {
  id: string;
  work_order_id: string;
  created_at: string;
  meta: { assignment_id?: string; contractor_id?: string; start_date?: string; end_date?: string; reason?: string } | null;
  work_orders: { wo_ref: string; wo_snapshot: { jobTitle?: string; jobAddress?: string } | null } | null;
};
export type ActiveAssignmentRow = {
  id: string; contractor_id: string; start_date: string; end_date: string; status: string;
  /** S7: present when the read carries them — the unaccepted item needs the job and the tap. */
  work_order_id?: string; accepted_at?: string | null;
  work_orders?: { wo_ref: string; wo_snapshot: { jobTitle?: string; jobAddress?: string } | null } | null;
};
export type LeaveRequestRow = {
  id: string; contractor_id: string; kind: string; start_date: string; end_date: string; reason: string; created_at: string;
};
export type DatesChangedEventRow = { created_at: string; meta: { assignment_id?: string } | null };

/**
 * One item per assignment with a STANDING flag: the painter said they can't
 * make it, and the office has not since moved their dates or taken them off.
 * Derived from wo_events + wo_assignments, never stored; the key is the
 * assignment so a second flag on the same days does not resurrect a dismissal.
 */
export function buildEmployeeReassignItems(
  flags: CantMakeItEventRow[],
  active: ActiveAssignmentRow[],
  moves: DatesChangedEventRow[],
  painterNames: Map<string, string>,
  now: Date,
): WorkItem[] {
  const activeById = new Map(active.filter((a) => a.status !== "released").map((a) => [a.id, a]));
  const lastMove = new Map<string, string>();
  for (const m of moves) {
    const id = m.meta?.assignment_id;
    if (!id) continue;
    const seen = lastMove.get(id);
    if (!seen || m.created_at > seen) lastMove.set(id, m.created_at);
  }
  const latestFlag = new Map<string, CantMakeItEventRow>();
  for (const f of flags) {
    const id = f.meta?.assignment_id;
    if (!id || !activeById.has(id)) continue;
    const moved = lastMove.get(id);
    if (moved && moved >= f.created_at) continue; // the office already answered this one
    const seen = latestFlag.get(id);
    if (!seen || f.created_at > seen.created_at) latestFlag.set(id, f);
  }
  return [...latestFlag.entries()].map(([assignmentId, f]) => {
    const a = activeById.get(assignmentId)!;
    const who = painterNames.get(a.contractor_id) ?? "A painter";
    const job = f.work_orders?.wo_snapshot?.jobTitle || f.work_orders?.wo_ref || "a job";
    const dmy = (iso: string) => iso.split("-").reverse().slice(0, 2).join("/");
    const days = a.start_date === a.end_date ? dmy(a.start_date) : `${dmy(a.start_date)}–${dmy(a.end_date)}`;
    return finish({
      key: itemKey("employee_reassign", "work_order", f.work_order_id, assignmentId),
      kind: "employee_reassign",
      accountId: null,
      subjectRef: { type: "work_order", id: f.work_order_id },
      title: `${who} can't make ${job} — ${days}`,
      detail: [f.meta?.reason ? `"${f.meta.reason}"` : "", "Nothing has changed on the job — reassign the days or take them off."].filter(Boolean).join(" · "),
      since: f.created_at,
      // Due the day before their first day (Melbourne midnight, offset measured
      // from the zone — never written down), so it sits in Overdue once that passes.
      dueAt: new Date(Date.parse(melbourneDayStartUtc(new Date(`${a.start_date}T12:00:00Z`))) - 86_400_000).toISOString(),
      action: { label: "Reassign", href: `/pc/schedule?from=${a.start_date}&days=14` },
    }, { valueCents: null, promisedToCustomer: false }, now);
  });
}

// ---- sources: employee_unaccepted · leave_request (S7, brief §3.9) ----

const dmyOf = (iso: string) => iso.split("-").reverse().slice(0, 2).join("/");
const daysOf = (start: string, end: string) => start === end ? dmyOf(start) : `${dmyOf(start)}–${dmyOf(end)}`;

/**
 * An assignment with no Accept on it whose first day starts within 24 hours
 * (Melbourne midnight, measured from the zone). Amber: the painter may not
 * know. Clears the moment they tap Accept, their dates move, or the day is
 * past — nothing is stored.
 */
export function buildEmployeeUnacceptedItems(active: ActiveAssignmentRow[], painterNames: Map<string, string>, now: Date): WorkItem[] {
  const items: WorkItem[] = [];
  for (const a of active) {
    if (a.status !== "assigned" || a.accepted_at || !a.work_order_id) continue;
    const startsAt = Date.parse(melbourneDayStartUtc(new Date(`${a.start_date}T12:00:00Z`)));
    const endsAt = Date.parse(melbourneDayStartUtc(new Date(`${a.end_date}T12:00:00Z`))) + 86_400_000;
    if (startsAt - now.getTime() > 86_400_000 || endsAt <= now.getTime()) continue;
    const who = painterNames.get(a.contractor_id) ?? "A painter";
    const job = a.work_orders?.wo_snapshot?.jobTitle || a.work_orders?.wo_ref || "a job";
    items.push(finish({
      key: itemKey("employee_unaccepted", "work_order", a.work_order_id, a.id),
      kind: "employee_unaccepted",
      accountId: null,
      subjectRef: { type: "work_order", id: a.work_order_id },
      title: `${who} hasn't accepted ${job} — ${daysOf(a.start_date, a.end_date)}`,
      detail: "No tap on the assignment yet. Ring them: they may not know they're on it.",
      since: now.toISOString(),
      dueAt: new Date(startsAt).toISOString(),
      action: { label: "Call painter", href: "/contractors" },
    }, { valueCents: null, promisedToCustomer: false }, now));
  }
  return items;
}

// ---- source: hold_pending (Tom, 1 Oct 2026) ---------------------------------

export type HoldQueueRow = {
  id: string; contractor_id: string; start_date: string; end_date: string;
  work_order_id: string | null; note: string; created_at: string; released_at: string | null;
  work_orders: { wo_ref: string | null; wo_snapshot: { jobTitle?: string | null } | null } | null;
};

/** How far ahead a hold starts nagging. A week: long enough to ring the client twice. */
export const HOLD_NUDGE_DAYS = 7;

/**
 * One item per open hold whose first day is within a week (or has begun and
 * not yet passed). A hold answered by a booking of its job — to anyone — is
 * resolved and raises nothing; so is a released one. Due two days before the
 * first held day, so it lands in Overdue with time to re-offer the week.
 */
export function buildHoldItems(rows: readonly HoldQueueRow[], bookedWorkOrderIds: ReadonlySet<string>, painterNames: Map<string, string>, now: Date): WorkItem[] {
  const items: WorkItem[] = [];
  for (const h of openHolds(rows, bookedWorkOrderIds)) {
    const startsAt = Date.parse(melbourneDayStartUtc(new Date(`${h.start_date}T12:00:00Z`)));
    const endsAt = Date.parse(melbourneDayStartUtc(new Date(`${h.end_date}T12:00:00Z`))) + 86_400_000;
    if (startsAt - now.getTime() > HOLD_NUDGE_DAYS * 86_400_000 || endsAt <= now.getTime()) continue;
    const who = painterNames.get(h.contractor_id) ?? "A painter";
    const job = h.work_orders?.wo_snapshot?.jobTitle || h.work_orders?.wo_ref || null;
    items.push(finish({
      key: itemKey("hold_pending", h.work_order_id ? "work_order" : "event", h.work_order_id ?? h.id, h.id),
      kind: "hold_pending",
      accountId: null,
      subjectRef: h.work_order_id ? { type: "work_order", id: h.work_order_id } : { type: "event", id: h.id },
      title: `${who}'s days are held${job ? ` for ${job}` : ""} — ${daysOf(h.start_date, h.end_date)}`,
      detail: h.note ? `"${h.note}" — book it or release the days.` : "Waiting on the client. Book it or release the days — it's the pink block on the board.",
      since: h.created_at,
      dueAt: new Date(startsAt - 2 * 86_400_000).toISOString(),
      action: { label: "Open the board", href: `/pc/schedule?from=${h.start_date}&days=14` },
    }, { valueCents: null, promisedToCustomer: false }, now));
  }
  return items;
}

/** One item per leave / RDO request still undecided. Due the day before it starts. */
export function buildLeaveRequestItems(rows: LeaveRequestRow[], painterNames: Map<string, string>, now: Date): WorkItem[] {
  return rows.map((r) => {
    const who = painterNames.get(r.contractor_id) ?? "A painter";
    const what = r.kind === "rdo" ? "an RDO" : "leave";
    return finish({
      key: itemKey("leave_request", "event", r.id, r.kind),
      kind: "leave_request",
      accountId: null,
      subjectRef: { type: "event", id: r.id },
      title: `${who} asked for ${what} — ${daysOf(r.start_date, r.end_date)}`,
      detail: r.reason ? `"${r.reason}"` : "No reason given.",
      since: r.created_at,
      dueAt: new Date(Date.parse(melbourneDayStartUtc(new Date(`${r.start_date}T12:00:00Z`))) - 86_400_000).toISOString(),
      action: { label: "Decide", href: "/pc/timesheets#time-off" },
    }, { valueCents: null, promisedToCustomer: false }, now);
  });
}

// Tom, 7 Oct 2026: there is no timesheet_approval item any more — days approve
// themselves on submit (migration 20270219); the office is not reminded to approve.

// ---- source: snooze_expired (§3.3) -----------------------------------------

export type SnoozeAccountRow = {
  id: string;
  name: string | null;
  email: string | null;
  snoozed_until: string | null;
  followup_due_at: string | null;
  followup_note: string | null;
};

export type SnoozeReasonRow = { account_id: string; payload: { reason?: string } | null; occurred_at: string };

/**
 * A staff-set date has passed — a snooze ("call late Aug") or a follow-up
 * reminder. Both are the office's own written intent coming due, which is why
 * a reminder with a note counts as a promise: someone told the customer
 * something would happen by then, and wrote it down.
 */
export function buildSnoozeItems(accounts: SnoozeAccountRow[], reasons: SnoozeReasonRow[], now: Date): WorkItem[] {
  const reasonOf = new Map<string, string>();
  for (const r of reasons) {
    // Rows arrive newest-first; keep the first (latest) reason per account.
    if (!reasonOf.has(r.account_id) && r.payload?.reason) reasonOf.set(r.account_id, r.payload.reason);
  }

  const items: WorkItem[] = [];
  for (const a of accounts) {
    const who = a.name || a.email;
    if (a.snoozed_until && new Date(a.snoozed_until) <= now) {
      const reason = reasonOf.get(a.id);
      const due = a.snoozed_until;
      items.push(finish({
        key: itemKey("snooze_expired", "account", a.id, "snooze"),
        kind: "snooze_expired",
        accountId: a.id,
        subjectRef: { type: "account", id: a.id },
        title: `${who} — snooze expired`,
        detail: reason ? `You noted: “${reason}”` : "Snoozed with no note. It's back.",
        since: due,
        dueAt: due,
        action: { label: "Open", href: `/crm/customers/${a.id}` },
      }, { valueCents: null, promisedToCustomer: false }, now));
    }
    if (a.followup_due_at && new Date(a.followup_due_at) <= now) {
      const due = a.followup_due_at;
      items.push(finish({
        key: itemKey("snooze_expired", "account", a.id, "reminder"),
        kind: "snooze_expired",
        accountId: a.id,
        subjectRef: { type: "account", id: a.id },
        title: `${who} — follow-up reminder due`,
        detail: a.followup_note || "Reminder set with no note.",
        since: due,
        dueAt: due,
        action: { label: "Open", href: `/crm/customers/${a.id}` },
      }, { valueCents: null, promisedToCustomer: !!a.followup_note?.trim() }, now));
    }
  }
  return items;
}

// ---- source: invoice_action (§3.3) -----------------------------------------

export type QueueInvoiceRow = DeriveInvoice & {
  accountId: string | null;
  customerName: string | null;
  jobAddress: string | null;
};

/**
 * Deposit unpaid, invoice overdue. The judgement calls are lib/invoicing's —
 * `invoiceIsOverdue` and `invoiceBalanceCents` decide, this function only
 * phrases. This IS the old invoicing attention surface, generalised; the
 * dashboard keeps its tiles (they are figures, not a to-do list) but the
 * to-do half lives only here.
 */
export function buildInvoiceItems(invoices: QueueInvoiceRow[], payments: DerivePayment[], now: Date): WorkItem[] {
  const items: WorkItem[] = [];
  for (const inv of invoices) {
    const balance = invoiceBalanceCents(inv, payments);
    if (balance <= 0) continue;
    const who = inv.customerName || inv.jobAddress || "a job";
    const money = "$" + Math.round(balance / 100).toLocaleString("en-AU");
    const overdue = invoiceIsOverdue(inv, payments, now);
    const href = inv.accountId ? `/crm/customers/${inv.accountId}` : `/invoicing/job/${inv.estimateId}`;

    if (inv.kind === "deposit") {
      items.push(finish({
        key: itemKey("invoice_action", "invoice", inv.id, "deposit"),
        kind: "invoice_action",
        accountId: inv.accountId,
        subjectRef: { type: "invoice", id: inv.id },
        title: `${who} — deposit unpaid`,
        detail: `${money} outstanding. The job shouldn't start without it.`,
        since: inv.issuedOn ?? melbourneToday(now),
        dueAt: inv.dueOn,
        action: { label: "Chase", href },
      }, { valueCents: balance, promisedToCustomer: false }, now));
    } else if (overdue) {
      items.push(finish({
        key: itemKey("invoice_action", "invoice", inv.id, "overdue"),
        kind: "invoice_action",
        accountId: inv.accountId,
        subjectRef: { type: "invoice", id: inv.id },
        title: `${who} — invoice overdue`,
        detail: `${money} past its due date.`,
        since: inv.dueOn ?? melbourneToday(now),
        dueAt: inv.dueOn,
        action: { label: "Chase", href },
      }, { valueCents: balance, promisedToCustomer: false }, now));
    }
  }
  return items;
}

// ---- source: job_past_end_uninvoiced (Tom, 3 Dec 2026) ----------------------

/**
 * A job past its end date with money still to raise. WHICH jobs is
 * lib/invoicing — `loadPastEndJobs` runs each through the Payments page's own
 * row (`pastEndToInvoice`); this function only phrases. Keyed on the work
 * order, so the item is one per job however many drafts it has, and it leaves
 * by itself the moment the money is on a sent invoice.
 */
export function buildPastEndItems(jobs: readonly PastEndJob[], now: Date): WorkItem[] {
  const dollars = (cents: number) => "$" + Math.round(cents / 100).toLocaleString("en-AU");
  return jobs.map((j) => {
    const detail = j.uninvoicedCents > 0
      ? `${dollars(j.uninvoicedCents)} of the job is not on an invoice yet.${j.notSentCents > 0 ? ` A draft of ${dollars(j.notSentCents)} has not been sent.` : ""}`
      : `A draft invoice of ${dollars(j.notSentCents)} has not been sent.`;
    return finish({
      key: itemKey("job_past_end_uninvoiced", "work_order", j.workOrderId, "final"),
      kind: "job_past_end_uninvoiced",
      accountId: j.accountId,
      subjectRef: { type: "work_order", id: j.workOrderId },
      title: `${j.address} — finished ${pastEndDayLabel(j.endDate)}, check and invoice`,
      detail,
      since: j.endDate,
      // Ours to do the day after the job was booked to finish — overdue from then.
      dueAt: melbourneDatePlusDay(j.endDate),
      action: { label: "Check and invoice", href: `/invoicing?job=${j.estimateId}` },
    }, { valueCents: j.uninvoicedCents > 0 ? j.uninvoicedCents : j.notSentCents, promisedToCustomer: false }, now);
  });
}

/** The calendar day after a yyyy-mm-dd — pure date arithmetic on a Melbourne day, no zone involved. */
function melbourneDatePlusDay(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
}

// ---- source: callback_requested (§3.3) -------------------------------------

export type CallbackEventRow = {
  id: string;
  account_id: string;
  occurred_at: string;
  payload: { phone?: string; note?: string } | null;
};

export type ContactEventRow = { account_id: string; occurred_at: string };

/**
 * Tom, 7 Oct 2026: "if a job is accepted, remove all follow-ups from the CRM
 * automatically." The stored reminder is cleared by the database trigger
 * (migration 20270219); the DERIVED follow-ups — a quiet quote, a callback, an
 * online estimate — are answered here: anything that was asked for at or
 * before the customer's latest acceptance is no longer waiting on the office.
 */
export function answeredByAcceptance(acceptedAt: Map<string, string>, accountId: string | null | undefined, askedAt: string): boolean {
  if (!accountId) return false;
  const at = acceptedAt.get(accountId);
  return !!at && at >= askedAt;
}

/** ⚑7.8 default — a callback goes overdue after this many hours. */
export const CALLBACK_OVERDUE_HOURS = 4;

/**
 * A callback form submitted, not yet called. "Called" means any logged call
 * attempt after the request — connected, no answer or message left. The item
 * dies the moment the attempt is logged, which is the derivation rule doing
 * its job.
 */
export function buildCallbackItems(
  callbacks: CallbackEventRow[],
  attempts: ContactEventRow[],
  accountNames: Map<string, string>,
  now: Date,
  acceptedAt: Map<string, string> = new Map(),
): WorkItem[] {
  const items: WorkItem[] = [];
  for (const cb of callbacks) {
    const answered = attempts.some((a) => a.account_id === cb.account_id && a.occurred_at > cb.occurred_at);
    if (answered) continue;
    if (answeredByAcceptance(acceptedAt, cb.account_id, cb.occurred_at)) continue;
    const who = accountNames.get(cb.account_id) ?? "Someone";
    const note = cb.payload?.note;
    const phone = cb.payload?.phone;
    const due = new Date(new Date(cb.occurred_at).getTime() + CALLBACK_OVERDUE_HOURS * 3_600_000).toISOString();
    items.push(finish({
      key: itemKey("callback_requested", "event", cb.id, "call"),
      kind: "callback_requested",
      accountId: cb.account_id,
      subjectRef: { type: "event", id: cb.id },
      title: `${who} requested a call`,
      detail: [note, phone].filter(Boolean).join(" · ") || "No note with it — just the request.",
      since: cb.occurred_at,
      dueAt: due,
      action: { label: "Call", href: `/crm/customers/${cb.account_id}` },
    }, { valueCents: null, promisedToCustomer: false }, now));
  }
  return items;
}

// ---- source: visit_rebook (P6) ---------------------------------------------

export type RebookVisitRow = {
  id: string; account_id: string | null; status: string; starts_at: string; outcome_at: string | null; updated_at: string;
  customer_name: string | null; address: string | null; customer_phone: string | null; outcome_note: string | null;
};

/**
 * A visit that didn't happen — a no-show, or one the office marked "rebook" —
 * with no later booking for the same customer. Due the next business morning;
 * the customer is waiting on us to call.
 */
export function buildRebookItems(rows: RebookVisitRow[], laterBooked: Array<{ account_id: string | null; starts_at: string; created_at: string }>, now: Date): WorkItem[] {
  const items: WorkItem[] = [];
  for (const v of rows) {
    if (v.status !== "no_show" && v.status !== "rebook") continue;
    const since = v.outcome_at ?? v.updated_at;
    const rebooked = v.account_id && laterBooked.some((b) => b.account_id === v.account_id && b.created_at > since);
    if (rebooked) continue;
    const who = v.customer_name || "A customer";
    items.push(finish({
      key: itemKey("visit_rebook", "visit", v.id, v.status),
      kind: "visit_rebook",
      accountId: v.account_id,
      subjectRef: { type: "visit", id: v.id },
      title: v.status === "no_show" ? `${who} — visit was a no-show, rebook it` : `${who} — visit to rebook`,
      detail: [v.address, v.customer_phone, v.outcome_note].filter(Boolean).join(" · ") || "No note with it.",
      since,
      dueAt: nextBusinessMorning(new Date(since)).toISOString(),
      action: { label: "Rebook", href: v.account_id ? `/crm/customers/${v.account_id}` : "/crm/diary" },
    }, { valueCents: null, promisedToCustomer: true }, now));
  }
  return items;
}

// ---- source: estimate_after_visit (Estimates tab session 2, master plan C1) --

/** How long after a visit the estimate is due (R5: "sent within 2 days"). */
export const ESTIMATE_AFTER_VISIT_DAYS = 2;

export type VisitDoneRow = {
  id: string; account_id: string | null; estimate_id: string | null; starts_at: string; outcome_at: string | null;
  customer_name: string | null; address: string | null;
};
export type AccountEstimateRow = { id: string; account_id: string | null; sent_at: string | null; total_cents: number | null };

/**
 * A visit marked done whose estimate has not been sent since — the visit's own
 * estimate when it has one, otherwise any estimate to that customer. Due two days after it; the value is the visit's own estimate when it
 * has one. The subject is that estimate when there is one (so the Estimates
 * tab's queue carries it), the visit otherwise — the key is the visit's
 * either way, so a dismissal survives the estimate being linked later.
 */
export function buildEstimateAfterVisitItems(rows: readonly VisitDoneRow[], estimates: readonly AccountEstimateRow[], now: Date): WorkItem[] {
  const items: WorkItem[] = [];
  for (const v of rows) {
    // The visit's own estimate, when it has one, is what the office owes: a different quote
    // sent to the same customer does not settle it (19 Nov 2026). Without one, any estimate
    // sent to the customer since the visit does.
    const sent = v.estimate_id
      ? estimates.some((e) => e.id === v.estimate_id && e.sent_at && e.sent_at >= v.starts_at)
      : estimates.some((e) => e.sent_at && e.sent_at >= v.starts_at && Boolean(v.account_id) && e.account_id === v.account_id);
    if (sent) continue;
    const since = v.outcome_at ?? v.starts_at;
    const own = v.estimate_id ? estimates.find((e) => e.id === v.estimate_id) : undefined;
    const who = v.customer_name || "A customer";
    items.push(finish({
      key: itemKey("estimate_after_visit", "visit", v.id, "send"),
      kind: "estimate_after_visit",
      accountId: v.account_id,
      subjectRef: v.estimate_id ? { type: "estimate", id: v.estimate_id } : { type: "visit", id: v.id },
      title: `${who} — visit done, estimate not sent`,
      detail: [v.address, `visited ${melbourneDay(new Date(v.starts_at))}`].filter(Boolean).join(" · "),
      since,
      dueAt: new Date(new Date(since).getTime() + ESTIMATE_AFTER_VISIT_DAYS * 86_400_000).toISOString(),
      action: v.estimate_id
        ? { label: "Open the estimate", href: `/quote?id=${v.estimate_id}` }
        : { label: "Start the estimate", href: v.account_id ? `/crm/customers/${v.account_id}` : "/estimates" },
    }, { valueCents: own?.total_cents ?? null, promisedToCustomer: false }, now));
  }
  return items;
}

/**
 * The facts behind the after-visit card, read once — the work queue and the E1
 * alert (lib/automations/sweeps/estimateOverdue.ts) read the same. A failed
 * estimates read drops the source: it must never turn every visit into "not sent".
 */
export async function loadAfterVisitFacts(supabase: SupabaseClient, now: Date): Promise<{ rows: VisitDoneRow[]; estimates: AccountEstimateRow[]; error: string | null }> {
  const since30d = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const doneVisitsRes = await supabase.from("visits").select("id, account_id, estimate_id, starts_at, outcome_at, customer_name, address")
    // Newest first: past the cap, the visit just marked done must be read, not the oldest (18 Nov 2026 — the
    // test project's 200+ done visits hid every new one from Today and the Work queue).
    .eq("status", "done").gte("starts_at", since30d).order("starts_at", { ascending: false }).limit(200);
  if (doneVisitsRes.error) return { rows: [], estimates: [], error: "visits done: read failed" };
  const doneVisits = (doneVisitsRes.data ?? []) as VisitDoneRow[];
  const doneAccountIds = [...new Set(doneVisits.map((v) => v.account_id).filter((x): x is string => Boolean(x)))];
  const doneEstimateIds = [...new Set(doneVisits.map((v) => v.estimate_id).filter((x): x is string => Boolean(x)))];
  const [byAccount, byEstimate] = await Promise.all([
    sliceRead<AccountEstimateRow>(doneAccountIds, (ids) => supabase.from("estimates").select("id, account_id, sent_at, total_cents").in("account_id", ids).limit(ids.length * 10)),
    sliceRead<AccountEstimateRow>(doneEstimateIds, (ids) => supabase.from("estimates").select("id, account_id, sent_at, total_cents").in("id", ids)),
  ]);
  if (byAccount.error || byEstimate.error) return { rows: [], estimates: [], error: "estimates after visits: read failed" };
  return { rows: doneVisits, estimates: [...byAccount.rows, ...byEstimate.rows], error: null };
}

/** E1 (17 Nov 2026): the after-visit cards that are past due — one alert each, with what Appendix A's line needs. */
export function overdueAfterVisit(rows: readonly VisitDoneRow[], estimates: readonly AccountEstimateRow[], now: Date): Array<{ visit: VisitDoneRow; item: WorkItem; days: number }> {
  const items = new Map(buildEstimateAfterVisitItems(rows, estimates, now).map((i) => [i.key, i]));
  const out: Array<{ visit: VisitDoneRow; item: WorkItem; days: number }> = [];
  for (const v of rows) {
    const item = items.get(itemKey("estimate_after_visit", "visit", v.id, "send"));
    if (!item || new Date(item.dueAt ?? 0).getTime() > now.getTime()) continue;
    out.push({ visit: v, item, days: Math.floor((now.getTime() - new Date(v.starts_at).getTime()) / 86_400_000) });
  }
  return out;
}

// ---- source: wizard buckets A / B / C+ (buckets brief §4) -------------------

export type WizardQueueRow = {
  id: string; account_id: string | null; estimate_id: string | null;
  name: string | null; email: string | null; phone: string | null; address: string | null; suburb: string | null;
  job_type: string | null; bucket: string; outcome: string; outcome_at: string | null; outcome_note: string | null;
  dropped_at: string | null; furthest_page: number; pages_total: number; active_seconds: number;
  last_seen_at: string; est_value_cents: number | null; entry_source: string | null;
};

const money = (c: number) => `$${Math.round(c / 100).toLocaleString("en-AU")}`;

/**
 * One item per session in bucket A, B or C+. The item dies when a call
 * attempt is logged on the account after the request (the callback rule),
 * when the session moves on, or when it is dismissed. Due dates are office
 * hours in Melbourne: 4 for a call or visit request, 2 for help, the next
 * business morning for "priced, no request".
 */
export function buildWizardItems(rows: WizardQueueRow[], attempts: ContactEventRow[], now: Date, acceptedAt: Map<string, string> = new Map(), tightenedDrafts: ReadonlySet<string> = new Set()): WorkItem[] {
  const items: WorkItem[] = [];
  for (const r of rows) {
    // L8: a session that tightened its range is the tightened-call card instead (buildTightenedCallItems).
    if (tightenedDrafts.has(r.id)) continue;
    const bucket = r.bucket as WizardBucket;
    const since = r.outcome_at ?? r.dropped_at ?? r.last_seen_at;
    if (r.account_id && attempts.some((a) => a.account_id === r.account_id && a.occurred_at > since)) continue;
    if (answeredByAcceptance(acceptedAt, r.account_id, since)) continue;
    const who = journeyWho(r);
    const where = r.address || r.suburb || "";
    const line = journeyLine({ furthestPage: r.furthest_page, pagesTotal: r.pages_total, activeSeconds: r.active_seconds, lastActiveAt: r.last_seen_at }, now);
    const href = r.account_id ? `/crm/customers/${r.account_id}` : r.estimate_id ? `/quote?id=${r.estimate_id}` : `/estimates?status=wizard&open=${r.id}`;
    const base = { accountId: r.account_id, subjectRef: { type: "wizard_session" as const, id: r.id }, since };
    if (bucket === "ready_call" || bucket === "ready_visit") {
      const visit = bucket === "ready_visit";
      // Tom, 8 Sep: a visit booked from the wizard's help bar is already in
      // the Diary (a visits row, an invite sent) — the note says "Booked: …"
      // and no "book visit" card is raised on top of it.
      if (visit && (r.outcome_note ?? "").startsWith("Booked:")) continue;
      // Visit booking S4: a request made online is its own row (visit_requests) and its own card.
      if ((r.outcome_note ?? "").startsWith("Requested online:")) continue;
      items.push(finish({
        ...base,
        key: itemKey("wizard_ready", "wizard_session", r.id, visit ? "visit" : "call"),
        kind: "wizard_ready",
        title: visit ? `Book visit — ${who}` : `Call ${who} — confirm price`,
        detail: [where, line, r.phone].filter(Boolean).join(" · "),
        dueAt: addBusinessHours(new Date(since), 4).toISOString(),
        action: { label: visit ? "Book visit" : "Call", href },
      }, { valueCents: r.est_value_cents, promisedToCustomer: false }, now));
    } else if (bucket === "needs_help") {
      items.push(finish({
        ...base,
        key: itemKey("wizard_help", "wizard_session", r.id, r.outcome),
        kind: "wizard_help",
        title: `Reply to ${who} — stuck at ${pageLabel(r.job_type, r.furthest_page)}`,
        detail: [r.outcome_note, where, line, r.phone].filter(Boolean).join(" · ") || line,
        dueAt: addBusinessHours(new Date(since), 2).toISOString(),
        action: { label: "Reply", href },
      }, { valueCents: r.est_value_cents, promisedToCustomer: false }, now));
    } else if (bucket === "priced_no_request") {
      items.push(finish({
        ...base,
        key: itemKey("wizard_priced", "wizard_session", r.id, "priced"),
        kind: "wizard_priced",
        title: `Follow up ${who} — saw ${r.est_value_cents ? money(r.est_value_cents) : "their price"}`,
        detail: [where, bucketPill(bucket, r.job_type, r.furthest_page).label, line].filter(Boolean).join(" · "),
        dueAt: nextBusinessMorning(new Date(since)).toISOString(),
        action: { label: "Follow up", href },
      }, { valueCents: r.est_value_cents, promisedToCustomer: false }, now));
    }
  }
  return items;
}

// ---- source: lead_tightened_call (Lead L8, 17 Nov 2026) --------------------

/** A wizard lead whose derived stage is "Tightened, no action" (lib/crm/estimateStage.ts). */
export type TightenedLeadRow = {
  draftId: string; estimateId: string; accountId: string | null; since: string;
  firstName: string; phone: string | null; address: string; loCents: number; hiCents: number;
  jobType: "interior" | "exterior" | "both" | null; biggerJob: boolean; brand: string | null;
};

/** How long after the closer range the call is due (Appendix A: B5 + 1 day). */
export const TIGHTENED_CALL_DAYS = 1;

/**
 * Phone-closable: the job may be confirmed on the call, no visit. Paint Home's
 * own ceiling for a Paint Home lead; otherwise ⚑7's remote-confirmation rule
 * (interior only, under the cap) — the same verdict the desk check reads. A
 * bigger job (the hand-off) never is.
 */
export function phoneClosable(r: Pick<TightenedLeadRow, "hiCents" | "jobType" | "biggerJob" | "brand">, policy: WizardPolicySettings): boolean {
  if (r.biggerJob) return false;
  if (r.brand === "painthome") return r.hiCents <= policy.paintHomeCapCents;
  return remoteConfirmVerdict(r.hiCents, r.jobType !== "interior", policy).eligible;
}

/**
 * One call per lead at "Tightened, no action" — Appendix A's L8 line. It
 * replaces that session's "Follow up" card, and goes the way that card does:
 * a call logged on the account after the closer range, the stage moving on
 * (a visit or call asked for, an estimate sent), or a dismissal.
 */
export function buildTightenedCallItems(rows: readonly TightenedLeadRow[], attempts: readonly ContactEventRow[], policy: WizardPolicySettings, now: Date): WorkItem[] {
  const items: WorkItem[] = [];
  for (const r of rows) {
    if (r.accountId && attempts.some((a) => a.account_id === r.accountId && a.occurred_at > r.since)) continue;
    const phone = r.phone || "no mobile";
    items.push(finish({
      key: itemKey("lead_tightened_call", "estimate", r.estimateId, "call"),
      kind: "lead_tightened_call",
      accountId: r.accountId,
      subjectRef: { type: "estimate", id: r.estimateId },
      since: r.since,
      title: `Call ${r.firstName} (${phone}) — tightened ${r.address} to ${leadRangeWords(r.loCents, r.hiCents)}, no booking yet`,
      detail: `Phone-closable: ${phoneClosable(r, policy) ? "yes" : "no"}`,
      dueAt: new Date(new Date(r.since).getTime() + TIGHTENED_CALL_DAYS * 86_400_000).toISOString(),
      action: { label: "Call", href: `/quote?id=${r.estimateId}` },
    }, { valueCents: r.hiCents, promisedToCustomer: false }, now));
  }
  return items;
}

// ---- source: photo_review (Tom, 7 Sep) -------------------------------------

export type PhotoReviewRow = {
  id: string; title: string | null; account_id: string | null; created_at: string; status: string;
  builder_state: { aiDeferred?: Array<{ kind?: string; count?: number }> } | null;
};

/**
 * One item per open estimate whose builder_state still carries the
 * photo_review deferral (the merge raises it for every customer condition
 * photo; the builder's "Signed off" button removes it). Due the next
 * business morning — the customer's range says "pending estimator sign-off"
 * until then.
 */
export function buildPhotoReviewItems(rows: PhotoReviewRow[], now: Date): WorkItem[] {
  const items: WorkItem[] = [];
  for (const r of rows) {
    const d = (r.builder_state?.aiDeferred ?? []).find((x) => x?.kind === "photo_review");
    if (!d) continue;
    const n = Number(d.count) || 1;
    items.push(finish({
      key: itemKey("photo_review", "estimate", r.id, "photos"),
      kind: "photo_review",
      accountId: r.account_id,
      subjectRef: { type: "estimate", id: r.id },
      since: r.created_at,
      title: `Sign off ${n} condition photo${n === 1 ? "" : "s"} — ${r.title?.trim() || "estimate"}`,
      detail: "Price any extra preparation from the customer's photos, then mark them signed off in the builder",
      dueAt: nextBusinessMorning(new Date(r.created_at)).toISOString(),
      action: { label: "Review photos", href: `/quote?id=${r.id}` },
    }, { valueCents: null, promisedToCustomer: true }, now));
  }
  return items;
}

// ---- source: desk_check (estimator journey v2 §5, ⚑7) ----------------------

/**
 * A row of `confirmation_requests`, joined to its estimate.
 *
 * C5 MOVED THE SOURCE. This used to be an estimate carrying
 * `builder_state.prepPack.kind = 'desk_check'` — a jsonb marker, found by
 * scanning estimates for it. The marker could not carry who it is assigned to,
 * what the rules suggested, the pack as sent, or any of the four Phase 1
 * metrics (§2.6), because it has no timestamps and no history: it is either
 * there or it is not. The queue derives from the table alone now, and the
 * migration backfilled every marker so nothing was lost in the move.
 */
export type DeskCheckRow = {
  id: string;
  estimate_id: string;
  requested_at: string;
  kind: string;
  status: string;
  suggested_action: "fix" | "ask" | "visit" | null;
  assigned_to: string | null;
  estimates: {
    title: string | null; account_id: string | null;
    /** `estimates.total_cents`, written by the builder on save — NOT
     * `total_inc_cents`, which is an invoices column. Selecting the wrong one
     * made the whole query error and the queue show nothing at all. */
    total_cents: number | null;
    builder_state: { blocks?: Array<{ kind?: string; type?: string }> } | null;
    /** First send (`send_estimate` coalesces it). Optional: the customer-side
     * reader (lib/portal/waiting.ts) does not select it. */
    sent_at?: string | null;
  } | null;
};

/**
 * Tom, 8 Oct: "Fix price without a visit needs to automatically go out of the
 * CRM once an estimate has been sent."
 *
 * A send AFTER the customer asked is the answer to the ask, whichever door the
 * estimator used — the pack's Fix-price button (which moves the row to `fixed`
 * and so already drops out of the open-status read) or the ordinary builder
 * Send, which never touches `confirmation_requests` and left the card on Today
 * for good. So the fact is the send itself: an `estimate_events` 'sent' row
 * (catches a re-send), the estimate's own `sent_at`, or any estimate of the SAME
 * customer sent since the ask (the estimator priced it on a fresh estimate).
 *
 * Derived, never stored — no dismissal is written. A send BEFORE the ask (the
 * customer re-opened a sent estimate in the wizard and asked again) does not
 * count: that ask is new work.
 */
export type DeskCheckSend = { estimateId: string; accountId: string | null; at: string };

export function deskCheckAnswered(row: DeskCheckRow, sends: readonly DeskCheckSend[]): boolean {
  const asked = Date.parse(row.requested_at);
  if (!Number.isFinite(asked)) return false;
  const after = (iso: string | null | undefined) => {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(t) && t >= asked;
  };
  if (after(row.estimates?.sent_at)) return true;
  const account = row.estimates?.account_id ?? null;
  return sends.some((s) => after(s.at)
    && (s.estimateId === row.estimate_id || (account != null && s.accountId === account)));
}

/**
 * One item per estimate whose customer has asked us to fix their price.
 *
 * The gap this closes: `accept_intent` has always written a prep pack and
 * pushed a deferral, and raised NOTHING on Today. The customer was told a
 * person would confirm their price, and no person was ever told.
 *
 * ⚑7 decides what the item ASKS FOR, never whether it exists. An eligible job
 * says "fix it without a visit"; one over the cap or carrying exterior work
 * says so and asks for a visit instead. Every job is still looked at by a
 * person — that is the difference between this and self-serve.
 */
export function buildDeskCheckItems(
  rows: DeskCheckRow[],
  policy: WizardPolicySettings,
  now: Date,
  /** What we told the customer (Settings `confirmation_turnaround`). */
  turnaround: TurnaroundSetting = DEFAULT_TURNAROUND_SETTING,
  /** Sends since the oldest ask — an answered ask is not work (Tom, 8 Oct). */
  sends: readonly DeskCheckSend[] = [],
): WorkItem[] {
  const items: WorkItem[] = [];
  rows = rows.filter((r) => !deskCheckAnswered(r, sends));
  /**
   * Value × readiness (plan §2.6), from the one sorter in
   * lib/wizard/confirmation.ts — a fixable job outranks a bigger one that
   * still needs a visit, because it can become a signed job in minutes.
   * Deliberately not a time decay: an old job is not a valuable one, and the
   * turnaround warning chases age instead of letting it bury the work that pays.
   */
  const ordered = sortQueue(rows.map((r) => ({
    row: r,
    totalCents: Number(r.estimates?.total_cents) || 0,
    suggestedAction: r.suggested_action,
    requestedAt: r.requested_at,
  })));

  for (const { row: r, totalCents: total } of ordered) {
    const est = r.estimates;
    const hasExterior = (est?.builder_state?.blocks ?? [])
      .some((b: { kind?: string; type?: string }) => b?.kind === "area" && b?.type === "Exterior");
    /**
     * The verdict is re-derived HERE from the stored total, so the queue does
     * not price every candidate. It can lag a builder edit, which is why the
     * desk-check PAGE re-derives it live — that one is authoritative, this one
     * only orders and words the card.
     *
     * The row's own `kind` is what we PROMISED the customer at send. When the
     * two disagree, the promise is what the card says, because that is what the
     * customer was told — the estimator finds out why on the page.
     */
    const verdict = remoteConfirmVerdict(total, hasExterior, policy);
    const promisedRemote = r.kind === "remote";
    const since = r.requested_at ?? new Date(now).toISOString();
    const name = est?.title?.trim() || "estimate";
    items.push(finish({
      key: itemKey("desk_check", "estimate", r.estimate_id, "confirm"),
      kind: "desk_check",
      accountId: est?.account_id ?? null,
      subjectRef: { type: "estimate", id: r.estimate_id },
      since,
      title: verdict.eligible && promisedRemote
        ? `Fix the price without a visit — ${name}`
        : `Desk check, then book a visit — ${name}`,
      // The flagged-item count came off the old jsonb marker. It is not
      // reinvented here: the desk-check page lists every flag against the room
      // it belongs to, which is where somebody can act on it. A count on a card
      // that might disagree with the page is worse than no count.
      detail: (() => {
        const base = verdict.eligible && promisedRemote
          ? "The customer confirmed their scope and asked us to fix it."
          : promisedRemote
            ? `The customer asked us to fix it, but ${verdict.reason}.`
            : "The customer asked for a person to look at it.";
        // Past the promise: say so in the customer's own words, because that
        // is what they are holding us to.
        return isOverdue({ requestedAt: since, now, turnaroundHours: turnaround.hours })
          ? `${base} We said ${turnaround.words} — that has passed.`
          : base;
      })(),
      /**
       * C6 — due when we SAID it would be done, not on a generic next morning.
       *
       * The hand-off screen tells the customer a turnaround from
       * `confirmation_turnaround`; this counts the same business hours from the
       * same setting. One number, or the queue chases a different promise than
       * the one the customer was given — and the existing overdue bucket and
       * priority boost then do the rest, so there is no second warning
       * mechanism to keep in step.
       */
      dueAt: addBusinessHours(new Date(since), turnaround.hours).toISOString(),
      // C7b: the pack is a TAB on the estimate now, not a screen of its own —
      // "open the desk check" and "open the estimate" were two destinations
      // for one record.
      action: { label: "Open the pack", href: `/quote?id=${r.estimate_id}&tab=pack` },
    }, { valueCents: total || null, promisedToCustomer: true }, now));
  }
  return items;
}

// ---- source: approval_pending (§3.3, moved out of Campaigns per §2.4) ------

/**
 * One aggregate item, not one per message: the queue page is where they are
 * judged one by one, and ten near-identical cards here would drown the
 * customer-visible work below them. The key carries no count, so approving
 * one of three doesn't resurrect a dismissed item.
 */
/**
 * Session 1: automatic job messages waiting for a person (Settings →
 * Automations, "Office approves first"). One card, like the campaign queue —
 * derived from pending automation_holds rows, never stored.
 */
export function buildMessageApprovalItem(pendingCount: number, now: Date): WorkItem[] {
  if (pendingCount <= 0) return [];
  const n = pendingCount;
  return [finish({
    key: itemKey("message_approval", "campaign_queue", "automation_holds", "pending"),
    kind: "message_approval", accountId: null,
    subjectRef: { type: "campaign_queue", id: "automation_holds" },
    title: `${n} job message${n === 1 ? "" : "s"} waiting for approval`,
    detail: "Booking confirmations, reminders and painter texts the office chose to approve first. Nothing leaves until you say so.",
    since: now.toISOString(), dueAt: null,
    action: { label: n === 1 ? "Review" : "Review all", href: "/crm/messages/queue" },
  }, { valueCents: null, promisedToCustomer: false }, now)];
}

export function buildApprovalItem(queuedCount: number, now: Date): WorkItem[] {
  if (queuedCount <= 0) return [];
  const n = queuedCount;
  return [finish({
    key: itemKey("approval_pending", "campaign_queue", "campaign_messages", "pending"),
    kind: "approval_pending",
    accountId: null,
    subjectRef: { type: "campaign_queue", id: "campaign_messages" },
    title: `${n} campaign message${n === 1 ? "" : "s"} waiting for approval`,
    detail: "Nothing leaves until you say so. Approval re-runs the guard chain as of that second.",
    since: now.toISOString(),
    dueAt: null,
    action: { label: n === 1 ? "Review" : "Review all", href: "/crm/campaigns/queue" },
  }, { valueCents: null, promisedToCustomer: false }, now)];
}

// ---- source: unmapped_suburb (visit booking addendum A §4.1) -----------------

/** A row of `visit_unmapped_suburbs` with no `resolved_at`. */
export type UnmappedSuburbRow = {
  id: string;
  suburb: string;
  postcode: string;
  first_seen_at: string;
  last_seen_at: string;
  hits: number;
  last_estimate_id: string | null;
};

/**
 * One item per unknown Victorian suburb a customer typed. The fact is the row;
 * the item disappears when the suburb is added to the list in Settings (which
 * sets `resolved_at`). Due the next business morning — the customer went down
 * the request-a-time path and is waiting on a reply.
 */
export function buildUnmappedSuburbItems(rows: UnmappedSuburbRow[], now: Date): WorkItem[] {
  return rows.map((r) => {
    const where = `${r.suburb}${r.postcode ? ` ${r.postcode}` : ""}`;
    return finish({
      key: itemKey("unmapped_suburb", "event", r.id, "zone"),
      kind: "unmapped_suburb",
      accountId: null,
      subjectRef: r.last_estimate_id ? { type: "estimate", id: r.last_estimate_id } : { type: "event", id: r.id },
      since: r.first_seen_at,
      title: `Unmapped suburb: ${where}`,
      detail: `${r.hits === 1 ? "A customer" : `${r.hits} customers`} gave an address in ${where}, which is not in the visit zones list. Add it as a zone, pre-arranged or out of area so the next one gets an answer.`,
      dueAt: nextBusinessMorning(new Date(r.first_seen_at)).toISOString(),
      action: { label: "Add the suburb", href: "/settings#visit-zones" },
    }, { valueCents: null, promisedToCustomer: true }, now);
  });
}

// ---- source: visit_request + holidays_next_year (visit booking addendum A §4.4) --

/** A row of `visit_requests` with no `answered_at`. */
export type VisitRequestRow = {
  id: string;
  kind: "time" | "visit" | "call";
  account_id: string | null;
  estimate_id: string | null;
  zone: string;
  suburb: string | null;
  name: string;
  mobile: string | null;
  note: string | null;
  preferred_days: number[];
  time_of_day: string | null;
  created_at: string;
  due_at: string;
};

const DAY3 = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * One item per open request, due at the row's `due_at` — the end of the next
 * working day after it was made, public holidays excluded (R23, R33). Staff
 * answer it by offering a time, which books the slot and sets `answered_at`.
 */
export function buildVisitRequestItems(rows: VisitRequestRow[], now: Date): WorkItem[] {
  return rows.map((r) => {
    const where = [r.suburb, ZONE_WORDS[r.zone] ?? r.zone].filter(Boolean).join(", ");
    const prefs = r.kind === "time" && (r.preferred_days.length || r.time_of_day)
      ? ` — ${r.preferred_days.map((d) => DAY3[d] ?? "").filter(Boolean).join(" ")}${r.time_of_day ? `, ${r.time_of_day}` : ""}`
      : "";
    const title = r.kind === "call" ? `Call ${r.name} to finalise by phone` : r.kind === "visit" ? `Arrange a site visit — ${r.name}` : `Offer a visit time — ${r.name}`;
    return finish({
      key: itemKey("visit_request", "event", r.id, r.kind),
      kind: "visit_request",
      accountId: r.account_id,
      subjectRef: r.estimate_id ? { type: "estimate", id: r.estimate_id } : { type: "event", id: r.id },
      since: r.created_at,
      title,
      detail: [where, r.mobile, prefs ? `prefers${prefs}` : null, r.note].filter(Boolean).join(" · ") || "Reply within one working day",
      dueAt: r.due_at,
      action: { label: r.kind === "call" ? "Call" : "Offer a time", href: `/crm/visit-requests/${r.id}` },
    }, { valueCents: null, promisedToCustomer: true }, now);
  });
}

/** From 1 November, until next year's public holidays are in Settings → Booking rules. */
export function buildHolidaysItem(holidays: readonly string[], now: Date): WorkItem[] {
  if (!nextYearHolidaysMissing(holidays, now)) return [];
  const year = melbourneParts(now).y + 1;
  return [finish({
    key: itemKey("holidays_next_year", "event", `holidays-${year}`, "settings"),
    kind: "holidays_next_year",
    accountId: null,
    subjectRef: { type: "event", id: `holidays-${year}` },
    since: now.toISOString(),
    title: `Add the ${year} Victorian public holidays`,
    detail: "Booking rules has none for next year yet. Customers could book visits on a holiday and request replies would be due on one.",
    dueAt: null,
    action: { label: "Open Booking rules", href: "/settings#booking-rules" },
  }, { valueCents: null, promisedToCustomer: false }, now)];
}

// ---- source: Google Calendar (visit booking addendum A §4.6, S5) ----------------

export type DeclinedVisitRow = { id: string; account_id: string | null; estimate_id: string | null; starts_at: string; cancelled_at: string; cancel_reason: string | null; customer_name: string | null; suburb: string | null };
export type MovedVisitRow = { id: string; visit_id: string; staff_id: string; google_start: string; moved_seen_at: string; visit_start: string; account_id: string | null; estimate_id: string | null; customer_name: string | null; estimator_name: string | null };
export type GcalConnectionRow = { staff_id: string; google_email: string | null; sync_error: string | null; scopes: string | null; estimator_name: string | null };
export type ZoneEstimatorRow = { key: string; estimator_id: string | null; estimator_name: string | null };

const whenWords = (iso: string) => { const p = melbourneParts(new Date(iso)); const h = p.h % 12 || 12; return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][p.weekday]} ${p.d}/${p.m} ${h}:${String(p.min).padStart(2, "0")} ${p.h < 12 ? "am" : "pm"}`; };

/** R22: the guest declined. The visit is already cancelled and the slot reopened; the card says so until dismissed. */
export function buildDeclinedVisitItems(rows: DeclinedVisitRow[], now: Date): WorkItem[] {
  return rows.filter((r) => r.cancel_reason === "declined_invitation").map((r) => finish({
    key: itemKey("visit_declined", "visit", r.id, "declined"),
    kind: "visit_declined",
    accountId: r.account_id,
    subjectRef: { type: "visit", id: r.id },
    since: r.cancelled_at,
    title: `${r.customer_name || "A customer"} declined the visit — ${whenWords(r.starts_at)}`,
    detail: `The calendar invitation was declined, so the visit is cancelled and the time is free again${r.suburb ? ` (${r.suburb})` : ""}. Ring them if you want to rebook.`,
    dueAt: nextBusinessMorning(new Date(r.cancelled_at)).toISOString(),
    action: { label: "Open the estimate", href: r.estimate_id ? `/quote?id=${r.estimate_id}` : "/crm/diary" },
  }, { valueCents: null, promisedToCustomer: true }, now));
}

/** R27: moved in Google, unchanged here. Staff confirm with the customer, then move it on the Diary (or dismiss). */
export function buildMovedVisitItems(rows: MovedVisitRow[], now: Date): WorkItem[] {
  return rows.map((r) => finish({
    key: itemKey("visit_moved_in_google", "visit", r.visit_id, r.google_start),
    kind: "visit_moved_in_google",
    accountId: r.account_id,
    subjectRef: { type: "visit", id: r.visit_id },
    since: r.moved_seen_at,
    title: `${r.estimator_name || "The estimator"} moved ${r.customer_name || "a customer"}'s visit in Google — ${whenWords(r.visit_start)} → ${whenWords(r.google_start)}`,
    detail: "Nothing changed in the platform. Confirm the new time with the customer, then move the visit on the Diary so the invitation and the slot follow.",
    dueAt: addBusinessHours(new Date(r.moved_seen_at), 4).toISOString(),
    action: { label: "Open the Diary", href: "/crm/diary" },
  }, { valueCents: null, promisedToCustomer: true }, now));
}

/** 4.6: creating or updating events keeps failing for an estimator. */
export function buildGcalFailedItems(rows: GcalConnectionRow[], now: Date): WorkItem[] {
  return rows.filter((r) => r.sync_error).map((r) => finish({
    key: itemKey("gcal_sync_failed", "event", r.staff_id, "gcal"),
    kind: "gcal_sync_failed",
    accountId: null,
    subjectRef: { type: "event", id: r.staff_id },
    since: now.toISOString(),
    title: `Google Calendar sync is failing for ${r.estimator_name || r.google_email || "an estimator"}`,
    detail: `${r.sync_error}. Booked visits are safe in the platform; they are not reaching Google until this is fixed.`,
    dueAt: null,
    action: { label: "Open the Diary", href: "/crm/diary#gcal" },
  }, { valueCents: null, promisedToCustomer: false }, now));
}

/** 4.6: a zone whose estimator cannot be written to — customers there get the request path instead of the calendar. */
export function buildCalendarMissingItems(zones: ZoneEstimatorRow[], connections: GcalConnectionRow[], calendarRequired: boolean, now: Date): WorkItem[] {
  if (!calendarRequired) return [];
  const byStaff = new Map(connections.map((c) => [c.staff_id, c]));
  const seen = new Set<string>();
  const items: WorkItem[] = [];
  for (const z of zones) {
    if (!z.estimator_id || seen.has(z.estimator_id)) continue;
    const c = byStaff.get(z.estimator_id);
    const canWrite = !!c && typeof c.scopes === "string" && c.scopes.includes("calendar.events");
    if (canWrite) continue;
    seen.add(z.estimator_id);
    const zonesOf = zones.filter((x) => x.estimator_id === z.estimator_id).map((x) => x.key.replace("zone_", "Zone ")).join(", ");
    items.push(finish({
      key: itemKey("estimator_calendar_missing", "event", z.estimator_id, c ? "scope" : "none"),
      kind: "estimator_calendar_missing",
      accountId: null,
      subjectRef: { type: "event", id: z.estimator_id },
      since: now.toISOString(),
      title: `${z.estimator_name || "An estimator"}'s Google Calendar is ${c ? "connected without permission to write visits" : "not connected"}`,
      detail: `Customers in ${zonesOf} cannot book a time until it is; they are offered a request instead. ${c ? "Reconnect" : "Connect"} Google Calendar on the Diary.`,
      dueAt: null,
      action: { label: c ? "Reconnect" : "Connect", href: "/crm/diary#gcal" },
    }, { valueCents: null, promisedToCustomer: false }, now));
  }
  return items;
}

// ---- assembly --------------------------------------------------------------

function finish(
  // `valueCents` is omitted with the derived fields: callers pass it in
  // `extra`, where `priorityOf` already needed it, so it is stated once.
  partial: Omit<WorkItem, "bucket" | "priority" | "valueCents">,
  extra: { valueCents: number | null; promisedToCustomer: boolean },
  now: Date,
): WorkItem {
  return {
    ...partial,
    bucket: bucketFor(partial.dueAt, now),
    valueCents: extra.valueCents,
    priority: priorityOf({
      kind: partial.kind,
      valueCents: extra.valueCents,
      overdueDays: overdueDays(partial.dueAt, now),
      promisedToCustomer: extra.promisedToCustomer,
    }),
  };
}

export type Dismissal = { item_key: string; until: string | null };

/** A dismissal suppresses that exact key until `until`, or for good. A re-fire
 *  under a new discriminator is a new key and comes straight back — §3.7. */
export function applyDismissals(items: WorkItem[], dismissals: Dismissal[], now: Date): WorkItem[] {
  const active = new Set(
    dismissals.filter((d) => d.until == null || new Date(d.until) > now).map((d) => d.item_key),
  );
  return items.filter((i) => !active.has(i.key));
}

const BUCKET_ORDER: Record<WorkItemBucket, number> = { overdue: 0, today: 1, waiting: 2 };

export function sortItems(items: WorkItem[]): WorkItem[] {
  return [...items].sort((a, b) =>
    BUCKET_ORDER[a.bucket] - BUCKET_ORDER[b.bucket]
    || b.priority - a.priority
    || a.since.localeCompare(b.since),
  );
}

export type WorkQueue = {
  items: WorkItem[];
  counts: {
    total: number;
    byBucket: Record<WorkItemBucket, number>;
    byGroup: Record<Exclude<FilterGroup, "all">, number>;
    /** P7: sources whose read hit its cap this run — never a silent truncation. */
    truncated: string[];
  };
};

export function assembleQueue(raw: WorkItem[], dismissals: Dismissal[], now: Date, truncated: string[] = []): WorkQueue {
  const items = sortItems(applyDismissals(raw, dismissals, now));
  const byBucket: WorkQueue["counts"]["byBucket"] = { overdue: 0, today: 0, waiting: 0 };
  const byGroup: WorkQueue["counts"]["byGroup"] = { messages: 0, followups: 0, approvals: 0, money: 0 };
  for (const i of items) {
    byBucket[i.bucket] += 1;
    byGroup[GROUP_OF_KIND[i.kind]] += 1;
  }
  return { items, counts: { total: items.length, byBucket, byGroup, truncated } };
}

/** P7: "mine" = my customers and anyone nobody owns; "all" = the team's queue. */
export function scopeItems(items: WorkItem[], who: "mine" | "all", userId: string | null): WorkItem[] {
  if (who === "all" || !userId) return items;
  return items.filter((i) => !i.ownerId || i.ownerId === userId);
}

/** P7: items for one customer sit together — the lead card and the rest under it. */
export function groupByAccount(items: WorkItem[]): Array<{ lead: WorkItem; rest: WorkItem[] }> {
  const out: Array<{ lead: WorkItem; rest: WorkItem[] }> = [];
  const seen = new Map<string, number>();
  for (const i of items) {
    const key = i.accountId ?? `item:${i.key}`;
    const at = seen.get(key);
    if (at == null) { seen.set(key, out.length); out.push({ lead: i, rest: [] }); }
    else out[at].rest.push(i);
  }
  return out;
}

// ---- change requests (assistant S6) ------------------------------------------

export type ChangeRequestRow = {
  id: string; estimate_id: string; created_at: string;
  payload: { text?: string; areaId?: number | null } | null;
  estimates: { account_id: string | null; title: string | null } | null;
};
export type StaffReplyRow = { estimate_id: string; created_at: string };

/** A change asked for through the assistant on a sent estimate is open until
 *  staff reply in the estimate's thread after it. One item per request. */
export function buildChangeRequestItems(rows: ChangeRequestRow[], staffReplies: StaffReplyRow[], now: Date): WorkItem[] {
  const out: WorkItem[] = [];
  for (const r of rows) {
    const answered = staffReplies.some((m) => m.estimate_id === r.estimate_id && m.created_at > r.created_at);
    if (answered) continue;
    const text = (r.payload?.text ?? "").trim();
    const dueAt = new Date(new Date(r.created_at).getTime() + 24 * 3_600_000).toISOString();
    out.push({
      key: itemKey("change_request", "estimate", r.estimate_id, r.id.slice(0, 8)),
      kind: "change_request",
      accountId: r.estimates?.account_id ?? null,
      subjectRef: { type: "estimate", id: r.estimate_id },
      title: `Change requested on ${r.estimates?.title?.trim() || "an estimate"}`,
      detail: text ? `"${text.slice(0, 140)}"` : "Asked through the assistant.",
      since: r.created_at,
      dueAt,
      bucket: bucketFor(dueAt, now),
      valueCents: null,
      priority: priorityOf({ kind: "change_request", promisedToCustomer: true, overdueDays: overdueDays(dueAt, now), valueCents: null }),
      action: { label: "Reprice", href: `/quote?id=${r.estimate_id}&mode=revision` },
    });
  }
  return out;
}

// ---- live-chat handoffs (assistant S7) -------------------------------------------

export type HandoffQueueRow = {
  id: string; conversation_id: string; reason: string; status: string; requested_at: string; escalated_at: string | null; claimed_by: string | null;
  agent_conversations: { account_id: string | null; estimate_id: string | null; accounts?: { name: string | null; email: string } | null } | null;
};

/** One card per open handoff. Past the SLA it escalates — overdue,
 *  promised-to-customer priority. A claimed chat stays in the queue (the
 *  person is live) until it is resolved.
 *  Tom, 7 Sep (item 1): "X is waiting for a person — Claim / Log" read as a
 *  riddle. The card now says who asked, where they are, and what to do. */
export function buildHandoffItems(rows: HandoffQueueRow[], now: Date, slaSeconds = 180): WorkItem[] {
  return rows.filter((r) => ["requested", "claimed", "active"].includes(r.status)).map((r) => {
    const acct = r.agent_conversations?.accounts ?? null;
    const who = acct?.name?.trim() || acct?.email || "A customer";
    const dueAt = new Date(new Date(r.requested_at).getTime() + slaSeconds * 1000).toISOString();
    const live = r.status !== "requested";
    return {
      key: itemKey("handoff_requested", "thread", r.conversation_id, r.id.slice(0, 8)),
      kind: "handoff_requested",
      accountId: r.agent_conversations?.account_id ?? null,
      subjectRef: { type: "thread", id: r.conversation_id },
      title: live ? `Live chat with ${who}` : `${who} wants to talk to a person`,
      detail: live
        ? "You're in this chat — keep answering until it's sorted."
        : `They asked in the website chat (${r.reason.replace(/_/g, " ")}) and are waiting right now — open the chat and answer them.${r.escalated_at ? " Past the 3-minute promise." : ""}`,
      since: r.requested_at,
      dueAt: live ? null : dueAt,
      // A live-chat SLA is minutes, not days: past due IS overdue, today.
      bucket: live ? "today" : new Date(dueAt).getTime() <= now.getTime() ? "overdue" : "today",
      valueCents: null,
      priority: priorityOf({ kind: "handoff_requested", promisedToCustomer: true, overdueDays: r.escalated_at ? 1 : overdueDays(dueAt, now), valueCents: null }),
      action: { label: live ? "Open chat" : "Answer the chat", href: `/crm/chat/${r.conversation_id}` },
    };
  });
}

// ---- source: estimate_lapsed (CRM v2 P1, decision 8.11) --------------------

export type LapsedEventRow = {
  id: string; account_id: string; estimate_id: string | null; occurred_at: string;
  payload: { totalCents?: number; sentAt?: string | null; validUntil?: string | null } | null;
  /** The estimate as it is NOW: re-sent means the item is gone. */
  estimates: { status: string; title: string | null; viewed_at: string | null; office_mark?: string | null } | null;
};

/**
 * A quote lapsed and nobody has decided what that means. The item dies when
 * somebody contacts the customer after the lapse, when the estimate is no
 * longer expired (re-sent, accepted), or when it is dismissed with a reason.
 * Due two days after the lapse — it is not urgent, it is a decision.
 */
export function buildLapsedItems(rows: LapsedEventRow[], attempts: ContactEventRow[], accountNames: Map<string, string>, now: Date): WorkItem[] {
  const items: WorkItem[] = [];
  for (const ev of rows) {
    if (ev.estimates && ev.estimates.status !== "expired") continue;
    // Tom, 3 Dec 2026: an estimate the office marked "Not interested" is not a decision waiting on anyone.
    if (chasingStopped(ev.estimates?.office_mark)) continue;
    const touched = attempts.some((a) => a.account_id === ev.account_id && a.occurred_at > ev.occurred_at);
    if (touched) continue;
    const who = accountNames.get(ev.account_id) ?? "A customer";
    const cents = ev.payload?.totalCents ?? null;
    const sentAt = ev.payload?.sentAt ?? null;
    const sentDays = sentAt ? Math.floor((now.getTime() - new Date(sentAt).getTime()) / 86_400_000) : null;
    const detail = [
      cents != null && cents > 0 ? money(cents) : null,
      sentDays != null ? `sent ${sentDays}d ago` : null,
      ev.estimates?.viewed_at ? "was opened" : "never opened",
      "chase, re-send, or mark lost",
    ].filter(Boolean).join(" · ");
    items.push(finish({
      key: itemKey("estimate_lapsed", "estimate", ev.estimate_id ?? ev.id, "decide"),
      kind: "estimate_lapsed",
      accountId: ev.account_id,
      subjectRef: { type: "estimate", id: ev.estimate_id ?? ev.id },
      title: `${who}'s quote lapsed`,
      detail,
      since: ev.occurred_at,
      dueAt: new Date(new Date(ev.occurred_at).getTime() + 2 * 86_400_000).toISOString(),
      action: { label: "Decide", href: `/crm/customers/${ev.account_id}` },
    }, { valueCents: cents, promisedToCustomer: false }, now));
  }
  return items;
}

const isWarmOrHot = (t: string | null | undefined) => t === "hot" || t === "warm";

// ---- source: followup_due — a quote out with the customer, gone quiet (Tom, 15 Sep) ----

export type QuietQuoteRow = {
  id: string; title: string | null; account_id: string; status: string;
  sent_at: string | null; created_at: string; viewed_at: string | null; total_cents: number | null;
  /** estimates.source — an Airtable history quote ('airtable') is only chased for a hot or warm customer (Tom, 16 Sep 2026). */
  source?: string | null;
  /** estimates.office_mark (20270324) — 'not_interested' is a job we do not want, so it is never chased (Tom, 3 Dec 2026). */
  office_mark?: string | null;
};

/** The event types that count as a person following up — one list, shared by
 *  the lapsed and quiet-quote sources so "we chased" means the same thing twice. */
export const CHASE_EVENT_TYPES = ["call_connected", "call_no_answer", "message_left", "estimate_sent", "sms_reply"] as const;

/**
 * Tom, 15 Sep: "ensure sent quote reminders go into the CRM to be followed
 * up — I can't see all of them in there." They weren't there: `followup_due`
 * was registered (weight, group, key shape, tests) and never given a source,
 * so the only sent quote Today ever showed was one that had already LAPSED.
 * The board's "Chase due" flag (lib/crm/stage.ts) knew the rule; the queue
 * did not.
 *
 * The rule is the board's, from Settings → CRM: a quote nobody has opened is
 * chased after `chaseUnopenedDays`; an opened one after `chaseOpenedDays`.
 * "Quiet" is measured from the LAST touch — the send, or the most recent
 * logged call / message after it — so chasing resets the clock and the item
 * comes back if the customer stays silent. Each cycle is a new fact and a
 * new key (`quiet-<anchor day>`), so a dismissal of one round never silences
 * the next (§3.7). At `goingColdDays` the key escalates to `cold-…`.
 *
 * One item per customer — the newest sent quote — because three revisions
 * to the same person are one follow-up, not three. Automated campaign
 * messages are deliberately NOT a touch: a reminder email going out is why
 * the item exists, not a reason for it to leave.
 */
export function buildQuietQuoteItems(
  rows: QuietQuoteRow[], attempts: ContactEventRow[], names: Map<string, string>,
  thresholds: Pick<CrmThresholds, "chaseUnopenedDays" | "chaseOpenedDays" | "goingColdDays">, now: Date,
  /** accounts.temperature by account — only read for imported history quotes. */
  temperature: Map<string, string | null> = new Map(),
  /** Tom, 7 Oct 2026: the account's latest acceptance. A quote sent before the
   *  customer said yes to one (an alternative, an earlier revision) is answered,
   *  not quiet — no follow-up. A quote sent AFTER the acceptance is a new job and
   *  is chased as before. */
  acceptedAt: Map<string, string> = new Map(),
): WorkItem[] {
  const items: WorkItem[] = [];
  const newestByAccount = new Map<string, QuietQuoteRow>();
  for (const r of rows) {
    if (r.status !== "sent" || !r.account_id) continue;
    // Tom, 3 Dec 2026: marked "Not interested" — dropped BEFORE the newest-per-customer pick, so an
    // older quote to the same customer that we do still want is chased as usual.
    if (chasingStopped(r.office_mark)) continue;
    if (answeredByAcceptance(acceptedAt, r.account_id, r.sent_at ?? r.created_at)) continue;
    // Tom, 16 Sep 2026: the 210 open quotes brought across from Airtable raise
    // a card only where the customer is hot or warm ("in negotiation" is hot
    // in the pack); a cold or unrated one waits until somebody touches it.
    if (r.source === "airtable" && !isWarmOrHot(temperature.get(r.account_id))) continue;
    const at = r.sent_at ?? r.created_at;
    const have = newestByAccount.get(r.account_id);
    if (!have || at > (have.sent_at ?? have.created_at)) newestByAccount.set(r.account_id, r);
  }
  for (const r of newestByAccount.values()) {
    const sentAt = r.sent_at ?? r.created_at;
    const lastTouch = attempts
      .filter((a) => a.account_id === r.account_id && a.occurred_at > sentAt)
      .reduce<string>((m, a) => (a.occurred_at > m ? a.occurred_at : m), sentAt);
    const quietDays = Math.floor((now.getTime() - new Date(lastTouch).getTime()) / 86_400_000);
    const opened = r.viewed_at != null;
    const threshold = opened ? thresholds.chaseOpenedDays : thresholds.chaseUnopenedDays;
    if (quietDays < threshold) continue;
    const cold = quietDays >= thresholds.goingColdDays;
    const sentDays = Math.floor((now.getTime() - new Date(sentAt).getTime()) / 86_400_000);
    const who = names.get(r.account_id) ?? "A customer";
    const cents = r.total_cents ?? null;
    const detail = [
      cents != null && cents > 0 ? money(cents) : null,
      `sent ${sentDays}d ago`,
      opened ? "opened" : "never opened",
      // The send's own crm_event lands a moment after sent_at; that is the send, not a chase.
      new Date(lastTouch).getTime() - new Date(sentAt).getTime() < 3_600_000 ? "no follow-up since" : `last contact ${quietDays}d ago`,
      cold ? "going cold" : null,
    ].filter(Boolean).join(" · ");
    items.push(finish({
      key: itemKey("followup_due", "estimate", r.id, `${cold ? "cold" : "quiet"}-${melbourneDay(new Date(lastTouch)).replace(/-/g, "")}`),
      kind: "followup_due",
      accountId: r.account_id,
      subjectRef: { type: "estimate", id: r.id },
      title: cold ? `${who}'s quote is going cold` : `${who} — quote sent, no reply`,
      detail,
      since: lastTouch,
      dueAt: new Date(new Date(lastTouch).getTime() + threshold * 86_400_000).toISOString(),
      action: { label: "Follow up", href: `/crm/customers/${r.account_id}` },
    }, { valueCents: cents, promisedToCustomer: false }, now));
  }
  return items;
}

// ---- source: hours_to_confirm — a handover job with no per-area hours (16 Sep) ----

export type HoursPendingRow = { id: string; title: string | null; account_id: string | null; accepted_at: string | null; created_at: string; total_cents: number | null; external_ref: { quote_no?: unknown; hours_pending?: unknown } | null };

/** One item per signed job whose feed carried no per-area hours (brief C1). The
 *  key is the estimate, so the item leaves the moment the hours are typed and
 *  `hours_pending` is cleared. */
export function buildHoursPendingItems(rows: HoursPendingRow[], now: Date): WorkItem[] {
  return rows.filter((r) => r.external_ref?.hours_pending === true).map((r) => {
    const since = r.accepted_at ?? r.created_at;
    const quote = typeof r.external_ref?.quote_no === "string" ? r.external_ref.quote_no : "";
    return finish({
      key: itemKey("hours_to_confirm", "estimate", r.id, "pending"),
      kind: "hours_to_confirm",
      accountId: r.account_id,
      subjectRef: { type: "estimate", id: r.id },
      title: `${r.title || "A signed job"} — hours to confirm`,
      detail: [quote ? `PaintScout quote ${quote}` : null, r.total_cents ? money(r.total_cents) : null, "arrived from Airtable with no per-area hours"].filter(Boolean).join(" · "),
      since,
      dueAt: since,
      action: { label: "Type the hours", href: `/quote?id=${r.id}` },
    }, { valueCents: r.total_cents ?? null, promisedToCustomer: false }, now);
  });
}

// ---- source: messages (CRM v2 P3) ------------------------------------------

export type InboundMessageRow = {
  id: string; account_id: string | null; channel: string; subject: string | null; body: string;
  from_address: string | null; occurred_at: string; read_at: string | null;
};
/** Dashboard 0b: an automation's chase is outbound but not a reply — the customer is still waiting. */
export type OutboundTouchRow = { account_id: string; occurred_at: string; sender_role: string | null };

const MESSAGE_OVERDUE_HOURS = 4;   // ⚑7.8 — a customer message waits four hours, an unmatched one a day
const excerpt = (m: InboundMessageRow) => (m.subject?.trim() || m.body.replace(/\s+/g, " ").trim()).slice(0, 120) || "(no text)";

/**
 * A customer wrote to us and nobody has written back. Answered = an outbound
 * message to that account after it (any channel), or a logged call after it.
 * An inbound message with no customer is a different item: attach it.
 */
export function buildMessageItems(
  inbound: InboundMessageRow[], outbound: OutboundTouchRow[], attempts: ContactEventRow[], names: Map<string, string>, now: Date,
  overdueHours: number = MESSAGE_OVERDUE_HOURS,
): WorkItem[] {
  const items: WorkItem[] = [];
  for (const m of inbound) {
    if (!m.account_id) {
      items.push(finish({
        key: itemKey("message_unmatched", "thread", m.id, "attach"),
        kind: "message_unmatched",
        accountId: null,
        subjectRef: { type: "thread", id: m.id },
        title: `A ${m.channel === "sms" ? "text" : m.channel} from ${m.from_address ?? "an unknown sender"}`,
        detail: `${excerpt(m)} · not matched to a customer yet`,
        since: m.occurred_at,
        dueAt: new Date(new Date(m.occurred_at).getTime() + 24 * 3_600_000).toISOString(),
        action: { label: "Attach", href: `/crm/messages/${m.id}` },
      }, { valueCents: null, promisedToCustomer: false }, now));
      continue;
    }
    const answered = outbound.some((o) => o.account_id === m.account_id && o.occurred_at > m.occurred_at && o.sender_role !== "system" && o.sender_role !== "assistant")
      || attempts.some((a) => a.account_id === m.account_id && a.occurred_at > m.occurred_at);
    if (answered) continue;
    const who = names.get(m.account_id) ?? "A customer";
    items.push(finish({
      key: itemKey("message_unanswered", "thread", m.id, "reply"),
      kind: "message_unanswered",
      accountId: m.account_id,
      subjectRef: { type: "thread", id: m.id },
      title: `${who} sent a ${m.channel === "sms" ? "text" : m.channel === "portal" ? "message" : m.channel}`,
      detail: excerpt(m),
      since: m.occurred_at,
      dueAt: new Date(new Date(m.occurred_at).getTime() + overdueHours * 3_600_000).toISOString(),
      action: { label: "Reply", href: `/crm/customers/${m.account_id}#messages` },
    }, { valueCents: null, promisedToCustomer: false }, now));
  }
  return items;
}

// ---- source: delay_ended (CRM v2 P4) ---------------------------------------

export type DelayedAccountRow = { id: string; name: string | null; email: string | null; phone: string | null; state_until: string | null; state_note: string | null; state_reason: string | null };

/** "Not until March" — and it is March. The item lives until someone sets a
 *  new state (or a new date); the note is the whole point of it. */
export function buildDelayEndedItems(rows: DelayedAccountRow[], now: Date): WorkItem[] {
  return rows.filter((r) => r.state_until && new Date(r.state_until) <= now).map((r) => finish({
    key: itemKey("delay_ended", "account", r.id, r.state_until!.slice(0, 10)),
    kind: "delay_ended",
    accountId: r.id,
    subjectRef: { type: "account", id: r.id },
    title: `${r.name || r.email || r.phone || "A customer"} — the delay is up`,
    detail: r.state_note || r.state_reason || "No note was left when it was delayed — open the record and decide.",
    since: r.state_until!,
    dueAt: r.state_until!,
    action: { label: "Open", href: `/crm/customers/${r.id}` },
  }, { valueCents: null, promisedToCustomer: Boolean(r.state_note) }, now));
}

/** Nothing about a do-not-contact, archived, or still-delayed customer belongs
 *  in Today (deep dive §4.5). Their items are dropped here, in one place. */
export function suppressQuiet(items: WorkItem[], quietAccountIds: Set<string>): WorkItem[] {
  return items.filter((i) => !i.accountId || !quietAccountIds.has(i.accountId) || i.kind === "delay_ended");
}

/** Tom, 3 Dec: "anything marked as lost to auto delete follow ups from the system".
 *  A lost customer's chase cards go — the reminder, the quiet quote, the lapsed
 *  estimate. Anything THEY start (a message, a callback request, a new wizard
 *  session) still shows: lost means we stopped chasing, not that we stopped listening. */
export const LOST_DROPS: ReadonlySet<WorkItemKind> = new Set<WorkItemKind>(["followup_due", "snooze_expired", "estimate_lapsed"]);
export function suppressLost(items: WorkItem[], lostAccountIds: Set<string>): WorkItem[] {
  return items.filter((i) => !i.accountId || !lostAccountIds.has(i.accountId) || !LOST_DROPS.has(i.kind));
}

// ---- the loader ------------------------------------------------------------


/**
 * P7: an `in` list of uuids is a URL, and ~400 of them is a 15 KB URL the
 * request layer refuses (found on the P5 rebuild). Every id-keyed read here
 * goes in slices; a source that hands over 500 invoices still reads its
 * payments.
 */
/**
 * The slicing itself now lives in lib/supabase/inSlices.ts, so Invoicing gets
 * the same protection — 16 Sep 2026: its payments read had exactly the long-URL
 * bug this helper was written for, and no slicing. This wrapper keeps the
 * queue's own signature, rows only.
 *
 * ⚚ It still DROPS a refused slice's error, which is the queue's existing
 * behaviour and not something to change blind: a work item that quietly loses
 * its payments understates what needs chasing. Worth revisiting with the
 * unchecked-read audit (CLAUDE.md), not inside an invoicing fix.
 */
async function inSlices<T>(ids: string[], run: (slice: string[]) => PromiseLike<{ data: T[] | null; error?: { message: string } | null }>): Promise<T[]> {
  const { rows } = await sliceRead<T>(ids, run);
  return rows;
}

/**
 * Every read is bounded and indexed; no source may scan a table. The caps are
 * generous against today's volumes (5 accounts, 25 estimates) and the 2A.10
 * performance gate re-tests them at 25,000 accounts.
 *
 * Sources not yet feeding the registry (§5, 2A.9): visit_rebook waits on visit booking;
 * variation_pending, signoff_due, broadcast_incomplete and consent_missing
 * arrive with their modules. Each is one function plus a call here — never a
 * change to the queue itself.
 */
/** The joined shapes PostgREST returns for the S5 reads, flattened. A moved event only counts while the visit is still booked. */
function movedRows(rows: unknown[], visits: Array<{ id: string; starts_at: string; status: string; account_id: string | null; estimate_id: string | null; customer_name: string | null }>): MovedVisitRow[] {
  const byId = new Map(visits.map((v) => [v.id, v]));
  const out: MovedVisitRow[] = [];
  for (const raw of rows as Array<{ id: string; ref_id: string; staff_id: string; google_start: string | null; moved_seen_at: string | null; profiles?: { name?: string | null } | null }>) {
    const v = byId.get(raw.ref_id);
    if (!raw.google_start || !raw.moved_seen_at || !v || v.status !== "booked") continue;
    if (Math.abs(new Date(raw.google_start).getTime() - new Date(v.starts_at).getTime()) < 60_000) continue;
    out.push({ id: raw.id, visit_id: raw.ref_id, staff_id: raw.staff_id, google_start: raw.google_start, moved_seen_at: raw.moved_seen_at, visit_start: v.starts_at, account_id: v.account_id, estimate_id: v.estimate_id, customer_name: v.customer_name, estimator_name: raw.profiles?.name ?? null });
  }
  return out;
}
function connRows(rows: unknown[]): GcalConnectionRow[] {
  return (rows as Array<{ staff_id: string; google_email: string | null; sync_error: string | null; scopes: string | null; profiles?: { name?: string | null } | null }>)
    .map((r) => ({ staff_id: r.staff_id, google_email: r.google_email, sync_error: r.sync_error, scopes: r.scopes, estimator_name: r.profiles?.name ?? null }));
}

/** Booked jobs whose last day is within the last fortnight — the rows the check-in planner reads. */
async function readJobCheckinRows(supabase: SupabaseClient, now: Date): Promise<{ rows: JobCheckinRow[]; error: string | null }> {
  const res = await realOnly(supabase.from("work_orders")
    .select("id, wo_ref, stage, start_date, end_date, wo_snapshot, estimates(account_id, accepted_name, title), contractors(company_name, works_saturday, works_sunday, profiles(name))"))
    .not("start_date", "is", null).not("end_date", "is", null).neq("stage", "offered")
    .gte("end_date", melbourneDatePlus(now, -14))
    .lte("start_date", melbourneDatePlus(now, 0))
    .order("start_date", { ascending: true }).limit(300);
  if (res.error) return { rows: [], error: res.error.message };
  return { rows: (res.data ?? []) as unknown as JobCheckinRow[], error: null };
}

/**
 * The PC-homed slice of the one queue, for PC Command (Tom, 6 Oct 2026): the
 * customer check-ins and after-job calls, with the same dismissals Today
 * honours. Two bounded reads, no evaluator fan-out — the console does not
 * need the messages, invoices or wizard sessions to list its calls.
 *
 * A failed read is a line the screen can show, never an empty list.
 */
// Standards Step 2's "has not signed the finish standards" card was retired
// from PC Command on 19 Oct 2026 (Tom: "remove the reminders in PC command for
// painter not signing finish standards"). The reminder TEXTS (the standards
// sweep) and the Contractors tab's "Not signed" count are untouched; the kind
// stays declared so old dismissal keys and the CRM tag map still type.

/**
 * The sends that answer an open desk-check ask (Tom, 8 Oct — see
 * `deskCheckAnswered`). Two bounded, indexed reads, sliced, both from the
 * oldest open ask onward:
 *   · 'sent' events on the asked-about estimates (estimate_events_estimate_idx)
 *     — a re-send after the ask counts even though `sent_at` keeps the first;
 *   · estimates of the same customers sent since (estimates_account_idx).
 * A failed read returns its error and NO sends, so the cards stay up rather
 * than vanishing on a refused query.
 */
async function readDeskCheckSends(supabase: SupabaseClient, rows: DeskCheckRow[]): Promise<{ sends: DeskCheckSend[]; error: string | null }> {
  if (!rows.length) return { sends: [], error: null };
  const oldest = rows.reduce((m, r) => (r.requested_at < m ? r.requested_at : m), rows[0].requested_at);
  const estimateIds = [...new Set(rows.map((r) => r.estimate_id))];
  const accountIds = [...new Set(rows.map((r) => r.estimates?.account_id).filter((x): x is string => !!x))];
  const accountOf = new Map(rows.map((r) => [r.estimate_id, r.estimates?.account_id ?? null]));
  const [events, others] = await Promise.all([
    sliceRead<{ estimate_id: string; created_at: string }>(estimateIds, (ids) => supabase.from("estimate_events")
      .select("estimate_id, created_at").eq("type", "sent").gte("created_at", oldest).in("estimate_id", ids)),
    sliceRead<{ id: string; account_id: string | null; sent_at: string | null }>(accountIds, (ids) => realOnly(supabase.from("estimates")
      .select("id, account_id, sent_at")).gte("sent_at", oldest).in("account_id", ids)),
  ]);
  const error = events.error ?? others.error;
  // Surfaced through `counts.truncated` by the caller, like every other source here.
  if (error) return { sends: [], error: error.message ?? "read failed" };
  return {
    sends: [
      ...events.rows.map((e) => ({ estimateId: e.estimate_id, accountId: accountOf.get(e.estimate_id) ?? null, at: e.created_at })),
      ...others.rows.filter((e) => e.sent_at).map((e) => ({ estimateId: e.id, accountId: e.account_id, at: e.sent_at as string })),
    ],
    error: null,
  };
}
/**
 * Call backs (brief §8), each trigger exactly one card that clears itself:
 *   · walkthrough_flagged — the customer flagged an area and nobody has put
 *     it right, withdrawn the flag or logged a call back: "Is a call back
 *     required?" Critical once the flag's day has passed unsigned.
 *   · callback_unbooked — open with no return visit: book it.
 *   · callback_visit_soon — the visit is today or tomorrow: view the job.
 *   · callback_fixed — the painter marked it fixed: confirm and close.
 */
export type CallbackQueueRow = {
  id: string; workOrderId: string; status: string; source: string; description: string; createdAt: string; fixedAt: string | null;
  visit: { start: string; end: string } | null; woRef: string; where: string; painter: string | null;
};
export type FlaggedWalkthroughRow = { workOrderId: string; woRef: string; where: string; painter: string | null; areas: string[]; flaggedAt: string };

export function buildWoCallbackItems(callbacks: readonly CallbackQueueRow[], flagged: readonly FlaggedWalkthroughRow[], now: Date): WorkItem[] {
  const items: WorkItem[] = [];
  const today = MELB_DAY_KEY.format(now);
  const tomorrow = MELB_DAY_KEY.format(new Date(now.getTime() + 86_400_000));
  for (const f of flagged) {
    const flaggedDay = MELB_DAY_KEY.format(new Date(f.flaggedAt));
    items.push(finish({
      key: itemKey("walkthrough_flagged", "work_order", f.workOrderId, flaggedDay),
      kind: "walkthrough_flagged", accountId: null, subjectRef: { type: "work_order", id: f.workOrderId },
      title: `Walk-through flagged ${f.areas.length === 1 ? "an area" : `${f.areas.length} areas`} at ${f.where}`,
      detail: `${f.woRef}${f.painter ? ` · ${f.painter}` : ""} · ${f.areas.join(", ")}. Is a call back required? Fixed and signed today is a pass after a fix.${flaggedDay < today ? " Not signed by the end of that day." : ""}`,
      since: f.flaggedAt,
      // Due at the end of the flag's day: past it, the card is overdue (critical).
      dueAt: melbInstant(flaggedDay, 18).toISOString(),
      action: { label: "Is a call back required?", href: `/pc/wo/${f.workOrderId}?callback=walkthrough_fail#callbacks` },
    }, { valueCents: null, promisedToCustomer: true }, now));
  }
  for (const c of callbacks) {
    const who = `${c.woRef}${c.painter ? ` · ${c.painter}` : ""}`;
    if (c.status === "fixed") {
      items.push(finish({
        key: itemKey("callback_fixed", "work_order", c.workOrderId, c.id),
        kind: "callback_fixed", accountId: null, subjectRef: { type: "work_order", id: c.workOrderId },
        title: `${c.painter ?? "The painter"} marked the call back at ${c.where} fixed`,
        detail: `${who} · ${c.description || "no description"}. Confirm it and close the call back — invoice chasing resumes when you do.`,
        since: c.fixedAt ?? c.createdAt, dueAt: nextBusinessMorning(new Date(c.fixedAt ?? c.createdAt)).toISOString(),
        action: { label: "Confirm and close", href: `/pc/wo/${c.workOrderId}#callbacks` },
      }, { valueCents: null, promisedToCustomer: true }, now));
      continue;
    }
    if (!c.visit) {
      items.push(finish({
        key: itemKey("callback_unbooked", "work_order", c.workOrderId, c.id),
        kind: "callback_unbooked", accountId: null, subjectRef: { type: "work_order", id: c.workOrderId },
        title: `Call back at ${c.where} has no return visit booked`,
        detail: `${who} · ${c.description || "no description"}. Book the visit in the painter's scheduler.`,
        since: c.createdAt, dueAt: nextBusinessMorning(new Date(c.createdAt)).toISOString(),
        action: { label: "Book the visit", href: `/pc/wo/${c.workOrderId}#callbacks` },
      }, { valueCents: null, promisedToCustomer: true }, now));
      continue;
    }
    if (c.visit.start === today || c.visit.start === tomorrow) {
      items.push(finish({
        key: itemKey("callback_visit_soon", "work_order", c.workOrderId, `${c.id}:${c.visit.start}`),
        kind: "callback_visit_soon", accountId: null, subjectRef: { type: "work_order", id: c.workOrderId },
        title: `Call back visit ${c.visit.start === today ? "today" : "tomorrow"}: ${c.where}`,
        detail: `${who} · ${c.description || "no description"}.`,
        since: c.createdAt, dueAt: null,
        action: { label: "View job", href: `/pc/wo/${c.workOrderId}#callbacks` },
      }, { valueCents: null, promisedToCustomer: false }, now));
    }
  }
  return items;
}

async function readCallbackRows(supabase: SupabaseClient): Promise<{ callbacks: CallbackQueueRow[]; flagged: FlaggedWalkthroughRow[]; error: string | null }> {
  const [cbRes, flagRes] = await Promise.all([
    realOnly(supabase.from("wo_callbacks")
      .select("id, work_order_id, status, source, description, created_at, fixed_at, wo_appointments(start_date, end_date), work_orders(wo_ref, wo_snapshot, contractors(company_name, profiles(name)))"))
      .in("status", ["open", "booked", "fixed"]).order("created_at").limit(300),
    realOnly(supabase.from("wo_signoff")
      .select("work_order_id, areas, work_orders(wo_ref, stage, wo_snapshot, contractors(company_name, profiles(name)))"))
      .is("signed_at", null).not("evidence_pack_sent_at", "is", null).limit(300),
  ]);
  if (cbRes.error) return { callbacks: [], flagged: [], error: cbRes.error.code === "42P01" ? "call backs are not switched on yet (migration 20270226)" : cbRes.error.message };
  if (flagRes.error) return { callbacks: [], flagged: [], error: flagRes.error.message };
  type WoBit = { wo_ref: string; stage?: string; wo_snapshot: { jobAddress?: string; jobTitle?: string } | null; contractors: { company_name: string | null; profiles: { name: string | null } | null } | null } | null;
  const nameOf = (w: WoBit) => w?.contractors?.profiles?.name || w?.contractors?.company_name || null;
  const whereOf = (w: WoBit) => w?.wo_snapshot?.jobAddress || w?.wo_snapshot?.jobTitle || w?.wo_ref || "the job";
  const callbacks = ((cbRes.data ?? []) as unknown as { id: string; work_order_id: string; status: string; source: string; description: string; created_at: string; fixed_at: string | null; wo_appointments: { start_date: string; end_date: string } | null; work_orders: WoBit }[])
    .map((r) => ({ id: r.id, workOrderId: r.work_order_id, status: r.status, source: r.source, description: r.description, createdAt: r.created_at, fixedAt: r.fixed_at,
      visit: r.wo_appointments ? { start: r.wo_appointments.start_date, end: r.wo_appointments.end_date } : null,
      woRef: r.work_orders?.wo_ref ?? "", where: whereOf(r.work_orders), painter: nameOf(r.work_orders) }));
  const openWalkthroughCallback = new Set(callbacks.filter((c) => c.source === "walkthrough_fail").map((c) => c.workOrderId));
  const flagged: FlaggedWalkthroughRow[] = [];
  for (const r of (flagRes.data ?? []) as unknown as { work_order_id: string; areas: Record<string, { flagged_at?: string; rectified_at?: string; flag_withdrawn_at?: string }> | null; work_orders: WoBit }[]) {
    if (openWalkthroughCallback.has(r.work_order_id)) continue;
    if (r.work_orders?.stage === "closed") continue;
    const open = Object.entries(r.areas ?? {}).filter(([, a]) => a?.flagged_at && !a?.rectified_at && !a?.flag_withdrawn_at);
    if (open.length === 0) continue;
    flagged.push({ workOrderId: r.work_order_id, woRef: r.work_orders?.wo_ref ?? "", where: whereOf(r.work_orders), painter: nameOf(r.work_orders),
      areas: open.map(([h]) => h), flaggedAt: open.map(([, a]) => a.flagged_at as string).sort()[0] });
  }
  return { callbacks, flagged, error: null };
}

// ---- source: painter status, bonus reviews, payment holds (Step 7, brief §8) --

export type PainterStatusQueueRow = { painter_id: string; colour: string; offers_cleared_at: string | null; computed_at: string; name: string };
/** The latest status_changed event per painter — the episode a card belongs to, so "Rang them" outlives the half-hourly recompute. */
export type StatusChangeRow = { id: string; contractor_id: string; created_at: string; to: string | null };
export type BonusQueueRow = { id: string; painter_id: string; status: string; triggered_at: string; handed_over_at: string | null; qualifying_changed_at: string | null; qualifying_wo_ids: unknown; name: string };
export type HeldInvoiceRow = { id: string; contractor_id: string; terms_held_at: string | null; terms_hold_reason: string; due_on: string | null; status: string; wo_ref: string | null; name: string };

/**
 * One card per trigger, cleared by the fact itself: Orange clears when the
 * colour moves on (or the PC dismisses "Rang them" for this episode); Red
 * clears when the owner records the clearance or the colour changes; a bonus
 * card clears when it is handed over, decided, or its change is reviewed; a
 * hold card clears when the hold is released or the invoice paid.
 */
export function buildPainterStatusItems(
  statuses: readonly PainterStatusQueueRow[], changes: readonly StatusChangeRow[],
  bonuses: readonly BonusQueueRow[], held: readonly HeldInvoiceRow[], now: Date,
): WorkItem[] {
  const items: WorkItem[] = [];
  const episode = new Map<string, StatusChangeRow>();
  for (const c of changes) if (!episode.has(c.contractor_id)) episode.set(c.contractor_id, c);
  for (const s of statuses) {
    if (s.colour !== "orange" && s.colour !== "red") continue;
    if (s.colour === "red" && s.offers_cleared_at) continue;
    const ep = episode.get(s.painter_id);
    const since = ep?.created_at ?? s.computed_at;
    const kind: WorkItemKind = s.colour === "red" ? "painter_red" : "painter_orange";
    items.push(finish({
      key: itemKey(kind, "contractor", s.painter_id, ep?.id ?? s.colour),
      kind, accountId: null, subjectRef: { type: "contractor", id: s.painter_id },
      title: s.colour === "red" ? `${s.name} dropped to Red` : `${s.name} dropped to Orange`,
      detail: s.colour === "red"
        ? "No new job offers until Tom has spoken with them and recorded the clearance. Jobs under way finish as normal."
        : "Ring them this week and go through the score. Every job now gets a quality check; offers come after Green and Yellow.",
      since, dueAt: new Date(new Date(since).getTime() + (s.colour === "red" ? 1 : 3) * 86_400_000).toISOString(),
      action: { label: "Open their score", href: `/contractors/${s.painter_id}` },
    }, { valueCents: null, promisedToCustomer: false }, now));
  }
  for (const b of bonuses) {
    if (b.status === "due") {
      items.push(finish({
        key: itemKey("bonus_due", "contractor", b.painter_id, b.id),
        kind: "bonus_due", accountId: null, subjectRef: { type: "contractor", id: b.painter_id },
        title: `Bonus due: ${b.name}`,
        detail: `${Array.isArray(b.qualifying_wo_ids) ? b.qualifying_wo_ids.length : 4} clean jobs of 16 hours or more while on Green. Tom sets the amount.`,
        since: b.triggered_at, dueAt: new Date(new Date(b.triggered_at).getTime() + 7 * 86_400_000).toISOString(),
        action: { label: "Tell Tom", href: `/contractors/${b.painter_id}` },
      }, { valueCents: null, promisedToCustomer: false }, now));
    }
    if (b.qualifying_changed_at && (b.status === "due" || b.status === "with_owner")) {
      items.push(finish({
        key: itemKey("bonus_changed", "contractor", b.painter_id, `${b.id}:${b.qualifying_changed_at}`),
        kind: "bonus_changed", accountId: null, subjectRef: { type: "contractor", id: b.painter_id },
        title: `A qualifying job changed: ${b.name}`,
        detail: "One of the clean jobs behind this bonus review is no longer clean (a late call back or a changed reason). The review stands — look before deciding.",
        since: b.qualifying_changed_at, dueAt: new Date(new Date(b.qualifying_changed_at).getTime() + 3 * 86_400_000).toISOString(),
        action: { label: "Review", href: `/contractors/${b.painter_id}` },
      }, { valueCents: null, promisedToCustomer: false }, now));
    }
  }
  for (const h of held) {
    if (h.status === "paid") continue;
    const since = h.terms_held_at ?? now.toISOString();
    items.push(finish({
      key: itemKey("payment_hold", "invoice", h.id, since),
      kind: "payment_hold", accountId: null, subjectRef: { type: "invoice", id: h.id },
      title: `Payment hold: ${h.name}${h.wo_ref ? ` · ${h.wo_ref}` : ""}`,
      detail: `${h.terms_hold_reason || "No reason recorded"}. Their Green fast payment is back on the default terms${h.due_on ? ` (due ${h.due_on})` : ""} — release it or keep it.`,
      since, dueAt: new Date(new Date(since).getTime() + 2 * 86_400_000).toISOString(),
      action: { label: "Release or keep", href: "/invoicing?tab=con" },
    }, { valueCents: null, promisedToCustomer: false }, now));
  }
  return items;
}

async function readPainterStatusRows(supabase: SupabaseClient): Promise<{ statuses: PainterStatusQueueRow[]; changes: StatusChangeRow[]; bonuses: BonusQueueRow[]; held: HeldInvoiceRow[]; error: string | null }> {
  type CJoin = { company_name: string | null; profiles: { name: string | null } | null } | null;
  const nameOf = (c: CJoin) => c?.profiles?.name?.trim() || c?.company_name?.trim() || "A painter";
  const [st, ch, bo, he] = await Promise.all([
    supabase.from("painter_status").select("painter_id, colour, offers_cleared_at, computed_at, contractors(company_name, profiles(name))").in("colour", ["orange", "red"]),
    supabase.from("contractor_events").select("id, contractor_id, created_at, detail").eq("type", "status_changed").order("created_at", { ascending: false }).limit(300),
    supabase.from("painter_bonuses").select("id, painter_id, status, triggered_at, handed_over_at, qualifying_changed_at, qualifying_wo_ids, contractors(company_name, profiles(name))").in("status", ["due", "with_owner"]),
    realOnly(supabase.from("contractor_invoices").select("id, contractor_id, terms_held_at, terms_hold_reason, due_on, status, work_orders(wo_ref), contractors(company_name, profiles(name))")).eq("terms_kind", "held").neq("status", "paid"),
  ]);
  // The bonus table is owner / admin / PC only; a session outside those roles gets rows it may not read refused — that is not a failure of the queue.
  const errors = [st.error, ch.error, he.error].filter(Boolean).map((e) => e!.message);
  return {
    statuses: ((st.data ?? []) as unknown as { painter_id: string; colour: string; offers_cleared_at: string | null; computed_at: string; contractors: CJoin }[]).map((r) => ({ painter_id: r.painter_id, colour: r.colour, offers_cleared_at: r.offers_cleared_at, computed_at: r.computed_at, name: nameOf(r.contractors) })),
    changes: ((ch.data ?? []) as { id: string; contractor_id: string; created_at: string; detail: { to?: string } | null }[]).map((r) => ({ id: r.id, contractor_id: r.contractor_id, created_at: r.created_at, to: r.detail?.to ?? null })),
    bonuses: bo.error ? [] : ((bo.data ?? []) as unknown as { id: string; painter_id: string; status: string; triggered_at: string; handed_over_at: string | null; qualifying_changed_at: string | null; qualifying_wo_ids: unknown; contractors: CJoin }[]).map((r) => ({ ...r, name: nameOf(r.contractors) })),
    held: ((he.data ?? []) as unknown as { id: string; contractor_id: string; terms_held_at: string | null; terms_hold_reason: string; due_on: string | null; status: string; work_orders: { wo_ref: string | null } | null; contractors: CJoin }[]).map((r) => ({ id: r.id, contractor_id: r.contractor_id, terms_held_at: r.terms_held_at, terms_hold_reason: r.terms_hold_reason, due_on: r.due_on, status: r.status, wo_ref: r.work_orders?.wo_ref ?? null, name: nameOf(r.contractors) })),
    error: errors.length ? errors.join("; ") : null,
  };
}

// ---- source: quality checks and job check-ins on their day (Tom, 8 Oct 2026) ---

export type QaCheckQueueRow = {
  id: string; workOrderId: string; kind: string;
  /** Null while the check has no day (Tom, 19 Oct 2026: an undated required check is the one to book). */
  date: string | null; time: string | null;
  stage: string; woRef: string; where: string; painter: string | null;
  /** The job's booked dates — the last day stands in for an unbooked final. */
  startDate: string | null; endDate: string | null;
  /** The job's final walkthroughs, newest first. */
  finals: { status: string; date: string }[];
};

/**
 * Derived from the open, dated checks — never stored. Two facts:
 *   · qa_check_due — the check's day has come (or gone): one card per check,
 *     due at its time; recording the check is the done action and clears it.
 *     A job parked at Quality check is left to the console's "Quality check to
 *     do" card, which already says the same thing for the whole job.
 *   · qa_check_final_cancelled — the main check is booked but the job's last
 *     final walkthrough was cancelled and nothing replaced it. The check is
 *     left where it was (moving it onto a date nobody agreed would be a
 *     guess); rebooking the final moves it.
 */
export function buildQaCheckItems(rows: readonly QaCheckQueueRow[], now: Date): WorkItem[] {
  const items: WorkItem[] = [];
  const today = MELB_DAY_KEY.format(now);
  const preStartFrom = MELB_DAY_KEY.format(new Date(now.getTime() + PRE_START_WINDOW_DAYS * 86_400_000));
  for (const r of rows) {
    if (r.stage === "closed") continue;
    const label = qaCheckLabel(r.kind);
    const at = r.time ? r.time.slice(0, 5) : null;
    const who = `${r.woRef}${r.painter ? ` · ${r.painter}` : ""}`;
    const [hh, mm] = (at ?? "17:00").split(":").map(Number);
    // Tom, 19 Oct 2026: the main check, from booking until its day, at the top
    // of PC Command — so the office books it in before the final walkthrough.
    // On its day it is the qa_check_due card below; a job parked at Quality
    // check is the console's own card. A booking more than a week out is the
    // Booking confirmed lane's business, not today's.
    const bookedFinal = r.finals.find((f) => f.status === "booked") ?? null;
    const inWindow = r.stage === "in_progress" || r.stage === "completion_prep"
      || (r.stage === "pre_start" && (!r.startDate || r.startDate <= preStartFrom));
    if (r.kind === "final" && inWindow && (!r.date || r.date > today)) {
      const anchor = bookedFinal?.date ?? r.endDate;
      const dueAt = anchor ? melbInstant(anchor, 9).toISOString() : null;
      const since = melbInstant(r.startDate && r.startDate < today ? r.startDate : today, 7).toISOString();
      // Colon-free: a dismissal key is four parts, letters, digits, `_` and `-` only in the last.
      const state = !r.date || !at ? "undated" : !bookedFinal ? `final-unbooked-${r.date}` : `booked-${r.date}-${at.replace(":", "")}-${bookedFinal.date}`;
      const common = { kind: "qa_check_to_book" as const, accountId: null, subjectRef: { type: "work_order" as const, id: r.workOrderId }, since, dueAt };
      if (state === "undated") {
        items.push(finish({
          ...common, key: itemKey("qa_check_to_book", "work_order", r.workOrderId, `${r.id}-undated`),
          title: `Quality check required — no day booked yet — ${r.where}`,
          detail: `${who}. This job needs a quality check before its final walkthrough${anchor ? ` (last day ${anchor})` : ""} and it has no day or time yet. Book it in on the job page.`,
          action: { label: "Book the check", href: `/pc/wo/${r.workOrderId}#qa` },
        }, { valueCents: null, promisedToCustomer: false }, now));
      } else if (!bookedFinal) {
        items.push(finish({
          ...common, key: itemKey("qa_check_to_book", "work_order", r.workOrderId, `${r.id}-${state}`),
          title: `Quality check pencilled for ${r.date} at ${at}, final walkthrough not booked — ${r.where}`,
          detail: `${who}. The check sits on the working day before the job's last day${r.endDate ? ` (${r.endDate})` : ""}. Book the final walkthrough and the check follows it, or move the check on the job page.`,
          action: { label: "Book it in", href: `/pc/wo/${r.workOrderId}#qa` },
        }, { valueCents: null, promisedToCustomer: false }, now));
      } else {
        items.push(finish({
          ...common, key: itemKey("qa_check_to_book", "work_order", r.workOrderId, `${r.id}-${state}`),
          title: `Quality check ${r.date} at ${at}, before the final walkthrough on ${bookedFinal.date} — ${r.where}`,
          detail: `${who}. Required on this job. Check Felipe has the slot, or move it on the job page; recording the check clears this.`,
          action: { label: "Open the check", href: `/pc/wo/${r.workOrderId}#qa` },
        }, { valueCents: null, promisedToCustomer: false }, now));
      }
    }
    if (r.date && r.date <= today && r.stage !== "qa") {
      items.push(finish({
        key: itemKey("qa_check_due", "work_order", r.workOrderId, r.id),
        kind: "qa_check_due", accountId: null, subjectRef: { type: "work_order", id: r.workOrderId },
        title: `${label} ${r.date === today ? "today" : `since ${r.date}`}${at ? ` at ${at}` : ""} — ${r.where}`,
        detail: `${who}. ${r.kind === "final" ? "The main check before the final walkthrough." : "An extra check the office booked."} Record it on the job page — that clears this card.`,
        since: melbInstant(r.date, 7).toISOString(),
        dueAt: melbInstant(r.date, hh, mm).toISOString(),
        action: { label: "Record the check", href: `/pc/wo/${r.workOrderId}#qa` },
      }, { valueCents: null, promisedToCustomer: false }, now));
    }
    const lastFinal = r.finals[0];
    if (r.kind === "final" && r.date && lastFinal && lastFinal.status === "cancelled" && !r.finals.some((f) => f.status === "booked")) {
      items.push(finish({
        key: itemKey("qa_check_final_cancelled", "work_order", r.workOrderId, `${r.id}:${lastFinal.date}`),
        kind: "qa_check_final_cancelled", accountId: null, subjectRef: { type: "work_order", id: r.workOrderId },
        title: `Quality check still booked for ${r.date}${at ? ` at ${at}` : ""}, but the final walkthrough was cancelled — ${r.where}`,
        detail: `${who}. Rebook the final and the check moves with it, or move the check on the job page.`,
        since: melbInstant(r.date, 7).toISOString(),
        dueAt: melbInstant(r.date, 7).toISOString(),
        action: { label: "Open the job", href: `/pc/wo/${r.workOrderId}#qa` },
      }, { valueCents: null, promisedToCustomer: false }, now));
    }
  }
  return items;
}

async function readQaCheckRows(supabase: SupabaseClient): Promise<{ rows: QaCheckQueueRow[]; error: string | null }> {
  // Every open check, dated or not (Tom, 19 Oct 2026: an undated required check is the one to book).
  const { data, error } = await realOnly(supabase.from("wo_qa_checks")
    .select("id, work_order_id, kind, scheduled_for, scheduled_time, work_orders(wo_ref, stage, start_date, end_date, wo_snapshot, contractors(company_name, profiles(name)), wo_walkthroughs(kind, status, scheduled_date, created_at))"))
    .is("result", null)
    .order("scheduled_for", { nullsFirst: true }).limit(300);
  if (error) return { rows: [], error: error.message };
  type Row = {
    id: string; work_order_id: string; kind: string; scheduled_for: string | null; scheduled_time: string | null;
    work_orders: {
      wo_ref: string; stage: string; start_date: string | null; end_date: string | null; wo_snapshot: { jobAddress?: string; jobTitle?: string } | null;
      contractors: { company_name: string | null; profiles: { name: string | null } | null } | null;
      wo_walkthroughs: { kind: string; status: string; scheduled_date: string; created_at: string }[] | null;
    } | null;
  };
  const rows = ((data ?? []) as unknown as Row[]).filter((r) => r.work_orders).map((r) => {
    const w = r.work_orders!;
    return {
      id: r.id, workOrderId: r.work_order_id, kind: r.kind, date: r.scheduled_for, time: r.scheduled_time,
      stage: w.stage, woRef: w.wo_ref, where: w.wo_snapshot?.jobAddress || w.wo_snapshot?.jobTitle || w.wo_ref,
      painter: w.contractors?.profiles?.name || w.contractors?.company_name || null,
      startDate: w.start_date, endDate: w.end_date,
      finals: (w.wo_walkthroughs ?? []).filter((f) => f.kind === "final")
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((f) => ({ status: f.status, date: f.scheduled_date })),
    };
  });
  return { rows, error: null };
}

// ---- source: a painter wrote in a project's messages (Tom, 9 Oct 2026) -------

export type PainterMessageQueueRow = {
  threadId: string; workOrderId: string; contractorId: string;
  /** The newest painter message — the item's discriminator, so a new one after a dismissal re-fires. */
  lastPainterAt: string;
  /** The office had written on this thread before — "replied" rather than "wrote". */
  officeWroteFirst: boolean;
  woRef: string; where: string; painter: string;
  /** Painter messages the office has not read, newest first (capped by the reader). */
  unread: { body: string; photos: number; at: string }[];
};

/** A painter's message waits this long before it reads as overdue — the same clock as a customer's (MESSAGE_OVERDUE_HOURS). */
export const PAINTER_MESSAGE_OVERDUE_HOURS = 4;

/**
 * Derived from the threads, never stored: a painter message the office has
 * not read (wo_message_threads.staff_unread). Opening the thread on the job
 * page marks the staff side read and the card is gone; so is replying.
 */
export function buildPainterMessageItems(rows: readonly PainterMessageQueueRow[], now: Date): WorkItem[] {
  return rows.map((r) => {
    const n = r.unread.length;
    const latest = r.unread[0];
    const said = latest ? (latest.body.replace(/\s+/g, " ").trim().slice(0, 140) || (latest.photos ? `${latest.photos} photo${latest.photos === 1 ? "" : "s"}` : "")) : "";
    const since = r.unread[n - 1]?.at ?? r.lastPainterAt;
    return finish({
      key: itemKey("painter_message", "thread", r.threadId, r.lastPainterAt),
      kind: "painter_message", accountId: null, subjectRef: { type: "thread", id: r.threadId },
      title: `${r.painter} ${r.officeWroteFirst ? "replied on" : "wrote about"} ${r.woRef} — ${r.where}`,
      detail: `${n > 1 ? `${n} messages: ` : ""}${said ? `“${said}”` : "A message"}${latest?.photos && latest.body.trim() ? ` + ${latest.photos} photo${latest.photos === 1 ? "" : "s"}` : ""}. Open it to read and reply — that clears this card.`,
      since,
      dueAt: new Date(new Date(since).getTime() + PAINTER_MESSAGE_OVERDUE_HOURS * 3_600_000).toISOString(),
      action: { label: "Read and reply", href: `/pc/wo/${r.workOrderId}?painter=${r.contractorId}#messages` },
    }, { valueCents: null, promisedToCustomer: false }, now);
  });
}

async function readPainterMessageRows(supabase: SupabaseClient): Promise<{ rows: PainterMessageQueueRow[]; error: string | null }> {
  const { data, error } = await realOnly(supabase.from("wo_message_threads")
    .select("id, work_order_id, contractor_id, last_painter_message_at, last_staff_message_at, staff_read_at, work_orders(wo_ref, wo_snapshot), contractors(company_name, profiles(name))"))
    .eq("staff_unread", true).order("last_painter_message_at", { ascending: false }).limit(200);
  if (error) return { rows: [], error: error.message };
  type Row = {
    id: string; work_order_id: string; contractor_id: string; last_painter_message_at: string;
    last_staff_message_at: string | null; staff_read_at: string | null;
    work_orders: { wo_ref: string; wo_snapshot: { jobAddress?: string; jobTitle?: string } | null } | null;
    contractors: { company_name: string | null; profiles: { name: string | null } | null } | null;
  };
  const threads = (data ?? []) as unknown as Row[];
  if (threads.length === 0) return { rows: [], error: null };
  const { data: msgs, error: mErr } = await supabase.from("wo_messages")
    .select("thread_id, body, photo_paths, created_at")
    .in("thread_id", threads.map((t) => t.id)).eq("author_kind", "painter")
    .order("created_at", { ascending: false }).limit(1000);
  if (mErr) return { rows: [], error: mErr.message };
  const byThread = new Map<string, { body: string; photos: number; at: string }[]>();
  const readAt = new Map(threads.map((t) => [t.id, t.staff_read_at]));
  for (const m of (msgs ?? []) as { thread_id: string; body: string; photo_paths: string[]; created_at: string }[]) {
    const seen = readAt.get(m.thread_id);
    if (seen && new Date(m.created_at).getTime() <= new Date(seen).getTime()) continue;
    const list = byThread.get(m.thread_id) ?? [];
    list.push({ body: m.body, photos: m.photo_paths.length, at: m.created_at });
    byThread.set(m.thread_id, list);
  }
  return {
    error: null,
    rows: threads.map((t) => ({
      threadId: t.id, workOrderId: t.work_order_id, contractorId: t.contractor_id,
      lastPainterAt: t.last_painter_message_at,
      officeWroteFirst: t.last_staff_message_at !== null,
      woRef: t.work_orders?.wo_ref ?? "a job",
      where: t.work_orders?.wo_snapshot?.jobAddress || t.work_orders?.wo_snapshot?.jobTitle || t.work_orders?.wo_ref || "",
      painter: (t.contractors?.profiles?.name || t.contractors?.company_name || "A painter").trim(),
      unread: byThread.get(t.id) ?? [],
    })),
  };
}

// ---- source: site check-ins on their day (Tom, 9 Oct 2026) -------------------

export type SiteVisitQueueRow = {
  id: string; workOrderId: string; date: string; time: string | null;
  stage: string; woRef: string; where: string; painter: string | null;
};

/**
 * Derived from the open, dated site check-ins — never stored. One card per
 * visit from the morning of its day, due at its time; "Mark visited" on the
 * job page is the done action. Unlike a quality check it stays on a job parked
 * at Quality check too — the console's "Quality check to do" card says nothing
 * about a visit.
 */
export function buildSiteVisitItems(rows: readonly SiteVisitQueueRow[], now: Date): WorkItem[] {
  const items: WorkItem[] = [];
  const today = MELB_DAY_KEY.format(now);
  for (const r of rows) {
    if (r.stage === "closed" || r.date > today) continue;
    const at = r.time ? r.time.slice(0, 5) : null;
    const [hh, mm] = (at ?? "17:00").split(":").map(Number);
    items.push(finish({
      key: itemKey("site_visit_due", "work_order", r.workOrderId, r.id),
      kind: "site_visit_due", accountId: null, subjectRef: { type: "work_order", id: r.workOrderId },
      title: `Site check-in ${r.date === today ? "today" : `since ${r.date}`}${at ? ` at ${at}` : ""} — ${r.where}`,
      detail: `${r.woRef}${r.painter ? ` · ${r.painter}` : ""}. Your own visit — no pass or fail, and nobody else is told. Add notes or photos if you like; Mark visited clears this card.`,
      since: melbInstant(r.date, 7).toISOString(),
      dueAt: melbInstant(r.date, hh, mm).toISOString(),
      action: { label: "Open the check-in", href: `/pc/wo/${r.workOrderId}#site-visits` },
    }, { valueCents: null, promisedToCustomer: false }, now));
  }
  return items;
}

async function readSiteVisitRows(supabase: SupabaseClient): Promise<{ rows: SiteVisitQueueRow[]; error: string | null }> {
  const { data, error } = await realOnly(supabase.from("wo_site_visits")
    .select("id, work_order_id, scheduled_for, scheduled_time, work_orders(wo_ref, stage, wo_snapshot, contractors(company_name, profiles(name)))"))
    .is("visited_at", null).not("scheduled_for", "is", null)
    .order("scheduled_for").limit(300);
  if (error) return { rows: [], error: error.message };
  type Row = {
    id: string; work_order_id: string; scheduled_for: string; scheduled_time: string | null;
    work_orders: {
      wo_ref: string; stage: string; wo_snapshot: { jobAddress?: string; jobTitle?: string } | null;
      contractors: { company_name: string | null; profiles: { name: string | null } | null } | null;
    } | null;
  };
  const rows = ((data ?? []) as unknown as Row[]).filter((r) => r.work_orders).map((r) => {
    const w = r.work_orders!;
    return {
      id: r.id, workOrderId: r.work_order_id, date: r.scheduled_for, time: r.scheduled_time,
      stage: w.stage, woRef: w.wo_ref, where: w.wo_snapshot?.jobAddress || w.wo_snapshot?.jobTitle || w.wo_ref,
      painter: w.contractors?.profiles?.name || w.contractors?.company_name || null,
    };
  });
  return { rows, error: null };
}

// ---- Induction Step 3b: three painter-raised cards -----------------------------------------
export type MaterialRequestQueueRow = { id: string; workOrderId: string; woRef: string; where: string; painter: string; item: string; quantity: string; note: string; at: string };
export type NoWorkRequestQueueRow = { id: string; workOrderId: string; woRef: string; where: string; painter: string; day: string; reason: string; at: string };

export function buildMaterialRequestItems(rows: readonly MaterialRequestQueueRow[], now: Date): WorkItem[] {
  return rows.map((r) => finish({
    key: itemKey("material_request", "work_order", r.workOrderId, r.id),
    kind: "material_request", accountId: null, subjectRef: { type: "work_order", id: r.workOrderId },
    title: `${r.painter} needs more materials on ${r.woRef} — ${r.where}`,
    detail: `${r.item}${r.quantity ? ` × ${r.quantity}` : ""}${r.note ? ` — ${r.note}` : ""}. Order it and reply on the job; the reply shows on their phone.`,
    since: r.at, dueAt: new Date(new Date(r.at).getTime() + 4 * 3_600_000).toISOString(),
    action: { label: "Reply", href: `/pc/wo/${r.workOrderId}#materials` },
  }, { valueCents: null, promisedToCustomer: false }, now));
}

export function buildNoWorkRequestItems(rows: readonly NoWorkRequestQueueRow[], now: Date): WorkItem[] {
  return rows.map((r) => finish({
    key: itemKey("no_work_requested", "work_order", r.workOrderId, r.id),
    kind: "no_work_requested", accountId: null, subjectRef: { type: "work_order", id: r.workOrderId },
    title: `${r.painter}: no work on ${r.day} — ${r.woRef}, ${r.where}`,
    detail: `${r.reason || "No reason given"}. Confirm and that day is not scored; decline and it stays a work day.`,
    since: r.at, dueAt: new Date(new Date(r.at).getTime() + 2 * 3_600_000).toISOString(),
    action: { label: "Confirm or decline", href: `/pc/wo/${r.workOrderId}#reminder-moments` },
  }, { valueCents: null, promisedToCustomer: false }, now));
}

type PainterJoin = { company_name: string | null; profiles: { name: string | null } | null } | null;
const painterName = (c: PainterJoin) => c?.profiles?.name?.trim() || c?.company_name?.trim() || "A painter";
type JobJoin = { wo_ref: string; wo_snapshot: { jobAddress?: string; jobTitle?: string } | null } | null;
const jobWhere = (w: JobJoin) => w?.wo_snapshot?.jobTitle || w?.wo_snapshot?.jobAddress || w?.wo_ref || "the job";


async function readMaterialRequestRows(supabase: SupabaseClient): Promise<{ rows: MaterialRequestQueueRow[]; error: string | null }> {
  const { data, error } = await realOnly(supabase.from("wo_material_requests")
    .select("id, work_order_id, item, quantity, note, created_at, work_orders(wo_ref, wo_snapshot), contractors(company_name, profiles(name))"))
    .eq("status", "requested").order("created_at").limit(200);
  if (error) return { rows: [], error: error.message };
  type Row = { id: string; work_order_id: string; item: string; quantity: string; note: string; created_at: string; work_orders: JobJoin; contractors: PainterJoin };
  return { error: null, rows: ((data ?? []) as unknown as Row[]).map((r) => ({
    id: r.id, workOrderId: r.work_order_id, woRef: r.work_orders?.wo_ref ?? "", where: jobWhere(r.work_orders),
    painter: painterName(r.contractors), item: r.item, quantity: r.quantity, note: r.note, at: r.created_at,
  })) };
}

async function readNoWorkRequestRows(supabase: SupabaseClient): Promise<{ rows: NoWorkRequestQueueRow[]; error: string | null }> {
  const { data, error } = await realOnly(supabase.from("wo_day_flags")
    .select("id, work_order_id, day, reason, created_at, work_orders(wo_ref, wo_snapshot, contractors(company_name, profiles(name)))"))
    .eq("flag", "no_work_requested").order("created_at").limit(200);
  if (error) return { rows: [], error: error.message };
  type Row = { id: string; work_order_id: string; day: string; reason: string; created_at: string; work_orders: (NonNullable<JobJoin> & { contractors: PainterJoin }) | null };
  return { error: null, rows: ((data ?? []) as unknown as Row[]).map((r) => ({
    id: r.id, workOrderId: r.work_order_id, woRef: r.work_orders?.wo_ref ?? "", where: jobWhere(r.work_orders),
    painter: painterName(r.work_orders?.contractors ?? null), day: r.day, reason: r.reason, at: r.created_at,
  })) };
}

// ---- Colour-match codes outstanding at the hand-over (Tom, 26 Oct 2026) --------------------
//
// 28 Logan Street: the gate used to refuse the pack while a paint flagged "colour match
// required" had no code, and the painter stood at the door unable to start. The codes never
// hold the walkthrough again (20270306); instead the job tells the office. The reader is the
// staff-only RPC wo_colour_matches_outstanding — one definer read over the same
// wo_colour_match_outstanding the gate used — so this card and the Colour matches card on the
// job page can never disagree. Keying the codes on either side is what clears it.
export type ColourMatchQueueRow = { workOrderId: string; woRef: string; where: string; painter: string; stage: string; products: string; since: string };

export function buildColourMatchItems(rows: readonly ColourMatchQueueRow[], now: Date): WorkItem[] {
  return rows.map((r) => {
    const done = r.stage === "closed";
    return finish({
      key: itemKey("colour_match_outstanding", "work_order", r.workOrderId, "codes"),
      kind: "colour_match_outstanding", accountId: null, subjectRef: { type: "work_order", id: r.workOrderId },
      title: `Colour match codes still to come on ${r.woRef} — ${r.where}`,
      detail: `${r.painter} ${done ? "finished" : "went to the walkthrough"} without codes for ${r.products}. Ask them, or key the codes on the job's Colour matches card — the customer's record needs them.`,
      since: r.since, dueAt: new Date(new Date(r.since).getTime() + 24 * 3_600_000).toISOString(),
      action: { label: "Open the job", href: `/pc/wo/${r.workOrderId}#colour-matches` },
    }, { valueCents: null, promisedToCustomer: false }, now);
  });
}

async function readColourMatchRows(supabase: SupabaseClient): Promise<{ rows: ColourMatchQueueRow[]; error: string | null }> {
  const { data, error } = await supabase.rpc("wo_colour_matches_outstanding");
  if (error) return { rows: [], error: error.message };
  type Row = { work_order_id: string; wo_ref: string; where_text: string; painter: string; stage: string; products: string; since: string };
  return { error: null, rows: ((data ?? []) as Row[]).map((r) => ({
    workOrderId: r.work_order_id, woRef: r.wo_ref, where: r.where_text || r.wo_ref, painter: r.painter || "The painter",
    stage: r.stage, products: r.products, since: r.since,
  })) };
}

// The "no public liability on file" card was retired from PC Command on 19 Oct
// 2026 (Tom). The certificate reminder texts (certificateReminders sweep) and
// the Contractors screens still carry it; the kind stays declared for old keys.

// ---- Movements (brief §6, Session 3) — nine facts about what has to move --------------------
//
// Pure builders over rows the reader shapes; the rules (needsOrder, jobMoved, the register's
// locations) are lib/movements/evaluate.ts's, called here, never re-derived. Wired into
// buildPcWorkItems since Session 4 (the cards link to /pc/movements).

export type MovementQueueRow = {
  id: string;
  workOrderId: string | null;
  woRef: string;
  /** PG-#### or the WO ref — the order ref on the card. */
  jobRef: string;
  /** The job address (or title, or ref). */
  where: string;
  jobStage: string | null;
  jobStartDate: string | null;
  kind: MovementKind;
  sourceKey: string | null;
  title: string;
  detail: string | null;
  status: MovementStatus;
  assigneeKind: MovementAssignee | null;
  assigneeId: string | null;
  /** The lane's name when the reader could resolve it. */
  assigneeName: string | null;
  fromKind: PlaceKind | null;
  toKind: PlaceKind | null;
  fromBranch: string | null;
  dueDate: string | null;
  half: "AM" | "PM" | null;
  time: string | null;
  orderedAt: string | null;
  plannedForStart: string | null;
  sourceChangedAt: string | null;
  problemNote: string;
  updatedAt: string;
};

export type StrandedItemRow = {
  itemId: string;
  tag: string;
  name: string;
  workOrderId: string;
  woRef: string;
  where: string;
  /** The job's end date (its close is not stamped on the row) — the due date of the item's return. */
  closedOn: string | null;
  /** The return chip for it, when the sweep has made one (tray or placed). */
  returnMovementId: string | null;
  returnStatus: MovementStatus | null;
};

export type MovementQueueSettings = Pick<MovementsSettings, "planningHorizonDays" | "deliveryConfirmBy">;

const DAY_MS = 86_400_000;
const dayPlus = (day: string, n: number) => MELB_DAY_KEY.format(new Date(melbInstant(day, 12).getTime() + n * DAY_MS));

export function buildMovementWorkItems(
  rows: readonly MovementQueueRow[], stranded: readonly StrandedItemRow[], settings: MovementQueueSettings, now: Date,
): WorkItem[] {
  const items: WorkItem[] = [];
  const today = MELB_DAY_KEY.format(now);
  const nowHm = `${String(melbourneParts(now).h).padStart(2, "0")}:${String(melbourneParts(now).min).padStart(2, "0")}`;
  const none = { valueCents: null, promisedToCustomer: false };
  const live = (r: MovementQueueRow) => r.status === "planned" || r.status === "booked" || r.status === "problem";
  const who = (r: MovementQueueRow) => r.assigneeKind === "supplier" ? "the supplier" : r.assigneeName ?? "the lane";
  // The evaluator's rules read the row as the table spells it.
  const asMovement = (r: MovementQueueRow) => ({
    kind: r.kind, source_key: r.sourceKey, detail: r.detail, title: r.title, assignee_kind: r.assigneeKind, to_kind: r.toKind, from_kind: r.fromKind, status: r.status, ordered_at: r.orderedAt,
  });
  const label = (r: MovementQueueRow) => `${movementKindLabel(asMovement(r))} · ${r.title}`;
  const jobLine = (r: MovementQueueRow) => (r.workOrderId ? `${r.jobRef} · ${r.where}` : "Warehouse");
  const weekHref = (r: MovementQueueRow) => `/pc/movements?view=week${r.workOrderId ? `&job=${r.workOrderId}` : ""}&movement=${r.id}`;
  const dayHref = (r: MovementQueueRow) => `/pc/movements?view=day&day=${r.dueDate ?? today}${r.assigneeId ? `&who=${r.assigneeId}` : ""}&movement=${r.id}`;

  // movements_unplanned — one per job: starts within the horizon, still has tray chips.
  const trayByJob = new Map<string, MovementQueueRow[]>();
  for (const r of rows) if (r.status === "tray" && r.workOrderId) trayByJob.set(r.workOrderId, [...(trayByJob.get(r.workOrderId) ?? []), r]);
  for (const [woId, chips] of trayByJob) {
    const first = chips[0];
    if (!first.jobStartDate || first.jobStage === "closed") continue;
    if (first.jobStartDate > dayPlus(today, settings.planningHorizonDays)) continue;
    const dueDay = dayPlus(first.jobStartDate, -3);
    items.push(finish({
      key: itemKey("movements_unplanned", "work_order", woId, "tray"),
      kind: "movements_unplanned", accountId: null, subjectRef: { type: "work_order", id: woId },
      title: `${chips.length} chip${chips.length === 1 ? "" : "s"} still in the tray — ${first.jobRef}, ${first.where}`,
      detail: `Starts ${first.jobStartDate}. ${chips.map((c) => c.title).slice(0, 3).join(" · ")}${chips.length > 3 ? ` +${chips.length - 3}` : ""}. Drag them onto who moves them.`,
      since: melbInstant(today, 7).toISOString(), dueAt: melbInstant(dueDay, 17).toISOString(),
      action: { label: "Plan it", href: `/pc/movements?view=week&job=${woId}` },
    }, none, now));
  }

  for (const r of rows) {
    if (!live(r)) continue;
    const dueDay = r.dueDate;

    // order_unplaced — needsOrder, due within 2 days.
    if (dueDay && r.status !== "problem" && movementNeedsOrder(asMovement(r)) && dueDay <= dayPlus(today, 2)) {
      items.push(finish({
        key: itemKey("order_unplaced", "work_order", r.workOrderId ?? "warehouse", r.id),
        kind: "order_unplaced", accountId: null, subjectRef: r.workOrderId ? { type: "work_order", id: r.workOrderId } : { type: "event", id: r.id },
        title: `Order not placed — ${label(r)}`,
        detail: `${jobLine(r)} · ${r.fromBranch ?? "no branch picked"} · ${who(r)} ${r.assigneeKind === "supplier" ? "delivers" : "picks up"} ${dueDay}${r.time ? ` ${r.time.slice(0, 5)}` : r.half ? ` ${r.half}` : ""}. Place the order, then tick Ordered — that is what texts the painter.`,
        since: r.updatedAt, dueAt: melbInstant(dayPlus(dueDay, -1), 17).toISOString(),
        action: { label: "Ordered ✓", href: weekHref(r) },
      }, none, now));
    }

    // delivery_unconfirmed — a supplier delivery due today, still only booked at deliveryConfirmBy.
    if (dueDay === today && r.assigneeKind === "supplier" && r.status === "booked" && r.orderedAt && nowHm >= settings.deliveryConfirmBy) {
      const [h, m] = settings.deliveryConfirmBy.split(":").map(Number);
      items.push(finish({
        key: itemKey("delivery_unconfirmed", "work_order", r.workOrderId ?? "warehouse", `${r.id}-${today}`),
        kind: "delivery_unconfirmed", accountId: null, subjectRef: r.workOrderId ? { type: "work_order", id: r.workOrderId } : { type: "event", id: r.id },
        title: `Delivery today not confirmed — ${label(r)}`,
        detail: `${jobLine(r)} · ${r.fromBranch ?? "the supplier"} · order ${r.jobRef || r.id.slice(0, 8)}. Nobody has ticked it done by ${settings.deliveryConfirmBy} — ring the shop.`,
        since: melbInstant(today, h, m).toISOString(), dueAt: melbInstant(today, h, m).toISOString(),
        action: { label: "Ring the shop", href: dayHref(r) },
      }, none, now));
    }

    // movement_overdue — past its day and not done.
    if (dueDay && dueDay < today && r.status !== "problem") {
      items.push(finish({
        key: itemKey("movement_overdue", "work_order", r.workOrderId ?? "warehouse", r.id),
        kind: "movement_overdue", accountId: null, subjectRef: r.workOrderId ? { type: "work_order", id: r.workOrderId } : { type: "event", id: r.id },
        title: `Not done — ${label(r)} was due ${dueDay}`,
        detail: `${jobLine(r)} · ${who(r)}. Tick it done if it happened, re-date it if it did not, or mark the problem.`,
        since: melbInstant(dueDay, 17).toISOString(), dueAt: melbInstant(dueDay, 17).toISOString(),
        action: { label: "Open on Day", href: dayHref(r) },
      }, none, now));
    }

    // movement_problem — somebody marked it.
    if (r.status === "problem") {
      items.push(finish({
        key: itemKey("movement_problem", "work_order", r.workOrderId ?? "warehouse", r.id),
        kind: "movement_problem", accountId: null, subjectRef: r.workOrderId ? { type: "work_order", id: r.workOrderId } : { type: "event", id: r.id },
        title: `Problem — ${label(r)}`,
        detail: `${jobLine(r)} · ${who(r)}${dueDay ? ` · ${dueDay}` : ""}. ${r.problemNote || "No note."}`,
        since: r.updatedAt, dueAt: null,
        action: { label: "Open", href: weekHref(r) },
      }, none, now));
    }

    // hire_off_due — today or tomorrow.
    if (r.kind === "hire_off" && dueDay && dueDay >= today && dueDay <= dayPlus(today, 1)) {
      items.push(finish({
        key: itemKey("hire_off_due", "work_order", r.workOrderId ?? "warehouse", r.id),
        kind: "hire_off_due", accountId: null, subjectRef: r.workOrderId ? { type: "work_order", id: r.workOrderId } : { type: "event", id: r.id },
        title: `Off-hire ${dueDay === today ? "today" : "tomorrow"} — ${r.title}`,
        detail: `${jobLine(r)} · back to ${r.fromBranch ?? "the yard"}. Every extra day is billed.`,
        since: melbInstant(dueDay, 7).toISOString(), dueAt: melbInstant(dueDay, 17).toISOString(),
        action: { label: "Open", href: weekHref(r) },
      }, none, now));
    }

    // job_moved — ruling 4.
    if (jobMoved({ planned_for_start: r.plannedForStart, status: r.status }, { startDate: r.jobStartDate })) {
      items.push(finish({
        key: itemKey("job_moved", "work_order", r.workOrderId ?? "warehouse", `${r.id}-${r.jobStartDate}`),
        kind: "job_moved", accountId: null, subjectRef: r.workOrderId ? { type: "work_order", id: r.workOrderId } : { type: "event", id: r.id },
        title: `Job moved — ${label(r)} is still on ${dueDay}`,
        detail: `${jobLine(r)} now starts ${r.jobStartDate} (was ${r.plannedForStart}). The movement did not move with it — re-date it or leave it.`,
        since: r.updatedAt, dueAt: null,
        action: { label: "Re-date", href: weekHref(r) },
      }, none, now));
    }

    // materials_changed_after_order.
    if (r.sourceChangedAt && r.orderedAt) {
      items.push(finish({
        key: itemKey("materials_changed_after_order", "work_order", r.workOrderId ?? "warehouse", `${r.id}-${r.sourceChangedAt.replace(/[^0-9A-Za-z]/g, "")}`),
        kind: "materials_changed_after_order", accountId: null, subjectRef: r.workOrderId ? { type: "work_order", id: r.workOrderId } : { type: "event", id: r.id },
        title: `Changed after ordering — ${label(r)}`,
        detail: `${jobLine(r)} · ordered ${r.orderedAt.slice(0, 10)}. The ${r.kind === "paint" ? "Materials rows" : "line"} changed since — check the order matches.`,
        since: r.sourceChangedAt, dueAt: null,
        action: { label: "Review the order", href: weekHref(r) },
      }, none, now));
    }
  }

  // equipment_stranded — one per item.
  for (const s of stranded) {
    items.push(finish({
      key: itemKey("equipment_stranded", "work_order", s.workOrderId, s.itemId),
      kind: "equipment_stranded", accountId: null, subjectRef: { type: "work_order", id: s.workOrderId },
      title: `${s.tag} ${s.name} is still at a closed job — ${s.where}`,
      detail: `${s.woRef} closed${s.closedOn ? ` ${s.closedOn}` : ""}. ${s.returnMovementId ? (s.returnStatus === "tray" ? "Its return chip is in the tray — drop it on whoever collects." : `Its return is ${s.returnStatus}.`) : "The sweep will make its return chip; drop it on whoever collects."}`,
      since: s.closedOn ? melbInstant(s.closedOn, 17).toISOString() : now.toISOString(),
      dueAt: s.closedOn ? melbInstant(s.closedOn, 17).toISOString() : null,
      action: { label: "Find it in the tray", href: `/pc/movements?view=week&job=${s.workOrderId}` },
    }, none, now));
  }
  return items;
}

/** The nine Movements items, from the live movements and the register. Read once; the builder is pure. */
export async function readMovementQueueRows(supabase: SupabaseClient): Promise<{ rows: MovementQueueRow[]; stranded: StrandedItemRow[]; settings: MovementQueueSettings; error: string | null }> {
  const empty = { rows: [], stranded: [], settings: { planningHorizonDays: 7, deliveryConfirmBy: "10:00" } };
  const [settingsRes, liveRes, linksRes] = await Promise.all([
    supabase.from("settings").select("value").eq("key", "movements").maybeSingle(),
    realOnly(supabase.from("movements")
      .select("id, work_order_id, kind, source_key, title, detail, status, assignee_kind, assignee_id, assignee_table, from_kind, to_kind, due_date, half, time, ordered_at, planned_for_start, source_changed_at, problem_note, updated_at, "
        + "work_orders(wo_ref, job_no, stage, start_date, wo_snapshot), supplier_branches!movements_from_branch_id_fkey(brand, branch)"))
      .in("status", ["tray", "planned", "booked", "problem"]).order("due_date", { nullsFirst: true }).limit(2000),
    // Every item link with its movement and job: the register's location is the latest DONE movement carrying the item.
    realOnly(supabase.from("movement_items")
      .select("movement_id, equipment_item_id, label, equipment_items(tag, name, status), movements(id, kind, status, to_kind, done_at, updated_at, work_order_id, work_orders(wo_ref, stage, end_date, wo_snapshot))"))
      .limit(5000),
  ]);
  if (settingsRes.error) return { ...empty, error: `settings: ${settingsRes.error.message}` };
  if (liveRes.error) return { ...empty, error: `movements: ${liveRes.error.message}` };
  if (linksRes.error) return { ...empty, error: `movement items: ${linksRes.error.message}` };
  const settings = movementsSettingsFrom(settingsRes.data?.value);

  type LiveRow = {
    id: string; work_order_id: string | null; kind: MovementKind; source_key: string | null; title: string; detail: string | null; status: MovementStatus;
    assignee_kind: MovementAssignee | null; assignee_id: string | null; assignee_table: "profiles" | "contractors" | null; from_kind: PlaceKind | null; to_kind: PlaceKind | null;
    due_date: string | null; half: "AM" | "PM" | null; time: string | null; ordered_at: string | null; planned_for_start: string | null;
    source_changed_at: string | null; problem_note: string; updated_at: string;
    work_orders: { wo_ref: string; job_no: number | null; stage: string; start_date: string | null; wo_snapshot: { jobAddress?: string; jobTitle?: string } | null } | null;
    supplier_branches: { brand: string; branch: string } | null;
  };
  const liveRows = (liveRes.data ?? []) as unknown as LiveRow[];

  // Lane names: profiles for staff, the contractor's profile name (or company) for painters — one read each, by id.
  const profileIds = [...new Set(liveRows.filter((r) => r.assignee_table === "profiles" && r.assignee_id).map((r) => r.assignee_id!))];
  const contractorIds = [...new Set(liveRows.filter((r) => r.assignee_table === "contractors" && r.assignee_id).map((r) => r.assignee_id!))];
  const [profiles, contractors] = await Promise.all([
    sliceRead<{ id: string; name: string | null }>(profileIds, (ids) => supabase.from("profiles").select("id, name").in("id", ids)),
    sliceRead<{ id: string; company_name: string | null; profiles: { name: string | null } | null }>(contractorIds, (ids) =>
      supabase.from("contractors").select("id, company_name, profiles(name)").in("id", ids) as unknown as PromiseLike<{ data: { id: string; company_name: string | null; profiles: { name: string | null } | null }[] | null; error: SliceError | null }>),
  ]);
  if (profiles.error) return { ...empty, error: `staff names: ${profiles.error.message}` };
  if (contractors.error) return { ...empty, error: `painter names: ${contractors.error.message}` };
  const nameOf = new Map<string, string>();
  for (const p of profiles.rows) if (p.name) nameOf.set(p.id, p.name);
  for (const c of contractors.rows) nameOf.set(c.id, c.profiles?.name?.trim() || c.company_name?.trim() || "Painter");

  const rows: MovementQueueRow[] = liveRows.map((r) => ({
    id: r.id, workOrderId: r.work_order_id, woRef: r.work_orders?.wo_ref ?? "",
    jobRef: r.work_orders ? jobRef({ job_no: r.work_orders.job_no, wo_ref: r.work_orders.wo_ref }) : "",
    where: r.work_orders?.wo_snapshot?.jobAddress || r.work_orders?.wo_snapshot?.jobTitle || r.work_orders?.wo_ref || "",
    jobStage: r.work_orders?.stage ?? null, jobStartDate: r.work_orders?.start_date ?? null,
    kind: r.kind, sourceKey: r.source_key, title: r.title, detail: r.detail, status: r.status,
    assigneeKind: r.assignee_kind, assigneeId: r.assignee_id, assigneeName: r.assignee_id ? nameOf.get(r.assignee_id) ?? null : null,
    fromKind: r.from_kind, toKind: r.to_kind, fromBranch: r.supplier_branches ? `${r.supplier_branches.brand} ${r.supplier_branches.branch}` : null,
    dueDate: r.due_date, half: r.half, time: r.time, orderedAt: r.ordered_at, plannedForStart: r.planned_for_start,
    sourceChangedAt: r.source_changed_at, problemNote: r.problem_note, updatedAt: r.updated_at,
  }));

  type LinkRow = {
    movement_id: string; equipment_item_id: string; label: string;
    equipment_items: { tag: string; name: string; status: string } | null;
    movements: { id: string; kind: MovementKind; status: MovementStatus; to_kind: PlaceKind | null; done_at: string | null; updated_at: string; work_order_id: string | null;
      work_orders: { wo_ref: string; stage: string; end_date: string | null; wo_snapshot: { jobAddress?: string; jobTitle?: string } | null } | null } | null;
  };
  const links = ((linksRes.data ?? []) as unknown as LinkRow[]).filter((l) => l.movements && l.equipment_items && l.equipment_items.status !== "retired");
  const movementsForLocation: MovementRow[] = [];
  const jobsForLocation = new Map<string, { id: string; stage: string }>();
  const byMovement = new Map<string, MovementRow>();
  for (const l of links) {
    const m = l.movements!;
    let row = byMovement.get(m.id);
    if (!row) {
      row = { ...emptyMovement(m.id), kind: m.kind, status: m.status, to_kind: m.to_kind, done_at: m.done_at, updated_at: m.updated_at, work_order_id: m.work_order_id, due_date: null };
      byMovement.set(m.id, row); movementsForLocation.push(row);
    }
    row.items.push({ movement_id: m.id, equipment_item_id: l.equipment_item_id, label: l.label });
    if (m.work_order_id && m.work_orders) jobsForLocation.set(m.work_order_id, { id: m.work_order_id, stage: m.work_orders.stage });
  }
  const stranded: StrandedItemRow[] = [];
  const seenItems = new Set<string>();
  for (const l of links) {
    if (seenItems.has(l.equipment_item_id)) continue;
    seenItems.add(l.equipment_item_id);
    const loc = itemLocation(l.equipment_item_id, { movements: movementsForLocation, jobs: [...jobsForLocation.values()] });
    if (loc.state !== "stranded" || !loc.movement?.work_order_id) continue;
    const out = links.find((x) => x.movement_id === loc.movement!.id)!;
    const ret = liveRows.find((r) => r.source_key === `return:${loc.movement!.id}`) ?? null;
    stranded.push({
      itemId: l.equipment_item_id, tag: l.equipment_items!.tag, name: l.equipment_items!.name, workOrderId: loc.movement.work_order_id,
      woRef: out.movements!.work_orders?.wo_ref ?? "", where: out.movements!.work_orders?.wo_snapshot?.jobAddress || out.movements!.work_orders?.wo_snapshot?.jobTitle || out.movements!.work_orders?.wo_ref || "",
      closedOn: out.movements!.work_orders?.end_date ?? null, returnMovementId: ret?.id ?? null, returnStatus: ret?.status ?? null,
    });
  }
  return { rows, stranded, settings: { planningHorizonDays: settings.planningHorizonDays, deliveryConfirmBy: settings.deliveryConfirmBy }, error: null };
}

/** A bare movement row for the location rule, which only reads kind, status, to_kind, done_at, updated_at, work_order_id and items. */
function emptyMovement(id: string): MovementRow {
  return {
    id, work_order_id: null, kind: "other", source_key: null, title: "", detail: null, assignee_kind: null, assignee_table: null, assignee_id: null,
    due_date: null, half: null, time: null, sequence: null, from_kind: null, from_branch_id: null, from_text: "", to_kind: null, to_branch_id: null, to_text: "",
    status: "tray", ordered_at: null, method_pref: null, duration_min: 60, client_notice: false, order_ref: "", lines: null, planned_for_start: null, return_due: null, blocked_by_movement_id: null,
    expected_cost_cents: null, note: "", problem_note: "", painter_confirmed_at: null, source_changed_at: null, booked_at: null, done_at: null,
    created_at: "", updated_at: "", items: [],
  };
}

// ---- source: the subcontractor agreement (agreement brief §7, 21 Oct 2026) ------------

export type AgreementQueueRow = {
  contractorId: string; name: string; employmentType: "contractor" | "employee"; active: boolean;
  kind: "new" | "existing"; gate: "ok" | "agreement_unsigned" | "agreement_expired";
  signed: boolean; source: "portal" | "uploaded" | null; expiresOn: string | null;
  requestedAt: string | null; graceUntil: string | null; createdAt: string;
};

/** A Melbourne calendar date as the instant its day ends (midday, so the bucket is that day). */
const melbourneMidday = (ymd: string) => new Date(`${ymd}T02:00:00Z`).toISOString();

/**
 * One item per active contractor (never an employee) with no signed, unexpired
 * agreement, and one per signed agreement inside its renewal window
 * (`renewalWarnDays`, 30) or past it. `today` is the Melbourne calendar date.
 */
export function buildAgreementItems(rows: readonly AgreementQueueRow[], renewalWarnDays: number, today: string, now: Date): WorkItem[] {
  const items: WorkItem[] = [];
  const dmy = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "Australia/Melbourne" });
  for (const r of rows) {
    if (!r.active || r.employmentType === "employee") continue;
    const expired = r.signed && r.expiresOn !== null && r.expiresOn < today;
    if (!r.signed || expired) {
      const subject: SubjectRef = { type: "contractor", id: r.contractorId };
      const asked = r.requestedAt !== null;
      const graceOpen = r.graceUntil !== null && now.getTime() < new Date(r.graceUntil).getTime();
      const detail = expired ? `Their agreement expired ${dmy(r.expiresOn as string)} — no job offers until they sign the new term.`
        : r.kind === "existing" && !asked ? "On the books before the portal agreement existed and not asked to sign yet. Request signature starts their grace window; or upload the paper copy."
        : r.kind === "existing" && graceOpen ? `Asked ${dmy((r.requestedAt as string).slice(0, 10))}; job offers stop ${dmy((r.graceUntil as string).slice(0, 10))} unless they sign.`
        : r.kind === "existing" ? `Asked ${dmy((r.requestedAt as string).slice(0, 10))} and the grace window has ended — no job offers until they sign.`
        : "A new contractor: no job offers until the agreement is signed in the portal.";
      items.push(finish({
        key: itemKey("agreement_unsigned", "contractor", r.contractorId, expired ? "expired" : asked ? "asked" : "unsigned"),
        kind: "agreement_unsigned", accountId: null, subjectRef: subject,
        title: `${r.name} — subcontractor agreement not signed`,
        detail,
        since: r.requestedAt ?? (expired ? melbourneMidday(r.expiresOn as string) : r.createdAt),
        dueAt: expired ? melbourneMidday(r.expiresOn as string) : r.graceUntil,
        action: { label: asked || expired ? "Open their record" : "Request signature", href: `/contractors/${r.contractorId}` },
      }, { valueCents: null, promisedToCustomer: false }, now));
      continue;
    }
    if (r.expiresOn !== null) {
      const days = Math.round((Date.UTC(+r.expiresOn.slice(0, 4), +r.expiresOn.slice(5, 7) - 1, +r.expiresOn.slice(8, 10)) - Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10))) / DAY_MS);
      if (days <= renewalWarnDays) {
        items.push(finish({
          key: itemKey("agreement_expiring", "contractor", r.contractorId, r.expiresOn),
          kind: "agreement_expiring", accountId: null, subjectRef: { type: "contractor", id: r.contractorId },
          title: `${r.name} — agreement expires ${dmy(r.expiresOn)}`,
          detail: `${days <= 0 ? "Expires today" : `${days} day${days === 1 ? "" : "s"} left`}. The portal is asking them to sign the new term; after the date, no job offers until they do.`,
          since: new Date(new Date(melbourneMidday(r.expiresOn)).getTime() - renewalWarnDays * DAY_MS).toISOString(),
          dueAt: melbourneMidday(r.expiresOn),
          action: { label: "Open their record", href: `/contractors/${r.contractorId}` },
        }, { valueCents: null, promisedToCustomer: false }, now));
      }
    }
  }
  return items;
}

async function readAgreementRows(supabase: SupabaseClient, now: Date): Promise<{ rows: AgreementQueueRow[]; renewalWarnDays: number; today: string; error: string | null }> {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const [st, cs, rules] = await Promise.all([
    supabase.rpc("agreement_statuses"),
    supabase.from("contractors").select("id, company_name, employment_type, active, created_at, profiles(name)"),
    supabase.from("settings").select("value").eq("key", "agreement_rules").maybeSingle(),
  ]);
  // Before migration 20270285 the RPC does not exist: no items, and the queue says nothing — the feature is simply not there yet.
  if (st.error && st.error.code === "42883") return { rows: [], renewalWarnDays: 30, today, error: null };
  const errors = [st.error, cs.error, rules.error].filter(Boolean).map((e) => e!.message);
  type CRow = { id: string; company_name: string | null; employment_type: string | null; active: boolean; created_at: string; profiles: { name: string | null } | null };
  const byId = new Map(((cs.data ?? []) as unknown as CRow[]).map((c) => [c.id, c]));
  type SRow = { contractor_id: string; kind: string; gate: string; source: string | null; signed_at: string | null; expires_on: string | null; requested_at: string | null; grace_until: string | null };
  const rows: AgreementQueueRow[] = ((st.data ?? []) as SRow[]).flatMap((r) => {
    const c = byId.get(r.contractor_id);
    if (!c) return [];
    return [{
      contractorId: r.contractor_id, name: c.profiles?.name?.trim() || c.company_name?.trim() || "A painter",
      employmentType: c.employment_type === "employee" ? "employee" as const : "contractor" as const, active: c.active,
      kind: r.kind === "existing" ? "existing" as const : "new" as const,
      gate: r.gate === "agreement_unsigned" || r.gate === "agreement_expired" ? r.gate : "ok" as const,
      signed: r.signed_at !== null, source: r.source === "portal" || r.source === "uploaded" ? r.source : null,
      expiresOn: r.expires_on, requestedAt: r.requested_at, graceUntil: r.grace_until, createdAt: c.created_at,
    }];
  });
  const warn = (rules.data as { value?: { renewalWarnDays?: unknown } } | null)?.value?.renewalWarnDays;
  return { rows, renewalWarnDays: Number.isInteger(warn) && (warn as number) >= 1 ? (warn as number) : 30, today, error: errors.length ? errors.join("; ") : null };
}

export async function buildPcWorkItems(supabase: SupabaseClient, now = new Date()): Promise<{ items: WorkItem[]; failure: string | null }> {
  const [checkins, callbacks, painters, qaChecks, painterMessages, siteVisits, materials, noWork, movements, agreements, colourMatches, dismissed] = await Promise.all([
    readJobCheckinRows(supabase, now),
    readCallbackRows(supabase),
    readPainterStatusRows(supabase),
    readQaCheckRows(supabase),
    readPainterMessageRows(supabase),
    readSiteVisitRows(supabase),
    readMaterialRequestRows(supabase),
    readNoWorkRequestRows(supabase),
    // Movements (brief §6, wired in Session 4 — the cards link to /pc/movements, which now exists).
    readMovementQueueRows(supabase),
    readAgreementRows(supabase, now),
    readColourMatchRows(supabase),
    supabase.from("work_item_dismissals").select("item_key, until").or(`until.is.null,until.gt.${now.toISOString()}`).limit(500),
  ]);
  if (checkins.error) return { items: [], failure: `Couldn't read the jobs for check-ins: ${checkins.error}` };
  const dismissals = (dismissed.error ? [] : (dismissed.data ?? [])) as Dismissal[];
  const built = [
    ...buildJobCheckinItems(checkins.rows, now),
    ...buildWoCallbackItems(callbacks.callbacks, callbacks.flagged, now),
    ...buildPainterStatusItems(painters.statuses, painters.changes, painters.bonuses, painters.held, now),
    ...buildQaCheckItems(qaChecks.rows, now),
    ...buildPainterMessageItems(painterMessages.rows, now),
    ...buildSiteVisitItems(siteVisits.rows, now),
    ...buildMaterialRequestItems(materials.rows, now),
    ...buildNoWorkRequestItems(noWork.rows, now),
    ...buildMovementWorkItems(movements.rows, movements.stranded, movements.settings, now),
    ...buildAgreementItems(agreements.rows, agreements.renewalWarnDays, agreements.today, now),
    ...buildColourMatchItems(colourMatches.rows, now),
  ];
  const items = sortItems(applyDismissals(pcItems(built), dismissals, now));
  const failures = [
    dismissed.error ? `Dismissals couldn't be read (${dismissed.error.message}) — a call you already made may show again.` : null,
    callbacks.error ? `Couldn't read the call backs (${callbacks.error}).` : null,
    painters.error ? `Couldn't read painter status (${painters.error}).` : null,
    qaChecks.error ? `Couldn't read the quality checks (${qaChecks.error}).` : null,
    painterMessages.error ? `Couldn't read the painters' messages (${painterMessages.error}).` : null,
    siteVisits.error ? `Couldn't read the site check-ins (${siteVisits.error}).` : null,
    materials.error ? `Couldn't read the materials requests (${materials.error}).` : null,
    noWork.error ? `Couldn't read the no-work requests (${noWork.error}).` : null,
    movements.error ? `Couldn't read the movements (${movements.error}).` : null,
    agreements.error ? `Couldn't read the subcontractor agreements (${agreements.error}).` : null,
    colourMatches.error ? `Couldn't read the outstanding colour matches (${colourMatches.error}).` : null,
  ].filter(Boolean);
  return { items, failure: failures.length ? failures.join(" ") : null };
}

export async function buildWorkQueue(supabase: SupabaseClient, now = new Date()): Promise<WorkQueue> {
  const nowIso = now.toISOString();
  const since90d = new Date(now.getTime() - 90 * 86_400_000).toISOString();

  const since30d = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  // P7: every capped read is ORDERED by its urgency key (oldest first), and a
  // read that fills its cap is reported on the queue rather than dropped silently.
  const CAP = { followups: 500, invoices: 500, callbacks: 200, wizard: 300, lapsed: 300, inbound: 400, rebook: 200, quotes: 500 };
  const truncated: string[] = [];
  // Tom, 3 Dec 2026: jobs past their end date with money still to raise. Started here so it
  // travels with the reads below; one bounded round trip, and a failure is said, not hidden.
  const pastEndRead = loadPastEndJobs(supabase, now)
    .catch((e: unknown) => ({ jobs: [] as PastEndJob[], error: e instanceof Error ? e.message : String(e), truncated: false }));
  const [snoozeAcc, invoices, callbacks, queued, pendingHolds, dismissed, changeReqs, handoffs, wizardRows, lapsedEvents, inboundMsgs, delayedAcc, thresholds, unmappedSuburbs, visitRequests, bookingRules, declinedVisits, movedEvents, gcalConns, zoneEstimators] = await Promise.all([
    supabase.from("accounts")
      .select("id, name, email, snoozed_until, followup_due_at, followup_note")
      .or(`snoozed_until.lte.${nowIso},followup_due_at.lte.${nowIso}`)
      .order("followup_due_at", { ascending: true, nullsFirst: false })
      .limit(CAP.followups),
    realOnly(supabase.from("invoices")
      .select("id, estimate_id, kind, status, total_inc_cents, due_on, issued_on, estimates(account_id, accepted_name, title, job_address:sent_snapshot->>jobAddress)"))
      .in("status", [...OPEN_STATUSES])
      .order("due_on", { ascending: true, nullsFirst: false })
      .limit(CAP.invoices),
    realOnly(supabase.from("crm_events")
      .select("id, account_id, occurred_at, payload"))
      .eq("type", "callback_requested")
      .gte("occurred_at", since90d)
      .order("occurred_at", { ascending: true })
      .limit(CAP.callbacks),
    supabase.from("campaign_messages")
      .select("id", { count: "exact", head: true })
      .eq("state", "queued"),
    supabase.from("automation_holds")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
    supabase.from("work_item_dismissals")
      .select("item_key, until")
      .or(`until.is.null,until.gt.${nowIso}`)
      .limit(500),
    supabase.from("estimate_events")
      .select("id, estimate_id, created_at, payload, estimates(account_id, title)")
      .eq("type", "change_request")
      .gte("created_at", since90d)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase.from("agent_handoffs")
      .select("id, conversation_id, reason, status, requested_at, escalated_at, claimed_by, agent_conversations(account_id, estimate_id, accounts(name, email))")
      .in("status", ["requested", "claimed", "active"])
      .order("requested_at", { ascending: true })
      .limit(100),
    // Buckets brief §4: sessions in A, B or C+ from the last 30 days. Until
    // migration 20270107 runs the columns don't exist and the read errors;
    // the queue stands up without them.
    supabase.from("wizard_drafts")
      .select("id, account_id, estimate_id, name, email, phone, address, suburb, job_type, bucket, outcome, outcome_at, outcome_note, dropped_at, furthest_page, pages_total, active_seconds, last_seen_at, est_value_cents, entry_source")
      .in("bucket", ["ready_call", "ready_visit", "needs_help", "priced_no_request"])
      .gte("last_seen_at", since30d)
      .order("last_seen_at", { ascending: false })
      .limit(CAP.wizard),
    // P1: quotes that lapsed in the last 60 days, with the estimate as it is now.
    realOnly(supabase.from("crm_events")
      .select("id, account_id, estimate_id, occurred_at, payload, estimates(status, title, viewed_at, office_mark)"))
      .eq("type", "estimate_lapsed")
      .gte("occurred_at", new Date(now.getTime() - 60 * 86_400_000).toISOString())
      .order("occurred_at", { ascending: true })
      .limit(CAP.lapsed),
    // P3: what customers wrote to us in the last 30 days, matched or not.
    realOnly(supabase.from("messages")
      .select("id, account_id, channel, subject, body, from_address, occurred_at, read_at"))
      .eq("direction", "in")
      .gte("occurred_at", since30d)
      .order("occurred_at", { ascending: true })
      .limit(CAP.inbound),
    // P4/P7: a delay that ended is its own item — a state-bounded read, ordered by
    // when it ended. (Quiet states are looked up for the queue's own customers below,
    // not by scanning every non-active account.)
    supabase.from("accounts")
      .select("id, name, email, phone, relationship_state, state_until, state_note, state_reason")
      .eq("relationship_state", "delayed").lte("state_until", nowIso)
      .order("state_until", { ascending: true })
      .limit(300),
    loadCrmThresholds(supabase),
    supabase.from("visit_unmapped_suburbs")
      .select("id, suburb, postcode, first_seen_at, last_seen_at, hits, last_estimate_id")
      .is("resolved_at", null)
      .order("first_seen_at", { ascending: true })
      .limit(CAP.callbacks),
    supabase.from("visit_requests")
      .select("id, kind, account_id, estimate_id, zone, suburb, name, mobile, note, preferred_days, time_of_day, created_at, due_at")
      .is("answered_at", null)
      .order("due_at", { ascending: true })
      .limit(CAP.callbacks),
    supabase.from("settings").select("value").eq("key", "visit_booking_rules").maybeSingle(),
    supabase.from("visits")
      .select("id, account_id, estimate_id, starts_at, cancelled_at, cancel_reason, customer_name, suburb")
      .eq("status", "cancelled").eq("cancel_reason", "declined_invitation").gte("cancelled_at", since30d)
      .order("cancelled_at", { ascending: false }).limit(CAP.rebook),
    supabase.from("staff_gcal_events")
      .select("id, ref_id, staff_id, google_start, moved_seen_at, profiles!staff_gcal_events_staff_id_fkey(name)")
      .eq("kind", "visit").not("moved_seen_at", "is", null).is("moved_acknowledged_at", null).limit(CAP.rebook),
    supabase.from("staff_gcal_connections").select("staff_id, google_email, sync_error, scopes, profiles!staff_gcal_connections_staff_id_fkey(name)").limit(50),
    supabase.from("visit_zones").select("key, estimator_id, profiles!visit_zones_estimator_id_fkey(name)").limit(10),
  ]);
  const delayedRows = ((delayedAcc.error ? [] : (delayedAcc.data ?? [])) as Array<DelayedAccountRow & { relationship_state: string }>);
  const hit = (name: string, rows: unknown[] | null | undefined, cap: number) => { if ((rows?.length ?? 0) >= cap) truncated.push(name); };
  hit("follow-ups", snoozeAcc.data, CAP.followups); hit("invoices", invoices.data, CAP.invoices); hit("callbacks", callbacks.data, CAP.callbacks);
  hit("online estimates", wizardRows.data, CAP.wizard); hit("lapsed quotes", lapsedEvents.data, CAP.lapsed); hit("messages", inboundMsgs.data, CAP.inbound);
  // Tom, 15 Sep: every quote out with a customer, so the ones gone quiet
  // become follow-ups. Sent in the last 90 days — older ones have lapsed
  // (their own item) or are being ignored on purpose.
  const quoteRes = await realOnly(supabase.from("estimates")
    .select("id, title, account_id, status, sent_at, created_at, viewed_at, total_cents, source, office_mark"))
    .eq("status", "sent").not("account_id", "is", null)
    .gte("sent_at", since90d)
    .order("sent_at", { ascending: false }).limit(CAP.quotes);
  const quoteRows = (quoteRes.error ? [] : (quoteRes.data ?? [])) as unknown as QuietQuoteRow[];
  hit("quotes out", quoteRows, CAP.quotes);
  // Tom, 7 Oct: who has said yes lately — the latest acceptance per customer
  // answers every follow-up asked for before it (quiet quote, callback, online
  // estimate). 90 days matches the quote window above; a read that fails
  // suppresses nothing, so a follow-up is shown rather than lost.
  const acceptRes = await realOnly(supabase.from("estimates").select("account_id, accepted_at, created_at"))
    .eq("status", "accepted").not("account_id", "is", null)
    .or(`accepted_at.gte.${since90d},and(accepted_at.is.null,created_at.gte.${since90d})`)
    .order("accepted_at", { ascending: false, nullsFirst: false }).limit(1000);
  if (acceptRes.error) truncated.push("acceptances: read failed");
  const acceptedAt = new Map<string, string>();
  for (const r of (acceptRes.error ? [] : (acceptRes.data ?? [])) as Array<{ account_id: string | null; accepted_at: string | null; created_at: string }>) {
    if (!r.account_id) continue;
    const at = r.accepted_at ?? r.created_at;
    const have = acceptedAt.get(r.account_id);
    if (!have || at > have) acceptedAt.set(r.account_id, at);
  }
  const quoteAccountIds = [...new Set(quoteRows.map((r) => r.account_id).filter(Boolean))];
  const [quoteAttempts, quoteAccounts] = await Promise.all([
    inSlices(quoteAccountIds, (ids) => supabase.from("crm_events").select("account_id, occurred_at")
      .in("type", [...CHASE_EVENT_TYPES]).in("account_id", ids).gte("occurred_at", since90d).limit(ids.length * 8)),
    inSlices(quoteAccountIds, (ids) => supabase.from("accounts").select("id, name, email, phone, temperature").in("id", ids)),
  ]);
  const quoteNames = new Map(((quoteAccounts) as Array<{ id: string; name: string | null; email: string | null; phone: string | null }>)
    .map((a) => [a.id, a.name || a.email || a.phone || "A customer"]));
  const quoteTemps = new Map(((quoteAccounts) as Array<{ id: string; temperature: string | null }>).map((a) => [a.id, a.temperature]));
  // Airtable handover (16 Sep): signed jobs whose feed had no per-area hours.
  const hoursRes = await realOnly(supabase.from("estimates")
    .select("id, title, account_id, accepted_at, created_at, total_cents, external_ref"))
    .eq("source", "paintscout").eq("status", "accepted").contains("external_ref", { hours_pending: true })
    .order("accepted_at", { ascending: true }).limit(200);
  const hoursRows = (hoursRes.error ? [] : (hoursRes.data ?? [])) as unknown as HoursPendingRow[];
  // Employed painters (S3): standing "can't make it" flags. Three bounded
  // reads; a table that predates 20270154 just yields nothing.
  const [flagRes, activeRes, moveRes] = await Promise.all([
    realOnly(supabase.from("wo_events")
      .select("id, work_order_id, created_at, meta, work_orders(wo_ref, wo_snapshot)"))
      .eq("type", "assignment_cant_make_it").gte("created_at", since30d)
      .order("created_at", { ascending: true }).limit(200),
    realOnly(supabase.from("wo_assignments").select("id, contractor_id, start_date, end_date, status, work_order_id, accepted_at, work_orders(wo_ref, wo_snapshot)"))
      .neq("status", "released").gte("end_date", melbourneDatePlus(now, -7)).limit(500),
    realOnly(supabase.from("wo_events").select("created_at, meta"))
      .eq("type", "assignment_dates_changed").gte("created_at", since30d).limit(500),
  ]);
  const flagRows = (flagRes.error ? [] : (flagRes.data ?? [])) as unknown as CantMakeItEventRow[];
  const activeRows = (activeRes.error ? [] : (activeRes.data ?? [])) as unknown as ActiveAssignmentRow[];
  const moveRows = (moveRes.error ? [] : (moveRes.data ?? [])) as unknown as DatesChangedEventRow[];
  // S7: undecided leave / RDO requests. Staff-only table; a session that
  // cannot read it gets nothing. (Clocked days no longer wait on anyone — 7 Oct 2026.)
  const leaveRes = await supabase.from("contractor_unavailability").select("id, contractor_id, kind, start_date, end_date, reason, created_at")
      .in("kind", ["leave", "rdo"]).is("approved_at", null).is("declined_at", null)
      .gte("end_date", melbourneDatePlus(now, 0)).order("start_date", { ascending: true }).limit(200);
  const leaveRows = (leaveRes.error ? [] : (leaveRes.data ?? [])) as LeaveRequestRow[];
  // Tom, 1 Oct: open holds starting within the week, and whether their job
  // has since been booked (which resolves them). Staff-only table; a table
  // that predates 20270209 simply yields nothing.
  const todayMel = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const holdRes = await realOnly(supabase.from("schedule_holds")
    .select("id, contractor_id, start_date, end_date, work_order_id, note, created_at, released_at, work_orders(wo_ref, wo_snapshot)"))
    .is("released_at", null)
    .gte("end_date", todayMel)
    .lte("start_date", new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now.getTime() + HOLD_NUDGE_DAYS * 86_400_000)))
    .order("start_date", { ascending: true }).limit(200);
  const holdRows = (holdRes.error ? [] : (holdRes.data ?? [])) as unknown as HoldQueueRow[];
  const holdWoIds = [...new Set(holdRows.map((h) => h.work_order_id).filter((x): x is string => !!x))];
  const [holdOffers, holdAssignments] = await Promise.all([
    inSlices(holdWoIds, (ids) => supabase.from("booking_offers").select("work_order_id").in("work_order_id", ids).in("state", ["offered", "proposed", "accepted"])),
    inSlices(holdWoIds, (ids) => supabase.from("wo_assignments").select("work_order_id").in("work_order_id", ids).neq("status", "released")),
  ]);
  const holdBooked = new Set<string>([...holdOffers, ...holdAssignments].map((r) => (r as { work_order_id: string }).work_order_id));
  // Tom, 25 Sep: customer check-ins on running jobs, and the after-job call on
  // short ones. Built here so the keys exist for dismissals; SHOWN on PC
  // Command (homeOf = "pc"), not on Today.
  const checkinRes = await readJobCheckinRows(supabase, now);
  if (checkinRes.error) truncated.push("job_checkins: read failed");
  const checkinRows = checkinRes.rows;
  const flagPainterIds = [...new Set([
    ...flagRows.map((f) => f.meta?.contractor_id),
    ...activeRows.filter((a) => !a.accepted_at).map((a) => a.contractor_id),
    ...leaveRows.map((r) => r.contractor_id),
    ...holdRows.map((h) => h.contractor_id),
  ].filter((x): x is string => !!x))];
  const flagPainters = await inSlices(flagPainterIds, (ids) => supabase.from("contractors").select("id, company_name, profiles(name)").in("id", ids));
  const painterNames = new Map((flagPainters as unknown as Array<{ id: string; company_name: string | null; profiles: { name: string | null } | null }>)
    .map((c) => [c.id, c.profiles?.name || c.company_name || "A painter"]));
  // Tom, 7 Sep: open estimates still waiting on the estimator's photo sign-off.
  const photoRes = await realOnly(supabase.from("estimates")
    .select("id, title, account_id, created_at, status, builder_state"))
    .eq("status", "draft").contains("builder_state", { aiDeferred: [{ kind: "photo_review" }] })
    .gte("created_at", new Date(now.getTime() - 60 * 86_400_000).toISOString())
    .order("created_at", { ascending: false }).limit(100);
  const photoRows = (photoRes.error ? [] : (photoRes.data ?? [])) as unknown as PhotoReviewRow[];
  /**
   * §5 (⚑7) · C5: the confirmation queue, FROM THE TABLE.
   *
   * This used to scan `estimates` for a jsonb marker
   * (`builder_state.prepPack.kind = 'desk_check'`). It now reads the rows that
   * record the promise itself, joined to the estimate for the money and the
   * name. Open states only — a fixed or declined request is history, and the
   * turnaround warning chases the open ones.
   */
  const deskRes = await supabase.from("confirmation_requests")
    .select("id, estimate_id, requested_at, kind, status, suggested_action, assigned_to, estimates(title, account_id, total_cents, builder_state, sent_at)")
    .in("status", ["requested", "question_asked"])
    .limit(200);
  if (deskRes.error) truncated.push("confirmation_requests: read failed");
  const deskRows = (deskRes.error ? [] : (deskRes.data ?? [])) as unknown as DeskCheckRow[];
  const deskSends = await readDeskCheckSends(supabase, deskRows);
  if (deskSends.error) truncated.push("desk check sends: read failed");
  // The turnaround the customer was promised — the same row the hand-off screen
  // reads, so the queue cannot chase a different number than the one we gave.
  const deskTurnaround = await supabase
    .from("settings").select("value").eq("key", "confirmation_turnaround").maybeSingle()
    .then((r) => turnaroundFromSettings((r.data as { value?: unknown } | null)?.value));
  const deskPolicy: WizardPolicySettings = await supabase
    .from("settings").select("key, value").eq("key", "wizard_policy").maybeSingle()
    .then((r) => (r.data ? policyFromSettings(settingValue([r.data as { key: string; value: unknown }], "wizard_policy")) : DEFAULT_POLICY));
  // P6: visits that didn't happen, and any booking since (which closes them).
  const since60d = new Date(now.getTime() - 60 * 86_400_000).toISOString();
  const [rebookRes, laterRes] = await Promise.all([
    supabase.from("visits").select("id, account_id, status, starts_at, outcome_at, updated_at, customer_name, address, customer_phone, outcome_note")
      .in("status", ["no_show", "rebook"]).gte("updated_at", since60d).order("updated_at", { ascending: true }).limit(CAP.rebook),
    supabase.from("visits").select("account_id, starts_at, created_at").eq("status", "booked").gte("created_at", since60d).limit(500),
  ]);
  const rebookRows = (rebookRes.error ? [] : (rebookRes.data ?? [])) as RebookVisitRow[];
  const laterBooked = (laterRes.error ? [] : (laterRes.data ?? [])) as Array<{ account_id: string | null; starts_at: string; created_at: string }>;
  // Estimates tab session 2 (C1): visits done in the last 30 days, and the estimates their customers have been sent since.
  const afterVisit = await loadAfterVisitFacts(supabase, now);
  if (afterVisit.error) truncated.push(afterVisit.error);
  const inboundRows = (inboundMsgs.error ? [] : (inboundMsgs.data ?? [])) as unknown as InboundMessageRow[];
  const inboundAccountIds = [...new Set(inboundRows.map((m) => m.account_id).filter((x): x is string => Boolean(x)))];
  const [outboundTouches, inboundAttempts, inboundAccounts] = await Promise.all([
    inSlices(inboundAccountIds, (ids) => supabase.from("messages").select("account_id, occurred_at, sender_role").eq("direction", "out")
      .not("status", "in", "(failed,not_configured,suppressed)").not("sender_role", "in", "(system,assistant)")
      .in("account_id", ids).gte("occurred_at", since30d).limit(ids.length * 8)),
    inSlices(inboundAccountIds, (ids) => supabase.from("crm_events").select("account_id, occurred_at")
      .in("type", ["call_connected", "call_no_answer", "message_left"]).in("account_id", ids).gte("occurred_at", since30d).limit(ids.length * 5)),
    inSlices(inboundAccountIds, (ids) => supabase.from("accounts").select("id, name, email, phone").in("id", ids)),
  ]);
  const inboundNames = new Map(((inboundAccounts) as Array<{ id: string; name: string | null; email: string | null; phone: string | null }>)
    .map((a) => [a.id, a.name || a.email || a.phone || "A customer"]));
  const lapsedRows = (lapsedEvents.error ? [] : (lapsedEvents.data ?? [])) as unknown as LapsedEventRow[];
  const lapsedAccountIds = [...new Set(lapsedRows.map((r) => r.account_id).filter(Boolean))];
  const [lapsedAttempts, lapsedAccounts] = await Promise.all([
    inSlices(lapsedAccountIds, (ids) => supabase.from("crm_events").select("account_id, occurred_at")
      .in("type", [...CHASE_EVENT_TYPES]).in("account_id", ids)
      .gte("occurred_at", new Date(now.getTime() - 60 * 86_400_000).toISOString()).limit(ids.length * 5)),
    inSlices(lapsedAccountIds, (ids) => supabase.from("accounts").select("id, name, email, phone").in("id", ids)),
  ]);
  const lapsedNames = new Map(((lapsedAccounts) as Array<{ id: string; name: string | null; email: string | null; phone: string | null }>)
    .map((a) => [a.id, a.name || a.email || a.phone || "A customer"]));
  const wzRows = (wizardRows.error ? [] : (wizardRows.data ?? [])) as unknown as WizardQueueRow[];
  const wzAccountIds = [...new Set(wzRows.map((r) => r.account_id).filter((x): x is string => Boolean(x)))];
  const wzAttempts = await inSlices(wzAccountIds, (ids) => realOnly(supabase.from("crm_events").select("account_id, occurred_at"))
    .in("type", ["call_connected", "call_no_answer", "message_left"]).in("account_id", ids).gte("occurred_at", since30d).limit(ids.length * 5));
  // L8: the "priced" sessions whose lead has tightened — their stage, from the one stage engine.
  const tightened = await loadTightenedLeads(supabase, wzRows, now);
  if (tightened.error) truncated.push(`tightened leads: ${tightened.error}`);
  // A change request is answered by a staff reply in that estimate's thread.
  const crRows = ((changeReqs.error ? [] : changeReqs.data) ?? []) as unknown as ChangeRequestRow[];
  const crEstimateIds = [...new Set(crRows.map((r) => r.estimate_id))];
  const staffReplies = await inSlices(crEstimateIds, (ids) => supabase.from("estimate_messages").select("estimate_id, created_at").eq("direction", "staff").neq("via", AUTO_VIA).in("estimate_id", ids).gte("created_at", since90d).limit(ids.length * 5));

  // Callback items need the later call attempts and the names — two more
  // bounded reads, only when there are callbacks to judge.
  const cbRows = (callbacks.data ?? []) as CallbackEventRow[];
  const cbAccountIds = [...new Set(cbRows.map((c) => c.account_id))];
  const [attempts, cbAccounts] = await Promise.all([
    inSlices(cbAccountIds, (ids) => supabase.from("crm_events").select("account_id, occurred_at")
      .in("type", ["call_connected", "call_no_answer", "message_left"]).in("account_id", ids).gte("occurred_at", since90d).limit(ids.length * 5)),
    inSlices(cbAccountIds, (ids) => supabase.from("accounts").select("id, name, email").in("id", ids)),
  ]);

  // Snooze reasons live in the event log, not on the account row.
  const snoozeRows = (snoozeAcc.data ?? []) as SnoozeAccountRow[];
  const snoozedIds = snoozeRows.filter((a) => a.snoozed_until).map((a) => a.id);
  const reasons = await inSlices(snoozedIds, (ids) => realOnly(supabase.from("crm_events")
    .select("account_id, payload, occurred_at")).eq("type", "snoozed").in("account_id", ids).order("occurred_at", { ascending: false }).limit(ids.length * 3));

  type InvJoin = {
    id: string; estimate_id: string; kind: string; status: string;
    total_inc_cents: number; due_on: string | null; issued_on: string | null;
    estimates: { account_id: string | null; accepted_name: string | null; title: string | null; job_address: string | null } | null;
  };
  const invRows: QueueInvoiceRow[] = ((invoices.data ?? []) as unknown as InvJoin[]).map((r) => ({
    id: r.id,
    estimateId: r.estimate_id,
    kind: r.kind as DeriveInvoice["kind"],
    status: r.status as DeriveInvoice["status"],
    totalIncCents: r.total_inc_cents,
    dueOn: r.due_on,
    issuedOn: r.issued_on,
    accountId: r.estimates?.account_id ?? null,
    customerName: r.estimates?.accepted_name ?? r.estimates?.title ?? null,
    jobAddress: r.estimates?.job_address ?? null,
  }));
  const invIds = invRows.map((r) => r.id);
  const pastEnd = await pastEndRead;
  if (pastEnd.error) truncated.push(`jobs past their end date: read failed (${pastEnd.error})`);
  if (pastEnd.truncated) truncated.push("jobs past their end date");
  const payRows = await inSlices(invIds, (ids) => supabase.from("payments").select("invoice_id, amount_cents, status, paid_on").in("invoice_id", ids));
  const payments: DerivePayment[] = ((payRows) as Array<{ invoice_id: string; amount_cents: number; status: string; paid_on: string | null }>)
    .map((p) => ({ invoiceId: p.invoice_id, amountCents: p.amount_cents, status: p.status, paidOn: p.paid_on }));

  const names = new Map(((cbAccounts) as Array<{ id: string; name: string | null; email: string }>)
    .map((a) => [a.id, a.name || a.email]));

  // S5: the visits behind "moved in Google" mapping rows (ref_id carries no FK, so no embed).
  const movedIds = ((movedEvents.error ? [] : (movedEvents.data ?? [])) as Array<{ ref_id: string }>).map((r) => r.ref_id);
  const movedVisits = movedIds.length
    ? (await inSlices(movedIds, (ids) => supabase.from("visits").select("id, starts_at, status, account_id, estimate_id, customer_name").in("id", ids))) as Array<{ id: string; starts_at: string; status: string; account_id: string | null; estimate_id: string | null; customer_name: string | null }>
    : [];

  const raw = [
    ...buildSnoozeItems(snoozeRows, reasons as SnoozeReasonRow[], now),
    ...buildInvoiceItems(invRows, payments, now),
    ...buildPastEndItems(pastEnd.jobs, now),
    ...buildCallbackItems(cbRows, attempts as ContactEventRow[], names, now, acceptedAt),
    ...buildApprovalItem(queued.count ?? 0, now),
    ...buildMessageApprovalItem(pendingHolds.error ? 0 : pendingHolds.count ?? 0, now),
    ...buildChangeRequestItems(crRows, staffReplies as StaffReplyRow[], now),
    ...buildHandoffItems(((handoffs.error ? [] : handoffs.data) ?? []) as unknown as HandoffQueueRow[], now),
    ...buildWizardItems(wzRows, wzAttempts as ContactEventRow[], now, acceptedAt, new Set(tightened.rows.map((r) => r.draftId))),
    ...buildTightenedCallItems(tightened.rows, wzAttempts as ContactEventRow[], deskPolicy, now),
    ...buildLapsedItems(lapsedRows, lapsedAttempts as ContactEventRow[], lapsedNames, now),
    ...buildQuietQuoteItems(quoteRows, quoteAttempts as ContactEventRow[], quoteNames, thresholds, now, quoteTemps, acceptedAt),
    ...buildHoursPendingItems(hoursRows, now),
    // A read that fails before migration 20270212 is on the database adds nothing (same shape as handoffs above).
    ...buildUnmappedSuburbItems(((unmappedSuburbs.error ? [] : unmappedSuburbs.data) ?? []) as UnmappedSuburbRow[], now),
    ...buildVisitRequestItems(((visitRequests.error ? [] : visitRequests.data) ?? []) as unknown as VisitRequestRow[], now),
    ...buildHolidaysItem(bookingRules.error ? [] : mergeBookingRules(bookingRules.data?.value).publicHolidays, now),
    ...buildDeclinedVisitItems(((declinedVisits.error ? [] : declinedVisits.data) ?? []) as unknown as DeclinedVisitRow[], now),
    ...buildMovedVisitItems(movedRows(movedEvents.error ? [] : (movedEvents.data ?? []), movedVisits), now),
    ...buildGcalFailedItems(connRows(gcalConns.error ? [] : (gcalConns.data ?? [])), now),
    ...buildCalendarMissingItems(
      ((zoneEstimators.error ? [] : (zoneEstimators.data ?? [])) as unknown as Array<{ key: string; estimator_id: string | null; profiles?: { name?: string | null } | null }>).map((z) => ({ key: z.key, estimator_id: z.estimator_id, estimator_name: z.profiles?.name ?? null })),
      connRows(gcalConns.error ? [] : (gcalConns.data ?? [])),
      bookingRules.error ? false : mergeBookingRules(bookingRules.data?.value).calendarRequired, now),
    ...buildEmployeeReassignItems(flagRows, activeRows, moveRows, painterNames, now),
    ...buildEmployeeUnacceptedItems(activeRows, painterNames, now),
    ...buildLeaveRequestItems(leaveRows, painterNames, now),
    ...buildHoldItems(holdRows, holdBooked, painterNames, now),
    ...buildJobCheckinItems(checkinRows, now),
    ...buildMessageItems(inboundRows, outboundTouches as OutboundTouchRow[], inboundAttempts as ContactEventRow[], inboundNames, now, thresholds.messageOverdueHours),
    ...buildDelayEndedItems(delayedRows, now),
    ...buildRebookItems(rebookRows, laterBooked, now),
    ...buildEstimateAfterVisitItems(afterVisit.rows, afterVisit.estimates, now),
    ...buildPhotoReviewItems(photoRows, now),
    ...buildDeskCheckItems(deskRows, deskPolicy, now, deskTurnaround, deskSends.sends),
  ];

  // P7: the states and owners of the customers actually on the queue — a
  // lookup by id, never a scan of every non-active account.
  const rawAccountIds = [...new Set(raw.map((i) => i.accountId).filter((x): x is string => !!x))];
  const quietIds = new Set<string>();
  const lostIds = new Set<string>();
  const ownerOf = new Map<string, string | null>();
  const accs = await inSlices(rawAccountIds, (ids) => supabase.from("accounts").select("id, relationship_state, state_until, owner_id").in("id", ids));
  for (const a of accs as Array<{ id: string; relationship_state: string; state_until: string | null; owner_id: string | null }>) {
    if (isQuiet(a.relationship_state, a.state_until, now)) quietIds.add(a.id);
    if (a.relationship_state === "lost") lostIds.add(a.id);
    ownerOf.set(a.id, a.owner_id ?? null);
  }
  for (const i of raw) if (i.accountId) i.ownerId = ownerOf.get(i.accountId) ?? null;

  // Until migration 20261217 runs, the dismissals table doesn't exist and the
  // read errors; the queue must still stand up (house law: inert-but-safe).
  const dismissals = (dismissed.error ? [] : (dismissed.data ?? [])) as Dismissal[];

  // The CRM's queue: Today, the badge, the dashboard. PC-homed kinds are built
  // (their keys are what dismissals hang off) and then handed to PC Command.
  return assembleQueue(crmItems(suppressLost(suppressQuiet(raw, quietIds), lostIds)), dismissals, now, truncated);
}

// ---- C7b: the estimates page's view of the queue ----------------------------

/**
 * "Waiting on you" on /estimates (C7b) is THIS queue, narrowed to the subjects
 * that page is about. It lives here, beside the evaluator, so the tab and CRM
 * Today are provably the same list: both call `getWorkQueue()` and this is
 * the only thing between the two renders. No second query, badge or count.
 */
export function estimatesPageItems(items: readonly WorkItem[]): WorkItem[] {
  // Tom, 15 Sep: a quote to chase (followup_due) is a CRM job, not an
  // estimator's — it stays on Today and off the Waiting tab, which Tom was
  // tidying the same day.
  return items.filter((i) => i.kind !== "followup_due" && (i.subjectRef.type === "estimate" || i.subjectRef.type === "wizard_session"));
}

/**
 * Estimates tab session 4 (brief §4.4): the Work queue view — every item
 * about an estimate or a wizard session, chases included (unlike the Waiting
 * tab above), plus a done visit still waiting for its estimate. A filter of
 * the ONE queue, in its own ranking; it builds nothing of its own.
 */
export function estimatesWorkQueueItems(items: readonly WorkItem[]): WorkItem[] {
  return items.filter((i) => i.subjectRef.type === "estimate" || i.subjectRef.type === "wizard_session" || i.kind === "estimate_after_visit");
}

/**
 * L8's reads: of the "priced, nothing asked" sessions with an estimate, the
 * ones whose estimate is a wizard lead (an unsent draft with a lead snapshot)
 * at "Tightened, no action". Two reads by id plus the stage loader's — never
 * one per session. A refused read is returned, never treated as "none".
 */
async function loadTightenedLeads(supabase: SupabaseClient, wzRows: readonly WizardQueueRow[], now: Date): Promise<{ rows: TightenedLeadRow[]; error: string | null }> {
  const priced = wzRows.filter((r) => r.bucket === "priced_no_request" && r.estimate_id);
  if (priced.length === 0) return { rows: [], error: null };
  const estIds = [...new Set(priced.map((r) => r.estimate_id as string))];
  const draftIds = priced.map((r) => r.id);
  const [ests, drafts] = await Promise.all([
    sliceRead(estIds, (ids) => realOnly(supabase.from("estimates")
      .select(`${STAGE_ESTIMATE_COLUMNS}, brand, lead_snapshot, contact_phone:builder_state->contact->>phone`))
      .in("id", ids).eq("status", "draft").is("sent_at", null).not("lead_snapshot", "is", null)),
    sliceRead(draftIds, (ids) => supabase.from("wizard_drafts").select(STAGE_DRAFT_COLUMNS).in("id", ids)),
  ]);
  const failed = ests.error ?? drafts.error;
  if (failed) return { rows: [], error: failed.message ?? "read failed" };
  type E = StageEstimateRow & { brand: string | null; lead_snapshot: unknown; contact_phone: string | null };
  const estOf = new Map((ests.rows as unknown as E[]).map((e) => [e.id, e]));
  const draftOf = new Map((drafts.rows as unknown as StageDraftRow[]).map((d) => [d.id, d]));
  const subjects = priced.filter((r) => estOf.has(r.estimate_id as string))
    .map((r) => ({ session: r, estimate: estOf.get(r.estimate_id as string)!, draft: draftOf.get(r.id) ?? null }));
  if (subjects.length === 0) return { rows: [], error: null };
  const staged = await loadEstimateStages(supabase, subjects.map((s) => ({ estimate: s.estimate, draft: s.draft })), now);
  if (!staged.ok) return { rows: [], error: staged.error };
  const rows: TightenedLeadRow[] = [];
  for (const s of subjects) {
    const st = staged.stages.get(s.estimate.id)?.result;
    const snap = parseLeadSnapshot(s.estimate.lead_snapshot);
    if (st?.stage !== "tightened_no_action" || !snap) continue;
    rows.push({
      draftId: s.session.id, estimateId: s.estimate.id, accountId: s.estimate.account_id ?? s.session.account_id, since: st.since,
      firstName: snap.firstName || journeyWho(s.session), phone: s.estimate.contact_phone || s.session.phone,
      address: streetOf(snap.address) || s.session.address || s.session.suburb || "their place",
      loCents: snap.rangeLoCents, hiCents: snap.rangeHiCents, jobType: snap.jobType, biggerJob: snap.biggerJob, brand: s.estimate.brand,
    });
  }
  return { rows, error: null };
}

/**
 * Staff alerts (Tom, 10 Sep 2026) — the client-safe half.
 *
 * "Which staff member sees each of these": the six office events below are
 * automations (lib/automations/registry.ts, audience "office") and each
 * staff login carries its own routing map, profiles.staff_notify —
 * { eventKey: ["email", "sms"] }, a sibling of staff_access. Missing key =
 * that person is not told. The server half (lib/staff/notify.ts) reads the
 * map and sends through lib/messaging/send.
 */

export const STAFF_NOTIFY_CHANNELS = ["email", "sms"] as const;
export type StaffNotifyChannel = (typeof STAFF_NOTIFY_CHANNELS)[number];

export const STAFF_EVENTS = [
  { key: "office_estimate_accepted",   label: "Contract accepted",        short: "Accepted" },
  { key: "office_job_accepted",        label: "Job accepted by painter",  short: "Job accepted" },
  { key: "office_job_declined",        label: "Job declined by painter",  short: "Job declined" },
  { key: "office_invoice_paid",        label: "Invoice paid",             short: "Invoice paid" },
  { key: "office_variation_raised",    label: "Variation raised",         short: "Variation" },
  { key: "office_contractor_invoice",  label: "Contractor invoice in",    short: "Painter invoice" },
  /** Session 3 (16 Sep 2026): walkthrough done, pack sent, no signature after N hours. */
  { key: "office_signoff_overdue",     label: "Sign-off overdue",         short: "Sign-off" },
  /** Tom, 20 Sep 2026: a customer wrote on their estimate's chat. */
  /** E8 (R4, 17 Nov 2026): routed by the office hours like the three below — Text is the after-hours text. */
  { key: "office_estimate_chat",       label: "Customer chat message (E8)", short: "Chat", byHours: true },
  /**
   * Lead L9 / L10 / L13 (R4, 17 Nov 2026): a customer asked for help, a visit or a call. Routed by
   * the office hours (lib/staff/requestAlerts.ts): in hours, Email is the email (and the chat pop-up
   * shows it); out of hours, Text is the after-hours text — and Email still gets the summary.
   */
  { key: "office_lead_help",           label: "Customer needs help (L9)",  short: "Help", byHours: true },
  { key: "office_visit_request",       label: "Visit request (L10)",       short: "Visit req", byHours: true },
  { key: "office_call_request",        label: "Call request (L13)",        short: "Call req", byHours: true },
  /** Tom, 6 Dec 2026: a customer gave their details in the wizard and saw a range. NOT by the hours — Email and Text both go at any time. */
  { key: "office_lead_details",        label: "New online enquiry — details given", short: "New enquiry" },
  /** E1 (17 Nov 2026): a visit done two days ago and no estimate sent. Sent in office hours only, by each person's ticks. */
  { key: "office_estimate_overdue",    label: "Estimate overdue after a visit (E1)", short: "Overdue" },
  /** Tom, 9 Oct 2026: a painter wrote in a project's Messages box (PC Command). Optional — the PC work item is the record. */
  { key: "office_painter_message",     label: "Painter message",          short: "Painter msg" },
  /** Tom, 1 Oct 2026: a customer declines their estimate; a sent estimate lapses past its valid-until. */
  { key: "office_estimate_declined",   label: "Estimate declined",        short: "Declined" },
  { key: "office_estimate_expired",    label: "Estimate expired",         short: "Expired" },
  /** Tom, 7 Oct 2026 (PC Command): the painter declined a change the client approved; a painter's ticks drafted a customer update; a customer is due an update. */
  { key: "office_variation_declined",  label: "Painter declined a change", short: "Change declined" },
  /** Tom, 12 Oct 2026: the customer signed a change from Revise scope. */
  { key: "office_variation_approved",  label: "Customer approved a change", short: "Change approved" },
  { key: "office_update_drafted",      label: "Customer update drafted",  short: "Update ready" },
  { key: "office_update_due",          label: "Customer update due",      short: "Update due" },
  /** Painter status Step 7 (brief §9 message 9): for the owner — a bonus review is due; a painter dropped to Red. */
  { key: "office_bonus_review",        label: "Painter bonus review due", short: "Bonus review" },
  { key: "office_painter_red",         label: "Painter dropped to Red",   short: "Painter Red" },
  /**
   * Tom, 8 Oct 2026: "schedule it in Felipe's calendar … as a calendar
   * request". Whoever is ticked here gets every quality check and job
   * check-in as a calendar invite (.ics), moved and cancelled with it. A
   * calendar entry is an email thing — there is no text version.
   */
  /** Tom, 12 Oct 2026 (PC Command): 14:00 on a business day — jobs starting within 2 business days, then the next business day, whose pre-start checklist isn't filled out. One text each, with the number of jobs. */
  { key: "office_prestart_due",        label: "Pre-start checklist not done", short: "Pre-start" },
  { key: "office_qa_check_invite",     label: "Quality check calendar invite", short: "QA invite", emailOnly: true },
] as const;

export type StaffEventKey = (typeof STAFF_EVENTS)[number]["key"];

/** An event that only goes by email (a calendar invite) — the matrix offers no text box for it. */
export function emailOnlyEvent(key: StaffEventKey): boolean {
  const e = STAFF_EVENTS.find((x) => x.key === key);
  return Boolean(e && "emailOnly" in e && e.emailOnly);
}
/** An event routed by the office hours — its Text box means "text me out of hours". */
export function byHoursEvent(key: StaffEventKey): boolean {
  const e = STAFF_EVENTS.find((x) => x.key === key);
  return Boolean(e && "byHours" in e && e.byHours);
}
export const STAFF_EVENT_KEYS = STAFF_EVENTS.map((e) => e.key) as StaffEventKey[];

export type StaffNotifyMap = Partial<Record<StaffEventKey, StaffNotifyChannel[]>>;

/** The column is jsonb; anything that is not { knownKey: ["email"|"sms"…] } is dropped. */
export function parseStaffNotify(value: unknown): StaffNotifyMap {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: StaffNotifyMap = {};
  for (const key of STAFF_EVENT_KEYS) {
    const v = (value as Record<string, unknown>)[key];
    if (!Array.isArray(v)) continue;
    const channels = [...new Set(v.filter((c): c is StaffNotifyChannel => c === "email" || c === "sms"))];
    if (channels.length) out[key] = channels;
  }
  return out;
}

export function wantsChannel(map: StaffNotifyMap, key: StaffEventKey, channel: StaffNotifyChannel): boolean {
  return (map[key] ?? []).includes(channel);
}

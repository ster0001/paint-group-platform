/**
 * Every automated communication the platform sends — one list, one screen.
 *
 * Tom, 3 Sep 2026: "one place to see all communications, including the
 * ability to change or stop them when required." Settings → Automations
 * renders this registry. Each entry says WHO it goes to, HOW, WHAT fires it,
 * which template fields (on the `messaging` settings row) hold its wording,
 * and whether it can be switched off.
 *
 * Three kinds:
 *   automatic — fires on its own from an event; has an on/off switch, and
 *               every send site asks `automationOn()` before sending.
 *   manual    — a person presses Send on that message (an estimate, an
 *               invoice, a daily update). Listed so the office sees the whole
 *               picture; no kill switch — turning it off would just break the
 *               button. Templates editable where they exist.
 *   planned   — an event the system records but nothing is sent yet. Listed
 *               so nobody assumes a message is going out.
 *
 * Client-safe: no secrets, no server imports. Adding an automation = one
 * entry here + `automationOn(cfg, key)` at its send site. Keys are stable —
 * they are what the `disabled` list stores.
 */
import type { MessagingSettings } from "@/lib/messaging/config";
import type { ChannelChoice, SendMode } from "./controls";

export type Audience = "customer" | "painter" | "office";
export type Channel = "email" | "sms" | "ics" | "pdf";
export type AutomationKind = "automatic" | "manual" | "planned";

export type TemplateField = {
  field: keyof MessagingSettings;
  label: string;
  kind: "subject" | "body" | "sms" | "number";
  /** Placeholders this template understands, shown beside the box. */
  placeholders?: string[];
};

export type TimingDef = {
  /** Stored under controls[key].timing[id]. */
  id: string;
  label: string;
  unit: "days" | "hours" | "minutes" | "%";
  default: number;
  min?: number;
  max?: number;
};

export type Automation = {
  key: string;
  name: string;
  audience: Audience;
  channels: Channel[];
  kind: AutomationKind;
  /** Plain English: what makes it go out. */
  trigger: string;
  /** Where the wording lives when it isn't a template here. */
  wording?: string;
  templates?: TemplateField[];
  /** Once-only guard, in words, so the office knows a re-fire won't double up. */
  guard?: string;
  /** A switch that lives elsewhere (the wo_loop row) — rendered specially. */
  special?: "variation_release";
  /** Something the office should know — a cron not scheduled, a caveat. */
  note?: string;
  /** Deep link to where a manual one is sent / configured. */
  href?: string;

  // ---- Session 1 controls (16 Sep 2026). Absent = the automation's send site
  // decides on its own (manual sends, planned ones, the wo_loop switch).
  /** The channel the office gets when they have never chosen. Must be among `channels`. */
  defaultChannel?: ChannelChoice;
  /** Whether it may be queued for approval; `defaultMode` is what ships. Office alerts are never queued. */
  approvable?: boolean;
  defaultMode?: SendMode;
  /** D1: goes out at any hour (a job offer, a receipt, a sign-in link). */
  quietExempt?: boolean;
  /** D2: does not count toward, and is never blocked by, the daily cap (payment, sign-off). */
  capExempt?: boolean;
  /** The `ctx.kind` the dispatcher stamps on the send, so the customer's alert settings apply. */
  sendKind?: string;
  /**
   * Ruling A‑E (11 Nov 2026): "marketing" — a promotional message (nudging a
   * lead back, a follow-up they did not ask for). STOP, unsubscribe and a
   * declined permit stop it (lib/messaging/consent.ts). Absent = a service
   * message: something the customer asked for or a job in progress needs.
   */
  consent?: "marketing";
  /**
   * Ruling A‑D (11 Nov 2026): ships switched OFF. Every automation added from
   * the automations brief on carries this; it sends only once the office turns
   * it on (`messaging.enabled`). Existing keys keep their shipped state.
   */
  defaultOff?: true;
  /** Numbers the office can tune (days before, hours after…). */
  timing?: TimingDef[];
};

const P = {
  lead: ["{{first_name}}", "{{estimator}}", "{{brand}}", "{{address}}", "{{range}}", "{{link}}"],
  paymentMessage: ["{{first_name}}", "{{amount}}", "{{address}}", "{{due_date}}", "{{start_date}}", "{{pay_link}}"],
  estimate: ["{{first_name}}", "{{name}}", "{{company_name}}", "{{estimate_title}}", "{{total}}", "{{estimator_name}}", "{{link}}"],
  preStart: ["{{first_name}}", "{{company_name}}", "{{start_date}}", "{{address}}", "{{estimate_title}}"],
  appt: ["{{first_name}}", "{{company_name}}", "{{address}}", "{{start_date}}", "{{painter_name}}", "{{walkthrough_line}}"],
  offer: ["{{first_name}}", "{{company_name}}", "{{wo_ref}}", "{{link}}"],
  offerReminder: ["{{first_name}}", "{{company_name}}", "{{wo_ref}}", "{{suburb}}", "{{start_date}}", "{{expiry_time}}", "{{link}}"],
  assignment: ["{{first_name}}", "{{company_name}}", "{{wo_ref}}", "{{address}}", "{{start_date}}", "{{dates}}", "{{link}}"],
  variation: ["{{first_name}}", "{{company_name}}", "{{wo_ref}}", "{{action}}", "{{link}}"],
  variationAdded: ["{{first_name}}", "{{company_name}}", "{{wo_ref}}", "{{pay_line}}", "{{link}}"],
  painterMessage: ["{{first_name}}", "{{company_name}}", "{{wo_ref}}", "{{suburb}}", "{{message}}", "{{link}}"],
  leadChanged: ["{{first_name}}", "{{company_name}}", "{{wo_ref}}", "{{address}}", "{{link}}"],
  employeeVariation: ["{{first_name}}", "{{company_name}}", "{{wo_ref}}", "{{hours_line}}", "{{link}}"],
  invoiceReturned: ["{{first_name}}", "{{company_name}}", "{{invoice_number}}", "{{wo_ref}}", "{{decision}}", "{{reason_line}}", "{{link}}"],
  expenseDecided: ["{{first_name}}", "{{company_name}}", "{{amount}}", "{{wo_ref}}", "{{decision}}", "{{reason_line}}"],
  leaveDecided: ["{{first_name}}", "{{company_name}}", "{{kind_word}}", "{{dates}}", "{{decision}}", "{{reason_line}}"],
  qaFail: ["{{company_name}}", "{{wo_ref}}", "{{link}}"],
  jobUpdate: ["{{first_name}}", "{{company_name}}", "{{wo_ref}}", "{{suburb}}", "{{day_label}}", "{{link}}"],
  defectTape: ["{{first_name}}", "{{company_name}}", "{{suburb}}", "{{address}}", "{{finish_date}}"],
  milestone: ["{{first_name}}", "{{group}}"],
  milestoneTwo: ["{{first_name}}", "{{group_a}}", "{{group_b}}"],
  milestonePainted: ["{{first_name}}", "{{group}}", "{{place}}", "{{next_sentence}}"],
  endOfDay: ["{{first_name}}", "{{progress}}", "{{tomorrow}}", "{{photos}}"],
  finishReminder: ["{{first_name}}", "{{company_name}}", "{{wo_ref}}", "{{suburb}}", "{{address}}", "{{finish_date}}", "{{link}}"],
  standards: ["{{first_name}}", "{{company_name}}", "{{link}}", "{{version}}"],
  agreement: ["{{first_name}}", "{{company_name}}", "{{link}}", "{{version}}", "{{expires_on}}"],
  officeAgreement: ["{{painter}}", "{{version}}", "{{expires_on}}"],
  status: ["{{first_name}}", "{{company_name}}", "{{colour}}", "{{link}}"],
  bonus: ["{{first_name}}", "{{company_name}}", "{{amount}}", "{{link}}"],
  callback: ["{{first_name}}", "{{company_name}}", "{{address}}", "{{day}}", "{{what}}", "{{link}}"],
  movement: ["{{first_name}}", "{{company_name}}", "{{wo_ref}}", "{{what}}", "{{shop}}", "{{shop_address}}", "{{from_time}}", "{{day}}", "{{when}}", "{{order_ref}}", "{{link}}"],
  movementClient: ["{{first_name}}", "{{company_name}}", "{{address}}", "{{what}}", "{{day}}", "{{when}}"],
  movementRun: ["{{first_name}}", "{{company_name}}", "{{day}}", "{{stops}}", "{{km}}", "{{link}}"],
  movementInvite: ["{{first_name}}", "{{company_name}}", "{{wo_ref}}", "{{what}}", "{{where}}", "{{day}}", "{{when}}", "{{order_ref}}", "{{note}}", "{{link}}"],
  movementBooked: ["{{first_name}}", "{{company_name}}", "{{wo_ref}}", "{{ask}}", "{{where}}", "{{day}}", "{{when}}", "{{order_line}}", "{{link}}"],
  walkthrough: ["{{first_name}}", "{{customer_name}}", "{{painter_name}}", "{{painter_first_name}}", "{{walkthrough_when}}", "{{address}}", "{{company_name}}"],
  visit: ["{{first_name}}", "{{estimator_name}}", "{{visit_when}}", "{{address}}", "{{company_name}}"],
  visitCode: ["{{code}}", "{{company_name}}"],
  visitBooked: ["{{first_name}}", "{{visit_when}}", "{{address}}", "{{company_name}}"],
  requestReceived: ["{{first_name}}", "{{address}}", "{{company_name}}"],
  callReceived: ["{{first_name}}", "{{mobile}}", "{{company_name}}"],
  timeOffered: ["{{first_name}}", "{{visit_when}}", "{{address}}", "{{estimator_name}}", "{{company_name}}"],
  customerMessage: ["{{customer}}", "{{job}}", "{{message}}"],
  visitCancelled: ["{{first_name}}", "{{visit_when}}", "{{company_name}}"],
  signed: ["{{first_name}}", "{{job_title}}", "{{signed_by}}", "{{company_name}}"],
  chat: ["{{company_name}}", "{{link}}"],
  receipt: ["{{first_name}}", "{{amount}}", "{{invoice_number}}", "{{receipt_number}}", "{{company_name}}"],
  remittance: ["{{contractor_company}}", "{{invoice_number}}", "{{wo_ref}}", "{{amount}}", "{{bank_reference}}", "{{remittance_number}}", "{{company_name}}"],
  wizardSaved: ["{{company_name}}", "{{next_step}}"],
  wizardResume: ["{{company_name}}", "{{where}}", "{{page}}"],
  accepted: ["{{estimate_title}}", "{{accepted_name}}", "{{accepted_at}}", "{{total}}", "{{deposit}}", "{{company_name}}", "{{link}}"],
};

export const AUTOMATIONS: Automation[] = [
  // ---- customers · the estimate ------------------------------------------
  {
    key: "estimate_send", name: "Estimate sent", audience: "customer", channels: ["email", "sms"], kind: "manual",
    trigger: "You press Send in the estimate builder. The wording below pre-fills the send dialog; you can still edit it per estimate.",
    templates: [
      { field: "emailSubject", label: "Email subject", kind: "subject", placeholders: P.estimate },
      { field: "emailIntro", label: "Email introduction", kind: "body", placeholders: P.estimate },
      { field: "smsTemplate", label: "Text message", kind: "sms", placeholders: P.estimate },
    ],
    guard: "Each send is logged on the estimate's activity feed.",
  },
  {
    key: "estimate_chat_reply", name: "Reply on the estimate chat", audience: "customer", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", approvable: true, defaultMode: "auto", sendKind: "chat_reply", quietExempt: true,
    trigger: "A staff member posts a reply on an estimate's chat — the customer is told there's a new message.",
    templates: [
      { field: "chatReplySubject", label: "Email subject", kind: "subject", placeholders: P.chat },
      { field: "chatReplySms", label: "Text message", kind: "sms", placeholders: P.chat },
    ],
  },
  {
    key: "wizard_saved_link", name: "Estimate saved — sign-in link", audience: "customer", channels: ["email"], kind: "automatic",
    defaultChannel: "email", quietExempt: true, capExempt: true, sendKind: "wizard_saved",
    trigger: "A customer finishes the online wizard and gets a price. The link signs them into their account.",
    templates: [
      { field: "wizardSavedSubject", label: "Email subject", kind: "subject", placeholders: P.wizardSaved },
      { field: "wizardSavedBody", label: "Email body", kind: "body", placeholders: P.wizardSaved },
    ],
    note: "Skipped for customers already signed in.",
  },

  // ---- customers · the job -----------------------------------------------
  {
    key: "appointment_confirmation", name: "Booking confirmed", audience: "customer", channels: ["email"], kind: "automatic",
    defaultChannel: "email", approvable: true, defaultMode: "auto", sendKind: "appointment",
    trigger: "The job is booked in — the painter accepts the offer, or the office assigns one directly.",
    templates: [
      { field: "apptConfirmSubject", label: "Email subject", kind: "subject", placeholders: P.appt },
      { field: "apptConfirmBody", label: "Email body", kind: "body", placeholders: P.appt },
    ],
    guard: "Once per booked start date — a re-book to a new date sends again.",
  },
  {
    key: "pre_start_checklist", name: "Pre-start checklist", audience: "customer", channels: ["email"], kind: "automatic",
    defaultChannel: "email", approvable: true, defaultMode: "auto", sendKind: "pre_start",
    trigger: "The office ticks “Pre-start checklist” on the job's pre-start list; the email goes out N days before the start date.",
    templates: [
      { field: "preStartDaysBefore", label: "Days before start", kind: "number" },
      { field: "preStartSubject", label: "Email subject", kind: "subject", placeholders: P.preStart },
      { field: "preStartBody", label: "Checklist (email body)", kind: "body", placeholders: P.preStart },
    ],
    guard: "Once per job.",
  },
  {
    key: "visit_confirmation", name: "Visit booked — calendar invite", audience: "customer", channels: ["email", "ics"], kind: "automatic",
    defaultChannel: "email", sendKind: "visit_confirmation", quietExempt: true,
    trigger: "An estimator visit is booked — by the customer in the estimate, or by the office on the record or Diary. A move sends the updated invite; a cancellation pulls it.",
    templates: [
      { field: "visitConfirmSubject", label: "Subject", kind: "subject", placeholders: P.visit },
      { field: "visitConfirmBody", label: "Email", kind: "body", placeholders: P.visit },
    ],
    guard: "One per booking (and one per move), recorded on the visit.",
  },
  {
    key: "visit_code", name: "Text code to book a visit", audience: "customer", channels: ["sms"], kind: "manual",
    trigger: "A customer picks a site-visit time online (visit booking S3). Always on and never held — without it nobody can book.",
    templates: [{ field: "visitCodeSms", label: "Text", kind: "sms", placeholders: P.visitCode }],
    guard: "One per hold plus up to three resends; five per mobile and fifteen per address every ten minutes.",
  },
  {
    key: "visit_booked", name: "Visit booked — text", audience: "customer", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", sendKind: "visit_booked", quietExempt: true,
    trigger: "A customer confirms a site visit online with the text code (visit booking S3). The calendar invitation goes by email through 'Visit booked — calendar invite'.",
    templates: [{ field: "visitBookedSms", label: "Text", kind: "sms", placeholders: P.visitBooked }],
    guard: "Once per booking.",
  },
  {
    key: "request_received", name: "Request received — email", audience: "customer", channels: ["email"], kind: "automatic",
    defaultChannel: "email", sendKind: "request_received", quietExempt: true,
    trigger: "A customer asks for a site visit before the price range, requests a time (pre-arranged area, none of the times suit, or a suburb we do not know), from the wizard (visit booking S4).",
    templates: [
      { field: "requestReceivedSubject", label: "Subject", kind: "subject", placeholders: P.requestReceived },
      { field: "requestReceivedBody", label: "Email", kind: "body", placeholders: P.requestReceived },
    ],
    guard: "Once per request.",
  },
  {
    key: "call_request_received", name: "Call request received — email", audience: "customer", channels: ["email"], kind: "automatic",
    defaultChannel: "email", sendKind: "call_request_received", quietExempt: true,
    trigger: "A customer taps Speak with us on the guide range (visit booking S4, R25).",
    templates: [
      { field: "callRequestReceivedSubject", label: "Subject", kind: "subject", placeholders: P.callReceived },
      { field: "callRequestReceivedBody", label: "Email", kind: "body", placeholders: P.callReceived },
    ],
    guard: "Once per request.",
  },
  {
    key: "time_offered", name: "Time offered by staff — text and email", audience: "customer", channels: ["sms", "email", "ics"], kind: "automatic",
    defaultChannel: "both", sendKind: "time_offered", quietExempt: true,
    trigger: "Staff answer a request by booking a time for the customer (visit booking S4, 4.4). No text code is needed.",
    templates: [
      { field: "timeOfferedSms", label: "Text", kind: "sms", placeholders: P.timeOffered },
      { field: "timeOfferedSubject", label: "Email subject", kind: "subject", placeholders: P.timeOffered },
      { field: "timeOfferedBody", label: "Email", kind: "body", placeholders: P.timeOffered },
    ],
    guard: "Once per offered visit; the invitation rides on the email.",
  },
  {
    key: "customer_message", name: "Customer message — email to the office, copy to the customer", audience: "customer", channels: ["email"], kind: "manual",
    trigger: "A customer sends a message from the wizard or the guide range (visit booking S4, R26/R35). The message is posted into their chat in the platform AND emailed to the office address with a copy to the customer. Always on.",
    templates: [
      { field: "customerMessageSubject", label: "Subject", kind: "subject", placeholders: P.customerMessage },
      { field: "customerMessageBody", label: "Email", kind: "body", placeholders: P.customerMessage },
    ],
    guard: "Once per message (a retry with the same client id is not sent again).",
  },
  {
    key: "visit_cancelled", name: "Visit cancelled — text", audience: "customer", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", sendKind: "visit_cancelled", quietExempt: true,
    trigger: "The customer declined the calendar invitation, or the estimator deleted the visit in Google Calendar (visit booking S5, R22/R27). The visit is cancelled in the platform and the customer is told.",
    templates: [{ field: "visitCancelledSms", label: "Text", kind: "sms", placeholders: P.visitCancelled }],
    guard: "Once per cancelled visit.",
  },
  {
    key: "visit_reminder", name: "Visit reminder text", audience: "customer", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "auto", sendKind: "visit_reminder", quietExempt: true,
    trigger: "The evening before an estimator visit, to the customer's mobile.",
    templates: [{ field: "visitReminderSms", label: "Text", kind: "sms", placeholders: P.visit }],
    guard: "Once per visit; a moved visit is reminded again for its new day.",
    note: "Rides the evening sweep (18:00 Melbourne).",
  },
  {
    key: "visit_reminder_2h", name: "Lead L11 — visit reminder two hours before (text)", audience: "customer", channels: ["sms"], kind: "automatic",
    defaultOff: true, defaultChannel: "sms", sendKind: "visit_reminder", quietExempt: true, capExempt: true,
    trigger: "Two hours before an estimator visit, to the customer's mobile: who is coming and the visit's time window. Sent from two hours before until one hour before, never closer; inside quiet hours it is skipped (an early visit's customer already had the evening-before text).",
    templates: [{ field: "visitReminder2hSms", label: "Text", kind: "sms", placeholders: ["{{first_name}}", "{{estimator_name}}", "{{window}}", "{{address}}", "{{company_name}}"] }],
    guard: "Once per visit start time (automation_claims); a visit moved to another time is reminded again.",
    note: "Rides the half-hour campaign sweep. The evening-before text is Visit reminder text above.",
  },
  {
    key: "visit_no_show", name: "Lead L12 — we missed each other (text)", audience: "customer", channels: ["sms"], kind: "automatic",
    defaultOff: true, defaultChannel: "sms", sendKind: "visit_no_show", capExempt: true,
    trigger: "Staff mark an estimator visit No show (the Diary or the customer's record): one text with the link to their range page, whose Book a visit button rebooks. Quiet hours hold it until sending hours open. A visit whose estimate has no range page is not texted — the Today card is how that one is rebooked.",
    templates: [{ field: "visitNoShowSms", label: "Text", kind: "sms", placeholders: ["{{first_name}}", "{{address}}", "{{link}}", "{{estimator_name}}", "{{company_name}}"] }],
    guard: "Once per visit (automation_claims).",
  },
  {
    key: "walkthrough_invite", name: "Final walkthrough calendar invite", audience: "customer", channels: ["email", "ics"], kind: "automatic",
    defaultChannel: "email", sendKind: "walkthrough_invite", quietExempt: true,
    trigger: "The final walkthrough is booked, moved or cancelled. The customer AND the painter each get a calendar invite that updates itself.",
    templates: [
      { field: "walkthroughInviteSubject", label: "Subject (also the calendar entry's title)", kind: "subject", placeholders: P.walkthrough },
      { field: "walkthroughInviteCustomerBody", label: "Customer's email", kind: "body", placeholders: P.walkthrough },
      { field: "walkthroughInvitePainterBody", label: "Painter's email", kind: "body", placeholders: P.walkthrough },
    ],
    guard: "Only when the date or time actually changed.",
  },
  {
    key: "customer_update", name: "Progress update", audience: "customer", channels: ["email", "sms"], kind: "manual",
    trigger: "The office approves and sends a day's update from the Projects console — photos included.",
    wording: "The update is what you type; the email frame is fixed.",
    href: "/pc",
  },
  {
    key: "variation_signature_request", name: "Variation — please sign", audience: "customer", channels: ["email", "sms"], kind: "manual",
    trigger: "A priced change is sent for the customer's signature (emailed automatically the moment it is priced; text is a deliberate tap).",
    wording: "Fixed wording, built around the change's own description.",
  },
  {
    key: "signed_completion_report", name: "Signed completion report", audience: "customer", channels: ["email", "pdf"], kind: "automatic",
    defaultChannel: "email", approvable: true, defaultMode: "auto", sendKind: "signoff_report", capExempt: true,
    trigger: "The customer signs off the job (on the painter's device or remotely). The report PDF is attached.",
    templates: [
      { field: "signedReportSubject", label: "Email subject", kind: "subject", placeholders: P.signed },
      { field: "signedReportBody", label: "Email body", kind: "body", placeholders: P.signed },
    ],
    note: "Also copied to the property's assessor when one is on file.",
  },

  // ---- customers · money -------------------------------------------------
  {
    key: "invoice_issued", name: "Invoice issued", audience: "customer", channels: ["email", "sms"], kind: "manual",
    trigger: "You send an invoice (deposit, progress, final, variation) from Payments.",
    wording: "Fixed wording plus your personal message; bank details from Invoicing settings.",
    href: "/invoicing",
  },
  {
    key: "payment_receipt", name: "Payment receipt", audience: "customer", channels: ["email"], kind: "automatic",
    defaultChannel: "email", sendKind: "receipt", quietExempt: true, capExempt: true,
    trigger: "A payment is recorded against an invoice — by the office, or by card through the payment page.",
    templates: [
      { field: "receiptSubject", label: "Email subject", kind: "subject", placeholders: P.receipt },
      { field: "receiptBody", label: "Email body", kind: "body", placeholders: P.receipt },
    ],
  },
  {
    key: "payment_message", name: "Payment messages from Payments", audience: "customer", channels: ["email", "sms"], kind: "manual",
    trigger: "You press Message on a job in Payments. The matching message below is written into that customer's chat for you to edit, and goes only when you press Send — as a chat reply: an email with the whole message and a text with a link to the chat. The pay link is filled in for you.",
    templates: [
      { field: "paymentMsgDeposit", label: "Deposit reminder", kind: "body", placeholders: P.paymentMessage },
      { field: "paymentMsgReminder", label: "Friendly reminder (progress or final)", kind: "body", placeholders: P.paymentMessage },
      { field: "paymentMsgOverdue", label: "Overdue", kind: "body", placeholders: P.paymentMessage },
      { field: "paymentMsgReceived", label: "Payment received", kind: "body", placeholders: P.paymentMessage },
    ],
    guard: "Each message is posted to the customer's chat and logged against the invoice.",
    href: "/invoicing",
  },
  {
    key: "portal_magic_link", name: "Sign-in link", audience: "customer", channels: ["email"], kind: "manual",
    trigger: "A customer asks to sign in to their account. Always on — without it nobody can get in.",
    wording: "Fixed wording.",
  },

  // ---- painters ----------------------------------------------------------
  {
    key: "contractor_offer", name: "Job offer", audience: "painter", channels: ["sms", "email"], kind: "automatic",
    defaultChannel: "both", sendKind: "offer", quietExempt: true, capExempt: true,
    trigger: "A job is offered, re-offered or reassigned to a painter. The offer holds for 24 hours.",
    templates: [
      { field: "offerSms", label: "Text message", kind: "sms", placeholders: P.offer },
      { field: "offerEmailSubject", label: "Email subject", kind: "subject", placeholders: P.offer },
      { field: "offerEmailIntro", label: "Email body", kind: "body", placeholders: P.offer },
    ],
    note: "Text needs a mobile on the painter's profile.",
  },
  {
    key: "contractor_offer_reminder", name: "Job offer still waiting — reminder", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "auto", sendKind: "offer_reminder", quietExempt: true, capExempt: true,
    trigger: "A job offer has had no answer: a text 12 h after it went out, again at 20 h, each saying when the offer expires. An answered, withdrawn or expired offer cancels what is left.",
    templates: [
      { field: "offerReminderSms", label: "Text message", kind: "sms", placeholders: P.offerReminder },
    ],
    timing: [
      { id: "first", label: "First reminder", unit: "hours", default: 12, min: 1, max: 23 },
      { id: "second", label: "Second reminder", unit: "hours", default: 20, min: 1, max: 23 },
    ],
    guard: "Each rung once per offer; stops the moment the offer is answered or lapses.",
    note: "Has its own night window instead of the office sending hours: nothing goes between 10 pm and 4:59 am Melbourne — a reminder due then waits for the first sweep after 5 am and is dropped if the offer was answered meanwhile.",
  },
  // Employed painters (Session 2). Same "painter" audience: an employee is a
  // painter with an assignment instead of an offer.
  {
    key: "employee_assigned", name: "Job assigned — tap Accept", audience: "painter", channels: ["sms", "email"], kind: "automatic",
    defaultChannel: "both", sendKind: "assignment", quietExempt: true, capExempt: true,
    trigger: "The office puts an employed painter on a job. It is in their calendar already; Accept only says they have seen it.",
    templates: [
      { field: "assignmentSms", label: "Text message", kind: "sms", placeholders: P.assignment },
      { field: "assignmentEmailSubject", label: "Email subject", kind: "subject", placeholders: P.assignment },
      { field: "assignmentEmailIntro", label: "Email body", kind: "body", placeholders: P.assignment },
    ],
    note: "Text needs a mobile on the painter's profile.",
  },
  {
    key: "employee_dates_changed", name: "Your dates changed — accept again", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", sendKind: "assignment_dates", quietExempt: true, capExempt: true,
    trigger: "The office moves an employed painter's days on a job. Their earlier Accept is cleared.",
    templates: [{ field: "assignmentDatesChangedSms", label: "Text message", kind: "sms", placeholders: P.assignment }],
  },
  {
    key: "employee_released", name: "Taken off a job", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", sendKind: "assignment_released", capExempt: true,
    trigger: "The office takes an employed painter off a job. Past ticks stay; future days come off their calendar.",
    templates: [{ field: "assignmentReleasedSms", label: "Text message", kind: "sms", placeholders: P.assignment }],
  },
  // Employed painters (Session 7, brief §3.9): the rest of the employee moments.
  {
    key: "employee_lead_changed", name: "You're now the lead painter", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", sendKind: "lead_changed", capExempt: true,
    trigger: "The office makes a different employed painter the lead on a job (the customer sees the new name on their next load).",
    templates: [{ field: "leadChangedSms", label: "Text message", kind: "sms", placeholders: P.leadChanged }],
  },
  {
    key: "employee_variation_approved", name: "The customer approved a change (employee wording)", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", sendKind: "variation_approved_employee", capExempt: true,
    trigger: "A customer signs a priced change on a job with employed painters on it. Every painter on the job is told — hours, never a price.",
    templates: [{ field: "employeeVariationApprovedSms", label: "Text message", kind: "sms", placeholders: P.employeeVariation }],
  },
  {
    key: "expense_decided", name: "Expense claim decided", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", sendKind: "expense_decided", capExempt: true,
    trigger: "The office approves or rejects a painter's expense claim.",
    templates: [{ field: "expenseDecidedSms", label: "Text message", kind: "sms", placeholders: P.expenseDecided }],
  },
  {
    key: "contractor_invoice_returned", name: "Invoice sent back to the painter", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", sendKind: "contractor_invoice_returned", capExempt: true,
    trigger: "The office declines a painter's invoice, or cancels one it had approved, in Payments → Contractors. The text carries the office's reason.",
    templates: [{ field: "contractorInvoiceReturnedSms", label: "Text message", kind: "sms", placeholders: P.invoiceReturned }],
    guard: "Once each time an invoice is sent back.",
  },
  {
    key: "leave_decided", name: "Leave / RDO decided", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", sendKind: "leave_decided", capExempt: true,
    trigger: "The office approves or declines an employed painter's leave or RDO request.",
    templates: [{ field: "leaveDecidedSms", label: "Text message", kind: "sms", placeholders: P.leaveDecided }],
  },
  {
    key: "variation_auto_release", name: "Approved variations go straight to the painter", audience: "painter", channels: [], kind: "automatic",
    trigger: "The customer signs a priced addition. On: it lands on the painter's home page for their acceptance at once. Off: the office releases it from the job page.",
    special: "variation_release",
  },
  {
    key: "contractor_variation_added", name: "A signed change is on your job", audience: "painter", channels: ["sms", "email"], kind: "automatic",
    defaultChannel: "both", sendKind: "variation_added", capExempt: true,
    trigger: "The customer signs a change from the revision working scope on a job a contractor already has. It lands on their job sheet, tick list and pay — they are told, not asked (Tom, 24 Sep 2026).",
    templates: [
      { field: "variationAddedSms", label: "Text message", kind: "sms", placeholders: P.variationAdded },
      { field: "variationAddedEmailSubject", label: "Email subject", kind: "subject", placeholders: P.variationAdded },
      { field: "variationAddedEmailIntro", label: "Email body", kind: "body", placeholders: P.variationAdded },
    ],
    guard: "Once per change. A painter with no mobile is emailed; with neither on file the job's record says so (Tom, 7 Oct 2026 — 12A Cavell Court).",
  },
  {
    key: "contractor_message", name: "Message from the office", audience: "painter", channels: ["sms", "email"], kind: "automatic",
    defaultChannel: "both", sendKind: "painter_message", capExempt: true,
    trigger: "Tom, 9 Oct 2026: someone in the office writes to a painter in a project's Messages box (PC Command → the job → Messages). The painter is told there is a new message about the job ref and suburb, with a link that opens the job at its messages; the email carries the words too.",
    templates: [
      { field: "painterMessageSms", label: "Text message", kind: "sms", placeholders: P.painterMessage },
      { field: "painterMessageEmailSubject", label: "Email subject", kind: "subject", placeholders: P.painterMessage },
      { field: "painterMessageEmailIntro", label: "Email body", kind: "body", placeholders: P.painterMessage },
    ],
    guard: "One text per burst: several messages to the same painter on the same job within 10 minutes are one text, unless they have read the thread in between. Every message records what telling them came to — sent, held until sending hours, or not sent and why — under the message on the job page.",
    note: "Outside sending hours the text waits for them to open, and is dropped if the painter reads the message in the app first.",
  },
  {
    key: "contractor_variation_released", name: "Variation waiting on you", audience: "painter", channels: ["sms", "email"], kind: "automatic",
    defaultChannel: "both", sendKind: "variation_released", capExempt: true,
    trigger: "An approved variation is released to the painter (automatically at signing, or by the office).",
    templates: [
      { field: "variationReleasedSms", label: "Text message", kind: "sms", placeholders: P.variation },
      { field: "variationReleasedEmailSubject", label: "Email subject", kind: "subject", placeholders: P.variation },
      { field: "variationReleasedEmailIntro", label: "Email body", kind: "body", placeholders: P.variation },
    ],
    guard: "Once per variation — the office can send it again from the job page (Remind the painter).",
  },
  {
    key: "contractor_job_update_reminder", name: "Update your work order — reminders", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "auto", sendKind: "job_update_reminder", quietExempt: true, capExempt: true,
    trigger: "A booked job is under way. Day 1 at 7:30 am, then by job length: 1 day — 3:30 pm the same day; 2 days — day 2 at 3:30 pm; 3–6 days — half way and the last day at 3:30 pm; 7 days or more — 30%, 60% and the last day at 3:30 pm. Every painter on the job (the contractor and any assigned crew) gets the text, asking them to tick what is done and add the day's photos. If nothing lands, again at 10:30 am and 1:30 pm (a morning moment) or 5:30 pm and 7:00 pm (an afternoon one) — Settings → job_update_rules. Nothing after 7 pm.",
    templates: [
      { field: "contractorJobUpdateSms", label: "First text", kind: "sms", placeholders: P.jobUpdate },
      { field: "contractorJobUpdateSms2", label: "Second text (nothing landed yet)", kind: "sms", placeholders: P.jobUpdate },
      { field: "contractorJobUpdateSms3", label: "Third and last text", kind: "sms", placeholders: P.jobUpdate },
      { field: "contractorJobUpdateSms3Green", label: "Third text for a Green painter", kind: "sms", placeholders: P.jobUpdate },
    ],
    guard: "Up to three texts per moment, each claimed on the moment's row (wo_reminder_moments) before it goes; they stop the instant a tick or a photo lands that day, on a day the PC marked No work, or once the job reaches its quality check, walkthrough or close. The days are the painter's booked working days (weekends only if they work them).",
    note: "7:30 am is before the office's sending hours, so this text is exempt from quiet hours by design. The office can also send the first text by hand: Text the crew on PC Command's Nothing ticked in N days card (Tom, 12 Nov 2026).",
  },
  {
    key: "contractor_job_update_morning", name: "Update your work order — morning heads-up", audience: "painter", channels: ["sms", "email"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "auto", sendKind: "job_update_morning", quietExempt: true, capExempt: true,
    trigger: "Tom, 8 Oct: on every day of a booked job that has a 3:30 pm update reminder (2nd day, half way, 30%, 60%, the last day), every painter on the job also gets a heads-up at 7:30 am that today is an update day. Not on day 1 — it already has its own 7:30 am reminder. Sent from 7:30 am until noon (Settings → job_update_rules headsUp / headsUpUntil); a morning the sweep missed is not sent in the afternoon.",
    templates: [
      { field: "contractorJobUpdateMorningSms", label: "Text message", kind: "sms", placeholders: P.jobUpdate },
      { field: "contractorJobUpdateMorningEmailSubject", label: "Email subject", kind: "subject", placeholders: P.jobUpdate },
      { field: "contractorJobUpdateMorningEmailIntro", label: "Email body", kind: "body", placeholders: P.jobUpdate },
    ],
    guard: "Once per job per day (automation_claims, rung = moment + day), to every painter on the job. Not sent when that day's update is already in, when the PC marked the day No work, or once the job reaches its quality check, walkthrough or close. Each painter's outcome is recorded on the job (reminder_morning_sent).",
    note: "7:30 am is before the office's sending hours, so this text is exempt from quiet hours by design.",
  },
  {
    key: "contractor_finish_reminder", name: "Final walkthrough in two business days — running ahead or behind?", audience: "painter", channels: ["sms", "email"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "auto", sendKind: "finish_reminder", quietExempt: true, capExempt: true,
    trigger: "Tom, 19 Oct: two business days (Mon–Fri, public holidays skipped) before the job's final walkthrough day — the booked final, else the booked last day — the contractor is texted the date and asked to change it in the app if the job is running ahead or behind. Sent from 7:30 am until noon (Settings → finish_reminder_rules from / until); a morning the sweep missed is not sent in the afternoon. The day is read from the job at send time, so a moved finish date moves the text.",
    templates: [
      { field: "contractorFinishReminderSms", label: "Text message", kind: "sms", placeholders: P.finishReminder },
      { field: "contractorFinishReminderEmailSubject", label: "Email subject", kind: "subject", placeholders: P.finishReminder },
      { field: "contractorFinishReminderEmailIntro", label: "Email body", kind: "body", placeholders: P.finishReminder },
    ],
    guard: "Once per job per walkthrough day (automation_claims, rung = the day) — a moved date is a new rung. Only while the job is booked and open (pre-start, in progress, completion prep, quality check); to the contractor on the job, not the crew. The outcome is recorded on the job (finish_reminder_sent).",
    note: "7:30 am is before the office's sending hours, so this text is exempt from quiet hours by design.",
  },
  // ---- Painter status (brief: standards / status / call backs, Step 6) -------
  {
    key: "contractor_status_changed", name: "Painter status — your colour changed", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "auto", sendKind: "status_changed", capExempt: true,
    trigger: "The evaluator writes a different colour for a painter who already had one (every half hour, or straight after a check, a call back or an update). Not on the first colour (New at launch), and not while status is staff-only (Settings → painter_status_rules.statusVisibleToPainters).",
    templates: [
      { field: "statusGreenSms", label: "Reached Green — contractor", kind: "sms", placeholders: P.status },
      { field: "statusGreenLeadSms", label: "Reached Green — employed lead painter", kind: "sms", placeholders: P.status },
      { field: "statusDroppedSms", label: "Any other change", kind: "sms", placeholders: P.status },
    ],
    guard: "Once per change — the writer RPC diffs before it reports one, and the text goes only when the colour it reports differs from the colour it replaced.",
  },
  {
    key: "contractor_bonus_approved", name: "Painter bonus — approved", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "auto", sendKind: "bonus_approved", capExempt: true,
    trigger: "The owner approves a bonus review on the painter's page (Step 7). Tom, 8 Oct 2026: the text names the amount — a contractor claims it in the app (the claim raises a contractor invoice through the normal channel); an employed lead is told it goes on the next pay run.",
    templates: [
      { field: "bonusApprovedSms", label: "Text — contractor (claim it)", kind: "sms", placeholders: P.bonus },
      { field: "bonusApprovedEmployeeSms", label: "Text — employed lead (next pay run)", kind: "sms", placeholders: P.bonus },
    ],
    guard: "Once per bonus — the decision itself is once.",
  },
  // ---- Finish standards (brief: standards / status / call backs, Step 2) -----
  {
    key: "contractor_demo_prompt", name: "Induction — the DEMO reminder text", audience: "painter", channels: ["sms"], kind: "manual",
    defaultChannel: "sms", sendKind: "job_update_reminder", quietExempt: true, capExempt: true,
    trigger: "The facilitator presses Send demo prompt on a painter's practice job (12 Demo Street) during Module 6 of the induction — the one real text of the day (ruling I12). It plants a reminder moment on the practice job; the painter taps the link and adds a photo, and the moment reads as answered on their screen.",
    templates: [
      { field: "contractorDemoPromptSms", label: "The DEMO text", kind: "sms", placeholders: P.jobUpdate },
    ],
    guard: "Only the button sends it, never the reminder sweep (the practice job is outside every sweep). The wording starts with DEMO: so nobody mistakes it for a real reminder.",
  },
  {
    key: "contractor_worker_invite", name: "Worker login — the link by text", audience: "painter", channels: ["sms"], kind: "manual",
    defaultChannel: "sms", sendKind: "worker_invite", capExempt: true,
    trigger: "A contractor adds a worker (name and mobile) under Your crew, or presses Send the link again. The worker has no email address: their login is a one-time link to their phone, the same passwordless link customers get by email (induction Step 3a, ruling 14). {{first_name}} is the contractor.",
    templates: [
      { field: "workerInviteSms", label: "The login text", kind: "sms", placeholders: P.standards },
    ],
    guard: "Only the contractor (or staff on their record) sends it, for a worker who is not removed. Three per hour per login, like every magic link.",
  },
  {
    key: "contractor_worker_job_shared", name: "Worker — a job was shared with you", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: false, defaultMode: "auto", sendKind: "worker_job_shared", capExempt: true,
    trigger: "A contractor shares a job with a worker (the toggle on the job page). The worker gets the job link; unsharing sends nothing. {{first_name}} is the contractor.",
    templates: [
      { field: "workerJobSharedSms", label: "The text", kind: "sms", placeholders: P.jobUpdate },
    ],
    guard: "Once per share; re-sharing the same job sends again, which is the point when a worker lost the first text.",
  },
  {
    key: "contractor_certificate_reminder", name: "Certificates — reminder after I will add this later", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "auto", sendKind: "certificate_reminder", capExempt: true,
    trigger: "A painter tapped I will add this later on their certificates (induction Step 3b, ruling I5) and still has no verified public liability certificate. Days 2, 4 and 6 after that tap at 9 am (Settings -> certificate_rules), in the half-hour campaign sweep.",
    templates: [
      { field: "certificateReminderSms", label: "Text message", kind: "sms", placeholders: P.standards },
    ],
    guard: "Each day once per painter (automation_claims); stops the moment a certificate is verified (offerable).",
  },
  {
    key: "contractor_induction_complete", name: "Induction — complete, your copy", audience: "painter", channels: ["email", "pdf"], kind: "automatic",
    defaultChannel: "email", sendKind: "induction_complete", capExempt: true,
    trigger: "The painter ticks the last module of the induction (or the refresher). The PDF of every line they ticked, in their language, is generated from the induction data, saved in their documents and attached (induction Step 5).",
    templates: [
      { field: "inductionCompleteEmailSubject", label: "Email subject", kind: "subject", placeholders: P.standards },
      { field: "inductionCompleteEmailIntro", label: "Email body", kind: "body", placeholders: P.standards },
    ],
    guard: "Once per painter per version — the document row is the guard.",
  },
  {
    key: "contractor_agreement_signed", name: "Subcontractor agreement — signed, your copy", audience: "painter", channels: ["email", "pdf"], kind: "automatic",
    defaultChannel: "email", sendKind: "agreement_signed", capExempt: true,
    trigger: "The painter signs the Independent Contractor Agreement in the portal. The countersigned PDF is rendered once from the same page they read, saved in their documents and attached (agreement brief Step 3).",
    templates: [
      { field: "agreementSignedEmailSubject", label: "Email subject", kind: "subject", placeholders: P.agreement },
      { field: "agreementSignedEmailIntro", label: "Email body", kind: "body", placeholders: P.agreement },
    ],
    guard: "Once per signature — the agreement_pdf_sent event is the guard.",
  },
  {
    key: "office_agreement_signed", name: "Subcontractor agreement signed (office copy)", audience: "office", channels: ["email", "pdf"], kind: "automatic",
    defaultChannel: "email", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "A painter signs the agreement in the portal: the office gets the same PDF, to the office address.",
    templates: [
      { field: "officeAgreementSignedSubject", label: "Email subject", kind: "subject", placeholders: P.officeAgreement },
      { field: "officeAgreementSignedBody", label: "Message", kind: "body", placeholders: P.officeAgreement },
    ],
    guard: "Once per signature, with the painter copy.",
  },
  {
    key: "contractor_agreement_request", name: "Subcontractor agreement — please sign", audience: "painter", channels: ["sms", "email"], kind: "manual",
    defaultChannel: "both", sendKind: "agreement_request", capExempt: true,
    trigger: "The office taps Request signature on a contractor who has no signed agreement (an existing contractor, or a new one who skipped it). The grace window before offers stop starts with it.",
    templates: [
      { field: "agreementRequestSms", label: "Text", kind: "body", placeholders: P.agreement },
      { field: "agreementRequestEmailSubject", label: "Email subject", kind: "subject", placeholders: P.agreement },
      { field: "agreementRequestEmailIntro", label: "Email body", kind: "body", placeholders: P.agreement },
    ],
    href: "/contractors",
  },
  {
    key: "contractor_induction_invite", name: "Induction refresher — please do it", audience: "painter", channels: ["sms", "email"], kind: "manual",
    defaultChannel: "both", sendKind: "induction_invite", capExempt: true,
    trigger: "The office presses Invite to the refresher on an existing painter (Contractors page). The grace period (Settings -> standards_rules.graceDays) starts whether or not the message goes; offers stop when it ends with the refresher unticked.",
    templates: [
      { field: "inductionInviteSms", label: "Text message", kind: "sms", placeholders: P.standards },
      { field: "inductionInviteEmailSubject", label: "Email subject", kind: "subject", placeholders: P.standards },
      { field: "inductionInviteEmailIntro", label: "Email body", kind: "body", placeholders: P.standards },
    ],
    guard: "Sent on the press; the invite itself is recorded by induction_invite.",
    href: "/contractors",
  },
  {
    key: "contractor_worker_induction_complete", name: "Worker induction — complete", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: false, defaultMode: "auto", sendKind: "induction_complete", capExempt: true,
    trigger: "A worker login ticks the last module of the worker induction. Their PDF is saved under their contractor's documents; the worker has no email, so one text tells them. {{first_name}} is the worker.",
    templates: [
      { field: "workerInductionCompleteSms", label: "The text", kind: "sms", placeholders: P.standards },
    ],
    guard: "Once per worker per version — the document row is the guard.",
  },
  {
    key: "contractor_standards_invite", name: "Finish standards — please read and confirm", audience: "painter", channels: ["sms", "email"], kind: "manual",
    defaultChannel: "both", sendKind: "standards_invite", capExempt: true,
    trigger: "The office presses Send standards invite on a painter (Contractors page) — once, when the standards launch or a painter is added later. New painters are invited the moment they join, without a message: the sign-off is on their first screen.",
    templates: [
      { field: "standardsInviteSms", label: "Text message", kind: "sms", placeholders: P.standards },
      { field: "standardsInviteEmailSubject", label: "Email subject", kind: "subject", placeholders: P.standards },
      { field: "standardsInviteEmailIntro", label: "Email body", kind: "body", placeholders: P.standards },
    ],
    guard: "Sent on the press; the invite itself (the grace period) is recorded by standards_invite whether or not the message goes.",
    href: "/contractors",
  },
  {
    key: "contractor_standards_reminder", name: "Finish standards — reminder", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "auto", sendKind: "standards_reminder", capExempt: true,
    trigger: "Days 2, 4 and 6 after the invite at 9 am (Settings → standards_rules), while the painter has not confirmed; also the PC's Send reminder text on the queue card.",
    templates: [{ field: "standardsReminderSms", label: "Text message", kind: "sms", placeholders: P.standards }],
    guard: "Each day once per painter (automation_claims); stops the moment the six sections are confirmed.",
  },
  {
    key: "contractor_standards_confirmed", name: "Finish standards — your copy", audience: "painter", channels: ["email", "pdf"], kind: "automatic",
    defaultChannel: "email", sendKind: "standards_confirmed", capExempt: true,
    trigger: "The painter confirms the sixth section. The PDF is generated from the standards data, saved in their documents and attached.",
    templates: [
      { field: "standardsConfirmedEmailSubject", label: "Email subject", kind: "subject", placeholders: P.standards },
      { field: "standardsConfirmedEmailIntro", label: "Email body", kind: "body", placeholders: P.standards },
    ],
    guard: "Once per painter per version — the document row is the guard.",
  },
  {
    key: "contractor_standards_new_version", name: "Finish standards — updated, confirm again", audience: "painter", channels: ["sms", "email"], kind: "automatic",
    defaultChannel: "both", sendKind: "standards_new_version", capExempt: true,
    trigger: "A material new version of the standards is published (standards_publish_version): every painter not confirmed on it is re-invited with the same grace period.",
    templates: [
      { field: "standardsNewVersionSms", label: "Text message", kind: "sms", placeholders: P.standards },
      { field: "standardsNewVersionEmailSubject", label: "Email subject", kind: "subject", placeholders: P.standards },
      { field: "standardsNewVersionEmailIntro", label: "Email body", kind: "body", placeholders: P.standards },
    ],
    guard: "Once per painter per version (automation_claims).",
  },

  // ---- Movements (brief §3.5, Session 5). Draft-first: the office approves each text until
  // Tom flips the mode in Settings → Automations after a week of drafts (build plan §3, S5).
  {
    key: "movement_pickup_ready", name: "Movements — your pickup is ready", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "approve", sendKind: "movement_pickup_ready", capExempt: true,
    trigger: "The office ticks Ordered ✓ on a pickup on the painter's lane (Movements board, Day view or the job page). Names the shop, its address, the from-time and the order reference.",
    templates: [{ field: "movementPickupReadySms", label: "Text message", kind: "sms", placeholders: P.movement }],
    guard: "Once per movement (movements.painter_alerted_at; re-ordering after Back to tray alerts again).",
  },
  {
    key: "movement_delivery_booked", name: "Movements — a delivery is coming to site", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "approve", sendKind: "movement_delivery_booked", capExempt: true,
    trigger: "The office ticks Ordered ✓ on a supplier delivery (or Booked ✓ on a hire or skip). Says what is coming, which day and when.",
    templates: [{ field: "movementDeliveryBookedSms", label: "Text message", kind: "sms", placeholders: P.movement }],
    guard: "Once per movement (movements.painter_alerted_at).",
  },
  {
    key: "movement_delivery_client_notice", name: "Movements — tell the customer a delivery is coming", audience: "customer", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "approve", sendKind: "movement_delivery_client_notice",
    trigger: "Ordered ✓ on a supplier delivery whose chip has Client notice switched ON (off by default, per movement — ruling 11). The customer gets nothing otherwise.",
    templates: [{ field: "movementDeliveryClientNoticeSms", label: "Text message", kind: "sms", placeholders: P.movementClient }],
    guard: "Once per movement (movements.client_notified_at).",
  },
  {
    key: "movement_run_plan", name: "Movements — your run for the day", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "approve", sendKind: "movement_run_plan", capExempt: true,
    trigger: "The office presses Send to <name>'s phone on the Day view. Staff get a link to their own run view; painters get the portal's pickups-and-drop-offs card.",
    templates: [{ field: "movementRunPlanSms", label: "Text message", kind: "sms", placeholders: P.movementRun }],
    guard: "Each press sends again (the run can change); the stops it covered are stamped run_plan_sent_at.",
  },
  {
    key: "movement_calendar_invite", name: "Movements — calendar invitation for a stop", audience: "painter", channels: ["email", "ics"], kind: "automatic",
    defaultChannel: "email", sendKind: "movement_calendar_invite", capExempt: true, quietExempt: true,
    trigger: "The office drops a chip on a person's day and confirms the day and time in the box (Tom, 22 Oct 2026). Staff and painters alike. The .ics puts the stop in their calendar with the shop or the site as the place; a re-send after a move edits that entry.",
    templates: [
      { field: "movementInviteSubject", label: "Subject", kind: "subject", placeholders: P.movementInvite },
      { field: "movementInviteBody", label: "Email", kind: "body", placeholders: P.movementInvite },
    ],
    guard: "Only when the office ticks Send a calendar invitation in the confirm box; every send is recorded (movements.invite_sent_at, invite_sequence).",
  },
  {
    key: "movement_booked_text", name: "Movements — text: what to do, where and when", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", sendKind: "movement_booked_text", capExempt: true,
    trigger: "Goes with the calendar invitation when the office confirms a stop on a person's day (Tom, 22 Oct 2026): please collect the paint from X, pick up the materials from X, collect the rubbish from X, drop off the gear at X. Staff and painters alike.",
    templates: [{ field: "movementBookedSms", label: "Text message", kind: "sms", placeholders: P.movementBooked }],
    guard: "Once per confirm; a re-confirm after a move texts again with the new day and time.",
  },
  {
    key: "movement_arrived_check", name: "Movements — did the delivery arrive?", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "approve", sendKind: "movement_arrived_check", capExempt: true,
    trigger: "The 6 pm sweep, for every supplier delivery due today that nobody has ticked Done. Goes to the job's painter.",
    templates: [{ field: "movementArrivedCheckSms", label: "Text message", kind: "sms", placeholders: P.movement }],
    guard: "Once per movement (wo_events movement_arrived_check).",
  },
  {
    key: "contractor_callback_booked", name: "Call back booked", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "auto", sendKind: "callback_booked", capExempt: true,
    trigger: "A call back's return visit is booked or moved (any of the four routes, or Book the visit on the job page). Goes to the painter booked to fix it.",
    templates: [{ field: "callbackBookedSms", label: "Text message", kind: "sms", placeholders: P.callback }],
    guard: "Once per call back per visit day (wo_events callback_notified).",
  },
  {
    key: "contractor_qa_fail", name: "Quality check — put right", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "auto", sendKind: "qa_fail",
    trigger: "The office records a failed quality check on the painter's job.",
    templates: [{ field: "qaFailSms", label: "Text message", kind: "sms", placeholders: P.qaFail }],
    guard: "Once per check.",
  },
  {
    key: "contractor_remittance", name: "Remittance advice", audience: "painter", channels: ["email", "pdf"], kind: "automatic",
    defaultChannel: "email", sendKind: "remittance", quietExempt: true, capExempt: true,
    trigger: "The office marks a painter's invoice as paid.",
    templates: [
      { field: "remittanceSubject", label: "Email subject", kind: "subject", placeholders: P.remittance },
      { field: "remittanceBody", label: "Email body", kind: "body", placeholders: P.remittance },
    ],
  },

  // ---- office / trade -----------------------------------------------------
  {
    key: "office_estimate_accepted", name: "Estimate accepted — tell the office", audience: "office", channels: ["email"], kind: "automatic",
    defaultChannel: "email", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "A customer (or a trade approver) accepts an estimate. The office address below is emailed with the title, total and deposit, and a link to the estimate.",
    templates: [
      { field: "officeEmail", label: "Send to (email address)", kind: "subject" },
      { field: "acceptedOfficeSubject", label: "Email subject", kind: "subject", placeholders: P.accepted },
      { field: "acceptedOfficeBody", label: "Email body", kind: "body", placeholders: P.accepted },
    ],
    guard: "Once per estimate.",
    note: "Also reaches each staff member who has ticked it under Staff alerts below.",
  },
  // Tom, 10 Sep: the staff alerts. Who gets each one, and by email or text, is
  // per person — the routing table under the Staff heading on the screen
  // (profiles.staff_notify, lib/staff/notifyEvents.ts). The switch here is the
  // master kill for everyone.
  {
    key: "office_job_accepted", name: "Job accepted by the painter", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "A painter accepts a job offer, or accepts it with a different start date proposed.",
    templates: [
      { field: "officeJobAcceptedSubject", label: "Email subject", kind: "subject", placeholders: ["{{painter}}", "{{job}}", "{{wo_ref}}", "{{start_date}}", "{{proposed_line}}", "{{note_line}}", "{{link}}"] },
      { field: "officeJobAcceptedBody", label: "Message", kind: "body", placeholders: ["{{painter}}", "{{job}}", "{{wo_ref}}", "{{start_date}}", "{{proposed_line}}", "{{note_line}}", "{{link}}"] },
    ],
    guard: "Once per offer.",
  },
  {
    key: "office_estimate_chat", name: "Customer wrote on the estimate chat", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "A customer sends a message from the chat on their estimate (Ask a question / Chat with us / Message us). Since 1 Dec 2026 a customer's TEXT reply counts the same: it is put on the chat of their estimate and announced here. Who is told is each person's routing under Settings → Staff logins; with nobody routed, the office address is emailed. E8 (17 Nov 2026): in office hours (Mon–Fri 8–5, the Settings holidays out) by email and the chat pop-up; out of hours the Text box as well, and the subject carries an (after hours) tag.",
    templates: [
      { field: "officeEstimateChatSubject", label: "Email subject", kind: "subject", placeholders: ["{{customer}}", "{{job}}", "{{message}}", "{{hours_tag}}", "{{hours_line}}", "{{link}}"] },
      { field: "officeEstimateChatBody", label: "Message", kind: "body", placeholders: ["{{customer}}", "{{job}}", "{{message}}", "{{hours_tag}}", "{{hours_line}}", "{{link}}"] },
    ],
    guard: "Once per chat message.",
  },
  // Lead L9 / L10 / L13 (R4, 17 Nov 2026): help, visit and call requests, routed by the office hours.
  // Who is told is each person's routing under Settings → Staff logins: in hours the Email box (and the
  // chat pop-up), out of hours the Text box as well. Shipped ON (Tom, 18 Nov 2026: a customer asking for a person must
  // always reach the office — a routed login, or failing that the office address, lib/staff/notify.ts withOfficeFallback).
  {
    key: "office_lead_help", name: "Lead L9 — a customer needs help (staff alert)", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "A customer asks for help in the wizard (\"I'm stuck, call me\" or a question). In office hours (Mon–Fri 8–5, the Settings holidays out) everyone routed by email is emailed and the chat pop-up shows it; out of hours everyone routed by text is texted as well.",
    templates: [
      { field: "officeLeadHelpSubject", label: "Email subject", kind: "subject", placeholders: ["{{first_name}}", "{{address}}", "{{step}}", "{{message}}", "{{hours_tag}}", "{{link}}"] },
      { field: "officeLeadHelpBody", label: "Message (also the after-hours text)", kind: "body", placeholders: ["{{first_name}}", "{{address}}", "{{step}}", "{{message}}", "{{hours_tag}}", "{{link}}"] },
    ],
    guard: "Once per request (staff_notifications, keyed on the CRM event).",
  },
  {
    key: "office_visit_request", name: "Lead L10 — visit request (staff alert)", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "A customer asks for a visit (a time, or a visit before the range). Routed by the office hours the same way as L9. The customer's own \"we're on it\" chat a working day later is Lead L10 — we're sorting a time.",
    templates: [
      { field: "officeVisitRequestSubject", label: "Email subject", kind: "subject", placeholders: ["{{first_name}}", "{{address}}", "{{zone}}", "{{due}}", "{{hours_tag}}", "{{link}}"] },
      { field: "officeVisitRequestBody", label: "Message (also the after-hours text)", kind: "body", placeholders: ["{{first_name}}", "{{address}}", "{{zone}}", "{{due}}", "{{hours_tag}}", "{{link}}"] },
    ],
    guard: "Once per request (staff_notifications, keyed on the CRM event).",
  },
  {
    key: "office_call_request", name: "Lead L13 — call request (staff alert)", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "A customer asks us to call (Speak with us, a call back, a call to finalise by phone). Routed by the office hours the same way as L9.",
    templates: [
      { field: "officeCallRequestSubject", label: "Email subject", kind: "subject", placeholders: ["{{first_name}}", "{{address}}", "{{range}}", "{{phone}}", "{{hours_tag}}", "{{link}}"] },
      { field: "officeCallRequestBody", label: "Message (also the after-hours text)", kind: "body", placeholders: ["{{first_name}}", "{{address}}", "{{range}}", "{{phone}}", "{{hours_tag}}", "{{link}}"] },
    ],
    guard: "Once per request (staff_notifications, keyed on the CRM event).",
  },
  // Tom, 6 Dec 2026: "create a notification when a customer inputs their details for a price range in
  // the system both as an email and text message". Not routed by the hours: both go whenever it happens.
  {
    key: "office_lead_details", name: "New online enquiry — details given, range shown (staff alert)", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "A customer gives their name, mobile and email in the online wizard and is shown their price range. Everyone routed by email is emailed and everyone routed by text is texted, at any hour (Settings → Staff logins; with nobody routed by email, the office address is emailed). The customer may still be on the page: the estimate's chat reaches them there.",
    templates: [
      { field: "officeLeadDetailsSubject", label: "Email subject", kind: "subject", placeholders: ["{{first_name}}", "{{address}}", "{{range}}", "{{phone}}", "{{email}}", "{{link}}"] },
      { field: "officeLeadDetailsBody", label: "Message (also the text)", kind: "body", placeholders: ["{{first_name}}", "{{address}}", "{{range}}", "{{phone}}", "{{email}}", "{{link}}"] },
    ],
    guard: "Once per estimate (staff_notifications).",
  },
  {
    key: "office_estimate_overdue", name: "E1 — estimate overdue after a visit (staff alert)", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultOff: true, defaultChannel: "both", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "A visit was marked done two days ago and no estimate has gone to that customer since (the same rule as the Today card). Sent in office hours only — an overdue estimate waits for the morning — to everyone ticked under Staff logins.",
    templates: [
      { field: "officeEstimateOverdueSubject", label: "Email subject", kind: "subject", placeholders: ["{{address}}", "{{days}}", "{{link}}"] },
      { field: "officeEstimateOverdueBody", label: "Message (also the text)", kind: "body", placeholders: ["{{address}}", "{{days}}", "{{link}}"] },
    ],
    guard: "Once per visit (staff_notifications).",
  },
  // Tom, 1 Oct 2026: "staff to receive email if an offered estimate is
  // rejected / expires". Same path as the other office alerts: the master
  // switch here, who gets it per login under Staff logins.
  {
    key: "office_estimate_declined", name: "Estimate declined by the customer", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "email", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "A customer presses Decline on their estimate page. Staff who ticked Estimate declined under Staff logins are told, with the customer's reason and a link to the estimate.",
    templates: [
      { field: "officeEstimateDeclinedSubject", label: "Email subject", kind: "subject", placeholders: ["{{customer}}", "{{job}}", "{{total}}", "{{reason_line}}", "{{link}}"] },
      { field: "officeEstimateDeclinedBody", label: "Message", kind: "body", placeholders: ["{{customer}}", "{{job}}", "{{total}}", "{{reason_line}}", "{{link}}"] },
    ],
    guard: "Once per estimate.",
  },
  {
    key: "office_estimate_expired", name: "Estimate expired without an answer", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "email", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "The daily CRM sweep finds a sent estimate past its valid-until date and marks it expired. Staff who ticked Estimate expired under Staff logins are told, with a link to the estimate.",
    templates: [
      { field: "officeEstimateExpiredSubject", label: "Email subject", kind: "subject", placeholders: ["{{customer}}", "{{job}}", "{{total}}", "{{valid_until}}", "{{link}}"] },
      { field: "officeEstimateExpiredBody", label: "Message", kind: "body", placeholders: ["{{customer}}", "{{job}}", "{{total}}", "{{valid_until}}", "{{link}}"] },
    ],
    guard: "Once per estimate.",
  },
  {
    key: "office_job_declined", name: "Job declined by the painter", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "A painter declines a job offer — the job is back with the office to re-offer.",
    templates: [
      { field: "officeJobDeclinedSubject", label: "Email subject", kind: "subject", placeholders: ["{{painter}}", "{{job}}", "{{wo_ref}}", "{{start_date}}", "{{reason_line}}", "{{link}}"] },
      { field: "officeJobDeclinedBody", label: "Message", kind: "body", placeholders: ["{{painter}}", "{{job}}", "{{wo_ref}}", "{{start_date}}", "{{reason_line}}", "{{link}}"] },
    ],
    guard: "Once per offer.",
  },
  {
    key: "office_invoice_paid", name: "Invoice paid", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "A payment is recorded against a customer invoice — by the office, or by card through the payment page.",
    templates: [
      { field: "officeInvoicePaidSubject", label: "Email subject", kind: "subject", placeholders: ["{{who}}", "{{amount}}", "{{invoice_number}}", "{{job}}", "{{method}}", "{{link}}"] },
      { field: "officeInvoicePaidBody", label: "Message", kind: "body", placeholders: ["{{who}}", "{{amount}}", "{{invoice_number}}", "{{job}}", "{{method}}", "{{link}}"] },
    ],
    guard: "Once per payment.",
  },
  {
    key: "office_variation_raised", name: "Variation raised", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "A painter raises a variation from their portal — it is waiting to be priced.",
    templates: [
      { field: "officeVariationRaisedSubject", label: "Email subject", kind: "subject", placeholders: ["{{painter}}", "{{job}}", "{{wo_ref}}", "{{category}}", "{{hours_line}}", "{{comment}}", "{{link}}"] },
      { field: "officeVariationRaisedBody", label: "Message", kind: "body", placeholders: ["{{painter}}", "{{job}}", "{{wo_ref}}", "{{category}}", "{{hours_line}}", "{{comment}}", "{{link}}"] },
    ],
    guard: "Once per variation.",
  },
  {
    key: "office_painter_message", name: "Painter wrote in a project's messages", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "email", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "Tom, 9 Oct 2026: a painter writes in a job's Messages box. The card on PC Command (“<painter> replied on <job>”) is always there and clears when someone reads the thread; this email or text is optional — only staff who tick Painter message under Staff logins get it. Nobody is ticked to start with.",
    templates: [
      { field: "officePainterMessageSubject", label: "Email subject", kind: "subject", placeholders: ["{{painter}}", "{{job}}", "{{wo_ref}}", "{{message}}", "{{link}}"] },
      { field: "officePainterMessageBody", label: "Message", kind: "body", placeholders: ["{{painter}}", "{{job}}", "{{wo_ref}}", "{{message}}", "{{link}}"] },
    ],
    guard: "One per burst — a painter's messages on the same job within 10 minutes are one alert, unless someone read the thread in between.",
  },
  {
    key: "office_variation_declined", name: "Painter declined an approved change", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "Tom, 7 Oct 2026: the client approved a change from Revise scope, it went to the painter for their approval, and they declined it with a note — it is back in PC Command.",
    templates: [
      { field: "officeVariationDeclinedSubject", label: "Email subject", kind: "subject", placeholders: ["{{painter}}", "{{job}}", "{{wo_ref}}", "{{hours_line}}", "{{comment}}", "{{link}}"] },
      { field: "officeVariationDeclinedBody", label: "Message", kind: "body", placeholders: ["{{painter}}", "{{job}}", "{{wo_ref}}", "{{hours_line}}", "{{comment}}", "{{link}}"] },
    ],
    guard: "Once per variation.",
  },
  {
    key: "office_variation_approved", name: "Customer approved a change", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "email", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "Tom, 12 Oct 2026: the customer signs the changes from Revise scope on their signing link. Goes to every staff login with Change approved ticked under Staff logins.",
    templates: [
      { field: "officeVariationApprovedSubject", label: "Email subject", kind: "subject", placeholders: ["{{who}}", "{{job}}", "{{wo_ref}}", "{{amount}}", "{{comment}}", "{{link}}"] },
      { field: "officeVariationApprovedBody", label: "Message", kind: "body", placeholders: ["{{who}}", "{{job}}", "{{wo_ref}}", "{{amount}}", "{{comment}}", "{{link}}"] },
    ],
    guard: "Once per signing — one alert for the whole offer, however many changes are in it.",
  },
  {
    key: "office_update_drafted", name: "Customer update drafted from the painter's ticks", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", sendKind: "office_alert", quietExempt: false, capExempt: true,
    trigger: "Tom, 7 Oct 2026: a painter ticks work off (or the evening sweep catches it) and a customer update is drafted for the day — someone in the office confirms and sends it.",
    templates: [
      { field: "officeUpdateDraftedSubject", label: "Email subject", kind: "subject", placeholders: ["{{painter}}", "{{job}}", "{{wo_ref}}", "{{link}}"] },
      { field: "officeUpdateDraftedBody", label: "Message", kind: "body", placeholders: ["{{painter}}", "{{job}}", "{{wo_ref}}", "{{link}}"] },
    ],
    guard: "Once per job per day.",
  },
  {
    key: "office_update_due", name: "Customer due an update", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", sendKind: "office_alert", quietExempt: false, capExempt: true,
    trigger: "Tom, 7 Oct 2026: a job in progress whose customer has heard nothing for the 'update every N days' setting, with nothing drafted — the evening sweep reminds the office to write one.",
    templates: [
      { field: "officeUpdateDueSubject", label: "Email subject", kind: "subject", placeholders: ["{{job}}", "{{wo_ref}}", "{{hours_line}}", "{{link}}"] },
      { field: "officeUpdateDueBody", label: "Message", kind: "body", placeholders: ["{{job}}", "{{wo_ref}}", "{{hours_line}}", "{{link}}"] },
    ],
    guard: "Once per job per day while it is due.",
  },
  {
    key: "office_bonus_review", name: "Painter bonus review due", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", sendKind: "office_alert", quietExempt: false, capExempt: true,
    trigger: "Painter status Step 7 (brief §8, §9 message 9): the evaluator raises a bonus review — four clean jobs of 16 hours or more while Green. Sent the moment the PC card appears, so it never waits on the PC remembering. Route it to the owner under Staff logins.",
    templates: [
      { field: "officeBonusReviewSubject", label: "Email subject", kind: "subject", placeholders: ["{{painter}}", "{{count}}", "{{link}}"] },
      { field: "officeBonusReviewBody", label: "Message", kind: "body", placeholders: ["{{painter}}", "{{count}}", "{{link}}"] },
    ],
    guard: "Once per review.",
  },
  {
    key: "office_painter_red", name: "Painter dropped to Red", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", sendKind: "office_alert", quietExempt: false, capExempt: true,
    trigger: "Painter status Step 7 (brief §8): a painter's colour becomes Red. No new offers until the owner records the clearance on their page.",
    templates: [
      { field: "officePainterRedSubject", label: "Email subject", kind: "subject", placeholders: ["{{painter}}", "{{line}}", "{{link}}"] },
      { field: "officePainterRedBody", label: "Message", kind: "body", placeholders: ["{{painter}}", "{{line}}", "{{link}}"] },
    ],
    guard: "Once per drop (keyed on the status-change event).",
  },
  {
    key: "office_prestart_due", name: "Pre-start checklist not filled out", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "sms", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "Tom, 12 Oct 2026 (PC Command): at 14:00 on a business day, a reminder with the number of jobs starting within 2 business days whose pre-start checklist isn't filled out (a required pre-start tick still open, or no list yet) — and a FINAL reminder for the jobs starting on the next business day. Whoever is ticked for \"Pre-start\" under Staff logins gets it.",
    wording: "Fixed wording — \"Reminder: 3 jobs start within 2 business days and haven't had the pre-start checklist filled out\" (or \"FINAL reminder … next business day\") and a link to PC Command.",
    guard: "Once per reminder per day; nothing sent when no job is behind.",
  },
  {
    key: "office_followups_digest", name: "Today's follow ups (estimates)", audience: "office", channels: ["email"], kind: "automatic",
    defaultChannel: "email", sendKind: "staff_alert", quietExempt: true, capExempt: true,
    trigger: "Tom, 12 Oct 2026: Monday to Friday from 8am, one email to tom@paintgroup.com.au listing the estimates sent 3 days ago that are still not accepted — customer, address, phone and a link to the estimate. Monday's email also covers the estimates sent the Wednesday and Thursday before (their 3 days ran out over the weekend).",
    wording: "Fixed wording — a table of customer, address, phone and estimate link.",
    guard: "Once per day; nothing sent when no estimate is due.",
  },
  {
    key: "office_qa_check_invite", name: "Quality check calendar invite", audience: "office", channels: ["email", "ics"], kind: "automatic",
    defaultChannel: "email", sendKind: "staff_alert", quietExempt: true, capExempt: true,
    trigger: "Tom, 8 Oct 2026: a quality check or job check-in is given a day and time — booked by the office, placed at booking for a new painter's first jobs, or moved because the final walkthrough moved. Whoever is ticked for \"QA invite\" in Staff alerts gets a calendar invite; a move updates it, a removed check cancels it.",
    wording: "Fixed wording — the job, the painter, the day and time, and the final walkthrough it comes before.",
    guard: "One calendar entry per check (stable UID); unchanged = nothing sent.",
  },
  {
    key: "office_contractor_invoice", name: "Contractor invoice submitted", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "A painter submits an invoice or a payment claim — it is waiting for approval in Payments.",
    templates: [
      { field: "officeContractorInvoiceSubject", label: "Email subject", kind: "subject", placeholders: ["{{painter}}", "{{amount}}", "{{invoice_number}}", "{{wo_ref}}", "{{job}}", "{{link}}"] },
      { field: "officeContractorInvoiceBody", label: "Message", kind: "body", placeholders: ["{{painter}}", "{{amount}}", "{{invoice_number}}", "{{wo_ref}}", "{{job}}", "{{link}}"] },
    ],
    guard: "Once per invoice.",
  },
  {
    key: "external_approval", name: "External approval request", audience: "customer", channels: ["email"], kind: "automatic",
    defaultChannel: "email", sendKind: "approval", quietExempt: true, capExempt: true,
    trigger: "A trade customer sends an estimate to an approver, assessor or owner for sign-off; the sender is emailed the decision.",
    wording: "Fixed wording.",
  },
  {
    key: "trade_daily_digest", name: "Trade daily digest", audience: "customer", channels: ["email"], kind: "automatic",
    defaultChannel: "email", sendKind: "digest", quietExempt: true, capExempt: true,
    trigger: "Once a day, each trade-organisation admin gets a summary of what moved on their properties.",
    wording: "Fixed wording; each person sets their own time under Team.",
    note: "Runs hourly; each admin's chosen hour (Melbourne) picks their run.",
  },
  {
    key: "assistant_handoff", name: "Assistant — someone wants a person", audience: "office", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", sendKind: "assistant_handoff", quietExempt: true, capExempt: true,
    trigger: "A customer in the assistant chat asks for a human inside support hours; the on-duty roster is texted. A claim past the SLA texts the escalation list.",
    wording: "Fixed wording; roster and hours are under Admin → Assistant.",
    href: "/admin/agent",
  },
  {
    key: "campaigns", name: "Marketing campaigns", audience: "customer", channels: ["email", "sms"], kind: "manual",
    trigger: "Campaign steps are queued by the engine and sent only after a person approves them in the CRM queue.",
    wording: "Campaign templates live in CRM → Campaigns.",
    href: "/crm/campaigns",
  },

  // ---- Session 3 (16 Sep 2026): money and sign-off ----------------------------
  {
    key: "customer_accepted_welcome", name: "Welcome — thanks, what happens next", audience: "customer", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", approvable: true, defaultMode: "auto", sendKind: "job_welcome", quietExempt: true, capExempt: true,
    trigger: "A customer accepts an estimate. Thanks, what happens next, and a link to their account — with the deposit link when the deposit invoice has been issued.",
    templates: [
      { field: "welcomeSubject", label: "Email subject", kind: "subject", placeholders: ["{{first_name}}", "{{company_name}}", "{{address}}", "{{link}}", "{{deposit_line}}"] },
      { field: "welcomeBody", label: "Email body", kind: "body", placeholders: ["{{first_name}}", "{{company_name}}", "{{address}}", "{{link}}", "{{deposit_line}}"] },
      { field: "welcomeSms", label: "Text message", kind: "sms", placeholders: ["{{first_name}}", "{{company_name}}", "{{address}}", "{{link}}"] },
    ],
    guard: "Once per estimate.",
  },
  {
    key: "invoice_reminder", name: "Unpaid invoice reminders", audience: "customer", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", approvable: true, defaultMode: "approve", sendKind: "invoice_reminder", capExempt: true,
    trigger: "An issued invoice passes its due date with a balance owing. Four reminders, each with its own wording; the first two are email only, the last two add a text. Stops the moment a payment lands, and pauses while the invoice is marked \"reminders paused\" (a dispute).",
    templates: [
      { field: "invoiceReminder1Subject", label: "Reminder 1 · subject", kind: "subject", placeholders: ["{{first_name}}", "{{invoice_number}}", "{{amount}}", "{{due_date}}", "{{days_overdue}}", "{{company_name}}", "{{link}}"] },
      { field: "invoiceReminder1Body", label: "Reminder 1 · body", kind: "body", placeholders: ["{{first_name}}", "{{invoice_number}}", "{{amount}}", "{{due_date}}", "{{days_overdue}}", "{{company_name}}", "{{link}}"] },
      { field: "invoiceReminder2Subject", label: "Reminder 2 · subject", kind: "subject", placeholders: ["{{first_name}}", "{{invoice_number}}", "{{amount}}", "{{due_date}}", "{{days_overdue}}", "{{company_name}}", "{{link}}"] },
      { field: "invoiceReminder2Body", label: "Reminder 2 · body", kind: "body", placeholders: ["{{first_name}}", "{{invoice_number}}", "{{amount}}", "{{due_date}}", "{{days_overdue}}", "{{company_name}}", "{{link}}"] },
      { field: "invoiceReminder3Subject", label: "Reminder 3 · subject", kind: "subject", placeholders: ["{{first_name}}", "{{invoice_number}}", "{{amount}}", "{{due_date}}", "{{days_overdue}}", "{{company_name}}", "{{link}}"] },
      { field: "invoiceReminder3Body", label: "Reminder 3 · body", kind: "body", placeholders: ["{{first_name}}", "{{invoice_number}}", "{{amount}}", "{{due_date}}", "{{days_overdue}}", "{{company_name}}", "{{link}}"] },
      { field: "invoiceReminder4Subject", label: "Reminder 4 · subject", kind: "subject", placeholders: ["{{first_name}}", "{{invoice_number}}", "{{amount}}", "{{due_date}}", "{{days_overdue}}", "{{company_name}}", "{{link}}"] },
      { field: "invoiceReminder4Body", label: "Reminder 4 · body", kind: "body", placeholders: ["{{first_name}}", "{{invoice_number}}", "{{amount}}", "{{due_date}}", "{{days_overdue}}", "{{company_name}}", "{{link}}"] },
      { field: "invoiceReminderSms", label: "Text (reminders 3 and 4)", kind: "sms", placeholders: ["{{first_name}}", "{{invoice_number}}", "{{amount}}", "{{due_date}}", "{{days_overdue}}", "{{company_name}}", "{{link}}"] },
    ],
    timing: [
      { id: "rung1", label: "Reminder 1", unit: "days", default: 1, min: 0, max: 60 },
      { id: "rung2", label: "Reminder 2", unit: "days", default: 4, min: 0, max: 90 },
      { id: "rung3", label: "Reminder 3", unit: "days", default: 7, min: 0, max: 120 },
      { id: "rung4", label: "Reminder 4", unit: "days", default: 14, min: 0, max: 180 },
    ],
    guard: "Each reminder once per invoice; a missed one is never sent late in a burst. Trade customers: the account's finance contact where one exists.",
    note: "No late fees are ever mentioned — that wording waits for legal review.",
  },
  {
    key: "deposit_reminder", name: "Deposit reminder", audience: "customer", channels: ["sms", "email"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "approve", sendKind: "deposit_reminder", capExempt: true,
    trigger: "A deposit invoice is issued and not paid: a reminder some days after issue, and again some days before the start date, so the date holds.",
    templates: [
      { field: "depositReminderSms", label: "Text message", kind: "sms", placeholders: ["{{first_name}}", "{{company_name}}", "{{amount}}", "{{start_date}}", "{{invoice_number}}", "{{link}}"] },
    ],
    timing: [
      { id: "afterIssue", label: "Days after issue", unit: "days", default: 3, min: 0, max: 60 },
      { id: "beforeStart", label: "Days before start", unit: "days", default: 5, min: 0, max: 60 },
    ],
    guard: "Each of the two once per invoice; stops when the deposit is paid.",
  },
  {
    key: "signoff_reminder", name: "Sign-off reminders", audience: "customer", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", approvable: true, defaultMode: "auto", sendKind: "signoff_reminder", capExempt: true,
    trigger: "The completion pack is sent and the customer has not signed: at once, then 24 h and 48 h later. The reminder line is the wording already held in the database (it never says the job will be treated as signed).",
    templates: [
      { field: "signoffReminderSubject", label: "Email subject", kind: "subject", placeholders: ["{{first_name}}", "{{address}}", "{{reminder}}", "{{company_name}}", "{{link}}"] },
      { field: "signoffReminderBody", label: "Email body", kind: "body", placeholders: ["{{first_name}}", "{{address}}", "{{reminder}}", "{{company_name}}", "{{link}}"] },
      { field: "signoffReminderSms", label: "Text message", kind: "sms", placeholders: ["{{first_name}}", "{{address}}", "{{company_name}}", "{{link}}"] },
    ],
    guard: "Each rung once per job; stops at signature.",
  },
  {
    key: "customer_updates_queue", name: "Customer updates — milestones, check-in, defect day, end-of-day summary", audience: "customer", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "both", approvable: true, defaultMode: "approve", sendKind: "job_update",
    trigger: "Work order UX Step 2 (24 Oct 2026): every message the system writes about a job in progress lands on PC Command → Customer updates for the coordinator to send, edit or drop. A surface milestone is drafted the moment a surface (all the walls, all the ceilings…) is 100% prepped or 100% painted across the job — ticks within the bundle window collapse into one draft. The end-of-day summary is the daily update, now rolled up by surface. Step 3 adds the 40% check-in — once, at the check-in time on the first morning at or past the check-in share of booked days, jobs of the minimum days or more, TIMELINE ONLY — and the defect-day message on every job, at the defect-day time on the day the touch-up pass starts (the defect-tape day on 3+ day jobs, the last day on shorter ones) — text, email and timeline; it replaces the old defect-tape text (M1, 24 Oct 2026). With this switched to send automatically, drafts go after the bundle window (the summary at 4 pm, skipped on a day a milestone already went; the two notes at once); otherwise they wait for a person. Never on a paused, rectification or signed-off job.",
    templates: [
      { field: "customerMilestonePrepped", label: "Milestone — one surface prepped everywhere", kind: "sms", placeholders: P.milestone },
      { field: "customerMilestoneTwoPrepped", label: "Milestone — two surfaces prepped in one go", kind: "sms", placeholders: P.milestoneTwo },
      { field: "customerMilestonePainted", label: "Milestone — painted right through", kind: "sms", placeholders: P.milestonePainted },
      { field: "customerMilestoneNext", label: "The next-surface sentence after a painted milestone", kind: "sms", placeholders: ["{{next_group}}"] },
      { field: "customerMilestonePlaceHome", label: "The word for a home (right through the …)", kind: "subject" },
      { field: "customerMilestonePlaceCommercial", label: "The word for a commercial job", kind: "subject" },
      { field: "customerEndOfDayBody", label: "End of day summary", kind: "body", placeholders: P.endOfDay },
      { field: "customerCheckinBody", label: "40% check-in (timeline only)", kind: "sms", placeholders: ["{{first_name}}"] },
      { field: "customerCheckinTime", label: "Check-in time (HH:MM Melbourne)", kind: "subject" },
      { field: "customerDefectDayBody", label: "Defect day (text, email and timeline — replaces the defect-tape text)", kind: "sms", placeholders: ["{{first_name}}"] },
      { field: "customerDefectDayTime", label: "Defect-day time (HH:MM Melbourne)", kind: "subject" },
      { field: "customerUpdatesSender", label: "Sender first name (empty = the coordinator in Company profile)", kind: "subject" },
    ],
    timing: [
      { id: "bundle_minutes", label: "Bundle ticks within", unit: "minutes", default: 5, min: 0, max: 60 },
      { id: "checkin_percent", label: "Check in after", unit: "%", default: 40, min: 10, max: 90 },
      { id: "checkin_min_days", label: "Check in only on jobs of at least", unit: "days", default: 3, min: 1, max: 30 },
    ],
    guard: "One draft per bundle window; a surface announced once is not announced again; a dropped draft is never regenerated for the same ticks; the end-of-day summary is one row per job per day.",
    href: "/pc/updates",
  },
  {
    key: "customer_defect_tape", name: "Mark touch-ups with tape before the walkthrough", audience: "customer", channels: ["sms", "email"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "auto", sendKind: "job_defect_tape",
    trigger: "Tom, 8 Oct: a booked job of 3 days or more, counted in the painter's working days on the schedule. 3–6 days: two texts two working days before the last day, at 9:00 am and 3:30 pm. 7 days or more: one text three working days before the last day, at 9:00 am. The last day is read from the schedule at send time, so a moved finish date moves the text. Each is sent within its window only (9:00 am–noon, 3:30–7:00 pm; Settings → defect_tape_rules), never late. Asks the customer to put a small piece of the painter's tape on any spot they want touched up before the final walkthrough.",
    templates: [
      { field: "defectTapeSms", label: "Text message", kind: "sms", placeholders: P.defectTape },
      { field: "defectTapeSms2", label: "Second text (3–6 day jobs, 3:30 pm)", kind: "sms", placeholders: P.defectTape },
      { field: "defectTapeEmailSubject", label: "Email subject", kind: "subject", placeholders: P.defectTape },
      { field: "defectTapeEmailIntro", label: "Email body", kind: "body", placeholders: P.defectTape },
    ],
    guard: "Each text once per job (automation_claims). Only while the job is booked and under way (pre-start, in progress, completion prep); a customer who switched off job texts in their account is not texted. The outcome is recorded on the job (defect_tape_sent).",
    note: "Superseded 24 Oct 2026 (work order UX, ruling M1): the defect-tape message is now the Customer updates queue's Defect day row — one message, text + email + timeline, on every job, from the defect-day time. This switch and these texts no longer send; see Customer updates above.",
  },
  {
    key: "variation_reminder", name: "Variation waiting for approval — reminder", audience: "customer", channels: ["sms", "email"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "auto", sendKind: "variation_reminder",
    trigger: "A priced change was sent for the customer's approval and nothing has come back: a text after 24 h, again at 48 h.",
    templates: [
      { field: "variationReminderSms", label: "Text message", kind: "sms", placeholders: ["{{first_name}}", "{{company_name}}", "{{wo_ref}}", "{{link}}"] },
    ],
    timing: [
      { id: "first", label: "First reminder", unit: "hours", default: 24, min: 1, max: 240 },
      { id: "second", label: "Second reminder", unit: "hours", default: 48, min: 1, max: 480 },
    ],
    guard: "Each rung once per variation; stops when they approve or decline.",
  },
  {
    key: "contractor_invoice_prompt", name: "Job signed off — send your invoice", audience: "painter", channels: ["sms"], kind: "automatic",
    defaultChannel: "sms", approvable: true, defaultMode: "auto", sendKind: "contractor_invoice_prompt", capExempt: true,
    trigger: "The customer signs off and the painter's invoice draft is waiting: a text at sign-off, and again some days later if it still hasn't been submitted.",
    templates: [
      { field: "contractorInvoicePromptSms", label: "Text message", kind: "sms", placeholders: ["{{first_name}}", "{{company_name}}", "{{wo_ref}}", "{{link}}"] },
    ],
    timing: [{ id: "again", label: "Again after", unit: "days", default: 3, min: 1, max: 30 }],
    guard: "Twice at most per job; stops when the invoice is submitted.",
  },
  {
    key: "office_signoff_overdue", name: "Sign-off overdue", audience: "office", channels: ["email", "sms"], kind: "automatic",
    defaultChannel: "email", sendKind: "office_alert", quietExempt: true, capExempt: true,
    trigger: "The completion pack went out and, after the set number of hours, the customer still hasn't signed off.",
    templates: [
      { field: "officeSignoffOverdueSubject", label: "Email subject", kind: "subject", placeholders: ["{{job}}", "{{wo_ref}}", "{{customer_name}}", "{{hours_since}}", "{{link}}"] },
      { field: "officeSignoffOverdueBody", label: "Message", kind: "body", placeholders: ["{{job}}", "{{wo_ref}}", "{{customer_name}}", "{{hours_since}}", "{{link}}"] },
    ],
    timing: [{ id: "after", label: "After", unit: "hours", default: 72, min: 1, max: 720 }],
    guard: "Once per job. Reaches each staff member who ticked it under Staff alerts.",
  },

  // ---- brought onto the list in Session 1 (16 Sep) -------------------------
  {
    key: "tenant_access_text", name: "Tenant access text", audience: "customer", channels: ["sms"], kind: "manual",
    trigger: "A trade customer texts a tenant a link to the photos and plan from the property page. The link lasts a set number of days.",
    templates: [
      { field: "tenantLinkSms", label: "Text message", kind: "sms", placeholders: ["{{company_name}}", "{{who_asked}}", "{{agency_line}}", "{{address}}", "{{link}}"] },
    ],
  },
  {
    key: "crm_record_reply", name: "Reply from the customer record", audience: "customer", channels: ["email", "sms"], kind: "manual",
    trigger: "A staff member writes a reply on the customer's CRM record and presses Send. Free wording each time.",
    wording: "Typed per message on the record.",
    href: "/crm",
  },
  {
    key: "contractor_gcal_push", name: "Google Calendar — jobs on the painter's calendar", audience: "painter", channels: [], kind: "automatic",
    trigger: "A booked job is written to the painter's connected Google Calendar as a 07:30–15:30 block; moves and cancellations follow. Off: nothing is written or changed.",
    wording: "Not a message — the calendar entry carries the job address and portal link.",
  },

  // ---- recorded, not yet sent ---------------------------------------------
  {
    key: "review_request", name: "R1 — review request (text)", audience: "customer", channels: ["sms"], kind: "automatic",
    // 26 Nov 2026: asking for a review is a commercial message — never to someone who said STOP, and it says how to.
    consent: "marketing",
    defaultOff: true, defaultChannel: "sms", capExempt: true, sendKind: "review_request",
    trigger: "The morning after a job is signed off (from 9 am): one text asking for a Google review, with the brand's review link. Not sent when staff already asked (PC Command's review box), or when that brand has no review link set below. Recorded as asked on the job.",
    templates: [
      { field: "googleReviewLink", label: "Paint Group Google review link (https://…)", kind: "subject" },
      { field: "googleReviewLinkPaintHome", label: "Paint Home Google review link (https://…)", kind: "subject" },
      { field: "reviewRequestSms", label: "Text", kind: "sms", placeholders: ["{{first_name}}", "{{address}}", "{{review_link}}", "{{brand}}"] },
    ],
    guard: "Once per job (automation_claims, and review_requests.sent_at).",
  },
  {
    key: "booking_chase", name: "Booking chase", audience: "customer", channels: [], kind: "planned",
    trigger: "An accepted estimate with no booking. Shows as a card on the CRM board; no automatic message.",
  },
  {
    key: "wizard_abandoned", name: "Abandoned wizard — pick up where you left off", audience: "customer", channels: ["email"], kind: "automatic", consent: "marketing",
    defaultChannel: "email", quietExempt: true, capExempt: true, sendKind: "wizard_resume",
    trigger: "A wizard run sits idle for 45 minutes with an email on it. One sign-in link per run, landing on the customer's account page where the unfinished estimate waits. Sent by the sweep — every 30 minutes, and whenever staff open CRM Today or Estimates → Wizard.",
    templates: [
      { field: "wizardResumeSubject", label: "Email subject", kind: "subject", placeholders: P.wizardResume },
      { field: "wizardResumeBody", label: "Email body", kind: "body", placeholders: P.wizardResume },
    ],
    note: "Never sent to a run without an email (the contact page is last), nor to a test address.",
  },
  // ---- Lead sequence (automations brief §4 L1–L3, built 17 Nov 2026). Ruling A‑D: all ship OFF.
  // One sweep (lib/automations/sweeps/leadSequence.ts) derives what is due from the lead's
  // stage and how long it has been in it, so a lead who moves on is never sent the next one.
  // Tom, 6 Dec 2026: a line on the chat the moment the range shows, and a stored reply when the office is closed.
  // Neither sends an email or a text — they are lines on the customer's own chat, which the wizard now shows.
  {
    key: "lead_range_welcome_chat", name: "Lead — welcome on the chat when the range shows", audience: "customer", channels: [], kind: "automatic",
    quietExempt: true, capExempt: true, sendKind: "lead_nudge",
    trigger: "The moment a customer is shown their price range in the online wizard: one line on their chat, in the estimator's name, pointing at the button that tightens the range. It shows as a chat bubble on the range and on the quote stage, and on their range page. No email and no text is sent.",
    templates: [{ field: "leadRangeWelcomeChat", label: "Chat message", kind: "body", placeholders: ["{{first_name}}", "{{estimator}}", "{{button}}"] }],
    guard: "Once per estimate (automation_claims).",
  },
  {
    key: "estimate_chat_offline_reply", name: "Chat — we are offline (stored reply)", audience: "customer", channels: [], kind: "automatic",
    quietExempt: true, capExempt: true, sendKind: "service",
    trigger: "A customer writes on their estimate chat while the office is closed (outside Mon–Fri 8–5). The office is still emailed (and texted, by each person's routing); the customer gets this line on the chat. No email and no text is sent to the customer.",
    templates: [{ field: "estimateChatOfflineReply", label: "Chat message", kind: "body", placeholders: ["{{first_name}}", "{{hours}}"] }],
    guard: "Once per closed stretch: not repeated while the newest line from us is this reply.",
  },
  {
    key: "lead_range_reminder", name: "Lead L1 — your range is saved (text)", audience: "customer", channels: ["sms"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "sms", capExempt: true, sendKind: "lead_nudge",
    trigger: "A customer saw their price range in the wizard and has done nothing since: one text at 2 hours with the link to their range page. Only while they are still at \"Range seen, no action\" — tightening, asking for help, booking a visit or getting an estimate stops it.",
    templates: [{ field: "leadRangeReminderSms", label: "Text", kind: "sms", placeholders: P.lead }],
    timing: [{ id: "after", label: "Hours after the range", unit: "hours", default: 2, min: 1, max: 48 }],
    guard: "Once per estimate (automation_claims). Never sent more than 2 hours late — switching it on does not text people who saw their range long ago.",
  },
  {
    key: "lead_range_nudge", name: "Lead L2 — three ways forward (chat)", audience: "customer", channels: ["email"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "email", capExempt: true, sendKind: "lead_nudge",
    trigger: "A day after the range, still no action: a message on their range page's chat, in the estimator's name, with an email telling them it is there.",
    templates: [
      { field: "leadRangeNudgeSubject", label: "Email subject", kind: "subject", placeholders: P.lead },
      { field: "leadRangeNudgeBody", label: "Chat message", kind: "body", placeholders: P.lead },
    ],
    timing: [{ id: "after", label: "Days after the range", unit: "days", default: 1, min: 1, max: 14 }],
    guard: "Once per estimate (automation_claims). Not sent once the chat has any message after the range — a conversation has started. Never sent more than a day late.",
  },
  {
    key: "lead_range_human", name: "Lead L3 — a personal check-in (chat)", audience: "customer", channels: ["email"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "email", capExempt: true, sendKind: "lead_nudge",
    trigger: "Three days after the range, still no action and no conversation: a short personal line on the chat offering a call, with the email.",
    templates: [
      { field: "leadRangeHumanSubject", label: "Email subject", kind: "subject", placeholders: P.lead },
      { field: "leadRangeHumanBody", label: "Chat message", kind: "body", placeholders: P.lead },
    ],
    timing: [{ id: "after", label: "Days after the range", unit: "days", default: 3, min: 2, max: 21 }],
    guard: "Once per estimate (automation_claims). Not sent once the chat has a message after the range. Never sent more than a day late.",
  },
  {
    key: "lead_range_last", name: "Lead L4 — a job like yours (chat)", audience: "customer", channels: ["email"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "email", capExempt: true, sendKind: "lead_nudge",
    trigger: "Ten days after the range, still no action and no conversation: one last note with a finished job like theirs and its price (a published showcase job — the same suburb and job type first), and their range page. With no published, priced showcase job to show, nothing is sent.",
    templates: [
      { field: "leadRangeLastSubject", label: "Email subject", kind: "subject", placeholders: [...P.lead, "{{showcase_suburb}}", "{{showcase_range}}", "{{showcase_link}}"] },
      { field: "leadRangeLastBody", label: "Chat message", kind: "body", placeholders: [...P.lead, "{{showcase_suburb}}", "{{showcase_range}}", "{{showcase_link}}"] },
    ],
    timing: [{ id: "after", label: "Days after the range", unit: "days", default: 10, min: 5, max: 21 }],
    guard: "Once per estimate (automation_claims). Not sent once the chat has a message after the range. Never sent more than a day late.",
  },
  // ---- L5–L7 (17 Nov 2026), on the same sweep. The link is the lead page, whose Tighten my range
  // and Book a visit buttons open the draft — in another browser, after a code to the mobile on file.
  {
    key: "lead_tighten_resume", name: "Lead L5 — pick up where you left off (text)", audience: "customer", channels: ["sms"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "sms", capExempt: true, sendKind: "lead_nudge",
    trigger: "A customer started tightening their range and has not finished: one text an hour after they started, with the link to their range page. Only while they are still at \"Tightening\" — finishing, booking a visit or asking for help stops it.",
    templates: [{ field: "leadTightenResumeSms", label: "Text", kind: "sms", placeholders: P.lead }],
    timing: [{ id: "after", label: "Hours after they started", unit: "hours", default: 1, min: 1, max: 24 }],
    guard: "Once per estimate (automation_claims). Never sent more than 2 hours late.",
  },
  {
    key: "lead_tighten_help", name: "Lead L6 — measuring help (chat)", audience: "customer", channels: ["email"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "email", capExempt: true, sendKind: "lead_nudge",
    trigger: "A day after they started tightening, still not finished: a measuring tip on their range page's chat — or book a visit instead — with the email.",
    templates: [
      { field: "leadTightenHelpSubject", label: "Email subject", kind: "subject", placeholders: P.lead },
      { field: "leadTightenHelpBody", label: "Chat message", kind: "body", placeholders: P.lead },
    ],
    timing: [{ id: "after", label: "Days after they started", unit: "days", default: 1, min: 1, max: 7 }],
    guard: "Once per estimate (automation_claims). Not sent once the chat has a message after they started. Never sent more than a day late.",
  },
  {
    key: "lead_tightened_close", name: "Lead L7 — your closer range is ready (text)", audience: "customer", channels: ["sms"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "sms", capExempt: true, sendKind: "lead_nudge",
    trigger: "A customer finished tightening and has booked nothing: one text 4 hours later with the closer range and the link to book a visit. Only while they are still at \"Tightened, no action\".",
    templates: [{ field: "leadTightenedCloseSms", label: "Text", kind: "sms", placeholders: P.lead }],
    timing: [{ id: "after", label: "Hours after they finished", unit: "hours", default: 4, min: 1, max: 48 }],
    guard: "Once per estimate (automation_claims). Never sent more than 4 hours late. {{range}} is the last range the server priced for them.",
  },
  {
    key: "lead_visit_request_ack", name: "Lead L10 — we're sorting a time (chat)", audience: "customer", channels: ["email"], kind: "automatic",
    defaultOff: true, defaultChannel: "email", capExempt: true, sendKind: "lead_nudge",
    trigger: "A customer asked for a visit and nobody has offered a time a working day later (office days, the Settings holidays out): a line on their range page's chat saying a time is being sorted and when we will come back to them, with the email. Answering the request stops it.",
    templates: [
      { field: "leadVisitAckSubject", label: "Email subject", kind: "subject", placeholders: [...P.lead, "{{due}}"] },
      { field: "leadVisitAckBody", label: "Chat message", kind: "body", placeholders: [...P.lead, "{{due}}"] },
    ],
    timing: [{ id: "after", label: "Working days after the request", unit: "days", default: 1, min: 1, max: 5 }],
    guard: "Once per estimate (automation_claims). Not sent once the chat has a message after the request. Never sent more than a day late.",
  },
  // ---- E2–E7 (17 Nov 2026): the sent quote, unopened and viewed-no-reply. E3's call and E6 are the
  // Follow up card on Today (Settings → CRM chase days); these are the customer's messages.
  {
    key: "estimate_unopened", name: "Estimate E2 — your quote is ready (text)", audience: "customer", channels: ["sms"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "sms", capExempt: true, sendKind: "estimate_nudge",
    trigger: "A sent quote nobody has opened, 2 days on: one text with the link. Only while it is still at \"Sent, not opened\" — opening it, a question or a decision stops it.",
    templates: [{ field: "estimateUnopenedSms", label: "Text", kind: "sms", placeholders: [...P.lead, "{{expiry}}"] }],
    timing: [{ id: "after", label: "Days after sending", unit: "days", default: 2, min: 1, max: 7 }],
    guard: "Once per estimate (automation_claims). Never sent more than a day late.",
  },
  {
    key: "estimate_unopened_again", name: "Estimate E3 — here it is again (chat)", audience: "customer", channels: ["email"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "email", capExempt: true, sendKind: "estimate_nudge",
    trigger: "Still unopened 5 days after sending: a line on the quote's chat in the estimator's name — here it is again, or a run-through on the phone — with the email.",
    templates: [{ field: "estimateUnopenedAgainSubject", label: "Email subject", kind: "subject", placeholders: [...P.lead, "{{expiry}}"] }, { field: "estimateUnopenedAgainBody", label: "Chat message", kind: "body", placeholders: [...P.lead, "{{expiry}}"] }],
    timing: [{ id: "after", label: "Days after sending", unit: "days", default: 5, min: 3, max: 14 }],
    guard: "Once per estimate (automation_claims). Never sent more than a day late. Not sent once the chat has a message after the stage began.",
  },
  {
    key: "estimate_viewed_any_q", name: "Estimate E4 — any questions? (chat)", audience: "customer", channels: ["email"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "email", capExempt: true, sendKind: "estimate_nudge",
    trigger: "They opened the quote 2 days ago and have said nothing: anything to change or explain? On the chat, with the email.",
    templates: [{ field: "estimateViewedAnyQSubject", label: "Email subject", kind: "subject", placeholders: [...P.lead, "{{expiry}}"] }, { field: "estimateViewedAnyQBody", label: "Chat message", kind: "body", placeholders: [...P.lead, "{{expiry}}"] }],
    timing: [{ id: "after", label: "Days after they opened it", unit: "days", default: 2, min: 1, max: 7 }],
    guard: "Once per estimate (automation_claims). Never sent more than a day late. Not sent once the chat has a message after the stage began.",
  },
  {
    key: "estimate_viewed_worth", name: "Estimate E5 — worth knowing before you decide (chat)", audience: "customer", channels: ["email"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "email", capExempt: true, sendKind: "estimate_nudge",
    trigger: "Opened 5 days ago, still quiet: the warranty and the daily updates, with the link. On the chat, with the email.",
    templates: [{ field: "estimateViewedWorthSubject", label: "Email subject", kind: "subject", placeholders: [...P.lead, "{{expiry}}"] }, { field: "estimateViewedWorthBody", label: "Chat message", kind: "body", placeholders: [...P.lead, "{{expiry}}"] }],
    timing: [{ id: "after", label: "Days after they opened it", unit: "days", default: 5, min: 3, max: 14 }],
    guard: "Once per estimate (automation_claims). Never sent more than a day late. Not sent once the chat has a message after the stage began.",
  },
  {
    key: "estimate_viewed_held", name: "Estimate E7 — your price is held (chat)", audience: "customer", channels: ["email"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "email", capExempt: true, sendKind: "estimate_nudge",
    trigger: "Opened 14 days ago, still quiet: no pressure, the price is held until the quote's valid-until day — no discount or incentive (R9). On the chat, with the email.",
    templates: [{ field: "estimateViewedHeldSubject", label: "Email subject", kind: "subject", placeholders: [...P.lead, "{{expiry}}"] }, { field: "estimateViewedHeldBody", label: "Chat message", kind: "body", placeholders: [...P.lead, "{{expiry}}"] }],
    timing: [{ id: "after", label: "Days after they opened it", unit: "days", default: 14, min: 7, max: 28 }],
    guard: "Once per estimate (automation_claims). Never sent more than a day late. Not sent once the chat has a message after the stage began.",
  },
  // ---- E9–E12 (17 Nov 2026): the end of a quote — expiring, lapsed, declined.
  {
    key: "estimate_expiry_warning", name: "Estimate E9 — your price is valid until (text + chat)", audience: "customer", channels: ["sms", "email"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "both", capExempt: true, sendKind: "estimate_nudge",
    trigger: "A sent quote with no decision, a week before its valid-until day (from 9 am): one text with the link, and one line on its chat with the email. Only while it is still open — a decision stops it.",
    templates: [{ field: "estimateExpirySms", label: "Text", kind: "sms", placeholders: [...P.lead, "{{expiry}}"] }, { field: "estimateExpirySubject", label: "Email subject", kind: "subject", placeholders: [...P.lead, "{{expiry}}"] }, { field: "estimateExpiryBody", label: "Chat message", kind: "body", placeholders: [...P.lead, "{{expiry}}"] }],
    timing: [{ id: "before", label: "Days before it expires", unit: "days", default: 7, min: 1, max: 21 }],
    guard: "Once per estimate (automation_claims). Never sent more than a day late.",
  },
  {
    key: "estimate_expired_chat", name: "Estimate E10 — your quote has lapsed (chat)", audience: "customer", channels: ["email"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "email", capExempt: true, sendKind: "estimate_nudge",
    trigger: "A quote passes its valid-until day with no decision: reply and we will refresh the price. On its chat, with the email. The office's own \"Estimate expired\" alert is unchanged.",
    templates: [{ field: "estimateExpiredSubject", label: "Email subject", kind: "subject", placeholders: [...P.lead, "{{expiry}}"] }, { field: "estimateExpiredBody", label: "Chat message", kind: "body", placeholders: [...P.lead, "{{expiry}}"] }],
    timing: [{ id: "after", label: "Days after it lapses", unit: "days", default: 0, min: 0, max: 14 }],
    guard: "Once per estimate (automation_claims). Never sent more than four days after the lapse.",
  },
  {
    key: "estimate_declined_reason", name: "Estimate E11 — which was it? (chat)", audience: "customer", channels: ["email"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "email", capExempt: true, sendKind: "estimate_nudge",
    trigger: "A customer declines without giving a reason: four one-tap reasons (Price, Timing, Went with someone else, Not going ahead) on the chat, with the email. Each opens a page with one button, so a link-checking email scanner never picks one.",
    templates: [{ field: "estimateDeclinedReasonSubject", label: "Email subject", kind: "subject", placeholders: [...P.lead, "{{expiry}}"] }, { field: "estimateDeclinedReasonBody", label: "Chat message", kind: "body", placeholders: [...P.lead, "{{expiry}}", "{{reason_links}}"] }],
    timing: [{ id: "after", label: "Days after the decline", unit: "days", default: 0, min: 0, max: 7 }],
    guard: "Once per estimate (automation_claims). Only when no reason was given; a tapped reason is stored once and never overwrites one.",
  },
  {
    key: "estimate_declined_timing", name: "Estimate E12 — ready now? (chat)", audience: "customer", channels: ["email"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "email", capExempt: true, sendKind: "estimate_nudge",
    trigger: "Sixty days after a decline whose reason was timing (\"Postponing\"): if that has changed, here is the quote. On the chat, with the email.",
    templates: [{ field: "estimateDeclinedTimingSubject", label: "Email subject", kind: "subject", placeholders: [...P.lead, "{{expiry}}"] }, { field: "estimateDeclinedTimingBody", label: "Chat message", kind: "body", placeholders: [...P.lead, "{{expiry}}"] }],
    timing: [{ id: "after", label: "Days after the decline", unit: "days", default: 60, min: 30, max: 120 }],
    guard: "Once per estimate (automation_claims). Never sent more than a day late.",
  },
  // ---- Won stage W2–W4 (17 Nov 2026). W1 is customer_accepted_welcome (built). Transactional: no consent flag.
  {
    key: "deposit_due", name: "W2 — deposit due before the start (text + chat)", audience: "customer", channels: ["sms", "email"], kind: "automatic",
    defaultOff: true, defaultChannel: "both", capExempt: true, sendKind: "deposit_reminder",
    trigger: "R6: the deposit is still owing a few days before the job starts — one text and one line on the estimate chat (with the email), from 9 am. Replaces the Deposit reminder ladder: while this is on, that one stands down.",
    templates: [
      { field: "depositDueSms", label: "Text", kind: "sms", placeholders: ["{{first_name}}", "{{address}}", "{{date}}", "{{painter}}", "{{brand}}", "{{deposit_amount}}", "{{pay_link}}"] },
      { field: "depositDueSubject", label: "Email subject", kind: "subject", placeholders: ["{{first_name}}", "{{address}}", "{{date}}", "{{painter}}", "{{brand}}", "{{deposit_amount}}", "{{pay_link}}"] },
      { field: "depositDueBody", label: "Chat message", kind: "body", placeholders: ["{{first_name}}", "{{address}}", "{{date}}", "{{painter}}", "{{brand}}", "{{deposit_amount}}", "{{pay_link}}"] },
    ],
    timing: [{ id: "beforeStart", label: "Days before the start", unit: "days", default: 3, min: 1, max: 14 }],
    guard: "Once per deposit and start date (automation_claims); a moved start is reminded for its new date. Stops once paid.",
  },
  {
    key: "colours_tbc", name: "W3 — colours still to confirm (text)", audience: "customer", channels: ["sms"], kind: "automatic",
    defaultOff: true, defaultChannel: "sms", capExempt: true, sendKind: "job_prestart",
    trigger: "A booked job starts in a few days and the pre-start \"Colour schedule finalised\" box is not ticked: one text asking them to book a colour consult, from 9 am.",
    templates: [{ field: "coloursTbcSms", label: "Text", kind: "sms", placeholders: ["{{first_name}}", "{{address}}", "{{date}}", "{{painter}}", "{{brand}}", "{{link}}"] }],
    timing: [{ id: "beforeStart", label: "Days before the start", unit: "days", default: 5, min: 1, max: 21 }],
    guard: "Once per job and start date (automation_claims).",
  },
  {
    key: "start_reminder", name: "W4 — your job starts soon (text)", audience: "customer", channels: ["sms"], kind: "automatic",
    defaultOff: true, defaultChannel: "sms", capExempt: true, sendKind: "job_prestart",
    trigger: "A booked job starts in two days: one text with the painter's name, the day and the arrival window, from 9 am. The arrival window is in the wording.",
    templates: [{ field: "startReminderSms", label: "Text", kind: "sms", placeholders: ["{{first_name}}", "{{address}}", "{{date}}", "{{painter}}", "{{brand}}"] }],
    timing: [{ id: "beforeStart", label: "Days before the start", unit: "days", default: 2, min: 1, max: 7 }],
    guard: "Once per job and start date (automation_claims); a moved start is reminded for its new date.",
  },
  // ---- After the job R3 / R4 (17 Nov 2026): the anniversaries of the sign-off, on the chat. R1 is review_request above.
  {
    key: "anniversary_12", name: "R3 — a year on (chat)", audience: "customer", channels: ["email"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "email", capExempt: true, sendKind: "aftercare",
    trigger: "Twelve months after a job was signed off (from 9 am): how's it holding up, a touch-up under the warranty, or another room. On the estimate chat, with the email.",
    templates: [
      { field: "anniversary12Subject", label: "Email subject", kind: "subject", placeholders: ["{{first_name}}", "{{address}}", "{{brand}}", "{{link}}"] },
      { field: "anniversary12Body", label: "Chat message", kind: "body", placeholders: ["{{first_name}}", "{{address}}", "{{brand}}", "{{link}}"] },
    ],
    guard: "Once per job (automation_claims).",
  },
  {
    key: "anniversary_24", name: "R4 — two years on, the warranty ends (chat)", audience: "customer", channels: ["email"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "email", capExempt: true, sendKind: "aftercare",
    trigger: "Twenty-four months after a job was signed off (from 9 am): the workmanship warranty's end date, and for a job with exterior work the exterior line below. On the estimate chat, with the email.",
    templates: [
      { field: "anniversary24Subject", label: "Email subject", kind: "subject", placeholders: ["{{first_name}}", "{{address}}", "{{brand}}", "{{link}}", "{{warranty_end}}"] },
      { field: "anniversary24Body", label: "Chat message", kind: "body", placeholders: ["{{first_name}}", "{{address}}", "{{brand}}", "{{link}}", "{{warranty_end}}", "{{exterior_line}}"] },
      { field: "anniversaryExteriorLine", label: "Exterior line (jobs with exterior work)", kind: "body" },
    ],
    guard: "Once per job (automation_claims).",
  },
  {
    key: "cold_nurture", name: "R5 — a fresh range, once a quarter (chat)", audience: "customer", channels: ["email"], kind: "automatic",
    consent: "marketing", defaultOff: true, defaultChannel: "email", sendKind: "nurture",
    trigger: "A customer who declined, let a quote lapse, or left the wizard at their range, 90 days on (up to two years), and has gone ahead with nothing since: at most once a quarter, on a weekday between 10 am and 3 pm, the season's line, a finished job like theirs with its price, and a link to a fresh range. On their last estimate's chat, with the email. With no published, priced showcase job to show, nothing is sent.",
    templates: [
      { field: "coldNurtureSubject", label: "Email subject", kind: "subject", placeholders: ["{{first_name}}", "{{address}}", "{{brand}}"] },
      { field: "coldNurtureBody", label: "Chat message", kind: "body", placeholders: ["{{first_name}}", "{{seasonal_line}}", "{{showcase_suburb}}", "{{showcase_range}}", "{{showcase_link}}", "{{address}}", "{{link}}", "{{brand}}"] },
      { field: "seasonalLineSpring", label: "Season line — spring (Sep–Nov)", kind: "subject" },
      { field: "seasonalLineSummer", label: "Season line — summer (Dec–Feb)", kind: "subject" },
      { field: "seasonalLineAutumn", label: "Season line — autumn (Mar–May)", kind: "subject" },
      { field: "seasonalLineWinter", label: "Season line — winter (Jun–Aug)", kind: "subject" },
    ],
    guard: "Once a quarter per customer (automation_claims, the quarter as the rung). Counts toward the daily cap.",
  },
];

// Tom, 10 Sep: the screen is broken into Customers / Contractors / Staff.
export const AUDIENCE_LABEL: Record<Audience, string> = {
  customer: "Customers",
  painter: "Contractors",
  office: "Staff",
};

export const CHANNEL_LABEL: Record<Channel, string> = {
  email: "Email", sms: "Text", ics: "Calendar invite", pdf: "PDF attached",
};

export function automationByKey(key: string): Automation | undefined {
  return AUTOMATIONS.find((a) => a.key === key);
}

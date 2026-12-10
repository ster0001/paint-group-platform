/**
 * Messaging settings — the email/SMS wording sent with an estimate.
 *
 * Stored in the `settings` table under one key so the Settings page and the
 * send dialog read the same source. Placeholders are rendered with
 * renderTemplate() just before sending, so the saved templates stay generic.
 *
 * This module is imported on both client (dialog, settings UI) and server
 * (delivery) — keep it free of secrets and server-only imports.
 */

import type { AutomationControl, QuietHours } from "@/lib/automations/controls";
import { AUTOMATIONS } from "@/lib/automations/registry";

/** Ruling A‑D: the registry keys that ship switched off. */
const DEFAULT_OFF_KEYS: ReadonlySet<string> = new Set(AUTOMATIONS.filter((a) => a.defaultOff).map((a) => a.key));

export const MESSAGING_KEY = "messaging";

export type MessagingSettings = {
  emailSubject: string;
  emailIntro: string;
  smsEnabled: boolean;
  smsTemplate: string;
  /**
   * The pre-start checklist (Tom, 23 Aug): emailed to the customer N days
   * before the job starts, when the office ticks "Pre-start checklist" on the
   * job's pre-start list. Placeholders: first_name, company_name, start_date,
   * address, estimate_title.
   */
  preStartDaysBefore: number;
  preStartSubject: string;
  preStartBody: string;
  /**
   * Appointment confirmation (Tom, 1 Sep): emailed to the customer the moment
   * their job is booked in (the contractor accepts, or the office assigns
   * directly). Placeholders: first_name, company_name, address, start_date,
   * painter_name, walkthrough_line (a whole sentence — the booked final's
   * date/time, or "we'll confirm it with you" when not yet organised).
   */
  apptConfirmSubject: string;
  apptConfirmBody: string;

  // ---- Automations (Tom, 3 Sep 2026) ---------------------------------------
  // Every automatic message the platform sends is listed in
  // lib/automations/registry.ts. The office can switch any automatic one off
  // here (`disabled` holds the registry keys) and edit the wording below.
  // Manual sends (an estimate, an invoice, a customer update) keep their
  // per-send choices; they are listed for completeness, not gated.

  /** Registry keys switched OFF. Absent key = on (the shipped default). */
  disabled: string[];
  /**
   * Ruling A‑D (11 Nov 2026): registry keys marked `defaultOff` that the
   * office has switched ON. A default-off key is off until it is listed here,
   * so a new automation never sends because it shipped.
   */
  enabled?: string[];

  // ---- Session 1 controls (Tom's brief, 16 Sep 2026) ------------------------
  /** Per automation: channel (Text/Email/Both), mode (auto / office approves first), timing numbers. Absent = registry default. */
  controls: Record<string, AutomationControl>;
  /** D1: when automatic customer and painter messages may go out (Melbourne). Held otherwise, released at the next opening. */
  quietHours: QuietHours;
  /** D2: automatic job messages per customer per day; the registry marks the exempt ones. */
  dailyCap: number;

  /** Staff alerts — wording (was fixed in code before Session 1). Placeholders per event, see the registry. */
  officeJobAcceptedSubject: string;
  officeJobAcceptedBody: string;
  officeJobDeclinedSubject: string;
  officeJobDeclinedBody: string;
  /** Tom, 20 Sep: a customer writes on their estimate's chat. */
  officeEstimateChatSubject: string;
  officeEstimateChatBody: string;
  /** Tom, 1 Oct: a customer declines their estimate / a sent estimate lapses. */
  officeEstimateDeclinedSubject: string;
  officeEstimateDeclinedBody: string;
  officeEstimateExpiredSubject: string;
  officeEstimateExpiredBody: string;
  officeInvoicePaidSubject: string;
  officeInvoicePaidBody: string;
  officeVariationRaisedSubject: string;
  officeVariationRaisedBody: string;
  /** Tom, 7 Oct 2026: PC Command alerts. */
  officeVariationDeclinedSubject: string;
  officeVariationDeclinedBody: string;
  /** Tom, 12 Oct 2026: the customer approved a change (the signing link). */
  officeVariationApprovedSubject: string;
  officeVariationApprovedBody: string;
  /** Office (Tom, 9 Oct 2026): a painter wrote in a project's Messages box — optional, per Staff logins. */
  officePainterMessageSubject: string;
  officePainterMessageBody: string;
  officeUpdateDraftedSubject: string;
  officeUpdateDraftedBody: string;
  officeUpdateDueSubject: string;
  officeUpdateDueBody: string;
  officeContractorInvoiceSubject: string;
  officeContractorInvoiceBody: string;
  /** Painter status Step 7 (message 9, owner). */
  officeBonusReviewSubject: string;
  officeBonusReviewBody: string;
  officePainterRedSubject: string;
  officePainterRedBody: string;
  /** The tenant access text a trade customer sends from the portal (manual; wording editable). */
  tenantLinkSms: string;

  // ---- Session 3 (16 Sep 2026): money and sign-off ---------------------------
  welcomeSubject: string;
  welcomeBody: string;
  welcomeSms: string;
  invoiceReminder1Subject: string;
  invoiceReminder1Body: string;
  invoiceReminder2Subject: string;
  invoiceReminder2Body: string;
  invoiceReminder3Subject: string;
  invoiceReminder3Body: string;
  invoiceReminder4Subject: string;
  invoiceReminder4Body: string;
  invoiceReminderSms: string;
  depositReminderSms: string;
  signoffReminderSubject: string;
  signoffReminderBody: string;
  signoffReminderSms: string;
  variationReminderSms: string;
  contractorInvoicePromptSms: string;
  officeSignoffOverdueSubject: string;
  officeSignoffOverdueBody: string;

  /** Painter: "you have a job offer" (send / reassign / re-offer). */
  offerSms: string;
  offerEmailSubject: string;
  offerEmailIntro: string;
  /** Painter (Session 4): the offer is still waiting — 12 h and 20 h after it went out. */
  offerReminderSms: string;
  /** Painter (Tom, 25 Sep 2026): update your work order — day 1, mid-job and last-day texts. */
  contractorJobUpdateSms: string;
  /** Employee (employed-painters S2): a job is assigned — open it and tap Accept. */
  assignmentSms: string;
  assignmentEmailSubject: string;
  assignmentEmailIntro: string;
  /** Employee: their dates on a job changed — accept again. */
  assignmentDatesChangedSms: string;
  /** Employee: taken off a job. */
  assignmentReleasedSms: string;
  /** Employee (S7): they are now the lead painter on a job. */
  leadChangedSms: string;
  /** Employee (S7): the customer approved a change on their job — hours added, no price. */
  employeeVariationApprovedSms: string;
  /** Painter (S7): an expense claim was approved or rejected. */
  expenseDecidedSms: string;
  /** Painter (11 Dec 2026): the office declined or cancelled their invoice, with the reason. */
  contractorInvoiceReturnedSms: string;
  /** Employee (S7): leave / RDO approved or declined. */
  leaveDecidedSms: string;
  /** Painter: an approved addition is waiting for their acceptance. */
  variationReleasedSms: string;
  variationReleasedEmailSubject: string;
  variationReleasedEmailIntro: string;
  /** Painter: a change from the revision working scope the customer signed is on their job — told, not asked (Tom, 24 Sep 2026). */
  variationAddedSms: string;
  variationAddedEmailSubject: string;
  variationAddedEmailIntro: string;
  /** Painter (Tom, 9 Oct 2026): the office wrote in the project's Messages box — one text/email per burst. */
  painterMessageSms: string;
  painterMessageEmailSubject: string;
  painterMessageEmailIntro: string;
  /** Painter: a failed quality check, areas to put right. */
  qaFailSms: string;
  /** Movements (Session 5, draft-first): the order step tells the painter; the run plan; the arrived check; the per-delivery client notice. */
  movementPickupReadySms: string;
  movementDeliveryBookedSms: string;
  movementDeliveryClientNoticeSms: string;
  movementRunPlanSms: string;
  movementArrivedCheckSms: string;
  /** Tom, 22 Oct 2026: the calendar invitation emailed to the worker when a stop goes onto their day. */
  movementInviteSubject: string;
  movementInviteBody: string;
  /** Tom, 22 Oct 2026: the text that goes with the invitation — what to do, where, when. */
  movementBookedSms: string;
  /** P6 — Customer: the estimator visit, confirmed with a calendar invite; and the text the evening before. */
  visitConfirmSubject: string;
  visitConfirmBody: string;
  visitReminderSms: string;
  /** Lead L11 (17 Nov 2026): the text two hours before the visit. Ships off. */
  visitReminder2hSms: string;
  /** Lead L12 (17 Nov 2026): the text after a no-show, with the rebook link. Ships off. */
  visitNoShowSms: string;
  /** Visit booking addendum A (S3): the 6-digit code, and the "booked" text. */
  visitCodeSms: string;
  visitBookedSms: string;
  /** Visit booking S4: requests, the staff-offered time, and the customer's own message copy. */
  requestReceivedSubject: string;
  requestReceivedBody: string;
  callRequestReceivedSubject: string;
  callRequestReceivedBody: string;
  timeOfferedSms: string;
  timeOfferedSubject: string;
  timeOfferedBody: string;
  customerMessageSubject: string;
  customerMessageBody: string;
  /** S5: the visit was cancelled — the guest declined, or the estimator deleted it in Google. */
  visitCancelledSms: string;
  /** Customer + painter: the final walkthrough calendar invite. */
  walkthroughInviteSubject: string;
  walkthroughInviteCustomerBody: string;
  walkthroughInvitePainterBody: string;
  /** Customer: the signed completion report. */
  signedReportSubject: string;
  signedReportBody: string;
  /** Customer: a staff reply on the estimate chat. */
  chatReplySubject: string;
  chatReplySms: string;
  /** Customer: a payment receipt. */
  receiptSubject: string;
  receiptBody: string;
  /**
   * Payments merge Step 4 (brief §4.4, ⚑P8): the four payment messages staff
   * send from Payments → Message. They pre-fill the customer's chat; a person
   * edits and presses Send — nothing sends by itself. English tone, not
   * Australian (Tom, 12 Oct). Seeded from the brief's Appendix A.
   */
  paymentMsgDeposit: string;
  paymentMsgReminder: string;
  paymentMsgOverdue: string;
  paymentMsgReceived: string;
  /** Painter: remittance advice when their invoice is paid. */
  remittanceSubject: string;
  remittanceBody: string;
  /** Customer: the wizard saved their estimate (sign-in link). */
  wizardSavedSubject: string;
  wizardSavedBody: string;
  /** Customer: they dropped out of the wizard — pick up where they left off (Tom, 7 Sep). */
  wizardResumeSubject: string;
  wizardResumeBody: string;
  /** Lead sequence (automations brief L1–L3, Nov 2026): the range reminder text and the two chat messages. Ship off. */
  leadRangeReminderSms: string;
  leadRangeNudgeSubject: string;
  leadRangeNudgeBody: string;
  leadRangeHumanSubject: string;
  leadRangeHumanBody: string;
  /** Lead sequence L5–L7 (17 Nov 2026): the tighten-resume text, the measuring-help chat, the closer-range text. Ship off. */
  leadTightenResumeSms: string;
  leadTightenHelpSubject: string;
  leadTightenHelpBody: string;
  leadTightenedCloseSms: string;
  /** Lead L10 (17 Nov 2026): the customer's "we're on it" chat a working day after a visit request nobody has answered. Ships off. */
  leadVisitAckSubject: string;
  leadVisitAckBody: string;
  /** Lead L9 / L10 / L13 staff alerts (R4, 17 Nov 2026): a help request, a visit request, a call request. */
  officeLeadHelpSubject: string;
  officeLeadHelpBody: string;
  officeVisitRequestSubject: string;
  officeVisitRequestBody: string;
  officeCallRequestSubject: string;
  officeCallRequestBody: string;
  /** Tom, 6 Dec 2026: a customer gave their details in the wizard and was shown a range — email AND text, at any hour. */
  officeLeadDetailsSubject: string;
  officeLeadDetailsBody: string;
  /** Tom, 6 Dec 2026: the line put on the chat the moment the range shows, in the estimator's name. Blank = the default. */
  leadRangeWelcomeChat: string;
  /** Tom, 6 Dec 2026: the stored reply to a customer who writes on the chat while the office is closed. */
  estimateChatOfflineReply: string;
  /** E1 (17 Nov 2026): a visit done and no estimate sent after two days. */
  officeEstimateOverdueSubject: string;
  officeEstimateOverdueBody: string;
  /** Estimate sequence E2–E7 (17 Nov 2026): the unopened text, the unopened chat, and three viewed-no-reply chats. Ship off. */
  estimateUnopenedSms: string;
  estimateUnopenedAgainSubject: string;
  estimateUnopenedAgainBody: string;
  estimateViewedAnyQSubject: string;
  estimateViewedAnyQBody: string;
  estimateViewedWorthSubject: string;
  estimateViewedWorthBody: string;
  estimateViewedHeldSubject: string;
  estimateViewedHeldBody: string;
  /** E9–E12 (17 Nov 2026): the expiry warning (text + chat), the lapsed chat, the decline-reason chips, the timing follow-up. Ship off. */
  estimateExpirySms: string;
  estimateExpirySubject: string;
  estimateExpiryBody: string;
  estimateExpiredSubject: string;
  estimateExpiredBody: string;
  estimateDeclinedReasonSubject: string;
  estimateDeclinedReasonBody: string;
  estimateDeclinedTimingSubject: string;
  estimateDeclinedTimingBody: string;
  /** Won stage W2–W4 (17 Nov 2026): the deposit-due text + chat (R6), colours to confirm, the start reminder. Ship off. */
  depositDueSms: string;
  depositDueSubject: string;
  depositDueBody: string;
  coloursTbcSms: string;
  startReminderSms: string;
  /** After the job R1, R3, R4 (17 Nov 2026). The review links are per brand; R1 sends nothing for a brand with none. Ship off. */
  /** L4 (17 Nov 2026): the last lead note — a finished job like theirs. R5: the quarterly cold-nurture chat and its four seasonal lines. Ship off. */
  leadRangeLastSubject: string;
  leadRangeLastBody: string;
  coldNurtureSubject: string;
  coldNurtureBody: string;
  seasonalLineSpring: string;
  seasonalLineSummer: string;
  seasonalLineAutumn: string;
  seasonalLineWinter: string;
  googleReviewLink: string;
  googleReviewLinkPaintHome: string;
  reviewRequestSms: string;
  anniversary12Subject: string;
  anniversary12Body: string;
  anniversary24Subject: string;
  anniversary24Body: string;
  anniversaryExteriorLine: string;
  /** Office: an estimate was accepted (Tom, 4 Sep). */
  officeEmail: string;
  acceptedOfficeSubject: string;
  acceptedOfficeBody: string;
  /** Painter (standards Step 2, message 1): the one-time invite to read and confirm the finish standards. */
  standardsInviteSms: string;
  standardsInviteEmailSubject: string;
  standardsInviteEmailIntro: string;
  /** Painter (message 2): reminder while unsigned — days 2, 4 and 6 after the invite, or the PC's button. */
  standardsReminderSms: string;
  /** Painter (message 3): the PDF copy, emailed on confirming. */
  standardsConfirmedEmailSubject: string;
  standardsConfirmedEmailIntro: string;
  /** Painter (message 4): a material new version needs a fresh confirmation. */
  standardsNewVersionSms: string;
  standardsNewVersionEmailSubject: string;
  standardsNewVersionEmailIntro: string;
  /** Painter (call backs Step 3, message 7): a return visit is booked. */
  callbackBookedSms: string;
  /** Painter (Step 4, message 5): the second and third texts for an unanswered reminder moment. */
  contractorJobUpdateSms2: string;
  contractorJobUpdateSms3: string;
  /** Painter (Step 6, message 5): the third text when the painter is Green. */
  contractorJobUpdateSms3Green: string;
  /** Painter (induction Step 2, ⚑4): the ONE real text of the induction, sent by the facilitator's button. */
  contractorDemoPromptSms: string;
  /** Worker logins (induction Step 3a): the login link by text, and a job shared. */
  workerInviteSms: string;
  workerJobSharedSms: string;
  /** Painter (induction Step 3b, ruling I5): the certificate reminder after I will add this later. */
  certificateReminderSms: string;
  /** Painter (induction Step 5, 16f): the last module is ticked — the PDF of what they ticked, in their language. */
  inductionCompleteEmailSubject: string;
  inductionCompleteEmailIntro: string;
  /** Painter (16g): the office invites an existing painter to the 60-minute refresher; the grace period starts. */
  inductionInviteSms: string;
  inductionInviteEmailSubject: string;
  inductionInviteEmailIntro: string;
  /** Worker (16h): the worker induction is complete — they can now be put on a job. */
  workerInductionCompleteSms: string;
  /** Painter (agreement brief §3): they signed the subcontractor agreement — the PDF copy, to them and to the office. */
  agreementSignedEmailSubject: string;
  agreementSignedEmailIntro: string;
  officeAgreementSignedSubject: string;
  officeAgreementSignedBody: string;
  /** Painter (agreement brief §7): the office asks them to sign in the portal; the grace window starts. */
  agreementRequestSms: string;
  agreementRequestEmailSubject: string;
  agreementRequestEmailIntro: string;
  /** Painter (Step 6, message 6): the colour changed. */
  statusGreenSms: string;
  statusGreenLeadSms: string;
  statusDroppedSms: string;
  bonusApprovedSms: string;
  bonusApprovedEmployeeSms: string;
  /** Painter (Tom, 8 Oct): the morning heads-up on a day with a 3:30 pm update moment. */
  contractorJobUpdateMorningSms: string;
  contractorJobUpdateMorningEmailSubject: string;
  contractorJobUpdateMorningEmailIntro: string;
  /** Customer (Tom, 8 Oct): mark the touch-ups with tape before the final walkthrough — first and second text. */
  defectTapeSms: string;
  defectTapeSms2: string;
  defectTapeEmailSubject: string;
  defectTapeEmailIntro: string;

  // ---- Customer updates queue (work order UX Step 2, 24 Oct 2026) ----------
  // Every automatic customer message about a job in progress lands on
  // /pc/updates for the coordinator to send, edit or drop. Wording lives here.
  /** The sender the customer reads ("Felipe, Paint Group"). Empty = the company profile's coordinator. */
  customerUpdatesSender: string;
  /** Trigger A, one surface prepped everywhere. {{first_name}}, {{group}} ("walls"). */
  customerMilestonePrepped: string;
  /** Trigger A, two surfaces prepped in one bundle. {{group_a}}, {{group_b}}. */
  customerMilestoneTwoPrepped: string;
  /** Trigger A, painted right through. {{group}}, {{place}} (house / place), {{next_sentence}}. */
  customerMilestonePainted: string;
  /** The sentence after a painted milestone when another surface is still open. {{next_group}}. */
  customerMilestoneNext: string;
  /** "right through the {{place}}" — residential, and the commercial variant (⚑3). */
  customerMilestonePlaceHome: string;
  customerMilestonePlaceCommercial: string;
  /** Trigger D, the end-of-day summary rolled up by surface. {{first_name}}, {{progress}}, {{tomorrow}}, {{photos}}. */
  customerEndOfDayBody: string;
  /** Trigger B (Step 3): the 40% check-in, timeline only. {{first_name}}. */
  customerCheckinBody: string;
  /** Trigger C (Step 3): the defect-day message — text, email and timeline; it replaced the defect-tape text (M1, 24 Oct 2026). {{first_name}}. */
  customerDefectDayBody: string;
  /** HH:MM Melbourne: when the check-in and the defect-day note are drafted. */
  customerCheckinTime: string;
  customerDefectDayTime: string;
  /** Painter (Tom, 19 Oct): two business days before the walkthrough — the date, and move it in the app if ahead or behind. */
  contractorFinishReminderSms: string;
  contractorFinishReminderEmailSubject: string;
  contractorFinishReminderEmailIntro: string;
};

export const DEFAULT_MESSAGING: MessagingSettings = {
  emailSubject: "Your painting estimate from {{company_name}}",
  emailIntro:
    "Hi {{first_name}},\n\n" +
    "Thanks for the opportunity to quote on your painting project. Your estimate is ready — " +
    "click the button below to view it.\n\n" +
    "If anything needs adjusting, just reply to this email or give us a call and we'll update it for you.",
  smsEnabled: false,
  smsTemplate:
    "Hi {{first_name}}, your painting estimate from {{company_name}} is ready. View it here: {{link}}",
  preStartDaysBefore: 2,
  preStartSubject: "Your painting starts {{start_date}} — a quick checklist",
  preStartBody:
    "Hi {{first_name}},\n\n" +
    "We're looking forward to starting at {{address}} on {{start_date}}. A few things that make the first day go smoothly:\n\n" +
    "• Clear a metre or so in front of the walls being painted — furniture pulled forward is fine.\n" +
    "• Take down pictures, mirrors, curtains and blinds where we're working.\n" +
    "• Small items off shelves, benches and windowsills.\n" +
    "• Let us know about pets, parking and access on the day.\n" +
    "• Colours are confirmed on your job sheet — tell us straight away if anything has changed.\n\n" +
    "Any questions, just reply to this email or give us a call.",
  apptConfirmSubject: "Your painting is booked in — starting {{start_date}}",
  apptConfirmBody:
    "Hello {{first_name}},\n\n" +
    "Good news — your painting at {{address}} is booked in, starting {{start_date}}.\n\n" +
    "Your painter will be {{painter_name}}. We start between 07:30 and 08:00 each morning.\n\n" +
    "{{walkthrough_line}}\n\n" +
    "Being there for the final walkthrough really matters: it's when we walk the finished job together, so you can confirm you're happy with the result — or point out anything that needs another touch before we sign off.\n\n" +
    "You'll also receive regular progress updates in your dashboard as the job moves along, photos included.\n\n" +
    "Any questions before we start, just reply to this email or give us a call.",

  disabled: [],
  enabled: [],

  controls: {},
  quietHours: { weekday: [8, 19], saturday: [9, 17], sunday: null },
  dailyCap: 3,

  officeJobAcceptedSubject: "Job accepted — {{painter}} · {{job}}",
  officeJobAcceptedBody: "{{painter}} has accepted {{wo_ref}} ({{job}}) starting {{start_date}}.{{proposed_line}}{{note_line}}",
  officeJobDeclinedSubject: "Job declined — {{painter}} · {{job}}",
  officeJobDeclinedBody: "{{painter}} has declined {{wo_ref}} ({{job}}) for {{start_date}}.{{reason_line}}\n\nThe job is back with the office to re-offer.",
  officeEstimateChatSubject: "Chat from {{customer}} — {{job}}{{hours_tag}}",
  officeEstimateChatBody: "{{customer}} wrote on the chat for {{job}}:\n\n“{{message}}”\n\nReply from the chat pop-up on any staff page, or open the estimate.{{hours_line}}",
  officeEstimateDeclinedSubject: "Estimate declined — {{customer}} · {{job}}",
  officeEstimateDeclinedBody: "{{customer}} has declined the estimate for {{job}} ({{total}}).{{reason_line}}\n\nOpen the estimate to follow up or close it off.",
  officeEstimateExpiredSubject: "Estimate expired — {{customer}} · {{job}}",
  officeEstimateExpiredBody: "The estimate for {{job}} ({{total}}) sent to {{customer}} passed its valid-until date ({{valid_until}}) without an answer.\n\nIt is on the CRM follow-up list — open it to extend, re-send or close it.",
  officeInvoicePaidSubject: "Invoice paid — {{amount}} · {{job}}",
  officeInvoicePaidBody: "{{who}} has paid {{amount}} on invoice {{invoice_number}} for {{job}} ({{method}}).",
  officeVariationRaisedSubject: "Variation raised — {{job}}",
  officeVariationRaisedBody: "{{painter}} has raised a variation on {{wo_ref}} ({{job}}): {{category}}{{hours_line}}.\n\n“{{comment}}”\n\nIt is waiting to be priced.",
  officeVariationApprovedSubject: "Customer approved a change — {{job}}",
  officeVariationApprovedBody: "{{who}} has signed and approved {{amount}} inc GST of changes on {{wo_ref}} ({{job}}):\n\n{{comment}}",
  officeVariationDeclinedSubject: "Painter declined an approved change — {{job}}",
  officeVariationDeclinedBody: "{{painter}} has declined the change the client approved on {{wo_ref}} ({{job}}){{hours_line}}.\n\nThey wrote: “{{comment}}”\n\nIt is back with you in PC Command — revise it with the client, or set the painter's amount.",
  officePainterMessageSubject: "{{painter}} replied on {{wo_ref}} — {{job}}",
  officePainterMessageBody: "{{painter}} wrote about {{wo_ref}} ({{job}}):\n\n“{{message}}”\n\nRead it and reply in PC Command.",
  officeUpdateDraftedSubject: "Customer update ready to send — {{job}}",
  officeUpdateDraftedBody: "{{painter}} has updated their work order on {{wo_ref}} ({{job}}). A customer update has been drafted from it — read it, change anything, and send it.",
  officeUpdateDueSubject: "Customer update due — {{job}}",
  officeUpdateDueBody: "The customer on {{wo_ref}} ({{job}}) is due an update{{hours_line}}. Nothing is drafted — write them a line on progress from the job page.",
  officeContractorInvoiceSubject: "Contractor invoice in — {{painter}} · {{amount}}",
  officeContractorInvoiceBody: "{{painter}} has submitted invoice {{invoice_number}} for {{amount}} on {{wo_ref}} ({{job}}). It is waiting for approval in Payments.",
  // THE TENANT TEXT IS THE ONE MESSAGE THAT GOES TO SOMEONE WHO NEVER ASKED US
  // FOR ANYTHING (Tom, 18 Sep 2026). A tenant gets an unexpected text from a
  // painting company asking them to photograph their home, so it says who we
  // are, who asked, and — the line that stops the phone call to the agent —
  // that it has nothing to do with their bond or their lease. This default WAS
  // a terser line, which silently replaced the careful wording the moment this
  // field was added (it is used whenever it is non-blank, and it is never
  // blank). `tenantMessage()` in lib/portal/tenant-link.ts renders THIS string,
  // so the words live in exactly one place. Under 320 characters = two segments.
  tenantLinkSms:
    "Hi — this is {{company_name}}, painters. {{who_asked}} to quote some painting at {{address}}. "
    + "Could you take a few photos on your phone so we can plan it without a visit? "
    + "It's nothing to do with your bond or your lease. "
    + "Photos go here: {{link}}",

  welcomeSubject: "Thank you for choosing {{company_name}} — what happens next",
  welcomeBody:
    "Hello {{first_name}},\n\n" +
    "Thank you for choosing {{company_name}} for {{address}}. Here's what happens next: we'll confirm your painter and start date, then keep you updated at every step.\n\n" +
    "Everything — updates, invoices, colours and messages — lives in your account.{{deposit_line}}\n\n" +
    "Any questions, just reply to this email or give us a call.",
  welcomeSms: "Hello {{first_name}}, thank you for choosing {{company_name}}. We'll confirm your painter and start date and keep you posted. Your account: {{link}}",
  invoiceReminder1Subject: "A quick reminder — invoice {{invoice_number}}",
  invoiceReminder1Body:
    "Hello {{first_name}},\n\n" +
    "A quick reminder that invoice {{invoice_number}} for {{amount}} was due on {{due_date}}. You can pay here: {{link}}\n\n" +
    "If you've already paid, thank you, and please ignore this.",
  invoiceReminder2Subject: "Invoice {{invoice_number}} — still outstanding",
  invoiceReminder2Body:
    "Hello {{first_name}},\n\n" +
    "Invoice {{invoice_number}} for {{amount}} was due on {{due_date}} and we haven't seen the payment come through yet. The invoice, the pay-by-card link and our bank details are here: {{link}}\n\n" +
    "If something isn't right with the invoice, reply to this email or give us a call and we'll sort it out.",
  invoiceReminder3Subject: "Invoice {{invoice_number}} is {{days_overdue}} days overdue",
  invoiceReminder3Body:
    "Hello {{first_name}},\n\n" +
    "Invoice {{invoice_number}} for {{amount}} is now {{days_overdue}} days overdue. Please arrange payment here: {{link}}\n\n" +
    "If there's a reason it can't be paid yet, let us know a date we can expect it and we'll note it on your account.",
  invoiceReminder4Subject: "Invoice {{invoice_number}} — please call us",
  invoiceReminder4Body:
    "Hello {{first_name}},\n\n" +
    "Invoice {{invoice_number}} for {{amount}} is {{days_overdue}} days overdue and we haven't heard from you. Please pay here: {{link}} — or call us today so we can agree a way forward.",
  invoiceReminderSms: "{{company_name}}: invoice {{invoice_number}} for {{amount}} is {{days_overdue}} days overdue. Pay or see the details here: {{link}}",
  depositReminderSms: "{{company_name}}: a reminder that your deposit of {{amount}} holds your start date of {{start_date}}. Pay here: {{link}}",
  signoffReminderSubject: "Your painting at {{address}} — please review and sign off",
  signoffReminderBody:
    "Hello {{first_name}},\n\n" +
    "{{reminder}}\n\n" +
    "Review the finished work and sign off here: {{link}}\n\n" +
    "Any questions, just reply to this email.",
  signoffReminderSms: "{{company_name}}: your painting at {{address}} is complete. When you have a moment, please review and sign off here: {{link}}",
  variationReminderSms: "{{company_name}}: a change to your painting job is waiting for your approval. Review it here: {{link}}",
  contractorInvoicePromptSms: "{{company_name}}: {{wo_ref}} is signed off — please send your invoice from your Money tab so we can pay you: {{link}}",
  officeSignoffOverdueSubject: "Sign-off overdue — {{job}}",
  officeSignoffOverdueBody: "The walkthrough on {{wo_ref}} ({{job}}) was done and the completion pack sent {{hours_since}} hours ago, but {{customer_name}} has not signed off. Worth a call.",

  offerSms:
    "{{company_name}}: you have a job offer ({{wo_ref}}) — it holds for 24 hours. Open your portal to see it and answer: {{link}}",
  offerEmailSubject: "You have a job offer — {{wo_ref}}",
  offerEmailIntro:
    "Hi {{first_name}},\n\n" +
    "{{company_name}} has offered you a job ({{wo_ref}}). The offer holds for 24 hours — " +
    "sign in to your portal to see the dates, the price and the job sheet, and give your answer.",
  offerReminderSms: "Job offer at {{suburb}} ({{start_date}}) is still waiting and expires at {{expiry_time}}. Accept or decline: {{link}}",
  contractorJobUpdateSms: "{{company_name}}: {{wo_ref}} at {{suburb}}, {{day_label}} — please update your work order: tick what's done and add today's photos. Tap By surface to update the whole job in one go. {{link}}",
  assignmentSms:
    "{{company_name}}: you're on {{wo_ref}} from {{start_date}} ({{address}}). Open your work order and tap Accept: {{link}}",
  assignmentEmailSubject: "You're on a job — {{wo_ref}}, from {{start_date}}",
  assignmentEmailIntro:
    "Hi {{first_name}},\n\n" +
    "{{company_name}} has put you on {{wo_ref}} at {{address}}, {{dates}}. " +
    "Open your work order to see the job sheet, and tap Accept so the office knows you've seen it.",
  assignmentDatesChangedSms:
    "{{company_name}}: your dates on {{wo_ref}} have changed to {{dates}}. Open the job and tap Accept again: {{link}}",
  assignmentReleasedSms:
    "{{company_name}}: you're no longer needed on {{wo_ref}} ({{address}}). Nothing to do — your calendar is updated.",
  leadChangedSms:
    "{{company_name}}: you're now the lead painter on {{wo_ref}} ({{address}}) — the customer's updates and walkthrough go through you: {{link}}",
  employeeVariationApprovedSms:
    "{{company_name}}: the customer approved a change on {{wo_ref}}{{hours_line}}. It's on your job page: {{link}}",
  expenseDecidedSms:
    "{{company_name}}: your expense claim of {{amount}} on {{wo_ref}} was {{decision}}.{{reason_line}}",
  contractorInvoiceReturnedSms:
    "{{company_name}}: invoice {{invoice_number}} on {{wo_ref}} was {{decision}}.{{reason_line}} Fix it and send it again from your Money tab: {{link}}",
  leaveDecidedSms:
    "{{company_name}}: your {{kind_word}} request for {{dates}} was {{decision}}.{{reason_line}}",
  variationReleasedSms:
    "{{company_name}}: a variation on {{wo_ref}} is approved and waiting on you — {{action}} it in your dashboard: {{link}}",
  variationReleasedEmailSubject: "A variation on {{wo_ref}} is waiting on you",
  variationReleasedEmailIntro:
    "Hi {{first_name}},\n\n" +
    "The customer has approved a variation on {{wo_ref}} and it's waiting on you to {{action}} it. " +
    "Open the job in your portal to see the hours and the amount, and give your answer.",
  painterMessageSms:
    "New message from {{company_name}} about {{wo_ref}}, {{suburb}}. Read it and reply (photos too): {{link}}",
  painterMessageEmailSubject: "New message from {{company_name}} about {{wo_ref}}, {{suburb}}",
  painterMessageEmailIntro:
    "Hi {{first_name}},\n\n" +
    "The office has sent you a message about {{wo_ref}} ({{suburb}}):\n\n" +
    "“{{message}}”\n\n" +
    "Open the job to read it and reply — you can send photos back from your phone.",
  variationAddedSms:
    "{{company_name}}: the customer approved a change to {{wo_ref}}. It's on your job sheet and tick list{{pay_line}}: {{link}}",
  variationAddedEmailSubject: "The customer approved a change to {{wo_ref}}",
  variationAddedEmailIntro:
    "Hi {{first_name}},\n\n" +
    "The customer has approved a change to {{wo_ref}}. It's on your job sheet and your tick list{{pay_line}}. " +
    "Open the job in your portal to see it.",
  qaFailSms:
    "{{company_name}}: the quality check on {{wo_ref}} found areas that need rectifying. The details and photos are on the job in your portal: {{link}}",
  movementPickupReadySms:
    "{{company_name}}: {{what}} for {{wo_ref}} is ready at {{shop}}, {{shop_address}}, from {{from_time}} {{day}}. Order {{order_ref}} under Paint Group. Tap Picked up on the job once you have it: {{link}}",
  movementDeliveryBookedSms:
    "{{company_name}}: {{what}} for {{wo_ref}} is being delivered to site {{day}} {{when}} (order {{order_ref}}). It's on your job sheet: {{link}}",
  movementDeliveryClientNoticeSms:
    "{{company_name}}: {{what}} for your job at {{address}} is being delivered {{day}} {{when}}. Nothing for you to do — the painter takes it in.",
  movementRunPlanSms:
    "{{company_name}}: your run for {{day}} — {{stops}} stops, about {{km}} km. The list, with Navigate and Call on each stop: {{link}}",
  movementArrivedCheckSms:
    "{{company_name}}: did {{what}} for {{wo_ref}} arrive on site today? If not, reply NO and the office will chase the shop. {{link}}",
  movementBookedSms:
    "{{company_name}}: {{ask}} — {{day}} at {{when}}, {{where}}. {{order_line}}Details, with Navigate and Call: {{link}}",
  movementInviteSubject: "{{ask}} — {{day}} {{when}} ({{wo_ref}})",
  movementInviteBody:
    "Hi {{first_name}},\n\n" +
    "{{ask}} — {{day}} at {{when}}, {{where}} ({{wo_ref}}).\n\n" +
    "The attached invite puts it in your calendar. Order reference: {{order_ref}}. {{note}}\n\n" +
    "The details, with Navigate and Call: {{link}}",
  visitConfirmSubject: "Your visit is booked — {{visit_when}}",
  visitConfirmBody:
    "Hello {{first_name}},\n\n" +
    "{{estimator_name}} from {{company_name}} will be at {{address}} on {{visit_when}} to look at the job with you.\n\n" +
    "{{invite_line}} It usually takes about an hour: we walk through what's being painted, check the surfaces, and confirm your price.\n\n" +
    "If that time no longer suits, reply to this email or call us and we'll move it.",
  visitReminderSms:
    "{{company_name}}: a reminder that {{estimator_name}} is visiting {{address}} tomorrow, {{visit_when}}. Reply or call us if anything's changed.",
  // Appendix A's L11 −2 h line, signed with the company (a text with no sender reads as spam).
  visitReminder2hSms: "Hi {{first_name}}, {{estimator_name}} will be with you between {{window}} today. — {{company_name}}",
  visitNoShowSms: "Hi {{first_name}}, we missed each other at {{address}} today. Rebook here: {{link}} — {{estimator_name}}, {{company_name}}",
  visitCodeSms: "{{code}} is your {{company_name}} code to book your site visit. It expires in 10 minutes.",
  visitBookedSms: "{{company_name}}: your site visit is booked for {{visit_when}} at {{address}}. A calendar invitation from {{company_email}} is on its way by email — please accept it. We will text a reminder the evening before. To cancel, decline the invitation or call us.",
  requestReceivedSubject: "We have your request — {{company_name}}",
  requestReceivedBody: "Hi {{first_name}},\n\nThank you, we have your request for a site visit at {{address}}. We will be in touch within one working day to arrange a time.\n\n{{company_name}}",
  callRequestReceivedSubject: "We will call you — {{company_name}}",
  callRequestReceivedBody: "Hi {{first_name}},\n\nThank you. We will call you on {{mobile}} within one working day to finalise your booking.\n\n{{company_name}}",
  timeOfferedSms: "{{company_name}}: we have booked your site visit for {{visit_when}} at {{address}}. A calendar invitation is on its way by email. We will text a reminder the evening before. To change it, reply or call us.",
  timeOfferedSubject: "Your site visit — {{visit_when}}",
  timeOfferedBody: "Hi {{first_name}},\n\nFollowing your request, we have booked your site visit for {{visit_when}} at {{address}}. {{estimator_name}} will be there. A calendar invitation is attached.\n\nIf that time does not suit, reply to this email or call us and we will find another.\n\n{{company_name}}",
  customerMessageSubject: "Message from {{customer}} — {{job}}",
  customerMessageBody: "{{customer}} wrote:\n\n“{{message}}”\n\nReply from the chat in the platform, or to this email. The customer has this copy too and we will reply within one working day.",
  visitCancelledSms: "{{company_name}}: your site visit on {{visit_when}} is cancelled. If you would like another time, book again from your estimate or call us.",
  walkthroughInviteSubject: "Final walk through — ({{customer_name}} x {{painter_name}})",
  walkthroughInviteCustomerBody:
    "Hello {{first_name}},\n\n" +
    "Your final walkthrough with {{painter_first_name}} is booked for {{walkthrough_when}} at {{address}}.\n\n" +
    "The attached invite drops it straight into your calendar — if the date ever moves, the entry updates itself.\n\n" +
    "Being there matters: it's when we walk the finished job together so you can confirm you're happy, or point out anything that needs another touch before sign-off.",
  walkthroughInvitePainterBody:
    "Final walkthrough with {{customer_name}} booked for {{walkthrough_when}} at {{address}}. The attached invite goes in your calendar and follows any date change.",
  signedReportSubject: "Your completion report — {{job_title}}",
  signedReportBody:
    "Hi {{first_name}},\n\n" +
    "Thanks — the work at {{job_title}} has been signed off{{signed_by}}.\n\n" +
    "Your completion report and warranty details are yours to keep — open them any time from the button below. They also live under Documents in your account.\n\n" +
    "Anything you notice later is covered by your two-year warranty — just reply to this email.",
  chatReplySubject: "New message about your estimate",
  chatReplySms: "{{company_name}}: you have a new message about your estimate. Open the chat: {{link}}",
  receiptSubject: "Receipt {{receipt_number}} — {{company_name}}",
  paymentMsgDeposit:
    "Hello {{first_name}}, a quick reminder that the deposit of {{amount}} for {{address}} is due on {{due_date}}, ahead of our start on {{start_date}}. " +
    "You can pay using the link below, or by bank transfer using the details on the invoice.\n\n{{pay_link}}\n\nMany thanks,\nPaint Group",
  paymentMsgReminder:
    "Hello {{first_name}}, thank you again for having us at {{address}}. A quick reminder that your invoice of {{amount}} is due on {{due_date}}. " +
    "You can pay using the link below, or by bank transfer using the details on the invoice.\n\n{{pay_link}}\n\nMany thanks,\nPaint Group",
  paymentMsgOverdue:
    "Hello {{first_name}}, I hope you are well. Our records show the invoice of {{amount}} for {{address}} fell due on {{due_date}} and is still outstanding. " +
    "Could you let us know when we might expect payment? You can pay using the link below, or by bank transfer using the details on the invoice.\n\n{{pay_link}}\n\nMany thanks,\nPaint Group",
  paymentMsgReceived:
    "Hello {{first_name}}, thank you, we have received your payment for {{address}}. A receipt is on its way by email.\n\nMany thanks,\nPaint Group",
  receiptBody:
    "Hello {{first_name}},\n\n" +
    "We have received your payment of {{amount}} against invoice {{invoice_number}}. " +
    "Your receipt number is {{receipt_number}}. You can see the up-to-date balance on your invoice at any time using the button below.",
  remittanceSubject: "Remittance advice {{remittance_number}} — {{company_name}}",
  remittanceBody:
    "Hello {{contractor_company}},\n\n" +
    "We've paid your invoice {{invoice_number}} for job {{wo_ref}} — {{amount}}{{bank_reference}}. " +
    "Your remittance advice {{remittance_number}} is attached below.",
  officeEmail: "info@paintgroup.com.au",
  acceptedOfficeSubject: "Estimate accepted — {{estimate_title}} ({{total}})",
  acceptedOfficeBody:
    "{{accepted_name}} has accepted the estimate for {{estimate_title}}.\n\n" +
    "Total: {{total}} incl. GST\nDeposit: {{deposit}}\nAccepted: {{accepted_at}}\n\n" +
    "A work order has been created and the deposit invoice is drafted. Open the estimate to book it in.",
  // Lead sequence L1–L3: the master plan's Appendix A wording, one copy for both brands ({{brand}}).
  leadRangeReminderSms: "Hi {{first_name}}, it's {{estimator}} from {{brand}}. Your price range for {{address}} is saved here: {{link}}. Open it any time.",
  leadRangeNudgeSubject: "Your range for {{address}}",
  leadRangeNudgeBody:
    "Hi {{first_name}}, {{estimator}} here from {{brand}}. Your range for {{address}} came out at {{range}}.\n\n" +
    "From here you can tighten the price with a few room details, book a visit, or just reply to this message with any questions. " +
    "The range moves most with ceiling height, how much prep is needed and whether the house is occupied — so if any of that wasn't quite right, let me know and I'll adjust it.",
  leadRangeHumanSubject: "About the {{address}} job",
  leadRangeHumanBody: "Hi {{first_name}}, just checking in. Happy to talk through the {{address}} job if that's easier than the online steps — reply with a good time and I'll call you.",
  // L5–L7. Appendix A, with two changes the data forces: L5 has no {rooms_done} (nothing on the
  // server counts rooms part-way through), and L6's {visit_link} is {{link}} — the lead page,
  // whose Book a visit button is the door (Tom, 17 Nov 2026).
  leadTightenResumeSms: "Hi {{first_name}}, your quote range for {{address}} is part done. Pick up where you left off: {{link}} — {{brand}}",
  leadTightenHelpSubject: "Measuring at {{address}}",
  leadTightenHelpBody:
    "Hi {{first_name}}, measuring is the fiddly part. If you don't have a tape, one big step is about a metre — walk the long wall then the short wall and type those in. " +
    "Or skip it entirely and I'll measure on a visit: {{link}}",
  leadTightenedCloseSms: "Hi {{first_name}}, your closer range for {{address}} is ready: {{range}}. Book a time for us to confirm it: {{link}} — {{estimator}}, {{brand}}",
  // L10's customer chat and the R4 staff alerts, Appendix A word for word ({{due}} is the request's reply-by).
  leadVisitAckSubject: "Your visit request for {{address}}",
  leadVisitAckBody: "Hi {{first_name}}, thanks for the visit request for {{address}}. I'm sorting a time and will come back to you by {{due}}. — {{estimator}}",
  officeLeadHelpSubject: "{{first_name}} needs help — {{address}}{{hours_tag}}",
  officeLeadHelpBody: "{{first_name}} needs help on {{address}} (step: {{step}}). “{{message}}”. Reply in thread: {{link}}",
  officeVisitRequestSubject: "Visit request — {{first_name}}, {{address}}{{hours_tag}}",
  officeVisitRequestBody: "Visit request from {{first_name}}, {{address}}, {{zone}}. Reply by {{due}}.",
  officeCallRequestSubject: "Call request — {{first_name}}, {{address}}{{hours_tag}}",
  officeCallRequestBody: "{{first_name}} asked for a call about {{address}} ({{range}}). Phone {{phone}}. Log the call: {{link}}",
  officeLeadDetailsSubject: "New online enquiry — {{first_name}}, {{address}}",
  officeLeadDetailsBody: "{{first_name}} has just given their details online and been shown a range of {{range}} for {{address}}. Phone {{phone}}, email {{email}}. They may still be on the page — open the estimate and use its chat to talk to them: {{link}}",
  leadRangeWelcomeChat: "Hi {{first_name}}, you can get a more detailed range on your quote with just a few clicks — just press {{button}}. Let me know if you need any help or have any questions.",
  estimateChatOfflineReply: "Thanks for your message. We are offline right now (our hours are {{hours}}) — we have it and will reply to you soon.",
  officeEstimateOverdueSubject: "Estimate overdue — {{address}}",
  officeEstimateOverdueBody: "{{address}} visited {{days}} days ago, estimate not sent. Open: {{link}}",
  // E2–E7, Appendix A. E5 has no {earliest_start} (nothing on the server knows the next free start), so
  // that clause is left out rather than promising a date.
  estimateUnopenedSms: "Hi {{first_name}}, your quote for {{address}} is ready: {{link}} — {{estimator}}, {{brand}}",
  estimateUnopenedAgainSubject: "Your quote for {{address}}",
  estimateUnopenedAgainBody: "Hi {{first_name}}, I sent your quote for {{address}} a few days ago — here it is again: {{link}}. If it's gone to the wrong place or you'd rather I run through it on the phone, just reply.",
  estimateViewedAnyQSubject: "Your quote for {{address}}",
  estimateViewedAnyQBody: "Hi {{first_name}}, I saw you've had a look at the quote for {{address}}. Anything you'd like changed or explained? Reply here and I'll sort it.",
  estimateViewedWorthSubject: "Before you decide on {{address}}",
  estimateViewedWorthBody: "Hi {{first_name}}, a couple of things worth knowing before you decide: everything's covered by our 2-year workmanship warranty, and you'll get photos and updates from the painter every day on your {{brand}} page. The quote's here: {{link}}.",
  estimateViewedHeldSubject: "Your price for {{address}}",
  estimateViewedHeldBody: "Hi {{first_name}}, no pressure at all — your price for {{address}} is held until {{expiry}}. If timing's the issue, tell me roughly when suits and I'll pencil it in.",
  // E9–E12, Appendix A. E11's chips are links to a one-tap page ({{reason_links}}, one per line).
  estimateExpirySms: "Hi {{first_name}}, your {{brand}} quote for {{address}} is valid until {{expiry}}: {{link}}",
  estimateExpirySubject: "Your quote for {{address}} is valid until {{expiry}}",
  estimateExpiryBody: "Hi {{first_name}}, just a heads-up that the price on your quote is valid until {{expiry}}. After that I'd need to re-check materials and availability. Happy to extend it if you're close to deciding — just reply.",
  estimateExpiredSubject: "Your quote for {{address}}",
  estimateExpiredBody: "Hi {{first_name}}, your quote for {{address}} has lapsed. If you'd still like the work done, reply here and I'll refresh the price for you.",
  estimateDeclinedReasonSubject: "Thanks for letting us know",
  estimateDeclinedReasonBody: "Thanks for letting us know, {{first_name}}. So we can improve, which was it?\n\n{{reason_links}}\n\nOne tap, no reply needed.",
  // W2–W4, Appendix A. W4's arrival window is in the wording (no job carries an arrival time) — change it here.
  depositDueSms: "Hi {{first_name}}, your {{address}} job starts on {{date}}. The deposit of {{deposit_amount}} is due before then: {{pay_link}} — {{brand}}",
  depositDueSubject: "Your deposit for {{address}}",
  depositDueBody: "Hi {{first_name}}, we start at {{address}} on {{date}} with {{painter}}. The deposit of {{deposit_amount}} inc. GST is still outstanding — here's the link: {{pay_link}}. Once it's through we're all set.",
  coloursTbcSms: "Hi {{first_name}}, we start {{address}} on {{date}} and still need your colours confirmed. Book a quick colour consult: {{link}} — {{brand}}",
  startReminderSms: "Hi {{first_name}}, {{painter}} will arrive at {{address}} on {{date}} between 7:30 and 8:30 am. Updates will appear on your {{brand}} page each day.",
  // R1, R3, R4, Appendix A. {{exterior_line}} is anniversaryExteriorLine for a job with exterior work, else empty.
  // L4 and R5, Appendix A. L4 has no {lead_time} (nothing knows the next free start), so that clause is left out.
  leadRangeLastSubject: "A job like yours in {{showcase_suburb}}",
  leadRangeLastBody: "Hi {{first_name}}, one last note from me. We finished a similar job in {{showcase_suburb}} recently at {{showcase_range}} — photos here: {{showcase_link}}. Your range for {{address}} is still here: {{link}}.",
  coldNurtureSubject: "A fresh range for {{address}}",
  coldNurtureBody: "Hi {{first_name}}, {{seasonal_line}}. We just finished one in {{showcase_suburb}} at {{showcase_range}}: {{showcase_link}}. If you'd like a fresh range for {{address}}, it takes a couple of minutes: {{link}}. (Reply STOP and I won't message again.)",
  seasonalLineSpring: "spring's a good time to get painting booked in before the summer rush",
  seasonalLineSummer: "summer's the season for exteriors",
  seasonalLineAutumn: "autumn's ideal for getting the inside done before winter",
  seasonalLineWinter: "winter's a quiet time to get the interior done",
  googleReviewLink: "",
  googleReviewLinkPaintHome: "",
  reviewRequestSms: "Hi {{first_name}}, thanks for having us at {{address}}. If you were happy with the work, a Google review would mean a lot: {{review_link}} — {{brand}}",
  anniversary12Subject: "A year on at {{address}}",
  anniversary12Body: "Hi {{first_name}}, it's been a year since we painted {{address}}. How's it holding up? If anything needs a touch-up under the warranty, reply here with a photo. And if there's another room on the list, your old quote makes a new one quick: {{link}}.",
  anniversary24Subject: "Your warranty for {{address}}",
  anniversary24Body: "Hi {{first_name}}, two years on from {{address}} — your workmanship warranty finishes on {{warranty_end}}. If anything needs looking at, now's the time to tell us. {{exterior_line}}",
  anniversaryExteriorLine: "Exteriors usually want a fresh coat every 7–10 years — when you're ready, we'll happily look at it.",
  estimateDeclinedTimingSubject: "Your quote for {{address}}",
  estimateDeclinedTimingBody: "Hi {{first_name}}, you mentioned the timing wasn't right for {{address}} a couple of months ago. If that's changed, here's your quote — I'll refresh the price if anything's moved: {{link}}.",
  wizardResumeSubject: "Pick up where you left off — your estimate is saved",
  wizardResumeBody:
    "You were part-way through your {{company_name}} estimate for {{where}} — your answers are saved.\n\n" +
    "The button below signs you straight in, no password needed. Your estimate is on your account page, " +
    "marked \"not yet submitted\" — finish it whenever suits.\n\n" +
    "The sign-in link lasts an hour; you can always ask for a fresh one from the account page.",
  wizardSavedSubject: "Your estimate is saved",
  wizardSavedBody:
    "Your estimate is saved in your {{company_name}} account.\n\n" +
    "The button below signs you straight in — no password needed. {{next_step}}\n\n" +
    "The sign-in link lasts an hour; you can always ask for a fresh one from the account page.",
  standardsInviteSms: "{{company_name}}: please read and confirm our finish standards. It takes about 10 minutes. {{link}}",
  standardsInviteEmailSubject: "Please read and confirm the {{company_name}} finish standards",
  standardsInviteEmailIntro:
    "Hi {{first_name}},\n\n" +
    "{{company_name}} has written down what we expect on every surface at Levels 2, 3 and 4 — the same words our quality checks and walk-throughs are judged against. " +
    "Please read the six short sections and confirm each one. It takes about 10 minutes, and you will need to have done it to keep getting job offers.",
  standardsReminderSms: "Reminder: confirm the {{company_name}} finish standards to keep getting job offers. {{link}}",
  standardsConfirmedEmailSubject: "Your copy of the {{company_name}} finish standards (Version {{version}})",
  standardsConfirmedEmailIntro:
    "Hi {{first_name}},\n\n" +
    "Thank you for confirming the finish standards. Your copy is attached, and it is saved in your documents in the portal so you can read it any time, with or without signal. " +
    "Every surface on your work orders links to its standard at the job's level.",
  standardsNewVersionSms: "{{company_name}}: we updated the finish standards. Please read what changed and confirm. {{link}}",
  standardsNewVersionEmailSubject: "We updated the finish standards — please read what changed and confirm",
  standardsNewVersionEmailIntro:
    "Hi {{first_name}},\n\n" +
    "{{company_name}} has updated the finish standards (Version {{version}}). Please read what changed, then confirm the six sections again to keep getting job offers.",
  callbackBookedSms: "{{company_name}}: call back at {{address}} on {{day}}: {{what}}. Details and the fix photo are on the job: {{link}}",
  contractorJobUpdateSms2: "{{company_name}}: please update your job in the app today — {{wo_ref}} at {{suburb}}, {{day_label}}. Tap By surface to update the whole job in one go. {{link}}",
  contractorJobUpdateSms3: "{{company_name}}: last reminder today. Please update your job in the app — {{wo_ref}} at {{suburb}}. Tap By surface to update the whole job in one go. {{link}}",
  contractorJobUpdateSms3Green: "{{company_name}}: update today to keep your Green — {{wo_ref}} at {{suburb}}. {{link}}",
  contractorDemoPromptSms: "DEMO: Please update your job in the app today. {{link}}",
  workerInviteSms: "{{company_name}}: {{first_name}} has added you as a painter on their crew. Tap to open your jobs (no password needed): {{link}}",
  workerJobSharedSms: "{{company_name}}: {{first_name}} shared a job with you — {{wo_ref}} at {{suburb}}. {{link}}",
  certificateReminderSms: "{{company_name}}: please upload your public liability certificate in the app — job offers start once it is in. {{link}}",
  inductionCompleteEmailSubject: "Your {{company_name}} induction is complete — your copy (Version {{version}})",
  inductionCompleteEmailIntro:
    "Hi {{first_name}},\n\n" +
    "Thank you for completing the induction. Everything you read and ticked is attached, in your language, and it is saved in your documents in the portal. " +
    "Job offers start once the practical check is passed and your public liability insurance is on file.",
  inductionInviteSms: "{{company_name}}: please do the 60-minute induction refresher in the app — the rules are now written down, in your language. {{link}}",
  inductionInviteEmailSubject: "Please do the {{company_name}} induction refresher",
  inductionInviteEmailIntro:
    "Hi {{first_name}},\n\n" +
    "{{company_name}} has written down how we work — the site rules, who says what to the customer, variations, the pre-defect check and the status light. " +
    "Please read the short refresher modules in the app and tick each one. It takes about an hour, and you will need to have done it to keep getting job offers.",
  workerInductionCompleteSms: "{{company_name}}: your worker induction is complete. Your contractor can now put you on a job. {{link}}",
  agreementSignedEmailSubject: "Your signed {{company_name}} subcontractor agreement (Version {{version}})",
  agreementSignedEmailIntro:
    "Hi {{first_name}},\n\n" +
    "Thank you for signing. Your copy of the Independent Contractor Agreement is attached and saved in your documents in the portal. " +
    "It runs until {{expires_on}}; the portal will remind you a month before it is due for renewal.",
  officeAgreementSignedSubject: "{{painter}} signed the subcontractor agreement (Version {{version}})",
  officeAgreementSignedBody: "{{painter}} signed the Independent Contractor Agreement in the portal. The countersigned PDF is attached and on their record under Documents. It runs until {{expires_on}}.",
  agreementRequestSms: "{{company_name}}: please read and sign your subcontractor agreement in the app — your details are already filled in, it takes a couple of minutes. {{link}}",
  agreementRequestEmailSubject: "Please sign your {{company_name}} subcontractor agreement",
  agreementRequestEmailIntro:
    "Hi {{first_name}},\n\n" +
    "{{company_name}} now keeps the Independent Contractor Agreement in the portal. Your business details are already filled in: read it on your phone, tick, sign on the screen, and a PDF copy comes straight back to you. " +
    "Job offers keep coming while you do this, but not for long, so please sign this week.",
  statusGreenSms: "{{company_name}}: you are on Green. You now get priority on new jobs and faster payment. {{link}}",
  statusGreenLeadSms: "{{company_name}}: you are on Green. Thank you for the clean work. {{link}}",
  statusDroppedSms: "{{company_name}}: your status is now {{colour}}. Open the app to see why and what to do next. {{link}}",
  /** Painter (Step 7, message 8; Tom 8 Oct 2026): a bonus was approved — the amount and how it is paid. */
  bonusApprovedSms: "{{company_name}}: a {{amount}} bonus has been approved for your clean work on Green. Claim it in the app and it is paid like any invoice. {{link}}",
  bonusApprovedEmployeeSms: "{{company_name}}: a {{amount}} bonus has been approved for your clean work on Green. It will be in your next pay run. Thank you.",
  officeBonusReviewSubject: "Bonus review due — {{painter}}",
  officeBonusReviewBody: "{{painter}} has {{count}} clean jobs of 16 hours or more while on Green. Set the amount and approve or decline on their page.",
  officePainterRedSubject: "{{painter}} dropped to Red",
  officePainterRedBody: "{{painter}} is now on Red: {{line}} No new job offers go to them until you record \"Spoken with, offers allowed\" on their page.",
  contractorJobUpdateMorningSms:
    "{{company_name}}: morning {{first_name}}, today is an update day on {{wo_ref}} at {{suburb}} ({{day_label}}). Before you finish, tick what's done and add today's photos in the app. Tap By surface to update the whole job in one go. {{link}}",
  contractorJobUpdateMorningEmailSubject: "Update day today — {{wo_ref}} at {{suburb}}",
  contractorJobUpdateMorningEmailIntro:
    "Hi {{first_name}},\n\n" +
    "Today ({{day_label}}) is an update day on {{wo_ref}} at {{suburb}}. Before you finish this afternoon, please open the job in the app, tick what's done and add today's photos.\n\n" +
    "{{link}}",
  defectTapeSms:
    "Hi {{first_name}}, it's {{company_name}}. Your painting at {{suburb}} is nearly done (finishing {{finish_date}}). Before the final walkthrough, please put a small piece of the painter's tape on any spot you'd like touched up. The painter will fix each one.",
  defectTapeSms2:
    "Hi {{first_name}}, a quick reminder from {{company_name}}: before the final walkthrough, mark any spots you'd like touched up with a small piece of the painter's tape, and the painter will fix each one.",
  defectTapeEmailSubject: "Your painting is nearly done — mark any touch-ups with tape",
  defectTapeEmailIntro:
    "Hi {{first_name}},\n\n" +
    "Your painting at {{address}} is nearly done — the last day is {{finish_date}}.\n\n" +
    "Before the final walkthrough, please walk around and put a small piece of the painter's tape on any spot you'd like touched up. The painter will fix each one before we sign the job off.\n\n" +
    "Thank you,\n{{company_name}}",

  customerUpdatesSender: "",
  customerMilestonePrepped: "Hi {{first_name}}, all the {{group}} are prepped now so painting on those starts next.",
  customerMilestoneTwoPrepped: "Hi {{first_name}}, {{group_a}} and {{group_b}} are both prepped now so painting on those starts next.",
  customerMilestonePainted: "Hi {{first_name}}, {{group}} are painted right through the {{place}}.{{next_sentence}}",
  customerMilestoneNext: " {{next_group}} are up next.",
  customerMilestonePlaceHome: "house",
  customerMilestonePlaceCommercial: "place",
  customerEndOfDayBody: "Hi {{first_name}}, quick one on today. {{progress}}{{tomorrow}}{{photos}}",
  customerCheckinBody: "Hi {{first_name}}, just touching base to see how you're finding things so far. Happy with the progress? Anything at all, reply here and we'll sort it.",
  customerDefectDayBody: "Hi {{first_name}}, we've started going over the job today marking up anything that needs a touch up before your walkthrough. If you spot anything you want extra attention on just let us know, or stick a bit of tape on it and we'll take care of it.",
  customerCheckinTime: "09:00",
  customerDefectDayTime: "07:30",
  contractorFinishReminderSms:
    "{{company_name}}: hi {{first_name}}, the final walkthrough on {{wo_ref}} at {{suburb}} is {{finish_date}} — two business days away. Running ahead or behind? Change the date in the app so the office and the customer know. {{link}}",
  contractorFinishReminderEmailSubject: "Final walkthrough {{finish_date}} — {{wo_ref}} at {{suburb}}",
  contractorFinishReminderEmailIntro:
    "Hi {{first_name}},\n\n" +
    "The final walkthrough on {{wo_ref}} at {{address}} is planned for {{finish_date}}, two business days from now.\n\n" +
    "If the job is running ahead or behind, open the job in the app and change the finish date — the office and the customer are told, and the walkthrough moves with it.\n\n" +
    "{{link}}",
};

/**
 * Is an automation switched on? Absent from `disabled` = on — except a key
 * the registry marks `defaultOff` (ruling A‑D), which is on only once it is
 * in `enabled`. `disabled` always wins. Callers pass the messaging settings
 * row they already loaded.
 */
export function automationOn(cfg: Partial<MessagingSettings> | null | undefined, key: string, defaultOff: boolean = DEFAULT_OFF_KEYS.has(key)): boolean {
  if (Array.isArray(cfg?.disabled) && cfg.disabled.includes(key)) return false;
  if (defaultOff) return Array.isArray(cfg?.enabled) && cfg.enabled.includes(key);
  return true;
}

/** The office's switch, as the next `disabled` / `enabled` lists — the one place a switch is written. */
export function switchAutomation(cfg: Pick<Partial<MessagingSettings>, "disabled" | "enabled">, key: string, on: boolean, defaultOff: boolean = DEFAULT_OFF_KEYS.has(key)): { disabled: string[]; enabled: string[] } {
  const disabled = (Array.isArray(cfg.disabled) ? cfg.disabled : []).filter((k) => k !== key);
  const enabled = (Array.isArray(cfg.enabled) ? cfg.enabled : []).filter((k) => k !== key);
  if (on) { if (defaultOff) enabled.push(key); }
  else disabled.push(key);
  return { disabled, enabled };
}

/** Placeholders offered in the Settings UI — keep this list in step with renderTemplate. */
export const TEMPLATE_PLACEHOLDERS = [
  "{{first_name}}",
  "{{name}}",
  "{{company_name}}",
  "{{estimate_title}}",
  "{{total}}",
  "{{estimator_name}}",
  "{{link}}",
] as const;

export type TemplateVars = {
  /** Automatic chat lines (Tom, 6 Dec 2026): the range screen's button, the office hours in words, the estimator, the lead's contact. */
  button?: string; hours?: string;
  /** Lead L11 (17 Nov 2026): a visit's time window, "10:00 am and 11:00 am". */
  window?: string;
  /** Standards messages: the version number being confirmed. */
  version?: string;
  /** Agreement messages: the expiry day of the signed agreement, "21 Oct 2027". */
  expires_on?: string;
  /** Defect-tape text (Tom, 8 Oct): the job's booked last day, "Fri 9 Oct". */
  finish_date?: string;
  /** Customer updates queue (work order UX Step 2): surface milestones and the end-of-day summary. */
  group?: string; group_a?: string; group_b?: string; place?: string; next_sentence?: string; next_group?: string;
  progress?: string; tomorrow?: string; photos?: string;
  /** Call back booked: the visit day and what is wrong. */
  day?: string;
  what?: string;
  /** Movements (Session 5): the shop and its address, the from-time, "in the morning" / "at 10:30 am", the order reference, the run's stops and km. */
  shop?: string;
  shop_address?: string;
  from_time?: string;
  when?: string;
  order_ref?: string;
  stops?: string;
  km?: string;
  /** S7: "approved" | "declined" | "rejected", and "leave" | "RDO". */
  decision?: string;
  kind_word?: string;
  dates?: string;
  first_name?: string;
  start_date?: string;
  address?: string;
  name?: string;
  company_name?: string;
  /** S7 (Tom, 7 Oct): the address the Google Calendar invitation arrives from, so the email and text can name it. */
  company_email?: string;
  /** S7: one sentence on how the calendar invitation reaches the customer — Google's invitation (named sender) or the attached .ics. */
  invite_line?: string;
  estimate_title?: string;
  total?: string;
  estimator_name?: string;
  link?: string;
  /** Appointment confirmation (1 Sep): the assigned painter's first name. */
  painter_name?: string;
  /** A whole sentence about the final walkthrough — booked or to-be-confirmed. */
  walkthrough_line?: string;
  /** P6: "Tue 8 Sep at 10:00 am" for the visit confirmation and reminder; S3: "Monday 5 October, 2:00 pm to 3:00 pm". */
  visit_when?: string;
  /** S3: the 6-digit text code. */
  code?: string;
  /** S4: the mobile a call request named. */
  mobile?: string;
  // Automations (3 Sep) — each template documents which of these it uses.
  wo_ref?: string;
  /** Painter texts: the job's suburb (never the full address in a reminder) and "day 3 of 5". */
  suburb?: string;
  day_label?: string;
  action?: string;
  customer_name?: string;
  painter_first_name?: string;
  walkthrough_when?: string;
  job_title?: string;
  signed_by?: string;
  receipt_number?: string;
  invoice_number?: string;
  amount?: string;
  contractor_company?: string;
  bank_reference?: string;
  remittance_number?: string;
  next_step?: string;
  /** Wizard resume (7 Sep): the address or suburb, and the page they stopped on. */
  where?: string;
  page?: string;
  accepted_name?: string;
  accepted_at?: string;
  deposit?: string;
  // Session 1 (16 Sep): staff-alert wording and the tenant text.
  painter?: string;
  job?: string;
  proposed_line?: string;
  note_line?: string;
  reason_line?: string;
  who?: string;
  method?: string;
  category?: string;
  hours_line?: string;
  /** Painter: " — $180.00 added to your payment" on a signed revision change; empty when nothing moves. */
  pay_line?: string;
  comment?: string;
  who_asked?: string;
  agency_line?: string;
  // Session 3: money and sign-off reminders.
  due_date?: string;
  /** Payments → Message (Step 4): the invoice's pay link, inserted by the server. */
  pay_link?: string;
  days_overdue?: string;
  deposit_line?: string;
  reminder?: string;
  hours_since?: string;
};

/** Fill {{placeholders}}; unknown or missing values render as empty string. */
export function renderTemplate(template: string, vars: TemplateVars): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) => {
    const v = (vars as Record<string, string | undefined>)[key];
    return v ?? "";
  });
}

/**
 * Normalise an Australian phone number to E.164 for SMS.
 * "0491 570 006" → "+61491570006"; already-international numbers pass through.
 * Returns null when the number can't be made sendable.
 */
export function normalisePhoneAU(raw: string): string | null {
  const s = raw.replace(/[\s().-]/g, "");
  if (/^\+\d{7,15}$/.test(s)) return s;
  if (/^61\d{9}$/.test(s)) return `+${s}`;
  if (/^0\d{9}$/.test(s)) return `+61${s.slice(1)}`;
  return null;
}

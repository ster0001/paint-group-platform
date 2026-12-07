import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { automationOn, renderTemplate, type MessagingSettings } from "@/lib/messaging/config";
import { loadMessaging } from "@/lib/messaging/load";
import { forBrand, loadBrandWording } from "@/lib/messaging/brandWording";
import type { MessageBrand } from "@/lib/messaging/brand";
import { OFFICE_HOURS_LINE } from "@/lib/messaging/officeHours";
import { claimRung } from "@/lib/automations/reminders";
import { leadRangeWords, streetOf } from "@/lib/automations/leadSequence";
import { notifyStaff } from "@/lib/staff/notify";
import { siteUrl } from "@/lib/invoicing/pdf";
import { reportError } from "@/lib/monitoring/report";
import { quoteStageV10On } from "@/lib/wizard/ui-flags";
import { AUTO_VIA, offlineReplyDue, type ChatTail } from "./autoChatRules";

/**
 * Automatic lines on an estimate's chat, and the alert that a new online
 * enquiry has arrived (Tom, 6 Dec 2026). SERVICE CLIENT ONLY.
 *
 *   · welcome       — the moment the range shows, one line in the estimator's
 *                     name pointing at the button that tightens the range.
 *   · offline reply — a customer wrote while the office is closed: a stored
 *                     line saying so (the office is still emailed by E8).
 *   · lead details  — the office is emailed AND texted that a customer has
 *                     given their details and been shown a range.
 *
 * An automatic line is `via = 'auto'` (20270328). Every reader that asks
 * "has a PERSON replied?" filters that value out, and the CRM mirror skips it,
 * so neither line can make an unanswered customer look answered. Neither line
 * sends the customer an email or a text: they are read on the chat, which the
 * wizard now shows (app/wizard/EstimateLiveChat.tsx).
 *
 * Everything here is best-effort after the fact that caused it: a failure is
 * reported and never thrown — the range on screen and the customer's own
 * message never wait on it.
 */

type Loaded = { messaging: MessagingSettings; estimator: string };

async function wordingFor(db: SupabaseClient, brand: MessageBrand): Promise<Loaded> {
  const { messaging, company } = await loadMessaging(db);
  const { wording, error } = await loadBrandWording(db);
  if (error) reportError(new Error(error), { where: "autoChat.brandWording", bestEffort: true });
  return { messaging: forBrand(messaging, wording, brand), estimator: (company.estimatorName ?? "").trim().split(/\s+/)[0] || "" };
}

async function insertAutoLine(db: SupabaseClient, estimateId: string, body: string, author: string): Promise<boolean> {
  const { error } = await db.from("estimate_messages").insert({ estimate_id: estimateId, direction: "staff", body, author_name: author || null, via: AUTO_VIA });
  if (error) { reportError(error, { where: "autoChat.insert", bestEffort: true, extra: { estimateId } }); return false; }
  return true;
}

/** The label on the range screen's main button — the welcome line names the button the customer can actually see. */
export function tightenButtonLabel(): string {
  return quoteStageV10On() ? "Get my quote range" : "Tighten my price";
}

/** The welcome line, once per estimate. */
export async function welcomeOnRange(db: SupabaseClient, i: { estimateId: string; firstName: string; brand: MessageBrand }): Promise<"sent" | "off" | "already" | "error"> {
  try {
    const { messaging, estimator } = await wordingFor(db, i.brand);
    if (!automationOn(messaging, "lead_range_welcome_chat")) return "off";
    const template = String(messaging.leadRangeWelcomeChat ?? "").trim();
    if (!template) return "off";
    if (!(await claimRung(db, "lead_range_welcome_chat", i.estimateId, ""))) return "already";
    const vars = { first_name: i.firstName || "there", estimator: estimator || "The team", button: tightenButtonLabel() };
    const body = renderTemplate(template, vars);
    return (await insertAutoLine(db, i.estimateId, body, estimator)) ? "sent" : "error";
  } catch (e) {
    reportError(e, { where: "autoChat.welcome", bestEffort: true, extra: { estimateId: i.estimateId } });
    return "error";
  }
}

/**
 * The stored reply to a customer who wrote while the office is closed. Not
 * repeated while the newest line from us is already this reply — three
 * messages in a row at midnight get one answer, and the next one after a
 * person has written gets its own.
 */
export async function offlineReply(db: SupabaseClient, i: { estimateId: string; firstName: string; brand: MessageBrand }): Promise<"sent" | "off" | "already" | "error"> {
  try {
    const { messaging, estimator } = await wordingFor(db, i.brand);
    if (!automationOn(messaging, "estimate_chat_offline_reply")) return "off";
    const template = String(messaging.estimateChatOfflineReply ?? "").trim();
    if (!template) return "off";
    const { data, error } = await db.from("estimate_messages").select("direction, via, body").eq("estimate_id", i.estimateId).order("created_at", { ascending: false }).limit(12);
    if (error) throw error;
    const body = renderTemplate(template, { first_name: i.firstName || "there", hours: OFFICE_HOURS_LINE });
    if (!offlineReplyDue((data ?? []) as ChatTail[], body)) return "already";
    return (await insertAutoLine(db, i.estimateId, body, estimator)) ? "sent" : "error";
  } catch (e) {
    reportError(e, { where: "autoChat.offlineReply", bestEffort: true, extra: { estimateId: i.estimateId } });
    return "error";
  }
}

/**
 * "Create a notification when a customer inputs their details for a price
 * range in the system both as an email and text message." Both channels at
 * any hour (not routed by the office hours), once per estimate.
 */
export async function alertOfficeOfLeadDetails(db: SupabaseClient, i: {
  estimateId: string; firstName: string; address: string; rangeLoCents: number; rangeHiCents: number; phone: string; email: string;
}): Promise<void> {
  try {
    const vars = {
      first_name: i.firstName || "A customer",
      address: streetOf(i.address) || "their place",
      range: leadRangeWords(i.rangeLoCents, i.rangeHiCents),
      phone: i.phone || "not given",
      email: i.email || "not given",
    };
    const link = `${siteUrl()}/quote?id=${i.estimateId}`;
    await notifyStaff(db, {
      key: "office_lead_details", entityId: i.estimateId, channels: ["email", "sms"], smsFromMessage: true,
      subject: renderTemplate("New online enquiry — {{first_name}}, {{address}}", vars),
      message: renderTemplate("{{first_name}} has just given their details online and been shown a range of {{range}} for {{address}}. Phone {{phone}}, email {{email}}. They may still be on the page — open the estimate and use its chat to talk to them.", vars),
      link,
      templates: { subject: "officeLeadDetailsSubject", body: "officeLeadDetailsBody" },
      vars,
      estimateId: i.estimateId,
    });
  } catch (e) {
    reportError(e, { where: "autoChat.leadDetailsAlert", bestEffort: true, extra: { estimateId: i.estimateId } });
  }
}

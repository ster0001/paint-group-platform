import type { SupabaseClient } from "@supabase/supabase-js";
import { notifyStaff } from "@/lib/staff/notify";
import { alertRouteNow } from "@/lib/staff/requestAlerts";
import { renderTemplate } from "@/lib/messaging/config";
import { siteUrl } from "@/lib/invoicing/pdf";
import { reportError } from "@/lib/monitoring/report";
import { officeOpenAt, OFFICE_HOURS_LINE } from "@/lib/messaging/officeHours";

/**
 * A customer's message on their estimate chat (Tom, 20 Sep 2026): "all
 * messages the customer sends in the chat are sent to the chat in the
 * software — please also send an email and text message when someone wants
 * to chat". SERVICE CLIENT ONLY; the token is the customer's authorisation.
 *
 * 1. The message lands through the same RPC the page always used
 *    (post_estimate_message_by_token → estimate_messages + the event row,
 *    which the CRM mirrors into `messages`), so the thread has one home.
 * 2. The office is told through the staff-alert path (`office_estimate_chat`
 *    in the registry, per-person routing under Staff logins). With nobody
 *    routed, the office address is emailed, so a message is never silent.
 *    Since 17 Nov 2026 (E8, R4) routed by the office hours: in hours the Email
 *    box (the dock pops up regardless), out of hours the Text box as well.
 * Best-effort after step 1: an alert failure never loses the message.
 */
export type CustomerChatOutcome = { status: "ok" | "not_found" | "empty"; afterHours: boolean };

type Est = { id: string; title: string | null; builder_state: { contact?: { name?: string | null } } | null; sent_snapshot: { jobAddress?: string; contactName?: string } | null };

export async function postCustomerChatMessage(service: SupabaseClient, input: { token: string; body: string }, now = new Date()): Promise<CustomerChatOutcome> {
  const afterHours = !officeOpenAt(now);
  const { data: status, error } = await service.rpc("post_estimate_message_by_token", { p_token: input.token, p_body: input.body });
  if (error) throw error;
  if (status !== "ok") return { status: status === "not_found" ? "not_found" : "empty", afterHours };

  await alertOfficeOfCustomerChat(service, { by: "share_token", value: input.token }, now);
  return { status: "ok", afterHours };
}

/**
 * Step 2 above, on its own: tell the office about the newest customer line on
 * an estimate's chat. Shared by the page's chat box and a customer's TEXT reply
 * routed onto the chat (app/api/sms/inbound — Tom, 1 Dec 2026), so a reply by
 * text is announced exactly as a typed one. One alert per chat row
 * (notifyStaff's claim), reported and never thrown.
 */
export async function alertOfficeOfCustomerChat(service: SupabaseClient, which: { by: "share_token" | "id"; value: string; viaText?: boolean }, now = new Date()): Promise<void> {
  try {
    const { data: estRow, error: estErr } = await service.from("estimates").select("id, title, builder_state, sent_snapshot").eq(which.by, which.value).maybeSingle();
    if (estErr) throw estErr;
    const est = estRow as Est | null;
    if (!est) return;
    const { data: last, error: lastErr } = await service.from("estimate_messages").select("id, body").eq("estimate_id", est.id).eq("direction", "customer").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (lastErr) throw lastErr;
    const msg = last as { id: string; body: string } | null;
    if (!msg) return;

    const customer = (est.sent_snapshot?.contactName || est.builder_state?.contact?.name || "A customer").trim();
    const job = (est.sent_snapshot?.jobAddress || est.title || "their estimate").trim();
    const link = `${siteUrl()}/quote?id=${est.id}`;
    // E8 (R4, 17 Nov 2026): in office hours email (and the dock pop-up); out of hours the routed text as
    // well. The office's clock counts the Settings holidays; the customer's note above keeps the weekday one.
    const route = await alertRouteNow(service, now);
    const vars = {
      customer, job, message: msg.body,
      hours_tag: !route.inHours ? " (after hours)" : "",
      // A typed message gets the closed note on the page; a text reply gets nothing back, so the line does not claim it.
      hours_line: !route.inHours ? `\n\nSent outside office hours (${OFFICE_HOURS_LINE})${which.viaText ? "." : "; they have been told we will reply when open."}` : "",
    };
    // Nobody routed → the office address, inside notifyStaff since 18 Nov 2026 (every office alert, not only this one).
    await notifyStaff(service, {
      key: "office_estimate_chat", entityId: msg.id, channels: route.channels,
      subject: renderTemplate("Chat from {{customer}} — {{job}}{{hours_tag}}", vars),
      message: renderTemplate("{{customer}} wrote on the chat for {{job}}:\n\n“{{message}}”\n\nReply from the chat pop-up on any staff page, or open the estimate.{{hours_line}}", vars),
      link,
      templates: { subject: "officeEstimateChatSubject", body: "officeEstimateChatBody" },
      vars,
      // Recorded with the estimate, so an email REPLY to the alert can be
      // routed back into the chat (app/api/inbound/messages).
      estimateId: est.id,
    });
  } catch (e) {
    reportError(e, { where: "alertOfficeOfCustomerChat", bestEffort: true });
  }
}

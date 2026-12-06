"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { sendEstimateInput } from "@/lib/validation/estimate";
import { DEFAULT_MESSAGING, MESSAGING_KEY, normalisePhoneAU, renderTemplate, type MessagingSettings } from "@/lib/messaging/config";
import { buildEstimateEmailHtml, emailConfigured, sendEmail, sendSms, smsConfigured, type DeliveryResult } from "@/lib/messaging/send";
import { DEFAULT_COMPANY, type CompanyProfile, type Contact } from "./company";
import type { ActionResult } from "@/app/pc/schedule/actions";
import { z } from "zod";
import { ensureAccountAndProperty } from "@/lib/accounts/link";
import { isTestEmail } from "@/lib/accounts/identity";
import { reportError } from "@/lib/monitoring/report";
import { LEAD_SOURCE_REQUIRED } from "@/lib/estimate/leadSource";
import { postStaffChatReply } from "@/lib/estimates/chatReply";
import { emailLogoUrl } from "@/lib/messaging/logo";
import { companyForBrand, fromForBrand, messageBrandOf, publicOriginFor } from "@/lib/messaging/brand";
import { contactSearchOr } from "@/lib/contacts/match";
import { dedupeKey, logCrmEvent } from "@/lib/crm/events";

const replyInput = z.object({
  estimateId: z.string().uuid(),
  body: z.string().trim().min(1, "Type a message.").max(4000),
  // Payments → Message (payments-merge Step 4): which invoice the message chases and
  // which template it started from — logged on the invoice as a `nudge_sent` event.
  invoiceId: z.string().uuid().optional(),
  template: z.enum(["deposit", "reminder", "overdue", "received", "custom"]).optional(),
});

/** Per-channel outcome shown back in the send dialog. */
/** "queued" (Session 1): the dispatcher put it in the approval queue or held it for sending hours. */
export type DeliveryOutcome = {
  email?: { status: DeliveryResult["status"] | "queued"; message?: string };
  sms?: { status: DeliveryResult["status"] | "queued"; message?: string };
};

export type SendResult = ActionResult & { delivery?: DeliveryOutcome };

/**
 * The customer link is derived HERE, never accepted from the client — a
 * tampered request can change the wording of the email but not where its
 * button points.
 */
async function baseUrl(): Promise<string> {
  const fromEnv = process.env.NEXT_PUBLIC_SITE_URL;
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * Estimate lifecycle actions.
 *
 * Sending is a guarded transition, not a column write: the database refuses to
 * send an accepted quote, and refuses if the screen's idea of the current
 * status is out of date. Email/SMS delivery happens AFTER the transition
 * succeeds and is best-effort — a delivery failure never rolls back the send,
 * it's reported back to the screen and logged on the activity feed instead.
 */
export async function sendEstimateAction(raw: unknown): Promise<SendResult> {
  const parsed = sendEstimateInput.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, kind: "invalid", message: parsed.error.issues[0]?.message ?? "That input isn't valid." };
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, kind: "error", message: "You don't have permission to do that." };
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (profile?.role !== "staff") return { ok: false, kind: "error", message: "You don't have permission to do that." };

  const v = parsed.data;
  const { data, error } = await supabase.rpc("send_estimate", {
    p_estimate_id: v.estimateId,
    p_expected_status: v.expectedStatus,
    p_valid_until: v.validUntil ?? null,
  });
  if (error) return { ok: false, kind: "error", message: error.message };

  const s = String(data ?? "");
  if (s.startsWith("ok:")) {
    if (v.expectedStatus !== "draft") await logRevision(supabase, v.estimateId);
    const delivery = await deliver(supabase, v);
    revalidatePath("/estimates");
    return { ok: true, state: s.slice(3), delivery };
  }
  if (s.startsWith("conflict:")) {
    const actual = s.slice(9);
    return {
      ok: false,
      kind: "conflict",
      actualState: actual,
      message: actual === "accepted"
        ? "This quote has been accepted and is locked — it can't be re-sent."
        : "This estimate has changed since the page loaded — refresh.",
    };
  }
  const reason = s.replace("error:", "");
  const wording: Record<string, string> = {
    not_staff: "You don't have permission to do that.",
    not_saved: "Save the estimate before sending it.",
    nothing_to_send: "There's nothing published yet — save first.",
    not_found: "That estimate no longer exists.",
    lead_source_required: LEAD_SOURCE_REQUIRED,
  };
  return { ok: false, kind: "error", message: wording[reason] ?? `Couldn't send that (${reason}).` };
}

/**
 * Estimates tab session 1: a re-send is a REVISED estimate. `estimate_revised`
 * was catalogued and read by the stage (`lib/crm/stage.ts`) but nothing wrote
 * it, so a re-quoted customer looked like one who had only ever had the first.
 * The revision number is the count of earlier sends (`send_estimate` writes one
 * `sent` estimate event each time), so the dedupe key makes a retry a no-op.
 * Best-effort: the send has already happened, and logging never undoes it.
 */
async function logRevision(supabase: Awaited<ReturnType<typeof createClient>>, estimateId: string): Promise<void> {
  const [{ data: est, error: estErr }, { count, error: countErr }] = await Promise.all([
    supabase.from("estimates").select("account_id, total_cents").eq("id", estimateId).maybeSingle(),
    supabase.from("estimate_events").select("id", { count: "exact", head: true }).eq("estimate_id", estimateId).eq("type", "sent"),
  ]);
  if (estErr || countErr) { reportError(estErr ?? countErr, { where: "quote.send.revision", bestEffort: true }); return; }
  const revision = (count ?? 0) - 1;
  if (!est || revision < 1) return;
  await logCrmEvent(supabase, {
    type: "estimate_revised",
    source: "staff",
    accountId: (est.account_id as string | null) ?? null,
    estimateId,
    payload: { revision, totalCents: Math.max(0, Number(est.total_cents ?? 0)) },
    dedupeKey: dedupeKey("estimate_revised", estimateId, revision),
  });
}

type SendInput = ReturnType<typeof sendEstimateInput.parse>;

async function deliver(
  supabase: Awaited<ReturnType<typeof createClient>>,
  v: SendInput,
): Promise<DeliveryOutcome | undefined> {
  if (!v.email && !v.sms) return undefined;

  // Everything that goes into the message body beyond the typed wording comes
  // from the database, not the request.
  const [{ data: est }, { data: settingsRows }] = await Promise.all([
    supabase.from("estimates").select("share_token, title, total_cents, builder_state, brand").eq("id", v.estimateId).single(),
    supabase.from("settings").select("key, value").in("key", ["company_profile", MESSAGING_KEY]),
  ]);
  if (!est?.share_token) {
    const failed = { status: "error" as const, message: "Estimate link missing — save and try again." };
    return { ...(v.email ? { email: failed } : {}), ...(v.sms ? { sms: failed } : {}) };
  }

  const rows = (settingsRows as { key: string; value: unknown }[] | null) ?? [];
  // Paint Home brief §5: the estimate's brand — one template set, the brand's name, logo, sender and domain.
  const brand = messageBrandOf((est as { brand?: unknown }).brand);
  const company: CompanyProfile = companyForBrand({ ...DEFAULT_COMPANY, ...((rows.find((r) => r.key === "company_profile")?.value as Partial<CompanyProfile>) ?? {}) }, brand);
  const messaging: MessagingSettings = { ...DEFAULT_MESSAGING, ...((rows.find((r) => r.key === MESSAGING_KEY)?.value as Partial<MessagingSettings>) ?? {}) };

  const link = `${publicOriginFor(brand, await baseUrl())}/e/${est.share_token}`;
  const contact = ((est.builder_state as { contact?: Contact } | null)?.contact ?? null);
  const totalLabel = est.total_cents
    ? `${(est.total_cents / 100).toLocaleString("en-AU", { style: "currency", currency: "AUD" })} inc GST`
    : undefined;
  const vars = {
    first_name: contact?.first_name || "there",
    name: [contact?.first_name, contact?.last_name].filter(Boolean).join(" ") || contact?.company || "there",
    company_name: company.name,
    estimate_title: est.title ?? "",
    total: totalLabel ?? "",
    estimator_name: company.estimatorName,
    link,
  };

  const outcome: DeliveryOutcome = {};

  if (v.email) {
    let result: DeliveryResult;
    if (!emailConfigured()) {
      result = { status: "not_configured" };
    } else {
      result = await sendEmail({
        ctx: { estimateId: v.estimateId, kind: "estimate" },
        // The second contact rides the same email (Tom, 29 Sep).
        to: [v.email.to, ...(v.email.alsoTo ?? [])],
        subject: v.email.subject,
        replyTo: company.email || undefined,
        from: fromForBrand(brand),
        html: buildEstimateEmailHtml({
          intro: v.email.message,
          link,
          companyName: company.name,
          // Email sits on a white card — prefer the light-background logo.
          logoUrl: emailLogoUrl(company),
          estimatorName: company.estimatorName || undefined,
          estimatorTitle: company.estimatorTitle || undefined,
          estimatorPhone: company.estimatorPhone || undefined,
          companyPhone: company.phone || undefined,
        }),
      });
    }
    outcome.email = { status: result.status, ...("message" in result ? { message: result.message } : {}) };
    await logDelivery(supabase, v.estimateId, "email", [v.email.to, ...(v.email.alsoTo ?? [])].join(", "), result);
  }

  if (v.sms) {
    let result: DeliveryResult;
    const to = normalisePhoneAU(v.sms.to);
    if (!smsConfigured()) {
      result = { status: "not_configured" };
    } else if (!to) {
      result = { status: "error", message: "That mobile number doesn't look like an Australian number." };
    } else {
      result = await sendSms({ to, body: renderTemplate(messaging.smsTemplate, vars), ctx: { estimateId: v.estimateId, kind: "estimate" } });
      // The second contact's text (Tom, 29 Sep) — its own send, its own log
      // line; a bad second number never fails the first.
      for (const extra of v.sms.alsoTo ?? []) {
        const extraTo = normalisePhoneAU(extra);
        const r = extraTo
          ? await sendSms({ to: extraTo, body: renderTemplate(messaging.smsTemplate, vars), ctx: { estimateId: v.estimateId, kind: "estimate" } })
          : { status: "error" as const, message: "The second contact's mobile doesn't look like an Australian number." };
        await logDelivery(supabase, v.estimateId, "sms", extra, r);
      }
    }
    outcome.sms = { status: result.status, ...("message" in result ? { message: result.message } : {}) };
    await logDelivery(supabase, v.estimateId, "sms", v.sms.to, result);
  }

  return outcome;
}

async function logDelivery(
  supabase: Awaited<ReturnType<typeof createClient>>,
  estimateId: string,
  channel: "email" | "sms",
  to: string,
  result: DeliveryResult,
) {
  if (result.status === "not_configured") return; // nothing happened — nothing to log
  await supabase.from("estimate_events").insert({
    estimate_id: estimateId,
    type: result.status === "sent" ? `${channel}_sent` : `${channel}_failed`,
    payload: { to, ...(result.status === "error" ? { error: result.message } : {}) },
  });
}

/**
 * A staff reply on the estimate chat (feature #3). Inserts the message, then
 * best-effort notifies the customer on BOTH channels: an SMS whose link opens
 * their estimate at the chat box, and an email that shows the message with a
 * Respond button. Delivery failures never lose the message — they're reported
 * back and logged on the activity feed, same as sending.
 */
export type ChatReplyResult = ActionResult & { delivery?: DeliveryOutcome };

export async function replyToEstimateChatAction(raw: unknown): Promise<ChatReplyResult> {
  const parsed = replyInput.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, kind: "invalid", message: parsed.error.issues[0]?.message ?? "That message isn't valid." };
  }
  const { estimateId, body, invoiceId, template } = parsed.data;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, kind: "error", message: "You don't have permission to do that." };
  // profiles has `name`, not `full_name` — asking for a column that does not exist made this read fail,
  // the dropped error read as "not staff", and Tom could not answer a customer's chat (22 Sep 2026).
  const { data: profile, error: profileErr } = await supabase.from("profiles").select("role, name").eq("id", user.id).single();
  if (profileErr) { reportError(profileErr, { where: "quote.replyToEstimateChat.profile" }); return { ok: false, kind: "error", message: `Couldn't check your login: ${profileErr.message}` }; }
  if (profile?.role !== "staff") return { ok: false, kind: "error", message: "You don't have permission to do that." };

  const authorName = (profile as { name?: string | null }).name || null;
  // The insert and the customer's text + email live in lib/estimates/chatReply
  // (Tom, 20 Sep) — the dock and an emailed reply post the same way.
  const r = await postStaffChatReply(supabase, { estimateId, body, authorName });
  if (!r.ok) return { ok: false, kind: "error", message: r.message };
  if (invoiceId) {
    // The message is posted; a failed log only costs the invoice's history line — reported, not fatal.
    const { data: logged, error: logErr } = await supabase.rpc("invoice_log_message", { p_invoice_id: invoiceId, p_template: template ?? "custom" });
    if (logErr || String(logged ?? "").startsWith("error:")) {
      reportError(logErr ?? new Error(String(logged)), { where: "quote.replyToEstimateChat.logMessage", extra: { invoiceId } });
    }
    revalidatePath("/invoicing");
  }
  return { ok: true, state: "sent", delivery: r.delivery };
}

// ---------------------------------------------------------------------------
// 3a close-out · staff-path account linking. The wizard links its saves;
// this links the BUILDER'S: whenever a staff save carries a contact email,
// the estimate joins the account chain through the same one identity rule
// (lib/accounts) — no more backfill re-runs. Best-effort by design: a save
// must never fail because linking hiccuped. Runs under the STAFF session —
// accounts/properties staff RLS is the authority.
const linkAccountInput = z.object({ estimateId: z.string().uuid() });

export async function linkEstimateAccountAction(raw: unknown): Promise<{ linked: boolean }> {
  const v = linkAccountInput.safeParse(raw);
  if (!v.success) return { linked: false };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { linked: false };

  const { data: est } = await supabase
    .from("estimates")
    .select("id, account_id, property_id, builder_state")
    .eq("id", v.data.estimateId)
    .maybeSingle();
  if (!est) return { linked: false };

  const bs = (est.builder_state ?? {}) as {
    contact?: { email?: string; phone?: string; first_name?: string; last_name?: string; company?: string };
    jobAddress?: { address?: string; city?: string; state?: string; postal?: string };
  };
  const email = bs.contact?.email?.trim().toLowerCase() ?? "";
  if (!email || !email.includes("@") || isTestEmail(email)) return { linked: false };

  try {
    const name =
      [bs.contact?.first_name, bs.contact?.last_name].filter(Boolean).join(" ").trim() ||
      bs.contact?.company?.trim() || null;
    const { accountId, propertyId } = await ensureAccountAndProperty(supabase, {
      email,
      name,
      phone: bs.contact?.phone ?? null,
      address: bs.jobAddress?.address
        ? { street: bs.jobAddress.address, suburb: bs.jobAddress.city ?? "", state: bs.jobAddress.state ?? "", postcode: bs.jobAddress.postal ?? "" }
        : undefined,
    });
    if (!accountId) return { linked: false };
    if (est.account_id === accountId && (propertyId == null || est.property_id === propertyId)) {
      return { linked: true }; // already current
    }
    const { error } = await supabase
      .from("estimates")
      .update({ account_id: accountId, property_id: propertyId ?? est.property_id })
      .eq("id", est.id);
    if (error) {
      // Accepted estimates are frozen — a refused relink is fine to leave.
      reportError(error, { where: "builder.accountLink", bestEffort: true });
      return { linked: false };
    }
    return { linked: true };
  } catch (err) {
    reportError(err, { where: "builder.accountLink", bestEffort: true });
    return { linked: false };
  }
}

/**
 * Tom, 16 Sep: add an option to an ACCEPTED job. One database call
 * (`estimate_add_option`, migration 20270149) moves the accepted total,
 * re-drafts a standing draft final invoice and merges the option's scope into
 * the work order and the painter's tick list. This turns its answer into a
 * sentence.
 */
const addOptionInput = z.object({ estimateId: z.string().uuid(), optionId: z.string().min(1).max(120) });
export type AddOptionResult = { ok: boolean; message: string };

export async function addAcceptedOptionAction(raw: unknown): Promise<AddOptionResult> {
  const v = addOptionInput.safeParse(raw);
  if (!v.success) return { ok: false, message: "Invalid request." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("estimate_add_option", {
    p_estimate_id: v.data.estimateId, p_option_id: v.data.optionId,
  });
  if (error) {
    reportError(error, { where: "estimate.addOption", extra: { estimateId: v.data.estimateId } });
    return {
      ok: false,
      message: /does not exist|schema cache/i.test(error.message)
        ? "Adding options after acceptance needs migration 20270149 run first."
        : error.message,
    };
  }
  const answer = String(data ?? "");
  if (answer.startsWith("ok:")) {
    revalidatePath("/quote");
    return {
      ok: true,
      message: answer.includes("no_work_order")
        ? "Added to the accepted total and the invoice — there is no work order on this job yet."
        : answer.startsWith("ok:already_selected")
          ? "Already on the job."
          : "Added — it is on the work order, the tick list, the accepted total and the final invoice.",
    };
  }
  const reason = answer.replace("error:", "");
  const wording: Record<string, string> = {
    not_staff: "You don't have permission to change an accepted job.",
    not_found: "That estimate no longer exists.",
    not_accepted: "Only an accepted estimate takes options this way — before acceptance the customer ticks them.",
    unknown_option: "That option isn't on the estimate the customer accepted.",
  };
  return { ok: false, message: wording[reason] ?? `That couldn't be added (${reason}).` };
}

// ---- leave a job out of the dashboard (20270184, Tom 20 Sep 2026) ----------------------------

const reportingExcludedInput = z.object({ estimateId: z.string().uuid(), excluded: z.boolean(), reason: z.string().max(200).optional() });

/**
 * A test job, or a duplicate, must not move a number on /home. Staff only;
 * the RPC checks. The estimate, its job and its invoices stay where they
 * are — only the dashboard stops counting them.
 */
export async function setReportingExcludedAction(raw: unknown): Promise<{ ok: true; excludedAt: string | null } | { ok: false; error: string }> {
  const v = reportingExcludedInput.safeParse(raw);
  if (!v.success) return { ok: false, error: "That request did not make sense." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("estimate_set_reporting_excluded", { p_estimate_id: v.data.estimateId, p_excluded: v.data.excluded, p_reason: v.data.reason ?? null });
  if (error) { reportError(error, { where: "quote.setReportingExcluded" }); return { ok: false, error: "Could not save that — try again." }; }
  if (data !== "ok") return { ok: false, error: data === "error:not_staff" ? "Staff only." : "That estimate could not be found." };
  return { ok: true, excludedAt: v.data.excluded ? new Date().toISOString() : null };
}

/**
 * Tom, 3 Dec 2026: "Online estimate (quote without a visit)" — the tick in the
 * builder's Job settings card. The column is server-owned; the one writer is
 * the staff-only definer RPC `estimate_set_online` (20270322).
 */
const onlineEstimateInput = z.object({ estimateId: z.string().uuid(), online: z.boolean() });

export async function setOnlineEstimateAction(raw: unknown): Promise<{ ok: true; online: boolean } | { ok: false; error: string }> {
  const v = onlineEstimateInput.safeParse(raw);
  if (!v.success) return { ok: false, error: "That request did not make sense." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("estimate_set_online", { p_estimate_id: v.data.estimateId, p_online: v.data.online });
  if (error) { reportError(error, { where: "quote.setOnlineEstimate" }); return { ok: false, error: "Could not save that — try again." }; }
  if (data !== "ok") return { ok: false, error: data === "error:not_staff" ? "Staff only." : "That estimate could not be found." };
  revalidatePath("/estimates");
  return { ok: true, online: v.data.online };
}

// ---------------------------------------------------------------------------
// Tom, 4 Oct 2026: the Contact modal's search bar. Runs on the server under
// the staff session (contacts RLS is the authority) because the table now
// holds every CRM customer (20270210) and is past the row cap a page load
// could carry. The `error` is kept and shown — an empty result must never be
// mistaken for "nobody by that name" when the read was refused.
const searchContactsInput = z.object({ q: z.string().max(80) });

export async function searchContactsAction(raw: unknown): Promise<{ ok: true; contacts: Contact[] } | { ok: false; message: string }> {
  const v = searchContactsInput.safeParse(raw);
  if (!v.success) return { ok: false, message: "That search isn't valid." };
  const filter = contactSearchOr(v.data.q);
  if (!filter) return { ok: true, contacts: [] };
  const supabase = await createClient();
  const { data, error } = await supabase.from("contacts").select("*").or(filter).order("last_name").order("first_name").limit(8);
  if (error) {
    reportError(error, { where: "quote.searchContacts" });
    return { ok: false, message: `Couldn't search Contacts: ${error.message}` };
  }
  return { ok: true, contacts: (data as Contact[] | null) ?? [] };
}


import type { SupabaseClient } from "@supabase/supabase-js";
import { buildEstimateEmailHtml, sendEmail, sendSms, type DeliveryResult } from "@/lib/messaging/send";
import { outcomeWord, sendAutomation, type DispatchOutcome } from "@/lib/automations/dispatch";
import { automationOn, normalisePhoneAU, renderTemplate } from "@/lib/messaging/config";
import { loadMessaging } from "@/lib/messaging/load";
import { isTestEmail } from "@/lib/accounts/identity";
import { siteUrl } from "@/lib/invoicing/pdf";
import { reportError } from "@/lib/monitoring/report";
import { emailLogoUrl } from "@/lib/messaging/logo";
import { suburbOnly } from "@/lib/scheduling/offers";
import { painterNotifyRecord, type NotifyRecord } from "@/lib/workorder/messageModel";

/**
 * Contractor notifications (Tom, 1 Sep #2). SERVER ONLY — service client.
 *
 * Three moments reach the painter's phone now: a job OFFER goes out (text +
 * email, 24h clock), a variation is RELEASED for their approval (text), and a
 * QUALITY CHECK FAILS (text). All best-effort behind after() — a lost text
 * never unwinds the thing it announces; the portal itself always shows the
 * same facts (home-page cards), so the SMS is a tap-saver, not the record.
 *
 * Phone: contractors.phone (20261223) — missing column, unset number or a
 * non-AU shape all degrade to "no text". Email: the login address through
 * auth.admin (contractors carry no email column — the sendInvoice rule).
 */

type ContractorContact = { phone: string | null; email: string | null; firstName: string };

export async function contactFor(service: SupabaseClient, contractorId: string): Promise<ContractorContact> {
  const { data, error } = await service
    .from("contractors")
    .select("profile_id, company_name, phone, profiles(name)")
    .eq("id", contractorId)
    .maybeSingle();
  // Pre-20261223 the phone column 42703s the select — retry without it.
  const row = (error
    ? ((await service.from("contractors").select("profile_id, company_name, profiles(name)").eq("id", contractorId).maybeSingle()).data)
    : data) as { profile_id: string | null; company_name: string | null; phone?: string | null; profiles: { name: string | null } | null } | null;
  if (!row) return { phone: null, email: null, firstName: "there" };

  let email: string | null = null;
  if (row.profile_id) {
    const { data: u } = await service.auth.admin.getUserById(row.profile_id);
    email = u?.user?.email ?? null;
  }
  const name = (row.profiles?.name || row.company_name || "").trim();
  return {
    phone: row.phone ? normalisePhoneAU(row.phone) : null,
    email,
    firstName: name.split(/\s+/)[0] || "there",
  };
}

/** One notification per fact — guarded by a wo_events row, the preStart rule. */
async function once(
  service: SupabaseClient,
  workOrderId: string,
  type: string,
  key: Record<string, string>,
): Promise<boolean> {
  const { data } = await service
    .from("wo_events").select("id, meta").eq("work_order_id", workOrderId).eq("type", type).limit(50);
  const seen = ((data ?? []) as { meta: Record<string, string> | null }[])
    .some((e) => Object.entries(key).every(([k, v]) => e.meta?.[k] === v));
  return !seen;
}

const record = (service: SupabaseClient, workOrderId: string, type: string, meta: Record<string, unknown>) =>
  service.from("wo_events").insert({ work_order_id: workOrderId, type, actor_kind: "system", meta });

/** "You have a job offer" — text + email, on send/reassign/re-offer. */
export async function notifyJobOffer(service: SupabaseClient, workOrderId: string, contractorId: string): Promise<void> {
  try {
    // Settings → Automations: "Job offer". Off = the portal still shows the
    // offer (the record), the painter just isn't pinged.
    const { messaging, company } = await loadMessaging(service);
    if (!automationOn(messaging, "contractor_offer")) {
      await record(service, workOrderId, "offer_notify_skipped", { contractor_id: contractorId, reason: "automation off" });
      return;
    }
    const { data: w } = await service
      .from("work_orders").select("wo_ref").eq("id", workOrderId).maybeSingle();
    const woRef = (w as { wo_ref?: string } | null)?.wo_ref ?? "a job";
    const c = await contactFor(service, contractorId);
    const link = `${siteUrl()}/portal/requests`;
    const companyName = company.name || "Paint Group";
    const vars = { first_name: c.firstName, company_name: companyName, wo_ref: woRef, link };
    const body = renderTemplate(messaging.offerSms, vars);

    // Through the dispatcher (Session 1): Text / Email / Both is the office's
    // choice; no mobile falls back to email and says so on the record.
    await sendAutomation(service, {
      key: "contractor_offer",
      to: { phone: c.phone, email: c.email && !isTestEmail(c.email) ? c.email : null },
      sms: { body },
      email: {
        subject: renderTemplate(messaging.offerEmailSubject, vars),
        html: buildEstimateEmailHtml({
          companyName,
          logoUrl: emailLogoUrl(company),
          intro: renderTemplate(messaging.offerEmailIntro, vars),
          link,
          buttonLabel: "Open your portal",
        }),
      },
      ctx: { workOrderId, kind: "offer" },
      contractorId,
    });
    await record(service, workOrderId, "offer_notified", { contractor_id: contractorId, wo_ref: woRef });
  } catch (e) {
    reportError(e, { where: "notify.jobOffer", extra: { workOrderId } });
  }
}

/**
 * Employed painters (Session 2): "you're on a job — tap Accept", "your dates
 * changed — accept again", "you're off this job". Text + email for the
 * assignment, text for the other two. Best-effort like every painter ping:
 * the assignment is already in their calendar, this is the tap-saver.
 */
export async function notifyAssignment(
  service: SupabaseClient,
  assignmentId: string,
  kind: "assigned" | "dates_changed" | "released",
): Promise<void> {
  try {
    const { data, error } = await service
      .from("wo_assignments")
      .select("id, contractor_id, work_order_id, start_date, end_date, work_orders(wo_ref, wo_snapshot)")
      .eq("id", assignmentId)
      .maybeSingle();
    if (error) throw error;
    const a = data as {
      id: string; contractor_id: string; work_order_id: string; start_date: string; end_date: string;
      work_orders: { wo_ref: string; wo_snapshot: { jobAddress?: string } | null } | null;
    } | null;
    if (!a?.work_orders) return;

    const key = kind === "assigned" ? "employee_assigned" : kind === "dates_changed" ? "employee_dates_changed" : "employee_released";
    const { messaging, company } = await loadMessaging(service);
    if (!automationOn(messaging, key)) {
      await record(service, a.work_order_id, "assignment_notify_skipped", { assignment_id: a.id, kind, reason: "automation off" });
      return;
    }
    const c = await contactFor(service, a.contractor_id);
    const link = `${siteUrl()}/portal/jobs/${a.work_order_id}`;
    const dmy = (iso: string) => iso.split("-").reverse().join("/");
    const dates = a.start_date === a.end_date ? dmy(a.start_date) : `${dmy(a.start_date)} → ${dmy(a.end_date)}`;
    const companyName = company.name || "Paint Group";
    const vars = {
      first_name: c.firstName, company_name: companyName, wo_ref: a.work_orders.wo_ref,
      address: a.work_orders.wo_snapshot?.jobAddress ?? "", start_date: dmy(a.start_date), dates, link,
    };
    const smsTemplate = kind === "assigned" ? messaging.assignmentSms
      : kind === "dates_changed" ? messaging.assignmentDatesChangedSms : messaging.assignmentReleasedSms;

    await sendAutomation(service, {
      key,
      to: { phone: c.phone, email: c.email && !isTestEmail(c.email) ? c.email : null },
      sms: { body: renderTemplate(smsTemplate, vars) },
      ...(kind === "assigned" ? {
        email: {
          subject: renderTemplate(messaging.assignmentEmailSubject, vars),
          html: buildEstimateEmailHtml({
            companyName,
            logoUrl: emailLogoUrl(company),
            intro: renderTemplate(messaging.assignmentEmailIntro, vars),
            link,
            buttonLabel: "Open your work order",
          }),
        },
      } : {}),
      ctx: { workOrderId: a.work_order_id, kind: "assignment" },
      contractorId: a.contractor_id,
    });
    await record(service, a.work_order_id, "assignment_notified", { assignment_id: a.id, contractor_id: a.contractor_id, kind });
  } catch (e) {
    reportError(e, { where: "notify.assignment", extra: { assignmentId, kind } });
  }
}

/**
 * What a painter notification came to, in the office's words — the job page's
 * "Remind the painter" shows it. "notified" is the only outcome that writes
 * the once-guard event; a painter with nobody to reach is RECORDED as skipped
 * (event `<type>_skipped`, with the reason), never marked notified — that is
 * how 12A Cavell Court showed "notified" over no message at all (7 Oct 2026).
 */
export type PainterNotifyOutcome =
  | { outcome: "notified"; channels: string[] }
  | { outcome: "skipped"; reason: string }
  | { outcome: "already" }
  | { outcome: "not_applicable" };

async function recordOutcome(
  service: SupabaseClient, workOrderId: string, type: string, meta: Record<string, unknown>, d: DispatchOutcome,
): Promise<PainterNotifyOutcome> {
  if (d.outcome === "sent" || d.outcome === "pending" || d.outcome === "held") {
    const channels = d.outcome === "sent" ? d.channels : ["queued"];
    await record(service, workOrderId, type, { ...meta, channels });
    return { outcome: "notified", channels };
  }
  const reason = d.outcome === "nobody" ? d.detail : d.outcome === "off" ? "The automation is switched off." : d.outcome === "error" ? d.message : "Nothing went out.";
  await record(service, workOrderId, `${type}_skipped`, { ...meta, reason });
  return { outcome: "skipped", reason };
}

/** "A variation is approved and waiting for you" — text + email, once per variation (or again, from the job page). */
export async function notifyVariationReleased(
  service: SupabaseClient, variationId: string, opts: { force?: boolean } = {},
): Promise<PainterNotifyOutcome> {
  try {
    const { data: v } = await service
      .from("wo_variations")
      .select("id, status, released_at, credit, work_order_id, work_orders(wo_ref, contractor_id)")
      .eq("id", variationId)
      .maybeSingle();
    const row = v as {
      id: string; status: string; released_at: string | null; credit: boolean;
      work_order_id: string; work_orders: { wo_ref: string; contractor_id: string | null } | null;
    } | null;
    if (!row?.work_orders?.contractor_id || row.status !== "customer_approved" || !row.released_at) return { outcome: "not_applicable" };
    if (!opts.force && !(await once(service, row.work_order_id, "variation_release_notified", { variation_id: row.id }))) return { outcome: "already" };
    const { messaging, company } = await loadMessaging(service);
    if (!automationOn(messaging, "contractor_variation_released")) return { outcome: "skipped", reason: "The automation is switched off." };

    const c = await contactFor(service, row.work_orders.contractor_id);
    const link = `${siteUrl()}/portal/jobs/${row.work_order_id}`;
    const companyName = company.name || "Paint Group";
    const vars = {
      first_name: c.firstName, company_name: companyName, wo_ref: row.work_orders.wo_ref,
      action: row.credit ? "acknowledge" : "approve", link,
    };
    const d = await sendAutomation(service, {
      key: "contractor_variation_released",
      to: { phone: c.phone, email: c.email && !isTestEmail(c.email) ? c.email : null },
      sms: { body: renderTemplate(messaging.variationReleasedSms, vars) },
      email: {
        subject: renderTemplate(messaging.variationReleasedEmailSubject, vars),
        html: buildEstimateEmailHtml({
          companyName, logoUrl: emailLogoUrl(company),
          intro: renderTemplate(messaging.variationReleasedEmailIntro, vars),
          link, buttonLabel: "Open the job",
        }),
      },
      ctx: { workOrderId: row.work_order_id, kind: "variation_released" }, contractorId: row.work_orders.contractor_id,
    });
    return await recordOutcome(service, row.work_order_id, "variation_release_notified", { variation_id: row.id, again: !!opts.force }, d);
  } catch (e) {
    reportError(e, { where: "notify.variationReleased", extra: { variationId } });
    return { outcome: "skipped", reason: "Something went wrong sending it — the error monitor has it." };
  }
}

/**
 * Tom, 12 Nov 2026: "press one button and it send another text to the crew to
 * update" — the PC Command "Nothing ticked in N days" card. Every painter on
 * the job (the contractor and any crew not released) gets the same "update
 * your work order" text the reminder sweep sends (the same automation, its
 * switch and its wording), once per press. The outcome per painter is written
 * on the job as `quiet_site_nudged`.
 */
/** `sent` counts painters whose text went through the send (or was queued by it). */
export type QuietSiteNudge = { sent: number; painters: number; outcomes: Record<string, string>; reason?: string };

export async function notifyQuietSiteNudge(service: SupabaseClient, workOrderId: string, now = new Date()): Promise<QuietSiteNudge> {
  const { data: wo, error: woErr } = await service
    .from("work_orders").select("id, wo_ref, contractor_id, wo_snapshot").eq("id", workOrderId).maybeSingle();
  if (woErr) throw woErr;
  const job = wo as { id: string; wo_ref: string; contractor_id: string | null; wo_snapshot: { jobAddress?: string | null } | null } | null;
  if (!job) return { sent: 0, painters: 0, outcomes: {}, reason: "The job wasn't found." };

  const { data: asg, error: asgErr } = await service
    .from("wo_assignments").select("contractor_id").eq("work_order_id", workOrderId).neq("status", "released");
  if (asgErr) throw asgErr;
  const painters = new Set<string>(((asg ?? []) as { contractor_id: string }[]).map((r) => r.contractor_id));
  if (job.contractor_id) painters.add(job.contractor_id);
  if (painters.size === 0) return { sent: 0, painters: 0, outcomes: {}, reason: "Nobody is on the job to text." };

  const { messaging, company } = await loadMessaging(service);
  const link = `${siteUrl()}/portal/jobs/${job.id}`;
  const outcomes: Record<string, string> = {};
  let sent = 0;
  for (const contractorId of painters) {
    const c = await contactFor(service, contractorId);
    const body = renderTemplate(messaging.contractorJobUpdateSms, {
      first_name: c.firstName, company_name: company.name || "Paint Group", wo_ref: job.wo_ref,
      suburb: job.wo_snapshot?.jobAddress ? suburbOnly(job.wo_snapshot.jobAddress) : job.wo_ref, day_label: "today", link,
    });
    const d = await sendAutomation(service, {
      key: "contractor_job_update_reminder", to: { phone: c.phone }, sms: { body },
      ctx: { workOrderId: job.id, kind: "job_update_reminder" }, contractorId, now,
    });
    // The provider's answer when it went, the dispatch decision when it didn't
    // (off, nobody, queued for approval or quiet hours).
    outcomes[contractorId] = d.outcome === "sent" ? (d.results.sms?.status ?? "sent") : d.outcome;
    if (d.outcome === "sent" || d.outcome === "pending" || d.outcome === "held") sent += 1;
  }
  const ev = await record(service, job.id, "quiet_site_nudged", { outcomes, painters: painters.size });
  if (ev.error) throw ev.error;
  const reason = sent > 0 ? undefined
    : Object.values(outcomes).every((o) => o === "off") ? "The update-reminder text is switched off in Automations."
    : Object.values(outcomes).some((o) => o === "error") ? "The text didn't go — the error monitor has it."
    : "No painter on the job has a mobile number on file.";
  return { sent, painters: painters.size, outcomes, reason };
}

/**
 * Tom, 13 Oct 2026: the office changed the contractor's hourly RATE on a job
 * the painter already has — it waits on their Accept (work_orders.pay_change_*,
 * 20270254). The same automation and wording as a variation waiting on them;
 * once per change sent.
 */
export async function notifyPayChangeSent(service: SupabaseClient, estimateId: string): Promise<PainterNotifyOutcome> {
  try {
    const { data, error } = await service
      .from("work_orders").select("id, wo_ref, contractor_id, pay_change_sent_at")
      .eq("estimate_id", estimateId).maybeSingle();
    if (error) throw error;
    const wo = data as { id: string; wo_ref: string; contractor_id: string | null; pay_change_sent_at: string | null } | null;
    if (!wo?.contractor_id || !wo.pay_change_sent_at) return { outcome: "not_applicable" };
    if (!(await once(service, wo.id, "pay_change_notified", { sent_at: wo.pay_change_sent_at }))) return { outcome: "already" };
    const { messaging, company } = await loadMessaging(service);
    if (!automationOn(messaging, "contractor_variation_released")) return { outcome: "skipped", reason: "The automation is switched off." };

    const c = await contactFor(service, wo.contractor_id);
    const link = `${siteUrl()}/portal/jobs/${wo.id}`;
    const companyName = company.name || "Paint Group";
    const vars = { first_name: c.firstName, company_name: companyName, wo_ref: wo.wo_ref, action: "approve", link };
    const d = await sendAutomation(service, {
      key: "contractor_variation_released",
      to: { phone: c.phone, email: c.email && !isTestEmail(c.email) ? c.email : null },
      sms: { body: renderTemplate(messaging.variationReleasedSms, vars) },
      email: {
        subject: renderTemplate(messaging.variationReleasedEmailSubject, vars),
        html: buildEstimateEmailHtml({
          companyName, logoUrl: emailLogoUrl(company),
          intro: renderTemplate(messaging.variationReleasedEmailIntro, vars),
          link, buttonLabel: "Open the job",
        }),
      },
      ctx: { workOrderId: wo.id, kind: "pay_change" }, contractorId: wo.contractor_id,
    });
    return await recordOutcome(service, wo.id, "pay_change_notified", { sent_at: wo.pay_change_sent_at }, d);
  } catch (e) {
    reportError(e, { where: "notify.payChangeSent", extra: { estimateId } });
    return { outcome: "skipped", reason: "Something went wrong sending it — the error monitor has it." };
  }
}

/**
 * "The customer approved a change — it's on your job" (Tom, 24 Sep 2026).
 * A change from the REVISION working scope lands contractor_accepted at the
 * customer's signature whether or not a painter is on the job (20270195);
 * a contractor who has the job is told, not asked. Once per change; a
 * painter-raised variation (no revision_block_ref) is the release path's.
 */
export async function notifyVariationAddedToJob(service: SupabaseClient, variationId: string): Promise<PainterNotifyOutcome> {
  try {
    const { data: v, error: vErr } = await service
      .from("wo_variations")
      .select("id, status, credit, revision_block_ref, contractor_delta_cents, needs_manual_deduction, work_order_id, work_orders(wo_ref, contractor_id)")
      .eq("id", variationId)
      .maybeSingle();
    if (vErr) throw vErr;
    const row = v as {
      id: string; status: string; credit: boolean; revision_block_ref: string | null;
      contractor_delta_cents: number | null; needs_manual_deduction: boolean | null;
      work_order_id: string; work_orders: { wo_ref: string; contractor_id: string | null } | null;
    } | null;
    if (!row?.work_orders?.contractor_id || !row.revision_block_ref || row.status !== "contractor_accepted") return { outcome: "not_applicable" };
    if (await isEmployeePainter(service, row.work_orders.contractor_id)) return { outcome: "not_applicable" }; // employees hear it in their own words
    if (!(await once(service, row.work_order_id, "variation_added_notified", { variation_id: row.id }))) return { outcome: "already" };
    const { messaging, company } = await loadMessaging(service);
    if (!automationOn(messaging, "contractor_variation_added")) return { outcome: "skipped", reason: "The automation is switched off." };

    const c = await contactFor(service, row.work_orders.contractor_id);
    const link = `${siteUrl()}/portal/jobs/${row.work_order_id}`;
    const cents = Math.abs(row.contractor_delta_cents ?? 0);
    const money = "$" + (cents / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const payLine = cents === 0 || row.needs_manual_deduction ? "" : row.credit ? ` — ${money} comes off your payment` : ` — ${money} added to your payment`;
    const companyName = company.name || "Paint Group";
    const vars = { first_name: c.firstName, company_name: companyName, wo_ref: row.work_orders.wo_ref, pay_line: payLine, link };
    const d = await sendAutomation(service, {
      key: "contractor_variation_added",
      to: { phone: c.phone, email: c.email && !isTestEmail(c.email) ? c.email : null },
      sms: { body: renderTemplate(messaging.variationAddedSms, vars) },
      email: {
        subject: renderTemplate(messaging.variationAddedEmailSubject, vars),
        html: buildEstimateEmailHtml({
          companyName, logoUrl: emailLogoUrl(company),
          intro: renderTemplate(messaging.variationAddedEmailIntro, vars),
          link, buttonLabel: "Open the job",
        }),
      },
      ctx: { workOrderId: row.work_order_id, kind: "variation_added" }, contractorId: row.work_orders.contractor_id,
    });
    return await recordOutcome(service, row.work_order_id, "variation_added_notified", { variation_id: row.id }, d);
  } catch (e) {
    reportError(e, { where: "notify.variationAddedToJob", extra: { variationId } });
    return { outcome: "skipped", reason: "Something went wrong sending it — the error monitor has it." };
  }
}

/**
 * "Your variation isn't going ahead" — the office's reply, text + email (Tom,
 * 8 Oct 2026: "a button … to reject a variation, with a reply box which sends
 * a message back to the contractor"). The reply is the staff member's own
 * words, so this is a MANUAL send: straight through sendSms/sendEmail (both
 * record a `messages` row with the sender), never the automation dispatcher —
 * no switch, quiet hours or cap stands between the office and their reply.
 *
 * Who hears it: the painter who RAISED it (contractors.profile_id = raised_by);
 * failing that, the job's painter. The outcome is recorded on the job the
 * Cavell Court way — `variation_rejected_notified` {channels} only when a
 * channel actually sent, else `variation_rejected_notified_skipped` {reason}.
 */
export async function notifyVariationRejected(
  service: SupabaseClient, variationId: string, actorProfileId: string | null,
): Promise<PainterNotifyOutcome & { painter?: string }> {
  let workOrderId: string | null = null;
  try {
    const { data: v, error: vErr } = await service
      .from("wo_variations")
      .select("id, status, comment, office_rejected_at, office_reject_note, raised_by, work_order_id, work_orders(wo_ref, contractor_id)")
      .eq("id", variationId).maybeSingle();
    if (vErr) throw vErr;
    const row = v as {
      id: string; status: string; comment: string; office_rejected_at: string | null; office_reject_note: string;
      raised_by: string | null; work_order_id: string; work_orders: { wo_ref: string; contractor_id: string | null } | null;
    } | null;
    if (!row?.work_orders || row.status !== "declined" || !row.office_rejected_at) return { outcome: "not_applicable" };
    workOrderId = row.work_order_id;

    let contractorId: string | null = null;
    if (row.raised_by) {
      const { data: raiser, error: rErr } = await service.from("contractors").select("id").eq("profile_id", row.raised_by).maybeSingle();
      if (rErr) throw rErr;
      contractorId = (raiser as { id: string } | null)?.id ?? null;
    }
    contractorId = contractorId ?? row.work_orders.contractor_id;
    const meta = { variation_id: row.id };
    if (!contractorId) {
      return await recordSkip(service, row.work_order_id, meta, "No painter on this job to tell.");
    }

    const c = await contactFor(service, contractorId);
    const email = c.email && !isTestEmail(c.email) ? c.email : null;
    if (!c.phone && !email) {
      return { ...(await recordSkip(service, row.work_order_id, { ...meta, contractor_id: contractorId }, `${c.firstName === "there" ? "The painter" : c.firstName} has no mobile or email on file.`)), painter: c.firstName };
    }
    const { company } = await loadMessaging(service);
    const companyName = company.name || "Paint Group";
    const link = `${siteUrl()}/portal/jobs/${row.work_order_id}`;
    const what = row.comment.trim() ? `“${row.comment.trim().slice(0, 140)}${row.comment.trim().length > 140 ? "…" : ""}”` : "your variation";
    const ctx = { workOrderId: row.work_order_id, kind: "variation_rejected", actorProfileId };

    const results: Partial<Record<"sms" | "email", DeliveryResult>> = {};
    if (c.phone) {
      results.sms = await sendSms({
        to: c.phone, ctx,
        body: `${companyName}: your variation on ${row.work_orders.wo_ref} isn't going ahead. The office says: ${row.office_reject_note} ${link}`,
      });
    }
    if (email) {
      results.email = await sendEmail({
        to: email, ctx, replyTo: company.email || undefined,
        subject: `Your variation on ${row.work_orders.wo_ref} isn't going ahead`,
        html: buildEstimateEmailHtml({
          companyName, logoUrl: emailLogoUrl(company),
          intro: `Hi ${c.firstName},\n\nThanks for raising ${what} on ${row.work_orders.wo_ref}. The office has looked at it and it isn't going ahead.\n\nThe office says:\n${row.office_reject_note}`,
          link, buttonLabel: "Open the job",
        }),
      });
    }
    const sent = (Object.entries(results) as ["sms" | "email", DeliveryResult][]).filter(([, r]) => r.status === "sent").map(([ch]) => ch);
    const statuses = Object.fromEntries(Object.entries(results).map(([ch, r]) => [ch, r.status]));
    if (sent.length > 0) {
      const { error } = await service.from("wo_events").insert({
        work_order_id: row.work_order_id, type: "variation_rejected_notified", actor_kind: "system",
        meta: { ...meta, contractor_id: contractorId, channels: sent, statuses },
      });
      if (error) reportError(error, { where: "notify.variationRejected.record" });
      return { outcome: "notified", channels: sent, painter: c.firstName };
    }
    const why = Object.entries(results).map(([ch, r]) => {
      const label = ch === "sms" ? "Text" : "Email";
      return r.status === "not_configured" ? `${label}: not set up on this server`
        : r.status === "suppressed" || r.status === "error" ? `${label}: ${r.message}` : `${label}: ${r.status}`;
    }).join(" · ");
    for (const r of Object.values(results)) if (r?.status === "error") reportError(new Error(r.message), { where: "notify.variationRejected.send" });
    return { ...(await recordSkip(service, row.work_order_id, { ...meta, contractor_id: contractorId, statuses }, `Nothing went out — ${why}.`)), painter: c.firstName };
  } catch (e) {
    reportError(e, { where: "notify.variationRejected", extra: { variationId } });
    const reason = "Something went wrong sending it — the error monitor has it.";
    if (workOrderId) return recordSkip(service, workOrderId, { variation_id: variationId }, reason);
    return { outcome: "skipped", reason };
  }
}

async function recordSkip(
  service: SupabaseClient, workOrderId: string, meta: Record<string, unknown>, reason: string,
): Promise<PainterNotifyOutcome> {
  const { error } = await service.from("wo_events").insert({
    work_order_id: workOrderId, type: "variation_rejected_notified_skipped", actor_kind: "system", meta: { ...meta, reason },
  });
  if (error) reportError(error, { where: "notify.variationRejected.recordSkip" });
  return { outcome: "skipped", reason };
}

/**
 * "New message from Paint Group about <job ref, suburb>" (Tom, 9 Oct 2026) —
 * the office wrote in a project's Messages box. Through the dispatcher (the
 * office's Text / Email / Both, sending hours), with the outcome RECORDED, not
 * the attempt: the message row carries what telling the painter came to in
 * words (notify_status / notify_detail, shown under the message on the job
 * page), and the job's log gets `message_notified` {channels} only when a
 * channel actually sent, else `message_notified_skipped` {reason}.
 *
 * One per burst: wo_message_post decides under the thread's lock and stamps a
 * message inside the window 'batched' — this is never called for those. A
 * telling that came to nothing hands the burst clock back, so the office's
 * next message tries again rather than being "covered" by a text that never
 * went.
 */
export async function notifyPainterMessage(service: SupabaseClient, messageId: string): Promise<NotifyRecord> {
  let where: { workOrderId: string; threadId: string; pingedAt: string } | null = null;
  const settle = async (rec: NotifyRecord, meta: Record<string, unknown>): Promise<NotifyRecord> => {
    const { error } = await service.from("wo_messages").update({ notify_status: rec.status, notify_detail: rec.detail }).eq("id", messageId);
    if (error) reportError(error, { where: "notify.painterMessage.recordMessage", extra: { messageId } });
    if (!where) return rec;
    const told = rec.status === "sent" || rec.status === "queued";
    const result = rec.status;
    const ev = await service.from("wo_events").insert({
      work_order_id: where.workOrderId,
      type: told ? "message_notified" : "message_notified_skipped",
      actor_kind: "system",
      meta: { message_id: messageId, thread_id: where.threadId, result, detail: rec.detail, ...meta },
    });
    if (ev.error) reportError(ev.error, { where: "notify.painterMessage.recordEvent", extra: { messageId } });
    if ((rec.status === "skipped" || rec.status === "off") && where.pingedAt) {
      const back = await service.from("wo_message_threads").update({ painter_pinged_at: null })
        .eq("id", where.threadId).eq("painter_pinged_at", where.pingedAt);
      if (back.error) reportError(back.error, { where: "notify.painterMessage.releaseBurst", extra: { messageId } });
    }
    return rec;
  };
  try {
    const { data, error } = await service
      .from("wo_messages")
      .select("id, author_kind, body, photo_paths, created_at, notify_status, wo_message_threads(id, work_order_id, contractor_id, painter_pinged_at, work_orders(wo_ref, wo_snapshot))")
      .eq("id", messageId).maybeSingle();
    if (error) throw error;
    const m = data as {
      id: string; author_kind: string; body: string; photo_paths: string[]; created_at: string; notify_status: string | null;
      wo_message_threads: {
        id: string; work_order_id: string; contractor_id: string; painter_pinged_at: string | null;
        work_orders: { wo_ref: string; wo_snapshot: { jobAddress?: string } | null } | null;
      } | null;
    } | null;
    const t = m?.wo_message_threads;
    if (!m || !t?.work_orders) return { status: "skipped", detail: "Not sent — the message could not be found." };
    if (m.author_kind !== "staff" || m.notify_status === "batched") return { status: "skipped", detail: "" };
    where = { workOrderId: t.work_order_id, threadId: t.id, pingedAt: t.painter_pinged_at ?? "" };

    const { messaging, company } = await loadMessaging(service);
    const c = await contactFor(service, t.contractor_id);
    const companyName = company.name || "Paint Group";
    const suburb = suburbOnly(t.work_orders.wo_snapshot?.jobAddress);
    const link = `${siteUrl()}/portal/jobs/${t.work_order_id}#messages`;
    const photos = m.photo_paths.length;
    const message = [m.body.trim(), photos ? `(${photos} photo${photos === 1 ? "" : "s"} attached)` : ""].filter(Boolean).join(" ");
    const vars = { first_name: c.firstName, company_name: companyName, wo_ref: t.work_orders.wo_ref, suburb, message, link };
    const d = await sendAutomation(service, {
      key: "contractor_message",
      to: { phone: c.phone, email: c.email && !isTestEmail(c.email) ? c.email : null },
      sms: { body: renderTemplate(messaging.painterMessageSms, vars) },
      email: {
        subject: renderTemplate(messaging.painterMessageEmailSubject, vars),
        replyTo: company.email || undefined,
        html: buildEstimateEmailHtml({
          companyName, logoUrl: emailLogoUrl(company),
          intro: renderTemplate(messaging.painterMessageEmailIntro, vars),
          link, buttonLabel: "Read and reply",
        }),
      },
      ctx: { workOrderId: t.work_order_id, kind: "painter_message" },
      contractorId: t.contractor_id,
    });
    for (const r of d.outcome === "sent" ? Object.values(d.results) : []) {
      if (r?.status === "error") reportError(new Error(r.message), { where: "notify.painterMessage.send", bestEffort: true, extra: { messageId } });
    }
    return await settle(painterNotifyRecord(d, c.firstName), { contractor_id: t.contractor_id, outcome: outcomeWord(d) });
  } catch (e) {
    reportError(e, { where: "notify.painterMessage", extra: { messageId } });
    return settle({ status: "skipped", detail: "Not sent — something went wrong sending it; the error monitor has it." }, {});
  }
}

/** "Areas need rectifying" — text after a failed quality check, once per check. */
export async function notifyQaFail(service: SupabaseClient, checkId: string): Promise<void> {
  try {
    const { data: q } = await service
      .from("wo_qa_checks")
      .select("id, result, work_order_id, work_orders(wo_ref, contractor_id)")
      .eq("id", checkId)
      .maybeSingle();
    const row = q as {
      id: string; result: string | null; work_order_id: string;
      work_orders: { wo_ref: string; contractor_id: string | null } | null;
    } | null;
    if (!row?.work_orders?.contractor_id || row.result !== "fail") return;
    if (!(await once(service, row.work_order_id, "qa_fail_notified", { check_id: row.id }))) return;
    const { messaging, company } = await loadMessaging(service);
    if (!automationOn(messaging, "contractor_qa_fail")) return;

    const c = await contactFor(service, row.work_orders.contractor_id);
    const link = `${siteUrl()}/portal/jobs/${row.work_order_id}`;
    const body = renderTemplate(messaging.qaFailSms, {
      company_name: company.name || "Paint Group", wo_ref: row.work_orders.wo_ref, link,
    });
    await sendAutomation(service, {
      key: "contractor_qa_fail", to: { phone: c.phone }, sms: { body },
      ctx: { workOrderId: row.work_order_id, kind: "qa_fail" }, contractorId: row.work_orders.contractor_id,
    });

    await record(service, row.work_order_id, "qa_fail_notified", { check_id: row.id });
  } catch (e) {
    reportError(e, { where: "notify.qaFail", extra: { checkId } });
  }
}

// ---- Employed painters, Session 7 (brief §3.9) ------------------------------

const dmy = (iso: string) => iso.split("-").reverse().join("/");

/** Is this painter an employee? Read once per send; a missing column reads as contractor. */
async function isEmployeePainter(service: SupabaseClient, contractorId: string): Promise<boolean> {
  const { data, error } = await service.from("contractors").select("employment_type").eq("id", contractorId).maybeSingle();
  if (error) throw error;
  return (data as { employment_type?: string } | null)?.employment_type === "employee";
}

/** "You're now the lead painter" — text to the new lead, once per change. */
export async function notifyLeadChanged(service: SupabaseClient, workOrderId: string, contractorId: string): Promise<void> {
  try {
    if (!(await isEmployeePainter(service, contractorId))) return;
    const { data, error } = await service.from("work_orders").select("wo_ref, wo_snapshot").eq("id", workOrderId).maybeSingle();
    if (error) throw error;
    const wo = data as { wo_ref: string; wo_snapshot: { jobAddress?: string } | null } | null;
    if (!wo) return;
    const stamp = new Date().toISOString().slice(0, 13); // once per painter per hour — a double tap is one text
    if (!(await once(service, workOrderId, "lead_changed_notified", { contractor_id: contractorId, hour: stamp }))) return;
    const { messaging, company } = await loadMessaging(service);
    if (!automationOn(messaging, "employee_lead_changed")) return;
    const c = await contactFor(service, contractorId);
    const link = `${siteUrl()}/portal/jobs/${workOrderId}`;
    const body = renderTemplate(messaging.leadChangedSms, {
      first_name: c.firstName, company_name: company.name || "Paint Group", wo_ref: wo.wo_ref,
      address: wo.wo_snapshot?.jobAddress ?? "", link,
    });
    await sendAutomation(service, {
      key: "employee_lead_changed", to: { phone: c.phone }, sms: { body },
      ctx: { workOrderId, kind: "lead_changed" }, contractorId,
    });
    await record(service, workOrderId, "lead_changed_notified", { contractor_id: contractorId, hour: stamp });
  } catch (e) {
    reportError(e, { where: "notify.leadChanged", extra: { workOrderId, contractorId } });
  }
}

/**
 * "The customer approved a change" — to EVERY employed painter on the job,
 * hours only (the contractor's variation text carries "approve it", which an
 * employee never does — the trigger accepted it for them). Once per painter.
 */
export async function notifyEmployeeVariationApproved(service: SupabaseClient, variationId: string): Promise<void> {
  try {
    const { data: v, error: vErr } = await service
      .from("wo_variations").select("id, status, est_hours, work_order_id, work_orders(wo_ref)")
      .eq("id", variationId).maybeSingle();
    if (vErr) throw vErr;
    const row = v as { id: string; status: string; est_hours: number | string | null; work_order_id: string; work_orders: { wo_ref: string } | null } | null;
    if (!row?.work_orders || !["customer_approved", "contractor_accepted"].includes(row.status)) return;
    const { data: crew, error: crewErr } = await service
      .from("wo_assignments").select("contractor_id, contractors!inner(employment_type)")
      .eq("work_order_id", row.work_order_id).neq("status", "released").eq("contractors.employment_type", "employee");
    if (crewErr) throw crewErr;
    const painters = [...new Set(((crew ?? []) as { contractor_id: string }[]).map((a) => a.contractor_id))];
    if (painters.length === 0) return;
    const { messaging, company } = await loadMessaging(service);
    if (!automationOn(messaging, "employee_variation_approved")) return;
    const hours = Number(row.est_hours ?? 0);
    const link = `${siteUrl()}/portal/jobs/${row.work_order_id}`;
    for (const contractorId of painters) {
      if (!(await once(service, row.work_order_id, "employee_variation_notified", { variation_id: row.id, contractor_id: contractorId }))) continue;
      const c = await contactFor(service, contractorId);
      const body = renderTemplate(messaging.employeeVariationApprovedSms, {
        first_name: c.firstName, company_name: company.name || "Paint Group", wo_ref: row.work_orders.wo_ref,
        hours_line: hours > 0 ? ` — ${hours} hr${hours === 1 ? "" : "s"} added` : "", link,
      });
      await sendAutomation(service, {
        key: "employee_variation_approved", to: { phone: c.phone }, sms: { body },
        ctx: { workOrderId: row.work_order_id, kind: "variation_approved_employee" }, contractorId,
      });
      await record(service, row.work_order_id, "employee_variation_notified", { variation_id: row.id, contractor_id: contractorId });
    }
  } catch (e) {
    reportError(e, { where: "notify.employeeVariationApproved", extra: { variationId } });
  }
}

/** "Your expense claim was approved / rejected" — text, once per decision. */
export async function notifyExpenseDecided(service: SupabaseClient, expenseId: string): Promise<void> {
  try {
    const { data, error } = await service
      .from("contractor_expenses").select("id, status, amount_cents, contractor_id, work_order_id, work_orders(wo_ref)")
      .eq("id", expenseId).maybeSingle();
    if (error) throw error;
    const row = data as {
      id: string; status: string; amount_cents: number; contractor_id: string; work_order_id: string;
      work_orders: { wo_ref: string } | null;
    } | null;
    if (!row?.work_orders || !["approved", "rejected"].includes(row.status)) return;
    if (!(await once(service, row.work_order_id, "expense_decided_notified", { expense_id: row.id, status: row.status }))) return;
    const { messaging, company } = await loadMessaging(service);
    if (!automationOn(messaging, "expense_decided")) return;
    const c = await contactFor(service, row.contractor_id);
    const body = renderTemplate(messaging.expenseDecidedSms, {
      first_name: c.firstName, company_name: company.name || "Paint Group",
      amount: "$" + (row.amount_cents / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      wo_ref: row.work_orders.wo_ref, decision: row.status,
      // Rejections carry no note on the claim today; the portal shows the status.
      reason_line: "",
    });
    await sendAutomation(service, {
      key: "expense_decided", to: { phone: c.phone }, sms: { body },
      ctx: { workOrderId: row.work_order_id, kind: "expense_decided" }, contractorId: row.contractor_id,
    });
    await record(service, row.work_order_id, "expense_decided_notified", { expense_id: row.id, status: row.status });
  } catch (e) {
    reportError(e, { where: "notify.expenseDecided", extra: { expenseId } });
  }
}

/**
 * "Your invoice was declined / cancelled — here is why" (Tom, 11 Dec 2026) —
 * text, once per time the office sends an invoice back. The reason is the
 * office's note on the row (contractor_invoice_return); it goes to the painter
 * only, never into wo_events.
 */
export async function notifyInvoiceReturned(service: SupabaseClient, contractorInvoiceId: string): Promise<void> {
  try {
    const { data, error } = await service
      .from("contractor_invoices")
      .select("id, number, status, returned_at, returned_by, return_action, return_reason, contractor_id, work_order_id, is_demo, work_orders(wo_ref)")
      .eq("id", contractorInvoiceId).maybeSingle();
    if (error) throw error;
    const row = data as {
      id: string; number: string | null; status: string; returned_at: string | null; returned_by: string | null;
      return_action: string | null; return_reason: string; contractor_id: string; work_order_id: string; is_demo: boolean;
      work_orders: { wo_ref: string } | null;
    } | null;
    if (!row?.work_orders || row.is_demo || row.status !== "draft" || row.returned_by !== "office" || !row.returned_at) return;
    const key = { contractor_invoice_id: row.id, returned_at: row.returned_at };
    if (!(await once(service, row.work_order_id, "contractor_invoice_return_notified", key))) return;
    const { messaging, company } = await loadMessaging(service);
    if (!automationOn(messaging, "contractor_invoice_returned")) return;
    const c = await contactFor(service, row.contractor_id);
    const reason = row.return_reason.trim();
    const body = renderTemplate(messaging.contractorInvoiceReturnedSms, {
      first_name: c.firstName, company_name: company.name || "Paint Group",
      invoice_number: row.number ?? "", wo_ref: row.work_orders.wo_ref,
      decision: row.return_action === "cancel" ? "cancelled" : "declined",
      reason_line: reason ? ` Reason: ${/[.!?]$/.test(reason) ? reason : `${reason}.`}` : "",
      link: `${siteUrl()}/portal/money/${row.id}`,
    });
    await sendAutomation(service, {
      key: "contractor_invoice_returned", to: { phone: c.phone }, sms: { body },
      ctx: { workOrderId: row.work_order_id, kind: "contractor_invoice_returned" }, contractorId: row.contractor_id,
    });
    await record(service, row.work_order_id, "contractor_invoice_return_notified", key);
  } catch (e) {
    reportError(e, { where: "notify.invoiceReturned", extra: { contractorInvoiceId } });
  }
}

/**
 * "Your leave was approved / declined" — text. No work order to hang the
 * once-guard on, so the guard is the row itself: a decision is sent once per
 * (row, outcome) through a contractor_event.
 */
export async function notifyLeaveDecided(service: SupabaseClient, unavailabilityId: string): Promise<void> {
  try {
    const { data, error } = await service
      .from("contractor_unavailability").select("id, contractor_id, kind, start_date, end_date, approved_at, declined_at, decline_reason")
      .eq("id", unavailabilityId).maybeSingle();
    if (error) throw error;
    const row = data as {
      id: string; contractor_id: string; kind: string; start_date: string; end_date: string;
      approved_at: string | null; declined_at: string | null; decline_reason: string;
    } | null;
    if (!row || (!row.approved_at && !row.declined_at)) return;
    const decision = row.approved_at ? "approved" : "declined";
    const { data: sent, error: sentErr } = await service.from("contractor_events").select("id")
      .eq("contractor_id", row.contractor_id).eq("type", "leave_decided_notified")
      .contains("detail", { unavailability_id: row.id, decision }).limit(1);
    if (sentErr) throw sentErr;
    if ((sent ?? []).length > 0) return;
    const { messaging, company } = await loadMessaging(service);
    if (!automationOn(messaging, "leave_decided")) return;
    const c = await contactFor(service, row.contractor_id);
    const body = renderTemplate(messaging.leaveDecidedSms, {
      first_name: c.firstName, company_name: company.name || "Paint Group",
      kind_word: row.kind === "rdo" ? "RDO" : "leave",
      dates: row.start_date === row.end_date ? dmy(row.start_date) : `${dmy(row.start_date)} → ${dmy(row.end_date)}`,
      decision, reason_line: decision === "declined" && row.decline_reason ? ` ${row.decline_reason}` : "",
    });
    await sendAutomation(service, {
      key: "leave_decided", to: { phone: c.phone }, sms: { body },
      ctx: { kind: "leave_decided" }, contractorId: row.contractor_id,
    });
    await service.from("contractor_events").insert({
      contractor_id: row.contractor_id, type: "leave_decided_notified", detail: { unavailability_id: row.id, decision },
    });
  } catch (e) {
    reportError(e, { where: "notify.leaveDecided", extra: { unavailabilityId } });
  }
}

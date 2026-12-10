"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { ensureContractorInvoicePdf } from "@/lib/invoicing/pdf";
import { staffContractorInvoice } from "@/lib/staff/notify";
import { demoInvoiceSubmitted } from "@/lib/demo/robots";

/**
 * The contractor's one tap (Step 5). Everything money-shaped happens in
 * contractor_invoice_submit — recompute, entity/GST pinning, numbering — this
 * only carries the id and translates refusals into something a painter on a
 * phone can act on.
 */

export type SubmitCiResult = { ok: true } | { ok: false; message: string };

const PROFILE_WORDING: Record<string, string> = {
  company_name: "your company name",
  address: "your business address",
  abn: "a valid 11-digit ABN",
  bank: "your bank details",
};

export async function submitContractorInvoiceAction(raw: unknown): Promise<SubmitCiResult> {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Invalid input." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("contractor_invoice_submit", { p_id: parsed.data.id });
  if (error) return { ok: false, message: "Couldn't submit just now — check your signal and try again." };

  const s = String(data ?? "");
  if (s === "ok:submitted") {
    revalidatePath("/portal/money");
    // 12 Demo Street (induction Step 2): the robot office approves it a few
    // seconds later; the real office is not alerted. The PDF renders either way.
    const demo = await demoInvoiceSubmitted(parsed.data.id);
    // Their invoice document renders behind the response — heal-on-view backs it up.
    after(async () => {
      await ensureContractorInvoicePdf(parsed.data.id);
      if (demo) return;
      const svc = createServiceClient(); if (svc) await staffContractorInvoice(svc, parsed.data.id); // Tom, 10 Sep: staff alert
    });
    return { ok: true };
  }
  if (s.startsWith("error:profile_incomplete:")) {
    const field = s.split(":")[2] ?? "";
    return {
      ok: false,
      message: `Your profile still needs ${PROFILE_WORDING[field] ?? field} — finish it under Profile, then submit.`,
    };
  }
  if (s === "error:deduction_pending") {
    return { ok: false, message: "The office is still finalising a pay adjustment on this job — you'll see the figure here before you submit." };
  }
  if (s.startsWith("error:already_")) {
    return { ok: false, message: "This one is already in — nothing more to do." };
  }
  if (s === "error:not_yours") return { ok: false, message: "That invoice isn't yours." };
  return { ok: false, message: "Couldn't submit that invoice." };
}

/**
 * A payment claim (Tom, 24 Aug follow-up #2): the contractor invoices at any
 * time — a percent of their adjusted job pay or a fixed dollar figure. The
 * RPC computes and bounds everything (≤ what remains uninvoiced) and the row
 * is born submitted; the PDF renders behind the response.
 */
export type ClaimResult = { ok: true; id: string } | { ok: false; message: string };

const claimInput = z.object({
  workOrderId: z.string().uuid(),
  mode: z.enum(["percent", "fixed"]),
  // percent 1–100, or DOLLARS for fixed — intent either way; the RPC bounds it.
  value: z.number().positive().max(1_000_000),
  // The contractor's OWN line items + invoice date (Tom, 25 Aug). The RPC
  // verifies the lines sum to the claimed figure and bounds the date.
  lines: z.array(z.object({
    label: z.string().trim().min(1).max(200),
    cents: z.number().int().positive().max(100_000_000),
  })).max(12).optional(),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  // 20270329: the claim this one AMENDS — theirs, on the same job, sent or sent
  // back. The RPC checks all of that and carries the number over.
  replaceId: z.string().uuid().optional(),
});

export async function requestClaimAction(raw: unknown): Promise<ClaimResult> {
  const parsed = claimInput.safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Check the amount and try again." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("contractor_invoice_request", {
    p_work_order_id: parsed.data.workOrderId,
    p_mode: parsed.data.mode,
    p_value: parsed.data.value,
    p_lines: parsed.data.lines ?? null,
    p_invoice_date: parsed.data.invoiceDate ?? null,
    // Only named when amending, so a plain claim is the same call it always was.
    ...(parsed.data.replaceId ? { p_replace_id: parsed.data.replaceId } : {}),
  });
  if (error) return { ok: false, message: "Couldn't send that just now — try again." };

  const s = String(data ?? "");
  if (s.startsWith("ok:")) {
    const id = s.slice(3);
    revalidatePath("/portal/money");
    after(async () => {
      await ensureContractorInvoicePdf(id);
      const svc = createServiceClient(); if (svc) await staffContractorInvoice(svc, id); // Tom, 10 Sep: staff alert
    });
    return { ok: true, id };
  }
  if (s.startsWith("error:profile_incomplete:")) {
    const field = s.split(":")[2] ?? "";
    return { ok: false, message: `Your profile still needs ${PROFILE_WORDING[field] ?? field} — finish it under Profile first.` };
  }
  const MESSAGES: Record<string, string> = {
    "error:deduction_pending": "The office is still finalising a pay adjustment on this job — claims open again once it's set.",
    "error:nothing_remaining": "This job is fully invoiced already.",
    "error:exceeds_remaining": "That's more than what's left to invoice on this job.",
    "error:bad_percent": "The percentage needs to be between 1 and 100.",
    "error:bad_amount": "That amount doesn't look right.",
    "error:not_yours": "That job isn't yours.",
    "error:bad_date": "The invoice date needs to be within a month of today.",
    "error:lines_mismatch": "The lines don't add up to the amount — check them and try again.",
    "error:already_approved": "The office has already approved this one — ring them if it needs to change.",
    "error:already_paid": "This one is already paid — it can't be changed.",
    "error:not_found": "That invoice is no longer there — go back to Invoicing and look again.",
  };
  return { ok: false, message: MESSAGES[s] ?? "Couldn't send that claim." };
}

/**
 * Amend or cancel an invoice they have sent (Tom, 11 Dec 2026). Until the
 * office approves it, it is theirs to take back: contractor_invoice_return is
 * the one writer, and it refuses anything approved or paid.
 *
 *   amend  — the sign-off invoice goes back to "ready to submit" so the figures
 *            refresh (a payment claim is amended through requestClaimAction's
 *            replaceId instead: one step, same number);
 *   cancel — a payment claim is removed; the sign-off invoice goes back to the
 *            platform's draft.
 */
export type ReturnOwnResult = { ok: true; removed: boolean } | { ok: false; message: string };

export async function returnOwnInvoiceAction(raw: unknown): Promise<ReturnOwnResult> {
  const parsed = z.object({ id: z.string().uuid(), action: z.enum(["amend", "cancel"]) }).safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Invalid input." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("contractor_invoice_return", { p_id: parsed.data.id, p_action: parsed.data.action, p_reason: "" });
  if (error) return { ok: false, message: "Couldn't do that just now — check your signal and try again." };

  const s = String(data ?? "");
  if (s.startsWith("ok:")) {
    revalidatePath("/portal/money");
    revalidatePath("/invoicing");
    return { ok: true, removed: s === "ok:removed" };
  }
  const MESSAGES: Record<string, string> = {
    "error:already_approved": "The office has already approved this one — ring them if it needs to change.",
    "error:already_paid": "This one is already paid — it can't be changed.",
    "error:not_submitted": "This one isn't with the office any more — pull down to refresh.",
    "error:bonus": "A bonus invoice can't be changed here — ring the office.",
    "error:not_yours": "That invoice isn't yours.",
    "error:not_found": "That invoice is no longer there.",
  };
  return { ok: false, message: MESSAGES[s] ?? "Couldn't change that invoice." };
}

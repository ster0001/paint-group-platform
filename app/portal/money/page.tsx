import Link from "next/link";
import { notFound } from "next/navigation";
import { requireContractor } from "@/lib/contractor/session";
import BonusClaimCard from "./BonusClaimCard";
import { listEmployeeJobs } from "@/lib/contractor/employeeJobs";
import { reportError, reportIfError } from "@/lib/monitoring/report";
import { missingProfileFields } from "@/lib/contractor/model";
import { createClient } from "@/lib/supabase/server";
import { contractorVariationsCents, type PayVariation } from "@/lib/workorder/contractorPay";
import RequestClaim, { type ClaimableJob } from "./RequestClaim";
import Expenses, { type ExpenseJob, type ExpenseRow, type Preapproval } from "./Expenses";
import { DEFAULT_EXPENSE_THRESHOLD_CENTS } from "@/lib/costs/intake";

export const dynamic = "force-dynamic";

const money = (c: number) =>
  "$" + (c / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const CHIP: Record<string, { cls: string; label: string }> = {
  draft: { cls: "amb", label: "Ready to submit" },
  submitted: { cls: "amb", label: "With the office" },
  approved: { cls: "cyn", label: "Approved — payment coming" },
  paid: { cls: "grn", label: "Paid" },
};

/**
 * The contractor's invoices (Step 5). Every row here was DRAFTED BY THE
 * PLATFORM at sign-off — offer + accepted variations − deductions — and the
 * contractor checks and submits it, rather than typing an invoice from
 * scratch. RLS scopes the list to their own rows.
 */
/** Painter status Step 7 (Tom, 8 Oct 2026): approved bonuses not yet claimed — RLS returns only the painter's own approved / paid ones. */
async function approvedBonuses(contractorId: string): Promise<{ id: string; amountCents: number; decidedAt: string | null }[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("painter_bonuses").select("id, amount_cents, decided_at, payment_ref").eq("painter_id", contractorId).eq("status", "approved").eq("payment_ref", "");
  if (error) { reportError(error, { where: "portal.money.bonuses", bestEffort: true }); return []; }
  return ((data ?? []) as { id: string; amount_cents: number | null; decided_at: string | null }[]).map((b) => ({ id: b.id, amountCents: b.amount_cents ?? 0, decidedAt: b.decided_at }));
}

export default async function MoneyPage() {
  const { contractor, capabilities } = await requireContractor();
  // Ruling 4: an employee's money tab is EXPENSES ONLY — no invoices, no
  // RCTI, no claim composer. Same route, a different page, and none of the
  // invoice reads below ever run for them.
  if (!capabilities.canSelfInvoice) {
    if (!capabilities.canClaimExpenses || !contractor) notFound();
    return <ExpensesOnly contractorId={contractor?.id ?? null} />;
  }
  const missing = missingProfileFields(contractor);
  const supabase = await createClient();

  const [{ data: rows }, { data: woRows }] = await Promise.all([
    supabase
      .from("contractor_invoices")
      .select("id, number, status, total_inc_cents, due_on, created_at, auto_draft_source, claim_pct, returned_by, return_action, return_reason, work_orders(wo_ref, wo_snapshot)")
      .order("created_at", { ascending: false })
      .limit(50),
    // Their own jobs (RLS-scoped) — ANY job with money left is claimable,
    // closed ones included (a job signed off before auto-drafting existed
    // still deserves its invoice).
    supabase
      .from("work_orders")
      .select("id, wo_ref, stage, contractor_payment_cents, wo_snapshot")
      .order("start_date", { ascending: true }),
  ]);
  const invoices = ((rows ?? []) as unknown as {
    id: string; number: string | null; status: string; total_inc_cents: number;
    due_on: string | null; created_at: string; auto_draft_source: string; claim_pct: number | null;
    returned_by: string | null; return_action: string | null; return_reason: string | null;
    work_orders: { wo_ref: string; wo_snapshot: { jobTitle?: string; jobAddress?: string } | null } | null;
  }[]);

  // Adjusted pay per job (the one rule, lib/workorder/contractorPay) minus
  // what's already invoiced — display only; the RPC recomputes and bounds.
  const wos = ((woRows ?? []) as {
    id: string; wo_ref: string; stage: string; contractor_payment_cents: number | null;
    wo_snapshot: { jobTitle?: string; jobAddress?: string; contractorPaymentCents?: number } | null;
  }[]);
  const woIds = wos.map((w) => w.id);
  const [{ data: varRows }, { data: ciTotals }] = await Promise.all([
    woIds.length
      ? supabase.from("wo_variations")
          .select("work_order_id, status, credit, contractor_delta_cents, deduction_cents, needs_manual_deduction")
          .in("work_order_id", woIds)
      : Promise.resolve({ data: [] }),
    woIds.length
      ? supabase.from("contractor_invoices")
          .select("work_order_id, status, claimed_ex_cents")
          .in("work_order_id", woIds).neq("status", "draft")
      : Promise.resolve({ data: [] }),
  ]);
  const varsByWo = new Map<string, PayVariation[]>();
  for (const v of ((varRows ?? []) as (PayVariation & { work_order_id: string })[])) {
    (varsByWo.get(v.work_order_id) ?? varsByWo.set(v.work_order_id, []).get(v.work_order_id)!).push(v);
  }
  const claimJobs: ClaimableJob[] = wos.map((w) => {
    const vars = varsByWo.get(w.id) ?? [];
    return {
      workOrderId: w.id,
      woRef: w.wo_ref,
      title: w.wo_snapshot?.jobTitle || w.wo_snapshot?.jobAddress || w.wo_ref,
      // NULL contractor_payment_cents (pre-Step-5 jobs) falls back to the
      // snapshot's offer figure — an accepted job with an agreed amount must
      // never read as "nothing to invoice" (Tom, 25 Aug; the Josef data gap).
      adjustedCents: Math.max(0, Number(w.contractor_payment_cents ?? w.wo_snapshot?.contractorPaymentCents ?? 0) + contractorVariationsCents(vars)),
      // Σ the ex-GST figure each invoice claimed — GST (when registered)
      // sits on top and never eats into what remains (Tom, 7 Oct).
      invoicedCents: ((ciTotals ?? []) as { work_order_id: string; claimed_ex_cents: number }[])
        .filter((c) => c.work_order_id === w.id)
        .reduce((s, c) => s + c.claimed_ex_cents, 0),
      deductionPending: vars.some((v) => v.credit && v.needs_manual_deduction && v.deduction_cents == null),
    };
  });

  // 6c: their expenses + pre-approvals + the Settings threshold/categories —
  // tolerant like everything else (empty until migration 20261127 runs).
  const [{ data: expenseRows }, { data: preRows }, { data: ciSettings }] = await Promise.all([
    supabase.from("contractor_expenses")
      .select("id, work_order_id, category, amount_cents, status, over_threshold_unapproved, note, created_at")
      .order("created_at", { ascending: false }).limit(50),
    supabase.from("expense_preapprovals")
      .select("id, work_order_id, description, est_cents, cap_cents, status")
      .order("created_at", { ascending: false }).limit(20),
    supabase.from("settings").select("value").eq("key", "cost_intake").maybeSingle(),
  ]);
  const titleByWo = new Map(wos.map((w) => [w.id, w.wo_snapshot?.jobTitle || w.wo_snapshot?.jobAddress || w.wo_ref]));
  const expenses: ExpenseRow[] = ((expenseRows ?? []) as {
    id: string; work_order_id: string; category: string; amount_cents: number;
    status: ExpenseRow["status"]; over_threshold_unapproved: boolean; note: string; created_at: string;
  }[]).map((e) => ({
    id: e.id, jobTitle: titleByWo.get(e.work_order_id) ?? "Job", category: e.category,
    amountCents: e.amount_cents, status: e.status, overThreshold: e.over_threshold_unapproved,
    note: e.note, createdAt: e.created_at,
  }));
  const preapprovals: Preapproval[] = ((preRows ?? []) as {
    id: string; work_order_id: string; description: string; est_cents: number;
    cap_cents: number | null; status: string;
  }[]).map((p) => ({
    id: p.id, jobTitle: titleByWo.get(p.work_order_id) ?? "Job",
    description: p.description, estCents: p.est_cents, capCents: p.cap_cents, status: p.status,
  }));
  const ciValue = ((ciSettings as { value?: Record<string, unknown> } | null)?.value) ?? {};
  const categories = Array.isArray(ciValue.claimableCategories)
    ? (ciValue.claimableCategories as string[])
    : ["materials_topup", "sundries", "parking", "tip_fees", "other"];
  const thresholdCents = typeof ciValue.expenseThresholdCents === "number"
    ? ciValue.expenseThresholdCents
    : DEFAULT_EXPENSE_THRESHOLD_CENTS;
  const expenseJobs: ExpenseJob[] = wos.map((w) => ({
    workOrderId: w.id, title: titleByWo.get(w.id) ?? w.wo_ref,
  }));

  const bonuses = contractor ? await approvedBonuses(contractor.id) : [];

  return (
    <div className="wrap">
      <h1>Invoicing</h1>
      <p className="slab">Your invoices to Paint Group — drafted for you at sign-off</p>

      <BonusClaimCard bonuses={bonuses} employee={false} />

      {missing.length > 0 && (
        <div className="card amberish">
          <span className="chip amb">Not ready to invoice</span>
          <div style={{ marginTop: 10, fontSize: "12.5px", color: "var(--muted)" }}>
            Your invoices carry your own company details. Still missing {missing.join(", ")} —
            submitting is held until they&rsquo;re in.
          </div>
          <Link href="/portal/profile" className="btn cy">Finish my company profile</Link>
        </div>
      )}

      {missing.length === 0 && <RequestClaim jobs={claimJobs} gstRegistered={contractor?.gst_registered ?? false} />}

      {expenseJobs.length > 0 && (
        <Expenses jobs={expenseJobs} expenses={expenses} preapprovals={preapprovals}
          categories={categories} thresholdCents={thresholdCents} />
      )}

      {invoices.map((ci) => {
        // 20270329: declined or cancelled by the office — back with them, with the reason.
        const sentBack = ci.status === "draft" && ci.returned_by === "office";
        const chip = sentBack ? { cls: "amb", label: "Sent back by the office" }
          : ci.status === "draft" && ci.auto_draft_source === "claim" ? { cls: "amb", label: "Taken back — fix and send again" }
          : CHIP[ci.status] ?? { cls: "amb", label: ci.status };
        const title = ci.work_orders?.wo_snapshot?.jobTitle
          || ci.work_orders?.wo_snapshot?.jobAddress
          || ci.work_orders?.wo_ref || "Job";
        return (
          <div key={ci.id} className="card" data-testid={`ci-${ci.id}`}>
            <Link
              href={`/portal/money/${ci.id}`}
              style={{ display: "block", textDecoration: "none", color: "inherit" }}
            >
              <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
                <b>{title}</b>
                <span className={`chip ${chip.cls}`}>{chip.label}</span>
                <b style={{ marginLeft: "auto", fontFamily: "var(--mono, monospace)" }}>
                  {money(ci.total_inc_cents)}
                </b>
              </div>
              <div style={{ marginTop: 6, fontSize: "12px", color: "var(--muted)" }}>
                {ci.number ?? "Draft — no number until you submit"}
                {ci.auto_draft_source === "claim"
                  ? ` · payment claim${ci.claim_pct ? ` (${Number(ci.claim_pct)}%)` : ""}`
                  : ci.auto_draft_source === "bonus" ? " · bonus" : ""}
                {" · "}{ci.work_orders?.wo_ref}
                {ci.due_on && !sentBack ? ` · payment due ${new Date(ci.due_on + "T00:00:00").toLocaleDateString("en-AU", { day: "numeric", month: "short" })}` : ""}
              </div>
              {sentBack && (
                <div style={{ marginTop: 8, fontSize: "12.5px" }} data-testid={`ci-reason-${ci.id}`}>
                  {ci.return_action === "cancel" ? "Cancelled" : "Declined"}: {ci.return_reason?.trim() || "no reason written"}. Open it to fix it and send it again.
                </div>
              )}
            </Link>
            {ci.status !== "draft" && (
              <a className="btn gh" href={`/portal/money/${ci.id}/pdf`} target="_blank" rel="noreferrer"
                data-testid={`ci-pdf-${ci.id}`} style={{ marginTop: 8 }}>
                Download invoice PDF
              </a>
            )}
          </div>
        );
      })}

      {invoices.length === 0 && (
        <div className="empty">
          <i aria-hidden>$</i>
          <b>No invoices yet</b>
          When a job signs off, your invoice is drafted here automatically —
          the agreed amount plus any approved variations, minus anything the
          office and you have squared off. Check it, submit it in one tap, and
          watch it move through submitted → approved → paid.
        </div>
      )}
    </div>
  );
}

/**
 * Employed painters (S5, rulings 4 and 13): the Expenses tab. Receipt photo,
 * category, amount inc. GST, which job, who paid (company card by default).
 * Over the threshold asks first, the same $100 as contractors. Nothing about
 * invoices exists on this page — not the composer, not the RCTI text, not a
 * job's contract figure. Jobs come through the money-free RPC.
 */
async function ExpensesOnly({ contractorId }: { contractorId: string | null }) {
  const supabase = await createClient();
  const bonuses = contractorId ? await approvedBonuses(contractorId) : [];
  const jobs = await listEmployeeJobs();
  const [expenseRes, preRes, settingsRes] = await Promise.all([
    supabase.from("contractor_expenses")
      .select("id, work_order_id, category, amount_cents, status, over_threshold_unapproved, note, created_at, paid_with")
      .order("created_at", { ascending: false }).limit(50),
    supabase.from("expense_preapprovals")
      .select("id, work_order_id, description, est_cents, cap_cents, status")
      .order("created_at", { ascending: false }).limit(20),
    supabase.from("settings").select("value").eq("key", "cost_intake").maybeSingle(),
  ]);
  // A refused read is a broken screen, not an empty list — say so.
  const failed = [expenseRes.error, preRes.error].filter(Boolean);
  for (const e of failed) reportIfError({ error: e }, { where: "portal.expensesOnly", bestEffort: true });

  const titleByWo = new Map(jobs.map((j) => [j.id, j.doc?.jobTitle || j.doc?.jobAddress || j.woRef]));
  const expenses: ExpenseRow[] = ((expenseRes.error ? [] : expenseRes.data ?? []) as {
    id: string; work_order_id: string; category: string; amount_cents: number;
    status: ExpenseRow["status"]; over_threshold_unapproved: boolean; note: string; created_at: string; paid_with?: string | null;
  }[]).map((e) => ({
    id: e.id, jobTitle: titleByWo.get(e.work_order_id) ?? "Job", category: e.category,
    amountCents: e.amount_cents, status: e.status, overThreshold: e.over_threshold_unapproved,
    note: e.note, createdAt: e.created_at, paidWith: e.paid_with === "company_card" ? "company_card" : "personal",
  }));
  const preapprovals: Preapproval[] = ((preRes.error ? [] : preRes.data ?? []) as {
    id: string; work_order_id: string; description: string; est_cents: number; cap_cents: number | null; status: string;
  }[]).map((p) => ({
    id: p.id, jobTitle: titleByWo.get(p.work_order_id) ?? "Job",
    description: p.description, estCents: p.est_cents, capCents: p.cap_cents, status: p.status,
  }));
  const ciValue = ((settingsRes.data as { value?: Record<string, unknown> } | null)?.value) ?? {};
  const categories = Array.isArray(ciValue.claimableCategories)
    ? (ciValue.claimableCategories as string[])
    : ["materials_topup", "sundries", "parking", "tip_fees", "other"];
  const thresholdCents = typeof ciValue.expenseThresholdCents === "number"
    ? ciValue.expenseThresholdCents
    : DEFAULT_EXPENSE_THRESHOLD_CENTS;
  const expenseJobs: ExpenseJob[] = jobs.map((j) => ({ workOrderId: j.id, title: titleByWo.get(j.id) ?? j.woRef }));

  return (
    <div className="wrap" data-testid="expenses-only">
      <h1>Expenses</h1>
      <p className="slab">Receipts for things you bought for a job</p>
      <BonusClaimCard bonuses={bonuses} employee />
      {failed.length > 0 && (
        <div className="err">Couldn&rsquo;t read your claims just now — pull down to refresh, or ring the office.</div>
      )}
      {expenseJobs.length === 0 ? (
        <div className="card">
          <h3>Nothing to claim against yet</h3>
          <p className="hint" style={{ padding: 0, marginTop: 6 }}>
            Expenses are claimed against a job. Once you&rsquo;re on one it appears here.
          </p>
        </div>
      ) : (
        <Expenses jobs={expenseJobs} expenses={expenses} preapprovals={preapprovals}
          categories={categories} thresholdCents={thresholdCents} mode="employee" />
      )}
    </div>
  );
}

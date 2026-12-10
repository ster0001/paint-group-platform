import type { SupabaseClient } from "@supabase/supabase-js";
import { creditsByInvoice, type DeriveCreditNote, type DeriveInvoice, type DerivePayment, type InvoiceKind } from "@/lib/invoicing/derive";
import type { InvoiceStatus } from "@/lib/invoicing/stateMachine";
import { loadFailure, paymentsFailure, costsFailure, creditNotesFailure, firstFailure } from "@/lib/invoicing/loadFailure";
import { inSlices } from "@/lib/supabase/inSlices";
import { fetchAllRows } from "@/lib/supabase/fetchAllRows";
import { realOnly } from "@/lib/demo/scope";
import { paymentsSettings } from "@/lib/invoicing/settings";

/**
 * Server-side row fetching + mapping for the §7 screens. Read-only: every
 * figure the screens show is computed by lib/invoicing (or the
 * invoice_ledger_staff RPC) over these rows — never in a component.
 */

export type InvoiceRow = {
  id: string;
  estimate_id: string;
  work_order_id: string | null;
  kind: InvoiceKind;
  status: InvoiceStatus;
  number: string | null;
  total_inc_cents: number;
  subtotal_ex_cents: number;
  gst_cents: number;
  issued_on: string | null;
  due_on: string | null;
  created_at: string;
  token: string;
  voided_reason: string;
  /** Why the unpaid balance was written off (invoice_write_off); '' otherwise. */
  written_off_reason?: string;
  /** Session 3: non-null pauses the unpaid-invoice reminders (the text is why). */
  chase_hold_reason?: string | null;
  estimates?: {
    title: string | null; accepted_name: string | null; job_address: string | null;
    accepted_total_cents?: number | null;
  } | null;
};

export type PaymentRow = {
  id: string;
  invoice_id: string;
  amount_cents: number;
  surcharge_cents: number;
  status: string;
  method: string | null;
  paid_on: string | null;
  receipt_number: string | null;
  reference: string;
};

export type LineRow = {
  id: string;
  invoice_id: string;
  sort: number;
  source: "estimate_snapshot" | "variation" | "manual" | "adjustment";
  source_ref: string | null;
  description: string;
  amount_ex_cents: number;
  /** Scope shown for information on a deposit (20270156) — never part of its total, never editable. */
  informational: boolean;
};

export type EventRow = {
  id: string;
  invoice_id: string;
  type: string;
  actor_kind: string;
  meta: Record<string, unknown>;
  created_at: string;
};

export type Ledger = {
  accepted_total_cents: number;
  variations_cents: number;
  adjusted_contract_cents: number;
  invoiced_cents: number;
  paid_cents: number;
  balance_cents: number;
};

export const INVOICE_SELECT =
  "id, estimate_id, work_order_id, kind, status, number, total_inc_cents, subtotal_ex_cents, gst_cents, issued_on, due_on, created_at, token, voided_reason, written_off_reason, chase_hold_reason";

/** A credit note as the money screens read it (20270326: the cash price adjustment). */
export type CreditNoteRow = { id: string; invoice_id: string; payment_id: string | null; reason: string; total_inc_cents: number; created_at: string };
export const CREDIT_NOTE_SELECT = "id, invoice_id, payment_id, reason, total_inc_cents, created_at";

export function toDeriveCredits(rows: readonly CreditNoteRow[]): DeriveCreditNote[] {
  return rows.map((c) => ({ id: c.id, invoiceId: c.invoice_id, paymentId: c.payment_id, reason: c.reason, totalIncCents: c.total_inc_cents, createdAt: c.created_at }));
}

/** `credits`: the invoices' credit notes — what comes off each one (lib/invoicing/derive.ts adds them up). */
export function toDerive(rows: readonly InvoiceRow[], credits: readonly CreditNoteRow[] = []): DeriveInvoice[] {
  const by = creditsByInvoice(toDeriveCredits(credits));
  return rows.map((r) => ({
    creditCents: by.get(r.id)?.creditCents ?? 0,
    id: r.id,
    estimateId: r.estimate_id,
    kind: r.kind,
    status: r.status,
    totalIncCents: r.total_inc_cents,
    dueOn: r.due_on,
    issuedOn: r.issued_on,
  }));
}

export function toDerivePayments(rows: readonly PaymentRow[]): DerivePayment[] {
  return rows.map((p) => ({
    id: p.id,
    method: p.method,
    invoiceId: p.invoice_id,
    amountCents: p.amount_cents,
    status: p.status,
    paidOn: p.paid_on,
  }));
}

export type ContractorInvoiceRow = {
  id: string; number: string | null; status: string;
  total_inc_cents: number; due_on: string | null;
  submitted_at: string | null; approved_at: string | null; paid_at: string | null;
  rcti: boolean; auto_draft_source: string; claim_pct: number | null;
  /** Painter status Step 7: default | green_fast (3 business days) | held (the PC put it back on default terms). */
  terms_kind?: "default" | "green_fast" | "held"; terms_hold_reason?: string;
  /** 20270329: amend / cancel / decline — who sent it back to draft, how, and the office's reason. */
  returned_at?: string | null; returned_by?: string | null; return_action?: string | null; return_reason?: string | null;
  invoice_pdf_path: string | null;
  contractors: { company_name: string | null } | null;
  work_orders: { wo_ref: string; estimate_id: string; stage: string; job_address: string | null } | null;
  contractor_id?: string | null;
  work_order_id?: string | null;
};

// ---- Step 6a: cost capture rows -------------------------------------------


export type JobCostRow = {
  id: string;
  work_order_id: string;
  category: string;
  description: string;
  amount_ex_cents: number;
  gst_cents: number;
  doc_path: string | null;
  estimate_line_ref: string | null;
  status: string;
  paid_with: string;
  reimburse_to?: string | null;
  invoice_no: string;
  invoice_date: string | null;
  intake_id: string | null;
  created_at: string;
  vendors: { name: string } | null;
  work_orders: { estimate_id: string; wo_ref: string; job_no: number | null; job_address: string | null } | null;
};

export type MaterialCostRow = {
  id: string;
  work_order_id: string | null;
  supplier: string;
  brand: string;
  order_ref: string;
  address_text: string;
  amount_cents: number;
  invoice_date: string | null;
  source: string;
  intake_id: string | null;
  created_at: string;
  /** Payments merge Step 6 (20270259): "not for a job" by a person's choice. */
  overhead?: boolean | null;
};


/**
 * The 6a rows, fetched tolerantly: until migration 20261122 runs these tables
 * and columns don't exist, and every query degrades to an empty list so the
 * deployed code stays inert-but-safe (house law).
 */
export type ContractorExpenseRow = {
  id: string;
  work_order_id: string;
  category: string;
  amount_cents: number;
  gst_cents: number;
  receipt_path: string;
  note: string;
  status: string;
  over_threshold_unapproved: boolean;
  created_at: string;
  contractors: { company_name: string | null } | null;
  work_orders: { estimate_id: string; job_no: number | null; job_address: string | null } | null;
};

export type PreapprovalRow = {
  id: string;
  work_order_id: string;
  description: string;
  est_cents: number;
  status: string;
  created_at: string;
  contractors: { company_name: string | null } | null;
  work_orders: { estimate_id: string; job_no: number | null; job_address: string | null } | null;
};

export type ReimbursementRow = {
  id: string; work_order_id: string; category: string; amount_cents: number; note: string; decided_at: string | null;
  contractors: { company_name: string | null; profiles: { name: string | null } | null } | null;
  work_orders: { estimate_id: string; job_no: number | null; job_address: string | null } | null;
};

/**
 * The three expense queues (claims to decide, ask-first requests, money owed
 * back to employees) — one read for the old Payables tab and the Payments
 * Contractors tab (8b) alike.
 */
export async function loadExpenseQueues(supabase: SupabaseClient) {
  const [expenses, preapprovals, reimbursements] = await Promise.all([
    realOnly(supabase.from("contractor_expenses")
      .select("id, work_order_id, category, amount_cents, gst_cents, receipt_path, note, status, over_threshold_unapproved, created_at, paid_with, contractors(company_name, profiles(name)), work_orders(estimate_id, job_no, job_address:wo_snapshot->>jobAddress)"))
      .eq("status", "submitted")
      .order("created_at", { ascending: true }),
    realOnly(supabase.from("expense_preapprovals")
      .select("id, work_order_id, description, est_cents, status, created_at, contractors(company_name), work_orders(estimate_id, job_no, job_address:wo_snapshot->>jobAddress)"))
      .eq("status", "requested")
      .order("created_at", { ascending: true }),
    // Employed painters (S5, ruling 13): approved, paid from their own
    // pocket, not yet paid back. A contractor's claims ride their invoice and
    // never appear here — this is the employee's reimbursement queue.
    realOnly(supabase.from("contractor_expenses")
      .select("id, work_order_id, category, amount_cents, note, decided_at, contractors!inner(company_name, employment_type, profiles(name)), work_orders(estimate_id, job_no, job_address:wo_snapshot->>jobAddress)"))
      .eq("status", "approved").eq("paid_with", "personal").is("reimbursed_at", null)
      .eq("contractors.employment_type", "employee")
      .order("decided_at", { ascending: true }).limit(100),
  ]);
  return {
    expenses: (expenses.error ? [] : expenses.data ?? []) as unknown as ContractorExpenseRow[],
    preapprovals: (preapprovals.error ? [] : preapprovals.data ?? []) as unknown as PreapprovalRow[],
    reimbursements: (reimbursements.error ? [] : reimbursements.data ?? []) as unknown as ReimbursementRow[],
    loadError: costsFailure([
      { label: "contractor expense claims", error: expenses.error },
      { label: "expense pre-approvals", error: preapprovals.error },
      { label: "employee reimbursements", error: reimbursements.error },
    ]),
  };
}


/** One job's costs (the job panel's Money out) — tolerant like loadExpenseQueues. */
export async function loadJobCosts(supabase: SupabaseClient, woId: string) {
  const [jobCosts, materials, expenses] = await Promise.all([
    supabase.from("job_costs")
      .select("id, work_order_id, category, description, amount_ex_cents, gst_cents, doc_path, estimate_line_ref, status, paid_with, invoice_no, invoice_date, intake_id, created_at, vendors(name)")
      .eq("work_order_id", woId)
      .order("created_at", { ascending: true }),
    supabase.from("material_costs")
      .select("id, work_order_id, supplier, brand, order_ref, address_text, amount_cents, invoice_date, source, intake_id, created_at, overhead")
      .eq("work_order_id", woId)
      .order("created_at", { ascending: true }),
    supabase.from("contractor_expenses")
      .select("id, category, amount_cents, gst_cents, note, status, created_at")
      .eq("work_order_id", woId)
      .in("status", ["approved", "paid"])
      .order("created_at", { ascending: true }),
  ]);
  return {
    loadError: costsFailure([
      { label: "job costs", error: jobCosts.error },
      { label: "material invoices", error: materials.error },
      { label: "contractor expense claims", error: expenses.error },
    ]),
    jobCosts: (jobCosts.error ? [] : jobCosts.data ?? []) as unknown as (Omit<JobCostRow, "work_orders">)[],
    materials: (materials.error ? [] : materials.data ?? []) as unknown as MaterialCostRow[],
    expenses: (expenses.error ? [] : expenses.data ?? []) as unknown as {
      id: string; category: string; amount_cents: number; gst_cents: number;
      note: string; status: string; created_at: string;
    }[],
  };
}

/**
 * What the booked-days rule needs (lib/invoicing/bookedLabour.ts, Tom 15 Oct
 * 2026): the crew still on the job with their dates and employment type, the
 * job's timesheet days, the painters' cost rates, the standard day and the
 * public holidays — and whether this is an employee job at all. Every read
 * checks its error: a refused read must never show as "no painters booked".
 */
export async function loadBookedLabour(supabase: SupabaseClient, woId: string) {
  const [assignments, entries, day, employeeJob, rules] = await Promise.all([
    supabase.from("wo_assignments")
      .select("contractor_id, start_date, end_date, contractors(employment_type, company_name, profiles(name))")
      .eq("work_order_id", woId).neq("status", "released"),
    supabase.from("timesheet_entries").select("contractor_id, work_date, status, job_cost_id").eq("work_order_id", woId),
    supabase.rpc("timesheet_day_setting"),
    supabase.rpc("wo_is_employee_job", { p_work_order_id: woId }),
    supabase.from("settings").select("value").eq("key", "visit_booking_rules").maybeSingle(),
  ]);
  const painters = ((assignments.error ? [] : assignments.data ?? []) as unknown as {
    contractor_id: string; start_date: string; end_date: string;
    contractors: { employment_type: string; company_name: string | null; profiles: { name: string | null } | null } | null;
  }[]).map((a) => ({
    id: a.contractor_id, startDate: a.start_date, endDate: a.end_date,
    employee: a.contractors?.employment_type === "employee",
    name: (a.contractors?.profiles?.name || a.contractors?.company_name || "Painter").trim(),
  }));
  const painterIds = painters.filter((p) => p.employee).map((p) => p.id);
  const rates = painterIds.length
    ? await supabase.from("employee_cost_rates").select("contractor_id, cents_per_hour, effective_from").in("contractor_id", painterIds)
    : { data: [], error: null };
  const dayRow = ((day.error ? [] : (day.data as unknown[] | null) ?? []) as { day_start: string; day_finish: string; break_minutes: number }[])[0];
  const holidays = (rules.data as { value?: { publicHolidays?: unknown } } | null)?.value?.publicHolidays;
  return {
    loadError: costsFailure([
      { label: "painters booked", error: assignments.error },
      { label: "timesheet days", error: entries.error },
      { label: "cost rates", error: rates.error },
      { label: "the standard day", error: day.error },
      { label: "the job kind", error: employeeJob.error },
    ]),
    employeeJob: !employeeJob.error && employeeJob.data === true,
    painters,
    entries: ((entries.error ? [] : entries.data ?? []) as { contractor_id: string; work_date: string; status: string; job_cost_id: string | null }[])
      .map((e) => ({ painterId: e.contractor_id, workDate: e.work_date, status: e.status, jobCostId: e.job_cost_id })),
    rates: ((rates.error ? [] : rates.data ?? []) as { contractor_id: string; cents_per_hour: number; effective_from: string }[])
      .map((r) => ({ painterId: r.contractor_id, centsPerHour: r.cents_per_hour, effectiveFrom: r.effective_from })),
    day: dayRow ? { dayStart: dayRow.day_start, dayFinish: dayRow.day_finish, breakMinutes: dayRow.break_minutes } : { dayStart: "07:30:00", dayFinish: "15:30:00", breakMinutes: 30 },
    holidays: new Set(Array.isArray(holidays) ? holidays.filter((h): h is string => typeof h === "string") : []),
  };
}

const CI_SELECT = "id, number, status, total_inc_cents, due_on, submitted_at, approved_at, paid_at, rcti, auto_draft_source, claim_pct, invoice_pdf_path, terms_kind, terms_hold_reason, returned_at, returned_by, return_action, return_reason, contractor_id, work_order_id, contractors(company_name), work_orders(wo_ref, estimate_id, stage, job_address:wo_snapshot->>jobAddress)";
/** Every unpaid contractor invoice, and the newest settled ones — the Payables tab's read and the Payments page's (Step 5). */
export async function loadContractorInvoices(supabase: SupabaseClient): Promise<{ data: unknown[] | null; error: { message: string } | null }> {
  try {
    const unpaid = await fetchAllRows<unknown>((from, to) => realOnly(supabase.from("contractor_invoices").select(CI_SELECT)).neq("status", "paid").order("created_at", { ascending: false }).order("id").range(from, to));
    const paid = await realOnly(supabase.from("contractor_invoices").select(CI_SELECT)).eq("status", "paid").order("created_at", { ascending: false }).limit(CI_SETTLED_KEEP);
    if (paid.error) return { data: null, error: paid.error };
    return { data: [...unpaid, ...(paid.data ?? [])], error: null };
  } catch (e: unknown) { return { data: null, error: { message: e instanceof Error ? e.message : String(e) } }; }
}

/** The newest N settled rows kept for the lists; every LIVE row is always read (20 Sep audit). */
const SETTLED_KEEP = 400;
const CI_SETTLED_KEEP = 200;

/**
 * Everything the dashboard needs, four round trips.
 *
 * 20 Sep 2026 audit: `.limit(400)` newest-first cut the OLDEST open invoices
 * — exactly the ones Overdue exists to show — once production passed 400,
 * and the "Home equals /invoicing" tripwire could not see it because both
 * read the same truncated set. Now every invoice with money still moving
 * (anything but paid / void / written off) is read in full, paged past the
 * 1000-row cap, and only the settled ones are capped to the newest 400 for
 * the lists. Same for contractor invoices: every unpaid one, the newest 200
 * paid.
 */
export async function loadDashboard(supabase: SupabaseClient) {
  const invoiceSelect = `${INVOICE_SELECT}, estimates(title, accepted_name, accepted_total_cents, job_address:sent_snapshot->>jobAddress)`;
  let live: InvoiceRow[] = []; let invoicesError: { message: string } | null = null;
  try {
    live = await fetchAllRows<InvoiceRow>((from, to) => realOnly(supabase.from("invoices").select(invoiceSelect))
      .not("status", "in", "(paid,void,written_off)").order("created_at", { ascending: false }).order("id").range(from, to));
  } catch (e: unknown) { invoicesError = { message: e instanceof Error ? e.message : String(e) }; }
  const settled = invoicesError ? { data: null, error: null } : await realOnly(supabase.from("invoices").select(invoiceSelect))
    .in("status", ["paid", "void", "written_off"]).order("created_at", { ascending: false }).limit(SETTLED_KEEP);
  if (settled.error) invoicesError = settled.error;
  const rows = [...live, ...((settled.data ?? []) as unknown as InvoiceRow[])].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));

  const ids = rows.map((r) => r.id);
  // In SLICES: every invoice id in one `.in(...)` is a ~15 KB URL at 400
  // invoices and the request layer refuses it (`TypeError: fetch failed`),
  // which is how this read came back empty and drew every invoice as unpaid.
  // Same fix the CRM work queue already had. See lib/supabase/inSlices.ts.
  // `events` is the Activity feed only — a failure there costs a reader nothing
  // they'd act on, so it stays tolerant and unreported. `cis` is money out.
  const [paymentsRes, { data: events }, { data: cis, error: cisError }, { data: materials, error: materialsError }] = await Promise.all([
    inSlices<PaymentRow>(ids, (slice) =>
      supabase.from("payments")
        .select("id, invoice_id, amount_cents, surcharge_cents, status, method, paid_on, receipt_number, reference")
        .in("invoice_id", slice)),
    supabase.from("invoice_events")
      .select("id, invoice_id, type, actor_kind, meta, created_at")
      .order("created_at", { ascending: false })
      .limit(60),
    // Step 5: the Payables tab — contractor invoices across every job: every unpaid one, the newest paid.
    loadContractorInvoices(supabase),
    // Supplier (materials) invoices with no job yet — the "Materials to match"
    // tile on Payables AND on the home dashboard (lib/invoicing/materialsToMatch
    // holds the predicate; the filter here is the same one, at the database).
    realOnly(supabase.from("material_costs")
      .select("id, work_order_id, supplier, brand, order_ref, address_text, amount_cents, invoice_date, source, intake_id, created_at"))
      .is("work_order_id", null)
      // Step 6: "not for a job" is overhead by a person's choice — not waiting to be matched.
      .or("overhead.is.null,overhead.eq.false")
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  return {
    invoices: rows,
    // Payments first: an unread payments table shows PAID invoices as unpaid,
    // which gets believed, where an empty ledger at least gets questioned.
    loadError: firstFailure(paymentsFailure(paymentsRes.error), loadFailure(invoicesError)),
    payments: paymentsRes.rows,
    events: (events ?? []) as EventRow[],
    contractorInvoices: (cis ?? []) as unknown as ContractorInvoiceRow[],
    materialsToMatch: (materialsError ? [] : materials ?? []) as unknown as MaterialCostRow[],
    payablesError: costsFailure([
      { label: "contractor invoices", error: cisError },
      { label: "unmatched material invoices", error: materialsError },
    ]),
  };
}

/** One job's whole money picture (§7.1). */
export async function loadJobMoney(supabase: SupabaseClient, estimateId: string) {
  const [{ data: estimate }, ledgerRes, { data: invoices, error: invoicesError }, { data: wo }] = await Promise.all([
    supabase.from("estimates")
      .select("id, title, accepted_name, accepted_at, job_address:sent_snapshot->>jobAddress, job_title:sent_snapshot->>jobTitle, contact_phone:builder_state->contact->>phone, contact_email:builder_state->contact->>email")
      .eq("id", estimateId).maybeSingle(),
    supabase.rpc("invoice_ledger_staff", { p_estimate_id: estimateId }),
    supabase.from("invoices").select(INVOICE_SELECT)
      .eq("estimate_id", estimateId).order("created_at", { ascending: true }),
    supabase.from("work_orders")
      .select("id, wo_ref, stage, contractor_id, contractor_payment:wo_snapshot->>contractorPaymentCents")
      .eq("estimate_id", estimateId).maybeSingle(),
  ]);

  const rows = (invoices ?? []) as InvoiceRow[];
  const ids = rows.map((r) => r.id);
  const woId = (wo as { id?: string } | null)?.id;

  const [{ data: payments, error: paymentsError }, { data: events }, { data: variations }, { data: ciRow }, { data: creditNotes, error: creditNotesError }] = await Promise.all([
    ids.length
      ? supabase.from("payments")
          .select("id, invoice_id, amount_cents, surcharge_cents, status, method, paid_on, receipt_number, reference")
          .in("invoice_id", ids)
      : Promise.resolve({ data: [], error: null }),
    ids.length
      ? supabase.from("invoice_events")
          .select("id, invoice_id, type, actor_kind, meta, created_at")
          .in("invoice_id", ids).order("created_at", { ascending: false }).limit(40)
      : Promise.resolve({ data: [] }),
    woId
      ? supabase.from("wo_variations")
          .select("id, category, comment, status, price_cents, credit, contractor_delta_cents, customer_responded_at, signed_name, signed_at, needs_manual_deduction, deduction_cents")
          .eq("work_order_id", woId)
      : Promise.resolve({ data: [] }),
    woId
      ? supabase.from("contractor_invoices")
          .select("id, number, status, total_inc_cents, due_on")
          .eq("work_order_id", woId).order("created_at", { ascending: false }).limit(1).maybeSingle()
      : Promise.resolve({ data: null }),
    // 20270326: the cash price adjustments on this job's invoices.
    ids.length
      ? supabase.from("credit_notes").select(CREDIT_NOTE_SELECT).in("invoice_id", ids)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const ledger = ((ledgerRes.data as Ledger[] | null) ?? [])[0] ?? null;

  return {
    estimate: estimate as {
      id: string; title: string | null; accepted_name: string | null; accepted_at: string | null;
      /** Tom, 3 Dec: shown on the invoice and the job panel, for chasing. */
      contact_phone?: string | null; contact_email?: string | null;
      job_address: string | null; job_title: string | null;
    } | null,
    ledger,
    invoices: rows,
    loadError: firstFailure(paymentsFailure(paymentsError), loadFailure(invoicesError), creditNotesFailure(creditNotesError)),
    payments: (payments ?? []) as PaymentRow[],
    creditNotes: (creditNotes ?? []) as CreditNoteRow[],
    events: (events ?? []) as EventRow[],
    variations: (variations ?? []) as {
      id: string; category: string; comment: string; status: string;
      price_cents: number | null; credit: boolean; contractor_delta_cents: number | null;
      customer_responded_at: string | null; signed_name: string | null; signed_at: string | null;
      needs_manual_deduction: boolean; deduction_cents: number | null;
    }[],
    wo: wo as { id: string; wo_ref: string; stage: string; contractor_payment: string | null } | null,
    contractorInvoice: ciRow as {
      id: string; number: string | null; status: string; total_inc_cents: number; due_on: string | null;
    } | null,
  };
}

/** One invoice document (§7.3). */
export async function loadInvoiceDoc(supabase: SupabaseClient, invoiceId: string) {
  const { data: invoice, error: invoiceError } = await supabase
    .from("invoices")
    .select(`${INVOICE_SELECT}, estimates(title, accepted_name, job_address:sent_snapshot->>jobAddress, job_title:sent_snapshot->>jobTitle)`)
    .eq("id", invoiceId).maybeSingle();
  // A REFUSED read is not a missing invoice. Returning null for both made this
  // page answer 404 — "there is no such invoice" — for an invoice that exists
  // and simply could not be read, which is the worst thing a money document can
  // say. The caller gets the difference and shows the reason instead.
  if (invoiceError) return { failure: loadFailure(invoiceError)!, doc: null };
  if (!invoice) return { failure: null, doc: null };
  const inv = invoice as unknown as InvoiceRow & {
    estimates: { title: string | null; accepted_name: string | null; job_address: string | null; job_title: string | null } | null;
  };

  const [{ data: lines }, jobRes, driftRes, { data: settings }] = await Promise.all([
    // "*" on purpose: naming `informational` (20270156) here would make this
    // read FAIL — and the document unreadable — on a database where the paste
    // hasn't landed yet, which is exactly how 20270151 blanked Invoicing on
    // 16 Sep. The column defaults to false where it is missing (below).
    supabase.from("invoice_lines")
      .select("*")
      .eq("invoice_id", invoiceId).order("sort", { ascending: true }),
    loadJobMoney(supabase, inv.estimate_id),
    inv.kind === "final" && inv.status === "draft"
      ? supabase.rpc("invoice_final_drift_staff", { p_invoice_id: invoiceId })
      : Promise.resolve({ data: 0 }),
    supabase.from("settings").select("key, value").in("key", ["invoicing_entity", "invoicing_bank", "invoicing"]),
  ]);

  const settingRows = (settings ?? []) as { key: string; value: Record<string, string> }[];
  return {
   failure: null,
   doc: {
    invoice: inv,
    lines: ((lines ?? []) as Array<Omit<LineRow, "informational"> & { informational?: boolean | null }>)
      .map((l) => ({ ...l, informational: Boolean(l.informational) })),
    job: jobRes,
    driftCents: Number(driftRes.data ?? 0),
    entity: settingRows.find((s) => s.key === "invoicing_entity")?.value ?? {},
    bank: settingRows.find((s) => s.key === "invoicing_bank")?.value ?? {},
    /** The cash price preview's GST rate (the server recomputes with its own read). */
    gstRatePct: paymentsSettings(settingRows).gstRatePct,
   },
  };
}

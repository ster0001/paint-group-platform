import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadInvoiceDoc } from "../../data";
import { shortDay } from "../../format";
import { previouslyInvoicedCents } from "@/lib/invoicing/ledger";
import { invoiceBalanceCents, invoicePaidCents, invoiceWrittenOffCents } from "@/lib/invoicing/derive";
import { toDerive, toDerivePayments } from "../../data";
import InvoiceDoc, { type DocLine, type DocPayment } from "./InvoiceDoc";
import ReadFailureNotice from "../../ReadFailureNotice";
import Link from "next/link";

export const dynamic = "force-dynamic";

/**
 * §7.3 — the invoice document: the editor IS the customer-facing document.
 * Draft = editable through server round-trips; issued = locked (the DB
 * enforces it, this page just reflects it). The customer token view (Step 3)
 * renders this same document read-only.
 */
export default async function InvoiceDocPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const { doc, failure } = await loadInvoiceDoc(supabase, id);

  // A refused read used to land here as notFound() — a 404 claiming the invoice
  // does not exist. It does exist; it could not be read. Say that instead.
  if (failure) {
    return (
      <div className="invdoc"><div className="wrap">
        <header>
          <div className="crumb"><Link href="/invoicing"><span className="chev">‹</span> Payments</Link></div>
          <h1>Invoice</h1>
          <div className="sub">This invoice could not be opened</div>
        </header>
        <ReadFailureNotice failure={failure} />
      </div></div>
    );
  }
  if (!doc || !doc.job.ledger) notFound();
  const { invoice, job } = doc;

  const variationById = new Map(job.variations.map((v) => [v.id, v]));
  const lines: DocLine[] = doc.lines.map((l) => {
    const v = l.source === "variation" && l.source_ref ? variationById.get(l.source_ref) : undefined;
    return {
      id: l.id,
      source: l.source,
      title: l.description.split(" — ")[0] || l.description,
      detail: l.description.includes(" — ") ? l.description.slice(l.description.indexOf(" — ") + 3) : "",
      description: l.description,
      amountExCents: l.amount_ex_cents,
      informational: Boolean(l.informational),
      // Ruling 1 (addendum): the drawn signature travels to the invoice line
      // detail — name the signer when there is one.
      approvedOn: v?.signed_name
        ? `Signed by ${v.signed_name} · ${shortDay(v.signed_at ?? v.customer_responded_at ?? "")}`
        : v?.customer_responded_at
          ? `Approved by customer ${shortDay(v.customer_responded_at)}`
          : null,
    };
  });

  const derivePays = toDerivePayments(job.payments);
  // The invoice with its credit notes laid over it (20270326): what it owes is net of them.
  const derived = toDerive([invoice], job.creditNotes)[0];
  const payments: DocPayment[] = job.payments
    .filter((p) => p.status === "succeeded")
    .map((p) => {
      const inv = job.invoices.find((i) => i.id === p.invoice_id);
      return {
        label: `${inv ? `${inv.kind[0].toUpperCase()}${inv.kind.slice(1)}` : "Payment"} — ${p.method === "stripe_card" ? "card via Stripe" : p.method === "bank_transfer" ? "bank transfer" : p.method ?? "payment"}`,
        sub: [inv?.number, shortDay(p.paid_on), p.receipt_number ? `receipt ${p.receipt_number}` : null,
              p.surcharge_cents > 0 ? `incl. surcharge` : null, p.reference || null]
          .filter(Boolean).join(" · "),
        amountCents: p.amount_cents,
      };
    });

  // Latest reconciliation decision, so a recorded one-off adjustment rests.
  const decision = job.events.find(
    (e) => e.invoice_id === id && e.type === "amended" &&
      (e.meta as { what?: string }).what === "reconcile_decision",
  );
  const decisionDriftCents = decision
    ? Number((decision.meta as { drift_cents?: number }).drift_cents ?? 0)
    : null;

  const prevNumbers = job.invoices
    .filter((i) => i.id !== id && i.number && !["draft", "void"].includes(i.status))
    .map((i) => `${i.number} ${i.kind}`)
    .join(", ");

  // .invdoc scopes invoicing.css's document rules (Step 8d: the old :not(:has(.pm)) guard is gone).
  return (
    <div className="invdoc"><InvoiceDoc
      invoiceId={id}
      estimateId={invoice.estimate_id}
      kind={invoice.kind}
      status={invoice.status}
      number={invoice.number}
      token={invoice.token}
      isDraft={invoice.status === "draft"}
      totals={{
        subtotalExCents: invoice.subtotal_ex_cents,
        gstCents: invoice.gst_cents,
        totalIncCents: invoice.total_inc_cents,
        adjustedCents: Number(job.ledger.adjusted_contract_cents),
        previouslyInvoicedCents: previouslyInvoicedCents(Number(job.ledger.invoiced_cents), { totalIncCents: invoice.total_inc_cents, status: invoice.status }),
        driftCents: doc.driftCents,
        decisionDriftCents,
        paidCents: invoicePaidCents({ id: invoice.id }, derivePays),
        balanceCents: Math.max(0, invoiceBalanceCents(derived, derivePays)),
        creditCents: derived.creditCents ?? 0,
        writtenOffCents: invoiceWrittenOffCents(derived, derivePays),
      }}
      writtenOffReason={invoice.written_off_reason || null}
      gstRatePct={doc.gstRatePct}
      meta={{
        billedTo: invoice.estimates?.accepted_name || job.estimate?.accepted_name || "—",
        phone: job.estimate?.contact_phone?.trim() || null,
        email: job.estimate?.contact_email?.trim() || null,
        address: invoice.estimates?.job_address || "",
        jobTitle: invoice.estimates?.job_title || invoice.estimates?.title || "",
        woRef: job.wo?.wo_ref ?? null,
        issued: invoice.issued_on ? shortDay(invoice.issued_on) : null,
        due: invoice.due_on ? shortDay(invoice.due_on) : null,
      }}
      entity={doc.entity as Record<string, string>}
      bank={doc.bank as Record<string, string>}
      lines={lines}
      payments={payments}
      prevNumbers={prevNumbers}
    /></div>
  );
}

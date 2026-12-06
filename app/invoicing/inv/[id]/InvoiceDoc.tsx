"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  issueAndSendAction,
  recordDriftAsVariationAction,
  recordPaymentAction,
  reconcileAdjustmentAction,
  removeLineAction,
  resendInvoiceAction,
  setDraftTotalAction,
  updateLineAction,
  voidInvoiceAction,
  writeOffInvoiceAction,
  type InvoicingResult,
} from "../../actions";
import { fmt2, fmtSigned2, kindLabelWithContext, STATUS_LABEL } from "../../format";
import SendInvoiceSheet from "../../SendInvoiceSheet";
import { melbourneDate } from "@/lib/workorder/console";
import { useSaveBeforeLeave } from "@/app/components/useSaveBeforeLeave";
import { cashPrice } from "@/lib/invoicing/cashPrice";

/**
 * §7.3 client — the document editor. Every edit submits INTENT to a server
 * action; lib/invoicing (via the RPCs) returns the recomputed document.
 * Drift from the job ledger is server-computed and shown in the amber
 * reconciliation banner with its two one-tap resolutions; the emerald
 * "reconciles to the job ledger" line is the resting state.
 */

export type DocLine = {
  id: string;
  source: "estimate_snapshot" | "variation" | "manual" | "adjustment";
  title: string;
  detail: string;
  description: string;
  amountExCents: number;
  /** A deposit's scope line (20270156): shown, never summed, never edited here. */
  informational?: boolean;
  approvedOn: string | null;
};

export type DocPayment = { label: string; sub: string; amountCents: number };

export default function InvoiceDoc({
  invoiceId, estimateId, kind, status, number, token, isDraft, totals, meta, entity, bank, lines, payments, prevNumbers,
  writtenOffReason = null, gstRatePct = 10,
}: {
  /** Why the unpaid balance was written off, when it was. */
  writtenOffReason?: string | null;
  /** The cash price preview's rate; the server recomputes the figures it stores. */
  gstRatePct?: number;
  invoiceId: string;
  estimateId: string;
  kind: string;
  status: string;
  number: string | null;
  token: string;
  isDraft: boolean;
  totals: {
    subtotalExCents: number; gstCents: number; totalIncCents: number;
    adjustedCents: number; previouslyInvoicedCents: number;
    driftCents: number; decisionDriftCents: number | null;
    /** Received against THIS invoice, and what it still owes (Tom, 3 Dec). */
    paidCents: number; balanceCents: number;
    /** Credit notes on this invoice — the cash price adjustment (GST taken off for cash). */
    creditCents: number;
    /** What was given up when the invoice was written off; 0 otherwise. */
    writtenOffCents: number;
  };
  meta: { phone?: string | null; email?: string | null; billedTo: string; address: string; jobTitle: string; woRef: string | null; issued: string | null; due: string | null };
  entity: Record<string, string>;
  bank: Record<string, string>;
  lines: DocLine[];
  payments: DocPayment[];
  prevNumbers: string;
}) {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const [flash, setFlash] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | "new" | "total" | null>(null);
  const [desc, setDesc] = useState("");
  const [dollars, setDollars] = useState("");
  const [paySheet, setPaySheet] = useState(false);
  const [sendSheet, setSendSheet] = useState<null | "issue" | "resend">(null);
  const [payMethod, setPayMethod] = useState<"bank_transfer" | "cash" | "other">("bank_transfer");
  const [payDollars, setPayDollars] = useState("");
  const [payRef, setPayRef] = useState("");
  // Tom, 3 Dec: cash is taken at the cash price — the GST comes off the invoice. On by default for cash.
  const [cashGstOff, setCashGstOff] = useState(true);
  // A draft has nothing received and no credit: it owes its total (the server issues it first).
  const cash = cashPrice(isDraft ? totals.totalIncCents : totals.balanceCents, gstRatePct);
  const cashOn = payMethod === "cash" && cashGstOff && cash.gstOffCents > 0;
  // Tom, 1 Oct: the day the money arrived; today in Melbourne by default.
  const [payDate, setPayDate] = useState(() => melbourneDate(new Date()));

  const run = (fn: () => Promise<InvoicingResult>) =>
    startTransition(async () => {
      const r = await fn();
      setFlash(r.ok ? (r.message ?? null) : r.message);
      if (r.ok) { setEditing(null); setPaySheet(false); setSendSheet(null); router.refresh(); }
    });

  // Tom, 17 Sep: a line (or the draft total) left open in its editor is saved
  // before another page opens, instead of being lost with the click.
  useSaveBeforeLeave({
    dirty: () => editing != null && editing !== "new",
    save: async () => {
      let r: InvoicingResult | null = null;
      if (editing === "total") {
        if (!Number.isFinite(Number(dollars))) return false;
        r = await setDraftTotalAction({ invoiceId, estimateId, totalIncCents: Math.round(Number(dollars) * 100) });
      } else if (editing && editing !== "new") {
        if (!desc.trim() || !Number.isFinite(Number(dollars))) return false;
        r = await updateLineAction({ invoiceId, estimateId, lineId: editing, description: desc.trim(), amountExCents: Math.round(Number(dollars) * 100) });
      }
      if (!r) return true;
      setFlash(r.ok ? (r.message ?? null) : r.message);
      if (r.ok) setEditing(null);
      return r.ok;
    },
  });

  const contract = lines.filter((l) => l.source === "estimate_snapshot");
  const variations = lines.filter((l) => l.source === "variation");
  const manual = lines.filter((l) => l.source === "manual" || l.source === "adjustment");

  const isFinal = kind === "final";
  const drift = totals.driftCents;
  const driftResolved = totals.decisionDriftCents !== null && totals.decisionDriftCents === drift;
  const incAnchored = kind === "deposit" || kind === "progress";

  const startEdit = (l: DocLine) => {
    setEditing(l.id);
    setDesc(l.description);
    setDollars((l.amountExCents / 100).toFixed(2));
  };

  const lineEditor = (l: DocLine) => (
    <div className="line" style={{ display: "block" }}>
      <input type="text" style={editInput} value={desc} placeholder="Line description"
        onChange={(e) => setDesc(e.target.value)} data-testid="line-desc" />
      <input type="number" step="0.01" style={{ ...editInput, marginTop: 8 }} value={dollars}
        placeholder="Amount ex GST (dollars)" onChange={(e) => setDollars(e.target.value)} data-testid="line-amount" />
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <button className="mini cy" disabled={busy || !desc.trim() || !Number.isFinite(Number(dollars))}
          onClick={() => run(() => updateLineAction({ invoiceId, estimateId, lineId: l.id, description: desc.trim(), amountExCents: Math.round(Number(dollars) * 100) }))}>
          Save
        </button>
        <button className="mini" disabled={busy}
          onClick={() => { if (confirm("Remove this line from the claim?")) run(() => removeLineAction({ invoiceId, estimateId, lineId: l.id })); }}>
          Remove
        </button>
        <button className="mini" onClick={() => setEditing(null)}>Cancel</button>
      </div>
    </div>
  );

  const renderLine = (l: DocLine) =>
    editing === l.id ? (
      <div key={l.id}>{lineEditor(l)}</div>
    ) : (
      <div className={`line ${l.source === "variation" ? "vline" : ""}`} key={l.id}>
        <div>
          <div className="n">{l.title}</div>
          {l.detail && <div className="d2">{l.detail}</div>}
          {l.approvedOn && <div className="appr">✓ {l.approvedOn}</div>}
        </div>
        {/* The pencil sits BEFORE the amount (Tom, 17 Sep: "values all in a
            line") so every figure shares the totals' right edge, whether or
            not a line is editable. */}
        {isDraft && (l.informational
          ? <span className="edit ghost" aria-hidden="true" />
          : <button className="edit" aria-label="Edit line" onClick={() => startEdit(l)}>✎</button>)}
        <div className="a">{fmtSigned2(l.amountExCents)}</div>
      </div>
    );

  return (
    <div className="wrap">
      <header>
        <div className="crumb">
          {/* §6.11: the page is Payments, the job is the job panel. */}
          <Link href="/invoicing"><span className="chev">‹</span> Payments</Link>
          <span>·</span>
          <Link href={`/invoicing/job/${estimateId}`}>{meta.address || "The job"}</Link>
        </div>
        <h1>
          {kindLabelWithContext(kind, totals.totalIncCents, totals.adjustedCents)} invoice
          <span className={`chip ${isDraft ? "draft" : status === "paid" ? "paid" : status === "void" ? "overdue" : "sent"}`} style={{ marginLeft: 8 }}>
            {isDraft ? "Draft — check before sending" : STATUS_LABEL[status]}
          </span>
        </h1>
        <div className="sub">{isDraft ? "Number allocated when issued" : number}{meta.woRef ? ` · ${meta.woRef}` : ""}</div>
      </header>

      {flash && <div className="banner"><div className="i">●</div><p>{flash}</p></div>}

      {isDraft && (
        <div className="banner">
          <div className="i">✎</div>
          <p><b>Editable while draft.</b> Lines are seeded from the accepted estimate and approved variations. Amend descriptions or amounts freely — if the total moves away from the job ledger, the amber banner below shows the difference. <b>Issuing locks the document</b>{" "}and allocates the number.</p>
        </div>
      )}

      {isFinal && isDraft && drift !== 0 && !driftResolved && (
        <div className="banner" data-testid="reconciliation-banner">
          <div className="i">⚠</div>
          <p>
            <b>{fmtSigned2(Math.abs(drift))} {drift > 0 ? "above" : "below"} the job ledger.</b>{" "}
            The ledger says the balance owing is {fmt2(totals.totalIncCents - drift)}; this document totals {fmt2(totals.totalIncCents)}. Silent drift isn&apos;t allowed — pick how to record it:
            <span className="bacts">
              <button className="mini cy" disabled={busy} onClick={() => {
                const comment = prompt("Record the difference as a variation — what is it? (PC-entered, override-logged.)");
                if (comment?.trim()) run(() => recordDriftAsVariationAction({ invoiceId, estimateId, comment: comment.trim() }));
              }}>Record as variation</button>
              <button className="mini" disabled={busy} onClick={() => {
                const note = prompt("Keep as a one-off adjustment — add a note (optional):") ?? "";
                run(() => reconcileAdjustmentAction({ invoiceId, estimateId, note: note.trim() }));
              }}>Keep as one-off adjustment</button>
            </span>
          </p>
        </div>
      )}

      <div className="doc">
        <div className="doc-head">
          <div className="brand">PAINT<span>GROUP</span></div>
          {entity.brandSub ? <div className="brand-sub">{entity.brandSub}</div> : null}
          <div className="entity">
            {entity.address} · ABN {entity.abn}<br />
            Banking: {bank.accountName} · {bank.bank}{bank.bsb ? ` · BSB ${bank.bsb} ACC ${bank.acc}` : ""} · ref {number ?? "INV number"}<br />
            <span style={{ color: "var(--text)" }}>TAX INVOICE</span> · details from Settings — edit there, not here
          </div>
        </div>

        <div className="doc-meta">
          <div><div className="k">Billed to</div><div className="v">{meta.billedTo}<small>{meta.address}</small>
            {meta.phone ? <small data-testid="doc-phone"><a href={`tel:${meta.phone.replace(/\s+/g, "")}`}>{meta.phone}</a></small> : null}
            {meta.email ? <small data-testid="doc-email"><a href={`mailto:${meta.email}`}>{meta.email}</a></small> : null}
          </div></div>
          <div><div className="k">Job</div><div className="v">{meta.jobTitle || "—"}<small>{meta.woRef ?? ""}</small></div></div>
          <div><div className="k">Invoice no.</div><div className="v mono">{number ?? "— at issue"}</div></div>
          <div><div className="k">Issued</div><div className="v mono">{meta.issued ?? "— at issue"}</div></div>
          <div><div className="k">Due</div><div className="v mono">{meta.due ?? "issue + 7 days"}</div></div>
        </div>

        {contract.length > 0 && (
          <>
            <div className="grp-h">
              <span className="t">Contract works — from accepted estimate</span>
              {incAnchored && <span className="t" style={{ color: "var(--muted)" }}>for information — not part of this invoice&apos;s total</span>}
            </div>
            {contract.map(renderLine)}
          </>
        )}
        {variations.length > 0 && (
          <>
            <div className="grp-h"><span className="t">Variations — approved during the job</span></div>
            {variations.map(renderLine)}
          </>
        )}
        {manual.length > 0 && (
          <>
            {(contract.length > 0 || variations.length > 0) && (
              <div className="grp-h"><span className="t">This claim</span></div>
            )}
            {manual.map(renderLine)}
          </>
        )}

        {/* Tom's ruling (24 Aug follow-up): NO manual lines. Every change to
            the invoice travels through Revise scope — measured, engine-priced,
            and SIGNED — so nothing lands here the customer didn't approve. */}
        {isDraft && (
          <a className="add-line" href={`/quote?id=${estimateId}&mode=revision`}
            style={{ display: "block", textAlign: "center", textDecoration: "none" }}
            data-testid="revise-scope-hint">
            Need to change this invoice? Revise scope — priced by the engine, signed by the customer →
          </a>
        )}

        <div className="totals">
          {isFinal && (
            <>
              <div className="trow"><span>Adjusted contract (incl. variations)</span><b>{fmt2(totals.adjustedCents)}</b></div>
              {totals.previouslyInvoicedCents > 0 && (
                <div className="trow"><span>Less previously invoiced{prevNumbers ? ` — ${prevNumbers}` : ""}</span><b>−{fmt2(totals.previouslyInvoicedCents)}</b></div>
              )}
            </>
          )}
          <div className="trow"><span>This invoice — subtotal</span><b>{fmt2(totals.subtotalExCents)}</b></div>
          <div className="trow"><span>GST (10%)</span><b>{fmt2(totals.gstCents)}</b></div>
          {/* Tom, 3 Dec: a paid invoice said "Balance due $X" — its own total. With money
              received the total is the total, and the line under it is what is left. */}
          <div className="trow big"><span>{isFinal && totals.paidCents <= 0 ? "Balance due" : isFinal ? "This invoice — total inc GST" : "Total inc GST"}</span><b data-testid="doc-total">{fmt2(totals.totalIncCents)}</b></div>
          {totals.creditCents > 0 && (
            <div className="trow" data-testid="doc-cash-credit"><span>Cash price adjustment — GST taken off</span><b>−{fmt2(totals.creditCents)}</b></div>
          )}
          {totals.paidCents > 0 && <div className="trow"><span>Received</span><b>−{fmt2(totals.paidCents)}</b></div>}
          {totals.writtenOffCents > 0 && (
            <div className="trow" data-testid="doc-written-off"><span>Written off{writtenOffReason ? ` — ${writtenOffReason}` : ""}</span><b>−{fmt2(totals.writtenOffCents)}</b></div>
          )}
          {(totals.paidCents > 0 || totals.creditCents > 0 || totals.writtenOffCents > 0) && (
            <div className="trow big" data-testid="doc-balance">
              <span>{status === "written_off" ? "Balance due — written off" : totals.balanceCents <= 0 ? "Balance due — paid in full" : "Balance due"}</span><b>{fmt2(totals.balanceCents)}</b>
            </div>
          )}
          {/* Deposit / progress: what the job still owes after this one (Tom, 1 Sep). */}
          {incAnchored && (
            <>
              <div className="trow"><span>Contract total (inc GST)</span><b>{fmt2(totals.adjustedCents)}</b></div>
              <div className="trow" data-testid="remaining-payable">
                <span>Remaining payable after this {kind === "deposit" ? "deposit" : "payment"}</span>
                <b>{fmt2(Math.max(0, totals.adjustedCents - totals.previouslyInvoicedCents - totals.totalIncCents))}</b>
              </div>
            </>
          )}
          {isFinal && (
            drift === 0
              ? <div className="recon" data-testid="recon-line">● Reconciles to the job ledger — nothing owed after this invoice</div>
              : driftResolved
                ? <div className="recon" data-testid="recon-line">● Off-ledger by {fmtSigned2(drift)} — recorded as a one-off adjustment</div>
                : <div className="recon amber" data-testid="recon-line">● {fmtSigned2(drift)} against the job ledger — resolve in the banner above</div>
          )}
          {isDraft && incAnchored && (
            editing === "total" ? (
              <div style={{ marginTop: 10 }}>
                <input type="number" step="0.01" style={editInput} value={dollars} placeholder="New total inc GST (dollars)"
                  onChange={(e) => setDollars(e.target.value)} data-testid="amend-total" />
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <button className="mini cy" disabled={busy || !(Number(dollars) > 0)}
                    onClick={() => run(() => setDraftTotalAction({ invoiceId, estimateId, totalIncCents: Math.round(Number(dollars) * 100) }))}>
                    Save new total
                  </button>
                  <button className="mini" onClick={() => setEditing(null)}>Cancel</button>
                </div>
              </div>
            ) : (
              <button className="mini" style={{ marginTop: 10 }} onClick={() => { setEditing("total"); setDollars((totals.totalIncCents / 100).toFixed(2)); }}>
                Amend the amount
              </button>
            )
          )}
        </div>
      </div>

      <div className="card">
        <h3>Payments — this job</h3>
        {payments.length === 0 && <div className="hint" style={{ marginTop: 6 }}>Nothing received yet.</div>}
        {payments.map((p, i) => (
          <div className="pay" key={i}>
            <div><div className="m">{p.label}</div><div className="s">{p.sub}</div></div>
            <div className="amt">{fmt2(p.amountCents)}</div>
          </div>
        ))}
        <div className="payacts">
          {/* A draft is payable too (Tom, 17 Sep): the server issues it first,
              so money that arrived before the send never forces a send. */}
          <button className="mini" disabled={!["draft", "issued", "sent", "viewed", "partially_paid"].includes(status)}
            title={isDraft ? "Issues the invoice and records the payment — nothing is sent" : undefined}
            onClick={() => { setPaySheet(true); setPayDollars(((isDraft ? Math.max(totals.totalIncCents, 0) : totals.balanceCents) / 100).toFixed(2)); }}>
            Record payment
          </button>
          <Link className="mini cy" href={`/invoicing/job/${estimateId}`}>Request payment</Link>
        </div>
      </div>

      <div className="secacts">
        <a className="mini" href={`/i/${token}?preview=1`} target="_blank" rel="noreferrer">Preview as customer</a>
        <button className="mini" disabled={isDraft} title={isDraft ? "The link goes live at issue" : undefined}
          onClick={() => {
            navigator.clipboard.writeText(`${window.location.origin}/i/${token}`)
              .then(() => setFlash("Pay link copied — paste it anywhere."))
              .catch(() => setFlash(`Pay link: ${window.location.origin}/i/${token}`));
          }}>
          Copy pay link
        </button>
        {isDraft ? (
          <button className="mini" disabled title="The PDF generates at issue and never changes after">PDF</button>
        ) : (
          <a className="mini" href={`/invoicing/inv/${invoiceId}/pdf`} target="_blank" rel="noreferrer">PDF</a>
        )}
        {!isDraft && ["issued", "sent", "viewed", "partially_paid"].includes(status) && (
          <button className="mini" disabled={busy} onClick={() => setSendSheet("resend")}>
            Send again
          </button>
        )}
      </div>

      <div className="note">
        Once issued: number allocated · PDF generated &amp; locked · edits become void-and-reissue or credit note.
      </div>

      <div className="actions">
        <Link className="btn ghost" href={`/invoicing/job/${estimateId}`}>Back to the job</Link>
        {isDraft ? (
          <button className="btn primary" disabled={busy}
            onClick={() => { if (confirm("Issue this invoice and send it to the customer? The number is allocated, the PDF is generated and the document locks.")) setSendSheet("issue"); }}>
            Issue &amp; send…
          </button>
        ) : ["issued", "sent", "viewed", "partially_paid"].includes(status) ? (
          <>
            <button className="btn ghost" disabled={busy} onClick={() => {
              const reason = prompt("Void this invoice — what's the reason? (The number is burnt, not reused.)");
              if (reason?.trim()) run(() => voidInvoiceAction({ invoiceId, estimateId, reason: reason.trim() }));
            }}>Void…</button>
            {/* Tom, 3 Dec: give up the UNPAID balance. Money already received stays paid. No undo. */}
            {totals.balanceCents > 0 && (
              <button className="btn ghost" disabled={busy} data-testid="write-off" onClick={() => {
                const reason = prompt(`Write off the unpaid ${fmt2(totals.balanceCents)} on ${number ?? "this invoice"} — what's the reason?`)?.trim();
                if (!reason) return;
                if (reason.length < 3) { setFlash("Say why it is being written off — a few words at least."); return; }
                const kept = totals.paidCents > 0 ? ` The ${fmt2(totals.paidCents)} already received stays as paid.` : "";
                if (confirm(`Write off ${fmt2(totals.balanceCents)}? It will no longer be owed or chased, and it comes off this job's profit.${kept} This cannot be undone.`)) {
                  run(() => writeOffInvoiceAction({ invoiceId, estimateId, reason }));
                }
              }}>Write off…</button>
            )}
          </>
        ) : (
          <span className="btn ghost" style={{ opacity: 0.6 }}>{STATUS_LABEL[status]}</span>
        )}
      </div>

      {/* record payment sheet */}
      <SendInvoiceSheet
        open={sendSheet !== null}
        verb={sendSheet === "resend" ? "Send again" : "Issue & send"}
        busy={busy}
        onClose={() => setSendSheet(null)}
        onSend={({ message, via }) =>
          run(() => (sendSheet === "resend"
            ? resendInvoiceAction({ invoiceId, estimateId, message, via })
            : issueAndSendAction({ invoiceId, estimateId, message, via })))}
      />
      <div className="scrim" onClick={() => setPaySheet(false)} style={paySheet ? { opacity: 1, pointerEvents: "auto" } : undefined} />
      <div className="sheet" role="dialog" aria-label="Record a payment" style={paySheet ? { transform: "none" } : undefined}>
        <h3>Record a payment</h3>
        <div className="hint">
          {number ?? "This invoice"} · bounded server-side against the balance.
          {isDraft && " Recording issues the invoice (number allocated) without sending it."}
        </div>
        <div className="chips">
          {([["bank_transfer", "Bank"], ["cash", "Cash"], ["other", "Other"]] as const).map(([k, label]) => (
            <button key={k} className={`pchip ${payMethod === k ? "on" : ""}`} onClick={() => setPayMethod(k)}>{label}</button>
          ))}
        </div>
        {payMethod === "cash" && cash.gstOffCents > 0 && (
          <label className="hint" style={{ display: "flex", gap: 8, alignItems: "flex-start", margin: "10px 0" }}>
            <input type="checkbox" checked={cashGstOff} onChange={(e) => setCashGstOff(e.target.checked)} data-testid="cash-gst-off" style={{ width: "auto", marginTop: 2 }} />
            <span>
              <b>Cash price — take the GST off this invoice.</b>{" "}
              {cashOn
                ? <>Owing {fmt2(cash.balanceCents)}, less GST {fmt2(cash.gstOffCents)}: <b data-testid="cash-price-amount">{fmt2(cash.cashCents)}</b> in cash settles it. The invoice itself is not changed — the GST taken off is recorded beside it.</>
                : <>Off: the cash is recorded against the full amount, GST included.</>}
            </span>
          </label>
        )}
        <input type="number" inputMode="decimal" min={0.01} step="0.01" placeholder="Amount received (dollars)"
          value={cashOn ? (cash.cashCents / 100).toFixed(2) : payDollars} readOnly={cashOn} onChange={(e) => setPayDollars(e.target.value)} data-testid="record-amount" />
        <input type="text" placeholder="Reference (optional)" value={payRef} onChange={(e) => setPayRef(e.target.value)} />
        <label className="field-date">
          <span>Payment date</span>
          <input type="date" value={payDate} max={melbourneDate(new Date())}
            onChange={(e) => setPayDate(e.target.value)} data-testid="record-date" />
        </label>
        <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
          <button className="btn ghost" onClick={() => setPaySheet(false)}>Cancel</button>
          <button className="btn primary" disabled={busy || !(cashOn || Number(payDollars) > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(payDate)} data-testid="record-submit"
            onClick={() => run(() => recordPaymentAction({
              invoiceId, estimateId, method: payMethod,
              amountCents: cashOn ? cash.cashCents : Math.round(Number(payDollars) * 100), reference: payRef, receivedOn: payDate,
              cashPrice: cashOn,
            }))}>
            Record
          </button>
        </div>
      </div>
    </div>
  );
}

const editInput: React.CSSProperties = {
  width: "100%", appearance: "none", border: "1px solid var(--line)",
  background: "var(--ink)", color: "var(--text)", fontFamily: "var(--mono)",
  fontSize: 13, padding: "10px 11px", borderRadius: 9,
};

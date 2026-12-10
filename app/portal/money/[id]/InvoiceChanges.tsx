"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { returnOwnInvoiceAction } from "../actions";
import RequestClaim, { type ClaimableJob, type ClaimToAmend } from "../RequestClaim";

/**
 * Amend or cancel an invoice they have sent (Tom, 11 Dec 2026).
 *
 * Which buttons show is decided on the server (ciReturnActions — the mirror of
 * contractor_invoice_return); this only carries the tap. A payment claim is
 * amended in the claim form, which replaces it in one step under the same
 * number. The sign-off invoice has nothing to type: Amend takes it back so its
 * figures refresh, and it is submitted again from the same page.
 */
export default function InvoiceChanges({ id, canAmend, canCancel, claim, startAmending = false, cancelRemoves }: {
  id: string;
  canAmend: boolean;
  canCancel: boolean;
  /** Set for a payment claim: what the amend form needs. Absent for the sign-off invoice. */
  claim?: { job: ClaimableJob; amend: ClaimToAmend; gstRegistered: boolean } | null;
  /** A claim the office sent back opens straight on the form. */
  startAmending?: boolean;
  /** Cancel removes it (a payment claim) rather than putting the draft back (the sign-off invoice). */
  cancelRemoves: boolean;
}) {
  const router = useRouter();
  const [amending, setAmending] = useState(startAmending && !!claim);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!canAmend && !canCancel && !claim) return null;

  function run(action: "amend" | "cancel") {
    setMessage(null);
    startTransition(async () => {
      const r = await returnOwnInvoiceAction({ id, action });
      if (!r.ok) { setMessage(r.message); setConfirming(false); return; }
      if (r.removed) router.push("/portal/money");
      router.refresh();
    });
  }

  return (
    <div style={{ marginTop: 14 }} data-testid="ci-changes">
      {amending && claim ? (
        <RequestClaim jobs={[claim.job]} gstRegistered={claim.gstRegistered} amend={claim.amend}
          onClose={startAmending ? undefined : () => setAmending(false)} />
      ) : null}

      {!confirming && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {(canAmend || claim) && !amending && (
            <button type="button" className="btn gh" disabled={pending} data-testid="ci-amend"
              onClick={() => (claim ? setAmending(true) : run("amend"))}>
              {pending ? "One moment…" : "Amend invoice"}
            </button>
          )}
          {canCancel && (
            <button type="button" className="btn dim" disabled={pending} data-testid="ci-cancel"
              onClick={() => setConfirming(true)}>
              Cancel invoice
            </button>
          )}
        </div>
      )}

      {(canAmend || claim) && !amending && !confirming && !claim && (
        <p className="hint" style={{ padding: 0, marginTop: 8 }}>
          Amend takes it back from the office so the figures refresh. Submit it again when it&rsquo;s right.
        </p>
      )}

      {confirming && (
        <div className="card amberish" style={{ marginTop: 4 }} data-testid="ci-cancel-box">
          <b>Cancel this invoice?</b>
          <p className="hint" style={{ padding: 0, margin: "6px 0 10px" }}>
            {cancelRemoves
              ? "It is taken back from the office and removed. The amount goes back to what you can still invoice on this job."
              : "It is taken back from the office and goes back to Ready to submit. Nothing is paid until you submit it again."}
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn cy" disabled={pending} data-testid="ci-cancel-confirm" onClick={() => run("cancel")}>
              {pending ? "Cancelling…" : "Yes, cancel it"}
            </button>
            <button type="button" className="btn dim" disabled={pending} onClick={() => setConfirming(false)}>Keep it</button>
          </div>
        </div>
      )}

      {message && <p className="hint" role="status" data-testid="ci-change-message">{message}</p>}
    </div>
  );
}

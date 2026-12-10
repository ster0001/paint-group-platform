/**
 * Contractor-invoice states, mirrored from the database (Step 5).
 *
 * The truth lives in migration 20261119's contractor_invoices_guard trigger —
 * a BEFORE UPDATE/DELETE guard every writer passes through, RPCs included.
 * This module is the read-side mirror so screens and tests can ask the same
 * question without a round trip; ciStateMachine.test.ts greps the migration so
 * the two lists cannot drift.
 *
 * draft → submitted → approved → paid, one direction, no skips — except the
 * ⚑9 RCTI shortcut draft → approved (the platform issues on the contractor's
 * behalf; the guard allows it only when the row carries rcti = true).
 */

export const CI_STATUSES = ["draft", "submitted", "approved", "paid"] as const;
export type CiStatus = (typeof CI_STATUSES)[number];

export const CI_TRANSITIONS: ReadonlyArray<readonly [CiStatus, CiStatus]> = [
  ["draft", "submitted"],
  ["submitted", "approved"],
  ["approved", "paid"],
  ["draft", "approved"], // RCTI only — the guard checks the row's flag
];

/**
 * Payments merge Step 5 (20270258): Undo of a one-press Approve or Paid. The
 * guard admits these ONLY while `app.ci_undo` is set — by
 * contractor_invoice_unapprove / contractor_invoice_unpay, inside their 10-minute
 * window. No other writer can move a contractor invoice backwards.
 */
export const CI_UNDO_TRANSITIONS: ReadonlyArray<readonly [CiStatus, CiStatus]> = [
  ["approved", "submitted"],
  ["paid", "approved"],
];

/**
 * Amend / cancel / decline (20270329): a sent or approved invoice steps back to
 * draft — the contractor's own (until it is approved) or the office's, with a
 * reason. The guard admits these ONLY while `app.ci_return` is set, by
 * contractor_invoice_return (and the amend path of contractor_invoice_request).
 * Paid never moves.
 */
export const CI_RETURN_TRANSITIONS: ReadonlyArray<readonly [CiStatus, CiStatus]> = [
  ["submitted", "draft"],
  ["approved", "draft"],
];

export type CiReturnAction = "amend" | "cancel" | "decline";

/**
 * What each side may do to an invoice, mirroring contractor_invoice_return.
 * The contractor: amend or cancel while it is with the office; cancel a payment
 * claim that is already back with them. The office: decline a sent one, cancel
 * a sent or approved one. Never a paid invoice, never a bonus.
 */
export function ciReturnActions(
  who: "contractor" | "office",
  ci: { status: CiStatus | string; source: string },
): CiReturnAction[] {
  if (ci.source === "bonus" || ci.status === "paid") return [];
  if (who === "office") {
    if (ci.status === "submitted") return ["decline", "cancel"];
    return ci.status === "approved" ? ["cancel"] : [];
  }
  if (ci.status === "submitted") return ["amend", "cancel"];
  return ci.status === "draft" && ci.source === "claim" ? ["cancel"] : [];
}

export function ciCanTransition(from: CiStatus, to: CiStatus, rcti = false): boolean {
  if (from === "draft" && to === "approved") return rcti;
  return CI_TRANSITIONS.some(([f, t]) => f === from && t === to);
}

/** Only drafts delete — a submitted contractor invoice is a document. */
export function ciCanDelete(status: CiStatus): boolean {
  return status === "draft";
}

/** The document heading is a legal statement, pinned at submission. */
export function ciDocumentHeading(gstRegisteredAtSubmit: boolean | null): string {
  return gstRegisteredAtSubmit ? "TAX INVOICE" : "INVOICE";
}

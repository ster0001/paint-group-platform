/**
 * The office mark on an estimate (Tom, 3 Dec 2026) — "Estimate booked" and
 * "Not interested".
 *
 * A MARK, not a status: `estimates.status` (draft → sent → accepted / declined
 * / expired) is untouched and nothing here moves it. The mark is what the
 * office has decided about the lead, shown as a solid pill on the estimates
 * list. It is written only by the definer RPC `estimate_set_office_mark`
 * (migration 20270324); this module is the app's mirror of that function's
 * rules, pure, and the one place the two labels live.
 *
 * `not_interested` also stops OUR chasing — the estimate sequence sweep and the
 * CRM follow-up / lapsed work items read `chasingStopped`. The customer is
 * told nothing.
 */
export const OFFICE_MARKS = ["estimate_booked", "not_interested"] as const;
export type OfficeMark = (typeof OFFICE_MARKS)[number];

export const OFFICE_MARK_LABEL: Record<OfficeMark, string> = {
  estimate_booked: "Estimate booked",
  not_interested: "Not interested",
};

export function isOfficeMark(value: unknown): value is OfficeMark {
  return typeof value === "string" && (OFFICE_MARKS as readonly string[]).includes(value);
}

/** Anything that is not one of the two marks reads as "no mark". */
export function officeMarkOf(value: unknown): OfficeMark | null {
  return isOfficeMark(value) ? value : null;
}

export function officeMarkLabel(value: unknown): string | null {
  const mark = officeMarkOf(value);
  return mark ? OFFICE_MARK_LABEL[mark] : null;
}

/**
 * May this estimate carry this mark? Mirrors the RPC: clearing is always
 * allowed; a signed (accepted) job cannot be marked "Not interested".
 */
export function officeMarkAllowed(status: string | null | undefined, mark: OfficeMark | null): boolean {
  if (mark === null) return true;
  if (mark === "not_interested" && status === "accepted") return false;
  return true;
}

/** A lead we do not want gets no follow-up from us: no sequence message, no chase item. */
export function chasingStopped(mark: unknown): boolean {
  return mark === "not_interested";
}

/** The RPC's answers, as the sentence the office reads. */
export function officeMarkError(answer: string): string {
  if (answer === "error:not_staff") return "Staff only.";
  if (answer === "error:not_found") return "That estimate could not be found.";
  if (answer === "conflict:accepted") return "This estimate has been accepted, so it can't be marked Not interested.";
  if (answer === "error:bad_mark") return "That mark is not one of the choices.";
  return "Could not save that — try again.";
}

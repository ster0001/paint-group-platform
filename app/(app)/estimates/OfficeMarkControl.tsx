"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setOfficeMarkAction } from "./actions";
import { OFFICE_MARKS, OFFICE_MARK_LABEL, isOfficeMark, officeMarkAllowed, type OfficeMark } from "@/lib/estimate/officeMark";

/**
 * Tom, 3 Dec 2026: the office mark on an estimates-list row — "Estimate
 * booked" (a visit is booked for this lead) and "Not interested" (a job we do
 * not want; our chasing stops, the customer is told nothing).
 *
 * The pill is SOLID so it reads at a glance down the list; the small select
 * under it sets or clears the mark. The rule (no "Not interested" on an
 * accepted estimate) is `officeMarkAllowed`, mirrored by the RPC, which is the
 * authority — this only greys the option out.
 *
 * The parent keys this component on the server's mark, so a refresh that
 * brings a different value resets the optimistic one.
 */
const PILL: Record<OfficeMark, string> = {
  estimate_booked: "bg-emerald-600 text-white",
  not_interested: "bg-gray-500 text-white",
};

export default function OfficeMarkControl({ estimateId, status, mark }: { estimateId: string; status: string; mark: OfficeMark | null }) {
  const router = useRouter();
  const [shown, setShown] = useState<OfficeMark | null>(mark);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  function choose(value: string) {
    const next = isOfficeMark(value) ? value : null;
    if (next === shown) return;
    const before = shown;
    setShown(next);
    setError("");
    start(async () => {
      const r = await setOfficeMarkAction({ estimateId, mark: next });
      if (!r.ok) { setShown(before); setError(r.message); return; }
      router.refresh();
    });
  }

  return (
    <div className="normal-case">
      {shown && (
        <span
          className={`mb-1 inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${PILL[shown]}`}
          data-testid={`office-mark-${estimateId}`}
          data-mark={shown}
        >
          {OFFICE_MARK_LABEL[shown]}
        </span>
      )}
      <select
        aria-label="Office mark"
        value={shown ?? ""}
        disabled={pending}
        onChange={(e) => choose(e.target.value)}
        className="block w-full max-w-[7.5rem] rounded border border-gray-200 bg-white px-1 py-0.5 text-[11px] text-gray-600 hover:border-gray-400 disabled:opacity-60"
        data-testid={`office-mark-select-${estimateId}`}
      >
        <option value="">{shown ? "Clear mark" : "Mark…"}</option>
        {OFFICE_MARKS.map((m) => (
          <option key={m} value={m} disabled={!officeMarkAllowed(status, m)}>{OFFICE_MARK_LABEL[m]}</option>
        ))}
      </select>
      {error && <span className="mt-1 block text-[11px] text-red-700" role="alert" data-testid={`office-mark-error-${estimateId}`}>{error}</span>}
    </div>
  );
}

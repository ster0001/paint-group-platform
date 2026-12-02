"use client";

import { useState, useTransition } from "react";
import { setFollowupOn, snoozeOn } from "./recordActions";

/**
 * Tom, 3 Dec: "Quick 'x' removal of reminders in CRM". One tap clears the date
 * itself (not a dismissal of the card — a dismissal hid every later reminder on
 * the customer too). The action revalidates Today and the record, so the card
 * or the flag leaves with the refresh.
 */
export default function ClearReminder({ accountId, which, className = "qclear" }: {
  accountId: string;
  which: "reminder" | "snooze";
  className?: string;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [pending, start] = useTransition();
  if (gone) return null;
  const label = which === "reminder" ? "Remove this follow-up date" : "Remove this snooze";
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={pending}
        aria-label={label}
        title={label}
        data-testid={`clear-${which}-x`}
        onClick={() =>
          start(async () => {
            const res = which === "reminder" ? await setFollowupOn(accountId, null, "") : await snoozeOn(accountId, null, "");
            if (res.ok) setGone(true);
            else setMessage(res.message);
          })
        }
      >
        {pending ? "…" : "×"}
      </button>
      {message && <span className="qdmsg">{message}</span>}
    </>
  );
}

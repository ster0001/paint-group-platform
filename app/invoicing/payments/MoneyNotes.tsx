"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addMoneyNoteAction, deleteMoneyNoteAction } from "../actions";

/**
 * Dated notes on a job's money (Tom, 3 Dec 2026: "add a notes column in the by
 * job stage area … to be able to add dated notes"). The office types the
 * words; the date is the day the note was saved. These are the two controls —
 * add (a row, a card, the job panel) and delete (the panel, for a mistake).
 * What a note says and when is rendered by the server from the row.
 */

export function AddMoneyNote({ estimateId, label = "+ note" }: { estimateId: string; label?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [err, setErr] = useState("");
  const [busy, start] = useTransition();

  const save = () => {
    const text = body.trim();
    if (!text) { setErr("Write the note first."); return; }
    start(async () => {
      const r = await addMoneyNoteAction({ estimateId, body: text });
      if (!r.ok) { setErr(r.message); return; }
      setErr(""); setBody(""); setOpen(false);
      router.refresh();
    });
  };

  if (!open) {
    return <button type="button" className="noteadd" data-testid="money-note-add" onClick={() => setOpen(true)}>{label}</button>;
  }
  return (
    <form className="noteform" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <input
        autoFocus type="text" maxLength={500} value={body} disabled={busy} placeholder="e.g. promised Friday"
        aria-label="Note" data-testid="money-note-input"
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") { setOpen(false); setErr(""); } }}
      />
      <button type="submit" className="b sm pri" disabled={busy} data-testid="money-note-save">{busy ? "Saving…" : "Save"}</button>
      <button type="button" className="b sm" disabled={busy} onClick={() => { setOpen(false); setErr(""); }}>Cancel</button>
      {err ? <span className="err" role="alert">{err}</span> : null}
    </form>
  );
}

export function DeleteMoneyNote({ id, estimateId }: { id: string; estimateId: string }) {
  const router = useRouter();
  const [err, setErr] = useState("");
  const [busy, start] = useTransition();
  return (
    <>
      <button
        type="button" className="notedel" disabled={busy} aria-label="Delete this note" title="Delete this note" data-testid="money-note-delete"
        onClick={() => start(async () => {
          const r = await deleteMoneyNoteAction({ id, estimateId });
          if (!r.ok) setErr(r.message); else { setErr(""); router.refresh(); }
        })}
      >✕</button>
      {err ? <span className="err" role="alert">{err}</span> : null}
    </>
  );
}

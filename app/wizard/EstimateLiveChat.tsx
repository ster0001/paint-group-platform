"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createClient } from "@/lib/supabase/client";
import { reportError } from "@/lib/monitoring/report";
import { AFTER_HOURS_NOTE } from "@/lib/messaging/officeHours";
import "./estimate-live-chat.css";

/**
 * The estimate's own chat, live on the wizard (Tom, 6 Dec 2026: "allow to be
 * able to use the chat function in the estimate to talk to the customers
 * while they are putting their details in live").
 *
 * Once the range has shown, the customer's estimate exists and has a share
 * token; this draws THAT thread (`estimate_messages`, the same one the office
 * writes on from the estimate's Chat tab and the chat pop-up, and the same one
 * `/e/[token]` shows) as a bubble on the range screen and on the quote stage.
 * A line from the office — the welcome line, or a person typing — appears
 * within a few seconds with a count on the bubble and a one-line preview; the
 * customer answers in place through `/api/estimates/chat`, which tells the
 * office.
 *
 * It reads `get_estimate_thread_by_token` (the token is the customer's
 * authorisation, as on their page) on a short poll rather than Realtime: the
 * table has no customer read policy to subscribe through, and must not get
 * one. Nothing is drawn until the thread has a line, so a job with the welcome
 * switched off and no message shows no second chat button.
 *
 * Rendered through a portal on <body>: the wizard's screens slide with a
 * transform, and a fixed element inside a transformed ancestor is pinned to
 * that ancestor, not the window (the foot-bar trap of 4 Nov 2026).
 */
type Line = { id: string; direction: "staff" | "customer"; body: string; author_name: string | null; created_at: string };

const POLL_MS = 6_000;
const seenKey = (token: string) => `pg-est-chat-seen:${token.slice(0, 16)}`;

export default function EstimateLiveChat({ token, brandName, staffName }: { token: string; brandName: string; staffName?: string | null }) {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [thread, setThread] = useState<Line[]>([]);
  const [seen, setSeen] = useState(0);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [closedNote, setClosedNote] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await createClient().rpc("get_estimate_thread_by_token", { p_token: token });
    // A failed read keeps what is on screen (the next poll tries again) rather than emptying the conversation.
    if (error) { reportError(error, { where: "estimateLiveChat.thread", bestEffort: true }); return; }
    setThread((data as Line[] | null) ?? []);
  }, [token]);

  useEffect(() => {
    const t = setTimeout(() => {
      setMounted(true);
      try { setSeen(Number(window.localStorage.getItem(seenKey(token)) ?? "0") || 0); } catch { /* no storage: everything reads as new once */ }
      void load();
    }, 0);
    const iv = setInterval(() => { if (document.visibilityState === "visible") void load(); }, POLL_MS);
    return () => { clearTimeout(t); clearInterval(iv); };
  }, [load, token]);

  const fromUs = thread.filter((m) => m.direction === "staff");
  const unread = open ? 0 : Math.max(0, fromUs.length - seen);
  const newest = fromUs[fromUs.length - 1] ?? null;

  // Reading it is opening it: the count clears and stays cleared on the next page of the wizard.
  useEffect(() => {
    if (!open) return;
    const n = fromUs.length;
    const t = setTimeout(() => {
      setSeen(n);
      try { window.localStorage.setItem(seenKey(token), String(n)); } catch { /* fine */ }
      endRef.current?.scrollIntoView({ block: "end" });
    }, 0);
    return () => clearTimeout(t);
  }, [open, fromUs.length, thread.length, token]);

  async function send() {
    const body = draft.trim();
    if (!body || busy) return;
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/estimates/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, body }) });
      const j = await r.json().catch(() => null) as { error?: string; afterHours?: boolean; offlineReplied?: boolean } | null;
      if (!r.ok) { setErr(j?.error || "That didn't go through — please try again."); return; }
      setDraft("");
      // Out of hours the server stores the "we are offline" line on the thread; only when it could not is the note drawn here.
      setClosedNote(Boolean(j?.afterHours) && !j?.offlineReplied);
      await load();
    } catch {
      setErr("That didn't go through — check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!mounted || (thread.length === 0 && !open)) return null;
  const who = (m: Line) => (m.direction === "customer" ? "You" : m.author_name || staffName || brandName);

  return createPortal(
    <div className={`elc ${open ? "open" : ""}`} data-testid="est-chat">
      {open && (
        <div className="elc-panel" role="dialog" aria-label={`Chat with ${brandName}`} data-testid="est-chat-panel">
          <div className="elc-head">
            <b>Chat with {brandName}</b>
            <button type="button" className="elc-x" onClick={() => setOpen(false)} aria-label="Minimise chat" data-testid="est-chat-close">–</button>
          </div>
          <div className="elc-log" data-testid="est-chat-log">
            {thread.map((m) => (
              <div key={m.id} className={`elc-msg ${m.direction === "customer" ? "me" : "them"}`} data-testid={`est-chat-${m.direction}`}>
                <span className="elc-who">{who(m)}</span>
                <span>{m.body}</span>
              </div>
            ))}
            {closedNote && <p className="elc-note" role="status" data-testid="est-chat-closed-note">{AFTER_HOURS_NOTE}</p>}
            {err && <p className="elc-err" role="alert">{err}</p>}
            <div ref={endRef} />
          </div>
          <form className="elc-input" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Type a message…" aria-label="Message" disabled={busy} data-testid="est-chat-text" />
            <button type="submit" disabled={busy || !draft.trim()} data-testid="est-chat-send">{busy ? "Sending…" : "Send"}</button>
          </form>
        </div>
      )}
      {!open && unread > 0 && newest && (
        <button type="button" className="elc-teaser" onClick={() => setOpen(true)} data-testid="est-chat-teaser">
          <span className="elc-who">{who(newest)}</span>
          <span className="elc-teaser-body">{newest.body}</span>
        </button>
      )}
      <button type="button" className="elc-bubble" onClick={() => setOpen((v) => !v)} aria-label={open ? "Minimise chat" : unread ? `Chat — ${unread} new message${unread === 1 ? "" : "s"}` : "Chat with us"} aria-expanded={open} data-testid="est-chat-bubble">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /></svg>
        <span className="elc-bubble-lbl">Chat</span>
        {unread > 0 && <span className="elc-badge" data-testid="est-chat-badge">{unread}</span>}
      </button>
    </div>,
    document.body,
  );
}

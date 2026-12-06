"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { browserClient } from "@/lib/supabase/lazyClient";
import { useLiveConversation } from "@/app/estimate/assist/useLiveConversation";
import { staffEstimateThreadAction, type EstimateChatMessage } from "./estimateChatActions";
import { replyToEstimateChatAction } from "@/app/quote/actions";
import { OPEN_ESTIMATE_CHAT, type OpenEstimateChatDetail } from "./staffDockBus";
import "./staffdock.css";

/**
 * Tom, 8 Sep 2026: "if someone messages on the chat bot, it doesn't matter
 * which page staff are on — the chat pops up in the bottom-left corner,
 * minimisable, with the customer's message, so they can talk to the customer
 * while doing other things. Make it make a noise when a message comes in."
 *
 * Mounted by every staff shell. Reads /api/agent/inbox (every open hand-off
 * with the last line), refreshes on a Realtime insert into agent_messages,
 * pops open and chimes when a customer line arrives that this browser has
 * not seen, and holds the whole conversation — claim, reply, resolve —
 * through the same /api/agent/handoff route the full chat page uses.
 */
type Row = {
  kind?: "agent" | "estimate";
  conversationId: string; handoffId: string; status: string; reason: string; requestedAt: string;
  claimedBy: string | null; mine: boolean;
  who: string; phone: string | null; accountId: string | null; estimateId: string | null;
  lastText: string; lastRole: string; lastAt: string; lastId: string; lastCustomerAt: string | null;
};
type Msg = { id: string; role: "user" | "assistant" | "staff" | "system"; text: string; createdAt: string };

const SEEN_KEY = "pg-dock-seen";      // conversationId → last customer line id this browser has seen
const OPEN_KEY = "pg-dock-open";      // "1" while expanded
const SOUND_KEY = "pg-dock-sound";    // "off" to mute
const VOLUME_KEY = "pg-dock-volume";  // 0–100 (Tom, 29 Sep: a volume for the chime)
const DEFAULT_VOLUME = 50;
/** The stored volume, clamped; the default when nothing is stored or storage is blocked. */
function readVolume(): number {
  try {
    const n = Number(window.localStorage.getItem(VOLUME_KEY));
    return Number.isFinite(n) && n >= 0 && n <= 100 && window.localStorage.getItem(VOLUME_KEY) !== null ? Math.round(n) : DEFAULT_VOLUME;
  } catch { return DEFAULT_VOLUME; }
}

function readSeen(): Record<string, string> { try { return JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? "{}"); } catch { return {}; } }
function writeSeen(v: Record<string, string>) { try { window.localStorage.setItem(SEEN_KEY, JSON.stringify(v)); } catch { /* fine */ } }
// Tom, 3 Dec: "not to keep reopening if we don't respond to a message". A customer line
// pops the dock open and chimes ONCE. Minimising it is an answer: the badge stays until the
// row is read, but the same line never reopens the dock on the next 12 s poll.
const ANNOUNCED_KEY = "pg-dock-announced"; // conversationId → last customer line id that already popped + chimed
function readAnnounced(): Record<string, string> { try { return JSON.parse(window.localStorage.getItem(ANNOUNCED_KEY) ?? "{}"); } catch { return {}; } }
function writeAnnounced(v: Record<string, string>) { try { window.localStorage.setItem(ANNOUNCED_KEY, JSON.stringify(v)); } catch { /* fine */ } }

/** A short two-note chime from the Web Audio API — no file to host, no
 *  autoplay download; browsers allow it once the person has clicked anything. */
function chime(volume = DEFAULT_VOLUME) {
  // 0–100 → gain. The old fixed 0.25 sits at 50; the curve is gentle at the
  // bottom so "quiet" is quiet, and 100 is twice the old level.
  const gain = Math.max(0, Math.min(1, volume / 100)) ** 1.6 * 0.5;
  if (gain <= 0.0002) return;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const play = (freq: number, at: number) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = "sine"; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(gain, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.35);
      o.connect(g); g.connect(ctx.destination); o.start(at); o.stop(at + 0.4);
    };
    play(880, ctx.currentTime); play(1175, ctx.currentTime + 0.18);
    setTimeout(() => { void ctx.close(); }, 1200);
  } catch { /* no sound is not an error */ }
}

const ago = (iso: string) => {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  return m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
};

export default function StaffChatDock() {
  const [rows, setRows] = useState<Row[]>([]);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [unseen, setUnseen] = useState<Set<string>>(new Set());
  const [sound, setSound] = useState(true);
  const [volume, setVolume] = useState(DEFAULT_VOLUME);
  const volumeRef = useRef(DEFAULT_VOLUME);
  const seenRef = useRef<Record<string, string>>({});
  const announcedRef = useRef<Record<string, string>>({});
  const firstLoad = useRef(true);
  // Payments → Message (Step 4): a thread opened from elsewhere, with a draft. The
  // row is synthesised when the thread isn't in the inbox (no recent customer line).
  const [compose, setCompose] = useState<(OpenEstimateChatDetail & { nonce: number }) | null>(null);

  // Remembered choices, read after mount (deferred a tick — the lint rule
  // keeps state changes out of effect bodies; a server render has no storage).
  useEffect(() => {
    seenRef.current = readSeen();
    announcedRef.current = readAnnounced();
    const t = setTimeout(() => {
      try { setOpen(window.localStorage.getItem(OPEN_KEY) === "1"); setSound(window.localStorage.getItem(SOUND_KEY) !== "off"); setVolume(readVolume()); } catch { /* fine */ }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/agent/inbox", { cache: "no-store" });
      if (!res.ok) return;
      const j = (await res.json()) as { rows?: Row[] };
      const next = j.rows ?? [];
      setRows(next);
      // A customer line this browser hasn't seen → badge; the first time it shows → pop open, chime.
      const fresh = new Set<string>();
      let unannounced = false;
      const announced = { ...announcedRef.current };
      for (const r of next) {
        if (r.lastRole !== "user") continue;
        if (seenRef.current[r.conversationId] === r.lastId) continue;
        fresh.add(r.conversationId);
        if (announced[r.conversationId] !== r.lastId) { announced[r.conversationId] = r.lastId; unannounced = true; }
      }
      setUnseen(fresh);
      // Once per customer line: an unread line that already popped stays a badge on the pill.
      if (unannounced) {
        announcedRef.current = announced; writeAnnounced(announced);
        // Tom, 3 Dec: with the bell off the dock neither chimes nor pops open — the
        // red count on the pill is the only sign. Another person may be the one answering.
        // The pop is REMEMBERED (as a tap on the pill would be): it stays open on the next
        // page until somebody minimises it. Unremembered, it opened on the page the line
        // arrived on and was gone after one navigation, with nothing left to reopen it.
        if (sound) { setOpen(true); try { window.localStorage.setItem(OPEN_KEY, "1"); } catch { /* fine */ } }
        // Quiet on the very first load only when nothing is new; a customer
        // already waiting when the page opens still deserves the chime.
        if (sound) chime(volumeRef.current);
      }
      firstLoad.current = false;
    } catch { /* the next poll retries */ }
  }, [sound]);

  useEffect(() => {
    const first = setTimeout(() => { void refresh(); }, 0);
    const timer = setInterval(() => { void refresh(); }, 12_000);
    // Realtime: any new agent message (staff may read them all) refreshes the inbox at once.
    // The client loads on first use (lib/supabase/lazyClient.ts): the dock is on every staff
    // page, and a static import put supabase-js (~58KB gzipped) in every page's first bundle.
    // It is asked for two seconds after mount, not at hydration: Lighthouse charges every
    // script requested before the largest paint to that paint, and hydration lands within a few
    // ms of it (Movements, 21 Oct 2026). The first inbox read above is not delayed; a line that
    // arrives inside those two seconds is caught by it or by the 12 s poll.
    let live: { supabase: SupabaseClient; channel: RealtimeChannel } | null = null;
    let gone = false;
    const realtime = setTimeout(() => {
      void browserClient().then((supabase) => {
        if (gone) return;
        const channel = supabase.channel("staff-dock")
          .on("postgres_changes", { event: "INSERT", schema: "public", table: "agent_messages" }, () => { void refresh(); })
          .on("postgres_changes", { event: "INSERT", schema: "public", table: "agent_handoffs" }, () => { void refresh(); })
          .subscribe();
        live = { supabase, channel };
      });
    }, 2000);
    return () => { gone = true; clearTimeout(first); clearInterval(timer); clearTimeout(realtime); if (live) void live.supabase.removeChannel(live.channel); };
  }, [refresh]);

  useEffect(() => {
    const onOpen = (ev: Event) => {
      const d = (ev as CustomEvent<OpenEstimateChatDetail>).detail;
      if (!d?.estimateId) return;
      setCompose({ ...d, nonce: Date.now() });
      setSelected(`est:${d.estimateId}`);
      setOpen(true);
      try { window.localStorage.setItem(OPEN_KEY, "1"); } catch { /* fine */ }
    };
    window.addEventListener(OPEN_ESTIMATE_CHAT, onOpen);
    return () => window.removeEventListener(OPEN_ESTIMATE_CHAT, onOpen);
  }, []);

  const markSeen = (r: Row) => {
    if (r.lastRole === "user") { seenRef.current = { ...seenRef.current, [r.conversationId]: r.lastId }; writeSeen(seenRef.current); }
    setUnseen((u) => { const n = new Set(u); n.delete(r.conversationId); return n; });
  };
  const toggleOpen = (v: boolean) => { setOpen(v); try { window.localStorage.setItem(OPEN_KEY, v ? "1" : "0"); } catch { /* fine */ } };
  const toggleSound = () => { const v = !sound; setSound(v); try { window.localStorage.setItem(SOUND_KEY, v ? "on" : "off"); } catch { /* fine */ } };
  // Tom, 29 Sep: a volume for the chime. Dragging the slider plays it at the
  // new level (on release), so the setting is heard, not guessed.
  const setVolumeAndKeep = (v: number) => { setVolume(v); volumeRef.current = v; try { window.localStorage.setItem(VOLUME_KEY, String(v)); } catch { /* fine */ } };

  // Tom, 20 Sep: "always keep the live chat box visible in the bottom
  // corner, regardless of which page you are on" — the pill stays put with
  // nothing open too, so it is always where they left it.
  const composed: Row | null = compose && selected === `est:${compose.estimateId}` ? {
    kind: "estimate", conversationId: `est:${compose.estimateId}`, handoffId: "", status: "open", reason: "", requestedAt: "",
    claimedBy: null, mine: true, who: compose.who, phone: compose.phone, accountId: compose.accountId, estimateId: compose.estimateId,
    lastText: "", lastRole: "staff", lastAt: "", lastId: "", lastCustomerAt: null,
  } : null;
  const current = selected ? rows.find((r) => r.conversationId === selected) ?? composed : null;
  const draft = compose && current && current.conversationId === `est:${compose.estimateId}` ? compose : null;
  const waitingCount = rows.filter((r) => r.status === "requested").length;

  return (
    <div className="pgdock" data-testid="staff-dock" data-open={open ? "1" : "0"} data-unseen={unseen.size}>
      {open ? (
        <div className="dk-panel" role="dialog" aria-label="Customer chats">
          {current ? (
            current.kind === "estimate"
              ? <EstimateDockThread key={`${current.conversationId}:${draft?.nonce ?? 0}`} row={current} compose={draft}
                  onBack={() => { setSelected(null); setCompose(null); }} onMinimise={() => toggleOpen(false)}
                  onActivity={refresh} onSent={() => setCompose(null)} />
              : <DockThread row={current} onBack={() => setSelected(null)} onMinimise={() => toggleOpen(false)} onActivity={refresh} />
          ) : (
            <>
              <div className="dk-head">
                <b>Customer chats</b>
                <span className="dk-sub">{waitingCount ? `${waitingCount} waiting for a person` : rows.length ? "Live" : "Nothing open"}</span>
                <span className="dk-vol" title="Chime volume">
                  <button type="button" className="dk-sound" onClick={toggleSound} title={sound ? "Turn off the chime and the pop-up" : "Chime and pop up on a new message"} data-testid="dock-sound">{sound ? "🔔" : "🔕"}</button>
                  <input type="range" min={0} max={100} step={5} value={sound ? volume : 0} disabled={!sound}
                    onChange={(e) => setVolumeAndKeep(Number(e.target.value))}
                    onMouseUp={() => { if (sound) chime(volumeRef.current); }}
                    onTouchEnd={() => { if (sound) chime(volumeRef.current); }}
                    onKeyUp={(e) => { if (sound && /^Arrow/.test(e.key)) chime(volumeRef.current); }}
                    aria-label="Chime volume" data-testid="dock-volume" />
                </span>
                <button type="button" className="dk-x" onClick={() => toggleOpen(false)} aria-label="Minimise" data-testid="dock-minimise">—</button>
              </div>
              <div className="dk-list" data-testid="dock-list">
                {rows.length === 0 && <p className="dk-empty">No customer is chatting right now. This corner lights up — and chimes — when one does.</p>}
                {rows.map((r) => (
                  <button type="button" key={r.conversationId} className={`dk-row ${unseen.has(r.conversationId) ? "unread" : ""}`} onClick={() => { markSeen(r); setSelected(r.conversationId); }} data-testid="dock-row">
                    <span className="dk-who">
                      {r.who}
                      <span className={`dk-state ${r.status === "requested" ? "wait" : "live"}`}>{r.status === "requested" ? "Waiting" : r.mine ? "You" : "Live"}</span>
                      <span className="dk-when">{ago(r.lastAt)}</span>
                    </span>
                    <span className="dk-last">{r.kind === "estimate" ? "Estimate chat · " : ""}{r.lastRole === "user" ? "" : r.lastRole === "staff" ? "You: " : "Assistant: "}{r.lastText || "…"}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      ) : (
        <button type="button" className="dk-pill" onClick={() => toggleOpen(true)} aria-label="Open customer chats" data-testid="dock-pill">
          <span aria-hidden="true">💬</span>
          <span>{waitingCount ? `${waitingCount} waiting` : rows.length ? `${rows.length} chat${rows.length === 1 ? "" : "s"}` : "Live chat"}</span>
          {unseen.size > 0 ? <span className="dk-badge" data-testid="dock-badge">{unseen.size}</span> : rows.length > 0 ? <span className="dk-badge quiet">{rows.length}</span> : null}
        </button>
      )}
    </div>
  );
}

function DockThread({ row, onBack, onMinimise, onActivity }: { row: Row; onBack: () => void; onMinimise: () => void; onActivity: () => void }) {
  const [transcript, setTranscript] = useState<Msg[]>([]);
  const [status, setStatus] = useState<string>("open");
  const [handoff, setHandoff] = useState<{ status: string } | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useLiveConversation(row.conversationId, (snap) => { setTranscript(snap.transcript); setStatus(snap.status); setHandoff(snap.handoff); }, { pollMs: 6_500 });
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [transcript.length]);

  async function post(body: Record<string, unknown>) {
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/agent/handoff", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversationId: row.conversationId, ...body }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error ?? "That didn't go through."); return null; }
      onActivity();
      return j;
    } catch { setError("That didn't go through — check the connection."); return null; }
    finally { setBusy(false); }
  }

  const waiting = status === "handed_off" && handoff?.status === "requested";
  return (
    <>
      <div className="dk-head">
        <button type="button" className="dk-back" onClick={onBack} aria-label="Back to the list">‹</button>
        <b>{row.who}</b>
        <span className="dk-sub">{waiting ? "Waiting for a person" : status === "handed_off" ? "Live" : status === "closed" ? "Closed" : "With the assistant"}</span>
        <button type="button" className="dk-x" onClick={onMinimise} aria-label="Minimise" data-testid="dock-minimise">—</button>
      </div>
      <div className="dk-actions">
        {waiting && <button type="button" className="dk-btn primary" disabled={busy} onClick={() => void post({ action: "claim" })} data-testid="dock-claim">I&rsquo;ll take it</button>}
        {row.phone && <a className="dk-btn" href={`tel:${row.phone.replace(/\s+/g, "")}`}>Call {row.phone}</a>}
        {row.accountId && <a className="dk-btn" href={`/crm/customers/${row.accountId}`}>Record</a>}
        <a className="dk-btn" href={`/crm/chat/${row.conversationId}`}>Full page</a>
        {status === "handed_off" && <button type="button" className="dk-btn" disabled={busy} onClick={() => { if (window.confirm("Mark this chat as sorted? The assistant takes it back.")) void post({ action: "resolve" }); }} data-testid="dock-resolve">Sorted</button>}
      </div>
      <div className="dk-log" data-testid="dock-log">
        {transcript.map((m) => (
          <div key={m.id} className={`dk-msg ${m.role === "staff" ? "me" : m.role === "system" ? "sys" : "them"}`} data-testid={`dock-msg-${m.role}`}>
            {m.role !== "staff" && m.role !== "system" && <span className="dk-role">{m.role === "user" ? row.who : "Assistant"}</span>}
            <span>{m.text}</span>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      {error && <p className="dk-err" role="alert">{error}</p>}
      <form className="dk-input" onSubmit={async (e) => { e.preventDefault(); if (!text.trim()) return; const j = await post({ action: "reply", text }); if (j?.message) setText(""); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Reply to the customer…" aria-label="Reply" disabled={busy || status === "closed"} data-testid="dock-input" />
        <button type="submit" disabled={busy || !text.trim() || status === "closed"} data-testid="dock-send">Send</button>
      </form>
    </>
  );
}

/**
 * Tom, 20 Sep: the estimate chat, in the dock. Same thread the customer sees
 * on their estimate and in the portal's Messages tab; a reply here goes
 * through the builder's reply action, so the customer gets the same text
 * and email they would from the estimate page.
 */
function EstimateDockThread({ row, compose = null, onBack, onMinimise, onActivity, onSent }: {
  row: Row; compose?: OpenEstimateChatDetail | null; onBack: () => void; onMinimise: () => void; onActivity: () => void; onSent?: () => void;
}) {
  const estimateId = row.estimateId ?? row.conversationId.replace(/^est:/, "");
  const [messages, setMessages] = useState<EstimateChatMessage[]>([]);
  const [tpl, setTpl] = useState(compose?.selected ?? "");
  const [text, setText] = useState(compose?.presets.find((p) => p.key === compose.selected)?.text ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await staffEstimateThreadAction({ estimateId });
      if (r) setMessages(r.messages);
    } catch { /* the next poll retries */ }
  }, [estimateId]);
  useEffect(() => {
    const first = setTimeout(() => { void load(); }, 0);
    const t = setInterval(() => { void load(); }, 6_500);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages.length]);

  async function send() {
    const body = text.trim();
    if (!body) return;
    setBusy(true); setError(null);
    try {
      const r = await replyToEstimateChatAction(compose?.invoiceId
        ? { estimateId, body, invoiceId: compose.invoiceId, template: tpl || "custom" }
        : { estimateId, body });
      if (!r.ok) { setError(r.message); return; }
      setText("");
      await load();
      onActivity();
      onSent?.();
    } catch { setError("That didn't go through — check the connection."); }
    finally { setBusy(false); }
  }

  return (
    <>
      <div className="dk-head">
        <button type="button" className="dk-back" onClick={onBack} aria-label="Back to the list">‹</button>
        <b>{row.who}</b>
        <span className="dk-sub">{row.status === "requested" ? "Waiting for a reply" : "Estimate chat"}</span>
        <button type="button" className="dk-x" onClick={onMinimise} aria-label="Minimise" data-testid="dock-minimise">—</button>
      </div>
      <div className="dk-actions">
        {row.phone && <a className="dk-btn" href={`tel:${row.phone.replace(/\s+/g, "")}`}>Call {row.phone}</a>}
        {row.accountId && <a className="dk-btn" href={`/crm/customers/${row.accountId}`}>Record</a>}
        <a className="dk-btn" href={`/quote?id=${estimateId}`}>Open estimate</a>
      </div>
      <div className="dk-log" data-testid="dock-log">
        {messages.map((m) => (
          <div key={m.id} className={`dk-msg ${m.direction === "staff" ? "me" : "them"}`} data-testid={`dock-msg-${m.direction === "staff" ? "staff" : "user"}`}>
            {m.direction === "customer" && <span className="dk-role">{row.who.split(" · ")[0]}</span>}
            <span>{m.body}</span>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      {error && <p className="dk-err" role="alert">{error}</p>}
      {compose ? (
        <>
          <div className="dk-tpl" data-testid="dock-templates">
            {compose.presets.map((p) => (
              <button key={p.key} type="button" className={p.key === tpl ? "on" : undefined} aria-pressed={p.key === tpl}
                onClick={() => { setTpl(p.key); setText(p.text); }}>{p.label}</button>
            ))}
          </div>
          <form className="dk-input compose" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <textarea value={text} onChange={(e) => setText(e.target.value)} aria-label="Message" disabled={busy} data-testid="dock-input" />
            <div className="dk-send">
              <small>Written for you. Edit it, then send.</small>
              <button type="submit" disabled={busy || !text.trim()} data-testid="dock-send">Send to {row.who.split(" · ")[0].split(" ")[0] || "the customer"}</button>
            </div>
          </form>
        </>
      ) : (
        <form className="dk-input" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Reply to the customer…" aria-label="Reply" disabled={busy} data-testid="dock-input" />
          <button type="submit" disabled={busy || !text.trim()} data-testid="dock-send">Send</button>
        </form>
      )}
    </>
  );
}

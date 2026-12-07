import { AUTO_VIA } from "@/lib/estimates/autoChatRules";
import { NextResponse } from "next/server";
import { agentActor, agentDb, displayText } from "@/lib/agent/session";
import { SupabaseAgentStore } from "@/lib/agent/store-supabase";
import { lastForInbox } from "@/lib/agent/handoff";
import { reportError } from "@/lib/monitoring/report";

/**
 * GET /api/agent/inbox — every chat waiting for, or live with, a person
 * (Tom, 8 Sep: the chat pops up in the corner of whichever staff screen you
 * are on). One row per open hand-off: who, their last line, when, and
 * whether someone has claimed it. Staff only; the dock polls it and a
 * Realtime insert on agent_messages refreshes it sooner.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type InboxRow = {
  /** Tom, 20 Sep: "estimate" rows are the estimate chat (estimate_messages), keyed est:<estimateId>. */
  kind?: "agent" | "estimate";
  conversationId: string; handoffId: string; status: string; reason: string; requestedAt: string;
  claimedBy: string | null; mine: boolean;
  who: string; phone: string | null; accountId: string | null; estimateId: string | null;
  lastText: string; lastRole: string; lastAt: string; lastId: string; lastCustomerAt: string | null;
};

export async function GET() {
  const actor = await agentActor();
  if (!actor || actor.kind !== "staff") return NextResponse.json({ error: "Staff only." }, { status: 403 });
  const db = agentDb();
  if (!db) return NextResponse.json({ rows: [] });
  const store = new SupabaseAgentStore(db);
  // Open hand-offs from the last three days (older ones are dead chats —
  // Today still lists them), newest 60; the last lines across them in ONE
  // read (a transcript read per chat timed out on the test project).
  const since = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const handoffs = (await store.listHandoffs(["requested", "claimed", "active"])).filter((h) => h.requestedAt >= since).slice(-60);
  const chatRows = await estimateChatRows(db, since, actor.userId);
  // A failed alert read is reported and leaves the chats standing — it never blanks the dock.
  const alertRows = await requestAlertRows(db, chatRows).catch((e: unknown) => { reportError(e, { where: "agent.inbox.requestAlerts" }); return [] as InboxRow[]; });
  const estimateRows = [...chatRows, ...alertRows];
  if (handoffs.length === 0) return NextResponse.json({ rows: estimateRows });
  const ids = handoffs.map((h) => h.conversationId);
  const { data: recent } = await db.from("agent_messages").select("id, conversation_id, role, content, created_at")
    .in("conversation_id", ids).neq("role", "system").order("created_at", { ascending: false }).limit(400);
  type M = { id: string; conversation_id: string; role: string; content: string; created_at: string };
  const lastOf = new Map<string, M>(), lastCustomerOf = new Map<string, M>(), linesOf = new Map<string, M[]>();
  for (const m of (recent ?? []) as M[]) {
    linesOf.set(m.conversation_id, [...(linesOf.get(m.conversation_id) ?? []), m]);
    if (m.role === "user" && !lastCustomerOf.has(m.conversation_id)) lastCustomerOf.set(m.conversation_id, m);
  }
  // The chat's own contact ask and thank-you are not "the last word": the customer's line is (lastForInbox).
  for (const [id, lines] of linesOf) { const last = lastForInbox(lines); if (last) lastOf.set(id, last); }
  const { data: convs } = await db.from("agent_conversations").select("id, account_id, estimate_id, status, accounts(name, phone, email)").in("id", ids);
  type Conv = { id: string; account_id: string | null; estimate_id: string | null; status: string; accounts?: { name: string | null; phone: string | null; email: string | null } | null };
  const byConv = new Map(((convs ?? []) as unknown as Conv[]).map((c) => [c.id, c]));
  const rows: InboxRow[] = [];
  for (const h of handoffs) {
    const c = byConv.get(h.conversationId);
    if (!c || c.status === "closed") continue;
    const last = lastOf.get(h.conversationId);
    const lastCustomer = lastCustomerOf.get(h.conversationId);
    const acct = c.accounts ?? null;
    rows.push({
      conversationId: h.conversationId, handoffId: h.id, status: h.status, reason: h.reason, requestedAt: h.requestedAt,
      claimedBy: h.claimedBy, mine: h.claimedBy === actor.userId,
      who: acct?.name?.trim() || acct?.email || "Website visitor", phone: acct?.phone ?? null, accountId: c.account_id, estimateId: c.estimate_id,
      lastText: last ? displayText(last.content).slice(0, 160) : "", lastRole: last?.role ?? "user", lastAt: last?.created_at ?? h.requestedAt, lastId: last?.id ?? h.id,
      lastCustomerAt: lastCustomer?.created_at ?? null,
    });
  }
  rows.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  return NextResponse.json({ rows: [...rows, ...estimateRows] });
}

/**
 * Tom, 20 Sep: "all messages the customer sends in the chat are sent to the
 * chat in the software". Every estimate thread with a customer line in the
 * last three days is a dock row: Waiting while their last line is
 * unanswered, Live once a person has replied. One read for the messages,
 * one for the estimates they belong to.
 */
async function estimateChatRows(db: NonNullable<ReturnType<typeof agentDb>>, since: string, userId: string): Promise<InboxRow[]> {
  void userId;
  type M = { id: string; estimate_id: string; direction: "customer" | "staff"; body: string; created_at: string };
  const { data: recent, error: mErr } = await db.from("estimate_messages").select("id, estimate_id, direction, body, created_at").neq("via", AUTO_VIA).gte("created_at", since).order("created_at", { ascending: false }).limit(400);
  if (mErr) throw mErr;
  const msgs = (recent ?? []) as M[];
  const withCustomer = new Set(msgs.filter((m) => m.direction === "customer").map((m) => m.estimate_id));
  if (withCustomer.size === 0) return [];
  const ids = [...withCustomer].slice(0, 60);
  // The thread's true last line may be older than the window (a staff reply
  // before `since` cannot outrank a customer line inside it, so the window is enough).
  const lastOf = new Map<string, M>(), lastCustomerOf = new Map<string, M>(), firstCustomerOf = new Map<string, M>();
  for (const m of msgs) {
    if (!lastOf.has(m.estimate_id)) lastOf.set(m.estimate_id, m);
    if (m.direction === "customer") { if (!lastCustomerOf.has(m.estimate_id)) lastCustomerOf.set(m.estimate_id, m); firstCustomerOf.set(m.estimate_id, m); }
  }
  const { data: ests, error: eErr } = await db.from("estimates").select("id, title, account_id, builder_state, sent_snapshot, accounts(name, phone, email)").in("id", ids);
  if (eErr) throw eErr;
  type E = { id: string; title: string | null; account_id: string | null; builder_state: { contact?: { name?: string | null; phone?: string | null } } | null; sent_snapshot: { contactName?: string; jobAddress?: string } | null; accounts?: { name: string | null; phone: string | null; email: string | null } | null };
  const rows: InboxRow[] = [];
  for (const e of ((ests ?? []) as unknown as E[])) {
    const last = lastOf.get(e.id)!;
    const lastCustomer = lastCustomerOf.get(e.id)!;
    const first = firstCustomerOf.get(e.id)!;
    const name = (e.sent_snapshot?.contactName || e.builder_state?.contact?.name || e.accounts?.name || "").trim();
    const job = (e.sent_snapshot?.jobAddress || e.title || "").trim();
    rows.push({
      kind: "estimate",
      conversationId: `est:${e.id}`, handoffId: "", status: last.direction === "customer" ? "requested" : "active", reason: "estimate_chat", requestedAt: first.created_at,
      claimedBy: null, mine: false,
      who: [name || "Customer", job].filter(Boolean).join(" · "), phone: e.builder_state?.contact?.phone ?? e.accounts?.phone ?? null, accountId: e.account_id, estimateId: e.id,
      lastText: last.body.slice(0, 160), lastRole: last.direction === "customer" ? "user" : "staff", lastAt: last.created_at, lastId: last.id, lastCustomerAt: lastCustomer.created_at,
    });
  }
  return rows.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/**
 * R4 (17 Nov 2026): the staff chat pop-up for help, visit and call requests
 * (Lead L9 / L10 / L13). Each alert lib/staff/requestAlerts.ts fired in the
 * last day is a row on its estimate's thread — the dock pops and chimes on a
 * row it has not seen, and opening it is the estimate chat, where "reply in
 * thread" happens. A thread already in the inbox keeps its own row. The row
 * goes once a person answers after it: a staff chat line, a message the
 * office sent (never an automatic one), a call logged, a time offered or a
 * visit booked.
 */
/**
 * Tom, 8 Dec 2026: "the chat function at our end with the beeping noise" — a
 * customer who has just given their details and been shown a range is a row
 * too (`office_lead_details`, fired by lib/estimates/autoChat.ts), so the
 * dock pops and chimes and the office can talk to them while they are still
 * on the page. That alert is keyed on the ESTIMATE, not on a crm_events row.
 */
const LEAD_DETAILS = "office_lead_details";
const ALERT_KEYS = ["office_lead_help", "office_visit_request", "office_call_request", LEAD_DETAILS] as const;
const ALERT_WORDS: Record<(typeof ALERT_KEYS)[number], string> = { office_lead_help: "Needs help", office_visit_request: "Visit request", office_call_request: "Call request", office_lead_details: "New online enquiry — just got their range" };
const ANSWERS = ["message_out", "call_connected", "visit_request_answered", "visit_booked"];

async function requestAlertRows(db: NonNullable<ReturnType<typeof agentDb>>, already: InboxRow[]): Promise<InboxRow[]> {
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { data: fired, error: fErr } = await db.from("staff_notifications").select("id, event_key, entity_id, created_at")
    .in("event_key", [...ALERT_KEYS]).gte("created_at", since).order("created_at", { ascending: false }).limit(60);
  if (fErr) throw fErr;
  type F = { id: string; event_key: (typeof ALERT_KEYS)[number]; entity_id: string; created_at: string };
  const alerts = (fired ?? []) as F[];
  if (alerts.length === 0) return [];
  type V = { id: string; estimate_id: string | null; payload: { note?: string; page?: string } | null };
  const eventIds = alerts.filter((a) => a.event_key !== LEAD_DETAILS).map((a) => a.entity_id);
  let evRows: V[] = [];
  if (eventIds.length > 0) {
    const { data: evs, error: vErr } = await db.from("crm_events").select("id, estimate_id, payload").in("id", eventIds);
    if (vErr) throw vErr;
    evRows = (evs ?? []) as V[];
  }
  const eventOf = new Map(evRows.map((v) => [v.id, v]));
  for (const a of alerts) if (a.event_key === LEAD_DETAILS) eventOf.set(a.entity_id, { id: a.entity_id, estimate_id: a.entity_id, payload: null });
  const inInbox = new Set(already.map((r) => r.estimateId));
  // Newest alert per estimate, for estimates not already in the inbox.
  const newest = new Map<string, { alert: F; event: V }>();
  for (const a of alerts) {
    const v = eventOf.get(a.entity_id);
    if (!v?.estimate_id || inInbox.has(v.estimate_id) || newest.has(v.estimate_id)) continue;
    newest.set(v.estimate_id, { alert: a, event: v });
  }
  const ids = [...newest.keys()];
  if (ids.length === 0) return [];
  const [ests, replies, answers] = await Promise.all([
    db.from("estimates").select("id, title, account_id, builder_state, lead_snapshot, accounts(name, phone)").in("id", ids),
    db.from("estimate_messages").select("estimate_id, created_at").eq("direction", "staff").neq("via", AUTO_VIA).in("estimate_id", ids).gte("created_at", since),
    db.from("crm_events").select("type, estimate_id, occurred_at, payload").in("type", ANSWERS).in("estimate_id", ids).gte("occurred_at", since),
  ]);
  if (ests.error) throw ests.error;
  if (replies.error) throw replies.error;
  if (answers.error) throw answers.error;
  type A = { type: string; estimate_id: string; occurred_at: string; payload: { messageId?: string } | null };
  // An automatic message (the "Request received" email, an L-step text) is not the office
  // answering — it goes out the moment the request lands, which hid every request row.
  const sentIds = ((answers.data ?? []) as A[]).filter((a) => a.type === "message_out" && a.payload?.messageId).map((a) => a.payload!.messageId!);
  const automatic = new Set<string>();
  if (sentIds.length > 0) {
    const { data: auto, error: mErr } = await db.from("messages").select("id").in("id", sentIds).not("meta->>automation", "is", null);
    if (mErr) throw mErr;
    for (const m of (auto ?? []) as { id: string }[]) automatic.add(m.id);
  }
  const answered = ((answers.data ?? []) as A[]).filter((a) => !(a.type === "message_out" && automatic.has(a.payload?.messageId ?? "")));
  const answeredAt = new Map<string, string>();
  for (const r of [...((replies.data ?? []) as { estimate_id: string; created_at: string }[]).map((x) => ({ id: x.estimate_id, at: x.created_at })),
    ...answered.map((x) => ({ id: x.estimate_id, at: x.occurred_at }))]) {
    if ((answeredAt.get(r.id) ?? "") < r.at) answeredAt.set(r.id, r.at);
  }
  type E = { id: string; title: string | null; account_id: string | null; builder_state: { contact?: { name?: string | null; phone?: string | null } } | null; lead_snapshot: { firstName?: string; address?: string } | null; accounts?: { name: string | null; phone: string | null } | null };
  const rows: InboxRow[] = [];
  for (const e of (ests.data ?? []) as unknown as E[]) {
    const hit = newest.get(e.id)!;
    if ((answeredAt.get(e.id) ?? "") > hit.alert.created_at) continue;
    const name = (e.builder_state?.contact?.name || e.lead_snapshot?.firstName || e.accounts?.name || "Customer").trim();
    const job = (e.lead_snapshot?.address?.split(",")[0] || e.title || "").trim();
    const note = hit.event.payload?.note?.trim();
    rows.push({
      kind: "estimate",
      conversationId: `est:${e.id}`, handoffId: "", status: "requested", reason: "lead_alert", requestedAt: hit.alert.created_at,
      claimedBy: null, mine: false,
      who: [name, job].filter(Boolean).join(" · "), phone: e.builder_state?.contact?.phone ?? e.accounts?.phone ?? null, accountId: e.account_id, estimateId: e.id,
      lastText: `${ALERT_WORDS[hit.alert.event_key]}${note ? `: ${note}` : ""}`.slice(0, 160), lastRole: "user", lastAt: hit.alert.created_at, lastId: hit.alert.id, lastCustomerAt: hit.alert.created_at,
    });
  }
  return rows;
}

/**
 * Human handoff — the pure parts (assistant brief §5).
 *
 * States on agent_handoffs: requested → claimed → active → resolved | missed.
 * Inside hours a request is a live-chat card in the console (one primary
 * action: Claim) and a ping to whoever is on duty; unclaimed past the SLA it
 * escalates (D10, default 3 min) and the customer is offered a callback.
 * Outside hours the assistant says so, names the next opening, and offers
 * a callback dated for the next working morning.
 */

import type { SupportHours } from "./settings";
import { supportHoursState } from "./scope-tools";

export type HandoffRow = {
  id: string;
  conversationId: string;
  reason: string;
  status: "requested" | "claimed" | "active" | "resolved" | "missed";
  requestedAt: string;
  claimedBy: string | null;
  claimedAt: string | null;
  resolvedAt: string | null;
  escalatedAt: string | null;
  summary: string | null;
};

/** Handoffs still waiting past the SLA and not yet escalated. */
export function escalationsDue(handoffs: HandoffRow[], now: Date, slaSeconds: number): HandoffRow[] {
  const cutoff = now.getTime() - slaSeconds * 1000;
  return handoffs.filter((h) => h.status === "requested" && !h.escalatedAt && new Date(h.requestedAt).getTime() <= cutoff);
}

type DayKey = "sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat";

/** The next working day (Melbourne calendar) with support hours, as YYYY-MM-DD.
 *  Today counts if its opening hasn't passed yet. */
export function nextWorkingDate(hours: SupportHours, now: Date): string {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: hours.timezone, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });
  for (let k = 0; k < 8; k++) {
    const d = new Date(now.getTime() + k * 86_400_000);
    const parts = fmt.formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    const day = get("weekday").toLowerCase().slice(0, 3) as DayKey;
    const h = hours.days[day as keyof typeof hours.days];
    if (!h) continue;
    if (k === 0) {
      const nowMin = (Number(get("hour")) % 24) * 60 + Number(get("minute"));
      const openMin = Number(h[0].slice(0, 2)) * 60 + Number(h[0].slice(3, 5));
      if (nowMin >= openMin) continue; // today's opening has passed → next day
    }
    return `${get("year")}-${get("month")}-${get("day")}`;
  }
  return new Intl.DateTimeFormat("en-CA", { timeZone: hours.timezone }).format(now);
}

/** Who to ping now (D9): the roster for today's weekday, else the fallback. */
export function onDutyNumbers(hours: SupportHours & { roster?: Record<string, string[]>; escalateTo?: string[] }, now: Date): { onDuty: string[]; escalate: string[] } {
  const day = new Intl.DateTimeFormat("en-AU", { timeZone: hours.timezone, weekday: "short" }).format(now).toLowerCase().slice(0, 3);
  const roster = hours.roster ?? {};
  const onDuty = roster[day] ?? roster.default ?? [];
  return { onDuty: [...new Set(onDuty)], escalate: [...new Set([...(hours.escalateTo ?? []), ...onDuty])] };
}

export const isOpenNow = (hours: SupportHours, now: Date) => supportHoursState(hours, now);

/** The 3-line brief a person reads on claim: who, what, where they got to. */
export function handoffSummary(input: {
  estimateTitle: string | null;
  customerName: string | null;
  lastUserMessages: string[];
  priceLine: string | null;
  reason: string;
}): string {
  const who = [input.customerName, input.estimateTitle].filter(Boolean).join(" · ") || "A customer";
  const asked = input.lastUserMessages.filter(Boolean).slice(-3).map((m) => `“${m.slice(0, 120)}”`).join(" / ") || "no message yet";
  const why = { customer_asked: "asked for a person", hard_stop: "hit a hard stop", repeated_confusion: "got stuck twice", sentiment: "sounded unhappy", staff_joined: "staff joined", budget_exhausted: "the assistant's budget ran out" }[input.reason] ?? input.reason;
  return [`${who} — ${why}.`, `They said: ${asked}.`, input.priceLine ?? "No price on the estimate yet."].join("\n");
}

export const RESUME_TEXT = "They've stepped away — I can keep going from here, or leave it here. What would you like?";
/**
 * The website chat's automatic first message, in the shopfront's name (go-live
 * finish brief, Part B, 26 Nov 2026: it said "Paint Group" on painthome.com.au).
 */
export const websiteGreeting = (brandName: string) => `Hi — you're talking to ${brandName}. Ask us anything about your estimate and one of the team will answer here. You can keep filling in the questions while you wait.`;

export const CLOSED_TEXT = (nextOpening: string | null) => `We're closed just now${nextOpening ? ` — a person is next available ${nextOpening}` : ""}. I can keep going with you now, or arrange a callback: morning, afternoon, or any time?`;
/**
 * The website chat asks for contact details once per conversation when we have none (Tom, 26 Nov 2026).
 * In hours it asks while a person picks the chat up; out of hours the closed reply asks instead of offering a
 * slot, so the office has someone to ring when it opens. Each starts with a fixed lead-in so the route can tell
 * it has already asked (CONTACT_ASK_LEADS).
 */
export const CONTACT_ASK_TEXT = "While someone picks this up — what's your name, email and mobile? Then we can come back to you even if you have to go.";
export const CLOSED_CONTACT_TEXT = (nextOpening: string | null) => `We're closed just now${nextOpening ? ` — a person is next available ${nextOpening}` : ""}. Leave your name, email and mobile and we'll come back to you as soon as we open.`;
export const CONTACT_THANKS_TEXT = (firstName: string | null) => `Thanks${firstName ? ` ${firstName}` : ""} — we've got your details and the team will come back to you.`;
export const CONTACT_ASK_LEADS = ["While someone picks this up — what's your name, email and mobile?", "Leave your name, email and mobile and we'll come back to you"];
export const isContactAsk = (text: string) => CONTACT_ASK_LEADS.some((l) => text.includes(l));
/** The thank-you is the conversation's own record that it captured details: never ask again, never count again. */
export const isContactThanks = (text: string) => text.includes("we've got your details and the team will come back to you");
/**
 * The line a waiting chat shows the office (1 Dec 2026). The contact ask and its thank-you are written by the
 * chat itself straight after the customer's line; read as "the last message" they made every handed-off website
 * chat look answered, so the staff dock neither opened nor chimed and its row showed our own question instead of
 * the customer's. Newest first in, the newest line a person wrote out. Pure.
 */
export function lastForInbox<M extends { role: string; content: string }>(newestFirst: M[]): M | undefined {
  return newestFirst.find((m) => !(m.role === "assistant" && (isContactAsk(m.content) || isContactThanks(m.content)))) ?? newestFirst[0];
}
export const ESCALATED_TEXT = "Sorry — no one has been able to pick this up yet. I can arrange a callback instead (morning, afternoon, or any time), or keep going with you here.";

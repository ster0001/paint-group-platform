import { describe, it, expect } from "vitest";
import {
  itemKey, priorityOf, bucketFor, isCustomerVisible,
  buildSnoozeItems, buildInvoiceItems, buildCallbackItems, buildApprovalItem, buildRebookItems, type RebookVisitRow, scopeItems, groupByAccount,
  applyDismissals, sortItems, assembleQueue,
  type WorkItem, type SnoozeAccountRow, type QueueInvoiceRow, type CallbackEventRow,
  buildLapsedItems,
  type LapsedEventRow,
  buildMessageItems,
  type InboundMessageRow,
  buildDelayEndedItems,
  suppressQuiet,
  suppressLost,
  type DelayedAccountRow,
  buildQuietQuoteItems, type QuietQuoteRow, estimatesPageItems, estimatesWorkQueueItems, buildHoursPendingItems, answeredByAcceptance,
  buildEstimateAfterVisitItems, type VisitDoneRow, GROUP_OF_KIND,
} from "./work-queue";
import { buildPastEndItems, homeOf } from "./work-queue";
import type { PastEndJob } from "@/lib/invoicing/pastEndJobs";

/** Mid-afternoon Melbourne, mid-week. Every test pins its own clock. */
const NOW = new Date("2026-08-31T05:00:00.000Z"); // 15:00 AEST

describe("item keys (§3.4)", () => {
  it("the same fact produces the same key on every recompute", () => {
    for (let i = 0; i < 3; i++) {
      expect(itemKey("invoice_action", "invoice", "abc", "deposit")).toBe("invoice_action:invoice:abc:deposit");
    }
  });

  it("a different discriminator is a different key — dismissing one threshold must not suppress the next", () => {
    expect(itemKey("followup_due", "estimate", "e1", "quiet-4d"))
      .not.toBe(itemKey("followup_due", "estimate", "e1", "quiet-10d"));
  });
});

describe("priority (§3.6) — the two non-negotiables", () => {
  it("a promise made to a customer outranks value", () => {
    // Denise, small job, promised the breakdown — versus a big job, no commitment.
    const promised = priorityOf({ kind: "followup_due", valueCents: 0, overdueDays: 0, promisedToCustomer: true });
    const bigMoney = priorityOf({ kind: "followup_due", valueCents: 50_000_00, overdueDays: 0, promisedToCustomer: false });
    expect(promised).toBeGreaterThan(bigMoney);
  });

  it("value can never buy its way past a promise, whatever the amount", () => {
    const promised = priorityOf({ kind: "invoice_action", valueCents: null, overdueDays: 0, promisedToCustomer: true });
    const absurd = priorityOf({ kind: "invoice_action", valueCents: Number.MAX_SAFE_INTEGER, overdueDays: 0, promisedToCustomer: false });
    expect(promised).toBeGreaterThan(absurd);
  });

  it("customer-visible outranks internal at equal urgency", () => {
    // An unanswered question beats an internal approval.
    const question = priorityOf({ kind: "message_unanswered", valueCents: null, overdueDays: 1, promisedToCustomer: false });
    const approval = priorityOf({ kind: "approval_pending", valueCents: null, overdueDays: 1, promisedToCustomer: false });
    expect(question).toBeGreaterThan(approval);
    expect(isCustomerVisible("message_unanswered")).toBe(true);
    expect(isCustomerVisible("approval_pending")).toBe(false);
  });
});

describe("buckets", () => {
  it("splits on the Melbourne calendar day, not the raw timestamp", () => {
    expect(bucketFor("2026-08-30T13:00:00.000Z", NOW)).toBe("overdue"); // 30th 23:00 AEST — yesterday
    expect(bucketFor("2026-08-31T01:00:00.000Z", NOW)).toBe("today");   // 31st 11:00 AEST — earlier today stays "today", not overdue
    expect(bucketFor("2026-09-01T01:00:00.000Z", NOW)).toBe("waiting");
    expect(bucketFor(null, NOW)).toBe("today");
  });
});

describe("snooze_expired source", () => {
  const acc = (over: Partial<SnoozeAccountRow>): SnoozeAccountRow => ({
    id: "a1", name: "Grant Fowler", email: "g@x.com",
    snoozed_until: null, followup_due_at: null, followup_note: null, ...over,
  });

  it("an expired snooze fires with the recorded reason", () => {
    const items = buildSnoozeItems(
      [acc({ snoozed_until: "2026-08-30T00:00:00.000Z" })],
      [{ account_id: "a1", payload: { reason: "Deciding after their kitchen is done" }, occurred_at: "2026-08-01T00:00:00.000Z" }],
      NOW,
    );
    expect(items).toHaveLength(1);
    expect(items[0].key).toBe("snooze_expired:account:a1:snooze");
    expect(items[0].detail).toContain("kitchen");
    expect(items[0].bucket).toBe("overdue");
  });

  it("a live snooze does not fire — the whole point of a snooze", () => {
    expect(buildSnoozeItems([acc({ snoozed_until: "2026-09-09T00:00:00.000Z" })], [], NOW)).toHaveLength(0);
  });

  it("a due reminder with a note counts as a promise and its own key", () => {
    const items = buildSnoozeItems(
      [acc({ followup_due_at: "2026-08-30T00:00:00.000Z", followup_note: "Send the breakdown by the 10th" })],
      [], NOW,
    );
    expect(items).toHaveLength(1);
    expect(items[0].key).toBe("snooze_expired:account:a1:reminder");
    // The promise band: outranks an un-promised item of the same kind carrying value.
    const noPromise = buildSnoozeItems([acc({ followup_due_at: "2026-08-30T00:00:00.000Z" })], [], NOW)[0];
    expect(items[0].priority).toBeGreaterThan(noPromise.priority + 25);
  });
});

describe("invoice_action source", () => {
  const inv = (over: Partial<QueueInvoiceRow>): QueueInvoiceRow => ({
    id: "i1", estimateId: "e1", kind: "deposit", status: "issued",
    totalIncCents: 9_240_00, dueOn: null, issuedOn: "2026-08-28",
    accountId: "a1", customerName: "Karen Delaney", jobAddress: null, ...over,
  });

  it("an unpaid deposit fires and carries the balance", () => {
    const items = buildInvoiceItems([inv({})], [], NOW);
    expect(items).toHaveLength(1);
    expect(items[0].key).toBe("invoice_action:invoice:i1:deposit");
    expect(items[0].detail).toContain("$9,240");
    expect(items[0].action.href).toBe("/crm/customers/a1");
  });

  it("a paid deposit is silent — replying to the fact removes the item", () => {
    const items = buildInvoiceItems([inv({})],
      [{ invoiceId: "i1", amountCents: 9_240_00, status: "succeeded", paidOn: "2026-08-30" }], NOW);
    expect(items).toHaveLength(0);
  });

  it("a non-deposit invoice only fires once overdue", () => {
    const quiet = buildInvoiceItems([inv({ kind: "final", dueOn: "2026-09-10" })], [], NOW);
    expect(quiet).toHaveLength(0);
    const late = buildInvoiceItems([inv({ kind: "final", dueOn: "2026-08-20" })], [], NOW);
    expect(late).toHaveLength(1);
    expect(late[0].key).toBe("invoice_action:invoice:i1:overdue");
  });

  it("an invoice with no account still surfaces, routed to the money page", () => {
    const items = buildInvoiceItems([inv({ accountId: null, customerName: null, jobAddress: "12 Elm St" })], [], NOW);
    expect(items[0].action.href).toBe("/invoicing/job/e1");
    expect(items[0].title).toContain("12 Elm St");
  });
});

describe("callback_requested source", () => {
  const cb: CallbackEventRow = {
    id: "ev1", account_id: "a1", occurred_at: "2026-08-30T03:00:00.000Z",
    payload: { note: "Northcote, two rooms", phone: "0412 000 000" },
  };
  const names = new Map([["a1", "Renata Alves"]]);

  it("fires until a call attempt is logged after it", () => {
    expect(buildCallbackItems([cb], [], names, NOW)).toHaveLength(1);
    expect(buildCallbackItems([cb], [{ account_id: "a1", occurred_at: "2026-08-30T05:00:00.000Z" }], names, NOW)).toHaveLength(0);
  });

  it("an attempt BEFORE the request does not count as answering it", () => {
    const items = buildCallbackItems([cb], [{ account_id: "a1", occurred_at: "2026-08-29T05:00:00.000Z" }], names, NOW);
    expect(items).toHaveLength(1);
    expect(items[0].bucket).toBe("overdue"); // 26 hours past a 4-hour window
  });
});

describe("approval_pending source", () => {
  it("aggregates to one item with a count-free key", () => {
    const three = buildApprovalItem(3, NOW);
    const two = buildApprovalItem(2, NOW);
    expect(three).toHaveLength(1);
    expect(three[0].key).toBe(two[0].key); // approving one doesn't mint a new fact
    expect(buildApprovalItem(0, NOW)).toHaveLength(0);
  });
});

describe("dismissal (§3.7)", () => {
  const item = (key: string): WorkItem => ({
    key, kind: "followup_due", accountId: "a1", subjectRef: { type: "estimate", id: "e1" },
    title: "t", detail: "d", since: "2026-08-28T00:00:00.000Z", dueAt: null, valueCents: null,
    bucket: "today", priority: 10, action: { label: "Open", href: "/x" },
  });

  it("suppresses the exact key, permanently or until the date", () => {
    const items = [item("k1"), item("k2")];
    expect(applyDismissals(items, [{ item_key: "k1", until: null }], NOW).map((i) => i.key)).toEqual(["k2"]);
    expect(applyDismissals(items, [{ item_key: "k1", until: "2026-09-05T00:00:00.000Z" }], NOW).map((i) => i.key)).toEqual(["k2"]);
  });

  it("an expired dismissal lets the item back in", () => {
    expect(applyDismissals([item("k1")], [{ item_key: "k1", until: "2026-08-30T00:00:00.000Z" }], NOW)).toHaveLength(1);
  });

  it("dismissing one threshold does not suppress a later, more urgent instance", () => {
    const early = item("followup_due:estimate:e1:quiet-4d");
    const later = item("followup_due:estimate:e1:quiet-10d");
    const out = applyDismissals([early, later], [{ item_key: early.key, until: null }], NOW);
    expect(out.map((i) => i.key)).toEqual([later.key]);
  });
});

describe("assembly", () => {
  it("orders overdue → today → waiting, then priority, deterministically", () => {
    const mk = (key: string, bucket: WorkItem["bucket"], priority: number): WorkItem => ({
      key, kind: "invoice_action", accountId: null, subjectRef: { type: "invoice", id: key },
      title: "t", detail: "d", since: "2026-08-28T00:00:00.000Z", dueAt: null, valueCents: null,
      bucket, priority, action: { label: "Open", href: "/x" },
    });
    const sorted = sortItems([mk("w", "waiting", 99), mk("t-low", "today", 5), mk("t-high", "today", 50), mk("o", "overdue", 1)]);
    expect(sorted.map((i) => i.key)).toEqual(["o", "t-high", "t-low", "w"]);
  });

  it("counts per bucket and per chip group off the same list", () => {
    const q = assembleQueue([
      ...buildApprovalItem(2, NOW),
      ...buildInvoiceItems([{
        id: "i1", estimateId: "e1", kind: "deposit", status: "issued",
        totalIncCents: 100_00, dueOn: null, issuedOn: "2026-08-28",
        accountId: null, customerName: "X", jobAddress: null,
      }], [], NOW),
    ], [], NOW);
    expect(q.counts.total).toBe(2);
    expect(q.counts.byGroup.approvals).toBe(1);
    expect(q.counts.byGroup.money).toBe(1);
  });
});

describe("estimate_lapsed (CRM v2 P1, decision 8.11) — lapsed is a decision, not a loss", () => {
  const now = new Date("2026-09-07T10:00:00+10:00");
  const ago = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
  const row = (over: Partial<LapsedEventRow> = {}): LapsedEventRow => ({
    id: "ev1", account_id: "acc1", estimate_id: "est1", occurred_at: ago(3),
    payload: { totalCents: 435_200, sentAt: ago(70) },
    estimates: { status: "expired", title: "Interior", viewed_at: null },
    ...over,
  });
  const names = new Map([["acc1", "Garry Kennedy"]]);

  it("asks a person, two days after the lapse, with the value and whether it was opened", () => {
    const [item] = buildLapsedItems([row()], [], names, now);
    expect(item.kind).toBe("estimate_lapsed");
    expect(item.title).toBe("Garry Kennedy's quote lapsed");
    expect(item.detail).toContain("$4,352");
    expect(item.detail).toContain("never opened");
    expect(item.bucket).toBe("overdue");
    expect(item.action.href).toBe("/crm/customers/acc1");
  });

  it("dies when somebody contacts the customer after the lapse", () => {
    expect(buildLapsedItems([row()], [{ account_id: "acc1", occurred_at: ago(1) }], names, now)).toHaveLength(0);
    expect(buildLapsedItems([row()], [{ account_id: "acc1", occurred_at: ago(5) }], names, now)).toHaveLength(1);
  });

  it("dies when the estimate is no longer expired (re-sent, accepted)", () => {
    expect(buildLapsedItems([row({ estimates: { status: "sent", title: null, viewed_at: null } })], [], names, now)).toHaveLength(0);
  });

  it("an estimate the office marked Not interested raises nothing; Estimate booked still does (Tom, 3 Dec 2026)", () => {
    const est = { status: "expired", title: "Interior", viewed_at: null };
    expect(buildLapsedItems([row({ estimates: { ...est, office_mark: "not_interested" } })], [], names, now)).toHaveLength(0);
    expect(buildLapsedItems([row({ estimates: { ...est, office_mark: "estimate_booked" } })], [], names, now)).toHaveLength(1);
    expect(buildLapsedItems([row({ estimates: { ...est, office_mark: null } })], [], names, now)).toHaveLength(1);
  });

  it("keys on the estimate so a re-lapse of the same quote is the same item", () => {
    const [a] = buildLapsedItems([row()], [], names, now);
    const [b] = buildLapsedItems([row({ id: "ev2", occurred_at: ago(1) })], [], names, now);
    expect(a.key).toBe(b.key);
  });
});

describe("messages (CRM v2 P3) — unanswered and unmatched", () => {
  const now = new Date("2026-09-07T10:00:00+10:00");
  const ago = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const names = new Map([["acc1", "Garry Kennedy"]]);
  const inbound = (over: Partial<InboundMessageRow> = {}): InboundMessageRow => ({
    id: "m1", account_id: "acc1", channel: "email", subject: "Re: your estimate", body: "Can you do the ceilings too?",
    from_address: "garry@example.com", occurred_at: ago(6), read_at: null, ...over,
  });

  it("a customer's email with no reply is overdue after four hours, and points at the thread", () => {
    const [item] = buildMessageItems([inbound()], [], [], names, now);
    expect(item.kind).toBe("message_unanswered");
    expect(item.title).toBe("Garry Kennedy sent a email");
    expect(item.detail).toBe("Re: your estimate");
    // Due two hours ago: buckets are Melbourne DAYS, so it is "today", not yet "overdue".
    expect(item.bucket).toBe("today");
    expect(new Date(item.dueAt!).getTime()).toBe(new Date(ago(2)).getTime());
    expect(item.action.href).toBe("/crm/customers/acc1#messages");
  });

  it("dies when we wrote back after it, or rang them after it — not before", () => {
    expect(buildMessageItems([inbound()], [{ account_id: "acc1", occurred_at: ago(1), sender_role: "staff" }], [], names, now)).toHaveLength(0);
    expect(buildMessageItems([inbound()], [{ account_id: "acc1", occurred_at: ago(9), sender_role: "staff" }], [], names, now)).toHaveLength(1);
    expect(buildMessageItems([inbound()], [], [{ account_id: "acc1", occurred_at: ago(1) }], names, now)).toHaveLength(0);
  });

  it("dashboard 0b: an automated chase after the customer's message is not a reply — they are still waiting", () => {
    expect(buildMessageItems([inbound()], [{ account_id: "acc1", occurred_at: ago(1), sender_role: "system" }], [], names, now)).toHaveLength(1);
    expect(buildMessageItems([inbound()], [{ account_id: "acc1", occurred_at: ago(1), sender_role: "assistant" }], [], names, now)).toHaveLength(1);
    // A legacy row nobody signed keeps counting as a reply, as it did before the column existed.
    expect(buildMessageItems([inbound()], [{ account_id: "acc1", occurred_at: ago(1), sender_role: "unknown" }], [], names, now)).toHaveLength(0);
  });

  it("a message with no customer is an attach item, never dropped", () => {
    const [item] = buildMessageItems([inbound({ account_id: null, channel: "sms", subject: null, body: "Hi is the quote still ok" })], [], [], names, now);
    expect(item.kind).toBe("message_unmatched");
    expect(item.title).toBe("A text from garry@example.com");
    expect(item.action.href).toBe("/crm/messages/m1");
    expect(item.accountId).toBeNull();
  });
});

describe("delay_ended + quiet states (CRM v2 P4)", () => {
  const now = new Date("2026-09-07T10:00:00+10:00");
  const row = (until: string, over: Partial<DelayedAccountRow> = {}): DelayedAccountRow => ({
    id: "acc1", name: "Garry Kennedy", email: null, phone: null, state_until: until, state_note: "Ring about the exterior", state_reason: null, ...over,
  });

  it("a delay whose date passed is an item carrying the note; one still holding is not", () => {
    const [item] = buildDelayEndedItems([row("2026-09-06T23:00:00+10:00")], now);
    expect(item.kind).toBe("delay_ended");
    expect(item.title).toBe("Garry Kennedy — the delay is up");
    expect(item.detail).toBe("Ring about the exterior");
    expect(buildDelayEndedItems([row("2026-10-01T09:00:00+10:00")], now)).toHaveLength(0);
  });

  it("everything else about a quiet customer is dropped, but the delay-ended item survives", () => {
    const [ended] = buildDelayEndedItems([row("2026-09-06T23:00:00+10:00")], now);
    const other: WorkItem = { ...ended, key: "x", kind: "followup_due" };
    const kept = suppressQuiet([ended, other], new Set(["acc1"]));
    expect(kept.map((i) => i.kind)).toEqual(["delay_ended"]);
  });
});

describe("suppressLost — Tom, 3 Dec: lost removes the follow-ups", () => {
  const base = { key: "k", accountId: "acc1" } as unknown as WorkItem;
  const of = (kind: WorkItem["kind"], accountId = "acc1"): WorkItem => ({ ...base, key: kind + accountId, kind, accountId });
  it("drops the reminder, the quiet quote and the lapsed estimate of a lost customer", () => {
    const kept = suppressLost([of("snooze_expired"), of("followup_due"), of("estimate_lapsed")], new Set(["acc1"]));
    expect(kept).toEqual([]);
  });
  it("keeps what the customer starts, and everybody else's follow-ups", () => {
    const kept = suppressLost([of("message_unanswered"), of("callback_requested"), of("followup_due", "acc2")], new Set(["acc1"]));
    expect(kept.map((i) => i.kind)).toEqual(["message_unanswered", "callback_requested", "followup_due"]);
  });
});

describe("buildRebookItems — P6", () => {
  const NOW6 = new Date("2026-09-07T00:00:00Z");
  const row = (over: Partial<RebookVisitRow> = {}): RebookVisitRow => ({
    id: "v1", account_id: "a1", status: "no_show", starts_at: "2026-09-04T00:00:00Z", outcome_at: "2026-09-04T01:00:00Z", updated_at: "2026-09-04T01:00:00Z",
    customer_name: "Olive", address: "1 Test St", customer_phone: "0400 000 000", outcome_note: null, ...over,
  });
  it("a no-show with no later booking is a rebook item, promised to the customer", () => {
    const items = buildRebookItems([row()], [], NOW6);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "visit_rebook", accountId: "a1", title: "Olive — visit was a no-show, rebook it" });
    expect(items[0].action.href).toBe("/crm/customers/a1");
  });
  it("a booking made after the no-show closes it", () => {
    expect(buildRebookItems([row()], [{ account_id: "a1", starts_at: "2026-09-10T00:00:00Z", created_at: "2026-09-05T00:00:00Z" }], NOW6)).toHaveLength(0);
    // …but an older booking (before the no-show) does not.
    expect(buildRebookItems([row()], [{ account_id: "a1", starts_at: "2026-09-10T00:00:00Z", created_at: "2026-09-01T00:00:00Z" }], NOW6)).toHaveLength(1);
  });
  it("done and booked visits are never rebook items", () => {
    expect(buildRebookItems([row({ status: "done" }), row({ status: "booked" })], [], NOW6)).toHaveLength(0);
  });
});

describe("P7 — scope and grouping", () => {
  const NOW7 = new Date("2026-09-07T00:00:00Z");
  const mk = (key: string, accountId: string | null, ownerId: string | null, bucket: "overdue" | "today" | "waiting" = "today") =>
    ({ ...buildApprovalItem(1, NOW7)[0], key, accountId, ownerId, bucket, kind: "followup_due" as const });
  it("mine = my customers and the unowned; everyone = all", () => {
    const items = [mk("a", "acc1", "me"), mk("b", "acc2", "them"), mk("c", "acc3", null), mk("d", null, null)];
    expect(scopeItems(items, "mine", "me").map((i) => i.key)).toEqual(["a", "c", "d"]);
    expect(scopeItems(items, "all", "me")).toHaveLength(4);
    expect(scopeItems(items, "mine", null)).toHaveLength(4);
  });
  it("a customer's items sit together under one lead, in queue order", () => {
    const items = [mk("a", "acc1", null), mk("b", "acc2", null), mk("c", "acc1", null), mk("d", null, null)];
    const groups = groupByAccount(items);
    expect(groups.map((g) => [g.lead.key, g.rest.map((r) => r.key)])).toEqual([["a", ["c"]], ["b", []], ["d", []]]);
  });
  it("a capped source is reported, never silent", () => {
    const q = assembleQueue([], [], NOW7, ["invoices"]);
    expect(q.counts.truncated).toEqual(["invoices"]);
    expect(assembleQueue([], [], NOW7).counts.truncated).toEqual([]);
  });
});

describe("followup_due — a quote out with the customer, gone quiet (Tom, 15 Sep)", () => {
  const T = { chaseUnopenedDays: 3, chaseOpenedDays: 5, goingColdDays: 14 };
  const iso = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString();
  const quote = (over: Partial<QuietQuoteRow> = {}): QuietQuoteRow => ({
    id: "e1", title: "12 Smith St", account_id: "a1", status: "sent", sent_at: iso(4), created_at: iso(4),
    viewed_at: null, total_cents: 480_000, ...over,
  });
  const names = new Map([["a1", "Sarah"]]);

  it("a quote the office marked Not interested is never chased (Tom, 3 Dec 2026)", () => {
    expect(buildQuietQuoteItems([quote({ sent_at: iso(10) })], [], names, T, NOW)).toHaveLength(1);
    expect(buildQuietQuoteItems([quote({ sent_at: iso(10), office_mark: "not_interested" })], [], names, T, NOW)).toHaveLength(0);
    expect(buildQuietQuoteItems([quote({ sent_at: iso(10), office_mark: "estimate_booked" })], [], names, T, NOW)).toHaveLength(1);
  });
  it("an older wanted quote to the same customer is still chased when the newest is Not interested", () => {
    const items = buildQuietQuoteItems([
      quote({ id: "e-new", sent_at: iso(6), office_mark: "not_interested" }),
      quote({ id: "e-old", sent_at: iso(10) }),
    ], [], names, T, NOW);
    expect(items.map((i) => i.subjectRef.id)).toEqual(["e-old"]);
  });

  it("an Airtable history quote raises a card only for a hot or warm customer (Tom, 16 Sep)", () => {
    const imported = quote({ source: "airtable", sent_at: iso(10) });
    expect(buildQuietQuoteItems([imported], [], names, T, NOW, new Map([["a1", "cold"]]))).toHaveLength(0);
    expect(buildQuietQuoteItems([imported], [], names, T, NOW, new Map([["a1", null]]))).toHaveLength(0);
    expect(buildQuietQuoteItems([imported], [], names, T, NOW)).toHaveLength(0);
    expect(buildQuietQuoteItems([imported], [], names, T, NOW, new Map([["a1", "warm"]]))).toHaveLength(1);
    expect(buildQuietQuoteItems([imported], [], names, T, NOW, new Map([["a1", "hot"]]))).toHaveLength(1);
    // A platform quote is chased whatever the temperature says.
    expect(buildQuietQuoteItems([quote({ sent_at: iso(10) })], [], names, T, NOW, new Map([["a1", "cold"]]))).toHaveLength(1);
  });

  it("an unopened quote fires at chaseUnopenedDays, not before", () => {
    expect(buildQuietQuoteItems([quote({ sent_at: iso(2) })], [], names, T, NOW)).toHaveLength(0);
    const [item] = buildQuietQuoteItems([quote({ sent_at: iso(3) })], [], names, T, NOW);
    expect(item.kind).toBe("followup_due");
    expect(item.title).toBe("Sarah — quote sent, no reply");
    expect(item.detail).toContain("never opened");
    expect(item.detail).toContain("$4,800");
    expect(item.valueCents).toBe(480_000);
    expect(item.action.href).toBe("/crm/customers/a1");
    expect(item.accountId).toBe("a1");
  });

  it("an opened quote waits for chaseOpenedDays", () => {
    expect(buildQuietQuoteItems([quote({ viewed_at: iso(3), sent_at: iso(4) })], [], names, T, NOW)).toHaveLength(0);
    const [item] = buildQuietQuoteItems([quote({ viewed_at: iso(3), sent_at: iso(5) })], [], names, T, NOW);
    expect(item.detail).toContain("opened");
  });

  it("a logged call after the send resets the clock — and the next round is a new key", () => {
    const untouched = buildQuietQuoteItems([quote({ sent_at: iso(10) })], [], names, T, NOW)[0];
    // Called two days ago: quiet for 2 < 3, nothing to chase yet.
    expect(buildQuietQuoteItems([quote({ sent_at: iso(10) })], [{ account_id: "a1", occurred_at: iso(2) }], names, T, NOW)).toHaveLength(0);
    // Called four days ago: quiet again, and under a different key than the first round.
    const again = buildQuietQuoteItems([quote({ sent_at: iso(10) })], [{ account_id: "a1", occurred_at: iso(4) }], names, T, NOW)[0];
    expect(again).toBeDefined();
    expect(again.key).not.toBe(untouched.key);
    expect(again.detail).toContain("last contact 4d ago");
    // The send's own event, logged seconds after sent_at, is not a follow-up.
    const sendEvent = buildQuietQuoteItems([quote({ sent_at: iso(4) })], [{ account_id: "a1", occurred_at: new Date(new Date(iso(4)).getTime() + 5000).toISOString() }], names, T, NOW)[0];
    expect(sendEvent.detail).toContain("no follow-up since");
    // A call BEFORE the send is not a follow-up to it.
    expect(buildQuietQuoteItems([quote({ sent_at: iso(4) })], [{ account_id: "a1", occurred_at: iso(6) }], names, T, NOW)).toHaveLength(1);
  });

  it("escalates to 'going cold' at goingColdDays, under its own key", () => {
    const warm = buildQuietQuoteItems([quote({ sent_at: iso(13) })], [], names, T, NOW)[0];
    const cold = buildQuietQuoteItems([quote({ sent_at: iso(14) })], [], names, T, NOW)[0];
    expect(warm.title).toBe("Sarah — quote sent, no reply");
    expect(cold.title).toBe("Sarah's quote is going cold");
    expect(cold.key.startsWith("followup_due:estimate:e1:cold-")).toBe(true);
    expect(warm.key.startsWith("followup_due:estimate:e1:quiet-")).toBe(true);
  });

  it("one item per customer — the newest sent quote — and only sent ones", () => {
    const rows = [
      quote({ id: "old", sent_at: iso(20) }),
      quote({ id: "new", sent_at: iso(6) }),
      quote({ id: "exp", status: "expired", sent_at: iso(30) }),
      quote({ id: "b", account_id: "b1", sent_at: iso(7) }),
    ];
    const out = buildQuietQuoteItems(rows, [], names, T, NOW);
    expect(out.map((i) => i.subjectRef.id).sort()).toEqual(["b", "new"]);
    expect(out.find((i) => i.subjectRef.id === "b")?.title).toBe("A customer — quote sent, no reply");
  });

  it("the item is due when the threshold passed, so it lands in today/overdue, never waiting", () => {
    const [item] = buildQuietQuoteItems([quote({ sent_at: iso(3) })], [], names, T, NOW);
    expect(["today", "overdue"]).toContain(item.bucket);
  });
});

describe("a job accepted answers every follow-up (Tom, 7 Oct 2026)", () => {
  const T = { chaseUnopenedDays: 3, chaseOpenedDays: 5, goingColdDays: 14 };
  const iso = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString();
  const quote = (over: Partial<QuietQuoteRow> = {}): QuietQuoteRow => ({
    id: "e1", title: "12 Smith St", account_id: "a1", status: "sent", sent_at: iso(8), created_at: iso(8),
    viewed_at: null, total_cents: 480_000, ...over,
  });
  const names = new Map([["a1", "Sarah"]]);

  it("a sent quote older than the customer's acceptance is not chased; one sent after it still is", () => {
    const accepted = new Map([["a1", iso(6)]]);
    expect(buildQuietQuoteItems([quote()], [], names, T, NOW, new Map(), accepted)).toHaveLength(0);
    expect(buildQuietQuoteItems([quote({ sent_at: iso(4), created_at: iso(4) })], [], names, T, NOW, new Map(), accepted)).toHaveLength(1);
    // Another customer's acceptance is not this one's.
    expect(buildQuietQuoteItems([quote()], [], names, T, NOW, new Map(), new Map([["b1", iso(1)]]))).toHaveLength(1);
  });

  it("a callback asked for before the acceptance is answered by it", () => {
    const cb = { id: "cb1", account_id: "a1", occurred_at: iso(3), payload: { phone: "0400" } };
    expect(buildCallbackItems([cb], [], names, NOW, new Map([["a1", iso(2)]]))).toHaveLength(0);
    expect(buildCallbackItems([cb], [], names, NOW, new Map([["a1", iso(4)]]))).toHaveLength(1);
  });

  it("answeredByAcceptance: no account or no acceptance = still waiting", () => {
    expect(answeredByAcceptance(new Map(), "a1", iso(1))).toBe(false);
    expect(answeredByAcceptance(new Map([["a1", iso(1)]]), null, iso(2))).toBe(false);
    expect(answeredByAcceptance(new Map([["a1", iso(1)]]), "a1", iso(1))).toBe(true);
  });
});

describe("estimatesPageItems (C7b) — the Waiting tab's cut", () => {
  it("keeps estimate and wizard subjects but not the quote-chase items (Tom, 15 Sep)", () => {
    const T = { chaseUnopenedDays: 3, chaseOpenedDays: 5, goingColdDays: 14 };
    const chase = buildQuietQuoteItems([{
      id: "e9", title: "t", account_id: "a1", status: "sent", sent_at: new Date(NOW.getTime() - 4 * 86_400_000).toISOString(),
      created_at: NOW.toISOString(), viewed_at: null, total_cents: 1000,
    }], [], new Map(), T, NOW);
    expect(chase).toHaveLength(1);
    expect(estimatesPageItems(chase)).toHaveLength(0);
  });
});

describe("estimatesWorkQueueItems (Estimates tab session 4) — the Work queue view's cut", () => {
  it("keeps the quote chases the Waiting tab leaves out, and a done visit with no estimate", () => {
    const T = { chaseUnopenedDays: 3, chaseOpenedDays: 5, goingColdDays: 14 };
    const chase = buildQuietQuoteItems([{
      id: "e9", title: "t", account_id: "a1", status: "sent", sent_at: new Date(NOW.getTime() - 4 * 86_400_000).toISOString(),
      created_at: NOW.toISOString(), viewed_at: null, total_cents: 1000,
    }], [], new Map(), T, NOW);
    expect(estimatesWorkQueueItems(chase)).toHaveLength(1);
    const visit = { ...chase[0], kind: "estimate_after_visit" as const, subjectRef: { type: "visit" as const, id: "v1" } };
    const other = { ...chase[0], kind: "estimate_after_visit" as const, subjectRef: { type: "work_order" as const, id: "w1" } };
    expect(estimatesWorkQueueItems([visit])).toHaveLength(1);
    expect(estimatesWorkQueueItems([{ ...other, kind: chase[0].kind }])).toHaveLength(0);
  });
});

describe("hours_to_confirm — a handover job with no per-area hours (16 Sep)", () => {
  it("raises one item per pending job and none once the flag clears", () => {
    const row = { id: "e9", title: "14 Handover Street", account_id: "a9", accepted_at: "2026-09-10T03:00:00Z", created_at: "2026-09-10T03:00:00Z", total_cents: 330000, external_ref: { quote_no: "3701", hours_pending: true } };
    const [item] = buildHoursPendingItems([row], NOW);
    expect(item.kind).toBe("hours_to_confirm");
    expect(item.key).toBe("hours_to_confirm:estimate:e9:pending");
    expect(item.title).toContain("hours to confirm");
    expect(item.detail).toContain("PaintScout quote 3701");
    expect(item.action?.href).toBe("/quote?id=e9");
    expect(buildHoursPendingItems([{ ...row, external_ref: { quote_no: "3701", hours_pending: false } }], NOW)).toHaveLength(0);
    expect(buildHoursPendingItems([{ ...row, external_ref: null }], NOW)).toHaveLength(0);
  });
});

describe("estimate_after_visit — visit done, estimate not sent (Estimates tab session 2, master plan C1)", () => {
  const now = new Date("2026-11-11T02:00:00Z");
  const visit = (over: Partial<VisitDoneRow> = {}): VisitDoneRow => ({
    id: "v1", account_id: "a1", estimate_id: null, starts_at: "2026-11-09T23:00:00Z", outcome_at: "2026-11-10T00:30:00Z",
    customer_name: "Sam Lee", address: "4 Elm St", ...over,
  });
  it("a done visit with nothing sent since is an item, due two days after it", () => {
    const [item] = buildEstimateAfterVisitItems([visit()], [], now);
    expect(item.kind).toBe("estimate_after_visit");
    expect(item.title).toBe("Sam Lee — visit done, estimate not sent");
    expect(item.dueAt).toBe("2026-11-12T00:30:00.000Z");
    expect(item.subjectRef).toEqual({ type: "visit", id: "v1" });
    expect(item.key).toBe("estimate_after_visit:visit:v1:send");
  });
  it("any estimate sent to that customer after the visit clears it; one sent before does not", () => {
    expect(buildEstimateAfterVisitItems([visit()], [{ id: "e9", account_id: "a1", sent_at: "2026-11-10T05:00:00Z", total_cents: 1 }], now)).toEqual([]);
    expect(buildEstimateAfterVisitItems([visit()], [{ id: "e9", account_id: "a1", sent_at: "2026-11-01T05:00:00Z", total_cents: 1 }], now)).toHaveLength(1);
  });
  it("a visit with its own estimate is cleared by sending THAT one, not another quote to the same customer", () => {
    const own = { id: "e1", account_id: "a1", sent_at: null, total_cents: 640_000 };
    const other = { id: "e9", account_id: "a1", sent_at: "2026-11-10T05:00:00Z", total_cents: 220_000 };
    expect(buildEstimateAfterVisitItems([visit({ estimate_id: "e1" })], [own, other], now)).toHaveLength(1);
    expect(buildEstimateAfterVisitItems([visit({ estimate_id: "e1" })], [{ ...own, sent_at: "2026-11-10T06:00:00Z" }, other], now)).toEqual([]);
  });
  it("the visit's own estimate is the subject and the value, and sending it clears the item", () => {
    const own = { id: "e1", account_id: null, sent_at: null, total_cents: 820_000 };
    const [item] = buildEstimateAfterVisitItems([visit({ account_id: null, estimate_id: "e1" })], [own], now);
    expect(item.subjectRef).toEqual({ type: "estimate", id: "e1" });
    expect(item.valueCents).toBe(820_000);
    expect(item.action.href).toBe("/quote?id=e1");
    expect(buildEstimateAfterVisitItems([visit({ account_id: null, estimate_id: "e1" })], [{ ...own, sent_at: "2026-11-10T03:00:00Z" }], now)).toEqual([]);
  });
  it("it sits in the follow-ups chip and the customer can see it going unanswered", () => {
    expect(GROUP_OF_KIND.estimate_after_visit).toBe("followups");
    expect(isCustomerVisible("estimate_after_visit")).toBe(true);
  });
});

describe("job_past_end_uninvoiced source (Tom, 3 Dec 2026)", () => {
  const job = (over: Partial<PastEndJob> = {}): PastEndJob => ({
    workOrderId: "w1", estimateId: "e1", accountId: "a1", woRef: "WO-0001", address: "6 Lorikeet Lane, Northcote", customer: "Fictional Customer",
    endDate: "2026-08-30", uninvoicedCents: 700_000, notSentCents: 0, ...over,
  });

  it("one item per job, keyed on the work order, opening the job on the Payments page", () => {
    const [item, ...rest] = buildPastEndItems([job()], NOW);
    expect(rest).toHaveLength(0);
    expect(item.key).toBe("job_past_end_uninvoiced:work_order:w1:final");
    expect(item.title).toBe("6 Lorikeet Lane, Northcote — finished Sun 30 Aug, check and invoice");
    expect(item.detail).toContain("$7,000");
    expect(item.action).toEqual({ label: "Check and invoice", href: "/invoicing?job=e1" });
    expect(item.valueCents).toBe(700_000);
    expect(item.subjectRef).toEqual({ type: "work_order", id: "w1" });
  });

  it("is due the day after the end date: today when it ended yesterday, overdue after that", () => {
    expect(buildPastEndItems([job({ endDate: "2026-08-30" })], NOW)[0].bucket).toBe("today");
    expect(buildPastEndItems([job({ endDate: "2026-08-20" })], NOW)[0].bucket).toBe("overdue");
  });

  it("says a draft has not been sent when that is all that is left", () => {
    const [item] = buildPastEndItems([job({ uninvoicedCents: 0, notSentCents: 250_000 })], NOW);
    expect(item.detail).toBe("A draft invoice of $2,500 has not been sent.");
    expect(item.valueCents).toBe(250_000);
  });

  it("is a money item worked in the CRM queue, and can be dismissed like any other", () => {
    expect(GROUP_OF_KIND.job_past_end_uninvoiced).toBe("money");
    expect(homeOf("job_past_end_uninvoiced")).toBe("crm");
    const items = buildPastEndItems([job()], NOW);
    expect(applyDismissals(items, [{ item_key: items[0].key, until: null }], NOW)).toEqual([]);
  });
});

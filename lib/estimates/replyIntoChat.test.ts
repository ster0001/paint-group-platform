import { describe, expect, it } from "vitest";
import { SMS_REPLY_WINDOW_DAYS, answersCustomerMessage, pickSmsReplyEstimate, pickSmsReplyTarget, replyBodyFor, smsAddressForms } from "./replyIntoChat";

const now = new Date("2026-11-12T01:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

describe("replies into the estimate chat (A‑G)", () => {
  it("an email reply loses its quoted history; a text keeps its words", () => {
    expect(replyBodyFor("email", "Yes please\n\nOn Tue, 10 Nov 2026 at 9:00 am Paint Group wrote:\n> the estimate")).toBe("Yes please");
    expect(replyBodyFor("sms", "  > yes  ")).toBe("> yes");
  });
  it("a reply to staff mail or a keyword is not a customer conversation", () => {
    expect(answersCustomerMessage("staff_alert")).toBe(false);
    expect(answersCustomerMessage("stop")).toBe(false);
    expect(answersCustomerMessage("chat_reply")).toBe(true);
    expect(answersCustomerMessage(null)).toBe(true);
  });
  it("a text goes to the estimate of the newest text we sent about one, inside the window", () => {
    expect(pickSmsReplyEstimate([
      { estimate_id: "old", occurred_at: daysAgo(10) },
      { estimate_id: "new", occurred_at: daysAgo(1) },
      { estimate_id: null, occurred_at: daysAgo(0.1) },
    ], now)).toBe("new");
    expect(pickSmsReplyEstimate([{ estimate_id: "stale", occurred_at: daysAgo(SMS_REPLY_WINDOW_DAYS + 1) }], now)).toBeNull();
    expect(pickSmsReplyEstimate([], now)).toBeNull();
  });
  it("with no recent text about an estimate, a text goes on the customer's newest estimate, then the last one we ever texted about (Tom, 1 Dec 2026)", () => {
    const stale = [{ estimate_id: "stale", occurred_at: daysAgo(SMS_REPLY_WINDOW_DAYS + 5) }];
    const theirs = [{ id: "older", created_at: daysAgo(90) }, { id: "newest", created_at: daysAgo(3) }];
    // A text inside the window is certain, and still wins.
    expect(pickSmsReplyTarget([{ estimate_id: "texted", occurred_at: daysAgo(2) }], theirs, now)).toBe("texted");
    expect(pickSmsReplyTarget(stale, theirs, now)).toBe("newest");
    expect(pickSmsReplyTarget([], theirs, now)).toBe("newest");
    expect(pickSmsReplyTarget(stale, [], now)).toBe("stale");
    // No estimate anywhere: there is no chat to put it on.
    expect(pickSmsReplyTarget([], [], now)).toBeNull();
  });
  it("an outbound text may have recorded the mobile either way", () => {
    expect(smsAddressForms("+61412345678")).toEqual(["+61412345678", "0412345678"]);
    expect(smsAddressForms("+6431234567")).toEqual(["+6431234567"]);
  });
});

import { describe, expect, it } from "vitest";
import { AUTO_VIA, offlineReplyDue, type ChatTail } from "./autoChatRules";

const REPLY = "Thanks for your message. We are offline right now.";
const cust = (body = "Hello?"): ChatTail => ({ direction: "customer", via: "chat", body });
const person = (body = "Hi, Josh here"): ChatTail => ({ direction: "staff", via: "chat", body });
const auto = (body = REPLY): ChatTail => ({ direction: "staff", via: AUTO_VIA, body });

describe("the stored offline reply (Tom, 6 Dec 2026)", () => {
  it("is due when we have never written", () => {
    expect(offlineReplyDue([cust()], REPLY)).toBe(true);
  });
  it("is not repeated while our newest line is already this reply", () => {
    expect(offlineReplyDue([cust("and another"), auto(), cust()], REPLY)).toBe(false);
    expect(offlineReplyDue([cust("a third"), cust("and another"), auto(), cust()], REPLY)).toBe(false);
  });
  it("is due again once a person has written since", () => {
    expect(offlineReplyDue([cust("thanks, one more"), person(), auto(), cust()], REPLY)).toBe(true);
  });
  it("is due after the welcome line — a different automatic line is not this reply", () => {
    expect(offlineReplyDue([cust(), auto("Hi Sam, you can get a more detailed range…")], REPLY)).toBe(true);
  });
  it("ignores stray whitespace when comparing", () => {
    expect(offlineReplyDue([cust(), auto(`  ${REPLY}\n`)], REPLY)).toBe(false);
  });
});

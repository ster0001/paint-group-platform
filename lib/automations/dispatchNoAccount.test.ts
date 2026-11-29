import { describe, expect, it } from "vitest";
import { emailHeldForNoAccount, type DispatchOutcome } from "./dispatch";
import { NO_ACCOUNT_FOR_UNSUBSCRIBE } from "@/lib/messaging/optOut";

/** Tom, 29 Nov 2026: the lead chat still posts when the email was held ONLY for having no account. */
describe("emailHeldForNoAccount", () => {
  const sent = (results: Extract<DispatchOutcome, { outcome: "sent" }>["results"]): DispatchOutcome => ({ outcome: "sent", channels: ["email"], results });
  it("is true when the email was suppressed for having no account", () => {
    expect(emailHeldForNoAccount(sent({ email: { status: "suppressed", message: NO_ACCOUNT_FOR_UNSUBSCRIBE } }))).toBe(true);
  });
  it("is false when the customer said no", () => {
    expect(emailHeldForNoAccount(sent({ email: { status: "suppressed", message: "Customer unsubscribed from marketing (replied STOP or unsubscribed) — marketing messages are not sent." } }))).toBe(false);
  });
  it("is false for a failed send, a sent one, nothing attempted, and a non-send outcome", () => {
    expect(emailHeldForNoAccount(sent({ email: { status: "error", message: "boom" } }))).toBe(false);
    expect(emailHeldForNoAccount(sent({ email: { status: "sent", id: "x" } }))).toBe(false);
    expect(emailHeldForNoAccount(sent({}))).toBe(false);
    expect(emailHeldForNoAccount({ outcome: "off" })).toBe(false);
    expect(emailHeldForNoAccount({ outcome: "held", holdId: "h", releaseAt: "2026-11-30T00:00:00Z", reason: "quiet" })).toBe(false);
  });
});

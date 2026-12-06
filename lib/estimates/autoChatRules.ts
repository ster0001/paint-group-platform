/**
 * The pure half of the automatic chat lines (lib/estimates/autoChat.ts), so
 * the rule is tested without a database and readers share one constant.
 * Client-safe.
 */

/** `estimate_messages.via` for a line no person wrote (20270328). */
export const AUTO_VIA = "auto";

export type ChatTail = { direction: "staff" | "customer"; via: string | null; body: string };

/**
 * Should the "we are offline" line be stored now? `newestFirst` is the tail of
 * the thread, newest first, INCLUDING the customer line that prompted it.
 * No while the newest line from us is already this same reply (one answer per
 * closed stretch); yes once a person — or any other line of ours — has been
 * written since, and yes when we have never written.
 */
export function offlineReplyDue(newestFirst: readonly ChatTail[], replyBody: string): boolean {
  const ours = newestFirst.find((m) => m.direction === "staff");
  if (!ours) return true;
  return !(ours.via === AUTO_VIA && ours.body.trim() === replyBody.trim());
}

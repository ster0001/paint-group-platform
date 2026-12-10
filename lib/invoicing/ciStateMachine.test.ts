import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CI_RETURN_TRANSITIONS, CI_STATUSES, CI_UNDO_TRANSITIONS, ciCanTransition, ciCanDelete, ciDocumentHeading, ciReturnActions } from "./ciStateMachine";

const MIG = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261119000000_contractor_invoicing.sql"),
  "utf8",
);
// The live GST rule (Tom, 7 Oct 2026): the offered amount is EX GST — added
// on top when registered, the net amount only when not.
const GST_MIG = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20270218000000_contractor_gst_on_top.sql"),
  "utf8",
);

describe("the mirror cannot drift from the SQL guard", () => {
  it("every status exists in the enum seed (20261112) order", () => {
    // The enum was created in 20261112: ('draft','submitted','approved','paid').
    expect(CI_STATUSES).toEqual(["draft", "submitted", "approved", "paid"]);
  });

  it("the guard admits exactly the mirrored transitions", () => {
    expect(MIG).toContain("(old.status = 'draft'     and new.status = 'submitted')");
    expect(MIG).toContain("(old.status = 'submitted' and new.status = 'approved')");
    expect(MIG).toContain("(old.status = 'approved'  and new.status = 'paid')");
    expect(MIG).toContain("(old.status = 'draft'     and new.status = 'approved' and old.rcti)");
  });

  it("submitted invoices are immutable and only drafts delete, in SQL", () => {
    expect(MIG).toContain("a submitted contractor invoice is immutable");
    expect(MIG).toContain("only draft contractor invoices can be deleted");
  });
});

describe("Undo step-backs (20270258) — only from the Undo functions", () => {
  const UNDO = readFileSync(resolve(process.cwd(), "supabase/migrations/20270258000000_payments_contractor_actions.sql"), "utf8");
  it("the guard admits them only under app.ci_undo, and keeps the freeze", () => {
    expect(UNDO).toContain("(old.status = 'approved'  and new.status = 'submitted' and coalesce(current_setting('app.ci_undo', true), '') = 'on')");
    expect(UNDO).toContain("(old.status = 'paid'      and new.status = 'approved'  and coalesce(current_setting('app.ci_undo', true), '') = 'on')");
    expect(UNDO).toContain("a submitted contractor invoice is immutable");
    expect(CI_UNDO_TRANSITIONS).toEqual([["approved", "submitted"], ["paid", "approved"]]);
  });
  it("the ordinary mirror still never goes backwards", () => {
    expect(ciCanTransition("approved", "submitted")).toBe(false);
    expect(ciCanTransition("paid", "approved")).toBe(false);
  });
});

describe("amend / cancel / decline (20270329) — back to draft, only from contractor_invoice_return", () => {
  const RET = readFileSync(resolve(process.cwd(), "supabase/migrations/20270329000000_contractor_invoice_return.sql"), "utf8");
  const fn = (name: string) => {
    const from = RET.indexOf(`create or replace function public.${name}(`);
    expect(from).toBeGreaterThan(-1);
    return RET.slice(from, RET.indexOf("end $$;", from));
  };

  it("the guard admits the step-backs only under app.ci_return, and keeps every earlier rule", () => {
    const guard = fn("contractor_invoice_guard");
    expect(guard).toContain("(old.status = 'submitted' and new.status = 'draft' and coalesce(current_setting('app.ci_return', true), '') = 'on')");
    expect(guard).toContain("(old.status = 'approved'  and new.status = 'draft' and coalesce(current_setting('app.ci_return', true), '') = 'on')");
    expect(CI_RETURN_TRANSITIONS).toEqual([["submitted", "draft"], ["approved", "draft"]]);
    // Paid never steps back to draft, under any setting.
    expect(guard).not.toMatch(/old\.status = 'paid'\s+and new\.status = 'draft'/);
    // The 20270258 Undo, the freeze, the demo delete and the RCTI shortcut all survive the rewrite.
    expect(guard).toContain("coalesce(current_setting('app.ci_undo', true), '') = 'on'");
    expect(guard).toContain("a submitted contractor invoice is immutable");
    expect(guard).toContain("if old.is_demo then return old; end if;"); // the demo delete
    expect(guard).toContain("(old.status = 'draft'     and new.status = 'approved' and old.rcti)");
    expect(guard).toMatch(/new\.claimed_ex_cents\s+is distinct from old\.claimed_ex_cents/);
    // A returned payment claim is replaced, never re-submitted in place.
    expect(guard).toContain("if old.status = 'draft' and old.auto_draft_source = 'claim' then");
  });

  it("only two functions set app.ci_return: the step back, called by _return and the amend path of _request", () => {
    const setters = RET.split(/create or replace function public\./).slice(1)
      .filter((f) => f.includes("set_config('app.ci_return', 'on', true)")).map((f) => f.slice(0, f.indexOf("(")));
    expect(setters).toEqual(["contractor_invoice_step_back"]);
    expect(fn("contractor_invoice_step_back")).toContain("set_config('app.ci_return', 'off', true)");
    expect(fn("contractor_invoice_return")).toContain("perform public.contractor_invoice_step_back(");
    expect(fn("contractor_invoice_request")).toContain("perform public.contractor_invoice_step_back(p_replace_id, 'contractor', 'amend', '')");
    // The helper is nobody's to call directly.
    expect(RET).toContain("revoke execute on function public.contractor_invoice_step_back(uuid, text, text, text) from public, anon, authenticated;");
  });

  it("the return function refuses paid, bonus, and an office return with no reason — and never puts the reason in an event", () => {
    const ret = fn("contractor_invoice_return");
    expect(ret).toContain("if v.status = 'paid' then return 'error:already_paid'; end if;");
    expect(ret).toContain("if v.auto_draft_source = 'bonus' then return 'error:bonus'; end if;");
    expect(ret).toContain("if char_length(v_reason) < 3 then return 'error:reason_required'; end if;");
    expect(ret).toContain("if not v_staff then return 'error:not_staff'; end if;");
    expect(ret).toContain("if v.status = 'approved' then return 'error:already_approved'; end if;");
    // wo_events is readable by the customer: ids and the action only.
    const event = ret.slice(ret.indexOf("insert into public.wo_events"), ret.indexOf("delete from public.contractor_invoices"));
    expect(event).not.toMatch(/reason/);
    expect(event).not.toMatch(/cents/);
  });

  it("an amended claim is bounded BEFORE the old one is touched, and keeps its number", () => {
    const req = fn("contractor_invoice_request");
    const bound = req.indexOf("return 'error:exceeds_remaining'");
    const lastRefusal = req.lastIndexOf("return 'error:");
    const removal = req.indexOf("delete from public.contractor_invoices where id = p_replace_id;");
    expect(bound).toBeGreaterThan(-1);
    expect(removal).toBeGreaterThan(lastRefusal); // a refusal is a returned string, not a rollback
    expect(req).toContain("- case when p_replace_id is not null and v_old.status = 'submitted' then v_old.claimed_ex_cents else 0 end");
    expect(req).toContain("coalesce(v_number, public.ci_allocate_number())");
    // Still the live GST rule (20270218): on top when registered.
    expect(req).toMatch(/case when v_c\.gst_registered\s+then public\.gst_on_ex_cents/);
    // One signature only — the five-argument one is dropped, so a named call cannot be ambiguous.
    expect(RET).toContain("drop function if exists public.contractor_invoice_request(uuid, text, numeric, jsonb, date);");
    expect(RET).toContain("values ('20270329000000_contractor_invoice_return.sql')");
  });

  it("the mirror: who may do what", () => {
    const c = (status: string, source = "signoff") => ciReturnActions("contractor", { status, source });
    const o = (status: string, source = "signoff") => ciReturnActions("office", { status, source });
    expect(c("submitted")).toEqual(["amend", "cancel"]);
    expect(c("submitted", "claim")).toEqual(["amend", "cancel"]);
    expect(c("approved")).toEqual([]);          // approved is the office's
    expect(c("paid")).toEqual([]);
    expect(c("draft")).toEqual([]);             // the platform's sign-off draft just waits
    expect(c("draft", "claim")).toEqual(["cancel"]); // a claim that came back can be dropped
    expect(o("submitted")).toEqual(["decline", "cancel"]);
    expect(o("approved")).toEqual(["cancel"]);
    expect(o("draft")).toEqual([]);
    expect(o("paid")).toEqual([]);
    expect(o("submitted", "bonus")).toEqual([]);
    expect(c("submitted", "bonus")).toEqual([]);
    // The ordinary chain still never goes backwards on its own.
    expect(ciCanTransition("submitted", "draft")).toBe(false);
    expect(ciCanTransition("approved", "draft")).toBe(false);
  });
});

describe("transitions", () => {
  it("the linear chain, one direction", () => {
    expect(ciCanTransition("draft", "submitted")).toBe(true);
    expect(ciCanTransition("submitted", "approved")).toBe(true);
    expect(ciCanTransition("approved", "paid")).toBe(true);
    expect(ciCanTransition("submitted", "draft")).toBe(false);
    expect(ciCanTransition("paid", "approved")).toBe(false);
    expect(ciCanTransition("draft", "paid")).toBe(false);
  });

  it("draft → approved only under RCTI", () => {
    expect(ciCanTransition("draft", "approved")).toBe(false);
    expect(ciCanTransition("draft", "approved", true)).toBe(true);
  });

  it("only drafts delete", () => {
    expect(ciCanDelete("draft")).toBe(true);
    expect(ciCanDelete("submitted")).toBe(false);
    expect(ciCanDelete("paid")).toBe(false);
  });
});

describe("the document heading is a legal statement (brief §6.3 accept)", () => {
  it("unregistered can never produce 'Tax Invoice'", () => {
    expect(ciDocumentHeading(false)).toBe("INVOICE");
    expect(ciDocumentHeading(null)).toBe("INVOICE");
    expect(ciDocumentHeading(true)).toBe("TAX INVOICE");
  });

  it("GST goes ON TOP of the offered amount when registered, never backed out (Tom, 7 Oct)", () => {
    // Every writer: gst_on_ex_cents of the ex figure, or zero — and the
    // backed-out derivation is gone from all four.
    const writers = GST_MIG.split(/create or replace function public\./).slice(1)
      .filter((f) => /^contractor_invoice_(draft|request|submit|approve)\(/.test(f))
      .map((f) => f.slice(0, f.indexOf("end $$;"))); // the body only — the backfill after approve legitimately re-reads the old rule
    expect(writers).toHaveLength(4);
    for (const f of writers) {
      expect(f).toMatch(/case when v_c\.gst_registered\s+then public\.gst_on_ex_cents/);
      expect(f).not.toContain("gst_from_inc_cents");
      expect(f).toContain("claimed_ex_cents");
    }
    // What remains to invoice is the Σ of ex-GST claims, so registration
    // can never eat into the agreed amount.
    expect(GST_MIG).toMatch(/contractor_invoice_invoiced_cents[\s\S]{0,300}sum\(claimed_ex_cents\)/);
    // The guard freezes the new column with the rest of the money.
    expect(GST_MIG).toMatch(/new\.claimed_ex_cents\s+is distinct from old\.claimed_ex_cents/);
    // Every migration registers itself.
    expect(GST_MIG).toContain("values ('20270218000000_contractor_gst_on_top.sql')");
  });
});

describe("the amounts twin (lib/workorder/contractorPay.ts) — same deduction rule", () => {
  it("manual deductions use ONLY the PC's figure; clean credits fall back to the engine's", () => {
    expect(MIG).toMatch(
      /case when v\.needs_manual_deduction\s+then coalesce\(v\.deduction_cents, 0\)\s+else coalesce\(v\.deduction_cents, v\.contractor_delta_cents, 0\) end/,
    );
    // Only contractor_accepted rows count, both sides of the sign.
    expect(MIG).toContain("v.status = 'contractor_accepted' and not v.credit");
    expect(MIG).toContain("v.status = 'contractor_accepted' and v.credit");
  });

  it("submit refuses while a manual deduction is unset (⚑10, pre-submit visibility)", () => {
    expect(MIG).toContain("error:deduction_pending");
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { OFFICE_MARKS, OFFICE_MARK_LABEL, chasingStopped, isOfficeMark, officeMarkAllowed, officeMarkError, officeMarkLabel, officeMarkOf } from "./officeMark";

const sql = readFileSync(resolve(process.cwd(), "supabase/migrations/20270324000000_estimates_office_mark.sql"), "utf8");

describe("office mark — the labels and the guard", () => {
  it("carries the two labels Tom asked for", () => {
    expect(OFFICE_MARK_LABEL.estimate_booked).toBe("Estimate booked");
    expect(OFFICE_MARK_LABEL.not_interested).toBe("Not interested");
    expect(officeMarkLabel("estimate_booked")).toBe("Estimate booked");
    expect(officeMarkLabel(null)).toBeNull();
    expect(officeMarkLabel("accepted")).toBeNull();
  });
  it("only the two marks pass the guard; anything else is no mark", () => {
    expect(isOfficeMark("estimate_booked")).toBe(true);
    expect(isOfficeMark("not_interested")).toBe(true);
    expect(isOfficeMark("declined")).toBe(false);
    expect(isOfficeMark("")).toBe(false);
    expect(isOfficeMark(null)).toBe(false);
    expect(officeMarkOf("Not interested")).toBeNull();
    expect(officeMarkOf("not_interested")).toBe("not_interested");
  });
});

describe("office mark — what is allowed (mirrors estimate_set_office_mark)", () => {
  it("clearing is always allowed", () => {
    for (const s of ["draft", "sent", "accepted", "declined", "expired", null]) expect(officeMarkAllowed(s, null)).toBe(true);
  });
  it("Estimate booked goes on any estimate", () => {
    for (const s of ["draft", "sent", "accepted", "declined", "expired"]) expect(officeMarkAllowed(s, "estimate_booked")).toBe(true);
  });
  it("Not interested is refused on an accepted estimate and nowhere else", () => {
    expect(officeMarkAllowed("accepted", "not_interested")).toBe(false);
    for (const s of ["draft", "sent", "declined", "expired"]) expect(officeMarkAllowed(s, "not_interested")).toBe(true);
  });
  it("only Not interested stops our chasing", () => {
    expect(chasingStopped("not_interested")).toBe(true);
    expect(chasingStopped("estimate_booked")).toBe(false);
    expect(chasingStopped(null)).toBe(false);
    expect(chasingStopped(undefined)).toBe(false);
  });
  it("every answer the RPC gives has a sentence", () => {
    expect(officeMarkError("conflict:accepted")).toContain("accepted");
    expect(officeMarkError("error:not_staff")).toBe("Staff only.");
    expect(officeMarkError("something else")).toContain("try again");
  });
});

describe("office mark — the migration and the app agree", () => {
  it("the check constraint and the RPC name exactly the app's marks", () => {
    const list = OFFICE_MARKS.map((m) => `'${m}'`).join(", ");
    expect(sql).toContain(`check (office_mark is null or office_mark in (${list}))`);
    expect(sql).toContain(`v_mark not in (${list})`);
  });
  it("the RPC is staff only, refuses Not interested on an accepted estimate, and logs the change", () => {
    expect(sql).toContain("if not public.is_staff() then return 'error:not_staff'; end if;");
    expect(sql).toContain("if v_mark = 'not_interested' and v_e.status = 'accepted' then return 'conflict:accepted'; end if;");
    expect(sql).toContain("'office_mark_changed'");
  });
  it("only authenticated may call it and the columns are never granted directly", () => {
    expect(sql).toContain("grant execute on function public.estimate_set_office_mark(uuid, text) to authenticated;");
    expect(sql).not.toMatch(/grant update \([^)]*office_mark/);
  });
  it("never touches the status column", () => {
    expect(sql).not.toMatch(/set\s+status\s*=/);
  });
  it("registers itself under its own name", () => {
    expect(sql.trimEnd().endsWith("insert into public._prod_migrations(name) values ('20270324000000_estimates_office_mark.sql') on conflict (name) do nothing;")).toBe(true);
  });
});

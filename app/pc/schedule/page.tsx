import { createClient } from "@/lib/supabase/server";
import { loadBoard } from "@/lib/scheduling/board";
import { addDays, isDateString as isDate, localIso } from "@/lib/scheduling/dates";
import { loadPastEndJobs, pastEndDayLabel } from "@/lib/invoicing/pastEndJobs";
import { reportError } from "@/lib/monitoring/report";
import ScheduleBoard from "./ScheduleBoard";

export const dynamic = "force-dynamic";

// Staff scheduling timeline — the first tab of the Projects console. Access is
// already gated by the console layout, which redirects anyone who isn't staff.
//
// The visible window lives in the URL so the DATA follows it. Without that,
// paging forward moved the columns but kept the originally-fetched blocks, and
// anything booked months out simply didn't appear.
export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; days?: string }>;
}) {
  const sp = await searchParams;

  // Start a couple of days back so today isn't jammed against the left edge.
  const from = isDate(sp.from) ? sp.from : addDays(localIso(new Date()), -2);
  const RANGE = Math.min(112, Math.max(7, Number(sp.days) || 28));
  const to = addDays(from, RANGE);

  const supabase = await createClient();
  // Tom, 3 Dec 2026: jobs past their end date with money still to raise — the same derived
  // list the work queue's "check and invoice" item reads (lib/invoicing/pastEndJobs.ts).
  const [board, pastEndRead] = await Promise.all([
    loadBoard(from, to),
    loadPastEndJobs(supabase, new Date())
      .catch((e: unknown) => ({ jobs: [], error: e instanceof Error ? e.message : String(e), truncated: false })),
  ]);
  if (pastEndRead.error) reportError(new Error(pastEndRead.error), { where: "SchedulePage.pastEnd" });
  const pastEnd = pastEndRead.jobs.map((j) => ({
    workOrderId: j.workOrderId, estimateId: j.estimateId, address: j.address, woRef: j.woRef, finished: pastEndDayLabel(j.endDate),
  }));

  const { data: viewRow } = await supabase
    .from("settings")
    .select("value")
    .eq("key", "scheduling_views")
    .maybeSingle();

  type SavedView = { id: string; name: string; tiers: string[]; contractorIds: string[]; onlyOfferable: boolean };
  const savedViews = Array.isArray(viewRow?.value) ? (viewRow!.value as SavedView[]) : [];

  return (
    <ScheduleBoard
      lanes={board.lanes}
      blocks={board.blocks}
      tray={board.tray}
      walkthroughs={board.walkthroughs}
      from={from}
      rangeDays={RANGE}
      savedViews={savedViews}
      approvals={board.approvals}
      errors={board.errors}
      pastEnd={pastEnd}
      pastEndProblem={pastEndRead.error ? "The jobs past their end date could not be checked — reload the page." : null}
    />
  );
}

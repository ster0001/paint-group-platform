"use client";

import { useState } from "react";
import { BrandPill } from "@/app/components/BrandPill";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { deleteEstimateAction } from "./actions";
import DeleteEstimateButton from "./DeleteEstimateButton";
import DuplicateEstimateButton from "./DuplicateEstimateButton";
import OfficeMarkControl from "./OfficeMarkControl";
import { displayStatus } from "@/lib/estimate/displayStatus";
import type { WizardJourney } from "@/lib/wizard/journey";
import type { ListRow } from "@/lib/estimate/listRows";
import { formatEstimateNumber } from "@/lib/estimate/number";
import { TONE } from "./WizardPill";
import JourneyDrawer from "./JourneyDrawer";
import { filterEstimateRows } from "@/lib/estimate/search";
import { useSearchNeedle } from "./useSearchNeedle";

/**
 * The estimates table with multi-select delete (Tom, 20 Aug 2026).
 *
 * Accepted estimates get no tickbox — they're the record of what the
 * customer agreed to, and the database refuses to delete them anyway.
 * Bulk delete runs the SAME per-estimate server action row by row, so every
 * database refusal (invoice attached, work order live…) is honoured and
 * reported per estimate rather than failing the whole batch.
 *
 * Deletes are OPTIMISTIC (Tom, 23 Aug): the row leaves the list the moment you
 * confirm and the server action finishes behind it. A row only comes BACK if
 * the database actually refused it — and then it returns with the reason
 * beside it, which is the only case where waiting would have told you anything.
 */

/**
 * C7b: a row is a `ListRow` — assembled on the server by
 * `lib/estimate/listRows.ts` from the estimate, its latest confirmation
 * request, the customer's opens, the work order and the wizard session. The
 * table renders what it is given: the pill, the one action, the value shape
 * and the Pack link's gate are all decided before this file sees them.
 */
export type EstimateRow = ListRow;

const money = (c: number | null) =>
  c == null ? "—" : "$" + (c / 100).toLocaleString("en-AU", { minimumFractionDigits: 2 });
/** Whole dollars, for the two ends of a range — the customer's own screen rounds the same way. */
const money0 = (c: number) => "$" + Math.round(c / 100).toLocaleString("en-AU");

/**
 * `estimates` is the whole tab; the search needle (`?q=`) narrows it HERE, on
 * the client, so typing never re-fetches the page (Tom, 23 Oct 2026). `empty`
 * is what the page shows when the tab has no rows at all.
 */
export default function EstimatesTable({ estimates, empty = null }: { estimates: EstimateRow[]; empty?: React.ReactNode }) {
  const router = useRouter();
  const q = useSearchNeedle();
  const shown = filterEstimateRows(estimates, q);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [progress, setProgress] = useState("");
  const [failures, setFailures] = useState<string[]>([]);
  /** Gone from the list, still being deleted on the server. */
  const [removing, setRemoving] = useState<Set<string>>(new Set());
  const [journey, setJourney] = useState<WizardJourney | null>(null);

  const visible = shown.filter((e) => !removing.has(e.id));
  const selectable = visible.filter((e) => e.status !== "accepted");
  const allTicked = selectable.length > 0 && selectable.every((e) => selected.has(e.id));

  const hide = (ids: string[]) =>
    setRemoving((s) => { const n = new Set(s); for (const id of ids) n.add(id); return n; });
  const unhide = (ids: string[]) =>
    setRemoving((s) => { const n = new Set(s); for (const id of ids) n.delete(id); return n; });

  const nameOf = (id: string) => estimates.find((e) => e.id === id)?.title || "Untitled estimate";

  /**
   * Take the rows off screen, then delete them. One at a time on the server,
   * through the same guarded action as the single button, so a refusal
   * (invoice, work order) skips that row and names itself.
   */
  async function removeNow(ids: string[]) {
    if (ids.length === 0) return;
    hide(ids);
    setFailures([]);
    setSelected(new Set());
    setAsking(false);

    const failed: string[] = [];
    const refused: string[] = [];
    let n = 0;
    for (const id of ids) {
      if (ids.length > 1) setProgress(`Deleting ${++n} of ${ids.length}…`);
      const r = await deleteEstimateAction({ estimateId: id });
      if (!r.ok) {
        refused.push(id);
        failed.push(`“${nameOf(id)}”: ${r.message}`);
      }
    }
    setProgress("");
    // Only what the database refused comes back, with its reason.
    if (refused.length) unhide(refused);
    setFailures(failed);
    router.refresh();
  }

  function toggle(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
    setAsking(false);
  }

  function toggleAll() {
    setSelected(allTicked ? new Set() : new Set(selectable.map((e) => e.id)));
    setAsking(false);
  }

  const removeSelected = () =>
    removeNow(visible.filter((e) => selected.has(e.id)).map((e) => e.id));

  const searchEmpty = q && visible.length === 0
    ? <p className="mt-4 text-sm text-gray-500" data-testid="estimates-search-empty">No estimate matches “{q}” on this tab.</p>
    : null;
  if (estimates.length === 0) return <>{searchEmpty}{empty}</>;

  return (
    <>
      {searchEmpty}
      {selected.size > 0 && (
        <div data-bulkbar className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-gray-300 bg-gray-50 px-4 py-2.5 text-sm">
          <span className="font-medium">{selected.size} selected</span>
          {!asking ? (
            <>
              <button
                onClick={() => setAsking(true)}
                className="rounded bg-red-600 px-3 py-1 text-xs font-medium text-white hover:bg-red-700"
              >
                Delete selected
              </button>
              <button onClick={() => setSelected(new Set())} className="text-xs text-gray-500 hover:text-gray-800">
                Clear
              </button>
            </>
          ) : (
            <>
              <span className="text-xs text-gray-700">
                Delete {selected.size} estimate{selected.size === 1 ? "" : "s"}? Sent links stop working. This can&rsquo;t be undone.
              </span>
              <button
                onClick={removeSelected}
                className="rounded bg-red-600 px-3 py-1 text-xs font-medium text-white hover:bg-red-700"
              >
                Yes, delete {selected.size}
              </button>
              <button onClick={() => setAsking(false)} className="text-xs text-gray-500 hover:text-gray-800">
                Cancel
              </button>
            </>
          )}
        </div>
      )}
      {/* The rows are already gone; this is only so a long batch doesn't look
          finished while the server is still working through it. */}
      {progress && (
        <div className="mt-2 text-xs text-gray-500" data-testid="delete-progress">{progress}</div>
      )}
      {failures.length > 0 && (
        <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-900">
          {failures.length === 1 ? "One estimate couldn't be deleted:" : `${failures.length} estimates couldn't be deleted:`}
          <ul className="mt-1 list-disc pl-4">
            {failures.map((f, i) => <li key={i}>{f}</li>)}
          </ul>
        </div>
      )}

      {/* Tom, 10 Sep: "the estimates page is too big for the screen and needs
          to fit to screen on desktop". `table-auto` sizes to its CONTENT, and
          two columns here have no natural width — a job title is as long as the
          address somebody typed, and the wizard journey line ("3 of 4 · 9 min ·
          last active 2h ago") is mono and does not wrap. Between them they
          pushed the table past the viewport and took the page with it.

          Fixed layout with declared widths, the two open-ended columns
          truncated, and `overflow-x-auto` as the floor — so even a column that
          somehow outgrows its share scrolls inside the card instead of
          stretching the page. On a phone the table keeps a 960px floor and
          the card scrolls sideways (Tom, 10 Sep) — the declared columns already
          sum to 768, so anything less leaves the Title column no width at all
          and the headings print on top of each other. `relative` matters: the
          sr-only "Select all" label is position:absolute, and without a
          positioned scroll container it escaped the card and widened the
          page on a phone. */}
      <div className="mt-4 overflow-hidden rounded-lg border border-gray-200 bg-white">
        <div className="relative overflow-x-auto">
        <table className="w-full min-w-[960px] table-fixed text-sm">
          <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="w-8 px-3 py-2">
                <input
                  type="checkbox"
                  aria-label="Select all estimates on this page"
                  checked={allTicked}
                  disabled={selectable.length === 0}
                  onChange={toggleAll}
                  className="h-4 w-4 accent-gray-900"
                />
              </th>
              <th className="px-4 py-2 font-medium">Title</th>
              <th className="w-36 px-4 py-2 font-medium">Status</th>
              <th className="w-64 px-4 py-2 font-medium">Wizard status</th>
              <th className="w-28 px-4 py-2 font-medium">Date</th>
              <th className="w-28 px-4 py-2 text-right font-medium">Value</th>
              <th className="w-64 px-4 py-2 text-right font-medium"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {visible.map((e) => (
              <tr key={e.id} className={`hover:bg-gray-50 ${selected.has(e.id) ? "bg-gray-50" : ""}`}>
                <td className="px-3 py-2.5">
                  {e.status !== "accepted" ? (
                    <input
                      type="checkbox"
                      aria-label={`Select ${e.title || "Untitled estimate"}`}
                      checked={selected.has(e.id)}
                      onChange={() => toggle(e.id)}
                      className="h-4 w-4 accent-gray-900"
                    />
                  ) : (
                    <span className="text-gray-300" title="Accepted estimates are kept as the record of what the customer agreed to" />
                  )}
                </td>
                <td className="min-w-0 px-4 py-2.5">
                  <Link
                    href={`/quote?id=${e.id}`}
                    className="block truncate font-medium hover:underline"
                    title={e.title || "Untitled estimate"}
                  >
                    {e.number != null && <span className="mr-2 font-mono text-xs text-gray-500" data-testid={`estimate-number-${e.id}`}>#{formatEstimateNumber(e.number)}</span>}
                    {e.title || "Untitled estimate"}
                  </Link>
                  {/* Tom, 15 Sep: the customer under the title, so a search hit makes sense. */}
                  {(e.customer || e.address) && (
                    <div className="truncate text-xs text-gray-500" data-testid="estimate-customer">
                      {[e.customer, e.address && e.address !== e.title ? e.address : null].filter(Boolean).join(" · ")}
                    </div>
                  )}
                  {/* Paint Home brief §6 + Tom, 25 Oct 2026: EVERY enquiry says which shopfront it came through, Paint Home in its own colours. */}
                  <span className="mr-2 mt-1 inline-block"><BrandPill brand={e.brand} always /></span>
                  {/* Tom, 3 Dec 2026: a quote without a visit — beside the shopfront, so the list says which estimates need a site visit and which don't. */}
                  {e.onlineEstimate && (
                    <span className="mr-2 mt-1 inline-block rounded-full border border-violet-300 bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-800" data-testid={`estimate-online-${e.id}`}>
                      Online estimate
                    </span>
                  )}
                  {/* Tom, 12 Oct: "needs a visit" lives here so the pill can show the view count. */}
                  {e.pill.flag && (
                    <span className="mr-2 mt-1 inline-block rounded-full border border-amber-400 px-2 py-0.5 text-[11px] font-semibold text-amber-800" data-testid={`estimate-flag-${e.id}`}>
                      {e.pill.flag}
                    </span>
                  )}
                  {/* Estimates tab session 3: R12 — the view count on every row that has one,
                      whatever the pill says; R13 — a green tag when the customer came back. */}
                  {e.viewCount > 0 && (
                    <span className="mr-2 mt-1 inline-block rounded-full border border-cyan-300 px-2 py-0.5 text-[11px] font-semibold text-cyan-800" data-testid={`estimate-viewed-${e.id}`}>
                      Viewed {e.viewCount}×
                    </span>
                  )}
                  {e.cameBack > 0 && (
                    <span className="mr-2 mt-1 inline-block rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800" data-testid={`estimate-came-back-${e.id}`}>
                      Came back ×{e.cameBack}
                    </span>
                  )}
                  {/* C7b (brief 2.4): the pack, only where there is one — the same test
                      the quote shell uses for the Pack tab, decided on the server. */}
                  {e.hasWizard && (
                    <Link href={`/quote?id=${e.id}&tab=pack`} className="ml-2 text-xs text-cyan-700 hover:underline" data-testid={`pack-link-${e.id}`}>Pack →</Link>
                  )}
                  {/* Tom, 7 Sep: the customer's own confirm-loop editor, opened by staff
                      to walk it with them on the phone. */}
                  {e.source === "customer_intake" && e.status === "draft" && (
                    <Link href={`/estimate/scope?id=${e.id}`} className="ml-2 text-xs text-cyan-700 hover:underline" data-testid={`customer-editor-${e.id}`}>Customer editor →</Link>
                  )}
                </td>
                <td className="px-4 py-2.5">
                  {/* Tom, 3 Dec 2026: the office mark (Estimate booked / Not interested) as a solid
                      pill ABOVE the status, with its own small control. A mark, never a status. */}
                  <OfficeMarkControl key={`${e.id}:${e.officeMark ?? ""}`} estimateId={e.id} status={e.status} mark={e.officeMark} />
                  <span
                    className={`mt-1 block capitalize ${displayStatus(e) === "viewed" ? "text-cyan-700" : "text-gray-500"}`}
                    title={e.viewed_at ? `Opened by the customer ${new Date(e.viewed_at).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" })}` : undefined}
                    data-testid={`status-${e.id}`}
                  >
                    {displayStatus(e)}
                  </span>
                </td>
                <td className="min-w-0 px-4 py-2.5">
                  {/* C7b (brief 2.2): the pill and its mono line are derived server-side
                      (`estimatePill`). The column keeps its shape; a wizard row still opens
                      the journey drawer. */}
                  {e.pill.state === "none" ? (
                    <span className="text-xs text-gray-300">—</span>
                  ) : (
                    <button
                      type="button"
                      onClick={e.wizard ? () => setJourney(e.wizard!) : undefined}
                      className={`group block max-w-full text-left ${e.wizard ? "" : "cursor-default"}`}
                      title={e.wizard ? "Open the journey" : undefined}
                      data-testid={`estimate-pill-${e.id}`}
                      data-state={e.pill.state}
                    >
                      <span className={`inline-flex max-w-full items-center gap-1.5 truncate rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE[e.pill.tone]}`}>
                        {e.wizard?.bucket === "online_now" && e.pill.state === "wizard" && <i className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden />}
                        {e.pill.label}
                      </span>
                      {e.pill.sub && (
                        <span className="mt-1 block truncate font-mono text-[11px] text-gray-500 group-hover:text-gray-800" data-testid={`estimate-line-${e.id}`}>
                          {e.pill.sub}
                        </span>
                      )}
                    </button>
                  )}
                </td>
                <td className="px-4 py-2.5 text-gray-500">
                  {new Date(e.created_at).toLocaleDateString("en-AU")}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums" data-testid={`value-${e.id}`} data-kind={e.value.kind}>
                  {/* C7b (brief 2.6): a range while it is a range, cents once fixed. The
                      figures arrive formatted-ready from the server; nothing is computed here. */}
                  {e.value.kind === "range" ? (
                    <>
                      <span className="whitespace-nowrap">{money0(e.value.loCents)}–{money0(e.value.hiCents)}</span>
                      <span className="block text-[10px] uppercase tracking-wide text-gray-400">range</span>
                    </>
                  ) : e.value.kind === "fixed" ? (
                    <>
                      {money(e.value.cents)}
                      <span className="block text-[10px] uppercase tracking-wide text-gray-400">fixed</span>
                    </>
                  ) : e.value.kind === "figure" ? money(e.value.cents) : "—"}
                </td>
                <td className="px-4 py-2.5 text-right">
                  {/* C7b (brief 2.3, ⚑39): one contextual action, or nothing. */}
                  {e.action && (
                    <Link
                      href={e.action.href}
                      className="mr-3 rounded border border-gray-300 px-2 py-0.5 text-xs font-medium text-gray-800 hover:bg-gray-50"
                      data-testid={`row-action-${e.id}`}
                    >
                      {e.action.label}
                    </Link>
                  )}
                  {e.status !== "accepted" && (
                    <Link
                      href={`/quote/capture?id=${e.id}`}
                      className="mr-3 text-xs text-gray-500 hover:text-gray-900 hover:underline"
                      title="On-site room-loop capture"
                    >
                      Capture
                    </Link>
                  )}
                  <DuplicateEstimateButton estimateId={e.id} title={e.title || "Untitled quote"} />
                  <DeleteEstimateButton
                    estimateId={e.id}
                    title={e.title || "Untitled estimate"}
                    status={e.status}
                    onConfirm={(id) => removeNow([id])}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
      {journey && <JourneyDrawer j={journey} onClose={() => setJourney(null)} />}
    </>
  );
}

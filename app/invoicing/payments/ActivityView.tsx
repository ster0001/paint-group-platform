import Link from "next/link";
import type { ActivityLine } from "@/lib/invoicing/activity";
import type { CashPaymentsView } from "@/lib/invoicing/cashPayments";
import { OpenJobLink } from "./ActionsClient";
import { melbourneToday } from "@/lib/invoicing/derive";
import { money, shortDate } from "./labels";

/** The Melbourne calendar day of an instant (CLAUDE.md: never the UTC slice). */
const day = (iso: string) => shortDate(melbourneToday(new Date(iso)));

/**
 * "Cash payments (GST exclusive)" — a section of the Activity block (Tom, 3 Dec 2026). Every cash
 * payment of one financial year: the cash received and the GST taken off its invoice. The rows and
 * both totals are lib/invoicing/cashPayments.ts; this words and formats them.
 */
export function CashPayments({ view, all, href }: { view: CashPaymentsView; all: boolean; href: (over: Record<string, string | null>) => string }) {
  const fy = (ending: number) => `${String(ending - 1)}–${String(ending).slice(2)}`;
  const hidden = view.count > view.rows.length;
  return (
    <div className="cashpay" data-testid="cash-payments">
      <div className="strip-h">
        <h2>Cash payments (GST exclusive)</h2>
        <span className="views">
          {view.years.map((y) => <Link key={y} className={y === view.fyEnding ? "on" : undefined} href={href({ cfy: String(y), call: null })} scroll={false}>{fy(y)}</Link>)}
        </span>
      </div>
      <p className="fine">Financial year {fy(view.fyEnding)}, 1 July to 30 June, by the day the cash was received. The amount received is what was handed over; &ldquo;GST taken off&rdquo; is the cash price adjustment recorded against the invoice. The invoice itself is never changed.</p>
      {view.count === 0 ? <div className="empty" data-testid="cash-payments-empty">No cash payments recorded in this financial year.</div> : (
        <div className="cost">
          <div className="h"><span>{view.count === 1 ? "1 cash payment" : `${view.count} cash payments`}</span></div>
          {view.rows.map((r) => (
            <div className="li" key={r.paymentId} data-testid="cash-payment-row" data-invoice={r.invoiceId}>
              <span>
                <OpenJobLink className="jl" estimateId={r.estimateId}>{r.address || "The job"}</OpenJobLink>
                <small>{[r.paidOn ? shortDate(r.paidOn) : null, r.customer, r.invoiceNumber ?? "Invoice"].filter(Boolean).join(" · ")}</small>
              </span>
              <span className="r">
                <small data-testid="cash-gst-off-amount">{r.gstOffCents ? `GST taken off ${money(r.gstOffCents)}` : "No GST taken off"}</small>
                <span className="mono" data-testid="cash-received-amount">{money(r.receivedCents)}</span>
              </span>
            </div>
          ))}
          <div className="li" data-testid="cash-payments-total">
            <span><b>Total for {fy(view.fyEnding)}</b><small>{view.count === 1 ? "1 payment" : `${view.count} payments`}</small></span>
            <span className="r"><small data-testid="cash-total-gst-off">GST taken off {money(view.gstOffCents)}</small><b className="mono" data-testid="cash-total-received">{money(view.receivedCents)}</b></span>
          </div>
        </div>
      )}
      {hidden ? <p className="fine">Showing the newest {view.rows.length} of {view.count}. <Link href={href({ call: "1" })} scroll={false} data-testid="cash-payments-more">Show them all</Link></p>
        : all && view.count > 100 ? <p className="fine"><Link href={href({ call: null })} scroll={false}>Show the newest 100</Link></p> : null}
    </div>
  );
}

/** The Activity block (§6.7, Step 8a): lib/invoicing/activity.ts's lines, worded and dated here. */
export function ActivityFeed({ lines, addressOf }: { lines: ActivityLine[]; addressOf: Map<string, string> }) {
  if (!lines.length) return <div className="empty">No invoice activity yet.</div>;
  return (
    <div className="feed">
      {lines.map((l) => {
        const address = l.estimateId ? addressOf.get(l.estimateId) ?? null : null;
        return (
          <div className="fl" key={l.key} data-type={l.type}>
            <i className={`dot ${l.tone}`} />
            <div className="fb">
              <b>{l.title}</b>
              <small>{[l.invoiceLabel, l.amountCents !== null ? money(l.amountCents) : null, l.detail].filter(Boolean).join(" · ")}
                {address && l.estimateId ? <> · <OpenJobLink className="jl" estimateId={l.estimateId}>{address}</OpenJobLink></> : null}</small>
            </div>
            <span className="fd">{l.count > 1 ? `${day(l.firstAt)} – ${day(l.at)}` : day(l.at)}</span>
          </div>
        );
      })}
    </div>
  );
}

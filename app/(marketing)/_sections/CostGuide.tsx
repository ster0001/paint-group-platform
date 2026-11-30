import Link from "next/link";
import Md from "../_components/Md";
import { formatPriceRange } from "@/lib/showcase/format";
import type { ShowcaseJob } from "@/lib/showcase/schema";

/**
 * Tom, 29 Nov 2026 — Paint Home's home page answers the search "how much
 * does it cost to paint my house". The heading is the question (site copy,
 * Settings → Paint Home website); the answer is Paint Home's own finished
 * jobs, each with the price range it came to and a link to its page.
 *
 * The jobs are the ones ticked "show on Paint Home" (lib/showcase/queries.ts
 * paintHomeJobs), so every row links to a page that exists. Nothing is
 * worked out here: each range is the job's own, printed as it is stored
 * (no averages, no "from" figure, never a single number, never "exact").
 * With no priced job to show, the section is not drawn at all.
 */
export type CostCopy = { kicker: string; h2: string; lead: string; insideLabel: string; outsideLabel: string; otherLabel: string; closing: string };

type Priced = ShowcaseJob & { price_low_cents: number; price_high_cents: number };
const PER_GROUP = 8;

export default function CostGuide({ jobs, copy, prefix = "" }: { jobs: ShowcaseJob[]; copy: CostCopy; prefix?: string }) {
  const priced = jobs
    .filter((j): j is Priced => j.price_low_cents != null && j.price_high_cents != null)
    .sort((a, b) => a.price_low_cents - b.price_low_cents);
  if (priced.length === 0 || !copy.h2) return null;
  const groups = [
    { label: copy.insideLabel, rows: priced.filter((j) => j.job_type === "interior") },
    { label: copy.outsideLabel, rows: priced.filter((j) => j.job_type === "exterior") },
    { label: copy.otherLabel, rows: priced.filter((j) => j.job_type !== "interior" && j.job_type !== "exterior") },
  ].filter((g) => g.rows.length > 0);
  return (
    <section className="sec light warm" id="cost" data-testid="cost-guide">
      <div className="wrap">
        {copy.kicker && <div className="mono" style={{ color: "var(--color-tmut)", marginBottom: 12 }}>{copy.kicker}</div>}
        <h2 className="cost-h2">{copy.h2}</h2>
        {copy.lead && <p className="lead" style={{ marginTop: 14 }}><Md src={copy.lead} inline /></p>}
        <div className="cost-groups">
          {groups.map((g) => (
            <div key={g.label} className="cost-group">
              <h3>{g.label}</h3>
              <ul className="cost-list">
                {g.rows.slice(0, PER_GROUP).map((j) => (
                  <li key={j.id}>
                    <Link href={`${prefix}/work/${j.slug}`}>
                      <span className="cost-job"><b>{j.title}</b><span className="meta">{j.suburb}{j.days_on_site != null ? ` · ${j.days_on_site} day${j.days_on_site === 1 ? "" : "s"} on site` : ""}</span></span>
                      <span className="price">{formatPriceRange(j.price_low_cents, j.price_high_cents)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="cost-note mono">Price ranges of finished jobs, inc. GST.</p>
        {copy.closing && <p className="lead cost-closing"><Md src={copy.closing} inline /></p>}
      </div>
    </section>
  );
}

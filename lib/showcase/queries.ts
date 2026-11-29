import { createClient } from "@supabase/supabase-js";
import { SHOWCASE_COLUMNS, showcaseJobRowSchema, type ShowcaseJob } from "./schema";
import { rankShowcaseJobs } from "./rank";
import type { Audience } from "@/lib/marketing/audience";

/**
 * Public reads for the marketing pages (homepage cards, /work, /work/[slug]).
 *
 * These pages are statically generated with ISR (brief §4.4c), so they read
 * with a cookie-less anon client: no session, no request context, and the
 * `showcase_jobs_public_read` policy (published = true) is the only thing
 * that decides what comes back. Never the service key here — a public page
 * must see exactly what the public sees.
 */
function publicClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  // `cache: "no-store"` on the underlying fetch: an ISR page must read the
  // table fresh each time it regenerates, never a Data Cache copy — a save
  // in Settings revalidates the page and expects the new rows to show.
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
  });
}

function rows(data: unknown[] | null): ShowcaseJob[] {
  return (data ?? []).flatMap((r) => {
    const parsed = showcaseJobRowSchema.safeParse(r);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * §4.4c AC: the three homepage cards. Session 8: per audience — home = the
 * three lowest featured ranks among published home jobs; business = ranked
 * business jobs then newest, never padded with home jobs while three or
 * more business jobs are published (lib/showcase/rank.ts, unit-tested).
 */
export async function featuredShowcaseJobs(audience: Audience = "home", maxHighCents: number | null = null): Promise<ShowcaseJob[]> {
  const db = publicClient();
  if (!db) return [];
  const { data } = await db
    .from("showcase_jobs").select(SHOWCASE_COLUMNS)
    .eq("published", true)
    .order("completed_on", { ascending: false, nullsFirst: false })
    .limit(200);
  return rankShowcaseJobs(rows(data), audience, maxHighCents);
}

/** /work — every published job, newest completed first. */
export async function publishedShowcaseJobs(): Promise<ShowcaseJob[]> {
  const db = publicClient();
  if (!db) return [];
  const { data } = await db
    .from("showcase_jobs").select(SHOWCASE_COLUMNS)
    .eq("published", true)
    .order("completed_on", { ascending: false, nullsFirst: false })
    .limit(500);
  return rows(data);
}

/**
 * Paint Home's own jobs (Tom, 29 Nov 2026 — replaces ruling P9): a home job
 * ticked "show on Paint Home" (`show_on_painthome`, D2: data, not code; no
 * price cut-off). ONE rule, read by Paint Home's /work, its job pages (an
 * unticked job is a 404 there), its cards, its ItemList, its suburb list, its
 * sitemap and the messages that link to a job — so they cannot disagree.
 * Never a commercial job (Paint Home brief §3–4).
 */
export function isPaintHomeJob(job: { property_type: string; show_on_painthome?: boolean | null }): boolean {
  return job.property_type === "home" && job.show_on_painthome === true;
}
export function paintHomeJobs<J extends { property_type: string; show_on_painthome?: boolean | null }>(jobs: J[]): J[] {
  return jobs.filter(isPaintHomeJob);
}

export async function showcaseJobBySlug(slug: string): Promise<ShowcaseJob | null> {
  const db = publicClient();
  if (!db) return null;
  const { data } = await db.from("showcase_jobs").select(SHOWCASE_COLUMNS).eq("published", true).eq("slug", slug).maybeSingle();
  if (!data) return null;
  const parsed = showcaseJobRowSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

/** The homepage's featured review video: one PUBLISHED job by id (Settings → Website). */
export async function showcaseJobById(id: string): Promise<ShowcaseJob | null> {
  const db = publicClient();
  if (!db) return null;
  const { data } = await db.from("showcase_jobs").select(SHOWCASE_COLUMNS).eq("published", true).eq("id", id).maybeSingle();
  if (!data) return null;
  const parsed = showcaseJobRowSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

/** §4.4c block 9 — three other published jobs, same job type first. */
export function relatedShowcaseJobs(all: ShowcaseJob[], current: ShowcaseJob, n = 3): ShowcaseJob[] {
  const others = all.filter((j) => j.id !== current.id);
  const same = others.filter((j) => j.job_type === current.job_type);
  const rest = others.filter((j) => j.job_type !== current.job_type);
  return [...same, ...rest].slice(0, n);
}

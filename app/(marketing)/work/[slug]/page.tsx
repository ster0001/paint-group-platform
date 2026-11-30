import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { getAudience } from "@/lib/marketing/audienceServer";
import { audiencePrefix, commercialDomain, otherAudienceHref, residentialOrigin } from "@/lib/marketing/audience";
import { getSiteLogo } from "@/lib/marketing/siteContent";
import Nav from "../../_sections/Nav";
import Footer from "../../_sections/Footer";
import CallBar from "../../_sections/CallBar";
import ProjectPage from "../../_components/ProjectPage";
import { isPaintHomeJob, paintHomeJobs, publishedShowcaseJobs, relatedShowcaseJobs, showcaseJobBySlug } from "@/lib/showcase/queries";
import { canonicalUrl, pageSeo } from "@/lib/marketing/seo";
import { formatPriceRange, showcaseMediaUrl } from "@/lib/showcase/format";
import { parseVideoUrl } from "@/lib/marketing/video";
import { videoObjectLd, videoUploadDateFor } from "@/lib/marketing/videoLd";
import { AudienceProvider } from "../../_components/Audience";
import { brandView } from "@/lib/marketing/brand";
import { getBrand } from "@/lib/marketing/brandServer";
import { breadcrumbLd } from "@/lib/marketing/structuredData";

/**
 * /work/[slug] — one showcase job through THE template (brief §4.4c).
 * Statically generated with ISR: every published slug is built ahead,
 * unknown slugs render on demand, unpublished ones 404, and the save action
 * revalidates the path so an edit is live within a minute.
 */
// Session 8: a project page 301s to the domain matching its property_type,
// which needs the request's host — so it renders per request (no ISR, no
// prerendered params). One row and its related jobs.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const job = await showcaseJobBySlug(slug);
  // Go-live check, 25 Nov 2026: the title and description carry the request's brand.
  const audience = await getAudience();
  const brand = await getBrand(audience);
  const brandName = brand.name;
  // Tom, 29 Nov 2026 (replaces ruling P9): on Paint Home only a ticked job has a page.
  if (!job || (audience === "painthome" && !isPaintHomeJob(job))) return { title: `Page not found | ${brandName}`, robots: { index: false, follow: false } };
  const price = job.price_low_cents != null && job.price_high_cents != null ? formatPriceRange(job.price_low_cents, job.price_high_cents) : "";
  const title = `${job.title} in ${job.suburb}${price ? `, ${price}` : ""} | ${brandName}`;
  const description = job.summary || job.scope_line || `${job.title} in ${job.suburb}, painted by ${brandName}.`;
  // ONE canonical per job, so the two sites never compete in search. P9 (24 Oct) gave every job page to
  // Paint Group; Tom replaced it on 29 Nov 2026: a job ticked "show on Paint Home" is Paint Home's own —
  // indexable there with its own canonical (lib/marketing/seo.ts) — and the same job seen on a Paint
  // Group site names the Paint Home address as the original. A job not ticked is unchanged on Paint Group.
  const path = `/work/${job.slug}`;
  const seo = audience === "painthome"
    ? pageSeo(audience, brand, path)
    : isPaintHomeJob(job) ? { alternates: { canonical: canonicalUrl(await getBrand("painthome"), path) } } : {};
  return {
    title,
    description,
    ...seo,
    openGraph: {
      title, description, type: "article",
      images: job.hero_path ? [{ url: showcaseMediaUrl(job.hero_path), alt: `${job.title} in ${job.suburb}` }] : [],
    },
  };
}

export default async function WorkJobPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const job = await showcaseJobBySlug(slug);
  if (!job) notFound();
  // Session 8 §7: a project page lives on the domain matching its
  // property_type; the other domain 301s to it (no URL answers on both).
  const audience = await getAudience();
  // Not ticked for Paint Home: no page on the Paint Home host (404, not a redirect — the job is Paint Group's).
  if (audience === "painthome" && !isPaintHomeJob(job)) notFound();
  const domain = commercialDomain();
  // Paint Home (brief §7): a home job may appear on both sites with ONE
  // canonical, the Paint Group URL (⚑ P9); a commercial job never shows there.
  if (domain) {
    const residential = residentialOrigin() ?? "";
    if (job.property_type === "business" && audience !== "business") permanentRedirect(`https://${domain}/work/${job.slug}`);
    if (job.property_type === "home" && audience === "business" && residential) permanentRedirect(`${residential}/work/${job.slug}`);
  }
  const prefix = audiencePrefix(audience);
  const [all, logoUrl, brand] = await Promise.all([publishedShowcaseJobs(), getSiteLogo(), getBrand(audience)]);
  const painthome = audience === "painthome";
  // "More jobs" only offers jobs that have a page on this site.
  const related = relatedShowcaseJobs(painthome ? paintHomeJobs(all) : all, job);

  // Article JSON-LD — deliberately no Product/Offer markup: prices are ranges
  // for a finished job, not an offer (§4.4c).
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: `${job.title} in ${job.suburb}`,
    description: job.summary || job.scope_line,
    image: job.hero_path ? [showcaseMediaUrl(job.hero_path)] : undefined,
    datePublished: job.published_at ?? undefined,
    dateModified: job.updated_at || undefined,
    // SEO foundations (26 Nov 2026): the brand whose site this is, not always "Paint Group".
    author: { "@type": "Organization", name: brand.name },
    publisher: { "@type": "Organization", name: brand.name },
  };
  // The trail home → /work → this job, on this site's own addresses.
  const site = painthome ? brand.url : audience === "business" && domain ? `https://${domain}` : (residentialOrigin() ?? brand.url);
  const crumbsLd = breadcrumbLd([{ name: brand.name, url: `${site}/` }, { name: "Real jobs, real prices", url: `${site}/work` }, { name: `${job.title} in ${job.suburb}`, url: `${site}/work/${job.slug}` }]);

  // VideoObject when the job carries a video (Tom, 5 Sep): name, description,
  // thumbnail, upload date (the job's publish date), the privacy-enhanced embed
  // URL and the transcript — so the video is indexable text as well.
  const video = job.video_url ? parseVideoUrl(job.video_url) : null;
  // Search Console (28 Oct 2026): uploadDate is required and never undefined — published, else completed, else created.
  const videoLd = video ? videoObjectLd({
    name: job.video_caption || `${job.title} in ${job.suburb}`,
    description: job.review_quote || job.summary || job.scope_line || `${job.title} in ${job.suburb}`,
    thumbnailUrl: [job.video_poster_path ? showcaseMediaUrl(job.video_poster_path) : video.thumbnailUrl],
    embedUrl: video.embedUrl,
    contentUrl: video.watchUrl,
    transcript: job.video_transcript || null,
    uploadDate: videoUploadDateFor(job),
  }) : null;

  return (
    <AudienceProvider audience={audience} brand={brandView(brand)}>
      <div className="shopfront" data-brand={brand.key}>
        <Nav logoUrl={logoUrl} brand={brand} homeHref={prefix || "/"} copy={{ links: [{ label: "Real jobs, real prices", href: "/work" }, { label: "How it works", href: "/#how" }, { label: "Reviews", href: "/#reviews" }], otherLabel: painthome ? "" : audience === "home" ? "For business →" : "For homes →", otherHref: otherAudienceHref(audience), cta: "See my price", prefix }} />
        <main data-audience={audience}>
          <ProjectPage job={job} related={related} />
        </main>
        <Footer brand={brand} prefix={prefix} homeHref={prefix || "/"} />
        <CallBar homeHref={prefix || "/"} />
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(crumbsLd) }} />
      {videoLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(videoLd) }} />}
    </AudienceProvider>
  );
}

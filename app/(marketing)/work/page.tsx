import type { Metadata } from "next";
import { getSiteLogo } from "@/lib/marketing/siteContent";
import Nav from "../_sections/Nav";
import { getAudience } from "@/lib/marketing/audienceServer";
import { audiencePrefix, otherAudienceHref } from "@/lib/marketing/audience";
import Footer from "../_sections/Footer";
import CallBar from "../_sections/CallBar";
import WorkList from "./WorkList";
import { paintHomeJobs, publishedShowcaseJobs } from "@/lib/showcase/queries";
import { canonicalUrl, pageSeo } from "@/lib/marketing/seo";
import { breadcrumbLd, jobItemListLd } from "@/lib/marketing/structuredData";
import { AudienceProvider } from "../_components/Audience";
import { brandView } from "@/lib/marketing/brand";
import { getBrand } from "@/lib/marketing/brandServer";

/**
 * /work — every published showcase job as a JobCard, newest completed
 * first, with job-type and property-type filter chips (brief §4.4c).
 * Static with ISR: the save action revalidates this path, so a publish or
 * unpublish shows within a minute.
 */
// Session 8: this page reads the audience from the request (host), so it
// renders per request rather than ISR. It is one query and a list.
export const dynamic = "force-dynamic";

// Go-live check, 25 Nov 2026: the title carries the request's brand (it read "| Paint Group" on painthome.com.au).
export async function generateMetadata(): Promise<Metadata> {
  const audience = await getAudience();
  const brand = await getBrand(audience);
  return {
    title: `Real jobs, real prices | ${brand.name}`,
    description: "Finished painting jobs across Melbourne with the real price of each one, inc. GST.",
    // SEO foundations (26 Nov 2026): on Paint Home this page is its own in search — its own canonical and
    // the brand's index switch (it used to inherit the marketing layout's noindex). Paint Group: unchanged.
    ...pageSeo(audience, brand, "/work"),
  };
}

export default async function WorkPage() {
  // Session 8: the audience comes from the proxy's header (this page is
  // dynamic for it); the business site opens on business jobs and links
  // stay on its own domain.
  const audience = await getAudience();
  const prefix = audiencePrefix(audience);
  const [jobs, logoUrl, brand] = await Promise.all([publishedShowcaseJobs(), getSiteLogo(), getBrand(audience)]);
  // Paint Home (brief §3–4): its brand on the nav and footer, no link to the
  // other site, and the list opens on homes — it never shows a commercial job.
  const painthome = audience === "painthome";
  const listed = painthome ? paintHomeJobs(jobs) : jobs;
  // Breadcrumb and the list of job pages, for Paint Home (the page Google may index).
  const ld = painthome ? [
    breadcrumbLd([{ name: brand.name, url: canonicalUrl(brand, "/") }, { name: "Real jobs, real prices", url: canonicalUrl(brand, "/work") }]),
    jobItemListLd(brand.url, listed),
  ] : [];
  return (
    <AudienceProvider audience={audience} brand={brandView(brand)}>
    <div className="shopfront" data-brand={brand.key}>
      <Nav logoUrl={logoUrl} brand={brand} homeHref={prefix || "/"} copy={{ links: [{ label: "Real jobs, real prices", href: "/work" }, { label: "How it works", href: "/#how" }, { label: "Reviews", href: "/#reviews" }], otherLabel: painthome ? "" : audience === "home" ? "For business →" : "For homes →", otherHref: otherAudienceHref(audience), cta: "See my price", prefix }} />
      <main className="sec light" id="jobs">
        <div className="wrap">
          <div className="head">
            <div>
              <div className="mono" style={{ color: "var(--color-tmut)", marginBottom: 12 }}>Real jobs · real prices · inc. GST</div>
              <h1 className="work-h1">What Melbourne properties actually cost to paint.</h1>
              <p className="lead" style={{ marginTop: 14 }}>
                Every card is a finished job with the real price. Open one to see what was done, the photos, and to get a price like it for your place.
              </p>
            </div>
          </div>
          <WorkList jobs={listed} initialProperty={audience === "business" ? "business" : painthome ? "home" : "all"} prefix={prefix} showProperty={!painthome} />
        </div>
      </main>
      <Footer brand={brand} prefix={prefix} homeHref={prefix || "/"} />
      <CallBar homeHref={prefix || "/"} />
    </div>
    {ld.map((block, i) => <script key={i} type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(block) }} />)}
    </AudienceProvider>
  );
}

import { expect } from "@playwright/test";
import { test } from "../helpers";

/**
 * Paint Home brief §7 — the launch plumbing, per host:
 *  1. robots.txt on the Paint Home host is Paint Home's (its own sitemap URL;
 *     Disallow everything while PAINTHOME_INDEXABLE is unset), and the
 *     platform host's robots is the platform's
 *  2. the Paint Home sitemap lists its own pages only. Since P9 was replaced
 *     (29 Nov 2026) a job ticked "show on Paint Home" is one of them: its page
 *     and canonical are Paint Home's, so it is in this sitemap and NOT in
 *     Paint Group's. A job page is never in both.
 * The full list (home, /work, the three legal pages) and the check of each
 * address against its page's metadata is e2e/marketing/painthome-seo.spec.ts.
 */
test.describe("Paint Home — launch plumbing (session 6)", () => {
  let phRoot = "";
  test.beforeAll(async ({ baseURL }) => {
    const u = new URL(baseURL!);
    phRoot = `${u.protocol}//painthome.localhost${u.port ? `:${u.port}` : ""}`;
  });

  test("1 · robots.txt per host", async ({ request, baseURL }) => {
    const ph = await request.get(`${phRoot}/robots.txt`);
    expect(ph.status()).toBe(200);
    expect(ph.headers()["x-audience"]).toBe("painthome");
    const phText = await ph.text();
    expect(phText).toMatch(/^User-agent: \*/);
    if (process.env.PAINTHOME_INDEXABLE === "1") {
      expect(phText).toContain("Sitemap: https://painthome.com.au/sitemap.xml");
      expect(phText).toContain("Disallow: /estimate");
    } else {
      expect(phText).toContain("Disallow: /");
      expect(phText).not.toContain("painthome.com.au/sitemap.xml");
    }
    const pg = await request.get(`${baseURL}/robots.txt`);
    expect(pg.status()).toBe(200);
    expect(pg.headers()["x-audience"]).toBe("home");
    expect(await pg.text()).not.toContain("painthome");
  });

  test("2 · the Paint Home sitemap names its own pages only", async ({ request, baseURL }) => {
    const ph = await request.get(`${phRoot}/sitemap.xml`);
    expect(ph.status()).toBe(200);
    const xml = await ph.text();
    expect(xml).toContain("<loc>https://painthome.com.au/</loc>");
    expect(xml).toContain("<loc>https://painthome.com.au/work</loc>");
    expect(xml).not.toContain("paintgroup");
    const pgXml = await (await request.get(`${baseURL}/sitemap.xml`)).text();
    expect(pgXml).not.toContain("painthome");
    // A job page has one home. Whatever jobs the Paint Home sitemap names (the ticked ones; the test
    // project may hold none or several), the Paint Group sitemap names none of them.
    const jobs = [...xml.matchAll(/<loc>https:\/\/painthome\.com\.au(\/work\/[a-z0-9-]+)<\/loc>/g)].map((m) => m[1]);
    for (const path of jobs) expect(pgXml, `${path} is in both sitemaps`).not.toContain(`${path}</loc>`);
  });

  /**
   * Tom, 30 Nov 2026: "make sure all links on the paint home website to the old wizard form are removed.
   * When clicking links in the services [column] in the footer they all link to the old wizard."
   * The four Services links opened /estimate with no address, which for a returning visitor reopened their
   * last half-finished estimate. Every way into the estimator on Paint Home now starts at the address box:
   * no page carries a link straight into /estimate, and a Services link lands on the home page's box.
   * An anonymous visitor, on a phone and on a laptop.
   */
  for (const size of [{ name: "phone", width: 390, height: 780 }, { name: "laptop", width: 1280, height: 800 }]) {
    test(`3 · no Paint Home page links straight into the estimator; the footer's Services open the address box (${size.name})`, async ({ browser }) => {
      const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height } });
      const page = await ctx.newPage();
      for (const path of ["/", "/work", "/privacy", "/terms", "/warranty", "/no-such-page"]) {
        await page.goto(`${phRoot}${path}`);
        await expect(page.getByTestId("footer-painthome")).toBeAttached();
        expect(await page.locator("a[href*='/estimate'], a[href*='/wizard']").count(), `links into the estimator on ${path}`).toBe(0);
        const services = page.getByTestId("footer-painthome").locator("div").filter({ has: page.locator("b", { hasText: "Services" }) }).locator("a");
        await expect(services).toHaveCount(4);
        // On the home page a section link is a plain anchor; on every other page it names the home page too.
        const home = path === "/" ? "" : "/";
        for (const href of await services.evaluateAll((as) => as.map((a) => a.getAttribute("href")))) expect(href).toBe(`${home}#top`);
        // Tom, 30 Nov 2026 ("yes fix please"): See my price (nav and the phone's call bar) and the footer's Reviews
        // and Questions were bare #top / #reviews / #faq on every page, so off the home page they did nothing.
        await expect(page.locator("nav[aria-label='Main'] a[data-ev='nav_cta']")).toHaveAttribute("href", `${home}#top`);
        await expect(page.locator(".callbar a[data-ev='nav_cta']")).toHaveAttribute("href", `${home}#top`);
        await expect(page.getByTestId("footer-painthome").getByRole("link", { name: "Reviews" })).toHaveAttribute("href", `${home}#reviews`);
        await expect(page.getByTestId("footer-painthome").getByRole("link", { name: "Questions" })).toHaveAttribute("href", `${home}#faq`);
        // Off the home page nothing is left as a bare section link (Cookie settings opens a sheet; it is not a section).
        if (path !== "/") expect(await page.locator("a[href^='#']:not([href='#cookies'])").count(), `bare section links on ${path}`).toBe(0);
      }
      // From another page, a Services link lands on the home page with the address box in view.
      await page.goto(`${phRoot}/work`);
      const consent = page.getByTestId("consent-decline");
      if (await consent.count()) await consent.click();
      await page.getByTestId("footer-painthome").getByRole("link", { name: "Interiors" }).click();
      await page.waitForURL((u) => u.pathname === "/" && u.hash === "#top");
      await expect(page.getByTestId("fieldwrap-hero").getByLabel("Address", { exact: true })).toBeInViewport();
      // See my price from the jobs page: the nav button on a laptop, the call bar on a phone.
      await page.goto(`${phRoot}/work`);
      await page.locator(size.width < 960 ? ".callbar a[data-ev='nav_cta']" : "nav[aria-label='Main'] a[data-ev='nav_cta']").click();
      await page.waitForURL((u) => u.pathname === "/" && u.hash === "#top");
      await expect(page.getByTestId("fieldwrap-hero").getByLabel("Address", { exact: true })).toBeInViewport();
      // Questions from a legal page: the FAQ on the home page.
      await page.goto(`${phRoot}/privacy`);
      await page.getByTestId("footer-painthome").getByRole("link", { name: "Questions" }).click();
      await page.waitForURL((u) => u.pathname === "/" && u.hash === "#faq");
      await expect(page.locator("#faq")).toBeInViewport();
      await ctx.close();
    });
  }
});

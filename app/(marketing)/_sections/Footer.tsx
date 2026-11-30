import Link from "next/link";
import CookieSettingsLink from "../_components/CookieSettingsLink";
import PaintHomeLogo from "../_components/PaintHomeLogo";
import { BRAND_DEFAULTS, type Brand } from "@/lib/marketing/brand";

/**
 * §4.14 — as the prototype. Service and legal pages are not in this brief
 * (⚑9.8 covers the suburb/service pages); Paint Group's service links stay
 * `#` with a data-todo so nothing is silently filled. The three legal links
 * go to /privacy, /terms and /warranty (25 Nov 2026). "Cookie settings"
 * reopens the consent sheet.
 *
 * Paint Home (brief §4, footer row): its own block — the full mark, the
 * tagline, the one "Powered by Paint Group" credit and the Enlvn legal line;
 * Services: Apartments & units · Interiors · Exteriors · Bigger jobs (all four open the
 * home page's address box; ⚑ P11: the wizard hands a big job on itself). No Paint Group column, no
 * "For business", no link to paintgroup.com.au.
 */
export default function Footer({ brand = BRAND_DEFAULTS.paintgroup, prefix = "", homeHref = "" }: {
  brand?: Brand; prefix?: string;
  /** Tom, 30 Nov 2026: "" on the home page (section links are plain anchors); the home page's path on every other page, where a bare #reviews / #faq / #top did nothing. */
  homeHref?: string;
}) {
  if (brand.key === "painthome") {
    /** The home page's address box (the hero is `#top`), from any Paint Home page. */
    const startHref = `${homeHref}#top`;
    return (
      <footer data-testid="footer-painthome">
        <div>
          <PaintHomeLogo variant="full" on="dark" className="logo-full" title={brand.name} />
          {brand.tagline}<br />
          Melbourne, within 50 km<br /><br />
          <span className="pb" data-testid="footer-powered-by">Powered by {brand.poweredBy}</span><br />
          <span data-testid="footer-legal">{brand.legalLine}</span><br />
          Dulux · Haymes · Master Painters · NICA
        </div>
        <div>
          <b>Services</b>
          {/* Tom, 30 Nov 2026: these opened the estimator with NO address, which for a returning visitor reopened
              their last half-finished estimate ("the old wizard"). Until the service pages exist they open the
              address box at the top of the home page, the one way into a price on Paint Home. */}
          <Link href={startHref}>Apartments &amp; units</Link>
          <Link href={startHref}>Interiors</Link>
          <Link href={startHref}>Exteriors</Link>
          <Link href={startHref} data-testid="footer-bigger-jobs">Bigger jobs</Link>
        </div>
        <div>
          <b>Company</b>
          <Link href={`${prefix}/work`}>Real jobs, real prices</Link>
          <a href={`${homeHref}#reviews`}>Reviews</a>
          <a href={`${homeHref}#faq`}>Questions</a>
          <a href={`mailto:${brand.email}`} data-testid="footer-contact">Contact</a>
        </div>
        <div>
          <b>Legal</b>
          <Link href={`${prefix}/privacy`}>Privacy</Link>
          <Link href={`${prefix}/terms`}>Terms</Link>
          <Link href={`${prefix}/warranty`}>Warranty</Link>
          <CookieSettingsLink />
        </div>
      </footer>
    );
  }
  return (
    <footer>
      <div>
        <b>PAINT GROUP</b>
        Painting · Plastering · Restoration<br />
        Melbourne, within 50 km<br /><br />
        Dulux · Haymes · Master Painters · NICA
      </div>
      <div>
        <b>SERVICES</b>
        <a href="#" data-todo="9.8">Interior</a>
        <a href="#" data-todo="9.8">Exterior</a>
        <a href="#" data-todo="9.8">Commercial</a>
        <a href="#" data-todo="9.8">Heritage</a>
        <a href="#" data-todo="9.8">Body corporate</a>
      </div>
      <div>
        <b>COMPANY</b>
        <Link href={`${prefix}/work`}>Real jobs, real prices</Link>
        <a href={`${homeHref}#reviews`}>Reviews</a>
        <a href={`${homeHref}#trade`}>For business</a>
        <a href="#" data-todo="9.8">Contact</a>
      </div>
      <div>
        <b>LEGAL</b>
        <Link href={`${prefix}/privacy`}>Privacy</Link>
        <Link href={`${prefix}/terms`}>Terms</Link>
        <Link href={`${prefix}/warranty`}>Warranty</Link>
        <CookieSettingsLink />
      </div>
    </footer>
  );
}

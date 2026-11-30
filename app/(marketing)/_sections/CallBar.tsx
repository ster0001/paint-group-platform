import TelLink from "../_components/TelLink";
import TrackedLink from "../_components/TrackedLink";

/** §2 — the sticky bottom call bar on <960px, exactly as the prototype. The
 *  wrapper's bottom padding keeps content from hiding behind it. The number
 *  is the brand's (TelLink reads it from AudienceProvider). */
export default function CallBar({ homeHref = "" }: { /** "" on the home page (a plain anchor); the home page's path on every other page, so See my price always reaches the address box. */ homeHref?: string }) {
  return (
    <div className="callbar">
      <TelLink where="callbar" className="btn btn-ghost">Call us</TelLink>
      <TrackedLink href={`${homeHref}#top`} ev="nav_cta" evProps={{ where: "callbar" }} className="btn btn-cyan">See my price</TrackedLink>
    </div>
  );
}

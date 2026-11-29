import { createServiceClient } from "@/lib/supabase/service";
import { loadMessaging } from "@/lib/messaging/load";
import { loadOperatingAreaPoints } from "@/lib/visits/operatingArea";
import { areaMapModel, type AreaMapModel } from "@/lib/visits/areaMap";
import { wizardBrand, wizardBrandName, wizardTitle } from "@/lib/wizard/brandServer";
import { reportError } from "@/lib/monitoring/report";
import Link from "next/link";
import Wordmark from "@/app/wizard/Wordmark";
import AreaMap from "./AreaMap";

/**
 * /estimate/not-in-your-area — where a customer lands the moment their address
 * is outside the operating area (Tom, 29 Nov 2026). Says so plainly and shows
 * the area we do cover, drawn from the live visit zones list (every suburb that
 * is not "out of area"), so moving a suburb in Settings moves the map.
 *
 * Public, no session, nothing about the visitor: the URL carries no address
 * and the page reads only suburb centres. If the list cannot be read the words
 * still show, without the map, and the failure is reported.
 */
export const dynamic = "force-dynamic";

export async function generateMetadata() {
  return { title: await wizardTitle("We aren't in your area yet"), robots: { index: false, follow: false } };
}

export default async function NotInYourAreaPage() {
  const [brand, brandName] = await Promise.all([wizardBrand(), wizardBrandName()]);
  const svc = createServiceClient();
  let model: AreaMapModel | null = null;
  let logoUrl: string | null = null;
  if (svc) {
    try {
      const [points, { company }] = await Promise.all([loadOperatingAreaPoints(svc), loadMessaging(svc)]);
      model = areaMapModel(points);
      logoUrl = company.logoUrl || null;
    } catch (e) {
      reportError(e, { where: "estimate.notInYourArea.map" });
    }
  }
  return (
    <div className="wz-vpage">
      <header className="wz-top"><Wordmark logoUrl={logoUrl} brand={brand} /></header>
      <main className="wz-wrap" data-testid="out-of-area">
        <div className="wz-kick">Thanks for thinking of us</div>
        <h1>We aren&rsquo;t in your area yet</h1>
        <p className="wz-sub">
          Sorry, that address is outside the area {brandName} currently paints in, so we can&rsquo;t organise a quote for it online.
          {model ? " The shaded part of the map is where we work today." : ""}
        </p>
        {model && (
          <>
            <AreaMap model={model} />
            <p className="wz-chint">Each shaded patch is a suburb we cover. We are growing, so this map changes.</p>
          </>
        )}
        <p className="wz-chint"><Link className="wz-linkish" href="/">Back to the home page</Link></p>
      </main>
    </div>
  );
}

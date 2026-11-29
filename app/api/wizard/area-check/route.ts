import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getWizardActor } from "@/lib/supabase/guards";
import { allowPublicPlaces } from "@/lib/places/publicLimit";
import { inOperatingArea } from "@/lib/visits/operatingArea";
import { reportError } from "@/lib/monitoring/report";

/**
 * Tom, 29 Nov 2026: is a HAND-TYPED suburb + postcode inside the operating
 * area? (A picked suggestion is answered by /api/places/details in the same
 * round trip.) The suburb list never reaches a browser; this answers one
 * yes / no / cannot-say. A failed read answers "cannot say" and is reported:
 * our outage must never turn a customer away.
 */
export const runtime = "nodejs";

const bodySchema = z.object({
  suburb: z.string().trim().min(1).max(80),
  postcode: z.string().trim().max(10),
});

export async function POST(request: Request) {
  const supabase = await createClient();
  const actor = await getWizardActor(supabase);
  if (actor.kind === "none" && !allowPublicPlaces(request, "details")) {
    return NextResponse.json({ error: "Too many lookups — please wait a minute." }, { status: 429 });
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "A suburb and postcode, please." }, { status: 400 });

  const db = actor.kind === "staff" ? supabase : createServiceClient();
  if (!db) return NextResponse.json({ inServiceArea: null });
  try {
    // A typed address has no state: the typed fallback has only ever been Victorian (the estimate stores "VIC").
    const inServiceArea = await inOperatingArea(db, { suburb: parsed.data.suburb, postcode: parsed.data.postcode, state: "VIC" });
    return NextResponse.json({ inServiceArea });
  } catch (e) {
    reportError(e, { where: "wizard.areaCheck" });
    return NextResponse.json({ inServiceArea: null });
  }
}

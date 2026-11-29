/**
 * The operating area — who may organise a quote at all (Tom, 29 Nov 2026).
 *
 * "The same as the distance we travel for estimates": the answer is the visit
 * zones list (Settings → Visit zones), read through the ONE resolver in
 * `zones.ts`. An address is OUT only when the list says `out_of_area` (which
 * includes every address outside Victoria). A bookable zone and a pre-arranged
 * suburb are in. A Victorian suburb the list does not know is NOT turned away:
 * it stays on the path the visit brief gave it (carry on, raise it for the
 * office), never silently rejected.
 *
 * Nothing here records anything: the unmapped-suburb work item is raised where
 * it always was, when a visit is asked for, not on every keystroke of an
 * address box.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { isZoneStatus, resolveZone, type ResolveInput, type ZoneStatus } from "./zones";

/** The page an out-of-area customer is taken to. Carries no address: nothing personal in a URL. */
export const OUT_OF_AREA_PATH = "/estimate/not-in-your-area";

/**
 * true = in the area, false = out of the area, null = cannot say (no suburb
 * given). A refused read THROWS: the caller decides, and no caller may read a
 * failure as "out of area".
 */
export async function inOperatingArea(db: SupabaseClient, input: ResolveInput): Promise<boolean | null> {
  if (!(input.suburb ?? "").trim()) {
    const state = (input.state ?? "").trim().toUpperCase();
    return state && state !== "VIC" && state !== "VICTORIA" ? false : null;
  }
  const res = await resolveZone(db, input, { record: false });
  return res.outcome !== "out_of_area";
}

/** One suburb we cover, for the map. Suburb name and its centre only. */
export type AreaPoint = { suburb: string; status: ZoneStatus; lat: number; lng: number };

/**
 * Every suburb in the operating area that has a centre point, from the live
 * list, so the map is the current area and never a drawing that went stale.
 * Paged: PostgREST caps a read at 1,000 rows whatever `limit` says.
 */
export async function loadOperatingAreaPoints(db: SupabaseClient): Promise<AreaPoint[]> {
  const out: AreaPoint[] = [];
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await db.from("visit_suburbs")
      .select("suburb, status, lat, lng")
      .neq("status", "out_of_area")
      .not("lat", "is", null)
      .not("lng", "is", null)
      .order("suburb").order("postcode")
      .range(from, from + 999);
    if (error) throw new Error(`visit_suburbs read failed: ${error.message}`);
    const rows = (data ?? []) as Array<{ suburb: string; status: string; lat: number | string; lng: number | string }>;
    for (const r of rows) {
      const lat = Number(r.lat), lng = Number(r.lng);
      if (isZoneStatus(r.status) && Number.isFinite(lat) && Number.isFinite(lng)) out.push({ suburb: r.suburb, status: r.status, lat, lng });
    }
    if (rows.length < 1000) break;
  }
  return out;
}

import { OUT_OF_AREA_PATH } from "@/lib/visits/operatingArea";

/**
 * Tom, 29 Nov 2026: an address outside the operating area stops there. The
 * customer is taken to the "not in your area yet" page the moment the address
 * is known. `replace`, so Back does not return them to a form that would only
 * send them here again. The address is never put in the URL.
 */
export function goOutOfArea(): void {
  window.location.replace(OUT_OF_AREA_PATH);
}

/** The hand-typed suburb + postcode, asked of the server (the list is never in the browser). null = could not ask; carry on. */
export async function typedAddressInArea(suburb: string, postcode: string): Promise<boolean | null> {
  try {
    const res = await fetch("/api/wizard/area-check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ suburb, postcode }),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { inServiceArea?: boolean | null };
    return typeof j.inServiceArea === "boolean" ? j.inServiceArea : null;
  } catch {
    return null;
  }
}

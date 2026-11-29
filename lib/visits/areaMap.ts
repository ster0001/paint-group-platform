/**
 * The operating-area map, as numbers (Tom, 29 Nov 2026). Pure: suburb centres
 * in, a drawing model out. The page draws it as an SVG; where the Google Maps
 * browser key is present the same drawing is laid over a real map by its
 * bounds. No database, no network.
 *
 * Each covered suburb is a disc about a suburb wide; together they read as the
 * area. East-west distance is scaled by the cosine of the middle latitude so a
 * disc is round on the ground.
 */

export type MapPoint = { suburb: string; lat: number; lng: number };

export type AreaMapModel = {
  width: number;
  height: number;
  /** Disc radius, in drawing units. */
  r: number;
  discs: Array<{ x: number; y: number }>;
  labels: Array<{ x: number; y: number; text: string; anchor: "start" | "middle" | "end" }>;
  /** The drawing's edges on the ground: what a map lays the picture over. */
  bounds: { north: number; south: number; east: number; west: number };
};

const KM_PER_DEG_LAT = 111.32;
/** About a suburb: discs of neighbouring suburbs overlap into one shape. */
export const DISC_RADIUS_KM = 3;
const PAD_KM = 6;

/** Places a customer recognises, labelled when they are in the area. Order = priority. */
const LANDMARKS = ["Melbourne", "Frankston", "Dandenong", "Ringwood", "Mornington", "Werribee", "Sunbury", "Pakenham", "Eltham", "Brighton", "Glen Waverley", "Footscray", "Preston", "Cranbourne", "Sorrento"];

export function areaMapModel(points: ReadonlyArray<MapPoint>, width = 640): AreaMapModel | null {
  const pts = points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (pts.length === 0) return null;
  const lats = pts.map((p) => p.lat), lngs = pts.map((p) => p.lng);
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const kmPerDegLng = KM_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180);
  const padLat = PAD_KM / KM_PER_DEG_LAT, padLng = PAD_KM / kmPerDegLng;
  const bounds = {
    north: Math.max(...lats) + padLat, south: Math.min(...lats) - padLat,
    east: Math.max(...lngs) + padLng, west: Math.min(...lngs) - padLng,
  };
  const kmWide = (bounds.east - bounds.west) * kmPerDegLng;
  const kmHigh = (bounds.north - bounds.south) * KM_PER_DEG_LAT;
  const scale = width / kmWide;
  const height = Math.round(kmHigh * scale);
  const x = (lng: number) => round1((lng - bounds.west) * kmPerDegLng * scale);
  const y = (lat: number) => round1((bounds.north - lat) * KM_PER_DEG_LAT * scale);

  const byName = new Map<string, MapPoint>();
  for (const p of pts) { const k = p.suburb.trim().toLowerCase(); if (!byName.has(k)) byName.set(k, p); }
  const labels: AreaMapModel["labels"] = [];
  const minGap = width / 9;
  for (const name of LANDMARKS) {
    const p = byName.get(name.toLowerCase());
    if (!p) continue;
    const lx = x(p.lng), ly = y(p.lat);
    if (labels.some((l) => Math.hypot(l.x - lx, l.y - ly) < minGap)) continue;
    labels.push({ x: lx, y: ly, text: p.suburb, anchor: lx < width * 0.18 ? "start" : lx > width * 0.82 ? "end" : "middle" });
  }
  return { width, height, r: round1(DISC_RADIUS_KM * scale), discs: pts.map((p) => ({ x: x(p.lng), y: y(p.lat) })), labels, bounds };
}

function round1(n: number): number { return Math.round(n * 10) / 10; }

/** The area alone (no labels, no background) as a standalone SVG, for laying over a real map. */
export function areaOverlaySvg(m: AreaMapModel, fill: string): string {
  const discs = m.discs.map((d) => `<circle cx="${d.x}" cy="${d.y}" r="${m.r}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${m.width} ${m.height}" preserveAspectRatio="none"><g fill="${fill}" opacity="0.45">${discs}</g></svg>`;
}

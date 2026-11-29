"use client";

import { useEffect, useRef, useState } from "react";
import { areaOverlaySvg, type AreaMapModel } from "@/lib/visits/areaMap";
import { loadGoogleMaps, mapsBrowserKey } from "@/lib/maps/googleMaps";

/**
 * The operating area, drawn (Tom, 29 Nov 2026). The drawing itself is the
 * model from lib/visits/areaMap.ts: it always renders, with no key and no
 * network. Where the Google Maps browser key is present the SAME drawing is
 * laid over a real map by its bounds, so the streets and the bay are there to
 * read it against; if Google refuses or fails to load, the drawing stays.
 */
const FILL = "#0a7c8e";

export default function AreaMap({ model }: { model: AreaMapModel }) {
  const mapRef = useRef<HTMLDivElement | null>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const key = mapsBrowserKey();
    const el = mapRef.current;
    if (!key || !el) return;
    let gone = false;
    loadGoogleMaps(key).then((lib) => {
      if (gone) return;
      // Google reports a key it refuses for THIS site (the website restriction) only after the map is
      // built, through this global, and paints its own grey "can't load Google Maps" box. Seen live on
      // painthome.com.au, 29 Nov 2026. Go back to the drawing the moment it says so.
      (window as Window & { gm_authFailure?: () => void }).gm_authFailure = () => { if (!gone) setLive(false); };
      const b = model.bounds;
      const bounds = new lib.LatLngBounds().extend({ lat: b.south, lng: b.west }).extend({ lat: b.north, lng: b.east });
      const map = new lib.Map(el, {
        center: { lat: (b.north + b.south) / 2, lng: (b.east + b.west) / 2 }, zoom: 9,
        mapTypeControl: false, streetViewControl: false, fullscreenControl: false,
        gestureHandling: "cooperative", clickableIcons: false,
      });
      map.fitBounds(bounds, 8);
      const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(areaOverlaySvg(model, FILL))}`;
      new lib.GroundOverlay(url, bounds, { clickable: false }).setMap(map);
      setLive(true);
    }, () => {
      // The drawing below is already on screen; a refused key changes nothing the customer sees.
    });
    return () => { gone = true; };
  }, [model]);

  return (
    <figure className="wz-areamap" data-testid="area-map" data-live={live ? "true" : "false"} style={{ aspectRatio: `${model.width} / ${model.height}` }}>
      <svg viewBox={`0 0 ${model.width} ${model.height}`} role="img" aria-label="Map of the suburbs we currently paint in" style={{ visibility: live ? "hidden" : "visible" }}>
        <g fill={FILL} opacity="0.45" data-testid="area-map-discs">
          {model.discs.map((d, i) => <circle key={i} cx={d.x} cy={d.y} r={model.r} />)}
        </g>
        {model.labels.map((l) => (
          <g key={l.text}>
            <circle cx={l.x} cy={l.y} r="3" fill="#0d161c" />
            <text x={l.x} y={l.y - 8} textAnchor={l.anchor} className="wz-areamap-label">{l.text}</text>
          </g>
        ))}
      </svg>
      <div ref={mapRef} className="wz-areamap-live" style={{ visibility: live ? "visible" : "hidden" }} />
    </figure>
  );
}

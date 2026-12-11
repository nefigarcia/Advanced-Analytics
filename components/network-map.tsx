"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MLMap } from "maplibre-gl";

export type MapFacility = {
  code: string;
  name: string;
  type: string;
  status: string;
  city: string;
  state: string;
  latitude: number;
  longitude: number;
  capacityTons: number | null;
  result: { isOpen: boolean; newlyOpened: boolean; closed: boolean; throughputTons: number; utilizationPct: number; customersServed: number } | null;
};
export type MapCustomer = { code: string; name: string; region: string; latitude: number; longitude: number; demandLast12mTons: number };
export type MapLane = { leg: string; origin: string; destination: string; tons: number; costUsd: number; miles: number };

export type Layers = { plants: boolean; existing: boolean; candidates: boolean; customers: boolean; outbound: boolean; inbound: boolean };

export type Selection = { kind: "facility"; code: string } | { kind: "customer"; code: string } | null;

// MapLibre 6 resolves its worker next to its own module, which does not exist
// after bundling; serve it from /public (copied on install).
maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

const STYLE_LIGHT = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";
const STYLE_DARK = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

function token(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function useDark(): boolean {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => {
      const forced = document.documentElement.dataset.theme;
      setDark(forced ? forced === "dark" : mq.matches);
    };
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return dark;
}

export function NetworkMap({
  facilities,
  customers,
  lanes,
  layers,
  onSelect,
  height = 560,
}: {
  facilities: MapFacility[];
  customers: MapCustomer[];
  lanes: MapLane[];
  layers: Layers;
  onSelect?: (s: Selection) => void;
  height?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [ready, setReady] = useState(false);
  const dark = useDark();
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // (Re)create the map when the theme changes so the basemap matches.
  useEffect(() => {
    if (!ref.current) return;
    const map = new maplibregl.Map({
      container: ref.current,
      style: dark ? STYLE_DARK : STYLE_LIGHT,
      center: [-96.5, 38.6],
      zoom: 3.35,
      minZoom: 2.5,
      maxZoom: 10,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    map.on("load", () => {
      const c = {
        s1: token("--series-1", "#2a78d6"),
        s2: token("--series-2", "#eb6834"),
        s3: token("--series-3", "#1baf7a"),
        s7: token("--series-7", "#4a3aa7"),
        muted: token("--chart-muted", "#898781"),
        surface: token("--chart-surface", "#fcfcfb"),
      };
      const empty = { type: "FeatureCollection" as const, features: [] };
      for (const id of ["lanes", "customers", "facilities"]) map.addSource(id, { type: "geojson", data: empty });

      map.addLayer({
        id: "lanes-inbound",
        type: "line",
        source: "lanes",
        filter: ["==", ["get", "leg"], "INBOUND"],
        layout: { "line-cap": "round" },
        paint: {
          "line-color": c.s7,
          "line-opacity": 0.55,
          "line-width": ["interpolate", ["linear"], ["get", "tons"], 0, 1, 20000, 3, 80000, 6],
          "line-dasharray": [2, 2],
        },
      });
      map.addLayer({
        id: "lanes-outbound",
        type: "line",
        source: "lanes",
        filter: ["==", ["get", "leg"], "OUTBOUND"],
        layout: { "line-cap": "round" },
        paint: {
          "line-color": c.s1,
          "line-opacity": 0.6,
          "line-width": ["interpolate", ["linear"], ["get", "tons"], 0, 1, 10000, 3, 40000, 7],
        },
      });
      map.addLayer({
        id: "customers",
        type: "circle",
        source: "customers",
        paint: {
          "circle-color": c.s3,
          "circle-opacity": 0.75,
          "circle-radius": ["interpolate", ["linear"], ["sqrt", ["get", "demand"]], 0, 4, 100, 7, 200, 13],
          "circle-stroke-color": c.surface,
          "circle-stroke-width": 1.5,
        },
      });
      map.addLayer({
        id: "facilities",
        type: "circle",
        source: "facilities",
        paint: {
          "circle-radius": ["case", ["==", ["get", "kind"], "plant"], 8, 7.5],
          "circle-color": [
            "match", ["get", "kind"],
            "plant", c.s7,
            "existing", c.s1,
            "candidate-open", c.s2,
            "closed", c.muted,
            /* candidate (not selected) */ c.surface,
          ],
          "circle-stroke-color": ["match", ["get", "kind"], "candidate", c.s2, "closed", c.muted, c.surface],
          "circle-stroke-width": ["match", ["get", "kind"], "candidate", 2.5, 2],
        },
      });

      const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10 });
      for (const layer of ["facilities", "customers"]) {
        map.on("mouseenter", layer, (e) => {
          map.getCanvas().style.cursor = "pointer";
          const f = e.features?.[0];
          if (!f) return;
          popup.setLngLat((f.geometry as GeoJSON.Point).coordinates as [number, number]).setHTML(String(f.properties?.tooltip ?? "")).addTo(map);
        });
        map.on("mouseleave", layer, () => {
          map.getCanvas().style.cursor = "";
          popup.remove();
        });
        map.on("click", layer, (e) => {
          const code = e.features?.[0]?.properties?.code as string | undefined;
          if (code) onSelectRef.current?.({ kind: layer === "facilities" ? "facility" : "customer", code });
        });
      }
      map.on("mouseenter", "lanes-outbound", (e) => {
        const p = e.features?.[0]?.properties;
        if (!p) return;
        popup.setLngLat(e.lngLat).setHTML(String(p.tooltip)).addTo(map);
      });
      map.on("mouseleave", "lanes-outbound", () => popup.remove());
      setReady(true);
    });
    return () => {
      setReady(false);
      map.remove();
      mapRef.current = null;
    };
  }, [dark]);

  // Push data + visibility whenever inputs change.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const byCode = new Map(facilities.map((f) => [f.code, f]));
    const custByCode = new Map(customers.map((c) => [c.code, c]));
    const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
    const fmt = (n: number) => Math.round(n).toLocaleString();

    const facFeatures = facilities
      .filter((f) => {
        if (f.type === "PLANT") return layers.plants;
        if (f.status === "CANDIDATE") return layers.candidates;
        return layers.existing;
      })
      .map((f) => {
        let kind = f.type === "PLANT" ? "plant" : f.status === "CANDIDATE" ? "candidate" : "existing";
        if (f.result && f.type !== "PLANT") {
          if (f.result.closed) kind = "closed";
          else if (f.status === "CANDIDATE" && f.result.isOpen) kind = "candidate-open";
        }
        const util = f.result ? `<br/>Throughput ${fmt(f.result.throughputTons)} t · ${f.result.utilizationPct.toFixed(1)}% utilised` : "";
        const cap = f.capacityTons ? `<br/>Capacity ${fmt(f.capacityTons)} t/yr` : "";
        return {
          type: "Feature" as const,
          geometry: { type: "Point" as const, coordinates: [f.longitude, f.latitude] },
          properties: {
            code: f.code,
            kind,
            tooltip: `<strong>${esc(f.name)}</strong> (${esc(f.code)})<br/>${esc(f.city)}, ${esc(f.state)} · ${f.type === "PLANT" ? "Plant" : f.status.toLowerCase()}${cap}${util}`,
          },
        };
      });
    const custFeatures = layers.customers
      ? customers.map((c) => ({
          type: "Feature" as const,
          geometry: { type: "Point" as const, coordinates: [c.longitude, c.latitude] },
          properties: {
            code: c.code,
            demand: c.demandLast12mTons,
            tooltip: `<strong>${esc(c.name)}</strong> (${esc(c.code)})<br/>${esc(c.region)} · ${fmt(c.demandLast12mTons)} t / last 12 months`,
          },
        }))
      : [];
    const laneFeatures = lanes
      .filter((l) => (l.leg === "OUTBOUND" ? layers.outbound : layers.inbound))
      .map((l) => {
        const o = byCode.get(l.origin);
        const d = l.leg === "OUTBOUND" ? custByCode.get(l.destination) : byCode.get(l.destination);
        if (!o || !d) return null;
        return {
          type: "Feature" as const,
          geometry: { type: "LineString" as const, coordinates: [[o.longitude, o.latitude], [d.longitude, d.latitude]] },
          properties: {
            leg: l.leg,
            tons: l.tons,
            tooltip: `${esc(l.origin)} → ${esc(l.destination)}<br/>${fmt(l.tons)} t/yr · ${fmt(l.miles)} mi · $${fmt(l.costUsd)}`,
          },
        };
      })
      .filter((x) => x !== null);

    (map.getSource("facilities") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: facFeatures });
    (map.getSource("customers") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: custFeatures });
    (map.getSource("lanes") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: laneFeatures });
  }, [facilities, customers, lanes, layers, ready]);

  return <div ref={ref} style={{ height }} className="w-full overflow-hidden rounded-md border" role="application" aria-label="U.S. supply-chain network map" />;
}

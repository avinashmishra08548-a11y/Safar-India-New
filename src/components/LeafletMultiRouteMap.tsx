import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Layers, LocateFixed } from 'lucide-react';
import { Coordinates, RouteAlternative } from '../utils/googleMapsService';
import { POPULAR_INDIAN_CITIES } from '../data/indianCities';
import { POPULAR_INDIAN_LANDMARKS } from '../data/indianLandmarks';

export interface RouteWithPath {
  route: RouteAlternative;
  path: Coordinates[];
  labelDuration: string;
  highwayShort: string;
}

export interface EnRouteAreaItem {
  name: string;
  lat: number;
  lng: number;
  progress: number;
}

interface LeafletMultiRouteMapProps {
  routesWithPaths: RouteWithPath[];
  activeRouteId: string;
  originCoords: Coordinates;
  destCoords: Coordinates;
  pickupLabel: string;
  dropLabel: string;
  onSelectRoute?: (routeId: string) => void;
  onMapClick?: (lat: number, lng: number) => void;
  onEnRouteAreasChange?: (areas: EnRouteAreaItem[]) => void;
  liveDriverCoords?: { lat: number; lng: number; speedKmh?: number } | null;
  heightClassName?: string;
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function approxKmBetween(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const dLat = (bLat - aLat) * 111.32;
  const dLng = (bLng - aLng) * 111.32 * Math.cos(((aLat + bLat) / 2) * (Math.PI / 180));
  return Math.sqrt(dLat * dLat + dLng * dLng);
}

interface IndexedPlace {
  name: string;
  shortName: string;
  lat: number;
  lng: number;
  priority: number; // 2 = major city, 1 = town/city, 0 = locality/landmark
}

const ALL_INDIAN_PLACES: IndexedPlace[] = (() => {
  const list: IndexedPlace[] = [];
  const seen = new Set<string>();

  for (const city of POPULAR_INDIAN_CITIES) {
    if (!Number.isFinite(city.lat) || !Number.isFinite(city.lon)) continue;
    const shortName = city.name.split('(')[0].trim();
    const key = shortName.toLowerCase();
    if (!shortName || seen.has(key)) continue;
    seen.add(key);
    list.push({
      name: city.name,
      shortName,
      lat: city.lat,
      lng: city.lon,
      priority: city.isPopular ? 2 : 1
    });
  }

  for (const lm of POPULAR_INDIAN_LANDMARKS) {
    if (!Number.isFinite(lm.lat) || !Number.isFinite(lm.lng)) continue;
    if (lm.category !== 'locality' && lm.category !== 'sector') continue;
    const shortName = lm.name.split('(')[0].split(',')[0].trim();
    const key = shortName.toLowerCase();
    if (!shortName || shortName.length > 24 || seen.has(key)) continue;
    seen.add(key);
    list.push({
      name: lm.name,
      shortName,
      lat: lm.lat,
      lng: lm.lng,
      priority: 0
    });
  }

  return list;
})();

/**
 * Finds real nearby towns, cities, and localities directly along the selected route polyline
 * so customers can immediately recognize which areas each route passes through.
 */
export function findEnRouteAreasAlongPath(
  path: Coordinates[],
  routeDistanceKm: number,
  pickupLabel: string,
  dropLabel: string
): EnRouteAreaItem[] {
  if (!Array.isArray(path) || path.length < 2) return [];

  const origin = path[0];
  const dest = path[path.length - 1];
  const pickupNorm = pickupLabel.toLowerCase().trim();
  const dropNorm = dropLabel.toLowerCase().trim();

  // Sample ~36 points along the route for fast distance checks
  const sampleCount = Math.min(36, path.length);
  const sampled: Array<{ lat: number; lng: number; progress: number }> = [];
  for (let i = 0; i < sampleCount; i++) {
    const idx = Math.min(path.length - 1, Math.round((i / Math.max(1, sampleCount - 1)) * (path.length - 1)));
    sampled.push({
      lat: path[idx].lat,
      lng: path[idx].lng,
      progress: i / Math.max(1, sampleCount - 1)
    });
  }

  // Compute route bounding box with small margin for fast filtering
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const pt of sampled) {
    if (pt.lat < minLat) minLat = pt.lat;
    if (pt.lat > maxLat) maxLat = pt.lat;
    if (pt.lng < minLng) minLng = pt.lng;
    if (pt.lng > maxLng) maxLng = pt.lng;
  }

  const maxCorridorKm = Math.min(18, Math.max(4.5, routeDistanceKm * 0.085));
  const minEndMarginKm = Math.min(16, Math.max(3, routeDistanceKm * 0.1));
  const marginDeg = maxCorridorKm / 100;

  const candidates: Array<EnRouteAreaItem & { distKm: number; priority: number }> = [];

  for (const place of ALL_INDIAN_PLACES) {
    if (
      place.lat < minLat - marginDeg ||
      place.lat > maxLat + marginDeg ||
      place.lng < minLng - marginDeg ||
      place.lng > maxLng + marginDeg
    ) {
      continue;
    }

    const lower = place.shortName.toLowerCase();
    if (
      lower === pickupNorm ||
      lower === dropNorm ||
      pickupNorm.includes(lower) ||
      dropNorm.includes(lower) ||
      lower.includes(pickupNorm) ||
      lower.includes(dropNorm)
    ) {
      continue;
    }

    // For longer highway routes (>90 km), prefer cities/towns over tiny inner-city sectors
    if (routeDistanceKm > 90 && place.priority === 0) continue;

    // Skip places right on top of origin or destination pins
    if (
      approxKmBetween(place.lat, place.lng, origin.lat, origin.lng) < minEndMarginKm ||
      approxKmBetween(place.lat, place.lng, dest.lat, dest.lng) < minEndMarginKm
    ) {
      continue;
    }

    let bestDist = Infinity;
    let bestProgress = 0.5;
    for (const pt of sampled) {
      const d = approxKmBetween(place.lat, place.lng, pt.lat, pt.lng);
      if (d < bestDist) {
        bestDist = d;
        bestProgress = pt.progress;
      }
    }

    if (bestDist <= maxCorridorKm && bestProgress > 0.08 && bestProgress < 0.92) {
      candidates.push({
        name: place.shortName,
        lat: place.lat,
        lng: place.lng,
        progress: bestProgress,
        distKm: bestDist,
        priority: place.priority
      });
    }
  }

  // Sort by highest priority & closest proximity to the actual highway first, then deduplicate spatially
  candidates.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.distKm - b.distKm;
  });

  const minSpacingKm = Math.min(34, Math.max(8, routeDistanceKm * 0.16));
  const picked: EnRouteAreaItem[] = [];
  for (const c of candidates) {
    const tooClose = picked.some((p) => approxKmBetween(c.lat, c.lng, p.lat, p.lng) < minSpacingKm);
    if (!tooClose) {
      picked.push({ name: c.name, lat: c.lat, lng: c.lng, progress: c.progress });
    }
    if (picked.length >= 4) break;
  }

  // Final order: sequential travel order from Pickup → Drop
  picked.sort((a, b) => a.progress - b.progress);
  return picked;
}

function pickCalloutPoint(
  path: Coordinates[],
  routeIdx: number,
  totalRoutes: number
): Coordinates | null {
  if (!Array.isArray(path) || path.length === 0) return null;
  if (path.length === 1) return path[0];
  const fractions =
    totalRoutes <= 1
      ? [0.5]
      : totalRoutes === 2
      ? [0.34, 0.66]
      : [0.28, 0.52, 0.74];
  const ratio = fractions[routeIdx % fractions.length] ?? 0.5;
  const idx = Math.min(path.length - 1, Math.max(1, Math.floor(path.length * ratio)));
  return path[idx];
}

export const LeafletMultiRouteMap: React.FC<LeafletMultiRouteMapProps> = ({
  routesWithPaths,
  activeRouteId,
  originCoords,
  destCoords,
  pickupLabel,
  dropLabel,
  onSelectRoute,
  onMapClick,
  onEnRouteAreasChange,
  liveDriverCoords = null,
  heightClassName = 'h-[260px] sm:h-[305px]'
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileGroupRef = useRef<L.LayerGroup | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const lastFitKeyRef = useRef<string>('');
  const onSelectRouteRef = useRef(onSelectRoute);
  const onMapClickRef = useRef(onMapClick);
  const onEnRouteAreasChangeRef = useRef(onEnRouteAreasChange);

  const [mapStyle, setMapStyle] = useState<'detailed_road' | 'satellite'>('detailed_road');

  onSelectRouteRef.current = onSelectRoute;
  onMapClickRef.current = onMapClick;
  onEnRouteAreasChangeRef.current = onEnRouteAreasChange;

  const activeRouteItem = useMemo(
    () => routesWithPaths.find((r) => r.route.routeId === activeRouteId) || routesWithPaths[0] || null,
    [routesWithPaths, activeRouteId]
  );

  // Compute real en-route towns/areas along the currently selected highway
  const enRouteAreas = useMemo<EnRouteAreaItem[]>(() => {
    if (!activeRouteItem) return [];
    return findEnRouteAreasAlongPath(
      activeRouteItem.path,
      activeRouteItem.route.distanceKm,
      pickupLabel,
      dropLabel
    );
  }, [activeRouteItem, pickupLabel, dropLabel]);

  useEffect(() => {
    onEnRouteAreasChangeRef.current?.(enRouteAreas);
  }, [enRouteAreas]);

  // Fit bounds helper for initial load and Recenter button
  const fitAllRoutes = () => {
    const map = mapRef.current;
    if (!map) return;
    const bounds = L.latLngBounds([
      [originCoords.lat, originCoords.lng],
      [destCoords.lat, destCoords.lng]
    ]);
    routesWithPaths.forEach(({ path }) => {
      const step = Math.max(1, Math.floor(path.length / 45));
      for (let i = 0; i < path.length; i += step) {
        bounds.extend([path[i].lat, path[i].lng]);
      }
      const last = path[path.length - 1];
      if (last) bounds.extend([last.lat, last.lng]);
    });
    try {
      map.invalidateSize();
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14 });
    } catch {}
  };

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [
        (originCoords.lat + destCoords.lat) / 2,
        (originCoords.lng + destCoords.lng) / 2
      ],
      zoom: 8,
      zoomControl: true,
      attributionControl: false,
      scrollWheelZoom: true
    });

    tileGroupRef.current = L.layerGroup().addTo(map);
    overlayLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (onMapClickRef.current) {
        onMapClickRef.current(
          Number(e.latlng.lat.toFixed(5)),
          Number(e.latlng.lng.toFixed(5))
        );
      }
    });

    const resizeTimer = window.setTimeout(() => {
      try {
        map.invalidateSize();
      } catch {}
    }, 120);

    return () => {
      window.clearTimeout(resizeTimer);
      try {
        map.remove();
      } catch {}
      mapRef.current = null;
      tileGroupRef.current = null;
      overlayLayerRef.current = null;
      lastFitKeyRef.current = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch between rich detailed OpenStreetMap road map & Satellite-Hybrid (with city/area labels on top!)
  useEffect(() => {
    const map = mapRef.current;
    const tileGroup = tileGroupRef.current;
    if (!map || !tileGroup) return;

    tileGroup.clearLayers();

    if (mapStyle === 'satellite') {
      // High-res Esri World Satellite Imagery + Carto hybrid place/road labels overlay
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 18 }
      ).addTo(tileGroup);
      L.tileLayer(
        'https://{s}.basemaps.cartocdn.com/rastertiles/voyager_only_labels/{z}/{x}/{y}{r}.png',
        { subdomains: 'abcd', maxZoom: 19, opacity: 0.95 }
      ).addTo(tileGroup);
    } else {
      // Rich Standard OpenStreetMap India Road Tiles — displays EVERY town, area, colony, NH highway number, river & park!
      const osmLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        crossOrigin: true
      });
      let fallbackAttached = false;
      osmLayer.on('tileerror', () => {
        if (fallbackAttached || !tileGroupRef.current) return;
        fallbackAttached = true;
        L.tileLayer(
          'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
          { subdomains: 'abcd', maxZoom: 19 }
        ).addTo(tileGroup);
      });
      osmLayer.addTo(tileGroup);
    }
  }, [mapStyle]);

  // Sync routes, clickable polylines, en-route area labels, city pins, and floating highway callouts
  useEffect(() => {
    const map = mapRef.current;
    const group = overlayLayerRef.current;
    if (!map || !group) return;

    group.clearLayers();

    // Draw inactive alternative routes underneath (subtle dashed slate so map area names shine through)
    const inactiveRoutes = routesWithPaths.filter((r) => r.route.routeId !== activeRouteId);
    const activeRoutes = routesWithPaths.filter((r) => r.route.routeId === activeRouteId);

    inactiveRoutes.forEach(({ route, path }) => {
      if (path.length < 2) return;
      const latLngs: L.LatLngExpression[] = path.map((pt) => [pt.lat, pt.lng]);

      const hitArea = L.polyline(latLngs, {
        color: '#475569',
        weight: 14,
        opacity: 0.01
      });
      const casing = L.polyline(latLngs, {
        color: '#FFFFFF',
        weight: 6.5,
        opacity: 0.8,
        lineCap: 'round',
        lineJoin: 'round'
      });
      const stroke = L.polyline(latLngs, {
        color: '#64748B',
        weight: 4,
        opacity: 0.85,
        dashArray: '6, 6',
        lineCap: 'round',
        lineJoin: 'round'
      });

      const handleClick = (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e);
        onSelectRouteRef.current?.(route.routeId);
      };

      hitArea.on('click', handleClick);
      casing.on('click', handleClick);
      stroke.on('click', handleClick);
      hitArea.addTo(group);
      casing.addTo(group);
      stroke.addTo(group);
    });

    // Draw selected route on top with translucent vibrant cobalt blue so road/city labels underneath stay crisp
    activeRoutes.forEach(({ route, path }) => {
      if (path.length < 2) return;
      const latLngs: L.LatLngExpression[] = path.map((pt) => [pt.lat, pt.lng]);

      const casing = L.polyline(latLngs, {
        color: '#1E3A8A',
        weight: 8,
        opacity: 0.68,
        lineCap: 'round',
        lineJoin: 'round'
      });
      const stroke = L.polyline(latLngs, {
        color: '#2563EB',
        weight: 4.5,
        opacity: 0.9,
        lineCap: 'round',
        lineJoin: 'round'
      });

      const handleClick = (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e);
        onSelectRouteRef.current?.(route.routeId);
      };

      casing.on('click', handleClick);
      stroke.on('click', handleClick);
      casing.addTo(group);
      stroke.addTo(group);
    });

    // En-route nearby towns / areas along the selected route so customers immediately recognize the corridor!
    enRouteAreas.forEach((area) => {
      const areaIcon = L.divIcon({
        className: 'sic-leaflet-area',
        html: `<div style="display:inline-flex;align-items:center;gap:4px;transform:translate(-50%,-115%);background:rgba(255,255,255,0.94);color:#0F172A;border:1px solid #CBD5E1;box-shadow:0 2px 6px rgba(15,23,42,0.18);padding:1.5px 6px;border-radius:6px;font-size:10px;font-weight:700;white-space:nowrap;pointer-events:none;font-family:system-ui,-apple-system,sans-serif;">
          <span style="width:6px;height:6px;border-radius:9999px;background:#2563EB;display:inline-block;flex-shrink:0;"></span>
          <span>${escapeHtml(area.name)}</span>
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      });
      L.marker([area.lat, area.lng], {
        icon: areaIcon,
        zIndexOffset: 520,
        interactive: false
      }).addTo(group);
    });

    // Pickup Marker (Green dot + crisp city label)
    const pickupIcon = L.divIcon({
      className: 'sic-leaflet-pin',
      html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-88%);pointer-events:none;">
        <div style="background:#047857;color:#ffffff;font-size:10.5px;font-weight:800;padding:2px 8px;border-radius:6px;border:1.5px solid #ffffff;box-shadow:0 2px 8px rgba(15,23,42,0.3);white-space:nowrap;max-width:130px;overflow:hidden;text-overflow:ellipsis;margin-bottom:3px;font-family:system-ui,-apple-system,sans-serif;">${escapeHtml(pickupLabel)}</div>
        <div style="width:14px;height:14px;border-radius:9999px;background:#059669;border:2.5px solid #ffffff;box-shadow:0 2px 6px rgba(5,150,105,0.55);"></div>
      </div>`,
      iconSize: [0, 0],
      iconAnchor: [0, 0]
    });
    L.marker([originCoords.lat, originCoords.lng], {
      icon: pickupIcon,
      zIndexOffset: 750,
      interactive: false
    }).addTo(group);

    // Destination Marker (Navy + amber dot + crisp city label)
    const dropIcon = L.divIcon({
      className: 'sic-leaflet-pin',
      html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-88%);pointer-events:none;">
        <div style="background:#0F172A;color:#FCD34D;font-size:10.5px;font-weight:800;padding:2px 8px;border-radius:6px;border:1.5px solid #ffffff;box-shadow:0 2px 8px rgba(15,23,42,0.34);white-space:nowrap;max-width:130px;overflow:hidden;text-overflow:ellipsis;margin-bottom:3px;font-family:system-ui,-apple-system,sans-serif;">${escapeHtml(dropLabel)}</div>
        <div style="width:14px;height:14px;border-radius:9999px;background:#D97706;border:2.5px solid #ffffff;box-shadow:0 2px 6px rgba(217,119,6,0.55);"></div>
      </div>`,
      iconSize: [0, 0],
      iconAnchor: [0, 0]
    });
    L.marker([destCoords.lat, destCoords.lng], {
      icon: dropIcon,
      zIndexOffset: 750,
      interactive: false
    }).addTo(group);

    // Optional Live Driver Cab Marker
    if (liveDriverCoords && Number.isFinite(liveDriverCoords.lat) && Number.isFinite(liveDriverCoords.lng)) {
      const cabIcon = L.divIcon({
        className: 'sic-leaflet-pin',
        html: `<div style="transform:translate(-50%,-50%);background:#FBBF24;color:#0F172A;font-size:11px;font-weight:900;padding:4px 9px;border-radius:9999px;border:2px solid #0F172A;box-shadow:0 4px 12px rgba(15,23,42,0.35);white-space:nowrap;font-family:system-ui,-apple-system,sans-serif;">LIVE CAB${liveDriverCoords.speedKmh ? ` · ${Math.round(liveDriverCoords.speedKmh)} km/h` : ''}</div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      });
      L.marker([liveDriverCoords.lat, liveDriverCoords.lng], {
        icon: cabIcon,
        zIndexOffset: 950,
        interactive: false
      }).addTo(group);
    }

    // Floating clickable route callouts on each highway corridor
    routesWithPaths.forEach((item, idx) => {
      const pt = pickCalloutPoint(item.path, idx, routesWithPaths.length);
      if (!pt) return;
      const isSelected = item.route.routeId === activeRouteId;
      const bg = isSelected ? '#1D4ED8' : 'rgba(255,255,255,0.96)';
      const textCol = isSelected ? '#FFFFFF' : '#0F172A';
      const subCol = isSelected ? '#DBEAFE' : '#475569';
      const border = isSelected ? '2px solid #FFFFFF' : '1.5px solid #94A3B8';
      const shadow = isSelected
        ? '0 4px 14px rgba(29,78,216,0.44)'
        : '0 2px 8px rgba(15,23,42,0.22)';

      const calloutIcon = L.divIcon({
        className: 'sic-leaflet-callout',
        html: `<div style="transform:translate(-50%,18%);background:${bg};color:${textCol};border:${border};box-shadow:${shadow};padding:3px 8px;border-radius:8px;font-size:10.5px;font-weight:800;white-space:nowrap;cursor:pointer;font-family:system-ui,-apple-system,sans-serif;display:inline-flex;align-items:center;gap:4px;">
          <span>${escapeHtml(item.labelDuration)}</span>
          ${item.highwayShort ? `<span style="color:${subCol};font-weight:600;">· ${escapeHtml(item.highwayShort)}</span>` : ''}
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      });

      const marker = L.marker([pt.lat, pt.lng], {
        icon: calloutIcon,
        zIndexOffset: isSelected ? 880 : 620
      });
      marker.on('click', (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e);
        onSelectRouteRef.current?.(item.route.routeId);
      });
      marker.addTo(group);
    });

    // Auto-fit bounds cleanly once per origin-destination route set
    const fitKey = `${originCoords.lat.toFixed(3)},${originCoords.lng.toFixed(3)}-${destCoords.lat.toFixed(3)},${destCoords.lng.toFixed(3)}-${routesWithPaths.length}`;
    if (lastFitKeyRef.current !== fitKey) {
      fitAllRoutes();
      lastFitKeyRef.current = fitKey;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    routesWithPaths,
    activeRouteId,
    originCoords,
    destCoords,
    pickupLabel,
    dropLabel,
    enRouteAreas,
    liveDriverCoords
  ]);

  return (
    <div className={`relative w-full ${heightClassName} bg-[#E6EDF5]`}>
      <div
        ref={containerRef}
        className="w-full h-full relative z-0"
        aria-label={`Interactive highway map from ${pickupLabel} to ${dropLabel}`}
      />

      {/* Crisp Map Controls: Road / Satellite Toggle + Recenter */}
      <div className="absolute top-2.5 right-2.5 z-[460] flex items-center gap-1.5">
        <button
          type="button"
          onClick={() =>
            setMapStyle((prev) => (prev === 'detailed_road' ? 'satellite' : 'detailed_road'))
          }
          className="h-8 px-2.5 rounded-lg bg-white/95 hover:bg-white text-slate-800 border border-slate-300/90 shadow-md text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
          title="Switch between Detailed Road Map and Satellite View"
        >
          <Layers className="w-3.5 h-3.5 text-blue-700 shrink-0" />
          <span>{mapStyle === 'detailed_road' ? 'Satellite' : 'Road Map'}</span>
        </button>

        <button
          type="button"
          onClick={fitAllRoutes}
          className="h-8 w-8 rounded-lg bg-white/95 hover:bg-white text-slate-800 border border-slate-300/90 shadow-md flex items-center justify-center transition cursor-pointer"
          title="Fit full route in view"
          aria-label="Recenter map to full route"
        >
          <LocateFixed className="w-3.5 h-3.5 text-slate-700" />
        </button>
      </div>
    </div>
  );
};

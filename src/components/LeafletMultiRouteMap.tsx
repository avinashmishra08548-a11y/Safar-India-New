import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Coordinates, RouteAlternative } from '../utils/googleMapsService';

export interface RouteWithPath {
  route: RouteAlternative;
  path: Coordinates[];
  labelDuration: string;
  highwayShort: string;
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
      ? [0.36, 0.64]
      : [0.3, 0.52, 0.74];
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
  liveDriverCoords = null,
  heightClassName = 'h-[235px] sm:h-[275px]'
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const lastFitKeyRef = useRef<string>('');
  const onSelectRouteRef = useRef(onSelectRoute);
  const onMapClickRef = useRef(onMapClick);

  onSelectRouteRef.current = onSelectRoute;
  onMapClickRef.current = onMapClick;

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [
        (originCoords.lat + destCoords.lat) / 2,
        (originCoords.lng + destCoords.lng) / 2
      ],
      zoom: 7,
      zoomControl: true,
      attributionControl: false,
      scrollWheelZoom: true
    });

    // Crisp CartoDB Voyager road map tiles (shows Indian cities, NH highways, expressways & rivers cleanly)
    const primaryTiles = L.tileLayer(
      'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
      {
        subdomains: 'abcd',
        maxZoom: 19,
        crossOrigin: true
      }
    );

    let fallbackAttached = false;
    primaryTiles.on('tileerror', () => {
      if (fallbackAttached || !mapRef.current) return;
      fallbackAttached = true;
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19
      }).addTo(map);
    });

    primaryTiles.addTo(map);

    const overlayGroup = L.layerGroup().addTo(map);
    overlayLayerRef.current = overlayGroup;
    mapRef.current = map;

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (onMapClickRef.current) {
        onMapClickRef.current(
          Number(e.latlng.lat.toFixed(5)),
          Number(e.latlng.lng.toFixed(5))
        );
      }
    });

    // Ensure crisp tile layout right after modal animation settles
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
      overlayLayerRef.current = null;
      lastFitKeyRef.current = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync routes, clickable polylines, city pins, and floating highway callouts
  useEffect(() => {
    const map = mapRef.current;
    const group = overlayLayerRef.current;
    if (!map || !group) return;

    group.clearLayers();

    // Draw inactive routes underneath, selected route on top
    const ordered = [
      ...routesWithPaths.filter((r) => r.route.routeId !== activeRouteId),
      ...routesWithPaths.filter((r) => r.route.routeId === activeRouteId)
    ];

    ordered.forEach(({ route, path }) => {
      if (path.length < 2) return;
      const isSelected = route.routeId === activeRouteId;
      const latLngs: L.LatLngExpression[] = path.map((pt) => [pt.lat, pt.lng]);

      const casing = L.polyline(latLngs, {
        color: isSelected ? '#1E3A8A' : '#64748B',
        weight: isSelected ? 8.5 : 7,
        opacity: isSelected ? 0.92 : 0.6,
        lineCap: 'round',
        lineJoin: 'round'
      });

      const stroke = L.polyline(latLngs, {
        color: isSelected ? '#2563EB' : '#CBD5E1',
        weight: isSelected ? 5 : 4,
        opacity: isSelected ? 1 : 0.95,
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

    // Pickup Marker (Green dot + clean city badge)
    const pickupIcon = L.divIcon({
      className: 'sic-leaflet-pin',
      html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-88%);pointer-events:none;">
        <div style="background:#047857;color:#ffffff;font-size:10px;font-weight:800;padding:2px 7px;border-radius:6px;border:1.5px solid #ffffff;box-shadow:0 2px 8px rgba(15,23,42,0.28);white-space:nowrap;max-width:120px;overflow:hidden;text-overflow:ellipsis;margin-bottom:3px;font-family:system-ui,-apple-system,sans-serif;">${escapeHtml(pickupLabel)}</div>
        <div style="width:14px;height:14px;border-radius:9999px;background:#059669;border:2.5px solid #ffffff;box-shadow:0 2px 6px rgba(5,150,105,0.55);"></div>
      </div>`,
      iconSize: [0, 0],
      iconAnchor: [0, 0]
    });
    L.marker([originCoords.lat, originCoords.lng], {
      icon: pickupIcon,
      zIndexOffset: 700,
      interactive: false
    }).addTo(group);

    // Destination Marker (Dark navy + amber pin)
    const dropIcon = L.divIcon({
      className: 'sic-leaflet-pin',
      html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-88%);pointer-events:none;">
        <div style="background:#0F172A;color:#FCD34D;font-size:10px;font-weight:800;padding:2px 7px;border-radius:6px;border:1.5px solid #ffffff;box-shadow:0 2px 8px rgba(15,23,42,0.32);white-space:nowrap;max-width:120px;overflow:hidden;text-overflow:ellipsis;margin-bottom:3px;font-family:system-ui,-apple-system,sans-serif;">${escapeHtml(dropLabel)}</div>
        <div style="width:14px;height:14px;border-radius:9999px;background:#D97706;border:2.5px solid #ffffff;box-shadow:0 2px 6px rgba(217,119,6,0.55);"></div>
      </div>`,
      iconSize: [0, 0],
      iconAnchor: [0, 0]
    });
    L.marker([destCoords.lat, destCoords.lng], {
      icon: dropIcon,
      zIndexOffset: 700,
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

    // Floating clickable route callouts directly on each highway
    routesWithPaths.forEach((item, idx) => {
      const pt = pickCalloutPoint(item.path, idx, routesWithPaths.length);
      if (!pt) return;
      const isSelected = item.route.routeId === activeRouteId;
      const bg = isSelected ? '#1D4ED8' : 'rgba(255,255,255,0.96)';
      const textCol = isSelected ? '#FFFFFF' : '#0F172A';
      const subCol = isSelected ? '#DBEAFE' : '#475569';
      const border = isSelected ? '2px solid #FFFFFF' : '1.5px solid #CBD5E1';
      const shadow = isSelected
        ? '0 4px 14px rgba(29,78,216,0.42)'
        : '0 2px 8px rgba(15,23,42,0.18)';

      const calloutIcon = L.divIcon({
        className: 'sic-leaflet-callout',
        html: `<div style="transform:translate(-50%,-50%);background:${bg};color:${textCol};border:${border};box-shadow:${shadow};padding:3px 8px;border-radius:8px;font-size:11px;font-weight:800;white-space:nowrap;cursor:pointer;font-family:system-ui,-apple-system,sans-serif;display:inline-flex;align-items:center;gap:4px;">
          <span>${escapeHtml(item.labelDuration)}</span>
          ${item.highwayShort ? `<span style="color:${subCol};font-weight:600;">· ${escapeHtml(item.highwayShort)}</span>` : ''}
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      });

      const marker = L.marker([pt.lat, pt.lng], {
        icon: calloutIcon,
        zIndexOffset: isSelected ? 850 : 600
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
        map.fitBounds(bounds, { padding: [42, 42], maxZoom: 13 });
        lastFitKeyRef.current = fitKey;
      } catch {}
    }
  }, [
    routesWithPaths,
    activeRouteId,
    originCoords,
    destCoords,
    pickupLabel,
    dropLabel,
    liveDriverCoords
  ]);

  return (
    <div
      ref={containerRef}
      className={`w-full ${heightClassName} bg-[#E8EEF5] relative z-0`}
      aria-label={`Interactive highway map from ${pickupLabel} to ${dropLabel}`}
    />
  );
};

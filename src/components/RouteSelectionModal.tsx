import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Clock,
  Loader2,
  Map as MapIcon,
  Route as RouteIcon,
  ShieldCheck,
  X
} from 'lucide-react';
import { TripType } from '../types';
import {
  Coordinates,
  decodeEncodedPolylineToLatLng,
  resolveLocalCoordsSync,
  RouteAlternative
} from '../utils/googleMapsService';
import {
  encodeLngLatPairsToPolyline,
  fetchTollGuruEstimate,
  TollGuruEstimateResult
} from '../utils/tollGuruService';
import { EnRouteAreaItem, LeafletMultiRouteMap, RouteWithPath } from './LeafletMultiRouteMap';

interface RouteSelectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  pickupCity: string;
  dropCity: string;
  tripType: TripType;
  pickupDate?: string;
  pickupTime?: string;
  returnDate?: string;
  returnTime?: string;
  pickupCoords?: Coordinates | null;
  dropCoords?: Coordinates | null;
  alternatives: RouteAlternative[];
  selectedRouteId: string;
  isLoadingRoutes?: boolean;
  /** Current fallback route values if Google returned a single matrix route */
  fallbackDistanceKm: number;
  fallbackDurationText: string;
  fallbackRouteSummary: string;
  fallbackEncodedPolyline?: string;
  fallbackGeometry?: Array<[number, number]>;
  fallbackEstimatedTollInr?: number;
  initialSelectedTollEstimate?: TollGuruEstimateResult | null;
  onConfirmRoute: (
    route: RouteAlternative,
    tollEstimate: TollGuruEstimateResult | null
  ) => void;
  onOpenFullMap?: () => void;
}

interface RouteTollLookupState {
  loading: boolean;
  estimate: TollGuruEstimateResult | null;
}

function formatDurationMinutes(totalMinutes: number): string {
  const safeMins = Math.max(1, Math.round(totalMinutes));
  const hrs = Math.floor(safeMins / 60);
  const mins = safeMins % 60;
  if (hrs <= 0) return `${mins} mins`;
  if (mins <= 0) return `${hrs} ${hrs === 1 ? 'hr' : 'hrs'}`;
  return `${hrs} ${hrs === 1 ? 'hr' : 'hrs'} ${mins} mins`;
}

function cleanCityLabel(raw: string): string {
  return (raw || '').split(',')[0].trim() || raw;
}

/**
 * Clean up Google / server route summary labels so there are never duplicate
 * "via Lowest Toll · via NH 44" prefixes or stray regional conjunctions.
 */
function formatCleanHighwayName(rawSummary: string | undefined, idx: number): string {
  let text = String(rawSummary || '').trim();
  // Normalize non-English conjunctions returned by browser locale (e.g. Assamese/Hindi/Bengali "and")
  text = text.replace(/\s+(?:আৰু|और|এবং|અને|आणि|மற்றும்|మరియు|ಮತ್ತು)\s+/gu, ' & ');
  // Strip redundant tag prefixes injected earlier in pipeline
  text = text.replace(
    /^(?:via\s+)?(?:lowest\s*toll|fastest|shortest|recommended|best\s*route|expressway)\s*[·•:\-|]+\s*/i,
    ''
  );
  text = text.replace(/^via\s+/i, '').trim();
  return text || `Highway Route ${idx + 1}`;
}

/**
 * Resolve a clean { lat, lng } polyline array for any RouteAlternative.
 */
function getRouteLatLngPath(
  route: RouteAlternative,
  fallbackOrigin: Coordinates,
  fallbackDest: Coordinates
): Coordinates[] {
  if (Array.isArray(route.geometry) && route.geometry.length >= 2) {
    const mapped = route.geometry
      .filter((pt) => Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
      .map(([lng, lat]) => ({ lat, lng }));
    if (mapped.length >= 2) return mapped;
  }

  if (route.encodedPolyline) {
    const decoded = decodeEncodedPolylineToLatLng(route.encodedPolyline);
    if (decoded.length >= 2) return decoded;
  }

  return [fallbackOrigin, fallbackDest];
}

/**
 * Interactive real-tile road map inside "Choose Your Route" showing Indian highways,
 * cities, rivers, clickable alternative polylines, and floating time/highway callouts.
 */
const InteractiveChooseRouteMap: React.FC<{
  routes: RouteAlternative[];
  activeRouteId: string;
  onSelectRoute: (routeId: string) => void;
  pickupLabel: string;
  dropLabel: string;
  pickupCoords?: Coordinates | null;
  dropCoords?: Coordinates | null;
  isRoundTrip: boolean;
  onOpenFullMap?: () => void;
}> = ({
  routes,
  activeRouteId,
  onSelectRoute,
  pickupLabel,
  dropLabel,
  pickupCoords,
  dropCoords,
  isRoundTrip,
  onOpenFullMap
}) => {
  const resolvedOrigin = useMemo<Coordinates>(() => {
    if (pickupCoords && Number.isFinite(pickupCoords.lat) && Number.isFinite(pickupCoords.lng)) {
      return pickupCoords;
    }
    const firstGeom = routes.find((r) => Array.isArray(r.geometry) && r.geometry.length >= 2)?.geometry;
    if (firstGeom) {
      return { lat: firstGeom[0][1], lng: firstGeom[0][0] };
    }
    const firstDecoded = routes
      .map((r) => (r.encodedPolyline ? decodeEncodedPolylineToLatLng(r.encodedPolyline) : []))
      .find((arr) => arr.length >= 2);
    if (firstDecoded) {
      return firstDecoded[0];
    }
    return resolveLocalCoordsSync(pickupLabel) || { lat: 28.6139, lng: 77.209 };
  }, [pickupCoords, routes, pickupLabel]);

  const resolvedDest = useMemo<Coordinates>(() => {
    if (dropCoords && Number.isFinite(dropCoords.lat) && Number.isFinite(dropCoords.lng)) {
      return dropCoords;
    }
    const firstGeom = routes.find((r) => Array.isArray(r.geometry) && r.geometry.length >= 2)?.geometry;
    if (firstGeom) {
      const last = firstGeom[firstGeom.length - 1];
      return { lat: last[1], lng: last[0] };
    }
    const firstDecoded = routes
      .map((r) => (r.encodedPolyline ? decodeEncodedPolylineToLatLng(r.encodedPolyline) : []))
      .find((arr) => arr.length >= 2);
    if (firstDecoded) {
      return firstDecoded[firstDecoded.length - 1];
    }
    return resolveLocalCoordsSync(dropLabel) || { lat: 27.1767, lng: 78.0081 };
  }, [dropCoords, routes, dropLabel]);

  const routesWithPaths = useMemo<RouteWithPath[]>(
    () =>
      routes.map((route, idx) => ({
        route,
        path: getRouteLatLngPath(route, resolvedOrigin, resolvedDest),
        labelDuration: isRoundTrip
          ? formatDurationMinutes(route.durationMinutes * 2)
          : route.durationText || formatDurationMinutes(route.durationMinutes),
        highwayShort: formatCleanHighwayName(route.summary, idx)
          .split('&')[0]
          .trim()
          .slice(0, 18)
      })),
    [routes, resolvedOrigin, resolvedDest, isRoundTrip]
  );

  const [enRouteAreas, setEnRouteAreas] = useState<EnRouteAreaItem[]>([]);

  return (
    <div className="relative border-b border-slate-200/90 bg-slate-100 shrink-0">
      <div className="relative w-full overflow-hidden">
        <LeafletMultiRouteMap
          routesWithPaths={routesWithPaths}
          activeRouteId={activeRouteId}
          originCoords={resolvedOrigin}
          destCoords={resolvedDest}
          pickupLabel={pickupLabel}
          dropLabel={dropLabel}
          onSelectRoute={onSelectRoute}
          onEnRouteAreasChange={setEnRouteAreas}
          heightClassName="h-[260px] sm:h-[305px]"
        />
      </div>

      {/* Live En-Route Corridor Towns & Nearby Areas Strip + Full Map Trigger */}
      <div className="px-4 py-2 bg-white border-t border-slate-200/80 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto no-scrollbar text-slate-700 font-semibold whitespace-nowrap">
          <span className="inline-block w-2 h-2 rounded-full bg-emerald-600 shrink-0" />
          <span className="text-slate-900 font-bold">{pickupLabel}</span>
          {enRouteAreas.length > 0 &&
            enRouteAreas.map((area) => (
              <React.Fragment key={area.name}>
                <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                <span className="text-blue-800 font-semibold">{area.name}</span>
              </React.Fragment>
            ))}
          <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
          <span className="inline-block w-2 h-2 rounded-full bg-amber-500 shrink-0" />
          <span className="text-slate-900 font-bold">{dropLabel}</span>
        </div>

        {onOpenFullMap && (
          <button
            type="button"
            onClick={onOpenFullMap}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-700 hover:text-slate-950 hover:bg-slate-100 transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <MapIcon className="w-3.5 h-3.5 text-blue-700" />
            <span>Full Map</span>
          </button>
        )}
      </div>
    </div>
  );
};

export const RouteSelectionModal: React.FC<RouteSelectionModalProps> = ({
  isOpen,
  onClose,
  pickupCity,
  dropCity,
  tripType,
  pickupDate,
  pickupTime,
  returnDate,
  returnTime,
  pickupCoords,
  dropCoords,
  alternatives,
  selectedRouteId,
  isLoadingRoutes = false,
  fallbackDistanceKm,
  fallbackDurationText,
  fallbackRouteSummary,
  fallbackEncodedPolyline,
  fallbackGeometry,
  fallbackEstimatedTollInr = 0,
  initialSelectedTollEstimate = null,
  onConfirmRoute,
  onOpenFullMap
}) => {
  const isRoundTrip = tripType === 'roundtrip' || tripType === 'multiday';
  const pickupLabel = cleanCityLabel(pickupCity);
  const dropLabel = cleanCityLabel(dropCity);

  // Build normalized list of selectable routes (always at least 1 route if distance > 0)
  const routeList = useMemo<RouteAlternative[]>(() => {
    if (Array.isArray(alternatives) && alternatives.length > 0) {
      return alternatives;
    }
    if (fallbackDistanceKm > 0) {
      return [
        {
          routeId: selectedRouteId || 'route_primary',
          provider: 'google_maps',
          isAlternative: false,
          summary: fallbackRouteSummary || `${pickupLabel} → ${dropLabel}`,
          distanceKm: fallbackDistanceKm,
          durationMinutes: Math.max(30, Math.round((fallbackDistanceKm / 55) * 60)),
          durationText: fallbackDurationText || `${Math.max(1, Math.round(fallbackDistanceKm / 55))} hrs`,
          estimatedTollInr: fallbackEstimatedTollInr,
          encodedPolyline: fallbackEncodedPolyline || encodeLngLatPairsToPolyline(fallbackGeometry),
          geometry: fallbackGeometry || []
        }
      ];
    }
    return [];
  }, [
    alternatives,
    fallbackDistanceKm,
    fallbackDurationText,
    fallbackRouteSummary,
    fallbackEncodedPolyline,
    fallbackGeometry,
    fallbackEstimatedTollInr,
    pickupLabel,
    dropLabel,
    selectedRouteId
  ]);

  const [activeId, setActiveId] = useState<string>(
    selectedRouteId || routeList[0]?.routeId || 'route_primary'
  );
  const [tollMap, setTollMap] = useState<Record<string, RouteTollLookupState>>({});
  const activeRouteIdsKey = routeList
    .map((r) => `${r.routeId}:${r.distanceKm}:${(r.encodedPolyline || '').slice(0, 18)}`)
    .join('|');
  const prevKeyRef = useRef<string>('');

  // Sync active route selection whenever modal opens or route list updates
  useEffect(() => {
    if (!isOpen) return;
    const validSelected = routeList.find((r) => r.routeId === selectedRouteId);
    if (validSelected) {
      setActiveId(validSelected.routeId);
    } else if (routeList[0]) {
      setActiveId(routeList[0].routeId);
    }
  }, [isOpen, selectedRouteId, routeList]);

  // Close on Escape key for clean keyboard accessibility
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  // Fetch exact live TollGuru FASTag tolls for EVERY route alternative in parallel
  useEffect(() => {
    if (!isOpen || routeList.length === 0) return;

    const controller = new AbortController();
    let isCancelled = false;

    const seedState: Record<string, RouteTollLookupState> = {};
    routeList.forEach((route) => {
      const canReuseInitial =
        route.routeId === selectedRouteId &&
        initialSelectedTollEstimate &&
        initialSelectedTollEstimate.success &&
        initialSelectedTollEstimate.source === 'safarindiacabs_db';

      seedState[route.routeId] = canReuseInitial
        ? { loading: false, estimate: initialSelectedTollEstimate }
        : { loading: true, estimate: null };
    });

    if (prevKeyRef.current !== activeRouteIdsKey) {
      prevKeyRef.current = activeRouteIdsKey;
      setTollMap(seedState);
    } else {
      setTollMap((prev) => {
        const merged: Record<string, RouteTollLookupState> = { ...seedState };
        for (const route of routeList) {
          if (prev[route.routeId]?.estimate) {
            merged[route.routeId] = prev[route.routeId];
          }
        }
        return merged;
      });
    }

    routeList.forEach((route) => {
      if (seedState[route.routeId]?.estimate && !seedState[route.routeId]?.loading) {
        return;
      }

      const routePolyline =
        route.encodedPolyline || encodeLngLatPairsToPolyline(route.geometry);
      const startCoords: Coordinates | null =
        pickupCoords ||
        (Array.isArray(route.geometry) && route.geometry.length >= 2
          ? { lat: route.geometry[0][1], lng: route.geometry[0][0] }
          : null);
      const endCoords: Coordinates | null =
        dropCoords ||
        (Array.isArray(route.geometry) && route.geometry.length >= 2
          ? {
              lat: route.geometry[route.geometry.length - 1][1],
              lng: route.geometry[route.geometry.length - 1][0]
            }
          : null);

      fetchTollGuruEstimate({
        tripType,
        vehicleType: '2AxlesAuto',
        includeCommercialLcv: true,
        polyline: routePolyline,
        routeGeometry: route.geometry,
        routeProvider: route.provider,
        googleEstimatedTollInr: Math.max(0, Math.round(Number(route.estimatedTollInr || 0))),
        pickupLat: startCoords?.lat,
        pickupLng: startCoords?.lng,
        dropLat: endCoords?.lat,
        dropLng: endCoords?.lng,
        pickupAddress: pickupCity,
        dropAddress: dropCity,
        pickupCoords: startCoords,
        dropCoords: endCoords,
        pickupDate,
        pickupTime,
        returnDate: isRoundTrip ? returnDate : undefined,
        returnTime: isRoundTrip ? returnTime : undefined,
        signal: controller.signal
      })
        .then((res) => {
          if (isCancelled) return;
          setTollMap((prev) => ({
            ...prev,
            [route.routeId]: { loading: false, estimate: res }
          }));
        })
        .catch(() => {
          if (isCancelled) return;
          setTollMap((prev) => ({
            ...prev,
            [route.routeId]: { loading: false, estimate: null }
          }));
        });
    });

    return () => {
      isCancelled = true;
      controller.abort();
    };
  }, [
    isOpen,
    activeRouteIdsKey,
    tripType,
    pickupCity,
    dropCity,
    pickupCoords,
    dropCoords,
    pickupDate,
    pickupTime,
    returnDate,
    returnTime,
    isRoundTrip,
    selectedRouteId,
    initialSelectedTollEstimate,
    routeList
  ]);

  // Identify fastest, shortest, and lowest-toll route IDs for clean comparison labels
  const routeInsights = useMemo(() => {
    if (routeList.length === 0) {
      return { fastestId: '', shortestId: '', lowestTollId: '' };
    }

    let fastest = routeList[0];
    let shortest = routeList[0];
    for (const r of routeList) {
      if (r.durationMinutes < fastest.durationMinutes) fastest = r;
      if (r.distanceKm < shortest.distanceKm) shortest = r;
    }

    // Only highlight lowest toll when at least 2 routes have resolved tolls with a real difference
    const resolvedTolls = routeList
      .map((r) => {
        const entry = tollMap[r.routeId];
        if (!entry || entry.loading || !entry.estimate) return null;
        if (entry.estimate.source === 'unavailable') return null;
        return { id: r.routeId, cost: Math.max(0, Math.round(entry.estimate.tagCost || 0)) };
      })
      .filter((x): x is { id: string; cost: number } => Boolean(x));

    let lowestTollId = '';
    if (resolvedTolls.length >= 2) {
      const sorted = [...resolvedTolls].sort((a, b) => a.cost - b.cost);
      if (sorted[0].cost < sorted[sorted.length - 1].cost) {
        lowestTollId = sorted[0].id;
      }
    }

    return {
      fastestId: fastest.routeId,
      shortestId: shortest.routeId,
      lowestTollId
    };
  }, [routeList, tollMap]);

  if (!isOpen) return null;

  const activeRoute = routeList.find((r) => r.routeId === activeId) || routeList[0] || null;
  const activeTollEntry = activeRoute ? tollMap[activeRoute.routeId] : undefined;
  const activeDisplayKm = activeRoute
    ? isRoundTrip
      ? Math.round(activeRoute.distanceKm * 2)
      : Math.round(activeRoute.distanceKm)
    : 0;

  const resolveDisplayToll = (route: RouteAlternative): {
    loading: boolean;
    amount: number | null;
    plazaCount: number;
    unverifiedCount: number;
    verificationStatus: 'VERIFIED' | 'PARTIALLY_VERIFIED' | 'UNVERIFIED';
  } => {
    const entry = tollMap[route.routeId];
    if (entry?.loading) {
      return {
        loading: true,
        amount: null,
        plazaCount: 0,
        unverifiedCount: 0,
        verificationStatus: 'UNVERIFIED'
      };
    }
    if (entry?.estimate && entry.estimate.source === 'safarindiacabs_db') {
      return {
        loading: false,
        amount: Math.max(0, Math.round(Number(entry.estimate.tagCost || 0))),
        plazaCount: entry.estimate.plazaCount || 0,
        unverifiedCount: entry.estimate.unverifiedPlazaCount || 0,
        verificationStatus: entry.estimate.verificationStatus
      };
    }
    return {
      loading: false,
      amount: null,
      plazaCount: 0,
      unverifiedCount: 0,
      verificationStatus: 'UNVERIFIED'
    };
  };

  const activeTollSummary = activeRoute ? resolveDisplayToll(activeRoute) : null;
  const activeRouteIndex = activeRoute
    ? Math.max(0, routeList.findIndex((r) => r.routeId === activeRoute.routeId))
    : 0;

  const handleConfirm = () => {
    if (!activeRoute) {
      onClose();
      return;
    }
    const chosenTollEstimate =
      activeTollEntry && !activeTollEntry.loading ? activeTollEntry.estimate : null;
    onConfirmRoute(activeRoute, chosenTollEstimate);
  };

  return (
    <div
      className="fixed inset-0 z-[1000005] bg-slate-950/65 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="choose-route-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white w-full sm:max-w-2xl max-h-[94dvh] rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200/90 flex flex-col overflow-hidden">
        {/* Top Mobile Sheet Grab Handle */}
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 bg-[#22314B]">
          <div className="w-10 h-1 rounded-full bg-white/25" />
        </div>

        {/* Soft Slate-Navy Enterprise Header */}
        <div className="bg-gradient-to-br from-[#22314B] via-[#2A3C5A] to-[#33486B] text-white px-5 py-3.5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center shrink-0 shadow-xs">
              <RouteIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="choose-route-modal-title"
                className="text-base sm:text-lg font-extrabold text-white tracking-tight truncate"
              >
                Choose Your Route
              </h2>
              <p className="text-xs text-slate-200/90 truncate mt-0.5">
                {pickupLabel} → {dropLabel} ·{' '}
                {isRoundTrip
                  ? 'Round Trip'
                  : tripType === 'airport'
                  ? 'Airport Transfer'
                  : 'One-Way'}{' '}
                {routeList.length > 1 ? `· ${routeList.length} Routes Found` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close route selector"
            className="min-h-[44px] min-w-[44px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Live Interactive Google Map with Real Roads, City Labels & Clickable Highway Polylines */}
        {routeList.length > 0 && (
          <InteractiveChooseRouteMap
            routes={routeList}
            activeRouteId={activeId}
            onSelectRoute={setActiveId}
            pickupLabel={pickupLabel}
            dropLabel={dropLabel}
            pickupCoords={pickupCoords}
            dropCoords={dropCoords}
            isRoundTrip={isRoundTrip}
            onOpenFullMap={onOpenFullMap}
          />
        )}

        {/* Scrollable Route Options List */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-3.5 space-y-2.5 bg-[#FAF8F4]">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-600 px-0.5">
            <span className="font-semibold text-slate-800">
              {routeList.length > 1
                ? 'Select a highway corridor — distance, fare & FASTag toll update automatically'
                : 'Verified highway route with live distance & FASTag toll calculation'}
            </span>
          </div>

          {isLoadingRoutes && routeList.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col items-center justify-center gap-2.5 text-center">
              <Loader2 className="w-6 h-6 text-amber-500 animate-spin" />
              <div className="text-sm font-bold text-slate-900">Finding best highway routes...</div>
              <p className="text-xs text-slate-500">
                Checking live road distance, travel duration and FASTag toll plazas
              </p>
            </div>
          ) : (
            <div className="space-y-2.5" role="radiogroup" aria-label="Available highway routes">
              {routeList.map((route, idx) => {
                const isSelected = route.routeId === activeId;
                const displayKm = isRoundTrip
                  ? Math.round(route.distanceKm * 2)
                  : Math.round(route.distanceKm);
                const displayDuration = isRoundTrip
                  ? formatDurationMinutes(route.durationMinutes * 2)
                  : route.durationText || formatDurationMinutes(route.durationMinutes);
                const tollInfo = resolveDisplayToll(route);

                // Quiet unboxed semantic descriptors (no pill sandwiches)
                const labels: string[] = [];
                if (idx === 0) labels.push('Recommended');
                if (route.routeId === routeInsights.fastestId && routeList.length > 1) {
                  labels.push('Fastest');
                }
                if (
                  route.routeId === routeInsights.shortestId &&
                  route.routeId !== routeInsights.fastestId &&
                  routeList.length > 1
                ) {
                  labels.push('Shortest');
                }
                if (route.routeId === routeInsights.lowestTollId && routeList.length > 1) {
                  labels.push('Lowest Toll');
                }

                // Helpful delta compared to primary route
                const primary = routeList[0];
                const kmDelta = primary
                  ? Math.round(
                      (isRoundTrip ? route.distanceKm * 2 : route.distanceKm) -
                        (isRoundTrip ? primary.distanceKm * 2 : primary.distanceKm)
                    )
                  : 0;
                const minDelta = primary
                  ? Math.round(
                      (isRoundTrip ? route.durationMinutes * 2 : route.durationMinutes) -
                        (isRoundTrip ? primary.durationMinutes * 2 : primary.durationMinutes)
                    )
                  : 0;

                const cleanHighway = formatCleanHighwayName(route.summary, idx);

                return (
                  <button
                    key={route.routeId}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => setActiveId(route.routeId)}
                    className={`w-full text-left rounded-2xl p-3.5 sm:p-4 transition-all cursor-pointer border ${
                      isSelected
                        ? 'bg-white border-amber-500 ring-2 ring-amber-400/35 shadow-sm'
                        : 'bg-white/90 hover:bg-white border-slate-200/90 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      {/* Left: Radio + Route Name & Clean Metadata */}
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div
                          className={`mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                            isSelected
                              ? 'border-amber-500 bg-amber-400 text-slate-950'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span className="text-sm sm:text-[15px] font-extrabold text-slate-950 leading-snug">
                              via {cleanHighway}
                            </span>
                            {labels.length > 0 && (
                              <span className="text-[11px] font-bold text-emerald-700">
                                {labels.join(' · ')}
                              </span>
                            )}
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                            <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                              <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span className="tabular-nums">{displayDuration}</span>
                            </span>

                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>

                            {tollInfo.loading ? (
                              <span className="inline-flex items-center gap-1.5 text-slate-500">
                                <Loader2 className="w-3 h-3 animate-spin text-amber-600 shrink-0" />
                                <span>Scanning 1,674 toll plazas...</span>
                              </span>
                            ) : tollInfo.verificationStatus === 'UNVERIFIED' || tollInfo.amount === null ? (
                              <span className="font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded text-[11px]">
                                Toll UNVERIFIED
                              </span>
                            ) : (
                              <span className="font-semibold text-slate-800 tabular-nums">
                                {tollInfo.amount === 0
                                  ? '₹0 Verified Toll'
                                  : `₹${tollInfo.amount.toLocaleString('en-IN')} Toll Included`}
                                {tollInfo.plazaCount > 0
                                  ? ` · ${tollInfo.plazaCount} ${
                                      tollInfo.plazaCount === 1 ? 'Plaza' : 'Plazas'
                                    }`
                                  : ''}
                                {tollInfo.unverifiedCount > 0
                                  ? ` (${tollInfo.unverifiedCount} UNVERIFIED)`
                                  : ''}
                              </span>
                            )}
                          </div>

                          {idx > 0 && (kmDelta !== 0 || Math.abs(minDelta) >= 5) && (
                            <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                              {kmDelta !== 0 && (
                                <span>
                                  {kmDelta > 0 ? `+${kmDelta} KM longer` : `${Math.abs(kmDelta)} KM shorter`}
                                </span>
                              )}
                              {kmDelta !== 0 && Math.abs(minDelta) >= 5 && (
                                <span aria-hidden="true"> · </span>
                              )}
                              {Math.abs(minDelta) >= 5 && (
                                <span>
                                  {minDelta > 0
                                    ? `+${minDelta} mins slower`
                                    : `${Math.abs(minDelta)} mins faster`}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Right: Crisp Distance Readout */}
                      <div className="text-right shrink-0 pl-2">
                        <div className="text-base sm:text-lg font-black font-mono text-slate-950 tabular-nums leading-none">
                          {displayKm} <span className="text-xs font-bold text-slate-500">KM</span>
                        </div>
                        <div className="text-[10px] font-semibold text-slate-500 mt-1">
                          {isRoundTrip ? 'Round Trip' : 'Road Dist.'}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Subtle reassurance footer note */}
          <div className="flex items-center gap-2 text-[11px] text-slate-500 px-1 pt-0.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>
              All-inclusive cab fares, route distance &amp; verified toll plazas automatically sync with your chosen route.
            </span>
          </div>
        </div>

        {/* Sticky Ergonomic Bottom CTA Bar */}
        <div className="bg-white border-t border-slate-200 px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
          {activeRoute && (
            <div className="min-w-0 text-xs">
              <div className="font-bold text-slate-900 truncate">
                via {formatCleanHighwayName(activeRoute.summary, activeRouteIndex)}
              </div>
              <div className="text-slate-600 tabular-nums mt-0.5 flex flex-wrap items-center gap-x-1.5">
                <span className="font-mono font-bold text-slate-900">{activeDisplayKm} KM</span>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span>
                  {isRoundTrip
                    ? formatDurationMinutes(activeRoute.durationMinutes * 2)
                    : activeRoute.durationText}
                </span>
                {activeTollSummary && !activeTollSummary.loading && activeTollSummary.amount !== null && (
                  <>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                    <span className="font-semibold text-emerald-700">
                      {activeTollSummary.amount === 0
                        ? '₹0 Toll'
                        : `₹${activeTollSummary.amount.toLocaleString('en-IN')} FASTag`}
                    </span>
                  </>
                )}
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={!activeRoute && isLoadingRoutes}
            onClick={handleConfirm}
            className="min-h-[48px] w-full sm:w-auto px-6 py-3 rounded-2xl bg-amber-400 hover:bg-amber-500 disabled:bg-amber-300 text-slate-950 font-black text-sm shadow-md transition active:scale-[0.98] cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            <span>Confirm Route &amp; View Cabs</span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>
        </div>
      </div>
    </div>
  );
};

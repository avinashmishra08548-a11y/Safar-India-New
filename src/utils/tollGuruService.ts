import { CabCategoryId, TripType } from '../types';
import { Coordinates } from './googleMapsService';

export type TollGuruVehicleType = '2AxlesAuto' | '2AxlesLCV';

export interface TollGuruPlazaItem {
  name: string;
  tagCost: number;
  cashCost: number;
}

export interface TollGuruEstimateResult {
  success: boolean;
  source: 'tollguru' | 'google_routes' | 'local_default' | 'unavailable';
  endpointUsed?:
    | 'polyline'
    | 'origin_destination'
    | 'origin_destination_coords'
    | 'origin_destination_address'
    | 'google_routes_v2';
  tripType: TripType;
  vehicleType: TollGuruVehicleType;
  tagCost: number;
  cashCost: number;
  outboundTagCost?: number;
  returnTagCost?: number;
  lcvTagCost: number;
  lcvCashCost: number;
  currency: string;
  plazaCount: number;
  tolls: TollGuruPlazaItem[];
  label?: string;
  note: string;
  limitReached?: boolean;
  returnDiscountApplied?: boolean;
  cached?: boolean;
}

export interface TollGuruEstimateParams {
  tripType: TripType;
  cabId?: CabCategoryId | string;
  vehicleType?: TollGuruVehicleType;
  includeCommercialLcv?: boolean;
  polyline?: string;
  returnPolyline?: string;
  pickupAddress?: string;
  dropAddress?: string;
  pickupLat?: number;
  pickupLng?: number;
  dropLat?: number;
  dropLng?: number;
  pickupCoords?: Coordinates | null;
  dropCoords?: Coordinates | null;
  pickupDate?: string;
  pickupTime?: string;
  returnDate?: string;
  returnTime?: string;
  googleEstimatedTollInr?: number;
  signal?: AbortSignal;
}

const CLIENT_TOLL_CACHE = new Map<string, { data: TollGuruEstimateResult; expiresAt: number }>();
const CLIENT_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const LOCAL_STORAGE_CACHE_KEY = 'sic_tollguru_cache_v4';
const MAX_STORED_ENTRIES = 40;

function readPersistentCache(cacheKey: string): TollGuruEstimateResult | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(LOCAL_STORAGE_CACHE_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw);
    if (!store || typeof store !== 'object') return null;
    const entry = store[cacheKey];
    if (!entry || !entry.data || typeof entry.expiresAt !== 'number') return null;
    if (Date.now() > entry.expiresAt) return null;
    return entry.data as TollGuruEstimateResult;
  } catch {
    return null;
  }
}

function writePersistentCache(cacheKey: string, data: TollGuruEstimateResult): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const raw = window.localStorage.getItem(LOCAL_STORAGE_CACHE_KEY);
    const store: Record<string, { data: TollGuruEstimateResult; expiresAt: number }> =
      raw && raw.startsWith('{') ? JSON.parse(raw) : {};
    const now = Date.now();
    // Prune expired entries
    for (const key of Object.keys(store)) {
      if (!store[key] || store[key].expiresAt <= now) {
        delete store[key];
      }
    }
    const keys = Object.keys(store);
    if (keys.length >= MAX_STORED_ENTRIES) {
      delete store[keys[0]];
    }
    store[cacheKey] = { data, expiresAt: now + CLIENT_CACHE_TTL_MS };
    window.localStorage.setItem(LOCAL_STORAGE_CACHE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

/**
 * Map SafarIndiaCabs vehicle categories to TollGuru India vehicle types:
 * - Hatchback, Sedan, Exec Sedan, SUV, Innova -> 2AxlesAuto
 * - Tempo Traveller / Minibus -> 2AxlesLCV
 */
export function mapCabIdToTollGuruVehicleType(cabId?: string): TollGuruVehicleType {
  const normalized = String(cabId || '').trim().toLowerCase();
  if (
    normalized.includes('tempo') ||
    normalized.includes('minibus') ||
    normalized.includes('traveller') ||
    normalized.includes('lcv')
  ) {
    return '2AxlesLCV';
  }
  return '2AxlesAuto';
}

/**
 * Resolve exact FASTag and Cash toll for a specific cab category from a TollGuru route response.
 */
export function getVehicleTollFromEstimate(
  estimate: TollGuruEstimateResult | null | undefined,
  cabId: CabCategoryId | string
): { tagCost: number; cashCost: number; vehicleType: TollGuruVehicleType } {
  const vehicleType = mapCabIdToTollGuruVehicleType(cabId);
  if (!estimate) {
    return { tagCost: 0, cashCost: 0, vehicleType };
  }
  if (vehicleType === '2AxlesLCV') {
    return {
      tagCost: Math.max(0, Math.round(Number(estimate.lcvTagCost ?? estimate.tagCost ?? 0))),
      cashCost: Math.max(0, Math.round(Number(estimate.lcvCashCost ?? estimate.cashCost ?? 0))),
      vehicleType
    };
  }
  return {
    tagCost: Math.max(0, Math.round(Number(estimate.tagCost ?? 0))),
    cashCost: Math.max(0, Math.round(Number(estimate.cashCost ?? 0))),
    vehicleType
  };
}

/**
 * Encode [lng, lat] pairs into Google Maps Encoded Polyline format so routes computed via
 * JS SDK or geometry fallback can still be sent cleanly to TollGuru's polyline endpoint.
 */
export function encodeLngLatPairsToPolyline(coords?: Array<[number, number]>): string {
  if (!Array.isArray(coords) || coords.length < 2) return '';

  const encodeSigned = (value: number): string => {
    let sgnNum = value << 1;
    if (value < 0) sgnNum = ~sgnNum;
    let encoded = '';
    while (sgnNum >= 0x20) {
      encoded += String.fromCharCode((0x20 | (sgnNum & 0x1f)) + 63);
      sgnNum >>= 5;
    }
    encoded += String.fromCharCode(sgnNum + 63);
    return encoded;
  };

  let lastLat = 0;
  let lastLng = 0;
  let result = '';

  // Sample to keep encoded polyline compact if geometry is very dense
  const step = Math.max(1, Math.floor(coords.length / 220));
  for (let i = 0; i < coords.length; i++) {
    if (i !== 0 && i !== coords.length - 1 && i % step !== 0) continue;
    const [lngRaw, latRaw] = coords[i];
    if (!Number.isFinite(latRaw) || !Number.isFinite(lngRaw)) continue;
    const lat = Math.round(latRaw * 1e5);
    const lng = Math.round(lngRaw * 1e5);
    result += encodeSigned(lat - lastLat);
    result += encodeSigned(lng - lastLng);
    lastLat = lat;
    lastLng = lng;
  }

  return result;
}

/**
 * Fetch accurate FASTag & Cash highway toll charges via secure backend `/api/calculate-toll`
 * (powered by TollGuru v2 API on server — API key never touches the browser).
 */
export async function fetchTollGuruEstimate(
  params: TollGuruEstimateParams
): Promise<TollGuruEstimateResult> {
  const {
    tripType,
    cabId = 'sedan',
    vehicleType: explicitVehicleType,
    includeCommercialLcv = true,
    polyline = '',
    returnPolyline = '',
    pickupAddress = '',
    dropAddress = '',
    pickupLat,
    pickupLng,
    dropLat,
    dropLng,
    pickupCoords,
    dropCoords,
    pickupDate,
    pickupTime,
    returnDate,
    returnTime,
    googleEstimatedTollInr,
    signal
  } = params;

  const vehicleType = explicitVehicleType || mapCabIdToTollGuruVehicleType(cabId);

  const resolvedPickupLat =
    typeof pickupLat === 'number' && Number.isFinite(pickupLat)
      ? pickupLat
      : typeof pickupCoords?.lat === 'number' && Number.isFinite(pickupCoords.lat)
      ? pickupCoords.lat
      : undefined;
  const resolvedPickupLng =
    typeof pickupLng === 'number' && Number.isFinite(pickupLng)
      ? pickupLng
      : typeof pickupCoords?.lng === 'number' && Number.isFinite(pickupCoords.lng)
      ? pickupCoords.lng
      : undefined;
  const resolvedDropLat =
    typeof dropLat === 'number' && Number.isFinite(dropLat)
      ? dropLat
      : typeof dropCoords?.lat === 'number' && Number.isFinite(dropCoords.lat)
      ? dropCoords.lat
      : undefined;
  const resolvedDropLng =
    typeof dropLng === 'number' && Number.isFinite(dropLng)
      ? dropLng
      : typeof dropCoords?.lng === 'number' && Number.isFinite(dropCoords.lng)
      ? dropCoords.lng
      : undefined;

  const hasPickupCoords = resolvedPickupLat !== undefined && resolvedPickupLng !== undefined;
  const hasDropCoords = resolvedDropLat !== undefined && resolvedDropLng !== undefined;

  // Local rental always defaults to ₹0 with "Payable as per actuals"
  if (tripType === 'local') {
    return {
      success: true,
      source: 'local_default',
      tripType: 'local',
      vehicleType,
      tagCost: 0,
      cashCost: 0,
      lcvTagCost: 0,
      lcvCashCost: 0,
      currency: 'INR',
      plazaCount: 0,
      tolls: [],
      label: 'Payable as per actuals',
      note: ''
    };
  }

  const cleanPolyline = (polyline || '').trim();
  const cleanReturnPolyline = (returnPolyline || '').trim();
  const cleanPickup = (pickupAddress || '').trim();
  const cleanDrop = (dropAddress || '').trim();

  if (!cleanPolyline && !(cleanPickup && cleanDrop) && !(hasPickupCoords && hasDropCoords)) {
    return {
      success: false,
      source: 'unavailable',
      tripType,
      vehicleType,
      tagCost: 0,
      cashCost: 0,
      lcvTagCost: 0,
      lcvCashCost: 0,
      currency: 'INR',
      plazaCount: 0,
      tolls: [],
      note: 'Select pickup and drop locations to calculate live FASTag tolls.'
    };
  }

  const safeGoogleToll =
    typeof googleEstimatedTollInr === 'number' &&
    Number.isFinite(googleEstimatedTollInr) &&
    googleEstimatedTollInr > 0
      ? Math.round(googleEstimatedTollInr)
      : 0;

  const polyFingerprint = cleanPolyline
    ? `${cleanPolyline.length}:${cleanPolyline.slice(0, 12)}:${cleanPolyline.slice(Math.floor(cleanPolyline.length / 2), Math.floor(cleanPolyline.length / 2) + 12)}:${cleanPolyline.slice(-12)}`
    : '';

  const cacheKey = JSON.stringify({
    v: 4,
    tripType,
    vehicleType,
    polyFingerprint,
    gToll: safeGoogleToll,
    route:
      hasPickupCoords && hasDropCoords
        ? `${resolvedPickupLat!.toFixed(2)},${resolvedPickupLng!.toFixed(2)}->${resolvedDropLat!.toFixed(2)},${resolvedDropLng!.toFixed(2)}`
        : `${cleanPickup.toLowerCase().slice(0, 60)}->${cleanDrop.toLowerCase().slice(0, 60)}`,
    pickupDate: tripType === 'roundtrip' ? pickupDate || '' : '',
    returnDate: tripType === 'roundtrip' ? returnDate || '' : ''
  });

  const cached = CLIENT_TOLL_CACHE.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.data;
  }

  const persisted = readPersistentCache(cacheKey);
  if (persisted) {
    CLIENT_TOLL_CACHE.set(cacheKey, {
      data: persisted,
      expiresAt: Date.now() + CLIENT_CACHE_TTL_MS
    });
    return { ...persisted, cached: true };
  }

  try {
    const response = await fetch('/api/calculate-toll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        tripType,
        cabId,
        vehicleType,
        includeCommercialLcv,
        googleEstimatedTollInr: safeGoogleToll || undefined,
        polyline: cleanPolyline || undefined,
        returnPolyline: cleanReturnPolyline || undefined,
        pickupLat: resolvedPickupLat,
        pickupLng: resolvedPickupLng,
        dropLat: resolvedDropLat,
        dropLng: resolvedDropLng,
        pickupCoords: hasPickupCoords
          ? { lat: resolvedPickupLat!, lng: resolvedPickupLng! }
          : undefined,
        dropCoords: hasDropCoords
          ? { lat: resolvedDropLat!, lng: resolvedDropLng! }
          : undefined,
        pickupAddress: cleanPickup || undefined,
        dropAddress: cleanDrop || undefined,
        pickupDate,
        pickupTime,
        returnDate,
        returnTime
      })
    });

    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      return {
        success: false,
        source: 'unavailable',
        tripType,
        vehicleType,
        tagCost: 0,
        cashCost: 0,
        lcvTagCost: 0,
        lcvCashCost: 0,
        currency: 'INR',
        plazaCount: 0,
        tolls: [],
        note: 'Using verified NHAI FASTag toll estimate.'
      };
    }

    const normalized: TollGuruEstimateResult = {
      success: Boolean(data.success),
      source:
        data.source === 'tollguru'
          ? 'tollguru'
          : data.source === 'google_routes'
          ? 'google_routes'
          : data.source === 'local_default'
          ? 'local_default'
          : 'unavailable',
      endpointUsed: data.endpointUsed,
      tripType,
      vehicleType,
      tagCost: Math.max(0, Math.round(Number(data.tagCost || 0))),
      cashCost: Math.max(0, Math.round(Number(data.cashCost || 0))),
      outboundTagCost: Math.max(0, Math.round(Number(data.outboundTagCost ?? data.tagCost ?? 0))),
      returnTagCost: Math.max(0, Math.round(Number(data.returnTagCost || 0))),
      lcvTagCost: Math.max(0, Math.round(Number(data.lcvTagCost ?? data.tagCost ?? 0))),
      lcvCashCost: Math.max(0, Math.round(Number(data.lcvCashCost ?? data.cashCost ?? 0))),
      currency: String(data.currency || 'INR'),
      plazaCount: Math.max(0, Math.round(Number(data.plazaCount || (Array.isArray(data.tolls) ? data.tolls.length : 0)))),
      tolls: Array.isArray(data.tolls) ? data.tolls : [],
      label: typeof data.label === 'string' ? data.label : undefined,
      note: typeof data.note === 'string' ? data.note : '',
      limitReached: Boolean(data.limitReached),
      returnDiscountApplied: Boolean(data.returnDiscountApplied),
      cached: Boolean(data.cached)
    };

    if (
      normalized.success &&
      (normalized.source === 'tollguru' || normalized.source === 'google_routes')
    ) {
      CLIENT_TOLL_CACHE.set(cacheKey, {
        data: normalized,
        expiresAt: Date.now() + CLIENT_CACHE_TTL_MS
      });
      writePersistentCache(cacheKey, normalized);
    }

    return normalized;
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    return {
      success: false,
      source: 'unavailable',
      tripType,
      vehicleType,
      tagCost: 0,
      cashCost: 0,
      lcvTagCost: 0,
      lcvCashCost: 0,
      currency: 'INR',
      plazaCount: 0,
      tolls: [],
      note: 'Using verified NHAI FASTag toll estimate.'
    };
  }
}

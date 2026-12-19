import { CabCategoryId, TollPlazaBreakdownItem, TripType } from '../types';
import { Coordinates } from './googleMapsService';
import {
  computeTollDatabaseAudit,
  detectTollsAlongRoute,
  mapCabToTollCategory,
  VEHICLE_CATEGORY_LABELS,
  type CategoryTollSummary,
  type DetectedTollPlaza,
  type TollAdminOverride,
  type TollDatabaseAuditResult,
  type TollVehicleCategory,
  type TollVerificationStatus,
} from '../../lib/toll/tollEngine.js';

export type TollGuruVehicleType = '2AxlesAuto' | '2AxlesLCV';
export type { TollAdminOverride, TollDatabaseAuditResult, TollVehicleCategory, TollVerificationStatus };

export const TOLL_DATABASE_INDEX_URL = '/assets/data/toll_plazas_index.json';
export const TOLL_DATABASE_FULL_JSON_URL = '/assets/data/safarindiacabs_india_toll_database_1674.json';
export const TOLL_DATABASE_REFERENCE_PDF_URL =
  '/assets/aistudio/safarindiacabs_india_toll_database_1674_4b053909.pdf';

const ADMIN_OVERRIDES_STORAGE_KEY = 'sic_toll_admin_overrides_v1';

export interface TollGuruPlazaItem {
  id?: number;
  name: string;
  road?: string;
  state?: string;
  kmFromStart?: number;
  distanceToRouteKm?: number;
  dataSource?: string;
  status?: 'VERIFIED' | 'UNVERIFIED';
  unverifiedReason?: string | null;
  rateType?: 'single' | 'return_24h' | 'roundtrip_2x' | 'unverified';
  rateApplied?: number | null;
  singleRate?: number | null;
  returnRate?: number | null;
  tagCost: number;
  cashCost: number;
  lcvTagCost?: number | null;
  busTagCost?: number | null;
  multiAxleTagCost?: number | null;
  ratesByCategory?: DetectedTollPlaza['ratesByCategory'];
}

export interface TollGuruEstimateResult {
  success: boolean;
  source: 'safarindiacabs_db' | 'local_default' | 'local_package' | 'unverified' | 'unavailable';
  verificationStatus: TollVerificationStatus;
  hasUnverifiedPlazas: boolean;
  unverifiedPlazaCount: number;
  unverifiedReason: string | null;
  endpointUsed?: string;
  tripType: TripType;
  vehicleType: TollGuruVehicleType;
  vehicleCategory: TollVehicleCategory;
  tagCost: number;
  cashCost: number;
  outboundTagCost?: number;
  returnTagCost?: number;
  lcvTagCost: number;
  lcvCashCost: number;
  busTagCost: number;
  multiAxleTagCost: number;
  verifiedTotalToll: number;
  currency: string;
  plazaCount: number;
  verifiedPlazaCount: number;
  duplicatesRemoved: number;
  databaseRecordCount: number;
  tolls: TollGuruPlazaItem[];
  plazas: DetectedTollPlaza[];
  totalsByCategory?: Record<TollVehicleCategory, CategoryTollSummary>;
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
  vehicleCategory?: TollVehicleCategory;
  includeCommercialLcv?: boolean;
  polyline?: string;
  returnPolyline?: string;
  routeGeometry?: Array<[number, number]>;
  returnGeometry?: Array<[number, number]>;
  routeProvider?: string;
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
  tripDays?: number;
  isWithin24Hours?: boolean;
  googleEstimatedTollInr?: number;
  signal?: AbortSignal;
}

let cachedCompactDb: Array<Record<string, unknown>> | null = null;
let inflightDbLoad: Promise<Array<Record<string, unknown>>> | null = null;

/**
 * Synchronous accessor for the 1,674-plaza database once loaded.
 */
export function getCachedTollDatabaseSync(): Array<Record<string, unknown>> | null {
  return cachedCompactDb;
}

/**
 * Lazy-load the 1,674-plaza compact index JSON once and cache in memory.
 */
export async function loadTollPlazaDatabase(): Promise<Array<Record<string, unknown>>> {
  if (cachedCompactDb && cachedCompactDb.length > 0) return cachedCompactDb;
  if (inflightDbLoad) return inflightDbLoad;

  inflightDbLoad = (async () => {
    try {
      const res = await fetch(TOLL_DATABASE_INDEX_URL, { cache: 'force-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        cachedCompactDb = data;
        return cachedCompactDb;
      }
    } catch (err) {
      console.warn('[tollDatabase] Compact index load failed, trying full JSON:', err);
      try {
        const res2 = await fetch(TOLL_DATABASE_FULL_JSON_URL, { cache: 'force-cache' });
        if (res2.ok) {
          const data2 = await res2.json();
          if (Array.isArray(data2) && data2.length > 0) {
            cachedCompactDb = data2;
            return cachedCompactDb;
          }
        }
      } catch {
        // Ignore fallback error
      }
    } finally {
      inflightDbLoad = null;
    }
    return cachedCompactDb || [];
  })();

  return inflightDbLoad;
}

/**
 * Read persisted Admin Toll Overrides from localStorage.
 */
export function getTollAdminOverrides(): Record<string, TollAdminOverride> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(ADMIN_OVERRIDES_STORAGE_KEY);
    if (!raw || !raw.startsWith('{')) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveTollAdminOverride(plazaId: number, override: TollAdminOverride): Record<string, TollAdminOverride> {
  const current = getTollAdminOverrides();
  const next: Record<string, TollAdminOverride> = {
    ...current,
    [String(plazaId)]: {
      ...override,
      updatedAt: new Date().toISOString(),
    },
  };
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(ADMIN_OVERRIDES_STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent('sic:toll-overrides-updated'));
    }
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function resetTollAdminOverride(plazaId: number): Record<string, TollAdminOverride> {
  const current = getTollAdminOverrides();
  delete current[String(plazaId)];
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(ADMIN_OVERRIDES_STORAGE_KEY, JSON.stringify(current));
      window.dispatchEvent(new CustomEvent('sic:toll-overrides-updated'));
    }
  } catch {
    // Ignore
  }
  return current;
}

export async function loadTollDatabaseAudit(): Promise<TollDatabaseAuditResult> {
  const db = await loadTollPlazaDatabase();
  const overrides = getTollAdminOverrides();
  return computeTollDatabaseAudit(db, overrides);
}

/**
 * Map SafarIndiaCabs vehicle categories to legacy TollGuru type (kept for API compatibility).
 */
export function mapCabIdToTollGuruVehicleType(cabId?: string): TollGuruVehicleType {
  const cat = mapCabToTollCategory(cabId);
  if (cat === 'lcv' || cat === 'bus' || cat === 'multiaxle' || cat === 'axle_4_6' || cat === 'axle_7_plus' || cat === 'hcm') {
    return '2AxlesLCV';
  }
  return '2AxlesAuto';
}

function parseTripWithin24Hours(
  tripType: TripType,
  pickupDate?: string,
  pickupTime?: string,
  returnDate?: string,
  returnTime?: string,
  tripDays?: number,
  explicit?: boolean
): boolean {
  if (typeof explicit === 'boolean') return explicit;
  if (tripType !== 'roundtrip' && tripType !== 'multiday') return false;

  if (pickupDate && returnDate) {
    const parseDt = (d: string, t?: string) => {
      let hours = 9;
      let mins = 0;
      if (t) {
        const m12 = t.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
        const m24 = t.trim().match(/^(\d{1,2}):(\d{2})$/);
        if (m12) {
          hours = Number(m12[1]) % 12;
          if (m12[3].toUpperCase() === 'PM') hours += 12;
          mins = Number(m12[2]);
        } else if (m24) {
          hours = Number(m24[1]);
          mins = Number(m24[2]);
        }
      }
      return new Date(`${d}T${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:00+05:30`).getTime();
    };
    const pMs = parseDt(pickupDate, pickupTime);
    const rMs = parseDt(returnDate, returnTime);
    if (Number.isFinite(pMs) && Number.isFinite(rMs) && rMs >= pMs) {
      return rMs - pMs <= 24 * 60 * 60 * 1000;
    }
  }
  return Number(tripDays || 1) <= 1;
}

/**
 * Synchronous route toll computation using the cached 1,674-plaza database.
 * Returns null if the database has not finished loading yet.
 */
export function calculateRouteTollsSync(params: {
  tripType: TripType;
  cabId?: CabCategoryId | string;
  vehicleCategory?: TollVehicleCategory;
  routeGeometry?: Array<[number, number]>;
  encodedPolyline?: string;
  routeProvider?: string;
  returnGeometry?: Array<[number, number]>;
  returnPolyline?: string;
  pickupDate?: string;
  pickupTime?: string;
  returnDate?: string;
  returnTime?: string;
  tripDays?: number;
  isWithin24Hours?: boolean;
}): TollGuruEstimateResult | null {
  if (params.tripType === 'local') {
    return buildLocalTollEstimate(params.cabId);
  }
  if (!cachedCompactDb || cachedCompactDb.length === 0) return null;

  const isWithin24h = parseTripWithin24Hours(
    params.tripType,
    params.pickupDate,
    params.pickupTime,
    params.returnDate,
    params.returnTime,
    params.tripDays,
    params.isWithin24Hours
  );
  const overrides = getTollAdminOverrides();
  const detected = detectTollsAlongRoute(cachedCompactDb, {
    routeGeometry: params.routeGeometry,
    encodedPolyline: params.encodedPolyline,
    routeProvider: params.routeProvider,
    returnGeometry: params.returnGeometry,
    returnEncodedPolyline: params.returnPolyline,
    tripType: params.tripType,
    vehicleCategory: params.vehicleCategory,
    cabId: params.cabId,
    isWithin24Hours: isWithin24h,
    tripDays: params.tripDays,
    adminOverrides: overrides,
  });

  return mapDetectionToEstimateResult(detected, params.tripType);
}

function buildLocalTollEstimate(cabId?: string): TollGuruEstimateResult {
  const cat = mapCabToTollCategory(cabId);
  return {
    success: true,
    source: 'local_default',
    verificationStatus: 'VERIFIED',
    hasUnverifiedPlazas: false,
    unverifiedPlazaCount: 0,
    unverifiedReason: null,
    tripType: 'local',
    vehicleType: mapCabIdToTollGuruVehicleType(cabId),
    vehicleCategory: cat,
    tagCost: 0,
    cashCost: 0,
    lcvTagCost: 0,
    lcvCashCost: 0,
    busTagCost: 0,
    multiAxleTagCost: 0,
    verifiedTotalToll: 0,
    currency: 'INR',
    plazaCount: 0,
    verifiedPlazaCount: 0,
    duplicatesRemoved: 0,
    databaseRecordCount: cachedCompactDb?.length || 1674,
    tolls: [],
    plazas: [],
    label: 'Local city package (no highway tolls)',
    note: '',
  };
}

function mapDetectionToEstimateResult(
  detected: ReturnType<typeof detectTollsAlongRoute>,
  tripType: TripType
): TollGuruEstimateResult {
  const note =
    detected.verificationStatus === 'UNVERIFIED'
      ? detected.unverifiedReason || 'Route geometry or toll data unavailable — marked UNVERIFIED.'
      : detected.verificationStatus === 'PARTIALLY_VERIFIED'
      ? detected.unverifiedReason || 'Some detected plazas have unverified rates (not treated as ₹0).'
      : detected.returnDiscountApplied
      ? '24-hour FASTag return-pass rates applied from SafarIndiaCabs 1,674-plaza database.'
      : 'Verified toll rates from SafarIndiaCabs 1,674-plaza India database.';

  return {
    success: detected.success,
    source: detected.source,
    verificationStatus: detected.verificationStatus,
    hasUnverifiedPlazas: detected.hasUnverifiedPlazas,
    unverifiedPlazaCount: detected.unverifiedPlazaCount,
    unverifiedReason: detected.unverifiedReason,
    endpointUsed: 'safarindiacabs_1674_db',
    tripType,
    vehicleType: detected.vehicleCategory === 'car' ? '2AxlesAuto' : '2AxlesLCV',
    vehicleCategory: detected.vehicleCategory,
    tagCost: detected.tagCost,
    cashCost: detected.cashCost,
    outboundTagCost: detected.tagCost,
    returnTagCost: 0,
    lcvTagCost: detected.lcvTagCost,
    lcvCashCost: detected.lcvCashCost,
    busTagCost: detected.busTagCost,
    multiAxleTagCost: detected.multiAxleTagCost,
    verifiedTotalToll: detected.verifiedTotalToll,
    currency: 'INR',
    plazaCount: detected.plazaCount,
    verifiedPlazaCount: detected.verifiedPlazaCount,
    duplicatesRemoved: detected.duplicatesRemoved,
    databaseRecordCount: detected.databaseRecordCount,
    tolls: detected.plazas,
    plazas: detected.plazas,
    totalsByCategory: detected.totalsByCategory,
    note,
    returnDiscountApplied: detected.returnDiscountApplied,
    cached: true,
  };
}

/**
 * Resolve exact verified toll total, verification status, and itemized plaza breakdown
 * for a specific cab category (`car`, `lcv`, `bus`, `multiaxle`, etc.) from a route toll result.
 */
export function getVehicleTollFromEstimate(
  estimate: TollGuruEstimateResult | null | undefined,
  cabId: CabCategoryId | string
): {
  tagCost: number;
  cashCost: number;
  vehicleType: TollGuruVehicleType;
  vehicleCategory: TollVehicleCategory;
  vehicleCategoryLabel: string;
  verificationStatus: TollVerificationStatus;
  verifiedCount: number;
  unverifiedCount: number;
  unverifiedReason: string | null;
  plazas: TollPlazaBreakdownItem[];
} {
  const vehicleType = mapCabIdToTollGuruVehicleType(cabId);
  const vehicleCategory = mapCabToTollCategory(cabId);
  const vehicleCategoryLabel = VEHICLE_CATEGORY_LABELS[vehicleCategory] || 'Car / Jeep / Van';

  if (!estimate) {
    return {
      tagCost: 0,
      cashCost: 0,
      vehicleType,
      vehicleCategory,
      vehicleCategoryLabel,
      verificationStatus: 'UNVERIFIED',
      verifiedCount: 0,
      unverifiedCount: 0,
      unverifiedReason: 'Route toll analysis pending or route geometry unavailable.',
      plazas: [],
    };
  }

  if (estimate.source === 'local_default' || estimate.source === 'local_package' || estimate.tripType === 'local') {
    return {
      tagCost: 0,
      cashCost: 0,
      vehicleType,
      vehicleCategory,
      vehicleCategoryLabel,
      verificationStatus: 'VERIFIED',
      verifiedCount: 0,
      unverifiedCount: 0,
      unverifiedReason: null,
      plazas: [],
    };
  }

  if (estimate.source === 'unverified' || estimate.source === 'unavailable') {
    return {
      tagCost: 0,
      cashCost: 0,
      vehicleType,
      vehicleCategory,
      vehicleCategoryLabel,
      verificationStatus: 'UNVERIFIED',
      verifiedCount: 0,
      unverifiedCount: 0,
      unverifiedReason:
        estimate.unverifiedReason || 'Actual highway route geometry unavailable — tolls marked UNVERIFIED.',
      plazas: [],
    };
  }

  const catSummary = estimate.totalsByCategory?.[vehicleCategory];
  const plazas: TollPlazaBreakdownItem[] = (estimate.plazas || []).map((p) => {
    const catCharge = p.ratesByCategory?.[vehicleCategory];
    if (catCharge) {
      return {
        id: p.id,
        name: p.name,
        road: p.road,
        state: p.state,
        kmFromStart: p.kmFromStart,
        status: catCharge.status,
        rateApplied: catCharge.rateApplied,
        singleRate: catCharge.singleRate,
        returnRate: catCharge.returnRate,
        rateType: catCharge.rateType,
        unverifiedReason: catCharge.unverifiedReason,
        dataSource: p.dataSource,
      };
    }
    return {
      id: p.id,
      name: p.name,
      road: p.road,
      state: p.state,
      kmFromStart: p.kmFromStart,
      status: p.status,
      rateApplied: p.rateApplied,
      singleRate: p.singleRate,
      returnRate: p.returnRate,
      rateType: p.rateType,
      unverifiedReason: p.unverifiedReason,
      dataSource: p.dataSource,
    };
  });

  if (catSummary) {
    const reason =
      catSummary.unverifiedCount > 0
        ? `${catSummary.unverifiedCount} plaza${catSummary.unverifiedCount > 1 ? 's' : ''} have UNVERIFIED ${vehicleCategoryLabel} rates (not counted as ₹0).`
        : null;
    return {
      tagCost: catSummary.verifiedTotal,
      cashCost: catSummary.verifiedTotal * 2,
      vehicleType,
      vehicleCategory,
      vehicleCategoryLabel,
      verificationStatus: catSummary.status,
      verifiedCount: catSummary.verifiedCount,
      unverifiedCount: catSummary.unverifiedCount,
      unverifiedReason: reason,
      plazas,
    };
  }

  const fallbackCost =
    vehicleCategory === 'lcv'
      ? Math.max(0, Math.round(Number(estimate.lcvTagCost ?? 0)))
      : vehicleCategory === 'bus'
      ? Math.max(0, Math.round(Number(estimate.busTagCost ?? 0)))
      : vehicleCategory === 'multiaxle'
      ? Math.max(0, Math.round(Number(estimate.multiAxleTagCost ?? 0)))
      : Math.max(0, Math.round(Number(estimate.tagCost ?? 0)));

  return {
    tagCost: fallbackCost,
    cashCost: fallbackCost * 2,
    vehicleType,
    vehicleCategory,
    vehicleCategoryLabel,
    verificationStatus: estimate.verificationStatus,
    verifiedCount: estimate.verifiedPlazaCount,
    unverifiedCount: estimate.unverifiedPlazaCount,
    unverifiedReason: estimate.unverifiedReason,
    plazas,
  };
}

/**
 * Encode [lng, lat] pairs into Google Maps Encoded Polyline format.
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

  const step = Math.max(1, Math.floor(coords.length / 320));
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
 * Primary route toll calculator powered by SafarIndiaCabs 1,674-Plaza India Database.
 * Uses actual road route geometry (`routeGeometry` / `polyline`) with zero TollGuru API cost.
 */
export async function fetchTollGuruEstimate(
  params: TollGuruEstimateParams
): Promise<TollGuruEstimateResult> {
  const {
    tripType,
    cabId = 'sedan',
    vehicleCategory,
    polyline = '',
    returnPolyline = '',
    routeGeometry,
    returnGeometry,
    routeProvider = '',
    pickupDate,
    pickupTime,
    returnDate,
    returnTime,
    tripDays,
    isWithin24Hours,
    signal,
  } = params;

  if (tripType === 'local') {
    return buildLocalTollEstimate(cabId);
  }

  const db = await loadTollPlazaDatabase();
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const isWithin24h = parseTripWithin24Hours(
    tripType,
    pickupDate,
    pickupTime,
    returnDate,
    returnTime,
    tripDays,
    isWithin24Hours
  );

  // Run precision 1,674-plaza GPS detection directly on actual route geometry
  if (db.length > 0) {
    const overrides = getTollAdminOverrides();
    const detected = detectTollsAlongRoute(db, {
      routeGeometry,
      encodedPolyline: polyline,
      routeProvider,
      returnGeometry,
      returnEncodedPolyline: returnPolyline,
      tripType,
      vehicleCategory,
      cabId,
      isWithin24Hours: isWithin24h,
      tripDays,
      adminOverrides: overrides,
    });
    return mapDetectionToEstimateResult(detected, tripType);
  }

  // Fallback to Vercel serverless `/api/calculate-toll` (same 1,674-plaza engine on server)
  try {
    const response = await fetch('/api/calculate-toll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        tripType,
        cabId,
        vehicleCategory,
        polyline: polyline || undefined,
        returnPolyline: returnPolyline || undefined,
        routeGeometry: routeGeometry || undefined,
        returnGeometry: returnGeometry || undefined,
        routeProvider: routeProvider || undefined,
        pickupDate,
        pickupTime,
        returnDate,
        returnTime,
        tripDays,
        isWithin24Hours: isWithin24h,
      }),
    });
    const data = await response.json().catch(() => null);
    if (response.ok && data) {
      return mapDetectionToEstimateResult(data, tripType);
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
  }

  const cat = mapCabToTollCategory(vehicleCategory || cabId);
  return {
    success: false,
    source: 'unverified',
    verificationStatus: 'UNVERIFIED',
    hasUnverifiedPlazas: true,
    unverifiedPlazaCount: 0,
    unverifiedReason: 'Unable to verify toll database or route geometry.',
    tripType,
    vehicleType: mapCabIdToTollGuruVehicleType(cabId),
    vehicleCategory: cat,
    tagCost: 0,
    cashCost: 0,
    lcvTagCost: 0,
    lcvCashCost: 0,
    busTagCost: 0,
    multiAxleTagCost: 0,
    verifiedTotalToll: 0,
    currency: 'INR',
    plazaCount: 0,
    verifiedPlazaCount: 0,
    duplicatesRemoved: 0,
    databaseRecordCount: 0,
    tolls: [],
    plazas: [],
    note: 'Toll status UNVERIFIED (actual route/database unavailable).',
  };
}

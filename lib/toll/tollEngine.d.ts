export type TollVehicleCategory =
  | 'car'
  | 'lcv'
  | 'bus'
  | 'multiaxle'
  | 'axle_4_6'
  | 'axle_7_plus'
  | 'hcm';

export type TollVerificationStatus = 'VERIFIED' | 'PARTIALLY_VERIFIED' | 'UNVERIFIED';

export interface TollCategoryRateInfo {
  single: number | null;
  return24h: number | null;
  roundTrip2x: number | null;
  hasReturnPass: boolean;
  returnSurchargeNormalized?: boolean;
  status: 'VERIFIED' | 'UNVERIFIED';
  reason: string | null;
  overridden: boolean;
}

export interface AnalyzedTollRecord {
  id: number;
  name: string;
  code: string | null;
  source: string;
  confidence: string;
  rawState: string | null;
  state: string;
  nhNo: string | null;
  location: string | null;
  chainage: string | null;
  tollableLength: string | null;
  projectType: string | null;
  tollLanes: string | null;
  rateEffectiveDate: string | null;
  rateRevisionDate: string | null;
  lastUpdated: string | null;
  active: boolean;
  lat: number | null;
  lng: number | null;
  rawLat: string | number | null;
  rawLng: string | number | null;
  gpsStatus: 'VERIFIED' | 'UNVERIFIED';
  gpsReason: string | null;
  isClosedLoop: boolean;
  overallStatus: 'VERIFIED' | 'PARTIAL' | 'UNVERIFIED';
  hasOverride: boolean;
  isNearDuplicate?: boolean;
  rates: Record<TollVehicleCategory, TollCategoryRateInfo>;
}

export interface DetectedTollPlaza {
  id: number;
  code: string | null;
  name: string;
  nhNo: string | null;
  road: string;
  state: string;
  location: string | null;
  lat: number | null;
  lng: number | null;
  kmFromStart: number;
  distanceToRouteKm: number;
  dataSource: string;
  dataConfidence: string;
  isClosedLoop: boolean;
  leg: 'outbound' | 'both' | 'return_only';
  status: 'VERIFIED' | 'UNVERIFIED';
  unverifiedReason: string | null;
  rateType: 'single' | 'return_24h' | 'roundtrip_2x' | 'unverified';
  rateApplied: number | null;
  singleRate: number | null;
  returnRate: number | null;
  tagCost: number;
  cashCost: number;
  lcvTagCost: number | null;
  busTagCost: number | null;
  multiAxleTagCost: number | null;
  ratesByCategory: Record<string, {
    status: 'VERIFIED' | 'UNVERIFIED';
    rateApplied: number | null;
    singleRate: number | null;
    returnRate: number | null;
    rateType: 'single' | 'return_24h' | 'roundtrip_2x' | 'unverified';
    unverifiedReason: string | null;
  }>;
}

export interface CategoryTollSummary {
  category: TollVehicleCategory;
  label: string;
  verifiedTotal: number;
  verifiedCount: number;
  unverifiedCount: number;
  totalPlazas: number;
  returnDiscountApplied: boolean;
  status: TollVerificationStatus;
}

export interface RouteTollDetectionResult {
  success: boolean;
  source: 'safarindiacabs_db' | 'local_package' | 'unverified';
  verificationStatus: TollVerificationStatus;
  hasUnverifiedPlazas: boolean;
  unverifiedPlazaCount: number;
  unverifiedReason: string | null;
  unverifiedCode?: string | null;
  vehicleCategory: TollVehicleCategory;
  vehicleCategoryLabel: string;
  tripType: string;
  isRoundTrip: boolean;
  returnDiscountApplied: boolean;
  routeDistanceKm: number;
  databaseRecordCount: number;
  plazaCount: number;
  verifiedPlazaCount: number;
  duplicatesRemoved: number;
  suppressedDuplicates: Array<{
    keptId: number;
    keptName: string;
    suppressedId: number;
    suppressedName: string;
    reason: string;
  }>;
  verifiedTotalToll: number;
  tagCost: number;
  cashCost: number;
  lcvTagCost: number;
  lcvCashCost: number;
  busTagCost: number;
  multiAxleTagCost: number;
  plazas: DetectedTollPlaza[];
  tolls: DetectedTollPlaza[];
  totalsByCategory: Record<TollVehicleCategory, CategoryTollSummary>;
}

export interface TollAdminOverride {
  lat?: number | null;
  lng?: number | null;
  active?: boolean;
  notes?: string;
  updatedAt?: string;
  rates?: Partial<Record<TollVehicleCategory, [number | null, number | null]>>;
}

export interface TollDatabaseAuditResult {
  summary: {
    totalRecords: number;
    activeCount: number;
    inactiveCount: number;
    nhaiCount: number;
    stateSourceCount: number;
    verifiedGpsCount: number;
    missingGpsCount: number;
    invalidGpsCount: number;
    unverifiedGpsTotal: number;
    verifiedCarCount: number;
    unverifiedCarCount: number;
    verifiedLcvCount: number;
    unverifiedLcvCount: number;
    verifiedBusCount: number;
    unverifiedBusCount: number;
    verifiedMultiAxleCount: number;
    unverifiedMultiAxleCount: number;
    closedLoopCount: number;
    duplicateClusterPairs: number;
    duplicateAffectedPlazas: number;
    overrideCount: number;
  };
  states: Array<{ state: string; count: number }>;
  duplicatePairs: Array<{
    idA: number;
    nameA: string;
    idB: number;
    nameB: string;
    distanceMeters: number;
  }>;
  records: AnalyzedTollRecord[];
}

export const TOLL_DATABASE_TOTAL_EXPECTED: number;
export const VEHICLE_CATEGORIES: TollVehicleCategory[];
export const VEHICLE_CATEGORY_LABELS: Record<TollVehicleCategory, string>;

export function formatStateName(rawState: string | null | undefined): string;
export function mapCabToTollCategory(cabIdOrCategory?: string | null): TollVehicleCategory;
export function validateIndiaGps(lat: unknown, lng: unknown): {
  valid: boolean;
  status: 'VERIFIED' | 'UNVERIFIED';
  lat?: number;
  lng?: number;
  reason: string | null;
};
export function isClosedLoopPlaza(rec: Record<string, unknown>): boolean;
export function analyzeTollRecord(
  rawRec: Record<string, unknown>,
  adminOverride?: TollAdminOverride | null
): AnalyzedTollRecord;
export function decodeEncodedPolyline(encoded: string): Array<[number, number]>;
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number;
export function normalizeRouteGeometry(
  routeGeometry?: unknown,
  encodedPolyline?: string
): Array<[number, number]>;
export function detectTollsAlongRoute(
  rawDatabase: Array<Record<string, unknown>>,
  options?: {
    routeGeometry?: Array<[number, number]>;
    encodedPolyline?: string;
    routeProvider?: string;
    returnGeometry?: Array<[number, number]>;
    returnEncodedPolyline?: string;
    tripType?: string;
    vehicleCategory?: string;
    cabId?: string;
    isWithin24Hours?: boolean;
    tripDays?: number;
    adminOverrides?: Record<string, TollAdminOverride> | null;
  }
): RouteTollDetectionResult;
export function computeTollDatabaseAudit(
  rawDatabase: Array<Record<string, unknown>>,
  adminOverrides?: Record<string, TollAdminOverride> | null
): TollDatabaseAuditResult;

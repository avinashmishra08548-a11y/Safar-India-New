/**
 * SafarIndiaCabs Precision Route-Based India Toll Engine (1,674 Plazas)
 * ---------------------------------------------------------------------
 * Shared pure-JS ESM module used by both:
 *  - Vercel Serverless API (`/api/calculate-toll.js`, `/api/bookings.js`)
 *  - React Frontend (`src/utils/tollGuruService.ts`, `src/utils/fareCalculator.ts`, Admin Toll Manager)
 *
 * Strict Engineering Principles:
 *  1. Primary source: SafarIndiaCabs 1,674-plaza JSON database (NHAI + State).
 *  2. Detects toll plazas strictly from ACTUAL road route geometry (Google Routes v2 / OSRM).
 *     Never guesses plazas on synthetic fallback curves or missing geometry.
 *  3. Never guesses missing rates or missing/invalid GPS coordinates — always marks UNVERIFIED.
 *     Never treats missing/null rates or closed-loop variable tolls as ₹0.
 *  4. Deduplicates by plaza ID AND physical gate proximity (1.5 km route / 1.0 km GPS)
 *     to prevent duplicate detections and double-charging.
 *  5. Accurately calculates Car, LCV, Bus, Multi-Axle, 4-6 Axle, 7+ Axle, and HCM rates
 *     including Single, 24-hour Return (correctly handling NHAI surcharge-only return entries),
 *     and Multi-Day (2x single) journeys.
 */

export const TOLL_DATABASE_TOTAL_EXPECTED = 1674;

export const VEHICLE_CATEGORIES = [
  'car',
  'lcv',
  'bus',
  'multiaxle',
  'axle_4_6',
  'axle_7_plus',
  'hcm',
];

export const VEHICLE_CATEGORY_LABELS = {
  car: 'Car / Jeep / Van / SUV',
  lcv: 'LCV / Tempo Traveller / Mini Bus',
  bus: 'Bus / 2-Axle Truck',
  multiaxle: 'Multi-Axle (3-Axle)',
  axle_4_6: '4–6 Axle Commercial',
  axle_7_plus: '7+ Axle / Oversized',
  hcm: 'HCM / EME',
};

const COMPACT_RATE_KEYS = {
  car: 'car',
  lcv: 'lcv',
  bus: 'bus',
  multiaxle: 'ma',
  axle_4_6: 'a46',
  axle_7_plus: 'a7p',
  hcm: 'hcm',
};

const STATE_DISPLAY_MAP = {
  ANDHRAPRADESH: 'Andhra Pradesh',
  ARUNACHALPRADESH: 'Arunachal Pradesh',
  ASSAM: 'Assam',
  BIHAR: 'Bihar',
  CHHATTISGARH: 'Chhattisgarh',
  DELHI: 'Delhi',
  GOA: 'Goa',
  GUJARAT: 'Gujarat',
  HARYANA: 'Haryana',
  HIMACHALPRADESH: 'Himachal Pradesh',
  JAMMUANDKASHMIR: 'Jammu & Kashmir',
  JHARKHAND: 'Jharkhand',
  KARNATAKA: 'Karnataka',
  KERALA: 'Kerala',
  MADHYAPRADESH: 'Madhya Pradesh',
  MAHARASHTRA: 'Maharashtra',
  MANIPUR: 'Manipur',
  MEGHALAYA: 'Meghalaya',
  MIZORAM: 'Mizoram',
  NAGALAND: 'Nagaland',
  ODISHA: 'Odisha',
  PUDUCHERRY: 'Puducherry',
  PUNJAB: 'Punjab',
  RAJASTHAN: 'Rajasthan',
  SIKKIM: 'Sikkim',
  TAMILNADU: 'Tamil Nadu',
  TELANGANA: 'Telangana',
  TRIPURA: 'Tripura',
  UTTARAKHAND: 'Uttarakhand',
  UTTARPRADESH: 'Uttar Pradesh',
  WESTBENGAL: 'West Bengal',
};

const CLOSED_LOOP_PATTERN =
  /close\s*loop|closed\s*loop|entry[\s/-]*exit|eastern\s*peripheral|western\s*peripheral|\(epe\)|\(dme\)|\(kmp\)|\bne[\s-]*(1|2|3|4|ii|iii|iv)\b|delhi[\s-]*mumbai\s*exp|samruddhi|bundelkhand\s*exp|purvanchal\s*exp|agra[\s-]*lucknow\s*exp|yamuna\s*exp/i;

const SYNTHETIC_PROVIDERS = new Set([
  'verified_highway_network',
  'synthetic',
  'fallback',
  'estimated',
  'straight_line',
  'haversine',
  'none',
]);

/**
 * Normalize state names cleanly for UI display & filtering.
 */
export function formatStateName(rawState) {
  if (!rawState || typeof rawState !== 'string') return 'Unassigned / NHAI';
  const trimmed = rawState.trim();
  if (!trimmed) return 'Unassigned / NHAI';
  const compactKey = trimmed.toUpperCase().replace(/[^A-Z]/g, '');
  if (STATE_DISPLAY_MAP[compactKey]) return STATE_DISPLAY_MAP[compactKey];
  return trimmed
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Map any SafarIndiaCabs cab ID or vehicle label to one of the 7 official toll categories.
 */
export function mapCabToTollCategory(cabIdOrCategory) {
  const key = String(cabIdOrCategory || 'car').trim().toLowerCase();
  if (!key) return 'car';

  if (key === 'car' || key === '2axlesauto' || key === 'auto') return 'car';
  if (key === 'lcv' || key === '2axleslcv') return 'lcv';
  if (key === 'bus' || key === '2axlesbus' || key === '2axlestruck') return 'bus';
  if (key === 'multiaxle' || key === 'multi_axle' || key === '3axles' || key === 'ma') return 'multiaxle';
  if (key === 'axle_4_6' || key === '4_6_axle' || key === 'a46') return 'axle_4_6';
  if (key === 'axle_7_plus' || key === '7_plus_axle' || key === 'a7p') return 'axle_7_plus';
  if (key === 'hcm' || key === 'eme') return 'hcm';

  // Fleet cab IDs & names
  if (/7\s*\+|7\s*plus|oversize/.test(key)) return 'axle_7_plus';
  if (/4[\s-]*6\s*axle|5\s*axle|6\s*axle/.test(key)) return 'axle_4_6';
  if (/multi[\s-]*axle|3\s*axle|mav|heavy\s*truck/.test(key)) return 'multiaxle';
  if (/\bhcm\b|\beme\b/.test(key)) return 'hcm';
  if (/tempo|traveller|traveler|force|urbania|mini\s*bus|minibus|lcv|12\s*seat|14\s*seat|17\s*seat|20\s*seat|pickup|bolero\s*pickup/.test(key)) {
    return 'lcv';
  }
  if (/bus|volvo|coach|26\s*seat|35\s*seat|45\s*seat|52\s*seat|truck/.test(key)) {
    return 'bus';
  }

  // Standard passenger cabs (Hatchback, Sedan, Dzire, Ertiga, Innova, Crysta, Hycross, SUV, Fortuner, Luxury)
  return 'car';
}

/**
 * Strictly validate India GPS coordinates.
 * India mainland + islands latitude ~[6.0, 38.0], longitude ~[67.0, 98.0].
 * Also catches corrupted records where latitude was copied into longitude (e.g. id 1312).
 */
export function validateIndiaGps(lat, lng) {
  if (lat === null || lat === undefined || lng === null || lng === undefined || lat === '' || lng === '') {
    return { valid: false, status: 'UNVERIFIED', reason: 'missing_gps' };
  }
  const latNum = Number(String(lat).trim());
  const lngNum = Number(String(lng).trim());
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
    return { valid: false, status: 'UNVERIFIED', reason: 'invalid_gps_format' };
  }
  if (latNum === 0 && lngNum === 0) {
    return { valid: false, status: 'UNVERIFIED', reason: 'missing_gps' };
  }
  if (Math.abs(latNum - lngNum) < 0.0001) {
    return { valid: false, status: 'UNVERIFIED', reason: 'corrupted_duplicate_lat_lng' };
  }
  if (latNum < 6.0 || latNum > 38.0 || lngNum < 67.0 || lngNum > 98.0) {
    return { valid: false, status: 'UNVERIFIED', reason: 'invalid_gps_out_of_india' };
  }
  return { valid: true, status: 'VERIFIED', lat: latNum, lng: lngNum, reason: null };
}

/**
 * Parse a nullable rate value strictly (empty/null/NaN -> null, NEVER 0).
 */
function parseStrictRate(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const s = String(val).trim();
  if (!s || s.toLowerCase() === 'null' || s.toLowerCase() === 'na' || s.toLowerCase() === 'n/a') {
    return null;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Extract [single, return] raw pair from either compact or raw JSON record format.
 */
function extractRawRatePair(rec, category) {
  if (rec.r && COMPACT_RATE_KEYS[category] && Array.isArray(rec.r[COMPACT_RATE_KEYS[category]])) {
    const pair = rec.r[COMPACT_RATE_KEYS[category]];
    return [parseStrictRate(pair[0]), parseStrictRate(pair[1])];
  }
  return [
    parseStrictRate(rec[`${category}_single`]),
    parseStrictRate(rec[`${category}_return`]),
  ];
}

/**
 * Determine whether a plaza is a closed-loop / entry-exit expressway plaza.
 */
export function isClosedLoopPlaza(rec) {
  const name = String(rec.name ?? rec.tollplaza_name ?? '');
  const len = String(rec.len ?? rec.tollable_length ?? '');
  const chainage = String(rec.ch ?? rec.chainage ?? '');
  const nh = String(rec.nh ?? rec.nh_no ?? '');
  const combined = `${name} ${len} ${chainage} ${nh}`;
  if (CLOSED_LOOP_PATTERN.test(combined)) {
    const [carSingle] = extractRawRatePair(rec, 'car');
    // Only flag as variable closed-loop if car_single is 0 or null (some EPE/DME booths have fixed rates, most have 0)
    if (carSingle === null || carSingle === 0) return true;
  }
  return false;
}

/**
 * Analyze a single plaza record across GPS validity, closed-loop status, and all 7 vehicle categories.
 * Optionally merges an admin override ({ lat, lng, rates: { car: [single, ret], ... }, active }).
 */
export function analyzeTollRecord(rawRec, adminOverride = null) {
  const id = Number(rawRec.id ?? rawRec.tollplaza_id);
  const name = String(rawRec.name ?? rawRec.tollplaza_name ?? `Toll Plaza #${id}`).trim();
  const code = rawRec.code ?? rawRec.tollplaza_code ?? null;
  const source = String(rawRec.source ?? rawRec.data_source ?? 'unknown').toLowerCase();
  const confidence = String(rawRec.confidence ?? rawRec.data_confidence ?? 'partial').toLowerCase();
  const rawState = rawRec.state ?? rawRec.state_name ?? null;
  const stateDisplay = formatStateName(rawState);
  const nhNo = rawRec.nh ?? rawRec.nh_no ?? null;
  const location = rawRec.loc ?? rawRec.location ?? null;
  const chainage = rawRec.ch ?? rawRec.chainage ?? null;
  const tollableLength = rawRec.len ?? rawRec.tollable_length ?? null;
  const projectType = rawRec.pt ?? rawRec.project_type ?? null;
  const tollLanes = rawRec.lanes ?? rawRec.toll_lanes ?? null;
  const rateEffectiveDate = rawRec.eff ?? rawRec.rate_effective_date ?? null;
  const rateRevisionDate = rawRec.rev ?? rawRec.rate_revision_date ?? null;
  const lastUpdated = rawRec.upd ?? rawRec.last_updated ?? null;
  const active = adminOverride && typeof adminOverride.active === 'boolean'
    ? adminOverride.active
    : rawRec.active !== false;

  const latVal = adminOverride && adminOverride.lat !== undefined && adminOverride.lat !== null && adminOverride.lat !== ''
    ? adminOverride.lat
    : (rawRec.lat ?? rawRec.latitude);
  const lngVal = adminOverride && adminOverride.lng !== undefined && adminOverride.lng !== null && adminOverride.lng !== ''
    ? adminOverride.lng
    : (rawRec.lng ?? rawRec.longitude);

  const gps = validateIndiaGps(latVal, lngVal);
  const closedLoop = isClosedLoopPlaza(rawRec);

  // Check if any commercial vehicle category has a positive verified rate (helps identify genuine Car-exempt plazas)
  const rawPairs = {};
  let hasAnyPositiveCommercialRate = false;
  let hasAnyPositiveRate = false;
  for (const cat of VEHICLE_CATEGORIES) {
    const pair = extractRawRatePair(rawRec, cat);
    rawPairs[cat] = pair;
    if (pair[0] !== null && pair[0] > 0) {
      hasAnyPositiveRate = true;
      if (cat !== 'car') hasAnyPositiveCommercialRate = true;
    }
  }

  const rates = {};
  for (const cat of VEHICLE_CATEGORIES) {
    const overridePair = adminOverride?.rates?.[cat];
    const hasOverrideSingle =
      overridePair && overridePair[0] !== undefined && overridePair[0] !== null && overridePair[0] !== '';

    const rawSingle = hasOverrideSingle ? parseStrictRate(overridePair[0]) : rawPairs[cat][0];
    const rawReturn =
      overridePair && overridePair[1] !== undefined && overridePair[1] !== null && overridePair[1] !== ''
        ? parseStrictRate(overridePair[1])
        : rawPairs[cat][1];

    if (hasOverrideSingle && rawSingle !== null && rawSingle >= 0) {
      let ret24h = null;
      let hasReturnPass = false;
      if (rawReturn !== null && rawReturn > 0) {
        ret24h = rawReturn < rawSingle ? Math.round(rawSingle + rawReturn) : Math.round(rawReturn);
        hasReturnPass = true;
      } else {
        ret24h = Math.round(rawSingle * 2);
      }
      rates[cat] = {
        single: Math.round(rawSingle),
        return24h: ret24h,
        roundTrip2x: Math.round(rawSingle * 2),
        hasReturnPass,
        status: 'VERIFIED',
        reason: null,
        overridden: true,
      };
      continue;
    }

    // Strict no-guessing: null/missing is ALWAYS UNVERIFIED (never ₹0)
    if (rawSingle === null) {
      rates[cat] = {
        single: null,
        return24h: null,
        roundTrip2x: null,
        hasReturnPass: false,
        status: 'UNVERIFIED',
        reason: closedLoop ? 'closed_loop_variable_toll' : 'missing_rate',
        overridden: false,
      };
      continue;
    }

    // Zero rate analysis: distinguish closed-loop / unverified partial vs genuine car exemption
    if (rawSingle === 0) {
      if (closedLoop) {
        rates[cat] = {
          single: null,
          return24h: null,
          roundTrip2x: null,
          hasReturnPass: false,
          status: 'UNVERIFIED',
          reason: 'closed_loop_variable_toll',
          overridden: false,
        };
      } else if (cat === 'car' && hasAnyPositiveCommercialRate && confidence === 'complete') {
        // Genuine car-exempt plaza where commercial vehicles have verified positive tolls
        rates[cat] = {
          single: 0,
          return24h: 0,
          roundTrip2x: 0,
          hasReturnPass: false,
          status: 'VERIFIED',
          reason: 'car_exempt_commercial_active',
          overridden: false,
        };
      } else {
        rates[cat] = {
          single: null,
          return24h: null,
          roundTrip2x: null,
          hasReturnPass: false,
          status: 'UNVERIFIED',
          reason: !hasAnyPositiveRate
            ? (confidence === 'partial' ? 'partial_unverified_zero' : 'unpublished_zero_rate')
            : 'zero_rate_unverified',
          overridden: false,
        };
      }
      continue;
    }

    // Positive verified rate (> 0)
    const single = Math.round(rawSingle);
    let return24h = single * 2;
    let hasReturnPass = false;
    let returnSurchargeNormalized = false;

    if (rawReturn !== null && rawReturn > 0) {
      hasReturnPass = true;
      if (rawReturn < single) {
        // Fix NHAI dataset anomaly (13 plazas where return column stores only return-leg surcharge)
        return24h = Math.round(single + rawReturn);
        returnSurchargeNormalized = true;
      } else {
        return24h = Math.round(rawReturn);
      }
    }

    rates[cat] = {
      single,
      return24h,
      roundTrip2x: single * 2,
      hasReturnPass,
      returnSurchargeNormalized,
      status: 'VERIFIED',
      reason: null,
      overridden: false,
    };
  }

  const hasVerifiedCar = rates.car.status === 'VERIFIED';
  const hasAllCoreRates =
    rates.car.status === 'VERIFIED' &&
    rates.lcv.status === 'VERIFIED' &&
    rates.bus.status === 'VERIFIED' &&
    rates.multiaxle.status === 'VERIFIED';

  let overallStatus = 'VERIFIED';
  if (!gps.valid || !hasVerifiedCar) {
    overallStatus = 'UNVERIFIED';
  } else if (!hasAllCoreRates) {
    overallStatus = 'PARTIAL';
  }

  return {
    id,
    name,
    code,
    source,
    confidence,
    rawState,
    state: stateDisplay,
    nhNo,
    location,
    chainage,
    tollableLength,
    projectType,
    tollLanes,
    rateEffectiveDate,
    rateRevisionDate,
    lastUpdated,
    active,
    lat: gps.valid ? gps.lat : null,
    lng: gps.valid ? gps.lng : null,
    rawLat: latVal ?? null,
    rawLng: lngVal ?? null,
    gpsStatus: gps.status,
    gpsReason: gps.reason,
    isClosedLoop: closedLoop,
    overallStatus,
    hasOverride: Boolean(adminOverride),
    rates,
  };
}

/**
 * Decode a Google Maps Encoded Polyline string into [lng, lat][] coordinates.
 */
export function decodeEncodedPolyline(encoded) {
  if (!encoded || typeof encoded !== 'string') return [];
  const coords = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const len = encoded.length;

  while (index < len) {
    let result = 0;
    let shift = 0;
    let b = 0;
    do {
      if (index >= len) break;
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlat = (result & 1) ? ~(result >> 1) : (result >> 1);
    lat += dlat;

    result = 0;
    shift = 0;
    do {
      if (index >= len) break;
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlng = (result & 1) ? ~(result >> 1) : (result >> 1);
    lng += dlng;

    coords.push([lng / 1e5, lat / 1e5]);
  }
  return coords;
}

/**
 * Haversine distance in kilometers between two GPS points.
 */
export function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371.0088;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Normalize geometry points into clean [lng, lat][] array.
 */
export function normalizeRouteGeometry(routeGeometry, encodedPolyline) {
  let pts = [];
  if (Array.isArray(routeGeometry) && routeGeometry.length >= 2) {
    pts = routeGeometry
      .map((p) => {
        if (Array.isArray(p) && p.length >= 2) {
          const a = Number(p[0]);
          const b = Number(p[1]);
          if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
          // Auto-guard if someone accidentally passed [lat, lng] in India where lng > 65 and lat < 40
          if (a >= 6 && a <= 40 && b >= 65 && b <= 99) return [b, a];
          return [a, b];
        }
        if (p && typeof p === 'object' && p.lat !== undefined && p.lng !== undefined) {
          const lat = Number(p.lat);
          const lng = Number(p.lng);
          if (Number.isFinite(lat) && Number.isFinite(lng)) return [lng, lat];
        }
        return null;
      })
      .filter(Boolean);
  }
  if (pts.length < 6 && encodedPolyline) {
    const decoded = decodeEncodedPolyline(encodedPolyline);
    if (decoded.length > pts.length) pts = decoded;
  }
  return pts;
}

/**
 * Validate that route geometry is genuine road geometry (never synthetic / straight-line fallback).
 */
export function validateRouteGeometry(points, routeProvider) {
  const providerKey = String(routeProvider || '').trim().toLowerCase();
  if (providerKey && SYNTHETIC_PROVIDERS.has(providerKey)) {
    return {
      valid: false,
      reason: 'synthetic_fallback_route',
      message: 'Actual highway route geometry unavailable (fallback estimate only). Toll plazas marked UNVERIFIED.',
    };
  }
  if (!Array.isArray(points) || points.length < 6) {
    return {
      valid: false,
      reason: 'missing_route_geometry',
      message: 'Actual road route geometry unavailable. Toll charges cannot be verified without route GPS path.',
    };
  }

  let totalKm = 0;
  for (let i = 1; i < points.length; i++) {
    totalKm += haversineKm(points[i - 1][1], points[i - 1][0], points[i][1], points[i][0]);
  }
  if (!Number.isFinite(totalKm) || totalKm < 0.2) {
    return {
      valid: false,
      reason: 'zero_length_route',
      message: 'Route length too short for highway toll detection.',
    };
  }

  const avgSegmentKm = totalKm / Math.max(1, points.length - 1);
  if (totalKm > 80 && avgSegmentKm > 35) {
    return {
      valid: false,
      reason: 'coarse_route_geometry',
      message: 'Route geometry is too coarse to verify exact toll plazas.',
    };
  }

  return {
    valid: true,
    totalKm,
    avgSegmentKm,
    pointCount: points.length,
    reason: null,
    message: null,
  };
}

/**
 * Project point P(lat, lng) onto segment A(aLat, aLng)->B(bLat, bLng) using fast local equirectangular math.
 * Returns { distKm, t } where t in [0, 1].
 */
function projectPointOnSegmentKm(pLat, pLng, aLat, aLng, bLat, bLng) {
  const meanLatRad = ((aLat + bLat) * 0.5) * (Math.PI / 180);
  const kmPerDegLat = 111.132;
  const kmPerDegLng = 111.320 * Math.cos(meanLatRad);

  const ax = 0;
  const ay = 0;
  const bx = (bLng - aLng) * kmPerDegLng;
  const by = (bLat - aLat) * kmPerDegLat;
  const px = (pLng - aLng) * kmPerDegLng;
  const py = (pLat - aLat) * kmPerDegLat;

  const abx = bx - ax;
  const aby = by - ay;
  const abLenSq = abx * abx + aby * aby;

  let t = 0;
  if (abLenSq > 1e-12) {
    t = (px * abx + py * aby) / abLenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }

  const projX = ax + t * abx;
  const projY = ay + t * aby;
  const dx = px - projX;
  const dy = py - projY;

  return {
    distKm: Math.sqrt(dx * dx + dy * dy),
    t,
  };
}

/**
 * Priority comparator when two database records sit at the same physical toll gate.
 * Returns positive if `a` is better than `b`.
 */
function comparePlazaPriority(a, b, activeCategory) {
  const confScore = (c) => (c === 'verified' ? 3 : c === 'complete' ? 2 : 1);
  const aRateOk = a.rates[activeCategory]?.status === 'VERIFIED' ? 1 : 0;
  const bRateOk = b.rates[activeCategory]?.status === 'VERIFIED' ? 1 : 0;

  if (a.hasOverride !== b.hasOverride) return a.hasOverride ? 1 : -1;
  if (aRateOk !== bRateOk) return aRateOk - bRateOk;
  if (confScore(a.confidence) !== confScore(b.confidence)) {
    return confScore(a.confidence) - confScore(b.confidence);
  }
  const aNhai = a.source === 'nhai' ? 1 : 0;
  const bNhai = b.source === 'nhai' ? 1 : 0;
  if (aNhai !== bNhai) return aNhai - bNhai;
  // Tie-breaker: closer perpendicular distance to route polyline
  return (b.distanceToRouteKm ?? 99) - (a.distanceToRouteKm ?? 99);
}

/**
 * Match plazas along a single normalized [lng, lat][] polyline leg.
 */
function matchLegPlazas(points, analyzedPlazas, activeCategory, avgSegmentKm, totalRouteKm) {
  // 1. Pre-compute bounding box + cumulative km array
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  const cumKm = new Float64Array(points.length);
  cumKm[0] = 0;

  for (let i = 0; i < points.length; i++) {
    const lng = points[i][0];
    const lat = points[i][1];
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (i > 0) {
      cumKm[i] = cumKm[i - 1] + haversineKm(points[i - 1][1], points[i - 1][0], lat, lng);
    }
  }

  // Adaptive corridor tolerance based on polyline resolution
  const baseThresholdKm = avgSegmentKm <= 0.8 ? 0.60 : avgSegmentKm <= 3.5 ? 0.85 : 1.05;
  const bboxPadDeg = 0.025; // ~2.7 km pre-filter margin

  const rawMatches = [];
  const seenIds = new Set();

  for (let pIdx = 0; pIdx < analyzedPlazas.length; pIdx++) {
    const plaza = analyzedPlazas[pIdx];
    if (!plaza.active || plaza.gpsStatus !== 'VERIFIED') continue;
    if (seenIds.has(plaza.id)) continue;

    const pLat = plaza.lat;
    const pLng = plaza.lng;
    if (
      pLat < minLat - bboxPadDeg ||
      pLat > maxLat + bboxPadDeg ||
      pLng < minLng - bboxPadDeg ||
      pLng > maxLng + bboxPadDeg
    ) {
      continue;
    }

    let bestDistKm = Infinity;
    let bestKmFromStart = 0;

    for (let i = 0; i < points.length - 1; i++) {
      const aLng = points[i][0];
      const aLat = points[i][1];
      const bLng = points[i + 1][0];
      const bLat = points[i + 1][1];

      // Quick segment AABB skip (~0.02 deg)
      const segMinLat = aLat < bLat ? aLat : bLat;
      const segMaxLat = aLat > bLat ? aLat : bLat;
      const segMinLng = aLng < bLng ? aLng : bLng;
      const segMaxLng = aLng > bLng ? aLng : bLng;
      if (
        pLat < segMinLat - 0.018 ||
        pLat > segMaxLat + 0.018 ||
        pLng < segMinLng - 0.018 ||
        pLng > segMaxLng + 0.018
      ) {
        continue;
      }

      const proj = projectPointOnSegmentKm(pLat, pLng, aLat, aLng, bLat, bLng);
      if (proj.distKm < bestDistKm) {
        bestDistKm = proj.distKm;
        const segLenKm = cumKm[i + 1] - cumKm[i];
        bestKmFromStart = cumKm[i] + proj.t * segLenKm;
      }
    }

    if (bestDistKm <= baseThresholdKm) {
      // Endpoint guard: avoid falsely matching city-edge toll plazas sitting right behind pickup/drop
      const nearEndpoint = bestKmFromStart < 0.45 || totalRouteKm - bestKmFromStart < 0.45;
      if (nearEndpoint && bestDistKm > 0.18) {
        continue;
      }

      seenIds.add(plaza.id);
      rawMatches.push({
        ...plaza,
        kmFromStart: Number(bestKmFromStart.toFixed(1)),
        distanceToRouteKm: Number(bestDistKm.toFixed(3)),
      });
    }
  }

  // 2. Sort along route order
  rawMatches.sort((a, b) => a.kmFromStart - b.kmFromStart);

  // 3. Physical-gate & directional-twin duplicate suppression:
  //    - Within 1.5 km along route OR 1.0 km GPS distance (same physical gate), OR
  //    - Same non-empty NH number + identical verified Car rate within 4.0 km along route
  //      (catches split directional twin gates like Kaniminike & Sheshagirihalli on NH-275).
  const kept = [];
  const suppressedDuplicates = [];

  for (const candidate of rawMatches) {
    let mergedIdx = -1;
    let mergeReason = 'duplicate_physical_gate';
    for (let k = kept.length - 1; k >= 0; k--) {
      const existing = kept[k];
      const routeDeltaKm = Math.abs(candidate.kmFromStart - existing.kmFromStart);
      if (routeDeltaKm > 4.2) break; // sorted by kmFromStart
      const gpsDeltaKm = haversineKm(candidate.lat, candidate.lng, existing.lat, existing.lng);
      if (routeDeltaKm <= 1.5 || gpsDeltaKm <= 1.0) {
        mergedIdx = k;
        mergeReason = 'duplicate_physical_gate';
        break;
      }
      const sameNh =
        Boolean(candidate.nhNo) &&
        Boolean(existing.nhNo) &&
        String(candidate.nhNo).trim().toLowerCase() === String(existing.nhNo).trim().toLowerCase();
      const sameVerifiedCarRate =
        candidate.rates.car.status === 'VERIFIED' &&
        existing.rates.car.status === 'VERIFIED' &&
        candidate.rates.car.single !== null &&
        candidate.rates.car.single > 0 &&
        candidate.rates.car.single === existing.rates.car.single;
      if (sameNh && sameVerifiedCarRate && routeDeltaKm <= 4.0) {
        mergedIdx = k;
        mergeReason = 'directional_twin_plaza_same_nh';
        break;
      }
    }

    if (mergedIdx === -1) {
      kept.push(candidate);
    } else {
      const existing = kept[mergedIdx];
      if (comparePlazaPriority(candidate, existing, activeCategory) > 0) {
        suppressedDuplicates.push({
          keptId: candidate.id,
          keptName: candidate.name,
          suppressedId: existing.id,
          suppressedName: existing.name,
          reason: mergeReason,
        });
        kept[mergedIdx] = candidate;
      } else {
        suppressedDuplicates.push({
          keptId: existing.id,
          keptName: existing.name,
          suppressedId: candidate.id,
          suppressedName: candidate.name,
          reason: mergeReason,
        });
      }
    }
  }

  return { plazas: kept, suppressedDuplicates };
}

/**
 * Compute charge for a single analyzed plaza given category, journey type, and 24h return flag.
 */
function resolvePlazaCharge(plaza, category, isRoundTrip, isWithin24Hours, crossedBothWays) {
  const rateInfo = plaza.rates[category];
  if (!rateInfo || rateInfo.status !== 'VERIFIED' || rateInfo.single === null) {
    return {
      status: 'UNVERIFIED',
      rateApplied: null,
      singleRate: null,
      returnRate: null,
      rateType: 'unverified',
      unverifiedReason: rateInfo?.reason || 'missing_rate',
    };
  }

  if (!isRoundTrip || !crossedBothWays) {
    return {
      status: 'VERIFIED',
      rateApplied: rateInfo.single,
      singleRate: rateInfo.single,
      returnRate: rateInfo.return24h,
      rateType: 'single',
      unverifiedReason: null,
    };
  }

  if (isWithin24Hours && rateInfo.hasReturnPass) {
    return {
      status: 'VERIFIED',
      rateApplied: rateInfo.return24h,
      singleRate: rateInfo.single,
      returnRate: rateInfo.return24h,
      rateType: 'return_24h',
      unverifiedReason: null,
    };
  }

  return {
    status: 'VERIFIED',
    rateApplied: rateInfo.roundTrip2x,
    singleRate: rateInfo.single,
    returnRate: rateInfo.return24h,
    rateType: 'roundtrip_2x',
    unverifiedReason: null,
  };
}

/**
 * Primary route toll detection & calculation entry point.
 *
 * @param {Array} rawDatabase - The 1,674 toll plaza records (compact or raw JSON format)
 * @param {Object} options
 * @param {Array} [options.routeGeometry] - [lng, lat][] road polyline
 * @param {string} [options.encodedPolyline] - Google encoded polyline
 * @param {string} [options.routeProvider] - e.g. 'google_routes', 'osrm', 'verified_highway_network'
 * @param {Array} [options.returnGeometry] - Optional separate return leg polyline
 * @param {string} [options.returnEncodedPolyline] - Optional separate return leg encoded polyline
 * @param {string} [options.tripType='oneway'] - 'oneway' | 'roundtrip' | 'multiday' | 'airport' | 'local' | 'custom'
 * @param {string} [options.vehicleCategory] - 'car' | 'lcv' | 'bus' | 'multiaxle' | 'axle_4_6' | 'axle_7_plus' | 'hcm'
 * @param {string} [options.cabId] - SafarIndiaCabs cab ID (auto-mapped if vehicleCategory omitted)
 * @param {boolean} [options.isWithin24Hours=false] - True for same-day / <=24h return pass
 * @param {number} [options.tripDays=1] - Used as fallback to infer 24h return when isWithin24Hours not set
 * @param {Object} [options.adminOverrides] - Optional map { [tollplaza_id]: overrideObj }
 */
export function detectTollsAlongRoute(rawDatabase, options = {}) {
  const {
    routeGeometry,
    encodedPolyline,
    routeProvider = '',
    returnGeometry,
    returnEncodedPolyline,
    tripType = 'oneway',
    vehicleCategory,
    cabId,
    isWithin24Hours,
    tripDays = 1,
    adminOverrides = null,
  } = options;

  const activeCategory = mapCabToTollCategory(vehicleCategory || cabId || 'car');
  const normalizedTrip = String(tripType || 'oneway').toLowerCase();
  const isLocal = normalizedTrip === 'local';
  const isRoundTrip = normalizedTrip === 'roundtrip' || normalizedTrip === 'multiday';
  const effectiveWithin24h =
    typeof isWithin24Hours === 'boolean' ? isWithin24Hours : (isRoundTrip && Number(tripDays) <= 1);

  const dbCount = Array.isArray(rawDatabase) ? rawDatabase.length : 0;

  // Local city packages do not cross outstation highways
  if (isLocal) {
    return {
      success: true,
      source: 'local_package',
      verificationStatus: 'VERIFIED',
      hasUnverifiedPlazas: false,
      unverifiedPlazaCount: 0,
      unverifiedReason: null,
      vehicleCategory: activeCategory,
      vehicleCategoryLabel: VEHICLE_CATEGORY_LABELS[activeCategory] || 'Car',
      tripType: normalizedTrip,
      isRoundTrip: false,
      returnDiscountApplied: false,
      routeDistanceKm: 0,
      databaseRecordCount: dbCount,
      plazaCount: 0,
      verifiedPlazaCount: 0,
      duplicatesRemoved: 0,
      suppressedDuplicates: [],
      verifiedTotalToll: 0,
      tagCost: 0,
      cashCost: 0,
      lcvTagCost: 0,
      lcvCashCost: 0,
      busTagCost: 0,
      multiAxleTagCost: 0,
      plazas: [],
      tolls: [],
      totalsByCategory: buildEmptyCategoryTotals('VERIFIED'),
    };
  }

  // Validate actual route geometry (NEVER invent tolls without real road geometry!)
  const outboundPoints = normalizeRouteGeometry(routeGeometry, encodedPolyline);
  const geomCheck = validateRouteGeometry(outboundPoints, routeProvider);

  if (!geomCheck.valid || dbCount === 0) {
    const reason = dbCount === 0 ? 'toll_database_not_loaded' : geomCheck.reason;
    const message =
      dbCount === 0
        ? 'Toll database unavailable. Toll charges marked UNVERIFIED.'
        : geomCheck.message;

    return {
      success: false,
      source: 'unverified',
      verificationStatus: 'UNVERIFIED',
      hasUnverifiedPlazas: true,
      unverifiedPlazaCount: 0,
      unverifiedReason: message,
      unverifiedCode: reason,
      vehicleCategory: activeCategory,
      vehicleCategoryLabel: VEHICLE_CATEGORY_LABELS[activeCategory] || 'Car',
      tripType: normalizedTrip,
      isRoundTrip,
      returnDiscountApplied: false,
      routeDistanceKm: 0,
      databaseRecordCount: dbCount,
      plazaCount: 0,
      verifiedPlazaCount: 0,
      duplicatesRemoved: 0,
      suppressedDuplicates: [],
      verifiedTotalToll: 0,
      tagCost: 0,
      cashCost: 0,
      lcvTagCost: 0,
      lcvCashCost: 0,
      busTagCost: 0,
      multiAxleTagCost: 0,
      plazas: [],
      tolls: [],
      totalsByCategory: buildEmptyCategoryTotals('UNVERIFIED'),
    };
  }

  // Analyze database records (fast pass, <3ms for 1,674 records)
  const overridesMap = adminOverrides && typeof adminOverrides === 'object' ? adminOverrides : null;
  const analyzedPlazas = rawDatabase.map((rec) => {
    const id = Number(rec.id ?? rec.tollplaza_id);
    return analyzeTollRecord(rec, overridesMap ? overridesMap[id] || overridesMap[String(id)] || null : null);
  });

  // Detect outbound plazas
  const outboundMatch = matchLegPlazas(
    outboundPoints,
    analyzedPlazas,
    activeCategory,
    geomCheck.avgSegmentKm,
    geomCheck.totalKm
  );

  let combinedEntries = outboundMatch.plazas.map((p) => ({
    plaza: p,
    crossedBothWays: isRoundTrip,
    leg: isRoundTrip ? 'both' : 'outbound',
  }));
  const suppressedDuplicates = [...outboundMatch.suppressedDuplicates];

  // If separate return route geometry is provided for a round-trip, match return leg too without double-charging
  if (isRoundTrip && (returnGeometry || returnEncodedPolyline)) {
    const retPoints = normalizeRouteGeometry(returnGeometry, returnEncodedPolyline);
    const retCheck = validateRouteGeometry(retPoints, routeProvider);
    if (retCheck.valid) {
      // Mark outbound initially as outbound-only until matched on return
      combinedEntries = outboundMatch.plazas.map((p) => ({
        plaza: p,
        crossedBothWays: false,
        leg: 'outbound',
      }));
      const retMatch = matchLegPlazas(
        retPoints,
        analyzedPlazas,
        activeCategory,
        retCheck.avgSegmentKm,
        retCheck.totalKm
      );
      suppressedDuplicates.push(...retMatch.suppressedDuplicates);

      for (const rp of retMatch.plazas) {
        const existingEntry = combinedEntries.find(
          (e) =>
            e.plaza.id === rp.id ||
            haversineKm(e.plaza.lat, e.plaza.lng, rp.lat, rp.lng) <= 1.2
        );
        if (existingEntry) {
          existingEntry.crossedBothWays = true;
          existingEntry.leg = 'both';
        } else {
          combinedEntries.push({
            plaza: {
              ...rp,
              kmFromStart: Number((geomCheck.totalKm + rp.kmFromStart).toFixed(1)),
            },
            crossedBothWays: false,
            leg: 'return_only',
          });
        }
      }
    }
  }

  // Compute totals across ALL core categories in one pass (Car, LCV, Bus, Multi-Axle, etc.)
  const totalsByCategory = {};
  for (const cat of VEHICLE_CATEGORIES) {
    let verifiedSum = 0;
    let verifiedCount = 0;
    let unverifiedCount = 0;
    let anyReturnPassUsed = false;

    for (const entry of combinedEntries) {
      const charge = resolvePlazaCharge(
        entry.plaza,
        cat,
        isRoundTrip,
        effectiveWithin24h,
        entry.crossedBothWays
      );
      if (charge.status === 'VERIFIED' && charge.rateApplied !== null) {
        verifiedSum += charge.rateApplied;
        verifiedCount += 1;
        if (charge.rateType === 'return_24h') anyReturnPassUsed = true;
      } else {
        unverifiedCount += 1;
      }
    }

    const catStatus =
      unverifiedCount === 0
        ? 'VERIFIED'
        : verifiedCount > 0
          ? 'PARTIALLY_VERIFIED'
          : 'UNVERIFIED';

    totalsByCategory[cat] = {
      category: cat,
      label: VEHICLE_CATEGORY_LABELS[cat],
      verifiedTotal: verifiedSum,
      verifiedCount,
      unverifiedCount,
      totalPlazas: combinedEntries.length,
      returnDiscountApplied: anyReturnPassUsed,
      status: catStatus,
    };
  }

  // Build detailed itemized plaza list for the active vehicle category + all category rates attached
  const detailedPlazas = combinedEntries.map((entry) => {
    const p = entry.plaza;
    const activeCharge = resolvePlazaCharge(
      p,
      activeCategory,
      isRoundTrip,
      effectiveWithin24h,
      entry.crossedBothWays
    );

    const ratesByCategory = {};
    for (const cat of ['car', 'lcv', 'bus', 'multiaxle']) {
      ratesByCategory[cat] = resolvePlazaCharge(
        p,
        cat,
        isRoundTrip,
        effectiveWithin24h,
        entry.crossedBothWays
      );
    }

    return {
      id: p.id,
      code: p.code,
      name: p.name,
      nhNo: p.nhNo,
      road: p.nhNo ? `NH-${String(p.nhNo).replace(/^NH[-\s]*/i, '')}` : (p.projectType || 'State Highway'),
      state: p.state,
      location: p.location,
      lat: p.lat,
      lng: p.lng,
      kmFromStart: p.kmFromStart,
      distanceToRouteKm: p.distanceToRouteKm,
      dataSource: p.source,
      dataConfidence: p.confidence,
      isClosedLoop: p.isClosedLoop,
      leg: entry.leg,
      status: activeCharge.status,
      unverifiedReason: activeCharge.unverifiedReason,
      rateType: activeCharge.rateType,
      rateApplied: activeCharge.rateApplied,
      singleRate: activeCharge.singleRate,
      returnRate: activeCharge.returnRate,
      // Backwards-compatible aliases used by existing components
      tagCost: activeCharge.rateApplied ?? 0,
      cashCost: activeCharge.rateApplied !== null ? activeCharge.rateApplied * 2 : 0,
      lcvTagCost: ratesByCategory.lcv.rateApplied,
      busTagCost: ratesByCategory.bus.rateApplied,
      multiAxleTagCost: ratesByCategory.multiaxle.rateApplied,
      ratesByCategory,
    };
  });

  const activeTotals = totalsByCategory[activeCategory];
  const carTotals = totalsByCategory.car;
  const lcvTotals = totalsByCategory.lcv;
  const busTotals = totalsByCategory.bus;
  const maTotals = totalsByCategory.multiaxle;

  const unverifiedReason =
    activeTotals.unverifiedCount > 0
      ? `${activeTotals.unverifiedCount} detected toll plaza${activeTotals.unverifiedCount > 1 ? 's have' : ' has'} unverified ${VEHICLE_CATEGORY_LABELS[activeCategory]} rates (not guessed or counted as ₹0).`
      : null;

  return {
    success: true,
    source: 'safarindiacabs_db',
    verificationStatus: activeTotals.status,
    hasUnverifiedPlazas: activeTotals.unverifiedCount > 0,
    unverifiedPlazaCount: activeTotals.unverifiedCount,
    unverifiedReason,
    unverifiedCode: activeTotals.unverifiedCount > 0 ? 'partial_missing_plaza_rates' : null,
    vehicleCategory: activeCategory,
    vehicleCategoryLabel: VEHICLE_CATEGORY_LABELS[activeCategory],
    tripType: normalizedTrip,
    isRoundTrip,
    returnDiscountApplied: activeTotals.returnDiscountApplied,
    routeDistanceKm: Number(geomCheck.totalKm.toFixed(1)),
    databaseRecordCount: dbCount,
    plazaCount: detailedPlazas.length,
    verifiedPlazaCount: activeTotals.verifiedCount,
    duplicatesRemoved: suppressedDuplicates.length,
    suppressedDuplicates,
    verifiedTotalToll: activeTotals.verifiedTotal,
    // Car & vehicle category top-level totals (for backwards compatibility with CabSelector/FareEngine)
    tagCost: carTotals.verifiedTotal,
    cashCost: carTotals.verifiedTotal * 2,
    lcvTagCost: lcvTotals.verifiedTotal,
    lcvCashCost: lcvTotals.verifiedTotal * 2,
    busTagCost: busTotals.verifiedTotal,
    multiAxleTagCost: maTotals.verifiedTotal,
    plazas: detailedPlazas,
    tolls: detailedPlazas,
    totalsByCategory,
  };
}

function buildEmptyCategoryTotals(status) {
  const out = {};
  for (const cat of VEHICLE_CATEGORIES) {
    out[cat] = {
      category: cat,
      label: VEHICLE_CATEGORY_LABELS[cat],
      verifiedTotal: 0,
      verifiedCount: 0,
      unverifiedCount: 0,
      totalPlazas: 0,
      returnDiscountApplied: false,
      status,
    };
  }
  return out;
}

/**
 * Full database audit for the Admin Toll Management dashboard.
 * Computes exact statistics across all 1,674 plazas including GPS gaps, missing rates,
 * closed-loop plazas, and physical proximity duplicate clusters (< 500m).
 */
export function computeTollDatabaseAudit(rawDatabase, adminOverrides = null) {
  const overridesMap = adminOverrides && typeof adminOverrides === 'object' ? adminOverrides : null;
  const analyzed = (rawDatabase || []).map((rec) => {
    const id = Number(rec.id ?? rec.tollplaza_id);
    return analyzeTollRecord(rec, overridesMap ? overridesMap[id] || overridesMap[String(id)] || null : null);
  });

  // Detect proximity duplicate clusters (< 0.5 km apart) using spatial grid buckets (~0.01 deg)
  const buckets = new Map();
  for (const p of analyzed) {
    if (p.gpsStatus !== 'VERIFIED') continue;
    const gx = Math.floor(p.lat * 100);
    const gy = Math.floor(p.lng * 100);
    const key = `${gx}_${gy}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(p);
  }

  const duplicateIds = new Set();
  const duplicatePairs = [];
  const checkedPairKeys = new Set();

  for (const p of analyzed) {
    if (p.gpsStatus !== 'VERIFIED') continue;
    const gx = Math.floor(p.lat * 100);
    const gy = Math.floor(p.lng * 100);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = buckets.get(`${gx + dx}_${gy + dy}`);
        if (!list) continue;
        for (const other of list) {
          if (other.id <= p.id) continue;
          const pairKey = `${p.id}_${other.id}`;
          if (checkedPairKeys.has(pairKey)) continue;
          checkedPairKeys.add(pairKey);
          const distKm = haversineKm(p.lat, p.lng, other.lat, other.lng);
          if (distKm <= 0.5) {
            duplicateIds.add(p.id);
            duplicateIds.add(other.id);
            duplicatePairs.push({
              idA: p.id,
              nameA: p.name,
              idB: other.id,
              nameB: other.name,
              distanceMeters: Math.round(distKm * 1000),
            });
          }
        }
      }
    }
  }

  const stateCounts = {};
  let nhaiCount = 0;
  let stateSourceCount = 0;
  let verifiedGpsCount = 0;
  let missingGpsCount = 0;
  let invalidGpsCount = 0;
  let verifiedCarCount = 0;
  let unverifiedCarCount = 0;
  let verifiedLcvCount = 0;
  let verifiedBusCount = 0;
  let verifiedMultiAxleCount = 0;
  let closedLoopCount = 0;
  let inactiveCount = 0;
  let overrideCount = 0;

  const annotatedRecords = analyzed.map((p) => {
    const isNearDuplicate = duplicateIds.has(p.id);
    if (p.source === 'nhai') nhaiCount++;
    else stateSourceCount++;

    if (p.gpsStatus === 'VERIFIED') verifiedGpsCount++;
    else if (p.gpsReason === 'missing_gps') missingGpsCount++;
    else invalidGpsCount++;

    if (p.rates.car.status === 'VERIFIED') verifiedCarCount++;
    else unverifiedCarCount++;
    if (p.rates.lcv.status === 'VERIFIED') verifiedLcvCount++;
    if (p.rates.bus.status === 'VERIFIED') verifiedBusCount++;
    if (p.rates.multiaxle.status === 'VERIFIED') verifiedMultiAxleCount++;

    if (p.isClosedLoop) closedLoopCount++;
    if (!p.active) inactiveCount++;
    if (p.hasOverride) overrideCount++;

    stateCounts[p.state] = (stateCounts[p.state] || 0) + 1;

    return {
      ...p,
      isNearDuplicate,
    };
  });

  const states = Object.entries(stateCounts)
    .map(([state, count]) => ({ state, count }))
    .sort((a, b) => a.state.localeCompare(b.state));

  return {
    summary: {
      totalRecords: analyzed.length,
      activeCount: analyzed.length - inactiveCount,
      inactiveCount,
      nhaiCount,
      stateSourceCount,
      verifiedGpsCount,
      missingGpsCount,
      invalidGpsCount,
      unverifiedGpsTotal: missingGpsCount + invalidGpsCount,
      verifiedCarCount,
      unverifiedCarCount,
      verifiedLcvCount,
      unverifiedLcvCount: analyzed.length - verifiedLcvCount,
      verifiedBusCount,
      unverifiedBusCount: analyzed.length - verifiedBusCount,
      verifiedMultiAxleCount,
      unverifiedMultiAxleCount: analyzed.length - verifiedMultiAxleCount,
      closedLoopCount,
      duplicateClusterPairs: duplicatePairs.length,
      duplicateAffectedPlazas: duplicateIds.size,
      overrideCount,
    },
    states,
    duplicatePairs,
    records: annotatedRecords,
  };
}

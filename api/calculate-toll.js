/**
 * SafarIndiaCabs — Secure Multi-Layer Live Toll API Serverless Endpoint (/api/calculate-toll)
 *
 * 3-Tier Live Toll Resolution Strategy:
 * 1. Primary: TollGuru API v2 (Google Maps Encoded Polyline -> complete-polyline-from-mapping-service)
 * 2. Secondary: TollGuru API v2 (Origin-Destination Coordinates / Addresses -> origin-destination-waypoints)
 * 3. Automatic Live Layer-2 Fallback: Google Maps Routes API v2 (extraComputations: ['TOLLS'] + IN_FASTAG)
 *    whenever TollGuru quota is exhausted (403/429) or temporarily unavailable, with strict per-km sanity
 *    validation so anomalous upstream spikes never inflate customer fares.
 *
 * Security:
 * - Reads TOLLGURU_API_KEY and GOOGLE_MAPS_API_KEY strictly from server-side process.env.
 * - Uses hardcoded allowlisted upstream API URLs only (zero SSRF risk).
 * - Validates and bounds all request inputs (polyline, coordinates, addresses, tripType, vehicleType).
 * - Protects upstream quota via 6-hour in-memory TTL caching and per-IP rate limiting.
 */

import {
  applySecurityHeaders,
  enforceJsonBodySize
} from '../lib/apiSecurity.js';

const TOLLGURU_POLYLINE_URL =
  'https://apis.tollguru.com/toll/v2/complete-polyline-from-mapping-service';
const TOLLGURU_OD_URL =
  'https://apis.tollguru.com/toll/v2/origin-destination-waypoints';
const GOOGLE_ROUTES_API_URL =
  'https://routes.googleapis.com/directions/v2:computeRoutes';

const FETCH_TIMEOUT_MS = 12000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours — protects daily API quota
const QUOTA_COOLDOWN_MS = 3 * 60 * 1000; // 3-minute circuit breaker after TollGuru quota exhaustion
const MAX_CACHE_ENTRIES = 400;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 45;
const NHAI_LCV_MULTIPLIER = 1.65;

const VALID_TRIP_TYPES = new Set([
  'oneway',
  'roundtrip',
  'local',
  'airport',
  'multiday',
  'custom'
]);

const tollCache = new Map();
const ipRateBuckets = new Map();
let tollGuruQuotaCooldownUntil = 0;

function cleanEnvValue(val) {
  if (!val || typeof val !== 'string') return '';
  return val
    .replace(/[\u0000-\u001F\u007F-\u009F\u00A0\u200B-\u200F\uFEFF]/g, '')
    .replace(/^['"`]+|['"`]+$/g, '')
    .trim();
}

function getClientIp(req) {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return String(req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

function checkRateLimit(ip) {
  const now = Date.now();
  const bucket = ipRateBuckets.get(ip);
  if (!bucket || now - bucket.windowStart > RATE_LIMIT_WINDOW_MS) {
    ipRateBuckets.set(ip, { windowStart: now, count: 1 });
    return true;
  }
  if (bucket.count >= RATE_LIMIT_MAX_REQUESTS) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function getCachedValue(key) {
  const hit = tollCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    tollCache.delete(key);
    return null;
  }
  return hit.data;
}

function setCachedValue(key, data) {
  if (tollCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = tollCache.keys().next().value;
    if (oldestKey) tollCache.delete(oldestKey);
  }
  tollCache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

function mapToTollGuruVehicleType(vehicleType, cabId) {
  const rawVeh = String(vehicleType || '').trim();
  if (rawVeh === '2AxlesLCV') return '2AxlesLCV';
  if (rawVeh === '2AxlesAuto') return '2AxlesAuto';

  const normalizedCab = String(cabId || '').trim().toLowerCase();
  if (
    normalizedCab.includes('tempo') ||
    normalizedCab.includes('minibus') ||
    normalizedCab.includes('traveller') ||
    normalizedCab.includes('lcv')
  ) {
    return '2AxlesLCV';
  }
  return '2AxlesAuto';
}

function sanitizeCoords(raw, explicitLat, explicitLng) {
  const latRaw = explicitLat ?? raw?.lat ?? raw?.latitude;
  const lngRaw = explicitLng ?? raw?.lng ?? raw?.longitude;
  if (latRaw === undefined || latRaw === null || lngRaw === undefined || lngRaw === null) {
    return null;
  }
  if (String(latRaw).trim() === '' || String(lngRaw).trim() === '') {
    return null;
  }
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180 ||
    (lat === 0 && lng === 0)
  ) {
    return null;
  }
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}

function sanitizeAddress(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 300);
}

function sanitizePolyline(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (trimmed.length < 6 || trimmed.length > 40000) return '';
  return trimmed;
}

function parseIsoTimestamp(dateStr, timeStr, isoFallback) {
  if (typeof isoFallback === 'string' && isoFallback.trim()) {
    const dt = new Date(isoFallback.trim());
    if (Number.isFinite(dt.getTime())) return dt.toISOString();
  }
  const cleanDate = typeof dateStr === 'string' ? dateStr.trim() : '';
  if (!cleanDate || !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return '';

  let hours = 9;
  let minutes = 0;
  if (typeof timeStr === 'string' && timeStr.trim()) {
    const match12 = timeStr.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    const match24 = timeStr.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (match12) {
      hours = Number(match12[1]) % 12;
      if (match12[3].toUpperCase() === 'PM') hours += 12;
      minutes = Number(match12[2]);
    } else if (match24) {
      hours = Number(match24[1]);
      minutes = Number(match24[2]);
    }
  }
  const hh = String(Math.min(23, Math.max(0, hours))).padStart(2, '0');
  const mm = String(Math.min(59, Math.max(0, minutes))).padStart(2, '0');
  const dt = new Date(`${cleanDate}T${hh}:${mm}:00+05:30`);
  return Number.isFinite(dt.getTime()) ? dt.toISOString() : '';
}

function parseNumericCost(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

function isQuotaOrAuthRejection(res) {
  if (!res) return { quota: false, auth: false };
  const status = Number(res.status || 0);
  const rawMsg = String(
    res.data?.value || res.data?.message || res.data?.error || res.rawSnippet || ''
  ).toLowerCase();
  const isQuota =
    status === 429 ||
    (status === 403 &&
      (rawMsg.includes('quota') ||
        rawMsg.includes('exceeded') ||
        rawMsg.includes('limit') ||
        rawMsg.includes('upgrade') ||
        rawMsg.includes('plan') ||
        rawMsg.includes('trial') ||
        rawMsg.includes('credit')));
  const isAuth = status === 401 || (status === 403 && !isQuota);
  return { quota: isQuota, auth: isAuth };
}

/**
 * Extract FASTag & Cash toll costs defensively across TollGuru v2 response variants:
 * - Polyline endpoint: `{ summary, route: { hasTolls, costs: { tag, cash, ... }, tolls: [...] } }`
 * - Origin-Destination endpoint: `{ summary, routes: [{ summary: { hasTolls }, costs: { tag, cash, ... }, tolls: [...] }] }`
 * - Toll-free routes: `summary.hasTolls === false` or `route.hasTolls === false` -> valid `₹0`
 */
function parseTollGuruResponse(jsonData) {
  if (!jsonData || typeof jsonData !== 'object') {
    return null;
  }

  if (jsonData.status === 'ERROR' || jsonData.error || jsonData.code === 'INPUT_ERROR') {
    return null;
  }

  const summaryObj =
    jsonData.summary && typeof jsonData.summary === 'object' ? jsonData.summary : null;
  const currency = String(summaryObj?.currency || 'INR').toUpperCase();

  let routeObj = null;
  if (jsonData.route && typeof jsonData.route === 'object') {
    routeObj = jsonData.route;
  } else if (Array.isArray(jsonData.routes) && jsonData.routes.length > 0) {
    routeObj =
      jsonData.routes.find((r) => r && typeof r === 'object' && r.costs) ||
      jsonData.routes[0];
  }

  if (!routeObj) {
    if (summaryObj?.hasTolls === false) {
      return {
        hasTolls: false,
        tagCost: 0,
        cashCost: 0,
        currency,
        tolls: []
      };
    }
    return null;
  }

  const routeSummary =
    routeObj.summary && typeof routeObj.summary === 'object' ? routeObj.summary : null;
  const explicitNoTolls =
    routeObj.hasTolls === false ||
    routeSummary?.hasTolls === false ||
    summaryObj?.hasTolls === false;

  // Filter out non-highway municipal / MCD / state / border / green / entry taxes so manual State Tax is never double-counted
  const NON_HIGHWAY_TAX_PATTERN =
    /\b(mcd|municipal|green\s*tax|border\s*tax|state\s*tax|entry\s*tax|city\s*entry|environment\s*comp|ecc|delhi\s*entry|noida\s*entry|state\s*border)\b/i;

  const rawTolls = Array.isArray(routeObj.tolls) ? routeObj.tolls : [];
  let excludedNonHighwayTag = 0;
  let excludedNonHighwayCash = 0;

  const tolls = rawTolls
    .slice(0, 40)
    .map((t) => {
      const name = String(t?.name || t?.start?.name || t?.road || 'Toll Plaza').trim();
      const roadLabel = String(t?.road || '').trim();
      const tTag = parseNumericCost(t?.tagCost ?? t?.tagPriCost ?? t?.cashCost) ?? 0;
      const tCash = parseNumericCost(t?.cashCost ?? t?.tagCost) ?? tTag;
      if (NON_HIGHWAY_TAX_PATTERN.test(`${name} ${roadLabel}`)) {
        excludedNonHighwayTag += tTag;
        excludedNonHighwayCash += tCash;
        return null;
      }
      return { name, tagCost: tTag, cashCost: tCash };
    })
    .filter((t) => Boolean(t && t.name.length > 0));

  const costs = routeObj.costs && typeof routeObj.costs === 'object' ? routeObj.costs : {};

  const tagCandidate =
    parseNumericCost(costs.tag) ??
    parseNumericCost(costs.tagAndCash) ??
    parseNumericCost(costs.minimumTollCost) ??
    parseNumericCost(costs.cash);

  const cashCandidate =
    parseNumericCost(costs.cash) ??
    parseNumericCost(costs.maximumTollCost) ??
    parseNumericCost(costs.tag) ??
    tagCandidate;

  const summedPlazaTag = tolls.reduce((acc, item) => acc + item.tagCost, 0);
  const summedPlazaCash = tolls.reduce((acc, item) => acc + item.cashCost, 0);

  const rawTagCost =
    tagCandidate !== null
      ? Math.max(0, tagCandidate - excludedNonHighwayTag)
      : summedPlazaTag > 0
      ? summedPlazaTag
      : 0;
  const tagCost =
    summedPlazaTag > 0 && rawTagCost > summedPlazaTag ? summedPlazaTag : rawTagCost;

  const rawCashCost =
    cashCandidate !== null
      ? Math.max(0, cashCandidate - excludedNonHighwayCash)
      : summedPlazaCash > 0
      ? summedPlazaCash
      : tagCost;
  const cashCost = Math.max(tagCost, rawCashCost);

  if (explicitNoTolls && tagCost === 0 && cashCost === 0) {
    return {
      hasTolls: false,
      tagCost: 0,
      cashCost: 0,
      currency,
      tolls: []
    };
  }

  const hasValidStructure =
    routeObj.costs !== undefined ||
    routeObj.hasTolls !== undefined ||
    routeSummary?.hasTolls !== undefined ||
    summaryObj?.hasTolls !== undefined ||
    Array.isArray(routeObj.tolls);

  if (!hasValidStructure) {
    return null;
  }

  return {
    hasTolls: Boolean(
      routeObj.hasTolls ??
        routeSummary?.hasTolls ??
        summaryObj?.hasTolls ??
        (tagCost > 0 || cashCost > 0 || tolls.length > 0)
    ),
    tagCost,
    cashCost,
    currency,
    tolls
  };
}

function extractUpstreamErrorSummary(res) {
  if (!res) return 'no_response';
  const d = res.data;
  if (d && typeof d === 'object') {
    const code = d.code || d.status || '';
    const msg = d.value || d.message || d.error || '';
    if (code || msg) {
      return `${res.status}:${String(code).slice(0, 40)}:${String(msg).slice(0, 140)}`;
    }
  }
  return `${res.status}:${String(res.error || res.rawSnippet || 'unknown').slice(0, 140)}`;
}

async function fetchJsonWithTimeout(url, headers, payload, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return {
      ok: response.ok,
      status: response.status,
      data: json,
      rawSnippet: !json && text ? text.slice(0, 140) : ''
    };
  } catch (err) {
    return {
      ok: false,
      status: err?.name === 'AbortError' ? 504 : 502,
      data: null,
      error: err?.message || 'Network error'
    };
  } finally {
    clearTimeout(timer);
  }
}

async function computeSingleLegTollGuru({
  apiKey,
  polyline,
  fromAddress,
  toAddress,
  fromCoords,
  toCoords,
  vehicleType,
  departureTime
}) {
  let limitReached = false;
  let authFailed = false;
  let lastStatus = 0;
  const diagnostics = [];
  const headers = { 'x-api-key': apiKey };

  // 1. Primary Method: Complete Polyline from Google Maps (TollGuru API v2 schema)
  if (polyline) {
    try {
      const polyPayload = {
        mapProvider: 'google',
        source: 'gmaps',
        polyline,
        vehicle: { type: vehicleType },
        ...(departureTime ? { departure_time: departureTime } : {})
      };
      const polyRes = await fetchJsonWithTimeout(
        TOLLGURU_POLYLINE_URL,
        headers,
        polyPayload,
        FETCH_TIMEOUT_MS
      );
      lastStatus = polyRes.status;
      const rejection = isQuotaOrAuthRejection(polyRes);
      if (rejection.quota) limitReached = true;
      if (rejection.auth) authFailed = true;

      if (polyRes.ok && polyRes.data) {
        const parsed = parseTollGuruResponse(polyRes.data);
        if (parsed) {
          return { success: true, endpointUsed: 'polyline', ...parsed };
        }
        diagnostics.push(`polyline_parse_failed:${extractUpstreamErrorSummary(polyRes)}`);
      } else {
        diagnostics.push(`polyline:${extractUpstreamErrorSummary(polyRes)}`);
      }
    } catch (err) {
      diagnostics.push(`polyline_throw:${String(err?.message || 'error').slice(0, 80)}`);
    }
  }

  // 2. Automatic Secondary Fallback: Origin-Destination Coordinates (skip if quota/auth rejected)
  if (!limitReached && !authFailed && fromCoords && toCoords) {
    try {
      const odCoordsPayload = {
        from: { lat: fromCoords.lat, lng: fromCoords.lng },
        to: { lat: toCoords.lat, lng: toCoords.lng },
        serviceProvider: 'gmaps',
        vehicle: { type: vehicleType },
        ...(departureTime ? { departure_time: departureTime } : {})
      };
      const odCoordsRes = await fetchJsonWithTimeout(
        TOLLGURU_OD_URL,
        headers,
        odCoordsPayload,
        FETCH_TIMEOUT_MS
      );
      lastStatus = odCoordsRes.status;
      const rejection = isQuotaOrAuthRejection(odCoordsRes);
      if (rejection.quota) limitReached = true;
      if (rejection.auth) authFailed = true;

      if (odCoordsRes.ok && odCoordsRes.data) {
        const parsed = parseTollGuruResponse(odCoordsRes.data);
        if (parsed) {
          return { success: true, endpointUsed: 'origin_destination_coords', ...parsed };
        }
        diagnostics.push(`od_coords_parse_failed:${extractUpstreamErrorSummary(odCoordsRes)}`);
      } else {
        diagnostics.push(`od_coords:${extractUpstreamErrorSummary(odCoordsRes)}`);
      }
    } catch (err) {
      diagnostics.push(`od_coords_throw:${String(err?.message || 'error').slice(0, 80)}`);
    }
  }

  // 3. Tertiary Fallback: Origin-Destination Full Address Strings (skip if quota/auth rejected)
  if (!limitReached && !authFailed && fromAddress && toAddress) {
    try {
      const odAddressPayload = {
        from: { address: fromAddress },
        to: { address: toAddress },
        serviceProvider: 'gmaps',
        vehicle: { type: vehicleType },
        ...(departureTime ? { departure_time: departureTime } : {})
      };
      const odAddrRes = await fetchJsonWithTimeout(
        TOLLGURU_OD_URL,
        headers,
        odAddressPayload,
        FETCH_TIMEOUT_MS
      );
      lastStatus = odAddrRes.status;
      const rejection = isQuotaOrAuthRejection(odAddrRes);
      if (rejection.quota) limitReached = true;
      if (rejection.auth) authFailed = true;

      if (odAddrRes.ok && odAddrRes.data) {
        const parsed = parseTollGuruResponse(odAddrRes.data);
        if (parsed) {
          return { success: true, endpointUsed: 'origin_destination_address', ...parsed };
        }
        diagnostics.push(`od_addr_parse_failed:${extractUpstreamErrorSummary(odAddrRes)}`);
      } else {
        diagnostics.push(`od_addr:${extractUpstreamErrorSummary(odAddrRes)}`);
      }
    } catch (err) {
      diagnostics.push(`od_addr_throw:${String(err?.message || 'error').slice(0, 80)}`);
    }
  }

  return {
    success: false,
    limitReached,
    authFailed,
    status: lastStatus,
    diagnostics,
    tagCost: 0,
    cashCost: 0,
    tolls: []
  };
}

/**
 * Extract INR FASTag toll cleanly from Google Routes API v2 route object without double-summing
 * multiple price entries and with strict Indian NHAI per-km sanity bounds.
 */
function parseGoogleRoutesInrPrices(prices) {
  if (!Array.isArray(prices) || prices.length === 0) return { minInr: 0, maxInr: 0 };
  const inrValues = [];
  for (const item of prices) {
    if (item && String(item.currencyCode || '').toUpperCase() === 'INR') {
      const units = Number(item.units || 0);
      const nanos = Number(item.nanos || 0) / 1e9;
      const total = (Number.isFinite(units) ? units : 0) + (Number.isFinite(nanos) ? nanos : 0);
      if (total > 0) inrValues.push(Math.round(total));
    }
  }
  if (inrValues.length === 0) return { minInr: 0, maxInr: 0 };
  return {
    minInr: Math.min(...inrValues),
    maxInr: Math.max(...inrValues)
  };
}

function extractSaneGoogleRouteToll(routeObj) {
  const distMeters = Number(routeObj?.distanceMeters || 0);
  const distanceKm = Number.isFinite(distMeters) && distMeters > 0 ? Math.max(5, Math.round(distMeters / 1000)) : 200;

  let { minInr, maxInr } = parseGoogleRoutesInrPrices(
    routeObj?.travelAdvisory?.tollInfo?.estimatedPrice
  );

  if (minInr <= 0 && Array.isArray(routeObj?.legs) && routeObj.legs.length > 0) {
    let legsMin = 0;
    let legsMax = 0;
    for (const leg of routeObj.legs) {
      const parsedLeg = parseGoogleRoutesInrPrices(leg?.travelAdvisory?.tollInfo?.estimatedPrice);
      legsMin += parsedLeg.minInr;
      legsMax += parsedLeg.maxInr;
    }
    minInr = legsMin;
    maxInr = legsMax;
  }

  // Indian highway FASTag sanity cap: even India's costliest expressway (Yamuna Expwy) is ~₹2.95/km.
  // Reject extreme anomalous spikes (e.g., ₹1,290 on a 250 km NH-44 corridor).
  const maxSaneOneWayCarToll = Math.min(8500, Math.max(260, Math.round(distanceKm * 2.95)));
  if (minInr > maxSaneOneWayCarToll) {
    return null;
  }

  return {
    hasTolls: minInr > 0,
    tagCost: Math.max(0, minInr),
    cashCost: maxInr > minInr ? maxInr : minInr,
    distanceKm
  };
}

/**
 * Layer-2 Live Fallback: Google Maps Routes API v2 (TOLLS + IN_FASTAG)
 */
async function computeSingleLegGoogleRoutes({
  googleMapsApiKey,
  fromCoords,
  toCoords,
  fromAddress,
  toAddress
}) {
  if (!googleMapsApiKey) return { success: false };
  if (!(fromCoords && toCoords) && !(fromAddress && toAddress)) return { success: false };

  const origin = fromCoords
    ? { location: { latLng: { latitude: fromCoords.lat, longitude: fromCoords.lng } } }
    : { address: fromAddress };
  const destination = toCoords
    ? { location: { latLng: { latitude: toCoords.lat, longitude: toCoords.lng } } }
    : { address: toAddress };

  const buildPayload = (includeFastag) => ({
    origin,
    destination,
    travelMode: 'DRIVE',
    routingPreference: 'TRAFFIC_AWARE',
    extraComputations: ['TOLLS'],
    computeAlternativeRoutes: true,
    routeModifiers: {
      vehicleInfo: { emissionType: 'GASOLINE' },
      ...(includeFastag ? { tollPasses: ['IN_FASTAG'] } : {})
    }
  });

  const headers = {
    'X-Goog-Api-Key': googleMapsApiKey,
    'X-Goog-FieldMask':
      'routes.duration,routes.distanceMeters,routes.travelAdvisory.tollInfo,routes.travelAdvisory.tollInfo.estimatedPrice,routes.legs.travelAdvisory.tollInfo,routes.legs.travelAdvisory.tollInfo.estimatedPrice'
  };

  let res = await fetchJsonWithTimeout(
    GOOGLE_ROUTES_API_URL,
    headers,
    buildPayload(true),
    FETCH_TIMEOUT_MS
  );
  if (!res.ok && res.status === 400) {
    res = await fetchJsonWithTimeout(
      GOOGLE_ROUTES_API_URL,
      headers,
      buildPayload(false),
      FETCH_TIMEOUT_MS
    );
  }
  if (!res.ok || !Array.isArray(res.data?.routes) || res.data.routes.length === 0) {
    return { success: false, status: res.status };
  }

  // Pick Smart Best-Value highway route (lowest toll within +35 mins & +12% distance of fastest)
  const parseDurSec = (d) => {
    const m = typeof d === 'string' ? d.match(/^(\d+(?:\.\d+)?)s$/) : null;
    return m ? Number(m[1]) : 0;
  };
  const fastestRoute = res.data.routes[0];
  const fastestParsed = extractSaneGoogleRouteToll(fastestRoute);
  const fastestDurSec = parseDurSec(fastestRoute?.duration);
  let chosen = fastestParsed;

  if (fastestParsed && res.data.routes.length > 1) {
    for (let i = 1; i < res.data.routes.length; i++) {
      const candRoute = res.data.routes[i];
      const candParsed = extractSaneGoogleRouteToll(candRoute);
      if (!candParsed || candParsed.tagCost <= 0) continue;
      const candDurSec = parseDurSec(candRoute?.duration);
      const withinTime = fastestDurSec <= 0 || candDurSec <= fastestDurSec + 35 * 60;
      const withinDist = candParsed.distanceKm <= Math.round(fastestParsed.distanceKm * 1.12);
      if (
        withinTime &&
        withinDist &&
        fastestParsed.tagCost - candParsed.tagCost >= 50 &&
        candParsed.tagCost < chosen.tagCost
      ) {
        chosen = candParsed;
      }
    }
  }

  const parsed = chosen;
  if (!parsed) {
    return { success: false, status: 200 };
  }

  // If Google returned ₹0 on a long intercity route (>90 km), Google may lack toll coverage on that stretch;
  // don't falsely overwrite with ₹0 — let the 2026 NHAI corridor/plaza engine handle it.
  if (parsed.tagCost === 0 && parsed.distanceKm > 90) {
    return { success: false, status: 200 };
  }

  return {
    success: true,
    endpointUsed: 'google_routes_v2',
    hasTolls: parsed.hasTolls,
    tagCost: parsed.tagCost,
    cashCost: parsed.cashCost,
    currency: 'INR',
    tolls: []
  };
}

function finalizeTripTollResult({
  outbound,
  source,
  tripType,
  vehicleType,
  isWithin24Hours,
  tollGuruQuotaFallback
}) {
  const baseTag = Math.max(0, Math.round(Number(outbound.tagCost || 0)));
  const baseCash = Math.max(baseTag, Math.round(Number(outbound.cashCost || baseTag)));

  let totalTag = baseTag;
  let totalCash = baseCash;
  let returnTag = 0;
  let returnDiscountApplied = false;

  if (tripType === 'roundtrip') {
    returnTag = isWithin24Hours ? Math.round(baseTag * 0.5) : baseTag;
    totalTag = baseTag + returnTag;
    totalCash = baseCash + baseCash;
    returnDiscountApplied = Boolean(isWithin24Hours && baseTag > 0);
  }

  // Apply vehicle category scaling (Google Routes always returns 2AxlesAuto Car rate)
  const carTag =
    source === 'tollguru' && vehicleType === '2AxlesLCV'
      ? Math.round(totalTag / NHAI_LCV_MULTIPLIER)
      : totalTag;
  const carCash =
    source === 'tollguru' && vehicleType === '2AxlesLCV'
      ? Math.round(totalCash / NHAI_LCV_MULTIPLIER)
      : totalCash;

  const finalTagCost =
    source === 'google_routes' && vehicleType === '2AxlesLCV'
      ? Math.round(totalTag * NHAI_LCV_MULTIPLIER)
      : totalTag;
  const finalCashCost =
    source === 'google_routes' && vehicleType === '2AxlesLCV'
      ? Math.round(totalCash * NHAI_LCV_MULTIPLIER)
      : totalCash;

  const lcvTagCost =
    vehicleType === '2AxlesLCV'
      ? finalTagCost
      : Math.round(carTag * NHAI_LCV_MULTIPLIER);
  const lcvCashCost =
    vehicleType === '2AxlesLCV'
      ? finalCashCost
      : Math.round(carCash * NHAI_LCV_MULTIPLIER);

  return {
    success: true,
    source,
    endpointUsed: outbound.endpointUsed,
    tripType,
    vehicleType,
    hasTolls: outbound.hasTolls,
    tagCost: finalTagCost,
    cashCost: finalCashCost,
    outboundTagCost: baseTag,
    returnTagCost: returnTag,
    lcvTagCost,
    lcvCashCost,
    currency: outbound.currency || 'INR',
    tolls: Array.isArray(outbound.tolls) ? outbound.tolls : [],
    plazaCount: Array.isArray(outbound.tolls) ? outbound.tolls.length : 0,
    limitReached: Boolean(tollGuruQuotaFallback),
    returnDiscountApplied,
    note: returnDiscountApplied
      ? 'Includes 24-hour FASTag return-journey concession on return tolls.'
      : ''
  };
}

export default async function handler(req, res) {
  applySecurityHeaders(req, res, 'POST, OPTIONS');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({
      success: false,
      error: 'Method not allowed. Use POST.'
    });
  }

  if (!enforceJsonBodySize(req, res, 256 * 1024)) {
    return;
  }

  const clientIp = getClientIp(req);
  if (!checkRateLimit(clientIp)) {
    return res.status(200).json({
      success: false,
      source: 'unavailable',
      limitReached: true,
      tagCost: 0,
      cashCost: 0,
      lcvTagCost: 0,
      lcvCashCost: 0,
      tolls: [],
      note: 'Using 2026 verified NHAI FASTag toll estimate.'
    });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const rawTripType = String(body.tripType || 'oneway').trim().toLowerCase();
  const tripType = VALID_TRIP_TYPES.has(rawTripType) ? rawTripType : 'oneway';
  const vehicleType = mapToTollGuruVehicleType(body.vehicleType, body.cabId);

  if (tripType === 'local') {
    return res.status(200).json({
      success: true,
      source: 'local_default',
      tripType: 'local',
      vehicleType,
      tagCost: 0,
      cashCost: 0,
      lcvTagCost: 0,
      lcvCashCost: 0,
      currency: 'INR',
      label: 'Payable as per actuals',
      tolls: [],
      note: ''
    });
  }

  const polyline = sanitizePolyline(body.polyline);
  const pickupAddress = sanitizeAddress(body.pickupAddress);
  const dropAddress = sanitizeAddress(body.dropAddress);
  const pickupCoords = sanitizeCoords(body.pickupCoords, body.pickupLat, body.pickupLng);
  const dropCoords = sanitizeCoords(body.dropCoords, body.dropLat, body.dropLng);

  if (!polyline && !(pickupAddress && dropAddress) && !(pickupCoords && dropCoords)) {
    return res.status(400).json({
      success: false,
      source: 'unavailable',
      tagCost: 0,
      cashCost: 0,
      lcvTagCost: 0,
      lcvCashCost: 0,
      tolls: [],
      note: 'Provide an encoded route polyline or pickup and drop locations to calculate tolls.'
    });
  }

  const departureTime = parseIsoTimestamp(body.pickupDate, body.pickupTime, body.departureTime);
  const returnDepartureTime = parseIsoTimestamp(
    body.returnDate,
    body.returnTime,
    body.returnDepartureTime
  );

  let isWithin24Hours = false;
  if (tripType === 'roundtrip' && departureTime && returnDepartureTime) {
    const diffMs = new Date(returnDepartureTime).getTime() - new Date(departureTime).getTime();
    if (Number.isFinite(diffMs) && diffMs >= 0 && diffMs <= 24 * 60 * 60 * 1000) {
      isWithin24Hours = true;
    }
  }

  const tollGuruApiKey = cleanEnvValue(process.env.TOLLGURU_API_KEY);
  const googleMapsApiKey = cleanEnvValue(
    process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY
  );

  const googleEstimatedTollRaw = Number(body.googleEstimatedTollInr || 0);
  const googleEstimatedTollInr =
    Number.isFinite(googleEstimatedTollRaw) && googleEstimatedTollRaw > 0 && googleEstimatedTollRaw <= 8500
      ? Math.round(googleEstimatedTollRaw)
      : 0;

  // Fingerprint polyline so alternative routes between the same cities never collide in cache
  const polySig = polyline
    ? `${polyline.length}:${polyline.slice(0, 12)}:${polyline.slice(Math.floor(polyline.length / 2), Math.floor(polyline.length / 2) + 12)}:${polyline.slice(-12)}`
    : '';

  const cacheKey = JSON.stringify({
    v: 4,
    tripType,
    vehicleType,
    isWithin24Hours,
    polySig,
    gToll: googleEstimatedTollInr,
    route:
      pickupCoords && dropCoords
        ? `${pickupCoords.lat.toFixed(2)},${pickupCoords.lng.toFixed(2)}->${dropCoords.lat.toFixed(2)},${dropCoords.lng.toFixed(2)}`
        : `${pickupAddress.toLowerCase().slice(0, 60)}->${dropAddress.toLowerCase().slice(0, 60)}`
  });

  const cached = getCachedValue(cacheKey);
  if (cached) {
    return res.status(200).json({ ...cached, cached: true });
  }

  // AUTHORITATIVE GOOGLE MAPS PARITY:
  // When Google Maps Routes API v2 already returned a verified live IN_FASTAG toll for the exact selected route,
  // return it directly so customer fare matches Google Maps rupee-for-rupee without state/municipal fee inflation.
  if (googleEstimatedTollInr > 0) {
    const payload = finalizeTripTollResult({
      outbound: {
        endpointUsed: 'google_routes_v2',
        hasTolls: true,
        tagCost: googleEstimatedTollInr,
        cashCost: googleEstimatedTollInr,
        currency: 'INR',
        tolls: []
      },
      source: 'google_routes',
      tripType,
      vehicleType,
      isWithin24Hours,
      tollGuruQuotaFallback: false
    });
    setCachedValue(cacheKey, payload);
    return res.status(200).json(payload);
  }

  let tollGuruQuotaHit = false;

  // LAYER 1: Live TollGuru API v2 (Single call per route to maximize daily quota)
  if (tollGuruApiKey && Date.now() >= tollGuruQuotaCooldownUntil) {
    const tgOutbound = await computeSingleLegTollGuru({
      apiKey: tollGuruApiKey,
      polyline,
      fromAddress: pickupAddress,
      toAddress: dropAddress,
      fromCoords: pickupCoords,
      toCoords: dropCoords,
      vehicleType,
      departureTime
    });

    if (tgOutbound.success) {
      const payload = finalizeTripTollResult({
        outbound: tgOutbound,
        source: 'tollguru',
        tripType,
        vehicleType,
        isWithin24Hours,
        tollGuruQuotaFallback: false
      });
      setCachedValue(cacheKey, payload);
      return res.status(200).json(payload);
    }

    tollGuruQuotaHit = Boolean(tgOutbound.limitReached || tgOutbound.status === 429);
    if (tollGuruQuotaHit) {
      tollGuruQuotaCooldownUntil = Date.now() + QUOTA_COOLDOWN_MS;
    }
    console.warn('[calculate-toll] TollGuru fallback triggered', {
      status: tgOutbound.status,
      limitReached: tollGuruQuotaHit,
      diagnostics: tgOutbound.diagnostics || []
    });
  } else if (tollGuruApiKey) {
    tollGuruQuotaHit = true;
  }

  // LAYER 2: Automatic Live Google Maps Routes API v2 (TOLLS + IN_FASTAG) Fallback
  if (googleMapsApiKey) {
    const googleOutbound = await computeSingleLegGoogleRoutes({
      googleMapsApiKey,
      fromCoords: pickupCoords,
      toCoords: dropCoords,
      fromAddress: pickupAddress,
      toAddress: dropAddress
    });

    if (googleOutbound.success) {
      const payload = finalizeTripTollResult({
        outbound: googleOutbound,
        source: 'google_routes',
        tripType,
        vehicleType,
        isWithin24Hours,
        tollGuruQuotaFallback: tollGuruQuotaHit
      });
      setCachedValue(cacheKey, payload);
      return res.status(200).json(payload);
    }
  }

  // LAYER 3: Clean signal for frontend 2026 NHAI corridor & polyline plaza engine
  return res.status(200).json({
    success: false,
    source: 'unavailable',
    limitReached: tollGuruQuotaHit,
    tripType,
    vehicleType,
    tagCost: 0,
    cashCost: 0,
    lcvTagCost: 0,
    lcvCashCost: 0,
    currency: 'INR',
    tolls: [],
    note: 'Using 2026 verified NHAI FASTag toll estimate.'
  });
}

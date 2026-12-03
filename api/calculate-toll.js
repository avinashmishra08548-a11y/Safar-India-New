/**
 * SafarIndiaCabs — Secure TollGuru Toll API v2 Serverless Endpoint (/api/calculate-toll)
 *
 * Dual-Fallback Strategy:
 * 1. Primary: Google Maps Encoded Polyline -> POST https://apis.tollguru.com/toll/v2/complete-polyline-from-mapping-service
 * 2. Automatic Secondary Fallback: Origin-Destination Coordinates (or Addresses) ->
 *    POST https://apis.tollguru.com/toll/v2/origin-destination-waypoints
 *
 * Security:
 * - Reads TOLLGURU_API_KEY strictly from server-side process.env (never exposed to browser).
 * - Uses hardcoded allowlisted TollGuru API v2 endpoints (zero SSRF risk).
 * - Validates and bounds all request inputs (polyline, coordinates, addresses, tripType, vehicleType).
 * - Protects TollGuru quota via in-memory TTL caching and per-IP rate limiting.
 */

const TOLLGURU_POLYLINE_URL =
  'https://apis.tollguru.com/toll/v2/complete-polyline-from-mapping-service';
const TOLLGURU_OD_URL =
  'https://apis.tollguru.com/toll/v2/origin-destination-waypoints';

const FETCH_TIMEOUT_MS = 12000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours — protects daily TollGuru quota
const QUOTA_COOLDOWN_MS = 3 * 60 * 1000; // 3-minute circuit breaker after daily quota exhaustion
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
  // India Standard Time (+05:30)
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
        rawMsg.includes('plan')));
  const isAuth = status === 401 || (status === 403 && !isQuota);
  return { quota: isQuota, auth: isAuth };
}

/**
 * Extract FASTag & Cash toll costs defensively across TollGuru v2 response variants:
 * - Polyline endpoint: `{ summary, route: { hasTolls, costs: { tag, cash, ... }, tolls: [...] } }`
 * - Origin-Destination endpoint: `{ summary, routes: [{ summary: { hasTolls }, costs: { tag, cash, ... }, tolls: [...] }] }`
 * - Toll-free routes: `summary.hasTolls === false` or `route.hasTolls === false` -> valid `₹0` (not an error!)
 */
function parseTollGuruResponse(jsonData) {
  if (!jsonData || typeof jsonData !== 'object') {
    return null;
  }

  // Reject explicit TollGuru error payloads even if wrapped in JSON
  if (jsonData.status === 'ERROR' || jsonData.error || jsonData.code === 'INPUT_ERROR') {
    return null;
  }

  const summaryObj = jsonData.summary && typeof jsonData.summary === 'object' ? jsonData.summary : null;
  const currency = String(summaryObj?.currency || 'INR').toUpperCase();

  let routeObj = null;
  if (jsonData.route && typeof jsonData.route === 'object') {
    routeObj = jsonData.route;
  } else if (Array.isArray(jsonData.routes) && jsonData.routes.length > 0) {
    routeObj =
      jsonData.routes.find((r) => r && typeof r === 'object' && r.costs) ||
      jsonData.routes[0];
  }

  // If TollGuru explicitly reports no tolls in summary even without a populated route object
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

  const routeSummary = routeObj.summary && typeof routeObj.summary === 'object' ? routeObj.summary : null;
  const explicitNoTolls =
    routeObj.hasTolls === false ||
    routeSummary?.hasTolls === false ||
    summaryObj?.hasTolls === false;

  const rawTolls = Array.isArray(routeObj.tolls) ? routeObj.tolls : [];
  const tolls = rawTolls
    .slice(0, 40)
    .map((t) => {
      const name = String(t?.name || t?.start?.name || t?.road || 'Toll Plaza').trim();
      const tTag = parseNumericCost(t?.tagCost ?? t?.tagPriCost ?? t?.cashCost) ?? 0;
      const tCash = parseNumericCost(t?.cashCost ?? t?.tagCost) ?? tTag;
      return { name, tagCost: tTag, cashCost: tCash };
    })
    .filter((t) => t.name.length > 0);

  const costs = routeObj.costs && typeof routeObj.costs === 'object' ? routeObj.costs : {};

  // Check multiple possible cost fields in priority order: tag -> tagAndCash -> minimumTollCost -> cash -> plaza sum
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

  const tagCost =
    tagCandidate !== null
      ? tagCandidate
      : summedPlazaTag > 0
      ? summedPlazaTag
      : 0;
  const cashCost =
    cashCandidate !== null
      ? cashCandidate
      : summedPlazaCash > 0
      ? summedPlazaCash
      : tagCost;

  if (explicitNoTolls && tagCost === 0 && cashCost === 0) {
    return {
      hasTolls: false,
      tagCost: 0,
      cashCost: 0,
      currency,
      tolls: []
    };
  }

  // Valid route object returned by TollGuru (with costs or tolls or explicit hasTolls flag)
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

async function fetchJsonWithTimeout(url, apiKey, payload, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey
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
  vehicleType
}) {
  let limitReached = false;
  let authFailed = false;
  let lastStatus = 0;
  const diagnostics = [];

  // 1. Primary Method: Complete Polyline from Google Maps
  if (polyline) {
    try {
      const polyPayload = {
        source: 'gmaps',
        polyline,
        vehicle: { type: vehicleType },
        country: 'IND'
      };
      const polyRes = await fetchJsonWithTimeout(
        TOLLGURU_POLYLINE_URL,
        apiKey,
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

  // 2. Automatic Secondary Fallback: Origin-Destination Coordinates (skip if quota/auth already rejected)
  if (!limitReached && !authFailed && fromCoords && toCoords) {
    try {
      const odCoordsPayload = {
        from: { lat: fromCoords.lat, lng: fromCoords.lng },
        to: { lat: toCoords.lat, lng: toCoords.lng },
        vehicle: { type: vehicleType },
        country: 'IND'
      };
      const odCoordsRes = await fetchJsonWithTimeout(
        TOLLGURU_OD_URL,
        apiKey,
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

  // 3. Tertiary Fallback: Origin-Destination Full Address Strings (skip if quota/auth already rejected)
  if (!limitReached && !authFailed && fromAddress && toAddress) {
    try {
      const odAddressPayload = {
        from: { address: fromAddress },
        to: { address: toAddress },
        vehicle: { type: vehicleType },
        country: 'IND'
      };
      const odAddrRes = await fetchJsonWithTimeout(
        TOLLGURU_OD_URL,
        apiKey,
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

async function computeTripTollForVehicle({
  apiKey,
  tripType,
  polyline,
  pickupAddress,
  dropAddress,
  pickupCoords,
  dropCoords,
  vehicleType,
  isWithin24Hours
}) {
  // Single TollGuru call per route (saves 50-75% daily quota on Indian symmetric highways)
  const outbound = await computeSingleLegTollGuru({
    apiKey,
    polyline,
    fromAddress: pickupAddress,
    toAddress: dropAddress,
    fromCoords: pickupCoords,
    toCoords: dropCoords,
    vehicleType
  });

  if (!outbound.success) {
    return outbound;
  }

  if (tripType !== 'roundtrip') {
    return {
      success: true,
      endpointUsed: outbound.endpointUsed,
      hasTolls: outbound.hasTolls,
      tagCost: outbound.tagCost,
      cashCost: outbound.cashCost,
      outboundTagCost: outbound.tagCost,
      returnTagCost: 0,
      currency: outbound.currency || 'INR',
      tolls: outbound.tolls,
      returnDiscountApplied: false
    };
  }

  // Round-Trip -> Derive symmetric return-leg toll (50% FASTag return concession within 24h on NHAI plazas)
  const effectiveReturnTag = isWithin24Hours
    ? Math.round(outbound.tagCost * 0.5)
    : outbound.tagCost;
  const effectiveReturnCash = outbound.cashCost;

  return {
    success: true,
    endpointUsed: outbound.endpointUsed,
    hasTolls: outbound.hasTolls,
    tagCost: outbound.tagCost + effectiveReturnTag,
    cashCost: outbound.cashCost + effectiveReturnCash,
    outboundTagCost: outbound.tagCost,
    returnTagCost: effectiveReturnTag,
    currency: outbound.currency || 'INR',
    tolls: outbound.tolls,
    returnDiscountApplied: Boolean(isWithin24Hours && outbound.tagCost > 0)
  };
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({
      success: false,
      error: 'Method not allowed. Use POST.'
    });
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
      note: 'Using verified NHAI FASTag toll estimate.'
    });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const rawTripType = String(body.tripType || 'oneway').trim().toLowerCase();
  const tripType = VALID_TRIP_TYPES.has(rawTripType) ? rawTripType : 'oneway';
  const vehicleType = mapToTollGuruVehicleType(body.vehicleType, body.cabId);

  // Local Rental: always default to ₹0 with "Payable as per actuals"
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

  const apiKey = cleanEnvValue(process.env.TOLLGURU_API_KEY);
  if (!apiKey) {
    return res.status(200).json({
      success: false,
      source: 'unavailable',
      limitReached: false,
      tripType,
      vehicleType,
      tagCost: 0,
      cashCost: 0,
      lcvTagCost: 0,
      lcvCashCost: 0,
      currency: 'INR',
      tolls: [],
      note: 'Using verified NHAI FASTag toll estimate.'
    });
  }

  // Normalize cache key by rounded coordinates (~1 km bucket) or normalized city names so repeat searches reuse quota
  const cacheKey = JSON.stringify({
    tripType,
    vehicleType,
    isWithin24Hours,
    route:
      pickupCoords && dropCoords
        ? `${pickupCoords.lat.toFixed(2)},${pickupCoords.lng.toFixed(2)}->${dropCoords.lat.toFixed(2)},${dropCoords.lng.toFixed(2)}`
        : `${pickupAddress.toLowerCase().slice(0, 60)}->${dropAddress.toLowerCase().slice(0, 60)}`
  });

  const cached = getCachedValue(cacheKey);
  if (cached) {
    return res.status(200).json({ ...cached, cached: true });
  }

  // Short-circuit briefly if TollGuru recently returned daily quota exhaustion (403/429)
  if (Date.now() < tollGuruQuotaCooldownUntil) {
    return res.status(200).json({
      success: false,
      source: 'unavailable',
      limitReached: true,
      tripType,
      vehicleType,
      tagCost: 0,
      cashCost: 0,
      lcvTagCost: 0,
      lcvCashCost: 0,
      currency: 'INR',
      tolls: [],
      note: 'Using verified NHAI FASTag toll estimate.'
    });
  }

  // Always make at most ONE TollGuru API call per route (derive LCV from Car rate to save 50% daily quota)
  const primaryRes = await computeTripTollForVehicle({
    apiKey,
    tripType,
    polyline,
    pickupAddress,
    dropAddress,
    pickupCoords,
    dropCoords,
    vehicleType,
    isWithin24Hours
  });

  if (!primaryRes.success) {
    const isQuotaLimit = Boolean(primaryRes.limitReached || primaryRes.status === 429);
    if (isQuotaLimit) {
      tollGuruQuotaCooldownUntil = Date.now() + QUOTA_COOLDOWN_MS;
    }

    console.warn('[calculate-toll] upstream fallback', {
      status: primaryRes.status,
      limitReached: isQuotaLimit,
      diagnostics: primaryRes.diagnostics || []
    });

    return res.status(200).json({
      success: false,
      source: 'unavailable',
      limitReached: isQuotaLimit,
      tripType,
      vehicleType,
      tagCost: 0,
      cashCost: 0,
      lcvTagCost: 0,
      lcvCashCost: 0,
      currency: 'INR',
      tolls: [],
      note: 'Using verified NHAI FASTag toll estimate.'
    });
  }

  const lcvTagCost =
    vehicleType === '2AxlesLCV'
      ? primaryRes.tagCost
      : Math.round(primaryRes.tagCost * NHAI_LCV_MULTIPLIER);

  const lcvCashCost =
    vehicleType === '2AxlesLCV'
      ? primaryRes.cashCost
      : Math.round(primaryRes.cashCost * NHAI_LCV_MULTIPLIER);

  const payload = {
    success: true,
    source: 'tollguru',
    endpointUsed: primaryRes.endpointUsed,
    tripType,
    vehicleType,
    hasTolls: primaryRes.hasTolls,
    tagCost: primaryRes.tagCost,
    cashCost: primaryRes.cashCost,
    outboundTagCost: primaryRes.outboundTagCost ?? primaryRes.tagCost,
    returnTagCost: primaryRes.returnTagCost ?? 0,
    lcvTagCost,
    lcvCashCost,
    currency: primaryRes.currency || 'INR',
    tolls: primaryRes.tolls || [],
    plazaCount: Array.isArray(primaryRes.tolls) ? primaryRes.tolls.length : 0,
    returnDiscountApplied: Boolean(primaryRes.returnDiscountApplied),
    note: primaryRes.returnDiscountApplied
      ? 'Includes 24-hour FASTag return-journey concession on return tolls.'
      : ''
  };

  setCachedValue(cacheKey, payload);
  return res.status(200).json(payload);
}

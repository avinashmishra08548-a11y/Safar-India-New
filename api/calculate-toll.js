/**
 * SafarIndiaCabs — Secure TollGuru Toll API v2 Serverless Endpoint (/api/calculate-toll)
 *
 * Security:
 * - Reads TOLLGURU_API_KEY strictly from server-side process.env (never exposed to browser).
 * - Uses hardcoded allowlisted TollGuru API v2 endpoints (zero SSRF risk).
 * - Validates and bounds all request inputs (polyline, addresses, coordinates, tripType, vehicleType).
 * - Protects TollGuru quota via in-memory TTL caching and per-IP rate limiting.
 */

const TOLLGURU_POLYLINE_URL =
  'https://apis.tollguru.com/toll/v2/complete-polyline-from-mapping-service';
const TOLLGURU_OD_URL =
  'https://apis.tollguru.com/toll/v2/origin-destination-waypoints';

const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 300;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 45;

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

function sanitizeCoords(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const lat = Number(raw.lat ?? raw.latitude);
  const lng = Number(raw.lng ?? raw.longitude);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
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

function parseTollGuruResponse(jsonData) {
  const routeObj =
    jsonData?.route ||
    (Array.isArray(jsonData?.routes) && jsonData.routes.length > 0 ? jsonData.routes[0] : null);

  if (!routeObj || typeof routeObj !== 'object') {
    return null;
  }

  const costs = routeObj.costs || {};
  const rawTag = costs.tag ?? costs.tagAndCash ?? costs.minimumTollCost ?? 0;
  const rawCash = costs.cash ?? costs.tag ?? costs.maximumTollCost ?? rawTag;

  const tagCost = Number.isFinite(Number(rawTag)) ? Math.max(0, Math.round(Number(rawTag))) : 0;
  const cashCost = Number.isFinite(Number(rawCash)) ? Math.max(0, Math.round(Number(rawCash))) : tagCost;

  const rawTolls = Array.isArray(routeObj.tolls) ? routeObj.tolls : [];
  const tolls = rawTolls
    .slice(0, 40)
    .map((t) => {
      const name = String(t?.name || t?.start?.name || t?.road || 'Toll Plaza').trim();
      const tTag = Number(t?.tagCost ?? t?.tagPriCost ?? t?.cashCost ?? 0);
      const tCash = Number(t?.cashCost ?? t?.tagCost ?? 0);
      return {
        name,
        tagCost: Number.isFinite(tTag) ? Math.max(0, Math.round(tTag)) : 0,
        cashCost: Number.isFinite(tCash) ? Math.max(0, Math.round(tCash)) : 0
      };
    })
    .filter((t) => t.name.length > 0);

  return {
    hasTolls: Boolean(routeObj.hasTolls ?? (tagCost > 0 || cashCost > 0 || tolls.length > 0)),
    tagCost,
    cashCost,
    currency: String(jsonData?.summary?.currency || 'INR').toUpperCase(),
    tolls
  };
}

async function fetchJsonWithTimeout(url, apiKey, payload, timeoutMs = 8000) {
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
    return { ok: response.ok, status: response.status, data: json };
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
  let lastStatus = 0;

  // 1. Primary: Google Maps Encoded Polyline endpoint
  if (polyline) {
    const polyPayload = {
      source: 'gmaps',
      polyline,
      vehicle: { type: vehicleType },
      country: 'IND',
      ...(departureTime ? { departureTime } : {})
    };
    const polyRes = await fetchJsonWithTimeout(TOLLGURU_POLYLINE_URL, apiKey, polyPayload);
    lastStatus = polyRes.status;
    if (polyRes.status === 429) {
      limitReached = true;
    }
    if (polyRes.ok && polyRes.data) {
      const parsed = parseTollGuruResponse(polyRes.data);
      if (parsed) {
        return { success: true, endpointUsed: 'polyline', ...parsed };
      }
    }
  }

  // 2. Fallback: Origin-Destination endpoint when polyline is unavailable or rejected
  if (!limitReached && ((fromAddress && toAddress) || (fromCoords && toCoords))) {
    const fromObj = fromCoords
      ? { lat: fromCoords.lat, lng: fromCoords.lng, ...(fromAddress ? { address: fromAddress } : {}) }
      : { address: fromAddress };
    const toObj = toCoords
      ? { lat: toCoords.lat, lng: toCoords.lng, ...(toAddress ? { address: toAddress } : {}) }
      : { address: toAddress };

    const odPayload = {
      from: fromObj,
      to: toObj,
      serviceProvider: 'gmaps',
      vehicle: { type: vehicleType },
      country: 'IND',
      ...(departureTime ? { departureTime } : {})
    };

    const odRes = await fetchJsonWithTimeout(TOLLGURU_OD_URL, apiKey, odPayload);
    lastStatus = odRes.status;
    if (odRes.status === 429) {
      limitReached = true;
    }
    if (odRes.ok && odRes.data) {
      const parsed = parseTollGuruResponse(odRes.data);
      if (parsed) {
        return { success: true, endpointUsed: 'origin_destination', ...parsed };
      }
    }
  }

  return {
    success: false,
    limitReached,
    status: lastStatus,
    tagCost: 0,
    cashCost: 0,
    tolls: []
  };
}

async function computeTripTollForVehicle({
  apiKey,
  tripType,
  polyline,
  returnPolyline,
  pickupAddress,
  dropAddress,
  pickupCoords,
  dropCoords,
  vehicleType,
  departureTime,
  returnDepartureTime,
  isWithin24Hours
}) {
  // One-Way / Airport / Multi-Day / Custom -> Single-direction Pickup -> Drop
  const outbound = await computeSingleLegTollGuru({
    apiKey,
    polyline,
    fromAddress: pickupAddress,
    toAddress: dropAddress,
    fromCoords: pickupCoords,
    toCoords: dropCoords,
    vehicleType,
    departureTime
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

  // Round-Trip -> Calculate both Pickup -> Drop AND Drop -> Pickup
  const returnLeg = await computeSingleLegTollGuru({
    apiKey,
    polyline: returnPolyline,
    fromAddress: dropAddress,
    toAddress: pickupAddress,
    fromCoords: dropCoords,
    toCoords: pickupCoords,
    vehicleType,
    departureTime: returnDepartureTime || departureTime
  });

  if (returnLeg.success) {
    // Apply Indian NHAI 24-hour FASTag return journey concession (~50% on return leg) if same-day return
    const effectiveReturnTag = isWithin24Hours
      ? Math.round(returnLeg.tagCost * 0.5)
      : returnLeg.tagCost;
    const effectiveReturnCash = returnLeg.cashCost;

    return {
      success: true,
      endpointUsed: outbound.endpointUsed,
      hasTolls: outbound.hasTolls || returnLeg.hasTolls,
      tagCost: outbound.tagCost + effectiveReturnTag,
      cashCost: outbound.cashCost + effectiveReturnCash,
      outboundTagCost: outbound.tagCost,
      returnTagCost: effectiveReturnTag,
      currency: outbound.currency || 'INR',
      tolls: [...outbound.tolls, ...returnLeg.tolls].slice(0, 60),
      returnDiscountApplied: Boolean(isWithin24Hours && returnLeg.tagCost > 0)
    };
  }

  // Graceful fallback if outbound succeeded but return leg errored/timed out
  const fallbackReturnTag = isWithin24Hours
    ? Math.round(outbound.tagCost * 0.5)
    : outbound.tagCost;
  return {
    success: true,
    endpointUsed: outbound.endpointUsed,
    hasTolls: outbound.hasTolls,
    tagCost: outbound.tagCost + fallbackReturnTag,
    cashCost: outbound.cashCost * 2,
    outboundTagCost: outbound.tagCost,
    returnTagCost: fallbackReturnTag,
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
      note: 'Too many toll requests right now — defaulted to ₹0. Tolls payable as per actuals.'
    });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const rawTripType = String(body.tripType || 'oneway').trim().toLowerCase();
  const tripType = VALID_TRIP_TYPES.has(rawTripType) ? rawTripType : 'oneway';
  const vehicleType = mapToTollGuruVehicleType(body.vehicleType, body.cabId);
  const includeCommercialLcv = Boolean(body.includeCommercialLcv);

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
  const returnPolyline = sanitizePolyline(body.returnPolyline);
  const pickupAddress = sanitizeAddress(body.pickupAddress);
  const dropAddress = sanitizeAddress(body.dropAddress);
  const pickupCoords = sanitizeCoords(body.pickupCoords);
  const dropCoords = sanitizeCoords(body.dropCoords);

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
      note: 'TollGuru API key not configured on server — defaulted to ₹0. Tolls payable as per actuals.'
    });
  }

  const cacheKey = JSON.stringify({
    tripType,
    vehicleType,
    includeCommercialLcv,
    pLen: polyline.length,
    pHead: polyline.slice(0, 48),
    pTail: polyline.slice(-32),
    rLen: returnPolyline.length,
    rHead: returnPolyline.slice(0, 32),
    pickupAddress: polyline ? '' : pickupAddress.toLowerCase(),
    dropAddress: polyline ? '' : dropAddress.toLowerCase(),
    pickupCoords: polyline ? null : pickupCoords,
    dropCoords: polyline ? null : dropCoords,
    isWithin24Hours
  });

  const cached = getCachedValue(cacheKey);
  if (cached) {
    return res.status(200).json({ ...cached, cached: true });
  }

  const primaryPromise = computeTripTollForVehicle({
    apiKey,
    tripType,
    polyline,
    returnPolyline,
    pickupAddress,
    dropAddress,
    pickupCoords,
    dropCoords,
    vehicleType,
    departureTime,
    returnDepartureTime,
    isWithin24Hours
  });

  const lcvPromise =
    includeCommercialLcv && vehicleType === '2AxlesAuto'
      ? computeTripTollForVehicle({
          apiKey,
          tripType,
          polyline,
          returnPolyline,
          pickupAddress,
          dropAddress,
          pickupCoords,
          dropCoords,
          vehicleType: '2AxlesLCV',
          departureTime,
          returnDepartureTime,
          isWithin24Hours
        })
      : Promise.resolve(null);

  const [primaryRes, lcvRes] = await Promise.all([primaryPromise, lcvPromise]);

  if (!primaryRes.success) {
    const isQuotaLimit = Boolean(primaryRes.limitReached || primaryRes.status === 429);
    const note = isQuotaLimit
      ? 'TollGuru API limit reached — defaulted to ₹0. Tolls payable as per actuals.'
      : 'Live toll lookup temporarily unavailable — defaulted to ₹0. Tolls payable as per actuals.';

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
      note
    });
  }

  const lcvTagCost =
    vehicleType === '2AxlesLCV'
      ? primaryRes.tagCost
      : lcvRes?.success
      ? lcvRes.tagCost
      : Math.round(primaryRes.tagCost * 1.6);

  const lcvCashCost =
    vehicleType === '2AxlesLCV'
      ? primaryRes.cashCost
      : lcvRes?.success
      ? lcvRes.cashCost
      : Math.round(primaryRes.cashCost * 1.6);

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

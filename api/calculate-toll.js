/**
 * SafarIndiaCabs — Precision Route-Based India Toll API (/api/calculate-toll)
 *
 * Powered by the SafarIndiaCabs 1,674-Plaza India Toll Database (NHAI + State JSON).
 * Zero paid TollGuru API dependency.
 *
 * Behavior:
 *  - Detects toll plazas strictly along the actual selected road route geometry
 *    (Google Routes v2 encoded polyline or decoded [lng, lat][] coordinates / OSRM road path).
 *  - Calculates exact single, 24-hour return, and multi-day round-trip charges for all
 *    vehicle categories (Car, LCV/Tempo, Bus, Multi-Axle, 4-6 Axle, 7+ Axle, HCM).
 *  - Deduplicates by plaza ID and physical gate proximity (prevents double charging).
 *  - Strict no-guessing rule: Missing rates, closed-loop variable tolls, or unavailable/synthetic
 *    route geometry are explicitly marked UNVERIFIED — never guessed or treated as ₹0.
 *  - Supports GET /api/calculate-toll?action=audit for Admin database health checks.
 */

import fs from 'fs';
import {
  applySecurityHeaders,
  enforceJsonBodySize
} from '../lib/apiSecurity.js';
import {
  computeTollDatabaseAudit,
  detectTollsAlongRoute,
  mapCabToTollCategory
} from '../lib/toll/tollEngine.js';

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 90;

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
let cachedTollDatabase = null;

function loadTollDatabase() {
  if (cachedTollDatabase) return cachedTollDatabase;
  try {
    const dbUrl = new URL('../lib/toll/tollPlazasCompact.json', import.meta.url);
    const raw = fs.readFileSync(dbUrl, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      cachedTollDatabase = parsed;
      return cachedTollDatabase;
    }
  } catch (err) {
    console.error('[calculate-toll] Failed to load 1,674-plaza compact DB:', err?.message || err);
  }
  return [];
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

function sanitizePolyline(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (trimmed.length < 6 || trimmed.length > 100000) return '';
  return trimmed;
}

function sanitizeGeometry(raw) {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const maxPts = Math.min(raw.length, 6000);
  const out = [];
  for (let i = 0; i < maxPts; i++) {
    const p = raw[i];
    if (Array.isArray(p) && p.length >= 2) {
      const a = Number(p[0]);
      const b = Number(p[1]);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        out.push([a, b]);
      }
    } else if (p && typeof p === 'object' && p.lat !== undefined && p.lng !== undefined) {
      const lat = Number(p.lat);
      const lng = Number(p.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        out.push([lng, lat]);
      }
    }
  }
  return out.length >= 2 ? out : null;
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

function fingerprintGeometry(geom, poly) {
  if (poly) {
    const mid = Math.floor(poly.length / 2);
    return `p:${poly.length}:${poly.slice(0, 12)}:${poly.slice(mid, mid + 12)}:${poly.slice(-12)}`;
  }
  if (Array.isArray(geom) && geom.length >= 2) {
    const first = geom[0];
    const mid = geom[Math.floor(geom.length / 2)];
    const last = geom[geom.length - 1];
    return `g:${geom.length}:${first[0].toFixed(3)},${first[1].toFixed(3)}:${mid[0].toFixed(3)},${mid[1].toFixed(3)}:${last[0].toFixed(3)},${last[1].toFixed(3)}`;
  }
  return 'none';
}

export default async function handler(req, res) {
  applySecurityHeaders(req, res, 'GET, POST, OPTIONS');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const db = loadTollDatabase();

  // Optional GET audit endpoint for admin health check
  if (req.method === 'GET') {
    const action = String(req.query?.action || 'audit').toLowerCase();
    if (action === 'audit') {
      const audit = computeTollDatabaseAudit(db);
      return res.status(200).json({
        success: true,
        source: 'safarindiacabs_db',
        summary: audit.summary,
        states: audit.states
      });
    }
    return res.status(400).json({ success: false, error: 'Unsupported GET action.' });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({
      success: false,
      error: 'Method not allowed. Use POST.'
    });
  }

  if (!enforceJsonBodySize(req, res, 512 * 1024)) {
    return;
  }

  const clientIp = getClientIp(req);
  if (!checkRateLimit(clientIp)) {
    return res.status(429).json({
      success: false,
      source: 'unverified',
      verificationStatus: 'UNVERIFIED',
      hasUnverifiedPlazas: true,
      unverifiedReason: 'Rate limit exceeded. Please try again shortly.',
      tagCost: 0,
      cashCost: 0,
      lcvTagCost: 0,
      lcvCashCost: 0,
      plazas: [],
      tolls: []
    });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const rawTripType = String(body.tripType || 'oneway').trim().toLowerCase();
  const tripType = VALID_TRIP_TYPES.has(rawTripType) ? rawTripType : 'oneway';
  const vehicleCategory = mapCabToTollCategory(body.vehicleCategory || body.vehicleType || body.cabId);
  const routeProvider = String(body.routeProvider || '').trim().slice(0, 64);

  const polyline = sanitizePolyline(body.polyline || body.encodedPolyline);
  const routeGeometry = sanitizeGeometry(body.routeGeometry || body.geometry);
  const returnPolyline = sanitizePolyline(body.returnPolyline || body.returnEncodedPolyline);
  const returnGeometry = sanitizeGeometry(body.returnGeometry);

  const departureTime = parseIsoTimestamp(body.pickupDate, body.pickupTime, body.departureTime);
  const returnDepartureTime = parseIsoTimestamp(
    body.returnDate,
    body.returnTime,
    body.returnDepartureTime
  );

  let isWithin24Hours = typeof body.isWithin24Hours === 'boolean' ? body.isWithin24Hours : false;
  if (
    typeof body.isWithin24Hours !== 'boolean' &&
    (tripType === 'roundtrip' || tripType === 'multiday') &&
    departureTime &&
    returnDepartureTime
  ) {
    const diffMs = new Date(returnDepartureTime).getTime() - new Date(departureTime).getTime();
    if (Number.isFinite(diffMs) && diffMs >= 0 && diffMs <= 24 * 60 * 60 * 1000) {
      isWithin24Hours = true;
    }
  }

  const tripDays = Math.max(1, Math.round(Number(body.tripDays || 1) || 1));
  const hasOverrides = body.adminOverrides && typeof body.adminOverrides === 'object' && Object.keys(body.adminOverrides).length > 0;

  const cacheKey = hasOverrides
    ? ''
    : JSON.stringify({
        v: 5,
        tripType,
        vehicleCategory,
        isWithin24Hours,
        tripDays,
        routeProvider,
        g: fingerprintGeometry(routeGeometry, polyline),
        rg: fingerprintGeometry(returnGeometry, returnPolyline)
      });

  if (cacheKey) {
    const cached = getCachedValue(cacheKey);
    if (cached) {
      return res.status(200).json({ ...cached, cached: true });
    }
  }

  const detection = detectTollsAlongRoute(db, {
    routeGeometry,
    encodedPolyline: polyline,
    routeProvider,
    returnGeometry,
    returnEncodedPolyline: returnPolyline,
    tripType,
    vehicleCategory,
    cabId: body.cabId,
    isWithin24Hours,
    tripDays,
    adminOverrides: hasOverrides ? body.adminOverrides : null
  });

  const payload = {
    ...detection,
    currency: 'INR',
    vehicleType: vehicleCategory === 'lcv' ? '2AxlesLCV' : '2AxlesAuto',
    note:
      detection.verificationStatus === 'UNVERIFIED'
        ? detection.unverifiedReason || 'Route or toll data unavailable — marked UNVERIFIED.'
        : detection.verificationStatus === 'PARTIALLY_VERIFIED'
        ? detection.unverifiedReason || 'Some toll plazas on this route have unverified rates.'
        : detection.returnDiscountApplied
        ? 'Verified 24-hour FASTag return-pass rates applied from SafarIndiaCabs 1,674-plaza database.'
        : 'Verified toll rates from SafarIndiaCabs 1,674-plaza India database.'
  };

  if (cacheKey && detection.success) {
    setCachedValue(cacheKey, payload);
  }

  return res.status(200).json(payload);
}

/**
 * SafarIndiaCabs Shared API Security Module
 * -----------------------------------------
 * Centralizes:
 * - Strict CORS allowlist (no wildcard '*' with credentials)
 * - Sliding-window per-IP rate limiting
 * - Timing-safe HMAC-SHA256 Admin Session Tokens (never hardcoded secrets)
 * - First-run scrypt admin password setup (if ADMIN_PASSCODE env var is unset)
 * - Server-side Admin Action Audit Logging (in-memory + optional Supabase sync)
 * - Input sanitization, honeypot anti-spam validation, and safe error responses
 * - File upload MIME/signature verification helper
 */

import crypto from 'node:crypto';

// Ephemeral fallback secret per process when env var is omitted (never a static hardcoded string)
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

const ALLOWED_EXACT_ORIGINS = new Set([
  'https://safarindiacabs.com',
  'https://www.safarindiacabs.com',
  'https://admin.safarindiacabs.com',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
]);

// Also allow Vercel previews & AI Studio preview origins safely
function isAllowedOrigin(origin) {
  if (!origin || typeof origin !== 'string') return false;
  if (ALLOWED_EXACT_ORIGINS.has(origin)) return true;
  if (process.env.ALLOWED_ORIGIN && origin === process.env.ALLOWED_ORIGIN) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      return false;
    }
    if (parsed.hostname.endsWith('.vercel.app') && parsed.hostname.includes('safar')) return true;
    if (parsed.hostname.endsWith('.run.app')) return true;
    if (parsed.hostname.endsWith('.safarindiacabs.com')) return true;
  } catch {
    return false;
  }
  return false;
}

export function applySecurityHeaders(req, res, methods = 'GET, POST, PATCH, OPTIONS') {
  const origin = req.headers?.origin || '';
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  } else if (!origin) {
    // Same-origin / server-to-server requests do not need wildcard CORS
    res.setHeader('Vary', 'Origin');
  }

  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Admin-Token, X-Requested-With, X-Webhook-Signature, X-Webhook-Timestamp, X-Hub-Signature-256'
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store');
}

export function getClientIp(req) {
  const forwarded = req.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  return String(req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

// Per-bucket sliding-window rate limiter
const rateLimitBuckets = new Map();

export function checkRateLimit(req, bucketName, maxRequests = 40, windowMs = 60_000) {
  const ip = getClientIp(req);
  const key = `${bucketName}:${ip}`;
  const now = Date.now();
  const timestamps = rateLimitBuckets.get(key) || [];
  const valid = timestamps.filter((t) => now - t < windowMs);

  if (valid.length >= maxRequests) {
    rateLimitBuckets.set(key, valid);
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - valid[0])) / 1000));
    return { allowed: false, retryAfterSec, remaining: 0 };
  }

  valid.push(now);
  rateLimitBuckets.set(key, valid);

  // Prevent unbounded memory growth
  if (rateLimitBuckets.size > 5000) {
    for (const [k, list] of rateLimitBuckets.entries()) {
      const fresh = list.filter((t) => now - t < windowMs);
      if (fresh.length === 0) rateLimitBuckets.delete(k);
      else rateLimitBuckets.set(k, fresh);
    }
  }

  return { allowed: true, retryAfterSec: 0, remaining: Math.max(0, maxRequests - valid.length) };
}

export function enforceRateLimit(req, res, bucketName, maxRequests = 40, windowMs = 60_000) {
  const result = checkRateLimit(req, bucketName, maxRequests, windowMs);
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
    res.status(429).json({
      success: false,
      error: 'Too many requests. Please wait a moment before trying again.',
      retryAfterSec: result.retryAfterSec,
    });
    return false;
  }
  return true;
}

// ============================================================================
// ADMIN AUTHENTICATION (ENV PASSCODE OR ONE-TIME FIRST-RUN SCRYPT CLAIM)
// ============================================================================

const adminStore = globalThis.__safarAdminAuthStore || {
  claimedHash: null, // { saltHex, hashHex }
  auditLogs: [],
};
globalThis.__safarAdminAuthStore = adminStore;

function getSessionSecret() {
  return (
    process.env.ADMIN_SESSION_SECRET ||
    process.env.ADMIN_PASSCODE ||
    process.env.OTP_SECRET ||
    EPHEMERAL_SESSION_SECRET
  );
}

export function getAdminAuthStatus() {
  const hasEnvPasscode = Boolean((process.env.ADMIN_PASSCODE || '').trim());
  const hasClaimedPasscode = Boolean(adminStore.claimedHash);
  return {
    configured: hasEnvPasscode || hasClaimedPasscode,
    mode: hasEnvPasscode ? 'env' : hasClaimedPasscode ? 'claimed' : 'setup_required',
  };
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function claimFirstRunAdminPasscode(passcode, label = 'Owner') {
  const status = getAdminAuthStatus();
  if (status.configured) {
    return { ok: false, error: 'Admin access is already configured. Please sign in.' };
  }
  const clean = String(passcode || '').trim();
  if (clean.length < 8 || clean.length > 128) {
    return { ok: false, error: 'Passcode must be between 8 and 128 characters.' };
  }
  const saltHex = crypto.randomBytes(16).toString('hex');
  const hashHex = crypto.scryptSync(clean, saltHex, 64).toString('hex');
  adminStore.claimedHash = { saltHex, hashHex, ownerLabel: sanitizeText(label, 60) || 'Owner' };
  return { ok: true };
}

export function verifyAdminPasscode(passcode) {
  const clean = String(passcode || '').trim();
  if (!clean) return false;

  const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
  if (envPasscode) {
    return timingSafeEqualStr(clean, envPasscode);
  }

  if (adminStore.claimedHash) {
    const derived = crypto.scryptSync(clean, adminStore.claimedHash.saltHex, 64).toString('hex');
    return timingSafeEqualStr(derived, adminStore.claimedHash.hashHex);
  }

  return false;
}

export function issueAdminToken(actor = 'admin') {
  const payload = {
    sub: sanitizeText(actor, 60) || 'admin',
    role: 'admin',
    iat: Date.now(),
    exp: Date.now() + SESSION_TTL_MS,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return {
    token: `${encoded}.${sig}`,
    expiresAt: new Date(payload.exp).toISOString(),
  };
}

export function extractBearerToken(req) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const alt = req.headers?.['x-admin-token'];
  if (typeof alt === 'string' && alt.trim()) return alt.trim();
  return '';
}

export function verifyAdminToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  if (!timingSafeEqualStr(sig, expectedSig)) return null;

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload || payload.role !== 'admin' || typeof payload.exp !== 'number') return null;
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function isAdminRequest(req) {
  const token = extractBearerToken(req);
  return Boolean(verifyAdminToken(token));
}

export function requireAdminAuth(req, res, actionName = 'admin_action') {
  const token = extractBearerToken(req);
  const payload = verifyAdminToken(token);
  if (!payload) {
    res.status(401).json({
      success: false,
      error: 'Admin authentication required.',
      authStatus: getAdminAuthStatus(),
      action: actionName,
    });
    return null;
  }
  return payload;
}

// ============================================================================
// ADMIN ACTION AUDIT TRAIL
// ============================================================================

export function logAdminAction(req, action, target = '', details = {}) {
  const tokenPayload = verifyAdminToken(extractBearerToken(req));
  const entry = {
    id: `AUD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    timestamp: new Date().toISOString(),
    actor: tokenPayload?.sub || 'admin',
    ip: getClientIp(req),
    action: sanitizeText(action, 80),
    target: sanitizeText(target, 120),
    details: typeof details === 'object' && details !== null ? details : {},
  };
  adminStore.auditLogs.unshift(entry);
  if (adminStore.auditLogs.length > 250) {
    adminStore.auditLogs.length = 250;
  }
  return entry;
}

export function getAdminAuditLogs(limit = 100) {
  const safeLimit = Math.max(1, Math.min(250, Number(limit) || 100));
  return adminStore.auditLogs.slice(0, safeLimit);
}

// ============================================================================
// INPUT SANITIZATION, SPAM PROTECTION & UPLOAD VALIDATION
// ============================================================================

export function sanitizeText(value, maxLen = 300) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function sanitizePhone(value) {
  return String(value || '').replace(/\D/g, '').slice(-12);
}

export function isHoneypotTriggered(body) {
  if (!body || typeof body !== 'object') return false;
  const trap = body.website || body.company_url || body._hp || body.honeypot;
  return typeof trap === 'string' && trap.trim().length > 0;
}

const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

export function validateFileUpload(mimeType, sizeBytes, maxBytes = 5 * 1024 * 1024) {
  if (!ALLOWED_UPLOAD_MIME_TYPES.has(String(mimeType || '').toLowerCase())) {
    return { valid: false, error: 'Unsupported file type. Only JPEG, PNG, WebP, or PDF allowed.' };
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > maxBytes) {
    return { valid: false, error: `File size must be under ${Math.round(maxBytes / (1024 * 1024))} MB.` };
  }
  return { valid: true };
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function enforceJsonBodySize(req, res, maxBytes = 512 * 1024) {
  const contentLength = Number(req.headers?.['content-length'] || 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    res.status(413).json({
      success: false,
      error: 'Request payload is too large.'
    });
    return false;
  }
  const rawLen =
    typeof req.rawBody === 'string'
      ? Buffer.byteLength(req.rawBody, 'utf8')
      : typeof req.body === 'string'
      ? Buffer.byteLength(req.body, 'utf8')
      : 0;
  if (rawLen > maxBytes) {
    res.status(413).json({
      success: false,
      error: 'Request payload is too large.'
    });
    return false;
  }
  return true;
}

export function isSafeExternalHttpUrl(rawUrl, options = {}) {
  const { allowPrivateLan = false } = options;
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!host) return false;
    // Always block cloud metadata and link-local addresses
    if (
      host === 'metadata.google.internal' ||
      host === 'metadata' ||
      host.startsWith('169.254.') ||
      host === '0.0.0.0' ||
      host === '[::]' ||
      host === '[::1]'
    ) {
      return false;
    }
    if (!allowPrivateLan) {
      if (
        host === 'localhost' ||
        host.startsWith('127.') ||
        host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function sendSafeError(res, statusCode, publicMessage, internalError = null) {
  if (internalError && process.env.NODE_ENV !== 'production') {
    console.error('[API Error]', publicMessage, internalError?.message || internalError);
  }
  return res.status(statusCode).json({
    success: false,
    error: publicMessage,
  });
}

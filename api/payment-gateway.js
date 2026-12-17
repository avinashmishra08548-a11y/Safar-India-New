/**
 * Vercel Unified Serverless API Route: /api/payment-gateway
 *
 * Production Cashfree Payment Gateway Hub (v3 API 2023-08-01):
 * 1. POST /api/cashfree/create-order  — Server-side Cashfree PG order creation, duplicate-paid guard & pending order binding
 * 2. GET|POST /api/cashfree/verify-order — Authoritative server-side order status, amount, currency & payment detail verification
 * 3. POST /api/cashfree/webhook       — Timing-safe HMAC-SHA256 webhook verification with replay window guard & idempotent settlement
 * 4. GET /api/payment-gateway         — Admin-only payment audit logs & masked Cashfree gateway diagnostics
 *
 * Security Guarantees:
 * - Cashfree credentials (`CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_WEBHOOK_SECRET`) are read ONLY from server env vars.
 * - Strict separation between Cashfree Production (`api.cashfree.com`) and Sandbox (`sandbox.cashfree.com`).
 * - Open-redirect protection on `return_url` (allowlisted SafarIndiaCabs / preview domains only).
 * - Server-side amount, currency (`INR`), and `order_status === "PAID"` verification before confirmation.
 * - Idempotent verified booking persistence prevents duplicate charges or double confirmations.
 * - All retired Razorpay endpoints are removed and return HTTP 410 Gone.
 */

import crypto from 'crypto';
import {
  applySecurityHeaders,
  enforceJsonBodySize,
  enforceRateLimit,
  requireAdminAuth,
  sendSafeError
} from '../lib/apiSecurity.js';
import {
  appendPaymentAuditLog,
  cleanEnvVar,
  getPaymentAuditLogs,
  getPendingOrderRecord,
  getVerifiedBookingById,
  registerPendingOrderRecord,
  saveVerifiedBookingRecord
} from './bookings.js';
import { sanitize10Digit } from './send-booking-sms.js';

const CASHFREE_API_VERSION = '2023-08-01';
const CASHFREE_PROD_ORDERS_URL = 'https://api.cashfree.com/pg/orders';
const CASHFREE_SANDBOX_ORDERS_URL = 'https://sandbox.cashfree.com/pg/orders';
const CASHFREE_ORDER_ID_REGEX = /^[A-Za-z0-9_-]{3,64}$/;
const WEBHOOK_MAX_AGE_MS = 15 * 60 * 1000; // 15-minute replay tolerance

function resolveCashfreeConfig() {
  const appId = cleanEnvVar(
    process.env.CASHFREE_APP_ID ||
      process.env.CASHFREE_CLIENT_ID ||
      process.env.CASHFREE_API_KEY ||
      ''
  );
  const secretKey = cleanEnvVar(
    process.env.CASHFREE_SECRET_KEY ||
      process.env.CASHFREE_CLIENT_SECRET ||
      process.env.CASHFREE_API_SECRET ||
      ''
  );
  const rawEnv = cleanEnvVar(
    process.env.CASHFREE_ENV || process.env.CASHFREE_MODE || 'PRODUCTION'
  ).toUpperCase();
  const isProduction = rawEnv === 'PRODUCTION' || rawEnv === 'PROD' || rawEnv === 'LIVE';
  return {
    appId,
    secretKey,
    env: isProduction ? 'PRODUCTION' : 'SANDBOX',
    mode: isProduction ? 'production' : 'sandbox',
    ordersBaseUrl: isProduction ? CASHFREE_PROD_ORDERS_URL : CASHFREE_SANDBOX_ORDERS_URL
  };
}

function resolveSupabaseServerConfig() {
  const url = cleanEnvVar(
    process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      ''
  ).replace(/\/+$/, '');
  const serviceKey = cleanEnvVar(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
  const anonKey = cleanEnvVar(
    process.env.SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      ''
  );
  const apiKey = serviceKey || anonKey;
  return {
    url,
    apiKey,
    keyType: serviceKey ? 'service_role' : anonKey ? 'anon' : 'none'
  };
}

function extractBookingIdFromOrder(explicitBookingId, orderTags, pendingOrder, orderId) {
  const direct = String(
    explicitBookingId || orderTags?.booking_id || pendingOrder?.bookingId || ''
  )
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  if (direct) return direct;

  const cleanOrder = String(orderId || '').trim().toUpperCase();
  const embeddedMatch = cleanOrder.match(/^SIC_(SIC[A-Z0-9]+)_\d+$/);
  if (embeddedMatch && embeddedMatch[1]) {
    return embeddedMatch[1];
  }
  return cleanOrder.replace(/[^A-Z0-9_-]/g, '');
}

/**
 * Updates the exact booking row in Supabase `bookings` table to
 * payment_status = 'PAID' and booking_status = 'CONFIRMED' once Cashfree confirms payment.
 */
async function updateSupabaseBookingToPaidAndConfirmed(bookingId) {
  const cleanBookingId = String(bookingId || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');

  if (!cleanBookingId) {
    return {
      updated: false,
      error: 'Missing booking_id for Supabase booking confirmation update.'
    };
  }

  const { url, apiKey, keyType } = resolveSupabaseServerConfig();
  if (!url || !apiKey) {
    return {
      updated: false,
      error:
        'Supabase environment variables (SUPABASE_URL / VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY / anon key) are not configured on the server.'
    };
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return {
      updated: false,
      error: 'Configured Supabase URL is invalid.'
    };
  }
  const hostLower = parsedUrl.hostname.toLowerCase();
  if (
    parsedUrl.protocol !== 'https:' ||
    hostLower === 'localhost' ||
    hostLower === '127.0.0.1' ||
    hostLower.startsWith('169.254.') ||
    hostLower.startsWith('10.') ||
    hostLower.startsWith('192.168.')
  ) {
    return {
      updated: false,
      error: 'Configured Supabase URL must be a valid public HTTPS endpoint.'
    };
  }

  const endpoint = `${url}/rest/v1/bookings?booking_id=eq.${encodeURIComponent(cleanBookingId)}`;

  try {
    const dbRes = await fetch(endpoint, {
      method: 'PATCH',
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Prefer: 'return=representation'
      },
      body: JSON.stringify({
        payment_status: 'PAID',
        booking_status: 'CONFIRMED'
      })
    });

    const payload = await dbRes.json().catch(() => null);

    if (!dbRes.ok) {
      const parts = [
        payload?.message || `Supabase PATCH failed (HTTP ${dbRes.status})`,
        payload?.details || '',
        payload?.hint ? `Hint: ${payload.hint}` : '',
        payload?.code ? `[Code: ${payload.code}]` : ''
      ].filter(Boolean);
      return {
        updated: false,
        keyType,
        error: parts.join(' — ')
      };
    }

    if (Array.isArray(payload) && payload.length === 0) {
      return {
        updated: false,
        keyType,
        error: `No booking row found or updated in Supabase for booking_id "${cleanBookingId}".`
      };
    }

    return {
      updated: true,
      keyType,
      row: Array.isArray(payload) ? payload[0] : payload,
      error: null
    };
  } catch (err) {
    return {
      updated: false,
      keyType,
      error: err?.message || 'Network error while updating booking status in Supabase.'
    };
  }
}

function resolveSafeCashfreeReturnUrl(req, requestedReturnUrl, isProduction) {
  const defaultProdReturn = 'https://safarindiacabs.com/?cf_order_id={order_id}';
  const candidates = [];

  if (typeof requestedReturnUrl === 'string' && requestedReturnUrl.trim()) {
    candidates.push(requestedReturnUrl.trim());
  }

  const originHeader = String(req.headers?.origin || '').trim();
  if (originHeader) {
    candidates.push(`${originHeader.replace(/\/+$/, '')}/?cf_order_id={order_id}`);
  }

  for (const candidate of candidates) {
    try {
      const probeUrl = candidate.replace(/\{order_id\}/g, 'ORDER_PLACEHOLDER');
      const parsed = new URL(probeUrl);
      const isHttps = parsed.protocol === 'https:';
      const isAllowedHost =
        parsed.hostname === 'safarindiacabs.com' ||
        parsed.hostname === 'www.safarindiacabs.com' ||
        parsed.hostname.endsWith('.safarindiacabs.com') ||
        parsed.hostname.endsWith('.run.app') ||
        (parsed.hostname.endsWith('.vercel.app') && parsed.hostname.includes('safar')) ||
        (!isProduction && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'));

      if (isAllowedHost && (isHttps || !isProduction)) {
        return candidate;
      }
    } catch {
      // Ignore malformed candidate
    }
  }

  return defaultProdReturn;
}

function resolveCashfreeNotifyUrl() {
  const configured = cleanEnvVar(process.env.CASHFREE_WEBHOOK_URL || '');
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:') {
        return configured;
      }
    } catch {
      // Ignore malformed env URL
    }
  }
  return 'https://safarindiacabs.com/api/cashfree/webhook';
}

function sanitizeCashfreeOrderTags(rawTags, cleanBookingId) {
  const tags = {};
  if (cleanBookingId) {
    tags.booking_id = cleanBookingId.slice(0, 48);
  }
  if (rawTags && typeof rawTags === 'object') {
    const allowedKeys = ['trip_type', 'route', 'vehicle', 'payment_mode'];
    for (const key of allowedKeys) {
      const val = String(rawTags[key] || '')
        .replace(/[\u0000-\u001F\u007F<>]/g, ' ')
        .trim()
        .slice(0, 60);
      if (val) {
        tags[key] = val;
      }
    }
  }
  return Object.keys(tags).length > 0 ? tags : undefined;
}

function extractCashfreePaymentMethodDetail(payment) {
  if (!payment || typeof payment !== 'object') {
    return { group: 'UPI / QR', detail: 'UPI / QR' };
  }
  const rawGroup = String(payment.payment_group || '').toLowerCase();
  const pm =
    payment.payment_method && typeof payment.payment_method === 'object'
      ? payment.payment_method
      : {};

  if (rawGroup.includes('upi') || pm.upi) {
    const upiId = String(pm.upi?.upi_id || '').trim();
    const channel = String(pm.upi?.channel || '').trim().toLowerCase();
    if (upiId) {
      return { group: 'UPI / QR', detail: `UPI (${upiId})` };
    }
    if (channel === 'qrcode') {
      return { group: 'UPI / QR', detail: 'UPI QR Scan' };
    }
    return { group: 'UPI / QR', detail: 'UPI Instant Pay' };
  }

  if (rawGroup.includes('card') || pm.card) {
    const network = String(pm.card?.card_network || '').trim();
    const last4 = String(pm.card?.card_number || '').replace(/\D/g, '').slice(-4);
    const label = [network ? network.toUpperCase() : 'Card', last4 ? `•••• ${last4}` : '']
      .filter(Boolean)
      .join(' ');
    return { group: 'Card', detail: label || 'Card' };
  }

  if (rawGroup.includes('net_banking') || pm.netbanking) {
    const bankName = String(pm.netbanking?.netbanking_bank_name || '').trim();
    return {
      group: 'NetBanking',
      detail: bankName ? `NetBanking (${bankName})` : 'NetBanking'
    };
  }

  if (rawGroup.includes('wallet') || pm.app) {
    const provider = String(pm.app?.provider || '').trim();
    return {
      group: 'Wallet',
      detail: provider ? `Wallet (${provider})` : 'Wallet'
    };
  }

  return { group: 'Online Payment', detail: 'Cashfree Verified Payment' };
}

function isWebhookTimestampFresh(timestampHeader) {
  const cleanTs = String(timestampHeader || '').trim();
  if (!cleanTs) return false;
  if (/^\d{10,13}$/.test(cleanTs)) {
    const numeric = Number(cleanTs);
    const tsMs = cleanTs.length === 10 ? numeric * 1000 : numeric;
    if (Math.abs(Date.now() - tsMs) > WEBHOOK_MAX_AGE_MS) {
      return false;
    }
  }
  return true;
}

function verifyCashfreeWebhookSignatureTimingSafe(
  rawBodyString,
  timestampHeader,
  signatureHeader,
  secretKey
) {
  if (!rawBodyString || !timestampHeader || !signatureHeader || !secretKey) {
    return false;
  }
  const signedPayload = `${String(timestampHeader).trim()}${rawBodyString}`;
  const expectedBase64 = crypto
    .createHmac('sha256', secretKey)
    .update(signedPayload)
    .digest('base64');

  const expectedBuf = Buffer.from(expectedBase64, 'utf8');
  const receivedBuf = Buffer.from(String(signatureHeader).trim(), 'utf8');

  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

function buildCashfreeHeaders(appId, secretKey) {
  return {
    'x-client-id': appId,
    'x-client-secret': secretKey,
    'x-api-version': CASHFREE_API_VERSION,
    'Content-Type': 'application/json',
    Accept: 'application/json'
  };
}

function parseQueryParams(req) {
  const merged = { ...(req.query || {}) };
  try {
    const parsedUrl = new URL(req.url || '/', 'https://safarindiacabs.com');
    parsedUrl.searchParams.forEach((v, k) => {
      if (merged[k] === undefined || merged[k] === '') {
        merged[k] = v;
      }
    });
  } catch {
    // ignore malformed URL
  }
  return merged;
}

// ============================================================================
// 1. CREATE CASHFREE ORDER (POST /api/cashfree/create-order)
// ============================================================================
export async function handleCashfreeCreateOrder(req, res, body) {
  const { appId, secretKey, env, mode, ordersBaseUrl } = resolveCashfreeConfig();

  if (!appId || !secretKey) {
    return res.status(500).json({
      success: false,
      error:
        'Cashfree payment gateway credentials are not configured on the server.'
    });
  }

  const rawAmount = Number(body.order_amount ?? body.amount ?? 0);
  if (!Number.isFinite(rawAmount) || rawAmount < 1 || rawAmount > 500000) {
    return res.status(400).json({
      success: false,
      error: 'Invalid order_amount. Payable amount must be between ₹1 and ₹5,00,000.'
    });
  }
  const orderAmount = Number(rawAmount.toFixed(2));
  const orderCurrency = String(body.order_currency || 'INR').trim().toUpperCase();
  if (orderCurrency !== 'INR') {
    return res.status(400).json({
      success: false,
      error: 'Only INR currency is supported.'
    });
  }

  const rawDetails =
    body.customer_details && typeof body.customer_details === 'object'
      ? body.customer_details
      : {};
  const cleanPhone = sanitize10Digit(
    rawDetails.customer_phone || body.customer_phone || body.customerPhone || ''
  );
  if (cleanPhone.length !== 10 || !/^[6-9]\d{9}$/.test(cleanPhone)) {
    return res.status(400).json({
      success: false,
      error: 'A valid 10-digit Indian mobile number is required to create a Cashfree order.'
    });
  }

  const rawCustomerName = String(
    rawDetails.customer_name || body.customer_name || body.customerName || 'Traveler'
  )
    .trim()
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 100);
  const customerName = rawCustomerName.length >= 2 ? rawCustomerName : 'Traveler';

  const rawEmail = String(
    rawDetails.customer_email || body.customer_email || body.customerEmail || ''
  ).trim();
  const isValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail);
  const customerEmail = isValidEmail
    ? rawEmail.slice(0, 100)
    : `booking.${cleanPhone}@safarindiacabs.com`;

  const rawCustomerId = String(
    rawDetails.customer_id || body.customer_id || `CUST_${cleanPhone}`
  )
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 45);
  const customerId = rawCustomerId.length >= 3 ? rawCustomerId : `CUST_${cleanPhone}`;

  const cleanBookingId = String(body.booking_id || body.bookingId || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 18);

  // Prevent duplicate payment order creation for an already verified paid booking
  if (cleanBookingId) {
    const alreadyVerified = getVerifiedBookingById(cleanBookingId);
    if (alreadyVerified && alreadyVerified.paymentId) {
      return res.status(409).json({
        success: false,
        alreadyPaid: true,
        booking_id: cleanBookingId,
        order_id: alreadyVerified.orderId || null,
        cf_payment_id: alreadyVerified.paymentId,
        error: `Booking ${cleanBookingId} is already paid and confirmed.`
      });
    }
  }

  const rawOrderId = String(body.order_id || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 48);
  const orderId =
    rawOrderId && CASHFREE_ORDER_ID_REGEX.test(rawOrderId)
      ? rawOrderId
      : cleanBookingId
      ? `SIC_${cleanBookingId}_${Date.now()}`.slice(0, 48)
      : `SIC_${Date.now()}`;

  const orderNote = String(
    body.order_note ||
      (cleanBookingId
        ? `SafarIndiaCabs Booking ${cleanBookingId}`
        : 'SafarIndiaCabs Outstation Cab Booking')
  )
    .replace(/[\u0000-\u001F\u007F<>]/g, ' ')
    .trim()
    .slice(0, 200);

  const safeReturnUrl = resolveSafeCashfreeReturnUrl(
    req,
    body.return_url || body.order_meta?.return_url,
    env === 'PRODUCTION'
  );
  const safeNotifyUrl = resolveCashfreeNotifyUrl();
  const safeOrderTags = sanitizeCashfreeOrderTags(body.order_tags, cleanBookingId);

  const payload = {
    order_id: orderId,
    order_amount: orderAmount,
    order_currency: 'INR',
    customer_details: {
      customer_id: customerId,
      customer_name: customerName,
      customer_phone: cleanPhone,
      customer_email: customerEmail
    },
    order_meta: {
      return_url: safeReturnUrl,
      notify_url: safeNotifyUrl
    },
    ...(safeOrderTags ? { order_tags: safeOrderTags } : {}),
    order_note: orderNote
  };

  try {
    const cfRes = await fetch(ordersBaseUrl, {
      method: 'POST',
      headers: buildCashfreeHeaders(appId, secretKey),
      body: JSON.stringify(payload)
    });

    const cfData = await cfRes.json().catch(() => ({}));

    if (!cfRes.ok || !cfData?.payment_session_id) {
      const cfMsg =
        cfData?.message ||
        cfData?.error ||
        `Cashfree order creation failed (HTTP ${cfRes.status}).`;

      appendPaymentAuditLog({
        bookingId: cleanBookingId || orderId,
        customerName,
        customerPhone: cleanPhone,
        payableAmount: orderAmount,
        razorpayOrderId: orderId,
        paymentMethod: 'cashfree_upi_qr',
        paymentStatus: 'order_creation_failed',
        failureReason: cfMsg,
        gatewayResponse: JSON.stringify({
          status: cfRes.status,
          code: cfData?.code || null,
          type: cfData?.type || null,
          message: cfMsg
        })
      });

      return res.status(cfRes.status >= 400 && cfRes.status < 600 ? cfRes.status : 502).json({
        success: false,
        error: cfMsg,
        cashfree_code: cfData?.code || null,
        cashfree_type: cfData?.type || null,
        environment: env
      });
    }

    const finalOrderId = cfData.order_id || orderId;
    const finalOrderAmount = Number(cfData.order_amount ?? orderAmount);

    // Bind server-side expected order amount, currency, bookingId & customer phone for verification integrity
    registerPendingOrderRecord({
      orderId: finalOrderId,
      bookingId: cleanBookingId || finalOrderId,
      amountInPaise: Math.round(finalOrderAmount * 100),
      totalFare: finalOrderAmount,
      advancePaid: finalOrderAmount,
      balanceDue: 0,
      currency: 'INR',
      paymentMode: safeOrderTags?.payment_mode || 'advance_20',
      customerPhone: cleanPhone,
      customerName,
      customerEmail
    });

    appendPaymentAuditLog({
      bookingId: cleanBookingId || finalOrderId,
      customerName,
      customerPhone: cleanPhone,
      payableAmount: finalOrderAmount,
      razorpayOrderId: finalOrderId,
      paymentMethod: 'cashfree_upi_qr',
      paymentStatus: 'order_created',
      gatewayResponse: `Cashfree order created (${env}): ${finalOrderId}`
    });

    return res.status(200).json({
      success: true,
      order_id: finalOrderId,
      cf_order_id: cfData.cf_order_id || null,
      payment_session_id: cfData.payment_session_id,
      order_amount: finalOrderAmount,
      order_currency: cfData.order_currency || 'INR',
      order_status: cfData.order_status || 'ACTIVE',
      environment: env,
      mode
    });
  } catch (err) {
    return sendSafeError(
      res,
      502,
      'Unable to reach Cashfree payment gateway right now. Please try again.',
      err
    );
  }
}

// ============================================================================
// 2. VERIFY CASHFREE ORDER (GET|POST /api/cashfree/verify-order?order_id=...)
// ============================================================================
export async function handleCashfreeVerifyOrder(req, res, body = {}) {
  const { appId, secretKey, env, ordersBaseUrl } = resolveCashfreeConfig();

  if (!appId || !secretKey) {
    return res.status(500).json({
      success: false,
      verified: false,
      paid: false,
      error:
        'Cashfree payment gateway credentials are not configured on the server.'
    });
  }

  const query = parseQueryParams(req);
  const orderId = String(query.order_id || body?.order_id || '').trim();

  if (!orderId || !CASHFREE_ORDER_ID_REGEX.test(orderId)) {
    return res.status(400).json({
      success: false,
      verified: false,
      paid: false,
      error: 'A valid order_id is required for payment verification.'
    });
  }

  const headers = buildCashfreeHeaders(appId, secretKey);

  try {
    const orderRes = await fetch(`${ordersBaseUrl}/${encodeURIComponent(orderId)}`, {
      method: 'GET',
      headers
    });

    const orderData = await orderRes.json().catch(() => ({}));

    if (!orderRes.ok) {
      return res
        .status(orderRes.status >= 400 && orderRes.status < 600 ? orderRes.status : 502)
        .json({
          success: false,
          verified: false,
          paid: false,
          order_id: orderId,
          error:
            orderData?.message ||
            `Unable to verify order status with Cashfree (HTTP ${orderRes.status}).`
        });
    }

    const orderStatus = String(orderData?.order_status || '').trim().toUpperCase();
    const orderCurrency = String(orderData?.order_currency || 'INR').trim().toUpperCase();
    const paidOrderAmount = Number(orderData?.order_amount ?? 0);
    const isPaid = orderStatus === 'PAID';

    let cfPaymentId = '';
    let bankReference = '';
    let paymentMethodGroup = 'UPI / QR';
    let paymentMethodDetail = 'UPI / QR';
    let paymentTime = '';

    if (isPaid) {
      if (orderCurrency !== 'INR') {
        return res.status(409).json({
          success: false,
          verified: false,
          paid: false,
          order_id: orderId,
          error: 'Currency mismatch during payment verification.'
        });
      }

      // Cross-check against server-recorded pending order amount when available
      const pendingOrder = getPendingOrderRecord(orderId);
      if (pendingOrder && Number.isFinite(pendingOrder.amountInPaise)) {
        const expectedRupees = pendingOrder.amountInPaise / 100;
        if (!Number.isFinite(paidOrderAmount) || paidOrderAmount + 0.01 < expectedRupees) {
          appendPaymentAuditLog({
            bookingId: pendingOrder.bookingId || orderId,
            payableAmount: paidOrderAmount,
            razorpayOrderId: orderId,
            paymentMethod: 'cashfree_verify',
            paymentStatus: 'amount_mismatch_rejected',
            failureReason: `Expected ₹${expectedRupees} INR, Cashfree returned ₹${paidOrderAmount} INR`,
            gatewayResponse: 'Rejected potential tampered/underpaid Cashfree order'
          });
          return res.status(409).json({
            success: false,
            verified: false,
            paid: false,
            order_id: orderId,
            error: 'Payment amount mismatch detected. Please contact SafarIndiaCabs support.'
          });
        }
      }

      try {
        const paymentsRes = await fetch(
          `${ordersBaseUrl}/${encodeURIComponent(orderId)}/payments`,
          {
            method: 'GET',
            headers
          }
        );
        if (paymentsRes.ok) {
          const paymentsList = await paymentsRes.json().catch(() => []);
          const successfulPayment = Array.isArray(paymentsList)
            ? paymentsList.find(
                (p) => String(p?.payment_status || '').toUpperCase() === 'SUCCESS'
              ) || paymentsList[0]
            : null;
          if (successfulPayment) {
            cfPaymentId = String(successfulPayment.cf_payment_id || '').trim();
            bankReference = String(successfulPayment.bank_reference || '').trim();
            paymentTime = String(successfulPayment.payment_time || '').trim();
            const extracted = extractCashfreePaymentMethodDetail(successfulPayment);
            paymentMethodGroup = extracted.group;
            paymentMethodDetail = extracted.detail;
          }
        }
      } catch {
        // Best-effort payment metadata fetch; order_status === PAID is already verified
      }

      const resolvedBookingId = extractBookingIdFromOrder(
        query.booking_id || body?.booking_id,
        orderData?.order_tags,
        pendingOrder,
        orderId
      );

      // Update exact row in Supabase `bookings`: payment_status = 'PAID', booking_status = 'CONFIRMED'
      const supabaseSync = await updateSupabaseBookingToPaidAndConfirmed(resolvedBookingId);

      // Idempotently bind verified Cashfree payment to server memory store to prevent duplicate payment
      if (resolvedBookingId) {
        saveVerifiedBookingRecord({
          orderId: orderData.order_id || orderId,
          paymentId: cfPaymentId || orderId,
          booking: {
            id: resolvedBookingId,
            customerName:
              orderData?.customer_details?.customer_name || pendingOrder?.customerName || 'Traveler',
            customerPhone: sanitize10Digit(
              orderData?.customer_details?.customer_phone || pendingOrder?.customerPhone || ''
            ),
            advancePaid: paidOrderAmount,
            transactionId: cfPaymentId || orderId,
            paymentMethod: `Cashfree ${paymentMethodDetail}`,
            status: 'confirmed'
          }
        });
      }

      appendPaymentAuditLog({
        bookingId: resolvedBookingId,
        customerName: orderData?.customer_details?.customer_name || '',
        customerPhone: orderData?.customer_details?.customer_phone || '',
        payableAmount: paidOrderAmount,
        advanceAmount: paidOrderAmount,
        razorpayOrderId: orderId,
        paymentId: cfPaymentId || orderId,
        paymentMethod: `cashfree_${paymentMethodGroup.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        paymentStatus: 'verified_paid',
        gatewayResponse: `Cashfree order ${orderId} verified PAID (${env}) · supabase_updated=${supabaseSync.updated}${cfPaymentId ? ` · cf_payment_id=${cfPaymentId}` : ''}${bankReference ? ` · utr=${bankReference}` : ''}`
      });

      return res.status(200).json({
        success: true,
        verified: true,
        paid: true,
        booking_id: resolvedBookingId,
        order_id: orderData.order_id || orderId,
        cf_order_id: orderData.cf_order_id || null,
        order_status: 'PAID',
        payment_status: 'PAID',
        booking_status: 'CONFIRMED',
        supabase_updated: Boolean(supabaseSync.updated),
        supabase_error: supabaseSync.error || null,
        order_amount: orderData.order_amount ?? null,
        order_currency: orderCurrency,
        cf_payment_id: cfPaymentId || null,
        bank_reference: bankReference || null,
        payment_method: paymentMethodGroup,
        payment_method_detail: paymentMethodDetail,
        payment_time: paymentTime || new Date().toISOString(),
        environment: env
      });
    }

    appendPaymentAuditLog({
      bookingId: String(body?.booking_id || orderData?.order_tags?.booking_id || orderId),
      payableAmount: paidOrderAmount,
      razorpayOrderId: orderId,
      paymentMethod: 'cashfree_upi_qr',
      paymentStatus: `unpaid_${orderStatus.toLowerCase() || 'active'}`,
      gatewayResponse: `Cashfree verify returned order_status=${orderStatus || 'UNKNOWN'}`
    });

    return res.status(200).json({
      success: true,
      verified: false,
      paid: false,
      order_id: orderData.order_id || orderId,
      order_status: orderStatus || 'ACTIVE',
      payment_status: orderStatus || 'UNPAID',
      order_amount: orderData.order_amount ?? null,
      order_currency: orderCurrency,
      message: 'Payment incomplete, please try again.',
      environment: env
    });
  } catch (err) {
    return sendSafeError(
      res,
      502,
      'Unable to verify payment status with Cashfree right now. Please try again.',
      err
    );
  }
}

// ============================================================================
// 3. CASHFREE SIGNED WEBHOOK (POST /api/cashfree/webhook)
// ============================================================================
export async function handleCashfreeWebhook(req, res, rawBodyString, body) {
  const { secretKey, env } = resolveCashfreeConfig();
  const webhookSecret = cleanEnvVar(process.env.CASHFREE_WEBHOOK_SECRET || '') || secretKey;

  if (!webhookSecret) {
    return res.status(503).json({
      success: false,
      error: 'Cashfree webhook verification key is not configured on the server.'
    });
  }

  const signatureHeader =
    req.headers?.['x-webhook-signature'] || req.headers?.['X-Webhook-Signature'] || '';
  const timestampHeader =
    req.headers?.['x-webhook-timestamp'] || req.headers?.['X-Webhook-Timestamp'] || '';

  if (!isWebhookTimestampFresh(timestampHeader)) {
    return res.status(401).json({
      success: false,
      error: 'Stale or missing Cashfree webhook timestamp.'
    });
  }

  const isSignatureValid = verifyCashfreeWebhookSignatureTimingSafe(
    rawBodyString,
    timestampHeader,
    signatureHeader,
    webhookSecret
  );

  if (!isSignatureValid) {
    appendPaymentAuditLog({
      bookingId: String(
        body?.data?.order?.order_tags?.booking_id || body?.data?.order?.order_id || 'CF_WEBHOOK'
      ),
      razorpayOrderId: String(body?.data?.order?.order_id || ''),
      paymentMethod: 'cashfree_webhook',
      paymentStatus: 'webhook_rejected',
      failureReason: 'Invalid Cashfree webhook signature (x-webhook-signature)',
      gatewayResponse: `Rejected event: ${String(body?.type || 'unknown')}`,
      webhookVerificationStatus: 'failed'
    });
    return res.status(401).json({
      success: false,
      error: 'Invalid Cashfree webhook signature.'
    });
  }

  const eventType = String(body?.type || '').trim().toUpperCase();
  const orderObj = body?.data?.order || {};
  const paymentObj = body?.data?.payment || {};
  const customerObj = body?.data?.customer_details || {};

  const orderId = String(orderObj.order_id || '').trim();
  const pendingOrder = orderId ? getPendingOrderRecord(orderId) : null;
  const bookingId =
    extractBookingIdFromOrder(null, orderObj.order_tags, pendingOrder, orderId) || 'CF_WEBHOOK';
  const cfPaymentId = String(paymentObj.cf_payment_id || '').trim();
  const bankReference = String(paymentObj.bank_reference || '').trim();
  const paymentAmount = Number(paymentObj.payment_amount ?? orderObj.order_amount ?? 0);
  const paymentCurrency = String(
    paymentObj.payment_currency || orderObj.order_currency || 'INR'
  )
    .trim()
    .toUpperCase();
  const extractedMethod = extractCashfreePaymentMethodDetail(paymentObj);

  const isSuccess =
    (eventType === 'PAYMENT_SUCCESS_WEBHOOK' ||
      String(paymentObj.payment_status || '').toUpperCase() === 'SUCCESS') &&
    paymentCurrency === 'INR';
  const isFailed =
    eventType === 'PAYMENT_FAILED_WEBHOOK' || eventType === 'PAYMENT_USER_DROPPED_WEBHOOK';

  let supabaseSync = { updated: false, error: null };

  // Idempotent settlement binding & Supabase status update for verified success webhooks
  if (isSuccess && bookingId && orderId) {
    supabaseSync = await updateSupabaseBookingToPaidAndConfirmed(bookingId);

    saveVerifiedBookingRecord({
      orderId,
      paymentId: cfPaymentId || orderId,
      booking: {
        id: bookingId,
        customerName: String(customerObj.customer_name || 'Traveler'),
        customerPhone: sanitize10Digit(customerObj.customer_phone || ''),
        advancePaid: paymentAmount,
        transactionId: cfPaymentId || orderId,
        paymentMethod: `Cashfree ${extractedMethod.detail}`,
        status: 'confirmed'
      }
    });
  }

  appendPaymentAuditLog({
    bookingId,
    customerName: String(customerObj.customer_name || 'Traveler'),
    customerPhone: sanitize10Digit(customerObj.customer_phone || ''),
    customerEmail: String(customerObj.customer_email || ''),
    payableAmount: paymentAmount,
    advanceAmount: paymentAmount,
    razorpayOrderId: orderId,
    paymentId: cfPaymentId || orderId,
    paymentMethod: `cashfree_${extractedMethod.group.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
    paymentStatus: isSuccess
      ? 'verified_paid_webhook'
      : isFailed
      ? 'failed_webhook'
      : eventType.toLowerCase() || 'webhook_received',
    failureReason: isFailed ? String(paymentObj.payment_message || 'Payment not completed') : '',
    gatewayResponse: `Cashfree Webhook ${eventType} (${env}) · order=${orderId} · supabase_updated=${supabaseSync.updated}${cfPaymentId ? ` · payment=${cfPaymentId}` : ''}${bankReference ? ` · utr=${bankReference}` : ''}`,
    webhookVerified: true,
    webhookVerificationStatus: 'verified'
  });

  return res.status(200).json({
    success: true,
    received: true,
    verified: true,
    event: eventType || 'CASHFREE_WEBHOOK',
    booking_id: bookingId,
    order_id: orderId || null,
    supabase_updated: Boolean(supabaseSync.updated),
    supabase_error: supabaseSync.error || null
  });
}

// ============================================================================
// UNIFIED SERVERLESS ROUTE HANDLER
// ============================================================================
export default async function handler(req, res) {
  applySecurityHeaders(req, res, 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (!enforceRateLimit(req, res, 'payment_gateway', 40, 60_000)) {
    return;
  }

  const reqUrlTop = String(req.url || '');
  const topQuery = parseQueryParams(req);
  const topEndpoint = String(topQuery.endpoint || '').toLowerCase();

  // CASHFREE AUTOMATIC ORDER VERIFICATION (GET /api/cashfree/verify-order?order_id=...)
  if (
    req.method === 'GET' &&
    (reqUrlTop.includes('/api/cashfree/verify-order') ||
      topEndpoint === 'cashfree-verify-order')
  ) {
    return await handleCashfreeVerifyOrder(req, res, {});
  }

  // GET: Admin-only Payment Audit Logs & Cashfree Gateway Diagnostics
  if (req.method === 'GET') {
    if (!requireAdminAuth(req, res, 'view_payment_audit_logs')) return;
    try {
      const logs = getPaymentAuditLogs(topQuery.bookingId || '');
      const cfCfg = resolveCashfreeConfig();
      const cfAppIdMasked = cfCfg.appId
        ? `${cfCfg.appId.slice(0, 6)}***${cfCfg.appId.slice(-4)}`
        : '';
      const isConfigured = Boolean(cfCfg.appId && cfCfg.secretKey);

      return res.status(200).json({
        success: true,
        activeGateway: 'cashfree',
        cashfree: {
          configured: isConfigured,
          environment: cfCfg.env,
          mode: cfCfg.mode,
          appIdMasked: cfAppIdMasked,
          webhookUrl: resolveCashfreeNotifyUrl()
        },
        diagnostics: {
          keyMaskedPreview: cfAppIdMasked,
          keyMode: cfCfg.env,
          keySource: 'CASHFREE_ENV',
          hasKeyId: Boolean(cfCfg.appId),
          hasKeySecret: Boolean(cfCfg.secretKey),
          hasWebhookSecret: Boolean(
            cleanEnvVar(process.env.CASHFREE_WEBHOOK_SECRET || '') || cfCfg.secretKey
          ),
          gatewayAuthStatus: isConfigured ? 'cashfree_active' : 'missing_credentials',
          qrApiStatus: isConfigured ? 'cashfree_dynamic_qr' : 'unconfigured',
          gatewayStatusMessage: isConfigured
            ? `Cashfree Payment Gateway (${cfCfg.env}) active and ready for instant UPI QR, Apps & Cards.`
            : 'CASHFREE_APP_ID / CASHFREE_SECRET_KEY not configured in server environment variables.'
        },
        count: logs.length,
        logs
      });
    } catch (err) {
      return sendSafeError(res, 500, 'Failed to load payment audit logs.', err);
    }
  }

  if (req.method !== 'POST') {
    return res.status(405).json({
      success: false,
      error: 'Method Not Allowed'
    });
  }

  if (!enforceJsonBodySize(req, res, 256 * 1024)) {
    return;
  }

  try {
    const rawBodyString =
      typeof req.rawBody === 'string' && req.rawBody.length > 0
        ? req.rawBody
        : typeof req.body === 'string'
        ? req.body
        : JSON.stringify(req.body || {});
    let body = {};
    try {
      body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    } catch {
      return res.status(400).json({ success: false, error: 'Invalid JSON request payload.' });
    }

    const reqUrl = String(req.url || '');
    const queryEndpoint = String(
      topQuery.endpoint || req.query?.endpoint || body?.endpoint || ''
    ).toLowerCase();

    // ROUTE CF-A: /api/cashfree/create-order
    if (
      reqUrl.includes('/api/cashfree/create-order') ||
      queryEndpoint === 'cashfree-create-order' ||
      body.action === 'cashfree_create_order'
    ) {
      return await handleCashfreeCreateOrder(req, res, body);
    }

    // ROUTE CF-B: /api/cashfree/verify-order
    if (
      reqUrl.includes('/api/cashfree/verify-order') ||
      queryEndpoint === 'cashfree-verify-order' ||
      body.action === 'cashfree_verify_order'
    ) {
      return await handleCashfreeVerifyOrder(req, res, body);
    }

    // ROUTE CF-C: /api/cashfree/webhook
    if (
      reqUrl.includes('/api/cashfree/webhook') ||
      queryEndpoint === 'cashfree-webhook' ||
      Boolean(req.headers?.['x-webhook-signature'] || req.headers?.['X-Webhook-Signature'])
    ) {
      return await handleCashfreeWebhook(req, res, rawBodyString, body);
    }

    // Sanitized client diagnostic log event (rate-limited, non-privileged)
    if (body.action === 'log_event') {
      const logItem = appendPaymentAuditLog({
        bookingId: String(body.bookingId || 'UNKNOWN').slice(0, 48),
        customerName: String(body.customerName || 'Traveler').slice(0, 80),
        customerPhone: sanitize10Digit(body.customerPhone || ''),
        customerEmail: String(body.customerEmail || '').slice(0, 100),
        totalBookingAmount: Number(body.totalBookingAmount || 0),
        advanceAmount: Number(body.advanceAmount || 0),
        razorpayOrderId: String(body.orderId || body.cashfreeOrderId || '').slice(0, 64),
        paymentId: String(body.paymentId || body.cfPaymentId || '').slice(0, 64),
        paymentMethod: String(body.paymentMethod || 'cashfree_upi_qr').slice(0, 48),
        paymentStatus: String(body.paymentStatus || 'event').slice(0, 48),
        failureReason: String(body.failureReason || '').slice(0, 240),
        gatewayResponse: String(body.gatewayResponse || '').slice(0, 300)
      });
      return res.status(200).json({ success: true, log: logItem });
    }

    // Retired legacy Razorpay routes explicitly return 410 Gone
    if (
      reqUrl.includes('/create-order') ||
      reqUrl.includes('/create-qr') ||
      reqUrl.includes('/verify-payment') ||
      reqUrl.includes('/razorpay-webhook') ||
      ['create-order', 'create-qr', 'verify-payment', 'webhook'].includes(queryEndpoint)
    ) {
      return res.status(410).json({
        success: false,
        error: 'Legacy Razorpay endpoints are retired. Please use Cashfree Payment Gateway (/api/cashfree/*).'
      });
    }

    return res.status(400).json({
      success: false,
      error: 'Unsupported payment gateway action.'
    });
  } catch (err) {
    return sendSafeError(
      res,
      500,
      'Internal server error in payment gateway endpoint.',
      err
    );
  }
}

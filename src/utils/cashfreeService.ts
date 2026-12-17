/**
 * Cashfree Payment Gateway (v3 JS SDK) Production Service
 *
 * Flow:
 * 1. Loads Cashfree v3 SDK (`https://sdk.cashfree.com/js/v3/cashfree.js`).
 * 2. Calls `/api/cashfree/create-order` on our server to obtain `{ order_id, payment_session_id, mode }`.
 * 3. Opens Cashfree's native modal (`cashfree.checkout({ paymentSessionId, redirectTarget: "_modal" })`)
 *    with dynamic UPI QR, 5-minute expiry timer, UPI intent apps, Cards & NetBanking — OR opens
 *    Cashfree's hosted page (`redirectTarget: "_self"`) as a resilient fallback for strict mobile/WebView browsers.
 * 4. Immediately calls `/api/cashfree/verify-order?order_id=<order_id>` on our server to verify
 *    `order_status === "PAID"` before confirming any booking.
 */

import { BookingRecord } from '../types';

const CASHFREE_SDK_URL = 'https://sdk.cashfree.com/js/v3/cashfree.js';
const PENDING_CF_CHECKOUT_KEY = 'safar_pending_cashfree_checkout_v1';

interface CashfreeCheckoutResult {
  error?: {
    message?: string;
    code?: string;
    type?: string;
  };
  redirect?: boolean;
  paymentDetails?: {
    paymentMessage?: string;
  };
}

interface CashfreeSdkInstance {
  checkout: (options: {
    paymentSessionId: string;
    redirectTarget?: '_modal' | '_self' | '_blank' | '_top';
    returnUrl?: string;
  }) => Promise<CashfreeCheckoutResult | undefined>;
}

type CashfreeSdkFactory = (config: {
  mode: 'production' | 'sandbox';
}) => CashfreeSdkInstance;

declare global {
  interface Window {
    Cashfree?: CashfreeSdkFactory;
  }
}

export interface PendingCashfreeCheckoutRecord {
  orderId: string;
  bookingDraft: BookingRecord;
  createdAt: number;
}

export function savePendingCashfreeCheckout(
  orderId: string,
  bookingDraft: BookingRecord
): void {
  try {
    const payload: PendingCashfreeCheckoutRecord = {
      orderId,
      bookingDraft,
      createdAt: Date.now()
    };
    localStorage.setItem(PENDING_CF_CHECKOUT_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function readPendingCashfreeCheckout(): PendingCashfreeCheckoutRecord | null {
  try {
    const raw = localStorage.getItem(PENDING_CF_CHECKOUT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingCashfreeCheckoutRecord;
    if (!parsed?.orderId || !parsed?.bookingDraft) return null;
    // Expire stale pending records older than 2 hours
    if (Date.now() - Number(parsed.createdAt || 0) > 2 * 60 * 60 * 1000) {
      localStorage.removeItem(PENDING_CF_CHECKOUT_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingCashfreeCheckout(): void {
  try {
    localStorage.removeItem(PENDING_CF_CHECKOUT_KEY);
  } catch {
    // Ignore storage errors
  }
}

let sdkLoadPromise: Promise<CashfreeSdkFactory> | null = null;

/**
 * Idempotently loads Cashfree v3 JS SDK (`https://sdk.cashfree.com/js/v3/cashfree.js`).
 */
export function loadCashfreeSdk(timeoutMs = 12000): Promise<CashfreeSdkFactory> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Cashfree SDK can only load in a browser environment.'));
  }

  if (typeof window.Cashfree === 'function') {
    return Promise.resolve(window.Cashfree);
  }

  if (sdkLoadPromise) {
    return sdkLoadPromise;
  }

  sdkLoadPromise = new Promise<CashfreeSdkFactory>((resolve, reject) => {
    let settled = false;
    const finishResolve = (factory: CashfreeSdkFactory) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(factory);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sdkLoadPromise = null;
      reject(err);
    };

    const timer = window.setTimeout(() => {
      finishReject(
        new Error(
          'Cashfree payment SDK timed out while loading. Please check your internet connection and try again.'
        )
      );
    }, timeoutMs);

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${CASHFREE_SDK_URL}"]`
    );

    if (existingScript) {
      if (typeof window.Cashfree === 'function') {
        finishResolve(window.Cashfree);
        return;
      }
      existingScript.addEventListener(
        'load',
        () => {
          if (typeof window.Cashfree === 'function') {
            finishResolve(window.Cashfree);
          } else {
            finishReject(new Error('Cashfree SDK loaded but window.Cashfree is unavailable.'));
          }
        },
        { once: true }
      );
      existingScript.addEventListener(
        'error',
        () => {
          finishReject(
            new Error(
              'Unable to load Cashfree Checkout SDK. Please disable any ad-blocker or check your network.'
            )
          );
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = CASHFREE_SDK_URL;
    script.async = true;
    script.onload = () => {
      if (typeof window.Cashfree === 'function') {
        finishResolve(window.Cashfree);
      } else {
        finishReject(new Error('Cashfree SDK loaded but window.Cashfree is unavailable.'));
      }
    };
    script.onerror = () => {
      finishReject(
        new Error(
          'Unable to load Cashfree Checkout SDK (https://sdk.cashfree.com/js/v3/cashfree.js). Please check your internet connection or disable any ad-blocker.'
        )
      );
    };
    document.head.appendChild(script);
  });

  return sdkLoadPromise;
}

export type CashfreeCheckoutStep =
  | 'creating_order'
  | 'awaiting_payment'
  | 'verifying'
  | 'confirming';

export interface CashfreeCreateOrderRequest {
  bookingId: string;
  orderAmount: number;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  orderNote?: string;
  returnUrl?: string;
  orderTags?: {
    trip_type?: string;
    route?: string;
    vehicle?: string;
    payment_mode?: string;
  };
}

export interface CashfreeCreateOrderResponse {
  success: boolean;
  order_id?: string;
  cf_order_id?: string | null;
  payment_session_id?: string;
  order_amount?: number;
  order_currency?: string;
  order_status?: string;
  environment?: string;
  mode?: 'production' | 'sandbox';
  error?: string;
  cashfree_code?: string | null;
  cashfree_type?: string | null;
}

function buildCurrentOriginReturnUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin?.startsWith('https://')) {
    return `${window.location.origin.replace(/\/+$/, '')}/?cf_order_id={order_id}`;
  }
  return 'https://safarindiacabs.com/?cf_order_id={order_id}';
}

/**
 * Calls our serverless backend `/api/cashfree/create-order` to create a Cashfree PG order.
 */
export async function createCashfreeOrder(
  params: CashfreeCreateOrderRequest
): Promise<CashfreeCreateOrderResponse> {
  const cleanPhone = String(params.customerPhone || '')
    .replace(/\D/g, '')
    .slice(-10);
  const cleanBooking = String(params.bookingId || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  const uniqueOrderId = cleanBooking
    ? `SIC_${cleanBooking}_${Date.now()}`.slice(0, 48)
    : `SIC_${Date.now()}`;

  const response = await fetch('/api/cashfree/create-order', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      booking_id: cleanBooking,
      order_id: uniqueOrderId,
      order_amount: Number(Number(params.orderAmount).toFixed(2)),
      order_currency: 'INR',
      order_note: params.orderNote || `SafarIndiaCabs Booking ${cleanBooking}`,
      return_url: params.returnUrl || buildCurrentOriginReturnUrl(),
      ...(params.orderTags ? { order_tags: params.orderTags } : {}),
      customer_details: {
        customer_id: `CUST_${cleanPhone}`,
        customer_name: params.customerName.trim() || 'Traveler',
        customer_phone: cleanPhone,
        customer_email:
          params.customerEmail?.trim() || `booking.${cleanPhone}@safarindiacabs.com`
      }
    })
  });

  const data: CashfreeCreateOrderResponse = await response.json().catch(() => ({
    success: false,
    error: `Unexpected server response (HTTP ${response.status}).`
  }));

  if (!response.ok || !data.success || !data.payment_session_id || !data.order_id) {
    return {
      success: false,
      error:
        data.error ||
        `Unable to initialize Cashfree payment order (HTTP ${response.status}).`,
      cashfree_code: data.cashfree_code,
      cashfree_type: data.cashfree_type
    };
  }

  return data;
}

export interface CashfreeVerifyOrderResponse {
  success: boolean;
  verified: boolean;
  paid: boolean;
  order_id?: string;
  booking_id?: string;
  cf_order_id?: string | null;
  order_status?: string;
  payment_status?: string;
  order_amount?: number | null;
  order_currency?: string;
  cf_payment_id?: string | null;
  bank_reference?: string | null;
  payment_method?: string;
  payment_method_detail?: string;
  payment_time?: string;
  supabase_updated?: boolean;
  supabase_error?: string | null;
  message?: string;
  error?: string;
}

/**
 * Verifies payment status directly with Cashfree via `/api/cashfree/verify-order?order_id=<order_id>`.
 * Only returns `paid: true` when Cashfree's server API returns `order_status === "PAID"`.
 */
export async function verifyCashfreeOrder(
  orderId: string,
  bookingId?: string
): Promise<CashfreeVerifyOrderResponse> {
  const cleanOrderId = String(orderId || '').trim();
  const cleanBookingId = String(bookingId || '').trim().toUpperCase();
  if (!cleanOrderId) {
    return {
      success: false,
      verified: false,
      paid: false,
      error: 'Missing order_id for payment verification.'
    };
  }

  const queryParams = new URLSearchParams({ order_id: cleanOrderId });
  if (cleanBookingId) {
    queryParams.set('booking_id', cleanBookingId);
  }

  const response = await fetch(
    `/api/cashfree/verify-order?${queryParams.toString()}`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json'
      }
    }
  );

  const data: CashfreeVerifyOrderResponse = await response.json().catch(() => ({
    success: false,
    verified: false,
    paid: false,
    error: `Unable to verify payment status (HTTP ${response.status}).`
  }));

  if (!response.ok || !data.success) {
    return {
      success: false,
      verified: false,
      paid: false,
      order_id: cleanOrderId,
      error: data.error || `Payment verification failed (HTTP ${response.status}).`
    };
  }

  const isPaid = Boolean(data.paid) && String(data.order_status || '').toUpperCase() === 'PAID';
  return {
    ...data,
    verified: isPaid,
    paid: isPaid
  };
}

export interface LaunchCashfreeCheckoutParams {
  bookingId: string;
  orderAmount: number;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  orderNote?: string;
  orderTags?: {
    trip_type?: string;
    route?: string;
    vehicle?: string;
    payment_mode?: string;
  };
  bookingDraft?: BookingRecord;
  redirectTarget?: '_modal' | '_self';
  onStatusChange?: (status: string) => void;
  onStepChange?: (step: CashfreeCheckoutStep) => void;
  onOrderCreated?: (orderId: string) => void;
}

export interface LaunchCashfreeCheckoutOutcome {
  paid: boolean;
  redirecting?: boolean;
  orderId?: string;
  cfPaymentId?: string;
  bankReference?: string;
  paymentMethod?: string;
  paymentMethodDetail?: string;
  paymentTime?: string;
  orderStatus?: string;
  supabaseUpdated?: boolean;
  supabaseError?: string | null;
  errorMessage?: string;
  sdkErrorDetail?: string;
}

/**
 * Full end-to-end Cashfree v3 checkout:
 * 1. Creates Cashfree order on server + loads v3 JS SDK.
 * 2. Saves pending booking draft so redirect returns (`?cf_order_id=...`) auto-verify cleanly.
 * 3. Opens Cashfree `_modal` (or `_self` hosted page when requested).
 * 4. Automatically calls `/api/cashfree/verify-order?order_id=<order_id>` once the modal closes/completes
 *    (with automatic 2-stage settlement retry for brief UPI bank lag).
 * 5. Confirms ONLY when Cashfree server API confirms `order_status === "PAID"`.
 */
export async function launchCashfreeModalCheckout(
  params: LaunchCashfreeCheckoutParams
): Promise<LaunchCashfreeCheckoutOutcome> {
  const targetMode: '_modal' | '_self' = params.redirectTarget || '_modal';

  try {
    params.onStepChange?.('creating_order');
    params.onStatusChange?.('Creating encrypted Cashfree payment order...');

    const [cashfreeFactory, orderRes] = await Promise.all([
      loadCashfreeSdk(12000),
      createCashfreeOrder({
        bookingId: params.bookingId,
        orderAmount: params.orderAmount,
        customerName: params.customerName,
        customerPhone: params.customerPhone,
        customerEmail: params.customerEmail,
        orderNote: params.orderNote,
        orderTags: params.orderTags
      })
    ]);

    if (!orderRes.success || !orderRes.payment_session_id || !orderRes.order_id) {
      return {
        paid: false,
        errorMessage:
          orderRes.error || 'Unable to start Cashfree checkout right now. Please try again.'
      };
    }

    const orderId = orderRes.order_id;
    params.onOrderCreated?.(orderId);

    if (params.bookingDraft) {
      savePendingCashfreeCheckout(orderId, {
        ...params.bookingDraft,
        cashfreeOrderId: orderId
      });
    }

    params.onStepChange?.('awaiting_payment');
    params.onStatusChange?.(
      targetMode === '_self'
        ? 'Redirecting to Cashfree secure payment page...'
        : 'Complete UPI QR, App, or Card payment in Cashfree popup...'
    );

    const sdkMode: 'production' | 'sandbox' =
      orderRes.mode === 'sandbox' ? 'sandbox' : 'production';
    const cashfree = cashfreeFactory({ mode: sdkMode });
    const concreteReturnUrl = buildCurrentOriginReturnUrl().replace(
      '{order_id}',
      encodeURIComponent(orderId)
    );

    const checkoutResult = await cashfree.checkout({
      paymentSessionId: orderRes.payment_session_id,
      redirectTarget: targetMode,
      returnUrl: concreteReturnUrl
    });

    // If Cashfree initiated a full-page redirect (_self or 3DS/UPI full redirect), let browser navigate
    if (checkoutResult?.redirect) {
      return {
        paid: false,
        redirecting: true,
        orderId
      };
    }

    const sdkErrorMsg = checkoutResult?.error?.message
      ? String(checkoutResult.error.message).trim()
      : '';

    // Always verify authoritatively with our backend regardless of client modal return shape
    params.onStepChange?.('verifying');
    params.onStatusChange?.('Verifying payment directly with Cashfree & bank...');
    const verifyRes = await verifyCashfreeOrder(orderId, params.bookingId);

    if (verifyRes.paid && verifyRes.order_status === 'PAID') {
      clearPendingCashfreeCheckout();
      params.onStepChange?.('confirming');
      return {
        paid: true,
        orderId,
        cfPaymentId: verifyRes.cf_payment_id || orderId,
        bankReference: verifyRes.bank_reference || undefined,
        paymentMethod: verifyRes.payment_method || 'UPI / QR',
        paymentMethodDetail: verifyRes.payment_method_detail || verifyRes.payment_method || 'UPI / QR',
        paymentTime: verifyRes.payment_time || new Date().toISOString(),
        orderStatus: 'PAID',
        supabaseUpdated: Boolean(verifyRes.supabase_updated),
        supabaseError: verifyRes.supabase_error || null
      };
    }

    // Automatic 2-stage settlement retry (1.5s + 2.5s) if Cashfree indicated payment attempt
    if (checkoutResult?.paymentDetails) {
      for (const waitMs of [1500, 2500]) {
        params.onStatusChange?.('Confirming instant bank settlement with Cashfree...');
        await new Promise((r) => window.setTimeout(r, waitMs));
        const retryVerify = await verifyCashfreeOrder(orderId, params.bookingId);
        if (retryVerify.paid && retryVerify.order_status === 'PAID') {
          clearPendingCashfreeCheckout();
          params.onStepChange?.('confirming');
          return {
            paid: true,
            orderId,
            cfPaymentId: retryVerify.cf_payment_id || orderId,
            bankReference: retryVerify.bank_reference || undefined,
            paymentMethod: retryVerify.payment_method || 'UPI / QR',
            paymentMethodDetail:
              retryVerify.payment_method_detail || retryVerify.payment_method || 'UPI / QR',
            paymentTime: retryVerify.payment_time || new Date().toISOString(),
            orderStatus: 'PAID',
            supabaseUpdated: Boolean(retryVerify.supabase_updated),
            supabaseError: retryVerify.supabase_error || null
          };
        }
      }
    }

    return {
      paid: false,
      orderId,
      orderStatus: verifyRes.order_status || 'UNPAID',
      sdkErrorDetail: sdkErrorMsg || undefined,
      errorMessage: sdkErrorMsg
        ? `Payment incomplete: ${sdkErrorMsg}`
        : 'Payment incomplete, please try again.'
    };
  } catch (err: any) {
    return {
      paid: false,
      errorMessage:
        err?.message || 'Payment incomplete, please try again.'
    };
  }
}

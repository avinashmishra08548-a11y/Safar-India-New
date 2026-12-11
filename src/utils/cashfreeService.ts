/**
 * Cashfree Payment Gateway (v3 JS SDK) Production Service
 *
 * Flow:
 * 1. Loads Cashfree v3 SDK (`https://sdk.cashfree.com/js/v3/cashfree.js`).
 * 2. Calls `/api/cashfree/create-order` on our server to obtain `{ order_id, payment_session_id, mode }`.
 * 3. Opens Cashfree's native modal (`cashfree.checkout({ paymentSessionId, redirectTarget: "_modal" })`)
 *    with dynamic UPI QR, 5-minute expiry timer, UPI intent apps, Cards & NetBanking.
 * 4. Immediately calls `/api/cashfree/verify-order?order_id=<order_id>` on our server to verify
 *    `order_status === "PAID"` before confirming any booking.
 */

const CASHFREE_SDK_URL = 'https://sdk.cashfree.com/js/v3/cashfree.js';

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

export interface CashfreeCreateOrderRequest {
  bookingId: string;
  orderAmount: number;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  orderNote?: string;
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
        `Unable to initialize Cashfree payment order (HTTP ${response.status}).`
    };
  }

  return data;
}

export interface CashfreeVerifyOrderResponse {
  success: boolean;
  verified: boolean;
  paid: boolean;
  order_id?: string;
  cf_order_id?: string | null;
  order_status?: string;
  payment_status?: string;
  order_amount?: number | null;
  order_currency?: string;
  cf_payment_id?: string | null;
  bank_reference?: string | null;
  payment_method?: string;
  message?: string;
  error?: string;
}

/**
 * Verifies payment status directly with Cashfree via `/api/cashfree/verify-order?order_id=<order_id>`.
 * Only returns `paid: true` when Cashfree's server API returns `order_status === "PAID"`.
 */
export async function verifyCashfreeOrder(
  orderId: string
): Promise<CashfreeVerifyOrderResponse> {
  const cleanOrderId = String(orderId || '').trim();
  if (!cleanOrderId) {
    return {
      success: false,
      verified: false,
      paid: false,
      error: 'Missing order_id for payment verification.'
    };
  }

  const response = await fetch(
    `/api/cashfree/verify-order?order_id=${encodeURIComponent(cleanOrderId)}`,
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
  onStatusChange?: (status: string) => void;
  onOrderCreated?: (orderId: string) => void;
}

export interface LaunchCashfreeCheckoutOutcome {
  paid: boolean;
  orderId?: string;
  cfPaymentId?: string;
  bankReference?: string;
  paymentMethod?: string;
  orderStatus?: string;
  errorMessage?: string;
}

/**
 * Full end-to-end Cashfree v3 modal checkout:
 * 1. Creates Cashfree order on server + loads v3 JS SDK.
 * 2. Opens Cashfree `_modal` checkout (dynamic QR + UPI + Cards + NetBanking).
 * 3. Automatically calls `/api/cashfree/verify-order?order_id=<order_id>` once the modal closes/completes.
 * 4. Confirms ONLY when Cashfree server API confirms `order_status === "PAID"`.
 */
export async function launchCashfreeModalCheckout(
  params: LaunchCashfreeCheckoutParams
): Promise<LaunchCashfreeCheckoutOutcome> {
  try {
    params.onStatusChange?.('Initializing secure Cashfree payment session...');

    const [cashfreeFactory, orderRes] = await Promise.all([
      loadCashfreeSdk(12000),
      createCashfreeOrder({
        bookingId: params.bookingId,
        orderAmount: params.orderAmount,
        customerName: params.customerName,
        customerPhone: params.customerPhone,
        customerEmail: params.customerEmail,
        orderNote: params.orderNote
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
    params.onStatusChange?.('Opening Cashfree instant UPI / QR checkout...');

    const sdkMode: 'production' | 'sandbox' =
      orderRes.mode === 'sandbox' ? 'sandbox' : 'production';
    const cashfree = cashfreeFactory({ mode: sdkMode });

    const checkoutResult = await cashfree.checkout({
      paymentSessionId: orderRes.payment_session_id,
      redirectTarget: '_modal'
    });

    // Always verify authoritatively with our backend regardless of client modal return shape
    params.onStatusChange?.('Verifying payment automatically with Cashfree...');
    const verifyRes = await verifyCashfreeOrder(orderId);

    if (verifyRes.paid && verifyRes.order_status === 'PAID') {
      return {
        paid: true,
        orderId,
        cfPaymentId: verifyRes.cf_payment_id || orderId,
        bankReference: verifyRes.bank_reference || undefined,
        paymentMethod: verifyRes.payment_method || 'UPI / QR',
        orderStatus: 'PAID'
      };
    }

    // One fast retry after 1.5s if Cashfree modal indicated paymentDetails (handles brief bank settlement lag)
    if (checkoutResult?.paymentDetails) {
      await new Promise((r) => window.setTimeout(r, 1500));
      const retryVerify = await verifyCashfreeOrder(orderId);
      if (retryVerify.paid && retryVerify.order_status === 'PAID') {
        return {
          paid: true,
          orderId,
          cfPaymentId: retryVerify.cf_payment_id || orderId,
          bankReference: retryVerify.bank_reference || undefined,
          paymentMethod: retryVerify.payment_method || 'UPI / QR',
          orderStatus: 'PAID'
        };
      }
    }

    return {
      paid: false,
      orderId,
      orderStatus: verifyRes.order_status || 'UNPAID',
      errorMessage: 'Payment incomplete, please try again.'
    };
  } catch (err: any) {
    return {
      paid: false,
      errorMessage:
        err?.message || 'Payment incomplete, please try again.'
    };
  }
}

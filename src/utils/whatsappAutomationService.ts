/**
 * SafarIndiaCabs Official Meta WhatsApp Cloud API Automation Client
 *
 * Coordinates between Supabase Edge Functions and Vercel `/api/send-booking-sms`:
 * 1. One-click Meta WhatsApp template creation (`setup-whatsapp-templates`)
 * 2. Logged-in customer fare search tracking (`ride_searches` -> 15-min abandoned reminder)
 * 3. Driver assignment persistence + dual WhatsApp alerts (`driver_assigned_customer` & `driver_pickup_alert`)
 * 4. Post-payment booking confirmation alerts (`booking_confirmed_customer` & `new_booking_admin`)
 */

import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '../lib/supabase';
import { getAdminAuthHeaders } from './adminAuth';

export interface MetaTemplateSetupItem {
  name: string;
  category: string;
  language: string;
  success: boolean;
  alreadyExists?: boolean;
  status?: string;
  templateId?: string;
  error?: string;
}

export interface MetaTemplateSetupResponse {
  success: boolean;
  source?: 'supabase_edge' | 'vercel_api';
  wabaId?: string;
  graphVersion?: string;
  summary?: string;
  results?: MetaTemplateSetupItem[];
  error?: string;
}

function getEdgeFunctionUrl(functionName: string): string {
  const base = String(SUPABASE_URL || '').trim().replace(/\/$/, '');
  if (!base) return '';
  return `${base}/functions/v1/${functionName}`;
}

function buildEdgeHeaders(includeAdmin = false): Record<string, string> {
  const base: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (SUPABASE_ANON_KEY) {
    base.apikey = SUPABASE_ANON_KEY;
    base.Authorization = `Bearer ${SUPABASE_ANON_KEY}`;
  }
  return includeAdmin ? getAdminAuthHeaders(base) : base;
}

/**
 * 1. One-Click Meta WhatsApp Templates Setup (Admin Only)
 * Tries Supabase Edge Function `setup-whatsapp-templates` first, then falls back to `/api/send-booking-sms?endpoint=setup-templates`.
 */
export async function createWhatsAppTemplatesViaApi(): Promise<MetaTemplateSetupResponse> {
  const edgeUrl = getEdgeFunctionUrl('setup-whatsapp-templates');
  let edgeError = '';

  if (edgeUrl) {
    try {
      const edgeRes = await fetch(edgeUrl, {
        method: 'POST',
        headers: buildEdgeHeaders(true),
        body: JSON.stringify({})
      });
      const edgeData = await edgeRes.json().catch(() => null);
      if (edgeRes.ok && edgeData && Array.isArray(edgeData.results)) {
        return { ...edgeData, source: 'supabase_edge' };
      }
      if (edgeData?.error) {
        edgeError = String(edgeData.error);
      }
    } catch (err) {
      edgeError = err instanceof Error ? err.message : 'Supabase Edge Function unreachable';
    }
  }

  // Fallback to Vercel server-side API route (uses WHATSAPP_WABA_ID + WHATSAPP_ACCESS_TOKEN from Vercel env)
  try {
    const apiRes = await fetch('/api/send-booking-sms?endpoint=setup-templates', {
      method: 'POST',
      headers: getAdminAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ endpoint: 'setup-templates' })
    });
    const apiData = await apiRes.json().catch(() => null);
    if (apiData && Array.isArray(apiData.results)) {
      return { ...apiData, source: 'vercel_api' };
    }
    return {
      success: false,
      error: apiData?.error || edgeError || 'Could not submit templates to Meta Graph API.'
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : edgeError || 'Network error submitting templates.'
    };
  }
}

/**
 * 2. Track Logged-In Customer Fare Search for Abandoned Search Recovery (`ride_searches`)
 * Inserts/upserts into `ride_searches` with:
 * `customer_name`, `phone`, `pickup`, `drop`, `trip_type`, `vehicle_type`, `estimated_fare`, `status = 'SEARCHED'`
 */
const recentTrackedSearchKeys = new Map<string, number>();

export async function trackCustomerFareSearch(params: {
  customerPhone: string;
  customerName: string;
  tripType: string;
  pickupCity: string;
  dropCity: string;
  vehicleType?: string;
  pickupDate?: string;
  distanceKm?: number;
  estimatedFare: number;
}): Promise<void> {
  const cleanPhone = String(params.customerPhone || '').replace(/\D/g, '').slice(-10);
  const pickup = String(params.pickupCity || '').trim();
  const drop = String(params.dropCity || '').trim();
  if (cleanPhone.length !== 10 || !pickup || !drop) return;

  const customerName = String(params.customerName || 'Traveler').trim() || 'Traveler';
  const tripType = String(params.tripType || 'oneway').trim();
  const vehicleType = String(params.vehicleType || 'Sedan AC').trim();
  const estimatedFare = Math.max(0, Math.round(Number(params.estimatedFare || 0)));

  // Deduplicate identical route search within 5 minutes
  const key = `${cleanPhone}:${pickup.toLowerCase()}:${drop.toLowerCase()}:${tripType}:${vehicleType}`;
  const lastTracked = recentTrackedSearchKeys.get(key) || 0;
  if (Date.now() - lastTracked < 5 * 60 * 1000) return;
  recentTrackedSearchKeys.set(key, Date.now());

  // 1. Direct Supabase `ride_searches` insert/update with the exact requested schema columns
  try {
    const { data: existingRow } = await supabase
      .from('ride_searches')
      .select('id')
      .eq('phone', cleanPhone)
      .eq('pickup', pickup)
      .eq('drop', drop)
      .eq('status', 'SEARCHED')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingRow?.id) {
      await supabase
        .from('ride_searches')
        .update({
          customer_name: customerName,
          trip_type: tripType,
          vehicle_type: vehicleType,
          estimated_fare: estimatedFare,
          status: 'SEARCHED'
        })
        .eq('id', existingRow.id);
    } else {
      const { error: exactInsertErr } = await supabase.from('ride_searches').insert({
        customer_name: customerName,
        phone: cleanPhone,
        pickup,
        drop,
        trip_type: tripType,
        vehicle_type: vehicleType,
        estimated_fare: estimatedFare,
        status: 'SEARCHED'
      });

      if (exactInsertErr) {
        // Hybrid fallback if older migration columns (customer_phone, pickup_city, drop_city) are also present
        await supabase.from('ride_searches').insert({
          customer_name: customerName,
          phone: cleanPhone,
          customer_phone: cleanPhone,
          pickup,
          drop,
          pickup_city: pickup,
          drop_city: drop,
          trip_type: tripType,
          vehicle_type: vehicleType,
          estimated_fare: estimatedFare,
          status: 'SEARCHED'
        });
      }
    }
  } catch {
    // Continue to server-side tracker fallback
  }

  // 2. Also notify backend `/api/send-booking-sms?endpoint=track-search`
  try {
    await fetch('/api/send-booking-sms?endpoint=track-search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: 'track-search',
        action: 'record',
        customerPhone: cleanPhone,
        phone: cleanPhone,
        customerName,
        tripType,
        vehicleType,
        pickupCity: pickup,
        dropCity: drop,
        pickup,
        drop,
        pickupDate: params.pickupDate || '',
        distanceKm: Math.round(Number(params.distanceKm || 0)),
        estimatedFare
      })
    });
  } catch {
    // Non-blocking analytics/recovery hook
  }
}

/**
 * Marks open `ride_searches` rows for this phone as `BOOKED` when checkout succeeds
 */
export async function markCustomerSearchBooked(
  customerPhone: string,
  bookingId: string
): Promise<void> {
  const cleanPhone = String(customerPhone || '').replace(/\D/g, '').slice(-10);
  if (cleanPhone.length !== 10) return;

  try {
    await supabase
      .from('ride_searches')
      .update({ status: 'BOOKED' })
      .eq('phone', cleanPhone)
      .eq('status', 'SEARCHED');
    await supabase
      .from('ride_searches')
      .update({ status: 'BOOKED' })
      .eq('customer_phone', cleanPhone)
      .eq('status', 'SEARCHED');
  } catch {}

  try {
    await fetch('/api/send-booking-sms?endpoint=track-search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: 'track-search',
        action: 'mark_booked',
        customerPhone: cleanPhone,
        bookingId
      })
    });
  } catch {
    // Non-blocking
  }
}

/**
 * Invokes deployed Supabase Edge Function `whatsapp-service` via
 * `supabase.functions.invoke('whatsapp-service', { body: { action: 'BOOKING_CONFIRMED', payload: ... } })`
 * after Razorpay payment succeeds to send `booking_confirmed_customer` (to Customer)
 * and `new_booking_admin` (to Admin 9570571516).
 */
export async function notifyBookingConfirmedViaEdge(params: {
  booking_code: string;
  customer_name: string;
  customer_phone: string;
  pickup: string;
  drop: string;
  pickup_datetime: string;
  trip_type: string;
  vehicle_type: string;
  total_fare: number;
  advance_paid: number;
  balance_due: number;
}): Promise<{ success: boolean; source?: string }> {
  const cleanPhone = String(params.customer_phone || '').replace(/\D/g, '').slice(-10);
  if (!params.booking_code || cleanPhone.length !== 10) {
    return { success: false };
  }

  const bookingPayload = {
    ...params,
    customer_phone: cleanPhone,
    bookingId: params.booking_code,
    booking_id: params.booking_code,
    customerName: params.customer_name,
    customerPhone: cleanPhone,
    pickupCity: params.pickup,
    dropCity: params.drop,
    travelDateTime: params.pickup_datetime,
    tripType: params.trip_type,
    cabClass: params.vehicle_type,
    totalFare: params.total_fare,
    advancePaid: params.advance_paid,
    balanceDue: params.balance_due
  };

  // 1. Primary: Invoke deployed Supabase Edge Function `whatsapp-service`
  try {
    const { data, error } = await supabase.functions.invoke('whatsapp-service', {
      body: {
        action: 'BOOKING_CONFIRMED',
        payload: bookingPayload
      }
    });
    if (!error && data && data.success !== false) {
      return { success: true, source: 'whatsapp-service' };
    }
  } catch {
    // Fall through to Edge Function aliases
  }

  // 2. Fallback: Try `notify-booking-confirmed` or `send-booking-alerts`
  for (const fnName of ['notify-booking-confirmed', 'send-booking-alerts']) {
    const edgeUrl = getEdgeFunctionUrl(fnName);
    if (!edgeUrl) continue;
    try {
      const res = await fetch(edgeUrl, {
        method: 'POST',
        headers: buildEdgeHeaders(false),
        body: JSON.stringify(bookingPayload)
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        return { success: true, source: fnName };
      }
    } catch {
      // Try next fallback function
    }
  }
  return { success: false };
}

/**
 * 3. Admin Trigger for Driver Assignment WhatsApp Alerts (`driver_assigned_customer` & `driver_pickup_alert`)
 * Tries Supabase Edge Function `assign-driver-alert` first, then falls back to `/api/send-booking-sms?endpoint=assign-driver`.
 */
export async function dispatchDriverAllotmentAlerts(params: {
  bookingId: string;
  customerName: string;
  customerPhone: string;
  driverName: string;
  driverPhone: string;
  vehicleModel: string;
  vehicleNo: string;
  pickup: string;
  pickupAddress?: string;
  drop: string;
  travelDateTime: string;
  cabClass?: string;
  balanceAmount: number;
}): Promise<{
  success: boolean;
  source?: 'supabase_edge' | 'vercel_api';
  customerDispatched?: boolean;
  driverDispatched?: boolean;
  error?: string;
}> {
  const edgeUrl = getEdgeFunctionUrl('assign-driver-alert');
  if (edgeUrl) {
    try {
      const edgeRes = await fetch(edgeUrl, {
        method: 'POST',
        headers: buildEdgeHeaders(true),
        body: JSON.stringify(params)
      });
      const edgeData = await edgeRes.json().catch(() => null);
      if (
        edgeRes.ok &&
        edgeData &&
        (edgeData.customerAlert?.dispatched || edgeData.driverAlert?.dispatched)
      ) {
        return {
          success: true,
          source: 'supabase_edge',
          customerDispatched: Boolean(edgeData.customerAlert?.dispatched),
          driverDispatched: Boolean(edgeData.driverAlert?.dispatched)
        };
      }
    } catch {
      // Fall through to Vercel API
    }
  }

  try {
    const apiRes = await fetch('/api/send-booking-sms?endpoint=assign-driver', {
      method: 'POST',
      headers: getAdminAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        endpoint: 'assign-driver',
        ...params,
        registrationNumber: params.vehicleNo,
        travelDate: params.travelDateTime
      })
    });
    const data = await apiRes.json().catch(() => null);
    return {
      success: Boolean(apiRes.ok && data?.success),
      source: 'vercel_api',
      customerDispatched: Boolean(data?.customer?.whatsappDispatched || data?.customer?.dispatched),
      driverDispatched: Boolean(data?.driver?.whatsappDispatched || data?.driver?.dispatched),
      error: data?.error
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to dispatch driver allotment alerts'
    };
  }
}

/**
 * 4. Admin Manual Trigger for 15-Minute Abandoned Search Reminders
 */
export async function runAbandonedSearchRemindersNow(): Promise<{
  success: boolean;
  checked?: number;
  remindedCount?: number;
  skippedBookedCount?: number;
  error?: string;
}> {
  const edgeUrl = getEdgeFunctionUrl('send-abandoned-reminders');
  if (edgeUrl) {
    try {
      const res = await fetch(edgeUrl, {
        method: 'POST',
        headers: buildEdgeHeaders(true),
        body: JSON.stringify({})
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        return data;
      }
    } catch {
      // Fallback to Vercel API
    }
  }

  try {
    const res = await fetch('/api/send-booking-sms?endpoint=abandoned-reminders', {
      method: 'POST',
      headers: getAdminAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ endpoint: 'abandoned-reminders' })
    });
    const data = await res.json().catch(() => null);
    return data || { success: false, error: 'No response from reminder runner' };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to run abandoned reminders'
    };
  }
}

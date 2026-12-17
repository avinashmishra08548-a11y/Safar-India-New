import { SupabaseClient } from '@supabase/supabase-js';
import { assertSupabaseConfigured, isSupabaseConfigured, supabase } from './supabase';
import { BookingRecord, PaymentAuditLogRecord } from '../types';
import { getAdminAuthHeaders } from '../utils/adminAuth';

const SERIES_YEAR_CODE = '26';
const SERIES_PREFIX = `SIC${SERIES_YEAR_CODE}`; // 'SIC26'

export const supabaseClient: SupabaseClient = supabase;

/**
 * Exact Supabase `bookings` table core columns:
 * booking_id, customer_name, customer_phone, pickup_location, drop_location,
 * cab_type, fare, payment_status (default 'PENDING'), booking_status (default 'PENDING')
 */
export interface SupabaseBookingRow {
  booking_id: string;
  customer_name: string;
  customer_phone: string;
  pickup_location: string;
  drop_location: string;
  cab_type: string;
  fare: number;
  payment_status: string;
  booking_status: string;
}

export interface CancelBookingApiResult {
  success: boolean;
  booking_id?: string;
  booking_status?: string;
  payment_status?: string;
  cancellation_reason?: string;
  cancelled_at?: string;
  policy?: {
    eligible_full_refund: boolean;
    hours_before_pickup: number | null;
    advance_paid: number;
    cancellation_fee: number;
    refund_amount: number;
    summary: string;
  };
  refund?: {
    status: string;
    refund_id?: string | null;
    cf_refund_id?: string | null;
    amount: number;
    mode: string;
    eta: string;
    message: string;
  };
  error?: string;
}

/**
 * Formats a Supabase PostgREST / PostgreSQL error into a clear, exact message for display.
 */
export function formatSupabaseError(error: unknown, fallback = 'Supabase operation failed.'): string {
  if (!error) return fallback;
  if (typeof error === 'string') return error;
  const errObj = error as {
    message?: string;
    details?: string;
    hint?: string;
    code?: string;
    error_description?: string;
  };
  const parts = [
    errObj.message || errObj.error_description || '',
    errObj.details || '',
    errObj.hint ? `Hint: ${errObj.hint}` : '',
    errObj.code ? `[Code: ${errObj.code}]` : ''
  ]
    .map((p) => String(p || '').trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join(' — ') : fallback;
}

function isUnknownColumnSupabaseError(error: unknown): boolean {
  const errObj = error as { code?: string; message?: string } | null;
  const code = String(errObj?.code || '').trim();
  const msg = String(errObj?.message || '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('could not find the') ||
    (msg.includes('column') && msg.includes('does not exist'))
  );
}

/**
 * Normalizes any user-entered Booking ID query into canonical uppercase format (e.g. "sic-2604" -> "SIC2604")
 */
export function normalizeBookingIdInput(rawInput: string): string {
  const cleaned = String(rawInput || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('SIC')) {
    return cleaned;
  }
  if (/^\d{4,6}$/.test(cleaned) && cleaned.startsWith('26')) {
    return `SIC${cleaned}`;
  }
  if (/^\d{1,3}$/.test(cleaned)) {
    return `${SERIES_PREFIX}${cleaned.padStart(2, '0')}`;
  }
  return cleaned;
}

/**
 * Formats a sequence number (1, 2, 3, ...) into the official SafarIndiaCabs
 * sequential Booking ID format: SIC2601, SIC2602, SIC2603, ...
 */
export function formatSequentialBookingId(sequenceNum: number): string {
  const cleanSeq = Math.max(1, Math.floor(Number(sequenceNum) || 1));
  const padded = String(cleanSeq).padStart(2, '0');
  return `${SERIES_PREFIX}${padded}`;
}

/**
 * Extracts the sequential numeric suffix from a Booking ID if it matches SIC26XX
 */
export function parseSequentialNumberFromBookingId(bookingId: string): number {
  if (!bookingId) return 0;
  const normalized = String(bookingId).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const match = normalized.match(/^SIC26(\d{1,5})$/);
  if (!match) return 0;
  const val = parseInt(match[1], 10);
  if (!Number.isFinite(val) || val <= 0 || val > 99999) return 0;
  return val;
}

/**
 * Computes the highest existing sequence number from an in-memory bookings list (no localStorage or mock seeds)
 */
export function getHighestKnownSequence(bookingsList?: BookingRecord[]): number {
  let maxSeq = 0;
  if (Array.isArray(bookingsList)) {
    for (const b of bookingsList) {
      if (!b || !b.id) continue;
      const seq = parseSequentialNumberFromBookingId(b.id);
      if (seq > maxSeq) {
        maxSeq = seq;
      }
    }
  }
  return maxSeq;
}

/**
 * Synchronously previews a candidate Booking ID before Supabase sequence lookup resolves
 */
export function peekNextSequentialBookingId(bookingsList?: BookingRecord[]): string {
  const highest = getHighestKnownSequence(bookingsList);
  return formatSequentialBookingId(highest + 1);
}

/**
 * Generates the next unique sequential Booking ID (e.g., SIC2605, SIC2606, ...)
 * by asking the authoritative server endpoint (backed by live Supabase `bookings` via service role)
 * and falling back to direct Supabase query if needed.
 */
export async function generateNextSequentialBookingId(
  bookingsList?: BookingRecord[]
): Promise<string> {
  const knownHighest = getHighestKnownSequence(bookingsList);

  // 1. Primary: Authoritative server-side Supabase sequence lookup (bypasses RLS and prevents concurrent collisions)
  if (typeof fetch !== 'undefined') {
    try {
      const apiRes = await fetch('/api/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'next_booking_id' })
      });
      if (apiRes.ok) {
        const apiJson = await apiRes.json().catch(() => null);
        const serverId = normalizeBookingIdInput(String(apiJson?.bookingId || ''));
        const serverSeq = parseSequentialNumberFromBookingId(serverId);
        if (serverId && serverSeq > 0) {
          if (serverSeq <= knownHighest) {
            return formatSequentialBookingId(knownHighest + 1);
          }
          return serverId;
        }
      }
    } catch {
      // Fall through to direct Supabase query
    }
  }

  // 2. Fallback: Direct Supabase `bookings` lookup
  if (isSupabaseConfigured) {
    try {
      const { data, error } = await supabase
        .from('bookings')
        .select('booking_id')
        .limit(1000);

      if (!error && Array.isArray(data)) {
        let highestRemote = knownHighest;
        for (const row of data) {
          const seq = parseSequentialNumberFromBookingId(String(row?.booking_id || ''));
          if (seq > highestRemote) {
            highestRemote = seq;
          }
        }
        return formatSequentialBookingId(highestRemote + 1);
      }
    } catch {
      // Fall through to collision-resistant unique booking ID if SELECT is restricted by RLS
    }
  }

  const suffix = String(Date.now()).slice(-4);
  return `${SERIES_PREFIX}${suffix}`;
}

/**
 * Infers cabId from cab_type / vehicle_type string when hydrating a Supabase row
 */
function inferCabIdFromVehicleType(vehicleType: string): BookingRecord['cabId'] {
  const lower = String(vehicleType || '').toLowerCase();
  if (lower.includes('hatchback') || lower.includes('wagonr') || lower.includes('tiago')) {
    return 'hatchback';
  }
  if (lower.includes('prime') || lower.includes('executive') || lower.includes('city') || lower.includes('ciaz')) {
    return 'exec_sedan';
  }
  if (lower.includes('crysta') || lower.includes('innova')) {
    return 'innova';
  }
  if (lower.includes('ertiga') || lower.includes('suv') || lower.includes('carens')) {
    return 'suv';
  }
  if (lower.includes('tempo') || lower.includes('traveller')) {
    return 'tempo';
  }
  return 'sedan';
}

/**
 * Maps a BookingRecord strictly to the exact 9 required Supabase `bookings` table columns:
 * booking_id, customer_name, customer_phone, pickup_location, drop_location,
 * cab_type, fare, payment_status, booking_status
 */
export function mapBookingToSupabaseRow(
  booking: BookingRecord,
  overrides?: {
    payment_status?: string;
    booking_status?: string;
  }
): SupabaseBookingRow {
  const cleanId =
    normalizeBookingIdInput(booking.id || booking.bookingId || '') ||
    `${SERIES_PREFIX}${String(Date.now()).slice(-4)}`;
  const cleanPhone = String(booking.customerPhone || '')
    .replace(/\D/g, '')
    .slice(-10);

  const pickupLocation = String(booking.pickupAddress || booking.pickupCity || '').trim();
  const dropLocation = String(
    booking.dropAddress || booking.dropCity || booking.pickupCity || ''
  ).trim();
  const cabType = String(booking.cabName || 'Sedan AC').trim();
  const fare = Math.max(0, Math.round(Number(booking.totalFare) || 0));

  let bookingStatus = overrides?.booking_status;
  if (!bookingStatus) {
    // Check primary status first so explicit 'cancelled' / 'completed' transitions are never overridden by stale supabaseStatus
    if (booking.status === 'cancelled') {
      bookingStatus = 'CANCELLED';
    } else if (booking.status === 'completed') {
      bookingStatus = 'COMPLETED';
    } else {
      const rawStatus = String(booking.supabaseStatus || booking.status || 'PENDING')
        .trim()
        .toUpperCase();
      if (rawStatus === 'COMPLETED') {
        bookingStatus = 'COMPLETED';
      } else if (rawStatus === 'CANCELLED') {
        bookingStatus = 'CANCELLED';
      } else if (rawStatus === 'CONFIRMED') {
        bookingStatus = 'CONFIRMED';
      } else {
        bookingStatus = 'PENDING';
      }
    }
  }

  const paymentStatus = String(
    overrides?.payment_status || booking.paymentStatus || 'PENDING'
  )
    .trim()
    .toUpperCase();

  return {
    booking_id: cleanId,
    customer_name: String(booking.customerName || '').trim(),
    customer_phone: cleanPhone,
    pickup_location: pickupLocation,
    drop_location: dropLocation,
    cab_type: cabType,
    fare,
    payment_status: paymentStatus || 'PENDING',
    booking_status: bookingStatus || 'PENDING'
  };
}

/**
 * Builds the extended payload matching the live Supabase `bookings` table columns
 * so `total_fare`, `advance_paid`, `remaining_balance`, `trip_date`, `trip_time`,
 * `toll_charges`, `state_tax`, and `status` stay 100% mathematically consistent with `fare`.
 */
function buildExtendedSupabaseBookingPayload(
  booking: BookingRecord,
  coreRow: SupabaseBookingRow
): Record<string, any> {
  const totalFare = coreRow.fare;
  const isPaid = coreRow.payment_status === 'PAID';
  const isCompleted = coreRow.booking_status === 'COMPLETED';
  const isCancelled = coreRow.booking_status === 'CANCELLED';

  const advancePaid = isCompleted
    ? totalFare
    : isPaid
    ? Math.min(totalFare, Math.max(0, Math.round(Number(booking.advancePaid || 0))))
    : 0;
  const remainingBalance =
    isCompleted || isCancelled ? 0 : Math.max(0, totalFare - advancePaid);

  return {
    ...coreRow,
    total_fare: totalFare,
    advance_paid: advancePaid,
    remaining_balance: remainingBalance,
    trip_type: String(booking.tripType || 'oneway'),
    vehicle_type: coreRow.cab_type,
    trip_date: String(booking.pickupDate || new Date().toISOString().slice(0, 10)),
    trip_time: String(booking.pickupTime || '08:00 AM'),
    toll_charges: Math.max(0, Math.round(Number(booking.highwayToll || 0))),
    state_tax: Math.max(0, Math.round(Number(booking.statePermitTax || 0))),
    status: coreRow.booking_status
  };
}

/**
 * Normalizes a Supabase `bookings` row into a mathematically consistent BookingRecord.
 * Enforces: `advancePaid + balanceDue === totalFare` for all active bookings so mismatched
 * legacy columns (like `remaining_balance: 2728` vs `fare: 1299`) can NEVER corrupt the UI.
 */
export function normalizeFirestoreDocToBooking(
  rawData: Record<string, any> | undefined | null,
  fallbackDocId?: string,
  existingLocal?: BookingRecord | null
): BookingRecord | null {
  if (!rawData || typeof rawData !== 'object') return null;

  const rawId = String(
    rawData.booking_id ||
      rawData.booking_code ||
      rawData.bookingId ||
      rawData.bookingReference ||
      (typeof rawData.id === 'string' && rawData.id.toUpperCase().startsWith('SIC') ? rawData.id : '') ||
      fallbackDocId ||
      ''
  ).trim();

  if (!rawId) return null;

  const cleanId = normalizeBookingIdInput(rawId) || rawId;
  const nowIso = new Date().toISOString();
  const createdAt = String(rawData.created_at || rawData.createdAt || existingLocal?.createdAt || nowIso);

  // Check BOTH `booking_status` and `status` so cancellations/completions in either column are honored
  const bookingStatusCol = String(rawData.booking_status || '').trim().toLowerCase();
  const legacyStatusCol = String(rawData.status || '').trim().toLowerCase();
  const existingStatusCol = String(existingLocal?.supabaseStatus || existingLocal?.status || '').trim().toLowerCase();

  let status: 'confirmed' | 'completed' | 'cancelled' = 'confirmed';
  let supabaseStatus: 'Pending' | 'Confirmed' | 'Completed' | 'Cancelled' = 'Pending';

  if (bookingStatusCol === 'cancelled' || legacyStatusCol === 'cancelled') {
    status = 'cancelled';
    supabaseStatus = 'Cancelled';
  } else if (bookingStatusCol === 'completed' || legacyStatusCol === 'completed') {
    status = 'completed';
    supabaseStatus = 'Completed';
  } else if (
    bookingStatusCol === 'confirmed' ||
    legacyStatusCol === 'confirmed' ||
    legacyStatusCol === 'driver_assigned' ||
    existingStatusCol === 'confirmed'
  ) {
    status = 'confirmed';
    supabaseStatus = 'Confirmed';
  } else {
    status = 'confirmed';
    supabaseStatus = 'Pending';
  }

  const paymentStatus = String(
    rawData.payment_status || rawData.paymentStatus || existingLocal?.paymentStatus || 'PENDING'
  )
    .trim()
    .toUpperCase();

  // Authoritative fare: prefer exact `fare` column first, then `total_fare`
  const rawFareCol = Number(rawData.fare);
  const rawTotalFareCol = Number(rawData.total_fare ?? rawData.totalFare);
  const totalFare = Math.max(
    0,
    Math.round(
      Number.isFinite(rawFareCol) && rawFareCol > 0
        ? rawFareCol
        : Number.isFinite(rawTotalFareCol) && rawTotalFareCol > 0
        ? rawTotalFareCol
        : Number(existingLocal?.totalFare || 0)
    )
  );

  // Authoritative advance paid — strictly bounded to [0, totalFare]
  const rawAdvance = Number(rawData.advance_paid ?? rawData.advancePaid ?? existingLocal?.advancePaid ?? 0);
  const rawRemaining =
    rawData.remaining_balance !== undefined && rawData.remaining_balance !== null
      ? Number(rawData.remaining_balance)
      : rawData.balance_due !== undefined && rawData.balance_due !== null
      ? Number(rawData.balance_due)
      : null;

  let advancePaid = 0;
  if (status === 'completed') {
    advancePaid = totalFare;
  } else if (Number.isFinite(rawAdvance) && rawAdvance > 0 && rawAdvance <= totalFare) {
    advancePaid = Math.round(rawAdvance);
  } else if (Number.isFinite(rawAdvance) && rawAdvance > totalFare && totalFare > 0) {
    // Legacy row had corrupted advance_paid (e.g., 2728) higher than fare (1299)
    advancePaid = totalFare;
  } else if (paymentStatus === 'PAID' || paymentStatus === 'REFUND_INITIATED' || paymentStatus === 'REFUNDED' || paymentStatus === 'REFUND_PENDING') {
    // Legacy PAID row where advance_paid wasn't recorded: if remaining_balance was explicitly 0, full fare was paid; otherwise 20% advance
    if (rawRemaining === 0 && totalFare > 0) {
      advancePaid = totalFare;
    } else if (totalFare > 0) {
      advancePaid = Math.round(totalFare * 0.2);
    }
  } else {
    advancePaid = 0;
  }

  // Strictly enforce mathematical integrity: balanceDue = totalFare - advancePaid (0 for completed/cancelled)
  const balanceDue =
    status === 'completed' || status === 'cancelled'
      ? 0
      : Math.max(0, totalFare - advancePaid);

  const highwayToll = Math.max(
    0,
    Math.round(Number(rawData.toll_charges ?? rawData.highwayToll ?? existingLocal?.highwayToll ?? 0))
  );
  const statePermitTax = Math.max(
    0,
    Math.round(Number(rawData.state_tax ?? rawData.statePermitTax ?? existingLocal?.statePermitTax ?? 0))
  );
  const himachalEntryFee = Math.max(
    0,
    Math.round(
      Number(
        rawData.himachal_entry_fee ??
          rawData.himachalEntryFee ??
          existingLocal?.himachalEntryFee ??
          0
      )
    )
  );
  const tollsAndTaxes =
    highwayToll + statePermitTax + himachalEntryFee > 0
      ? highwayToll + statePermitTax + himachalEntryFee
      : Math.max(
          0,
          Math.round(Number(rawData.tolls_and_taxes ?? rawData.tollsAndTaxes ?? existingLocal?.tollsAndTaxes ?? 0))
        );

  const pickupLocation = String(
    rawData.pickup_location ||
      rawData.pickup ||
      rawData.pickupCity ||
      existingLocal?.pickupCity ||
      ''
  ).trim();
  const dropLocation = String(
    rawData.drop_location ||
      rawData.drop ||
      rawData.dropCity ||
      existingLocal?.dropCity ||
      ''
  ).trim();
  const cabType = String(
    rawData.cab_type ||
      rawData.vehicle_type ||
      rawData.cabName ||
      existingLocal?.cabName ||
      'Sedan AC'
  ).trim();
  const cabId = (rawData.cabId ||
    rawData.cab_id ||
    existingLocal?.cabId ||
    inferCabIdFromVehicleType(cabType)) as BookingRecord['cabId'];

  const tripDays = Math.max(1, Number(rawData.tripDays ?? existingLocal?.tripDays ?? 1));
  const driverAllowance = Math.max(
    0,
    Math.round(Number(rawData.driver_allowance ?? rawData.driverAllowance ?? existingLocal?.driverAllowance ?? 0))
  );
  const gstAmount = Math.max(
    0,
    Math.round(
      Number(
        rawData.gst_amount ??
          rawData.gstAmount ??
          existingLocal?.gstAmount ??
          Math.round(Math.max(0, totalFare - tollsAndTaxes) * (5 / 105))
      )
    )
  );
  const baseFare = Math.max(
    0,
    Math.round(
      Number(
        rawData.base_fare ??
          rawData.baseFare ??
          existingLocal?.baseFare ??
          Math.max(0, totalFare - gstAmount - driverAllowance - tollsAndTaxes)
      )
    )
  );

  const driverName =
    rawData.driver_name !== undefined
      ? rawData.driver_name || undefined
      : rawData.driverName || existingLocal?.driverName || undefined;
  const driverPhone =
    rawData.driver_phone !== undefined
      ? rawData.driver_phone || undefined
      : rawData.driverPhone || existingLocal?.driverPhone || undefined;
  const driverVehicleNo =
    rawData.vehicle_number !== undefined
      ? rawData.vehicle_number || undefined
      : rawData.driver_vehicle_no || rawData.driverVehicleNo || existingLocal?.driverVehicleNo || undefined;
  const driverVehicleModel =
    rawData.vehicle_model ||
    rawData.driver_vehicle_model ||
    rawData.driverVehicleModel ||
    existingLocal?.driverVehicleModel ||
    (driverName ? cabType : undefined);

  const rawTripType = String(
    rawData.trip_type || rawData.tripType || existingLocal?.tripType || 'oneway'
  ).toLowerCase();
  const tripType: BookingRecord['tripType'] = ['oneway', 'roundtrip', 'local', 'airport', 'multiday', 'custom'].includes(
    rawTripType
  )
    ? (rawTripType as BookingRecord['tripType'])
    : 'oneway';

  const rawDist = Number(rawData.distance_km ?? rawData.distanceKm ?? existingLocal?.distanceKm ?? 0);
  const distanceKm = Number.isFinite(rawDist) && rawDist > 1 ? Math.round(rawDist) : 0;

  return {
    ...(existingLocal || {}),
    id: cleanId,
    bookingId: cleanId,
    bookingReference: cleanId,
    tripType,
    tripDays,
    pickupCity: existingLocal?.pickupCity || pickupLocation,
    dropCity: existingLocal?.dropCity || dropLocation,
    pickupAddress: rawData.pickup_location || rawData.pickupAddress || existingLocal?.pickupAddress || pickupLocation,
    dropAddress: rawData.drop_location || rawData.dropAddress || existingLocal?.dropAddress || dropLocation,
    pickupDate: String(
      rawData.trip_date || rawData.pickup_date || rawData.pickupDate || existingLocal?.pickupDate || createdAt.slice(0, 10)
    ),
    pickupTime: String(
      rawData.trip_time || rawData.pickup_time || rawData.pickupTime || existingLocal?.pickupTime || '08:00 AM'
    ),
    cabId,
    cabName: cabType,
    distanceKm,
    baseFare,
    driverAllowance,
    tollsAndTaxes,
    highwayToll,
    statePermitTax,
    himachalEntryFee,
    parkingCharge: Number(rawData.parkingCharge ?? existingLocal?.parkingCharge ?? 0),
    hillStationCharge: Number(rawData.hillStationCharge ?? existingLocal?.hillStationCharge ?? 0),
    gstAmount,
    totalFare,
    advancePaid,
    balanceDue,
    paymentMode:
      rawData.paymentMode ||
      rawData.payment_mode ||
      existingLocal?.paymentMode ||
      (advancePaid >= totalFare && totalFare > 0 ? 'full' : 'advance_20'),
    paymentMethod: String(
      rawData.paymentMethod ||
        rawData.payment_method ||
        existingLocal?.paymentMethod ||
        (paymentStatus === 'PAID' ? 'Cashfree Verified' : 'Cashfree Pending')
    ),
    paymentStatus,
    paymentMethodDetail: rawData.paymentMethodDetail || existingLocal?.paymentMethodDetail || undefined,
    cashfreeOrderId:
      rawData.cashfree_order_id || rawData.cashfreeOrderId || existingLocal?.cashfreeOrderId || undefined,
    bankReference:
      rawData.bankReference || rawData.bank_reference || existingLocal?.bankReference || undefined,
    paymentVerifiedAt: rawData.paymentVerifiedAt || existingLocal?.paymentVerifiedAt || undefined,
    transactionId: String(
      rawData.cf_payment_id || rawData.transactionId || rawData.transaction_id || existingLocal?.transactionId || ''
    ),
    customerName: String(
      rawData.customer_name || rawData.customerName || existingLocal?.customerName || 'Passenger'
    ),
    customerPhone: String(
      rawData.customer_phone || rawData.customerPhone || existingLocal?.customerPhone || ''
    )
      .replace(/\D/g, '')
      .slice(-10),
    status,
    supabaseStatus,
    driverName,
    driverPhone,
    driverVehicleModel,
    driverVehicleNo,
    cancellationReason:
      rawData.cancellation_reason || rawData.cancellationReason || existingLocal?.cancellationReason || undefined,
    cancelledAt:
      rawData.cancelled_at || rawData.cancelledAt || existingLocal?.cancelledAt || undefined,
    cancellationFee:
      rawData.cancellation_fee !== undefined && rawData.cancellation_fee !== null
        ? Math.max(0, Math.round(Number(rawData.cancellation_fee)))
        : existingLocal?.cancellationFee,
    refundAmount:
      rawData.refund_amount !== undefined && rawData.refund_amount !== null
        ? Math.max(0, Math.round(Number(rawData.refund_amount)))
        : existingLocal?.refundAmount,
    refundStatus:
      rawData.refund_status || rawData.refundStatus || existingLocal?.refundStatus || undefined,
    refundId:
      rawData.refund_id || rawData.refundId || existingLocal?.refundId || undefined,
    cfRefundId:
      rawData.cf_refund_id || rawData.cfRefundId || existingLocal?.cfRefundId || undefined,
    refundEta: existingLocal?.refundEta,
    refundMessage: existingLocal?.refundMessage,
    createdAt,
    updatedAt: rawData.updated_at || rawData.updatedAt || existingLocal?.updatedAt || createdAt,
    completedAt:
      status === 'completed'
        ? rawData.completedAt || existingLocal?.completedAt || new Date().toISOString()
        : undefined
  };
}

function sortBookingsNewestFirst(list: BookingRecord[]): BookingRecord[] {
  return [...list].sort((a, b) => {
    const seqA = parseSequentialNumberFromBookingId(a.id);
    const seqB = parseSequentialNumberFromBookingId(b.id);
    const tA = Date.parse(a.createdAt || '') || 0;
    const tB = Date.parse(b.createdAt || '') || 0;
    if (tB !== tA) return tB - tA;
    return seqB - seqA;
  });
}

/**
 * Helper to fetch rows from Supabase `bookings`, gracefully handling tables with or without `created_at`.
 */
async function selectAllBookingsRows(limit = 150): Promise<Record<string, any>[]> {
  assertSupabaseConfigured();
  const { data, error } = await supabase
    .from('bookings')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (!error && Array.isArray(data)) {
    return data;
  }

  if (error && (error.code === '42703' || String(error.message || '').includes('created_at'))) {
    const fallback = await supabase.from('bookings').select('*').limit(limit);
    if (fallback.error) {
      throw new Error(formatSupabaseError(fallback.error, 'Failed to read bookings from Supabase.'));
    }
    return Array.isArray(fallback.data) ? fallback.data : [];
  }

  if (error) {
    throw new Error(formatSupabaseError(error, 'Failed to read bookings from Supabase.'));
  }

  return [];
}

/**
 * Inserts a brand-new booking row directly into Supabase `bookings` with exact columns:
 * booking_id, customer_name, customer_phone, pickup_location, drop_location,
 * cab_type, fare, payment_status ('PENDING'), booking_status ('PENDING'),
 * plus matching financial/schedule columns (`total_fare`, `advance_paid`, `remaining_balance`, etc.)
 * so all columns stay 100% in sync (falls back to strict 9 columns on minimal schemas).
 *
 * Throws the exact Supabase error message on failure — NEVER uses localStorage or mock fallbacks.
 */
function isDuplicateKeySupabaseError(error: unknown): boolean {
  const errObj = error as { code?: string; message?: string } | null;
  const code = String(errObj?.code || '').trim();
  const msg = String(errObj?.message || '').toLowerCase();
  return code === '23505' || msg.includes('duplicate key') || msg.includes('already exists');
}

export async function insertPendingBookingInSupabase(
  booking: BookingRecord
): Promise<SupabaseBookingRow> {
  assertSupabaseConfigured();

  let currentBooking = { ...booking };

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const coreRow = mapBookingToSupabaseRow(currentBooking, {
      payment_status: 'PENDING',
      booking_status: 'PENDING'
    });

    if (!coreRow.booking_id) {
      throw new Error('Cannot insert booking: booking_id is required.');
    }
    if (!coreRow.customer_name) {
      throw new Error('Cannot insert booking: customer_name is required.');
    }
    if (!coreRow.customer_phone || coreRow.customer_phone.length < 10) {
      throw new Error('Cannot insert booking: valid 10-digit customer_phone is required.');
    }

    const extendedRow = buildExtendedSupabaseBookingPayload(currentBooking, coreRow);

    const firstAttempt = await supabase
      .from('bookings')
      .insert([extendedRow])
      .select();

    if (!firstAttempt.error) {
      return Array.isArray(firstAttempt.data) && firstAttempt.data[0]
        ? (firstAttempt.data[0] as SupabaseBookingRow)
        : coreRow;
    }

    // If booking_id already exists in Supabase (e.g. concurrent customer), reserve the next sequential ID and retry cleanly
    if (isDuplicateKeySupabaseError(firstAttempt.error) && attempt < 3) {
      const nextId = await generateNextSequentialBookingId([currentBooking]);
      currentBooking = {
        ...currentBooking,
        id: nextId,
        bookingId: nextId,
        bookingReference: nextId
      };
      continue;
    }

    // Only retry with strict 9 columns if an optional extended column doesn't exist in this Supabase table
    if (isUnknownColumnSupabaseError(firstAttempt.error)) {
      const strictAttempt = await supabase
        .from('bookings')
        .insert([coreRow])
        .select();

      if (!strictAttempt.error) {
        return Array.isArray(strictAttempt.data) && strictAttempt.data[0]
          ? (strictAttempt.data[0] as SupabaseBookingRow)
          : coreRow;
      }

      if (isDuplicateKeySupabaseError(strictAttempt.error) && attempt < 3) {
        const nextId = await generateNextSequentialBookingId([currentBooking]);
        currentBooking = {
          ...currentBooking,
          id: nextId,
          bookingId: nextId,
          bookingReference: nextId
        };
        continue;
      }

      const exactStrictMessage = formatSupabaseError(
        strictAttempt.error,
        'Supabase failed to insert booking row.'
      );
      console.error('[Supabase bookings strict INSERT failed]', strictAttempt.error);
      throw new Error(`Supabase booking insert failed: ${exactStrictMessage}`);
    }

    const exactMessage = formatSupabaseError(
      firstAttempt.error,
      'Supabase failed to insert booking row.'
    );
    console.error('[Supabase bookings INSERT failed]', firstAttempt.error);
    throw new Error(`Supabase booking insert failed: ${exactMessage}`);
  }

  throw new Error('Supabase booking insert failed: could not allocate a unique Booking ID.');
}

/**
 * Updates an existing booking row in Supabase `bookings` once Cashfree payment succeeds,
 * setting `payment_status = 'PAID'`, `booking_status = 'CONFIRMED'`, and exact `advance_paid` / `remaining_balance`.
 */
export async function markBookingPaidInSupabase(
  bookingId: string,
  paymentMeta?: {
    totalFare?: number;
    advancePaid?: number;
    balanceDue?: number;
    cashfreeOrderId?: string;
    cfPaymentId?: string;
  }
): Promise<SupabaseBookingRow> {
  assertSupabaseConfigured();

  const cleanId = normalizeBookingIdInput(bookingId) || String(bookingId || '').trim().toUpperCase();
  if (!cleanId) {
    throw new Error('Cannot update booking payment status: booking_id is missing.');
  }

  const totalFare = Math.max(0, Math.round(Number(paymentMeta?.totalFare || 0)));
  const advancePaid = Math.min(
    totalFare || Math.round(Number(paymentMeta?.advancePaid || 0)),
    Math.max(0, Math.round(Number(paymentMeta?.advancePaid || 0)))
  );
  const remainingBalance = Math.max(0, totalFare - advancePaid);

  const extendedUpdate: Record<string, any> = {
    payment_status: 'PAID',
    booking_status: 'CONFIRMED',
    status: 'CONFIRMED'
  };
  if (totalFare > 0) {
    extendedUpdate.fare = totalFare;
    extendedUpdate.total_fare = totalFare;
    extendedUpdate.advance_paid = advancePaid;
    extendedUpdate.remaining_balance = remainingBalance;
  }

  let { data, error } = await supabase
    .from('bookings')
    .update(extendedUpdate)
    .eq('booking_id', cleanId)
    .select();

  if (error && isUnknownColumnSupabaseError(error)) {
    const strictRes = await supabase
      .from('bookings')
      .update({
        payment_status: 'PAID',
        booking_status: 'CONFIRMED'
      })
      .eq('booking_id', cleanId)
      .select();
    data = strictRes.data;
    error = strictRes.error;
  }

  if (error) {
    const exactMessage = formatSupabaseError(
      error,
      'Supabase failed to update booking payment status.'
    );
    console.error('[Supabase bookings UPDATE PAID failed]', error);
    throw new Error(`Supabase booking update failed: ${exactMessage}`);
  }

  if (!Array.isArray(data) || data.length === 0) {
    throw new Error(
      `Supabase update affected 0 rows for booking_id "${cleanId}". Verify the row exists and RLS allows UPDATE.`
    );
  }

  return data[0] as SupabaseBookingRow;
}

/**
 * Cancels a booking on the server (`/api/cashfree/cancel-booking`), enforcing ownership verification,
 * calculating the 6-hour cancellation & refund policy, initiating automatic Cashfree PG refund when
 * eligible, and permanently updating Supabase `bookings` (`booking_status = 'CANCELLED'`, `status = 'CANCELLED'`).
 */
export async function cancelBookingWithRefundApi(params: {
  bookingId: string;
  customerPhone: string;
  reason?: string;
  cashfreeOrderId?: string;
}): Promise<CancelBookingApiResult> {
  const cleanId = normalizeBookingIdInput(params.bookingId) || String(params.bookingId || '').trim().toUpperCase();
  const cleanPhone = String(params.customerPhone || '').replace(/\D/g, '').slice(-10);

  const res = await fetch('/api/cashfree/cancel-booking', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      booking_id: cleanId,
      customer_phone: cleanPhone,
      reason: String(params.reason || 'Customer requested cancellation').trim().slice(0, 200),
      cashfree_order_id: params.cashfreeOrderId || undefined
    })
  });

  const data: CancelBookingApiResult = await res.json().catch(() => ({
    success: false,
    error: `Cancellation server returned unexpected response (HTTP ${res.status}).`
  }));

  if (!res.ok || !data.success) {
    throw new Error(data.error || `Unable to cancel booking (HTTP ${res.status}).`);
  }

  return data;
}

/**
 * Persists or updates a BookingRecord strictly in Supabase `bookings` table
 * (no localStorage, throws exact Supabase error on failure).
 */
export async function saveBookingToCloudDatabase(booking: BookingRecord): Promise<void> {
  if (!booking || !booking.id) return;
  assertSupabaseConfigured();

  const coreRow = mapBookingToSupabaseRow(booking);
  const extendedPayload = buildExtendedSupabaseBookingPayload(booking, coreRow);

  const { booking_id: _omitId, ...extendedUpdateFields } = extendedPayload;

  let { data: updatedRows, error: updateError } = await supabase
    .from('bookings')
    .update(extendedUpdateFields)
    .eq('booking_id', coreRow.booking_id)
    .select();

  if (updateError && isUnknownColumnSupabaseError(updateError)) {
    const strictUpdate = await supabase
      .from('bookings')
      .update({
        customer_name: coreRow.customer_name,
        customer_phone: coreRow.customer_phone,
        pickup_location: coreRow.pickup_location,
        drop_location: coreRow.drop_location,
        cab_type: coreRow.cab_type,
        fare: coreRow.fare,
        payment_status: coreRow.payment_status,
        booking_status: coreRow.booking_status
      })
      .eq('booking_id', coreRow.booking_id)
      .select();
    updatedRows = strictUpdate.data;
    updateError = strictUpdate.error;
  }

  if (updateError) {
    const exactMsg = formatSupabaseError(updateError, 'Failed to update booking in Supabase.');
    console.error('[Supabase bookings UPDATE failed]', updateError);
    throw new Error(`Supabase booking update failed: ${exactMsg}`);
  }

  if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
    let { error: insertError } = await supabase
      .from('bookings')
      .insert([extendedPayload])
      .select();

    if (insertError && isUnknownColumnSupabaseError(insertError)) {
      const strictInsert = await supabase.from('bookings').insert([coreRow]).select();
      insertError = strictInsert.error;
    }

    if (insertError) {
      const exactMsg = formatSupabaseError(insertError, 'Failed to insert booking into Supabase.');
      console.error('[Supabase bookings INSERT failed]', insertError);
      throw new Error(`Supabase booking insert failed: ${exactMsg}`);
    }
  }
}

/**
 * Updates booking status/details strictly in Supabase `bookings` (no localStorage).
 */
export async function updateBookingDriverAndStatusInCloud(
  bookingId: string,
  updates: Partial<BookingRecord>,
  existingBooking?: BookingRecord
): Promise<BookingRecord | null> {
  assertSupabaseConfigured();
  const cleanId = normalizeBookingIdInput(bookingId) || bookingId;

  let targetBooking: BookingRecord | null = existingBooking ? { ...existingBooking } : null;

  if (!targetBooking) {
    const { data, error } = await supabase
      .from('bookings')
      .select('*')
      .eq('booking_id', cleanId)
      .maybeSingle();

    if (error) {
      throw new Error(formatSupabaseError(error, 'Failed to fetch booking from Supabase.'));
    }
    if (data) {
      targetBooking = normalizeFirestoreDocToBooking(data as Record<string, any>, cleanId);
    }
  }

  if (!targetBooking) return null;

  const nextStatus = updates.status || targetBooking.status;
  const nextSupabaseStatus =
    nextStatus === 'completed'
      ? 'COMPLETED'
      : nextStatus === 'cancelled'
      ? 'CANCELLED'
      : updates.paymentStatus === 'PAID' || targetBooking.paymentStatus === 'PAID'
      ? 'CONFIRMED'
      : String(targetBooking.supabaseStatus || 'PENDING').toUpperCase();

  const merged: BookingRecord = {
    ...targetBooking,
    ...updates,
    id: cleanId,
    bookingId: cleanId,
    bookingReference: cleanId,
    status: nextStatus,
    supabaseStatus: nextSupabaseStatus,
    updatedAt: new Date().toISOString()
  };

  await saveBookingToCloudDatabase(merged);
  return merged;
}

/**
 * Searches Supabase `bookings` table strictly by booking_id, customer_phone, or customer_name.
 */
export async function searchBookingInFirestore(searchQuery: string): Promise<BookingRecord[]> {
  if (!isSupabaseConfigured) return [];

  const rawQuery = String(searchQuery || '').trim();
  if (!rawQuery) {
    return fetchBookingsFromCloudDatabase();
  }

  const normalizedId = normalizeBookingIdInput(rawQuery);
  const cleanDigits = rawQuery.replace(/\D/g, '');
  const matchedMap = new Map<string, BookingRecord>();

  const addRecord = (rec: BookingRecord | undefined | null) => {
    if (!rec || !rec.id) return;
    const key = normalizeBookingIdInput(rec.id) || rec.id;
    matchedMap.set(key, {
      ...rec,
      id: key,
      bookingId: key,
      bookingReference: key
    });
  };

  if (normalizedId.startsWith('SIC')) {
    const { data } = await supabase
      .from('bookings')
      .select('*')
      .ilike('booking_id', normalizedId)
      .limit(10);
    if (Array.isArray(data)) {
      for (const row of data) {
        const cleanRowId = normalizeBookingIdInput(row.booking_id);
        addRecord(normalizeFirestoreDocToBooking(row, cleanRowId));
      }
    }
  }

  if (cleanDigits.length >= 10) {
    const phone10 = cleanDigits.slice(-10);
    const { data } = await supabase
      .from('bookings')
      .select('*')
      .ilike('customer_phone', `%${phone10}%`)
      .limit(50);
    if (Array.isArray(data)) {
      for (const row of data) {
        const cleanRowId = normalizeBookingIdInput(row.booking_id);
        addRecord(normalizeFirestoreDocToBooking(row, cleanRowId));
      }
    }
  }

  if (matchedMap.size === 0) {
    try {
      const allCloud = await fetchBookingsFromCloudDatabase();
      const qLower = rawQuery.toLowerCase();
      for (const b of allCloud) {
        const bId = normalizeBookingIdInput(b.id);
        if (
          bId === normalizedId ||
          bId.toLowerCase().includes(qLower) ||
          (b.customerPhone &&
            b.customerPhone.includes(
              cleanDigits && cleanDigits.length >= 4 ? cleanDigits : rawQuery
            )) ||
          (b.customerName && b.customerName.toLowerCase().includes(qLower)) ||
          (b.pickupCity && b.pickupCity.toLowerCase().includes(qLower)) ||
          (b.dropCity && b.dropCity.toLowerCase().includes(qLower))
        ) {
          addRecord(b);
        }
      }
    } catch {}
  }

  return sortBookingsNewestFirst(Array.from(matchedMap.values()));
}

export const searchBookingInSupabase = searchBookingInFirestore;

/**
 * Real-time Supabase listener (`postgres_changes` on `public.bookings`) + periodic Supabase sync.
 * Strictly backed by Supabase — ZERO localStorage or mock arrays.
 */
export function subscribeToBookingsFromCloudDatabase(
  onUpdate: (bookings: BookingRecord[]) => void
): () => void {
  if (!isSupabaseConfigured) {
    return () => {};
  }

  const combinedMap = new Map<string, BookingRecord>();

  const emitCombined = () => {
    const sorted = sortBookingsNewestFirst(Array.from(combinedMap.values()));
    onUpdate(sorted);
  };

  const upsertIntoMap = (b: BookingRecord | null | undefined) => {
    if (!b || !b.id) return;
    const cleanId = normalizeBookingIdInput(b.id) || b.id;
    const existing = combinedMap.get(cleanId);
    if (!existing) {
      combinedMap.set(cleanId, b);
      return;
    }
    combinedMap.set(cleanId, {
      ...existing,
      ...b,
      driverName: b.driverName || existing.driverName,
      driverPhone: b.driverPhone || existing.driverPhone,
      driverVehicleModel: b.driverVehicleModel || existing.driverVehicleModel,
      driverVehicleNo: b.driverVehicleNo || existing.driverVehicleNo,
      cancellationReason: b.cancellationReason || existing.cancellationReason,
      cancelledAt: b.cancelledAt || existing.cancelledAt,
      refundAmount: b.refundAmount ?? existing.refundAmount,
      cancellationFee: b.cancellationFee ?? existing.cancellationFee,
      refundStatus: b.refundStatus || existing.refundStatus,
      refundId: b.refundId || existing.refundId,
      cfRefundId: b.cfRefundId || existing.cfRefundId,
      refundEta: b.refundEta || existing.refundEta,
      refundMessage: b.refundMessage || existing.refundMessage
    });
  };

  const syncFromSupabase = async () => {
    try {
      const rows = await selectAllBookingsRows(150);
      const nextIds = new Set<string>();
      for (const row of rows) {
        const cleanId = normalizeBookingIdInput(row.booking_id || row.id);
        const parsed = normalizeFirestoreDocToBooking(row, cleanId, combinedMap.get(cleanId));
        if (parsed) {
          nextIds.add(parsed.id);
          upsertIntoMap(parsed);
        }
      }
      for (const existingId of Array.from(combinedMap.keys())) {
        if (!nextIds.has(existingId)) {
          combinedMap.delete(existingId);
        }
      }
      emitCombined();
    } catch (err) {
      console.error('[Supabase bookings sync error]', err);
    }
  };

  const channel = supabase
    .channel(`safar-bookings-live-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'bookings' },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          const oldRow = payload.old as Record<string, any> | undefined;
          const deletedId = normalizeBookingIdInput(oldRow?.booking_id || oldRow?.id || '');
          if (deletedId) {
            combinedMap.delete(deletedId);
            emitCombined();
          }
          return;
        }
        const row = (payload.new || payload.old) as Record<string, any> | undefined;
        if (!row) return;
        const cleanId = normalizeBookingIdInput(row.booking_id || row.id);
        const parsed = normalizeFirestoreDocToBooking(row, cleanId, combinedMap.get(cleanId));
        if (parsed) {
          upsertIntoMap(parsed);
          emitCombined();
        }
      }
    )
    .subscribe();

  syncFromSupabase();
  const pollInterval = setInterval(syncFromSupabase, 10000);

  return () => {
    try {
      supabase.removeChannel(channel);
    } catch {}
    clearInterval(pollInterval);
  };
}

/**
 * Fetches all bookings strictly from Supabase `bookings` table.
 */
export async function fetchBookingsFromCloudDatabase(): Promise<BookingRecord[]> {
  if (!isSupabaseConfigured) return [];

  const rows = await selectAllBookingsRows(150);
  const resultsMap = new Map<string, BookingRecord>();

  for (const row of rows) {
    const cleanId = normalizeBookingIdInput(row.booking_id || row.id);
    const parsed = normalizeFirestoreDocToBooking(row, cleanId);
    if (parsed) {
      resultsMap.set(parsed.id, parsed);
    }
  }

  return sortBookingsNewestFirst(Array.from(resultsMap.values()));
}

/**
 * Fetches Payment Audit Logs strictly from server `/api/payment-gateway` (no localStorage).
 */
export async function fetchPaymentAuditLogsFromCloud(
  searchFilter?: string
): Promise<PaymentAuditLogRecord[]> {
  const logsMap = new Map<string, PaymentAuditLogRecord>();

  try {
    const res = await fetch('/api/payment-gateway', { headers: getAdminAuthHeaders() });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.logs)) {
        for (const item of data.logs as PaymentAuditLogRecord[]) {
          if (item && item.id) {
            logsMap.set(item.id, item);
          }
        }
      }
    }
  } catch {}

  let allLogs = Array.from(logsMap.values()).sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );

  if (searchFilter && searchFilter.trim()) {
    const qLower = searchFilter.trim().toLowerCase();
    const normId = normalizeBookingIdInput(searchFilter);
    allLogs = allLogs.filter(
      (l) =>
        (l.bookingId &&
          (l.bookingId.toLowerCase().includes(qLower) || l.bookingId === normId)) ||
        (l.razorpayOrderId && l.razorpayOrderId.toLowerCase().includes(qLower)) ||
        (l.paymentId && l.paymentId.toLowerCase().includes(qLower)) ||
        (l.qrId && l.qrId.toLowerCase().includes(qLower)) ||
        (l.customerPhone && l.customerPhone.toLowerCase().includes(qLower)) ||
        (l.customerName && l.customerName.toLowerCase().includes(qLower)) ||
        (l.paymentStatus && l.paymentStatus.toLowerCase().includes(qLower))
    );
  }

  return allLogs;
}

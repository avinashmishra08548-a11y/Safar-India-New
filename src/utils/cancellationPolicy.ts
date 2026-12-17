import { BookingRecord } from '../types';

export interface CancellationPolicyEvaluation {
  eligibleFullRefund: boolean;
  isGracePeriod: boolean;
  hoursUntilPickup: number | null;
  minutesSinceBooking: number | null;
  totalFare: number;
  advancePaid: number;
  cancellationFee: number;
  refundAmount: number;
  policyTitle: string;
  policySummary: string;
  refundTimeline: string;
}

/**
 * Parses a pickup date ("YYYY-MM-DD") and time ("08:00 AM" / "14:30") in IST (+05:30).
 */
export function parseIstPickupTimestamp(pickupDate?: string, pickupTime?: string): number | null {
  const dateStr = String(pickupDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;

  let hours = 8;
  let minutes = 0;
  const timeStr = String(pickupTime || '').trim().toUpperCase();
  const match12 = timeStr.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
  const match24 = timeStr.match(/^(\d{1,2}):(\d{2})$/);

  if (match12) {
    hours = parseInt(match12[1], 10);
    minutes = parseInt(match12[2], 10);
    const period = match12[3];
    if (period === 'PM' && hours !== 12) hours += 12;
    if (period === 'AM' && hours === 12) hours = 0;
  } else if (match24) {
    hours = parseInt(match24[1], 10);
    minutes = parseInt(match24[2], 10);
  }

  const hh = String(Math.max(0, Math.min(23, hours))).padStart(2, '0');
  const mm = String(Math.max(0, Math.min(59, minutes))).padStart(2, '0');
  const parsed = Date.parse(`${dateStr}T${hh}:${mm}:00+05:30`);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Evaluates SafarIndiaCabs' official 6-hour cancellation & refund policy:
 * - Free Cancellation (100% Refund of Paid Amount):
 *   1) Cancelled >= 6 hours before scheduled pickup time, OR
 *   2) Cancelled within 30 minutes of booking (instant accidental-booking grace window).
 * - Late Cancellation (< 6 hours before pickup, after 30-min grace window):
 *   20% booking advance retained as chauffeur dispatch fee; any balance paid above 20%
 *   (e.g. for 100% full-fare bookings) is refunded automatically via Cashfree.
 */
export function evaluateCancellationPolicy(
  booking: Pick<
    BookingRecord,
    'pickupDate' | 'pickupTime' | 'createdAt' | 'totalFare' | 'advancePaid' | 'paymentStatus'
  >,
  nowMs: number = Date.now()
): CancellationPolicyEvaluation {
  const totalFare = Math.max(0, Math.round(Number(booking.totalFare || 0)));
  const rawPaid = Math.max(0, Math.round(Number(booking.advancePaid || 0)));
  const advancePaid = Math.min(totalFare || rawPaid, rawPaid);

  const pickupMs = parseIstPickupTimestamp(booking.pickupDate, booking.pickupTime);
  const createdMs = Date.parse(String(booking.createdAt || ''));

  const hoursUntilPickup =
    pickupMs !== null ? Number(((pickupMs - nowMs) / (1000 * 60 * 60)).toFixed(2)) : null;
  const minutesSinceBooking = Number.isFinite(createdMs)
    ? Math.max(0, Math.round((nowMs - createdMs) / (1000 * 60)))
    : null;

  const isGracePeriod = minutesSinceBooking !== null && minutesSinceBooking <= 30;
  const isBeforeSixHours = hoursUntilPickup === null ? true : hoursUntilPickup >= 6;
  const eligibleFullRefund = isBeforeSixHours || isGracePeriod;

  if (advancePaid <= 0) {
    return {
      eligibleFullRefund: true,
      isGracePeriod,
      hoursUntilPickup,
      minutesSinceBooking,
      totalFare,
      advancePaid: 0,
      cancellationFee: 0,
      refundAmount: 0,
      policyTitle: 'Free Cancellation — ₹0 Paid',
      policySummary: 'No online advance was collected for this booking, so no refund is required.',
      refundTimeline: 'No refund needed'
    };
  }

  if (eligibleFullRefund) {
    const policyTitle = isGracePeriod && !isBeforeSixHours
      ? '100% Free Cancellation (30-Min Booking Grace Period)'
      : '100% Free Cancellation (> 6 Hours Before Pickup)';
    const policySummary = isGracePeriod && !isBeforeSixHours
      ? `Cancelled within ${minutesSinceBooking} mins of booking. 100% of your paid amount (₹${advancePaid.toLocaleString('en-IN')}) will be refunded to your original payment method.`
      : `Cancelled more than 6 hours before pickup. Zero cancellation fee — 100% of your paid amount (₹${advancePaid.toLocaleString('en-IN')}) will be refunded automatically via Cashfree.`;
    return {
      eligibleFullRefund: true,
      isGracePeriod,
      hoursUntilPickup,
      minutesSinceBooking,
      totalFare,
      advancePaid,
      cancellationFee: 0,
      refundAmount: advancePaid,
      policyTitle,
      policySummary,
      refundTimeline: 'UPI: Instant to 24–48 hrs · Cards / NetBanking: 3–5 business days'
    };
  }

  // Late cancellation (< 6 hrs before pickup and > 30 mins after booking)
  const standardAdvanceFee = Math.round(totalFare * 0.2);
  const cancellationFee = Math.min(advancePaid, Math.max(0, standardAdvanceFee || advancePaid));
  const refundAmount = Math.max(0, advancePaid - cancellationFee);

  return {
    eligibleFullRefund: false,
    isGracePeriod: false,
    hoursUntilPickup,
    minutesSinceBooking,
    totalFare,
    advancePaid,
    cancellationFee,
    refundAmount,
    policyTitle: 'Late Cancellation (< 6 Hours Before Pickup)',
    policySummary:
      refundAmount > 0
        ? `Cancelled within 6 hours of pickup. A 20% chauffeur dispatch fee (₹${cancellationFee.toLocaleString('en-IN')}) applies; remaining ₹${refundAmount.toLocaleString('en-IN')} will be refunded automatically via Cashfree.`
        : `Cancelled within 6 hours of scheduled pickup after chauffeur allocation. The 20% advance (₹${cancellationFee.toLocaleString('en-IN')}) is retained as late cancellation fee.`,
    refundTimeline:
      refundAmount > 0
        ? 'UPI: Instant to 24–48 hrs · Cards / NetBanking: 3–5 business days'
        : 'No refundable balance under < 6-hour cancellation policy'
  };
}

export function formatHoursRemainingLabel(hoursUntilPickup: number | null): string {
  if (hoursUntilPickup === null) return 'Scheduled pickup';
  if (hoursUntilPickup <= 0) return 'Pickup time passed';
  if (hoursUntilPickup >= 24) {
    const days = Math.floor(hoursUntilPickup / 24);
    const hrs = Math.round(hoursUntilPickup % 24);
    return `${days}d ${hrs}h before pickup`;
  }
  const wholeHrs = Math.floor(hoursUntilPickup);
  const mins = Math.round((hoursUntilPickup - wholeHrs) * 60);
  if (wholeHrs === 0) return `${mins} mins before pickup`;
  return `${wholeHrs}h ${mins}m before pickup`;
}

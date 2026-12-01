/**
 * Supabase Edge Function: send-booking-alerts
 *
 * Triggered immediately after Razorpay advance payment verification.
 * 1. Marks open `ride_searches` for the customer phone as 'BOOKED' (prevents abandoned reminders).
 * 2. Sends `booking_confirmed_customer` (9 variables) to the customer via Meta WhatsApp Cloud API.
 * 3. Sends `new_booking_admin` (9 variables) to ADMIN_WHATSAPP_NUMBER via Meta WhatsApp Cloud API.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import {
  buildCorsHeaders,
  formatInrText,
  getMetaConfig,
  jsonResponse,
  sanitize10DigitPhone,
  sendMetaWhatsAppTemplate
} from '../_shared/whatsapp.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonResponse(req, { success: false, error: 'Method not allowed' }, 405);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const booking = body?.booking || body;

    const bookingId = String(booking?.bookingId || booking?.booking_id || booking?.id || '')
      .replace(/^#/, '')
      .trim()
      .toUpperCase();
    const customerPhone = sanitize10DigitPhone(booking?.customerPhone || booking?.customer_phone);

    if (!bookingId || customerPhone.length !== 10) {
      return jsonResponse(
        req,
        { success: false, error: 'Valid bookingId and 10-digit customerPhone are required.' },
        400
      );
    }

    const customerName = String(booking?.customerName || booking?.customer_name || 'Traveler').trim();
    const tripTypeRaw = String(booking?.tripType || booking?.trip_type || 'oneway').toLowerCase();
    const tripTypeLabel =
      tripTypeRaw === 'roundtrip'
        ? 'Round Trip'
        : tripTypeRaw === 'local'
        ? 'Local Rental'
        : tripTypeRaw === 'airport'
        ? 'Airport Transfer'
        : 'One-Way Outstation';

    const pickup = String(
      booking?.pickupAddress || booking?.pickupCity || booking?.pickup_location || 'Pickup'
    ).trim();
    const drop = String(
      booking?.dropAddress || booking?.dropCity || booking?.drop_location || 'Drop'
    ).trim();
    const dateTime = String(
      booking?.travelDateTime ||
        `${booking?.pickupDate || booking?.trip_date || ''} @ ${booking?.pickupTime || booking?.trip_time || ''}`.trim()
    ).trim();
    const vehicle = String(
      booking?.cabClass || booking?.cabName || booking?.vehicle_type || 'Sedan AC'
    ).trim();
    const totalFare = formatInrText(booking?.totalFare ?? booking?.total_fare ?? 0);
    const advancePaid = formatInrText(
      booking?.advancePaid ?? booking?.paidAmount ?? booking?.advance_paid ?? 0
    );
    const balanceDue = formatInrText(
      booking?.balanceDue ?? booking?.balanceAmount ?? booking?.remaining_balance ?? 0
    );

    const cfg = getMetaConfig();
    const customerTemplate = (
      Deno.env.get('WHATSAPP_BOOKING_TEMPLATE') || 'booking_confirmed_customer'
    ).trim();
    const adminTemplate = (
      Deno.env.get('WHATSAPP_ADMIN_BOOKING_TEMPLATE') || 'new_booking_admin'
    ).trim();

    // Mark matching abandoned searches as BOOKED best-effort
    const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').trim();
    const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
    if (supabaseUrl && serviceKey) {
      const supabase = createClient(supabaseUrl, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false }
      });
      await supabase
        .from('ride_searches')
        .update({
          status: 'BOOKED',
          booking_id: bookingId,
          updated_at: new Date().toISOString()
        })
        .eq('customer_phone', customerPhone)
        .eq('status', 'SEARCHED');
    }

    const [customerRes, adminRes] = await Promise.all([
      sendMetaWhatsAppTemplate({
        toPhone: customerPhone,
        templateName: customerTemplate,
        languageCode: 'en',
        bodyParams: [
          bookingId,
          tripTypeLabel,
          pickup,
          drop,
          dateTime,
          vehicle,
          totalFare,
          advancePaid,
          balanceDue
        ]
      }),
      sendMetaWhatsAppTemplate({
        toPhone: cfg.adminPhone,
        templateName: adminTemplate,
        languageCode: 'en',
        bodyParams: [
          bookingId,
          customerName,
          `+91 ${customerPhone}`,
          tripTypeLabel,
          `${pickup} to ${drop}`,
          dateTime,
          vehicle,
          totalFare,
          advancePaid
        ]
      })
    ]);

    return jsonResponse(req, {
      success: customerRes.success || adminRes.success,
      bookingId,
      customer: {
        phone: customerPhone,
        template: customerTemplate,
        dispatched: customerRes.success,
        messageId: customerRes.messageId || null,
        error: customerRes.error
      },
      admin: {
        phone: cfg.adminPhone,
        template: adminTemplate,
        dispatched: adminRes.success,
        messageId: adminRes.messageId || null,
        error: adminRes.error
      }
    });
  } catch (err) {
    return jsonResponse(
      req,
      {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to send booking WhatsApp alerts'
      },
      500
    );
  }
});

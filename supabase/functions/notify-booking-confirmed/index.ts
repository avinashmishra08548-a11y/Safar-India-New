/**
 * Supabase Edge Function: notify-booking-confirmed
 *
 * Triggered immediately when Razorpay payment succeeds:
 * 1. Updates `public.ride_searches` for the customer's phone to `status = 'BOOKED'`.
 * 2. Sends WhatsApp template `booking_confirmed_customer` (`en`) to Customer (`customer_phone`) with 10 parameters:
 *    {{1}} customer_name
 *    {{2}} booking_code
 *    {{3}} trip_type
 *    {{4}} pickup
 *    {{5}} drop
 *    {{6}} pickup_datetime
 *    {{7}} vehicle_type
 *    {{8}} total_fare
 *    {{9}} advance_paid
 *    {{10}} balance_due
 *    (Automatically falls back to 9-parameter layout if the WABA template has 9 placeholders).
 * 3. Sends WhatsApp template `new_booking_admin` (`en`) to Admin (`ADMIN_WHATSAPP_NUMBER`) with 10 parameters:
 *    {{1}} booking_code
 *    {{2}} customer_name
 *    {{3}} customer_phone
 *    {{4}} trip_type
 *    {{5}} pickup
 *    {{6}} drop
 *    {{7}} pickup_datetime
 *    {{8}} vehicle_type
 *    {{9}} total_fare
 *    {{10}} advance_paid
 *    (Automatically falls back to 9-parameter layout if the WABA template has 9 placeholders).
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

    const bookingCode = String(
      booking?.booking_code ||
        booking?.bookingCode ||
        booking?.bookingId ||
        booking?.booking_id ||
        booking?.id ||
        ''
    )
      .replace(/^#/, '')
      .trim()
      .toUpperCase();

    const customerPhone = sanitize10DigitPhone(
      booking?.customer_phone || booking?.customerPhone || booking?.phone
    );

    if (!bookingCode || customerPhone.length !== 10) {
      return jsonResponse(
        req,
        { success: false, error: 'Valid booking_code and 10-digit customer_phone are required.' },
        400
      );
    }

    const customerName = String(
      booking?.customer_name || booking?.customerName || 'Traveler'
    ).trim();
    const tripTypeRaw = String(booking?.trip_type || booking?.tripType || 'oneway').toLowerCase();
    const tripTypeLabel =
      tripTypeRaw === 'roundtrip'
        ? 'Round Trip'
        : tripTypeRaw === 'local'
        ? 'Local Rental'
        : tripTypeRaw === 'airport'
        ? 'Airport Transfer'
        : 'One-Way Outstation';

    const pickup = String(
      booking?.pickup ||
        booking?.pickupAddress ||
        booking?.pickupCity ||
        booking?.pickup_location ||
        'Pickup'
    ).trim();
    const drop = String(
      booking?.drop ||
        booking?.dropAddress ||
        booking?.dropCity ||
        booking?.drop_location ||
        'Drop'
    ).trim();
    const pickupDatetime = String(
      booking?.pickup_datetime ||
        booking?.pickupDatetime ||
        booking?.travelDateTime ||
        `${booking?.pickupDate || booking?.trip_date || ''} @ ${booking?.pickupTime || booking?.trip_time || ''}`.trim()
    ).trim();
    const vehicleType = String(
      booking?.vehicle_type || booking?.vehicleType || booking?.cabClass || booking?.cabName || 'Sedan AC'
    ).trim();

    const totalFare = formatInrText(booking?.total_fare ?? booking?.totalFare ?? 0);
    const advancePaid = formatInrText(
      booking?.advance_paid ?? booking?.advancePaid ?? booking?.paidAmount ?? 0
    );
    const balanceDue = formatInrText(
      booking?.balance_due ??
        booking?.balanceDue ??
        booking?.balanceAmount ??
        booking?.remaining_balance ??
        0
    );

    const cfg = getMetaConfig();
    const customerTemplate = (
      Deno.env.get('WHATSAPP_BOOKING_TEMPLATE') || 'booking_confirmed_customer'
    ).trim();
    const adminTemplate = (
      Deno.env.get('WHATSAPP_ADMIN_BOOKING_TEMPLATE') || 'new_booking_admin'
    ).trim();

    // Update `ride_searches` status to 'BOOKED' for this phone
    const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').trim();
    const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
    if (supabaseUrl && serviceKey) {
      const supabase = createClient(supabaseUrl, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false }
      });
      await supabase
        .from('ride_searches')
        .update({ status: 'BOOKED' })
        .eq('phone', customerPhone)
        .eq('status', 'SEARCHED');
      await supabase
        .from('ride_searches')
        .update({ status: 'BOOKED' })
        .eq('customer_phone', customerPhone)
        .eq('status', 'SEARCHED');
    }

    // 1. Send to Customer (`customer_phone`) using 10 parameters:
    // {{1}} customer_name, {{2}} booking_code, {{3}} trip_type, {{4}} pickup, {{5}} drop,
    // {{6}} pickup_datetime, {{7}} vehicle_type, {{8}} total_fare, {{9}} advance_paid, {{10}} balance_due
    let customerRes = await sendMetaWhatsAppTemplate({
      toPhone: customerPhone,
      templateName: customerTemplate,
      languageCode: 'en',
      bodyParams: [
        customerName,
        bookingCode,
        tripTypeLabel,
        pickup,
        drop,
        pickupDatetime,
        vehicleType,
        totalFare,
        advancePaid,
        balanceDue
      ]
    });

    // Automatic fallback if the approved WABA template uses 9 parameters (without customer_name as {{1}})
    if (!customerRes.success) {
      const fallbackCust = await sendMetaWhatsAppTemplate({
        toPhone: customerPhone,
        templateName: customerTemplate,
        languageCode: 'en',
        bodyParams: [
          bookingCode,
          tripTypeLabel,
          pickup,
          drop,
          pickupDatetime,
          vehicleType,
          totalFare,
          advancePaid,
          balanceDue
        ]
      });
      if (fallbackCust.success) {
        customerRes = fallbackCust;
      }
    }

    // 2. Send to Admin (`ADMIN_WHATSAPP_NUMBER`) using 10 parameters:
    // {{1}} booking_code, {{2}} customer_name, {{3}} customer_phone, {{4}} trip_type,
    // {{5}} pickup, {{6}} drop, {{7}} pickup_datetime, {{8}} vehicle_type, {{9}} total_fare, {{10}} advance_paid
    let adminRes = await sendMetaWhatsAppTemplate({
      toPhone: cfg.adminPhone,
      templateName: adminTemplate,
      languageCode: 'en',
      bodyParams: [
        bookingCode,
        customerName,
        `+91 ${customerPhone}`,
        tripTypeLabel,
        pickup,
        drop,
        pickupDatetime,
        vehicleType,
        totalFare,
        advancePaid
      ]
    });

    // Automatic fallback if the approved WABA template uses 9 parameters (combined pickup to drop route)
    if (!adminRes.success) {
      const fallbackAdmin = await sendMetaWhatsAppTemplate({
        toPhone: cfg.adminPhone,
        templateName: adminTemplate,
        languageCode: 'en',
        bodyParams: [
          bookingCode,
          customerName,
          `+91 ${customerPhone}`,
          tripTypeLabel,
          `${pickup} to ${drop}`,
          pickupDatetime,
          vehicleType,
          totalFare,
          advancePaid
        ]
      });
      if (fallbackAdmin.success) {
        adminRes = fallbackAdmin;
      }
    }

    return jsonResponse(req, {
      success: customerRes.success || adminRes.success,
      booking_code: bookingCode,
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
        error: err instanceof Error ? err.message : 'Failed to send booking confirmation alerts'
      },
      500
    );
  }
});

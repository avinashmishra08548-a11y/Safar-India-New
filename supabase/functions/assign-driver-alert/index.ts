/**
 * Supabase Edge Function: assign-driver-alert
 *
 * Admin-authenticated endpoint triggered from Admin Panel "Assign Driver" form.
 * 1. Persists Driver Name, Driver Phone, Car Model, Plate Number to Supabase `public.bookings`.
 * 2. Sends `driver_assigned_customer` (7 variables) to customer via Meta WhatsApp Cloud API.
 * 3. Sends `driver_pickup_alert` (8 variables) to driver via Meta WhatsApp Cloud API.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import {
  buildCorsHeaders,
  formatInrText,
  jsonResponse,
  sanitize10DigitPhone,
  sendMetaWhatsAppTemplate,
  verifyAdminOrServiceAuth
} from '../_shared/whatsapp.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonResponse(req, { success: false, error: 'Method not allowed' }, 405);
  }

  const authorized = await verifyAdminOrServiceAuth(req);
  if (!authorized) {
    return jsonResponse(
      req,
      { success: false, error: 'Unauthorized. Admin authentication required.' },
      401
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const bookingId = String(body?.bookingId || body?.booking_id || '')
      .replace(/^#/, '')
      .trim()
      .toUpperCase();
    const customerName = String(body?.customerName || 'Traveler').trim();
    const customerPhone = sanitize10DigitPhone(body?.customerPhone);
    const driverName = String(body?.driverName || '').trim();
    const driverPhone = sanitize10DigitPhone(body?.driverPhone);
    const carModel = String(body?.vehicleModel || body?.carModel || body?.cabClass || 'AC Cab').trim();
    const plateNumber = String(body?.vehicleNo || body?.plateNumber || body?.registrationNumber || '')
      .trim()
      .toUpperCase();
    const pickupAddress = String(body?.pickupAddress || body?.pickup || 'Pickup Location').trim();
    const dropCity = String(body?.drop || body?.dropCity || 'Destination').trim();
    const dateTime = String(body?.travelDateTime || body?.travelDate || 'Scheduled Time').trim();
    const balanceCash = formatInrText(body?.balanceAmount ?? body?.balanceDue ?? 0);

    if (!bookingId || customerPhone.length !== 10 || !driverName || driverPhone.length !== 10 || !plateNumber) {
      return jsonResponse(
        req,
        {
          success: false,
          error:
            'bookingId, valid 10-digit customerPhone, driverName, valid 10-digit driverPhone, and plateNumber are required.'
        },
        400
      );
    }

    // 1. Update booking in Supabase `public.bookings`
    let dbUpdated = false;
    const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').trim();
    const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
    if (supabaseUrl && serviceKey) {
      const supabase = createClient(supabaseUrl, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false }
      });

      const updateFields = {
        driver_name: driverName,
        driver_phone: driverPhone,
        driver_vehicle_model: carModel,
        driver_vehicle_no: plateNumber,
        vehicle_number: plateNumber,
        driver_assigned_at: new Date().toISOString(),
        status: 'Confirmed',
        updated_at: new Date().toISOString()
      };

      const { data: byBookingId } = await supabase
        .from('bookings')
        .update(updateFields)
        .eq('booking_id', bookingId)
        .select('booking_id');

      if (Array.isArray(byBookingId) && byBookingId.length > 0) {
        dbUpdated = true;
      } else {
        const { data: byId } = await supabase
          .from('bookings')
          .update(updateFields)
          .eq('id', bookingId)
          .select('id');
        dbUpdated = Array.isArray(byId) && byId.length > 0;
      }
    }

    // 2. Dispatch both WhatsApp templates in parallel
    const customerTpl = (
      Deno.env.get('WHATSAPP_DRIVER_CUSTOMER_TEMPLATE') || 'driver_assigned_customer'
    ).trim();
    const driverTpl = (
      Deno.env.get('WHATSAPP_DRIVER_DUTY_TEMPLATE') || 'driver_pickup_alert'
    ).trim();

    const [customerWa, driverWa] = await Promise.all([
      sendMetaWhatsAppTemplate({
        toPhone: customerPhone,
        templateName: customerTpl,
        languageCode: 'en',
        bodyParams: [
          customerName,
          bookingId,
          driverName,
          `+91 ${driverPhone}`,
          carModel,
          plateNumber,
          dateTime
        ]
      }),
      sendMetaWhatsAppTemplate({
        toPhone: driverPhone,
        templateName: driverTpl,
        languageCode: 'en',
        bodyParams: [
          bookingId,
          customerName,
          `+91 ${customerPhone}`,
          pickupAddress,
          dropCity,
          dateTime,
          plateNumber,
          balanceCash
        ]
      })
    ]);

    return jsonResponse(req, {
      success: customerWa.success || driverWa.success || dbUpdated,
      bookingId,
      dbUpdated,
      customerAlert: {
        phone: customerPhone,
        template: customerTpl,
        dispatched: customerWa.success,
        messageId: customerWa.messageId || null,
        error: customerWa.error
      },
      driverAlert: {
        phone: driverPhone,
        template: driverTpl,
        dispatched: driverWa.success,
        messageId: driverWa.messageId || null,
        error: driverWa.error
      }
    });
  } catch (err) {
    return jsonResponse(
      req,
      {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to assign driver and send WhatsApp alerts'
      },
      500
    );
  }
});

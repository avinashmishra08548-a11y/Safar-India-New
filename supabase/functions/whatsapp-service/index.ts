/**
 * Supabase Edge Function: whatsapp-service
 *
 * Unified entry point invoked via:
 * `supabase.functions.invoke('whatsapp-service', { body: { action: 'SEND_OTP' | 'VERIFY_OTP' | 'BOOKING_CONFIRMED', payload: ... } })`
 *
 * Actions:
 * 1. `SEND_OTP`: Generates a 6-digit OTP, saves it in `public.otp_verifications` (5-min expiry),
 *    and sends it via Meta WhatsApp Cloud API (`safarindiacabs_otp`, language `en`).
 * 2. `VERIFY_OTP`: Verifies the 6-digit OTP against `public.otp_verifications` (`verified = false`, `expires_at > now()`),
 *    marks `verified = true`, and returns the verified customer session.
 * 3. `BOOKING_CONFIRMED`: Marks `public.ride_searches` as `'BOOKED'` and sends:
 *    - `booking_confirmed_customer` (`en`) to Customer (`customer_phone`)
 *    - `new_booking_admin` (`en`) to Admin (`ADMIN_WHATSAPP_NUMBER`)
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import {
  buildCorsHeaders,
  formatInrText,
  generateCrypto6DigitOtp,
  getMetaConfig,
  jsonResponse,
  sanitize10DigitPhone,
  sendMetaWhatsAppTemplate,
  sha256Hex,
  timingSafeEqualStr
} from '../_shared/whatsapp.ts';

function getServiceSupabase() {
  const url = (Deno.env.get('SUPABASE_URL') || '').trim();
  const key = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
  if (!url || !key) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  }
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonResponse(req, { success: false, error: 'Method not allowed' }, 405);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const rawAction = String(body?.action || '').trim().toUpperCase();
    const payload =
      body?.payload && typeof body.payload === 'object' ? body.payload : body;

    const supabase = getServiceSupabase();

    // =========================================================================
    // 1. SEND_OTP
    // =========================================================================
    if (rawAction === 'SEND_OTP' || rawAction === 'SEND') {
      const cleanPhone = sanitize10DigitPhone(
        payload?.phone || payload?.customer_phone || payload?.customerPhone
      );
      const customerName =
        String(payload?.name || payload?.customer_name || payload?.customerName || 'Traveler')
          .trim()
          .slice(0, 80) || 'Traveler';
      const forceNew = Boolean(payload?.forceNew);

      if (cleanPhone.length !== 10 || !/^[6-9]\d{9}$/.test(cleanPhone)) {
        return jsonResponse(
          req,
          { success: false, error: 'Please enter a valid 10-digit Indian WhatsApp mobile number.' },
          400
        );
      }

      const cooldownCutoff = new Date(Date.now() - 20_000).toISOString();
      const { data: recentRows } = await supabase
        .from('otp_verifications')
        .select('id, expires_at, created_at')
        .eq('phone', cleanPhone)
        .eq('verified', false)
        .gte('created_at', cooldownCutoff)
        .order('created_at', { ascending: false })
        .limit(1);

      if (Array.isArray(recentRows) && recentRows.length > 0 && !forceNew) {
        return jsonResponse(req, {
          success: true,
          deduplicated: true,
          otpLength: 6,
          token: `sb_otp.${recentRows[0].id}.${cleanPhone}`,
          expiresAt: Date.parse(recentRows[0].expires_at),
          message: `6-digit OTP already sent to your WhatsApp (+91 ${cleanPhone}).`
        });
      }

      const otpCode = generateCrypto6DigitOtp();
      const expiresAtIso = new Date(Date.now() + 5 * 60 * 1000).toISOString();

      await supabase
        .from('otp_verifications')
        .update({ verified: true })
        .eq('phone', cleanPhone)
        .eq('verified', false);

      let insertedId = '';
      let insertedExpiresAt = expiresAtIso;

      const { data: inserted, error: insertErr } = await supabase
        .from('otp_verifications')
        .insert({
          phone: cleanPhone,
          otp: otpCode,
          expires_at: expiresAtIso,
          verified: false
        })
        .select('id, expires_at')
        .single();

      if (!insertErr && inserted) {
        insertedId = String(inserted.id);
        insertedExpiresAt = String(inserted.expires_at);
      } else {
        const otpPepper = (
          Deno.env.get('OTP_SECRET') ||
          Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ||
          'safar-otp-pepper'
        ).trim();
        const salt = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
        const otpHash = await sha256Hex(`${otpPepper}:${cleanPhone}:${salt}:${otpCode}`);
        const { data: fallbackRow, error: fallbackErr } = await supabase
          .from('whatsapp_otps')
          .insert({
            phone: cleanPhone,
            customer_name: customerName,
            otp_hash: otpHash,
            salt,
            attempts: 0,
            max_attempts: 5,
            verified: false,
            expires_at: expiresAtIso
          })
          .select('id, expires_at')
          .single();

        if (fallbackErr || !fallbackRow) {
          return jsonResponse(
            req,
            {
              success: false,
              error:
                'Unable to save OTP verification record. Please ensure otp_verifications table exists.'
            },
            500
          );
        }
        insertedId = String(fallbackRow.id);
        insertedExpiresAt = String(fallbackRow.expires_at);
      }

      const templateName = (Deno.env.get('WHATSAPP_OTP_TEMPLATE') || 'safarindiacabs_otp').trim();
      let waRes = await sendMetaWhatsAppTemplate({
        toPhone: cleanPhone,
        templateName,
        languageCode: 'en',
        bodyParams: [otpCode],
        copyCodeOtp: otpCode
      });

      if (!waRes.success) {
        waRes = await sendMetaWhatsAppTemplate({
          toPhone: cleanPhone,
          templateName,
          languageCode: 'en',
          bodyParams: [otpCode]
        });
      }

      return jsonResponse(
        req,
        {
          success: waRes.success,
          otpLength: 6,
          token: `sb_otp.${insertedId}.${cleanPhone}`,
          expiresAt: Date.parse(insertedExpiresAt),
          waDelivered: waRes.success,
          messageId: waRes.messageId || null,
          message: waRes.success
            ? `6-digit OTP sent to your WhatsApp (+91 ${cleanPhone})`
            : waRes.error || 'Could not deliver WhatsApp OTP right now'
        },
        waRes.success ? 200 : 502
      );
    }

    // =========================================================================
    // 2. VERIFY_OTP
    // =========================================================================
    if (rawAction === 'VERIFY_OTP' || rawAction === 'VERIFY') {
      const cleanPhone = sanitize10DigitPhone(
        payload?.phone || payload?.customer_phone || payload?.customerPhone
      );
      const inputOtp = String(payload?.otp || payload?.code || '')
        .replace(/\D/g, '')
        .trim();
      const customerName =
        String(payload?.name || payload?.customer_name || payload?.customerName || 'Traveler')
          .trim()
          .slice(0, 80) || 'Traveler';

      if (cleanPhone.length !== 10 || !/^[6-9]\d{9}$/.test(cleanPhone)) {
        return jsonResponse(
          req,
          { success: false, error: 'Please enter a valid 10-digit Indian WhatsApp mobile number.' },
          400
        );
      }

      if (inputOtp.length !== 6) {
        return jsonResponse(
          req,
          { success: false, error: 'Please enter the 6-digit OTP received on your WhatsApp.' },
          400
        );
      }

      const { data: otpRow, error: otpFetchErr } = await supabase
        .from('otp_verifications')
        .select('id, phone, otp, expires_at, verified, created_at')
        .eq('phone', cleanPhone)
        .eq('verified', false)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!otpFetchErr && otpRow) {
        if (Date.now() > Date.parse(String(otpRow.expires_at))) {
          return jsonResponse(
            req,
            { success: false, error: 'OTP has expired (valid for 5 minutes). Please tap Resend OTP.' },
            400
          );
        }

        const storedOtp = String(otpRow.otp || '').trim();
        if (!timingSafeEqualStr(inputOtp, storedOtp)) {
          return jsonResponse(
            req,
            {
              success: false,
              error: `Incorrect 6-digit OTP. Please check your WhatsApp (+91 ${cleanPhone}).`
            },
            400
          );
        }

        await supabase
          .from('otp_verifications')
          .update({ verified: true })
          .eq('id', otpRow.id);

        const syntheticEmail = `wa_${cleanPhone}@customers.safarindiacabs.com`;
        return jsonResponse(req, {
          success: true,
          verified: true,
          message: 'WhatsApp number verified successfully.',
          user: {
            id: `CUST-${cleanPhone}`,
            name: customerName,
            phone: cleanPhone,
            email: syntheticEmail
          }
        });
      }

      // Fallback check against legacy `public.whatsapp_otps`
      const { data: legacyRow } = await supabase
        .from('whatsapp_otps')
        .select('*')
        .eq('phone', cleanPhone)
        .eq('verified', false)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!legacyRow) {
        return jsonResponse(
          req,
          { success: false, error: 'No active OTP found. Please request a fresh OTP on WhatsApp.' },
          400
        );
      }

      if (Date.now() > Date.parse(String(legacyRow.expires_at))) {
        return jsonResponse(
          req,
          { success: false, error: 'OTP has expired. Please tap Resend OTP.' },
          400
        );
      }

      const maxAttempts = Math.max(1, Number(legacyRow.max_attempts || 5));
      const currentAttempts = Number(legacyRow.attempts || 0);
      if (currentAttempts >= maxAttempts) {
        return jsonResponse(
          req,
          { success: false, error: 'Too many incorrect OTP attempts. Please request a fresh OTP.' },
          429
        );
      }

      const otpPepper = (
        Deno.env.get('OTP_SECRET') ||
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ||
        'safar-otp-pepper'
      ).trim();
      const candidateHash = await sha256Hex(
        `${otpPepper}:${cleanPhone}:${legacyRow.salt}:${inputOtp}`
      );

      if (!timingSafeEqualStr(candidateHash, String(legacyRow.otp_hash || ''))) {
        await supabase
          .from('whatsapp_otps')
          .update({ attempts: currentAttempts + 1 })
          .eq('id', legacyRow.id);
        return jsonResponse(
          req,
          {
            success: false,
            error: `Incorrect 6-digit OTP. Please check your WhatsApp (+91 ${cleanPhone}).`
          },
          400
        );
      }

      await supabase
        .from('whatsapp_otps')
        .update({ verified: true })
        .eq('id', legacyRow.id);

      const syntheticEmail = `wa_${cleanPhone}@customers.safarindiacabs.com`;
      return jsonResponse(req, {
        success: true,
        verified: true,
        message: 'WhatsApp number verified successfully.',
        user: {
          id: `CUST-${cleanPhone}`,
          name: customerName !== 'Traveler' ? customerName : legacyRow.customer_name || 'Traveler',
          phone: cleanPhone,
          email: syntheticEmail
        }
      });
    }

    // =========================================================================
    // 3. BOOKING_CONFIRMED
    // =========================================================================
    if (rawAction === 'BOOKING_CONFIRMED') {
      const booking = payload?.booking || payload;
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
        booking?.vehicle_type ||
          booking?.vehicleType ||
          booking?.cabClass ||
          booking?.cabName ||
          'Sedan AC'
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

      // Update ride_searches status to BOOKED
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

      // 1. Send to Customer (`customer_phone`) with 10 parameters (fallback to 9)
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

      // 2. Send to Admin (`ADMIN_WHATSAPP_NUMBER`) with 10 parameters (fallback to 9)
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
    }

    return jsonResponse(
      req,
      {
        success: false,
        error: 'Invalid action. Use "SEND_OTP", "VERIFY_OTP", or "BOOKING_CONFIRMED".'
      },
      400
    );
  } catch (err) {
    return jsonResponse(
      req,
      {
        success: false,
        error: err instanceof Error ? err.message : 'Internal error in whatsapp-service'
      },
      500
    );
  }
});

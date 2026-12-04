/**
 * Supabase Edge Function: verify-whatsapp-otp
 *
 * Verifies the 6-digit WhatsApp OTP entered by the user against `public.otp_verifications`
 * (checking `phone`, `otp`, `verified = false`, and `expires_at > now()`), marks `verified = true`,
 * and returns the verified customer session payload.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import {
  buildCorsHeaders,
  jsonResponse,
  sanitize10DigitPhone,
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
    const cleanPhone = sanitize10DigitPhone(body?.phone);
    const inputOtp = String(body?.otp || '').replace(/\D/g, '').trim();
    const customerName = String(body?.name || body?.customerName || 'Traveler').trim().slice(0, 80) || 'Traveler';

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

    const supabase = getServiceSupabase();

    // 1. Primary verification against `public.otp_verifications`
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

    // 2. Fallback check against legacy `public.whatsapp_otps` if the OTP was issued there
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

    const otpPepper = (
      Deno.env.get('OTP_SECRET') ||
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ||
      'safar-otp-pepper'
    ).trim();
    const candidateHash = await sha256Hex(
      `${otpPepper}:${cleanPhone}:${legacyRow.salt}:${inputOtp}`
    );

    if (!timingSafeEqualStr(candidateHash, String(legacyRow.otp_hash || ''))) {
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
  } catch (err) {
    return jsonResponse(
      req,
      {
        success: false,
        error: err instanceof Error ? err.message : 'Internal error verifying WhatsApp OTP'
      },
      500
    );
  }
});

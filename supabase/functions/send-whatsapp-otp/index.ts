/**
 * Supabase Edge Function: send-whatsapp-otp
 *
 * 1. Validates the customer's 10-digit Indian mobile number (+91).
 * 2. Generates a cryptographically secure 6-digit OTP valid for 5 minutes.
 * 3. Stores the OTP record in `public.otp_verifications` (`phone`, `otp`, `expires_at`, `verified = false`).
 *    (Also falls back to `public.whatsapp_otps` if `otp_verifications` has not been created yet).
 * 4. Dispatches the OTP via Meta Official WhatsApp Cloud API:
 *    `https://graph.facebook.com/${WHATSAPP_GRAPH_VERSION}/${WHATSAPP_PHONE_NUMBER_ID}/messages`
 *    using template `safarindiacabs_otp` (Language: `en`, body parameter `{{1}}` = OTP).
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import {
  buildCorsHeaders,
  generateCrypto6DigitOtp,
  jsonResponse,
  sanitize10DigitPhone,
  sendMetaWhatsAppTemplate,
  sha256Hex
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
    const customerName = String(body?.name || body?.customerName || 'Traveler').trim().slice(0, 80) || 'Traveler';
    const forceNew = Boolean(body?.forceNew);

    if (cleanPhone.length !== 10 || !/^[6-9]\d{9}$/.test(cleanPhone)) {
      return jsonResponse(
        req,
        { success: false, error: 'Please enter a valid 10-digit Indian WhatsApp mobile number.' },
        400
      );
    }

    const supabase = getServiceSupabase();

    // Rate limit: avoid duplicate OTP dispatches within 20 seconds unless forceNew is set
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
    // Valid for 5 minutes as specified
    const expiresAtIso = new Date(Date.now() + 5 * 60 * 1000).toISOString();

    // Mark previous unverified OTPs for this phone as verified/superseded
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
      // Fallback: also write to legacy `whatsapp_otps` table if `otp_verifications` SQL hasn't been executed yet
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
          { success: false, error: 'Unable to save OTP verification record. Please ensure otp_verifications table exists.' },
          500
        );
      }
      insertedId = String(fallbackRow.id);
      insertedExpiresAt = String(fallbackRow.expires_at);
    }

    const templateName = (Deno.env.get('WHATSAPP_OTP_TEMPLATE') || 'safarindiacabs_otp').trim();

    // Attempt standard Copy-Code OTP template first; if template was created without a URL button, retry body-only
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
  } catch (err) {
    return jsonResponse(
      req,
      {
        success: false,
        error: err instanceof Error ? err.message : 'Internal error sending WhatsApp OTP'
      },
      500
    );
  }
});

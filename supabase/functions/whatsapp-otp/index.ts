/**
 * Supabase Edge Function: whatsapp-otp
 *
 * Actions:
 * 1. action = "send": Generates a cryptographically secure 6-digit OTP, stores its salted SHA-256 hash
 *    in `public.whatsapp_otps` (10-min expiry, rate-limited), and sends via `safarindiacabs_otp`.
 * 2. action = "verify": Verifies the 6-digit OTP against the hashed record, enforces attempt limits,
 *    and creates/signs in the customer in Supabase Auth.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import {
  buildCorsHeaders,
  generateCrypto6DigitOtp,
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
    const action = String(body?.action || '').toLowerCase();
    const cleanPhone = sanitize10DigitPhone(body?.phone);
    const customerName = String(body?.name || 'Traveler').trim().slice(0, 80) || 'Traveler';

    if (cleanPhone.length !== 10 || !/^[6-9]\d{9}$/.test(cleanPhone)) {
      return jsonResponse(
        req,
        { success: false, error: 'Please enter a valid 10-digit Indian WhatsApp mobile number.' },
        400
      );
    }

    const supabase = getServiceSupabase();
    const otpPepper = (
      Deno.env.get('OTP_SECRET') ||
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ||
      'safar-otp-pepper'
    ).trim();

    if (action === 'send') {
      // Rate limit: max 1 OTP every 25 seconds per phone number
      const cooldownCutoff = new Date(Date.now() - 25_000).toISOString();
      const { data: recentRows } = await supabase
        .from('whatsapp_otps')
        .select('id, expires_at, created_at')
        .eq('phone', cleanPhone)
        .eq('verified', false)
        .gte('created_at', cooldownCutoff)
        .order('created_at', { ascending: false })
        .limit(1);

      if (Array.isArray(recentRows) && recentRows.length > 0 && !body?.forceNew) {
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
      const saltBytes = new Uint8Array(16);
      crypto.getRandomValues(saltBytes);
      const salt = Array.from(saltBytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      const otpHash = await sha256Hex(`${otpPepper}:${cleanPhone}:${salt}:${otpCode}`);
      const expiresAtIso = new Date(Date.now() + 10 * 60 * 1000).toISOString();

      // Invalidate previous unverified OTPs for this phone
      await supabase
        .from('whatsapp_otps')
        .update({ verified: true })
        .eq('phone', cleanPhone)
        .eq('verified', false);

      const { data: inserted, error: insertErr } = await supabase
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

      if (insertErr || !inserted) {
        return jsonResponse(
          req,
          { success: false, error: 'Unable to initialize OTP session. Please try again.' },
          500
        );
      }

      const templateName = (Deno.env.get('WHATSAPP_OTP_TEMPLATE') || 'safarindiacabs_otp').trim();
      const waRes = await sendMetaWhatsAppTemplate({
        toPhone: cleanPhone,
        templateName,
        languageCode: 'en',
        bodyParams: [otpCode],
        copyCodeOtp: otpCode
      });

      return jsonResponse(
        req,
        {
          success: waRes.success,
          otpLength: 6,
          token: `sb_otp.${inserted.id}.${cleanPhone}`,
          expiresAt: Date.parse(inserted.expires_at),
          waDelivered: waRes.success,
          messageId: waRes.messageId || null,
          message: waRes.success
            ? `6-digit OTP sent to your WhatsApp (+91 ${cleanPhone})`
            : waRes.error || 'Could not deliver WhatsApp OTP right now'
        },
        waRes.success ? 200 : 502
      );
    }

    if (action === 'verify') {
      const inputOtp = String(body?.otp || '').replace(/\D/g, '').trim();
      if (inputOtp.length !== 6) {
        return jsonResponse(
          req,
          { success: false, error: 'Please enter the 6-digit OTP received on your WhatsApp.' },
          400
        );
      }

      const { data: otpRow, error: fetchErr } = await supabase
        .from('whatsapp_otps')
        .select('*')
        .eq('phone', cleanPhone)
        .eq('verified', false)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (fetchErr || !otpRow) {
        return jsonResponse(
          req,
          { success: false, error: 'No active OTP found. Please request a fresh OTP on WhatsApp.' },
          400
        );
      }

      if (Date.now() > Date.parse(otpRow.expires_at)) {
        return jsonResponse(
          req,
          { success: false, error: 'OTP has expired. Please tap Resend OTP.' },
          400
        );
      }

      if (Number(otpRow.attempts || 0) >= Number(otpRow.max_attempts || 5)) {
        return jsonResponse(
          req,
          { success: false, error: 'Too many failed attempts. Please request a new OTP.' },
          429
        );
      }

      const candidateHash = await sha256Hex(
        `${otpPepper}:${cleanPhone}:${otpRow.salt}:${inputOtp}`
      );
      const isMatch = timingSafeEqualStr(candidateHash, String(otpRow.otp_hash || ''));

      if (!isMatch) {
        const nextAttempts = Number(otpRow.attempts || 0) + 1;
        await supabase
          .from('whatsapp_otps')
          .update({ attempts: nextAttempts })
          .eq('id', otpRow.id);

        const remaining = Math.max(0, Number(otpRow.max_attempts || 5) - nextAttempts);
        return jsonResponse(
          req,
          {
            success: false,
            error:
              remaining > 0
                ? `Incorrect 6-digit OTP. (${remaining} attempts left)`
                : 'Too many failed attempts. Please request a new OTP.'
          },
          400
        );
      }

      // Mark OTP verified
      await supabase
        .from('whatsapp_otps')
        .update({ verified: true })
        .eq('id', otpRow.id);

      // Provision or fetch customer account in Supabase Auth (deterministic synthetic email for WhatsApp phone auth)
      const syntheticEmail = `wa_${cleanPhone}@customers.safarindiacabs.com`;
      const resolvedName = customerName !== 'Traveler' ? customerName : otpRow.customer_name || 'Traveler';
      let supabaseUserId: string | null = null;
      let magicLinkTokenHash: string | null = null;

      try {
        const { data: createdUser } = await supabase.auth.admin.createUser({
          email: syntheticEmail,
          phone: `+91${cleanPhone}`,
          email_confirm: true,
          phone_confirm: true,
          user_metadata: {
            full_name: resolvedName,
            phone: cleanPhone,
            auth_provider: 'whatsapp_otp'
          }
        });
        supabaseUserId = createdUser?.user?.id || null;

        const { data: linkData } = await supabase.auth.admin.generateLink({
          type: 'magiclink',
          email: syntheticEmail
        });
        if (linkData?.user?.id) {
          supabaseUserId = linkData.user.id;
        }
        magicLinkTokenHash = linkData?.properties?.hashed_token || null;
      } catch {
        // User already exists or Auth metadata sync handled cleanly
      }

      return jsonResponse(req, {
        success: true,
        verified: true,
        message: 'WhatsApp number verified successfully.',
        user: {
          id: supabaseUserId || `CUST-${cleanPhone}`,
          supabaseUserId,
          name: resolvedName,
          phone: cleanPhone,
          email: syntheticEmail
        },
        authEmail: syntheticEmail,
        tokenHash: magicLinkTokenHash
      });
    }

    return jsonResponse(
      req,
      { success: false, error: 'Invalid action. Use "send" or "verify".' },
      400
    );
  } catch (err) {
    return jsonResponse(
      req,
      {
        success: false,
        error: err instanceof Error ? err.message : 'Internal error processing WhatsApp OTP'
      },
      500
    );
  }
});

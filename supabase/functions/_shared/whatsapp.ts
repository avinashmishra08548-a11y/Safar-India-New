/**
 * Shared Meta Official WhatsApp Cloud API v22.0 Utilities for Supabase Edge Functions
 *
 * Strictly reads all credentials from Deno.env (never hardcoded):
 * - WHATSAPP_WABA_ID
 * - WHATSAPP_PHONE_NUMBER_ID
 * - WHATSAPP_ACCESS_TOKEN
 * - ADMIN_WHATSAPP_NUMBER
 * - ADMIN_PASSCODE / ADMIN_SESSION_SECRET / CRON_SECRET
 */

export const GRAPH_API_VERSION = (Deno.env.get('WHATSAPP_GRAPH_VERSION') || 'v22.0').trim();

const ALLOWED_ORIGINS = new Set([
  'https://safarindiacabs.com',
  'https://www.safarindiacabs.com',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173'
]);

export function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  const isAllowed =
    ALLOWED_ORIGINS.has(origin) ||
    /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin) ||
    /^https:\/\/[a-z0-9-]+\.run\.app$/i.test(origin);

  return {
    'Access-Control-Allow-Origin': isAllowed ? origin : 'https://safarindiacabs.com',
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, x-admin-session, x-admin-passcode, x-cron-secret',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    Vary: 'Origin'
  };
}

export function jsonResponse(
  req: Request,
  payload: Record<string, unknown>,
  status = 200
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...buildCorsHeaders(req)
    }
  });
}

export function sanitize10DigitPhone(raw: unknown): string {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  } else if (digits.length > 10) {
    digits = digits.slice(-10);
  }
  return digits;
}

export function formatWhatsAppE164Digits(raw: unknown): string {
  const last10 = sanitize10DigitPhone(raw);
  return last10.length === 10 ? `91${last10}` : '';
}

export function sanitizeParam(val: unknown): string {
  const str = String(val ?? '')
    .replace(/[\r\n\t]+/g, ' | ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return str.slice(0, 900) || '-';
}

export function formatInrText(val: unknown): string {
  const num = Number(String(val ?? 0).replace(/[^0-9.-]/g, ''));
  if (!Number.isFinite(num)) return 'Rs. 0';
  return `Rs. ${Math.round(num).toLocaleString('en-IN')}`;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length || ab.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function sha256Hex(message: string): Promise<string> {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(message));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateCrypto6DigitOtp(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  const otpNum = 100000 + (buf[0] % 900000);
  return String(otpNum);
}

/**
 * Verifies Admin / Service authorization on privileged Edge Functions.
 * Accepts:
 * - Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY> or <CRON_SECRET>
 * - x-admin-passcode matching ADMIN_PASSCODE
 * - x-admin-session HMAC token issued by /api/admin-auth
 */
export async function verifyAdminOrServiceAuth(req: Request): Promise<boolean> {
  const authHeader = (req.headers.get('authorization') || '').trim();
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';

  const serviceRoleKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
  const cronSecret = (Deno.env.get('CRON_SECRET') || '').trim();
  const adminPasscode = (Deno.env.get('ADMIN_PASSCODE') || '').trim();
  const adminSessionSecret = (
    Deno.env.get('ADMIN_SESSION_SECRET') ||
    adminPasscode ||
    ''
  ).trim();

  if (bearer && serviceRoleKey && timingSafeEqualStr(bearer, serviceRoleKey)) {
    return true;
  }
  if (bearer && cronSecret && timingSafeEqualStr(bearer, cronSecret)) {
    return true;
  }

  const headerCron = (req.headers.get('x-cron-secret') || '').trim();
  if (headerCron && cronSecret && timingSafeEqualStr(headerCron, cronSecret)) {
    return true;
  }

  const headerPasscode = (req.headers.get('x-admin-passcode') || '').trim();
  if (headerPasscode && adminPasscode && timingSafeEqualStr(headerPasscode, adminPasscode)) {
    return true;
  }

  const sessionToken = (req.headers.get('x-admin-session') || '').trim();
  if (sessionToken && adminSessionSecret && sessionToken.includes('.')) {
    const parts = sessionToken.split('.');
    if (parts.length === 3) {
      const [prefix, expStr, sig] = parts;
      const exp = Number(expStr);
      if (prefix === 'adm' && Number.isFinite(exp) && Date.now() < exp) {
        const expected = await hmacSha256Hex(adminSessionSecret, `${prefix}.${expStr}`);
        if (timingSafeEqualStr(sig, expected)) {
          return true;
        }
      }
    }
  }

  return false;
}

export function getMetaConfig() {
  const accessToken = (Deno.env.get('WHATSAPP_ACCESS_TOKEN') || '').trim();
  const phoneNumberId = (Deno.env.get('WHATSAPP_PHONE_NUMBER_ID') || '').trim();
  const wabaId = (Deno.env.get('WHATSAPP_WABA_ID') || '').trim();
  const adminPhone = sanitize10DigitPhone(
    Deno.env.get('ADMIN_WHATSAPP_NUMBER') || '9570571516'
  );
  const safeVersion = /^v\d+\.\d+$/.test(GRAPH_API_VERSION) ? GRAPH_API_VERSION : 'v22.0';

  return {
    accessToken,
    phoneNumberId,
    wabaId,
    adminPhone,
    graphVersion: safeVersion,
    messagesUrl: phoneNumberId
      ? `https://graph.facebook.com/${safeVersion}/${phoneNumberId}/messages`
      : '',
    templatesUrl: wabaId
      ? `https://graph.facebook.com/${safeVersion}/${wabaId}/message_templates`
      : ''
  };
}

export interface MetaTemplateSendOptions {
  toPhone: string;
  templateName: string;
  languageCode?: string;
  bodyParams: string[];
  copyCodeOtp?: string;
  urlButtonParam?: string;
}

export async function sendMetaWhatsAppTemplate(opts: MetaTemplateSendOptions): Promise<{
  success: boolean;
  messageId?: string;
  status?: number;
  error?: string;
  raw?: unknown;
}> {
  const cfg = getMetaConfig();
  if (!cfg.accessToken || !cfg.phoneNumberId) {
    return {
      success: false,
      error: 'Missing WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID in Edge Function secrets'
    };
  }

  const formattedTo = formatWhatsAppE164Digits(opts.toPhone);
  if (!formattedTo) {
    return { success: false, error: 'Invalid 10-digit Indian phone number' };
  }

  const components: Record<string, unknown>[] = [];
  if (opts.bodyParams.length > 0) {
    components.push({
      type: 'body',
      parameters: opts.bodyParams.map((p) => ({
        type: 'text',
        text: sanitizeParam(p)
      }))
    });
  }

  // Required for Meta AUTHENTICATION templates with Copy Code OTP button
  if (opts.copyCodeOtp) {
    components.push({
      type: 'button',
      sub_type: 'url',
      index: '0',
      parameters: [{ type: 'text', text: sanitizeParam(opts.copyCodeOtp) }]
    });
  } else if (opts.urlButtonParam) {
    components.push({
      type: 'button',
      sub_type: 'url',
      index: '0',
      parameters: [{ type: 'text', text: sanitizeParam(opts.urlButtonParam) }]
    });
  }

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: formattedTo,
    type: 'template',
    template: {
      name: opts.templateName,
      language: { code: opts.languageCode || 'en' },
      ...(components.length > 0 ? { components } : {})
    }
  };

  try {
    const res = await fetch(cfg.messagesUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    const data = await res.json().catch(() => null);
    if (res.ok && data?.messages?.[0]?.id) {
      return {
        success: true,
        status: res.status,
        messageId: data.messages[0].id,
        raw: data
      };
    }

    return {
      success: false,
      status: res.status,
      error: data?.error?.message || `Meta Cloud API HTTP ${res.status}`,
      raw: data
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Network error calling Meta Cloud API'
    };
  }
}

/**
 * Exact definitions for all 6 SafarIndiaCabs Meta Official WhatsApp Templates
 */
export const SAFAR_META_TEMPLATES = [
  {
    name: 'safarindiacabs_otp',
    category: 'AUTHENTICATION',
    language: 'en',
    allow_category_change: false,
    components: [
      {
        type: 'BODY',
        add_security_recommendation: true
      },
      {
        type: 'FOOTER',
        code_expiration_minutes: 10
      },
      {
        type: 'BUTTONS',
        buttons: [
          {
            type: 'OTP',
            otp_type: 'COPY_CODE',
            text: 'Copy Code'
          }
        ]
      }
    ]
  },
  {
    name: 'booking_confirmed_customer',
    category: 'UTILITY',
    language: 'en',
    allow_category_change: true,
    components: [
      {
        type: 'BODY',
        text: 'SafarIndiaCabs Booking Confirmed! Booking ID: {{1}}. Trip Type: {{2}}. Pickup: {{3}}. Drop: {{4}}. Date & Time: {{5}}. Vehicle: {{6}}. Total Fare: {{7}}. Advance Paid: {{8}}. Balance Due: {{9}}. Driver details will be shared prior to pickup. 24x7 Support: +91 9570571516.',
        example: {
          body_text: [
            [
              'SIC2605',
              'One-Way Outstation',
              'Delhi Airport T3',
              'Chandigarh',
              '15 Dec 2026 @ 08:00 AM',
              'Sedan AC (Maruti Dzire)',
              'Rs. 3,499',
              'Rs. 700',
              'Rs. 2,799'
            ]
          ]
        }
      },
      {
        type: 'FOOTER',
        text: 'SafarIndiaCabs • Safe Intercity Travel'
      }
    ]
  },
  {
    name: 'new_booking_admin',
    category: 'UTILITY',
    language: 'en',
    allow_category_change: true,
    components: [
      {
        type: 'BODY',
        text: 'New Booking Alert! Booking ID: {{1}}. Customer: {{2}} ({{3}}). Trip Type: {{4}}. Route: {{5}}. Date & Time: {{6}}. Vehicle: {{7}}. Total Fare: {{8}}. Advance Paid: {{9}}. Please assign driver & cab from the Admin Panel.',
        example: {
          body_text: [
            [
              'SIC2605',
              'Rahul Sharma',
              '+91 9876543210',
              'One-Way',
              'Delhi Airport T3 to Chandigarh',
              '15 Dec 2026 @ 08:00 AM',
              'Sedan AC (Maruti Dzire)',
              'Rs. 3,499',
              'Rs. 700'
            ]
          ]
        }
      },
      {
        type: 'FOOTER',
        text: 'SafarIndiaCabs Dispatch Desk'
      }
    ]
  },
  {
    name: 'driver_assigned_customer',
    category: 'UTILITY',
    language: 'en',
    allow_category_change: true,
    components: [
      {
        type: 'BODY',
        text: 'Hello {{1}}, your driver has been assigned for SafarIndiaCabs Booking {{2}}. Driver Name: {{3}}. Driver Phone: {{4}}. Car Model: {{5}}. Plate Number: {{6}}. Pickup Date & Time: {{7}}. Have a safe journey! Helpline: +91 9570571516.',
        example: {
          body_text: [
            [
              'Rahul Sharma',
              'SIC2605',
              'Gurpreet Singh',
              '+91 9815012345',
              'Maruti Suzuki Dzire AC',
              'PB 01 C 4821',
              '15 Dec 2026 @ 08:00 AM'
            ]
          ]
        }
      },
      {
        type: 'FOOTER',
        text: 'SafarIndiaCabs • Verified Chauffeur'
      }
    ]
  },
  {
    name: 'driver_pickup_alert',
    category: 'UTILITY',
    language: 'en',
    allow_category_change: true,
    components: [
      {
        type: 'BODY',
        text: 'New Pickup Duty Assigned! Booking ID: {{1}}. Passenger: {{2}} ({{3}}). Pickup Address: {{4}}. Drop City: {{5}}. Date & Time: {{6}}. Car Number: {{7}}. Collect Balance Cash: {{8}}. Please call passenger promptly and arrive 15 mins early.',
        example: {
          body_text: [
            [
              'SIC2605',
              'Rahul Sharma',
              '+91 9876543210',
              'Terminal 3 IGI Airport, New Delhi',
              'Chandigarh',
              '15 Dec 2026 @ 08:00 AM',
              'PB 01 C 4821',
              'Rs. 2,799'
            ]
          ]
        }
      },
      {
        type: 'FOOTER',
        text: 'SafarIndiaCabs Dispatch • +91 9570571516'
      }
    ]
  },
  {
    name: 'abandoned_search_reminder',
    category: 'MARKETING',
    language: 'en',
    allow_category_change: true,
    components: [
      {
        type: 'BODY',
        text: 'Hi {{1}}, still planning your cab from {{2}} to {{3}}? Lock in your verified AC cab starting at {{4}} with just 20% advance and zero return fare on SafarIndiaCabs. Complete your booking now at https://safarindiacabs.com or call +91 9570571516.',
        example: {
          body_text: [['Rahul', 'Delhi NCR', 'Jaipur', 'Rs. 2,793']]
        }
      },
      {
        type: 'FOOTER',
        text: 'SafarIndiaCabs • Honest Intercity Fares'
      },
      {
        type: 'BUTTONS',
        buttons: [
          {
            type: 'URL',
            text: 'Book Cab Now',
            url: 'https://safarindiacabs.com'
          }
        ]
      }
    ]
  }
];

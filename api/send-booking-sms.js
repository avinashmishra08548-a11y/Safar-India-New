/**
 * Vercel Unified Serverless API Route: /api/send-booking-sms
 *
 * Consolidated Communications, SMS, WhatsApp, OTP & Email Hub (keeps Vercel Serverless Functions at 4 total):
 * 1. /api/send-booking-sms & /api/booking-notifications — Customer Booking Confirmation + Admin Alert
 * 2. /api/assign-driver & /api/send-driver-sms — Driver Duty Allotment + Customer Driver Details
 * 3. /api/send-review-email — Automated Customer Review Email Alert (Resend + EmailJS + FormSubmit + Admin WhatsApp)
 * 4. /api/verify-otp — Server-Side OTP Generation & Verification (Meta WhatsApp Cloud API + Fast2SMS)
 * 5. /api/send-whatsapp — Meta WhatsApp Cloud API Dispatcher (Templates + Rich Text + 24h Outbox Queue + Webhook)
 * 6. /api/send-sms — Dual-Mode Traccar Local + Cloud SMS Gateway Dispatcher
 */

import crypto from 'crypto';
import dotenv from 'dotenv';
import {
  applySecurityHeaders,
  enforceJsonBodySize,
  enforceRateLimit,
  escapeHtml,
  isAdminRequest,
  isHoneypotTriggered,
  isSafeExternalHttpUrl,
  logAdminAction,
  requireAdminAuth,
  sendSafeError
} from '../lib/apiSecurity.js';

dotenv.config({ path: '.env.local' });
dotenv.config();

export const ADMIN_PHONE_NUMBER =
  process.env.ADMIN_PHONE_NUMBER || process.env.ADMIN_WHATSAPP_NUMBER || process.env.WHATSAPP_API_NUMBER || '9570571516';
export const TARGET_REVIEW_EMAIL =
  process.env.REVIEW_ALERT_EMAIL || 'safarindiacabs01@gmail.com';
export const ADMIN_WHATSAPP_NUMBER =
  process.env.ADMIN_WHATSAPP_NUMBER || process.env.WHATSAPP_API_NUMBER || process.env.ADMIN_PHONE_NUMBER || '9570571516';

// ============================================================================
// TRACCAR LOCAL + CLOUD SMS GATEWAY (/api/send-sms) — Env Vars Only
// ============================================================================
export const DEFAULT_LOCAL_ENDPOINT = '';
export const DEFAULT_LOCAL_TOKEN = '';
export const TRACCAR_CLOUD_ENDPOINT = 'https://www.traccar.org/sms/';
export const DEFAULT_CLOUD_TOKEN = '';

export let ACTIVE_LOCAL_ENDPOINT = process.env.TRACCAR_LOCAL_ENDPOINT || DEFAULT_LOCAL_ENDPOINT;
export let ACTIVE_LOCAL_TOKEN = process.env.TRACCAR_LOCAL_TOKEN || DEFAULT_LOCAL_TOKEN;
export let ACTIVE_CLOUD_TOKEN = process.env.TRACCAR_SMS_TOKEN || DEFAULT_CLOUD_TOKEN;

export function updateServerTraccarConfig({ localEndpoint, localToken, cloudToken } = {}) {
  if (localEndpoint && typeof localEndpoint === 'string' && localEndpoint.trim().startsWith('http')) {
    ACTIVE_LOCAL_ENDPOINT = localEndpoint.trim();
  }
  if (localToken && typeof localToken === 'string' && localToken.trim().length > 5) {
    ACTIVE_LOCAL_TOKEN = localToken.trim();
  }
  if (cloudToken && typeof cloudToken === 'string' && cloudToken.trim().length > 20) {
    ACTIVE_CLOUD_TOKEN = cloudToken.trim();
  }
}

export function sanitize10Digit(num) {
  let clean = String(num || '').replace(/\D/g, '');
  if (clean.length === 12 && clean.startsWith('91')) {
    clean = clean.slice(2);
  } else if (clean.length === 11 && clean.startsWith('0')) {
    clean = clean.slice(1);
  } else if (clean.length > 10) {
    clean = clean.slice(-10);
  }
  return clean;
}

export function formatIndianE164(phone) {
  const clean = sanitize10Digit(phone);
  return clean.length === 10 ? `+91${clean}` : phone;
}

async function fetchWithTimeoutSms(url, options, timeoutMs = 3500) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    clearTimeout(id);
    return response;
  } catch (err) {
    clearTimeout(id);
    throw err;
  }
}

export async function dispatchTraccarSms(phone, message, options = {}) {
  const cleanPhone = sanitize10Digit(phone);
  if (cleanPhone.length !== 10) {
    return {
      success: false,
      reason: `Invalid 10-digit Indian phone number: ${phone}`,
      errorCode: 'INVALID_PHONE'
    };
  }

  const localEndpoint = (options.localEndpoint || ACTIVE_LOCAL_ENDPOINT || DEFAULT_LOCAL_ENDPOINT).trim();
  const localToken = (options.localToken || ACTIVE_LOCAL_TOKEN || DEFAULT_LOCAL_TOKEN).trim();
  const cloudToken = (options.cloudToken || options.token || ACTIVE_CLOUD_TOKEN || DEFAULT_CLOUD_TOKEN).trim();

  const recipient = `+91${cleanPhone}`;
  const payload = {
    to: recipient,
    message
  };

  let localErrorLog = null;

  try {
    const localRes = await fetchWithTimeoutSms(
      localEndpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: localToken
        },
        body: JSON.stringify(payload)
      },
      2500
    );

    const localText = await localRes.text().catch(() => '');

    if (localRes.ok) {
      return {
        success: true,
        status: localRes.status,
        to: recipient,
        gateway: 'traccar_local',
        endpointUsed: localEndpoint,
        data: localText || 'Delivered via Traccar Local Service'
      };
    }

    localErrorLog = `Local Service HTTP ${localRes.status}: ${localText}`;
  } catch (localErr) {
    localErrorLog =
      localErr?.name === 'AbortError'
        ? `Local Service timeout (2.5s) reaching ${localEndpoint}`
        : `Local Service unreachable (${localEndpoint}): ${localErr?.message || localErr}`;
  }

  try {
    const cloudRes = await fetchWithTimeoutSms(
      TRACCAR_CLOUD_ENDPOINT,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: cloudToken
        },
        body: JSON.stringify(payload)
      },
      5000
    );

    const responseText = await cloudRes.text().catch(() => '');
    let responseData = responseText;
    try {
      responseData = responseText ? JSON.parse(responseText) : {};
    } catch {}

    if (responseData && typeof responseData === 'object') {
      const failureCount = Number(responseData.failureCount ?? 0);
      const successCount = Number(responseData.successCount ?? -1);
      const firstResp = Array.isArray(responseData.responses) ? responseData.responses[0] : null;
      const fcmError = firstResp?.error;

      if (failureCount > 0 || successCount === 0 || (firstResp && firstResp.success === false)) {
        const errCode = fcmError?.code || 'FCM_DISPATCH_FAILED';
        const errMsg = fcmError?.message || 'Traccar Cloud FCM delivery failed';

        return {
          success: false,
          status: cloudRes.status,
          to: recipient,
          gateway: 'traccar_local_and_cloud_failed',
          localError: localErrorLog,
          errorCode: errCode,
          error: `Local (${localEndpoint}) unreachable from cloud server & Cloud Fallback returned ${errCode} (${errMsg}). Client will attempt direct Local Service dispatch.`,
          rawResponse: {
            localAttempt: { endpoint: localEndpoint, error: localErrorLog },
            cloudAttempt: responseData
          }
        };
      }
    }

    if (cloudRes.ok) {
      return {
        success: true,
        status: cloudRes.status,
        to: recipient,
        gateway: 'traccar_cloud_fallback',
        endpointUsed: TRACCAR_CLOUD_ENDPOINT,
        data: responseData
      };
    }

    return {
      success: false,
      status: cloudRes.status,
      to: recipient,
      gateway: 'traccar_cloud_fallback',
      localError: localErrorLog,
      errorCode: `HTTP_${cloudRes.status}`,
      error: `Local (${localErrorLog}) & Cloud HTTP ${cloudRes.status}`,
      rawResponse: {
        localAttempt: { endpoint: localEndpoint, error: localErrorLog },
        cloudAttempt: responseData
      }
    };
  } catch (cloudErr) {
    return {
      success: false,
      to: recipient,
      gateway: 'traccar_local_and_cloud_failed',
      localError: localErrorLog,
      errorCode: 'NETWORK_ERROR',
      error: `Local (${localErrorLog}) & Cloud (${cloudErr?.message || 'Network error'})`
    };
  }
}

// ============================================================================
// META WHATSAPP BUSINESS CLOUD API v22.0 DISPATCHER (+ INTERAKT FALLBACK)
// Official Endpoint: https://graph.facebook.com/{version}/{PHONE_NUMBER_ID}/messages
// All credentials strictly loaded from server-side process.env (never hardcoded)
// ============================================================================
export const META_GRAPH_API_VERSION = (process.env.WHATSAPP_GRAPH_VERSION || 'v22.0').trim();
export const INTERAKT_API_URL =
  process.env.INTERAKT_API_URL || 'https://api.interakt.ai/v1/public/message/';
export const DEFAULT_PHONE_NUMBER_ID = (
  process.env.WHATSAPP_PHONE_NUMBER_ID ||
  process.env.META_WHATSAPP_PHONE_NUMBER_ID ||
  ''
).trim();
export const DEFAULT_WABA_ID = (
  process.env.WHATSAPP_WABA_ID ||
  process.env.META_WHATSAPP_WABA_ID ||
  ''
).trim();

function isValidMetaPhoneNumberId(val) {
  const digits = String(val || '').trim();
  // Meta Phone Number IDs are numeric IDs (typically 14-16 digits), distinct from 10-digit Indian phone numbers
  return /^\d{11,22}$/.test(digits) && digits !== '9570571516';
}

export function getMetaWhatsAppConfig(customPhoneId, customAccessToken) {
  const envToken = (
    process.env.WHATSAPP_ACCESS_TOKEN ||
    process.env.META_WHATSAPP_ACCESS_TOKEN ||
    ''
  ).trim();
  const envPhoneId = (
    process.env.WHATSAPP_PHONE_NUMBER_ID ||
    process.env.META_WHATSAPP_PHONE_NUMBER_ID ||
    ''
  ).trim();

  const resolvedPhoneId = isValidMetaPhoneNumberId(envPhoneId)
    ? envPhoneId
    : isValidMetaPhoneNumberId(customPhoneId)
    ? String(customPhoneId).trim()
    : '';

  const trimmedCustomToken =
    customAccessToken && typeof customAccessToken === 'string' && !customAccessToken.trim().startsWith('Basic ')
      ? customAccessToken.trim()
      : '';
  const resolvedToken = envToken || trimmedCustomToken;

  const safeVersion = /^v\d+\.\d+$/.test(META_GRAPH_API_VERSION) ? META_GRAPH_API_VERSION : 'v22.0';
  const apiUrl = resolvedPhoneId
    ? `https://graph.facebook.com/${safeVersion}/${resolvedPhoneId}/messages`
    : '';

  return {
    token: resolvedToken,
    phoneNumberId: resolvedPhoneId,
    wabaId: DEFAULT_WABA_ID,
    apiUrl,
    isConfigured: Boolean(resolvedToken && resolvedPhoneId)
  };
}

export function getInteraktAuthHeader(customToken) {
  if (customToken && typeof customToken === 'string' && customToken.trim().startsWith('Basic ')) {
    return customToken.trim();
  }
  const envHeader = (process.env.INTERAKT_AUTH_HEADER || '').trim();
  if (envHeader && !envHeader.includes('your_interakt')) {
    return envHeader.startsWith('Basic ') ? envHeader : `Basic ${envHeader}`;
  }
  const envKey = (process.env.INTERAKT_API_KEY || '').trim();
  if (envKey && !envKey.includes('your_interakt')) {
    return envKey.startsWith('Basic ') ? envKey : `Basic ${envKey}`;
  }
  return '';
}

const pendingWhatsAppQueue = new Map();

export function formatWhatsAppPhone(phone) {
  const digits = String(phone || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  const last10 = digits.length >= 10 ? digits.slice(-10) : digits;
  if (last10.length === 10) {
    return '91' + last10;
  }
  return digits;
}

export function sanitizeTemplateParam(val) {
  const str = String(val ?? '')
    .replace(/[\r\n\t]+/g, ' | ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return str.slice(0, 900) || '-';
}

/**
 * Sends a Meta WhatsApp Business Cloud API Template message
 * Endpoint: https://graph.facebook.com/{version}/{PHONE_NUMBER_ID}/messages
 */
async function sendMetaCloudTemplatePayload(
  metaConfig,
  formattedTo,
  templateName,
  languageCode = 'en',
  bodyParams = [],
  buttonValues = undefined
) {
  if (!metaConfig?.isConfigured) {
    return {
      success: false,
      templateName,
      error: 'Missing WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID in server environment'
    };
  }

  const components = [];
  if (Array.isArray(bodyParams) && bodyParams.length > 0) {
    components.push({
      type: 'body',
      parameters: bodyParams.map((p) => ({
        type: 'text',
        text: sanitizeTemplateParam(p)
      }))
    });
  }

  // Support Authentication OTP Copy-Code / Dynamic URL button parameter
  if (buttonValues && typeof buttonValues === 'object') {
    for (const [btnIdx, vals] of Object.entries(buttonValues)) {
      if (Array.isArray(vals) && vals.length > 0) {
        components.push({
          type: 'button',
          sub_type: 'url',
          index: String(btnIdx),
          parameters: vals.map((v) => ({
            type: 'text',
            text: sanitizeTemplateParam(v)
          }))
        });
      }
    }
  }

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: formattedTo,
    type: 'template',
    template: {
      name: templateName,
      language: { code: languageCode || 'en' },
      ...(components.length > 0 ? { components } : {})
    }
  };

  try {
    const response = await fetch(metaConfig.apiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${metaConfig.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload)
    });
    const data = await response.json().catch(() => null);
    if (response.ok && Array.isArray(data?.messages) && data.messages[0]?.id) {
      return {
        success: true,
        gateway: 'meta_whatsapp_cloud',
        status: response.status,
        templateName,
        messageId: data.messages[0].id,
        data
      };
    }
    return {
      success: false,
      gateway: 'meta_whatsapp_cloud',
      status: response.status,
      templateName,
      errorCode: data?.error?.code || response.status,
      error: data?.error?.message || `Meta Cloud API HTTP ${response.status}`,
      data
    };
  } catch (err) {
    return {
      success: false,
      gateway: 'meta_whatsapp_cloud',
      templateName,
      error: err?.message || 'Meta Cloud API template network error'
    };
  }
}

/**
 * Sends a Meta WhatsApp Business Cloud API Rich Formatted Text message
 * Endpoint: https://graph.facebook.com/{version}/{PHONE_NUMBER_ID}/messages
 */
async function sendMetaCloudTextPayload(metaConfig, formattedTo, messageText) {
  if (!metaConfig?.isConfigured) {
    return {
      success: false,
      to: formattedTo,
      error: 'Missing WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID in server environment'
    };
  }

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: formattedTo,
    type: 'text',
    text: {
      preview_url: false,
      body: String(messageText || '').slice(0, 4096)
    }
  };

  try {
    const response = await fetch(metaConfig.apiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${metaConfig.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload)
    });
    const data = await response.json().catch(() => null);
    if (response.ok && Array.isArray(data?.messages) && data.messages[0]?.id) {
      return {
        success: true,
        gateway: 'meta_whatsapp_cloud',
        status: response.status,
        to: formattedTo,
        messageId: data.messages[0].id,
        data
      };
    }
    return {
      success: false,
      gateway: 'meta_whatsapp_cloud',
      status: response.status,
      to: formattedTo,
      errorCode: data?.error?.code || response.status,
      error: data?.error?.message || `Meta Cloud API HTTP ${response.status}`,
      data
    };
  } catch (err) {
    return {
      success: false,
      gateway: 'meta_whatsapp_cloud',
      to: formattedTo,
      error: err?.message || 'Meta Cloud API text network error'
    };
  }
}

/**
 * Fallback Interakt Template sender (used only if Meta WhatsApp Cloud API is not yet configured)
 */
export async function sendSingleTemplatePayload(
  apiUrl,
  authHeader,
  formattedTo,
  templateName,
  languageCode = 'en',
  bodyParams = [],
  buttonValues = undefined,
  callbackData = 'safar_india_cabs'
) {
  const clean10 = sanitize10Digit(formattedTo);
  if (!clean10 || clean10.length !== 10) {
    return { success: false, templateName, error: 'Invalid 10-digit Indian phone number' };
  }

  const activeAuth = getInteraktAuthHeader(authHeader);
  if (!activeAuth) {
    return {
      success: false,
      templateName,
      error: 'Missing INTERAKT_API_KEY / INTERAKT_AUTH_HEADER in backend environment'
    };
  }

  const cleanBodyValues = Array.isArray(bodyParams)
    ? bodyParams.map((p) => sanitizeTemplateParam(p))
    : [];

  const payload = {
    countryCode: '+91',
    phoneNumber: clean10,
    callbackData: String(callbackData || templateName || 'safar_india_cabs').slice(0, 500),
    type: 'Template',
    template: {
      name: templateName,
      languageCode: languageCode || 'en',
      bodyValues: cleanBodyValues,
      ...(buttonValues ? { buttonValues } : {})
    }
  };

  try {
    const response = await fetch(INTERAKT_API_URL, {
      method: 'POST',
      headers: {
        Authorization: activeAuth,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload)
    });
    const data = await response.json().catch(() => null);
    if ((response.status === 200 || response.status === 201 || response.status === 202) && data?.result !== false) {
      return {
        success: true,
        gateway: 'interakt',
        status: response.status,
        templateName,
        messageId: data?.id || data?.messageId || null,
        data
      };
    }
    return {
      success: false,
      gateway: 'interakt',
      status: response.status,
      templateName,
      error: data?.message || `Interakt HTTP ${response.status}`,
      data
    };
  } catch (err) {
    return {
      success: false,
      gateway: 'interakt',
      templateName,
      error: err?.message || 'Interakt template network error'
    };
  }
}

function buildTemplateCandidates(templateConfig) {
  const candidates = [];
  const seen = new Set();
  const pushCandidate = (name, language, params, buttonValues) => {
    if (!name) return;
    const key = `${name}::${language}::${buttonValues ? 'btn' : 'nobtn'}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ name, language, params: Array.isArray(params) ? params : [], buttonValues });
  };

  if (templateConfig && templateConfig.name) {
    const baseLang = templateConfig.language || 'en';
    const altLang = baseLang === 'en' ? 'en_US' : 'en';
    pushCandidate(templateConfig.name, baseLang, templateConfig.params, templateConfig.buttonValues);
    if (templateConfig.buttonValues) {
      // Also try without button component in case template is a standard Utility template
      pushCandidate(templateConfig.name, baseLang, templateConfig.params, undefined);
    }
    pushCandidate(templateConfig.name, altLang, templateConfig.params, templateConfig.buttonValues);
    if (templateConfig.buttonValues) {
      pushCandidate(templateConfig.name, altLang, templateConfig.params, undefined);
    }
  }

  if (templateConfig && Array.isArray(templateConfig.backups)) {
    for (const b of templateConfig.backups) {
      if (b && b.name) {
        const bLang = b.language || 'en';
        const altLang = bLang === 'en' ? 'en_US' : 'en';
        pushCandidate(b.name, bLang, b.params, b.buttonValues);
        pushCandidate(b.name, altLang, b.params, b.buttonValues);
      }
    }
  }
  return candidates;
}

export async function dispatchWhatsAppTemplateWithFallback(
  metaConfigOrUrl,
  activeToken,
  formattedTo,
  messageText,
  templateConfig
) {
  const candidates = buildTemplateCandidates(templateConfig);
  const callbackRef = templateConfig?.referenceId || 'safar_india_cabs';

  // Primary: Meta WhatsApp Business Cloud API
  if (metaConfigOrUrl && typeof metaConfigOrUrl === 'object' && metaConfigOrUrl.isConfigured) {
    let lastErr = null;
    for (const cand of candidates) {
      const res = await sendMetaCloudTemplatePayload(
        metaConfigOrUrl,
        formattedTo,
        cand.name,
        cand.language,
        cand.params,
        cand.buttonValues
      );
      if (res.success) {
        return res;
      }
      lastErr = res;
      // Stop early on invalid/expired access token or permission error (190 / 10)
      if (res.errorCode === 190 || res.errorCode === 10) {
        return res;
      }
    }
    return lastErr || { success: false, gateway: 'meta_whatsapp_cloud', reason: 'No Meta template matched' };
  }

  // Fallback: Interakt API
  for (const cand of candidates) {
    const res = await sendSingleTemplatePayload(
      INTERAKT_API_URL,
      activeToken,
      formattedTo,
      cand.name,
      cand.language,
      cand.params,
      cand.buttonValues,
      callbackRef
    );
    if (res.success) {
      return res;
    }
  }

  return { success: false, reason: 'No WhatsApp template matched' };
}

const recentWhatsAppDispatches = new Map();

/**
 * Sends a direct Text message (Meta WhatsApp Cloud API primary, Interakt fallback)
 */
async function sendRawTextPayload(metaConfigOrUrl, authHeader, formattedTo, messageText, callbackData = 'safar_text_msg') {
  if (metaConfigOrUrl && typeof metaConfigOrUrl === 'object' && metaConfigOrUrl.isConfigured) {
    return sendMetaCloudTextPayload(metaConfigOrUrl, formattedTo, messageText);
  }

  const clean10 = sanitize10Digit(formattedTo);
  if (!clean10 || clean10.length !== 10) {
    return { success: false, to: formattedTo, error: 'Invalid 10-digit Indian phone number' };
  }

  const activeAuth = getInteraktAuthHeader(authHeader);
  if (!activeAuth) {
    return {
      success: false,
      to: formattedTo,
      error: 'Missing WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID in backend environment'
    };
  }

  const payload = {
    countryCode: '+91',
    phoneNumber: clean10,
    callbackData: String(callbackData || 'safar_text_msg').slice(0, 500),
    type: 'Text',
    data: {
      message: messageText
    }
  };

  try {
    const response = await fetch(INTERAKT_API_URL, {
      method: 'POST',
      headers: {
        Authorization: activeAuth,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload)
    });

    const data = await response.json().catch(() => null);
    if ((response.status === 200 || response.status === 201 || response.status === 202) && data?.result !== false) {
      return {
        success: true,
        gateway: 'interakt',
        status: response.status,
        to: formattedTo,
        messageId: data?.id || data?.messageId || null,
        data
      };
    }
    return {
      success: false,
      gateway: 'interakt',
      status: response.status,
      to: formattedTo,
      error: data?.message || `HTTP Error Code: ${response.status}`,
      data
    };
  } catch (err) {
    return {
      success: false,
      gateway: 'interakt',
      to: formattedTo,
      error: err?.message || 'Interakt Network or Exception Error'
    };
  }
}

export async function sendWhatsAppCloudMessage(
  recipientPhone,
  messageText,
  customPhoneId,
  customAccessToken,
  templateConfig = null,
  options = {}
) {
  const formattedTo = formatWhatsAppPhone(recipientPhone);
  if (!formattedTo || formattedTo.length < 12) {
    return { success: false, error: 'Invalid recipient phone number' };
  }

  const now = Date.now();
  const refId = templateConfig?.referenceId ? String(templateConfig.referenceId).trim() : '';
  const tplName = templateConfig?.name ? String(templateConfig.name).trim() : 'text';
  const dedupeKey = refId
    ? `${formattedTo}:${tplName}:${refId}`
    : `${formattedTo}:${String(messageText || '').trim().slice(0, 120)}`;
  const previousDispatch = recentWhatsAppDispatches.get(dedupeKey);
  if (!options?.force && previousDispatch && now - previousDispatch.sentAt < 90000) {
    return {
      ...previousDispatch.result,
      deduplicated: true
    };
  }

  const metaConfig = getMetaWhatsAppConfig(customPhoneId, customAccessToken);
  const interaktAuth = getInteraktAuthHeader(customAccessToken);
  const useMeta = metaConfig.isConfigured;
  const activeGateway = useMeta ? 'meta_whatsapp_cloud' : interaktAuth ? 'interakt' : 'unconfigured';

  if (!useMeta && !interaktAuth) {
    return {
      success: false,
      gateway: 'unconfigured',
      to: formattedTo,
      error: metaConfig.token && !metaConfig.phoneNumberId
        ? 'WHATSAPP_ACCESS_TOKEN is set, but WHATSAPP_PHONE_NUMBER_ID is missing in environment variables'
        : 'WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID are not configured in backend environment variables'
    };
  }

  recentWhatsAppDispatches.set(dedupeKey, {
    sentAt: now,
    result: {
      success: true,
      status: 200,
      to: formattedTo,
      phoneNumberId: metaConfig.phoneNumberId || null,
      gateway: activeGateway,
      deduplicated: true
    }
  });

  let templateResult = { success: false, status: null, templateName: null, messageId: null, data: null, error: null };
  let textResult = { success: false, status: null, messageId: null, data: null, error: null };

  // 1. Dispatch via Official Template API first (works 24/7 even outside customer 24h session window)
  if (templateConfig && templateConfig.name) {
    templateResult = await dispatchWhatsAppTemplateWithFallback(
      useMeta ? metaConfig : INTERAKT_API_URL,
      interaktAuth,
      formattedTo,
      messageText,
      templateConfig
    );
  }

  // 2. Dispatch Rich Formatted Text message (if template wasn't matched OR inside active 24h window)
  if (!templateResult.success && messageText) {
    textResult = await sendRawTextPayload(
      useMeta ? metaConfig : INTERAKT_API_URL,
      interaktAuth,
      formattedTo,
      messageText,
      refId || tplName
    );
  }

  const overallSuccess = Boolean(templateResult.success || textResult.success);

  const finalResult = {
    success: overallSuccess,
    gateway: activeGateway,
    whatsappNumber: ADMIN_WHATSAPP_NUMBER,
    status: textResult.status || templateResult.status || (overallSuccess ? 200 : 502),
    to: formattedTo,
    phoneNumberId: metaConfig.phoneNumberId || null,
    templateDispatched: Boolean(templateResult.success),
    templateName: templateResult.templateName || null,
    textDispatched: Boolean(textResult.success),
    messageId: textResult.messageId || templateResult.messageId || null,
    error: overallSuccess ? undefined : textResult.error || templateResult.error
  };

  if (overallSuccess) {
    recentWhatsAppDispatches.set(dedupeKey, {
      sentAt: now,
      result: finalResult
    });
    pendingWhatsAppQueue.delete(formattedTo);
  } else {
    recentWhatsAppDispatches.delete(dedupeKey);
    pendingWhatsAppQueue.set(formattedTo, {
      to: formattedTo,
      messageText,
      templateConfig,
      updatedAt: now,
      lastFlushedAt: now
    });
  }

  return finalResult;
}

const FAST2SMS_ENDPOINT = 'https://www.fast2sms.com/dev/bulkV2';
const EPHEMERAL_OTP_SECRET = crypto.randomBytes(32).toString('hex');
const OTP_SECRET = process.env.OTP_SECRET || EPHEMERAL_OTP_SECRET;

async function dispatchFast2Sms(phone, message, apiKey) {
  if (!apiKey || typeof apiKey !== 'string' || !apiKey.trim()) {
    return { success: false, reason: 'FAST2SMS_API_KEY not configured on server' };
  }
  const cleanPhone = sanitize10Digit(phone);
  if (cleanPhone.length !== 10) {
    return { success: false, reason: 'Invalid 10-digit number' };
  }

  // 1. Try POST with route 'q' (Direct wallet balance)
  try {
    const postRes = await fetch(FAST2SMS_ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        route: 'q',
        message,
        numbers: cleanPhone
      })
    });
    const data = await postRes.json().catch(() => null);
    if (data && (data.return === true || data.status_code === 200)) {
      return { success: true, method: 'POST', data };
    }
  } catch (err) {
    console.warn(`Fast2SMS POST to ${cleanPhone} notice:`, err?.message);
  }

  // 2. Fallback GET
  try {
    const getUrl = `${FAST2SMS_ENDPOINT}?authorization=${encodeURIComponent(apiKey)}&route=q&message=${encodeURIComponent(message)}&language=english&flash=0&numbers=${cleanPhone}`;
    const getRes = await fetch(getUrl, { method: 'GET' });
    const getData = await getRes.json().catch(() => null);
    return {
      success: getData?.return === true || getData?.status_code === 200,
      method: 'GET',
      data: getData
    };
  } catch (err) {
    return { success: false, error: err?.message };
  }
}

// ============================================================================
// 1. BOOKING CONFIRMATION NOTIFICATIONS (/api/send-booking-sms, /api/booking-notifications)
// ============================================================================
const RECENT_BOOKING_NOTIFICATIONS = new Map();

export async function dispatchBookingConfirmationNotifications(booking) {
  if (!booking || !booking.id || !booking.customerPhone) {
    return {
      success: false,
      error: 'Missing booking details or customer phone'
    };
  }

  const apiKey = (process.env.FAST2SMS_API_KEY || '').trim();
  const customerPhone = sanitize10Digit(booking.customerPhone);
  const adminPhone = ADMIN_PHONE_NUMBER;
  const cleanId = String(booking.id).replace(/^#/, '').trim();
  const dedupeKey = `${cleanId}:${customerPhone}`;
  const now = Date.now();

  const existing = RECENT_BOOKING_NOTIFICATIONS.get(dedupeKey);
  if (existing && now - existing.sentAt < 60000 && existing.result?.customer?.whatsappDispatched) {
    return {
      ...existing.result,
      deduplicated: true
    };
  }

  const rawCabClass =
    booking.cabClass || booking.cabName || 'Hatchback AC (WagonR, Celerio, Tiago or equivalent)';
  const cabClass = /^hatchback\s*ac$/i.test(String(rawCabClass).trim())
    ? 'Hatchback AC (WagonR, Celerio, Tiago or equivalent)'
    : String(rawCabClass).replace(/^([^(]+)\([^)]*\)\s*\(([^)]+)\)$/, '$1($2)').trim();
  const totalFare =
    booking.totalFare ?? (Number(booking.advancePaid || 0) + Number(booking.balanceDue || 0));
  const verifiedAdvance =
    booking.paidAmount ?? booking.verifiedAdvance ?? booking.advancePaid ?? 0;
  const balance = booking.balanceAmount ?? booking.balance ?? booking.balanceDue ?? 0;
  const rawTravelDateTime =
    booking.travelDateTime || `${booking.pickupDate} at ${booking.pickupTime}`;

  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const isoMatch = String(rawTravelDateTime)
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})(?:\s*(?:at|@|·)?\s*(.+))?$/i);
  const travelDateTime = isoMatch
    ? `${parseInt(isoMatch[3], 10)} ${months[parseInt(isoMatch[2], 10) - 1] || isoMatch[2]} ${isoMatch[1]}${isoMatch[4] ? ` @ ${isoMatch[4].trim()}` : ''}`
    : String(rawTravelDateTime).replace(/\s+at\s+/i, ' @ ').trim();

  const formatAmt = (v) => {
    const n = Number(String(v ?? 0).replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) ? Math.round(n).toLocaleString('en-IN') : '0';
  };

  const totalFareStr = formatAmt(totalFare);
  const advanceStr = formatAmt(verifiedAdvance);
  const balanceStr = formatAmt(balance);
  const customerName = (booking.customerName || 'Traveler').trim();
  const pickupCity = booking.pickupCity || booking.pickup || 'Pickup';
  const dropCity = booking.dropCity || booking.drop || 'Drop';

  const customerMessage = `🎉 SAFAR INDIA CABS — BOOKING CONFIRMED\n\nBooking ID: ${cleanId}\nRoute: ${pickupCity} to ${dropCity}\nDate/Time: ${travelDateTime}\nCab Class: ${cabClass}\n\nTotal Fare: ₹${totalFareStr}/-\nAdvance Paid: ₹${advanceStr}/-\nBalance Payable: ₹${balanceStr}/- (Toll & Parking Extra)\n\nDriver and vehicle details will be shared shortly before pickup.\nHelpline: +919570571516\nThank you for choosing Safar India Cabs!`;

  const adminMessage = `🚨 NEW BOOKING ALERT — SAFAR INDIA CABS 🚨\n\nBooking ID: ${cleanId}\nCustomer: ${customerName}\nPhone: +91${customerPhone}\n\nRoute: ${pickupCity} -> ${dropCity}\nDate/Time: ${travelDateTime}\nCab: ${cabClass}\n\nAdvance Paid: ₹${advanceStr}/-\nBalance Due: ₹${balanceStr}/- (Toll & Parking Extra)`;

  const waCustomerMessage = [
    `✅ *SAFAR INDIA CABS — RIDE CONFIRMED*`,
    `━━━━━━━━━━━━━━━━━━━━━━`,
    `Dear *${customerName}*,`,
    `Your cab booking has been successfully confirmed!`,
    ``,
    `📋 *TRIP DETAILS*`,
    `• *Booking ID:* #${cleanId}`,
    `• *Pickup:* ${pickupCity}`,
    ...(booking.pickupAddress ? [`• *Pickup Address:* ${booking.pickupAddress}`] : []),
    `• *Drop:* ${dropCity}`,
    `• *Date & Time:* ${travelDateTime}`,
    `• *Cab Category:* ${cabClass}`,
    ``,
    `💵 *FARE & PAYMENT SUMMARY*`,
    `• *Total Fare:* ₹${totalFareStr}/-`,
    `• *Advance Paid:* ₹${advanceStr}/-`,
    `• *Balance Payable:* ₹${balanceStr}/-`,
    `  _(Payable to driver · Toll & Parking Extra)_`,
    ``,
    `🚗 Driver & vehicle allotment details will be sent on WhatsApp before pickup.`,
    `━━━━━━━━━━━━━━━━━━━━━━`,
    `📞 *24×7 Support:* +91 9570571516`,
    `🌐 https://safarindiacabs.com`,
    `Wish you a safe & comfortable journey! 🚖`
  ].join('\n');

  const waAdminMessage = [
    `🚨 *NEW BOOKING ALERT — SAFAR INDIA CABS*`,
    `━━━━━━━━━━━━━━━━━━━━━━`,
    `📋 *BOOKING SUMMARY*`,
    `• *Booking ID:* #${cleanId}`,
    `• *Customer:* ${customerName}`,
    `• *Mobile:* +91 ${customerPhone}`,
    `• *Pickup:* ${pickupCity}`,
    ...(booking.pickupAddress ? [`• *Pickup Address:* ${booking.pickupAddress}`] : []),
    `• *Drop:* ${dropCity}`,
    `• *Date & Time:* ${travelDateTime}`,
    `• *Cab Category:* ${cabClass}`,
    ``,
    `💵 *PAYMENT STATUS*`,
    `• *Total Fare:* ₹${totalFareStr}/-`,
    `• *Advance Paid:* ₹${advanceStr}/-`,
    `• *Balance Due:* ₹${balanceStr}/- _(Toll & Parking Extra)_`,
    `━━━━━━━━━━━━━━━━━━━━━━`,
    `⚡ *Action Required:* Assign driver & vehicle from Owner Panel.`
  ].join('\n');

  const rawTripType = String(booking.tripType || 'oneway').toLowerCase();
  const tripTypeLabel =
    rawTripType === 'roundtrip'
      ? 'Round Trip'
      : rawTripType === 'local'
      ? 'Local Rental'
      : rawTripType === 'airport'
      ? 'Airport Transfer'
      : 'One-Way Outstation';

  const customerTemplateConfig = {
    name:
      process.env.WHATSAPP_BOOKING_TEMPLATE ||
      process.env.INTERAKT_BOOKING_TEMPLATE ||
      'booking_confirmed_customer',
    language: 'en',
    recipientName: customerName,
    referenceId: cleanId,
    params: [
      cleanId,
      tripTypeLabel,
      pickupCity,
      dropCity,
      travelDateTime,
      cabClass,
      `Rs. ${totalFareStr}`,
      `Rs. ${advanceStr}`,
      `Rs. ${balanceStr}`
    ],
    backups: [
      {
        name: 'booking_confirmation',
        language: 'en',
        params: [
          customerName,
          cleanId,
          pickupCity,
          dropCity,
          travelDateTime,
          cabClass,
          `${totalFareStr}/-`,
          `${advanceStr}/-`,
          `${balanceStr}/- (Toll & Parking Extra)`
        ]
      },
      {
        name: 'safar_ride_update',
        language: 'en_US',
        params: [
          customerName,
          cleanId,
          `RIDE CONFIRMED | Route: ${pickupCity} to ${dropCity} (${travelDateTime}) | Cab: ${cabClass} | Total: Rs.${totalFareStr}/- | Advance: Rs.${advanceStr}/- | Balance: Rs.${balanceStr}/- (Toll & Parking Extra)`
        ]
      }
    ]
  };

  const adminTemplateConfig = {
    name: process.env.WHATSAPP_ADMIN_BOOKING_TEMPLATE || 'new_booking_admin',
    language: 'en',
    recipientName: 'Fleet Admin',
    referenceId: `ADMIN-${cleanId}`,
    params: [
      cleanId,
      customerName,
      `+91 ${customerPhone}`,
      tripTypeLabel,
      `${pickupCity} to ${dropCity}`,
      travelDateTime,
      cabClass,
      `Rs. ${totalFareStr}`,
      `Rs. ${advanceStr}`
    ],
    backups: [
      {
        name: 'new_booking_alert',
        language: 'en',
        params: [
          cleanId,
          customerName,
          `+91 ${customerPhone}`,
          pickupCity,
          dropCity,
          travelDateTime,
          cabClass,
          totalFareStr,
          advanceStr,
          `${balanceStr} (Toll & Parking Extra)`
        ]
      },
      {
        name: 'safar_ride_update',
        language: 'en_US',
        params: [
          'Fleet Admin',
          cleanId,
          `NEW BOOKING ALERT | Customer: ${customerName} (+91 ${customerPhone}) | Route: ${pickupCity} to ${dropCity} (${travelDateTime}) | Cab: ${cabClass} | Total: Rs.${totalFareStr}/- | Advance: Rs.${advanceStr}/- | Balance: Rs.${balanceStr}/-`
        ]
      }
    ]
  };

  RECENT_BOOKING_NOTIFICATIONS.set(dedupeKey, {
    sentAt: now,
    result: {
      success: true,
      deduplicated: true,
      bookingId: booking.id,
      customer: { phone: customerPhone, dispatched: true, whatsappDispatched: true },
      admin: { phone: adminPhone, dispatched: true, whatsappDispatched: true }
    }
  });

  const [
    custFast2Sms,
    custTraccar,
    admFast2Sms,
    admTraccar,
    waCustomerRes,
    waAdminRes
  ] = await Promise.allSettled([
    dispatchFast2Sms(customerPhone, customerMessage, apiKey),
    dispatchTraccarSms(customerPhone, customerMessage),
    dispatchFast2Sms(adminPhone, adminMessage, apiKey),
    dispatchTraccarSms(adminPhone, adminMessage),
    sendWhatsAppCloudMessage(
      customerPhone,
      waCustomerMessage,
      null,
      null,
      customerTemplateConfig
    ),
    sendWhatsAppCloudMessage(
      adminPhone,
      waAdminMessage,
      null,
      null,
      adminTemplateConfig
    )
  ]);

  const customerSmsOk =
    (custFast2Sms.status === 'fulfilled' && Boolean(custFast2Sms.value?.success)) ||
    (custTraccar.status === 'fulfilled' && Boolean(custTraccar.value?.success));
  const adminSmsOk =
    (admFast2Sms.status === 'fulfilled' && Boolean(admFast2Sms.value?.success)) ||
    (admTraccar.status === 'fulfilled' && Boolean(admTraccar.value?.success));
  const waCustOk =
    waCustomerRes.status === 'fulfilled' && Boolean(waCustomerRes.value?.success);
  const waAdmOk = waAdminRes.status === 'fulfilled' && Boolean(waAdminRes.value?.success);

  const responsePayload = {
    success: true,
    message:
      'Multi-channel Meta WhatsApp (Template + Text), Traccar SMS & Fast2SMS notifications processed',
    bookingId: booking.id,
    customer: {
      phone: customerPhone,
      dispatched: customerSmsOk || waCustOk,
      smsDispatched: customerSmsOk,
      whatsappDispatched: waCustOk,
      templateName: waCustomerRes.status === 'fulfilled' ? waCustomerRes.value?.templateName : null
    },
    admin: {
      phone: adminPhone,
      dispatched: adminSmsOk || waAdmOk,
      smsDispatched: adminSmsOk,
      whatsappDispatched: waAdmOk,
      templateName: waAdminRes.status === 'fulfilled' ? waAdminRes.value?.templateName : null
    }
  };

  if (waCustOk || customerSmsOk) {
    RECENT_BOOKING_NOTIFICATIONS.set(dedupeKey, {
      sentAt: now,
      result: responsePayload
    });
  } else {
    RECENT_BOOKING_NOTIFICATIONS.delete(dedupeKey);
  }

  return responsePayload;
}

// ============================================================================
// 2. DRIVER ASSIGNMENT NOTIFICATIONS (/api/assign-driver, /api/send-driver-sms)
// ============================================================================
async function handleAssignDriverNotification(req, res, body) {
  try {
    const {
      customerPhone,
      customerName = 'Passenger',
      bookingId,
      pickup,
      drop,
      travelDate,
      travelDateTime,
      cabClass,
      cabName,
      balanceAmount,
      balanceDue,
      driverName,
      driverPhone,
      vehicleModel,
      vehicleNo,
      registrationNumber
    } = body || {};

    const cleanCustomerPhone = sanitize10Digit(customerPhone);
    if (!cleanCustomerPhone || cleanCustomerPhone.length !== 10) {
      return res.status(400).json({ error: 'Valid 10-digit customer phone required' });
    }

    const cleanDriverPhone = sanitize10Digit(driverPhone);
    const rawVehicleCategory =
      cabClass || cabName || vehicleModel || 'Hatchback AC (WagonR, Celerio, Tiago or equivalent)';
    const vehicleCategoryFull = /^hatchback\s*ac$/i.test(String(rawVehicleCategory).trim())
      ? 'Hatchback AC (WagonR, Celerio, Tiago or equivalent)'
      : String(rawVehicleCategory).replace(/^([^(]+)\([^)]*\)\s*\(([^)]+)\)$/, '$1($2)').trim();
    const shortVehicle =
      String(vehicleModel || cabClass || cabName || 'Hatchback AC')
        .replace(/\s*\([^)]*\)\s*/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim() || 'Hatchback AC';
    const regNo = String(registrationNumber || vehicleNo || 'Assigned').trim().toUpperCase();
    const rawDate = travelDateTime || travelDate || 'Scheduled Time';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const isoMatch = String(rawDate)
      .trim()
      .match(/^(\d{4})-(\d{2})-(\d{2})(?:\s*(?:at|@|·)?\s*(.+))?$/i);
    const dateFormatted = isoMatch
      ? `${parseInt(isoMatch[3], 10)} ${months[parseInt(isoMatch[2], 10) - 1] || isoMatch[2]} ${isoMatch[1]}${isoMatch[4] ? ` @ ${isoMatch[4].trim()}` : ''}`
      : String(rawDate).replace(/\s+at\s+/i, ' @ ').trim();

    const balance = balanceAmount ?? balanceDue ?? 0;
    const balanceNum = Number(String(balance).replace(/[^0-9.-]/g, ''));
    const balanceFormatted = Number.isFinite(balanceNum)
      ? Math.round(balanceNum).toLocaleString('en-IN')
      : '0';
    const cleanId = String(bookingId || 'SIC').replace(/^#/, '').trim();
    const cleanDriverName = String(driverName || 'Driver Partner').trim().replace(/\s+ji$/i, '');

    const apiKey = (process.env.FAST2SMS_API_KEY || '').trim();

    const driverMessage = `🚖 SAFAR INDIA CABS — NEW PICKUP DUTY\n\nBooking ID: ${cleanId}\nCustomer: ${customerName}\nPhone: +91${cleanCustomerPhone}\n\nPickup: ${pickup}\nDrop: ${drop}\nDate/Time: ${dateFormatted}\nCab: ${shortVehicle} (${regNo})\n\nCollect Balance at Drop: ₹${balanceFormatted}/-\nPlease contact customer promptly.`;

    const customerMessage = `🚗 SAFAR INDIA CABS — DRIVER ASSIGNED\n\nBooking ID: ${cleanId}\nRoute: ${pickup} to ${drop}\nDate/Time: ${dateFormatted}\n\nDriver Name: ${driverName}\nDriver Phone: ${cleanDriverPhone ? `+91${cleanDriverPhone}` : driverPhone}\nVehicle: ${shortVehicle} (${regNo})\n\nDriver will contact you prior to pickup.\nHelpline: +919570571516`;

    const pickupAddressLine = body?.pickupAddress ? String(body.pickupAddress).trim() : '';

    const waCustomerMessage = [
      `👨‍✈️ *SAFAR INDIA CABS — DRIVER & VEHICLE ALLOTTED*`,
      `━━━━━━━━━━━━━━━━━━━━━━`,
      `Dear *${String(customerName || 'Traveler').trim()}*,`,
      `Your chauffeur and vehicle have been assigned for your upcoming trip:`,
      ``,
      `📋 *TRIP SUMMARY*`,
      `• *Booking ID:* #${cleanId}`,
      `• *Route:* ${pickup} → ${drop}`,
      `• *Pickup Date & Time:* ${dateFormatted}`,
      ``,
      `🚘 *DRIVER & VEHICLE DETAILS*`,
      `• *Driver Name:* ${String(driverName || 'Assigned Driver').trim()}`,
      `• *Driver Mobile:* +91 ${cleanDriverPhone || driverPhone}`,
      `• *Vehicle:* ${vehicleCategoryFull}`,
      `• *Vehicle Number:* *${regNo}*`,
      ``,
      `💵 *Balance Payable:* ₹${balanceFormatted}/- _(Toll & Parking Extra)_`,
      `━━━━━━━━━━━━━━━━━━━━━━`,
      `📞 *24×7 Helpline:* +91 9570571516`,
      `Have a safe & comfortable journey! 🚖`
    ].join('\n');

    const waDriverMessage = [
      `🚖 *SAFAR INDIA CABS — NEW PICKUP ASSIGNMENT*`,
      `━━━━━━━━━━━━━━━━━━━━━━`,
      `Namaste *${cleanDriverName} ji*,`,
      `Aapko nayi pickup duty allot ki gayi hai:`,
      ``,
      `📋 *DUTY DETAILS*`,
      `• *Booking ID:* #${cleanId}`,
      `• *Customer Name:* ${String(customerName || 'Customer').trim()}`,
      `• *Customer Phone:* +91 ${cleanCustomerPhone}`,
      `• *Pickup Location:* ${pickup}`,
      ...(pickupAddressLine ? [`• *Pickup Address:* ${pickupAddressLine}`] : []),
      `• *Drop Location:* ${drop}`,
      `• *Date & Time:* ${dateFormatted}`,
      `• *Assigned Vehicle:* ${shortVehicle} (*${regNo}*)`,
      ``,
      `💵 *PAYMENT COLLECTION*`,
      `• *Collect Balance:* *₹${balanceFormatted}/-*`,
      `  _(Toll & Parking Extra as per actuals)_`,
      ``,
      `📌 *Driver Instructions:*`,
      `• Customer ko turant call karke pickup confirm karein.`,
      `• Time se 15 min pehle clean AC cab ke sath pahunchein.`,
      `━━━━━━━━━━━━━━━━━━━━━━`,
      `📞 *Dispatch Desk:* +91 9570571516`,
      `🌐 https://safarindiacabs.com`
    ].join('\n');

    const customerTemplateConfig = {
      name:
        process.env.WHATSAPP_DRIVER_CUSTOMER_TEMPLATE ||
        process.env.INTERAKT_DRIVER_CUSTOMER_TEMPLATE ||
        'driver_assigned_customer',
      language: 'en',
      recipientName: customerName,
      referenceId: `DRV-CUST-${cleanId}`,
      params: [
        customerName,
        cleanId,
        driverName || 'Assigned Driver',
        `+91 ${cleanDriverPhone || driverPhone}`,
        shortVehicle,
        regNo,
        dateFormatted
      ],
      backups: [
        {
          name: 'driver_allotment_customer',
          language: 'en',
          params: [
            customerName,
            cleanId,
            driverName || 'Assigned Driver',
            `+91 ${cleanDriverPhone || driverPhone}`,
            vehicleCategoryFull,
            regNo,
            pickup,
            drop,
            dateFormatted,
            `₹${balanceFormatted}/-`
          ]
        },
        {
          name: 'safar_ride_update',
          language: 'en_US',
          params: [
            customerName,
            cleanId,
            `DRIVER & VEHICLE ALLOTTED | Driver: ${driverName} (+91 ${cleanDriverPhone || driverPhone}) | Vehicle: ${vehicleCategoryFull} (${regNo}) | Route: ${pickup} to ${drop} (${dateFormatted})`
          ]
        }
      ]
    };

    const driverTemplateConfig = {
      name:
        process.env.WHATSAPP_DRIVER_DUTY_TEMPLATE ||
        process.env.INTERAKT_DRIVER_DUTY_TEMPLATE ||
        'driver_pickup_alert',
      language: 'en',
      recipientName: driverName || 'Driver Partner',
      referenceId: `DRV-DUTY-${cleanId}`,
      params: [
        cleanId,
        customerName,
        `+91 ${cleanCustomerPhone}`,
        pickupAddressLine || pickup,
        drop,
        dateFormatted,
        regNo,
        `Rs. ${balanceFormatted}`
      ],
      backups: [
        {
          name: 'new_pickup_assignment',
          language: 'en',
          params: [
            driverName || 'Driver Partner',
            cleanId,
            customerName,
            `+91 ${cleanCustomerPhone}`,
            pickup,
            drop,
            dateFormatted,
            `${shortVehicle} (${regNo})`,
            `₹${balanceFormatted}/-`
          ]
        },
        {
          name: 'safar_ride_update',
          language: 'en_US',
          params: [
            driverName || 'Driver Partner',
            cleanId,
            `NEW PICKUP ASSIGNMENT | Customer: ${customerName} (+91 ${cleanCustomerPhone}) | Pickup: ${pickup} to ${drop} (${dateFormatted}) | Vehicle: ${shortVehicle} (${regNo}) | Collect Balance: ₹${balanceFormatted}/-`
          ]
        }
      ]
    };

    const dispatches = [
      dispatchFast2Sms(cleanCustomerPhone, customerMessage, apiKey),
      dispatchTraccarSms(cleanCustomerPhone, customerMessage),
      sendWhatsAppCloudMessage(
        cleanCustomerPhone,
        waCustomerMessage,
        null,
        null,
        customerTemplateConfig
      )
    ];

    if (cleanDriverPhone && cleanDriverPhone.length === 10) {
      dispatches.push(dispatchFast2Sms(cleanDriverPhone, driverMessage, apiKey));
      dispatches.push(dispatchTraccarSms(cleanDriverPhone, driverMessage));
      dispatches.push(
        sendWhatsAppCloudMessage(
          cleanDriverPhone,
          waDriverMessage,
          null,
          null,
          driverTemplateConfig
        )
      );
    }

    const results = await Promise.allSettled(dispatches);
    const custFast2Sms =
      results[0]?.status === 'fulfilled' ? results[0].value : { success: false };
    const custTraccar =
      results[1]?.status === 'fulfilled' ? results[1].value : { success: false };
    const waCustomerResult =
      results[2]?.status === 'fulfilled' ? results[2].value : { success: false };

    const drvFast2Sms =
      results[3]?.status === 'fulfilled' ? results[3].value : { success: false };
    const drvTraccar =
      results[4]?.status === 'fulfilled' ? results[4].value : { success: false };
    const waDriverResult =
      results[5]?.status === 'fulfilled' ? results[5].value : { success: false };

    const customerSmsOk = Boolean(custFast2Sms.success || custTraccar.success);
    const driverSmsOk = Boolean(drvFast2Sms.success || drvTraccar.success);

    return res.status(200).json({
      success:
        customerSmsOk ||
        waCustomerResult.success ||
        driverSmsOk ||
        waDriverResult.success,
      bookingId,
      customer: {
        phone: cleanCustomerPhone,
        dispatched: customerSmsOk || waCustomerResult.success,
        smsDispatched: customerSmsOk,
        whatsappDispatched: Boolean(waCustomerResult.success),
        whatsappTemplateDispatched: Boolean(waCustomerResult.templateDispatched),
        details: custTraccar.success ? custTraccar : custFast2Sms
      },
      driver: {
        phone: cleanDriverPhone,
        dispatched: driverSmsOk || waDriverResult.success,
        smsDispatched: driverSmsOk,
        whatsappDispatched: Boolean(waDriverResult.success),
        whatsappTemplateDispatched: Boolean(waDriverResult.templateDispatched),
        details: drvTraccar.success ? drvTraccar : drvFast2Sms
      }
    });
  } catch (err) {
    console.error('Error in handleAssignDriverNotification:', err);
    return res.status(500).json({
      success: false,
      error: err?.message || 'Internal server error while sending driver assignment notifications'
    });
  }
}

// ============================================================================
// 3. REVIEW EMAIL ALERTS (/api/send-review-email)
// ============================================================================
function buildReviewEmailHtml({
  customerName,
  city,
  route,
  car,
  rating,
  reviewMessage,
  submittedAt
}) {
  const safeRating = Math.min(5, Math.max(1, Number(rating) || 5));
  const safeName = escapeHtml(customerName);
  const safeCity = escapeHtml(city);
  const safeRoute = escapeHtml(route);
  const safeCar = escapeHtml(car || 'Sedan AC');
  const safeReview = escapeHtml(reviewMessage);
  const safeDate = escapeHtml(submittedAt);
  const safeTargetEmail = escapeHtml(TARGET_REVIEW_EMAIL);
  const starsVisual =
    '★'.repeat(safeRating) + '☆'.repeat(Math.max(0, 5 - safeRating));
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; background: #ffffff;">
      <div style="background: #0f172a; color: #ffffff; padding: 20px 24px; border-bottom: 4px solid #fbbf24;">
        <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; color: #fbbf24; font-weight: bold;">
          Safar India Cabs · Customer Feedback Alert
        </div>
        <h2 style="margin: 6px 0 0; font-size: 20px;">
          New ${safeRating}-Star Customer Review Submitted
        </h2>
      </div>
      <div style="padding: 24px; color: #1e293b; font-size: 14px; line-height: 1.6;">
        <div style="background: #fffbeb; border: 1px solid #fde68a; border-radius: 12px; padding: 14px 16px; margin-bottom: 18px;">
          <div style="font-size: 18px; color: #d97706; font-weight: bold; letter-spacing: 2px;">
            ${starsVisual} <span style="font-size: 14px; color: #92400e; letter-spacing: normal;">(${safeRating} / 5 Stars)</span>
          </div>
          <p style="margin: 8px 0 0; font-style: italic; color: #0f172a; font-size: 15px;">
            "${safeReview}"
          </p>
        </div>

        <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
          <tr>
            <td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; width: 140px;"><strong>Customer Name:</strong></td>
            <td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #0f172a; font-weight: bold;">${safeName}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b;"><strong>City:</strong></td>
            <td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #0f172a;">${safeCity}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b;"><strong>Trip Route:</strong></td>
            <td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #0f172a;">${safeRoute}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b;"><strong>Cab Category:</strong></td>
            <td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #b45309; font-weight: bold;">${safeCar}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; color: #64748b;"><strong>Submitted On:</strong></td>
            <td style="padding: 8px 0; color: #0f172a;">${safeDate}</td>
          </tr>
        </table>
      </div>
      <div style="background: #f8fafc; padding: 14px 24px; font-size: 12px; color: #64748b; border-top: 1px solid #e2e8f0;">
        Automated Review Alert sent to <strong>${safeTargetEmail}</strong> · Safar India Cabs (safarindiacabs.com)
      </div>
    </div>
  `;
}

async function handleSendReviewEmail(req, res, body) {
  try {
    const customerName = String(body.name || body.customerName || 'Verified Traveler').trim();
    const city = String(body.city || 'India').trim();
    const route = String(body.route || 'Outstation / Local Trip').trim();
    const car = String(body.car || 'Sedan AC (Dzire / Etios)').trim();
    const rating = Math.min(5, Math.max(1, Number(body.rating) || 5));
    const reviewMessage = String(body.review || body.reviewMessage || '').trim();
    const submittedAt =
      body.date ||
      new Date().toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short'
      });

    if (!reviewMessage) {
      return res.status(400).json({
        success: false,
        error: 'Review message is required.'
      });
    }

    const emailSubject = `★ New ${rating}-Star Review from ${customerName} (${city}) - Safar India Cabs`;
    const htmlContent = buildReviewEmailHtml({
      customerName,
      city,
      route,
      car,
      rating,
      reviewMessage,
      submittedAt
    });
    const plainTextContent = [
      `NEW CUSTOMER REVIEW - SAFAR INDIA CABS`,
      `Recipient: ${TARGET_REVIEW_EMAIL}`,
      `Customer Name: ${customerName}`,
      `City: ${city}`,
      `Route: ${route}`,
      `Cab: ${car}`,
      `Star Rating: ${rating} / 5 Stars`,
      `Review Message: "${reviewMessage}"`,
      `Submitted At: ${submittedAt}`
    ].join('\n');

    const deliveryAttempts = [];
    let deliveredProvider = null;
    let needsFormSubmitActivation = false;
    let activationMessage = '';

    // 1. RESEND API Integration (Server env var ONLY — never accept API keys from client body)
    const resendApiKey = (process.env.RESEND_API_KEY || '').trim();
    if (resendApiKey && resendApiKey !== 'your_resend_api_key_here') {
      try {
        const resendFrom =
          process.env.RESEND_FROM_EMAIL || 'Safar India Cabs Reviews <onboarding@resend.dev>';
        const resendRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            from: resendFrom,
            to: [TARGET_REVIEW_EMAIL],
            subject: emailSubject,
            html: htmlContent,
            text: plainTextContent
          })
        });
        const resendData = await resendRes.json().catch(() => null);
        if (resendRes.ok) {
          deliveredProvider = 'resend';
          deliveryAttempts.push({ provider: 'resend', success: true, id: resendData?.id });
        } else {
          deliveryAttempts.push({
            provider: 'resend',
            success: false,
            status: resendRes.status,
            error: resendData?.message || 'Resend API error'
          });
        }
      } catch (err) {
        deliveryAttempts.push({
          provider: 'resend',
          success: false,
          error: err?.message || 'Resend network error'
        });
      }
    }

    // 2. EMAILJS REST API Integration (Server env vars ONLY — never accept credentials from client body)
    const emailJsServiceId = (
      process.env.EMAILJS_SERVICE_ID ||
      process.env.VITE_EMAILJS_SERVICE_ID ||
      ''
    ).trim();
    const emailJsTemplateId = (
      process.env.EMAILJS_TEMPLATE_ID ||
      process.env.VITE_EMAILJS_TEMPLATE_ID ||
      ''
    ).trim();
    const emailJsPublicKey = (
      process.env.EMAILJS_PUBLIC_KEY ||
      process.env.VITE_EMAILJS_PUBLIC_KEY ||
      ''
    ).trim();
    const emailJsPrivateKey = (process.env.EMAILJS_PRIVATE_KEY || '').trim();

    if (
      !deliveredProvider &&
      emailJsServiceId &&
      emailJsTemplateId &&
      emailJsPublicKey &&
      emailJsServiceId !== 'your_emailjs_service_id'
    ) {
      try {
        const emailJsPayload = {
          service_id: emailJsServiceId,
          template_id: emailJsTemplateId,
          user_id: emailJsPublicKey,
          ...(emailJsPrivateKey ? { accessToken: emailJsPrivateKey } : {}),
          template_params: {
            to_email: TARGET_REVIEW_EMAIL,
            customer_name: customerName,
            from_name: customerName,
            city,
            route,
            car,
            star_rating: `${rating} / 5 Stars`,
            rating: String(rating),
            review_message: reviewMessage,
            message: reviewMessage,
            submitted_at: submittedAt,
            subject: emailSubject
          }
        };

        const ejsRes = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: req.headers?.origin || 'https://safarindiacabs.com',
            Referer: req.headers?.referer || 'https://safarindiacabs.com/'
          },
          body: JSON.stringify(emailJsPayload)
        });
        if (ejsRes.ok) {
          deliveredProvider = 'emailjs';
          deliveryAttempts.push({ provider: 'emailjs', success: true });
        } else {
          const ejsText = await ejsRes.text().catch(() => '');
          deliveryAttempts.push({
            provider: 'emailjs',
            success: false,
            status: ejsRes.status,
            error: ejsText
          });
        }
      } catch (err) {
        deliveryAttempts.push({
          provider: 'emailjs',
          success: false,
          error: err?.message || 'EmailJS network error'
        });
      }
    }

    // 3. FormSubmit AJAX Relay
    if (!deliveredProvider) {
      try {
        const originUrl = req.headers?.origin || 'https://safarindiacabs.com';
        const refererUrl = req.headers?.referer || 'https://safarindiacabs.com/';
        const relayRes = await fetch(`https://formsubmit.co/ajax/${TARGET_REVIEW_EMAIL}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Origin: originUrl,
            Referer: refererUrl,
            'User-Agent':
              req.headers?.['user-agent'] ||
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36'
          },
          body: JSON.stringify({
            _subject: emailSubject,
            _template: 'table',
            _captcha: 'false',
            Customer_Name: customerName,
            City: city,
            Route: route,
            Cab_Booked: car,
            Star_Rating: `${rating} / 5 Stars`,
            Review_Message: reviewMessage,
            Submitted_At: submittedAt
          })
        });
        const relayData = await relayRes.json().catch(() => null);
        const relaySuccess =
          relayRes.ok &&
          (relayData?.success === true || String(relayData?.success).toLowerCase() === 'true');
        const msgStr = String(relayData?.message || '');

        if (relaySuccess) {
          deliveredProvider = 'formsubmit_relay';
          deliveryAttempts.push({ provider: 'formsubmit_relay', success: true, data: relayData });
        } else {
          if (msgStr.toLowerCase().includes('activate') || msgStr.toLowerCase().includes('activation')) {
            needsFormSubmitActivation = true;
            activationMessage = msgStr;
          }
          deliveryAttempts.push({
            provider: 'formsubmit_relay',
            success: false,
            status: relayRes.status,
            message: msgStr,
            data: relayData
          });
        }
      } catch (err) {
        deliveryAttempts.push({
          provider: 'formsubmit_relay',
          success: false,
          error: err?.message || 'Relay network error'
        });
      }
    }

    // 4. Instant Admin WhatsApp Interakt API Notification to +91 9570571516
    let whatsappAlertSent = false;
    try {
      const waMessage = [
        `⭐ *NEW CUSTOMER REVIEW (${rating}/5 Stars)*`,
        `👤 *Name:* ${customerName}`,
        `📍 *City:* ${city}`,
        `🛣️ *Route:* ${route}`,
        `🚖 *Cab:* ${car}`,
        `💬 *Review:* "${reviewMessage}"`,
        `🕒 *Time:* ${submittedAt}`,
        `📧 *Email Target:* ${TARGET_REVIEW_EMAIL}`
      ].join('\n');

      const waRes = await sendWhatsAppCloudMessage(
        ADMIN_WHATSAPP_NUMBER,
        waMessage,
        undefined,
        undefined,
        {
          recipientName: customerName,
          referenceId: `REVIEW-${rating}STAR`
        }
      );
      whatsappAlertSent = Boolean(waRes?.success);
    } catch {
      // ignore WhatsApp error
    }

    return res.status(200).json({
      success: Boolean(deliveredProvider),
      recipient: TARGET_REVIEW_EMAIL,
      provider: deliveredProvider,
      needsFormSubmitActivation,
      activationMessage,
      whatsappAlertSent,
      attempts: deliveryAttempts
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err?.message || 'Failed to dispatch review email alert'
    });
  }
}

// ============================================================================
// 4. SERVER-SIDE OTP GENERATION & VERIFICATION (/api/verify-otp)
// ============================================================================
function generateOtpSignature(phone, otp, expiresAt) {
  return crypto
    .createHmac('sha256', OTP_SECRET)
    .update(`${phone}:${otp}:${expiresAt}`)
    .digest('hex');
}

async function dispatchOtpViaWhatsApp(clean10DigitPhone, otp, customerName = 'Traveler', force = false) {
  const safeName = String(customerName || 'Traveler').trim();
  const waMessage = [
    `🔐 *SAFAR INDIA CABS — LOGIN VERIFICATION*`,
    `━━━━━━━━━━━━━━━━━━━━━━`,
    `Hello *${safeName}*,`,
    ``,
    `Your one-time login OTP is: *${otp}*`,
    ``,
    `⏳ Valid for *10 minutes*`,
    `🛡️ Do not share this code with anyone.`,
    `━━━━━━━━━━━━━━━━━━━━━━`,
    `📞 *24×7 Helpline:* +91 9570571516`,
    `🌐 https://safarindiacabs.com`
  ].join('\n');

  return sendWhatsAppCloudMessage(
    clean10DigitPhone,
    waMessage,
    null,
    null,
    {
      name: process.env.WHATSAPP_OTP_TEMPLATE || process.env.INTERAKT_OTP_TEMPLATE || 'safarindiacabs_otp',
      language: 'en',
      recipientName: safeName,
      referenceId: `OTP-${otp}`,
      params: [otp],
      buttonValues: { '0': [otp] },
      backups: [
        {
          name: 'otp_verification',
          language: 'en',
          params: [otp],
          buttonValues: { '0': [otp] }
        },
        {
          name: 'safar_booking_pin_update',
          language: 'en_US',
          params: [safeName, otp]
        },
        {
          name: 'safar_account_notice',
          language: 'en_US',
          params: [safeName, otp, 'instant account login']
        }
      ]
    },
    { force }
  );
}

async function dispatchOtpViaFast2Sms(phone, otp, apiKey) {
  try {
    const postRes = await fetch(FAST2SMS_ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        route: 'otp',
        variables_values: otp,
        numbers: phone
      })
    });
    const data = await postRes.json().catch(() => null);
    if (data && (data.return === true || data.status_code === 200)) {
      return { success: true, route: 'otp' };
    }
  } catch (err) {
    console.warn('Fast2SMS route otp notice:', err?.message);
  }

  const message = `Your Safar India Cabs verification code is ${otp}. Valid for 10 minutes. Do not share with anyone.`;
  try {
    const qRes = await fetch(FAST2SMS_ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        route: 'q',
        message,
        numbers: phone
      })
    });
    const qData = await qRes.json().catch(() => null);
    if (qData && (qData.return === true || qData.status_code === 200)) {
      return { success: true, route: 'q' };
    }
  } catch (err) {
    console.warn('Fast2SMS route q POST notice:', err?.message);
  }

  return { success: false };
}

const ACTIVE_OTP_CACHE = new Map();
const OTP_FAILED_ATTEMPTS = new Map();
const MAX_OTP_FAILED_ATTEMPTS = 5;

async function handleVerifyOtp(req, res, body) {
  try {
    const { action, phone, otp, token, name, forceNew } = body || {};

    const cleanPhone = sanitize10Digit(phone);
    if (!cleanPhone || cleanPhone.length !== 10 || !/^[6-9]\d{9}$/.test(cleanPhone)) {
      return res
        .status(400)
        .json({ success: false, error: 'Valid 10-digit Indian WhatsApp number required' });
    }

    const apiKey = (process.env.FAST2SMS_API_KEY || '').trim();

    if (action === 'send') {
      const existing = ACTIVE_OTP_CACHE.get(cleanPhone);
      const now = Date.now();

      const minCooldownMs = forceNew ? 25000 : 60000;
      if (
        existing &&
        existing.expiresAt > now + 60 * 1000 &&
        existing.lastSentAt &&
        now - existing.lastSentAt < minCooldownMs
      ) {
        return res.status(200).json({
          success: true,
          deduplicated: true,
          message: `OTP sent to your WhatsApp (+91 ${cleanPhone})`,
          token: existing.token,
          expiresAt: existing.expiresAt,
          waDelivered: true,
          delivered: true
        });
      }

      let generatedOtp;
      let expiresAt;
      let sessionToken;
      let createdAt = now;

      if (
        existing &&
        existing.expiresAt > now + 2 * 60 * 1000 &&
        now - existing.createdAt < 5 * 60 * 1000 &&
        Number(existing.failedAttempts || 0) < MAX_OTP_FAILED_ATTEMPTS
      ) {
        generatedOtp = existing.otp;
        expiresAt = existing.expiresAt;
        sessionToken = existing.token;
        createdAt = existing.createdAt;
      } else {
        generatedOtp = String(crypto.randomInt(100000, 1000000));
        expiresAt = now + 10 * 60 * 1000;
        const signature = generateOtpSignature(cleanPhone, generatedOtp, expiresAt);
        sessionToken = `${signature}.${expiresAt}.${cleanPhone}`;
      }

      ACTIVE_OTP_CACHE.set(cleanPhone, {
        otp: generatedOtp,
        expiresAt,
        token: sessionToken,
        createdAt,
        lastSentAt: now,
        failedAttempts: 0
      });
      OTP_FAILED_ATTEMPTS.delete(cleanPhone);

      const [waResult, fast2smsResult] = await Promise.allSettled([
        dispatchOtpViaWhatsApp(cleanPhone, generatedOtp, name || 'Traveler', Boolean(forceNew)),
        dispatchOtpViaFast2Sms(cleanPhone, generatedOtp, apiKey)
      ]);

      const fast2smsOk =
        fast2smsResult.status === 'fulfilled' && Boolean(fast2smsResult.value?.success);
      const waDelivered = waResult.status === 'fulfilled' && Boolean(waResult.value?.success);
      const waTemplateDelivered =
        waResult.status === 'fulfilled' && Boolean(waResult.value?.templateDispatched);

      return res.status(200).json({
        success: true,
        otpLength: 6,
        message: `6-digit OTP sent to your WhatsApp (+91 ${cleanPhone})`,
        token: sessionToken,
        expiresAt,
        waDelivered,
        waTemplateDelivered,
        smsDelivered: fast2smsOk,
        delivered: waDelivered || fast2smsOk
      });
    }

    if (action === 'verify') {
      const inputCleanOtp = String(otp || '').replace(/\D/g, '').trim();
      if (inputCleanOtp.length !== 6) {
        return res
          .status(400)
          .json({ success: false, error: 'Please enter the 6-digit OTP received on your WhatsApp' });
      }

      // Per-phone brute-force lockout protection (max 5 failed attempts per OTP)
      const failState = OTP_FAILED_ATTEMPTS.get(cleanPhone);
      if (failState && failState.count >= MAX_OTP_FAILED_ATTEMPTS && Date.now() < failState.lockUntil) {
        return res.status(429).json({
          success: false,
          error: 'Too many incorrect OTP attempts. Please wait a few minutes and request a fresh OTP.'
        });
      }

      const recordFailedAttempt = () => {
        const nextCount = (OTP_FAILED_ATTEMPTS.get(cleanPhone)?.count || 0) + 1;
        OTP_FAILED_ATTEMPTS.set(cleanPhone, {
          count: nextCount,
          lockUntil: Date.now() + 10 * 60 * 1000
        });
        const activeEntry = ACTIVE_OTP_CACHE.get(cleanPhone);
        if (activeEntry) {
          activeEntry.failedAttempts = nextCount;
          if (nextCount >= MAX_OTP_FAILED_ATTEMPTS) {
            ACTIVE_OTP_CACHE.delete(cleanPhone);
          }
        }
        return nextCount;
      };

      const cached = ACTIVE_OTP_CACHE.get(cleanPhone);
      if (cached && Date.now() <= cached.expiresAt) {
        const aCache = Buffer.from(String(cached.otp), 'utf8');
        const bCache = Buffer.from(inputCleanOtp, 'utf8');
        if (aCache.length === bCache.length && crypto.timingSafeEqual(aCache, bCache)) {
          ACTIVE_OTP_CACHE.delete(cleanPhone);
          OTP_FAILED_ATTEMPTS.delete(cleanPhone);
          return res.status(200).json({
            success: true,
            verified: true,
            message: 'WhatsApp number successfully verified'
          });
        }
      }

      if (!token || typeof token !== 'string' || !token.includes('.')) {
        recordFailedAttempt();
        return res.status(400).json({
          success: false,
          error: 'OTP session expired or not requested yet. Please click "Get OTP on WhatsApp" first.'
        });
      }

      const parts = token.split('.');
      const expectedSignature = parts[0];
      const expiresAt = Number(parts[1]);
      const tokenPhone = parts[2];

      if (tokenPhone !== cleanPhone) {
        return res
          .status(400)
          .json({ success: false, error: 'Phone number changed. Please click "Get OTP on WhatsApp" for this number.' });
      }

      if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) {
        return res.status(400).json({
          success: false,
          error: 'Verification code has expired. Please click "Resend OTP".'
        });
      }

      const calculatedSignature = generateOtpSignature(cleanPhone, inputCleanOtp, expiresAt);
      const a = Buffer.from(calculatedSignature, 'utf8');
      const b = Buffer.from(String(expectedSignature || ''), 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        const attempts = recordFailedAttempt();
        if (attempts >= MAX_OTP_FAILED_ATTEMPTS) {
          return res.status(429).json({
            success: false,
            error: 'Maximum OTP attempts exceeded. Please request a fresh OTP on WhatsApp.'
          });
        }
        return res.status(400).json({
          success: false,
          error: 'Incorrect OTP. Please enter the 6-digit OTP sent to your WhatsApp.'
        });
      }

      ACTIVE_OTP_CACHE.delete(cleanPhone);
      OTP_FAILED_ATTEMPTS.delete(cleanPhone);
      return res.status(200).json({
        success: true,
        verified: true,
        message: 'WhatsApp number successfully verified'
      });
    }

    return res
      .status(400)
      .json({ success: false, error: 'Invalid action. Supported actions: send, verify' });
  } catch (err) {
    return sendSafeError(res, 500, 'Internal server error during verification.', err);
  }
}

// ============================================================================
// 5. DIRECT TRACCAR SMS ROUTE HANDLER (/api/send-sms)
// ============================================================================
async function handleSendSmsEndpoint(req, res, body) {
  try {
    const { action, to, phone, message, localEndpoint, localToken, cloudToken, token } = body || {};

    if (localEndpoint && !isSafeExternalHttpUrl(localEndpoint, { allowPrivateLan: true })) {
      return res.status(400).json({
        success: false,
        error: 'Invalid or unsafe Traccar endpoint URL.'
      });
    }

    if (action === 'update_config' || action === 'update_token') {
      updateServerTraccarConfig({
        localEndpoint,
        localToken,
        cloudToken: cloudToken || token
      });
      return res.status(200).json({
        success: true,
        message: 'Server Traccar Local + Cloud configuration updated',
        localEndpoint: ACTIVE_LOCAL_ENDPOINT
      });
    }

    const targetPhone = to || phone;
    if (!targetPhone || !message) {
      return res.status(400).json({
        success: false,
        error: 'Missing recipient phone number ("to") or "message"'
      });
    }

    const result = await dispatchTraccarSms(targetPhone, message, {
      localEndpoint,
      localToken,
      cloudToken: cloudToken || token
    });
    return res.status(200).json(result);
  } catch (err) {
    return sendSafeError(res, 500, 'Internal server error while dispatching SMS.', err);
  }
}

// ============================================================================
// 6. DIRECT WHATSAPP CLOUD API ROUTE HANDLER (/api/send-whatsapp)
// ============================================================================
async function handleSendWhatsAppEndpoint(req, res, body) {
  try {
    // 1. Handle Incoming Meta WhatsApp Webhook Events
    if (body && body.object === 'whatsapp_business_account' && Array.isArray(body.entry)) {
      const flushed = [];
      for (const entry of body.entry) {
        for (const change of entry?.changes || []) {
          const messages = change?.value?.messages || [];
          for (const msg of messages) {
            const senderPhone = formatWhatsAppPhone(msg?.from);
            const queued = pendingWhatsAppQueue.get(senderPhone);
            if (
              queued &&
              Date.now() - queued.updatedAt < 30 * 60 * 1000 &&
              (!queued.lastWebhookFlushedAt || Date.now() - queued.lastWebhookFlushedAt > 20000)
            ) {
              queued.lastWebhookFlushedAt = Date.now();
              queued.lastFlushedAt = Date.now();
              const liveMetaConfig = getMetaWhatsAppConfig();
              const flushRes = await sendRawTextPayload(
                liveMetaConfig.isConfigured ? liveMetaConfig : INTERAKT_API_URL,
                getInteraktAuthHeader(),
                senderPhone,
                queued.messageText
              );
              flushed.push({ to: senderPhone, success: flushRes.success });
            }
          }
        }
      }
      return res.status(200).json({ success: true, webhookProcessed: true, flushed });
    }

    // 2. Standard Outbound WhatsApp Dispatch Request
    const {
      recipientPhone,
      messageText,
      phoneNumberId,
      accessToken,
      templateConfig,
      action
    } = body || {};

    if (action === 'flush_pending' && recipientPhone) {
      const formattedTo = formatWhatsAppPhone(recipientPhone);
      const queued = pendingWhatsAppQueue.get(formattedTo);
      if (queued && Date.now() - queued.updatedAt < 30 * 60 * 1000) {
        if (queued.lastFlushedAt && Date.now() - queued.lastFlushedAt < 20000) {
          return res.status(200).json({ success: true, throttled: true, to: formattedTo });
        }
        queued.lastFlushedAt = Date.now();
        const liveMetaConfig = getMetaWhatsAppConfig();
        const flushRes = await sendRawTextPayload(
          liveMetaConfig.isConfigured ? liveMetaConfig : INTERAKT_API_URL,
          getInteraktAuthHeader(),
          formattedTo,
          queued.messageText
        );
        return res.status(200).json({
          success: flushRes.success,
          to: formattedTo,
          messageId: flushRes.messageId || null
        });
      }
      return res.status(200).json({ success: false, reason: 'No pending message for phone' });
    }

    if (!recipientPhone || !messageText) {
      return res.status(400).json({ error: 'recipientPhone and messageText are required' });
    }

    const result = await sendWhatsAppCloudMessage(
      recipientPhone,
      messageText,
      phoneNumberId,
      accessToken,
      templateConfig
    );
    return res.status(result.success ? 200 : 502).json(result);
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err?.message || 'Internal server error'
    });
  }
}

// ============================================================================
// 7. META ONE-CLICK TEMPLATE CREATOR, RIDE SEARCH TRACKER & ABANDONED REMINDERS
// ============================================================================
const SAFAR_META_TEMPLATES_SERVER = [
  {
    name: 'safarindiacabs_otp',
    category: 'AUTHENTICATION',
    language: 'en',
    allow_category_change: false,
    components: [
      { type: 'BODY', add_security_recommendation: true },
      { type: 'FOOTER', code_expiration_minutes: 10 },
      { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: 'Copy Code' }] }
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
      { type: 'FOOTER', text: 'SafarIndiaCabs • Safe Intercity Travel' }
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
      { type: 'FOOTER', text: 'SafarIndiaCabs Dispatch Desk' }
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
      { type: 'FOOTER', text: 'SafarIndiaCabs • Verified Chauffeur' }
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
      { type: 'FOOTER', text: 'SafarIndiaCabs Dispatch • +91 9570571516' }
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
      { type: 'FOOTER', text: 'SafarIndiaCabs • Honest Intercity Fares' },
      {
        type: 'BUTTONS',
        buttons: [{ type: 'URL', text: 'Book Cab Now', url: 'https://safarindiacabs.com' }]
      }
    ]
  }
];

function getServerSupabaseRestConfig() {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ''
  )
    .trim()
    .replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, serviceKey, isConfigured: Boolean(url && serviceKey) };
}

async function handleSetupWhatsAppTemplates(req, res) {
  const cfg = getMetaWhatsAppConfig();
  const wabaId = (
    process.env.WHATSAPP_WABA_ID ||
    process.env.META_WHATSAPP_WABA_ID ||
    cfg.wabaId ||
    ''
  ).trim();
  const token = cfg.token;

  if (!wabaId || !token) {
    return res.status(500).json({
      success: false,
      error:
        'Missing WHATSAPP_WABA_ID or WHATSAPP_ACCESS_TOKEN in server environment variables.'
    });
  }

  const safeVersion = /^v\d+\.\d+$/.test(META_GRAPH_API_VERSION) ? META_GRAPH_API_VERSION : 'v22.0';
  const endpoint = `https://graph.facebook.com/${safeVersion}/${encodeURIComponent(wabaId)}/message_templates`;

  const results = [];
  for (const tpl of SAFAR_META_TEMPLATES_SERVER) {
    try {
      const apiRes = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(tpl)
      });
      const data = await apiRes.json().catch(() => null);
      if (apiRes.ok && data?.id) {
        results.push({
          name: tpl.name,
          category: tpl.category,
          language: tpl.language,
          success: true,
          status: data.status || 'PENDING',
          templateId: String(data.id)
        });
        continue;
      }

      const errMsg = String(data?.error?.error_user_msg || data?.error?.message || `HTTP ${apiRes.status}`);
      const subcode = Number(data?.error?.error_subcode || 0);
      const isDuplicate =
        subcode === 2388024 ||
        /already exists|duplicate|content in this language/i.test(errMsg);

      results.push({
        name: tpl.name,
        category: tpl.category,
        language: tpl.language,
        success: isDuplicate,
        alreadyExists: isDuplicate,
        status: isDuplicate ? 'ALREADY_EXISTS' : 'FAILED',
        error: isDuplicate ? undefined : errMsg
      });
    } catch (err) {
      results.push({
        name: tpl.name,
        category: tpl.category,
        language: tpl.language,
        success: false,
        status: 'FAILED',
        error: err?.message || 'Network error creating template'
      });
    }
  }

  const okCount = results.filter((r) => r.success).length;
  return res.status(200).json({
    success: okCount > 0,
    wabaId,
    graphVersion: safeVersion,
    summary: `${okCount}/${SAFAR_META_TEMPLATES_SERVER.length} templates submitted or already active on Meta WABA`,
    results
  });
}

async function handleTrackRideSearch(req, res, body) {
  const cleanPhone = sanitize10Digit(body?.customerPhone || body?.phone);
  if (cleanPhone.length !== 10) {
    return res.status(400).json({ success: false, error: 'Valid 10-digit customer phone required' });
  }

  const sb = getServerSupabaseRestConfig();
  if (!sb.isConfigured) {
    return res.status(200).json({ success: true, stored: false, reason: 'Supabase service key not set' });
  }

  const headers = {
    apikey: sb.serviceKey,
    Authorization: `Bearer ${sb.serviceKey}`,
    'Content-Type': 'application/json',
    Prefer: 'return=minimal'
  };

  if (body?.action === 'mark_booked') {
    await fetch(
      `${sb.url}/rest/v1/ride_searches?phone=eq.${encodeURIComponent(cleanPhone)}&status=eq.SEARCHED`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ status: 'BOOKED' })
      }
    ).catch(() => null);
    await fetch(
      `${sb.url}/rest/v1/ride_searches?customer_phone=eq.${encodeURIComponent(cleanPhone)}&status=eq.SEARCHED`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ status: 'BOOKED' })
      }
    ).catch(() => null);
    return res.status(200).json({ success: true, markedBooked: true });
  }

  const pickupCity = String(body?.pickup || body?.pickupCity || '').trim().slice(0, 120);
  const dropCity = String(body?.drop || body?.dropCity || '').trim().slice(0, 120);
  if (!pickupCity || !dropCity) {
    return res.status(400).json({ success: false, error: 'pickup and drop are required' });
  }

  const customerName = String(body?.customerName || body?.customer_name || 'Traveler').trim().slice(0, 80) || 'Traveler';
  const tripType = String(body?.tripType || body?.trip_type || 'oneway').slice(0, 30);
  const vehicleType = String(body?.vehicleType || body?.vehicle_type || 'Sedan AC').slice(0, 60);
  const estimatedFare = Math.max(0, Math.round(Number(body?.estimatedFare || body?.estimated_fare || 0)));

  const exactPayload = {
    customer_name: customerName,
    phone: cleanPhone,
    pickup: pickupCity,
    drop: dropCity,
    trip_type: tripType,
    vehicle_type: vehicleType,
    estimated_fare: estimatedFare,
    status: 'SEARCHED'
  };

  let insertRes = await fetch(`${sb.url}/rest/v1/ride_searches`, {
    method: 'POST',
    headers,
    body: JSON.stringify(exactPayload)
  }).catch(() => null);

  if (!insertRes?.ok) {
    insertRes = await fetch(`${sb.url}/rest/v1/ride_searches`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...exactPayload,
        customer_phone: cleanPhone,
        pickup_city: pickupCity,
        drop_city: dropCity
      })
    }).catch(() => null);
  }

  return res.status(200).json({
    success: Boolean(insertRes?.ok),
    stored: Boolean(insertRes?.ok)
  });
}

async function handleAbandonedSearchReminders(req, res) {
  const sb = getServerSupabaseRestConfig();
  if (!sb.isConfigured) {
    return res.status(500).json({
      success: false,
      error: 'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in server environment.'
    });
  }

  const headers = {
    apikey: sb.serviceKey,
    Authorization: `Bearer ${sb.serviceKey}`,
    'Content-Type': 'application/json'
  };

  const fifteenMinsAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const queryUrl = `${sb.url}/rest/v1/ride_searches?status=eq.SEARCHED&created_at=lte.${encodeURIComponent(
    fifteenMinsAgo
  )}&created_at=gte.${encodeURIComponent(twentyFourHoursAgo)}&order=created_at.asc&limit=50`;

  const listRes = await fetch(queryUrl, { method: 'GET', headers });
  const rows = listRes.ok ? await listRes.json().catch(() => []) : [];
  if (!Array.isArray(rows)) {
    return res.status(500).json({ success: false, error: 'Failed to query ride_searches table' });
  }

  const templateName = (
    process.env.WHATSAPP_ABANDONED_REMINDER_TEMPLATE || 'abandoned_search_reminder'
  ).trim();
  const processedPhones = new Set();
  let remindedCount = 0;
  let skippedBookedCount = 0;
  let failedCount = 0;

  for (const row of rows) {
    const cleanPhone = sanitize10Digit(row.customer_phone);
    if (cleanPhone.length !== 10 || processedPhones.has(cleanPhone)) {
      await fetch(`${sb.url}/rest/v1/ride_searches?id=eq.${encodeURIComponent(row.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ status: 'EXPIRED', updated_at: new Date().toISOString() })
      }).catch(() => null);
      continue;
    }

    const firstName = String(row.customer_name || 'Traveler').trim().split(/\s+/)[0] || 'Traveler';
    const fareStr = `Rs. ${Math.round(Number(row.estimated_fare || 1499)).toLocaleString('en-IN')}`;
    const fallbackText = `Hi ${firstName}, still planning your cab from ${row.pickup_city} to ${row.drop_city}? Lock in your verified AC cab starting at ${fareStr} with 20% advance at https://safarindiacabs.com`;

    const waRes = await sendWhatsAppCloudMessage(cleanPhone, fallbackText, null, null, {
      name: templateName,
      language: 'en',
      recipientName: firstName,
      referenceId: `REM-${row.id}`,
      params: [firstName, row.pickup_city, row.drop_city, fareStr]
    });

    if (waRes?.success) {
      remindedCount++;
      processedPhones.add(cleanPhone);
      await fetch(`${sb.url}/rest/v1/ride_searches?id=eq.${encodeURIComponent(row.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          status: 'REMINDED',
          reminder_sent_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
      }).catch(() => null);
    } else {
      failedCount++;
    }
  }

  return res.status(200).json({
    success: true,
    checked: rows.length,
    remindedCount,
    skippedBookedCount,
    failedCount
  });
}

// ============================================================================
// UNIFIED SERVERLESS ROUTE HANDLER
// ============================================================================
function verifyMetaWebhookSignature(req, rawBodyString) {
  const appSecret = (process.env.WHATSAPP_APP_SECRET || '').trim();
  if (!appSecret) return { verified: false, enforced: false };
  const sigHeader = String(
    req.headers?.['x-hub-signature-256'] || req.headers?.['X-Hub-Signature-256'] || ''
  ).trim();
  if (!sigHeader.startsWith('sha256=')) return { verified: false, enforced: true };
  const receivedHex = sigHeader.slice(7);
  const expectedHex = crypto.createHmac('sha256', appSecret).update(rawBodyString).digest('hex');
  const a = Buffer.from(receivedHex, 'utf8');
  const b = Buffer.from(expectedHex, 'utf8');
  return {
    verified: a.length === b.length && crypto.timingSafeEqual(a, b),
    enforced: true
  };
}

export default async function handler(req, res) {
  applySecurityHeaders(req, res, 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  // Support Meta Webhook Verification & Status on GET
  if (req.method === 'GET') {
    const urlObj = new URL(req.url || '', 'https://safarindiacabs.com');
    const mode = urlObj.searchParams.get('hub.mode');
    const challenge = urlObj.searchParams.get('hub.challenge');
    const verifyToken = urlObj.searchParams.get('hub.verify_token') || '';
    const expectedVerifyToken = (process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '').trim();

    if (mode === 'subscribe' && challenge) {
      if (!expectedVerifyToken) {
        return res.status(403).json({ error: 'Webhook verification token not configured on server' });
      }
      const a = Buffer.from(verifyToken);
      const b = Buffer.from(expectedVerifyToken);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(403).json({ error: 'Webhook verification token mismatch' });
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain');
      res.end(challenge);
      return;
    }

    if (!isAdminRequest(req)) {
      return res.status(200).json({
        success: true,
        service: 'Safar India Cabs Notification Hub'
      });
    }

    const liveMetaConfig = getMetaWhatsAppConfig();
    return res.status(200).json({
      success: true,
      service: 'Safar India Cabs Unified Communications & Notification Hub',
      gateway: liveMetaConfig.isConfigured
        ? 'meta_whatsapp_cloud'
        : getInteraktAuthHeader()
        ? 'interakt'
        : 'unconfigured',
      metaTokenConfigured: Boolean(liveMetaConfig.token),
      metaPhoneNumberIdConfigured: Boolean(liveMetaConfig.phoneNumberId),
      adminWhatsAppNumber: ADMIN_WHATSAPP_NUMBER,
      queuedNumbers: pendingWhatsAppQueue.size
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method Not Allowed. Use POST.' });
  }

  if (!enforceJsonBodySize(req, res, 256 * 1024)) {
    return;
  }

  try {
    const rawBodyString =
      typeof req.rawBody === 'string' && req.rawBody.length > 0
        ? req.rawBody
        : typeof req.body === 'string'
        ? req.body
        : JSON.stringify(req.body || {});
    let body = {};
    try {
      body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    } catch {
      return res.status(400).json({ success: false, error: 'Invalid JSON request payload.' });
    }
    const reqUrl = String(req.url || '');
    const queryEndpoint = String(req.query?.endpoint || body?.endpoint || '').toLowerCase();

    // 0A. Route to One-Click Meta WhatsApp Template Setup (Admin Only)
    if (
      reqUrl.includes('/setup-templates') ||
      queryEndpoint === 'setup-templates' ||
      queryEndpoint === 'setup-whatsapp-templates'
    ) {
      if (!requireAdminAuth(req, res, 'setup_whatsapp_templates')) return;
      if (!enforceRateLimit(req, res, 'admin_setup_templates', 10, 60_000)) return;
      logAdminAction(req, 'setup_whatsapp_templates', 'meta_waba');
      return await handleSetupWhatsAppTemplates(req, res);
    }

    // 0B. Route to Logged-In Ride Search Tracking (Abandoned Search Recovery)
    if (reqUrl.includes('/track-search') || queryEndpoint === 'track-search') {
      if (!enforceRateLimit(req, res, 'track_search', 20, 60_000)) return;
      return await handleTrackRideSearch(req, res, body);
    }

    // 0C. Route to Abandoned Search Reminder Batch Runner (CRON_SECRET or Admin Only)
    if (
      reqUrl.includes('/abandoned-reminders') ||
      queryEndpoint === 'abandoned-reminders' ||
      queryEndpoint === 'send-abandoned-reminders'
    ) {
      const cronSecret = (process.env.CRON_SECRET || '').trim();
      const authHeader = String(req.headers?.authorization || '').trim();
      const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
      const cronAuthorized =
        Boolean(cronSecret && bearer) &&
        Buffer.byteLength(cronSecret) === Buffer.byteLength(bearer) &&
        crypto.timingSafeEqual(Buffer.from(cronSecret), Buffer.from(bearer));

      if (!cronAuthorized && !requireAdminAuth(req, res, 'run_abandoned_reminders')) return;
      return await handleAbandonedSearchReminders(req, res);
    }

    // 1. Route to WhatsApp Cloud API (/api/send-whatsapp)
    if (
      reqUrl.includes('/send-whatsapp') ||
      queryEndpoint === 'send-whatsapp' ||
      body.object === 'whatsapp_business_account' ||
      body.action === 'flush_pending' ||
      Boolean(body.recipientPhone && body.messageText)
    ) {
      if (body.object === 'whatsapp_business_account') {
        const sigCheck = verifyMetaWebhookSignature(req, rawBodyString);
        if ((sigCheck.enforced || process.env.NODE_ENV === 'production') && !sigCheck.verified) {
          return res.status(401).json({ success: false, error: 'Invalid Meta webhook signature.' });
        }
        return await handleSendWhatsAppEndpoint(req, res, body);
      }
      if (!requireAdminAuth(req, res, 'send_whatsapp_manual')) return;
      if (!enforceRateLimit(req, res, 'admin_whatsapp', 30, 60_000)) return;
      logAdminAction(req, 'send_whatsapp', String(body.recipientPhone || body.action || 'manual'));
      return await handleSendWhatsAppEndpoint(req, res, body);
    }

    // 2. Route to Traccar SMS Gateway (/api/send-sms — Admin Only)
    if (
      reqUrl.includes('/send-sms') ||
      queryEndpoint === 'send-sms' ||
      body.action === 'update_config' ||
      body.action === 'update_token' ||
      Boolean((body.to || body.phone) && body.message && !body.booking && !body.id)
    ) {
      if (!requireAdminAuth(req, res, 'sms_gateway_admin')) return;
      if (!enforceRateLimit(req, res, 'admin_sms', 30, 60_000)) return;
      logAdminAction(req, 'sms_gateway_action', String(body.action || body.to || body.phone || 'sms'));
      return await handleSendSmsEndpoint(req, res, body);
    }

    // 3. Route to OTP verification (/api/verify-otp — Strict Rate Limit)
    if (
      reqUrl.includes('/verify-otp') ||
      queryEndpoint === 'verify-otp' ||
      body.action === 'send' ||
      body.action === 'verify'
    ) {
      if (!enforceRateLimit(req, res, 'otp_verify', 8, 60_000)) return;
      return await handleVerifyOtp(req, res, body);
    }

    // 4. Route to Driver Assignment (/api/assign-driver, /api/send-driver-sms — Admin Only)
    if (
      reqUrl.includes('/assign-driver') ||
      reqUrl.includes('/send-driver-sms') ||
      queryEndpoint === 'assign-driver' ||
      queryEndpoint === 'send-driver-sms' ||
      Boolean(body.driverName || body.driverPhone || body.registrationNumber || body.vehicleNo)
    ) {
      if (!requireAdminAuth(req, res, 'assign_driver_dispatch')) return;
      if (!enforceRateLimit(req, res, 'assign_driver', 30, 60_000)) return;
      logAdminAction(req, 'assign_driver', String(body.bookingId || 'booking'), {
        driverName: body.driverName || ''
      });
      return await handleAssignDriverNotification(req, res, body);
    }

    // 5. Route to Review Email Alert (/api/send-review-email — Anti-Spam + Rate Limit)
    if (
      reqUrl.includes('/send-review-email') ||
      queryEndpoint === 'send-review-email' ||
      Boolean(body.review || body.reviewMessage)
    ) {
      if (isHoneypotTriggered(body)) {
        return res.status(200).json({ success: true, message: 'Review received.' });
      }
      if (!enforceRateLimit(req, res, 'review_email', 5, 10 * 60_000)) return;
      return await handleSendReviewEmail(req, res, body);
    }

    // 6. Default: Booking Confirmation Notification (/api/send-booking-sms, /api/booking-notifications)
    if (!enforceRateLimit(req, res, 'booking_notify', 20, 60_000)) return;
    const booking = body?.booking || body;

    if (!booking || !booking.id || !booking.customerPhone) {
      return res.status(400).json({ success: false, error: 'Missing booking details or customer phone' });
    }

    const result = await dispatchBookingConfirmationNotifications(booking);
    return res.status(200).json(result);
  } catch (err) {
    return sendSafeError(res, 500, 'Unable to send notification at this time.', err);
  }
}


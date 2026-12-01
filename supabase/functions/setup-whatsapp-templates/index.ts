/**
 * Supabase Edge Function: setup-whatsapp-templates
 *
 * One-click automated creator for all 6 SafarIndiaCabs Meta WhatsApp Cloud API templates:
 * 1. safarindiacabs_otp (AUTHENTICATION)
 * 2. booking_confirmed_customer (UTILITY)
 * 3. new_booking_admin (UTILITY)
 * 4. driver_assigned_customer (UTILITY)
 * 5. driver_pickup_alert (UTILITY)
 * 6. abandoned_search_reminder (MARKETING)
 *
 * Calls: POST https://graph.facebook.com/v22.0/{WHATSAPP_WABA_ID}/message_templates
 */

import {
  SAFAR_META_TEMPLATES,
  buildCorsHeaders,
  getMetaConfig,
  jsonResponse,
  verifyAdminOrServiceAuth
} from '../_shared/whatsapp.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: buildCorsHeaders(req) });
  }

  if (req.method !== 'POST' && req.method !== 'GET') {
    return jsonResponse(req, { success: false, error: 'Method not allowed' }, 405);
  }

  const authorized = await verifyAdminOrServiceAuth(req);
  if (!authorized) {
    return jsonResponse(
      req,
      { success: false, error: 'Unauthorized. Admin session or service token required.' },
      401
    );
  }

  const cfg = getMetaConfig();
  if (!cfg.wabaId || !cfg.accessToken) {
    return jsonResponse(
      req,
      {
        success: false,
        error:
          'Missing WHATSAPP_WABA_ID or WHATSAPP_ACCESS_TOKEN in Supabase Edge Function secrets.'
      },
      500
    );
  }

  // Optional GET: inspect existing template statuses from Meta WABA
  if (req.method === 'GET') {
    try {
      const listRes = await fetch(`${cfg.templatesUrl}?limit=50`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${cfg.accessToken}`
        }
      });
      const listData = await listRes.json().catch(() => null);
      return jsonResponse(req, {
        success: listRes.ok,
        wabaId: cfg.wabaId,
        templates: Array.isArray(listData?.data) ? listData.data : [],
        error: listRes.ok ? undefined : listData?.error?.message
      });
    } catch (err) {
      return jsonResponse(
        req,
        {
          success: false,
          error: err instanceof Error ? err.message : 'Failed to fetch Meta templates'
        },
        502
      );
    }
  }

  const results: Array<{
    name: string;
    category: string;
    language: string;
    success: boolean;
    alreadyExists?: boolean;
    status?: string;
    templateId?: string;
    error?: string;
  }> = [];

  for (const tpl of SAFAR_META_TEMPLATES) {
    try {
      const res = await fetch(cfg.templatesUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(tpl)
      });

      const data = await res.json().catch(() => null);

      if (res.ok && data?.id) {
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

      const errMsg = String(data?.error?.error_user_msg || data?.error?.message || `HTTP ${res.status}`);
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
        error: err instanceof Error ? err.message : 'Network error submitting template'
      });
    }
  }

  const createdOrExisting = results.filter((r) => r.success).length;

  return jsonResponse(req, {
    success: createdOrExisting > 0,
    wabaId: cfg.wabaId,
    graphVersion: cfg.graphVersion,
    summary: `${createdOrExisting}/${SAFAR_META_TEMPLATES.length} templates submitted or already active on Meta WABA`,
    results
  });
});

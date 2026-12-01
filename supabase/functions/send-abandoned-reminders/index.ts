/**
 * Supabase Edge Function: send-abandoned-reminders
 *
 * Scheduled via Supabase pg_cron every 5 minutes (or triggered by Admin).
 * Finds rows in `public.ride_searches` where:
 *   - status = 'SEARCHED'
 *   - created_at <= NOW() - INTERVAL '15 minutes'
 *   - created_at >= NOW() - INTERVAL '24 hours'
 * Checks that the customer has NOT completed a booking since `created_at`.
 * Sends `abandoned_search_reminder` via Meta Official WhatsApp Cloud API
 * and marks status = 'REMINDED' (or 'BOOKED' if they already booked).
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
      { success: false, error: 'Unauthorized. Valid CRON_SECRET, Service Role, or Admin session required.' },
      401
    );
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').trim();
  const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
  if (!supabaseUrl || !serviceKey) {
    return jsonResponse(req, { success: false, error: 'Missing Supabase server credentials' }, 500);
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });

  const fifteenMinsAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const { data: candidates, error: queryErr } = await supabase
    .from('ride_searches')
    .select('*')
    .eq('status', 'SEARCHED')
    .lte('created_at', fifteenMinsAgo)
    .gte('created_at', twentyFourHoursAgo)
    .order('created_at', { ascending: true })
    .limit(50);

  if (queryErr) {
    return jsonResponse(req, { success: false, error: queryErr.message }, 500);
  }

  const templateName = (
    Deno.env.get('WHATSAPP_ABANDONED_REMINDER_TEMPLATE') || 'abandoned_search_reminder'
  ).trim();

  let remindedCount = 0;
  let skippedBookedCount = 0;
  let failedCount = 0;
  const processedPhones = new Set<string>();

  for (const row of candidates || []) {
    const cleanPhone = sanitize10DigitPhone(row.customer_phone);
    if (cleanPhone.length !== 10) {
      await supabase
        .from('ride_searches')
        .update({ status: 'EXPIRED', updated_at: new Date().toISOString() })
        .eq('id', row.id);
      continue;
    }

    // Avoid sending multiple reminders to the same phone in a single batch
    if (processedPhones.has(cleanPhone)) {
      await supabase
        .from('ride_searches')
        .update({ status: 'EXPIRED', updated_at: new Date().toISOString() })
        .eq('id', row.id);
      continue;
    }

    // Check if customer already placed a booking after this search
    const { data: recentBookings } = await supabase
      .from('bookings')
      .select('id, booking_id')
      .ilike('customer_phone', `%${cleanPhone}%`)
      .gte('created_at', row.created_at)
      .limit(1);

    if (Array.isArray(recentBookings) && recentBookings.length > 0) {
      skippedBookedCount++;
      await supabase
        .from('ride_searches')
        .update({
          status: 'BOOKED',
          booking_id: recentBookings[0].booking_id || recentBookings[0].id || null,
          updated_at: new Date().toISOString()
        })
        .eq('id', row.id);
      continue;
    }

    const firstName = String(row.customer_name || 'Traveler').trim().split(/\s+/)[0] || 'Traveler';
    const fareLabel = formatInrText(row.estimated_fare || 1499);

    const waRes = await sendMetaWhatsAppTemplate({
      toPhone: cleanPhone,
      templateName,
      languageCode: 'en',
      bodyParams: [
        firstName,
        String(row.pickup_city || 'Your City'),
        String(row.drop_city || 'Destination'),
        fareLabel
      ]
    });

    if (waRes.success) {
      remindedCount++;
      processedPhones.add(cleanPhone);
      await supabase
        .from('ride_searches')
        .update({
          status: 'REMINDED',
          reminder_sent_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .eq('id', row.id);
    } else {
      failedCount++;
    }
  }

  return jsonResponse(req, {
    success: true,
    checked: (candidates || []).length,
    remindedCount,
    skippedBookedCount,
    failedCount
  });
});

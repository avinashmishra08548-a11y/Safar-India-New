-- ============================================================================
-- SafarIndiaCabs Security Migration 003
-- Enables Row-Level Security (RLS) across all application tables,
-- adds server-side admin_action_logs table, and locks private storage buckets.
-- ============================================================================

-- 1. Enable RLS on all operational and pricing tables (fail-closed by default)
ALTER TABLE IF EXISTS public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.pricing_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.pricing_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.smart_route_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.seasonal_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.competitor_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.manual_quote_requests ENABLE ROW LEVEL SECURITY;

-- 2. Admin action audit trail table
CREATE TABLE IF NOT EXISTS public.admin_action_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor TEXT NOT NULL,
  ip_address TEXT,
  action TEXT NOT NULL,
  target TEXT,
  details JSONB DEFAULT '{}'::jsonb
);

ALTER TABLE public.admin_action_logs ENABLE ROW LEVEL SECURITY;

-- 3. Drop any overly permissive legacy anon policies before enforcing least-privilege
DROP POLICY IF EXISTS "Allow public read" ON public.bookings;
DROP POLICY IF EXISTS "Allow public write" ON public.bookings;
DROP POLICY IF EXISTS "Allow anon all" ON public.bookings;
DROP POLICY IF EXISTS "service_role_full_bookings" ON public.bookings;
DROP POLICY IF EXISTS "service_role_full_pricing_configs" ON public.pricing_configs;
DROP POLICY IF EXISTS "service_role_full_pricing_audit_logs" ON public.pricing_audit_logs;
DROP POLICY IF EXISTS "service_role_full_smart_route_overrides" ON public.smart_route_overrides;
DROP POLICY IF EXISTS "service_role_full_seasonal_events" ON public.seasonal_events;
DROP POLICY IF EXISTS "service_role_full_competitor_quotes" ON public.competitor_quotes;
DROP POLICY IF EXISTS "service_role_full_manual_quote_requests" ON public.manual_quote_requests;
DROP POLICY IF EXISTS "service_role_full_admin_action_logs" ON public.admin_action_logs;

-- 4. Least-privilege policies: backend server uses service_role key; anon/public cannot bulk-read PII
CREATE POLICY "service_role_full_bookings"
  ON public.bookings
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

CREATE POLICY "service_role_full_pricing_configs"
  ON public.pricing_configs
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

CREATE POLICY "service_role_full_pricing_audit_logs"
  ON public.pricing_audit_logs
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

CREATE POLICY "service_role_full_smart_route_overrides"
  ON public.smart_route_overrides
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

CREATE POLICY "service_role_full_seasonal_events"
  ON public.seasonal_events
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

CREATE POLICY "service_role_full_competitor_quotes"
  ON public.competitor_quotes
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

CREATE POLICY "service_role_full_manual_quote_requests"
  ON public.manual_quote_requests
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

CREATE POLICY "service_role_full_admin_action_logs"
  ON public.admin_action_logs
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- 5. Private storage bucket for driver KYC & invoices (no public browsing)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'safar-private-docs',
  'safar-private-docs',
  FALSE,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE SET
  public = FALSE,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

DROP POLICY IF EXISTS "service_role_private_docs" ON storage.objects;
CREATE POLICY "service_role_private_docs"
  ON storage.objects
  FOR ALL
  USING (bucket_id = 'safar-private-docs' AND auth.role() = 'service_role')
  WITH CHECK (bucket_id = 'safar-private-docs' AND auth.role() = 'service_role');

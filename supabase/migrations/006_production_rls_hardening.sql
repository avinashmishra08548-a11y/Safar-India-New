-- =============================================================================
-- SafarIndiaCabs Production RLS Hardening Migration (006)
-- Tightens overly permissive public/anon RLS policies from Migration 005
-- while preserving live client fare search tracking (`ride_searches` INSERT)
-- and server-side service_role full access.
--
-- Apply this in your Supabase SQL Editor before public launch.
-- =============================================================================

-- 1. Lock down `otp_verifications` strictly to service_role (Edge Functions & Backend)
ALTER TABLE IF EXISTS public.otp_verifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_full_otp_verifications" ON public.otp_verifications;
CREATE POLICY "service_role_full_otp_verifications"
  ON public.otp_verifications
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- 2. Harden `ride_searches`: allow anonymous/public INSERT (for lead/fare search tracking),
--    restrict SELECT / UPDATE / DELETE strictly to service_role so visitor phone numbers
--    cannot be bulk-read or modified by anonymous clients.
ALTER TABLE IF EXISTS public.ride_searches ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_anon_insert_update_ride_searches" ON public.ride_searches;
DROP POLICY IF EXISTS "anon_insert_only_ride_searches" ON public.ride_searches;
DROP POLICY IF EXISTS "service_role_full_ride_searches" ON public.ride_searches;

CREATE POLICY "anon_insert_only_ride_searches"
  ON public.ride_searches
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    phone IS NOT NULL
    AND length(regexp_replace(phone, '\D', '', 'g')) >= 10
    AND status = 'SEARCHED'
  );

CREATE POLICY "service_role_full_ride_searches"
  ON public.ride_searches
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- 3. Harden `bookings`: remove global unrestricted public read/write policy
--    and restrict full access to service_role (backend API / Edge Functions).
--    If your client directly writes confirmed bookings via anon key, keep a scoped
--    INSERT-only policy or route all booking writes through `/api/bookings` / Edge Functions.
ALTER TABLE IF EXISTS public.bookings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_public_bookings_access" ON public.bookings;
DROP POLICY IF EXISTS "service_role_full_bookings" ON public.bookings;

CREATE POLICY "service_role_full_bookings"
  ON public.bookings
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

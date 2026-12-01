-- =============================================================================
-- SafarIndiaCabs WhatsApp Cloud API Automation Schema (Migration 004)
-- Supports:
-- 1. WhatsApp 6-Digit OTP Verification (`public.whatsapp_otps`)
-- 2. Abandoned Search Recovery 15-min Follow-ups (`public.ride_searches`)
-- 3. Driver Allotment Columns on `public.bookings`
-- =============================================================================

-- 1. Ensure `public.bookings` has all columns required for driver allotment & lookup
ALTER TABLE IF EXISTS public.bookings
  ADD COLUMN IF NOT EXISTS booking_id TEXT,
  ADD COLUMN IF NOT EXISTS driver_name TEXT,
  ADD COLUMN IF NOT EXISTS driver_phone TEXT,
  ADD COLUMN IF NOT EXISTS driver_vehicle_model TEXT,
  ADD COLUMN IF NOT EXISTS driver_vehicle_no TEXT,
  ADD COLUMN IF NOT EXISTS vehicle_number TEXT,
  ADD COLUMN IF NOT EXISTS driver_assigned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_booking_id_unique
  ON public.bookings (booking_id)
  WHERE booking_id IS NOT NULL;

-- 2. WhatsApp 6-Digit OTP Storage (Stores salted SHA-256 hash only — never plaintext OTP)
CREATE TABLE IF NOT EXISTS public.whatsapp_otps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone TEXT NOT NULL,
  customer_name TEXT DEFAULT 'Traveler',
  otp_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_otps_phone_created
  ON public.whatsapp_otps (phone, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_otps_expires
  ON public.whatsapp_otps (expires_at);

-- 3. Abandoned Fare Search Recovery Tracking (`public.ride_searches`)
CREATE TABLE IF NOT EXISTS public.ride_searches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID,
  customer_phone TEXT NOT NULL,
  customer_name TEXT NOT NULL DEFAULT 'Traveler',
  trip_type TEXT NOT NULL DEFAULT 'oneway',
  pickup_city TEXT NOT NULL,
  drop_city TEXT NOT NULL,
  pickup_date TEXT,
  distance_km NUMERIC DEFAULT 0,
  estimated_fare INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'SEARCHED'
    CHECK (status IN ('SEARCHED', 'BOOKED', 'REMINDED', 'EXPIRED')),
  booking_id TEXT,
  reminder_sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ride_searches_status_created
  ON public.ride_searches (status, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_ride_searches_phone_status
  ON public.ride_searches (customer_phone, status, created_at DESC);

-- 4. Enable Row-Level Security (Fail-Closed by Default)
ALTER TABLE public.whatsapp_otps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_searches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_full_whatsapp_otps" ON public.whatsapp_otps;
CREATE POLICY "service_role_full_whatsapp_otps"
  ON public.whatsapp_otps
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "service_role_full_ride_searches" ON public.ride_searches;
CREATE POLICY "service_role_full_ride_searches"
  ON public.ride_searches
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- Authenticated users can read their own ride searches only
DROP POLICY IF EXISTS "users_read_own_ride_searches" ON public.ride_searches;
CREATE POLICY "users_read_own_ride_searches"
  ON public.ride_searches
  FOR SELECT
  USING (auth.uid() IS NOT NULL AND user_id = auth.uid());

-- =============================================================================
-- Optional: Supabase pg_cron + pg_net schedule (run once in Supabase SQL Editor)
-- Replace <PROJECT_REF> and <CRON_SECRET> with your live Supabase values:
--
-- SELECT cron.schedule(
--   'safar-abandoned-search-reminders',
--   '*/5 * * * *',
--   $$
--   SELECT net.http_post(
--     url := 'https://<PROJECT_REF>.supabase.co/functions/v1/send-abandoned-reminders',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'Authorization', 'Bearer <CRON_SECRET>'
--     ),
--     body := '{}'::jsonb
--   );
--   $$
-- );
-- =============================================================================

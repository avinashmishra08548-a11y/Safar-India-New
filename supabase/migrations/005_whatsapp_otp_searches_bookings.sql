-- =============================================================================
-- SafarIndiaCabs Complete WhatsApp OTP Login, Abandoned Ride Search Tracking &
-- Post-Booking Confirmation Schema (Migration 005)
-- Run this SQL directly in your Supabase SQL Editor.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. `otp_verifications` table (5-minute WhatsApp OTP verification store)
CREATE TABLE IF NOT EXISTS public.otp_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone TEXT NOT NULL,
  otp TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_otp_verifications_phone_created
  ON public.otp_verifications (phone, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_otp_verifications_expires_at
  ON public.otp_verifications (expires_at);

-- 2. `ride_searches` table (Abandoned Ride Search Tracking)
CREATE TABLE IF NOT EXISTS public.ride_searches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_name TEXT,
  phone TEXT,
  pickup TEXT,
  "drop" TEXT,
  trip_type TEXT,
  vehicle_type TEXT,
  estimated_fare NUMERIC,
  status TEXT NOT NULL DEFAULT 'SEARCHED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ensure backward & forward compatibility if `ride_searches` already existed from an earlier migration
ALTER TABLE IF EXISTS public.ride_searches
  ADD COLUMN IF NOT EXISTS customer_name TEXT,
  ADD COLUMN IF NOT EXISTS phone TEXT,
  ADD COLUMN IF NOT EXISTS customer_phone TEXT,
  ADD COLUMN IF NOT EXISTS pickup TEXT,
  ADD COLUMN IF NOT EXISTS "drop" TEXT,
  ADD COLUMN IF NOT EXISTS pickup_city TEXT,
  ADD COLUMN IF NOT EXISTS drop_city TEXT,
  ADD COLUMN IF NOT EXISTS trip_type TEXT,
  ADD COLUMN IF NOT EXISTS vehicle_type TEXT,
  ADD COLUMN IF NOT EXISTS estimated_fare NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'SEARCHED',
  ADD COLUMN IF NOT EXISTS booking_id TEXT,
  ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Relax any legacy NOT NULL constraints on older column aliases so direct inserts with (customer_name, phone, pickup, "drop", ...) always succeed
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ride_searches' AND column_name = 'customer_phone'
  ) THEN
    ALTER TABLE public.ride_searches ALTER COLUMN customer_phone DROP NOT NULL;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ride_searches' AND column_name = 'pickup_city'
  ) THEN
    ALTER TABLE public.ride_searches ALTER COLUMN pickup_city DROP NOT NULL;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ride_searches' AND column_name = 'drop_city'
  ) THEN
    ALTER TABLE public.ride_searches ALTER COLUMN drop_city DROP NOT NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ride_searches_phone_status_v2
  ON public.ride_searches (phone, status, created_at DESC);

-- 3. `bookings` table (Confirmed Customer Bookings + Driver Allotment)
CREATE TABLE IF NOT EXISTS public.bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_code TEXT UNIQUE,
  customer_name TEXT,
  customer_phone TEXT,
  pickup TEXT,
  "drop" TEXT,
  pickup_datetime TEXT,
  trip_type TEXT,
  vehicle_type TEXT,
  total_fare NUMERIC DEFAULT 0,
  advance_paid NUMERIC DEFAULT 0,
  balance_due NUMERIC DEFAULT 0,
  driver_name TEXT,
  driver_phone TEXT,
  vehicle_model TEXT,
  vehicle_number TEXT,
  status TEXT NOT NULL DEFAULT 'CONFIRMED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ensure backward & forward compatibility if `bookings` already existed
ALTER TABLE IF EXISTS public.bookings
  ADD COLUMN IF NOT EXISTS booking_code TEXT,
  ADD COLUMN IF NOT EXISTS booking_id TEXT,
  ADD COLUMN IF NOT EXISTS customer_name TEXT,
  ADD COLUMN IF NOT EXISTS customer_phone TEXT,
  ADD COLUMN IF NOT EXISTS pickup TEXT,
  ADD COLUMN IF NOT EXISTS "drop" TEXT,
  ADD COLUMN IF NOT EXISTS pickup_location TEXT,
  ADD COLUMN IF NOT EXISTS drop_location TEXT,
  ADD COLUMN IF NOT EXISTS pickup_datetime TEXT,
  ADD COLUMN IF NOT EXISTS trip_date TEXT,
  ADD COLUMN IF NOT EXISTS trip_time TEXT,
  ADD COLUMN IF NOT EXISTS trip_type TEXT,
  ADD COLUMN IF NOT EXISTS vehicle_type TEXT,
  ADD COLUMN IF NOT EXISTS total_fare NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS advance_paid NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS balance_due NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS remaining_balance NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS toll_charges NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS state_tax NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS driver_name TEXT,
  ADD COLUMN IF NOT EXISTS driver_phone TEXT,
  ADD COLUMN IF NOT EXISTS vehicle_model TEXT,
  ADD COLUMN IF NOT EXISTS driver_vehicle_model TEXT,
  ADD COLUMN IF NOT EXISTS vehicle_number TEXT,
  ADD COLUMN IF NOT EXISTS driver_vehicle_no TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'CONFIRMED',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_booking_code_unique
  ON public.bookings (booking_code)
  WHERE booking_code IS NOT NULL;

-- 4. Row-Level Security Policies
ALTER TABLE public.otp_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_searches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_full_otp_verifications" ON public.otp_verifications;
CREATE POLICY "service_role_full_otp_verifications"
  ON public.otp_verifications
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "allow_anon_insert_update_ride_searches" ON public.ride_searches;
CREATE POLICY "allow_anon_insert_update_ride_searches"
  ON public.ride_searches
  FOR ALL
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "allow_public_bookings_access" ON public.bookings;
CREATE POLICY "allow_public_bookings_access"
  ON public.bookings
  FOR ALL
  USING (true)
  WITH CHECK (true);

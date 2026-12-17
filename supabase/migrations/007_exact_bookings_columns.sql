-- =============================================================================
-- SafarIndiaCabs Exact Bookings Table Columns & Policies (Migration 007)
-- Ensures the `public.bookings` table contains the exact columns required:
--   booking_id, customer_name, customer_phone, pickup_location, drop_location,
--   cab_type, fare, payment_status (default 'PENDING'), booking_status (default 'PENDING')
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id TEXT UNIQUE NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  pickup_location TEXT NOT NULL,
  drop_location TEXT NOT NULL,
  cab_type TEXT NOT NULL,
  fare NUMERIC NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'PENDING',
  booking_status TEXT NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Add columns safely if `public.bookings` already existed with an earlier schema
ALTER TABLE IF EXISTS public.bookings
  ADD COLUMN IF NOT EXISTS booking_id TEXT,
  ADD COLUMN IF NOT EXISTS customer_name TEXT,
  ADD COLUMN IF NOT EXISTS customer_phone TEXT,
  ADD COLUMN IF NOT EXISTS pickup_location TEXT,
  ADD COLUMN IF NOT EXISTS drop_location TEXT,
  ADD COLUMN IF NOT EXISTS cab_type TEXT,
  ADD COLUMN IF NOT EXISTS fare NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_status TEXT DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS booking_status TEXT DEFAULT 'PENDING';

ALTER TABLE IF EXISTS public.bookings
  ALTER COLUMN payment_status SET DEFAULT 'PENDING',
  ALTER COLUMN booking_status SET DEFAULT 'PENDING';

CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_booking_id_unique
  ON public.bookings (booking_id)
  WHERE booking_id IS NOT NULL;

-- Row-Level Security:
-- 1. Customers (anon/authenticated) can INSERT a new PENDING booking directly on submission.
-- 2. Server-side Cashfree verify/webhook (service_role) has full access to UPDATE
--    payment_status = 'PAID' and booking_status = 'CONFIRMED'.
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_insert_pending_bookings" ON public.bookings;
CREATE POLICY "anon_insert_pending_bookings"
  ON public.bookings
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    booking_id IS NOT NULL
    AND payment_status = 'PENDING'
    AND booking_status = 'PENDING'
  );

DROP POLICY IF EXISTS "service_role_full_bookings" ON public.bookings;
CREATE POLICY "service_role_full_bookings"
  ON public.bookings
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

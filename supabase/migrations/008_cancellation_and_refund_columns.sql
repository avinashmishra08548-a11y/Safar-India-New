-- =============================================================================
-- SafarIndiaCabs Cancellation, Refund & Cashfree Tracking Columns (Migration 008)
-- Run this in your Supabase SQL Editor to store detailed Cashfree refund IDs,
-- cancellation reasons, timestamps, and billed distance alongside core booking columns.
-- =============================================================================

ALTER TABLE IF EXISTS public.bookings
  ADD COLUMN IF NOT EXISTS cashfree_order_id TEXT,
  ADD COLUMN IF NOT EXISTS cf_payment_id TEXT,
  ADD COLUMN IF NOT EXISTS distance_km NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancellation_fee NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS refund_amount NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS refund_status TEXT,
  ADD COLUMN IF NOT EXISTS refund_id TEXT,
  ADD COLUMN IF NOT EXISTS cf_refund_id TEXT;

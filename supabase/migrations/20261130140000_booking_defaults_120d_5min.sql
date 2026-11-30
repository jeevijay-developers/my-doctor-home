-- New clinics start with 120 days of advance booking and 5-minute slots.
-- Only the column defaults change: every existing clinic keeps the values it already has.
ALTER TABLE public.website_settings ALTER COLUMN booking_advance_days SET DEFAULT 120;
ALTER TABLE public.website_settings ALTER COLUMN slot_duration_minutes SET DEFAULT 5;

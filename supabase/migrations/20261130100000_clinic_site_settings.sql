-- Clinic site settings (owner decision 2026-11-30): a clinic with several doctors has ONE website, the
-- clinic site. These are the extra, optional things the owner can set for it on My Website.
--   logo_url         clinic logo (doctor-uploads/<clinic>/logo.<ext>), https + this project's storage only
--   clinic_about     plain-text "About the clinic" (<= 1500); NULL = the site writes a factual summary
--   show_doctors     show the "Meet our doctors" section (default true: existing clinics keep it)
--   doctors_title    heading override (<= 80); NULL = "Meet our doctors"
--   doctors_subtitle intro override (<= 200); NULL = the default intro
-- website_settings is publicly readable (policy "Public can view settings"); that is intended, none of
-- this is secret. Row policies already cover new columns (owner FOR ALL, staff with website.edit /
-- website.settings) and the table-level grants are not column lists, so no RLS or GRANT change is needed.
-- New nullable columns with CHECKs are added NOT VALID then validated in this file: existing rows are NULL,
-- so validation is instant. Never tighten these in place (CHECKs re-run on update): add a _v2.

ALTER TABLE public.website_settings
  ADD COLUMN IF NOT EXISTS logo_url text,
  ADD COLUMN IF NOT EXISTS clinic_about text,
  ADD COLUMN IF NOT EXISTS show_doctors boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS doctors_title text,
  ADD COLUMN IF NOT EXISTS doctors_subtitle text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'website_settings_logo_url_chk' AND conrelid = 'public.website_settings'::regclass) THEN
    ALTER TABLE public.website_settings ADD CONSTRAINT website_settings_logo_url_chk
      CHECK (logo_url IS NULL OR (char_length(logo_url) <= 500 AND logo_url ~ '^https://[^[:space:]]+/storage/v1/object/public/doctor-uploads/')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'website_settings_clinic_about_chk' AND conrelid = 'public.website_settings'::regclass) THEN
    ALTER TABLE public.website_settings ADD CONSTRAINT website_settings_clinic_about_chk
      CHECK (clinic_about IS NULL OR char_length(clinic_about) <= 1500) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'website_settings_doctors_title_chk' AND conrelid = 'public.website_settings'::regclass) THEN
    ALTER TABLE public.website_settings ADD CONSTRAINT website_settings_doctors_title_chk
      CHECK (doctors_title IS NULL OR char_length(doctors_title) <= 80) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'website_settings_doctors_subtitle_chk' AND conrelid = 'public.website_settings'::regclass) THEN
    ALTER TABLE public.website_settings ADD CONSTRAINT website_settings_doctors_subtitle_chk
      CHECK (doctors_subtitle IS NULL OR char_length(doctors_subtitle) <= 200) NOT VALID;
  END IF;
END $$;

ALTER TABLE public.website_settings VALIDATE CONSTRAINT website_settings_logo_url_chk;
ALTER TABLE public.website_settings VALIDATE CONSTRAINT website_settings_clinic_about_chk;
ALTER TABLE public.website_settings VALIDATE CONSTRAINT website_settings_doctors_title_chk;
ALTER TABLE public.website_settings VALIDATE CONSTRAINT website_settings_doctors_subtitle_chk;

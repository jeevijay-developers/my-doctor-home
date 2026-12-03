-- Pharmacy Module 7a: catalog import (Marg/Busy/Tally CSV). Settings, import log, migration-mode flag.
-- Mirrors 20261123100000_patient_import_limits_core.sql.
-- Spec: docs/superpowers/specs/2026-12-02-pharmacy-07a-migration-tool-design.md

INSERT INTO public.platform_settings (key, value) VALUES
  ('pharmacy_import_max_rows', '1000'::jsonb),
  ('pharmacy_import_max_per_day', '5'::jsonb),
  ('pharmacy_import_max_rows_per_day', '2000'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE public.pharmacy_catalog_imports (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id           uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  user_id             uuid NOT NULL,
  file_name           text, -- extension only, same privacy rule as patient_imports.file_name
  rows_received       integer NOT NULL,
  rows_inserted       integer NOT NULL,
  rows_duplicate      integer NOT NULL,
  rows_rejected       integer NOT NULL,
  batches_past_expiry integer NOT NULL DEFAULT 0,
  cost_price_assumed  integer NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_pharmacy_catalog_imports_doctor
  ON public.pharmacy_catalog_imports (doctor_id, created_at DESC);

ALTER TABLE public.pharmacy_catalog_imports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pharmacy_catalog_imports FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.pharmacy_catalog_imports TO authenticated;

-- Written only by import_pharmacy_catalog (SECURITY DEFINER); clients can only read.
CREATE POLICY "Clinic reads own pharmacy import log" ON public.pharmacy_catalog_imports
  FOR SELECT TO authenticated
  USING (
    doctor_id = (SELECT auth.uid())
    OR COALESCE(
      (SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
      AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.manage')),
      false)
  );

-- Cosmetic parallel-run flag: only drives a UI banner, never read by any RPC's behaviour.
ALTER TABLE public.pharmacy_settings
  ADD COLUMN IF NOT EXISTS migration_mode boolean NOT NULL DEFAULT false;

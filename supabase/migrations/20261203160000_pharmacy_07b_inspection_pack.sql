-- Pharmacy Module 7b: one-click inspection pack export.
-- Records every time a clinic pulls a compliance export (what range, which format, who), so there
-- is a record of what was shown to an inspector and when. Holds no register data itself: all of
-- that comes from Module 6's get_inspection_pack(). Purely an export audit log.

CREATE TABLE public.pharmacy_compliance_export_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  exported_by uuid NOT NULL,
  from_date date NOT NULL,
  to_date date NOT NULL,
  format text NOT NULL CHECK (format IN ('pdf', 'csv')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_pharmacy_compliance_export_log_doctor
  ON public.pharmacy_compliance_export_log (doctor_id, created_at);

ALTER TABLE public.pharmacy_compliance_export_log ENABLE ROW LEVEL SECURITY;

-- Clients never write directly: only log_pharmacy_compliance_export (SECURITY DEFINER) inserts.
-- Reads: the clinic owner, or staff of THAT clinic holding pharmacy.view.
CREATE POLICY "Clinic reads its pharmacy export log" ON public.pharmacy_compliance_export_log
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) = doctor_id
    OR COALESCE(
      public.staff_doctor_id((SELECT auth.uid())) = doctor_id
      AND public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view'),
      false)
  );

REVOKE ALL ON public.pharmacy_compliance_export_log FROM PUBLIC, anon;
GRANT SELECT ON public.pharmacy_compliance_export_log TO authenticated;

CREATE OR REPLACE FUNCTION public.log_pharmacy_compliance_export(_from date, _to date, _format text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := (SELECT auth.uid());
  v_clinic uuid;
  v_id uuid;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- The clinic is the caller (owner) or, for staff, their assigned doctor. Never from the payload.
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_caller) THEN
    v_clinic := v_caller;
  ELSE
    v_clinic := public.staff_doctor_id(v_caller);
  END IF;

  IF v_clinic IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- Fail closed: the owner is always allowed; staff need pharmacy.view explicitly.
  IF NOT COALESCE(
    v_clinic = v_caller
    OR COALESCE(public.staff_has_permission(v_caller, 'pharmacy.view'), false),
    false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF _format IS NULL OR _format NOT IN ('pdf', 'csv') THEN
    RAISE EXCEPTION 'FORMAT_INVALID' USING ERRCODE = '22023';
  END IF;

  IF _from IS NULL OR _to IS NULL OR _to < _from THEN
    RAISE EXCEPTION 'RANGE_INVALID' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.pharmacy_compliance_export_log (doctor_id, exported_by, from_date, to_date, format)
  VALUES (v_clinic, v_caller, _from, _to, _format)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.log_pharmacy_compliance_export(date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_pharmacy_compliance_export(date, date, text) TO authenticated;

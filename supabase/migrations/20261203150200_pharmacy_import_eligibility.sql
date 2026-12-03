-- Pharmacy Module 7a: who may import, and for which plan. Internal helpers plus the UI summary.

-- The caller's clinic for a pharmacy import: the doctor themself, or active staff holding
-- pharmacy.manage. NULL otherwise. Never read from client input.
CREATE OR REPLACE FUNCTION public.pharmacy_import_clinic()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  d uuid;
BEGIN
  IF uid IS NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = uid) THEN RETURN uid; END IF;
  d := public.staff_doctor_id(uid);
  IF d IS NOT NULL AND COALESCE(public.staff_has_permission(uid, 'pharmacy.manage'), false) THEN RETURN d; END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.pharmacy_import_clinic() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pharmacy_import_eligible(_doctor_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles%ROWTYPE;
BEGIN
  IF _doctor_id IS NULL THEN RETURN false; END IF;
  SELECT * INTO p FROM public.profiles WHERE id = _doctor_id;
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN COALESCE(
    p.plan_tier::text IN ('pro', 'premium')
    AND p.plan_status::text = 'active'
    AND (p.plan_end IS NULL OR p.plan_end > now())
    -- The Pharmacy module itself must be enabled for the clinic (Module 4's feature flag).
    AND public.doctor_has_feature(_doctor_id, 'pharmacy'),
    false);
END;
$$;
REVOKE ALL ON FUNCTION public.pharmacy_import_eligible(uuid) FROM PUBLIC, anon, authenticated;

-- Feeds the import dialog only; the real enforcement is inside import_pharmacy_catalog.
CREATE OR REPLACE FUNCTION public.get_pharmacy_import_access()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  clinic uuid := public.pharmacy_import_clinic();
  elig boolean;
  v_imports integer;
  v_rows integer;
BEGIN
  IF clinic IS NULL THEN
    RETURN jsonb_build_object('eligible', false, 'reason', 'no_permission');
  END IF;

  elig := public.pharmacy_import_eligible(clinic);
  SELECT count(*), COALESCE(sum(rows_inserted), 0) INTO v_imports, v_rows
    FROM public.pharmacy_catalog_imports
   WHERE doctor_id = clinic AND created_at > now() - interval '24 hours';

  RETURN jsonb_build_object(
    'eligible', elig,
    'reason', CASE WHEN elig THEN 'ok' ELSE 'plan' END,
    'imports_today', v_imports,
    'rows_today', v_rows,
    'max_rows', public.platform_int_setting('pharmacy_import_max_rows', 1000),
    'max_per_day', public.platform_int_setting('pharmacy_import_max_per_day', 5),
    'max_rows_per_day', public.platform_int_setting('pharmacy_import_max_rows_per_day', 2000)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_pharmacy_import_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_import_access() TO authenticated;

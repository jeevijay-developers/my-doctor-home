-- Patient import is also open during the free trial. A doctor whose trial has not ended gets the
-- same eligibility and the same caps as Pro (patient_import_cap already treats every non-premium
-- tier as Pro). Free, expired, cancelled and a trial past trial_end are still refused, and an
-- override still wins. The trial test is the one doctor_has_live_plan() uses.
CREATE OR REPLACE FUNCTION public.patient_import_eligible(_doctor_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  o public.patient_import_overrides%ROWTYPE;
  p public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public.patient_import_overrides
   WHERE doctor_id = _doctor_id AND (until IS NULL OR until > now());
  IF FOUND THEN RETURN o.mode = 'allowed'; END IF;

  SELECT * INTO p FROM public.profiles WHERE id = _doctor_id;
  IF NOT FOUND THEN RETURN false; END IF;
  -- A trial that is still running, or a paid Pro/Premium plan. 'active' with a paid period that has
  -- already ended (the expiry job can lag) is not paid.
  RETURN COALESCE(
    (p.plan_status::text = 'trial' AND (p.trial_end IS NULL OR p.trial_end > now()))
    OR (p.plan_tier::text IN ('pro', 'premium')
        AND p.plan_status::text = 'active'
        AND (p.plan_end IS NULL OR p.plan_end > now())),
    false);
END;
$$;
REVOKE ALL ON FUNCTION public.patient_import_eligible(uuid) FROM PUBLIC, anon, authenticated;

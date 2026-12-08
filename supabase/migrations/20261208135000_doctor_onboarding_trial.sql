-- The 7-day free trial starts when the doctor FINISHES onboarding, not at signup.
--
--   * profiles.trial_end has no default any more: a new doctor has plan_status = 'trial' and trial_end = NULL
--     until onboarding_completed becomes true.
--   * A BEFORE UPDATE trigger sets trial_start = now() and trial_end = now() + default_trial_days (the existing
--     Super Admin setting platform_settings.default_trial_days, 7 today; clamped to 1..365) at that moment. It runs
--     on the server, so the browser cannot choose the dates (guard_doctor_plan_columns still refuses any client
--     write to trial_start / trial_end). It is named trg_z_* so it fires AFTER that guard.
--   * It only acts on a doctor in trial with trial_end NULL, so switching the flag again never restarts a trial,
--     and a paid or expired doctor is never touched.
--   * A doctor who has not finished onboarding must never get free premium time forever, so the three functions
--     that read "trial_end IS NULL" as "live" now count NULL as live only once onboarding is complete.
--     expire_trials() also ignores doctors who have not finished onboarding.
--
-- Changed existing functions (exact live text copied, ONLY the marked lines differ):
--   expire_trials, doctor_has_live_plan, doctor_has_premium_access, patient_import_eligible.
-- Not changed: sync_profile_trial_end (not attached to any trigger on live), send_trial_warning_notifications,
-- get_doctor_plan_details, guard_doctor_plan_columns, the payment functions.

-- 0. The trial length setting must exist (it does on live: 7). Never overwrites an existing value.
INSERT INTO public.platform_settings (key, value)
VALUES ('default_trial_days', to_jsonb(7))
ON CONFLICT (key) DO NOTHING;

-- 1. No trial end until onboarding is done
ALTER TABLE public.profiles ALTER COLUMN trial_end DROP DEFAULT;

-- 2. Start the trial when onboarding completes
CREATE OR REPLACE FUNCTION public.start_trial_on_onboarding()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_days integer;
BEGIN
  IF COALESCE(NEW.onboarding_completed, false)
     AND NOT COALESCE(OLD.onboarding_completed, false)
     AND NEW.plan_status = 'trial'
     AND NEW.trial_end IS NULL THEN
    v_days := GREATEST(1, LEAST(365, public._ps_num('default_trial_days', 7)::integer));
    NEW.trial_start := now();
    NEW.trial_end := now() + make_interval(days => v_days);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_z_start_trial_on_onboarding ON public.profiles;
CREATE TRIGGER trg_z_start_trial_on_onboarding
  BEFORE UPDATE OF onboarding_completed ON public.profiles
  FOR EACH ROW
  WHEN (NEW.onboarding_completed IS TRUE AND OLD.onboarding_completed IS DISTINCT FROM TRUE)
  EXECUTE FUNCTION public.start_trial_on_onboarding();

-- 3. expire_trials: never expire a doctor who has not finished onboarding
CREATE OR REPLACE FUNCTION public.expire_trials()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  n integer;
BEGIN
  WITH expired AS (
    UPDATE public.profiles
       SET plan_status = 'expired'
     WHERE plan_status = 'trial' AND trial_end < now()
       AND COALESCE(onboarding_completed, false)   -- CHANGED: unfinished onboarding never expires
    RETURNING id
  ), ins AS (
    INSERT INTO public.notifications (doctor_id, recipient_user_id, source_type, title, message)
    SELECT id, id, 'trial_warning', 'Your trial has ended',
      'Your free trial has ended. You have 48 hours of read-only access. Upgrade to a paid plan to keep using your dashboard.'
    FROM expired
    RETURNING 1
  )
  SELECT count(*) INTO n FROM expired;
  RETURN n;
END;
$function$;

-- 4. NULL trial_end counts as a live trial only once onboarding is complete
CREATE OR REPLACE FUNCTION public.doctor_has_live_plan(_doctor_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = _doctor_id
      AND (
        (plan_status = 'trial' AND ((trial_end IS NULL AND COALESCE(onboarding_completed, false)) OR trial_end > now()))   -- CHANGED
        OR (plan_status = 'active' AND (plan_end IS NULL OR plan_end > now() - interval '1 day'))
      )
  )
$function$;

CREATE OR REPLACE FUNCTION public.doctor_has_premium_access(_doctor_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = _doctor_id
      AND (
        (plan_status = 'trial' AND ((trial_end IS NULL AND COALESCE(onboarding_completed, false)) OR trial_end > now()))   -- CHANGED
        OR (plan_tier = 'premium' AND plan_status = 'active'
            AND (plan_end IS NULL OR plan_end > now() - interval '1 day'))
      )
  )
$function$;

CREATE OR REPLACE FUNCTION public.patient_import_eligible(_doctor_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    (p.plan_status::text = 'trial' AND ((p.trial_end IS NULL AND COALESCE(p.onboarding_completed, false)) OR p.trial_end > now()))   -- CHANGED
    OR (p.plan_tier::text IN ('pro', 'premium')
        AND p.plan_status::text = 'active'
        AND (p.plan_end IS NULL OR p.plan_end > now())),
    false);
END;
$function$;

-- 5. Existing data (all server-side, no client involved)
-- 5a. A doctor who finished onboarding but is in trial with no end would otherwise trial forever: give them
--     trial_start (or created_at) + default_trial_days. (None exist on live today; this is a safety net.)
UPDATE public.profiles
   SET trial_end = COALESCE(trial_start, created_at)
                   + make_interval(days => GREATEST(1, LEAST(365, public._ps_num('default_trial_days', 7)::integer)))
 WHERE onboarding_completed IS TRUE AND plan_status = 'trial' AND trial_end IS NULL;

-- 5b. Doctors still mid-onboarding on the free tier: the trial starts when they finish. A trial that already ran
--     out before they finished (plan_status 'expired', never paid) is given back as a fresh, not-yet-started
--     trial. Paid, cancelled (suspended) and onboarded doctors are never touched. Aborts if it would change more
--     rows than expected (live today: 2).
DO $$
DECLARE
  v_n integer;
BEGIN
  SELECT count(*) INTO v_n FROM public.profiles
   WHERE onboarding_completed IS NOT TRUE AND plan_tier = 'free' AND plan_status IN ('trial', 'expired');
  IF v_n > 10 THEN
    RAISE EXCEPTION 'Expected a handful of doctors mid-onboarding, found % - refusing to reset them', v_n;
  END IF;

  UPDATE public.profiles
     SET plan_status = 'trial', trial_end = NULL
   WHERE onboarding_completed IS NOT TRUE AND plan_tier = 'free' AND plan_status IN ('trial', 'expired');
END $$;

NOTIFY pgrst, 'reload schema';

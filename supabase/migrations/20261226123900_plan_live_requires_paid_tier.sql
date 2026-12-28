SET LOCAL lock_timeout = '5s';

-- A free plan is never a live paid plan.
--
-- doctor_has_live_plan() treated plan_status = 'active' as live whatever plan_tier was, so a clinic
-- with plan_tier = 'free' and plan_status = 'active' (a superadmin setting the tier to free, a test
-- account) got every Pro-level feature through doctor_tier_default(). The 'active' branch now also
-- needs a paid tier. The trial branch is unchanged: a running trial is live whatever the tier.
-- Same signature, volatility, SECURITY DEFINER, search_path and grants as
-- 20261208135000_doctor_onboarding_trial.sql; nothing else changes.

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
        (plan_status = 'trial' AND ((trial_end IS NULL AND COALESCE(onboarding_completed, false)) OR trial_end > now()))
        OR (plan_status = 'active'
            AND plan_tier::text IN ('pro', 'premium')   -- CHANGED: an active free plan is not a paid plan
            AND (plan_end IS NULL OR plan_end > now() - interval '1 day'))
      )
  )
$function$;

REVOKE EXECUTE ON FUNCTION public.doctor_has_live_plan(uuid) FROM PUBLIC, anon, authenticated;

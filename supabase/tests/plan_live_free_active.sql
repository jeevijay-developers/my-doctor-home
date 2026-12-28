-- doctor_has_live_plan: an active FREE plan is not live; trials and paid plans behave as before.
-- Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/plan_live_free_active.sql
BEGIN;
DO $$
DECLARE
  d uuid := gen_random_uuid();
  v_priv boolean;
  v_feat text;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (d, 'authenticated', 'authenticated', d::text || '@example.test', '{"full_name":"Dr Plan"}'::jsonb);
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = d) THEN RAISE EXCEPTION '0: no profile row'; END IF;

  -- Fixed starting point: erx_smart is an active Pro feature, launch flag on.
  UPDATE public.features SET is_active = true, default_min_tier = 'pro' WHERE key = 'erx_smart';
  UPDATE public.platform_settings SET value = 'true'::jsonb WHERE key = 'erx_smart_enabled';
  DELETE FROM public.doctor_feature_overrides WHERE doctor_id = d;
  -- Another active Pro-level feature, to show the rule is not erx-specific.
  SELECT key INTO v_feat FROM public.features
   WHERE is_active AND default_min_tier = 'pro' AND key <> 'erx_smart' ORDER BY key LIMIT 1;

  -- 1. free + active, no end: not live, Pro features off.
  UPDATE public.profiles SET plan_tier = 'free', plan_status = 'active', plan_end = NULL WHERE id = d;
  IF public.doctor_has_live_plan(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '1: free+active is live'; END IF;
  IF public.doctor_tier_default(d, 'erx_smart') IS DISTINCT FROM false THEN RAISE EXCEPTION '1: tier default on'; END IF;
  IF public.doctor_has_feature(d, 'erx_smart') IS DISTINCT FROM false THEN RAISE EXCEPTION '1: erx_smart on'; END IF;
  IF public.clinic_erx_enabled(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '1: clinic_erx_enabled on'; END IF;
  IF v_feat IS NOT NULL AND public.doctor_has_feature(d, v_feat) IS DISTINCT FROM false THEN
    RAISE EXCEPTION '1: % on for free+active', v_feat;
  END IF;
  -- free + active with a future end is not live either.
  UPDATE public.profiles SET plan_end = now() + interval '30 days' WHERE id = d;
  IF public.doctor_has_live_plan(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '1: free+active (future end) is live'; END IF;

  -- 2. pro + active: no end, future end, ended 12 h ago (1 day slack) -> live; ended 2 days ago -> not.
  UPDATE public.profiles SET plan_tier = 'pro', plan_status = 'active', plan_end = NULL WHERE id = d;
  IF public.doctor_has_live_plan(d) IS DISTINCT FROM true THEN RAISE EXCEPTION '2: pro, no end'; END IF;
  IF public.clinic_erx_enabled(d) IS DISTINCT FROM true THEN RAISE EXCEPTION '2: erx off for live pro'; END IF;
  UPDATE public.profiles SET plan_end = now() + interval '30 days' WHERE id = d;
  IF public.doctor_has_live_plan(d) IS DISTINCT FROM true THEN RAISE EXCEPTION '2: pro, future end'; END IF;
  UPDATE public.profiles SET plan_end = now() - interval '12 hours' WHERE id = d;
  IF public.doctor_has_live_plan(d) IS DISTINCT FROM true THEN RAISE EXCEPTION '2: pro, ended 12 h ago'; END IF;
  UPDATE public.profiles SET plan_end = now() - interval '2 days' WHERE id = d;
  IF public.doctor_has_live_plan(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '2: pro, ended 2 days ago'; END IF;

  -- 3. premium + active -> live.
  UPDATE public.profiles SET plan_tier = 'premium', plan_status = 'active', plan_end = now() + interval '30 days' WHERE id = d;
  IF public.doctor_has_live_plan(d) IS DISTINCT FROM true THEN RAISE EXCEPTION '3: premium'; END IF;
  UPDATE public.profiles SET plan_end = NULL WHERE id = d;
  IF public.doctor_has_live_plan(d) IS DISTINCT FROM true THEN RAISE EXCEPTION '3: premium, no end'; END IF;

  -- 4. free + trial, onboarding done, no trial_end -> live (trial branch unchanged).
  --    Onboarding is completed first, outside the trial, so the start-trial trigger leaves trial_end alone.
  UPDATE public.profiles SET plan_tier = 'free', plan_status = 'expired', plan_end = NULL, onboarding_completed = true WHERE id = d;
  UPDATE public.profiles SET plan_status = 'trial', trial_end = NULL WHERE id = d;
  IF (SELECT trial_end FROM public.profiles WHERE id = d) IS NOT NULL THEN RAISE EXCEPTION '4: setup: trial_end set'; END IF;
  IF public.doctor_has_live_plan(d) IS DISTINCT FROM true THEN RAISE EXCEPTION '4: free trial, no end'; END IF;
  IF public.clinic_erx_enabled(d) IS DISTINCT FROM true THEN RAISE EXCEPTION '4: erx off during trial'; END IF;
  UPDATE public.profiles SET trial_end = now() + interval '3 days' WHERE id = d;
  IF public.doctor_has_live_plan(d) IS DISTINCT FROM true THEN RAISE EXCEPTION '4: free trial, running'; END IF;
  UPDATE public.profiles SET trial_end = now() - interval '1 hour' WHERE id = d;
  IF public.doctor_has_live_plan(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '4: free trial, ended'; END IF;

  -- 5. free + expired -> not live.
  UPDATE public.profiles SET plan_tier = 'free', plan_status = 'expired', trial_end = NULL, plan_end = NULL WHERE id = d;
  IF public.doctor_has_live_plan(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '5: free+expired'; END IF;

  -- 6. Unknown doctor -> not live.
  IF public.doctor_has_live_plan(gen_random_uuid()) IS DISTINCT FROM false THEN RAISE EXCEPTION '6: stranger live'; END IF;

  -- 7. Grants unchanged: signed-in users and anon cannot call it directly.
  IF has_function_privilege('authenticated', 'public.doctor_has_live_plan(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.doctor_has_live_plan(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '7: doctor_has_live_plan is callable by clients';
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_priv := false;
  BEGIN
    PERFORM public.doctor_has_live_plan(d);
  EXCEPTION WHEN insufficient_privilege THEN v_priv := true;
  END;
  RESET ROLE;
  IF NOT v_priv THEN RAISE EXCEPTION '7: authenticated can call doctor_has_live_plan'; END IF;

  -- 8. Shape unchanged: SQL, STABLE, SECURITY DEFINER, search_path public.
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
     WHERE p.oid = 'public.doctor_has_live_plan(uuid)'::regprocedure
       AND l.lanname = 'sql' AND p.provolatile = 's' AND p.prosecdef
       AND p.proconfig @> ARRAY['search_path=public']) THEN
    RAISE EXCEPTION '8: function attributes changed';
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

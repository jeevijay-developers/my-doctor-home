-- Smart prescribing flag: clinic_erx_enabled (launch flag, override, inactive feature) and
-- set_erx_settings (who may call it, validation, audit). Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/01_feature_flag.sql
BEGIN;
DO $$
DECLARE
  d        uuid := gen_random_uuid();   -- clinic owner
  sa       uuid := gen_random_uuid();   -- platform owner
  tm_yes   uuid := gen_random_uuid();   -- team member with flags.manage
  tm_no    uuid := gen_random_uuid();   -- team member without it
  stranger uuid := gen_random_uuid();   -- signed in, no account rows
  u uuid;
  bad jsonb;
  r jsonb;
  v_on boolean;
  v_priv boolean;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Erx"}'::jsonb
    FROM unnest(ARRAY[d, sa, tm_yes, tm_no]) AS x;
  DELETE FROM public.profiles WHERE id IN (sa, tm_yes, tm_no);
  UPDATE public.profiles SET plan_tier = 'pro', plan_status = 'active', plan_end = now() + interval '30 days' WHERE id = d;
  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  INSERT INTO public.superadmin_team_members (id, name, phone, status, permissions, created_by) VALUES
    (tm_yes, 'Erx Yes', '+1594' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.manage": true}'::jsonb, sa),
    (tm_no,  'Erx No',  '+1594' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.view": true}'::jsonb, sa);

  -- 1. The rows the migration adds.
  IF NOT EXISTS (SELECT 1 FROM public.features WHERE key = 'erx_smart' AND label = 'Smart prescribing') THEN
    RAISE EXCEPTION '1: feature row missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.platform_settings WHERE key = 'erx_smart_enabled' AND jsonb_typeof(value) = 'boolean') THEN
    RAISE EXCEPTION '1: launch flag missing';
  END IF;

  -- Fixed starting point whatever production currently has.
  UPDATE public.features SET is_active = true, default_min_tier = 'pro' WHERE key = 'erx_smart';
  UPDATE public.platform_settings SET value = 'false'::jsonb WHERE key = 'erx_smart_enabled';

  -- 2. Launch flag off / on.
  IF public.clinic_erx_enabled(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '2: on while the setting is off'; END IF;
  UPDATE public.platform_settings SET value = 'true'::jsonb WHERE key = 'erx_smart_enabled';
  IF public.clinic_erx_enabled(d) IS DISTINCT FROM true THEN RAISE EXCEPTION '2: off while the setting is on'; END IF;

  -- 3. An inactive feature is off for everyone.
  UPDATE public.features SET is_active = false WHERE key = 'erx_smart';
  IF public.clinic_erx_enabled(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '3: on while the feature is inactive'; END IF;
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';

  -- 4. Overrides: pilot on with the setting off; expired does nothing; a block beats the setting.
  UPDATE public.platform_settings SET value = 'false'::jsonb WHERE key = 'erx_smart_enabled';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, reason, granted_by)
  VALUES (d, 'erx_smart', true, 'pilot', sa);
  IF public.clinic_erx_enabled(d) IS DISTINCT FROM true THEN RAISE EXCEPTION '4: override did not enable'; END IF;
  UPDATE public.features SET is_active = false WHERE key = 'erx_smart';
  IF public.clinic_erx_enabled(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '4: override beat an inactive feature'; END IF;
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  UPDATE public.doctor_feature_overrides SET expires_at = now() - interval '1 day' WHERE doctor_id = d AND feature_key = 'erx_smart';
  IF public.clinic_erx_enabled(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '4: expired override still on'; END IF;
  UPDATE public.doctor_feature_overrides SET enabled = false, expires_at = NULL WHERE doctor_id = d AND feature_key = 'erx_smart';
  UPDATE public.platform_settings SET value = 'true'::jsonb WHERE key = 'erx_smart_enabled';
  IF public.clinic_erx_enabled(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '4: blocked clinic is on'; END IF;
  DELETE FROM public.doctor_feature_overrides WHERE doctor_id = d AND feature_key = 'erx_smart';
  UPDATE public.platform_settings SET value = 'false'::jsonb WHERE key = 'erx_smart_enabled';

  -- 5. Refused callers change nothing: clinic owner, team member without the key, stranger, anon.
  FOREACH u IN ARRAY ARRAY[d, tm_no, stranger] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    r := public.set_erx_settings('{"erx_smart_enabled": true}'::jsonb);
    RESET ROLE;
    IF r IS DISTINCT FROM jsonb_build_object('ok', false, 'error', 'FORBIDDEN') THEN RAISE EXCEPTION '5: % not refused: %', u, r; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  v_priv := false;
  BEGIN
    r := public.set_erx_settings('{"erx_smart_enabled": true}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_priv := true;
  END;
  RESET ROLE;
  IF NOT v_priv THEN RAISE EXCEPTION '5: anon can call set_erx_settings'; END IF;
  SET LOCAL ROLE anon;
  v_priv := false;
  BEGIN
    v_on := public.clinic_erx_enabled(d);
  EXCEPTION WHEN insufficient_privilege THEN v_priv := true;
  END;
  RESET ROLE;
  IF NOT v_priv THEN RAISE EXCEPTION '5: anon can call clinic_erx_enabled'; END IF;
  IF (SELECT value FROM public.platform_settings WHERE key = 'erx_smart_enabled') <> 'false'::jsonb THEN
    RAISE EXCEPTION '5: a refused caller changed the setting';
  END IF;

  -- 6. The platform owner: invalid input is refused whole, a boolean flips the switch.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  FOREACH bad IN ARRAY ARRAY['{"x": true}', '{"erx_smart_enabled": "yes"}', '{"erx_smart_enabled": null}',
                             '{"erx_smart_enabled": true, "x": true}', '[true]', 'null']::jsonb[] LOOP
    SET LOCAL ROLE authenticated;
    r := public.set_erx_settings(bad);
    RESET ROLE;
    IF r IS DISTINCT FROM jsonb_build_object('ok', false, 'error', 'INVALID_VALUE') THEN RAISE EXCEPTION '6: % accepted: %', bad, r; END IF;
  END LOOP;
  SET LOCAL ROLE authenticated;
  r := public.set_erx_settings(NULL);
  RESET ROLE;
  IF r->>'error' IS DISTINCT FROM 'INVALID_VALUE' THEN RAISE EXCEPTION '6: NULL accepted: %', r; END IF;
  IF (SELECT value FROM public.platform_settings WHERE key = 'erx_smart_enabled') <> 'false'::jsonb THEN
    RAISE EXCEPTION '6: invalid input changed the setting';
  END IF;

  SET LOCAL ROLE authenticated;
  r := public.set_erx_settings('{"erx_smart_enabled": true}'::jsonb);
  v_on := public.clinic_erx_enabled(d);
  RESET ROLE;
  IF r IS DISTINCT FROM jsonb_build_object('ok', true) THEN RAISE EXCEPTION '6: owner refused: %', r; END IF;
  IF v_on IS DISTINCT FROM true THEN RAISE EXCEPTION '6: the clinic did not follow the setting'; END IF;

  -- 7. Audited once with the actor; saving the same value again adds nothing.
  SET LOCAL ROLE authenticated;
  r := public.set_erx_settings('{"erx_smart_enabled": true}'::jsonb);
  RESET ROLE;
  IF r IS DISTINCT FROM jsonb_build_object('ok', true) THEN RAISE EXCEPTION '7: no-op refused: %', r; END IF;
  IF (SELECT count(*) FROM public.admin_audit_log
       WHERE admin_user_id = sa AND action = 'platform_setting_changed'
         AND details = '{"key": "erx_smart_enabled", "old": false, "new": true}'::jsonb) <> 1 THEN
    RAISE EXCEPTION '7: expected exactly one audit row';
  END IF;

  -- 8. A team member with flags.manage can switch it off again.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', tm_yes, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.set_erx_settings('{"erx_smart_enabled": false}'::jsonb);
  RESET ROLE;
  IF r IS DISTINCT FROM jsonb_build_object('ok', true) THEN RAISE EXCEPTION '8: team member refused: %', r; END IF;
  IF public.clinic_erx_enabled(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '8: still on'; END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

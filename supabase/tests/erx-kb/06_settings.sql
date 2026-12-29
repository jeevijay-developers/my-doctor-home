-- Switches: clinic_kb_suggestions_enabled, set_erx_kb_settings (owner only, audited), set_erx_clinic_prefs (clinic owner only).
-- Rolled back; prints 'pass'. Synthetic Zzkb data only.
--   npx supabase db query --linked -f supabase/tests/erx-kb/06_settings.sql
BEGIN;
DO $$
DECLARE
  d        uuid := gen_random_uuid();   -- clinic owner
  d2       uuid := gen_random_uuid();   -- owner of another clinic
  s_staff  uuid := gen_random_uuid();   -- staff of d
  sa       uuid := gen_random_uuid();   -- platform owner
  tm_view  uuid := gen_random_uuid();   -- team member with flags.view
  tm_man   uuid := gen_random_uuid();   -- team member with flags.manage (and view)
  stranger uuid := gen_random_uuid();   -- signed in, no account rows
  u uuid; bad jsonb; r jsonb; n int; denied boolean; code text;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Zzkb"}'::jsonb
    FROM unnest(ARRAY[d, d2]) AS x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[s_staff, sa, tm_view, tm_man, stranger]) AS x;
  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  INSERT INTO public.superadmin_team_members (id, name, phone, status, permissions, created_by) VALUES
    (tm_view, 'Zzkb View', '+1594' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.view": true}'::jsonb, sa),
    (tm_man,  'Zzkb Manage', '+1595' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.view": true, "flags.manage": true}'::jsonb, sa);
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (s_staff, d, 'St', 's-' || s_staff, '+1151' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true, "prescriptions.create": true, "prescriptions.edit": true}', d, 'active');
  INSERT INTO public.kb_sources (code, title, publisher, licence, attribution, commercial_use_ok)
  VALUES ('zzkb_src', 'Zzkb list', 'Zzkb', 'none', 'Zzkb', true);

  -- 1. What ships. In a dry run the setting was inserted in this transaction, so its default can be seen.
  IF NOT EXISTS (SELECT 1 FROM public.features WHERE key = 'erx_kb' AND default_min_tier = 'pro' AND NOT is_requestable) THEN
    RAISE EXCEPTION '1: feature row';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.platform_settings WHERE key = 'erx_kb_suggestions_enabled'
                  AND jsonb_typeof(value) = 'boolean' AND (updated_at <> now() OR value = 'false'::jsonb)) THEN
    RAISE EXCEPTION '1: the switch is missing or does not start off';
  END IF;

  -- Fixed starting point whatever production currently has.
  UPDATE public.features SET is_active = true WHERE key IN ('erx_smart', 'erx_kb');
  UPDATE public.platform_settings SET value = 'true'::jsonb WHERE key = 'erx_smart_enabled';
  UPDATE public.platform_settings SET value = 'false'::jsonb WHERE key = 'erx_kb_suggestions_enabled';
  UPDATE public.profiles SET plan_tier = 'pro', plan_status = 'active', plan_end = now() + interval '30 days' WHERE id IN (d, d2);
  IF NOT public.clinic_erx_enabled(d) THEN RAISE EXCEPTION 'setup: smart prescribing is off'; END IF;

  -- 2. Off by default; a pilot turns it on for one clinic; an expired pilot does not.
  IF public.clinic_kb_suggestions_enabled(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '2: on by default'; END IF;
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, reason, granted_by) VALUES (d, 'erx_kb', true, 'pilot', sa);
  IF NOT public.clinic_kb_suggestions_enabled(d) OR public.clinic_kb_suggestions_enabled(d2) THEN RAISE EXCEPTION '2: pilot'; END IF;
  UPDATE public.platform_settings SET value = 'false'::jsonb WHERE key = 'erx_smart_enabled';
  IF public.clinic_kb_suggestions_enabled(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '2: on without smart prescribing'; END IF;
  UPDATE public.platform_settings SET value = 'true'::jsonb WHERE key = 'erx_smart_enabled';
  UPDATE public.doctor_feature_overrides SET expires_at = now() - interval '1 day' WHERE doctor_id = d AND feature_key = 'erx_kb';
  IF public.clinic_kb_suggestions_enabled(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '2: expired pilot'; END IF;

  -- 3. Only the platform owner may flip the switch, through the function or the table.
  FOREACH u IN ARRAY ARRAY[d, s_staff, tm_view, tm_man, stranger] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    r := public.set_erx_kb_settings('{"erx_kb_suggestions_enabled": true}');
    UPDATE public.platform_settings SET value = 'true'::jsonb WHERE key = 'erx_kb_suggestions_enabled';
    GET DIAGNOSTICS n = ROW_COUNT;
    DELETE FROM public.platform_settings WHERE key = 'erx_kb_suggestions_enabled';
    RESET ROLE;
    IF r IS DISTINCT FROM '{"ok":false,"error":"FORBIDDEN"}'::jsonb OR n <> 0
       OR (SELECT value FROM public.platform_settings WHERE key = 'erx_kb_suggestions_enabled') IS DISTINCT FROM 'false'::jsonb THEN
      RAISE EXCEPTION '3: % changed the switch (%, %)', u, r, n;
    END IF;
  END LOOP;
  -- A missing row cannot be added by a team member either; their other settings still save.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', tm_man, 'role', 'authenticated')::text, true);
  DELETE FROM public.platform_settings WHERE key = 'erx_kb_suggestions_enabled';
  denied := false;
  SET LOCAL ROLE authenticated;
  BEGIN INSERT INTO public.platform_settings (key, value) VALUES ('erx_kb_suggestions_enabled', 'true');
  EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
  INSERT INTO public.platform_settings (key, value) VALUES ('zzkb_other', '1');
  UPDATE public.platform_settings SET value = '2' WHERE key = 'zzkb_other';
  GET DIAGNOSTICS n = ROW_COUNT;
  RESET ROLE;
  IF NOT denied OR n <> 1 THEN RAISE EXCEPTION '3: team member insert (% / %)', denied, n; END IF;
  INSERT INTO public.platform_settings (key, value) VALUES ('erx_kb_suggestions_enabled', 'false');

  -- 4. The owner: only this key, a real boolean.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  FOREACH bad IN ARRAY ARRAY[NULL, 'null', '[true]', '{}', '{"x": true}', '{"erx_kb_suggestions_enabled": "true"}', '{"erx_kb_suggestions_enabled": null}',
                             '{"erx_kb_suggestions_enabled": true, "erx_smart_enabled": false}']::jsonb[] LOOP
    SET LOCAL ROLE authenticated;
    r := public.set_erx_kb_settings(bad);
    RESET ROLE;
    IF r IS DISTINCT FROM '{"ok":false,"error":"INVALID_VALUE"}'::jsonb THEN RAISE EXCEPTION '4: % gave %', bad, r; END IF;
  END LOOP;
  SET LOCAL ROLE authenticated;
  r := public.set_erx_kb_settings('{"erx_kb_suggestions_enabled": true}');
  r := public.set_erx_kb_settings('{"erx_kb_suggestions_enabled": true}');
  RESET ROLE;
  IF r IS DISTINCT FROM '{"ok":true}'::jsonb OR NOT public.clinic_kb_suggestions_enabled(d2) THEN RAISE EXCEPTION '4: not switched on: %', r; END IF;

  -- 5. Audited once with the actor (the second save changed nothing), and a direct write by the owner too.
  IF (SELECT count(*) FROM public.admin_audit_log WHERE admin_user_id = sa AND action = 'platform_setting_changed'
       AND details = '{"key":"erx_kb_suggestions_enabled","old":false,"new":true}'::jsonb) <> 1 THEN RAISE EXCEPTION '5: audit'; END IF;
  SET LOCAL ROLE authenticated;
  UPDATE public.platform_settings SET value = 'false' WHERE key = 'erx_kb_suggestions_enabled';
  RESET ROLE;
  IF (SELECT count(*) FROM public.admin_audit_log WHERE admin_user_id = sa AND action = 'platform_setting_changed'
       AND details = '{"key":"erx_kb_suggestions_enabled","old":true,"new":false}'::jsonb) <> 1 THEN RAISE EXCEPTION '5: direct write audit'; END IF;
  UPDATE public.platform_settings SET value = 'true' WHERE key = 'erx_kb_suggestions_enabled';

  -- 6. A clinic that is blocked, or an inactive feature, stays off although the switch is on.
  UPDATE public.doctor_feature_overrides SET enabled = false, expires_at = NULL WHERE doctor_id = d AND feature_key = 'erx_kb';
  IF public.clinic_kb_suggestions_enabled(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '6: blocked clinic is on'; END IF;
  DELETE FROM public.doctor_feature_overrides WHERE doctor_id = d AND feature_key = 'erx_kb';
  UPDATE public.features SET is_active = false WHERE key = 'erx_kb';
  IF public.clinic_kb_suggestions_enabled(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '6: inactive feature is on'; END IF;
  UPDATE public.features SET is_active = true WHERE key = 'erx_kb';
  IF public.clinic_kb_suggestions_enabled(d) IS DISTINCT FROM true THEN RAISE EXCEPTION '6: should be on again'; END IF;

  -- 7. The clinic's opt-out: its owner only, its own clinic only.
  FOREACH u IN ARRAY ARRAY[s_staff, tm_man, stranger] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    code := NULL;
    BEGIN PERFORM public.set_erx_clinic_prefs(false); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
    RESET ROLE;
    IF code IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '7: % got %', u, code; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.erx_clinic_prefs WHERE doctor_id IN (d, s_staff, tm_man, stranger)) THEN RAISE EXCEPTION '7: a refused caller wrote'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  code := NULL;
  BEGIN PERFORM public.set_erx_clinic_prefs(NULL); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
  RESET ROLE;
  IF code IS DISTINCT FROM 'INVALID_VALUE' THEN RAISE EXCEPTION '7: NULL gave %', code; END IF;
  SET LOCAL ROLE authenticated;
  PERFORM public.set_erx_clinic_prefs(false);
  RESET ROLE;
  IF public.clinic_kb_suggestions_enabled(d) OR NOT public.clinic_kb_suggestions_enabled(d2) THEN
    RAISE EXCEPTION '7: opt-out';
  END IF;
  SET LOCAL ROLE authenticated;
  PERFORM public.set_erx_clinic_prefs(true);
  RESET ROLE;
  IF NOT public.clinic_kb_suggestions_enabled(d) OR (SELECT updated_by FROM public.erx_clinic_prefs WHERE doctor_id = d) IS DISTINCT FROM d THEN
    RAISE EXCEPTION '7: opting in again';
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

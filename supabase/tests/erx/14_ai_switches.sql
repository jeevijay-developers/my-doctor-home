-- AI helper switches (20261226065700_erx_ai_switches.sql): platform switch, clinic switch and clinic_erx_ai_enabled.
-- Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/14_ai_switches.sql
BEGIN;

-- Runs a statement returning one value with the given database role and user; returns the value or the error text.
CREATE FUNCTION pg_temp.val_as(_role text, _uid uuid, _sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE res text;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('sub', _uid, 'role', _role))::text, true);
  EXECUTE format('SET LOCAL ROLE %I', _role);
  BEGIN
    EXECUTE _sql INTO res;
  EXCEPTION WHEN insufficient_privilege THEN res := 'denied';
            WHEN OTHERS THEN res := SQLERRM;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN res;
END $f$;

-- 'ok' or the error code of one of the two setters.
CREATE FUNCTION pg_temp.set_as(_uid uuid, _fn text, _on boolean) RETURNS text LANGUAGE sql AS $f$
  SELECT pg_temp.val_as('authenticated', _uid,
    format('SELECT CASE WHEN (r->>''ok'')::boolean THEN ''ok'' ELSE r->>''error'' END FROM public.%I(%L::boolean) AS r', _fn, _on))
$f$;

-- What the check answers a signed-in user, with or without naming a clinic.
CREATE FUNCTION pg_temp.ai_as(_uid uuid, _clinic uuid DEFAULT NULL) RETURNS text LANGUAGE sql AS $f$
  SELECT pg_temp.val_as('authenticated', _uid,
    CASE WHEN _clinic IS NULL THEN 'SELECT public.clinic_erx_ai_enabled()'
         ELSE format('SELECT public.clinic_erx_ai_enabled(%L)', _clinic) END)
$f$;

CREATE FUNCTION pg_temp.add_user(_meta jsonb) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE u uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (u, 'authenticated', 'authenticated', u::text || '@example.test', _meta);
  RETURN u;
END $f$;

CREATE FUNCTION pg_temp.add_staff(_clinic uuid, _practitioner uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE u uuid := pg_temp.add_user('{"account_type":"staff"}');
BEGIN
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (u, _clinic, 'AI Staff', 'ai-' || u, '+1597' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"prescriptions.view": true, "prescriptions.create": true, "prescriptions.edit": true, "settings.manage": true}',
          _clinic, 'active');
  IF _practitioner IS NOT NULL THEN
    UPDATE public.staff_members SET role = 'doctor', practitioner_id = _practitioner WHERE id = u;
    UPDATE public.practitioners SET user_id = u WHERE id = _practitioner;
  END IF;
  RETURN u;
END $f$;

DO $$
DECLARE
  d        uuid := pg_temp.add_user('{"full_name":"Dr Owner"}');   -- clinic under test
  o        uuid := pg_temp.add_user('{"full_name":"Dr Other"}');   -- another clinic
  sa       uuid := pg_temp.add_user('{"full_name":"Platform"}');   -- platform owner
  tm_yes   uuid := pg_temp.add_user('{"full_name":"Team Yes"}');   -- team member with flags.manage
  tm_no    uuid := pg_temp.add_user('{"full_name":"Team No"}');    -- team member without it
  stranger uuid := pg_temp.add_user('{"account_type":"staff"}');   -- signed in, belongs to no clinic
  pb uuid; ub uuid; staff uuid; gone uuid; other_staff uuid;
  u uuid; t text; v jsonb; n int;
BEGIN
  -- ---- 1. As shipped: the platform switch is off until somebody (audited) turns it on ----
  SELECT value INTO v FROM public.platform_settings WHERE key = 'erx_ai_enabled';
  IF v IS NULL THEN RAISE EXCEPTION '1: platform switch missing'; END IF;
  IF v <> 'false'::jsonb AND NOT EXISTS (
    SELECT 1 FROM public.admin_audit_log WHERE action = 'platform_setting_changed'
       AND details->>'key' = 'erx_ai_enabled' AND details->'new' = v) THEN
    RAISE EXCEPTION '1: platform switch is % without anybody having changed it', v;
  END IF;

  -- ---- setup ----
  DELETE FROM public.profiles WHERE id IN (sa, tm_yes, tm_no, stranger);
  UPDATE public.profiles SET plan_tier = 'premium', plan_status = 'active', plan_end = now() + interval '30 days'
   WHERE id IN (d, o);
  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  INSERT INTO public.superadmin_team_members (id, name, phone, status, permissions, created_by) VALUES
    (tm_yes, 'AI Yes', '+1596' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.manage": true}'::jsonb, sa),
    (tm_no,  'AI No',  '+1596' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.view": true}'::jsonb, sa);
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, reason, granted_by) VALUES
    (d, 'multi_doctor', true, 'test', sa), (d, 'erx_smart', true, 'test', sa), (o, 'erx_smart', true, 'test', sa);
  INSERT INTO public.clinic_doctor_seats (doctor_id, extra_seats, reason) VALUES (d, 2, 'test');
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr B', 'dr-b-ai') RETURNING id INTO pb;
  ub := pg_temp.add_staff(d, pb);
  staff := pg_temp.add_staff(d);
  gone := pg_temp.add_staff(d);
  UPDATE public.staff_members SET status = 'inactive' WHERE id = gone;
  other_staff := pg_temp.add_staff(o);
  UPDATE public.platform_settings SET value = 'false'::jsonb WHERE key = 'erx_ai_enabled';

  -- ---- 2. A new clinic is off, and smart prescribing alone turns nothing on ----
  IF EXISTS (SELECT 1 FROM public.erx_ai_clinic_settings WHERE doctor_id IN (d, o)) THEN
    RAISE EXCEPTION '2: a new clinic already has a switch row';
  END IF;
  IF public.clinic_erx_enabled(d) IS DISTINCT FROM true THEN RAISE EXCEPTION '2: setup, smart prescribing is off'; END IF;
  IF public.clinic_erx_ai_enabled(d) IS DISTINCT FROM false THEN RAISE EXCEPTION '2: on by default'; END IF;

  -- ---- 3. Platform switch: refused callers change nothing ----
  FOREACH u IN ARRAY ARRAY[d, staff, ub, tm_no, stranger] LOOP
    t := pg_temp.set_as(u, 'set_erx_ai_platform', true);
    IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '3: % not refused: %', u, t; END IF;
  END LOOP;
  t := pg_temp.val_as('anon', NULL, 'SELECT public.set_erx_ai_platform(true)');
  IF t IS DISTINCT FROM 'denied' THEN RAISE EXCEPTION '3: anon can call set_erx_ai_platform: %', t; END IF;
  -- The table itself refuses them too.
  FOREACH u IN ARRAY ARRAY[d, tm_no] LOOP
    t := pg_temp.val_as('authenticated', u,
      'WITH w AS (UPDATE public.platform_settings SET value = ''true''::jsonb WHERE key = ''erx_ai_enabled'' RETURNING 1) SELECT count(*) FROM w');
    IF t NOT IN ('0', 'denied') THEN RAISE EXCEPTION '3: % wrote the platform switch directly: %', u, t; END IF;
  END LOOP;
  IF (SELECT value FROM public.platform_settings WHERE key = 'erx_ai_enabled') <> 'false'::jsonb THEN
    RAISE EXCEPTION '3: a refused caller changed the platform switch';
  END IF;

  -- ---- 4. Clinic switch: only the owner; a refused caller writes no row for any clinic ----
  FOREACH u IN ARRAY ARRAY[staff, ub, gone, other_staff, tm_yes, sa, stranger] LOOP
    t := pg_temp.set_as(u, 'set_erx_ai_clinic', true);
    IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '4: % not refused: %', u, t; END IF;
  END LOOP;
  t := pg_temp.val_as('anon', NULL, 'SELECT public.set_erx_ai_clinic(true)');
  IF t IS DISTINCT FROM 'denied' THEN RAISE EXCEPTION '4: anon can call set_erx_ai_clinic: %', t; END IF;
  SELECT count(*) INTO n FROM public.erx_ai_clinic_settings WHERE doctor_id IN (d, o, staff, ub, gone, other_staff, tm_yes, sa, stranger);
  IF n <> 0 THEN RAISE EXCEPTION '4: a refused caller wrote % row(s)', n; END IF;
  t := pg_temp.set_as(d, 'set_erx_ai_clinic', NULL);
  IF t IS DISTINCT FROM 'INVALID_VALUE' THEN RAISE EXCEPTION '4: NULL accepted: %', t; END IF;

  -- ---- 5. Clinic on, platform off = off ----
  t := pg_temp.set_as(d, 'set_erx_ai_clinic', true);
  IF t IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION '5: owner refused: %', t; END IF;
  IF NOT (SELECT enabled FROM public.erx_ai_clinic_settings WHERE doctor_id = d) THEN RAISE EXCEPTION '5: not saved'; END IF;
  IF pg_temp.ai_as(d) IS DISTINCT FROM 'false' THEN RAISE EXCEPTION '5: on while the platform switch is off'; END IF;

  -- ---- 6. All three on = on, for everyone who works in the clinic ----
  t := pg_temp.set_as(sa, 'set_erx_ai_platform', NULL);
  IF t IS DISTINCT FROM 'INVALID_VALUE' THEN RAISE EXCEPTION '6: NULL accepted: %', t; END IF;
  t := pg_temp.set_as(sa, 'set_erx_ai_platform', true);
  IF t IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION '6: platform owner refused: %', t; END IF;
  FOREACH u IN ARRAY ARRAY[d, staff, ub] LOOP
    IF pg_temp.ai_as(u) IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '6: off for % with all three on', u; END IF;
    IF pg_temp.ai_as(u, d) IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '6: off for % naming its own clinic', u; END IF;
  END LOOP;
  t := pg_temp.val_as('service_role', NULL, format('SELECT public.clinic_erx_ai_enabled(%L)', d));
  IF t IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '6: the service role got %', t; END IF;

  -- ---- 7. The platform switch is audited once with the actor; the same value again adds nothing ----
  t := pg_temp.set_as(sa, 'set_erx_ai_platform', true);
  IF t IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION '7: no-op refused: %', t; END IF;
  SELECT count(*) INTO n FROM public.admin_audit_log
   WHERE admin_user_id = sa AND action = 'platform_setting_changed'
     AND details = '{"key": "erx_ai_enabled", "old": false, "new": true}'::jsonb;
  IF n <> 1 THEN RAISE EXCEPTION '7: expected one audit row, got %', n; END IF;

  -- ---- 8. Another clinic: its own switch counts, this clinic's does not, and neither sees the other ----
  IF pg_temp.ai_as(o) IS DISTINCT FROM 'false' OR pg_temp.ai_as(other_staff) IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION '8: clinic d''s switch turned clinic o on';
  END IF;
  IF pg_temp.ai_as(o, d) IS DISTINCT FROM 'false' OR pg_temp.ai_as(other_staff, d) IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION '8: another clinic was told about clinic d';
  END IF;
  t := pg_temp.set_as(o, 'set_erx_ai_clinic', false);
  IF t IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION '8: other owner refused: %', t; END IF;
  IF pg_temp.ai_as(d) IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '8: clinic o switched clinic d off'; END IF;

  -- ---- 9. Strangers, former staff, unknown clinics and a missing clinic id fail closed ----
  FOREACH u IN ARRAY ARRAY[stranger, gone, sa, tm_yes] LOOP
    IF pg_temp.ai_as(u) IS DISTINCT FROM 'false' OR pg_temp.ai_as(u, d) IS DISTINCT FROM 'false' THEN
      RAISE EXCEPTION '9: % was not answered false', u;
    END IF;
  END LOOP;
  t := pg_temp.val_as('anon', NULL, format('SELECT public.clinic_erx_ai_enabled(%L)', d));
  IF t IS DISTINCT FROM 'denied' THEN RAISE EXCEPTION '9: anon can call the check: %', t; END IF;
  t := pg_temp.val_as('authenticated', NULL, format('SELECT public.clinic_erx_ai_enabled(%L)', d));
  IF t IS DISTINCT FROM 'false' THEN RAISE EXCEPTION '9: a session without a user got %', t; END IF;
  t := pg_temp.val_as('service_role', NULL, 'SELECT public.clinic_erx_ai_enabled()');
  IF t IS DISTINCT FROM 'false' THEN RAISE EXCEPTION '9: no clinic gave %', t; END IF;
  t := pg_temp.val_as('service_role', NULL, format('SELECT public.clinic_erx_ai_enabled(%L)', gen_random_uuid()));
  IF t IS DISTINCT FROM 'false' THEN RAISE EXCEPTION '9: an unknown clinic gave %', t; END IF;

  -- ---- 10. The table: the owner reads only its own row, and no client can write it ----
  t := pg_temp.val_as('authenticated', d, 'SELECT string_agg(doctor_id::text, '','') FROM public.erx_ai_clinic_settings');
  IF t IS DISTINCT FROM d::text THEN RAISE EXCEPTION '10: the owner reads %', t; END IF;
  FOREACH u IN ARRAY ARRAY[staff, ub, stranger] LOOP
    t := pg_temp.val_as('authenticated', u, 'SELECT count(*) FROM public.erx_ai_clinic_settings');
    IF t IS DISTINCT FROM '0' THEN RAISE EXCEPTION '10: % reads % row(s)', u, t; END IF;
  END LOOP;
  t := pg_temp.val_as('anon', NULL, 'SELECT count(*) FROM public.erx_ai_clinic_settings');
  IF t IS DISTINCT FROM 'denied' THEN RAISE EXCEPTION '10: anon reads the table: %', t; END IF;
  FOREACH u IN ARRAY ARRAY[d, staff] LOOP
    t := pg_temp.val_as('authenticated', u, format('INSERT INTO public.erx_ai_clinic_settings (doctor_id, enabled) VALUES (%L, true) RETURNING 1', u));
    IF t IS DISTINCT FROM 'denied' THEN RAISE EXCEPTION '10: % can insert: %', u, t; END IF;
    t := pg_temp.val_as('authenticated', u, 'UPDATE public.erx_ai_clinic_settings SET enabled = false RETURNING 1');
    IF t IS DISTINCT FROM 'denied' THEN RAISE EXCEPTION '10: % can update: %', u, t; END IF;
    t := pg_temp.val_as('authenticated', u, 'DELETE FROM public.erx_ai_clinic_settings RETURNING 1');
    IF t IS DISTINCT FROM 'denied' THEN RAISE EXCEPTION '10: % can delete: %', u, t; END IF;
  END LOOP;

  -- ---- 11. From all on, each switch alone turns it off (and back on) ----
  UPDATE public.doctor_feature_overrides SET enabled = false WHERE doctor_id = d AND feature_key = 'erx_smart';
  IF pg_temp.ai_as(d) IS DISTINCT FROM 'false' THEN RAISE EXCEPTION '11: on without smart prescribing'; END IF;
  UPDATE public.doctor_feature_overrides SET enabled = true WHERE doctor_id = d AND feature_key = 'erx_smart';
  IF pg_temp.ai_as(d) IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '11: smart prescribing did not restore it'; END IF;

  t := pg_temp.set_as(d, 'set_erx_ai_clinic', false);
  IF t IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION '11: owner cannot switch off: %', t; END IF;
  IF pg_temp.ai_as(d) IS DISTINCT FROM 'false' THEN RAISE EXCEPTION '11: on with the clinic switch off'; END IF;
  t := pg_temp.set_as(d, 'set_erx_ai_clinic', true);
  IF pg_temp.ai_as(d) IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '11: the clinic switch did not restore it'; END IF;

  t := pg_temp.set_as(tm_yes, 'set_erx_ai_platform', false);
  IF t IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION '11: team member with flags.manage refused: %', t; END IF;
  IF pg_temp.ai_as(d) IS DISTINCT FROM 'false' THEN RAISE EXCEPTION '11: on with the platform switch off'; END IF;

  -- ---- 12. A missing platform row is off, and the setter creates it again ----
  DELETE FROM public.platform_settings WHERE key = 'erx_ai_enabled';
  IF pg_temp.ai_as(d) IS DISTINCT FROM 'false' THEN RAISE EXCEPTION '12: on without a platform row'; END IF;
  t := pg_temp.set_as(sa, 'set_erx_ai_platform', true);
  IF t IS DISTINCT FROM 'ok' OR pg_temp.ai_as(d) IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '12: not created again: %', t; END IF;

  -- ---- 13. The switch goes with the clinic ----
  DELETE FROM public.profiles WHERE id = o;
  IF EXISTS (SELECT 1 FROM public.erx_ai_clinic_settings WHERE doctor_id = o) THEN
    RAISE EXCEPTION '13: the row outlived its clinic';
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

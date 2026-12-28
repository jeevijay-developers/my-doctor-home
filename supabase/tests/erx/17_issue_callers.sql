-- issue_prescription: whoever may view, write or dispense a prescription of the clinic can issue it;
-- everyone else is refused, and amending keeps its stricter rule.
-- Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/17_issue_callers.sql
BEGIN;

-- Runs a statement returning one value as a signed-in user; returns the value or the error text.
CREATE FUNCTION pg_temp.val_as(_uid uuid, _sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE res text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE _sql INTO res;
  EXCEPTION WHEN insufficient_privilege THEN res := 'denied';
            WHEN OTHERS THEN res := SQLERRM;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN res;
END $f$;

CREATE FUNCTION pg_temp.issue_as(_uid uuid, _rx uuid) RETURNS text LANGUAGE sql AS $f$
  SELECT pg_temp.val_as(_uid, format('SELECT public.issue_prescription(%L)', _rx))
$f$;

CREATE FUNCTION pg_temp.amend_as(_uid uuid, _rx uuid) RETURNS text LANGUAGE sql AS $f$
  SELECT pg_temp.val_as(_uid, format('SELECT public.amend_prescription(%L, ''{"advice":"Rest"}'', ''good reason'')', _rx))
$f$;

CREATE FUNCTION pg_temp.add_user(_meta jsonb) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE u uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (u, 'authenticated', 'authenticated', u::text || '@example.test', _meta);
  RETURN u;
END $f$;

CREATE FUNCTION pg_temp.add_staff(_clinic uuid, _permissions jsonb, _practitioner uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE u uuid := pg_temp.add_user('{"account_type":"staff"}');
BEGIN
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (u, _clinic, 'Issue Staff', 'iss-' || u, '+1597' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          _permissions, _clinic, 'active');
  IF _practitioner IS NOT NULL THEN
    UPDATE public.staff_members SET role = 'doctor', practitioner_id = _practitioner WHERE id = u;
    UPDATE public.practitioners SET user_id = u WHERE id = _practitioner;
  END IF;
  RETURN u;
END $f$;

CREATE FUNCTION pg_temp.add_rx(_clinic uuid, _practitioner uuid DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $f$
  INSERT INTO public.prescriptions (doctor_id, patient_name, practitioner_id, medicines)
  VALUES (_clinic, 'Issue Patient', _practitioner, '[{"name":"Med"}]') RETURNING id
$f$;

DO $$
DECLARE
  owner_meta jsonb := '{"full_name":"Dr Owner"}';
  s uuid := pg_temp.add_user(owner_meta);   -- single-doctor clinic owner
  d uuid := pg_temp.add_user(owner_meta);   -- multi-doctor clinic owner (Dr A)
  o uuid := pg_temp.add_user(owner_meta);   -- clinic without smart prescribing
  stranger uuid := pg_temp.add_user('{"account_type":"staff"}');
  all_four jsonb := '{"prescriptions.view": true, "prescriptions.create": true, "prescriptions.edit": true, "pharmacy.dispense": true}';
  pa uuid; pb uuid; pc uuid; ub uuid; uc uuid;
  viewer uuid; editor uuid; gone uuid; u uuid; rx uuid;
  r public.prescriptions%ROWTYPE;
  p text; t text; ts timestamptz;
BEGIN
  -- ---- setup ----
  UPDATE public.profiles SET plan_tier = 'premium', plan_status = 'active', plan_end = now() + interval '30 days'
   WHERE id IN (s, d, o);
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, reason, granted_by) VALUES
    (d, 'multi_doctor', true, 'test', d), (d, 'erx_smart', true, 'test', d),
    (s, 'multi_doctor', false, 'test', s), (s, 'erx_smart', true, 'test', s),
    (o, 'erx_smart', false, 'test', o);
  INSERT INTO public.clinic_doctor_seats (doctor_id, extra_seats, reason) VALUES (d, 2, 'test');
  pa := public.primary_practitioner_id(d);
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr B', 'dr-b-issue') RETURNING id INTO pb;
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr C', 'dr-c-issue') RETURNING id INTO pc;
  ub := pg_temp.add_staff(d, '{"prescriptions.view": true}', pb);
  uc := pg_temp.add_staff(d, '{"appointments.view": true}', pc);
  IF NOT public.clinic_erx_enabled(s) OR NOT public.clinic_erx_enabled(d) OR public.clinic_erx_enabled(o) THEN
    RAISE EXCEPTION 'setup: feature switches';
  END IF;

  -- ---- 1. Each permission is enough on its own; the issue is recorded once, by that person ----
  FOREACH p IN ARRAY ARRAY['prescriptions.view', 'prescriptions.create', 'prescriptions.edit', 'pharmacy.dispense'] LOOP
    u := pg_temp.add_staff(s, jsonb_build_object(p, true));
    rx := pg_temp.add_rx(s);
    t := pg_temp.issue_as(u, rx);
    SELECT * INTO r FROM public.prescriptions WHERE id = rx;
    IF r.issued_at IS NULL OR r.verify_code IS NULL OR r.issued_by IS DISTINCT FROM u OR r.version <> 1
       OR t::jsonb IS DISTINCT FROM jsonb_build_object('issued', true, 'issued_at', r.issued_at, 'verify_code', r.verify_code) THEN
      RAISE EXCEPTION '1: % cannot issue: % / %', p, t, to_jsonb(r);
    END IF;
    IF (SELECT count(*) FROM public.erx_events WHERE doctor_id = s AND kind = 'rx_issued' AND user_id = u
          AND ref = jsonb_build_object('prescription_id', rx, 'version', 1)) <> 1 THEN
      RAISE EXCEPTION '1: % left no rx_issued event', p;
    END IF;
  END LOOP;

  -- ---- 2. Refused: no such permission, switched off, inactive, another clinic, a stranger ----
  rx := pg_temp.add_rx(s);
  gone := pg_temp.add_staff(s, all_four);
  UPDATE public.staff_members SET status = 'inactive' WHERE id = gone;
  FOREACH u IN ARRAY ARRAY[
    pg_temp.add_staff(s, '{}'),
    pg_temp.add_staff(s, '{"appointments.view": true, "patients.view": true, "pharmacy.view": true}'),
    pg_temp.add_staff(s, '{"prescriptions.view": false, "pharmacy.dispense": false}'),
    gone, pg_temp.add_staff(d, all_four), d, o, stranger] LOOP
    t := pg_temp.issue_as(u, rx);
    IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '2: % issued: %', u, t; END IF;
  END LOOP;
  SELECT * INTO r FROM public.prescriptions WHERE id = rx;
  IF r.issued_at IS NOT NULL OR r.issued_by IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.erx_events WHERE ref->>'prescription_id' = rx::text) THEN
    RAISE EXCEPTION '2: a refused call stored something: %', to_jsonb(r);
  END IF;
  viewer := pg_temp.add_staff(s, '{"prescriptions.view": true}');
  t := pg_temp.issue_as(viewer, gen_random_uuid());
  IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '2: unknown id: %', t; END IF;
  IF has_function_privilege('anon', 'public.issue_prescription(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.erx_can_change_rx(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '2: a function is too open';
  END IF;

  -- ---- 3. A second issue keeps the first time and person, and logs nothing ----
  t := pg_temp.issue_as(s, rx);
  IF (t::jsonb->>'issued') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '3: the owner cannot issue: %', t; END IF;
  ts := now() - interval '1 day';
  UPDATE public.prescriptions SET issued_at = ts WHERE id = rx;
  t := pg_temp.issue_as(viewer, rx);
  SELECT * INTO r FROM public.prescriptions WHERE id = rx;
  IF (t::jsonb->>'issued_at')::timestamptz IS DISTINCT FROM ts OR r.issued_at IS DISTINCT FROM ts
     OR r.issued_by IS DISTINCT FROM s
     OR (SELECT count(*) FROM public.erx_events WHERE ref->>'prescription_id' = rx::text) <> 1 THEN
    RAISE EXCEPTION '3: issue is not idempotent: % / %', t, to_jsonb(r);
  END IF;

  -- ---- 4. Issuing gives no right to amend, and the lock still holds for those who may edit ----
  FOREACH p IN ARRAY ARRAY['prescriptions.view', 'prescriptions.create', 'pharmacy.dispense'] LOOP
    t := pg_temp.amend_as(pg_temp.add_staff(s, jsonb_build_object(p, true)), rx);
    IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '4: % amended: %', p, t; END IF;
  END LOOP;
  editor := pg_temp.add_staff(s, '{"prescriptions.view": true, "prescriptions.edit": true}');
  FOREACH u IN ARRAY ARRAY[s, editor] LOOP
    t := pg_temp.val_as(u, format('UPDATE public.prescriptions SET medicines = ''[]'' WHERE id = %L RETURNING id', rx));
    IF t IS DISTINCT FROM 'RX_ISSUED_LOCKED' THEN RAISE EXCEPTION '4: not locked for %: %', u, t; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.prescription_versions WHERE prescription_id = rx) THEN
    RAISE EXCEPTION '4: a refused amend stored a version';
  END IF;
  t := pg_temp.amend_as(editor, rx);
  IF t::jsonb IS DISTINCT FROM '{"ok": true, "version": 2}'::jsonb THEN RAISE EXCEPTION '4: the editor cannot amend: %', t; END IF;

  -- ---- 5. Doctor logins: a colleague's prescription with a permission; their own always ----
  rx := pg_temp.add_rx(d, pa);
  t := pg_temp.issue_as(uc, rx);
  IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '5: Dr C without permissions issued Dr A''s: %', t; END IF;
  t := pg_temp.issue_as(ub, rx);
  IF (t::jsonb->>'issued') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '5: Dr B cannot issue Dr A''s: %', t; END IF;
  t := pg_temp.amend_as(ub, rx);
  IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '5: Dr B amended Dr A''s: %', t; END IF;
  t := pg_temp.issue_as(uc, pg_temp.add_rx(d, pc));
  IF (t::jsonb->>'issued') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '5: the author cannot issue: %', t; END IF;

  -- ---- 6. Smart prescribing off: FEATURE_OFF for the new callers too, nothing stored; others stay refused ----
  rx := pg_temp.add_rx(o);
  FOREACH u IN ARRAY ARRAY[o, pg_temp.add_staff(o, '{"prescriptions.view": true}'), pg_temp.add_staff(o, '{"pharmacy.dispense": true}')] LOOP
    t := pg_temp.issue_as(u, rx);
    IF t::jsonb IS DISTINCT FROM '{"issued": false, "reason": "FEATURE_OFF"}'::jsonb THEN RAISE EXCEPTION '6: % got %', u, t; END IF;
  END LOOP;
  t := pg_temp.issue_as(stranger, rx);
  IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '6: stranger got %', t; END IF;
  IF (SELECT issued_at FROM public.prescriptions WHERE id = rx) IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.erx_events WHERE doctor_id = o) THEN
    RAISE EXCEPTION '6: something was stored with the feature off';
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

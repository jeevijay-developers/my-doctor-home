-- Verification code: issuing sets one random 12-character code once, and the public
-- verify_prescription() answers with doctor, clinic, issue date and status only.
-- Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/16_verify.sql
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Runs a statement returning one value as a signed-in user (NULL = anonymous); returns the value or the error text.
CREATE FUNCTION pg_temp.val_as(_uid uuid, _sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE res text;
BEGIN
  IF _uid IS NULL THEN
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
    SET LOCAL ROLE anon;
  ELSE
    PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
  END IF;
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

CREATE FUNCTION pg_temp.verify_anon(_code text) RETURNS text LANGUAGE sql AS $f$
  SELECT pg_temp.val_as(NULL, format('SELECT public.verify_prescription(%L)', _code))
$f$;

CREATE FUNCTION pg_temp.add_user(_meta jsonb) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE u uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (u, 'authenticated', 'authenticated', u::text || '@example.test', _meta);
  RETURN u;
END $f$;

CREATE FUNCTION pg_temp.add_rx(_clinic uuid, _practitioner uuid DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $f$
  INSERT INTO public.prescriptions (doctor_id, patient_name, patient_age, diagnosis, practitioner_id, medicines)
  VALUES (_clinic, 'Secretpatient', 41, 'Secretdiagnosis', _practitioner, '[{"name":"Secretmedicine"}]') RETURNING id
$f$;

-- Section 8: overwrites the new code with a taken one on the first test.collide_times attempts. A
-- sequence counts them because it survives the rollback of a failed attempt.
CREATE SEQUENCE pg_temp.collide_seq;
CREATE FUNCTION pg_temp.collide() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF nextval('pg_temp.collide_seq') <= current_setting('test.collide_times')::int THEN
    NEW.verify_code := current_setting('test.collide_code');
  END IF;
  RETURN NEW;
END $f$;

DO $$
DECLARE
  no constant text := '{"ok": false}';
  s uuid := pg_temp.add_user('{"full_name":"Asha Owner"}');   -- single-doctor clinic
  d uuid := pg_temp.add_user('{"full_name":"Ravi Owner"}');   -- clinic with a second doctor
  stranger uuid := pg_temp.add_user('{"account_type":"staff"}');
  pb uuid; rx uuid; rx2 uuid; ev integer;
  r public.prescriptions%ROWTYPE;
  code text; code2 text; bad text; t text; j jsonb;
BEGIN
  -- ---- setup ----
  UPDATE public.profiles SET plan_tier = 'premium', plan_status = 'active', plan_end = now() + interval '30 days'
   WHERE id IN (s, d);
  UPDATE public.profiles SET full_name = 'Asha Owner', clinic_name = 'Verify Clinic', qualifications = 'MBBS',
         registration_number = 'REG-S' WHERE id = s;
  UPDATE public.profiles SET full_name = 'Ravi Owner', clinic_name = 'Team Clinic', qualifications = 'MD',
         registration_number = 'REG-D' WHERE id = d;
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, reason, granted_by) VALUES
    (s, 'multi_doctor', false, 'test', s), (s, 'erx_smart', true, 'test', s),
    (d, 'multi_doctor', true, 'test', d), (d, 'erx_smart', true, 'test', d);
  INSERT INTO public.clinic_doctor_seats (doctor_id, extra_seats, reason) VALUES (d, 2, 'test');
  INSERT INTO public.practitioners (doctor_id, display_name, slug, qualifications, registration_number)
  VALUES (d, 'Dr. Meera Second', 'dr-meera-verify', 'MS', 'REG-B') RETURNING id INTO pb;
  IF NOT public.clinic_erx_enabled(s) OR NOT public.clinic_erx_enabled(d) THEN RAISE EXCEPTION 'setup: feature switches'; END IF;

  -- ---- 1. Issuing sets a code once; a refused call sets none ----
  rx := pg_temp.add_rx(s);
  t := pg_temp.issue_as(stranger, rx);
  IF t IS DISTINCT FROM 'FORBIDDEN' OR (SELECT verify_code FROM public.prescriptions WHERE id = rx) IS NOT NULL THEN
    RAISE EXCEPTION '1: a stranger got through: %', t;
  END IF;
  t := pg_temp.issue_as(s, rx);
  SELECT * INTO r FROM public.prescriptions WHERE id = rx;
  code := r.verify_code;
  IF code IS NULL OR code !~ '^[A-Za-z0-9]{12}$'
     OR t::jsonb IS DISTINCT FROM jsonb_build_object('issued', true, 'issued_at', r.issued_at, 'verify_code', code) THEN
    RAISE EXCEPTION '1: first issue: % / %', t, code;
  END IF;
  t := pg_temp.issue_as(s, rx);
  IF t::jsonb->>'verify_code' IS DISTINCT FROM code
     OR (SELECT verify_code FROM public.prescriptions WHERE id = rx) IS DISTINCT FROM code
     OR (SELECT count(*) FROM public.erx_events WHERE ref->>'prescription_id' = rx::text) <> 1 THEN
    RAISE EXCEPTION '1: the second issue changed something: %', t;
  END IF;

  -- ---- 2. Issued earlier without a code: the next call adds one, keeps time and person, logs nothing ----
  rx2 := pg_temp.add_rx(s);
  UPDATE public.prescriptions SET issued_at = '2026-01-10 20:00:00+00', issued_by = stranger WHERE id = rx2;
  t := pg_temp.issue_as(s, rx2);
  SELECT * INTO r FROM public.prescriptions WHERE id = rx2;
  code2 := r.verify_code;
  SELECT count(*) INTO ev FROM public.erx_events WHERE ref->>'prescription_id' = rx2::text;
  IF code2 IS NULL OR code2 !~ '^[A-Za-z0-9]{12}$' OR code2 = code OR t::jsonb->>'verify_code' IS DISTINCT FROM code2
     OR r.issued_at IS DISTINCT FROM '2026-01-10 20:00:00+00'::timestamptz OR r.issued_by IS DISTINCT FROM stranger OR ev <> 0 THEN
    RAISE EXCEPTION '2: late code: % / %', t, to_jsonb(r);
  END IF;

  -- ---- 3. Codes are unique, and a client can neither set, change nor clear one ----
  BEGIN
    UPDATE public.prescriptions SET verify_code = code WHERE id = rx2;
    RAISE EXCEPTION '3: a duplicate code was accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  FOREACH bad IN ARRAY ARRAY['NULL', '''AAAAAAAAAAAA'''] LOOP
    t := pg_temp.val_as(s, format('UPDATE public.prescriptions SET verify_code = %s WHERE id = %L RETURNING id', bad, rx));
    IF t IS DISTINCT FROM 'VERIFY_CODE_LOCKED' THEN RAISE EXCEPTION '3: a client wrote %: %', bad, t; END IF;
  END LOOP;
  t := pg_temp.val_as(s, format('INSERT INTO public.prescriptions (doctor_id, patient_name, practitioner_id, verify_code)
    VALUES (%L, ''X'', %L, ''AAAAAAAAAAAA'') RETURNING id', s, public.primary_practitioner_id(s)));
  IF t IS DISTINCT FROM 'VERIFY_CODE_LOCKED' THEN RAISE EXCEPTION '3: a client inserted a code: %', t; END IF;
  -- Nor the facts the public answer states: issue time, issuer and version, issued or not.
  rx2 := pg_temp.add_rx(s);
  FOREACH bad IN ARRAY ARRAY['issued_at = ''2025-01-01''', 'issued_by = gen_random_uuid()', 'version = 7'] LOOP
    FOREACH t IN ARRAY ARRAY[rx::text, rx2::text] LOOP
      t := pg_temp.val_as(s, format('UPDATE public.prescriptions SET %s WHERE id = %L RETURNING id', bad, t));
      IF t IS DISTINCT FROM 'ISSUE_FIELDS_LOCKED' THEN RAISE EXCEPTION '3: a client wrote %: %', bad, t; END IF;
    END LOOP;
  END LOOP;
  FOREACH bad IN ARRAY ARRAY['issued_at) VALUES (now(),', 'issued_by) VALUES (gen_random_uuid(),', 'version) VALUES (2,'] LOOP
    t := pg_temp.val_as(s, format('INSERT INTO public.prescriptions (%s) RETURNING id',
      replace(bad, ') VALUES (', ', doctor_id, patient_name, practitioner_id) VALUES (')
        || format('%L, ''X'', %L', s, public.primary_practitioner_id(s))));
    IF t IS DISTINCT FROM 'ISSUE_FIELDS_LOCKED' THEN RAISE EXCEPTION '3: a client inserted %: %', bad, t; END IF;
  END LOOP;
  -- Ordinary client writes still work.
  t := pg_temp.val_as(s, format('UPDATE public.prescriptions SET diagnosis = ''Y'' WHERE id = %L RETURNING id', rx2));
  IF t IS DISTINCT FROM rx2::text THEN RAISE EXCEPTION '3: an ordinary edit was refused: %', t; END IF;
  t := pg_temp.val_as(s, format('INSERT INTO public.prescriptions (doctor_id, patient_name, practitioner_id)
    VALUES (%L, ''X'', %L) RETURNING version', s, public.primary_practitioner_id(s)));
  IF t IS DISTINCT FROM '1' THEN RAISE EXCEPTION '3: an ordinary insert was refused: %', t; END IF;

  -- ---- 4. Anyone can verify; the whole answer is pinned, so nothing about the patient can slip in ----
  t := pg_temp.verify_anon(code2);   -- 20:00 UTC on the 10th is the 11th in India
  IF t::jsonb IS DISTINCT FROM '{"ok": true, "status": "issued", "issued_on": "2026-01-11", "version": 1,
       "doctor": {"name": "Asha Owner", "registration_number": "REG-S", "qualifications": "MBBS", "clinic_name": "Verify Clinic"}}'::jsonb THEN
    RAISE EXCEPTION '4: %', t;
  END IF;
  IF pg_temp.val_as(stranger, format('SELECT public.verify_prescription(%L)', code2)) IS DISTINCT FROM t THEN
    RAISE EXCEPTION '4: a signed-in user gets another answer';
  END IF;
  -- The doctor who wrote it is named, not the owner.
  rx2 := pg_temp.add_rx(d, pb);
  j := pg_temp.verify_anon(pg_temp.issue_as(d, rx2)::jsonb->>'verify_code')::jsonb;
  IF j->'doctor' IS DISTINCT FROM '{"name": "Meera Second", "registration_number": "REG-B", "qualifications": "MS", "clinic_name": "Team Clinic"}'::jsonb THEN
    RAISE EXCEPTION '4: second doctor: %', j;
  END IF;
  -- A second doctor with nothing on record is never given the owner's credentials.
  UPDATE public.practitioners SET registration_number = NULL, qualifications = NULL WHERE id = pb;
  j := pg_temp.verify_anon((SELECT verify_code FROM public.prescriptions WHERE id = rx2))::jsonb;
  IF j->'doctor' IS DISTINCT FROM '{"name": "Meera Second", "registration_number": null, "qualifications": null, "clinic_name": "Team Clinic"}'::jsonb THEN
    RAISE EXCEPTION '4: second doctor without credentials: %', j;
  END IF;

  UPDATE public.practitioners SET registration_number = ' ', qualifications = '' WHERE id = pb;
  IF pg_temp.verify_anon((SELECT verify_code FROM public.prescriptions WHERE id = rx2))::jsonb IS DISTINCT FROM j THEN
    RAISE EXCEPTION '4: blank credentials are not null';
  END IF;

  -- ---- 5. Amended: same code, status and version change ----
  t := pg_temp.val_as(s, format('SELECT public.amend_prescription(%L, ''{"advice":"Secretadvice"}'', ''good reason'')', rx));
  IF t::jsonb IS DISTINCT FROM '{"ok": true, "version": 2}'::jsonb THEN RAISE EXCEPTION '5: amend: %', t; END IF;
  t := pg_temp.verify_anon(code);
  j := t::jsonb;
  IF j->>'status' IS DISTINCT FROM 'amended' OR (j->>'version')::int IS DISTINCT FROM 2
     OR ARRAY(SELECT jsonb_object_keys(j) ORDER BY 1) <> ARRAY['doctor', 'issued_on', 'ok', 'status', 'version']
     OR ARRAY(SELECT jsonb_object_keys(j->'doctor') ORDER BY 1) <> ARRAY['clinic_name', 'name', 'qualifications', 'registration_number']
     OR t ILIKE '%secret%' THEN
    RAISE EXCEPTION '5: %', t;
  END IF;

  -- ---- 6. Malformed, unknown, not issued and feature off: exactly the same answer ----
  FOREACH bad IN ARRAY ARRAY[NULL, '', 'abc', code || 'A', left(code, 11), left(code, 11) || '-', ' ' || code, code || E'\n',
                             'zzzzzzzzzzzz', left(code, 11) || '%', rx::text] LOOP
    t := pg_temp.verify_anon(bad);
    IF t IS DISTINCT FROM no THEN RAISE EXCEPTION '6: % got %', bad, t; END IF;
  END LOOP;
  rx2 := pg_temp.add_rx(s);
  UPDATE public.prescriptions SET verify_code = 'NotIssued123' WHERE id = rx2;
  t := pg_temp.verify_anon('NotIssued123');
  IF t IS DISTINCT FROM no THEN RAISE EXCEPTION '6: not issued: %', t; END IF;
  UPDATE public.doctor_feature_overrides SET enabled = false WHERE doctor_id = s AND feature_key = 'erx_smart';
  t := pg_temp.verify_anon(code);
  IF t IS DISTINCT FROM no THEN RAISE EXCEPTION '6: feature off: %', t; END IF;
  rx2 := pg_temp.add_rx(s);
  t := pg_temp.issue_as(s, rx2);
  IF t::jsonb IS DISTINCT FROM '{"issued": false, "reason": "FEATURE_OFF"}'::jsonb
     OR (SELECT verify_code FROM public.prescriptions WHERE id = rx2) IS NOT NULL THEN
    RAISE EXCEPTION '6: a code was given with the feature off: %', t;
  END IF;

  -- ---- 7. Only verify_prescription is open to anonymous callers ----
  IF NOT has_function_privilege('anon', 'public.verify_prescription(text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.issue_prescription(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.amend_prescription(uuid, jsonb, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '7: wrong grants';
  END IF;

  -- ---- 8. A code that is already taken is retried, five times at most ----
  -- Last, because the trigger locks the table until the rollback.
  CREATE TRIGGER trg_a9_test_collide BEFORE UPDATE ON public.prescriptions
    FOR EACH ROW WHEN (OLD.verify_code IS NULL AND NEW.verify_code IS NOT NULL) EXECUTE FUNCTION pg_temp.collide();
  PERFORM set_config('test.collide_code', code, true), set_config('test.collide_times', '4', true);
  rx2 := pg_temp.add_rx(d, pb);
  t := pg_temp.issue_as(d, rx2);
  SELECT verify_code INTO code2 FROM public.prescriptions WHERE id = rx2;
  IF code2 IS NULL OR code2 = code OR nextval('pg_temp.collide_seq') <> 6 THEN
    RAISE EXCEPTION '8: four collisions: % / %', t, code2;
  END IF;
  PERFORM setval('pg_temp.collide_seq', 1, false), set_config('test.collide_times', '100', true);
  rx2 := pg_temp.add_rx(d, pb);
  t := pg_temp.issue_as(d, rx2);
  IF t NOT LIKE '%uq_prescriptions_verify_code%' OR nextval('pg_temp.collide_seq') <> 6
     OR (SELECT issued_at FROM public.prescriptions WHERE id = rx2) IS NOT NULL THEN
    RAISE EXCEPTION '8: endless collisions: %', t;
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

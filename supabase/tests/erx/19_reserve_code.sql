-- reserve_verify_code: gives a prescription its verification code without issuing it; the public check
-- accepts the code only once the prescription is issued. Same callers as issue_prescription.
-- Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/19_reserve_code.sql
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

CREATE FUNCTION pg_temp.reserve_as(_uid uuid, _rx uuid) RETURNS text LANGUAGE sql AS $f$
  SELECT pg_temp.val_as(_uid, format('SELECT public.reserve_verify_code(%L)', _rx))
$f$;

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

-- Section 7: overwrites the new code with a taken one on the first test.collide_times attempts. A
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
  owner_meta jsonb := '{"full_name":"Dr Owner"}';
  s uuid := pg_temp.add_user(owner_meta);   -- single-doctor clinic owner
  d uuid := pg_temp.add_user(owner_meta);   -- multi-doctor clinic owner (Dr A)
  o uuid := pg_temp.add_user(owner_meta);   -- clinic without smart prescribing
  stranger uuid := pg_temp.add_user('{"account_type":"staff"}');
  all_four jsonb := '{"prescriptions.view": true, "prescriptions.create": true, "prescriptions.edit": true, "pharmacy.dispense": true}';
  pa uuid; pb uuid; pc uuid; ub uuid; uc uuid;
  viewer uuid; gone uuid; u uuid; rx uuid; rx2 uuid;
  r public.prescriptions%ROWTYPE; before_row jsonb;
  code text; code2 text; bad text; p text; t text; j jsonb;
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
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr B', 'dr-b-reserve') RETURNING id INTO pb;
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr C', 'dr-c-reserve') RETURNING id INTO pc;
  ub := pg_temp.add_staff(d, '{"prescriptions.view": true}', pb);
  uc := pg_temp.add_staff(d, '{"appointments.view": true}', pc);
  viewer := pg_temp.add_staff(s, '{"prescriptions.view": true}');
  IF NOT public.clinic_erx_enabled(s) OR NOT public.clinic_erx_enabled(d) OR public.clinic_erx_enabled(o) THEN
    RAISE EXCEPTION 'setup: feature switches';
  END IF;

  -- ---- 1. Reserving gives one code, whoever asks and however often, and issues nothing ----
  rx := pg_temp.add_rx(s);
  SELECT to_jsonb(x) - 'verify_code' - 'updated_at' INTO before_row FROM public.prescriptions x WHERE id = rx;
  code := pg_temp.reserve_as(s, rx);
  IF code IS NULL OR code !~ '^[A-Za-z0-9]{12}$' THEN RAISE EXCEPTION '1: reserve: %', code; END IF;
  FOREACH u IN ARRAY ARRAY[s, viewer] LOOP
    t := pg_temp.reserve_as(u, rx);
    IF t IS DISTINCT FROM code THEN RAISE EXCEPTION '1: the second call gave % instead of %', t, code; END IF;
  END LOOP;
  SELECT * INTO r FROM public.prescriptions WHERE id = rx;
  IF r.verify_code IS DISTINCT FROM code OR r.issued_at IS NOT NULL OR r.issued_by IS NOT NULL
     OR to_jsonb(r) - 'verify_code' - 'updated_at' IS DISTINCT FROM before_row
     OR EXISTS (SELECT 1 FROM public.erx_events WHERE ref->>'prescription_id' = rx::text) THEN
    RAISE EXCEPTION '1: reserving did more than store the code: %', to_jsonb(r);
  END IF;
  -- Not locked: it can still be edited, and keeps its code.
  t := pg_temp.val_as(s, format('UPDATE public.prescriptions SET medicines = ''[]'' WHERE id = %L RETURNING verify_code', rx));
  IF t IS DISTINCT FROM code THEN RAISE EXCEPTION '1: a reserved prescription cannot be edited: %', t; END IF;

  -- ---- 2. The public check says no until it is issued, then accepts the same code ----
  t := pg_temp.verify_anon(code);
  IF t IS DISTINCT FROM no THEN RAISE EXCEPTION '2: verified before it was issued: %', t; END IF;
  j := pg_temp.issue_as(s, rx)::jsonb;
  IF j->>'issued' IS DISTINCT FROM 'true' OR j->>'verify_code' IS DISTINCT FROM code
     OR (SELECT count(*) FROM public.erx_events WHERE kind = 'rx_issued' AND ref->>'prescription_id' = rx::text) <> 1 THEN
    RAISE EXCEPTION '2: issue after reserve: %', j;
  END IF;
  j := pg_temp.verify_anon(code)::jsonb;
  IF j->>'ok' IS DISTINCT FROM 'true' OR j->>'status' IS DISTINCT FROM 'issued' THEN RAISE EXCEPTION '2: issued: %', j; END IF;
  -- Reserving after issuing answers with the same code and leaves the issue alone.
  SELECT * INTO r FROM public.prescriptions WHERE id = rx;
  t := pg_temp.reserve_as(viewer, rx);
  IF t IS DISTINCT FROM code OR (SELECT to_jsonb(x) FROM public.prescriptions x WHERE id = rx) IS DISTINCT FROM to_jsonb(r) THEN
    RAISE EXCEPTION '2: reserve after issue: %', t;
  END IF;
  -- Issued before codes existed: gets a code, keeps its issue time and person.
  rx2 := pg_temp.add_rx(s);
  UPDATE public.prescriptions SET issued_at = '2026-01-10 20:00:00+00', issued_by = stranger WHERE id = rx2;
  code2 := pg_temp.reserve_as(s, rx2);
  SELECT * INTO r FROM public.prescriptions WHERE id = rx2;
  IF code2 IS NULL OR code2 !~ '^[A-Za-z0-9]{12}$' OR code2 = code OR r.verify_code IS DISTINCT FROM code2
     OR r.issued_at IS DISTINCT FROM '2026-01-10 20:00:00+00'::timestamptz OR r.issued_by IS DISTINCT FROM stranger THEN
    RAISE EXCEPTION '2: old issued prescription: % / %', code2, to_jsonb(r);
  END IF;

  -- ---- 3. Callers: each permission is enough on its own; everyone else is refused ----
  FOREACH p IN ARRAY ARRAY['prescriptions.view', 'prescriptions.create', 'prescriptions.edit', 'pharmacy.dispense'] LOOP
    t := pg_temp.reserve_as(pg_temp.add_staff(s, jsonb_build_object(p, true)), pg_temp.add_rx(s));
    IF t IS NULL OR t !~ '^[A-Za-z0-9]{12}$' THEN RAISE EXCEPTION '3: % cannot reserve: %', p, t; END IF;
  END LOOP;
  gone := pg_temp.add_staff(s, all_four);
  UPDATE public.staff_members SET status = 'inactive' WHERE id = gone;
  rx2 := pg_temp.add_rx(s);
  FOREACH u IN ARRAY ARRAY[
    pg_temp.add_staff(s, '{}'),
    pg_temp.add_staff(s, '{"appointments.view": true, "patients.view": true, "pharmacy.view": true}'),
    pg_temp.add_staff(s, '{"prescriptions.view": false, "pharmacy.dispense": false}'),
    gone, pg_temp.add_staff(d, all_four), d, o, stranger] LOOP
    -- rx already has a code: a refused caller must not learn that one either.
    FOREACH t IN ARRAY ARRAY[pg_temp.reserve_as(u, rx2), pg_temp.reserve_as(u, rx), pg_temp.issue_as(u, rx2)] LOOP
      IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '3: % got through: %', u, t; END IF;
    END LOOP;
  END LOOP;
  IF (SELECT verify_code FROM public.prescriptions WHERE id = rx2) IS NOT NULL THEN
    RAISE EXCEPTION '3: a refused call stored a code';
  END IF;
  FOREACH u IN ARRAY ARRAY[gen_random_uuid(), NULL] LOOP
    t := pg_temp.reserve_as(s, u);
    IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '3: unknown id %: %', u, t; END IF;
  END LOOP;
  t := pg_temp.reserve_as(NULL, rx);
  IF t IS DISTINCT FROM 'denied' OR has_function_privilege('anon', 'public.reserve_verify_code(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.reserve_verify_code(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '3: wrong grants: %', t;
  END IF;

  -- ---- 4. Doctor logins, and the clinic's clinical-visibility setting; issuing answers alike ----
  t := pg_temp.reserve_as(uc, pg_temp.add_rx(d, pa));
  IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '4: Dr C without permissions reserved Dr A''s: %', t; END IF;
  t := pg_temp.reserve_as(uc, pg_temp.add_rx(d, pc));
  IF t IS NULL OR t !~ '^[A-Za-z0-9]{12}$' THEN RAISE EXCEPTION '4: the author cannot reserve: %', t; END IF;
  t := pg_temp.reserve_as(ub, pg_temp.add_rx(d, pa));
  IF t IS NULL OR t !~ '^[A-Za-z0-9]{12}$' THEN RAISE EXCEPTION '4: Dr B cannot reserve Dr A''s: %', t; END IF;
  UPDATE public.website_settings SET clinical_visibility = 'treating' WHERE doctor_id = d;
  IF NOT FOUND THEN RAISE EXCEPTION 'setup: website_settings'; END IF;
  rx2 := pg_temp.add_rx(d, pa);
  FOREACH t IN ARRAY ARRAY[pg_temp.reserve_as(ub, rx2), pg_temp.issue_as(ub, rx2)] LOOP
    IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '4: Dr B reached a prescription they cannot see: %', t; END IF;
  END LOOP;
  t := pg_temp.reserve_as(ub, pg_temp.add_rx(d, pb));
  IF t IS NULL OR t !~ '^[A-Za-z0-9]{12}$' THEN RAISE EXCEPTION '4: Dr B cannot reserve their own: %', t; END IF;

  -- ---- 5. Clients still cannot write the code themselves, before or after it is reserved ----
  rx2 := pg_temp.add_rx(s);
  FOREACH bad IN ARRAY ARRAY['''AAAAAAAAAAAA''', 'NULL'] LOOP
    IF bad = 'NULL' THEN code2 := pg_temp.reserve_as(s, rx2); END IF;
    t := pg_temp.val_as(s, format('UPDATE public.prescriptions SET verify_code = %s WHERE id = %L RETURNING id', bad, rx2));
    IF t IS DISTINCT FROM 'VERIFY_CODE_LOCKED' THEN RAISE EXCEPTION '5: a client wrote %: %', bad, t; END IF;
  END LOOP;
  t := pg_temp.val_as(s, format('UPDATE public.prescriptions SET verify_code = ''AAAAAAAAAAAA'' WHERE id = %L RETURNING id', rx2));
  IF t IS DISTINCT FROM 'VERIFY_CODE_LOCKED' OR (SELECT verify_code FROM public.prescriptions WHERE id = rx2) IS DISTINCT FROM code2 THEN
    RAISE EXCEPTION '5: a client changed a reserved code: %', t;
  END IF;
  t := pg_temp.val_as(s, format('INSERT INTO public.prescriptions (doctor_id, patient_name, practitioner_id, verify_code)
    VALUES (%L, ''X'', %L, ''AAAAAAAAAAAA'') RETURNING id', s, public.primary_practitioner_id(s)));
  IF t IS DISTINCT FROM 'VERIFY_CODE_LOCKED' THEN RAISE EXCEPTION '5: a client inserted a code: %', t; END IF;

  -- ---- 6. Smart prescribing off: NULL and nothing stored, even with a code on record; strangers stay refused ----
  rx2 := pg_temp.add_rx(o);
  FOREACH u IN ARRAY ARRAY[o, pg_temp.add_staff(o, '{"prescriptions.view": true}')] LOOP
    t := pg_temp.reserve_as(u, rx2);
    IF t IS NOT NULL THEN RAISE EXCEPTION '6: % got %', u, t; END IF;
  END LOOP;
  t := pg_temp.reserve_as(stranger, rx2);
  IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '6: stranger got %', t; END IF;
  IF (SELECT verify_code FROM public.prescriptions WHERE id = rx2) IS NOT NULL THEN
    RAISE EXCEPTION '6: a code was stored with the feature off';
  END IF;
  UPDATE public.doctor_feature_overrides SET enabled = false WHERE doctor_id = s AND feature_key = 'erx_smart';
  t := pg_temp.reserve_as(s, rx);
  IF t IS NOT NULL THEN RAISE EXCEPTION '6: switched off later: %', t; END IF;

  -- ---- 7. A code that is already taken is retried, five times at most ----
  -- Last, because the trigger locks the table until the rollback.
  CREATE TRIGGER trg_a9_test_collide BEFORE UPDATE ON public.prescriptions
    FOR EACH ROW WHEN (OLD.verify_code IS NULL AND NEW.verify_code IS NOT NULL) EXECUTE FUNCTION pg_temp.collide();
  PERFORM set_config('test.collide_code', code, true), set_config('test.collide_times', '4', true);
  t := pg_temp.reserve_as(d, pg_temp.add_rx(d, pa));
  IF t IS NULL OR t !~ '^[A-Za-z0-9]{12}$' OR t = code OR nextval('pg_temp.collide_seq') <> 6 THEN
    RAISE EXCEPTION '7: four collisions: %', t;
  END IF;
  PERFORM setval('pg_temp.collide_seq', 1, false), set_config('test.collide_times', '100', true);
  rx2 := pg_temp.add_rx(d, pa);
  t := pg_temp.reserve_as(d, rx2);
  IF t NOT LIKE '%uq_prescriptions_verify_code%' OR nextval('pg_temp.collide_seq') <> 6
     OR (SELECT verify_code FROM public.prescriptions WHERE id = rx2) IS NOT NULL THEN
    RAISE EXCEPTION '7: endless collisions: %', t;
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

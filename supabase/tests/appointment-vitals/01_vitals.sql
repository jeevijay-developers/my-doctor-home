-- record_appointment_vitals + patient_vitals.appointment_id: validation, upsert semantics, who may write,
-- who may read (incl. doctor login in 'treating' mode), cascade on appointment delete, provisional release.
-- Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/appointment-vitals/01_vitals.sql
BEGIN;
CREATE FUNCTION pg_temp.as_user(u uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', CASE WHEN u IS NULL THEN '' ELSE json_build_object('sub', u, 'role', 'authenticated')::text END, true)
$$;
-- run a vitals call and return the error message ('' when it worked)
CREATE FUNCTION pg_temp.try_vitals(a uuid, v jsonb) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.record_appointment_vitals(a, v);
  RETURN '';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLERRM;
END $$;
DO $$
DECLARE
  d uuid := gen_random_uuid(); d2 uuid := gen_random_uuid();
  s_rec uuid := gen_random_uuid(); s_view uuid := gen_random_uuid(); s_doc uuid := gen_random_uuid();
  s_other uuid := gen_random_uuid(); stranger uuid := gen_random_uuid();
  pa uuid; pb uuid; a1 uuid; a2 uuid; a_other uuid; a_c uuid; pat1 uuid; pat_c uuid;
  r jsonb; n int; msg text; vid uuid;
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (d, 'authenticated', 'authenticated', d::text || '@example.test', '{"full_name":"Dr Vit"}'::jsonb),
         (d2, 'authenticated', 'authenticated', d2::text || '@example.test', '{"full_name":"Dr Other"}'::jsonb);
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[s_rec, s_view, s_doc, s_other]) AS u;
  UPDATE public.profiles SET plan_tier = 'premium', plan_status = 'active', plan_end = now() + interval '30 days' WHERE id = d;
  UPDATE public.profiles SET plan_status = 'trial', trial_end = now() + interval '5 days' WHERE id = d2;
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, reason, granted_by) VALUES (d, 'multi_doctor', true, 'test', d);
  INSERT INTO public.clinic_doctor_seats (doctor_id, max_doctors_override, reason) VALUES (d, 3, 'test');
  INSERT INTO public.website_settings (doctor_id) VALUES (d) ON CONFLICT DO NOTHING;
  pa := public.primary_practitioner_id(d);
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr Bee', 'dr-bee-vit-' || left(d::text, 6)) RETURNING id INTO pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status, role, practitioner_id)
  VALUES (s_doc, d, 'Dr Bee', 'drb-' || s_doc, '+1701' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"appointments.view": true, "patients.medical_records": true}'::jsonb, d, 'active', 'doctor', pb);
  UPDATE public.practitioners SET user_id = s_doc WHERE id = pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (s_rec, d, 'Reception', 'rec-' || s_rec, '+1702' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"appointments.view": true, "appointments.edit": true}'::jsonb, d, 'active'),
         (s_view, d, 'Viewer', 'vie-' || s_view, '+1703' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"appointments.view": true}'::jsonb, d, 'active');
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (s_other, d2, 'Other Staff', 'oth-' || s_other, '+1704' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"appointments.view": true, "appointments.edit": true}'::jsonb, d2, 'active');

  -- bookings: A1 (Dr A, patient 1), A2 (Dr Bee, other patient), other clinic, and a booking C to cancel
  PERFORM pg_temp.as_user(d2);
  INSERT INTO public.appointments (doctor_id, patient_name, patient_phone, service_name, appointment_type, date, amount, token_number, payment_status)
  VALUES (d2, 'Other Clinic', '9000000801', 'Visit', 'clinic', today, 300, 'AV01', 'pending') RETURNING id INTO a_other;
  PERFORM pg_temp.as_user(d);
  INSERT INTO public.appointments (doctor_id, patient_name, patient_phone, service_name, appointment_type, date, amount, token_number, payment_status, practitioner_id)
  VALUES (d, 'Vit One', '9000000802', 'Visit', 'clinic', today, 300, 'AV02', 'pending', pa) RETURNING id, patient_id INTO a1, pat1;
  INSERT INTO public.appointments (doctor_id, patient_name, patient_phone, service_name, appointment_type, date, amount, token_number, payment_status, practitioner_id)
  VALUES (d, 'Vit Two', '9000000803', 'Visit', 'clinic', today, 300, 'AV03', 'pending', pb) RETURNING id INTO a2;
  INSERT INTO public.appointments (doctor_id, patient_name, patient_phone, service_name, appointment_type, date, amount, token_number, payment_status, practitioner_id)
  VALUES (d, 'Vit Cancel', '9000000804', 'Visit', 'clinic', today, 300, 'AV04', 'pending', pa) RETURNING id, patient_id INTO a_c, pat_c;
  IF pat1 IS NULL OR pat_c IS NULL THEN RAISE EXCEPTION 'setup: patients not created'; END IF;

  SET LOCAL ROLE authenticated;

  -- 1. valid save by reception; derived fields come from the appointment; bmi computed
  PERFORM pg_temp.as_user(s_rec);
  r := public.record_appointment_vitals(a1, '{"blood_pressure":"120/80","pulse":72,"temperature":98.6,"spo2":98,"respiratory_rate":16,"height":170,"weight":70}'::jsonb);
  IF r->>'blood_pressure' <> '120/80' OR (r->>'pulse')::numeric <> 72 OR (r->>'bmi')::numeric <> 24.2
     OR (r->>'doctor_id')::uuid <> d OR (r->>'patient_id')::uuid <> pat1 OR (r->>'recorded_date')::date <> today
     OR (r->>'appointment_id')::uuid <> a1 OR r->>'visit_id' IS NOT NULL THEN
    RAISE EXCEPTION '1: unexpected row %', r;
  END IF;
  vid := (r->>'id')::uuid;

  -- 2. second save updates the same row; absent key keeps; null clears; '' clears; string numbers accepted
  r := public.record_appointment_vitals(a1, '{"pulse":"80","temperature":null,"spo2":""}'::jsonb);
  IF (r->>'id')::uuid <> vid OR (r->>'pulse')::numeric <> 80 OR r->>'temperature' IS NOT NULL OR r->>'spo2' IS NOT NULL
     OR r->>'blood_pressure' <> '120/80' OR (r->>'weight')::numeric <> 70 THEN
    RAISE EXCEPTION '2: update semantics wrong %', r;
  END IF;
  r := public.record_appointment_vitals(a1, '{"height":null}'::jsonb);
  IF r->>'bmi' IS NOT NULL THEN RAISE EXCEPTION '2b: bmi should clear with height %', r; END IF;
  RESET ROLE;
  SELECT count(*) INTO n FROM public.patient_vitals WHERE appointment_id = a1;
  IF n <> 1 THEN RAISE EXCEPTION '2c: expected one row, got %', n; END IF;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.as_user(s_rec);

  -- 3. validation
  FOR msg IN SELECT unnest(ARRAY[
      '{"temperature":37}|INVALID_VALUE:temperature', '{"temperature":37.5}|INVALID_VALUE:temperature',
      '{"pulse":720}|INVALID_VALUE:pulse', '{"pulse":19}|INVALID_VALUE:pulse',
      '{"blood_pressure":"1208"}|INVALID_VALUE:blood_pressure', '{"blood_pressure":"80/120"}|INVALID_VALUE:blood_pressure',
      '{"blood_pressure":120}|INVALID_VALUE:blood_pressure',
      '{"spo2":101}|INVALID_VALUE:spo2', '{"respiratory_rate":200}|INVALID_VALUE:respiratory_rate',
      '{"height":10}|INVALID_VALUE:height', '{"weight":900}|INVALID_VALUE:weight', '{"weight":"abc"}|INVALID_VALUE:weight',
      '{"colour":"red"}|INVALID_VALUE:colour', '{}|EMPTY', '{"bmi":22}|EMPTY'])
  LOOP
    IF pg_temp.try_vitals(a1, split_part(msg, '|', 1)::jsonb) <> split_part(msg, '|', 2) THEN
      RAISE EXCEPTION '3: % -> got "%"', msg, pg_temp.try_vitals(a1, split_part(msg, '|', 1)::jsonb);
    END IF;
  END LOOP;
  r := public.record_appointment_vitals(a1, '{"blood_pressure":" 118 / 76 "}'::jsonb);
  IF r->>'blood_pressure' <> '118/76' THEN RAISE EXCEPTION '3b: bp not normalised %', r; END IF;

  -- 4. who may write
  PERFORM pg_temp.as_user(stranger);
  IF pg_temp.try_vitals(a1, '{"pulse":70}') <> 'FORBIDDEN' THEN RAISE EXCEPTION '4: stranger not refused'; END IF;
  PERFORM pg_temp.as_user(NULL);
  IF pg_temp.try_vitals(a1, '{"pulse":70}') <> 'FORBIDDEN' THEN RAISE EXCEPTION '4: no-JWT caller not refused'; END IF;
  PERFORM pg_temp.as_user(s_view);
  IF pg_temp.try_vitals(a1, '{"pulse":70}') <> 'FORBIDDEN' THEN RAISE EXCEPTION '4: staff without appointments.edit not refused'; END IF;
  PERFORM pg_temp.as_user(s_other);
  IF pg_temp.try_vitals(a1, '{"pulse":70}') <> 'FORBIDDEN' THEN RAISE EXCEPTION '4: other clinic staff not refused'; END IF;
  PERFORM pg_temp.as_user(d2);
  IF pg_temp.try_vitals(a1, '{"pulse":70}') <> 'FORBIDDEN' THEN RAISE EXCEPTION '4: other clinic doctor not refused'; END IF;
  PERFORM pg_temp.as_user(s_rec);
  IF pg_temp.try_vitals(a_other, '{"pulse":70}') <> 'FORBIDDEN' THEN RAISE EXCEPTION '4: other clinic appointment not refused'; END IF;
  IF pg_temp.try_vitals(gen_random_uuid(), '{"pulse":70}') <> 'NOT_FOUND' THEN RAISE EXCEPTION '4: unknown appointment'; END IF;
  -- the clinic owner and the appointment's own doctor login may write; another doctor login may not
  PERFORM pg_temp.as_user(d);
  IF pg_temp.try_vitals(a1, '{"pulse":71}') <> '' THEN RAISE EXCEPTION '4: owner refused'; END IF;
  PERFORM pg_temp.as_user(s_doc);
  IF pg_temp.try_vitals(a2, '{"pulse":66}') <> '' THEN RAISE EXCEPTION '4: own doctor login refused'; END IF;
  IF pg_temp.try_vitals(a1, '{"pulse":66}') <> 'FORBIDDEN' THEN RAISE EXCEPTION '4: other doctor login not refused'; END IF;
  -- direct anon call is not granted
  RESET ROLE;
  IF has_function_privilege('anon', 'public.record_appointment_vitals(uuid, jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION '4: anon may execute the RPC';
  END IF;
  SET LOCAL ROLE authenticated;

  -- 5. appointment states: cancelled refused; released patient (no patient) refused
  PERFORM pg_temp.as_user(s_rec);
  r := public.record_appointment_vitals(a_c, '{"pulse":70,"weight":60}'::jsonb);   -- works while live
  PERFORM pg_temp.as_user(d);
  UPDATE public.appointments SET status = 'cancelled' WHERE id = a_c;
  PERFORM pg_temp.as_user(s_rec);
  msg := pg_temp.try_vitals(a_c, '{"pulse":71}');
  IF msg NOT IN ('BAD_STATUS', 'NO_PATIENT') THEN RAISE EXCEPTION '5: cancelled appointment accepted: "%"', msg; END IF;
  RESET ROLE;
  -- the cancel released the provisional patient although it had appointment vitals; the vitals went with it
  IF EXISTS (SELECT 1 FROM public.patients WHERE id = pat_c) THEN RAISE EXCEPTION '5: provisional patient kept alive by appointment vitals'; END IF;
  IF EXISTS (SELECT 1 FROM public.patient_vitals WHERE appointment_id = a_c) THEN RAISE EXCEPTION '5: vitals row survived the patient'; END IF;
  SET LOCAL ROLE authenticated;

  -- 6. reads: reception / viewer / owner see the row; strangers, other clinics, staff without perms do not
  PERFORM pg_temp.as_user(s_rec);
  SELECT count(*) INTO n FROM public.patient_vitals WHERE appointment_id = a1;
  IF n <> 1 THEN RAISE EXCEPTION '6: reception cannot read (saw %)', n; END IF;
  PERFORM pg_temp.as_user(s_view);
  SELECT count(*) INTO n FROM public.patient_vitals WHERE appointment_id = a1;
  IF n <> 1 THEN RAISE EXCEPTION '6: appointments.view staff cannot read (saw %)', n; END IF;
  PERFORM pg_temp.as_user(d);
  SELECT count(*) INTO n FROM public.patient_vitals WHERE appointment_id = a1;
  IF n <> 1 THEN RAISE EXCEPTION '6: owner cannot read'; END IF;
  FOR vid IN SELECT unnest(ARRAY[stranger, d2, s_other]) LOOP
    PERFORM pg_temp.as_user(vid);
    SELECT count(*) INTO n FROM public.patient_vitals WHERE appointment_id = a1;
    IF n <> 0 THEN RAISE EXCEPTION '6: outsider % saw % rows', vid, n; END IF;
  END LOOP;
  -- the exact select the client uses
  PERFORM pg_temp.as_user(s_rec);
  PERFORM blood_pressure, pulse, temperature, spo2, respiratory_rate, height, weight, bmi, recorded_date, created_at
     FROM public.patient_vitals WHERE appointment_id = a1;

  -- 7. doctor login in 'treating' mode: sees own doctor's patient's vitals, not the other doctor's
  PERFORM pg_temp.as_user(s_doc);
  PERFORM public.record_appointment_vitals(a2, '{"pulse":66}'::jsonb);
  RESET ROLE;
  PERFORM pg_temp.as_user(NULL);
  UPDATE public.website_settings SET clinical_visibility = 'treating' WHERE doctor_id = d;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.as_user(s_doc);
  SELECT count(*) INTO n FROM public.patient_vitals WHERE appointment_id = a1;
  IF n <> 0 THEN RAISE EXCEPTION '7: treating mode leaked another doctor''s appointment vitals (%)', n; END IF;
  SELECT count(*) INTO n FROM public.patient_vitals WHERE appointment_id = a2;
  IF n <> 1 THEN RAISE EXCEPTION '7: doctor login cannot read own appointment vitals (%)', n; END IF;
  PERFORM pg_temp.as_user(s_rec);   -- reception is not a doctor login: unaffected
  SELECT count(*) INTO n FROM public.patient_vitals WHERE doctor_id = d AND appointment_id IS NOT NULL;
  IF n <> 2 THEN RAISE EXCEPTION '7: reception should see both rows, saw %', n; END IF;

  -- 8. consistency trigger: a row cannot point at another patient's appointment
  RESET ROLE;
  BEGIN
    INSERT INTO public.patient_vitals (patient_id, doctor_id, appointment_id, created_by)
    VALUES (pat1, d, a2, d);
    RAISE EXCEPTION '8: mismatched patient accepted';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'VITALS_APPOINTMENT_MISMATCH' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.patient_vitals (patient_id, doctor_id, created_by) VALUES (pat1, d, d);
    RAISE EXCEPTION '8: row without visit or appointment accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- 9. deleting the appointment deletes its vitals; the patient and visit-linked rows are untouched
  DELETE FROM public.appointments WHERE id = a1;
  SELECT count(*) INTO n FROM public.patient_vitals WHERE appointment_id = a1;
  IF n <> 0 THEN RAISE EXCEPTION '9: vitals survived appointment delete'; END IF;
  -- (the provisional patient is released by the existing delete path; either way nothing is left behind)
END $$;
SELECT 'pass' AS result;
ROLLBACK;

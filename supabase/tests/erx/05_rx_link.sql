-- prescriptions.appointment_id / consult_mode: the link must stay inside the clinic and the patient,
-- the mode is one of four values, and inserts that use neither are unchanged.
-- Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/05_rx_link.sql
BEGIN;
DO $$
DECLARE
  d  uuid := gen_random_uuid();   -- clinic under test
  d2 uuid := gen_random_uuid();   -- another clinic
  ap1 uuid; ap2 uuid; ap_other uuid;
  pat1 uuid; pat2 uuid;
  rx uuid; rx_plain uuid;
  r public.prescriptions%ROWTYPE;
  m text;
  n int;
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Link"}'::jsonb
    FROM unnest(ARRAY[d, d2]) AS u;
  UPDATE public.profiles SET plan_status = 'trial', trial_end = now() + interval '5 days' WHERE id IN (d, d2);

  -- Clinic bookings create their patients.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d2, 'role', 'authenticated')::text, true);
  INSERT INTO public.appointments (doctor_id, patient_name, patient_phone, service_name, appointment_type,
                                   date, amount, token_number, payment_status)
  VALUES (d2, 'Other Clinic', '9000000201', 'Visit', 'clinic', today, 300, 'RL01', 'pending') RETURNING id INTO ap_other;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  INSERT INTO public.appointments (doctor_id, patient_name, patient_phone, service_name, appointment_type,
                                   date, amount, token_number, payment_status)
  VALUES (d, 'Patient One', '9000000202', 'Visit', 'clinic', today, 300, 'RL02', 'pending') RETURNING id, patient_id INTO ap1, pat1;
  INSERT INTO public.appointments (doctor_id, patient_name, patient_phone, service_name, appointment_type,
                                   date, amount, token_number, payment_status)
  VALUES (d, 'Patient Two', '9000000203', 'Visit', 'clinic', today, 300, 'RL03', 'pending') RETURNING id, patient_id INTO ap2, pat2;
  IF pat1 IS NULL OR pat2 IS NULL OR pat1 = pat2 THEN RAISE EXCEPTION 'setup: patients not created'; END IF;

  -- 0. Both columns are nullable and have no default.
  SELECT count(*) INTO n FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'prescriptions' AND is_nullable = 'YES' AND column_default IS NULL
     AND ((column_name = 'appointment_id' AND data_type = 'uuid') OR (column_name = 'consult_mode' AND data_type = 'text'));
  IF n <> 2 THEN RAISE EXCEPTION '0: columns missing or not plain nullable (%)', n; END IF;

  SET LOCAL ROLE authenticated;

  -- 1. A legacy insert with neither column: author filled as before, new columns empty.
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines)
  VALUES (d, pat1, 'Patient One', today, '[]'::jsonb) RETURNING * INTO r;
  rx_plain := r.id;
  IF r.appointment_id IS NOT NULL OR r.consult_mode IS NOT NULL OR r.created_by IS DISTINCT FROM d
     OR r.practitioner_id IS DISTINCT FROM (SELECT id FROM public.practitioners WHERE doctor_id = d AND is_primary) THEN
    RAISE EXCEPTION '1: legacy insert changed: %', to_jsonb(r);
  END IF;
  UPDATE public.prescriptions SET diagnosis = 'Fever' WHERE id = rx_plain;

  -- 2. The matching appointment works, with every allowed mode; explicit NULLs work too.
  FOREACH m IN ARRAY ARRAY['in_person', 'video', 'audio', 'chat'] LOOP
    INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines, appointment_id, consult_mode)
    VALUES (d, pat1, 'Patient One', today, '[]'::jsonb, ap1, m) RETURNING * INTO r;
    IF r.appointment_id IS DISTINCT FROM ap1 OR r.consult_mode IS DISTINCT FROM m THEN
      RAISE EXCEPTION '2: link not stored for %', m;
    END IF;
  END LOOP;
  rx := r.id;
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines, appointment_id, consult_mode)
  VALUES (d, pat1, 'Patient One', today, '[]'::jsonb, NULL, NULL);
  -- A prescription without a patient record has nothing to compare.
  INSERT INTO public.prescriptions (doctor_id, patient_name, date, medicines, appointment_id)
  VALUES (d, 'Patient One', today, '[]'::jsonb, ap1);

  -- 3. Another clinic's, another patient's and an unknown appointment are refused on insert.
  FOR n IN 1..3 LOOP
    BEGIN
      INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines, appointment_id)
      VALUES (d, pat1, 'Patient One', today, '[]'::jsonb, (ARRAY[ap_other, ap2, gen_random_uuid()])[n]);
      RAISE EXCEPTION '3: wrong appointment accepted on insert (case %)', n;
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM <> 'APPOINTMENT_MISMATCH' THEN RAISE; END IF;
    END;
  END LOOP;
  -- Another clinic's appointment is refused even when there is no patient to compare.
  BEGIN
    INSERT INTO public.prescriptions (doctor_id, patient_name, date, medicines, appointment_id)
    VALUES (d, 'No Record', today, '[]'::jsonb, ap_other);
    RAISE EXCEPTION '3: other clinic accepted without a patient';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'APPOINTMENT_MISMATCH' THEN RAISE; END IF;
  END;

  -- 4. The same on update; linking later and unlinking work.
  FOR n IN 1..2 LOOP
    BEGIN
      UPDATE public.prescriptions SET appointment_id = (ARRAY[ap_other, ap2])[n] WHERE id = rx_plain;
      RAISE EXCEPTION '4: wrong appointment accepted on update (case %)', n;
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM <> 'APPOINTMENT_MISMATCH' THEN RAISE; END IF;
    END;
  END LOOP;
  UPDATE public.prescriptions SET appointment_id = ap1 WHERE id = rx_plain;
  UPDATE public.prescriptions SET appointment_id = NULL WHERE id = rx_plain;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION '4: unlink touched % rows', n; END IF;

  -- 5. An unknown consult mode violates the check.
  BEGIN
    INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines, consult_mode)
    VALUES (d, pat1, 'Patient One', today, '[]'::jsonb, 'phone');
    RAISE EXCEPTION '5: consult_mode phone accepted';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE '%prescriptions_consult_mode_check%' THEN RAISE; END IF;
  END;
  RESET ROLE;

  -- 6. A caller of another clinic still cannot write here (RLS unchanged).
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines, appointment_id)
    VALUES (d, pat1, 'Patient One', today, '[]'::jsonb, ap1);
    RAISE EXCEPTION '6: stranger wrote a prescription';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  -- 7. Trusted writers (service role, no JWT) are not checked.
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  UPDATE public.prescriptions SET appointment_id = ap2 WHERE id = rx_plain;
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.prescriptions SET appointment_id = ap_other WHERE id = rx_plain;

  -- 8. Deleting the appointment keeps the prescription and clears the link.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  DELETE FROM public.appointments WHERE id = ap1;
  SELECT * INTO r FROM public.prescriptions WHERE id = rx;
  IF NOT FOUND OR r.appointment_id IS NOT NULL OR r.consult_mode IS DISTINCT FROM 'chat' THEN
    RAISE EXCEPTION '8: deleting the appointment damaged the prescription';
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

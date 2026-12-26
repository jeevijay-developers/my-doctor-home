-- Patient clinical flags, drug-linked allergies and the medication write-back
-- (20261224193500_erx_patient_flags.sql). Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/09_patient_flags.sql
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

-- '' on success, else the error text.
CREATE FUNCTION pg_temp.flags_as(_uid uuid, _patient uuid, _pregnancy text, _lactating boolean, _kidney text) RETURNS text LANGUAGE sql AS $f$
  SELECT pg_temp.val_as(_uid, format('SELECT public.set_patient_clinical_flags(%L, %L, %L, %L)', _patient, _pregnancy, _lactating, _kidney))
$f$;

CREATE FUNCTION pg_temp.sync_as(_uid uuid, _rx uuid) RETURNS text LANGUAGE sql AS $f$
  SELECT pg_temp.val_as(_uid, format('SELECT public.sync_prescription_medications(%L)', _rx))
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
  VALUES (u, _clinic, 'Flags Staff', 'flg-' || u, '+1598' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          _permissions, _clinic, 'active');
  IF _practitioner IS NOT NULL THEN
    UPDATE public.staff_members SET role = 'doctor', practitioner_id = _practitioner WHERE id = u;
    UPDATE public.practitioners SET user_id = u WHERE id = _practitioner;
  END IF;
  RETURN u;
END $f$;

DO $$
DECLARE
  owner_meta jsonb := '{"full_name":"Dr Owner"}';
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  d uuid := pg_temp.add_user(owner_meta);   -- multi-doctor clinic owner (Dr A), smart prescribing on
  o uuid := pg_temp.add_user(owner_meta);   -- another clinic, smart prescribing off
  stranger uuid := pg_temp.add_user('{"account_type":"staff"}');
  rx_perms jsonb := '{"prescriptions.view": true, "prescriptions.edit": true}';
  records jsonb := '{"patients.medical_records": true}';
  pa uuid; pb uuid; ub uuid;
  rec uuid; no_rec uuid; gone uuid; other_rec uuid; editor uuid;
  p1 uuid; p2 uuid; po uuid;                -- Dr A's patient, Dr B's patient, the other clinic's patient
  drug uuid; al uuid; manual uuid; rx uuid; rx_b uuid; rx_o uuid;
  f public.patient_clinical_flags%ROWTYPE;
  r record; before jsonb;
  u uuid; t text; n int;
BEGIN
  -- ---- setup ----
  UPDATE public.profiles SET plan_tier = 'premium', plan_status = 'active', plan_end = now() + interval '30 days'
   WHERE id IN (d, o);
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, reason, granted_by) VALUES
    (d, 'multi_doctor', true, 'test', d), (d, 'erx_smart', true, 'test', d), (o, 'erx_smart', false, 'test', o);
  INSERT INTO public.clinic_doctor_seats (doctor_id, extra_seats, reason) VALUES (d, 2, 'test');
  INSERT INTO public.website_settings (doctor_id) VALUES (d) ON CONFLICT DO NOTHING;
  pa := public.primary_practitioner_id(d);
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr B', 'dr-b-flags') RETURNING id INTO pb;
  ub := pg_temp.add_staff(d, rx_perms || records, pb);
  rec := pg_temp.add_staff(d, records);
  no_rec := pg_temp.add_staff(d, rx_perms || '{"patients.view": true, "patients.edit": true}');
  gone := pg_temp.add_staff(d, rx_perms || records);
  UPDATE public.staff_members SET status = 'inactive' WHERE id = gone;
  other_rec := pg_temp.add_staff(o, rx_perms || records);
  editor := pg_temp.add_staff(d, rx_perms);
  INSERT INTO public.patients (doctor_id, name, phone) VALUES (d, 'Flags Pone', '9000000901') RETURNING id INTO p1;
  INSERT INTO public.patients (doctor_id, name, phone) VALUES (o, 'Flags Pother', '9000000903') RETURNING id INTO po;
  INSERT INTO public.appointments (doctor_id, patient_name, patient_phone, service_name, appointment_type,
                                   date, amount, token_number, payment_status, practitioner_id)
  VALUES (d, 'Flags Ptwo', '9000000902', 'Visit', 'clinic', today, 0, 'FL02', 'pending', pb) RETURNING patient_id INTO p2;
  IF p2 IS NULL THEN
    INSERT INTO public.patients (doctor_id, name, phone) VALUES (d, 'Flags Ptwo', '9000000902') RETURNING id INTO p2;
    UPDATE public.appointments SET patient_id = p2 WHERE doctor_id = d AND token_number = 'FL02';
  END IF;
  IF NOT public.clinic_erx_enabled(d) OR public.clinic_erx_enabled(o) THEN RAISE EXCEPTION 'setup: feature switches'; END IF;

  -- ---- 1. Flags: owner and staff with patients.medical_records; one row, stamped ----
  t := pg_temp.flags_as(d, p1, 'yes', false, 'unknown');
  SELECT * INTO f FROM public.patient_clinical_flags WHERE patient_id = p1;
  IF t <> '' OR f.doctor_id IS DISTINCT FROM d OR f.pregnancy <> 'yes' OR f.lactating OR f.kidney <> 'unknown' OR f.updated_by IS DISTINCT FROM d THEN
    RAISE EXCEPTION '1: owner: % / %', t, to_jsonb(f);
  END IF;
  t := pg_temp.flags_as(rec, p1, 'no', true, 'severe');
  SELECT * INTO f FROM public.patient_clinical_flags WHERE patient_id = p1;
  IF t <> '' OR f.pregnancy <> 'no' OR NOT f.lactating OR f.kidney <> 'severe' OR f.updated_by IS DISTINCT FROM rec THEN
    RAISE EXCEPTION '1: staff: % / %', t, to_jsonb(f);
  END IF;
  -- Medical-record data: it works without smart prescribing, like allergies.
  t := pg_temp.flags_as(o, po, 'unknown', false, 'normal');
  IF t <> '' THEN RAISE EXCEPTION '1: clinic without smart prescribing: %', t; END IF;

  -- ---- 2. Flags refused ----
  FOREACH u IN ARRAY ARRAY[no_rec, gone, other_rec, o, stranger] LOOP
    t := pg_temp.flags_as(u, p1, 'yes', false, 'mild');
    IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '2: % wrote flags: %', u, t; END IF;
    t := pg_temp.val_as(u, format('SELECT count(*) FROM public.patient_clinical_flags WHERE patient_id = %L', p1));
    IF t IS DISTINCT FROM '0' THEN RAISE EXCEPTION '2: % reads flags: %', u, t; END IF;
    t := pg_temp.val_as(u, format('UPDATE public.patient_clinical_flags SET kidney = ''mild'' WHERE patient_id = %L RETURNING kidney', p1));
    IF t IS NOT NULL THEN RAISE EXCEPTION '2: % updated flags directly: %', u, t; END IF;
  END LOOP;
  FOREACH u IN ARRAY ARRAY[d, rec, ub] LOOP
    t := pg_temp.flags_as(u, po, 'yes', false, 'mild');
    IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '2: % wrote another clinic''s patient: %', u, t; END IF;
  END LOOP;
  t := pg_temp.flags_as(d, gen_random_uuid(), 'yes', false, 'mild');
  IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '2: unknown patient: %', t; END IF;
  IF (SELECT to_jsonb(x) FROM public.patient_clinical_flags x WHERE patient_id = p1) IS DISTINCT FROM to_jsonb(f) THEN
    RAISE EXCEPTION '2: a refused call changed the flags';
  END IF;

  -- ---- 3. Invalid values ----
  FOR r IN SELECT * FROM (VALUES ('maybe', false, 'normal'), ('yes', false, 'bad'), (NULL, false, 'normal'),
                                 ('yes', NULL, 'normal'), ('yes', false, NULL)) AS v(p, l, k) LOOP
    t := pg_temp.flags_as(d, p1, r.p, r.l, r.k);
    IF t IS DISTINCT FROM 'INVALID_VALUE' THEN RAISE EXCEPTION '3: % gave %', r, t; END IF;
  END LOOP;

  -- ---- 4. The table itself: same access, and only with the patient's own clinic ----
  FOREACH u IN ARRAY ARRAY[d, rec, ub] LOOP
    t := pg_temp.val_as(u, format('SELECT kidney FROM public.patient_clinical_flags WHERE patient_id = %L', p1));
    IF t IS DISTINCT FROM 'severe' THEN RAISE EXCEPTION '4: % reads %', u, t; END IF;
  END LOOP;
  t := pg_temp.val_as(rec, format('INSERT INTO public.patient_clinical_flags (patient_id, doctor_id, updated_by) VALUES (%L, %L, %L) RETURNING updated_by', p2, d, stranger));
  IF t IS DISTINCT FROM rec::text THEN RAISE EXCEPTION '4: direct insert: %', t; END IF;
  t := pg_temp.val_as(no_rec, format('INSERT INTO public.patient_clinical_flags (patient_id, doctor_id) VALUES (%L, %L) ON CONFLICT DO NOTHING RETURNING kidney', p2, d));
  IF t IS DISTINCT FROM 'denied' THEN RAISE EXCEPTION '4: insert without permission: %', t; END IF;
  DELETE FROM public.patient_clinical_flags WHERE patient_id = po;
  t := pg_temp.val_as(d, format('INSERT INTO public.patient_clinical_flags (patient_id, doctor_id) VALUES (%L, %L) RETURNING kidney', po, d));
  IF t IS DISTINCT FROM 'FLAGS_CLINIC_MISMATCH' THEN RAISE EXCEPTION '4: another clinic''s patient: %', t; END IF;

  -- ---- 5. 'Own patients only' clinics: a doctor login keeps to their patients, as with allergies ----
  t := pg_temp.flags_as(ub, p1, 'no', true, 'severe');
  IF t <> '' THEN RAISE EXCEPTION '5: shared clinic, Dr B: %', t; END IF;
  UPDATE public.website_settings SET clinical_visibility = 'treating' WHERE doctor_id = d;
  t := pg_temp.flags_as(ub, p1, 'yes', false, 'mild');
  IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '5: Dr B wrote Dr A''s patient: %', t; END IF;
  t := pg_temp.val_as(ub, format('SELECT count(*) FROM public.patient_clinical_flags WHERE patient_id = %L', p1));
  IF t IS DISTINCT FROM '0' THEN RAISE EXCEPTION '5: Dr B reads Dr A''s patient: %', t; END IF;
  t := pg_temp.flags_as(ub, p2, 'no', false, 'mild');
  IF t <> '' THEN RAISE EXCEPTION '5: Dr B''s own patient: %', t; END IF;
  t := pg_temp.val_as(ub, format('SELECT kidney FROM public.patient_clinical_flags WHERE patient_id = %L', p2));
  IF t IS DISTINCT FROM 'mild' THEN RAISE EXCEPTION '5: Dr B reads own patient: %', t; END IF;
  t := pg_temp.flags_as(rec, p1, 'no', true, 'severe');
  IF t <> '' THEN RAISE EXCEPTION '5: reception is not limited: %', t; END IF;

  -- ---- 6. An allergy can name a master drug; deleting the drug keeps the allergy ----
  INSERT INTO public.drug_master (generic_name, strength, form) VALUES ('Zzqflagcillin', '500 mg', 'capsule') RETURNING id INTO drug;
  t := pg_temp.val_as(rec, format('INSERT INTO public.patient_allergies (patient_id, doctor_id, allergy_type, allergy_name, drug_id) VALUES (%L, %L, ''drug'', ''Zzqflagcillin'', %L) RETURNING id', p1, d, drug));
  al := t::uuid;
  IF (SELECT drug_id FROM public.patient_allergies WHERE id = al) IS DISTINCT FROM drug THEN RAISE EXCEPTION '6: link not saved'; END IF;
  t := pg_temp.val_as(rec, format('UPDATE public.patient_allergies SET drug_id = %L WHERE id = %L RETURNING id', gen_random_uuid(), al));
  IF t NOT LIKE '%foreign key%' THEN RAISE EXCEPTION '6: unknown drug accepted: %', t; END IF;
  DELETE FROM public.drug_master WHERE id = drug;
  SELECT count(*) INTO n FROM public.patient_allergies WHERE id = al AND drug_id IS NULL AND allergy_name = 'Zzqflagcillin';
  IF n <> 1 THEN RAISE EXCEPTION '6: the allergy did not survive its drug'; END IF;

  -- ---- 7. Write-back: every line shape once; two schedules of one medicine share a row ----
  t := pg_temp.val_as(d, format('INSERT INTO public.patient_medications (patient_id, doctor_id, medicine_name, dosage) VALUES (%L, %L, ''Dolo 650 mg'', ''by hand'') RETURNING id', p1, d));
  manual := t::uuid;
  SELECT to_jsonb(m) INTO before FROM public.patient_medications m WHERE id = manual;
  IF before->>'source' <> 'manual' OR before->>'prescription_id' IS NOT NULL THEN RAISE EXCEPTION '7: manual defaults: %', before; END IF;
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, practitioner_id, date, diagnosis, medicines)
  VALUES (d, p1, 'Flags Pone', pb, DATE '2026-03-10', 'Fever', '[
    {"name":"Dolo","strength":"650 mg","morning":1,"afternoon":0,"evening":1,"durationDays":5,"food":"after"},
    {"name":"Bare"},
    {"name":"Textual","strength":"5 ml","morning":"1","afternoon":"0","evening":"0","durationDays":"3"},
    {"name":"Azee 500 mg","strength":"500 mg","every_hours":8,"durationDays":3,"dose_amount":2,"unit":"tablet"},
    {"name":"Sosmed","strength":"10 mg","sos":true,"max_per_day":3,"durationDays":0,"dose_amount":1,"unit":"drops"},
    {"name":"Statmed","strength":"1 g","stat":true,"durationDays":0},
    {"name":"Weekly","strength":"7.5 mg","morning":1,"durationDays":28,"instruction":"Once a week only"},
    {"name":"Taperone","strength":"5 mg","unit":"tablet","dose_amount":2,"durationDays":0,"taper":[{"days":5,"morning":1,"afternoon":0,"evening":1},{"days":3,"morning":1,"afternoon":0,"evening":0,"dose_amount":0.5}]},
    {"name":"DOLO","strength":"650 MG","morning":1,"durationDays":10},
    {"name":"dolo 650 mg","morning":1,"evening":1,"durationDays":5},
    {"name":"Stepdown","strength":"5 mg","unit":"tablet","dose_amount":2,"morning":1,"durationDays":1},
    {"name":"Stepdown","strength":"5 mg","unit":"tablet","dose_amount":1,"evening":1,"durationDays":0},
    {"name":"Loadmed","strength":"250 mg","unit":"tablet","dose_amount":1,"stat":true},
    {"name":"Loadmed","strength":"250 mg","unit":"tablet","dose_amount":1,"every_hours":12,"durationDays":4},
    {"name":"  ","strength":"1 mg"}, "junk", null]'::jsonb) RETURNING id INTO rx;
  t := pg_temp.sync_as(editor, rx);
  IF t::jsonb IS DISTINCT FROM '{"inserted": 10, "skipped": 1}'::jsonb THEN RAISE EXCEPTION '7: first call: %', t; END IF;
  FOR r IN
    SELECT w.*, to_jsonb(m) AS got
      FROM (VALUES
        ('Dolo 650 mg',    '650 mg',            '1-0-1 for 5 days; 1-0-0 for 10 days', DATE '2026-03-20'),
        ('Stepdown 5 mg',  '5 mg',              '2 tablets, 1-0-0 for 1 day; 1 tablet, 0-0-1', NULL),
        ('Loadmed 250 mg', '250 mg, 1 tablet',  'Once; Every 12 hours for 4 days', DATE '2026-03-14'),
        ('Bare',           NULL,                NULL,                        NULL),
        ('Textual 5 ml',   '5 ml',              '1-0-0',                     DATE '2026-03-13'),
        ('Azee 500 mg',    '500 mg, 2 tablets', 'Every 8 hours',             DATE '2026-03-13'),
        ('Sosmed 10 mg',   '10 mg, 1 drop',     'When needed',               NULL),
        ('Statmed 1 g',    '1 g',               'Once',                      DATE '2026-03-10'),
        ('Weekly 7.5 mg',  '7.5 mg',            '1-0-0 (Once a week only)',  DATE '2026-04-07'),
        ('Taperone 5 mg',  '5 mg',
         'Tapering: 2 tablets 1-0-1 for 5 days, then 0.5 tablet 1-0-0 for 3 days', DATE '2026-03-18')
      ) AS w(name, dosage, frequency, end_date)
      LEFT JOIN public.patient_medications m ON m.prescription_id = rx AND m.medicine_name = w.name
  LOOP
    IF r.got IS NULL
       OR r.got->>'dosage' IS DISTINCT FROM r.dosage OR r.got->>'frequency' IS DISTINCT FROM r.frequency
       OR (r.got->>'end_date')::date IS DISTINCT FROM r.end_date OR r.got->>'start_date' IS DISTINCT FROM '2026-03-10'
       OR r.got->>'status' IS DISTINCT FROM 'active' OR r.got->>'source' IS DISTINCT FROM 'prescription'
       OR r.got->>'purpose' IS DISTINCT FROM 'Fever' OR r.got->>'prescribed_by' IS DISTINCT FROM 'Dr B'
       OR r.got->>'patient_id' IS DISTINCT FROM p1::text OR r.got->>'doctor_id' IS DISTINCT FROM d::text
       OR r.got->>'created_by' IS DISTINCT FROM editor::text THEN
      RAISE EXCEPTION '7: % is %', r.name, r.got;
    END IF;
  END LOOP;

  -- ---- 8. A second call adds nothing and keeps edits; manual rows never change ----
  UPDATE public.patient_medications SET status = 'completed', dosage = 'edited' WHERE prescription_id = rx AND medicine_name = 'Dolo 650 mg';
  t := pg_temp.sync_as(d, rx);
  IF t::jsonb IS DISTINCT FROM '{"inserted": 0, "skipped": 14}'::jsonb THEN RAISE EXCEPTION '8: second call: %', t; END IF;
  SELECT count(*) INTO n FROM public.patient_medications WHERE prescription_id = rx;
  IF n <> 10 THEN RAISE EXCEPTION '8: % rows', n; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patient_medications WHERE prescription_id = rx AND status = 'completed' AND dosage = 'edited') THEN
    RAISE EXCEPTION '8: the second call undid an edit';
  END IF;
  IF (SELECT to_jsonb(m) FROM public.patient_medications m WHERE id = manual) IS DISTINCT FROM before THEN
    RAISE EXCEPTION '8: the manual row changed';
  END IF;

  -- ---- 9. Write-back refused; treating mode is still on ----
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, practitioner_id, medicines)
  VALUES (d, p1, 'Flags Pone', pa, '[{"name":"Refused"}]') RETURNING id INTO rx_b;
  FOREACH u IN ARRAY ARRAY[
    rec, gone, other_rec, o, stranger, ub,
    pg_temp.add_staff(d, '{"prescriptions.view": true, "prescriptions.create": true, "patients.medical_records": true}'),
    pg_temp.add_staff(d, '{"prescriptions.edit": true}')] LOOP
    t := pg_temp.sync_as(u, rx_b);
    IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '9: % synced: %', u, t; END IF;
  END LOOP;
  t := pg_temp.sync_as(d, gen_random_uuid());
  IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '9: unknown id: %', t; END IF;
  IF EXISTS (SELECT 1 FROM public.patient_medications WHERE prescription_id = rx_b) THEN RAISE EXCEPTION '9: a refused call stored a row'; END IF;
  t := pg_temp.sync_as(ub, rx);   -- their own prescription
  IF t::jsonb IS DISTINCT FROM '{"inserted": 0, "skipped": 14}'::jsonb THEN RAISE EXCEPTION '9: the author: %', t; END IF;

  -- Smart prescribing off, no patient record, no medicines.
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, medicines)
  VALUES (o, po, 'Flags Pother', '[{"name":"Off"}]') RETURNING id INTO rx_o;
  t := pg_temp.sync_as(o, rx_o);
  IF t IS DISTINCT FROM 'FEATURE_OFF' THEN RAISE EXCEPTION '9: feature off: %', t; END IF;
  t := pg_temp.sync_as(stranger, rx_o);
  IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '9: stranger, feature off: %', t; END IF;
  UPDATE public.prescriptions SET medicines = '[]' WHERE id = rx_b;
  t := pg_temp.sync_as(d, rx_b);
  IF t::jsonb IS DISTINCT FROM '{"inserted": 0, "skipped": 0}'::jsonb THEN RAISE EXCEPTION '9: no medicines: %', t; END IF;
  UPDATE public.prescriptions SET patient_id = NULL WHERE id = rx_b;
  t := pg_temp.sync_as(d, rx_b);
  IF t IS DISTINCT FROM 'PATIENT_REQUIRED' THEN RAISE EXCEPTION '9: no patient: %', t; END IF;

  -- ---- 10. A clinic cannot tag its rows with another clinic's prescription ----
  t := pg_temp.val_as(o, format('INSERT INTO public.patient_medications (patient_id, doctor_id, medicine_name, prescription_id) VALUES (%L, %L, ''Squat'', %L) RETURNING id', po, o, rx));
  IF t IS DISTINCT FROM 'MEDICATION_CLINIC_MISMATCH' THEN RAISE EXCEPTION '10: %', t; END IF;

  -- ---- 11. Deleting: the prescription leaves its medications, the patient takes everything ----
  DELETE FROM public.prescriptions WHERE id = rx;
  SELECT count(*) INTO n FROM public.patient_medications WHERE patient_id = p1 AND source = 'prescription' AND prescription_id IS NULL;
  IF n <> 10 THEN RAISE EXCEPTION '11: % medications left after the prescription was deleted', n; END IF;
  DELETE FROM public.patients WHERE id = p1;
  IF EXISTS (SELECT 1 FROM public.patient_clinical_flags WHERE patient_id = p1) THEN RAISE EXCEPTION '11: flags outlived the patient'; END IF;

  -- ---- 12. Grants ----
  IF has_function_privilege('anon', 'public.set_patient_clinical_flags(uuid,text,boolean,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.sync_prescription_medications(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.erx_line_schedule(jsonb)', 'EXECUTE')
     OR has_table_privilege('anon', 'public.patient_clinical_flags', 'SELECT') THEN
    RAISE EXCEPTION '12: something is too open';
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

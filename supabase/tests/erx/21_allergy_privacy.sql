-- Allergy details in check_prescription_safety only for logins that may read medical records: the owner, a doctor
-- login and staff with patients.medical_records see the full message; other staff allowed to call get the same block
-- with a message that names no allergy, severity, reaction or class. Strangers are still refused.
-- Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/21_allergy_privacy.sql
BEGIN;

-- [line, code, tier] of every alert, in the order returned.
CREATE FUNCTION pg_temp.brief(_j jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_array(a->'line', a->'code', a->'tier') ORDER BY ord), '[]'::jsonb)
    FROM jsonb_array_elements(_j->'alerts') WITH ORDINALITY AS t(a, ord)
$$;

DO $$
DECLARE
  d        uuid := gen_random_uuid();   -- clinic with erx
  o        uuid := gen_random_uuid();   -- another clinic with erx
  sa       uuid := gen_random_uuid();   -- platform owner (adds the class rule)
  s_mr     uuid := gen_random_uuid();   -- staff of d: prescriptions.create + patients.medical_records
  s_mrv    uuid := gen_random_uuid();   -- staff of d: prescriptions.view + patients.medical_records
  s_create uuid := gen_random_uuid();   -- staff of d: prescriptions.create only
  s_view   uuid := gen_random_uuid();   -- staff of d: prescriptions.view only
  s_off    uuid := gen_random_uuid();   -- staff of d: prescriptions.create, patients.medical_records set false
  s_none   uuid := gen_random_uuid();   -- staff of d: patients.medical_records but no prescription permission
  s_gone   uuid := gen_random_uuid();   -- staff of d with every permission, but inactive
  s_other  uuid := gen_random_uuid();   -- staff of o: prescriptions.create + patients.medical_records
  doc      uuid := gen_random_uuid();   -- doctor login of d: prescriptions.view only
  stranger uuid := gen_random_uuid();
  pb uuid; p uuid; r_class uuid;
  meds constant jsonb := '[{"name":"Zzqprivatol 500 mg"},{"name":"Zzqprivoxin"}]';
  expected_brief constant jsonb := '[[0,"ALLERGY_DIRECT","block"],[1,"ALLERGY_CLASS","block"]]';
  full_direct constant text := 'Patient has a recorded allergy to Zzqprivatol (severe, Zzqhives)';
  full_class constant text := 'Patient has a recorded allergy to Zzqprivatol (severe, Zzqhives); zzqprivoxin belongs to the same group: Zzqprivgroup';
  hidden constant text := 'This medicine matches an allergy recorded for this patient. Ask a doctor or check the patient record.';
  u uuid; j jsonb; w text;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Privacy"}'::jsonb
    FROM unnest(ARRAY[d, o]) AS x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[sa, s_mr, s_mrv, s_create, s_view, s_off, s_none, s_gone, s_other, doc, stranger]) AS x;
  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  UPDATE public.profiles SET plan_tier = 'premium', plan_status = 'active', plan_end = now() + interval '30 days'
   WHERE id IN (d, o);
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, reason, granted_by) VALUES
    (d, 'multi_doctor', true, 'test', d), (d, 'erx_smart', true, 'test', d), (o, 'erx_smart', true, 'test', o);
  INSERT INTO public.clinic_doctor_seats (doctor_id, extra_seats, reason) VALUES (d, 2, 'test');
  PERFORM public.primary_practitioner_id(d);
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr Login', 'dr-login-privacy') RETURNING id INTO pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status, role, practitioner_id)
  VALUES (doc, d, 'Dr Login', 'drl-' || doc, '+1621' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"prescriptions.view": true}', d, 'active', 'doctor', pb);
  UPDATE public.practitioners SET user_id = doc WHERE id = pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (s_mr, d, 'Mr', 'mr-' || s_mr, '+1622' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.create": true, "patients.medical_records": true}', d, 'active'),
    (s_mrv, d, 'Mrv', 'mrv-' || s_mrv, '+1623' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true, "patients.medical_records": true}', d, 'active'),
    (s_create, d, 'Cr', 'cr-' || s_create, '+1624' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.create": true}', d, 'active'),
    (s_view, d, 'Vw', 'vw-' || s_view, '+1625' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true}', d, 'active'),
    (s_off, d, 'Off', 'off-' || s_off, '+1626' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.create": true, "patients.medical_records": false}', d, 'active'),
    (s_none, d, 'None', 'none-' || s_none, '+1627' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"patients.view": true, "patients.medical_records": true}', d, 'active'),
    (s_gone, d, 'Gone', 'gone-' || s_gone, '+1628' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.create": true, "prescriptions.view": true, "patients.medical_records": true}', d, 'inactive'),
    (s_other, o, 'Other', 'oth-' || s_other, '+1629' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.create": true, "patients.medical_records": true}', o, 'active');

  INSERT INTO public.patients (doctor_id, name, phone) VALUES (d, 'Privacy Pone', '9000000921') RETURNING id INTO p;
  INSERT INTO public.patient_allergies (patient_id, doctor_id, allergy_type, allergy_name, severity, reaction, created_by, updated_by)
    VALUES (p, d, 'drug', 'Zzqprivatol', 'severe', 'Zzqhives', d, d);

  -- Only the class rule of this test is on, whatever else the database holds.
  UPDATE public.erx_rules SET enabled = false;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r_class := public.upsert_erx_rule('{"kind":"allergy_class","name":"Zzq privacy class","params":{"label":"Zzqprivgroup","members":["zzqprivatol","zzqprivoxin"]},"severity":"block","source":"zzq rule list"}'::jsonb);
  PERFORM public.mark_erx_rule_reviewed(r_class, 'Dr Reviewer', '2026-01-01');
  PERFORM public.set_erx_rule_enabled(r_class, true);
  RESET ROLE;

  -- 1. The owner, staff with patients.medical_records and a doctor login see the full messages.
  FOREACH u IN ARRAY ARRAY[d, s_mr, s_mrv, doc] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    j := public.check_prescription_safety(d, p, meds, 'in_person');
    RESET ROLE;
    IF (j->>'ok')::boolean IS NOT TRUE OR pg_temp.brief(j) IS DISTINCT FROM expected_brief THEN
      RAISE EXCEPTION '1: % alerts: %', u, j;
    END IF;
    IF j->'alerts'->0 IS DISTINCT FROM jsonb_build_object('tier', 'block', 'code', 'ALLERGY_DIRECT', 'line', 0,
         'message', full_direct, 'source', 'patient record') THEN
      RAISE EXCEPTION '1: % direct: %', u, j->'alerts'->0;
    END IF;
    IF j->'alerts'->1 IS DISTINCT FROM jsonb_build_object('tier', 'block', 'code', 'ALLERGY_CLASS', 'line', 1,
         'message', full_class, 'source', 'zzq rule list', 'rule_id', r_class) THEN
      RAISE EXCEPTION '1: % class: %', u, j->'alerts'->1;
    END IF;
  END LOOP;

  -- 2. Staff who may prescribe or view prescriptions but not read medical records: the same block, no details anywhere.
  FOREACH u IN ARRAY ARRAY[s_create, s_view, s_off] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    j := public.check_prescription_safety(d, p, meds, 'in_person');
    RESET ROLE;
    IF (j->>'ok')::boolean IS NOT TRUE OR pg_temp.brief(j) IS DISTINCT FROM expected_brief THEN
      RAISE EXCEPTION '2: % alerts: %', u, j;
    END IF;
    IF j->'alerts'->0 IS DISTINCT FROM jsonb_build_object('tier', 'block', 'code', 'ALLERGY_DIRECT', 'line', 0,
         'message', hidden, 'source', 'patient record') THEN
      RAISE EXCEPTION '2: % direct: %', u, j->'alerts'->0;
    END IF;
    IF j->'alerts'->1 IS DISTINCT FROM jsonb_build_object('tier', 'block', 'code', 'ALLERGY_CLASS', 'line', 1,
         'message', hidden, 'source', 'zzq rule list', 'rule_id', r_class) THEN
      RAISE EXCEPTION '2: % class: %', u, j->'alerts'->1;
    END IF;
    FOREACH w IN ARRAY ARRAY['zzqprivatol', 'zzqprivoxin', 'zzqhives', 'zzqprivgroup', 'severe', 'privacy class'] LOOP
      IF strpos(lower(j::text), w) > 0 THEN RAISE EXCEPTION '2: % sees %: %', u, w, j; END IF;
    END LOOP;
    IF j->'checked'->'kinds' IS DISTINCT FROM '["allergy","allergy_class","schedule"]'::jsonb THEN
      RAISE EXCEPTION '2: % kinds: %', u, j;
    END IF;
  END LOOP;

  -- 3. Strangers, staff without a prescription permission, inactive staff and another clinic are still refused.
  FOREACH u IN ARRAY ARRAY[stranger, s_none, s_gone, s_other, o, sa] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    j := public.check_prescription_safety(d, p, meds, 'in_person');
    RESET ROLE;
    IF j IS DISTINCT FROM '{"ok": false, "error": "FORBIDDEN"}'::jsonb THEN RAISE EXCEPTION '3: % got %', u, j; END IF;
  END LOOP;

  -- 4. A doctor login that is no longer active is refused; one that is active again sees the details again.
  -- Doctor logins are changed by the owner only (guard_doctor_role_staff).
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  UPDATE public.staff_members SET status = 'inactive' WHERE id = doc;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', doc, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.check_prescription_safety(d, p, meds, 'in_person');
  RESET ROLE;
  IF j IS DISTINCT FROM '{"ok": false, "error": "FORBIDDEN"}'::jsonb THEN RAISE EXCEPTION '4: inactive doctor login got %', j; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  UPDATE public.staff_members SET status = 'active' WHERE id = doc;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', doc, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.check_prescription_safety(d, p, meds, 'in_person');
  RESET ROLE;
  IF j->'alerts'->0->>'message' IS DISTINCT FROM full_direct THEN RAISE EXCEPTION '4: doctor login again: %', j; END IF;

  -- 5. Taking patients.medical_records away hides the details at once.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  UPDATE public.staff_members SET permissions = '{"prescriptions.create": true}' WHERE id = s_mr;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_mr, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.check_prescription_safety(d, p, meds, 'in_person');
  RESET ROLE;
  IF pg_temp.brief(j) IS DISTINCT FROM expected_brief OR j->'alerts'->0->>'message' IS DISTINCT FROM hidden
     OR strpos(lower(j::text), 'zzqprivatol') > 0 THEN
    RAISE EXCEPTION '5: revoked: %', j;
  END IF;

  -- 6. The grants are unchanged.
  IF has_function_privilege('anon', 'public.check_prescription_safety(uuid,uuid,jsonb,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.check_prescription_safety(uuid,uuid,jsonb,text)', 'EXECUTE') THEN
    RAISE EXCEPTION '6: grants';
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

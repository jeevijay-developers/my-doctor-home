-- Allergy checks in check_prescription_safety: the patient's own drug allergies (by id, name and combination word),
-- reviewed class rules, whose allergies count, and the key cases of 10_rules_framework.sql again.
-- Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/11_allergy.sql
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
  d_off    uuid := gen_random_uuid();   -- clinic with erx blocked
  sa       uuid := gen_random_uuid();   -- platform owner
  s_create uuid := gen_random_uuid();   -- staff of d: prescriptions.create
  s_none   uuid := gen_random_uuid();   -- staff of d: neither
  stranger uuid := gen_random_uuid();
  p uuid; po uuid;
  drug_a uuid; drug_a2 uuid; drug_x uuid; drug_brand uuid; drug_combo uuid;
  al uuid; al2 uuid; r_class uuid; r_class2 uuid; r_policy uuid;
  direct constant jsonb := '[[0,"ALLERGY_DIRECT","block"]]';
  none   constant jsonb := '[]';
  cls jsonb := '{"kind":"allergy_class","name":"Zzq class","params":{"label":"Zzqcillins","members":["zzqcillin","zzqoxacillin","zzqamox zzqclav acid"]},"severity":"warn","source":"zzq test"}';
  u uuid; q text; j jsonb; c record;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Erx"}'::jsonb
    FROM unnest(ARRAY[d, o, d_off]) AS x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[sa, s_create, s_none, stranger]) AS x;
  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (s_create, d, 'Cr', 'c-' || s_create, '+1152' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"prescriptions.create": true}', d, 'active'),
    (s_none, d, 'No', 'n-' || s_none, '+1153' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"patients.view": true}', d, 'active');
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by) VALUES
    (d, 'erx_smart', true, d), (o, 'erx_smart', true, o), (d_off, 'erx_smart', false, d_off);
  INSERT INTO public.patients (doctor_id, name, phone) VALUES (d, 'Allergy Pone', '9000000911') RETURNING id INTO p;
  INSERT INTO public.patients (doctor_id, name, phone) VALUES (o, 'Allergy Pother', '9000000912') RETURNING id INTO po;

  INSERT INTO public.drug_master (generic_name, strength, form) VALUES ('Zzqalphine', '10 mg', 'tablet') RETURNING id INTO drug_a;
  INSERT INTO public.drug_master (generic_name, strength, form) VALUES ('Zzqalphine', '20 mg', 'tablet') RETURNING id INTO drug_a2;
  INSERT INTO public.drug_master (generic_name, strength, form, schedule_class) VALUES ('Zzqxamine', '10 mg', 'tablet', 'x') RETURNING id INTO drug_x;
  INSERT INTO public.drug_master (generic_name, brand_name, composition, strength, form)
    VALUES ('Zzqmain', 'Zzqbrandy', 'Zzqmain 10 mg + Zzqhidden 5 mg', '10 mg', 'tablet') RETURNING id INTO drug_brand;
  INSERT INTO public.drug_master (generic_name, composition, strength, form)
    VALUES ('Zzqcombo', 'Zzqcillin 10 mg + Zzqother 5 mg', '10 mg', 'tablet') RETURNING id INTO drug_combo;

  SELECT id INTO r_policy FROM public.erx_rules
   WHERE kind = 'schedule_policy' AND name = 'Schedule X and NDPS drugs are not prescribed by teleconsultation';
  -- From here on only this rule is on, whatever else the database holds.
  UPDATE public.erx_rules SET enabled = (id = r_policy);

  -- 1. The key comparisons.
  FOR c IN SELECT * FROM (VALUES
    ('amoxicillin', 'amoxicillin', true, true),
    ('amoxicillin', 'amoxicillin trihydrate', true, true),
    ('amoxicillin', 'amoxicillin + clavulanic acid', true, true),
    ('amoxicillin clavulanic acid', 'amoxicillin + clavulanic acid', true, true),
    ('amoxicillin + clavulanic acid', 'cefixime + clavulanic acid', true, false),
    ('amoxicillin clavulanic acid', 'cefixime + clavulanic acid', true, false),
    ('folic acid', 'clavulanic acid', false, false),
    ('cillin', 'amoxicillin', false, false),
    ('na', 'diclofenac na', false, false),
    ('', 'amoxicillin', false, false),
    ('', '', false, false)) AS v(a, b, shares, matches) LOOP
    IF public.erx_keys_share_ingredient(c.a, c.b) IS DISTINCT FROM c.shares OR public.erx_keys_share_ingredient(c.b, c.a) IS DISTINCT FROM c.shares
       OR public.erx_keys_match(c.a, c.b) IS DISTINCT FROM c.matches OR public.erx_keys_match(c.b, c.a) IS DISTINCT FROM c.matches THEN
      RAISE EXCEPTION '1: % / %', c.a, c.b;
    END IF;
  END LOOP;
  FOR c IN SELECT * FROM (VALUES
    ('diclofenac sodium', 'diclofenac'),
    ('sodium valproate', 'valproate'),
    ('dexamethasone sodium phosphate', 'dexamethasone'),
    ('allergic to penicillin group', 'penicillin'),
    ('amoxicillin trihydrate + clavulanate potassium', 'amoxicillin + clavulanate'),
    ('potassium chloride', 'potassium chloride'),
    ('potassium allergy', 'potassium'),
    ('sodium chloride eye', 'sodium chloride'),
    ('sodium acid phosphate', 'sodium acid phosphate'),
    ('drug allergy', 'drug allergy'),
    ('vitamin k', 'vitamin k'),
    ('', '')) AS v(k, core) LOOP
    IF public.erx_allergy_key(c.k) IS DISTINCT FROM c.core THEN RAISE EXCEPTION '1: key of %: %', c.k, public.erx_allergy_key(c.k); END IF;
  END LOOP;
  FOREACH q IN ARRAY ARRAY['erx_allergy_key(text)', 'erx_words_within(text,text)', 'erx_keys_share_ingredient(text,text)', 'erx_keys_match(text,text)'] LOOP
    IF has_function_privilege('anon', 'public.' || q, 'EXECUTE') OR has_function_privilege('authenticated', 'public.' || q, 'EXECUTE') THEN
      RAISE EXCEPTION '1: clients can call %', q;
    END IF;
  END LOOP;

  -- 2. One allergy against one line, no class rule on.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  FOR c IN SELECT * FROM (VALUES
    ('by id',               'Old reaction',           drug_a, 'drug', jsonb_build_object('name', 'Anything', 'drug_id', drug_a), true),
    ('by id, upper case',   'Old reaction',           drug_a, 'drug', jsonb_build_object('name', 'Anything', 'drug_id', upper(drug_a::text)), true),
    ('linked drug, other strength', 'Old reaction',   drug_a, 'drug', jsonb_build_object('name', 'Anything', 'drug_id', drug_a2), true),
    ('by name',             'zzqbetol',               NULL,   'drug', '{"name":"Tab Zzqbetol 500 mg"}', true),
    ('by generic',          'Zzqbetol',               NULL,   'drug', '{"name":"Brandname","generic":"Zzqbetol"}', true),
    ('brand, line has a generic', 'Zzqcrocin',        NULL,   'drug', '{"name":"Zzqcrocin 500","generic":"Zzqbetol"}', true),
    ('brand of the drug list',    'Zzqbrandy',        NULL,   'drug', jsonb_build_object('name', 'Other', 'drug_id', drug_brand), true),
    ('ingredient in the composition', 'Zzqhidden',    NULL,   'drug', jsonb_build_object('name', 'Other', 'drug_id', drug_brand), true),
    ('linked allergy, ingredient in its composition', 'Old reaction', drug_brand, 'drug', '{"name":"Zzqhidden"}', true),
    ('linked allergy, brand of its drug', 'Old reaction', drug_brand, 'drug', '{"name":"Zzqbrandy 650"}', true),
    ('linked allergy, another drug', 'Old reaction',  drug_brand, 'drug', '{"name":"Zzqgamma"}', false),
    ('inside a combination','Zzqbetol',               NULL,   'drug', '{"name":"Zzqgamma 5 mg + Zzqbetol 10 mg"}', true),
    ('salt',                'Zzqbetol',               NULL,   'drug', '{"name":"Zzqbetol sodium"}', true),
    ('another salt',        'Zzqbetol sodium',        NULL,   'drug', '{"name":"Zzqbetol potassium 50 mg"}', true),
    ('another salt in a combination', 'Zzqbetol sodium', NULL, 'drug', '{"name":"Zzqbetol potassium 50 mg + Zzqgamma 325 mg"}', true),
    ('the word allergy',    'Zzqbetol allergy',       NULL,   'drug', '{"name":"Zzqbetol trihydrate"}', true),
    ('allergic to a group', 'Allergic to Zzqbetol group', NULL, 'drug', '{"name":"Zzqbetol V"}', true),
    ('combination, other salts', 'Zzqgamma Zzqclav acid', NULL, 'drug', '{"name":"Zzqgamma trihydrate + Zzqclavate potassium"}', true),
    ('a salt itself',       'Potassium chloride allergy', NULL, 'drug', '{"name":"Potassium chloride SR"}', true),
    ('two drugs, one salt', 'Zzqbetol sodium',        NULL,   'drug', '{"name":"Zzqgamma sodium"}', false),
    ('salt against a drug with that salt', 'Potassium chloride', NULL, 'drug', '{"name":"Zzqbetol potassium"}', false),
    ('two hydroxides',      'Magnesium hydroxide',    NULL,   'drug', '{"name":"Aluminium hydroxide"}', false),
    ('two eye drops',       'Zzqbetol eye drops',     NULL,   'drug', '{"name":"Sodium chloride eye drops"}', false),
    ('two drugs, both called allergy', 'Zzqbetol allergy', NULL, 'drug', '{"name":"Zzqgamma allergy"}', false),
    ('combination recorded','Zzqgamma Zzqbetol acid', NULL,   'drug', '{"name":"Zzqgamma"}', true),
    ('same combination',    'Zzqgamma Zzqbetol acid', NULL,   'drug', '{"name":"Zzqbetol acid 125 mg / Zzqgamma 500 mg"}', true),
    ('part of a word',      'Zzqbet',                 NULL,   'drug', '{"name":"Zzqbetol"}', false),
    ('another drug',        'Zzqbetol',               NULL,   'drug', '{"name":"Zzqgamma"}', false),
    ('not a drug name',     'N/A',                    NULL,   'drug', '{"name":"Vitamin A"}', false),
    ('blank name',          ' ',                      NULL,   'drug', '{"name":" "}', false),
    ('line without a name', 'Zzqbetol',               NULL,   'drug', '{}', false),
    ('food',                'Zzqbetol',               drug_a, 'food', jsonb_build_object('name', 'Zzqbetol', 'drug_id', drug_a), false),
    ('other',               'Zzqbetol',               NULL,   'other', '{"name":"Zzqbetol"}', false)
  ) AS v(what, allergy, drug, kind, line, hit) LOOP
    DELETE FROM public.patient_allergies WHERE patient_id = p;
    INSERT INTO public.patient_allergies (patient_id, doctor_id, allergy_type, allergy_name, drug_id, created_by, updated_by)
      VALUES (p, d, c.kind::public.allergy_type, c.allergy, c.drug, d, d);
    SET LOCAL ROLE authenticated;
    j := public.check_prescription_safety(d, p, jsonb_build_array(c.line), 'in_person');
    RESET ROLE;
    IF (j->>'ok')::boolean IS NOT TRUE OR pg_temp.brief(j) IS DISTINCT FROM (CASE WHEN c.hit THEN direct ELSE none END) THEN
      RAISE EXCEPTION '2: %: %', c.what, j;
    END IF;
  END LOOP;

  -- 3. The exact alert, with and without a reaction, and what was checked.
  DELETE FROM public.patient_allergies WHERE patient_id = p;
  INSERT INTO public.patient_allergies (patient_id, doctor_id, allergy_type, allergy_name, severity, reaction, created_by, updated_by)
    VALUES (p, d, 'drug', 'Zzqbetol', 'severe', 'Rash', d, d) RETURNING id INTO al;
  j := public.check_prescription_safety(d, p, '[{"name":"Zzqgamma"},{"name":"Zzqbetol"}]', NULL);
  IF j->'alerts' IS DISTINCT FROM '[{"tier":"block","code":"ALLERGY_DIRECT","line":1,"message":"Patient has a recorded allergy to Zzqbetol (severe, Rash)","source":"patient record"}]'::jsonb THEN
    RAISE EXCEPTION '3: alert %', j;
  END IF;
  IF j->'checked'->'kinds' IS DISTINCT FROM '["allergy","schedule","schedule_policy"]'::jsonb OR j->'checked'->'rules' <> '1'::jsonb THEN
    RAISE EXCEPTION '3: checked %', j;
  END IF;
  UPDATE public.patient_allergies SET reaction = ' ' WHERE id = al;
  j := public.check_prescription_safety(d, p, '[{"name":"Zzqbetol"}]', NULL);
  IF j->'alerts'->0->>'message' IS DISTINCT FROM 'Patient has a recorded allergy to Zzqbetol (severe)' THEN RAISE EXCEPTION '3: no reaction: %', j; END IF;

  -- 4. Inactive, soft-deleted and other clinics' allergies.
  UPDATE public.patient_allergies SET is_active = false WHERE id = al;
  IF pg_temp.brief(public.check_prescription_safety(d, p, '[{"name":"Zzqbetol"}]')) <> none THEN RAISE EXCEPTION '4: inactive'; END IF;
  UPDATE public.patient_allergies SET is_active = true, deleted_at = now() WHERE id = al;
  IF pg_temp.brief(public.check_prescription_safety(d, p, '[{"name":"Zzqbetol"}]')) <> none THEN RAISE EXCEPTION '4: deleted'; END IF;
  UPDATE public.patient_allergies SET deleted_at = NULL WHERE id = al;
  IF pg_temp.brief(public.check_prescription_safety(d, p, '[{"name":"Zzqbetol"}]')) <> direct THEN RAISE EXCEPTION '4: active again'; END IF;
  INSERT INTO public.patient_allergies (patient_id, doctor_id, allergy_type, allergy_name, created_by, updated_by) VALUES
    (po, o, 'drug', 'Zzqbetol', o, o),
    (po, d, 'drug', 'Zzqbetol', d, d),    -- this clinic's row on the other clinic's patient
    (p, o, 'drug', 'Zzqdelta', o, o);     -- the other clinic's row on this clinic's patient
  FOREACH u IN ARRAY ARRAY[po, gen_random_uuid(), NULL] LOOP
    j := public.check_prescription_safety(d, u, '[{"name":"Zzqbetol"}]', 'video');
    IF (j->>'ok')::boolean IS NOT TRUE OR j->'alerts' <> none OR j->'checked'->'kinds' ? 'allergy' THEN RAISE EXCEPTION '4: patient %: %', u, j; END IF;
  END LOOP;
  IF pg_temp.brief(public.check_prescription_safety(d, p, '[{"name":"Zzqdelta"}]')) <> none THEN RAISE EXCEPTION '4: another clinic''s row'; END IF;

  -- 5. Class rules: silent until reviewed and enabled.
  DELETE FROM public.patient_allergies WHERE patient_id = p;
  INSERT INTO public.patient_allergies (patient_id, doctor_id, allergy_type, allergy_name, created_by, updated_by)
    VALUES (p, d, 'drug', 'Zzqcillin', d, d) RETURNING id INTO al;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r_class := public.upsert_erx_rule(cls);
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  IF pg_temp.brief(public.check_prescription_safety(d, p, '[{"name":"Zzqoxacillin"},{"name":"Zzqcillin"}]')) <> '[[1,"ALLERGY_DIRECT","block"]]'::jsonb THEN
    RAISE EXCEPTION '5: a disabled class rule acted';
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.mark_erx_rule_reviewed(r_class, 'Dr Reviewer', '2026-01-01');
  PERFORM public.set_erx_rule_enabled(r_class, true);
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);

  -- Another member alerts with the rule's tier; the same drug keeps only its direct block; others stay silent.
  j := public.check_prescription_safety(d, p, '[{"name":"Tab Zzqoxacillin 250 mg"},{"name":"Zzqcillin"},{"name":"Zzqbetol"},{"name":"Zzqcef + Zzqclav acid"},{"name":"Zzqamox + Zzqclav acid"}]', 'in_person');
  IF pg_temp.brief(j) IS DISTINCT FROM '[[1,"ALLERGY_DIRECT","block"],[0,"ALLERGY_CLASS","warn"],[4,"ALLERGY_CLASS","warn"]]'::jsonb THEN
    RAISE EXCEPTION '5: class alerts: %', j;
  END IF;
  IF j->'alerts'->1 IS DISTINCT FROM jsonb_build_object('tier', 'warn', 'code', 'ALLERGY_CLASS', 'line', 0,
       'message', 'Patient has a recorded allergy to Zzqcillin (mild); zzqoxacillin belongs to the same group: Zzqcillins',
       'source', 'zzq test', 'rule_id', r_class) THEN
    RAISE EXCEPTION '5: class alert: %', j->'alerts'->1;
  END IF;
  IF j->'checked'->'kinds' IS DISTINCT FROM '["allergy","allergy_class","schedule","schedule_policy"]'::jsonb THEN RAISE EXCEPTION '5: kinds: %', j; END IF;
  IF pg_temp.brief(public.check_prescription_safety(d, po, '[{"name":"Zzqoxacillin"}]')) <> none THEN RAISE EXCEPTION '5: other clinic''s patient'; END IF;
  -- The class name itself, or an allergy outside the class.
  UPDATE public.patient_allergies SET allergy_name = 'zzqcillins' WHERE id = al;
  IF pg_temp.brief(public.check_prescription_safety(d, p, '[{"name":"Zzqoxacillin"}]')) <> '[[0,"ALLERGY_CLASS","warn"]]'::jsonb THEN RAISE EXCEPTION '5: by label'; END IF;
  UPDATE public.patient_allergies SET allergy_name = 'Zzqbetol' WHERE id = al;
  IF pg_temp.brief(public.check_prescription_safety(d, p, '[{"name":"Zzqoxacillin"}]')) <> none THEN RAISE EXCEPTION '5: allergy outside the class'; END IF;
  -- The member is named only in the composition of the drug the allergy is linked to.
  UPDATE public.patient_allergies SET allergy_name = 'Old reaction', drug_id = drug_combo WHERE id = al;
  IF pg_temp.brief(public.check_prescription_safety(d, p, '[{"name":"Zzqoxacillin"}]')) <> '[[0,"ALLERGY_CLASS","warn"]]'::jsonb THEN RAISE EXCEPTION '5: by composition'; END IF;
  UPDATE public.patient_allergies SET drug_id = NULL WHERE id = al;
  IF pg_temp.brief(public.check_prescription_safety(d, p, '[{"name":"Zzqoxacillin"}]')) <> none THEN RAISE EXCEPTION '5: no longer linked'; END IF;
  -- Food, inactive and deleted allergies do not reach a class either.
  UPDATE public.patient_allergies SET allergy_name = 'Zzqcillin', allergy_type = 'food' WHERE id = al;
  IF pg_temp.brief(public.check_prescription_safety(d, p, '[{"name":"Zzqoxacillin"}]')) <> none THEN RAISE EXCEPTION '5: food'; END IF;
  UPDATE public.patient_allergies SET allergy_type = 'drug', is_active = false WHERE id = al;
  IF pg_temp.brief(public.check_prescription_safety(d, p, '[{"name":"Zzqoxacillin"}]')) <> none THEN RAISE EXCEPTION '5: inactive'; END IF;
  UPDATE public.patient_allergies SET is_active = true, deleted_at = now() WHERE id = al;
  IF pg_temp.brief(public.check_prescription_safety(d, p, '[{"name":"Zzqoxacillin"}]')) <> none THEN RAISE EXCEPTION '5: deleted'; END IF;
  UPDATE public.patient_allergies SET deleted_at = NULL WHERE id = al;
  -- Members and labels typed with a salt or a describing word match like lines and allergies do.
  UPDATE public.erx_rules SET params = '{"label":"Zzqsulfa drugs","members":["zzqcillin","Zzqoxacillin sodium"]}' WHERE id = r_class;
  FOR c IN SELECT * FROM (VALUES
    ('salted member, plain line',             'Zzqcillin',           'Zzqoxacillin 50 mg',                         true),
    ('salted member, combination',            'Zzqcillin',           'Zzqoxacillin 50 mg + Zzqgamma 325 mg',       true),
    ('salted member, other salt',             'Zzqcillin',           'Zzqoxacillin potassium + Zzqgamma',          true),
    ('salted member, allergy in a combination', 'Zzqoxacillin potassium, Zzqgamma', 'Zzqcillin',                  true),
    ('label with a describing word',          'Zzqgamma, Zzqsulfa',  'Zzqoxacillin',                               true),
    ('only the salt is shared by the line',   'Zzqcillin',           'Zzqbetol sodium',                            false),
    ('only the salt is shared by the allergy', 'Zzqbetol sodium',    'Zzqcillin',                                  false),
    ('only the describing word is shared',    'Zzqbetol drugs',      'Zzqoxacillin',                               false)
  ) AS v(what, allergy, line, hit) LOOP
    UPDATE public.patient_allergies SET allergy_name = c.allergy WHERE id = al;
    j := public.check_prescription_safety(d, p, jsonb_build_array(jsonb_build_object('name', c.line)));
    IF pg_temp.brief(j) IS DISTINCT FROM (CASE WHEN c.hit THEN '[[0,"ALLERGY_CLASS","warn"]]'::jsonb ELSE none END) THEN
      RAISE EXCEPTION '5: %: %', c.what, j;
    END IF;
  END LOOP;
  UPDATE public.patient_allergies SET allergy_name = 'Zzqcillin' WHERE id = al;
  UPDATE public.erx_rules SET params = cls->'params' WHERE id = r_class;

  -- 6. No duplicates: id, name and generic all match once; two classes give one alert, the strictest; every allergy has its own.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r_class2 := public.upsert_erx_rule(cls || '{"name":"Zzq class two","severity":"block"}');
  PERFORM public.mark_erx_rule_reviewed(r_class2, 'Dr Reviewer', '2026-01-01');
  PERFORM public.set_erx_rule_enabled(r_class2, true);
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  j := public.check_prescription_safety(d, p, '[{"name":"Zzqoxacillin"}]');
  IF pg_temp.brief(j) <> '[[0,"ALLERGY_CLASS","block"]]'::jsonb OR j->'alerts'->0->>'rule_id' <> r_class2::text THEN RAISE EXCEPTION '6: two classes: %', j; END IF;
  INSERT INTO public.patient_allergies (patient_id, doctor_id, allergy_type, allergy_name, drug_id, created_by, updated_by)
    VALUES (p, d, 'drug', 'Zzqalphine', drug_a, d, d) RETURNING id INTO al2;
  j := public.check_prescription_safety(d, p, jsonb_build_array(
    jsonb_build_object('name', 'Zzqalphine', 'generic', 'Zzqalphine', 'drug_id', drug_a), '{"name":"Zzqalphine + Zzqoxacillin"}'::jsonb));
  IF pg_temp.brief(j) <> '[[0,"ALLERGY_DIRECT","block"],[1,"ALLERGY_DIRECT","block"],[1,"ALLERGY_CLASS","block"]]'::jsonb THEN RAISE EXCEPTION '6: duplicates: %', j; END IF;
  UPDATE public.erx_rules SET enabled = (id = r_policy);

  -- 7. The framework's own cases: who may call, feature off, payload limits, the schedule policy next to an allergy.
  IF has_function_privilege('anon', 'public.check_prescription_safety(uuid,uuid,jsonb,text)', 'EXECUTE') THEN RAISE EXCEPTION '7: anon'; END IF;
  FOREACH u IN ARRAY ARRAY[stranger, s_none, o, sa] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    j := public.check_prescription_safety(d, p, '[{"name":"Zzqalphine"}]');
    RESET ROLE;
    IF j IS DISTINCT FROM '{"ok": false, "error": "FORBIDDEN"}'::jsonb THEN RAISE EXCEPTION '7: % got %', u, j; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d_off, 'role', 'authenticated')::text, true);
  IF public.check_prescription_safety(d_off, NULL, '[]') IS DISTINCT FROM '{"ok": false, "error": "FEATURE_OFF"}'::jsonb THEN RAISE EXCEPTION '7: erx off'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_create, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.check_prescription_safety(d, p, '[{"name":"Zzqalphine"}]');
  RESET ROLE;
  IF pg_temp.brief(j) IS DISTINCT FROM direct THEN RAISE EXCEPTION '7: staff: %', j; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  FOR c IN SELECT * FROM (VALUES
    ((SELECT jsonb_agg('{"name":"a"}'::jsonb) FROM generate_series(1, 51)), 'video'), ('{}'::jsonb, 'video'), (NULL::jsonb, 'video'),
    ('[]'::jsonb, 'phone')) AS v(meds, mode) LOOP
    IF public.check_prescription_safety(d, p, c.meds, c.mode) IS DISTINCT FROM '{"ok": false, "error": "PAYLOAD_INVALID"}'::jsonb THEN
      RAISE EXCEPTION '7: accepted % %', c.mode, left(c.meds::text, 80);
    END IF;
  END LOOP;
  -- Odd lines are skipped and the index stays the original one; without a patient only the schedule policy speaks.
  j := public.check_prescription_safety(d, p, jsonb_build_array('text', NULL, 5, jsonb_build_object('name', 'Zzqxamine', 'drug_id', drug_x),
    '{"name":"Zzqalphine","drug_id":"not-an-id"}'::jsonb), 'video');
  IF pg_temp.brief(j) <> '[[3,"SCHEDULE_POLICY","block"],[4,"ALLERGY_DIRECT","block"]]'::jsonb THEN RAISE EXCEPTION '7: mixed: %', j; END IF;
  IF j->'alerts'->0 IS DISTINCT FROM jsonb_build_object('tier', 'block', 'code', 'SCHEDULE_POLICY', 'line', 3,
       'message', 'zzqxamine is Schedule X: Schedule X and NDPS drugs are not prescribed by teleconsultation',
       'source', (SELECT source FROM public.erx_rules WHERE id = r_policy), 'rule_id', r_policy) THEN
    RAISE EXCEPTION '7: schedule alert: %', j;
  END IF;
  j := public.check_prescription_safety(d, NULL, jsonb_build_array(jsonb_build_object('name', 'Z', 'drug_id', drug_x), '{"name":"Zzqalphine"}'::jsonb), 'video');
  IF pg_temp.brief(j) <> '[[0,"SCHEDULE_POLICY","block"]]'::jsonb OR j->'checked' IS DISTINCT FROM jsonb_build_object(
       'rules', 1, 'kinds', '["schedule","schedule_policy"]'::jsonb,
       'version', (SELECT floor(extract(epoch FROM max(updated_at)))::bigint FROM public.erx_rules)) THEN
    RAISE EXCEPTION '7: no patient: %', j;
  END IF;
  IF pg_temp.brief(public.check_prescription_safety(d, p, jsonb_build_array(jsonb_build_object('name', 'Z', 'drug_id', drug_x)), 'in_person')) <> none THEN
    RAISE EXCEPTION '7: in person';
  END IF;
  -- With no rules at all the patient's own allergies still count.
  DELETE FROM public.erx_rules;
  j := public.check_prescription_safety(d, p, '[{"name":"Zzqalphine"}]', 'video');
  IF pg_temp.brief(j) <> direct OR j->'checked' IS DISTINCT FROM '{"rules":0,"kinds":["allergy","schedule"],"version":0}'::jsonb THEN
    RAISE EXCEPTION '7: empty table: %', j;
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

-- Clinical rules in check_prescription_safety: daily dose, interaction, banned combination, pregnancy, kidney and age.
-- Every rule is created here with invented medicines; rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/12_rules_clinical.sql
BEGIN;

-- [line, code, tier] of every alert, in the order returned.
CREATE FUNCTION pg_temp.brief(_j jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_array(a->'line', a->'code', a->'tier') ORDER BY ord), '[]'::jsonb)
    FROM jsonb_array_elements(_j->'alerts') WITH ORDINALITY AS t(a, ord)
$$;

-- A rule made the way the superadmin does it: created, reviewed, enabled. The caller stays who it was.
CREATE FUNCTION pg_temp.new_rule(_sa uuid, _kind text, _name text, _params jsonb, _severity text DEFAULT 'warn', _on boolean DEFAULT true)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_was text := current_setting('request.jwt.claims', true);
  v_id uuid;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _sa, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_id := public.upsert_erx_rule(jsonb_build_object('kind', _kind, 'name', _name, 'params', _params, 'severity', _severity, 'source', 'zzq book'));
  IF _on THEN
    PERFORM public.mark_erx_rule_reviewed(v_id, 'Dr Reviewer', '2026-01-01');
    PERFORM public.set_erx_rule_enabled(v_id, true);
  END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(v_was, ''), true);
  RETURN v_id;
END $$;

DO $$
DECLARE
  d        uuid := gen_random_uuid();   -- clinic with erx
  o        uuid := gen_random_uuid();   -- another clinic with erx
  d_off    uuid := gen_random_uuid();   -- clinic with erx blocked
  sa       uuid := gen_random_uuid();   -- platform owner
  s_create uuid := gen_random_uuid();   -- staff of d: prescriptions.create
  s_none   uuid := gen_random_uuid();   -- staff of d: neither
  stranger uuid := gen_random_uuid();
  p uuid; po uuid; drug_x uuid; drug_brand uuid; drug_eco uuid; rx uuid;
  r uuid; r2 uuid; r_policy uuid;
  none constant jsonb := '[]';
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  u uuid; j jsonb; c record; t text;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Erx"}'::jsonb
    FROM unnest(ARRAY[d, o, d_off]) AS x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[sa, s_create, s_none, stranger]) AS x;
  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (s_create, d, 'Cr', 'c-' || s_create, '+1162' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"prescriptions.create": true}', d, 'active'),
    (s_none, d, 'No', 'n-' || s_none, '+1163' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"patients.view": true}', d, 'active');
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by) VALUES
    (d, 'erx_smart', true, d), (o, 'erx_smart', true, o), (d_off, 'erx_smart', false, d_off);
  INSERT INTO public.patients (doctor_id, name, phone) VALUES (d, 'Clinical Pone', '9000000921') RETURNING id INTO p;
  INSERT INTO public.patients (doctor_id, name, phone, age) VALUES (o, 'Clinical Pother', '9000000922', 80) RETURNING id INTO po;
  INSERT INTO public.drug_master (generic_name, strength, form, schedule_class) VALUES ('Zzqxamine', '10 mg', 'tablet', 'x') RETURNING id INTO drug_x;
  INSERT INTO public.drug_master (generic_name, brand_name, composition, strength, form)
    VALUES ('Zzqmain', 'Zzqbrandy', 'Zzqmain 10 mg + Zzqhidden 5 mg', '10 mg', 'tablet') RETURNING id INTO drug_brand;
  INSERT INTO public.drug_master (generic_name, brand_name, composition, strength, form)
    VALUES ('Zzqacetyl', 'Zzqeco', 'Zzqacetyl 75 mg + Zzqstatin 10 mg', '75 mg', 'tablet') RETURNING id INTO drug_eco;

  -- 1. No rule of these kinds comes with the migration, enabled or not, and clients cannot call the helper.
  -- The migration's dry run shares this transaction, so a rule it inserted has created_at = now(); this test has made
  -- none yet. Rules a superadmin added earlier are older, and only an unreviewed one that is on cannot be theirs.
  IF EXISTS (SELECT 1 FROM public.erx_rules
              WHERE kind IN ('dose_limit','interaction','banned_combo','pregnancy','kidney','elderly')
                AND (created_at >= now() OR (enabled AND reviewed_by IS NULL))) THEN
    RAISE EXCEPTION '1: a clinical rule came with the migration';
  END IF;
  IF has_function_privilege('anon', 'public.erx_line_daily_mg(jsonb)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.erx_line_daily_mg(jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.check_prescription_safety(uuid,uuid,jsonb,text)', 'EXECUTE') THEN
    RAISE EXCEPTION '1: grants';
  END IF;
  SELECT id INTO r_policy FROM public.erx_rules
   WHERE kind = 'schedule_policy' AND name = 'Schedule X and NDPS drugs are not prescribed by teleconsultation';
  -- From here on nothing is on but what the test switches on.
  UPDATE public.erx_rules SET enabled = false;

  -- 2. Milligrams a day of one line.
  FOR c IN SELECT * FROM (VALUES
    ('{"strength":"500 mg","morning":1,"afternoon":0,"evening":1}', 1000),
    ('{"strength":"500 mg","every_hours":6}', 2000),
    ('{"strength":"500 mg","every_hours":48}', 250),
    ('{"strength":"500 mg","sos":true,"max_per_day":4}', 2000),
    ('{"strength":"1 g","morning":1}', 1000),
    ('{"strength":" 1G ","stat":true}', 1000),
    ('{"strength":"250 mcg","morning":1,"evening":1}', 0.5),
    ('{"strength":"2.5mg","morning":1,"dose_amount":2}', 5),
    ('{"strength":"500 mg","morning":1,"dose_amount":0.5,"unit":"tablet"}', 250),
    ('{"strength":"100 mcg","morning":1,"dose_amount":2,"unit":"puffs"}', 0.2),
    ('{"strength":"500 mg","morning":1,"dose_amount":null,"every_hours":null,"unit":"ml"}', 500),
    -- One kind only, in the order of the slip: taper, stat, sos, every N hours, times of the day.
    ('{"strength":"500 mg","stat":true,"sos":true,"max_per_day":4,"every_hours":6,"morning":1,"evening":1}', 500),
    ('{"strength":"500 mg","sos":true,"max_per_day":3,"every_hours":6,"morning":1}', 1500),
    ('{"strength":"500 mg","every_hours":6,"morning":1}', 2000),
    ('{"strength":"5 mg","taper":[],"morning":1}', 5),
    ('{"strength":"5 mg","stat":true,"taper":[{"days":3,"morning":1},{"days":5,"morning":1,"evening":1},{"days":5,"evening":1}]}', 10),
    -- The step with the most, counting the amount of each step.
    ('{"strength":"5 mg","dose_amount":2,"taper":[{"days":3,"morning":1,"dose_amount":8},{"days":3,"morning":1,"afternoon":1,"evening":1}]}', 40),
    -- Not known.
    ('{"strength":"5 mg","taper":[{"days":3,"morning":1},{"days":3,"morning":1,"dose_amount":"x"}]}', NULL),
    ('{"strength":"5 mg","taper":[{"days":3}]}', NULL),
    ('{"strength":"500 mg"}', NULL),
    ('{"strength":"500 mg","morning":0,"afternoon":0,"evening":0}', NULL),
    ('{"strength":"500 mg","sos":true}', NULL),
    ('{"strength":"500 mg","every_hours":0,"morning":1}', NULL),
    ('{"strength":"500 mg","morning":1,"dose_amount":0}', NULL),
    ('{"strength":"500 mg","morning":1,"dose_amount":5,"unit":"ml"}', NULL),
    ('{"strength":"500 mg","morning":1,"dose_amount":10,"unit":"units"}', NULL),
    ('{"strength":"125 mg/5 ml","morning":1}', NULL),
    ('{"strength":"500 mg + 125 mg","morning":1}', NULL),
    ('{"strength":"1%","morning":1}', NULL),
    ('{"strength":"60000 IU","morning":1}', NULL),
    ('{"strength":"500","morning":1}', NULL),
    ('{"strength":"","morning":1}', NULL),
    ('{"morning":1}', NULL),
    ('{}', NULL), ('"text"', NULL), ('[]', NULL), (NULL, NULL)) AS v(line, mg) LOOP
    IF public.erx_line_daily_mg(c.line::jsonb) IS DISTINCT FROM c.mg THEN
      RAISE EXCEPTION '2: % gives %, expected %', c.line, public.erx_line_daily_mg(c.line::jsonb), c.mg;
    END IF;
  END LOOP;
  IF public.erx_line_daily_mg(jsonb_build_object('strength', '250 ' || chr(181) || 'g', 'morning', 1)) IS DISTINCT FROM 0.25 THEN RAISE EXCEPTION '2: micro sign'; END IF;

  -- 3. Dose limit. Silent until it is enabled, and at the limit itself.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  r := pg_temp.new_rule(sa, 'dose_limit', 'Zzq day limit', '{"generic":"Zzqmol","max_daily_mg":2000}', 'block', false);
  j := public.check_prescription_safety(d, p, '[{"name":"Zzqmol","strength":"1 g","every_hours":4}]');
  IF j->'alerts' <> none OR j->'checked'->'kinds' <> '["allergy","schedule"]'::jsonb THEN RAISE EXCEPTION '3: a disabled rule acted: %', j; END IF;
  DELETE FROM public.erx_rules WHERE id = r;
  r := pg_temp.new_rule(sa, 'dose_limit', 'Zzq day limit', '{"generic":"Zzqmol","max_daily_mg":2000}', 'block');
  IF NOT (SELECT enabled FROM public.erx_rules WHERE id = r) THEN RAISE EXCEPTION '3: rule not enabled'; END IF;
  SET LOCAL ROLE authenticated;
  j := public.check_prescription_safety(d, NULL, '[{"name":"Other"},{"name":"Tab Zzqmol 500","strength":"500 mg","every_hours":4}]');
  RESET ROLE;
  IF j->'alerts' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('tier', 'block', 'code', 'DOSE_LIMIT', 'line', 1,
       'message', 'Zzqmol: about 3000 mg a day is above the limit of 2000 mg (Zzq day limit; source: zzq book)', 'source', 'zzq book', 'rule_id', r)) THEN
    RAISE EXCEPTION '3: alert: %', j;
  END IF;
  IF j->'checked'->'kinds' <> '["dose_limit","schedule"]'::jsonb OR j->'checked'->'rules' <> '1'::jsonb THEN RAISE EXCEPTION '3: checked: %', j; END IF;
  FOR c IN SELECT * FROM (VALUES
    ('at the limit', '[{"name":"Zzqmol","strength":"500 mg","every_hours":6}]', '[]'),
    ('two lines together', '[{"name":"Zzqmol","strength":"1 g","morning":1,"evening":1},{"name":"Zzqother","strength":"5 g","morning":1},{"name":"Brand","generic":"Zzqmol hydrochloride","strength":"250 mg","morning":1}]',
      '[[0,"DOSE_LIMIT","block"],[2,"DOSE_LIMIT","block"]]'),
    ('in a combination', '[{"name":"Zzqmol + Zzqfen","strength":"3 g","morning":1}]', '[[0,"DOSE_LIMIT","block"]]'),
    ('only part of a word', '[{"name":"Zzqmolene","strength":"3 g","morning":1}]', '[]'),
    ('unknown strength', '[{"name":"Zzqmol","strength":"900 mg/5 ml","every_hours":1}]', '[]'),
    ('unknown strength next to a known one', '[{"name":"Zzqmol","strength":"","morning":1},{"name":"Zzqmol","strength":"1 g","morning":1,"evening":1}]', '[]'),
    ('no dose', '[{"name":"Zzqmol","strength":"3 g"}]', '[]')) AS v(what, meds, want) LOOP
    j := public.check_prescription_safety(d, p, c.meds::jsonb);
    IF pg_temp.brief(j) IS DISTINCT FROM c.want::jsonb THEN RAISE EXCEPTION '3: %: %', c.what, j; END IF;
  END LOOP;

  -- An age band applies only to a known age inside it, ends included; one open end is allowed.
  DELETE FROM public.erx_rules WHERE id = r;
  FOR c IN SELECT * FROM (VALUES
    ('{"min_age_years":2,"max_age_years":12}', NULL, false), ('{"min_age_years":2,"max_age_years":12}', 1, false),
    ('{"min_age_years":2,"max_age_years":12}', 2, true), ('{"min_age_years":2,"max_age_years":12}', 12, true),
    ('{"min_age_years":2,"max_age_years":12}', 13, false),
    ('{"min_age_years":60}', 59, false), ('{"min_age_years":60}', 60, true), ('{"min_age_years":60}', NULL, false),
    ('{"max_age_years":12}', 13, false), ('{"max_age_years":12}', 3, true), ('{"max_age_years":12}', NULL, false),
    ('{}', NULL, true)) AS v(band, age, hit) LOOP
    UPDATE public.patients SET age = c.age WHERE id = p;
    r := pg_temp.new_rule(sa, 'dose_limit', 'Zzq band', '{"generic":"Zzqmol","max_daily_mg":100}'::jsonb || c.band::jsonb);
    j := public.check_prescription_safety(d, p, '[{"name":"Zzqmol","strength":"500 mg","stat":true}]');
    IF pg_temp.brief(j) IS DISTINCT FROM (CASE WHEN c.hit THEN '[[0,"DOSE_LIMIT","warn"]]'::jsonb ELSE none END) THEN
      RAISE EXCEPTION '3: band % at %: %', c.band, c.age, j;
    END IF;
    -- Without a patient, or with another clinic's, the age is not known.
    FOREACH u IN ARRAY ARRAY[NULL, po] LOOP
      IF c.band <> '{}' AND public.check_prescription_safety(d, u, '[{"name":"Zzqmol","strength":"500 mg","stat":true}]')->'alerts' <> none THEN
        RAISE EXCEPTION '3: band % for patient %', c.band, u;
      END IF;
    END LOOP;
    DELETE FROM public.erx_rules WHERE id = r;
  END LOOP;

  -- 4. Interactions on the slip: each of the two lines says which other medicine it is.
  r := pg_temp.new_rule(sa, 'interaction', 'Zzq pair', '{"a":["Zzqwarf sodium"],"b":["Zzqasp","Zzqibu","Zzqwarf"],"note":"Bleeding risk"}');
  j := public.check_prescription_safety(d, NULL, '[{"name":"Tab Zzqasp 75 mg"},{"name":"Zzqcalm"},{"name":"Zzqwarf potassium 5 mg"}]');
  IF j->'alerts' IS DISTINCT FROM jsonb_build_array(
       jsonb_build_object('tier', 'warn', 'code', 'INTERACTION', 'line', 0, 'source', 'zzq book', 'rule_id', r,
         'message', 'zzqasp interacts with zzqwarf potassium on this prescription: Bleeding risk (Zzq pair; source: zzq book)'),
       jsonb_build_object('tier', 'warn', 'code', 'INTERACTION', 'line', 2, 'source', 'zzq book', 'rule_id', r,
         'message', 'zzqwarf potassium interacts with zzqasp on this prescription: Bleeding risk (Zzq pair; source: zzq book)')) THEN
    RAISE EXCEPTION '4: slip: %', j;
  END IF;
  FOR c IN SELECT * FROM (VALUES
    ('one side only', '[{"name":"Zzqwarf"}]'), ('b with b', '[{"name":"Zzqasp"},{"name":"Zzqibu"}]'),
    ('a drug with itself', '[{"name":"Zzqwarf"},{"name":"Zzqwarf"}]'),
    ('part of a word', '[{"name":"Zzqwarfen"},{"name":"Zzqasp"}]')) AS v(what, meds) LOOP
    j := public.check_prescription_safety(d, NULL, c.meds::jsonb);
    IF j->'alerts' <> none THEN RAISE EXCEPTION '4: %: %', c.what, j; END IF;
  END LOOP;

  -- With what the patient takes: either way round, active rows of this clinic's patient only.
  INSERT INTO public.patient_medications (patient_id, doctor_id, medicine_name, status, end_date, deleted_at, created_by, updated_by) VALUES
    (p, d, 'Zzqwarf 5 mg', 'active', NULL, NULL, d, d);
  j := public.check_prescription_safety(d, p, '[{"name":"Zzqcalm"},{"name":"Zzqibu"}]');
  IF j->'alerts' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('tier', 'warn', 'code', 'INTERACTION', 'line', 1, 'source', 'zzq book', 'rule_id', r,
         'message', 'zzqibu interacts with Zzqwarf 5 mg on the patient''s medicine list: Bleeding risk (Zzq pair; source: zzq book)')) THEN
    RAISE EXCEPTION '4: list: %', j;
  END IF;
  IF public.check_prescription_safety(d, p, '[{"name":"Zzqwarf"}]')->'alerts' <> none THEN RAISE EXCEPTION '4: a refill of the same drug'; END IF;
  IF public.check_prescription_safety(d, NULL, '[{"name":"Zzqibu"}]')->'alerts' <> none
     OR public.check_prescription_safety(d, po, '[{"name":"Zzqibu"}]')->'alerts' <> none THEN RAISE EXCEPTION '4: another patient'; END IF;
  -- One alert per line and rule, naming everything it meets; the slip comes first and an ended course says so.
  DELETE FROM public.patient_medications WHERE patient_id = p;
  INSERT INTO public.patient_medications (patient_id, doctor_id, medicine_name, status, end_date, deleted_at, created_by, updated_by) VALUES
    (p, d, 'Zzqasp 75 mg', 'active', today - 40, NULL, d, d), (p, d, 'zzqasp 75 MG', 'active', today - 10, NULL, d, d),
    (p, d, 'Zzqibu 400', 'active', today - 10, NULL, d, d), (p, d, 'Zzqibu 400', 'active', today, NULL, d, d);
  j := public.check_prescription_safety(d, p, '[{"name":"Zzqwarf"},{"name":"Zzqibu"}]');
  IF pg_temp.brief(j) <> '[[0,"INTERACTION","warn"],[1,"INTERACTION","warn"]]'::jsonb
     OR lower(j->'alerts'->0->>'message') IS DISTINCT FROM lower('zzqwarf interacts with zzqibu on this prescription, Zzqasp 75 mg on the patient''s medicine list (course ended '
          || to_char(today - 10, 'DD/MM/YYYY') || '), Zzqibu 400 on the patient''s medicine list: Bleeding risk (Zzq pair; source: zzq book)') THEN
    RAISE EXCEPTION '4: several: %', j;
  END IF;
  DELETE FROM public.patient_medications WHERE patient_id = p;
  INSERT INTO public.patient_medications (patient_id, doctor_id, medicine_name, status, deleted_at, created_by, updated_by) VALUES
    (p, d, 'Zzqasp', 'completed', NULL, d, d), (p, d, 'Zzqasp', 'active', now(), d, d), (p, o, 'Zzqasp', 'active', NULL, o, o), (po, d, 'Zzqasp', 'active', NULL, d, d);
  FOREACH u IN ARRAY ARRAY[p, po] LOOP
    j := public.check_prescription_safety(d, u, '[{"name":"Zzqwarf"}]');
    IF j->'alerts' <> none THEN RAISE EXCEPTION '4: completed, deleted or another clinic''s: %', j; END IF;
  END LOOP;
  DELETE FROM public.patient_medications WHERE patient_id IN (p, po);
  DELETE FROM public.erx_rules WHERE id = r;

  -- The list often holds only a brand. Copied from a prescription, the line still knows the generic or the drug.
  r := pg_temp.new_rule(sa, 'interaction', 'Zzq brands', '{"a":["Zzqwarf"],"b":["Zzqgen","Zzqacetyl","Zzqstatin"]}');
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines)
    VALUES (d, p, 'Clinical Pone', today, jsonb_build_array(
      jsonb_build_object('name', 'Zzqplain', 'generic', 'Zzqgen', 'strength', '5 mg', 'morning', 1, 'durationDays', 5),
      jsonb_build_object('name', 'Zzqlinked  75 mg', 'drug_id', drug_eco, 'strength', '75 mg', 'morning', 1, 'durationDays', 5),
      jsonb_build_object('name', 'Zzqcalm', 'strength', '5 mg', 'morning', 1, 'durationDays', 5)))
    RETURNING id INTO rx;
  PERFORM public.sync_prescription_medications(rx);
  IF (SELECT array_agg(medicine_name ORDER BY medicine_name COLLATE "C") FROM public.patient_medications WHERE patient_id = p)
     IS DISTINCT FROM ARRAY['Zzqcalm 5 mg', 'Zzqlinked 75 mg', 'Zzqplain 5 mg'] THEN RAISE EXCEPTION '4: copied names'; END IF;
  j := public.check_prescription_safety(d, p, '[{"name":"Zzqwarf"}]');
  IF pg_temp.brief(j) IS DISTINCT FROM '[[0,"INTERACTION","warn"]]'::jsonb OR j->'alerts'->0->>'message' IS DISTINCT FROM
       'zzqwarf interacts with Zzqlinked 75 mg on the patient''s medicine list, Zzqplain 5 mg on the patient''s medicine list (Zzq brands; source: zzq book)' THEN
    RAISE EXCEPTION '4: brands from a prescription: %', j;
  END IF;
  -- Renamed since then: no longer the medicine of that line.
  UPDATE public.patient_medications SET medicine_name = 'Zzqcalm two' WHERE patient_id = p AND medicine_name = 'Zzqplain 5 mg';
  UPDATE public.patient_medications SET medicine_name = 'Zzqcalm three' WHERE patient_id = p AND medicine_name = 'Zzqlinked 75 mg';
  j := public.check_prescription_safety(d, p, '[{"name":"Zzqwarf"}]');
  IF j->'alerts' <> none THEN RAISE EXCEPTION '4: renamed rows: %', j; END IF;
  -- Typed by hand: the drug list knows the brand, but only by its whole name. A name with nothing to compare matches nothing.
  FOR c IN SELECT * FROM (VALUES ('Tab. ZZQECO 75', true), ('zzqeco', true), ('Zzqeco Plus', false), ('Zzqec', false), ('500 mg', false)) AS v(name, hit) LOOP
    DELETE FROM public.patient_medications WHERE patient_id = p;
    INSERT INTO public.patient_medications (patient_id, doctor_id, medicine_name, status, created_by, updated_by) VALUES (p, d, c.name, 'active', d, d);
    j := public.check_prescription_safety(d, p, '[{"name":"Zzqwarf"}]');
    IF pg_temp.brief(j) IS DISTINCT FROM (CASE WHEN c.hit THEN '[[0,"INTERACTION","warn"]]'::jsonb ELSE none END) THEN
      RAISE EXCEPTION '4: typed brand %: %', c.name, j;
    END IF;
  END LOOP;
  DELETE FROM public.patient_medications WHERE patient_id = p;
  DELETE FROM public.prescriptions WHERE id = rx;
  DELETE FROM public.erx_rules WHERE id = r;

  -- 5. Banned combination: every ingredient, in one line or several; only the lines that carry one.
  r := pg_temp.new_rule(sa, 'banned_combo', 'Zzq ban', '{"ingredients":["Zzqone","Zzqtwo","Zzqthree"]}', 'block');
  FOR c IN SELECT * FROM (VALUES
    ('all three', '[{"name":"Zzqtwo"},{"name":"Zzqcalm"},{"name":"Zzqone"},{"name":"Zzqthree"}]', '[0,2,3]'),
    ('two in one line', '[{"name":"Zzqone + Zzqtwo"},{"name":"Zzqthree"}]', '[0,1]'),
    ('one line', '[{"name":"Zzqthree 5 mg, Zzqone 5 mg and Zzqtwo"}]', '[0]'),
    ('one ingredient missing', '[{"name":"Zzqone"},{"name":"Zzqtwo"}]', NULL),
    ('one ingredient twice', '[{"name":"Zzqone"},{"name":"Zzqone"},{"name":"Zzqone"}]', NULL)) AS v(what, meds, lines) LOOP
    j := public.check_prescription_safety(d, p, c.meds::jsonb);
    IF (SELECT jsonb_agg(a->'line') FROM jsonb_array_elements(j->'alerts') AS a WHERE a->>'code' = 'BANNED_COMBO') IS DISTINCT FROM c.lines::jsonb
       OR jsonb_array_length(j->'alerts') <> COALESCE(jsonb_array_length(c.lines::jsonb), 0) THEN
      RAISE EXCEPTION '5: %: %', c.what, j;
    END IF;
  END LOOP;
  j := public.check_prescription_safety(d, NULL, '[{"name":"Zzqone + Zzqtwo + Zzqthree"}]');
  IF j->'alerts' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('tier', 'block', 'code', 'BANNED_COMBO', 'line', 0, 'source', 'zzq book', 'rule_id', r,
       'message', 'Banned combination: Zzqone + Zzqtwo + Zzqthree (Zzq ban; source: zzq book)')) THEN RAISE EXCEPTION '5: alert: %', j; END IF;
  DELETE FROM public.erx_rules WHERE id = r;
  -- What the patient already takes is not on the prescription, also while an interaction rule makes the list be read.
  r := pg_temp.new_rule(sa, 'banned_combo', 'Zzq ban', '{"ingredients":["Zzqone","Zzqtwo"]}', 'block');
  r2 := pg_temp.new_rule(sa, 'interaction', 'Zzq other', '{"a":["Zzqwarf"],"b":["Zzqasp"]}');
  INSERT INTO public.patient_medications (patient_id, doctor_id, medicine_name, status, created_by, updated_by) VALUES (p, d, 'Zzqtwo', 'active', d, d);
  j := public.check_prescription_safety(d, p, '[{"name":"Zzqone"}]');
  IF j->'alerts' <> none THEN RAISE EXCEPTION '5: ingredient only on the medicine list: %', j; END IF;
  j := public.check_prescription_safety(d, p, '[{"name":"Zzqone"},{"name":"Zzqtwo"}]');
  IF pg_temp.brief(j) IS DISTINCT FROM '[[0,"BANNED_COMBO","block"],[1,"BANNED_COMBO","block"]]'::jsonb THEN RAISE EXCEPTION '5: both on the slip: %', j; END IF;
  DELETE FROM public.patient_medications WHERE patient_id = p;
  DELETE FROM public.erx_rules WHERE id IN (r, r2);
  -- Two salts of one drug are one ingredient, not a combination.
  r := pg_temp.new_rule(sa, 'banned_combo', 'Zzq salts', '{"ingredients":["Zzqone sodium","Zzqone"]}', 'block');
  IF public.check_prescription_safety(d, p, '[{"name":"Zzqone"}]')->'alerts' <> none THEN RAISE EXCEPTION '5: one ingredient banned'; END IF;
  DELETE FROM public.erx_rules WHERE id = r;

  -- 6. Pregnancy and breastfeeding are separate rules; no row and 'unknown' say nothing.
  r := pg_temp.new_rule(sa, 'pregnancy', 'Zzq preg', '{"generic":"Zzqtrex","applies_to":"pregnant"}', 'block');
  r2 := pg_temp.new_rule(sa, 'pregnancy', 'Zzq lact', '{"generic":"Zzqtrex","applies_to":"lactating"}');
  IF public.check_prescription_safety(d, p, '[{"name":"Zzqtrex"}]')->'alerts' <> none THEN RAISE EXCEPTION '6: no flags row'; END IF;
  FOR c IN SELECT * FROM (VALUES
    ('unknown', false, '[]'), ('no', false, '[]'), ('yes', false, '[[1,"PREGNANCY","block"]]'),
    ('no', true, '[[1,"PREGNANCY","warn"]]'), ('yes', true, '[[1,"PREGNANCY","block"],[1,"PREGNANCY","warn"]]')) AS v(preg, lact, want) LOOP
    PERFORM public.set_patient_clinical_flags(p, c.preg, c.lact, 'unknown');
    j := public.check_prescription_safety(d, p, '[{"name":"Zzqcalm"},{"name":"Zzqtrex 5 mg"}]');
    IF pg_temp.brief(j) IS DISTINCT FROM c.want::jsonb THEN RAISE EXCEPTION '6: % %: %', c.preg, c.lact, j; END IF;
  END LOOP;
  IF j->'alerts'->0->>'message' IS DISTINCT FROM 'zzqtrex: the patient is pregnant (Zzq preg; source: zzq book)' OR j->'alerts'->0->>'rule_id' IS DISTINCT FROM r::text
     OR j->'alerts'->1->>'message' IS DISTINCT FROM 'zzqtrex: the patient is breastfeeding (Zzq lact; source: zzq book)' THEN RAISE EXCEPTION '6: alerts: %', j; END IF;
  IF public.check_prescription_safety(d, NULL, '[{"name":"Zzqtrex"}]')->'alerts' <> none THEN RAISE EXCEPTION '6: no patient'; END IF;
  -- Another clinic's flags are not this clinic's to read.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', o, 'role', 'authenticated')::text, true);
  PERFORM public.set_patient_clinical_flags(po, 'yes', true, 'severe');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  IF public.check_prescription_safety(d, po, '[{"name":"Zzqtrex"}]')->'alerts' <> none THEN RAISE EXCEPTION '6: other clinic''s patient'; END IF;
  DELETE FROM public.erx_rules WHERE id IN (r, r2);

  -- 7. Kidney: the recorded stage must be the rule's or worse.
  FOREACH t IN ARRAY ARRAY['mild', 'moderate', 'severe'] LOOP
    r := pg_temp.new_rule(sa, 'kidney', 'Zzq kidney', jsonb_build_object('generic', 'Zzqform', 'min_stage', t));
    FOR c IN SELECT * FROM (VALUES ('unknown', 0), ('normal', 0), ('mild', 1), ('moderate', 2), ('severe', 3)) AS v(stage, rank) LOOP
      PERFORM public.set_patient_clinical_flags(p, 'unknown', false, c.stage);
      j := public.check_prescription_safety(d, p, '[{"name":"Zzqform"},{"name":"Zzqcalm"}]');
      IF pg_temp.brief(j) IS DISTINCT FROM (CASE WHEN c.rank >= array_position(ARRAY['mild', 'moderate', 'severe'], t)
                                                 THEN '[[0,"KIDNEY","warn"]]'::jsonb ELSE none END) THEN
        RAISE EXCEPTION '7: % for a rule from %: %', c.stage, t, j;
      END IF;
    END LOOP;
    IF j->'alerts'->0->>'message' IS DISTINCT FROM 'zzqform: the patient has severe kidney impairment (Zzq kidney; source: zzq book)' THEN RAISE EXCEPTION '7: alert: %', j; END IF;
    DELETE FROM public.patient_clinical_flags WHERE patient_id = p;
    IF public.check_prescription_safety(d, p, '[{"name":"Zzqform"}]')->'alerts' <> none THEN RAISE EXCEPTION '7: no flags row'; END IF;
    DELETE FROM public.erx_rules WHERE id = r;
  END LOOP;

  -- 8. Elderly: from the age of the rule on; an unknown age says nothing.
  r := pg_temp.new_rule(sa, 'elderly', 'Zzq old', '{"generic":"Zzqpam","min_age":65}', 'info');
  FOR c IN SELECT * FROM (VALUES (NULL, false), (64, false), (65, true), (90, true)) AS v(age, hit) LOOP
    UPDATE public.patients SET age = c.age WHERE id = p;
    j := public.check_prescription_safety(d, p, '[{"name":"Zzqpam"},{"name":"Zzqcalm"}]');
    IF pg_temp.brief(j) IS DISTINCT FROM (CASE WHEN c.hit THEN '[[0,"ELDERLY","info"]]'::jsonb ELSE none END) THEN RAISE EXCEPTION '8: age %: %', c.age, j; END IF;
  END LOOP;
  IF j->'alerts'->0->>'message' IS DISTINCT FROM 'zzqpam: the patient is 90 years old (Zzq old; source: zzq book)' THEN RAISE EXCEPTION '8: alert: %', j; END IF;
  IF public.check_prescription_safety(d, po, '[{"name":"Zzqpam"}]')->'alerts' <> none THEN RAISE EXCEPTION '8: other clinic''s patient'; END IF;

  -- 9. A medicine is known by everything the drug list says about it, and a rule can name a combination with '+'.
  UPDATE public.erx_rules SET params = '{"generic":"Zzqhidden","min_age":65}' WHERE id = r;
  IF pg_temp.brief(public.check_prescription_safety(d, p, jsonb_build_array(jsonb_build_object('name', 'Other', 'drug_id', drug_brand)))) <> '[[0,"ELDERLY","info"]]'::jsonb THEN
    RAISE EXCEPTION '9: ingredient of the linked drug';
  END IF;
  UPDATE public.erx_rules SET params = '{"generic":"Zzqa1 + Zzqb1","min_age":65}' WHERE id = r;
  IF pg_temp.brief(public.check_prescription_safety(d, p, '[{"name":"Zzqb1 / Zzqa1 / Zzqc1"},{"name":"Zzqa1"},{"name":"Zzqb1"}]')) <> '[[0,"ELDERLY","info"]]'::jsonb THEN
    RAISE EXCEPTION '9: a combination';
  END IF;
  UPDATE public.erx_rules SET params = '{"generic":"Zzqpam","min_age":65}' WHERE id = r;

  -- 10. Next to the earlier checks: their alerts are as before, order is tier, line, then allergy, schedule, clinical.
  UPDATE public.erx_rules SET enabled = true WHERE id = r_policy;
  r2 := pg_temp.new_rule(sa, 'kidney', 'Zzq kidney', '{"generic":"Zzqpam","min_stage":"mild"}', 'block');
  PERFORM public.set_patient_clinical_flags(p, 'no', false, 'moderate');
  INSERT INTO public.patient_allergies (patient_id, doctor_id, allergy_type, allergy_name, severity, reaction, created_by, updated_by)
    VALUES (p, d, 'drug', 'Zzqpam', 'severe', 'Rash', d, d);
  j := public.check_prescription_safety(d, p, jsonb_build_array('text', NULL, jsonb_build_object('name', 'Zzqpam', 'drug_id', drug_x), 5), 'video');
  IF pg_temp.brief(j) IS DISTINCT FROM '[[2,"ALLERGY_DIRECT","block"],[2,"SCHEDULE_POLICY","block"],[2,"KIDNEY","block"],[2,"ELDERLY","info"]]'::jsonb THEN
    RAISE EXCEPTION '10: order: %', j;
  END IF;
  IF j->'alerts'->0 IS DISTINCT FROM '{"tier":"block","code":"ALLERGY_DIRECT","line":2,"message":"Patient has a recorded allergy to Zzqpam (severe, Rash)","source":"patient record"}'::jsonb
     OR j->'alerts'->1 IS DISTINCT FROM jsonb_build_object('tier', 'block', 'code', 'SCHEDULE_POLICY', 'line', 2,
       'message', 'zzqxamine is Schedule X: Schedule X and NDPS drugs are not prescribed by teleconsultation',
       'source', (SELECT source FROM public.erx_rules WHERE id = r_policy), 'rule_id', r_policy) THEN
    RAISE EXCEPTION '10: earlier alerts: %', j;
  END IF;
  IF j->'checked' IS DISTINCT FROM jsonb_build_object('rules', 3, 'kinds', '["allergy","elderly","kidney","schedule","schedule_policy"]'::jsonb,
       'version', (SELECT floor(extract(epoch FROM max(updated_at)))::bigint FROM public.erx_rules)) THEN RAISE EXCEPTION '10: checked: %', j; END IF;

  -- 11. Who may ask, feature off, payload limits.
  FOREACH u IN ARRAY ARRAY[stranger, s_none, o, sa] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    j := public.check_prescription_safety(d, p, '[{"name":"Zzqpam"}]');
    RESET ROLE;
    IF j IS DISTINCT FROM '{"ok": false, "error": "FORBIDDEN"}'::jsonb THEN RAISE EXCEPTION '11: % got %', u, j; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d_off, 'role', 'authenticated')::text, true);
  IF public.check_prescription_safety(d_off, NULL, '[]') IS DISTINCT FROM '{"ok": false, "error": "FEATURE_OFF"}'::jsonb THEN RAISE EXCEPTION '11: erx off'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_create, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.check_prescription_safety(d, p, '[{"name":"Zzqpam"}]');
  RESET ROLE;
  IF pg_temp.brief(j) IS DISTINCT FROM '[[0,"ALLERGY_DIRECT","block"],[0,"KIDNEY","block"],[0,"ELDERLY","info"]]'::jsonb THEN RAISE EXCEPTION '11: staff: %', j; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  FOR c IN SELECT * FROM (VALUES
    ((SELECT jsonb_agg('{"name":"a"}'::jsonb) FROM generate_series(1, 51)), 'video'), ('{}'::jsonb, 'video'), (NULL::jsonb, 'video'),
    ('[]'::jsonb, 'phone')) AS v(meds, mode) LOOP
    IF public.check_prescription_safety(d, p, c.meds, c.mode) IS DISTINCT FROM '{"ok": false, "error": "PAYLOAD_INVALID"}'::jsonb THEN
      RAISE EXCEPTION '11: accepted % %', c.mode, left(c.meds::text, 80);
    END IF;
  END LOOP;

  -- 12. Switched off again, all of them are silent.
  UPDATE public.erx_rules SET enabled = false;
  DELETE FROM public.patient_allergies WHERE patient_id = p;
  j := public.check_prescription_safety(d, p, jsonb_build_array(jsonb_build_object('name', 'Zzqpam', 'drug_id', drug_x)), 'video');
  IF j->'alerts' <> none OR j->'checked'->'rules' <> '0'::jsonb OR j->'checked'->'kinds' <> '["allergy","schedule"]'::jsonb THEN RAISE EXCEPTION '12: %', j; END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

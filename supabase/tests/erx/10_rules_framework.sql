-- Prescribing rules: the ingredient key shared with the browser, the seeds, who can read and change rules, the review
-- gate, params validation, and check_prescription_safety with the schedule policy.
-- Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/10_rules_framework.sql
BEGIN;

-- 1. The agreed case table [text, key]. src/lib/rx/safety.test.ts reads it from this file and checks ingredientKey()
-- against it, so both sides always agree. A bare number is a strength: "Dolo 650" is "dolo".
DO $$
DECLARE
  c record;
  k text;
BEGIN
  FOR c IN SELECT e->>0 AS txt, e->>1 AS want FROM jsonb_array_elements($cases$[
    ["Tab. Paracetamol 500 mg", "paracetamol"],
    ["Amoxicillin 250mg/5ml syrup", "amoxicillin"],
    ["Dolo 650", "dolo"],
    ["tab dolo 650mg", "dolo"],
    ["  PARACETAMOL  ", "paracetamol"],
    ["Paracetamol\t125 mg / 5 ml\u00a0Syrup", "paracetamol"],
    ["Inj. Ceftriaxone 1 g", "ceftriaxone"],
    ["Cap Omeprazole 0.5mg", "omeprazole"],
    ["Levothyroxine 25 mcg tablets", "levothyroxine"],
    ["Levothyroxine 25 \u00b5g", "levothyroxine"],
    ["Levothyroxine 25 \u03bcg", "levothyroxine"],
    ["Povidone iodine 10 % ointment", "povidone iodine"],
    ["Clotrimazole 1% w/w cream", "clotrimazole"],
    ["Clotrimazole 1% (w/w)", "clotrimazole"],
    ["Betnovate 0.1 % w/v", "betnovate"],
    ["Lantus 10 units", "lantus"],
    ["Lantus 100 units/ml", "lantus"],
    ["Lantus U-100", "lantus"],
    ["Actrapid 1,000 IU/10 ml", "actrapid"],
    ["Benzyl penicillin 10 lakh units", "benzyl penicillin"],
    ["Penicillin G 1.2 million i.u.", "penicillin"],
    ["Asthalin 100 mcg/puff", "asthalin"],
    ["Asthalin 100 mcg per puff", "asthalin"],
    ["Foracort 200 mcg / 6 mcg / dose", "foracort"],
    ["Fentanyl 25 mcg/hr", "fentanyl"],
    ["Potchlor 20 mEq/15 ml", "potchlor"],
    ["Glycomet 500 mg SR", "glycomet sr"],
    ["Amoxicillin + Clavulanic acid", "amoxicillin + clavulanic acid"],
    ["Clavulanic Acid 125 mg / Amoxicillin 500 mg", "amoxicillin + clavulanic acid"],
    ["Amoxicillin and clavulanic acid", "amoxicillin + clavulanic acid"],
    ["Amoxicillin with Clavulanic acid 625", "amoxicillin + clavulanic acid"],
    ["Amoxicillin 500 mg/Clavulanic acid 125 mg per 5 ml", "amoxicillin + clavulanic acid"],
    ["Ibuprofen, Paracetamol & Caffeine", "caffeine + ibuprofen + paracetamol"],
    ["Folic acid 5 mg / L-methylfolate 1 mg", "folic acid + l methylfolate"],
    ["Telmisartan 40 mg/Hydrochlorothiazide 12.5 mg", "hydrochlorothiazide + telmisartan"],
    ["Pan D 40", "pan d"],
    ["Vitamin B 12", "vitamin b12"],
    ["Vitamin B12", "vitamin b12"],
    ["Vitamin B 12 500 mcg/ml", "vitamin b12"],
    ["Vit. B-6", "vit b6"],
    ["Vitamin D3 60K", "vitamin d3"],
    ["Vitamin K 10 mg", "vitamin k"],
    ["Vitamin C 10%", "vitamin c"],
    ["Candid-B", "candid b"],
    ["Sandalwood", "sandalwood"],
    ["500 mg", "500 mg"],
    ["", ""],
    ["   ", ""],
    ["\u092a\u0948\u0930\u093e\u0938\u093f\u091f\u093e\u092e\u094b\u0932", "\u092a\u0948\u0930\u093e\u0938\u093f\u091f\u093e\u092e\u094b\u0932"]
  ]$cases$::jsonb) AS e LOOP
    k := public.erx_ingredient_key(c.txt);
    IF k IS DISTINCT FROM c.want THEN RAISE EXCEPTION '1: % -> %, expected %', to_json(c.txt), to_json(k), to_json(c.want); END IF;
  END LOOP;
  IF public.erx_ingredient_key(NULL) IS DISTINCT FROM '' THEN RAISE EXCEPTION '1: null text'; END IF;
END $$;

DO $$
DECLARE
  d        uuid := gen_random_uuid();   -- clinic with erx + pharmacy
  d_off    uuid := gen_random_uuid();   -- clinic with erx blocked
  sa       uuid := gen_random_uuid();   -- platform owner
  tm_yes   uuid := gen_random_uuid();   -- team member with flags.manage
  tm_no    uuid := gen_random_uuid();   -- team member without it
  s_view   uuid := gen_random_uuid();   -- staff of d: prescriptions.view
  s_create uuid := gen_random_uuid();   -- staff of d: prescriptions.create
  s_none   uuid := gen_random_uuid();   -- staff of d: neither
  s_other  uuid := gen_random_uuid();   -- staff of d_off with both
  stranger uuid := gen_random_uuid();   -- signed in, no account rows
  x_drug uuid; n_drug uuid; h1_drug uuid; h_drug uuid; plain_drug uuid; up_drug uuid;
  r_policy uuid; r_h1 uuid; r_new uuid;
  forbidden constant jsonb := '{"ok": false, "error": "FORBIDDEN"}';
  invalid   constant jsonb := '{"ok": false, "error": "PAYLOAD_INVALID"}';
  base jsonb := '{"kind":"dose_limit","name":"Zzq limit","params":{"generic":"Zzqol","max_daily_mg":4000},"severity":"warn","source":"zzq test"}';
  all_x jsonb; u uuid; t text; q text; code text; j jsonb; n int; n2 int; ok boolean; r public.erx_rules;
  c record;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Erx"}'::jsonb
    FROM unnest(ARRAY[d, d_off]) AS x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[sa, tm_yes, tm_no, s_view, s_create, s_none, s_other, stranger]) AS x;
  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  INSERT INTO public.superadmin_team_members (id, name, phone, status, permissions, created_by) VALUES
    (tm_yes, 'Erx Yes', '+1594' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.manage": true}'::jsonb, sa),
    (tm_no,  'Erx No',  '+1595' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.view": true}'::jsonb, sa);
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (s_view, d, 'Vi', 'v-' || s_view, '+1151' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"prescriptions.view": true}', d, 'active'),
    (s_create, d, 'Cr', 'c-' || s_create, '+1152' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"prescriptions.create": true}', d, 'active'),
    (s_none, d, 'No', 'n-' || s_none, '+1153' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"patients.view": true}', d, 'active'),
    (s_other, d_off, 'Ot', 'o-' || s_other, '+1154' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true, "prescriptions.create": true}', d_off, 'active');
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by) VALUES
    (d, 'erx_smart', true, d), (d_off, 'erx_smart', false, d_off);

  INSERT INTO public.drug_master (generic_name, strength, form, schedule_class) VALUES ('Zzqxamine', '10 mg', 'tablet', 'x') RETURNING id INTO x_drug;
  INSERT INTO public.drug_master (generic_name, strength, form, schedule_class) VALUES ('Zzqndpsine', '10 mg', 'tablet', 'ndps') RETURNING id INTO n_drug;
  INSERT INTO public.drug_master (generic_name, strength, form, schedule_class) VALUES ('Zzqhonine', '10 mg', 'tablet', 'h1') RETURNING id INTO h1_drug;
  INSERT INTO public.drug_master (generic_name, strength, form, schedule_class) VALUES ('Zzqhine', '10 mg', 'tablet', 'h') RETURNING id INTO h_drug;
  INSERT INTO public.drug_master (generic_name, strength, form) VALUES ('Zzqplain', '10 mg', 'tablet') RETURNING id INTO plain_drug;
  INSERT INTO public.drug_master (generic_name, strength, form) VALUES ('Zzqupgrade', '10 mg', 'tablet') RETURNING id INTO up_drug;

  -- 2. The seeds, with the stated switches.
  SELECT * INTO r FROM public.erx_rules WHERE kind = 'schedule_policy' AND name = 'Schedule X and NDPS drugs are not prescribed by teleconsultation';
  r_policy := r.id;
  IF r.enabled IS NOT TRUE OR r.severity <> 'block' OR r.reviewed_by IS NOT NULL OR r.version <> 1
     OR r.params <> '{"schedules":["x","ndps"],"consult_modes":["video","audio","chat"]}'::jsonb OR r.source NOT LIKE 'Telemedicine Practice Guidelines 2020%' THEN
    RAISE EXCEPTION '2: schedule X seed: %', row_to_json(r);
  END IF;
  SELECT * INTO r FROM public.erx_rules WHERE kind = 'schedule_policy' AND name = 'Schedule H1 outside an in-person visit needs extra care';
  r_h1 := r.id;
  IF r.enabled IS NOT TRUE OR r.severity <> 'warn' OR r.params <> '{"schedules":["h1"],"consult_modes":["video","audio","chat"]}'::jsonb THEN
    RAISE EXCEPTION '2: H1 seed: %', row_to_json(r);
  END IF;
  SELECT * INTO r FROM public.erx_rules WHERE kind = 'allergy_class' AND name = 'Penicillins';
  IF r.enabled IS NOT FALSE OR r.severity <> 'block' OR r.source <> 'starter list, needs clinician review' OR jsonb_array_length(r.params->'members') <> 7 THEN
    RAISE EXCEPTION '2: penicillin seed: %', row_to_json(r);
  END IF;
  IF EXISTS (SELECT 1 FROM public.erx_rules e WHERE NOT public.erx_rule_params_valid(e.kind, e.params)) THEN
    RAISE EXCEPTION '2: a stored rule has invalid params';
  END IF;
  -- From here on only these two rules are on, whatever else the database holds.
  UPDATE public.erx_rules SET enabled = false WHERE enabled AND id NOT IN (r_policy, r_h1);

  -- 3. Table access: the platform owner reads, everybody else sees nothing, nobody writes directly.
  SELECT count(*) INTO n2 FROM public.erx_rules;
  FOREACH u IN ARRAY ARRAY[sa, d, s_create, tm_no, stranger] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO n FROM public.erx_rules;
    RESET ROLE;
    IF n <> (CASE WHEN u = sa THEN n2 ELSE 0 END) THEN RAISE EXCEPTION '3: % reads % rules', u, n; END IF;
    FOREACH q IN ARRAY ARRAY[
      $q$INSERT INTO public.erx_rules (kind, name, params, severity, source, enabled) VALUES ('elderly', 'Zzq hack', '{}', 'info', 'x', true)$q$,
      'UPDATE public.erx_rules SET enabled = true',
      'DELETE FROM public.erx_rules'] LOOP
      ok := false;
      SET LOCAL ROLE authenticated;
      BEGIN EXECUTE q; EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
      RESET ROLE;
      IF NOT ok THEN RAISE EXCEPTION '3: % ran: %', u, q; END IF;
    END LOOP;
  END LOOP;
  IF has_table_privilege('anon', 'public.erx_rules', 'SELECT,INSERT,UPDATE,DELETE')
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.erx_rules'::regclass) THEN
    RAISE EXCEPTION '3: anon has access or RLS is off';
  END IF;
  FOREACH q IN ARRAY ARRAY['erx_ingredient_key(text)', 'erx_rule_text_valid(jsonb)', 'erx_rule_list_valid(jsonb,text[])',
      'erx_rule_params_valid(text,jsonb)', 'erx_assert_can_manage_rules()', 'upsert_erx_rule(jsonb)',
      'set_erx_rule_enabled(uuid,boolean)', 'mark_erx_rule_reviewed(uuid,text,date)',
      'check_prescription_safety(uuid,uuid,jsonb,text)'] LOOP
    IF has_function_privilege('anon', 'public.' || q, 'EXECUTE') THEN RAISE EXCEPTION '3: anon can call %', q; END IF;
  END LOOP;

  -- 4. Only superadmins with flags.manage may change rules.
  FOREACH u IN ARRAY ARRAY[d, s_create, tm_no, stranger] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    FOREACH q IN ARRAY ARRAY[
      format('SELECT public.upsert_erx_rule(%L)', base),
      format('SELECT public.set_erx_rule_enabled(%L, false)', r_policy),
      format('SELECT public.mark_erx_rule_reviewed(%L, ''Me'', ''2026-01-01'')', r_policy)] LOOP
      code := NULL;
      SET LOCAL ROLE authenticated;
      BEGIN EXECUTE q; EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
      RESET ROLE;
      IF code IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '4: % got % from %', u, code, q; END IF;
    END LOOP;
  END LOOP;

  -- 5. Params of every kind: the good shapes pass, the bad ones do not.
  FOR c IN SELECT * FROM (VALUES
    ('schedule_policy', '{"schedules":["none","h","h1","x","ndps"],"consult_modes":["in_person","video","audio","chat"]}'),
    ('allergy_class', '{"label":"Sulfa","members":["sulfamethoxazole"]}'),
    ('interaction', '{"a":["warfarin"],"b":["aspirin","ibuprofen"],"note":"Bleeding"}'),
    ('interaction', '{"a":["warfarin"],"b":["aspirin"]}'),
    ('dose_limit', '{"generic":"paracetamol","max_daily_mg":4000}'),
    ('dose_limit', '{"generic":"paracetamol","max_daily_mg":0.5,"min_age_years":0,"max_age_years":12}'),
    ('banned_combo', '{"ingredients":["nimesulide","paracetamol"]}'),
    ('pregnancy', '{"generic":"methotrexate","applies_to":"pregnant"}'),
    ('pregnancy', '{"generic":"methotrexate","applies_to":"lactating"}'),
    ('kidney', '{"generic":"metformin","min_stage":"severe"}'),
    ('elderly', '{"generic":"diazepam","min_age":65}')) AS v(kind, params) LOOP
    IF public.erx_rule_params_valid(c.kind, c.params::jsonb) IS NOT TRUE THEN RAISE EXCEPTION '5: refused % %', c.kind, c.params; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  FOR c IN SELECT * FROM (VALUES
    ('schedule_policy', '{"schedules":["x"]}'),
    ('schedule_policy', '{"schedules":["z"],"consult_modes":["video"]}'),
    ('schedule_policy', '{"schedules":["x"],"consult_modes":["phone"]}'),
    ('schedule_policy', '{"schedules":[],"consult_modes":["video"]}'),
    ('schedule_policy', '{"schedules":"x","consult_modes":["video"]}'),
    ('allergy_class', '{"members":["a"]}'),
    ('allergy_class', '{"label":" ","members":["a"]}'),
    ('allergy_class', '{"label":"A","members":["a",1]}'),
    ('allergy_class', jsonb_build_object('label', 'A', 'members', (SELECT jsonb_agg('m' || g) FROM generate_series(1, 101) g))::text),
    ('allergy_class', jsonb_build_object('label', repeat('a', 121), 'members', '["a"]'::jsonb)::text),
    ('interaction', '{"a":["warfarin"]}'),
    ('interaction', '{"a":["warfarin"],"b":["aspirin"],"note":5}'),
    ('dose_limit', '{"generic":"p"}'),
    ('dose_limit', '{"max_daily_mg":10}'),
    ('dose_limit', '{"generic":"p","max_daily_mg":0}'),
    ('dose_limit', '{"generic":"p","max_daily_mg":"4000"}'),
    ('dose_limit', '{"generic":"p","max_daily_mg":null}'),
    ('dose_limit', '{"generic":"p","max_daily_mg":10,"min_age_years":-1}'),
    ('dose_limit', '{"generic":"p","max_daily_mg":10,"min_age_years":12,"max_age_years":2}'),
    ('dose_limit', '{"generic":"p","max_daily_mg":10,"max_age":2}'),
    ('banned_combo', '{"ingredients":["a"]}'),
    ('banned_combo', '{"ingredients":["Paracetamol","Tab paracetamol 500 mg"]}'),
    ('banned_combo', '{}'),
    ('pregnancy', '{"generic":"m","applies_to":"everyone"}'),
    ('pregnancy', '{"generic":"m"}'),
    ('kidney', '{"generic":"m","min_stage":"none"}'),
    ('kidney', '{"min_stage":"mild"}'),
    ('elderly', '{"generic":"d"}'),
    ('elderly', '{"generic":"d","min_age":"65"}'),
    ('elderly', '{"generic":"d","min_age":0}'),
    ('elderly', '[]'),
    ('elderly', 'null')) AS v(kind, params) LOOP
    code := NULL;
    SET LOCAL ROLE authenticated;
    BEGIN PERFORM public.upsert_erx_rule(base || jsonb_build_object('kind', c.kind, 'params', c.params::jsonb));
    EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
    RESET ROLE;
    IF code IS DISTINCT FROM 'INVALID_PARAMS' THEN RAISE EXCEPTION '5: % % gave %', c.kind, c.params, code; END IF;
  END LOOP;
  FOR c IN SELECT * FROM (VALUES
    (base || '{"kind":"other"}', 'INVALID_KIND'), (base - 'kind', 'INVALID_KIND'),
    (base || '{"severity":"stop"}', 'INVALID_SEVERITY'), (base - 'severity', 'INVALID_SEVERITY'),
    (base || '{"name":"  "}', 'INVALID_NAME'),
    (base - 'source', 'SOURCE_REQUIRED'), (base || '{"source":" "}', 'SOURCE_REQUIRED'),
    (base - 'params', 'INVALID_PARAMS'),
    (base || '{"id":"nope"}', 'RULE_NOT_FOUND'), (base || jsonb_build_object('id', gen_random_uuid()), 'RULE_NOT_FOUND'),
    (base || '{"kind":"allergy_class","name":"Penicillins","params":{"label":"P","members":["p"]}}', 'DUPLICATE_RULE'),
    ('[]'::jsonb, 'PAYLOAD_INVALID'), (NULL::jsonb, 'PAYLOAD_INVALID')) AS v(rule, want) LOOP
    code := NULL;
    SET LOCAL ROLE authenticated;
    BEGIN PERFORM public.upsert_erx_rule(c.rule); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
    RESET ROLE;
    IF code IS DISTINCT FROM c.want THEN RAISE EXCEPTION '5: % gave %, expected %', c.rule, code, c.want; END IF;
  END LOOP;

  -- 6. Life of a rule: created off whatever the payload says, a review is needed to switch it on, a change resets both.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', tm_yes, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r_new := public.upsert_erx_rule(base || '{"enabled":true,"reviewed_by":"Me","reviewed_on":"2026-01-01","notes":"n1"}');
  RESET ROLE;
  SELECT * INTO r FROM public.erx_rules WHERE id = r_new;
  IF r.enabled OR r.reviewed_by IS NOT NULL OR r.reviewed_on IS NOT NULL OR r.version <> 1 OR r.notes IS DISTINCT FROM 'n1' THEN
    RAISE EXCEPTION '6: new rule: %', row_to_json(r);
  END IF;
  FOR c IN SELECT * FROM (VALUES
    (format('SELECT public.set_erx_rule_enabled(%L, true)', r_new), 'REVIEW_REQUIRED'),
    (format('SELECT public.set_erx_rule_enabled(%L, NULL)', r_new), 'PAYLOAD_INVALID'),
    (format('SELECT public.set_erx_rule_enabled(%L, true)', gen_random_uuid()), 'RULE_NOT_FOUND'),
    (format('SELECT public.mark_erx_rule_reviewed(%L, '' '', ''2026-01-01'')', r_new), 'INVALID_REVIEW'),
    (format('SELECT public.mark_erx_rule_reviewed(%L, ''Dr R'', NULL)', r_new), 'INVALID_REVIEW'),
    (format('SELECT public.mark_erx_rule_reviewed(%L, ''Dr R'', %L)', r_new, current_date + 3), 'INVALID_REVIEW'),
    (format('SELECT public.mark_erx_rule_reviewed(%L, ''Dr R'', ''2026-01-01'')', gen_random_uuid()), 'RULE_NOT_FOUND')) AS v(call, want) LOOP
    code := NULL;
    SET LOCAL ROLE authenticated;
    BEGIN EXECUTE c.call; EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
    RESET ROLE;
    IF code IS DISTINCT FROM c.want THEN RAISE EXCEPTION '6: % gave %', c.call, code; END IF;
  END LOOP;
  IF (SELECT enabled FROM public.erx_rules WHERE id = r_new) THEN RAISE EXCEPTION '6: enabled without a review'; END IF;

  SET LOCAL ROLE authenticated;
  PERFORM public.mark_erx_rule_reviewed(r_new, ' Dr Reviewer ', '2026-01-01');
  RESET ROLE;
  IF (SELECT enabled FROM public.erx_rules WHERE id = r_new) THEN RAISE EXCEPTION '6: a review enabled the rule'; END IF;
  SET LOCAL ROLE authenticated;
  PERFORM public.set_erx_rule_enabled(r_new, true);
  -- The same rule again, or new notes only, keeps the review; leaving notes out keeps them.
  PERFORM public.upsert_erx_rule(base || jsonb_build_object('id', r_new));
  PERFORM public.upsert_erx_rule(base || jsonb_build_object('id', r_new, 'notes', 'n2'));
  RESET ROLE;
  SELECT * INTO r FROM public.erx_rules WHERE id = r_new;
  IF NOT r.enabled OR r.reviewed_by IS DISTINCT FROM 'Dr Reviewer' OR r.version <> 1 OR r.notes IS DISTINCT FROM 'n2' THEN
    RAISE EXCEPTION '6: reviewed rule: %', row_to_json(r);
  END IF;
  n := 1;
  FOREACH j IN ARRAY ARRAY['{"params":{"generic":"Zzqol","max_daily_mg":9000}}', '{"severity":"info"}', '{"source":"another"}', '{"name":"Zzq limit 2"}']::jsonb[] LOOP
    base := base || j;
    n := n + 1;
    SET LOCAL ROLE authenticated;
    PERFORM public.upsert_erx_rule(base || jsonb_build_object('id', r_new, 'enabled', true));
    RESET ROLE;
    SELECT * INTO r FROM public.erx_rules WHERE id = r_new;
    IF r.enabled OR r.reviewed_by IS NOT NULL OR r.reviewed_on IS NOT NULL OR r.version <> n OR r.notes IS DISTINCT FROM 'n2' THEN
      RAISE EXCEPTION '6: after %: %', j, row_to_json(r);
    END IF;
    SET LOCAL ROLE authenticated;
    PERFORM public.mark_erx_rule_reviewed(r_new, 'Dr Reviewer', '2026-01-01');
    PERFORM public.set_erx_rule_enabled(r_new, true);
    RESET ROLE;
  END LOOP;
  SET LOCAL ROLE authenticated;
  PERFORM public.set_erx_rule_enabled(r_new, false);
  RESET ROLE;
  IF (SELECT enabled FROM public.erx_rules WHERE id = r_new) THEN RAISE EXCEPTION '6: not switched off'; END IF;

  -- 7. Who may run the check.
  all_x := jsonb_build_array(jsonb_build_object('name', 'Zzqbrand', 'drug_id', x_drug));
  FOREACH u IN ARRAY ARRAY[stranger, s_none, s_other, d_off, sa] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    j := public.check_prescription_safety(d, NULL, all_x, 'video');
    RESET ROLE;
    IF j IS DISTINCT FROM forbidden THEN RAISE EXCEPTION '7: % got %', u, j; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  IF public.check_prescription_safety(stranger, NULL, all_x, 'video') IS DISTINCT FROM forbidden
     OR public.check_prescription_safety(NULL, NULL, all_x, 'video') IS DISTINCT FROM forbidden THEN
    RAISE EXCEPTION '7: stranger as a clinic';
  END IF;
  FOREACH u IN ARRAY ARRAY[d_off, s_other] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    j := public.check_prescription_safety(d_off, NULL, all_x, 'video');
    RESET ROLE;
    IF j IS DISTINCT FROM '{"ok": false, "error": "FEATURE_OFF"}'::jsonb THEN RAISE EXCEPTION '7: erx off gave %', j; END IF;
  END LOOP;
  FOREACH u IN ARRAY ARRAY[d, s_view, s_create] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    j := public.check_prescription_safety(d, gen_random_uuid(), all_x, 'video');
    RESET ROLE;
    IF (j->>'ok')::boolean IS NOT TRUE OR jsonb_array_length(j->'alerts') <> 1 THEN RAISE EXCEPTION '7: % got %', u, j; END IF;
  END LOOP;

  -- 8. The schedule policy. Exact shape of one alert first.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  IF j->'alerts'->0 IS DISTINCT FROM jsonb_build_object(
       'tier', 'block', 'code', 'SCHEDULE_POLICY', 'line', 0,
       'message', 'zzqxamine is Schedule X: Schedule X and NDPS drugs are not prescribed by teleconsultation',
       'source', (SELECT source FROM public.erx_rules WHERE id = r_policy), 'rule_id', r_policy) THEN
    RAISE EXCEPTION '8: alert %', j;
  END IF;
  IF j->'checked' IS DISTINCT FROM jsonb_build_object('rules', 2, 'kinds', '["schedule","schedule_policy"]'::jsonb,
       'version', (SELECT floor(extract(epoch FROM max(updated_at)))::bigint FROM public.erx_rules)) THEN
    RAISE EXCEPTION '8: checked %', j;
  END IF;
  FOREACH t IN ARRAY ARRAY['video', 'audio', 'chat', 'in_person', NULL] LOOP
    FOR c IN SELECT * FROM (VALUES (x_drug, 'block'), (n_drug, 'block'), (h1_drug, 'warn'), (h_drug, NULL), (plain_drug, NULL)) AS v(drug, tier) LOOP
      SET LOCAL ROLE authenticated;
      j := public.check_prescription_safety(d, NULL, jsonb_build_array(jsonb_build_object('name', 'Zzqbrand', 'drug_id', c.drug)), t);
      RESET ROLE;
      IF (j->>'ok')::boolean IS NOT TRUE
         OR (j->'alerts'->0->>'tier') IS DISTINCT FROM (CASE WHEN t <> 'in_person' THEN c.tier END)
         OR jsonb_array_length(j->'alerts') > 1 THEN
        RAISE EXCEPTION '8: % by %: %', c.tier, t, j;
      END IF;
    END LOOP;
  END LOOP;

  -- Several lines: original index kept, odd lines skipped, unlinked and unknown drugs are 'none', block before warn,
  -- the line's own generic is the name used.
  j := public.check_prescription_safety(d, NULL, jsonb_build_array(
    jsonb_build_object('name', 'Zzqhonine', 'drug_id', h1_drug), 'text', NULL, 5, '[]'::jsonb,
    jsonb_build_object('name', 'Zzqxamine 10 mg'),
    jsonb_build_object('name', 'Zzqxamine', 'drug_id', 'not-an-id'),
    jsonb_build_object('name', 'Zzqxamine', 'drug_id', gen_random_uuid()),
    jsonb_build_object('name', 'Brand', 'generic', 'Tab Zzqown 5 mg', 'drug_id', upper(n_drug::text)),
    jsonb_build_object('drug_id', x_drug), '{}'::jsonb), 'chat');
  IF (SELECT jsonb_agg(jsonb_build_array(a->'tier', a->'line', split_part(a->>'message', ':', 1))) FROM jsonb_array_elements(j->'alerts') AS a)
     IS DISTINCT FROM '[["block",8,"zzqown is Schedule NDPS"],["block",9,"zzqxamine is Schedule X"],["warn",0,"zzqhonine is Schedule H1"]]'::jsonb THEN
    RAISE EXCEPTION '8: mixed lines: %', j;
  END IF;

  -- The clinic's own stock can only make the schedule stricter; another clinic's stock does not count.
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, schedule_class, master_drug_id)
    VALUES (d_off, 'Other', 'Zzqupgrade', '10 mg', 'tablet', 'x', up_drug);
  j := public.check_prescription_safety(d, NULL, jsonb_build_array(jsonb_build_object('name', 'Z', 'drug_id', up_drug)), 'video');
  IF j->'alerts' <> '[]'::jsonb THEN RAISE EXCEPTION '8: another clinic''s stock counted: %', j; END IF;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, schedule_class, master_drug_id) VALUES
    (d, 'Mine', 'Zzqupgrade', '10 mg', 'tablet', 'x', up_drug), (d, 'Mine too', 'Zzqupgrade', '10 mg', 'tablet', 'h', up_drug),
    (d, 'Weaker', 'Zzqxamine', '10 mg', 'tablet', 'none', x_drug);
  j := public.check_prescription_safety(d, NULL, jsonb_build_array(
    jsonb_build_object('name', 'Z', 'drug_id', up_drug), jsonb_build_object('name', 'Z', 'drug_id', x_drug)), 'video');
  IF (SELECT array_agg(a->>'tier') FROM jsonb_array_elements(j->'alerts') AS a) IS DISTINCT FROM ARRAY['block', 'block'] THEN
    RAISE EXCEPTION '8: clinic stock: %', j;
  END IF;

  -- 9. Payload limits.
  FOR c IN SELECT * FROM (VALUES
    ((SELECT jsonb_agg('{"name":"a"}'::jsonb) FROM generate_series(1, 51)), 'video'), ('{}'::jsonb, 'video'), (NULL::jsonb, 'video'),
    (all_x, 'phone')) AS v(meds, mode) LOOP
    IF public.check_prescription_safety(d, NULL, c.meds, c.mode) IS DISTINCT FROM invalid THEN RAISE EXCEPTION '9: accepted % %', c.mode, left(c.meds::text, 80); END IF;
  END LOOP;
  j := public.check_prescription_safety(d, NULL, (SELECT jsonb_agg('{"name":"a"}'::jsonb) FROM generate_series(1, 50)), 'video');
  IF (j->>'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION '9: 50 lines refused: %', j; END IF;

  -- 10. A disabled rule is ignored and not counted; enabled rules of other kinds are counted.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.set_erx_rule_enabled(r_policy, false);
  PERFORM public.set_erx_rule_enabled(r_new, true);
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  j := public.check_prescription_safety(d, NULL, all_x, 'video');
  IF j->'alerts' <> '[]'::jsonb OR j->'checked'->'rules' <> '2'::jsonb
     OR j->'checked'->'kinds' <> '["dose_limit","schedule","schedule_policy"]'::jsonb THEN
    RAISE EXCEPTION '10: disabled policy: %', j;
  END IF;
  UPDATE public.erx_rules SET enabled = false;
  j := public.check_prescription_safety(d, NULL, all_x, 'video');
  IF j->'alerts' <> '[]'::jsonb OR j->'checked'->'rules' <> '0'::jsonb OR j->'checked'->'kinds' <> '["schedule"]'::jsonb THEN
    RAISE EXCEPTION '10: no rules: %', j;
  END IF;
  DELETE FROM public.erx_rules;
  j := public.check_prescription_safety(d, NULL, all_x, 'video');
  IF j->'checked' IS DISTINCT FROM '{"rules":0,"kinds":["schedule"],"version":0}'::jsonb THEN RAISE EXCEPTION '10: empty table: %', j; END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

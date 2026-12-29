-- Matching and get_rx_kb_suggestions: switches, only approved rows, X/NDPS, allergy blocks, teleconsult warnings,
-- missing facts, the cap, clinic wording links, strangers. Rolled back; prints 'pass'. Fake data only.
--   npx supabase db query --linked -f supabase/tests/erx-kb/05_suggestions.sql
BEGIN;

DO $$
DECLARE
  d uuid := gen_random_uuid(); o uuid := gen_random_uuid(); stranger uuid := gen_random_uuid(); sa uuid := gen_random_uuid();
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  p uuid; cond uuid; cond2 uuid; j jsonb; code text; n int;
  typed constant text := 'Zzkbpneumonia';
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Kb"}'::jsonb FROM unnest(ARRAY[d, o]) x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb FROM unnest(ARRAY[stranger, sa]) x;
  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  UPDATE public.features SET is_active = true WHERE key IN ('erx_smart', 'erx_kb');
  -- The platform switch stays off: clinic d is a pilot, clinic o has smart prescribing only.
  UPDATE public.platform_settings SET value = 'false'::jsonb WHERE key = 'erx_kb_suggestions_enabled';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by) VALUES
    (d, 'erx_smart', true, d), (d, 'erx_kb', true, d), (o, 'erx_smart', true, o);
  INSERT INTO public.patients (doctor_id, name, phone) VALUES (d, 'Zzkb Patient', '9000000931') RETURNING id INTO p;
  INSERT INTO public.patient_allergies (patient_id, doctor_id, allergy_type, allergy_name, created_by, updated_by) VALUES (p, d, 'drug', 'Zzkballergen', d, d);

  INSERT INTO public.kb_sources (code, title, publisher, licence, attribution, commercial_use_ok)
  VALUES ('zzkb_src', 'Zzkb list', 'Zzkb', 'none', 'Zzkb attribution', true);
  INSERT INTO public.kb_conditions (source, source_code, label) VALUES ('zzkb_src', 'c1', 'Zzkbpneumonia') RETURNING id INTO cond;
  INSERT INTO public.kb_conditions (source, source_code, label) VALUES ('zzkb_src', 'c2', 'Zzkbfever') RETURNING id INTO cond2;
  INSERT INTO public.kb_condition_terms (condition_id, term, term_key, lang, origin, enabled, reviewed_by, reviewed_on) VALUES
    (cond, 'Zzkbpneumonia', '', 'en', 'source', true, 'Zz', today),
    (cond, 'zzkbhidden', '', 'en', 'reviewer', false, NULL, NULL),
    (cond2, 'Zzkbfever', '', 'en', 'source', true, 'Zz', today);
  INSERT INTO public.kb_recommendations (source, source_ref, release, condition_id, medicine, generic_key, origin,
    reviewer_schedule, enabled, reviewed_by, reviewed_on, india_note)
  SELECT 'zzkb_src', x.ref, 'zz', cond, x.med, '', 'import', x.sched, x.enabled, 'Zz', today, x.note
    FROM (VALUES ('1', 'Zzkbamycin', 'none', true, 'note'), ('2', 'Zzkbdoxin', 'h1', true, NULL), ('3', 'Zzkballergen', 'none', true, NULL),
                 ('4', 'Zzkbopioid', 'ndps', true, NULL), ('5', 'Zzkboff', 'none', false, NULL), ('6', 'Zzkbunknown', 'unknown', true, NULL))
      AS x(ref, med, sched, enabled, note);

  -- 1. Refused: stranger, another clinic's patient, a clinic that is not a pilot, anon.
  IF has_function_privilege('anon', 'public.get_rx_kb_suggestions(uuid, text, uuid, text, jsonb, int)', 'EXECUTE') THEN
    RAISE EXCEPTION '1: anon may execute';
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.get_rx_kb_suggestions(NULL, typed, p, 'in_person');
  RESET ROLE;
  IF j->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '1: stranger %', j; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', o, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.get_rx_kb_suggestions(NULL, typed, p, 'in_person');
  RESET ROLE;
  IF j->>'error' IS DISTINCT FROM 'FEATURE_OFF' THEN RAISE EXCEPTION '1: not a pilot %', j; END IF;

  -- 2. The pilot clinic: approved rows only, NDPS never, the allergy one counted and not named, India note first.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.get_rx_kb_suggestions(NULL, typed, p, 'video');
  RESET ROLE;
  IF NOT (j->>'ok')::boolean THEN RAISE EXCEPTION '2: %', j; END IF;
  IF (SELECT array_agg(i->>'medicine' ORDER BY i->>'medicine') FROM jsonb_array_elements(j->'items') i)
     IS DISTINCT FROM ARRAY['Zzkbamycin', 'Zzkbdoxin', 'Zzkbunknown'] THEN RAISE EXCEPTION '2: items %', j->'items'; END IF;
  IF j->'items'->0->>'medicine' <> 'Zzkbamycin' THEN RAISE EXCEPTION '2: order %', j->'items'; END IF;
  IF (j->>'hidden_for_patient')::int <> 1 OR (j - 'hidden_for_patient')::text LIKE '%Zzkballergen%' THEN RAISE EXCEPTION '2: hidden %', j; END IF;
  IF NOT (j->'not_checked') ?& ARRAY['age', 'kidney', 'pregnancy'] OR (j->'not_checked') ? 'allergies' THEN
    RAISE EXCEPTION '2: not_checked %', j->'not_checked';
  END IF;
  IF (SELECT i->>'schedule' FROM jsonb_array_elements(j->'items') i WHERE i->>'medicine' = 'Zzkbunknown') <> 'unknown' THEN
    RAISE EXCEPTION '2: schedule %', j->'items';
  END IF;
  -- The seeded H1 teleconsultation policy applies from the reviewer's schedule although no drug is linked.
  IF EXISTS (SELECT 1 FROM public.erx_rules r WHERE r.enabled AND r.kind = 'schedule_policy' AND r.params->'schedules' ? 'h1'
              AND r.params->'consult_modes' ? 'video')
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j->'items') i, jsonb_array_elements(i->'warnings') w
                      WHERE i->>'medicine' = 'Zzkbdoxin' AND w->>'code' = 'SCHEDULE_POLICY') THEN
    RAISE EXCEPTION '2: no H1 warning %', j->'items';
  END IF;

  -- 3. A medicine already written is not offered; typos and two parts match; unreviewed wording does not.
  SET LOCAL ROLE authenticated;
  j := public.get_rx_kb_suggestions(NULL, 'Zzkbpneumoniaa', p, 'in_person', '[{"name":"Tab. Zzkbamycin 10 mg"}]'::jsonb);
  RESET ROLE;
  IF j->'matched'->0->>'how' <> 'fuzzy' OR j::text LIKE '%"medicine": "Zzkbamycin"%' THEN RAISE EXCEPTION '3: %', j; END IF;
  -- zzkbfever has no live row yet, so only one of the two parts is offered; then it gets one.
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.kb_match_conditions(d, 'zzkbfever, zzkbpneumonia');
  RESET ROLE;
  IF n <> 1 THEN RAISE EXCEPTION '3: not live %', n; END IF;
  INSERT INTO public.kb_recommendations (source, source_ref, release, condition_id, medicine, generic_key, origin,
    reviewer_schedule, enabled, reviewed_by, reviewed_on)
  VALUES ('zzkb_src', '7', 'zz', cond2, 'Zzkbcool', '', 'import', 'none', true, 'Zz', today);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.kb_match_conditions(d, 'zzkbfever, zzkbpneumonia');
  RESET ROLE;
  IF n <> 2 THEN RAISE EXCEPTION '3: two parts %', n; END IF;
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.kb_match_conditions(d, 'zzkbhidden');
  RESET ROLE;
  IF n <> 0 THEN RAISE EXCEPTION '3: unreviewed term %', n; END IF;

  -- 4. The clinic's own wording: found for that clinic only.
  SET LOCAL ROLE authenticated;
  PERFORM public.kb_link_clinic_term('  Qqlocal ', cond);
  SELECT count(*) INTO n FROM public.kb_match_conditions(d, 'qqlocal') m WHERE m.how = 'clinic';
  RESET ROLE;
  IF n <> 1 THEN RAISE EXCEPTION '4: link %', n; END IF;
  IF EXISTS (SELECT 1 FROM public.kb_match_parts(o, 'qqlocal')) THEN RAISE EXCEPTION '4: link crossed clinics'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  code := NULL;
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.kb_link_clinic_term('zz', cond); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
  RESET ROLE;
  IF code IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '4: stranger link %', code; END IF;
  code := NULL;
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.kb_match_conditions(d, 'qqlocal'); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
  RESET ROLE;
  IF code IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '4: stranger match %', code; END IF;

  -- 5. The clinic opts out; coverage is for the platform only and returns numbers.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.set_erx_clinic_prefs(false);
  j := public.get_rx_kb_suggestions(NULL, typed, p, 'in_person');
  code := NULL;
  BEGIN PERFORM public.kb_coverage(); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
  RESET ROLE;
  IF j->>'error' IS DISTINCT FROM 'FEATURE_OFF' OR code IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '5: % %', j, code; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.kb_coverage();
  RESET ROLE;
  IF NOT j ?& ARRAY['days', 'total', 'matched'] THEN RAISE EXCEPTION '5: %', j; END IF;
END $$;

SELECT 'pass' AS result;
ROLLBACK;

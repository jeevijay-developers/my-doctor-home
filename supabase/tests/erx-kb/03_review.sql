-- Reviewing: approval and enabling rules, edits clear approval, reviewer rows need a citation, everything is logged.
-- Rolled back; prints 'pass'. Synthetic Zzkb data only.
--   npx supabase db query --linked -f supabase/tests/erx-kb/03_review.sql
BEGIN;
DO $$
DECLARE
  d        uuid := gen_random_uuid();   -- clinic owner
  d2       uuid := gen_random_uuid();   -- owner of another clinic
  s_staff  uuid := gen_random_uuid();   -- staff of d
  sa       uuid := gen_random_uuid();   -- platform owner
  tm_view  uuid := gen_random_uuid();   -- team member with flags.view
  tm_man   uuid := gen_random_uuid();   -- team member with flags.manage (and view)
  stranger uuid := gen_random_uuid();   -- signed in, no account rows
  rec uuid; own uuid; cond uuid; cond2 uuid; v_term uuid; drug uuid; brand uuid; drug2 uuid;
  k public.kb_recommendations; c record; code text; n int; acts text[]; found_ids uuid[]; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Zzkb"}'::jsonb
    FROM unnest(ARRAY[d, d2]) AS x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[s_staff, sa, tm_view, tm_man, stranger]) AS x;
  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  INSERT INTO public.superadmin_team_members (id, name, phone, status, permissions, created_by) VALUES
    (tm_view, 'Zzkb View', '+1594' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.view": true}'::jsonb, sa),
    (tm_man,  'Zzkb Manage', '+1595' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.view": true, "flags.manage": true}'::jsonb, sa);
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (s_staff, d, 'St', 's-' || s_staff, '+1151' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true, "prescriptions.create": true, "prescriptions.edit": true}', d, 'active');
  INSERT INTO public.kb_sources (code, title, publisher, licence, attribution, commercial_use_ok)
  VALUES ('zzkb_src', 'Zzkb list', 'Zzkb', 'none', 'Zzkb', true);
  INSERT INTO public.drug_master (generic_name, form, strength) VALUES ('Zzkbmycin', 'tablet', '10 mg') RETURNING id INTO drug;
  INSERT INTO public.drug_master (generic_name, form, brand_name) VALUES ('Zzkbmycin', 'tablet', 'Zzkbrand') RETURNING id INTO brand;
  INSERT INTO public.drug_master (generic_name, form) VALUES ('Zzkbmycin + Zzkbcillin', 'tablet') RETURNING id INTO drug2;
  PERFORM public.import_kb_batch('zzkb_src', 'zz1', '[{"source_ref":"zz-1","condition_label":"Zzkbitis","medicine":"Zzkbmycin"}]');
  SELECT r.id, r.condition_id INTO rec, cond FROM public.kb_recommendations r WHERE r.source = 'zzkb_src';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);

  -- 1. Approval: not while the schedule is unchecked, not with a stale version, a future date or no name.
  FOR c IN SELECT * FROM (VALUES
    (rec, 'Zz', today, 1, 'SCHEDULE_UNCHECKED'), (rec, 'Zz', today, 2, 'STALE'), (rec, 'Zz', today, NULL, 'STALE'),
    (rec, 'Zz', today + 1, 1, 'INVALID_REVIEW'), (rec, 'Zz', NULL, 1, 'INVALID_REVIEW'), (rec, ' ', today, 1, 'INVALID_REVIEW'),
    (rec, NULL, today, 1, 'INVALID_REVIEW'), (gen_random_uuid(), 'Zz', today, 1, 'ROW_NOT_FOUND')) AS v(id, who, dt, ver, want) LOOP
    code := NULL;
    SET LOCAL ROLE authenticated;
    BEGIN PERFORM public.kb_approve_recommendation(c.id, c.who, NULL, c.dt, c.ver); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
    RESET ROLE;
    IF code IS DISTINCT FROM c.want THEN RAISE EXCEPTION '1: gave %, expected %', code, c.want; END IF;
  END LOOP;
  code := NULL;
  BEGIN PERFORM public.kb_set_recommendation_enabled(rec, true); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
  IF code IS DISTINCT FROM 'REVIEW_REQUIRED' THEN RAISE EXCEPTION '1: enabling gave %', code; END IF;

  -- 2. Bad edits. Source fields and review fields cannot be sent.
  FOR c IN SELECT * FROM (VALUES
    (NULL::jsonb, 'PAYLOAD_INVALID'), ('[]', 'PAYLOAD_INVALID'), ('{"medicine":"Zzkbother"}', 'PAYLOAD_INVALID'), ('{"enabled":true}', 'PAYLOAD_INVALID'),
    ('{"reviewed_by":"Zz"}', 'PAYLOAD_INVALID'), ('{"drug_id":"x"}', 'PAYLOAD_INVALID'), ('{"india_note":5}', 'PAYLOAD_INVALID'),
    (jsonb_build_object('india_note', repeat('z', 501)), 'PAYLOAD_INVALID'), (jsonb_build_object('citation', repeat('z', 301)), 'PAYLOAD_INVALID'),
    ('{"reviewer_schedule":"zz"}', 'INVALID_SCHEDULE'), ('{"reviewer_schedule":null}', 'INVALID_SCHEDULE'),
    (jsonb_build_object('drug_id', brand), 'DRUG_INVALID'), (jsonb_build_object('drug_id', gen_random_uuid()), 'DRUG_INVALID')) AS v(patch, want) LOOP
    code := NULL;
    BEGIN PERFORM public.kb_save_recommendation(rec, c.patch); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
    IF code IS DISTINCT FROM c.want THEN RAISE EXCEPTION '2: % gave %, expected %', c.patch, code, c.want; END IF;
  END LOOP;

  -- 3. Edit, approve (does not enable), enable; then any change takes the approval away, and saving the same does not.
  SET LOCAL ROLE authenticated;
  PERFORM public.kb_save_recommendation(rec, jsonb_build_object('drug_id', drug, 'reviewer_schedule', 'h1', 'india_note', ' Zz note '));
  PERFORM public.kb_approve_recommendation(rec, ' Dr Zz ', ' ', today, 2);
  RESET ROLE;
  SELECT * INTO k FROM public.kb_recommendations WHERE id = rec;
  IF (k.enabled, k.reviewed_by, k.reviewer_registration, k.reviewed_on, k.version, k.india_note, k.drug_id)
     IS DISTINCT FROM (false, 'Dr Zz', NULL::text, today, 2, 'Zz note', drug) THEN RAISE EXCEPTION '3: %', row_to_json(k); END IF;
  SET LOCAL ROLE authenticated;
  PERFORM public.kb_set_recommendation_enabled(rec, true);
  PERFORM public.kb_save_recommendation(rec, '{"reviewer_schedule":"h1","india_note":"Zz note"}');
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.kb_recommendations WHERE id = rec AND enabled AND version = 2) THEN RAISE EXCEPTION '3: a no-change save changed the row'; END IF;
  FOR c IN SELECT * FROM (VALUES (1, '{"india_note":"Zz other"}'::jsonb), (2, '{"citation":"Zz p. 2"}'), (3, '{"drug_id":null}'),
                                 (4, '{"reviewer_schedule":"h"}')) AS v(step, patch) ORDER BY step LOOP
    PERFORM public.kb_save_recommendation(rec, c.patch);
    SELECT * INTO k FROM public.kb_recommendations WHERE id = rec;
    IF k.enabled OR k.reviewed_by IS NOT NULL OR k.reviewed_on IS NOT NULL OR k.version <> 2 + c.step THEN
      RAISE EXCEPTION '3: % left %', c.patch, row_to_json(k);
    END IF;
    PERFORM public.kb_approve_recommendation(rec, 'Dr Zz', 'ZZ-1', today, k.version);
    PERFORM public.kb_set_recommendation_enabled(rec, true);
  END LOOP;
  PERFORM public.kb_set_recommendation_enabled(rec, false);

  -- 4. Every action was logged with the actor, and copied to the admin audit log.
  SELECT array_agg(e.action ORDER BY e.id) INTO acts FROM public.kb_review_events e WHERE e.target_id = rec AND e.actor = sa;
  IF acts IS DISTINCT FROM ARRAY['edit','approve','enable', 'edit','approve','enable', 'edit','approve','enable',
                                 'edit','approve','enable', 'edit','approve','enable', 'disable'] THEN RAISE EXCEPTION '4: %', acts; END IF;
  IF (SELECT count(*) FROM public.admin_audit_log WHERE admin_user_id = sa AND target_id = rec AND action LIKE 'kb\_%') <> cardinality(acts) THEN
    RAISE EXCEPTION '4: admin audit log';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.kb_review_events e WHERE e.target_id = rec AND e.action = 'enable' AND e.version = 2
       AND e.before->>'enabled' = 'false' AND e.after->>'enabled' = 'true') THEN RAISE EXCEPTION '4: before / after'; END IF;

  -- 5. The table itself refuses an enabled row without a review, a schedule or an active source row, whoever writes it.
  FOR c IN SELECT * FROM (VALUES ('reviewed_by = NULL'), ('reviewed_on = NULL'), ('reviewer_schedule = ''unchecked'''), ('is_active = false')) AS v(bad) LOOP
    n := 0;
    BEGIN EXECUTE format('UPDATE public.kb_recommendations SET enabled = true, %s WHERE id = %L', c.bad, rec); EXCEPTION WHEN check_violation THEN n := 1; END;
    IF n = 0 THEN RAISE EXCEPTION '5: enabled with %', c.bad; END IF;
  END LOOP;

  -- 6. Conditions and rows of the reviewer.
  FOR c IN SELECT * FROM (VALUES ('who_eeml', 'Zzkb own', 'SOURCE_INVALID'), ('zzkb_none', 'Zzkb own', 'SOURCE_INVALID'), (NULL, 'Zzkb own', 'SOURCE_INVALID'),
                                 ('nlem_2022', ' ', 'INVALID_LABEL'), ('nlem_2022', '??', 'INVALID_LABEL'), ('nlem_2022', NULL, 'INVALID_LABEL')) AS v(src, label, want) LOOP
    code := NULL;
    BEGIN PERFORM public.kb_add_condition(c.src, c.label); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
    IF code IS DISTINCT FROM c.want THEN RAISE EXCEPTION '6: % % gave %', c.src, c.label, code; END IF;
  END LOOP;
  SET LOCAL ROLE authenticated;
  cond2 := public.kb_add_condition('nlem_2022', ' Zzkb  own ');
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.kb_conditions WHERE id = cond2 AND label = 'Zzkb own')
     OR NOT EXISTS (SELECT 1 FROM public.kb_condition_terms WHERE condition_id = cond2 AND term_key = 'zzkb own' AND origin = 'reviewer' AND NOT enabled AND reviewed_by IS NULL) THEN
    RAISE EXCEPTION '6: condition or its term';
  END IF;
  code := NULL;
  BEGIN PERFORM public.kb_add_condition('nlem_2022', 'ZZKB OWN!'); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
  IF code IS DISTINCT FROM 'DUPLICATE_CONDITION' THEN RAISE EXCEPTION '6: duplicate gave %', code; END IF;

  FOR c IN SELECT * FROM (VALUES
    ('{"citation":null}'::jsonb, 'CITATION_REQUIRED'), ('{"citation":" "}', 'CITATION_REQUIRED'), ('{"source":"who_eeml"}', 'SOURCE_INVALID'),
    ('{"source":null}', 'SOURCE_INVALID'), ('{"medicine":" "}', 'INVALID_MEDICINE'), ('{"condition_id":null}', 'CONDITION_NOT_FOUND'),
    (jsonb_build_object('condition_id', gen_random_uuid()), 'CONDITION_NOT_FOUND'), ('{"enabled":"true"}', 'PAYLOAD_INVALID'),
    ('{}', NULL), ('{"medicine":"ZZKBOWN"}', 'DUPLICATE_ROW')) AS v(patch, want) LOOP
    code := NULL;
    SET LOCAL ROLE authenticated;
    BEGIN
      own := public.kb_save_recommendation(NULL, jsonb_build_object('source', 'nlem_2022', 'condition_id', cond2, 'medicine', 'Zzkbown', 'citation', 'Zz p. 1') || c.patch);
    EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
    RESET ROLE;
    IF code IS DISTINCT FROM c.want THEN RAISE EXCEPTION '6: % gave %, expected %', c.patch, code, c.want; END IF;
  END LOOP;
  SELECT * INTO k FROM public.kb_recommendations WHERE id = own;
  IF k.origin <> 'reviewer' OR k.enabled OR k.reviewed_by IS NOT NULL OR k.reviewer_schedule <> 'unchecked' THEN RAISE EXCEPTION '6: %', row_to_json(k); END IF;
  code := NULL;
  BEGIN PERFORM public.kb_save_recommendation(own, '{"citation":""}'); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
  IF code IS DISTINCT FROM 'CITATION_REQUIRED' THEN RAISE EXCEPTION '6: removing the citation gave %', code; END IF;

  -- 7. Terms.
  FOR c IN SELECT * FROM (VALUES (cond, 'z', 'en', 'INVALID_TERM'), (cond, '!!', 'en', 'INVALID_TERM'), (cond, 'zzkb word', 'fr', 'INVALID_LANG'),
                                 (cond, 'zzkb word', NULL, 'INVALID_LANG'), (gen_random_uuid(), 'zzkb word', 'en', 'CONDITION_NOT_FOUND'),
                                 (cond, 'ZZKBITIS', 'en', 'DUPLICATE_TERM')) AS v(id, term, lang, want) LOOP
    code := NULL;
    BEGIN PERFORM public.kb_add_term(c.id, c.term, c.lang); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
    IF code IS DISTINCT FROM c.want THEN RAISE EXCEPTION '7: % % gave %', c.term, c.lang, code; END IF;
  END LOOP;
  v_term := public.kb_add_term(cond, 'Zzkb word', 'hi-Latn');
  code := NULL;
  BEGIN PERFORM public.kb_set_term_enabled(v_term, true); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
  IF code IS DISTINCT FROM 'REVIEW_REQUIRED' THEN RAISE EXCEPTION '7: enabling gave %', code; END IF;
  code := NULL;
  BEGIN PERFORM public.kb_approve_term(v_term, 'Zz', today + 1); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
  IF code IS DISTINCT FROM 'INVALID_REVIEW' THEN RAISE EXCEPTION '7: a future date gave %', code; END IF;
  PERFORM public.kb_approve_term(v_term, 'Zz', today);
  IF (SELECT enabled FROM public.kb_condition_terms WHERE id = v_term) THEN RAISE EXCEPTION '7: approving enabled the term'; END IF;
  PERFORM public.kb_set_term_enabled(v_term, true);
  PERFORM public.kb_set_term_enabled(v_term, false);
  SELECT array_agg(e.action ORDER BY e.id) INTO acts FROM public.kb_review_events e WHERE e.target_id = v_term AND e.actor = sa;
  IF acts IS DISTINCT FROM ARRAY['term_add', 'term_approve', 'enable', 'term_disable'] THEN RAISE EXCEPTION '7: %', acts; END IF;

  -- 8. The drug picker: generic rows only, the exact generic before combinations, nothing for one letter.
  SET LOCAL ROLE authenticated;
  SELECT array_agg(g.id) INTO found_ids FROM public.kb_search_generic_drugs('zzkbmycin') AS g;
  SELECT count(*) INTO n FROM public.kb_search_generic_drugs('z');
  RESET ROLE;
  IF found_ids IS DISTINCT FROM ARRAY[drug, drug2] OR n <> 0 THEN RAISE EXCEPTION '8: % (% for one letter)', found_ids, n; END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

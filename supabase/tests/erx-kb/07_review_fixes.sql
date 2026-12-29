-- Typo matching stays on the same condition, whole names match, negations do not, a drug-list X excludes, an edited
-- citation keeps duplicate protection, the service role may import. Rolled back; prints 'pass'. Fake data only.
--   npx supabase db query --linked -f supabase/tests/erx-kb/07_review_fixes.sql
BEGIN;

DO $$
DECLARE
  d uuid := gen_random_uuid(); sa uuid := gen_random_uuid();
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  p uuid; drug uuid; c1 uuid; c2 uuid; c3 uuid; r1 uuid; j jsonb; code text; c record; got text[];
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Kb"}'::jsonb FROM unnest(ARRAY[d, sa]) x;
  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  UPDATE public.features SET is_active = true WHERE key IN ('erx_smart', 'erx_kb');
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by) VALUES (d, 'erx_smart', true, d), (d, 'erx_kb', true, d);
  INSERT INTO public.patients (doctor_id, name, phone, age) VALUES (d, 'Zzkb Patient', '9000000932', 30) RETURNING id INTO p;
  INSERT INTO public.drug_master (generic_name, form, schedule_class) VALUES ('Zzkbxdrug', 'tablet', 'x') RETURNING id INTO drug;
  INSERT INTO public.kb_sources (code, title, publisher, licence, attribution, commercial_use_ok) VALUES ('zzkb_src', 'Zzkb list', 'Zzkb', 'none', 'Zzkb', true);
  INSERT INTO public.kb_conditions (source, source_code, label) VALUES ('zzkb_src', 'c1', 'Hyperzzkbaemia') RETURNING id INTO c1;
  INSERT INTO public.kb_conditions (source, source_code, label) VALUES ('zzkb_src', 'c2', 'Zzkb nausea and vomiting') RETURNING id INTO c2;
  INSERT INTO public.kb_conditions (source, source_code, label) VALUES ('zzkb_src', 'c3', 'Zzkbtension') RETURNING id INTO c3;
  INSERT INTO public.kb_condition_terms (condition_id, term, term_key, lang, origin, enabled, reviewed_by, reviewed_on)
  SELECT k.id, k.label, '', 'en', 'source', true, 'Zz', today FROM public.kb_conditions k WHERE k.source = 'zzkb_src';
  INSERT INTO public.kb_recommendations (source, source_ref, release, condition_id, medicine, generic_key, origin, reviewer_schedule, enabled, reviewed_by, reviewed_on, drug_id)
  SELECT 'zzkb_src', x.ref, 'zz', x.cond, x.med, '', 'import', 'none', true, 'Zz', today, x.drug
    FROM (VALUES ('1', c1, 'Zzkbone', NULL::uuid), ('2', c2, 'Zzkbtwo', NULL), ('3', c3, 'Zzkbthree', NULL), ('4', c3, 'Zzkbxdrug', drug)) AS x(ref, cond, med, drug);

  -- 1. What matches, and how.
  FOR c IN SELECT * FROM (VALUES
    ('Hypozzkbaemia', '{}'::text[]), ('hyperzzkbaemai', '{fuzzy}'), ('Hyperzzkbaemia', '{exact}'),
    ('zzkb nausea and vomiting', '{exact}'), ('no zzkbtension', '{}'), ('family history of zzkbtension', '{}'),
    ('h/o zzkbtension', '{}'), ('severe zzkbtension', '{term}'), ('zzkbtensoin', '{fuzzy}'), ('zzkbtension, zzkbtensoin', '{exact}')) AS v(typed, want) LOOP
    SELECT COALESCE(array_agg(m.how), '{}') INTO got FROM public.kb_match_parts(d, c.typed) m;
    IF got IS DISTINCT FROM c.want THEN RAISE EXCEPTION '1: "%" gave %, expected %', c.typed, got, c.want; END IF;
  END LOOP;

  -- 2. A medicine that is Schedule X in the drug list is not offered, whatever the reviewer recorded.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.get_rx_kb_suggestions(NULL, 'zzkbtension', p, 'in_person');
  code := NULL;
  BEGIN PERFORM public.kb_get_drug(drug); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
  RESET ROLE;
  IF j->'items'->0->>'medicine' <> 'Zzkbthree' OR jsonb_array_length(j->'items') <> 1 THEN RAISE EXCEPTION '2: %', j->'items'; END IF;
  IF code IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '2: clinic read the drug %', code; END IF;

  -- 3. Editing a citation moves the duplicate protection with it.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r1 := public.kb_save_recommendation(NULL, jsonb_build_object('source', 'nhsrc_stg', 'condition_id', c3, 'medicine', 'Zzkbfour', 'citation', 'p 1'));
  PERFORM public.kb_save_recommendation(r1, '{"citation":"p 2"}');
  code := NULL;
  BEGIN PERFORM public.kb_save_recommendation(NULL, jsonb_build_object('source', 'nhsrc_stg', 'condition_id', c3, 'medicine', 'Zzkbfour', 'citation', 'p 2'));
  EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
  IF code IS DISTINCT FROM 'DUPLICATE_ROW' THEN RAISE EXCEPTION '3: same again %', code; END IF;
  PERFORM public.kb_save_recommendation(NULL, jsonb_build_object('source', 'nhsrc_stg', 'condition_id', c3, 'medicine', 'Zzkbfour', 'citation', 'p 1'));
  RESET ROLE;

  -- 4. The service role may load a release.
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  SET LOCAL ROLE service_role;
  j := public.import_kb_batch('zzkb_src', 'zz9', '[{"source_ref":"zz-svc","condition_label":"Zzkbsvc","medicine":"Zzkbsvcin"}]');
  PERFORM public.finish_kb_release('zzkb_src', 'zz9', repeat('a', 64));
  RESET ROLE;
  IF (j->>'inserted')::int <> 1 THEN RAISE EXCEPTION '4: %', j; END IF;
END $$;

SELECT 'pass' AS result;
ROLLBACK;

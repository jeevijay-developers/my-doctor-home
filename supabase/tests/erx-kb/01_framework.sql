-- Knowledge tables: RLS, grants, who reads what, every function refuses strangers, kb_term_key, the shipped sources.
-- Rolled back; prints 'pass'. Synthetic Zzkb data only.
--   npx supabase db query --linked -f supabase/tests/erx-kb/01_framework.sql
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
  tables constant text[] := ARRAY['kb_sources','kb_releases','kb_conditions','kb_condition_terms','kb_recommendations',
                                  'kb_review_events','kb_clinic_term_links','erx_clinic_prefs'];
  t text; p text; u uuid; c record; n int; code text; cond uuid; rec uuid; v_term uuid;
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

  -- 1. RLS is on; anon has nothing; signed-in users can at most read (rows are filtered by the policies).
  FOREACH t IN ARRAY tables LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = ('public.' || t)::regclass) THEN RAISE EXCEPTION '1: no RLS on %', t; END IF;
    FOREACH p IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'] LOOP
      IF has_table_privilege('anon', 'public.' || t, p) THEN RAISE EXCEPTION '1: anon has % on %', p, t; END IF;
      IF has_table_privilege('authenticated', 'public.' || t, p) <> (p = 'SELECT') THEN
        RAISE EXCEPTION '1: authenticated: wrong % grant on %', p, t;
      END IF;
    END LOOP;
  END LOOP;
  IF has_table_privilege('service_role', 'public.kb_review_events', 'UPDATE')
     OR has_table_privilege('service_role', 'public.kb_review_events', 'DELETE') THEN
    RAISE EXCEPTION '1: the review log is not append-only';
  END IF;

  -- 2. What ships: three sources and nothing clinical. In a dry run the migration shares this transaction, so a row it
  -- had inserted would carry this very now().
  IF (SELECT count(*) FROM public.kb_sources s WHERE s.code IN ('who_eeml', 'nlem_2022', 'nhsrc_stg')) <> 3 THEN
    RAISE EXCEPTION '2: sources missing';
  END IF;
  IF EXISTS (SELECT 1 FROM public.kb_recommendations WHERE created_at = now()) THEN RAISE EXCEPTION '2: a clinical row ships'; END IF;

  -- 3. One row in every table, then: the owner and flags.view read the knowledge tables, everybody else reads nothing.
  PERFORM public.import_kb_batch('zzkb_src', 'zz1', '[{"source_ref":"zz-1","condition_label":"Zzkbitis","medicine":"Zzkbmycin"}]');
  SELECT k.id, k.condition_id INTO rec, cond FROM public.kb_recommendations k WHERE k.source = 'zzkb_src';
  SELECT k.id INTO v_term FROM public.kb_condition_terms k WHERE k.condition_id = cond;
  INSERT INTO public.kb_clinic_term_links (doctor_id, term_key, condition_id, created_by)
  VALUES (d, 'zzkb own', cond, d), (d2, 'zzkb other', cond, d2);
  INSERT INTO public.erx_clinic_prefs (doctor_id, kb_suggestions) VALUES (d, false), (d2, false);
  FOR c IN SELECT * FROM (VALUES (d, false), (d2, false), (s_staff, false), (stranger, false),
                                 (sa, true), (tm_view, true), (tm_man, true)) AS v(who, reads) LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c.who, 'role', 'authenticated')::text, true);
    FOREACH t IN ARRAY tables[1:6] LOOP
      SET LOCAL ROLE authenticated;
      EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
      RESET ROLE;
      IF (n > 0) <> c.reads THEN RAISE EXCEPTION '3: % reads % rows of %', c.who, n, t; END IF;
    END LOOP;
  END LOOP;

  -- 4. A clinic's wording and preference are visible to that clinic only, not to superadmins.
  FOR c IN SELECT * FROM (VALUES (d, d), (s_staff, d), (d2, d2), (stranger, NULL), (sa, NULL), (tm_man, NULL)) AS v(who, clinic) LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c.who, 'role', 'authenticated')::text, true);
    FOREACH t IN ARRAY tables[7:8] LOOP
      SET LOCAL ROLE authenticated;
      EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
      EXECUTE format('SELECT doctor_id FROM public.%I LIMIT 1', t) INTO u;
      RESET ROLE;
      IF n <> (c.clinic IS NOT NULL)::int OR u IS DISTINCT FROM c.clinic THEN RAISE EXCEPTION '4: % reads % rows of % (%)', c.who, n, t, u; END IF;
    END LOOP;
  END LOOP;

  -- 5. Every function that writes or searches refuses everybody but the platform owner, with valid arguments.
  FOR c IN SELECT * FROM (VALUES
    ('import_kb_batch(text,text,jsonb)', $q$SELECT public.import_kb_batch('zzkb_src', 'zz2', '[]')$q$),
    ('finish_kb_release(text,text,text)', format($q$SELECT public.finish_kb_release('zzkb_src', 'zz1', %L)$q$, repeat('a', 64))),
    ('kb_add_condition(text,text)', $q$SELECT public.kb_add_condition('nlem_2022', 'Zzkb new')$q$),
    ('kb_save_recommendation(uuid,jsonb)', format($q$SELECT public.kb_save_recommendation(%L, '{"reviewer_schedule":"none"}')$q$, rec)),
    ('kb_approve_recommendation(uuid,text,text,date,integer)', format($q$SELECT public.kb_approve_recommendation(%L, 'Z', NULL, '2026-01-01', 1)$q$, rec)),
    ('kb_set_recommendation_enabled(uuid,boolean)', format($q$SELECT public.kb_set_recommendation_enabled(%L, false)$q$, rec)),
    ('kb_add_term(uuid,text,text)', format($q$SELECT public.kb_add_term(%L, 'zzkb word', 'en')$q$, cond)),
    ('kb_approve_term(uuid,text,date)', format($q$SELECT public.kb_approve_term(%L, 'Z', '2026-01-01')$q$, v_term)),
    ('kb_set_term_enabled(uuid,boolean)', format($q$SELECT public.kb_set_term_enabled(%L, false)$q$, v_term)),
    ('kb_search_generic_drugs(text)', $q$SELECT * FROM public.kb_search_generic_drugs('zzkb')$q$)
  ) AS v(sig, call) LOOP
    IF has_function_privilege('anon', 'public.' || c.sig, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'public.' || c.sig, 'EXECUTE') THEN
      RAISE EXCEPTION '5: wrong grants on %', c.sig;
    END IF;
    FOREACH u IN ARRAY ARRAY[d, s_staff, tm_view, tm_man, stranger] LOOP
      PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
      code := NULL;
      SET LOCAL ROLE authenticated;
      BEGIN EXECUTE c.call; EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
      RESET ROLE;
      IF code IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '5: % got % from %', u, code, c.sig; END IF;
    END LOOP;
    -- The platform owner passes the same call (the refusals above are not caused by the arguments).
    PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
    code := NULL;
    SET LOCAL ROLE authenticated;
    BEGIN EXECUTE c.call; EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
    RESET ROLE;
    IF code = 'FORBIDDEN' THEN RAISE EXCEPTION '5: the owner is refused by %', c.sig; END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['clinic_kb_suggestions_enabled(uuid)', 'set_erx_kb_settings(jsonb)', 'set_erx_clinic_prefs(boolean)',
                           'kb_term_key(text)'] LOOP
    IF has_function_privilege('anon', 'public.' || t, 'EXECUTE') THEN RAISE EXCEPTION '5: anon can call %', t; END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['kb_log_event(text,text,uuid,integer,jsonb,jsonb)', 'kb_add_source_term(uuid,text)',
                           'kb_assert_can_review()', 'kb_assert_can_import()', 'kb_import_row_error(jsonb)'] LOOP
    IF has_function_privilege('authenticated', 'public.' || t, 'EXECUTE') OR has_function_privilege('anon', 'public.' || t, 'EXECUTE') THEN
      RAISE EXCEPTION '5: internal function % is callable', t;
    END IF;
  END LOOP;

  -- 6. kb_term_key.
  FOR c IN SELECT * FROM (VALUES
    (NULL, ''), ('  ', ''), ('?!', ''), ('Zzkb  Pneumonia', 'zzkb pneumonia'), (E'Zzkb\n(acute), type-2.', 'zzkb acute type 2'),
    ('Zzkb''s / ZZKB’s', 'zzkbs zzkbs'), ('A+B & c', 'a b c'), (E'Me\u0301nie\u0300re', E'm\u00e9ni\u00e8re'),
    -- Devanagari keeps its vowel signs and virama; the danda is punctuation; a joiner does not split the word.
    (E'\u092c\u0941\u0916\u093e\u0930\u0964', E'\u092c\u0941\u0916\u093e\u0930'),
    (E'\u0915\u094d\u200d\u0937 \u092f', E'\u0915\u094d\u0937 \u092f'),
    -- Composed and decomposed nukta letters are the same.
    (E'\u0958', E'\u0915\u093c')
  ) AS v(input, want) LOOP
    IF public.kb_term_key(c.input) IS DISTINCT FROM c.want THEN
      RAISE EXCEPTION '6: % gave %, expected %', c.input, public.kb_term_key(c.input), c.want;
    END IF;
  END LOOP;

  -- 7. The computed columns follow their text on every write.
  UPDATE public.kb_condition_terms SET term = 'Zzkb Changed!', term_key = 'wrong' WHERE id = v_term;
  UPDATE public.kb_recommendations SET medicine = 'Tab. Zzkbcillin 500 mg', generic_key = 'wrong' WHERE id = rec;
  IF (SELECT term_key FROM public.kb_condition_terms WHERE id = v_term) <> 'zzkb changed'
     OR (SELECT generic_key FROM public.kb_recommendations WHERE id = rec) <> public.erx_ingredient_key('Zzkbcillin') THEN
    RAISE EXCEPTION '7: keys not maintained';
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

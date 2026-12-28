-- Allergy matching (20261226115300_erx_allergy_matching_fix.sql): acid/-ate forms of one ingredient match, a stripped
-- salt never leaves a bare chemical word that blocks an unrelated drug, and a combination written without '+' meets
-- the same combination written with it. Table-driven on the helpers, then end to end through check_prescription_safety.
-- Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/18_allergy_matching.sql
BEGIN;

-- The direct allergy comparison exactly as check_prescription_safety makes it for an unlinked allergy and line:
-- each text's key as written and without its salt, and an ingredient in common.
CREATE FUNCTION pg_temp.allergy_hits(_allergy text, _line text) RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (
    SELECT 1
      FROM (SELECT public.erx_ingredient_key(_allergy) AS k) AS a0,
           LATERAL (VALUES (a0.k), (public.erx_allergy_key(a0.k))) AS a(key),
           (SELECT public.erx_ingredient_key(_line) AS k) AS l0,
           LATERAL (VALUES (l0.k), (public.erx_allergy_key(l0.k))) AS l(key)
     WHERE a.key <> '' AND l.key <> '' AND public.erx_keys_share_ingredient(l.key, a.key))
$$;

DO $$
DECLARE
  d uuid := gen_random_uuid();   -- clinic with erx
  p uuid;
  j jsonb; c record; q text;
BEGIN
  -- 1. The helpers stay internal.
  FOREACH q IN ARRAY ARRAY['erx_allergy_key(text)', 'erx_words_within(text,text)', 'erx_keys_share_ingredient(text,text)', 'erx_keys_match(text,text)'] LOOP
    IF has_function_privilege('anon', 'public.' || q, 'EXECUTE') OR has_function_privilege('authenticated', 'public.' || q, 'EXECUTE') THEN
      RAISE EXCEPTION '1: clients can call %', q;
    END IF;
    IF (SELECT provolatile FROM pg_proc WHERE oid = ('public.' || q)::regprocedure) <> 'i' THEN
      RAISE EXCEPTION '1: % is not immutable', q;
    END IF;
  END LOOP;

  -- 2. Keys: a salt is not stripped when only a chemical prefix word or fewer than 4 letters would be left.
  FOR c IN SELECT * FROM (VALUES
    ('benzyl benzoate', 'benzyl benzoate'),
    ('ethyl chloride', 'ethyl chloride'),
    ('benzoyl peroxide', 'benzoyl peroxide'),
    ('dimethyl fumarate', 'dimethyl fumarate'),
    ('isopropyl alcohol', 'isopropyl alcohol'),
    ('glyceryl trinitrate', 'glyceryl trinitrate'),
    ('fentanyl citrate', 'fentanyl'),
    ('methyl hydroxy benzoate', 'methyl hydroxy benzoate'),
    ('abc sodium', 'abc sodium'),
    ('diclofenac sodium', 'diclofenac'),
    ('sodium valproate', 'valproate'),
    ('metformin hydrochloride sr', 'metformin'),
    ('cetirizine dihydrochloride', 'cetirizine'),
    ('amoxicillin trihydrate + clavulanate potassium', 'amoxicillin + clavulanate'),
    ('clavulanic acid', 'clavulanic'),
    ('potassium chloride', 'potassium chloride'),
    ('calcium carbonate + vitamin d3', 'calcium carbonate + vitamin d3')) AS v(k, core) LOOP
    IF public.erx_allergy_key(c.k) IS DISTINCT FROM c.core THEN
      RAISE EXCEPTION '2: key of %: %', c.k, public.erx_allergy_key(c.k);
    END IF;
  END LOOP;

  -- 3. Word comparison: '<stem>ate' is '<stem>ic' for a stem of 5+ letters, and nothing else changes.
  FOR c IN SELECT * FROM (VALUES
    ('clavulanate', 'clavulanic', true),
    ('clavulanic', 'clavulanate', true),
    ('valproate', 'valproic', true),
    ('fusidate', 'fusidic acid', true),
    ('mefenamic', 'mefenamic acid', true),
    ('clavulanate', 'amoxicillin clavulanic acid', true),
    ('folate', 'folic acid', false),
    ('aspart', 'aspartate', false),
    ('cillin', 'amoxicillin', false),
    ('na', 'diclofenac na', false)) AS v(part, whole, hit) LOOP
    IF public.erx_words_within(c.part, c.whole) IS DISTINCT FROM c.hit THEN
      RAISE EXCEPTION '3: % in %', c.part, c.whole;
    END IF;
  END LOOP;
  -- Class members compare whole: the combination written without '+' meets it written with '+', not another one.
  FOR c IN SELECT * FROM (VALUES
    ('amoxicillin clavulanic acid', 'amoxicillin + clavulanate', true),
    ('amoxicillin clavulanic', 'amoxicillin + clavulanate', true),
    ('amoxicillin clavulanic acid', 'cefixime + clavulanate', false),
    ('valproic acid', 'valproate', true)) AS v(a, b, hit) LOOP
    IF public.erx_keys_match(c.a, c.b) IS DISTINCT FROM c.hit OR public.erx_keys_match(c.b, c.a) IS DISTINCT FROM c.hit THEN
      RAISE EXCEPTION '3: match % / %', c.a, c.b;
    END IF;
  END LOOP;

  -- 4. Allergy against line, table-driven.
  FOR c IN SELECT * FROM (VALUES
    ('Diclofenac sodium',            'Diclofenac potassium 50 mg',                    true),
    ('Amoxicillin clavulanic acid',  'Amoxicillin trihydrate + Clavulanate potassium', true),
    ('Clavulanic acid',              'Amoxicillin + Clavulanate potassium',           true),
    ('Valproic acid',                'Sodium valproate 200 mg',                       true),
    ('Metformin',                    'Metformin hydrochloride SR 500',                true),
    ('Cetirizine',                   'Cetirizine dihydrochloride 10 mg',              true),
    ('Benzyl penicillin',            'Benzyl benzoate 25% lotion',                    false),
    ('Benzoyl peroxide',             'Benzoyl metronidazole 200 mg/5 ml',             false),
    ('Dimethyl fumarate',            'Dimethyl sulfoxide',                            false),
    ('Penicillin',                   'Amoxicillin 500',                               false),
    ('Sodium chloride eye drops',    'Diclofenac sodium',                             false),
    ('Zinc',                         'Calcium',                                       false),
    ('Folic acid',                   'Clavulanate potassium',                         false)) AS v(allergy, line, hit) LOOP
    IF pg_temp.allergy_hits(c.allergy, c.line) IS DISTINCT FROM c.hit THEN
      RAISE EXCEPTION '4: % / %: expected %', c.allergy, c.line, c.hit;
    END IF;
  END LOOP;

  -- 5. End to end through check_prescription_safety, no rule switched on.
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
    VALUES (d, 'authenticated', 'authenticated', d::text || '@example.test', '{"full_name":"Dr Erx"}'::jsonb);
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by) VALUES (d, 'erx_smart', true, d);
  INSERT INTO public.patients (doctor_id, name, phone) VALUES (d, 'Allergy Matchone', '9000000918') RETURNING id INTO p;
  UPDATE public.erx_rules SET enabled = false;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  FOR c IN SELECT * FROM (VALUES
    ('Amoxicillin clavulanic acid',  'Amoxicillin trihydrate + Clavulanate potassium', true),
    ('Clavulanic acid',              'Amoxicillin + Clavulanate potassium',           true),
    ('Valproic acid',                'Sodium valproate 200 mg',                       true),
    ('Diclofenac sodium',            'Diclofenac potassium 50 mg',                    true),
    ('Benzyl penicillin',            'Benzyl benzoate 25% lotion',                    false),
    ('Benzoyl peroxide',             'Benzoyl metronidazole 200 mg/5 ml',             false),
    ('Penicillin',                   'Amoxicillin 500',                               false),
    ('Sodium chloride eye drops',    'Diclofenac sodium',                             false),
    ('Zinc',                         'Calcium',                                       false)) AS v(allergy, line, hit) LOOP
    DELETE FROM public.patient_allergies WHERE patient_id = p;
    INSERT INTO public.patient_allergies (patient_id, doctor_id, allergy_type, allergy_name, created_by, updated_by)
      VALUES (p, d, 'drug', c.allergy, d, d);
    SET LOCAL ROLE authenticated;
    j := public.check_prescription_safety(d, p, jsonb_build_array(jsonb_build_object('name', c.line)), 'in_person');
    RESET ROLE;
    IF (j->>'ok')::boolean IS NOT TRUE
       OR (jsonb_path_exists(j, '$.alerts[*] ? (@.code == "ALLERGY_DIRECT")')) IS DISTINCT FROM c.hit THEN
      RAISE EXCEPTION '5: % / %: %', c.allergy, c.line, j;
    END IF;
  END LOOP;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

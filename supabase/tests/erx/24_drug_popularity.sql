-- Common drugs first: drug_base_word, drug_master.generic_popularity, refresh_drug_popularity (also run by
-- finish_drug_source_release) and its place in search_drug_master. Popularity separates different ingredients only: every
-- 'same order' check compares with the function as it was before. Rolled back; prints 'pass'. Made-up names, plus checks
-- on the official list where it is loaded.
--   npx supabase db query --linked -f supabase/tests/erx/24_drug_popularity.sql
BEGIN;
-- The reference: search_drug_master copied from 20261226144600_erx_drug_search_ranking.sql.
CREATE FUNCTION pg_temp.search_before(_doctor_id uuid, _query text, _limit int DEFAULT 10)
RETURNS TABLE(
  id uuid, generic_name text, brand_name text, composition text, strength text, form text,
  schedule_class text, verified boolean
)
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $$
DECLARE
  v_query text := left(COALESCE(_query, ''), 100);
  -- All hold only a-z, 0-9 (and spaces), so they are safe inside LIKE patterns.
  v_key text := public.pharmacy_text_key(v_query);
  v_words text := public.pharmacy_search_text(v_query, '', '', '');
  v_tokens text[] := string_to_array(v_words, ' ');
  v_longest text;
  -- 'pan d 40mg' -> v_lead 'pan d', v_numbers {40}. v_lead is NULL without a number after the first word.
  v_lead text := CASE WHEN v_words ~ ' [0-9]' THEN regexp_replace(v_words, ' [0-9].*$', '') END;
  v_numbers text[] := ARRAY(
    SELECT t FROM unnest(string_to_array(
      regexp_replace(substr(v_words, length(v_lead) + 2), '([0-9])([a-z])', '\1 \2', 'g'), ' ')) AS t
     WHERE t ~ '^[0-9]+$');
BEGIN
  IF NOT public.erx_can_read_drugs(_doctor_id) OR length(v_key) < 2 THEN RETURN; END IF;
  -- The longest word is matched on its own so the trigram index can be used.
  SELECT t INTO v_longest FROM unnest(v_tokens) AS t ORDER BY length(t) DESC LIMIT 1;

  RETURN QUERY
  SELECT h.id, h.generic_name, h.brand_name, h.composition, h.strength, h.form, h.schedule_class, h.verified
    FROM (
      SELECT m.id, m.generic_name, m.brand_name, m.composition, m.strength, m.form, m.schedule_class, m.verified,
             m.product_name, m.search_text,
             -- The generic name is checked too: a combination can be stored without a strength.
             (position('+' IN COALESCE(m.strength, '')) > 0 OR position('+' IN m.generic_name) > 0) AS is_combo,
             -- search_text holds the folded generic, brand and product names, so a row without the key in it cannot
             -- start with the key anywhere: the slow folding functions below are skipped for it.
             replace(m.search_text, ' ', '') LIKE '%' || v_key || '%' AS has_key,
             -- Cheap first look for rule 2, so that the folding functions run on few rows.
             COALESCE(lower(m.brand_name) LIKE v_tokens[1] || '%'
                      AND ' ' || m.search_text LIKE '% ' || v_lead || ' %', false) AS maybe_brand
        FROM public.drug_master m
       WHERE m.is_active
         AND m.search_text LIKE '%' || v_longest || '%'
         AND NOT EXISTS (SELECT 1 FROM unnest(v_tokens) AS t WHERE m.search_text NOT LIKE '%' || t || '%')
      OFFSET 0  -- keeps these computed once per row
    ) h
    CROSS JOIN LATERAL (
      SELECT
        CASE WHEN (h.has_key AND cardinality(v_tokens) > 1) OR h.maybe_brand
             THEN public.pharmacy_search_text(h.brand_name, '', '', '') ELSE '' END AS brand_words,
        CASE WHEN h.has_key
             THEN public.pharmacy_text_key(h.generic_name) LIKE v_key || '%' ELSE false END AS generic_hit,
        CASE WHEN h.has_key AND h.brand_name IS NOT NULL AND h.product_name IS NOT NULL
             THEN public.pharmacy_text_key(h.product_name) LIKE v_key || '%' ELSE false END AS product_hit,
        CASE WHEN h.maybe_brand
             THEN ' ' || public.pharmacy_search_text(h.generic_name, '', '', '') || ' ' NOT LIKE '% ' || v_lead || ' %'
                  AND NOT EXISTS (
                    SELECT 1 FROM unnest(v_numbers) AS t
                     WHERE ' ' || regexp_replace(h.search_text, '([0-9])([a-z])', '\1 \2', 'g') || ' '
                           NOT LIKE '% ' || t || ' %')
             ELSE false END AS numbers_ok,
        -- A combination that has the typed name (without its numbers) as an ingredient. Without a number the last word
        -- may be half-typed ('sodium chlor').
        CASE WHEN h.is_combo AND h.has_key AND cardinality(v_tokens) > 1
             THEN ' ' || public.pharmacy_search_text(h.generic_name, '', '', '') || ' '
                  LIKE '% ' || COALESCE(v_lead || ' ', v_words) || '%'
             ELSE false END AS combo_of_typed
      OFFSET 0  -- same: the folding functions run once per row
    ) k
   ORDER BY
     CASE
       WHEN NOT k.combo_of_typed AND k.brand_words || ' ' LIKE v_words || ' %' THEN 0
       WHEN NOT k.combo_of_typed AND k.brand_words LIKE v_tokens[1] || ' %'
            AND replace(k.brand_words, ' ', '') LIKE v_key || '%' THEN 1
       WHEN k.numbers_ok AND (k.brand_words = v_lead OR k.brand_words ~ ('^' || v_lead || ' [0-9]')) THEN 2
       WHEN k.numbers_ok AND k.brand_words LIKE v_lead || ' %' THEN 3
       ELSE 4
     END,
     k.generic_hit DESC,
     (k.generic_hit AND h.is_combo),
     k.product_hit DESC,
     (NOT k.product_hit AND h.is_combo),
     h.verified DESC,
     char_length(COALESCE(h.brand_name, '')),
     h.generic_name, h.brand_name NULLS FIRST, h.strength NULLS FIRST, h.id
   LIMIT LEAST(GREATEST(COALESCE(_limit, 10), 1), 25);
END;
$$;

-- What the picker shows, in order.
CREATE FUNCTION pg_temp.listed(_d uuid, _q text, _limit int) RETURNS text[] LANGUAGE sql AS $$
  SELECT array_agg(s.generic_name || '/' || COALESCE(s.brand_name, '-') || '/' || COALESCE(s.st, '-') ORDER BY s.ord)
    FROM public.search_drug_master(_d, _q, _limit) WITH ORDINALITY AS s(id, generic_name, brand_name, c, st, f, sc, v, ord);
$$;
-- Fails unless the list is not empty and exactly (ids and order) what the previous function gives.
CREATE FUNCTION pg_temp.assert_same_order(_d uuid, _q text, _limit int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_new uuid[]; v_old uuid[];
BEGIN
  SELECT array_agg(s.id ORDER BY s.ord) INTO v_new
    FROM public.search_drug_master(_d, _q, _limit) WITH ORDINALITY AS s(id, g, b, c, st, f, sc, v, ord);
  SELECT array_agg(s.id ORDER BY s.ord) INTO v_old
    FROM pg_temp.search_before(_d, _q, _limit) WITH ORDINALITY AS s(id, g, b, c, st, f, sc, v, ord);
  IF v_new IS NULL OR v_new IS DISTINCT FROM v_old THEN
    RAISE EXCEPTION 'order of "%" (limit %) changed: %', _q, _limit, pg_temp.listed(_d, _q, _limit);
  END IF;
END;
$$;

DO $$
DECLARE
  d        uuid := gen_random_uuid();   -- clinic with erx
  sa       uuid := gen_random_uuid();   -- platform owner
  stranger uuid := gen_random_uuid();
  rel date;
  u uuid; n int; ok boolean; arr text[]; want text[]; j jsonb; q text; r record;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (d, 'authenticated', 'authenticated', d::text || '@example.test', '{"full_name":"Dr Erx"}'::jsonb);
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[sa, stranger]) AS x;
  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by) VALUES (d, 'erx_smart', true, d);

  -- 1. The base word, and the rows already loaded were counted by the migration.
  FOR r IN SELECT * FROM (VALUES
      ('Cetirizine', 'cetirizine'), ('Cetirizine hydrochloride', 'cetirizine'),
      ('Cetirizine (as cetirizine hydrochloride)', 'cetirizine'), ('  CETIRIZINE(as x)', 'cetirizine'),
      ('Para-aminosalicylic acid', 'para-aminosalicylic'), ('Paracetamol', 'paracetamol'),
      ('Acetaminophen + Caffeine', 'paracetamol'), ('Amoxicillin + Clavulanic acid', 'amoxicillin'),
      ('Zzone+Zztwo', 'zzone'), ('Zzone/Zztwo', 'zzone'), ('Zzone, dried', 'zzone'), ('(+)-Zzone', '(+)-zzone')) AS t(name, word) LOOP
    IF public.drug_base_word(r.name) IS DISTINCT FROM r.word THEN
      RAISE EXCEPTION '1: base word of %: %', r.name, public.drug_base_word(r.name);
    END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', '', true);
  n := public.refresh_drug_popularity();
  IF n <> 0 THEN RAISE EXCEPTION '1: the migration left % rows uncounted', n; END IF;

  -- The rows belong to the newest official release (or a made-up one), so finishing it retires no real row.
  SELECT GREATEST(max(x.release), (SELECT max(m.source_release) FROM public.drug_master m WHERE m.source = 'nrces'))
    INTO rel FROM public.drug_master_releases x WHERE x.source = 'nrces';
  rel := COALESCE(rel, DATE '2099-01-01');
  INSERT INTO public.drug_master_releases (source, release) VALUES ('nrces', rel) ON CONFLICT DO NOTHING;

  -- 'Zzpara-acid' sorts first alphabetically; 'Zzparacet' has three brands against one.
  INSERT INTO public.drug_master (source_code, generic_name, brand_name, product_name, strength, form, source, source_release, verified) VALUES
    ('ZPA-0', 'Zzpara-acid', NULL,                    NULL,      '500 mg', 'tablet', 'nrces', rel, true),
    ('ZPA-1', 'Zzpara-acid', 'Yyacid 1 g tablet',     'Yyacid',  '1 g',    'tablet', 'nrces', rel, true),
    ('ZPC-0', 'Zzparacet',   NULL,                    NULL,      '500 mg', 'tablet', 'nrces', rel, true),
    ('ZPC-1', 'Zzparacet',   'Yyone 500 mg tablet',   'Yyone',   '500 mg', 'tablet', 'nrces', rel, true),
    ('ZPC-2', 'ZZPARACET',   'Yytwos 650 mg tablet',  'Yytwos',  '650 mg', 'tablet', 'nrces', rel, true),
    ('ZPC-3', 'Zzparacet',   'Yythree 650 mg tablet', 'Yythree', '650 mg', 'tablet', 'nrces', rel, true);
  -- Never counted: other sources and a retired brand. Rows of other sources keep 0 but rank with their ingredient.
  INSERT INTO public.drug_master (generic_name, brand_name, strength, form, source, is_active) VALUES
    ('Zzparacet',   NULL,                  '250 mg', 'tablet', 'seed',   true),
    ('Zzpara-acid', 'Yycsva 1 g tablet',   '1 g',    'tablet', 'import', true),
    ('Zzpara-acid', 'Yycsvb 1 g tablet',   '1 g',    'tablet', 'import', true),
    ('Zzpara-acid', 'Yycsvc 1 g tablet',   '1 g',    'tablet', 'import', true),
    ('Zzparacet',   'Yyold 500 mg tablet', '500 mg', 'tablet', 'nrces',  false);
  -- One ingredient under three names: few syrups under the bare name, many tablets under the salt, one odd spelling.
  INSERT INTO public.drug_master (generic_name, brand_name, strength, form, source, verified) VALUES
    ('Zzcet', 'Yysyra syrup', '5 mg/5 mL', 'syrup', 'nrces', true),
    ('Zzcet', 'Yysyrlong syrup', '5 mg/5 mL', 'syrup', 'nrces', true),
    ('Zzcet (as zzcet hydrochloride)', 'Yyas 5 mg tablet', '5 mg', 'tablet', 'nrces', true);
  INSERT INTO public.drug_master (generic_name, brand_name, strength, form, source, verified)
    SELECT 'Zzcet hydrochloride', 'Yyt' || g || ' 10 mg', '10 mg', 'tablet', 'nrces', true FROM generate_series(1, 5) g;
  -- The same shape with more syrups than the picker has places, a combination and an unbranded seed row.
  INSERT INTO public.drug_master (generic_name, brand_name, strength, form, source, verified)
    SELECT 'Zzran', 'Yyrsyrup' || g, '75 mg/5 mL', 'syrup', 'nrces', true FROM generate_series(1, 9) g;
  INSERT INTO public.drug_master (generic_name, brand_name, strength, form, source, verified)
    SELECT 'Zzran hydrochloride', 'Yyrt' || g, '150 mg', 'tablet', 'nrces', true FROM generate_series(1, 5) g;
  INSERT INTO public.drug_master (generic_name, brand_name, strength, form, source, verified) VALUES
    ('Zzran hydrochloride + Zzdom', 'Yyc', '150 mg + 10 mg', 'tablet', 'nrces', true),
    ('Zzran', NULL, '150 mg', 'tablet', 'seed', false);
  -- One brand family: the typed brand has the least common ingredient.
  INSERT INTO public.drug_master (generic_name, brand_name, product_name, strength, form, source, verified) VALUES
    ('Zzrarol',            'Qqzbrand 5 mg tablet',            'Qqzbrand',     '5 mg',         'tablet', 'nrces', true),
    ('Zzcommol',           'Qqzbrandex 5 mg tablet',          'Qqzbrandex',   '5 mg',         'tablet', 'nrces', true),
    ('Zzcommol',           'Neo Qqzbrand 5 mg tablet',        'Neo Qqzbrand', '5 mg',         'tablet', 'nrces', true),
    ('Zzcommol + Zzrarol', 'Qqzbrand-AM 40 mg + 5 mg tablet', 'Qqzbrand-AM',  '40 mg + 5 mg', 'tablet', 'nrces', true);

  -- 2. The counts.
  PERFORM public.refresh_drug_popularity();
  SELECT array_agg(DISTINCT lower(m.generic_name) || '/' || m.source || '/' || m.generic_popularity
                   ORDER BY lower(m.generic_name) || '/' || m.source || '/' || m.generic_popularity) INTO arr
    FROM public.drug_master m WHERE m.generic_name ILIKE 'zzpara%' OR m.generic_name ILIKE 'zzcet%';
  SELECT array_agg(x ORDER BY x) INTO want FROM unnest(ARRAY['zzpara-acid/nrces/1', 'zzpara-acid/import/0',
    'zzparacet/nrces/3', 'zzparacet/seed/0', 'zzcet/nrces/8', 'zzcet hydrochloride/nrces/8',
    'zzcet (as zzcet hydrochloride)/nrces/8']) x;
  IF arr IS DISTINCT FROM want THEN RAISE EXCEPTION '2: counts: %', arr; END IF;

  -- 3. The common ingredient first, with its seed row; inside one ingredient the earlier order.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT array_agg(lower(s.generic_name) || '/' || COALESCE(split_part(s.brand_name, ' ', 1), '-') ORDER BY s.ord) INTO arr
    FROM public.search_drug_master(d, 'zzpara', 25) WITH ORDINALITY AS s(id, generic_name, brand_name, c, st, f, sc, v, ord);
  RESET ROLE;
  want := ARRAY['zzparacet/-', 'zzparacet/Yyone', 'zzparacet/Yytwos', 'zzparacet/Yythree', 'zzparacet/-',
    'zzpara-acid/-', 'zzpara-acid/Yyacid', 'zzpara-acid/Yycsva', 'zzpara-acid/Yycsvb', 'zzpara-acid/Yycsvc'];
  IF arr IS DISTINCT FROM want THEN RAISE EXCEPTION '3: zzpara: %', arr; END IF;

  -- 4. One ingredient under several names: exactly the earlier order, so no spelling is pushed out by another.
  PERFORM pg_temp.assert_same_order(d, 'zzcet', 8);
  SELECT count(DISTINCT s.generic_name) INTO n FROM public.search_drug_master(d, 'zzcet', 8) s;
  IF n <> 3 THEN RAISE EXCEPTION '4: zzcet lists % spellings: %', n, pg_temp.listed(d, 'zzcet', 8); END IF;
  FOREACH n IN ARRAY ARRAY[8, 9, 25] LOOP
    PERFORM pg_temp.assert_same_order(d, 'zzran', n);
  END LOOP;

  -- 5. A brand query and a query with a digit: exactly the earlier order. 'zzpara 500' has both ingredients, the rare
  --    one first, so popularity would show.
  FOREACH q IN ARRAY ARRAY['qqzbrand', 'zzpara 500', 'zzparacet 500', 'zzparacet 650mg', 'yyone 500', 'zzran 150'] LOOP
    PERFORM pg_temp.assert_same_order(d, q, 25);
  END LOOP;
  arr := pg_temp.listed(d, 'qqzbrand', 1);
  IF arr[1] NOT LIKE 'Zzrarol/%' THEN RAISE EXCEPTION '5: qqzbrand: %', arr; END IF;
  arr := pg_temp.listed(d, 'zzpara 500', 1);
  IF arr[1] NOT LIKE 'Zzpara-acid/%' THEN RAISE EXCEPTION '5: zzpara 500: %', arr; END IF;

  -- 6. The official list, where it is loaded (8 is the picker's limit): 'para' means Paracetamol, and a full generic
  --    name, a brand or a strength lists exactly what it listed before.
  IF (SELECT count(*) FROM public.drug_master m WHERE m.source = 'nrces' AND m.is_active) > 50000 THEN
    arr := pg_temp.listed(d, 'para', 8);
    IF COALESCE(arr[1], '') NOT LIKE 'Paracetamol%' THEN RAISE EXCEPTION '6: para: %', arr; END IF;
    FOREACH q IN ARRAY ARRAY['cetirizine', 'ranitidine', 'levothyroxine', 'montelukast', 'domperidone', 'metformin',
        'amoxicillin', 'losartan', 'telma', 'ecosprin', 'montair', 'metformin 500', 'pan 40', 'amox 500'] LOOP
      PERFORM pg_temp.assert_same_order(d, q, 8);
    END LOOP;
  END IF;

  -- 7. A deactivated brand stops counting, on every row of its ingredient.
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.drug_master SET is_active = false WHERE source = 'nrces' AND source_code = 'ZPC-1';
  PERFORM public.refresh_drug_popularity();
  IF EXISTS (SELECT 1 FROM public.drug_master WHERE source = 'nrces' AND lower(generic_name) = 'zzparacet' AND generic_popularity <> 2) THEN
    RAISE EXCEPTION '7: count not refreshed';
  END IF;

  -- 8. Finishing a release (here as the platform owner) refreshes after retiring: ZPC-2 is not in the release.
  UPDATE public.drug_master SET source_release = rel - 1 WHERE source = 'nrces' AND source_code = 'ZPC-2';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.finish_drug_source_release('nrces', rel, NULL);
  RESET ROLE;
  IF (SELECT is_active FROM public.drug_master WHERE source = 'nrces' AND source_code = 'ZPC-2')
     OR EXISTS (SELECT 1 FROM public.drug_master WHERE source = 'nrces' AND lower(generic_name) = 'zzparacet' AND generic_popularity <> 1) THEN
    RAISE EXCEPTION '8: finish did not refresh: %', j;
  END IF;

  -- 9. No client may refresh (no grant, and the function itself refuses); a stranger finds nothing.
  FOREACH q IN ARRAY ARRAY['refresh_drug_popularity()', 'drug_base_word(text)'] LOOP
    IF has_function_privilege('anon', 'public.' || q, 'EXECUTE') OR has_function_privilege('authenticated', 'public.' || q, 'EXECUTE') THEN
      RAISE EXCEPTION '9: a client can call %', q;
    END IF;
  END LOOP;
  FOREACH q IN ARRAY ARRAY['finish_drug_source_release(text,date,text)', 'search_drug_master(uuid,text,int)'] LOOP
    IF has_function_privilege('anon', 'public.' || q, 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.' || q, 'EXECUTE') THEN
      RAISE EXCEPTION '9: grants of % changed', q;
    END IF;
  END LOOP;
  FOREACH u IN ARRAY ARRAY[stranger, d] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    ok := false;
    BEGIN PERFORM public.refresh_drug_popularity(); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'FORBIDDEN'); END;
    IF NOT ok THEN RAISE EXCEPTION '9: % could refresh', u; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.search_drug_master(d, 'zzpara') s;
  RESET ROLE;
  IF n <> 0 THEN RAISE EXCEPTION '9: a stranger read % rows', n; END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

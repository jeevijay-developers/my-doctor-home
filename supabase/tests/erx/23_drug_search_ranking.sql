-- Ranking of search_drug_master: a brand typed with its strength first, a plain generic before its combinations;
-- cap and permission check unchanged. Rolled back; prints 'pass'. Made-up drug names only.
--   npx supabase db query --linked -f supabase/tests/erx/23_drug_search_ranking.sql
BEGIN;
DO $$
DECLARE
  d        uuid := gen_random_uuid();   -- clinic with erx
  d_off    uuid := gen_random_uuid();   -- clinic, erx blocked
  s_rx     uuid := gen_random_uuid();   -- staff of d: prescriptions.view
  s_none   uuid := gen_random_uuid();   -- staff of d: patients only
  stranger uuid := gen_random_uuid();
  u uuid; c uuid; n int; arr text[]; q text; r record;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Erx"}'::jsonb
    FROM unnest(ARRAY[d, d_off]) AS x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[s_rx, s_none, stranger]) AS x;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (s_rx, d, 'Rx', 'r-' || s_rx, '+1161' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"prescriptions.view": true}', d, 'active'),
    (s_none, d, 'No', 'n-' || s_none, '+1162' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"patients.view": true}', d, 'active');
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by) VALUES
    (d, 'erx_smart', true, d), (d_off, 'erx_smart', false, d_off);

  -- Brands. The generic names are chosen so that the old alphabetical order was wrong; source_code labels the rows.
  INSERT INTO public.drug_master (source_code, generic_name, brand_name, product_name, strength, form, source, verified) VALUES
    ('ZQR-AZ',  'Aaqprazole',             'Azortanx 40 mg tablet',          'Azortanx', '40 mg',          'tablet', 'nrces', true),
    ('ZQR-M',   'Abqprazole + Zzqformin', 'Zortan-M 40 mg + 500 mg tablet', 'Zortan-M', '40 mg + 500 mg', 'tablet', 'nrces', true),
    ('ZQR-400', 'Acqprazole',             'Zortan 400 mg tablet',           'Zortan',   '400 mg',         'tablet', 'nrces', true),
    ('ZQR-40',  'Zzqprazole',             'Zortan 40 mg tablet',            'Zortan',   '40 mg',          'tablet', 'nrces', true),
    -- The typed strength comes second, or is the total; the Zortandol rows hold the same words only as fragments.
    ('ZQR-D',   'Adqprazole + Zzqperidone', 'Zortan-D 30 mg + 40 mg capsule', 'Zortan-D', '30 mg + 40 mg', 'capsule', 'nrces', true),
    ('ZQR-DSR', 'Aeqprazole',             'Zortan-D SR 40 mg tablet',       'Zortan-D SR', '40 mg',       'tablet', 'nrces', true),
    ('ZQR-DOL', 'Aaqdolol',               'Zortandol 40 mg tablet',         'Zortandol', '40 mg',         'tablet', 'nrces', true),
    ('ZQR-D70', 'Aaqdolol',               'Zortandol 70 mg tablet',         'Zortandol', '70 mg',         'tablet', 'nrces', true);
  -- One generic, plain and combined; ZQR-NS is a combination without a strength, ZQR-250 is not verified.
  INSERT INTO public.drug_master (source_code, generic_name, brand_name, strength, form, source, verified, product_name) VALUES
    ('ZQR-PL',  'Zorbitol + Zorbide',  'Zorbitol Plus 500 mg + 5 mg tablet', '500 mg + 5 mg', 'tablet', 'nrces', true, 'Zorbitol Plus');
  -- A two-word generic without a brand, and combinations branded with that same name.
  INSERT INTO public.drug_master (source_code, generic_name, brand_name, product_name, strength, form, source, verified) VALUES
    ('ZQR-ZA',  'Zorbic acid',           NULL,                                  NULL,               '9 mg',         'tablet', 'nrces', true),
    ('ZQR-ZG',  'Aaqose + Zorbic acid',  'Zorbic Acid 50 mg + 9 mg tablet',     'Zorbic Acid',      '50 mg + 9 mg', 'tablet', 'nrces', true),
    ('ZQR-ZP',  'Zorbic acid + Zorbide', 'Zorbic Acid Plus 9 mg + 5 mg tablet', 'Zorbic Acid Plus', '9 mg + 5 mg',  'tablet', 'nrces', true);
  INSERT INTO public.drug_master (source_code, generic_name, brand_name, strength, form, source, verified) VALUES
    ('ZQR-AC',  'Abbide + Zorbitol',   NULL,                      '5 mg + 500 mg', 'tablet', 'nrces', true),
    ('ZQR-CO',  'Zorbitol + Zorbide',  NULL,                      '500 mg + 5 mg', 'tablet', 'nrces', true),
    ('ZQR-NS',  'Zorbitol + Zorbium',  NULL,                      NULL,            'tablet', 'nrces', true),
    ('ZQR-BR',  'Zorbitol',            'Aloq Forte 500 mg tablet', '500 mg',       'tablet', 'nrces', true),
    ('ZQR-500', 'Zorbitol',            NULL,                      '500 mg',        'tablet', 'nrces', true),
    ('ZQR-250', 'Zorbitol',            NULL,                      '250 mg',        'tablet', 'nrces', false);

  FOREACH u IN ARRAY ARRAY[d, s_rx] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);

    -- 1. Brand + strength: that brand first, a longer number next, then its other products (single ingredient
    --    before combination), then brands that only contain the words.
    SET LOCAL ROLE authenticated;
    SELECT array_agg(s.brand_name ORDER BY s.ord) INTO arr
      FROM public.search_drug_master(d, 'zortan 40', 25) WITH ORDINALITY AS s(id, generic_name, brand_name, c, st, f, sc, v, ord);
    RESET ROLE;
    IF arr IS DISTINCT FROM ARRAY['Zortan 40 mg tablet', 'Zortan 400 mg tablet', 'Zortan-D SR 40 mg tablet',
        'Zortan-M 40 mg + 500 mg tablet', 'Zortan-D 30 mg + 40 mg capsule', 'Azortanx 40 mg tablet', 'Zortandol 40 mg tablet'] THEN
      RAISE EXCEPTION '1: zortan 40: %', arr;
    END IF;
    -- However the strength is typed, and with punctuation.
    SET LOCAL ROLE authenticated;
    SELECT s.brand_name INTO r FROM public.search_drug_master(d, 'ZORTAN 40mg', 1) s;
    IF r.brand_name IS DISTINCT FROM 'Zortan 40 mg tablet' THEN RAISE EXCEPTION '1: zortan 40mg: %', r; END IF;
    SELECT s.brand_name INTO r FROM public.search_drug_master(d, 'zortan-m 40', 1) s;
    IF r.brand_name IS DISTINCT FROM 'Zortan-M 40 mg + 500 mg tablet' THEN RAISE EXCEPTION '1: zortan-m 40: %', r; END IF;
    SELECT s.brand_name INTO r FROM public.search_drug_master(d, 'zortan 400', 1) s;
    IF r.brand_name IS DISTINCT FROM 'Zortan 400 mg tablet' THEN RAISE EXCEPTION '1: zortan 400: %', r; END IF;
    -- A combination by its second strength, then by its total.
    FOREACH q IN ARRAY ARRAY['zortan d 40', 'Zortan-D 40mg'] LOOP
      SELECT array_agg(s.brand_name ORDER BY s.ord) INTO arr
        FROM public.search_drug_master(d, q, 25) WITH ORDINALITY AS s(id, generic_name, brand_name, c, st, f, sc, v, ord);
      IF arr IS DISTINCT FROM ARRAY['Zortan-D 30 mg + 40 mg capsule', 'Zortan-D SR 40 mg tablet', 'Zortandol 40 mg tablet'] THEN
        RAISE EXCEPTION '1: %: %', q, arr;
      END IF;
    END LOOP;
    SELECT array_agg(s.brand_name ORDER BY s.ord) INTO arr
      FROM public.search_drug_master(d, 'zortan d 70', 25) WITH ORDINALITY AS s(id, generic_name, brand_name, c, st, f, sc, v, ord);
    IF arr IS DISTINCT FROM ARRAY['Zortan-D 30 mg + 40 mg capsule', 'Zortandol 70 mg tablet'] THEN
      RAISE EXCEPTION '1: zortan d 70: %', arr;
    END IF;

    -- 2. Generic + strength: the plain generic, then its brand, then the combinations, even one branded with
    --    the generic's own name.
    SELECT array_agg(s.generic_name || '/' || COALESCE(s.brand_name, '-') ORDER BY s.ord) INTO arr
      FROM public.search_drug_master(d, 'zorbitol 500', 25) WITH ORDINALITY AS s(id, generic_name, brand_name, c, st, f, sc, v, ord);
    IF arr IS DISTINCT FROM ARRAY['Zorbitol/-', 'Zorbitol/Aloq Forte 500 mg tablet', 'Abbide + Zorbitol/-', 'Zorbitol + Zorbide/-',
        'Zorbitol + Zorbide/Zorbitol Plus 500 mg + 5 mg tablet'] THEN
      RAISE EXCEPTION '2: zorbitol 500: %', arr;
    END IF;
    -- A generic of two words, also half-typed or with its strength: a combination branded with that name is no brand hit.
    FOREACH q IN ARRAY ARRAY['zorbic acid', 'zorbic aci', 'zorbic acid 9'] LOOP
      SELECT array_agg(s.generic_name ORDER BY s.ord) INTO arr
        FROM public.search_drug_master(d, q, 25) WITH ORDINALITY AS s(id, generic_name, brand_name, c, st, f, sc, v, ord);
      IF cardinality(arr) IS DISTINCT FROM 3 OR arr[1] IS DISTINCT FROM 'Zorbic acid' THEN
        RAISE EXCEPTION '2: %: %', q, arr;
      END IF;
    END LOOP;
    -- The generic alone: names starting with it first; single ingredient outranks verified; no strength is no loophole.
    SELECT array_agg(s.generic_name || '/' || COALESCE(s.st, '-') ORDER BY s.ord) INTO arr
      FROM public.search_drug_master(d, 'zorbitol', 25) WITH ORDINALITY AS s(id, generic_name, brand_name, c, st, f, sc, v, ord);
    RESET ROLE;
    IF arr IS DISTINCT FROM ARRAY['Zorbitol/500 mg', 'Zorbitol/500 mg', 'Zorbitol/250 mg',
        'Zorbitol + Zorbide/500 mg + 5 mg', 'Zorbitol + Zorbide/500 mg + 5 mg', 'Zorbitol + Zorbium/-', 'Abbide + Zorbitol/5 mg + 500 mg'] THEN
      RAISE EXCEPTION '2: zorbitol: %', arr;
    END IF;
  END LOOP;

  -- 3. Cap, default and lowest limit.
  INSERT INTO public.drug_master (generic_name, brand_name, strength, form, source, verified)
    SELECT 'Zorcapol', 'Zorcap ' || g || ' mg tablet', g || ' mg', 'tablet', 'nrces', true FROM generate_series(1, 30) g;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.search_drug_master(d, 'zorcap mg', 1000) s;
  IF n <> 25 THEN RAISE EXCEPTION '3: cap gave %', n; END IF;
  SELECT count(*) INTO n FROM public.search_drug_master(d, 'zorcap mg') s;
  IF n <> 10 THEN RAISE EXCEPTION '3: default gave %', n; END IF;
  SELECT count(*) INTO n FROM public.search_drug_master(d, 'zorcap mg', 0) s;
  IF n <> 1 THEN RAISE EXCEPTION '3: limit 0 gave %', n; END IF;
  RESET ROLE;

  -- 4. Strangers, staff without the permission and a clinic without erx get nothing; anon cannot call it.
  FOREACH u IN ARRAY ARRAY[stranger, s_none, d_off] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    FOREACH c IN ARRAY ARRAY[d, d_off, u, NULL]::uuid[] LOOP
      SELECT count(*) INTO n FROM public.search_drug_master(c, 'zortan 40') s;
      IF n <> 0 THEN RAISE EXCEPTION '4: % read % rows of %', u, n, c; END IF;
    END LOOP;
    RESET ROLE;
  END LOOP;
  IF has_function_privilege('anon', 'public.search_drug_master(uuid,text,int)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.search_drug_master(uuid,text,int)', 'EXECUTE') THEN
    RAISE EXCEPTION '4: grants changed';
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

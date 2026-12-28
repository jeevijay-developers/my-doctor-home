-- Official drug list import: import_drug_source_batch / finish_drug_source_release, the release log, the search
-- additions (product name, combination totals), unknown schedules in check_prescription_safety, and the CSV import
-- leaving official rows alone. Rolled back; prints 'pass'. Synthetic names only (Zzq...).
--   npx supabase db query --linked -f supabase/tests/erx/22_drug_source_import.sql
BEGIN;
DO $$
DECLARE
  sa       uuid := gen_random_uuid();   -- platform owner
  tm_yes   uuid := gen_random_uuid();   -- team: flags.manage
  tm_no    uuid := gen_random_uuid();   -- team: flags.view only
  d        uuid := gen_random_uuid();   -- clinic owner with erx
  stranger uuid := gen_random_uuid();
  r1 date := DATE '2099-01-01';
  r2 date := DATE '2099-02-01';
  r3 date := DATE '2099-03-01';
  r4 date := DATE '2099-04-01';
  r5 date := DATE '2099-05-01';
  r6 date := DATE '2099-06-01';
  r7 date := DATE '2099-07-01';
  m_two2 uuid; m_a uuid; m_b uuid; m_c uuid; m_dd uuid; i_two uuid;
  sha text := repeat('ab', 32);
  m_seed uuid; m_imp uuid; m_gen uuid; m_prod uuid; m_ver uuid;
  m_one uuid; m_two uuid; m_six uuid; m_eight uuid; m_nine uuid; m_e uuid;
  seed_before record; imp_before record; one_before record;
  good jsonb := '[{"source_code": "ZQX", "generic_name": "Zzqsrcx", "form": "tablet"}]';
  lines jsonb;
  p jsonb; j jsonb; u uuid; ok boolean; n int; r record; arr text[]; src text; q text;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[sa, tm_yes, tm_no, stranger]) AS x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (d, 'authenticated', 'authenticated', d::text || '@example.test', '{"full_name":"Dr Erx"}'::jsonb);
  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  INSERT INTO public.superadmin_team_members (id, name, phone, status, permissions, created_by) VALUES
    (tm_yes, 'Yes', '+1595' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.manage": true}', sa),
    (tm_no,  'No',  '+1596' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.view": true}', sa);
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by) VALUES (d, 'erx_smart', true, d);

  -- Real official rows and releases are set aside for this (rolled back) run, so the counts below only see this
  -- test's rows whatever has been loaded for real.
  DELETE FROM public.drug_master_releases WHERE source = 'nrces';
  UPDATE public.drug_master SET source_code = NULL WHERE source = 'nrces' AND source_code IS NOT NULL;

  -- Rows of other sources that must never be touched.
  INSERT INTO public.drug_master (generic_name, strength, form, source)
    VALUES ('Zzqseedol', '10 mg', 'tablet', 'seed') RETURNING id INTO m_seed;
  INSERT INTO public.drug_master (generic_name, strength, form, source, source_code)
    VALUES ('Zzqimpol', '1 mg', 'tablet', 'import', 'ZQ1') RETURNING id INTO m_imp;
  SELECT * INTO seed_before FROM public.drug_master WHERE id = m_seed;
  SELECT * INTO imp_before FROM public.drug_master WHERE id = m_imp;

  -- 0. Helpers, columns, grants.
  IF public.drug_strength_mg_total('500 mg + 125 mg') IS DISTINCT FROM '625mg'
     OR public.drug_strength_mg_total('1 mg+0.5 MG') IS DISTINCT FROM '1.5mg'
     OR public.drug_strength_mg_total('250 mg + 250 mg + 100 mg') IS DISTINCT FROM '600mg'
     OR public.drug_strength_mg_total('500 mg') IS NOT NULL
     OR public.drug_strength_mg_total('500 mg + 5 ml') IS NOT NULL
     OR public.drug_strength_mg_total('1 mg + 1 mg + 1 mg + 1 mg') IS NOT NULL
     OR public.drug_strength_mg_total(NULL) IS NOT NULL THEN
    RAISE EXCEPTION '0: mg total wrong';
  END IF;
  IF has_function_privilege('anon', 'public.import_drug_source_batch(text,date,jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.finish_drug_source_release(text,date,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.drug_source_row_error(jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.drug_source_import_allowed()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.drug_strength_mg_total(text)', 'EXECUTE')
     OR has_table_privilege('anon', 'public.drug_master_releases', 'SELECT')
     OR has_table_privilege('authenticated', 'public.drug_master_releases', 'INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION '0: grants too wide';
  END IF;
  ok := false;
  BEGIN INSERT INTO public.drug_master (generic_name, form, source, source_code) VALUES ('Zzqdupcode', 'tablet', 'import', 'ZQ1');
  EXCEPTION WHEN unique_violation THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '0: duplicate (source, source_code) accepted'; END IF;
  ok := false;
  BEGIN INSERT INTO public.drug_master (generic_name, form, source) VALUES ('Zzqbadsrc', 'tablet', 'web');
  EXCEPTION WHEN check_violation THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '0: unknown source accepted'; END IF;
  INSERT INTO public.drug_master (generic_name, form, source) VALUES ('Zzqnrcesok', 'tablet', 'nrces');  -- new value allowed
  IF NOT (SELECT schedule_known FROM public.drug_master WHERE id = m_seed) THEN RAISE EXCEPTION '0: schedule_known default'; END IF;

  -- 1. Refused callers (stranger, clinic owner, team without flags.manage, anon); nothing written.
  FOREACH u IN ARRAY ARRAY[stranger, d, tm_no] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    ok := false;
    SET LOCAL ROLE authenticated;
    BEGIN j := public.import_drug_source_batch('nrces', r1, good); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'FORBIDDEN'); END;
    RESET ROLE;
    IF NOT ok THEN RAISE EXCEPTION '1: % could import', u; END IF;
    ok := false;
    SET LOCAL ROLE authenticated;
    BEGIN j := public.finish_drug_source_release('nrces', r1, NULL); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'FORBIDDEN'); END;
    RESET ROLE;
    IF NOT ok THEN RAISE EXCEPTION '1: % could finish', u; END IF;
  END LOOP;
  -- An anon JWT is refused too (the test runs as the owner, past the missing grant, so this tests the check itself).
  PERFORM set_config('request.jwt.claims', '{"role": "anon"}', true);
  ok := false;
  BEGIN j := public.import_drug_source_batch('nrces', r1, good); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'FORBIDDEN'); END;
  IF NOT ok THEN RAISE EXCEPTION '1: anon could import'; END IF;
  IF EXISTS (SELECT 1 FROM public.drug_master WHERE generic_name = 'Zzqsrcx')
     OR EXISTS (SELECT 1 FROM public.drug_master_releases WHERE source = 'nrces') THEN
    RAISE EXCEPTION '1: rows written';
  END IF;

  -- 2. No JWT (CLI / service role): payload rules, then a mixed batch.
  PERFORM set_config('request.jwt.claims', '', true);
  FOREACH src IN ARRAY ARRAY['seed', 'import', 'clinic', 'web', NULL] LOOP
    ok := false;
    BEGIN j := public.import_drug_source_batch(src, r1, good); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'SOURCE_INVALID'); END;
    IF NOT ok THEN RAISE EXCEPTION '2: source % accepted', src; END IF;
  END LOOP;
  SELECT jsonb_agg(jsonb_build_object('source_code', 'ZQB' || g, 'generic_name', 'Zzqbulk', 'strength', g || ' mg', 'form', 'tablet')) INTO p
    FROM generate_series(1, 2001) g;
  ok := false;
  BEGIN j := public.import_drug_source_batch('nrces', r1, p); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'PAYLOAD_INVALID'); END;
  IF NOT ok THEN RAISE EXCEPTION '2: 2001 rows accepted'; END IF;
  FOREACH p IN ARRAY ARRAY['{}'::jsonb, '"x"'::jsonb, 'null'::jsonb, NULL] LOOP
    ok := false;
    BEGIN j := public.import_drug_source_batch('nrces', r1, p); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'PAYLOAD_INVALID'); END;
    IF NOT ok THEN RAISE EXCEPTION '2: accepted %', p; END IF;
  END LOOP;
  ok := false;
  BEGIN j := public.import_drug_source_batch('nrces', NULL, good); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'PAYLOAD_INVALID'); END;
  IF NOT ok THEN RAISE EXCEPTION '2: NULL release accepted'; END IF;
  IF EXISTS (SELECT 1 FROM public.drug_master WHERE generic_name = 'Zzqbulk') THEN RAISE EXCEPTION '2: refused batch wrote rows'; END IF;

  j := public.import_drug_source_batch('nrces', r1, jsonb_build_array(
    '{"source_code": " ZQ1 ", "generic_name": "Zzqsrcamol", "brand_name": "Neo Zzqaug", "product_name": "Zzqaugmen",
      "composition": "Zzqsrcamol 500 mg + Zzqclav 125 mg", "strength": "500 mg + 125 mg", "form": "tablet",
      "route": "oral", "manufacturer": "Zzq Labs", "is_nlem": true, "is_jan_aushadhi": true, "therapeutic_class": "testclass",
      "schedule_class": "x", "verified": false, "source": "seed"}'::jsonb,
    '{"source_code": "ZQ2", "generic_name": "Zzqsrcbeta", "strength": "5 mg", "form": "tablet"}'::jsonb,
    '{"source_code": "ZQ3", "generic_name": "zzqSEEDOL", "strength": "10 MG", "form": "tablet"}'::jsonb,
    '{"source_code": "ZQ4", "generic_name": "Zzqbad", "form": "pill"}'::jsonb,
    jsonb_build_object('source_code', 'ZQ5', 'generic_name', repeat('g', 161), 'form', 'tablet'),
    '{"generic_name": "Zzqbad", "form": "tablet"}'::jsonb,
    jsonb_build_object('source_code', 'ZQ7', 'generic_name', 'Zzqbad', 'form', 'tablet', 'product_name', repeat('p', 161)),
    '{"source_code": "ZQJ", "generic_name": "Zzqbad", "form": "tablet", "is_jan_aushadhi": "yes"}'::jsonb,
    jsonb_build_object('source_code', 'ZQR', 'generic_name', 'Zzqbad', 'form', 'tablet', 'route', repeat('r', 41)),
    '"text"'::jsonb,
    '{"source_code": "ZQ6", "generic_name": "Zzqsrcdelta", "strength": "1 mg", "form": "tablet"}'::jsonb,
    '{"source_code": "ZQ8", "generic_name": "Zzqsrceps", "strength": "1 mg", "form": "tablet"}'::jsonb,
    '{"source_code": "ZQ9", "generic_name": "Zzqsrczeta", "strength": "1 mg", "form": "tablet"}'::jsonb,
    '{"source_code": "ZQE", "generic_name": "Zzqsrcsched", "strength": "1 mg", "form": "tablet", "schedule_class": "Schedule Z"}'::jsonb));
  IF j IS DISTINCT FROM '{"inserted": 6, "updated": 0, "skipped": 1,
      "skipped_rows": [{"index": 2, "source_code": "ZQ3", "reason": "IDENTITY_TAKEN"}],
      "rejected": [
      {"index": 3, "source_code": "ZQ4", "reason": "FORM"},
      {"index": 4, "source_code": "ZQ5", "reason": "GENERIC_NAME"},
      {"index": 5, "source_code": null, "reason": "SOURCE_CODE"},
      {"index": 6, "source_code": "ZQ7", "reason": "PRODUCT_NAME"},
      {"index": 7, "source_code": "ZQJ", "reason": "IS_JAN_AUSHADHI"},
      {"index": 8, "source_code": "ZQR", "reason": "FIELD_INVALID"},
      {"index": 9, "source_code": null, "reason": "ROW_INVALID"}]}'::jsonb THEN
    RAISE EXCEPTION '2: mixed batch: %', j;
  END IF;
  SELECT * INTO r FROM public.drug_master WHERE source = 'nrces' AND source_code = 'ZQ1';
  m_one := r.id;
  -- Verified by source; the schedule the file states is ignored: 'none' AND unknown, never 'none' as a statement.
  IF r.generic_name <> 'Zzqsrcamol' OR NOT r.verified OR r.schedule_class <> 'none' OR r.schedule_known OR NOT r.is_active
     OR r.source_release IS DISTINCT FROM r1 OR NOT r.is_jan_aushadhi OR NOT r.is_nlem
     OR r.product_name IS DISTINCT FROM 'Zzqaugmen' OR r.manufacturer IS DISTINCT FROM 'Zzq Labs' THEN
    RAISE EXCEPTION '2: stored row: %', row_to_json(r);
  END IF;
  IF r.search_text NOT LIKE '%625mg%' OR r.search_text NOT LIKE '%zzqaugmen%' THEN RAISE EXCEPTION '2: search text: %', r.search_text; END IF;
  SELECT * INTO r FROM public.drug_master WHERE source = 'nrces' AND source_code = 'ZQ2';
  m_two := r.id;
  IF r.search_text IS DISTINCT FROM 'zzqsrcbeta 5mg' OR r.is_jan_aushadhi OR r.is_nlem OR r.schedule_known THEN
    RAISE EXCEPTION '2: plain row: %', row_to_json(r);
  END IF;
  SELECT id INTO m_six FROM public.drug_master WHERE source = 'nrces' AND source_code = 'ZQ6';
  SELECT id INTO m_eight FROM public.drug_master WHERE source = 'nrces' AND source_code = 'ZQ8';
  SELECT id INTO m_nine FROM public.drug_master WHERE source = 'nrces' AND source_code = 'ZQ9';
  SELECT * INTO r FROM public.drug_master WHERE source = 'nrces' AND source_code = 'ZQE';
  m_e := r.id;
  IF m_six IS NULL OR m_eight IS NULL OR m_nine IS NULL OR r.schedule_class <> 'none' OR r.schedule_known THEN
    RAISE EXCEPTION '2: other rows: %', row_to_json(r);
  END IF;
  IF EXISTS (SELECT 1 FROM public.drug_master WHERE source = 'nrces' AND source_code IN ('ZQ3','ZQ4','ZQ5','ZQ7','ZQJ','ZQR'))
     OR EXISTS (SELECT 1 FROM public.drug_master WHERE generic_name = 'Zzqbad') THEN
    RAISE EXCEPTION '2: skipped or rejected rows stored';
  END IF;
  -- The seed row with the same drug and the import row with the same code are untouched.
  SELECT * INTO r FROM public.drug_master WHERE id = m_seed;
  IF row_to_json(r)::text IS DISTINCT FROM row_to_json(seed_before)::text THEN RAISE EXCEPTION '2: seed row changed: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.drug_master WHERE id = m_imp;
  IF row_to_json(r)::text IS DISTINCT FROM row_to_json(imp_before)::text THEN RAISE EXCEPTION '2: import row changed: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.drug_master_releases WHERE source = 'nrces' AND release = r1;
  IF r.inserted <> 6 OR r.updated <> 0 OR r.skipped <> 1 OR r.rejected <> 7 OR r.finished_at IS NOT NULL THEN
    RAISE EXCEPTION '2: release log: %', row_to_json(r);
  END IF;

  -- 3. The same codes again (team member, then platform owner) update in place, never duplicate, and re-activate. A
  --    schedule a reviewer recorded is never changed by a release.
  UPDATE public.drug_master SET is_active = false, verified = false, schedule_class = 'h', schedule_known = true WHERE id = m_two;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', tm_yes, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.import_drug_source_batch('nrces', r1, '[
    {"source_code": "ZQ1", "generic_name": "ZZQSRCAMOL", "brand_name": "neo zzqaug", "product_name": "Zzqaugmen",
     "strength": "500 MG + 125 MG", "form": "tablet", "manufacturer": "Zzq Pharma", "is_jan_aushadhi": true},
    {"source_code": "ZQ2", "generic_name": "Zzqsrcbeta", "strength": "5 mg", "form": "tablet"}]');
  SELECT count(*) INTO n FROM public.drug_master_releases;   -- flags.manage may read the log
  RESET ROLE;
  IF j IS DISTINCT FROM '{"inserted": 0, "updated": 2, "skipped": 0, "skipped_rows": [], "rejected": []}'::jsonb THEN
    RAISE EXCEPTION '3: second batch: %', j;
  END IF;
  IF n < 1 THEN RAISE EXCEPTION '3: flags.manage cannot read the release log'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.import_drug_source_batch('nrces', r1, '[{"source_code": "ZQ1", "generic_name": "ZZQSRCAMOL", "brand_name": "neo zzqaug",
    "product_name": "Zzqaugmen", "strength": "500 MG + 125 MG", "form": "tablet", "manufacturer": "Zzq Pharma", "is_jan_aushadhi": true}]');
  SELECT count(*) INTO n FROM public.drug_master_releases;
  RESET ROLE;
  IF j IS DISTINCT FROM '{"inserted": 0, "updated": 1, "skipped": 0, "skipped_rows": [], "rejected": []}'::jsonb THEN RAISE EXCEPTION '3: owner batch: %', j; END IF;
  IF n < 1 THEN RAISE EXCEPTION '3: owner cannot read the release log'; END IF;
  IF (SELECT count(*) FROM public.drug_master WHERE source = 'nrces' AND generic_name ILIKE 'zzqsrc%') <> 6 THEN RAISE EXCEPTION '3: duplicates'; END IF;
  SELECT * INTO r FROM public.drug_master WHERE id = m_one;
  IF r.manufacturer IS DISTINCT FROM 'Zzq Pharma' OR r.composition IS NOT NULL OR r.generic_name <> 'ZZQSRCAMOL' THEN
    RAISE EXCEPTION '3: updated row: %', row_to_json(r);
  END IF;
  SELECT * INTO r FROM public.drug_master WHERE id = m_two;
  IF NOT r.is_active OR NOT r.verified OR r.schedule_class <> 'h' OR NOT r.schedule_known THEN RAISE EXCEPTION '3: ZQ2: %', row_to_json(r); END IF;
  IF (SELECT updated FROM public.drug_master_releases WHERE source = 'nrces' AND release = r1) <> 3 THEN RAISE EXCEPTION '3: log counts'; END IF;
  -- flags.view only, and a clinic owner, cannot read the log.
  FOREACH u IN ARRAY ARRAY[tm_no, d] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO n FROM public.drug_master_releases;
    RESET ROLE;
    IF n <> 0 THEN RAISE EXCEPTION '3: % read the release log', u; END IF;
  END LOOP;

  -- 4. Search: product name and combination total, and the ranking (generic prefix, product-name prefix, verified).
  INSERT INTO public.drug_master (generic_name, strength, form) VALUES ('Zzqaugmentin', '1 mg', 'tablet') RETURNING id INTO m_gen;
  INSERT INTO public.drug_master (generic_name, brand_name, product_name, strength, form)
    VALUES ('Abzzqkid', 'Zzqaug Kid', 'Zzqaug', '1 mg', 'syrup') RETURNING id INTO m_prod;
  INSERT INTO public.drug_master (generic_name, brand_name, strength, form, verified)
    VALUES ('Aazzqother', 'Old Zzqaug', '2 mg', 'tablet', true) RETURNING id INTO m_ver;
  IF EXISTS (SELECT 1 FROM public.drug_master
              WHERE public.drug_strength_mg_total(strength) IS NOT NULL
                -- search_text is normalised like a typed query (a dot becomes a space: '512.8mg' is stored as '512 8mg').
                AND search_text NOT LIKE '%' || replace(public.drug_strength_mg_total(strength), '.', ' ') || '%') THEN
    RAISE EXCEPTION '4: an existing combination has no total';
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT array_agg(s.id::text) INTO arr FROM public.search_drug_master(d, 'zzqsrcamol 625', 25) s;   -- a unique word: the real drug list also has many '625' products
  IF NOT (m_one::text = ANY (COALESCE(arr, '{}'))) THEN RAISE EXCEPTION '4: 625 did not find the combination: %', arr; END IF;
  SELECT array_agg(s.id::text) INTO arr FROM public.search_drug_master(d, 'zzqsrcamol 625 mg') s;
  IF arr IS DISTINCT FROM ARRAY[m_one::text] THEN RAISE EXCEPTION '4: words + total: %', arr; END IF;
  SELECT array_agg(s.id::text) INTO arr FROM public.search_drug_master(d, 'zzqaugmen') s;
  IF arr IS DISTINCT FROM ARRAY[m_gen::text, m_one::text] THEN RAISE EXCEPTION '4: product name search: %', arr; END IF;
  -- m_prod is unverified but its product name starts with the query, so it comes before the verified m_ver.
  SELECT array_agg(s.id::text ORDER BY ord) INTO arr FROM public.search_drug_master(d, 'zzqaug') WITH ORDINALITY AS s(id, g, b, c, st, f, sc, v, ord);
  IF arr IS DISTINCT FROM ARRAY[m_gen::text, m_one::text, m_prod::text, m_ver::text] THEN RAISE EXCEPTION '4: ranking: %', arr; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.search_drug_master(d, 'zzqaug') s;
  RESET ROLE;
  IF n <> 0 THEN RAISE EXCEPTION '4: stranger searched'; END IF;

  -- 5. Release 2: ZQ1 only re-formatted (free identity: updated in place, same id); ZQ2 changes strength 5 mg -> 10 mg
  --    (a different product: the old row and the clinic stock item linked to it are kept as they are, the old row is
  --    retired and loses the code, a new row takes ZQ2); ZQ6 now names a drug the seed row holds (kept as it is, but
  --    listed and re-activated: IDENTITY_TAKEN); ZQ8 fails validation (still listed); ZQ9 and ZQE are left out (retired
  --    at finish).
  UPDATE public.drug_master SET is_active = false WHERE id = m_six;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, master_drug_id)
    VALUES (d, 'Zzqsrcbeta 5', 'Zzqsrcbeta', '5 mg', 'tablet', m_two) RETURNING id INTO i_two;
  PERFORM set_config('request.jwt.claims', '', true);
  j := public.import_drug_source_batch('nrces', r2, '[
    {"source_code": "ZQ1", "generic_name": "Zzqsrcamol", "brand_name": "Neo  Zzqaug", "product_name": "Zzqaugmen",
     "strength": "500mg+125mg", "form": "tablet"},
    {"source_code": "ZQ2", "generic_name": "Zzqsrcbeta", "strength": "10 mg", "form": "tablet"},
    {"source_code": "ZQ6", "generic_name": "Zzqseedol", "strength": "10 mg", "form": "tablet"},
    {"source_code": "ZQ8", "generic_name": "Zzqsrceps", "strength": "1 mg", "form": "pill"}]');
  IF j IS DISTINCT FROM '{"inserted": 1, "updated": 1, "skipped": 1,
      "skipped_rows": [{"index": 2, "source_code": "ZQ6", "reason": "IDENTITY_TAKEN"}],
      "rejected": [{"index": 3, "source_code": "ZQ8", "reason": "FORM"}]}'::jsonb
      || jsonb_build_object('identity_changed', jsonb_build_array(
           jsonb_build_object('index', 1, 'source_code', 'ZQ2', 'old_id', m_two))) THEN
    RAISE EXCEPTION '5: release 2: %', j;
  END IF;
  SELECT * INTO r FROM public.drug_master WHERE id = m_one;
  IF r.strength IS DISTINCT FROM '500mg+125mg' OR r.brand_name IS DISTINCT FROM 'Neo Zzqaug' OR r.source_code IS DISTINCT FROM 'ZQ1'
     OR NOT r.is_active OR r.source_release IS DISTINCT FROM r2 OR r.search_text NOT LIKE '%625mg%' THEN
    RAISE EXCEPTION '5: re-formatted row: %', row_to_json(r);
  END IF;
  SELECT * INTO r FROM public.drug_master WHERE source = 'nrces' AND source_code = 'ZQ2';
  m_two2 := r.id;
  IF r.id = m_two OR r.strength IS DISTINCT FROM '10 mg' OR NOT r.is_active OR r.source_release IS DISTINCT FROM r2
     OR NOT r.verified OR r.schedule_known THEN
    RAISE EXCEPTION '5: corrected row: %', row_to_json(r);
  END IF;
  -- The old 5 mg row still means 5 mg (retired, no code, reviewer's schedule kept); the stock item still points at it.
  SELECT * INTO r FROM public.drug_master WHERE id = m_two;
  IF r.strength IS DISTINCT FROM '5 mg' OR r.is_active OR r.source_code IS NOT NULL OR r.schedule_class <> 'h'
     OR NOT r.schedule_known THEN
    RAISE EXCEPTION '5: old row of a changed code: %', row_to_json(r);
  END IF;
  IF (SELECT master_drug_id FROM public.pharmacy_items WHERE id = i_two) IS DISTINCT FROM m_two THEN
    RAISE EXCEPTION '5: stock link moved';
  END IF;
  SELECT * INTO r FROM public.drug_master WHERE id = m_six;
  IF r.generic_name <> 'Zzqsrcdelta' OR r.strength IS DISTINCT FROM '1 mg' OR r.source_code IS DISTINCT FROM 'ZQ6'
     OR NOT r.is_active OR r.source_release IS DISTINCT FROM r2 THEN
    RAISE EXCEPTION '5: identity-taken row: %', row_to_json(r);
  END IF;
  SELECT * INTO r FROM public.drug_master WHERE id = m_eight;
  IF r.form <> 'tablet' OR r.source_release IS DISTINCT FROM r2 THEN RAISE EXCEPTION '5: rejected row: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.drug_master WHERE id = m_seed;
  IF row_to_json(r)::text IS DISTINCT FROM row_to_json(seed_before)::text THEN RAISE EXCEPTION '5: seed row changed: %', row_to_json(r); END IF;

  -- finish: bad arguments first.
  FOREACH q IN ARRAY ARRAY[
      $q$SELECT public.finish_drug_source_release('seed', DATE '2099-02-01', NULL)$q$,
      $q$SELECT public.finish_drug_source_release('nrces', NULL, NULL)$q$,
      $q$SELECT public.finish_drug_source_release('nrces', DATE '2099-02-01', 'xyz')$q$,
      $q$SELECT public.finish_drug_source_release('nrces', DATE '2099-02-15', NULL)$q$] LOOP
    ok := false;
    BEGIN EXECUTE q; EXCEPTION WHEN check_violation THEN ok := SQLERRM IN ('SOURCE_INVALID', 'PAYLOAD_INVALID', 'RELEASE_UNKNOWN'); END;
    IF NOT ok THEN RAISE EXCEPTION '5: accepted: %', q; END IF;
  END LOOP;

  -- Another source's coded row with an old release date must survive finish.
  UPDATE public.drug_master SET source_release = DATE '2000-01-01' WHERE id = m_imp;
  j := public.finish_drug_source_release('nrces', r2, sha);
  IF j->>'deactivated' IS DISTINCT FROM '2' THEN RAISE EXCEPTION '5: finish: %', j; END IF;
  IF EXISTS (SELECT 1 FROM public.drug_master WHERE id IN (m_one, m_two2, m_six, m_eight, m_seed, m_imp, m_gen) AND NOT is_active) THEN
    RAISE EXCEPTION '5: a listed row or another source''s row was retired';
  END IF;
  IF (SELECT count(*) FROM public.drug_master WHERE id IN (m_nine, m_e) AND NOT is_active) <> 2 THEN
    RAISE EXCEPTION '5: dropped rows not retired, or deleted';
  END IF;
  SELECT * INTO r FROM public.drug_master_releases WHERE source = 'nrces' AND release = r2;
  IF r.finished_at IS NULL OR r.file_sha256 IS DISTINCT FROM sha OR r.deactivated <> 2 OR r.updated <> 1 OR r.inserted <> 1
     OR r.skipped <> 1 OR r.rejected <> 1 OR (j->>'rejected')::int <> 1 THEN
    RAISE EXCEPTION '5: release log: %', row_to_json(r);
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.search_drug_master(d, 'zzqsrczeta') s;
  RESET ROLE;
  IF n <> 0 THEN RAISE EXCEPTION '5: a retired drug is still offered'; END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  -- An older release can no longer be loaded or finished.
  ok := false;
  BEGIN j := public.import_drug_source_batch('nrces', r1, good); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'RELEASE_OLD'); END;
  IF NOT ok THEN RAISE EXCEPTION '5: old release loaded'; END IF;
  ok := false;
  BEGIN j := public.finish_drug_source_release('nrces', r1, NULL); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'RELEASE_OLD'); END;
  IF NOT ok THEN RAISE EXCEPTION '5: old release finished'; END IF;

  -- 6. Release 3: ZQ6 back to its own drug (updated), ZQ8's drug renumbered as ZQY (the same row takes the code), the
  --    retired ZQ9 drug listed again as ZQZ (comes back, same id, instead of being skipped forever), and ZQN repeats
  --    ZQ1's drug within the release (skipped, nothing new).
  j := public.import_drug_source_batch('nrces', r3, '[
    {"source_code": "ZQ1", "generic_name": "Zzqsrcamol", "brand_name": "Neo Zzqaug", "product_name": "Zzqaugmen", "strength": "500mg+125mg", "form": "tablet"},
    {"source_code": "ZQ2", "generic_name": "Zzqsrcbeta", "strength": "10 mg", "form": "tablet"},
    {"source_code": "ZQ6", "generic_name": "Zzqsrcdelta", "strength": "1 mg", "form": "tablet"},
    {"source_code": "ZQY", "generic_name": "Zzqsrceps", "strength": "1 mg", "form": "tablet"},
    {"source_code": "ZQZ", "generic_name": "Zzqsrczeta", "strength": "1 mg", "form": "tablet"},
    {"source_code": "ZQN", "generic_name": "zzqsrcamol", "brand_name": "neo zzqaug", "strength": "500MG+125MG", "form": "tablet"}]');
  IF j IS DISTINCT FROM '{"inserted": 0, "updated": 5, "skipped": 1,
      "skipped_rows": [{"index": 5, "source_code": "ZQN", "reason": "IDENTITY_TAKEN"}], "rejected": []}'::jsonb THEN
    RAISE EXCEPTION '6: release 3: %', j;
  END IF;
  j := public.finish_drug_source_release('nrces', r3, NULL);
  IF j->>'deactivated' IS DISTINCT FROM '0' THEN RAISE EXCEPTION '6: finish 3: %', j; END IF;
  IF (SELECT source_code FROM public.drug_master WHERE id = m_eight) IS DISTINCT FROM 'ZQY'
     OR NOT (SELECT is_active FROM public.drug_master WHERE id = m_eight)
     OR (SELECT source_code FROM public.drug_master WHERE id = m_nine) IS DISTINCT FROM 'ZQZ'
     OR NOT (SELECT is_active FROM public.drug_master WHERE id = m_nine)
     OR (SELECT source_code FROM public.drug_master WHERE id = m_six) IS DISTINCT FROM 'ZQ6'
     OR NOT (SELECT is_active FROM public.drug_master WHERE id = m_six) THEN
    RAISE EXCEPTION '6: renumbered rows';
  END IF;
  IF EXISTS (SELECT 1 FROM public.drug_master WHERE source = 'nrces' AND source_code IN ('ZQ8', 'ZQ9', 'ZQN'))
     OR (SELECT count(*) FROM public.drug_master WHERE source = 'nrces' AND generic_name ILIKE 'zzqsrc%') <> 7
     OR (SELECT id FROM public.drug_master WHERE source = 'nrces' AND source_code = 'ZQ2') IS DISTINCT FROM m_two2 THEN
    RAISE EXCEPTION '6: duplicates or stale codes';
  END IF;

  -- 7. A release that lists no row of its own cannot retire the whole source.
  j := public.import_drug_source_batch('nrces', r4, '[{"source_code": "ZQ3", "generic_name": "Zzqseedol", "strength": "10 mg", "form": "tablet"}]');
  IF j IS DISTINCT FROM '{"inserted": 0, "updated": 0, "skipped": 1,
      "skipped_rows": [{"index": 0, "source_code": "ZQ3", "reason": "IDENTITY_TAKEN"}], "rejected": []}'::jsonb THEN
    RAISE EXCEPTION '7: %', j;
  END IF;
  ok := false;
  BEGIN j := public.finish_drug_source_release('nrces', r4, NULL); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'RELEASE_EMPTY'); END;
  IF NOT ok OR NOT (SELECT is_active FROM public.drug_master WHERE id = m_one) THEN RAISE EXCEPTION '7: empty release finished'; END IF;

  -- 8. Safety check: a drug whose schedule is unknown counts as unlinked for the drug list's schedule (its stored
  --    'x' is ignored until a reviewer marks it known), and its line is listed in schedule_unknown_lines.
  IF NOT EXISTS (SELECT 1 FROM public.erx_rules WHERE enabled AND kind = 'schedule_policy'
                  AND params->'schedules' ? 'x' AND params->'consult_modes' ? 'video') THEN
    RAISE EXCEPTION '8: no enabled schedule policy for Schedule X by video';
  END IF;
  UPDATE public.drug_master SET schedule_class = 'x' WHERE id IN (m_six, m_seed);   -- m_six stays schedule_known = false
  lines := jsonb_build_array(jsonb_build_object('name', 'Zzqsrcdelta 1 mg', 'drug_id', m_six),
                             jsonb_build_object('name', 'Zzqseedol', 'drug_id', m_seed),
                             '{"name": "Zzqtyped"}'::jsonb,
                             '{"name": "Zzqbadid", "drug_id": "not-an-id"}'::jsonb);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.check_prescription_safety(d, NULL, lines, 'video');
  RESET ROLE;
  IF (j->>'ok')::boolean IS NOT TRUE OR j->'schedule_unknown_lines' IS DISTINCT FROM '[0, 2, 3]'::jsonb
     OR (SELECT jsonb_agg(DISTINCT (a->>'line')::int) FROM jsonb_array_elements(j->'alerts') a WHERE a->>'code' = 'SCHEDULE_POLICY') IS DISTINCT FROM '[1]'::jsonb
     OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(j->'checked') k) IS DISTINCT FROM ARRAY['kinds', 'rules', 'version'] THEN
    RAISE EXCEPTION '8: unknown schedule: %', j;
  END IF;
  UPDATE public.drug_master SET schedule_known = true WHERE id = m_six;
  SET LOCAL ROLE authenticated;
  j := public.check_prescription_safety(d, NULL, lines, 'video');
  RESET ROLE;
  IF j->'schedule_unknown_lines' IS DISTINCT FROM '[2, 3]'::jsonb
     OR (SELECT jsonb_agg(DISTINCT (a->>'line')::int) FROM jsonb_array_elements(j->'alerts') a WHERE a->>'code' = 'SCHEDULE_POLICY')
        IS DISTINCT FROM '[0, 1]'::jsonb THEN
    RAISE EXCEPTION '8: known schedule: %', j;
  END IF;
  -- A later release never resets a reviewer's schedule.
  PERFORM set_config('request.jwt.claims', '', true);
  j := public.import_drug_source_batch('nrces', r4, '[{"source_code": "ZQ6", "generic_name": "Zzqsrcdelta", "strength": "1 mg", "form": "tablet"}]');
  IF (SELECT schedule_class <> 'x' OR NOT schedule_known FROM public.drug_master WHERE id = m_six) THEN RAISE EXCEPTION '8: schedule reset'; END IF;

  -- 9. The CSV import (import_drug_master) never takes over an official row: skipped as OFFICIAL_ROW, row untouched;
  --    other rows still load, and a file with no official drug keeps the old answer shape.
  UPDATE public.drug_master SET schedule_class = 'none' WHERE id = m_seed;
  SELECT * INTO one_before FROM public.drug_master WHERE id = m_one;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.import_drug_master('[{"generic_name": "zzqsrcamol", "brand_name": "neo zzqaug", "strength": "500MG+125MG", "form": "tablet",
      "schedule_class": "h1", "manufacturer": "Csv Labs"}, {"generic_name": "Zzqcsvnew", "form": "tablet"}]');
  RESET ROLE;
  IF j IS DISTINCT FROM '{"inserted": 1, "updated": 0, "rejected": [], "skipped": 1,
      "skipped_rows": [{"index": 0, "reason": "OFFICIAL_ROW"}]}'::jsonb THEN
    RAISE EXCEPTION '9: csv answer: %', j;
  END IF;
  SELECT * INTO r FROM public.drug_master WHERE id = m_one;
  IF row_to_json(r)::text IS DISTINCT FROM row_to_json(one_before)::text THEN RAISE EXCEPTION '9: official row changed: %', row_to_json(r); END IF;
  SET LOCAL ROLE authenticated;
  j := public.import_drug_master('[{"generic_name": "Zzqseedol", "strength": "10 mg", "form": "tablet"}]');
  RESET ROLE;
  IF j IS DISTINCT FROM '{"inserted": 0, "updated": 1, "rejected": []}'::jsonb THEN RAISE EXCEPTION '9: plain csv answer: %', j; END IF;

  -- 10. A code whose new identity is held by this source's own row that the release dropped. Release 5 (loaded with a
  --     service_role JWT): ZQA = 500 mg, ZQB = 650 mg, and duplicates ZQC '500mg' / ZQD '500 mg'. Release 6 corrects ZQA
  --     to 650 mg and ZQC to '500 mg' and drops ZQB and ZQD: the rows holding those identities take the codes, the old
  --     rows are retired as they are. Release 7 lists ZQA = 650 mg again: it is a plain update, never IDENTITY_TAKEN.
  PERFORM set_config('request.jwt.claims', '{"role": "service_role"}', true);
  j := public.import_drug_source_batch('nrces', r5, '[
    {"source_code": "ZQA", "generic_name": "Zzqidx", "strength": "500 mg", "form": "tablet"},
    {"source_code": "ZQB", "generic_name": "Zzqidx", "strength": "650 mg", "form": "tablet"},
    {"source_code": "ZQC", "generic_name": "Zzqidy", "strength": "500mg", "form": "tablet"},
    {"source_code": "ZQD", "generic_name": "Zzqidy", "strength": "500 mg", "form": "tablet"}]');
  IF j IS DISTINCT FROM '{"inserted": 4, "updated": 0, "skipped": 0, "skipped_rows": [], "rejected": []}'::jsonb THEN
    RAISE EXCEPTION '10: service_role batch: %', j;
  END IF;
  j := public.finish_drug_source_release('nrces', r5, NULL);
  SELECT id INTO m_a FROM public.drug_master WHERE source = 'nrces' AND source_code = 'ZQA';
  SELECT id INTO m_b FROM public.drug_master WHERE source = 'nrces' AND source_code = 'ZQB';
  SELECT id INTO m_c FROM public.drug_master WHERE source = 'nrces' AND source_code = 'ZQC';
  SELECT id INTO m_dd FROM public.drug_master WHERE source = 'nrces' AND source_code = 'ZQD';
  PERFORM set_config('request.jwt.claims', '', true);
  j := public.import_drug_source_batch('nrces', r6, '[
    {"source_code": "ZQA", "generic_name": "Zzqidx", "strength": "650 mg", "form": "tablet"},
    {"source_code": "ZQC", "generic_name": "Zzqidy", "strength": "500 mg", "form": "tablet"}]');
  IF j IS DISTINCT FROM '{"inserted": 0, "updated": 2, "skipped": 0, "skipped_rows": [], "rejected": []}'::jsonb
      || jsonb_build_object('identity_changed', jsonb_build_array(
           jsonb_build_object('index', 0, 'source_code', 'ZQA', 'old_id', m_a),
           jsonb_build_object('index', 1, 'source_code', 'ZQC', 'old_id', m_c))) THEN
    RAISE EXCEPTION '10: release 6: %', j;
  END IF;
  j := public.finish_drug_source_release('nrces', r6, NULL);
  PERFORM set_config('request.jwt.claims', '', true);
  j := public.import_drug_source_batch('nrces', r7, '[{"source_code": "ZQA", "generic_name": "Zzqidx", "strength": "650 mg", "form": "tablet"}]');
  IF j IS DISTINCT FROM '{"inserted": 0, "updated": 1, "skipped": 0, "skipped_rows": [], "rejected": []}'::jsonb THEN
    RAISE EXCEPTION '10: release 7: %', j;
  END IF;
  j := public.finish_drug_source_release('nrces', r7, NULL);
  SELECT * INTO r FROM public.drug_master WHERE source = 'nrces' AND source_code = 'ZQA';
  IF r.id IS DISTINCT FROM m_b OR r.strength IS DISTINCT FROM '650 mg' OR NOT r.is_active OR r.source_release IS DISTINCT FROM r7 THEN
    RAISE EXCEPTION '10: ZQA after release 7: %', row_to_json(r);
  END IF;
  SELECT * INTO r FROM public.drug_master WHERE id = m_a;
  IF r.strength IS DISTINCT FROM '500 mg' OR r.is_active OR r.source_code IS NOT NULL THEN
    RAISE EXCEPTION '10: old ZQA row: %', row_to_json(r);
  END IF;
  IF (SELECT source_code FROM public.drug_master WHERE id = m_dd) IS DISTINCT FROM 'ZQC'
     OR (SELECT source_code FROM public.drug_master WHERE id = m_c) IS NOT NULL
     OR (SELECT is_active FROM public.drug_master WHERE id = m_c) THEN
    RAISE EXCEPTION '10: duplicate rows';
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

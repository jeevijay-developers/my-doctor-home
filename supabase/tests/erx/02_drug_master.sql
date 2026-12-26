-- Drug master: table lockdown, gated search / by-id lookups, catalog linking and stock by drug id.
-- Rolled back; prints 'pass'. Synthetic data only (made-up drug names, so a real seed cannot interfere).
--   npx supabase db query --linked -f supabase/tests/erx/02_drug_master.sql
BEGIN;
DO $$
DECLARE
  d        uuid := gen_random_uuid();   -- clinic with erx + pharmacy
  d_off    uuid := gen_random_uuid();   -- clinic with pharmacy, erx blocked
  s_rx     uuid := gen_random_uuid();   -- staff of d: prescriptions.create
  s_pharm  uuid := gen_random_uuid();   -- staff of d: pharmacy.manage
  s_none   uuid := gen_random_uuid();   -- staff of d: neither
  s_other  uuid := gen_random_uuid();   -- staff of d_off with every permission
  stranger uuid := gen_random_uuid();   -- signed in, no account rows
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  m_gen uuid; m_brand uuid; m_dup1 uuid; m_dup2 uuid; m_old uuid; m_ver uuid;
  i_one uuid; i_dup uuid; i_str uuid; i_form uuid; i_dead uuid; i_script uuid; i_other uuid; i_name uuid;
  u uuid; c uuid; q text; n int; ok boolean; arr text[]; ids uuid[]; r record; j jsonb;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Erx"}'::jsonb
    FROM unnest(ARRAY[d, d_off]) AS x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[s_rx, s_pharm, s_none, s_other, stranger]) AS x;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (s_rx, d, 'Rx', 'r-' || s_rx, '+1151' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"prescriptions.create": true}', d, 'active'),
    (s_pharm, d, 'Ph', 'p-' || s_pharm, '+1152' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.manage": true}', d, 'active'),
    (s_none, d, 'No', 'n-' || s_none, '+1153' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"patients.view": true}', d, 'active'),
    (s_other, d_off, 'Ot', 'o-' || s_other, '+1154' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true, "prescriptions.create": true, "pharmacy.view": true, "pharmacy.manage": true}', d_off, 'active');
  UPDATE public.features SET is_active = true WHERE key IN ('erx_smart', 'pharmacy');
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by) VALUES
    (d, 'erx_smart', true, d), (d, 'pharmacy', true, d), (d_off, 'erx_smart', false, d_off), (d_off, 'pharmacy', true, d_off);

  INSERT INTO public.drug_master (generic_name, strength, form, schedule_class, therapeutic_class, is_nlem)
    VALUES (' Zzqtestamol ', '500 mg', 'tablet', 'h', 'testclass', true) RETURNING id INTO m_gen;
  INSERT INTO public.drug_master (generic_name, brand_name, composition, strength, form)
    VALUES ('Zzqotheril', 'Zzqbrandex', 'Zzqotheril 10 mg', '10 mg', 'tablet') RETURNING id INTO m_brand;
  INSERT INTO public.drug_master (generic_name, brand_name, strength, form)
    VALUES ('Zzqdupamine', 'Zzqdup A', '5 mg', 'tablet') RETURNING id INTO m_dup1;
  INSERT INTO public.drug_master (generic_name, brand_name, strength, form)
    VALUES ('Zzqdupamine', 'Zzqdup B', '5mg', 'tablet') RETURNING id INTO m_dup2;
  INSERT INTO public.drug_master (generic_name, strength, form, is_active)
    VALUES ('Zzqtestamol', '900 mg', 'tablet', false) RETURNING id INTO m_old;
  -- Brand starts with the other's generic: verified, but must rank below the generic prefix match.
  INSERT INTO public.drug_master (generic_name, brand_name, strength, form, verified)
    VALUES ('Aaqverified', 'Zzqtestamol Plus', '1 mg', 'syrup', true) RETURNING id INTO m_ver;

  -- 1. Table rules: trimmed identity, search text, unique key, allowed values.
  SELECT * INTO r FROM public.drug_master WHERE id = m_gen;
  IF r.generic_name <> 'Zzqtestamol' OR r.search_text IS DISTINCT FROM 'zzqtestamol 500mg' OR r.source <> 'import' OR r.verified THEN
    RAISE EXCEPTION '1: stored row wrong: %', row_to_json(r);
  END IF;
  ok := false;
  BEGIN INSERT INTO public.drug_master (generic_name, strength, form) VALUES ('ZZQTESTAMOL', '500 MG', 'tablet');
  EXCEPTION WHEN unique_violation THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '1: duplicate drug accepted'; END IF;
  FOREACH q IN ARRAY ARRAY[
    $q$INSERT INTO public.drug_master (generic_name, form) VALUES (' x ', 'tablet')$q$,
    $q$INSERT INTO public.drug_master (generic_name, form) VALUES ('Zzqbad', 'pill')$q$,
    $q$INSERT INTO public.drug_master (generic_name, form, schedule_class) VALUES ('Zzqbad', 'tablet', 'z')$q$,
    $q$INSERT INTO public.drug_master (generic_name, form, source) VALUES ('Zzqbad', 'tablet', 'web')$q$] LOOP
    ok := false;
    BEGIN EXECUTE q; EXCEPTION WHEN check_violation THEN ok := true; END;
    IF NOT ok THEN RAISE EXCEPTION '1: accepted: %', q; END IF;
  END LOOP;

  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form) VALUES (d, 'One 500', 'ZZQ testamol', '500mg', 'tablet') RETURNING id INTO i_one;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form) VALUES (d, 'Dup 5', 'Zzqdupamine', '5 mg', 'tablet') RETURNING id INTO i_dup;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form) VALUES (d, 'One 650', 'Zzqtestamol', '650 mg', 'tablet') RETURNING id INTO i_str;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form) VALUES (d, 'One syrup', 'Zzqtestamol', '500 mg', 'syrup') RETURNING id INTO i_form;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form) VALUES (d, 'One retired master', 'Zzqtestamol', '900 mg', 'tablet');
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, is_active) VALUES (d, 'One inactive', 'Zzqtestamol', '500 mg', 'tablet', false) RETURNING id INTO i_dead;
  INSERT INTO public.pharmacy_items (doctor_id, name, strength, form) VALUES (d, 'दवा', '500 mg', 'tablet') RETURNING id INTO i_script;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form) VALUES (d, 'Zzqotheril', '', '10mg', 'tablet') RETURNING id INTO i_name;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form) VALUES (d_off, 'Other 500', 'Zzqtestamol', '500 mg', 'tablet') RETURNING id INTO i_other;
  INSERT INTO public.drug_master (generic_name, strength, form) VALUES ('दवाई', '500 mg', 'tablet');  -- empty text key
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES
    (d, i_one, 'B1', today + 60, 20, 10, 40), (d, i_one, 'B2', today + 200, 20, 10, 25), (d, i_one, 'B3', today - 2, 20, 10, 500),
    (d, i_str, 'B4', today + 60, 20, 10, 7), (d_off, i_other, 'B5', today + 60, 20, 10, 900);

  -- 2. The table itself is closed to clinic users and to anon.
  FOREACH u IN ARRAY ARRAY[d, s_rx, stranger] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    FOREACH q IN ARRAY ARRAY[
      'SELECT 1 FROM public.drug_master',
      $q$INSERT INTO public.drug_master (generic_name, form) VALUES ('Zzqhack', 'tablet')$q$,
      'UPDATE public.drug_master SET verified = true',
      'DELETE FROM public.drug_master'] LOOP
      ok := false;
      SET LOCAL ROLE authenticated;
      BEGIN EXECUTE q; EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
      RESET ROLE;
      IF NOT ok THEN RAISE EXCEPTION '2: % ran: %', u, q; END IF;
    END LOOP;
  END LOOP;
  IF has_table_privilege('anon', 'public.drug_master', 'SELECT,INSERT,UPDATE,DELETE')
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.drug_master'::regclass) THEN
    RAISE EXCEPTION '2: anon has access or RLS is off';
  END IF;
  FOREACH q IN ARRAY ARRAY['search_drug_master(uuid,text,int)', 'get_drug_master_by_ids(uuid,uuid[])',
      'link_pharmacy_items_to_master(boolean)', 'get_pharmacy_stock_for_drugs(uuid,uuid[])',
      'get_pharmacy_item_master(uuid,uuid[])', 'erx_can_read_drugs(uuid)'] LOOP
    IF has_function_privilege('anon', 'public.' || q, 'EXECUTE') THEN RAISE EXCEPTION '2: anon can call %', q; END IF;
  END LOOP;

  -- 3. Clinic items cannot be linked by hand.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  FOREACH q IN ARRAY ARRAY[
    format('UPDATE public.pharmacy_items SET master_drug_id = %L WHERE id = %L', m_gen, i_str),
    format('INSERT INTO public.pharmacy_items (doctor_id, name, form, master_drug_id) VALUES (%L, ''Hand'', ''tablet'', %L)', d, m_gen)] LOOP
    ok := false;
    SET LOCAL ROLE authenticated;
    BEGIN EXECUTE q; EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'MASTER_LINK_LOCKED'); END;
    RESET ROLE;
    IF NOT ok THEN RAISE EXCEPTION '3: hand link accepted: %', q; END IF;
  END LOOP;

  -- 4. Linking: refused callers, dry run, real run.
  FOREACH u IN ARRAY ARRAY[stranger, s_rx, s_none] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    ok := false;
    SET LOCAL ROLE authenticated;
    BEGIN j := public.link_pharmacy_items_to_master(false); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'FORBIDDEN'); END;
    RESET ROLE;
    IF NOT ok THEN RAISE EXCEPTION '4: % could link', u; END IF;
  END LOOP;
  FOREACH u IN ARRAY ARRAY[d_off, s_other] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    ok := false;
    SET LOCAL ROLE authenticated;
    BEGIN j := public.link_pharmacy_items_to_master(false); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'FEATURE_OFF'); END;
    RESET ROLE;
    IF NOT ok THEN RAISE EXCEPTION '4: linked without erx'; END IF;
  END LOOP;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.link_pharmacy_items_to_master();
  RESET ROLE;
  -- one + name-only match; one ambiguous; wrong strength, wrong form, retired master, non-latin name
  IF j IS DISTINCT FROM '{"dry_run": true, "matched": 2, "ambiguous": 1, "unmatched": 4, "linked": 0}'::jsonb THEN
    RAISE EXCEPTION '4: dry run: %', j;
  END IF;
  SET LOCAL ROLE authenticated;
  j := public.link_pharmacy_items_to_master(NULL);
  RESET ROLE;
  IF (j->>'dry_run')::boolean IS DISTINCT FROM true
     OR EXISTS (SELECT 1 FROM public.pharmacy_items WHERE doctor_id IN (d, d_off) AND master_drug_id IS NOT NULL) THEN
    RAISE EXCEPTION '4: a dry run changed something: %', j;
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_pharm, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.link_pharmacy_items_to_master(false);
  RESET ROLE;
  IF j IS DISTINCT FROM '{"dry_run": false, "matched": 2, "ambiguous": 1, "unmatched": 4, "linked": 2}'::jsonb THEN
    RAISE EXCEPTION '4: real run: %', j;
  END IF;
  IF (SELECT master_drug_id FROM public.pharmacy_items WHERE id = i_one) IS DISTINCT FROM m_gen
     OR (SELECT master_drug_id FROM public.pharmacy_items WHERE id = i_name) IS DISTINCT FROM m_brand
     OR (SELECT count(*) FROM public.pharmacy_items WHERE doctor_id IN (d, d_off) AND master_drug_id IS NOT NULL) <> 2 THEN
    RAISE EXCEPTION '4: wrong items linked';
  END IF;
  SET LOCAL ROLE authenticated;
  j := public.link_pharmacy_items_to_master(false);
  RESET ROLE;
  IF j IS DISTINCT FROM '{"dry_run": false, "matched": 0, "ambiguous": 1, "unmatched": 4, "linked": 0}'::jsonb THEN
    RAISE EXCEPTION '4: second run: %', j;
  END IF;

  -- 5. Lookups for a clinic with erx: owner and a prescriber.
  FOREACH u IN ARRAY ARRAY[d, s_rx] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT array_agg(s.generic_name) INTO arr FROM public.search_drug_master(d, 'zzqtest') s;
    IF arr IS DISTINCT FROM ARRAY['Zzqtestamol', 'Aaqverified'] THEN RAISE EXCEPTION '5: generic search / order: %', arr; END IF;
    SELECT array_agg(s.id::text) INTO arr FROM public.search_drug_master(d, 'QBRAND') s;
    IF arr IS DISTINCT FROM ARRAY[m_brand::text] THEN RAISE EXCEPTION '5: brand fragment: %', arr; END IF;
    SELECT array_agg(s.id::text) INTO arr FROM public.search_drug_master(d, '500 mg zzqtestamol') s;
    IF arr IS DISTINCT FROM ARRAY[m_gen::text] THEN RAISE EXCEPTION '5: every word must match: %', arr; END IF;
    SELECT count(*) INTO n FROM public.search_drug_master(d, 'zzqtestamol nothere') s;
    IF n <> 0 THEN RAISE EXCEPTION '5: a missing word still matched'; END IF;
    FOREACH q IN ARRAY ARRAY['z', ' z ', '', '%%', '__'] LOOP
      SELECT count(*) INTO n FROM public.search_drug_master(d, q) s;
      IF n <> 0 THEN RAISE EXCEPTION '5: % returned rows', q; END IF;
    END LOOP;
    SELECT count(*) INTO n FROM public.search_drug_master(d, NULL) s;
    IF n <> 0 THEN RAISE EXCEPTION '5: NULL returned rows'; END IF;
    SELECT count(*) INTO n FROM public.search_drug_master(d, 'zzq', 0) s;
    IF n <> 1 THEN RAISE EXCEPTION '5: limit 0 gave %', n; END IF;

    SELECT * INTO r FROM public.get_drug_master_by_ids(d, ARRAY[m_gen]) s;
    IF r.generic_name IS DISTINCT FROM 'Zzqtestamol' OR r.schedule_class <> 'h' OR r.therapeutic_class <> 'testclass' OR NOT r.is_nlem THEN
      RAISE EXCEPTION '5: by id: %', row_to_json(r);
    END IF;
    SELECT count(*) INTO n FROM public.get_drug_master_by_ids(d, ARRAY[m_gen, m_old, gen_random_uuid()]) s;
    IF n <> 2 THEN RAISE EXCEPTION '5: by ids gave % rows', n; END IF;

    -- Stock: 40 + 25, never the expired 500 nor another clinic's 900.
    SELECT count(*) INTO n FROM public.get_pharmacy_stock_for_drugs(d, ARRAY[m_gen, m_dup1, m_dup2]) s;
    SELECT * INTO r FROM public.get_pharmacy_stock_for_drugs(d, ARRAY[m_gen, m_dup1, m_dup2]) s;
    IF n <> 1 OR r.drug_id <> m_gen OR r.item_id <> i_one OR r.name <> 'One 500' OR r.sellable_qty <> 65 THEN
      RAISE EXCEPTION '5: stock by drug: % rows, %', n, row_to_json(r);
    END IF;
    SELECT * INTO r FROM public.get_pharmacy_item_master(d, ARRAY[i_one]) s;
    IF r.master_drug_id IS DISTINCT FROM m_gen OR r.generic_name <> 'Zzqtestamol' THEN RAISE EXCEPTION '5: item master: %', row_to_json(r); END IF;
    SELECT count(*) INTO n FROM public.get_pharmacy_item_master(d, ARRAY[i_dup, i_other]) s WHERE s.master_drug_id IS NULL AND s.item_id = i_dup;
    IF n <> 1 THEN RAISE EXCEPTION '5: unlinked item'; END IF;
    SELECT count(*) INTO n FROM public.get_pharmacy_item_master(d, ARRAY[i_other]) s;
    IF n <> 0 THEN RAISE EXCEPTION '5: another clinic''s item leaked'; END IF;
    RESET ROLE;
  END LOOP;

  -- 6. Caps: 50 ids pass, 51 are refused; search never returns more than 25.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  INSERT INTO public.drug_master (generic_name, strength, form) SELECT 'Zzqmany', g || ' mg', 'tablet' FROM generate_series(1, 30) g;
  SELECT array_agg(gen_random_uuid()) INTO ids FROM generate_series(1, 50);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.search_drug_master(d, 'zzqmany', 1000) s;
  IF n <> 25 THEN RAISE EXCEPTION '6: limit gave %', n; END IF;
  SELECT count(*) INTO n FROM public.search_drug_master(d, 'zzqmany') s;
  IF n <> 10 THEN RAISE EXCEPTION '6: default limit gave %', n; END IF;
  FOREACH q IN ARRAY ARRAY['get_drug_master_by_ids', 'get_pharmacy_stock_for_drugs', 'get_pharmacy_item_master'] LOOP
    EXECUTE format('SELECT count(*) FROM public.%I($1, $2)', q) INTO n USING d, ids;
    IF n <> 0 THEN RAISE EXCEPTION '6: % found random ids', q; END IF;
    ok := false;
    BEGIN
      EXECUTE format('SELECT count(*) FROM public.%I($1, $2)', q) INTO n USING d, ids || gen_random_uuid();
    EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'PAYLOAD_INVALID');
    END;
    IF NOT ok THEN RAISE EXCEPTION '6: % accepted 51 ids', q; END IF;
  END LOOP;
  RESET ROLE;

  -- 7. Outsiders and clinics without erx get empty sets, whatever clinic id they send.
  UPDATE public.pharmacy_items SET master_drug_id = m_gen WHERE id = i_other;
  FOREACH u IN ARRAY ARRAY[stranger, s_none, d_off, s_other] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    FOREACH c IN ARRAY ARRAY[d, d_off, u, NULL]::uuid[] LOOP
      SELECT (SELECT count(*) FROM public.search_drug_master(c, 'zzqtestamol'))
           + (SELECT count(*) FROM public.get_drug_master_by_ids(c, ARRAY[m_gen]))
           + (SELECT count(*) FROM public.get_pharmacy_stock_for_drugs(c, ARRAY[m_gen]))
           + (SELECT count(*) FROM public.get_pharmacy_item_master(c, ARRAY[i_one, i_other])) INTO n;
      IF n <> 0 THEN RAISE EXCEPTION '7: % read % rows of %', u, n, c; END IF;
    END LOOP;
    RESET ROLE;
  END LOOP;

  -- 8. Editing an item: an unrelated change keeps the link, a different medicine drops it.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.pharmacy_items SET shelf_location = 'A1', strength = '500 MG' WHERE id = i_one;
  RESET ROLE;
  IF (SELECT master_drug_id FROM public.pharmacy_items WHERE id = i_one) IS DISTINCT FROM m_gen THEN RAISE EXCEPTION '8: link lost'; END IF;
  SET LOCAL ROLE authenticated;
  UPDATE public.pharmacy_items SET strength = '250 mg' WHERE id = i_one;
  RESET ROLE;
  IF (SELECT master_drug_id FROM public.pharmacy_items WHERE id = i_one) IS NOT NULL THEN RAISE EXCEPTION '8: stale link kept'; END IF;

  -- 9. Deleting a master row only unlinks.
  DELETE FROM public.drug_master WHERE id = m_brand;
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_items WHERE id = i_name AND master_drug_id IS NULL) THEN
    RAISE EXCEPTION '9: item not unlinked';
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

-- Prescribing-time stock + substitutes (20261204130000). Rolled back; prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/14_rx_stock_substitutes.sql
BEGIN;
DO $$
DECLARE
  d uuid := gen_random_uuid();
  d2 uuid := gen_random_uuid();
  d3 uuid := gen_random_uuid();   -- pharmacy feature switched off
  s_pharm uuid := gen_random_uuid();
  s_rx uuid := gen_random_uuid();
  s_none uuid := gen_random_uuid();
  s_other uuid := gen_random_uuid();   -- staff of clinic d2
  stranger uuid := gen_random_uuid();
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  p500 uuid; p500b uuid; p650 uuid; p500syr uuid; p500dead uuid; p500nogen uuid; p500noqty uuid; p500exp uuid;
  amox uuid; amox2 uuid; other_item uuid; nf_item uuid; dolo uuid; dolo2 uuid;
  r record; n int; arr text[]; ok boolean;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Rx"}'::jsonb FROM unnest(ARRAY[d, d2, d3]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[s_pharm, s_rx, s_none, s_other, stranger]) AS u;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (s_pharm, d, 'Ph', 'p-' || s_pharm, '+1141' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true}'::jsonb, d, 'active'),
    (s_rx, d, 'Rx', 'r-' || s_rx, '+1142' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"prescriptions.create": true}'::jsonb, d, 'active'),
    (s_none, d, 'None', 'n-' || s_none, '+1143' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"patients.view": true}'::jsonb, d, 'active'),
    (s_other, d2, 'Oth', 'o-' || s_other, '+1144' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true, "prescriptions.view": true}'::jsonb, d2, 'active');

  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by)
  SELECT u, 'pharmacy', true, u FROM unnest(ARRAY[d, d2]) AS u;
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by) VALUES (d3, 'pharmacy', false, d3);

  -- Source item (out of stock) + candidates.
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, brand_name, strength, form, pack_size) VALUES (d, 'Crocin', 'Paracetamol', 'Crocin', '500 mg', 'tablet', 10) RETURNING id INTO p500;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, pack_size) VALUES (d, 'Calpol', ' paracetamol ', '500mg', 'tablet', 10) RETURNING id INTO p500b;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, pack_size) VALUES (d, 'Dolo 650', 'Paracetamol', '650mg', 'tablet', 10) RETURNING id INTO p650;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, pack_size) VALUES (d, 'Paracetamol Syrup', 'Paracetamol', '500mg', 'syrup', 1) RETURNING id INTO p500syr;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, pack_size, is_active) VALUES (d, 'Retired Para', 'Paracetamol', '500mg', 'tablet', 10, false) RETURNING id INTO p500dead;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, pack_size) VALUES (d, 'Mystery 500', NULL, '500mg', 'tablet', 10) RETURNING id INTO p500nogen;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, pack_size) VALUES (d, 'Para NoStock', 'Paracetamol', '500 mg', 'tablet', 10) RETURNING id INTO p500noqty;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, pack_size) VALUES (d, 'Para Expired', 'PARACETAMOL', '500 MG', 'tablet', 10) RETURNING id INTO p500exp;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, pack_size) VALUES (d, 'Amoxil', 'Amoxicillin', '250mg', 'capsule', 10) RETURNING id INTO amox;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, pack_size) VALUES (d, 'Amoxil Forte', 'Amoxicillin', '500mg', 'capsule', 10) RETURNING id INTO amox2;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, pack_size) VALUES (d, 'Dolo', 'Paracetamol', '650mg', 'tablet', 10) RETURNING id INTO dolo;
  INSERT INTO public.pharmacy_items (doctor_id, name, strength, form, pack_size) VALUES (d, 'Zyrtec Café', '10mg', 'tablet', 10);
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, pack_size) VALUES (d2, 'Crocin', 'Paracetamol', '500mg', 'tablet', 10) RETURNING id INTO other_item;
  INSERT INTO public.pharmacy_items (doctor_id, name, generic_name, strength, form, pack_size) VALUES (d3, 'Crocin', 'Paracetamol', '500mg', 'tablet', 10) RETURNING id INTO nf_item;
  -- 100 percent / underscore named item to prove wildcards are harmless
  INSERT INTO public.pharmacy_items (doctor_id, name, strength, form, pack_size) VALUES (d, '100%_Pure', '1mg', 'tablet', 1);

  PERFORM set_config('app.pharmacy_rpc', '1', true);
  -- p500 (source): only expired stock -> out of stock
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, p500, 'C1', today - 3, 20, 11, 50);
  -- p500b: two batches; first-expiry-first-out mrp = 31 (earlier expiry)
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, p500b, 'K1', today + 60, 31, 9, 40);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, p500b, 'K2', today + 300, 35, 9, 60);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, p650, 'D1', today + 100, 30, 9, 99);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, p500syr, 'S1', today + 100, 50, 9, 99);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, p500dead, 'R1', today + 100, 12, 9, 99);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, p500nogen, 'M1', today + 100, 12, 9, 99);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, p500exp, 'E1', today - 1, 12, 9, 99);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, amox, 'A1', today + 100, 12, 9, 5);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, amox2, 'A2', today + 100, 12, 9, 5);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, dolo, 'DL1', today + 20, 33, 9, 7);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d2, other_item, 'X1', today + 100, 99, 9, 500);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d3, nf_item, 'Y1', today + 100, 99, 9, 500);
  PERFORM set_config('app.pharmacy_rpc', '0', true);

  SET LOCAL role = 'authenticated';

  -- ===== owner =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);

  -- search: prefix match ranks first, accent-insensitive, brand/generic match
  SELECT array_agg(name ORDER BY ord) INTO arr FROM (SELECT s.name, row_number() OVER () AS ord FROM public.search_pharmacy_for_prescribing(d, 'cro') s) q;
  IF arr IS DISTINCT FROM ARRAY['Crocin'] THEN RAISE EXCEPTION 'prefix search wrong: %', arr; END IF;
  SELECT * INTO r FROM public.search_pharmacy_for_prescribing(d, 'CROCIN 500') s;
  IF r.item_id IS DISTINCT FROM p500 OR r.sellable_qty <> 0 OR r.mrp IS NOT NULL OR r.nearest_expiry IS NOT NULL THEN
    RAISE EXCEPTION 'crocin row wrong (out of stock, no mrp): %', row_to_json(r);
  END IF;
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, 'cafe') s WHERE s.name = 'Zyrtec Café';
  IF n <> 1 THEN RAISE EXCEPTION 'accent-safe search failed'; END IF;
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, 'Café') s WHERE s.name = 'Zyrtec Café';
  IF n <> 1 THEN RAISE EXCEPTION 'accented query failed'; END IF;
  -- generic name search finds brands; in-stock sorts before out-of-stock within the same rank
  SELECT array_agg(name) INTO arr FROM public.search_pharmacy_for_prescribing(d, 'paracetamol', 20) s;
  IF 'Retired Para' = ANY(arr) THEN RAISE EXCEPTION 'inactive item must be excluded'; END IF;
  IF NOT ('Calpol' = ANY(arr) AND 'Crocin' = ANY(arr)) THEN RAISE EXCEPTION 'generic search missed items: %', arr; END IF;
  SELECT s.name INTO r FROM public.search_pharmacy_for_prescribing(d, 'para') s LIMIT 1;
  -- 'Para NoStock', 'Para Expired' (prefix, out of stock) vs 'Paracetamol Syrup' (prefix, in stock): stock first
  IF r.name <> 'Paracetamol Syrup' THEN RAISE EXCEPTION 'in-stock should precede out-of-stock inside the same rank, got %', r.name; END IF;
  -- exact beats prefix: 'Dolo' exact before 'Dolo 650'
  SELECT s.name INTO r FROM public.search_pharmacy_for_prescribing(d, 'dolo') s LIMIT 1;
  IF r.name <> 'Dolo' THEN RAISE EXCEPTION 'exact name must rank first, got %', r.name; END IF;
  -- fifo mrp
  SELECT * INTO r FROM public.search_pharmacy_for_prescribing(d, 'calpol') s;
  IF r.mrp <> 31 OR r.sellable_qty <> 100 OR r.nearest_expiry <> today + 60 THEN RAISE EXCEPTION 'calpol stock/mrp wrong: %', row_to_json(r); END IF;
  -- cost price must not be a returned column
  IF EXISTS (SELECT 1 FROM information_schema.parameters WHERE specific_schema = 'public' AND parameter_mode = 'OUT'
             AND parameter_name ILIKE '%cost%' AND specific_name LIKE ANY (ARRAY['search_pharmacy_for_prescribing%', 'get_pharmacy_substitutes%', 'get_pharmacy_stock_for_names%'])) THEN
    RAISE EXCEPTION 'cost price must not be exposed';
  END IF;
  -- limit clamp
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, 'a', 5) s; IF n <> 0 THEN RAISE EXCEPTION 'query under 2 chars must return nothing'; END IF;
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, 'ol', 0) s; IF n <> 1 THEN RAISE EXCEPTION 'limit 0 clamps to 1, got %', n; END IF;
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, 'ol', -5) s; IF n <> 1 THEN RAISE EXCEPTION 'negative limit clamps to 1'; END IF;
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, 'mg', NULL) s; IF n > 8 THEN RAISE EXCEPTION 'default limit 8'; END IF;
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, 'para', 1000) s; IF n > 20 THEN RAISE EXCEPTION 'limit clamps to 20'; END IF;
  -- hostile text is harmless
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, '%%', 20) s; IF n <> 0 THEN RAISE EXCEPTION '%% must not match everything'; END IF;
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, '__', 20) s; IF n <> 0 THEN RAISE EXCEPTION '__ must not match everything'; END IF;
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, '100%_Pure', 20) s; IF n <> 1 THEN RAISE EXCEPTION 'literal percent item should match via tokens, got %', n; END IF;
  PERFORM 1 FROM public.search_pharmacy_for_prescribing(d, '''); DROP TABLE public.profiles; --', 20);
  PERFORM 1 FROM public.search_pharmacy_for_prescribing(d, 'a,b)(,"\x', 20);
  PERFORM 1 FROM public.search_pharmacy_for_prescribing(d, NULL, 20);
  PERFORM 1 FROM public.search_pharmacy_for_prescribing(d, repeat('x', 5000), 20);
  -- other clinic never visible
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, 'crocin', 20) s WHERE s.item_id IN (other_item, nf_item);
  IF n <> 0 THEN RAISE EXCEPTION 'other clinic items leaked'; END IF;

  -- substitutes: only same generic + strength + form, in stock, active, not itself
  SELECT array_agg(s.name ORDER BY s.name) INTO arr FROM public.get_pharmacy_substitutes(d, p500) s;
  IF arr IS DISTINCT FROM ARRAY['Calpol'] THEN RAISE EXCEPTION 'substitutes for Crocin should be exactly Calpol, got %', arr; END IF;
  SELECT * INTO r FROM public.get_pharmacy_substitutes(d, p500) s;
  IF r.match_level <> 'same_generic_strength_form' OR r.mrp <> 31 OR r.sellable_qty <> 100 THEN RAISE EXCEPTION 'substitute row wrong: %', row_to_json(r); END IF;
  -- Dolo 650 <-> Dolo (both 650mg tablets): the in-stock one with nearest expiry first
  SELECT array_agg(s.name ORDER BY s.name) INTO arr FROM public.get_pharmacy_substitutes(d, dolo) s;
  IF arr IS DISTINCT FROM ARRAY['Dolo 650'] THEN RAISE EXCEPTION 'dolo subs wrong: %', arr; END IF;
  -- no generic -> nothing; a different-strength sibling (Amoxil 250 vs 500) is never suggested
  SELECT count(*) INTO n FROM public.get_pharmacy_substitutes(d, p500nogen) s; IF n <> 0 THEN RAISE EXCEPTION 'no generic must give nothing'; END IF;
  SELECT count(*) INTO n FROM public.get_pharmacy_substitutes(d, amox) s; IF n <> 0 THEN RAISE EXCEPTION 'different strength must not be suggested'; END IF;
  -- limit clamp
  SELECT count(*) INTO n FROM public.get_pharmacy_substitutes(d, p500, 0) s; IF n <> 1 THEN RAISE EXCEPTION 'subs limit clamps to 1'; END IF;
  -- item of another clinic / unknown / null
  SELECT count(*) INTO n FROM public.get_pharmacy_substitutes(d, other_item) s; IF n <> 0 THEN RAISE EXCEPTION 'foreign item must give nothing'; END IF;
  SELECT count(*) INTO n FROM public.get_pharmacy_substitutes(d, gen_random_uuid()) s; IF n <> 0 THEN RAISE EXCEPTION 'unknown item must give nothing'; END IF;
  SELECT count(*) INTO n FROM public.get_pharmacy_substitutes(d, NULL) s; IF n <> 0 THEN RAISE EXCEPTION 'null item must give nothing'; END IF;

  -- names: exact / name+strength / unique prefix / ambiguous / none
  SELECT * INTO r FROM public.get_pharmacy_stock_for_names(d, ARRAY['crocin']) s;
  IF r.match_kind <> 'exact' OR r.item_id <> p500 OR r.sellable_qty <> 0 THEN RAISE EXCEPTION 'exact name wrong: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.get_pharmacy_stock_for_names(d, ARRAY['  DOLO 650mg ']) s;
  IF r.match_kind <> 'exact' OR r.item_id <> dolo OR r.sellable_qty <> 7 OR r.input_name <> 'DOLO 650mg' THEN RAISE EXCEPTION 'name+strength wrong: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.get_pharmacy_stock_for_names(d, ARRAY['Calp']) s;
  IF r.match_kind <> 'prefix' OR r.item_id <> p500b OR r.sellable_qty <> 100 THEN RAISE EXCEPTION 'unique prefix wrong: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.get_pharmacy_stock_for_names(d, ARRAY['Amoxil F']) s;
  IF r.match_kind <> 'prefix' OR r.item_id <> amox2 THEN RAISE EXCEPTION 'prefix 2 wrong: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.get_pharmacy_stock_for_names(d, ARRAY['Amox']) s;
  IF r.match_kind <> 'ambiguous' OR r.item_id IS NOT NULL THEN RAISE EXCEPTION 'ambiguous prefix wrong: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.get_pharmacy_stock_for_names(d, ARRAY['Nonexistentium']) s;
  IF r.match_kind <> 'none' OR r.item_id IS NOT NULL THEN RAISE EXCEPTION 'none wrong'; END IF;
  SELECT * INTO r FROM public.get_pharmacy_stock_for_names(d, ARRAY['Retired Para']) s;
  IF r.match_kind <> 'none' THEN RAISE EXCEPTION 'inactive item must not match'; END IF;
  SELECT count(*) INTO n FROM public.get_pharmacy_stock_for_names(d, ARRAY['crocin', 'CROCIN', ' crocin ', '', NULL, 'x%']) s;
  IF n <> 3 THEN RAISE EXCEPTION 'distinct trimmed non-blank inputs expected (crocin, CROCIN, x%%), got %', n; END IF;
  SELECT count(*) INTO n FROM public.get_pharmacy_stock_for_names(d, ARRAY['%', '_', '%%%']) s WHERE s.match_kind <> 'none';
  IF n <> 0 THEN RAISE EXCEPTION 'wildcards must not match'; END IF;
  SELECT count(*) INTO n FROM public.get_pharmacy_stock_for_names(d, NULL) s; IF n <> 0 THEN RAISE EXCEPTION 'null names -> empty'; END IF;
  BEGIN
    PERFORM 1 FROM public.get_pharmacy_stock_for_names(d, ARRAY(SELECT 'name' || g FROM generate_series(1, 51) g));
    RAISE EXCEPTION 'expected PAYLOAD_INVALID for 51 names';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  SELECT count(*) INTO n FROM public.get_pharmacy_stock_for_names(d, ARRAY(SELECT 'name' || g FROM generate_series(1, 50) g)); IF n <> 50 THEN RAISE EXCEPTION '50 names allowed'; END IF;

  -- ===== staff with pharmacy.view =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_pharm, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, 'calpol') s; IF n <> 1 THEN RAISE EXCEPTION 'pharmacy.view staff should search'; END IF;
  SELECT count(*) INTO n FROM public.get_pharmacy_substitutes(d, p500) s; IF n <> 1 THEN RAISE EXCEPTION 'pharmacy.view staff subs'; END IF;

  -- ===== doctor login: prescriptions permission, NO pharmacy.view (cannot read the catalog directly) =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_rx, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.pharmacy_items WHERE doctor_id = d;
  IF n <> 0 THEN RAISE EXCEPTION 'precondition: prescribers must not read pharmacy_items directly (got %)', n; END IF;
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, 'calpol') s; IF n <> 1 THEN RAISE EXCEPTION 'prescriber should search through the RPC'; END IF;
  SELECT count(*) INTO n FROM public.get_pharmacy_substitutes(d, p500) s; IF n <> 1 THEN RAISE EXCEPTION 'prescriber subs'; END IF;
  SELECT count(*) INTO n FROM public.get_pharmacy_stock_for_names(d, ARRAY['crocin']) s; IF n <> 1 THEN RAISE EXCEPTION 'prescriber names'; END IF;
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d2, 'crocin') s; IF n <> 0 THEN RAISE EXCEPTION 'prescriber must not read another clinic'; END IF;

  -- ===== staff with neither permission =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_none, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, 'calpol') s; IF n <> 0 THEN RAISE EXCEPTION 'view-nothing staff must get empty'; END IF;
  SELECT count(*) INTO n FROM public.get_pharmacy_substitutes(d, p500) s; IF n <> 0 THEN RAISE EXCEPTION 'view-nothing staff subs'; END IF;
  SELECT count(*) INTO n FROM public.get_pharmacy_stock_for_names(d, ARRAY['crocin']) s; IF n <> 0 THEN RAISE EXCEPTION 'view-nothing staff names'; END IF;

  -- ===== staff of another clinic =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_other, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, 'calpol') s; IF n <> 0 THEN RAISE EXCEPTION 'other clinic staff must get empty'; END IF;
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d2, 'crocin') s; IF n <> 1 THEN RAISE EXCEPTION 'other clinic staff reads own clinic'; END IF;

  -- ===== stranger (no clinic) and anonymous =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, 'calpol') s; IF n <> 0 THEN RAISE EXCEPTION 'stranger must get empty'; END IF;
  SELECT count(*) INTO n FROM public.get_pharmacy_substitutes(d, p500) s; IF n <> 0 THEN RAISE EXCEPTION 'stranger subs'; END IF;
  SELECT count(*) INTO n FROM public.get_pharmacy_stock_for_names(d, ARRAY['crocin']) s; IF n <> 0 THEN RAISE EXCEPTION 'stranger names'; END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d, 'calpol') s; IF n <> 0 THEN RAISE EXCEPTION 'no-jwt must get empty'; END IF;
  RESET role;
  ok := has_function_privilege('anon', 'public.search_pharmacy_for_prescribing(uuid,text,int)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.get_pharmacy_substitutes(uuid,uuid,int)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.get_pharmacy_stock_for_names(uuid,text[])', 'EXECUTE');
  IF ok THEN RAISE EXCEPTION 'anon must not execute these'; END IF;
  IF NOT has_function_privilege('authenticated', 'public.search_pharmacy_for_prescribing(uuid,text,int)', 'EXECUTE') THEN RAISE EXCEPTION 'authenticated must execute'; END IF;
  IF has_function_privilege('authenticated', 'public.pharmacy_rx_can_read(uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'gate must stay internal'; END IF;

  -- ===== pharmacy feature off for the clinic: owner gets empty sets, not errors =====
  SET LOCAL role = 'authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d3, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.search_pharmacy_for_prescribing(d3, 'crocin') s; IF n <> 0 THEN RAISE EXCEPTION 'pharmacy-off clinic search must be empty'; END IF;
  SELECT count(*) INTO n FROM public.get_pharmacy_substitutes(d3, nf_item) s; IF n <> 0 THEN RAISE EXCEPTION 'pharmacy-off subs must be empty'; END IF;
  SELECT count(*) INTO n FROM public.get_pharmacy_stock_for_names(d3, ARRAY['crocin']) s; IF n <> 0 THEN RAISE EXCEPTION 'pharmacy-off names must be empty'; END IF;
  RESET role;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

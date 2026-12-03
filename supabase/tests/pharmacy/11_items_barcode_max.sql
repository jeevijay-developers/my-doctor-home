-- Pharmacy items barcode + max stock level (20261204100000): normalisation, uniqueness,
-- upsert semantics, lookup RPC, suggested_order_qty. Needs public.pharmacy_today().
-- Rolled back; prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/11_items_barcode_max.sql
BEGIN;
DO $$
DECLARE
  d uuid := gen_random_uuid();
  d2 uuid := gen_random_uuid();
  s_view uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  today date := public.pharmacy_today();
  i1 uuid; i2 uuid; i3 uuid; i_off uuid; i_old uuid; i_other uuid;
  r record; n int; q numeric; bc text; mx numeric;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Bar"}'::jsonb FROM unnest(ARRAY[d, d2]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb FROM unnest(ARRAY[s_view, stranger]) AS u;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (s_view, d, 'Viewer', 'v-' || s_view, '+1903' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true}'::jsonb, d, 'active');

  -- normaliser
  IF public.pharmacy_normalize_barcode('08901234567890') <> '8901234567890' THEN RAISE EXCEPTION 'leading zeros not stripped'; END IF;
  IF public.pharmacy_normalize_barcode(' ab-12 ') <> 'AB-12' THEN RAISE EXCEPTION 'upper/trim wrong'; END IF;
  IF public.pharmacy_normalize_barcode('0000') <> '0' THEN RAISE EXCEPTION 'all zeros should be 0'; END IF;
  IF public.pharmacy_normalize_barcode('  ') IS NOT NULL THEN RAISE EXCEPTION 'blank should be NULL'; END IF;

  SET LOCAL role = 'authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);

  -- old-style 14-arg call still works (no barcode, no max)
  i1 := public.upsert_pharmacy_item(NULL, 'Alpha', NULL, NULL, '10mg', 'tablet', NULL, NULL, 'none', 'tablet', 10, 10, 0, NULL);
  SELECT barcode, max_stock_level INTO bc, mx FROM public.pharmacy_items WHERE id = i1;
  IF bc IS NOT NULL OR mx IS NOT NULL THEN RAISE EXCEPTION 'old-style insert should leave barcode/max null'; END IF;
  -- named-args call with new params
  i2 := public.upsert_pharmacy_item(_id => NULL, _name => 'Beta', _generic_name => NULL, _brand_name => NULL, _strength => '5mg', _form => 'tablet',
    _hsn_code => NULL, _manufacturer => NULL, _schedule_class => 'none', _unit_of_measure => 'tablet', _pack_size => 10, _reorder_level => 5,
    _reorder_qty => 0, _shelf_location => NULL, _barcode => '8901234567890', _max_stock_level => 40);
  SELECT barcode, max_stock_level INTO bc, mx FROM public.pharmacy_items WHERE id = i2;
  IF bc <> '8901234567890' OR mx <> 40 THEN RAISE EXCEPTION 'new params not stored'; END IF;
  -- only one overload
  SELECT count(*) INTO n FROM pg_proc WHERE proname = 'upsert_pharmacy_item' AND pronamespace = 'public'::regnamespace;
  IF n <> 1 THEN RAISE EXCEPTION 'expected one upsert_pharmacy_item overload, found %', n; END IF;

  -- BARCODE_IN_USE: same normalised code (GTIN-14 form) on another item, on insert and update
  BEGIN
    PERFORM public.upsert_pharmacy_item(NULL, 'Gamma', NULL, NULL, NULL, 'tablet', NULL, NULL, 'none', 'tablet', 10, 0, 0, NULL, '08901234567890', NULL);
    RAISE EXCEPTION 'dup barcode should be refused';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'BARCODE_IN_USE' THEN RAISE EXCEPTION 'dup insert: unexpected %', SQLERRM; END IF; END;
  BEGIN
    PERFORM public.upsert_pharmacy_item(i1, 'Alpha', NULL, NULL, '10mg', 'tablet', NULL, NULL, 'none', 'tablet', 10, 10, 0, NULL, '8901234567890', NULL);
    RAISE EXCEPTION 'dup barcode on update should be refused';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'BARCODE_IN_USE' THEN RAISE EXCEPTION 'dup update: unexpected %', SQLERRM; END IF; END;
  -- a duplicate NAME is still DUPLICATE_ITEM
  BEGIN
    PERFORM public.upsert_pharmacy_item(NULL, 'Alpha', NULL, NULL, '10mg', 'tablet', NULL, NULL, 'none', 'tablet', 10, 0, 0, NULL, NULL, NULL);
    RAISE EXCEPTION 'dup name should be refused';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'DUPLICATE_ITEM' THEN RAISE EXCEPTION 'dup name: unexpected %', SQLERRM; END IF; END;
  -- invalid formats
  BEGIN
    PERFORM public.upsert_pharmacy_item(NULL, 'Delta', NULL, NULL, NULL, 'tablet', NULL, NULL, 'none', 'tablet', 10, 0, 0, NULL, 'ab c', NULL);
    RAISE EXCEPTION 'space should be refused';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'BARCODE_INVALID' THEN RAISE EXCEPTION 'space: unexpected %', SQLERRM; END IF; END;
  BEGIN
    PERFORM public.upsert_pharmacy_item(NULL, 'Delta', NULL, NULL, NULL, 'tablet', NULL, NULL, 'none', 'tablet', 10, 0, 0, NULL, 'abc', NULL);
    RAISE EXCEPTION 'too short should be refused';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'BARCODE_INVALID' THEN RAISE EXCEPTION 'short: unexpected %', SQLERRM; END IF; END;
  BEGIN
    PERFORM public.upsert_pharmacy_item(NULL, 'Delta', NULL, NULL, NULL, 'tablet', NULL, NULL, 'none', 'tablet', 10, 0, 0, NULL, 'abc#1234', NULL);
    RAISE EXCEPTION 'bad char should be refused';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'BARCODE_INVALID' THEN RAISE EXCEPTION 'char: unexpected %', SQLERRM; END IF; END;
  -- max below reorder / negative
  BEGIN
    PERFORM public.upsert_pharmacy_item(NULL, 'Delta', NULL, NULL, NULL, 'tablet', NULL, NULL, 'none', 'tablet', 10, 20, 0, NULL, NULL, 10);
    RAISE EXCEPTION 'max < reorder should be refused';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'MAX_BELOW_REORDER' THEN RAISE EXCEPTION 'max<reorder: unexpected %', SQLERRM; END IF; END;
  BEGIN
    PERFORM public.upsert_pharmacy_item(NULL, 'Delta', NULL, NULL, NULL, 'tablet', NULL, NULL, 'none', 'tablet', 10, 0, 0, NULL, NULL, -1);
    RAISE EXCEPTION 'negative max should be refused';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'MAX_INVALID' THEN RAISE EXCEPTION 'neg max: unexpected %', SQLERRM; END IF; END;
  -- raising reorder above a STORED max (max not re-sent) is refused too
  BEGIN
    PERFORM public.upsert_pharmacy_item(i2, 'Beta', NULL, NULL, '5mg', 'tablet', NULL, NULL, 'none', 'tablet', 10, 50, 0, NULL);
    RAISE EXCEPTION 'reorder above stored max should be refused';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'MAX_BELOW_REORDER' THEN RAISE EXCEPTION 'stored max: unexpected %', SQLERRM; END IF; END;

  -- update semantics: NULL keeps, '' / 0 clears
  PERFORM public.upsert_pharmacy_item(i2, 'Beta', NULL, NULL, '5mg', 'tablet', NULL, NULL, 'none', 'tablet', 10, 5, 0, NULL);
  SELECT barcode, max_stock_level INTO bc, mx FROM public.pharmacy_items WHERE id = i2;
  IF bc <> '8901234567890' OR mx <> 40 THEN RAISE EXCEPTION 'NULL params must keep barcode and max'; END IF;
  PERFORM public.upsert_pharmacy_item(i2, 'Beta', NULL, NULL, '5mg', 'tablet', NULL, NULL, 'none', 'tablet', 10, 5, 0, NULL, '', 0);
  SELECT barcode, max_stock_level INTO bc, mx FROM public.pharmacy_items WHERE id = i2;
  IF bc IS NOT NULL OR mx IS NOT NULL THEN RAISE EXCEPTION 'empty barcode / zero max must clear'; END IF;
  PERFORM public.upsert_pharmacy_item(i2, 'Beta', NULL, NULL, '5mg', 'tablet', NULL, NULL, 'none', 'tablet', 10, 5, 0, NULL, '  8901234567890 ', 40);
  SELECT barcode INTO bc FROM public.pharmacy_items WHERE id = i2;
  IF bc <> '8901234567890' THEN RAISE EXCEPTION 'barcode should be trimmed'; END IF;
  -- direct table writes cannot bypass the checks
  BEGIN
    UPDATE public.pharmacy_items SET max_stock_level = 1 WHERE id = i2;
    RAISE EXCEPTION 'table check should refuse max < reorder';
  EXCEPTION WHEN check_violation THEN NULL; END;
  RESET role;

  -- other clinic may reuse the same code
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, barcode) VALUES (d2, 'Other Clinic Beta', 'tablet', 10, '8901234567890') RETURNING id INTO i_other;

  -- ---- lookup ----
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, barcode, is_active) VALUES (d, 'Retired', 'tablet', 10, 'RET-0001', false) RETURNING id INTO i_old;
  PERFORM set_config('app.pharmacy_rpc', '1', true);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES
    (d, i2, 'LATE', today + 300, 12, 6, 30),
    (d, i2, 'SOON', today + 60, 10, 5, 15),
    (d, i2, 'EXPIRED', today - 3, 99, 5, 100);
  PERFORM set_config('app.pharmacy_rpc', '0', true);

  SET LOCAL role = 'authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SELECT * INTO r FROM public.lookup_pharmacy_item_by_barcode(d, '8901234567890');
  IF r.item_id IS DISTINCT FROM i2 OR r.sellable_qty <> 45 OR r.nearest_expiry <> today + 60 OR r.mrp <> 10 OR NOT r.is_active OR r.name <> 'Beta' THEN
    RAISE EXCEPTION 'lookup wrong: %', row_to_json(r);
  END IF;
  -- GTIN-14 form and lower-case alike
  SELECT count(*) INTO n FROM public.lookup_pharmacy_item_by_barcode(d, '08901234567890');
  IF n <> 1 THEN RAISE EXCEPTION 'GTIN-14 form should match, got %', n; END IF;
  SELECT count(*) INTO n FROM public.lookup_pharmacy_item_by_barcode(d, 'ret-0001');
  IF n <> 1 THEN RAISE EXCEPTION 'case-insensitive match failed'; END IF;
  -- inactive item is returned, flagged
  SELECT * INTO r FROM public.lookup_pharmacy_item_by_barcode(d, 'RET-0001');
  IF r.is_active OR r.sellable_qty <> 0 OR r.mrp IS NOT NULL OR r.nearest_expiry IS NOT NULL THEN RAISE EXCEPTION 'inactive item wrong: %', row_to_json(r); END IF;
  -- GS1 strings: human readable and raw (with FNC1), only the GTIN is used
  SELECT count(*) INTO n FROM public.lookup_pharmacy_item_by_barcode(d, '(01)08901234567890(17)261231(10)LOT42');
  IF n <> 1 THEN RAISE EXCEPTION 'GS1 human readable should match'; END IF;
  SELECT count(*) INTO n FROM public.lookup_pharmacy_item_by_barcode(d, '0108901234567890' || chr(29) || '1726123110LOT42');
  IF n <> 1 THEN RAISE EXCEPTION 'GS1 raw should match'; END IF;
  SELECT count(*) INTO n FROM public.lookup_pharmacy_item_by_barcode(d, '(01)09999999999994(17)261231');
  IF n <> 0 THEN RAISE EXCEPTION 'unknown GTIN should not match'; END IF;
  -- unknown / blank / NULL
  SELECT count(*) INTO n FROM public.lookup_pharmacy_item_by_barcode(d, 'NOPE-1234');
  IF n <> 0 THEN RAISE EXCEPTION 'unknown code should return nothing'; END IF;
  SELECT count(*) INTO n FROM public.lookup_pharmacy_item_by_barcode(d, '   ');
  IF n <> 0 THEN RAISE EXCEPTION 'blank should return nothing'; END IF;
  SELECT count(*) INTO n FROM public.lookup_pharmacy_item_by_barcode(d, NULL);
  IF n <> 0 THEN RAISE EXCEPTION 'NULL should return nothing'; END IF;
  -- asking for another clinic's id as owner returns nothing
  SELECT count(*) INTO n FROM public.lookup_pharmacy_item_by_barcode(d2, '8901234567890');
  IF n <> 0 THEN RAISE EXCEPTION 'owner must not see another clinic'; END IF;
  -- view-only staff can look up
  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_view, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.lookup_pharmacy_item_by_barcode(d, '8901234567890');
  IF n <> 1 THEN RAISE EXCEPTION 'view-only staff should look up'; END IF;
  -- stranger sees nothing
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.lookup_pharmacy_item_by_barcode(d, '8901234567890');
  IF n <> 0 THEN RAISE EXCEPTION 'stranger must see nothing'; END IF;
  RESET role;
  -- anon cannot execute
  BEGIN
    SET LOCAL role = 'anon';
    PERFORM * FROM public.lookup_pharmacy_item_by_barcode(d, '8901234567890');
    RESET role;
    RAISE EXCEPTION 'anon should not be able to execute lookup';
  EXCEPTION WHEN insufficient_privilege THEN RESET role; END;

  -- ---- suggested_order_qty / view columns ----
  -- i_off: max set, low  -> max - sellable.   i3: reorder_qty set, low.   i1 (Alpha): reorder 10, no qty -> max(1, level - sellable)
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, reorder_level, reorder_qty, max_stock_level) VALUES (d, 'MaxSet', 'tablet', 10, 20, 7, 100) RETURNING id INTO i_off;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, reorder_level, reorder_qty) VALUES (d, 'QtySet', 'tablet', 10, 20, 50) RETURNING id INTO i3;
  PERFORM set_config('app.pharmacy_rpc', '1', true);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES
    (d, i_off, 'M1', today + 100, 1, 1, 8),
    (d, i3, 'Q1', today + 100, 1, 1, 5),
    (d, i1, 'A1', today + 100, 1, 1, 4);
  PERFORM set_config('app.pharmacy_rpc', '0', true);

  SET LOCAL role = 'authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SELECT suggested_order_qty INTO q FROM public.pharmacy_stock_v WHERE item_id = i_off;
  IF q <> 92 THEN RAISE EXCEPTION 'max set: expected 92, got %', q; END IF;
  SELECT suggested_order_qty INTO q FROM public.pharmacy_stock_v WHERE item_id = i3;
  IF q <> 50 THEN RAISE EXCEPTION 'reorder_qty set: expected 50, got %', q; END IF;
  SELECT suggested_order_qty INTO q FROM public.pharmacy_stock_v WHERE item_id = i1;
  IF q <> 6 THEN RAISE EXCEPTION 'neither: expected 6, got %', q; END IF;
  SELECT suggested_order_qty INTO q FROM public.pharmacy_stock_v WHERE item_id = i2;
  IF q <> 0 THEN RAISE EXCEPTION 'not low: expected 0, got %', q; END IF;
  SELECT max_stock_level, barcode INTO mx, bc FROM public.pharmacy_stock_v WHERE item_id = i2;
  IF mx <> 40 OR bc <> '8901234567890' THEN RAISE EXCEPTION 'stock view barcode/max columns wrong'; END IF;
  SELECT max_stock_level, barcode INTO mx, bc FROM public.pharmacy_catalog_v WHERE id = i2;
  IF mx <> 40 OR bc <> '8901234567890' THEN RAISE EXCEPTION 'catalog view barcode/max columns wrong'; END IF;
  RESET role;
  -- low stock with sellable above max is clamped at 0 (reorder_level can't exceed max, so use a stock-less edge via update)
  UPDATE public.pharmacy_items SET reorder_level = 40 WHERE id = i2; -- max 40, sellable 45 -> not low
  SET LOCAL role = 'authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SELECT suggested_order_qty INTO q FROM public.pharmacy_stock_v WHERE item_id = i2;
  IF q <> 0 THEN RAISE EXCEPTION 'not low at 45 vs level 40: expected 0, got %', q; END IF;
  RESET role;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

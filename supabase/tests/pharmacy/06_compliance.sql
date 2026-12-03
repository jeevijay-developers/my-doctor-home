-- Pharmacy Module 6 (20261203140000): license alerts, H1/NDPS registers, inspection pack.
-- Rolled back; prints one 'pass' row per block. Needs Module 5 applied (pharmacy_sales / lines).
--   npx supabase db query --linked -f supabase/tests/pharmacy/06_compliance.sql
BEGIN;

-- 1. License alerts + license RPC ---------------------------------------------------------
DO $$
DECLARE
  d uuid := gen_random_uuid();
  d2 uuid := gen_random_uuid();
  n int;
  r record;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Compliance"}'::jsonb
  FROM unnest(ARRAY[d, d2]) AS u;

  -- Owner with no pharmacy_settings row: empty result, not an error.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.get_pharmacy_license_alerts(d);
  IF n <> 0 THEN RAISE EXCEPTION 'expected no alerts with no settings row, got %', n; END IF;

  -- Owner sets details through the RPC: 30 days -> alert, 90 days -> none.
  PERFORM public.set_pharmacy_license_details('DL-123', CURRENT_DATE + 30, 'REG-9', CURRENT_DATE + 90);
  SELECT count(*) INTO n FROM public.get_pharmacy_license_alerts(d);
  IF n <> 1 THEN RAISE EXCEPTION 'expected exactly 1 alert (license only), got %', n; END IF;
  SELECT * INTO r FROM public.get_pharmacy_license_alerts(d) WHERE kind = 'pharmacy_license';
  IF r.days_remaining <> 30 THEN RAISE EXCEPTION 'expected 30 days remaining, got %', r.days_remaining; END IF;

  -- Expired licence reports negative days.
  PERFORM public.set_pharmacy_license_details('DL-123', CURRENT_DATE - 2, 'REG-9', CURRENT_DATE - 1);
  SELECT count(*) INTO n FROM public.get_pharmacy_license_alerts(d);
  IF n <> 2 THEN RAISE EXCEPTION 'expected 2 alerts for expired dates, got %', n; END IF;

  -- Stranger: refused for another clinic's alerts.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d2, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM * FROM public.get_pharmacy_license_alerts(d);
    RAISE EXCEPTION 'stranger should not read license alerts';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- No-JWT caller is refused too (fail closed on NULL).
  PERFORM set_config('request.jwt.claims', '', true);
  BEGIN
    PERFORM public.set_pharmacy_license_details('X', NULL, NULL, NULL);
    RAISE EXCEPTION 'no-JWT caller should not set license details';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  -- Direct column check: the stranger did not alter the owner's row.
  SELECT count(*) INTO n FROM public.pharmacy_settings WHERE doctor_id = d AND pharmacy_license_number = 'DL-123';
  IF n <> 1 THEN RAISE EXCEPTION 'license details not stored'; END IF;
END $$;
SELECT 'pass: license alerts' AS result;

-- 2. Registers: returns, running balance, cross-tenant isolation ----------------------------
DO $$
DECLARE
  d1 uuid := gen_random_uuid();
  d2 uuid := gen_random_uuid();
  item1 uuid; item2 uuid;
  batch1 uuid; batch2 uuid;
  sale1 uuid; line1 uuid;
  n int;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Register"}'::jsonb
  FROM unnest(ARRAY[d1, d2]) AS u;

  INSERT INTO public.pharmacy_items (doctor_id, name, form, schedule_class, pack_size)
    VALUES (d1, 'Test NDPS Drug', 'tablet', 'ndps', 10) RETURNING id INTO item1;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, schedule_class, pack_size)
    VALUES (d2, 'Test NDPS Drug', 'tablet', 'ndps', 10) RETURNING id INTO item2;

  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d1, item1, 'B1', CURRENT_DATE + 365, 100, 50, 100) RETURNING id INTO batch1;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d2, item2, 'B1', CURRENT_DATE + 365, 100, 50, 100) RETURNING id INTO batch2;

  -- Clinic 1: dispense 10 then return 3 (return logged against the sale LINE, per Module 5).
  INSERT INTO public.pharmacy_sales (doctor_id, sale_type) VALUES (d1, 'otc') RETURNING id INTO sale1;
  INSERT INTO public.pharmacy_sale_lines (sale_id, item_id, batch_id, qty, unit_price, gst_rate, line_total)
    VALUES (sale1, item1, batch1, 10, 10, 5, 100) RETURNING id INTO line1;
  INSERT INTO public.pharmacy_stock_movements (doctor_id, batch_id, item_id, movement_type, qty_delta, reference_table, reference_id, created_at)
    VALUES (d1, batch1, item1, 'sale', -10, 'pharmacy_sales', sale1, now() - interval '1 minute');
  INSERT INTO public.pharmacy_stock_movements (doctor_id, batch_id, item_id, movement_type, qty_delta, reference_table, reference_id, created_at)
    VALUES (d1, batch1, item1, 'return_in', 3, 'pharmacy_sale_lines', line1, now());

  -- Clinic 2: dispense 5 only.
  INSERT INTO public.pharmacy_stock_movements (doctor_id, batch_id, item_id, movement_type, qty_delta, reference_table, reference_id)
    VALUES (d2, batch2, item2, 'sale', -5, 'pharmacy_sales', gen_random_uuid());

  -- Running balance: -10 then -7 (the return is in the ledger and counted).
  SELECT count(*) INTO n FROM public.pharmacy_ndps_register WHERE doctor_id = d1;
  IF n <> 2 THEN RAISE EXCEPTION 'clinic 1 expected 2 NDPS rows, got %', n; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_ndps_register WHERE doctor_id = d1 AND running_balance = -10 AND movement_type = 'sale';
  IF n <> 1 THEN RAISE EXCEPTION 'clinic 1 first balance wrong'; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_ndps_register WHERE doctor_id = d1 AND running_balance = -7 AND movement_type = 'return_in';
  IF n <> 1 THEN RAISE EXCEPTION 'clinic 1 final balance wrong (return not applied?)'; END IF;
  -- Clinic 2 is its own partition.
  SELECT count(*) INTO n FROM public.pharmacy_ndps_register WHERE doctor_id = d2 AND running_balance = -5;
  IF n <> 1 THEN RAISE EXCEPTION 'clinic 2 balance wrong (cross-tenant mix?)'; END IF;

  -- H1 register shows dispensing and the return when the item is H1.
  UPDATE public.pharmacy_items SET schedule_class = 'h1' WHERE id = item1;
  SELECT count(*) INTO n FROM public.pharmacy_h1_register WHERE sale_id = sale1 AND direction = 'returned' AND qty = 3;
  IF n <> 1 THEN RAISE EXCEPTION 'expected the return in the H1 register, got % rows', n; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_h1_register WHERE sale_id = sale1 AND direction = 'dispensed' AND qty = 10;
  IF n <> 1 THEN RAISE EXCEPTION 'expected the dispensing in the H1 register, got % rows', n; END IF;
  UPDATE public.pharmacy_items SET schedule_class = 'ndps' WHERE id = item1;

  -- Owner sees own rows only; a stranger sees nothing on either view.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.pharmacy_ndps_register WHERE doctor_id = d1;
  IF n <> 0 THEN RAISE EXCEPTION 'clinic 2 saw % of clinic 1 NDPS rows', n; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_ndps_register;
  IF n <> 1 THEN RAISE EXCEPTION 'clinic 2 expected its own 1 NDPS row, got %', n; END IF;
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.pharmacy_ndps_register WHERE doctor_id IN (d1, d2);
  IF n <> 0 THEN RAISE EXCEPTION 'stranger saw % NDPS rows', n; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_h1_register WHERE doctor_id IN (d1, d2);
  IF n <> 0 THEN RAISE EXCEPTION 'stranger saw % H1 rows', n; END IF;
  RESET ROLE;
END $$;
SELECT 'pass: h1/ndps registers, returns, cross-tenant isolation' AS result;

-- 3. get_inspection_pack ---------------------------------------------------------------------
DO $$
DECLARE
  d uuid := gen_random_uuid();
  item uuid; batch uuid;
  pack jsonb;
  n int;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (d, 'authenticated', 'authenticated', d::text || '@example.test', '{"full_name":"Dr Pack"}'::jsonb);

  INSERT INTO public.pharmacy_items (doctor_id, name, form, schedule_class, pack_size)
    VALUES (d, 'Pack NDPS', 'tablet', 'ndps', 10) RETURNING id INTO item;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, item, 'BP1', CURRENT_DATE + 365, 100, 50, 100) RETURNING id INTO batch;
  -- One movement 60 days ago (outside the window) and one today (inside).
  INSERT INTO public.pharmacy_stock_movements (doctor_id, batch_id, item_id, movement_type, qty_delta, reference_table, reference_id, created_at)
    VALUES (d, batch, item, 'sale', -4, 'pharmacy_sales', gen_random_uuid(), now() - interval '60 days');
  INSERT INTO public.pharmacy_stock_movements (doctor_id, batch_id, item_id, movement_type, qty_delta, reference_table, reference_id, created_at)
    VALUES (d, batch, item, 'sale', -1, 'pharmacy_sales', gen_random_uuid(), now());

  -- Invalid and too-wide ranges (checked before permission, so no JWT needed).
  BEGIN
    PERFORM public.get_inspection_pack(d, CURRENT_DATE, CURRENT_DATE - 1);
    RAISE EXCEPTION 'expected INVALID_DATE_RANGE';
  EXCEPTION WHEN sqlstate '22023' THEN
    IF SQLERRM <> 'INVALID_DATE_RANGE' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.get_inspection_pack(d, CURRENT_DATE - 400, CURRENT_DATE);
    RAISE EXCEPTION 'expected RANGE_TOO_WIDE';
  EXCEPTION WHEN sqlstate '22023' THEN
    IF SQLERRM <> 'RANGE_TOO_WIDE' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;

  -- Stranger is refused (raises, never an empty success).
  PERFORM set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.get_inspection_pack(d, CURRENT_DATE - 30, CURRENT_DATE);
    RAISE EXCEPTION 'expected PERMISSION_DENIED';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  -- No JWT at all is refused (NULL must fail closed).
  PERFORM set_config('request.jwt.claims', '', true);
  BEGIN
    PERFORM public.get_inspection_pack(d, CURRENT_DATE - 30, CURRENT_DATE);
    RAISE EXCEPTION 'expected PERMISSION_DENIED for no JWT';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- The clinic gets its pack; balance was computed over full history (-5, not -1).
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  pack := public.get_inspection_pack(d, CURRENT_DATE - 30, CURRENT_DATE);
  RESET ROLE;
  IF pack -> 'h1_register' IS NULL OR pack -> 'ndps_register' IS NULL
     OR pack -> 'stock_movements' IS NULL OR pack -> 'license_details' IS NULL THEN
    RAISE EXCEPTION 'pack is missing a key';
  END IF;
  IF jsonb_array_length(pack -> 'ndps_register') <> 1 THEN
    RAISE EXCEPTION 'expected 1 in-window NDPS row, got %', jsonb_array_length(pack -> 'ndps_register');
  END IF;
  IF (pack -> 'ndps_register' -> 0 ->> 'running_balance')::numeric <> -5 THEN
    RAISE EXCEPTION 'running balance must include pre-window history, got %', pack -> 'ndps_register' -> 0 ->> 'running_balance';
  END IF;

  SELECT count(*) INTO n FROM public.pharmacy_access_log WHERE doctor_id = d AND accessed_by = d;
  IF n <> 1 THEN RAISE EXCEPTION 'expected exactly 1 access-log row (refusals must not log), got %', n; END IF;

  -- Clients cannot write the access log directly.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    INSERT INTO public.pharmacy_access_log (doctor_id, accessed_by, from_date, to_date) VALUES (d, d, CURRENT_DATE, CURRENT_DATE);
    RAISE EXCEPTION 'direct access-log insert should be refused';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
END $$;
SELECT 'pass: get_inspection_pack validation, full-history balance, access log' AS result;

ROLLBACK;

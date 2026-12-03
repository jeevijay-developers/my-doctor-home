-- Pharmacy catalog list (20261203180000_pharmacy_catalog_list.sql): pharmacy_catalog_v values and
-- isolation, set_pharmacy_gst_rate_bulk rules. Rolled back; prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/08_catalog_list.sql
BEGIN;
DO $$
DECLARE
  d uuid := gen_random_uuid();        -- clinic owner
  d2 uuid := gen_random_uuid();       -- another clinic
  s_manage uuid := gen_random_uuid(); -- staff: pharmacy.view + pharmacy.manage
  s_view uuid := gen_random_uuid();   -- staff: pharmacy.view only
  stranger uuid := gen_random_uuid();
  i1 uuid; i2 uuid; i3 uuid; i_other uuid;
  r record;
  n int;
  v numeric;
  msg text;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Catalog"}'::jsonb
  FROM unnest(ARRAY[d, d2]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb
  FROM unnest(ARRAY[s_manage, s_view, stranger]) AS u;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (s_manage, d, 'Mgr', 'm-' || s_manage, '+1801' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"pharmacy.view": true, "pharmacy.manage": true}'::jsonb, d, 'active'),
         (s_view, d, 'Viewer', 'v-' || s_view, '+1802' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"pharmacy.view": true}'::jsonb, d, 'active');

  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, reorder_level) VALUES (d, 'Alpha 10', 'tablet', 10, 50) RETURNING id INTO i1;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, reorder_level) VALUES (d, 'Beta 20', 'tablet', 10, 0) RETURNING id INTO i2;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size) VALUES (d, 'Gamma 30', 'syrup', 1) RETURNING id INTO i3;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size) VALUES (d2, 'Other Clinic Item', 'tablet', 10) RETURNING id INTO i_other;

  -- i1: 20 sellable + 100 expired (expired must not count) -> stock 20 < reorder 50 -> low stock
  PERFORM set_config('app.pharmacy_rpc', '1', true);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
  VALUES (d, i1, 'OK1', current_date + 100, 10, 5, 20), (d, i1, 'OLD1', current_date - 1, 10, 5, 100);
  PERFORM set_config('app.pharmacy_rpc', '0', true);
  -- i2 has a rate today; i3 has only a future-dated rate
  INSERT INTO public.pharmacy_gst_rates (item_id, rate_percent, effective_from) VALUES (i2, 12, current_date - 5);
  INSERT INTO public.pharmacy_gst_rates (item_id, rate_percent, effective_from) VALUES (i3, 5, current_date + 30);

  -- ---- view values + isolation (as a real client so RLS applies) ----
  SET LOCAL role = 'authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.pharmacy_catalog_v;
  IF n <> 3 THEN RAISE EXCEPTION 'owner should see exactly its 3 items, saw %', n; END IF;
  SELECT * INTO r FROM public.pharmacy_catalog_v WHERE id = i1;
  IF r.stock_qty <> 20 OR NOT r.is_low_stock OR r.gst_rate IS NOT NULL THEN
    RAISE EXCEPTION 'i1 wrong: stock %, low %, gst %', r.stock_qty, r.is_low_stock, r.gst_rate;
  END IF;
  SELECT * INTO r FROM public.pharmacy_catalog_v WHERE id = i2;
  IF r.gst_rate <> 12 OR r.is_low_stock OR r.stock_qty <> 0 THEN RAISE EXCEPTION 'i2 wrong'; END IF;
  SELECT * INTO r FROM public.pharmacy_catalog_v WHERE id = i3;
  IF r.gst_rate IS NOT NULL THEN RAISE EXCEPTION 'future-dated rate must not show before its date'; END IF;
  PERFORM 1 FROM public.pharmacy_catalog_v WHERE id = i_other;
  IF FOUND THEN RAISE EXCEPTION 'another clinic item leaked through the view'; END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_view, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.pharmacy_catalog_v;
  IF n <> 3 THEN RAISE EXCEPTION 'view-only staff should see the clinic items, saw %', n; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.pharmacy_catalog_v;
  IF n <> 0 THEN RAISE EXCEPTION 'stranger must see nothing, saw %', n; END IF;
  RESET role;

  -- ---- bulk RPC ----
  -- stranger refused
  SET LOCAL role = 'authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.set_pharmacy_gst_rate_bulk(ARRAY[i1], 5, current_date);
    RAISE EXCEPTION 'stranger should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT IN ('PERMISSION_DENIED', 'ITEM_NOT_FOUND') THEN RAISE EXCEPTION 'stranger: unexpected %', SQLERRM; END IF;
  END;
  -- view-only staff refused
  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_view, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.set_pharmacy_gst_rate_bulk(ARRAY[i1], 5, current_date);
    RAISE EXCEPTION 'view-only staff should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'PERMISSION_DENIED' THEN RAISE EXCEPTION 'view-only: unexpected %', SQLERRM; END IF;
  END;
  RESET role;
  SELECT count(*) INTO n FROM public.pharmacy_gst_rates WHERE item_id = i1;
  IF n <> 0 THEN RAISE EXCEPTION 'refused calls must not write rates'; END IF;

  -- manage staff can set; i2 already 12% in force -> skipped; i1 + i3 change... i3 has a future rate
  -- dated after today, so a rate effective today is NOT after its open row -> whole call refused
  SET LOCAL role = 'authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_manage, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.set_pharmacy_gst_rate_bulk(ARRAY[i1, i3], 18, current_date);
    RAISE EXCEPTION 'rate dated before an item''s open rate must be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'EFFECTIVE_FROM_NOT_AFTER_CURRENT' THEN RAISE EXCEPTION 'expected EFFECTIVE_FROM_NOT_AFTER_CURRENT, got %', SQLERRM; END IF;
  END;
  RESET role;
  SELECT count(*) INTO n FROM public.pharmacy_gst_rates WHERE item_id = i1;
  IF n <> 0 THEN RAISE EXCEPTION 'all-or-nothing violated: i1 got a rate'; END IF;

  -- happy path: i1 (no rate) and i2 (12% -> 18% from tomorrow)
  SET LOCAL role = 'authenticated';
  n := public.set_pharmacy_gst_rate_bulk(ARRAY[i1, i2, i1], 18, current_date + 1);
  IF n <> 2 THEN RAISE EXCEPTION 'expected 2 changed (duplicates ignored), got %', n; END IF;
  RESET role;
  SELECT rate_percent INTO v FROM public.pharmacy_gst_rates WHERE item_id = i2 AND effective_to IS NULL;
  IF v <> 18 THEN RAISE EXCEPTION 'i2 open rate should be 18, got %', v; END IF;
  SELECT effective_to INTO r FROM public.pharmacy_gst_rates WHERE item_id = i2 AND rate_percent = 12;
  IF r.effective_to <> current_date THEN RAISE EXCEPTION 'old rate should close the day before the new one'; END IF;

  -- same rate again from a later date: nothing to do
  SET LOCAL role = 'authenticated';
  n := public.set_pharmacy_gst_rate_bulk(ARRAY[i1, i2], 18, current_date + 10);
  IF n <> 0 THEN RAISE EXCEPTION 'unchanged rate should be a no-op, got % changes', n; END IF;
  RESET role;

  -- validation
  SET LOCAL role = 'authenticated';
  FOREACH msg IN ARRAY ARRAY['RATE_INVALID', 'NO_ITEMS', 'ITEM_NOT_FOUND'] LOOP
    BEGIN
      IF msg = 'RATE_INVALID' THEN PERFORM public.set_pharmacy_gst_rate_bulk(ARRAY[i1], 7, current_date + 2);
      ELSIF msg = 'NO_ITEMS' THEN PERFORM public.set_pharmacy_gst_rate_bulk(ARRAY[]::uuid[], 5, current_date + 2);
      ELSE PERFORM public.set_pharmacy_gst_rate_bulk(ARRAY[i_other], 5, current_date + 2);
      END IF;
      RAISE EXCEPTION 'expected % but call succeeded', msg;
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM <> msg THEN RAISE EXCEPTION 'expected %, got %', msg, SQLERRM; END IF;
    END;
  END LOOP;
  RESET role;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

-- Pharmacy inventory (20261203190000): stock/batch views, summary RPC, expired write-off.
-- Rolled back; prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/09_inventory_views.sql
BEGIN;
DO $$
DECLARE
  d uuid := gen_random_uuid();
  d2 uuid := gen_random_uuid();
  s_manage uuid := gen_random_uuid();
  s_view uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  i1 uuid; i2 uuid; i3 uuid; i4 uuid; i_other uuid;
  b_ok uuid; b_old uuid; b_old2 uuid; b_zero_old uuid; b_other uuid;
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  r record; sm record; n int; v numeric;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Inv"}'::jsonb FROM unnest(ARRAY[d, d2]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb FROM unnest(ARRAY[s_manage, s_view, stranger]) AS u;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (s_manage, d, 'Mgr', 'm-' || s_manage, '+1901' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true, "pharmacy.manage": true}'::jsonb, d, 'active'),
         (s_view, d, 'Viewer', 'v-' || s_view, '+1902' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true}'::jsonb, d, 'active');

  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, reorder_level) VALUES (d, 'Alpha 10', 'tablet', 10, 50) RETURNING id INTO i1;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, reorder_level) VALUES (d, 'Beta 20', 'tablet', 10, 0) RETURNING id INTO i2;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size) VALUES (d, 'Never Stocked', 'syrup', 1) RETURNING id INTO i3;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, is_active) VALUES (d, 'Retired With Stock', 'tablet', 10, false) RETURNING id INTO i4;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size) VALUES (d2, 'Other Clinic', 'tablet', 10) RETURNING id INTO i_other;

  PERFORM set_config('app.pharmacy_rpc', '1', true);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, i1, 'OK1', today + 20, 10, 5, 20) RETURNING id INTO b_ok;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, i1, 'OLD1', today - 1, 10, 5, 100) RETURNING id INTO b_old;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, i2, 'OLD2', today - 40, 4, 2, 7) RETURNING id INTO b_old2;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, i2, 'EMPTYOLD', today - 5, 4, 2, 0) RETURNING id INTO b_zero_old;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, i4, 'RET1', today + 200, 8, 4, 3);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d2, i_other, 'X1', today - 3, 8, 4, 9) RETURNING id INTO b_other;
  PERFORM set_config('app.pharmacy_rpc', '0', true);

  -- ---- views (as a real client so RLS applies) ----
  SET LOCAL role = 'authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.pharmacy_stock_v;
  IF n <> 4 THEN RAISE EXCEPTION 'owner should see 4 stock rows (3 active + retired with stock), saw %', n; END IF;
  SELECT * INTO r FROM public.pharmacy_stock_v WHERE item_id = i1;
  IF r.sellable_qty <> 20 OR r.expired_qty <> 100 OR r.batch_count <> 2 OR NOT r.is_low_stock OR r.expiring_30_qty <> 20 OR r.expiring_90_qty <> 20
     OR r.nearest_expiry <> today + 20 OR r.value_mrp <> 200 OR r.value_cost <> 100 OR r.expired_value_cost <> 500 THEN
    RAISE EXCEPTION 'i1 wrong: %', row_to_json(r);
  END IF;
  SELECT * INTO r FROM public.pharmacy_stock_v WHERE item_id = i2;
  IF r.sellable_qty <> 0 OR r.expired_qty <> 7 OR r.batch_count <> 1 OR r.is_low_stock OR NOT r.is_out_of_stock THEN RAISE EXCEPTION 'i2 wrong: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.pharmacy_stock_v WHERE item_id = i3;
  IF r.is_out_of_stock OR r.has_batches THEN RAISE EXCEPTION 'never-stocked item must not count as out of stock'; END IF;
  SELECT * INTO r FROM public.pharmacy_stock_v WHERE item_id = i4;
  IF r.is_active OR r.sellable_qty <> 3 THEN RAISE EXCEPTION 'inactive item with stock must stay visible'; END IF;
  PERFORM 1 FROM public.pharmacy_stock_v WHERE item_id = i_other;
  IF FOUND THEN RAISE EXCEPTION 'another clinic leaked through pharmacy_stock_v'; END IF;
  PERFORM 1 FROM public.pharmacy_batches_v WHERE id = b_other;
  IF FOUND THEN RAISE EXCEPTION 'another clinic leaked through pharmacy_batches_v'; END IF;
  SELECT * INTO r FROM public.pharmacy_batches_v WHERE id = b_old;
  IF r.expiry_status <> 'expired' OR r.days_to_expiry <> -1 OR r.item_name <> 'Alpha 10' THEN RAISE EXCEPTION 'batch view wrong: %', row_to_json(r); END IF;
  SELECT * INTO r FROM public.pharmacy_batches_v WHERE id = b_ok;
  IF r.expiry_status <> 'critical' THEN RAISE EXCEPTION 'batch within 30 days should be critical'; END IF;

  -- ---- summary ----
  SELECT * INTO sm FROM public.get_inventory_summary(d);
  IF sm.stocked_items <> 2 OR sm.low_stock_items <> 1 OR sm.out_of_stock_items <> 1 OR sm.expiring_30_batches <> 1 OR sm.expiring_30_qty <> 20
     OR sm.expired_batches <> 2 OR sm.expired_qty <> 107 OR sm.expired_value_cost <> 514 OR sm.value_mrp <> 224 OR sm.value_cost <> 112 THEN
    RAISE EXCEPTION 'summary wrong: %', row_to_json(sm);
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_view, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.pharmacy_stock_v;
  IF n <> 4 THEN RAISE EXCEPTION 'view-only staff should read the clinic stock, saw %', n; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.pharmacy_stock_v;
  IF n <> 0 THEN RAISE EXCEPTION 'stranger must see nothing, saw %', n; END IF;
  SELECT * INTO sm FROM public.get_inventory_summary(d);
  IF sm.stocked_items <> 0 OR sm.value_mrp <> 0 THEN RAISE EXCEPTION 'stranger must get an empty summary'; END IF;
  RESET role;

  -- ---- write-off: refusals ----
  SET LOCAL role = 'authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  BEGIN PERFORM public.write_off_expired_stock(ARRAY[b_old]); RAISE EXCEPTION 'stranger should be refused';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'FORBIDDEN' THEN RAISE EXCEPTION 'stranger: unexpected %', SQLERRM; END IF; END;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_view, 'role', 'authenticated')::text, true);
  BEGIN PERFORM public.write_off_expired_stock(ARRAY[b_old]); RAISE EXCEPTION 'view-only should be refused';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'FORBIDDEN' THEN RAISE EXCEPTION 'view-only: unexpected %', SQLERRM; END IF; END;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  BEGIN PERFORM public.write_off_expired_stock(ARRAY[b_old, b_other]); RAISE EXCEPTION 'another clinic batch should be refused';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'FORBIDDEN' THEN RAISE EXCEPTION 'cross clinic: unexpected %', SQLERRM; END IF; END;
  BEGIN PERFORM public.write_off_expired_stock(ARRAY[b_old, b_ok]); RAISE EXCEPTION 'a live batch should be refused';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'NOT_EXPIRED' THEN RAISE EXCEPTION 'live batch: unexpected %', SQLERRM; END IF; END;
  BEGIN PERFORM public.write_off_expired_stock(ARRAY[]::uuid[]); RAISE EXCEPTION 'empty should be refused';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'PAYLOAD_INVALID' THEN RAISE EXCEPTION 'empty: unexpected %', SQLERRM; END IF; END;
  BEGIN PERFORM public.write_off_expired_stock(ARRAY[gen_random_uuid()]); RAISE EXCEPTION 'unknown id should be refused';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'BATCH_NOT_FOUND' THEN RAISE EXCEPTION 'unknown: unexpected %', SQLERRM; END IF; END;
  RESET role;
  SELECT stock_qty INTO v FROM public.pharmacy_batches WHERE id = b_old;
  IF v <> 100 THEN RAISE EXCEPTION 'refused write-offs must not change stock (all or nothing), stock %', v; END IF;

  -- ---- write-off: happy path (staff with manage; duplicates ignored; empty batch is a no-op) ----
  SET LOCAL role = 'authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_manage, 'role', 'authenticated')::text, true);
  n := public.write_off_expired_stock(ARRAY[b_old, b_old, b_old2, b_zero_old], 'Quarterly clean-up');
  RESET role;
  IF n <> 2 THEN RAISE EXCEPTION 'expected 2 batches written off, got %', n; END IF;
  SELECT sum(stock_qty) INTO v FROM public.pharmacy_batches WHERE id IN (b_old, b_old2, b_zero_old);
  IF v <> 0 THEN RAISE EXCEPTION 'written-off stock should be zero'; END IF;
  SELECT count(*), sum(qty_delta) INTO n, v FROM public.pharmacy_stock_movements WHERE movement_type = 'expiry_writeoff' AND doctor_id = d;
  IF n <> 2 OR v <> -107 THEN RAISE EXCEPTION 'write-off movements wrong: % rows, % qty', n, v; END IF;
  PERFORM 1 FROM public.pharmacy_stock_movements WHERE batch_id = b_old AND reason = 'Quarterly clean-up' AND created_by = s_manage;
  IF NOT FOUND THEN RAISE EXCEPTION 'movement should carry the reason and the actor'; END IF;
  -- running it again changes nothing
  SET LOCAL role = 'authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  n := public.write_off_expired_stock(ARRAY[b_old, b_old2]);
  IF n <> 0 THEN RAISE EXCEPTION 'second write-off should be a no-op, got %', n; END IF;
  RESET role;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

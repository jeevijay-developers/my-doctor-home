-- Pharmacy Module 3: inventory/batch/stock tests. Rolled back; prints 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/03_inventory.sql
BEGIN;
DO $$
DECLARE
  d  uuid := gen_random_uuid();
  d2 uuid := gen_random_uuid();
  item_a uuid;
  item_b uuid;
  n int;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Pharmacy"}'::jsonb
  FROM unnest(ARRAY[d, d2]) AS u;

  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, reorder_level)
  VALUES (d, 'Paracetamol 500mg', 'tablet', 10, 50)
  RETURNING id INTO item_a;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, reorder_level)
  VALUES (d2, 'Paracetamol 500mg', 'tablet', 10, 50)
  RETURNING id INTO item_b;

  -- Clinic d can see only its own batch, not d2's.
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
  VALUES (d, item_a, 'BATCH-D1', current_date + 180, 50, 30, 100);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
  VALUES (d2, item_b, 'BATCH-D2', current_date + 180, 50, 30, 100);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL role = 'authenticated';  -- RLS is bypassed for the superuser, so test as a real client
  SELECT count(*) INTO n FROM public.pharmacy_batches;
  RESET role;
  IF n <> 1 THEN RAISE EXCEPTION 'clinic isolation leaked: saw % batches, expected 1', n; END IF;

  -- Direct client UPDATE of stock_qty must be refused.
  BEGIN
    UPDATE public.pharmacy_batches SET stock_qty = 999 WHERE doctor_id = d;
    RAISE EXCEPTION 'direct stock_qty update should have been blocked';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'STOCK_QTY_LOCKED' THEN
      RAISE EXCEPTION 'wrong error for blocked stock update: %', SQLERRM;
    END IF;
  END;

  -- Sellable view: expired excluded, expiry-day included.
  DECLARE
    batch_expired uuid;
    batch_today uuid;
  BEGIN
    INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, item_a, 'BATCH-EXPIRED', current_date - 1, 50, 30, 10)
    RETURNING id INTO batch_expired;
    INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, item_a, 'BATCH-TODAY', current_date, 50, 30, 10)
    RETURNING id INTO batch_today;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
    SELECT count(*) INTO n FROM public.pharmacy_sellable_batches WHERE id = batch_expired;
    IF n <> 0 THEN RAISE EXCEPTION 'expired batch leaked into sellable view'; END IF;
    SELECT count(*) INTO n FROM public.pharmacy_sellable_batches WHERE id = batch_today;
    IF n <> 1 THEN RAISE EXCEPTION 'batch expiring today should still be sellable'; END IF;
  END;

  -- upsert_pharmacy_batch_from_grn_line
  DECLARE
    v_batch_id uuid;
    v_stock numeric;
  BEGIN
    BEGIN
      PERFORM public.upsert_pharmacy_batch_from_grn_line(
        d, item_a, 'BATCH-NEW', current_date + 90, NULL, 60, 40, 20, NULL, NULL);
      RAISE EXCEPTION 'upsert_pharmacy_batch_from_grn_line should require app.pharmacy_rpc flag';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'INTERNAL_RPC_ONLY' THEN RAISE EXCEPTION 'wrong refusal: %', SQLERRM; END IF;
    END;

    PERFORM set_config('app.pharmacy_rpc', '1', true);
    v_batch_id := public.upsert_pharmacy_batch_from_grn_line(
      d, item_a, 'BATCH-NEW', current_date + 90, NULL, 60, 40, 20, NULL, NULL);
    SELECT stock_qty INTO v_stock FROM public.pharmacy_batches WHERE id = v_batch_id;
    IF v_stock <> 20 THEN RAISE EXCEPTION 'new batch stock wrong: %', v_stock; END IF;

    PERFORM public.upsert_pharmacy_batch_from_grn_line(
      d, item_a, 'BATCH-NEW', current_date + 90, NULL, 60, 40, 15, NULL, NULL);
    SELECT stock_qty INTO v_stock FROM public.pharmacy_batches WHERE id = v_batch_id;
    IF v_stock <> 35 THEN RAISE EXCEPTION 'repeat GRN did not increment correctly: %', v_stock; END IF;

    SELECT count(*) INTO n FROM public.pharmacy_stock_movements
      WHERE batch_id = v_batch_id AND movement_type = 'grn_receipt';
    IF n <> 2 THEN RAISE EXCEPTION 'expected 2 grn_receipt movements, got %', n; END IF;

    PERFORM set_config('app.pharmacy_rpc', '0', true);
  END;

  -- adjust_stock
  DECLARE
    batch_for_adjust uuid;
  BEGIN
    INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, item_a, 'BATCH-ADJ', current_date + 60, 50, 30, 10)
    RETURNING id INTO batch_for_adjust;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);

    BEGIN
      PERFORM public.adjust_stock(batch_for_adjust, -1, '');
      RAISE EXCEPTION 'empty reason should have been refused';
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM <> 'REASON_REQUIRED' THEN RAISE EXCEPTION 'wrong refusal: %', SQLERRM; END IF;
    END;

    BEGIN
      PERFORM public.adjust_stock(batch_for_adjust, -50, 'stocktake correction');
      RAISE EXCEPTION 'over-reduction should have been refused';
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM <> 'INSUFFICIENT_STOCK' THEN RAISE EXCEPTION 'wrong refusal: %', SQLERRM; END IF;
    END;

    -- A stranger (another clinic's owner) is refused.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', d2, 'role', 'authenticated')::text, true);
    BEGIN
      PERFORM public.adjust_stock(batch_for_adjust, -1, 'not mine');
      RAISE EXCEPTION 'stranger adjust should have been refused';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'FORBIDDEN' THEN RAISE EXCEPTION 'wrong refusal: %', SQLERRM; END IF;
    END;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);

    PERFORM public.adjust_stock(batch_for_adjust, -3, 'damaged in storage');
    SELECT stock_qty INTO n FROM public.pharmacy_batches WHERE id = batch_for_adjust;
    IF n <> 7 THEN RAISE EXCEPTION 'adjust_stock did not apply correctly: %', n; END IF;
  END;

  -- consume_stock
  DECLARE
    batch_tiny uuid;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
    INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, item_a, 'BATCH-TINY', current_date + 60, 50, 30, 5)
    RETURNING id INTO batch_tiny;

    BEGIN
      PERFORM public.consume_stock(batch_tiny, 10, 'sale', 'pharmacy_sales', gen_random_uuid());
      RAISE EXCEPTION 'over-consumption should have been refused by consume_stock';
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM <> 'INSUFFICIENT_STOCK' THEN RAISE EXCEPTION 'wrong refusal: %', SQLERRM; END IF;
    END;

    -- Belt-and-suspenders: the table's own CHECK refuses negative stock even with the flag set.
    PERFORM set_config('app.pharmacy_rpc', '1', true);
    BEGIN
      UPDATE public.pharmacy_batches SET stock_qty = -1 WHERE id = batch_tiny;
      RAISE EXCEPTION 'negative stock_qty should violate the CHECK constraint';
    EXCEPTION WHEN check_violation THEN
      NULL;
    END;
    PERFORM set_config('app.pharmacy_rpc', '0', true);

    PERFORM public.consume_stock(batch_tiny, 2, 'sale', 'pharmacy_sales', gen_random_uuid());
    SELECT stock_qty INTO n FROM public.pharmacy_batches WHERE id = batch_tiny;
    IF n <> 3 THEN RAISE EXCEPTION 'consume_stock sale did not decrement correctly: %', n; END IF;
    SELECT qty_delta INTO n FROM public.pharmacy_stock_movements
      WHERE batch_id = batch_tiny AND movement_type = 'sale' ORDER BY created_at DESC LIMIT 1;
    IF n <> -2 THEN RAISE EXCEPTION 'sale movement sign wrong: %', n; END IF;

    PERFORM public.consume_stock(batch_tiny, 1, 'return_in', 'pharmacy_sale_lines', gen_random_uuid());
    SELECT stock_qty INTO n FROM public.pharmacy_batches WHERE id = batch_tiny;
    IF n <> 4 THEN RAISE EXCEPTION 'consume_stock return_in did not increment correctly: %', n; END IF;

    -- A stranger is refused.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', d2, 'role', 'authenticated')::text, true);
    BEGIN
      PERFORM public.consume_stock(batch_tiny, 1, 'sale', 'pharmacy_sales', gen_random_uuid());
      RAISE EXCEPTION 'stranger consume should have been refused';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'FORBIDDEN' THEN RAISE EXCEPTION 'wrong refusal: %', SQLERRM; END IF;
    END;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  END;

  -- get_fefo_batches
  DECLARE
    item_fefo uuid;
    batch_far uuid; batch_near uuid; batch_mid uuid;
    fefo_rows record;
    fefo_batch_ids uuid[] := '{}';
    fefo_qtys numeric[] := '{}';
  BEGIN
    INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, reorder_level)
    VALUES (d, 'Amoxicillin 250mg', 'capsule', 10, 20)
    RETURNING id INTO item_fefo;

    BEGIN
      PERFORM public.get_fefo_batches(item_fefo, 5);
      RAISE EXCEPTION 'get_fefo_batches should refuse with no stock';
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM <> 'INSUFFICIENT_STOCK' THEN RAISE EXCEPTION 'wrong refusal: %', SQLERRM; END IF;
    END;

    -- Three batches inserted out of expiry order, two sharing the same expiry date.
    INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty, created_at)
    VALUES (d, item_fefo, 'FEFO-FAR', current_date + 200, 100, 60, 10, now() + interval '2 seconds')
    RETURNING id INTO batch_far;
    INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty, created_at)
    VALUES (d, item_fefo, 'FEFO-NEAR-1', current_date + 30, 100, 60, 4, now() + interval '1 second')
    RETURNING id INTO batch_near;
    INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty, created_at)
    VALUES (d, item_fefo, 'FEFO-NEAR-2', current_date + 30, 100, 60, 3, now())
    RETURNING id INTO batch_mid;
    -- NEAR-1 and NEAR-2 share expiry_date; NEAR-2 has the earlier created_at, so it goes first.

    FOR fefo_rows IN SELECT * FROM public.get_fefo_batches(item_fefo, 12) LOOP
      fefo_batch_ids := array_append(fefo_batch_ids, fefo_rows.batch_id);
      fefo_qtys := array_append(fefo_qtys, fefo_rows.available_qty);
    END LOOP;

    IF fefo_batch_ids <> ARRAY[batch_mid, batch_near, batch_far] THEN
      RAISE EXCEPTION 'FEFO order wrong: %', fefo_batch_ids;
    END IF;
    IF fefo_qtys <> ARRAY[3, 4, 5]::numeric[] THEN
      RAISE EXCEPTION 'FEFO split quantities wrong: %', fefo_qtys;
    END IF;
  END;

  -- get_reorder_alerts
  DECLARE
    item_low uuid;
    item_ok uuid;
  BEGIN
    INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, reorder_level, reorder_qty)
    VALUES (d, 'Low Stock Item', 'tablet', 10, 50, 100)
    RETURNING id INTO item_low;
    INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, reorder_level, reorder_qty)
    VALUES (d, 'OK Stock Item', 'tablet', 10, 50, 100)
    RETURNING id INTO item_ok;

    INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, item_low, 'LOW-B1', current_date + 90, 50, 30, 10);
    INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, item_ok, 'OK-B1', current_date + 90, 50, 30, 80);

    SELECT count(*) INTO n FROM public.get_reorder_alerts(d) WHERE item_id = item_low;
    IF n <> 1 THEN RAISE EXCEPTION 'low-stock item not flagged'; END IF;
    SELECT count(*) INTO n FROM public.get_reorder_alerts(d) WHERE item_id = item_ok;
    IF n <> 0 THEN RAISE EXCEPTION 'ok-stock item incorrectly flagged'; END IF;
  END;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

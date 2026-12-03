-- Pharmacy IST day (20261204090000_pharmacy_ist_today.sql). Rolled back; prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/10_ist_today.sql
BEGIN;
DO $$
DECLARE
  d uuid := gen_random_uuid();
  i1 uuid;
  b_today uuid; b_yday uuid;
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  n int; q numeric; def text; o text;
BEGIN
  IF public.pharmacy_today() IS DISTINCT FROM today THEN RAISE EXCEPTION 'pharmacy_today is not the IST date'; END IF;
  IF NOT has_function_privilege('authenticated', 'public.pharmacy_today()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.pharmacy_today()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.pharmacy_today()', 'EXECUTE') THEN
    RAISE EXCEPTION 'pharmacy_today grants wrong';
  END IF;

  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (d, 'authenticated', 'authenticated', d::text || '@example.test', '{"full_name":"Dr Ist"}'::jsonb);
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, reorder_level) VALUES (d, 'Ist Item', 'tablet', 10, 0) RETURNING id INTO i1;
  PERFORM set_config('app.pharmacy_rpc', '1', true);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, i1, 'TODAY', today, 10, 5, 4) RETURNING id INTO b_today;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, i1, 'YDAY', today - 1, 10, 5, 6) RETURNING id INTO b_yday;
  PERFORM set_config('app.pharmacy_rpc', '0', true);

  -- sellable view: expiring today yes, yesterday no
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sellable_batches WHERE id = b_today) THEN RAISE EXCEPTION 'batch expiring today must be sellable'; END IF;
  IF EXISTS (SELECT 1 FROM public.pharmacy_sellable_batches WHERE id = b_yday) THEN RAISE EXCEPTION 'batch expired yesterday must not be sellable'; END IF;
  -- FEFO picks only the sellable one and refuses to use the expired stock
  SELECT count(*) INTO n FROM public.get_fefo_batches(i1, 4);
  IF n <> 1 THEN RAISE EXCEPTION 'fefo should pick 1 batch, got %', n; END IF;
  BEGIN
    PERFORM * FROM public.get_fefo_batches(i1, 5);
    RAISE EXCEPTION 'fefo must not cover 5 with expired stock';
  EXCEPTION WHEN check_violation THEN NULL; END;
  -- catalog view and stock/batch views agree
  SELECT stock_qty INTO q FROM public.pharmacy_catalog_v WHERE id = i1;
  IF q <> 4 THEN RAISE EXCEPTION 'catalog sellable stock should be 4, got %', q; END IF;
  SELECT sellable_qty INTO q FROM public.pharmacy_stock_v WHERE item_id = i1;
  IF q <> 4 THEN RAISE EXCEPTION 'stock_v sellable should be 4, got %', q; END IF;
  SELECT expired_qty INTO q FROM public.pharmacy_stock_v WHERE item_id = i1;
  IF q <> 6 THEN RAISE EXCEPTION 'stock_v expired should be 6, got %', q; END IF;
  IF (SELECT expiry_status FROM public.pharmacy_batches_v WHERE id = b_today) <> 'critical'
     OR (SELECT expiry_status FROM public.pharmacy_batches_v WHERE id = b_yday) <> 'expired'
     OR (SELECT days_to_expiry FROM public.pharmacy_batches_v WHERE id = b_today) <> 0 THEN
    RAISE EXCEPTION 'batches_v statuses wrong';
  END IF;

  -- default GST date is the IST day (default expression of the argument)
  SELECT pg_get_function_arguments('public.get_pharmacy_item_gst_rate(uuid,date)'::regprocedure) INTO def;
  IF def NOT ILIKE '%pharmacy_today()%' THEN RAISE EXCEPTION 'gst default not pharmacy_today: %', def; END IF;

  -- no replaced object still mentions current_date
  FOREACH o IN ARRAY ARRAY['pharmacy_sellable_batches','pharmacy_catalog_v','pharmacy_stock_v','pharmacy_batches_v'] LOOP
    IF pg_get_viewdef(('public.' || o)::regclass) ~* 'current_date' THEN RAISE EXCEPTION '% still uses current_date', o; END IF;
  END LOOP;
  FOREACH o IN ARRAY ARRAY['public.pharmacy_sale_add_lines(uuid,uuid,jsonb)','public.get_pharmacy_license_alerts(uuid)',
                           'public.get_fefo_batches(uuid,numeric)','public.get_pharmacy_item_gst_rate(uuid,date)'] LOOP
    IF pg_get_functiondef(o::regprocedure) ~* 'current_date' THEN RAISE EXCEPTION '% still uses current_date', o; END IF;
  END LOOP;
  IF pg_get_functiondef('public.pharmacy_sale_add_lines(uuid,uuid,jsonb)'::regprocedure) NOT ILIKE '%pharmacy_today()%' THEN
    RAISE EXCEPTION 'sale_add_lines does not use pharmacy_today';
  END IF;
  IF pg_get_functiondef('public.get_pharmacy_license_alerts(uuid)'::regprocedure) NOT ILIKE '%pharmacy_today()%' THEN
    RAISE EXCEPTION 'license alerts do not use pharmacy_today';
  END IF;
  IF pg_get_viewdef('public.pharmacy_sellable_batches'::regclass) NOT ILIKE '%pharmacy_today()%' THEN
    RAISE EXCEPTION 'sellable view does not use pharmacy_today';
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

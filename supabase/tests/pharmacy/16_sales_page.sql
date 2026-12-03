-- Pharmacy Sales page RPCs (20261204140000). Rolled back; prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/16_sales_page.sql
BEGIN;

CREATE FUNCTION pg_temp.clear() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
END $f$;
CREATE FUNCTION pg_temp.act(uid uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN uid IS NULL THEN '' ELSE json_build_object('sub', uid, 'role', 'authenticated')::text END, true);
  PERFORM set_config('request.jwt.claim.sub', COALESCE(uid::text, ''), true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END $f$;
CREATE FUNCTION pg_temp.jq(uid uuid, stmt text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.act(uid); EXECUTE stmt INTO r; PERFORM pg_temp.clear(); RETURN r;
END $f$;
CREATE FUNCTION pg_temp.err(uid uuid, stmt text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    PERFORM pg_temp.act(uid); EXECUTE stmt; PERFORM pg_temp.clear(); RETURN 'NO_ERROR';
  EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.clear(); RETURN SQLERRM;
  END;
END $f$;

DO $$
DECLARE
  d uuid := gen_random_uuid();
  d2 uuid := gen_random_uuid();
  s_sell uuid := gen_random_uuid();
  s_view uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  iA uuid; iB uuid; bA uuid; bA2 uuid; bB uuid;
  sale1 uuid; sale2 uuid; line1 uuid;
  r jsonb; msg text;
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Sales"}'::jsonb FROM unnest(ARRAY[d, d2]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb FROM unnest(ARRAY[s_sell, s_view, stranger]) AS u;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (s_sell, d, 'Seller', 's-' || s_sell, '+1921' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true, "pharmacy.dispense": true}'::jsonb, d, 'active'),
         (s_view, d, 'Viewer', 'v-' || s_view, '+1922' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true}'::jsonb, d, 'active');

  INSERT INTO public.pharmacy_items (doctor_id, name, strength, form, pack_size) VALUES (d, 'Alpha', '10mg', 'tablet', 10) RETURNING id INTO iA;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size) VALUES (d, 'Beta', 'syrup', 1) RETURNING id INTO iB;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, iA, 'A1', today + 10, 20, 5, 6) RETURNING id INTO bA;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, iA, 'A2', today + 400, 30, 5, 100) RETURNING id INTO bA2;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, iB, 'B1', today + 400, 50, 20, 3) RETURNING id INTO bB;
  INSERT INTO public.pharmacy_gst_rates (item_id, rate_percent, effective_from) SELECT id, 12, '2000-01-01' FROM public.pharmacy_items WHERE doctor_id = d;

  -- ---- preview: FEFO across two batches, priced like the real sale ----
  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_sale_preview(%L, %L::jsonb)', d, jsonb_build_array(jsonb_build_object('item_id', iA, 'qty', 8))));
  IF (r->>'all_ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'preview should be ok: %', r; END IF;
  -- 6 from A1 (20/10 each = 12.00) + 2 from A2 (30/10 each = 6.00) = 18.00
  IF (r->>'total')::numeric <> 18 THEN RAISE EXCEPTION 'preview total expected 18, got %', r->>'total'; END IF;
  IF jsonb_array_length(r->'lines'->0->'batches') <> 2 THEN RAISE EXCEPTION 'two batches expected: %', r; END IF;
  -- GST extracted at 12%: 12.00*12/112 = 1.29 (round) + 6.00*12/112 = 0.64
  IF (r->>'gst_total')::numeric <> 1.93 THEN RAISE EXCEPTION 'gst expected 1.93, got %', r->>'gst_total'; END IF;

  -- insufficient stock reported per line, not thrown
  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_sale_preview(%L, %L::jsonb)', d, jsonb_build_array(jsonb_build_object('item_id', iB, 'qty', 9))));
  IF r->'lines'->0->>'error' <> 'INSUFFICIENT_STOCK' OR (r->>'all_ok')::boolean THEN RAISE EXCEPTION 'expected INSUFFICIENT_STOCK: %', r; END IF;
  IF (r->'lines'->0->>'sellable_qty')::numeric <> 3 THEN RAISE EXCEPTION 'sellable 3 expected: %', r; END IF;

  -- preview == real sale
  PERFORM pg_temp.act(d);
  SELECT public.create_otc_sale(NULL, jsonb_build_array(jsonb_build_object('item_id', iA, 'qty', 8)), NULL, NULL) INTO sale1;
  PERFORM pg_temp.clear();
  IF (SELECT total_amount FROM public.pharmacy_sales WHERE id = sale1) <> 18 THEN RAISE EXCEPTION 'real sale differs from preview'; END IF;
  IF (SELECT payment_status FROM public.pharmacy_sales WHERE id = sale1) <> 'unpaid' THEN RAISE EXCEPTION 'pay later sale should be unpaid'; END IF;

  -- permissions
  IF pg_temp.err(s_view, format('SELECT public.get_pharmacy_sale_preview(%L, %L::jsonb)', d, '[]')) NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'viewer must not preview'; END IF;
  IF pg_temp.err(stranger, format('SELECT public.get_pharmacy_sale_preview(%L, %L::jsonb)', d, '[]')) NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'stranger must not preview'; END IF;
  IF pg_temp.err(d2, format('SELECT public.get_pharmacy_sale_preview(%L, %L::jsonb)', d, '[]')) NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'other clinic must not preview'; END IF;
  IF pg_temp.err(NULL, format('SELECT public.get_pharmacy_sale_preview(%L, %L::jsonb)', d, '[]')) NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'anonymous must not preview'; END IF;

  -- ---- list ----
  r := pg_temp.jq(s_view, format('SELECT public.get_pharmacy_sales_page(%L)', d));
  IF (r->>'total')::int <> 1 OR (r->>'unpaid_count')::int <> 1 OR (r->>'unpaid_amount')::numeric <> 18 THEN RAISE EXCEPTION 'list totals wrong: %', r; END IF;
  IF jsonb_array_length(r->'rows') <> 1 OR (r->'rows'->0->>'line_count')::int <> 2 THEN RAISE EXCEPTION 'list row wrong: %', r; END IF;
  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_sales_page(%L, %L)', d, 'alpha'));
  IF (r->>'total')::int <> 1 THEN RAISE EXCEPTION 'search by item name failed: %', r; END IF;
  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_sales_page(%L, %L)', d, 'zzzz'));
  IF (r->>'total')::int <> 0 THEN RAISE EXCEPTION 'search should find nothing'; END IF;
  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_sales_page(%L, NULL, %L)', d, 'paid'));
  IF (r->>'total')::int <> 0 THEN RAISE EXCEPTION 'status filter failed'; END IF;
  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_sales_page(%L, %L)', d, '%'));
  IF (r->>'total')::int <> 0 THEN RAISE EXCEPTION 'percent must be literal'; END IF;
  IF pg_temp.err(d, format('SELECT public.get_pharmacy_sales_page(%L, NULL, %L)', d, 'bogus')) NOT LIKE '%INVALID_STATUS%' THEN RAISE EXCEPTION 'bad status accepted'; END IF;
  IF pg_temp.err(stranger, format('SELECT public.get_pharmacy_sales_page(%L)', d)) NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'stranger must not list'; END IF;
  IF pg_temp.err(d2, format('SELECT public.get_pharmacy_sales_page(%L)', d)) NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'other clinic must not list'; END IF;

  -- ---- detail ----
  r := pg_temp.jq(s_view, format('SELECT public.get_pharmacy_sale_detail(%L)', sale1));
  IF jsonb_array_length(r->'lines') <> 2 THEN RAISE EXCEPTION 'detail lines: %', r; END IF;
  line1 := (r->'lines'->0->>'line_id')::uuid;
  IF (r->'lines'->0->>'returnable_qty')::numeric <> (r->'lines'->0->>'qty')::numeric THEN RAISE EXCEPTION 'returnable should equal qty'; END IF;
  IF pg_temp.err(stranger, format('SELECT public.get_pharmacy_sale_detail(%L)', sale1)) NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'stranger must not read detail'; END IF;
  IF pg_temp.err(d2, format('SELECT public.get_pharmacy_sale_detail(%L)', sale1)) NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'other clinic must not read detail'; END IF;

  -- return then detail reflects it
  PERFORM pg_temp.act(d);
  PERFORM public.return_sale_line(line1, 1, 'test');
  PERFORM pg_temp.clear();
  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_sale_detail(%L)', sale1));
  IF (r->'lines'->0->>'returned_qty')::numeric <> 1 THEN RAISE EXCEPTION 'returned_qty not shown: %', r; END IF;
  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_sales_page(%L)', d));
  IF (r->'rows'->0->>'has_returns')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'has_returns missing'; END IF;

  -- ---- mark paid ----
  IF pg_temp.err(s_view, format('SELECT public.mark_pharmacy_sale_paid(%L, %L)', sale1, 'cash')) NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'viewer must not mark paid'; END IF;
  IF pg_temp.err(stranger, format('SELECT public.mark_pharmacy_sale_paid(%L, %L)', sale1, 'cash')) NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'stranger must not mark paid'; END IF;
  IF pg_temp.err(d, format('SELECT public.mark_pharmacy_sale_paid(%L, %L)', sale1, 'cheque')) NOT LIKE '%PAYMENT_METHOD_INVALID%' THEN RAISE EXCEPTION 'bad method accepted'; END IF;
  IF pg_temp.err(s_sell, format('SELECT public.mark_pharmacy_sale_paid(%L, %L, %L)', sale1, 'upi', '123456789012')) <> 'NO_ERROR' THEN RAISE EXCEPTION 'seller should mark paid'; END IF;
  SELECT payment_status || '/' || payment_method INTO msg FROM public.pharmacy_sales WHERE id = sale1;
  IF msg <> 'paid/upi' THEN RAISE EXCEPTION 'sale not marked: %', msg; END IF;
  IF (SELECT payment_method FROM public.invoices WHERE pharmacy_sale_id = sale1) <> 'upi' THEN RAISE EXCEPTION 'invoice not updated'; END IF;
  IF pg_temp.err(d, format('SELECT public.mark_pharmacy_sale_paid(%L, %L)', sale1, 'cash')) NOT LIKE '%ALREADY_PAID%' THEN RAISE EXCEPTION 'double pay accepted'; END IF;

  RAISE NOTICE 'ok';
END $$;

SELECT 'pass' AS result;
ROLLBACK;

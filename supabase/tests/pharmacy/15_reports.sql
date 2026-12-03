-- Pharmacy reports (20261204120000): sales, GST, HSN, top items, payment mode, margin, purchases,
-- expiry loss, overview. Rolled back; prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/15_reports.sql
BEGIN;

CREATE FUNCTION pg_temp.clear() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
END $f$;

CREATE FUNCTION pg_temp.act(uid uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN uid IS NULL THEN '' ELSE json_build_object('sub', uid, 'role', 'authenticated')::text END, true);
  PERFORM set_config('request.jwt.claim.sub', COALESCE(uid::text, ''), true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END $f$;

-- Rows of a query as a user, as a jsonb array.
CREATE FUNCTION pg_temp.rows(uid uuid, stmt text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.act(uid);
  EXECUTE 'SELECT COALESCE(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM (' || stmt || ') t' INTO r;
  PERFORM pg_temp.clear();
  RETURN r;
END $f$;

-- 'NO_ERROR' or the error message.
CREATE FUNCTION pg_temp.err(uid uuid, stmt text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    PERFORM pg_temp.act(uid);
    EXECUTE stmt;
    PERFORM pg_temp.clear();
    RETURN 'NO_ERROR';
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.clear();
    RETURN SQLERRM;
  END;
END $f$;

DO $$
DECLARE
  d uuid := gen_random_uuid();
  d2 uuid := gen_random_uuid();
  s_manage uuid := gen_random_uuid();
  s_view uuid := gen_random_uuid();
  s_buy uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  iA uuid; iB uuid; iC uuid; i2 uuid;
  bA uuid; bA2 uuid; bB uuid; bC uuid; b2 uuid;
  S1 uuid; S2 uuid; S3 uuid; S4 uuid; S5 uuid; S6 uuid; SX uuid; SY uuid; S_O uuid;
  lA1 uuid; lB1 uuid;
  sup1 uuid; sup2 uuid; g uuid;
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  day1 date; day2 date;
  r jsonb; e jsonb; msg text; n numeric; mstart date; exp_m numeric;
  rng text;
BEGIN
  day1 := today - 2; day2 := today - 1;
  rng := format('%L, %L', day1, day2);

  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Rep"}'::jsonb FROM unnest(ARRAY[d, d2]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb FROM unnest(ARRAY[s_manage, s_view, s_buy, stranger]) AS u;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (s_manage, d, 'Mgr', 'm-' || s_manage, '+1911' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true, "pharmacy.manage": true}'::jsonb, d, 'active'),
         (s_view, d, 'Viewer', 'v-' || s_view, '+1912' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true}'::jsonb, d, 'active'),
         (s_buy, d, 'Buyer', 'b-' || s_buy, '+1913' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.purchase": true}'::jsonb, d, 'active');

  INSERT INTO public.pharmacy_items (doctor_id, name, strength, form, pack_size, hsn_code) VALUES (d, 'Alpha', '10mg', 'tablet', 10, '3004') RETURNING id INTO iA;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, hsn_code) VALUES (d, 'Beta', 'tablet', 10, '3005') RETURNING id INTO iB;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size) VALUES (d, 'Gamma', 'syrup', 1) RETURNING id INTO iC;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size) VALUES (d2, 'Other', 'tablet', 10) RETURNING id INTO i2;

  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, iA, 'A1', today + 300, 12, 5, 100) RETURNING id INTO bA;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, iA, 'A2', today - 10, 12, 6, 0) RETURNING id INTO bA2;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, iB, 'B1', today + 300, 50, 20, 100) RETURNING id INTO bB;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d, iC, 'C1', today + 300, 5, 2, 100) RETURNING id INTO bC;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty) VALUES (d2, i2, 'O1', today + 300, 5, 2, 100) RETURNING id INTO b2;

  -- Sales (created_at in IST wall-clock; rows inserted with no JWT, so the guards trust them).
  INSERT INTO public.pharmacy_sales (doctor_id, sale_type, payment_method, payment_status, total_amount, gst_amount, created_at)
  VALUES (d, 'otc', 'cash', 'paid', 0, 0, (day1::timestamp + time '10:00') AT TIME ZONE 'Asia/Kolkata') RETURNING id INTO S1;
  INSERT INTO public.pharmacy_sales (doctor_id, sale_type, payment_method, payment_status, total_amount, gst_amount, created_at)
  VALUES (d, 'otc', 'upi', 'paid', 0, 0, (day1::timestamp + time '15:00') AT TIME ZONE 'Asia/Kolkata') RETURNING id INTO S2;
  INSERT INTO public.pharmacy_sales (doctor_id, sale_type, payment_method, payment_status, total_amount, gst_amount, created_at)
  VALUES (d, 'otc', 'cash', 'paid', 0, 0, (day2::timestamp + time '11:00') AT TIME ZONE 'Asia/Kolkata') RETURNING id INTO S3;
  INSERT INTO public.pharmacy_sales (doctor_id, sale_type, created_at)
  VALUES (d, 'otc', (day2::timestamp + time '12:00') AT TIME ZONE 'Asia/Kolkata') RETURNING id INTO S4;
  INSERT INTO public.pharmacy_sales (doctor_id, sale_type, payment_method, payment_status, created_at)
  VALUES (d, 'otc', 'cash', 'paid', (day2::timestamp + time '23:59:30') AT TIME ZONE 'Asia/Kolkata') RETURNING id INTO S5;
  -- today 00:00:00 IST: one second after the range, must be excluded
  INSERT INTO public.pharmacy_sales (doctor_id, sale_type, payment_method, payment_status, created_at)
  VALUES (d, 'otc', 'cash', 'paid', (today::timestamp) AT TIME ZONE 'Asia/Kolkata') RETURNING id INTO S6;
  -- one second before the range
  INSERT INTO public.pharmacy_sales (doctor_id, sale_type, payment_method, payment_status, created_at)
  VALUES (d, 'otc', 'cash', 'paid', (day1::timestamp AT TIME ZONE 'Asia/Kolkata') - interval '1 second') RETURNING id INTO SX;
  -- other clinic, inside the range
  INSERT INTO public.pharmacy_sales (doctor_id, sale_type, payment_method, payment_status, created_at)
  VALUES (d2, 'otc', 'cash', 'paid', (day1::timestamp + time '10:00') AT TIME ZONE 'Asia/Kolkata') RETURNING id INTO S_O;

  INSERT INTO public.pharmacy_sale_lines (sale_id, item_id, batch_id, qty, unit_price, gst_rate, line_total) VALUES (S1, iA, bA, 10, 11.2, 12, 112) RETURNING id INTO lA1;
  INSERT INTO public.pharmacy_sale_lines (sale_id, item_id, batch_id, qty, unit_price, gst_rate, line_total) VALUES (S1, iB, bB, 2, 52.5, 5, 105) RETURNING id INTO lB1;
  INSERT INTO public.pharmacy_sale_lines (sale_id, item_id, batch_id, qty, unit_price, gst_rate, line_total) VALUES (S2, iC, bC, 4, 5.6, 12, 22.4);
  INSERT INTO public.pharmacy_sale_lines (sale_id, item_id, batch_id, qty, unit_price, gst_rate, line_total) VALUES (S3, iA, bA, 5, 11.2, 12, 56);
  INSERT INTO public.pharmacy_sale_lines (sale_id, item_id, batch_id, qty, unit_price, gst_rate, line_total) VALUES (S4, iB, bB, 1, 52.5, 5, 52.5);
  INSERT INTO public.pharmacy_sale_lines (sale_id, item_id, batch_id, qty, unit_price, gst_rate, line_total) VALUES (S5, iC, bC, 1, 5.6, 12, 5.6);
  INSERT INTO public.pharmacy_sale_lines (sale_id, item_id, batch_id, qty, unit_price, gst_rate, line_total) VALUES (S6, iC, bC, 2, 5.6, 12, 11.2);
  INSERT INTO public.pharmacy_sale_lines (sale_id, item_id, batch_id, qty, unit_price, gst_rate, line_total) VALUES (SX, iC, bC, 1, 999, 12, 999);
  INSERT INTO public.pharmacy_sale_lines (sale_id, item_id, batch_id, qty, unit_price, gst_rate, line_total) VALUES (S_O, i2, b2, 1, 777, 12, 777);

  -- Returns on day2: 4 of the 10 Alpha (44.80), 1 of the 2 Beta (52.50)
  INSERT INTO public.pharmacy_stock_movements (doctor_id, batch_id, item_id, movement_type, qty_delta, reference_table, reference_id, reason, created_at)
  VALUES (d, bA, iA, 'return_in', 4, 'pharmacy_sale_lines', lA1, 'x', (day2::timestamp + time '16:00') AT TIME ZONE 'Asia/Kolkata'),
         (d, bB, iB, 'return_in', 1, 'pharmacy_sale_lines', lB1, 'x', (day2::timestamp + time '16:05') AT TIME ZONE 'Asia/Kolkata');

  -- Purchases
  INSERT INTO public.pharmacy_suppliers (doctor_id, name) VALUES (d, 'Sup One') RETURNING id INTO sup1;
  INSERT INTO public.pharmacy_suppliers (doctor_id, name) VALUES (d, 'Sup Two') RETURNING id INTO sup2;
  INSERT INTO public.pharmacy_grn (doctor_id, supplier_id, grn_number, received_date) VALUES (d, sup1, 'G1', day1) RETURNING id INTO g;
  INSERT INTO public.pharmacy_grn_lines (grn_id, item_id, batch_number, expiry_date, received_qty, unit_cost, mrp) VALUES (g, iA, 'A1', today + 300, 100, 5, 12), (g, iB, 'B1', today + 300, 10, 20, 50);
  INSERT INTO public.pharmacy_grn (doctor_id, supplier_id, grn_number, received_date) VALUES (d, sup1, 'G2', day2) RETURNING id INTO g;
  INSERT INTO public.pharmacy_grn_lines (grn_id, item_id, batch_number, expiry_date, received_qty, unit_cost, mrp) VALUES (g, iA, 'A1', today + 300, 50, 5, 12);
  INSERT INTO public.pharmacy_grn (doctor_id, supplier_id, grn_number, received_date) VALUES (d, sup2, 'G3', day2) RETURNING id INTO g;
  INSERT INTO public.pharmacy_grn_lines (grn_id, item_id, batch_number, expiry_date, received_qty, unit_cost, mrp) VALUES (g, iC, 'C1', today + 300, 100, 2, 5);
  INSERT INTO public.pharmacy_grn (doctor_id, supplier_id, grn_number, received_date) VALUES (d, sup1, 'G4', day1 - 5) RETURNING id INTO g;
  INSERT INTO public.pharmacy_grn_lines (grn_id, item_id, batch_number, expiry_date, received_qty, unit_cost, mrp) VALUES (g, iA, 'A1', today + 300, 1000, 9.999, 12);

  -- Expiry write-offs
  INSERT INTO public.pharmacy_stock_movements (doctor_id, batch_id, item_id, movement_type, qty_delta, reason, created_at) VALUES
    (d, bA,  iA, 'expiry_writeoff', -3,   'exp', (day1::timestamp + time '09:00') AT TIME ZONE 'Asia/Kolkata'),
    (d, bA2, iA, 'expiry_writeoff', -2,   'exp', (day2::timestamp + time '09:00') AT TIME ZONE 'Asia/Kolkata'),
    (d, bC,  iC, 'expiry_writeoff', -10,  'exp', (day2::timestamp + time '09:30') AT TIME ZONE 'Asia/Kolkata'),
    (d, bC,  iC, 'expiry_writeoff', -100, 'exp', ((day1 - 5)::timestamp + time '09:30') AT TIME ZONE 'Asia/Kolkata');

  -- ===== 1. sales report (owner) =====
  r := pg_temp.rows(d, format('SELECT * FROM public.get_pharmacy_sales_report(%L, %s, %L)', d, rng, 'day'));
  IF jsonb_array_length(r) <> 2 THEN RAISE EXCEPTION 'sales day rows: %', r; END IF;
  e := r -> 0;
  IF (e->>'period')::date <> day1 OR (e->>'bills')::int <> 2 OR (e->>'gross_sales')::numeric <> 239.4 OR (e->>'returns_amount')::numeric <> 0
     OR (e->>'net_sales')::numeric <> 239.4 OR (e->>'gst_collected')::numeric <> 19.4 OR (e->>'items_sold')::numeric <> 16 THEN
    RAISE EXCEPTION 'day1 wrong: %', e;
  END IF;
  e := r -> 1;
  IF (e->>'period')::date <> day2 OR (e->>'bills')::int <> 3 OR (e->>'gross_sales')::numeric <> 114.1 OR (e->>'returns_amount')::numeric <> 97.3
     OR (e->>'net_sales')::numeric <> 16.8 OR (e->>'gst_collected')::numeric <> 1.8 OR (e->>'items_sold')::numeric <> 2 THEN
    RAISE EXCEPTION 'day2 wrong (returns netted on their own day): %', e;
  END IF;
  r := pg_temp.rows(d, format('SELECT * FROM public.get_pharmacy_sales_report(%L, %s, %L)', d, rng, 'month'));
  SELECT sum((x->>'net_sales')::numeric), sum((x->>'bills')::int) INTO n, exp_m FROM jsonb_array_elements(r) x;
  IF n <> 256.2 OR exp_m <> 5 THEN RAISE EXCEPTION 'month totals wrong: %', r; END IF;
  IF jsonb_array_length(r) <> (SELECT count(DISTINCT date_trunc('month', x)) FROM unnest(ARRAY[day1, day2]) x) THEN
    RAISE EXCEPTION 'month rows: %', r;
  END IF;
  -- single-day range, return only (no sale that day) still shows
  r := pg_temp.rows(d, format('SELECT * FROM public.get_pharmacy_sales_report(%L, %L, %L)', d, day2, day2));
  IF jsonb_array_length(r) <> 1 THEN RAISE EXCEPTION 'single day rows: %', r; END IF;

  -- ===== 2. GST + HSN =====
  r := pg_temp.rows(d, format('SELECT * FROM public.get_pharmacy_gst_summary(%L, %s)', d, rng));
  IF jsonb_array_length(r) <> 2 THEN RAISE EXCEPTION 'gst rows: %', r; END IF;
  e := r -> 0;
  IF (e->>'rate_percent')::numeric <> 5 OR (e->>'taxable_value')::numeric <> 100 OR (e->>'gst_amount')::numeric <> 5 OR (e->>'cgst_amount')::numeric <> 2.5
     OR (e->>'sgst_amount')::numeric <> 2.5 OR (e->>'lines')::int <> 2 OR (e->>'returns_taxable_value')::numeric <> 50 OR (e->>'returns_gst_amount')::numeric <> 2.5 THEN
    RAISE EXCEPTION 'gst 5%% wrong: %', e;
  END IF;
  e := r -> 1;
  IF (e->>'rate_percent')::numeric <> 12 OR (e->>'taxable_value')::numeric <> 135 OR (e->>'gst_amount')::numeric <> 16.2 OR (e->>'cgst_amount')::numeric <> 8.1
     OR (e->>'sgst_amount')::numeric <> 8.1 OR (e->>'lines')::int <> 4 OR (e->>'returns_taxable_value')::numeric <> 40 OR (e->>'returns_gst_amount')::numeric <> 4.8 THEN
    RAISE EXCEPTION 'gst 12%% wrong: %', e;
  END IF;

  r := pg_temp.rows(d, format('SELECT * FROM public.get_pharmacy_hsn_summary(%L, %s)', d, rng));
  IF jsonb_array_length(r) <> 3 THEN RAISE EXCEPTION 'hsn rows: %', r; END IF;
  IF r->0->>'hsn_code' <> '3004' OR (r->0->>'quantity')::numeric <> 11 OR (r->0->>'taxable_value')::numeric <> 110 OR (r->0->>'gst_amount')::numeric <> 13.2
     OR (r->1->>'hsn_code') <> '3005' OR (r->1->>'quantity')::numeric <> 2 OR (r->1->>'taxable_value')::numeric <> 100 OR (r->1->>'gst_amount')::numeric <> 5
     OR (r->2->>'hsn_code') IS NOT NULL OR (r->2->>'quantity')::numeric <> 5 OR (r->2->>'taxable_value')::numeric <> 25 OR (r->2->>'gst_amount')::numeric <> 3 THEN
    RAISE EXCEPTION 'hsn wrong: %', r;
  END IF;

  -- ===== 3. top items =====
  r := pg_temp.rows(d, format('SELECT * FROM public.get_pharmacy_top_items(%L, %s)', d, rng));
  IF jsonb_array_length(r) <> 3 OR r->0->>'name' <> 'Alpha' OR (r->0->>'revenue')::numeric <> 123.2 OR (r->0->>'quantity')::numeric <> 11
     OR r->0->>'strength' <> '10mg' OR r->1->>'name' <> 'Beta' OR (r->1->>'revenue')::numeric <> 105 OR (r->1->>'quantity')::numeric <> 2
     OR r->2->>'name' <> 'Gamma' OR (r->2->>'revenue')::numeric <> 28 OR (r->2->>'quantity')::numeric <> 5 THEN
    RAISE EXCEPTION 'top by revenue wrong: %', r;
  END IF;
  r := pg_temp.rows(d, format('SELECT * FROM public.get_pharmacy_top_items(%L, %s, 2, %L)', d, rng, 'quantity'));
  IF jsonb_array_length(r) <> 2 OR r->0->>'name' <> 'Alpha' OR r->1->>'name' <> 'Gamma' THEN RAISE EXCEPTION 'top by quantity wrong: %', r; END IF;
  msg := pg_temp.err(d, format('SELECT * FROM public.get_pharmacy_top_items(%L, %s, 0)', d, rng));
  IF msg <> 'INVALID_LIMIT' THEN RAISE EXCEPTION 'limit 0: %', msg; END IF;
  msg := pg_temp.err(d, format('SELECT * FROM public.get_pharmacy_top_items(%L, %s, 5, %L)', d, rng, 'profit'));
  IF msg <> 'INVALID_ORDER' THEN RAISE EXCEPTION 'bad order: %', msg; END IF;

  -- ===== 4. margin =====
  r := pg_temp.rows(d, format('SELECT * FROM public.get_pharmacy_margin_report(%L, %s)', d, rng));
  IF jsonb_array_length(r) <> 3
     OR r->0->>'name' <> 'Beta' OR (r->0->>'revenue_ex_gst')::numeric <> 100 OR (r->0->>'cost')::numeric <> 40 OR (r->0->>'margin')::numeric <> 60 OR (r->0->>'margin_percent')::numeric <> 60
     OR r->1->>'name' <> 'Alpha' OR (r->1->>'revenue_ex_gst')::numeric <> 110 OR (r->1->>'cost')::numeric <> 55 OR (r->1->>'margin')::numeric <> 55 OR (r->1->>'margin_percent')::numeric <> 50 OR (r->1->>'quantity')::numeric <> 11
     OR r->2->>'name' <> 'Gamma' OR (r->2->>'revenue_ex_gst')::numeric <> 25 OR (r->2->>'cost')::numeric <> 10 OR (r->2->>'margin')::numeric <> 15 THEN
    RAISE EXCEPTION 'margin wrong: %', r;
  END IF;
  r := pg_temp.rows(d, format('SELECT * FROM public.get_pharmacy_margin_totals(%L, %s)', d, rng));
  e := r -> 0;
  IF (e->>'quantity')::numeric <> 18 OR (e->>'revenue_ex_gst')::numeric <> 235 OR (e->>'cost')::numeric <> 105 OR (e->>'margin')::numeric <> 130 OR (e->>'margin_percent')::numeric <> 55.32 THEN
    RAISE EXCEPTION 'margin totals wrong: %', e;
  END IF;
  -- empty range: zero totals, null percent
  r := pg_temp.rows(d, format('SELECT * FROM public.get_pharmacy_margin_totals(%L, %L, %L)', d, today - 200, today - 199));
  IF (r->0->>'revenue_ex_gst')::numeric <> 0 OR (r->0->>'margin_percent') IS NOT NULL THEN RAISE EXCEPTION 'empty margin totals: %', r; END IF;

  -- ===== 5. purchases =====
  r := pg_temp.rows(d, format('SELECT * FROM public.get_pharmacy_purchase_summary(%L, %s)', d, rng));
  IF jsonb_array_length(r) <> 2
     OR r->0->>'supplier_name' <> 'Sup One' OR (r->0->>'grns')::int <> 2 OR (r->0->>'items_received')::int <> 2 OR (r->0->>'quantity_received')::numeric <> 160 OR (r->0->>'value_at_cost')::numeric <> 950
     OR r->1->>'supplier_name' <> 'Sup Two' OR (r->1->>'grns')::int <> 1 OR (r->1->>'items_received')::int <> 1 OR (r->1->>'value_at_cost')::numeric <> 200 THEN
    RAISE EXCEPTION 'purchases wrong: %', r;
  END IF;

  -- ===== 6. expiry loss =====
  r := pg_temp.rows(d, format('SELECT * FROM public.get_pharmacy_expiry_loss(%L, %s)', d, rng));
  IF jsonb_array_length(r) <> 2
     OR r->0->>'name' <> 'Alpha' OR (r->0->>'batches')::int <> 2 OR (r->0->>'quantity')::numeric <> 5 OR (r->0->>'cost_lost')::numeric <> 27
     OR r->1->>'name' <> 'Gamma' OR (r->1->>'batches')::int <> 1 OR (r->1->>'quantity')::numeric <> 10 OR (r->1->>'cost_lost')::numeric <> 20 THEN
    RAISE EXCEPTION 'expiry loss wrong: %', r;
  END IF;
  r := pg_temp.rows(d, format('SELECT * FROM public.get_pharmacy_expiry_loss_totals(%L, %s)', d, rng));
  e := r -> 0;
  IF (e->>'items')::int <> 2 OR (e->>'batches')::int <> 3 OR (e->>'quantity')::numeric <> 15 OR (e->>'cost_lost')::numeric <> 47 THEN
    RAISE EXCEPTION 'expiry totals wrong: %', e;
  END IF;

  -- ===== 7. by payment mode =====
  r := pg_temp.rows(d, format('SELECT * FROM public.get_pharmacy_sales_by_payment(%L, %s)', d, rng));
  IF jsonb_array_length(r) <> 3
     OR r->0->>'payment_method' <> 'cash' OR (r->0->>'bills')::int <> 3 OR (r->0->>'gross_sales')::numeric <> 278.6 OR (r->0->>'returns_amount')::numeric <> 97.3 OR (r->0->>'net_sales')::numeric <> 181.3
     OR r->1->>'payment_method' <> 'unspecified' OR (r->1->>'net_sales')::numeric <> 52.5
     OR r->2->>'payment_method' <> 'upi' OR (r->2->>'net_sales')::numeric <> 22.4 THEN
    RAISE EXCEPTION 'by payment wrong: %', r;
  END IF;

  -- ===== 8. overview =====
  r := pg_temp.rows(d, format('SELECT * FROM public.get_pharmacy_report_overview(%L)', d));
  e := r -> 0;
  mstart := date_trunc('month', today)::date;
  -- net per IST day: today-3 = 999, day1 = 239.4, day2 = 16.8, today = 11.2
  IF (e->>'today_sales')::numeric <> 11.2 OR (e->>'today_bills')::int <> 1 THEN RAISE EXCEPTION 'overview today: %', e; END IF;
  IF (e->>'last7_sales')::numeric <> 999 + 239.4 + 16.8 + 11.2 OR (e->>'last7_bills')::int <> 7 THEN RAISE EXCEPTION 'overview 7d: %', e; END IF;
  exp_m := 0; n := 0;
  IF today - 3 >= mstart THEN exp_m := exp_m + 999; n := n + 1; END IF;
  IF day1 >= mstart THEN exp_m := exp_m + 239.4; n := n + 2; END IF;
  IF day2 >= mstart THEN exp_m := exp_m + 16.8; n := n + 3; END IF;
  exp_m := exp_m + 11.2; n := n + 1;
  IF (e->>'month_sales')::numeric <> exp_m OR (e->>'month_bills')::numeric <> n THEN RAISE EXCEPTION 'overview month: % expected % / %', e, exp_m, n; END IF;

  -- ===== permissions =====
  -- manage staff: everything
  msg := pg_temp.err(s_manage, format('SELECT * FROM public.get_pharmacy_margin_report(%L, %s)', d, rng));
  IF msg <> 'NO_ERROR' THEN RAISE EXCEPTION 'manage staff margin: %', msg; END IF;
  -- view-only staff: view-level RPCs work with the same figures
  r := pg_temp.rows(s_view, format('SELECT * FROM public.get_pharmacy_sales_report(%L, %s)', d, rng));
  IF jsonb_array_length(r) <> 2 THEN RAISE EXCEPTION 'view staff sales: %', r; END IF;
  FOREACH msg IN ARRAY ARRAY[
    format('SELECT * FROM public.get_pharmacy_gst_summary(%L, %s)', d, rng),
    format('SELECT * FROM public.get_pharmacy_hsn_summary(%L, %s)', d, rng),
    format('SELECT * FROM public.get_pharmacy_top_items(%L, %s)', d, rng),
    format('SELECT * FROM public.get_pharmacy_sales_by_payment(%L, %s)', d, rng),
    format('SELECT * FROM public.get_pharmacy_report_overview(%L)', d)
  ] LOOP
    IF pg_temp.err(s_view, msg) <> 'NO_ERROR' THEN RAISE EXCEPTION 'view staff should read: %', msg; END IF;
  END LOOP;
  -- ...but is refused the manage-only ones
  FOREACH msg IN ARRAY ARRAY[
    format('SELECT * FROM public.get_pharmacy_margin_report(%L, %s)', d, rng),
    format('SELECT * FROM public.get_pharmacy_margin_totals(%L, %s)', d, rng),
    format('SELECT * FROM public.get_pharmacy_purchase_summary(%L, %s)', d, rng),
    format('SELECT * FROM public.get_pharmacy_expiry_loss(%L, %s)', d, rng),
    format('SELECT * FROM public.get_pharmacy_expiry_loss_totals(%L, %s)', d, rng)
  ] LOOP
    IF pg_temp.err(s_view, msg) <> 'FORBIDDEN' THEN RAISE EXCEPTION 'view staff must be FORBIDDEN: %', msg; END IF;
  END LOOP;
  -- purchase-only staff: purchase summary only
  IF pg_temp.err(s_buy, format('SELECT * FROM public.get_pharmacy_purchase_summary(%L, %s)', d, rng)) <> 'NO_ERROR' THEN RAISE EXCEPTION 'purchase staff purchases'; END IF;
  IF pg_temp.err(s_buy, format('SELECT * FROM public.get_pharmacy_margin_report(%L, %s)', d, rng)) <> 'FORBIDDEN' THEN RAISE EXCEPTION 'purchase staff margin'; END IF;
  IF pg_temp.err(s_buy, format('SELECT * FROM public.get_pharmacy_sales_report(%L, %s)', d, rng)) <> 'FORBIDDEN' THEN RAISE EXCEPTION 'purchase staff sales'; END IF;
  -- stranger, other clinic's owner, anonymous/no JWT
  FOREACH msg IN ARRAY ARRAY[
    format('SELECT * FROM public.get_pharmacy_sales_report(%L, %s)', d, rng),
    format('SELECT * FROM public.get_pharmacy_margin_report(%L, %s)', d, rng),
    format('SELECT * FROM public.get_pharmacy_report_overview(%L)', d)
  ] LOOP
    IF pg_temp.err(stranger, msg) <> 'FORBIDDEN' THEN RAISE EXCEPTION 'stranger must be FORBIDDEN: %', msg; END IF;
    IF pg_temp.err(d2, msg) <> 'FORBIDDEN' THEN RAISE EXCEPTION 'other clinic owner must be FORBIDDEN: %', msg; END IF;
    IF pg_temp.err(NULL, msg) <> 'FORBIDDEN' THEN RAISE EXCEPTION 'no JWT must be FORBIDDEN: %', msg; END IF;
  END LOOP;
  -- the other clinic sees only its own sale
  r := pg_temp.rows(d2, format('SELECT * FROM public.get_pharmacy_sales_report(%L, %s)', d2, rng));
  IF jsonb_array_length(r) <> 1 OR (r->0->>'net_sales')::numeric <> 777 THEN RAISE EXCEPTION 'other clinic figures: %', r; END IF;
  -- internal helpers are not callable by clients
  IF pg_temp.err(d, format('SELECT * FROM public.pharmacy_report_events(%L, %s)', d, rng)) = 'NO_ERROR' THEN RAISE EXCEPTION 'events helper must be private'; END IF;

  -- ===== range validation (owner) =====
  msg := pg_temp.err(d, format('SELECT * FROM public.get_pharmacy_sales_report(%L, %L, %L)', d, day2, day1));
  IF msg <> 'INVALID_DATE_RANGE' THEN RAISE EXCEPTION 'from > to: %', msg; END IF;
  msg := pg_temp.err(d, format('SELECT * FROM public.get_pharmacy_sales_report(%L, NULL, %L)', d, day1));
  IF msg <> 'INVALID_DATE_RANGE' THEN RAISE EXCEPTION 'null from: %', msg; END IF;
  msg := pg_temp.err(d, format('SELECT * FROM public.get_pharmacy_gst_summary(%L, %L, %L)', d, today - 400, today));
  IF msg <> 'RANGE_TOO_WIDE' THEN RAISE EXCEPTION 'wide range: %', msg; END IF;
  msg := pg_temp.err(d, format('SELECT * FROM public.get_pharmacy_sales_report(%L, %L, %L)', d, today - 366, today));
  IF msg <> 'NO_ERROR' THEN RAISE EXCEPTION '366-day span should be allowed: %', msg; END IF;
  msg := pg_temp.err(d, format('SELECT * FROM public.get_pharmacy_sales_report(%L, %s, %L)', d, rng, 'week'));
  IF msg <> 'INVALID_GROUP' THEN RAISE EXCEPTION 'bad group: %', msg; END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

-- Pharmacy receive lockdown + outstanding (pay later) bills (20261204160000). Rolled back; prints 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/18_receive_lockdown_outstanding.sql
-- Run after the migration is applied.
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
CREATE FUNCTION pg_temp.uq(uid uuid, stmt text) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE r uuid;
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
  s_buy uuid := gen_random_uuid();
  s_view uuid := gen_random_uuid();
  s_disp uuid := gen_random_uuid();
  s_none uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  iA uuid; sup uuid; grn uuid; pat uuid;
  sa uuid; sb uuid; sc uuid; sd uuid; se uuid; sf uuid; sg uuid; sh uuid; sx uuid; si uuid; sj uuid;
  r jsonb; cust jsonb; n int; e text;
  shelf40 text := repeat('S', 40);
  shelf41 text := repeat('S', 41);
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Out"}'::jsonb FROM unnest(ARRAY[d, d2]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb FROM unnest(ARRAY[s_buy, s_view, s_disp, s_none, stranger]) AS u;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (s_buy, d, 'Buyer', 'b-' || s_buy, '+1941' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true, "pharmacy.purchase": true}'::jsonb, d, 'active'),
         (s_view, d, 'Viewer', 'v-' || s_view, '+1942' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true}'::jsonb, d, 'active'),
         (s_disp, d, 'Dispenser', 'd-' || s_disp, '+1943' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.dispense": true}'::jsonb, d, 'active'),
         (s_none, d, 'Nothing', 'n-' || s_none, '+1944' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"patients.view": true}'::jsonb, d, 'active');
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by)
  SELECT u, 'pharmacy', true, u FROM unnest(ARRAY[d, d2]) AS u;

  INSERT INTO public.pharmacy_items (doctor_id, name, strength, form, pack_size) VALUES (d, 'Alpha', '10mg', 'tablet', 10) RETURNING id INTO iA;
  INSERT INTO public.pharmacy_gst_rates (item_id, rate_percent, effective_from) VALUES (iA, 12, '2000-01-01');
  sup := pg_temp.uq(d, format('SELECT public.upsert_pharmacy_supplier(NULL, %L, NULL, NULL, NULL, NULL, NULL)', 'Sup One'));

  -- ======== 1. receive_grn is internal; receive_grn_with_invoice is the only client path ========
  e := pg_temp.err(d, format('SELECT public.receive_grn(NULL, %L, %L::jsonb)', sup,
        jsonb_build_array(jsonb_build_object('item_id', iA, 'received_qty', 1, 'unit_cost', 1, 'mrp', 2, 'batch_number', 'DIRECT', 'expiry_date', (today + 400)::text))));
  IF e NOT LIKE '%permission denied%' THEN RAISE EXCEPTION 'owner must not call receive_grn directly, got: %', e; END IF;
  e := pg_temp.err(s_buy, format('SELECT public.receive_grn(NULL, %L, %L::jsonb)', sup,
        jsonb_build_array(jsonb_build_object('item_id', iA, 'received_qty', 1, 'unit_cost', 1, 'mrp', 2, 'batch_number', 'DIRECT', 'expiry_date', (today + 400)::text))));
  IF e NOT LIKE '%permission denied%' THEN RAISE EXCEPTION 'buyer must not call receive_grn directly, got: %', e; END IF;
  IF EXISTS (SELECT 1 FROM public.pharmacy_batches WHERE doctor_id = d) THEN RAISE EXCEPTION 'refused direct call left a batch'; END IF;

  grn := pg_temp.uq(s_buy, format('SELECT public.receive_grn_with_invoice(NULL, %L, %L::jsonb, NULL, NULL)', sup,
        jsonb_build_array(jsonb_build_object('item_id', iA, 'received_qty', 10, 'unit_cost', 1, 'mrp', 2, 'batch_number', 'S40', 'expiry_date', (today + 400)::text, 'shelf_location', shelf40))));
  IF grn IS NULL THEN RAISE EXCEPTION 'receive_grn_with_invoice must still work'; END IF;
  IF (SELECT shelf_location FROM public.pharmacy_batches WHERE doctor_id = d AND batch_number = 'S40') IS DISTINCT FROM shelf40 THEN
    RAISE EXCEPTION 'a 40 character shelf must be stored on the batch';
  END IF;

  e := pg_temp.err(s_buy, format('SELECT public.receive_grn_with_invoice(NULL, %L, %L::jsonb, NULL, NULL)', sup,
        jsonb_build_array(jsonb_build_object('item_id', iA, 'received_qty', 10, 'unit_cost', 1, 'mrp', 2, 'batch_number', 'S41', 'expiry_date', (today + 400)::text, 'shelf_location', shelf41))));
  IF e NOT LIKE '%SHELF_TOO_LONG%' THEN RAISE EXCEPTION '41 character shelf must be refused, got: %', e; END IF;
  IF EXISTS (SELECT 1 FROM public.pharmacy_batches WHERE doctor_id = d AND batch_number = 'S41') THEN RAISE EXCEPTION 'refused receipt left a batch'; END IF;

  grn := pg_temp.uq(s_buy, format('SELECT public.receive_grn_with_invoice(NULL, %L, %L::jsonb, NULL, NULL)', sup,
        jsonb_build_array(jsonb_build_object('item_id', iA, 'received_qty', 10, 'unit_cost', 1, 'mrp', 2, 'batch_number', 'BLANK', 'expiry_date', (today + 400)::text, 'shelf_location', '   '))));
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_batches WHERE doctor_id = d AND batch_number = 'BLANK' AND shelf_location IS NULL) THEN
    RAISE EXCEPTION 'a blank shelf must be stored as NULL';
  END IF;

  e := pg_temp.err(stranger, format('SELECT public.receive_grn_with_invoice(NULL, %L, %L::jsonb, NULL, NULL)', sup,
        jsonb_build_array(jsonb_build_object('item_id', iA, 'received_qty', 1, 'unit_cost', 1, 'mrp', 2, 'batch_number', 'HACK', 'expiry_date', (today + 400)::text))));
  IF e NOT LIKE '%NOT_AUTHORIZED%' THEN RAISE EXCEPTION 'stranger must be refused, got: %', e; END IF;
  e := pg_temp.err(s_view, format('SELECT public.receive_grn_with_invoice(NULL, %L, %L::jsonb, NULL, NULL)', sup,
        jsonb_build_array(jsonb_build_object('item_id', iA, 'received_qty', 1, 'unit_cost', 1, 'mrp', 2, 'batch_number', 'HACK', 'expiry_date', (today + 400)::text))));
  IF e NOT LIKE '%NOT_AUTHORIZED%' THEN RAISE EXCEPTION 'view-only staff must be refused, got: %', e; END IF;

  -- ======== 2. get_pharmacy_outstanding ========
  INSERT INTO public.patients (doctor_id, name, phone, age, gender) VALUES (d, 'Asha Pay', '9000018001', 30, 'female') RETURNING id INTO pat;
  -- patient: two unpaid bills (20 and 3 days old)
  INSERT INTO public.pharmacy_sales (doctor_id, patient_id, sale_type, payment_status, total_amount, created_at)
    VALUES (d, pat, 'otc', 'unpaid', 100, now() - interval '20 days') RETURNING id INTO sa;
  INSERT INTO public.pharmacy_sales (doctor_id, patient_id, sale_type, payment_status, total_amount, created_at)
    VALUES (d, pat, 'otc', 'unpaid', 50, now() - interval '3 days') RETURNING id INTO sb;
  -- name snapshot only, 45 days old
  INSERT INTO public.pharmacy_sales (doctor_id, sale_type, payment_status, total_amount, patient_name_snapshot, created_at)
    VALUES (d, 'otc', 'unpaid', 120, 'Ravi Walkup', now() - interval '45 days') RETURNING id INTO sc;
  -- walk-in, today
  INSERT INTO public.pharmacy_sales (doctor_id, sale_type, payment_status, total_amount, created_at)
    VALUES (d, 'otc', 'unpaid', 30, now()) RETURNING id INTO sd;
  -- paid (excluded)
  INSERT INTO public.pharmacy_sales (doctor_id, patient_id, sale_type, payment_status, payment_method, total_amount, created_at)
    VALUES (d, pat, 'otc', 'paid', 'cash', 999, now() - interval '2 days') RETURNING id INTO se;
  -- unpaid with total 0 (excluded)
  INSERT INTO public.pharmacy_sales (doctor_id, patient_id, sale_type, payment_status, total_amount, created_at)
    VALUES (d, pat, 'otc', 'unpaid', 0, now() - interval '1 day') RETURNING id INTO sf;
  -- another clinic (excluded)
  INSERT INTO public.pharmacy_sales (doctor_id, sale_type, payment_status, total_amount, created_at)
    VALUES (d2, 'otc', 'unpaid', 500, now() - interval '10 days') RETURNING id INTO sg;

  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_outstanding(%L)', d));
  IF (r->>'customer_count')::int <> 3 OR (r->>'bill_count')::int <> 4 OR (r->>'total_amount')::numeric <> 300 THEN
    RAISE EXCEPTION 'outstanding totals wrong: %', r;
  END IF;
  IF (r->>'oldest_days')::int <> 45 THEN RAISE EXCEPTION 'oldest_days expected 45: %', r; END IF;
  IF (r->>'truncated')::boolean THEN RAISE EXCEPTION 'must not be truncated'; END IF;
  IF jsonb_array_length(r->'customers') <> 3 THEN RAISE EXCEPTION 'expected 3 customers: %', r; END IF;
  -- ordered by total desc: patient 150, Ravi 120, walk-in 30
  IF (r->'customers'->0->>'total')::numeric <> 150 OR (r->'customers'->1->>'total')::numeric <> 120 OR (r->'customers'->2->>'total')::numeric <> 30 THEN
    RAISE EXCEPTION 'customers not ordered by total desc: %', r;
  END IF;
  cust := r->'customers'->0;
  IF (cust->>'patient_id')::uuid <> pat OR cust->>'name' <> 'Asha Pay' OR cust->>'phone' <> '9000018001' THEN RAISE EXCEPTION 'patient group wrong: %', cust; END IF;
  IF (cust->>'bill_count')::int <> 2 OR (cust->>'oldest_days')::int <> 20 OR jsonb_array_length(cust->'bills') <> 2 THEN RAISE EXCEPTION 'patient bills wrong: %', cust; END IF;
  IF cust->'bills'->0->>'id' <> sa::text THEN RAISE EXCEPTION 'bills must be oldest first: %', cust; END IF;
  cust := r->'customers'->1;
  IF cust->>'name' <> 'Ravi Walkup' OR cust->>'patient_id' IS NOT NULL OR cust->>'key' <> 'n:ravi walkup' OR (cust->>'oldest_days')::int <> 45 THEN
    RAISE EXCEPTION 'name-only group wrong: %', cust;
  END IF;
  cust := r->'customers'->2;
  IF cust->>'name' <> 'Walk-in' OR cust->>'key' <> 'walkin' OR (cust->>'oldest_days')::int <> 0 THEN RAISE EXCEPTION 'walk-in group wrong: %', cust; END IF;
  -- ageing buckets (IST days): 0 and 3 -> d0_7, 20 -> d8_30, 45 -> d31_plus
  IF (r->'aging'->'d0_7'->>'count')::int <> 2 OR (r->'aging'->'d0_7'->>'amount')::numeric <> 80
     OR (r->'aging'->'d8_30'->>'count')::int <> 1 OR (r->'aging'->'d8_30'->>'amount')::numeric <> 100
     OR (r->'aging'->'d31_plus'->>'count')::int <> 1 OR (r->'aging'->'d31_plus'->>'amount')::numeric <> 120 THEN
    RAISE EXCEPTION 'aging wrong: %', r->'aging';
  END IF;
  -- no ids of the paid / zero / other-clinic bills anywhere
  IF r::text LIKE '%' || se::text || '%' OR r::text LIKE '%' || sf::text || '%' OR r::text LIKE '%' || sg::text || '%' THEN
    RAISE EXCEPTION 'paid, zero-total or other-clinic bill leaked: %', r;
  END IF;

  r := pg_temp.jq(s_view, format('SELECT public.get_pharmacy_outstanding(%L)', d));
  IF (r->>'bill_count')::int <> 4 THEN RAISE EXCEPTION 'staff with pharmacy.view must be allowed: %', r; END IF;
  FOR e IN SELECT unnest(ARRAY[s_disp::text, s_none::text, stranger::text, d2::text]) LOOP
    IF pg_temp.err(e::uuid, format('SELECT public.get_pharmacy_outstanding(%L)', d)) NOT LIKE '%FORBIDDEN%' THEN
      RAISE EXCEPTION 'caller % must be refused outstanding (FORBIDDEN)', e;
    END IF;
  END LOOP;
  r := pg_temp.jq(d2, format('SELECT public.get_pharmacy_outstanding(%L)', d2));
  IF (r->>'bill_count')::int <> 1 OR (r->>'total_amount')::numeric <> 500 THEN RAISE EXCEPTION 'other clinic sees its own only: %', r; END IF;

  -- ======== 3. mark_pharmacy_sales_paid ========
  -- duplicates in the array count once
  n := (pg_temp.jq(s_disp, format('SELECT to_jsonb(public.mark_pharmacy_sales_paid(ARRAY[%L, %L, %L]::uuid[], %L))', sa, sb, sa, 'upi')))::text::int;
  IF n <> 2 THEN RAISE EXCEPTION 'expected 2 settled (duplicates once), got %', n; END IF;
  IF (SELECT count(*) FROM public.pharmacy_sales WHERE id IN (sa, sb) AND payment_status = 'paid' AND payment_method = 'upi') <> 2 THEN
    RAISE EXCEPTION 'both bills must be paid by upi';
  END IF;
  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_outstanding(%L)', d));
  IF (r->>'bill_count')::int <> 2 OR (r->>'customer_count')::int <> 2 THEN RAISE EXCEPTION 'settled bills must leave the list: %', r; END IF;

  -- all or nothing: sa is already paid, sc is unpaid and must stay unpaid
  e := pg_temp.err(s_disp, format('SELECT public.mark_pharmacy_sales_paid(ARRAY[%L, %L]::uuid[], %L)', sc, sa, 'cash'));
  IF e NOT LIKE '%ALREADY_PAID%' THEN RAISE EXCEPTION 'already paid id must fail the call, got: %', e; END IF;
  IF (SELECT payment_status FROM public.pharmacy_sales WHERE id = sc) <> 'unpaid' THEN RAISE EXCEPTION 'failed call must leave the others unpaid'; END IF;

  IF pg_temp.err(s_disp, format('SELECT public.mark_pharmacy_sales_paid(%L::uuid[], %L)', '{}', 'cash')) NOT LIKE '%NOTHING_SELECTED%' THEN RAISE EXCEPTION 'empty array accepted'; END IF;
  IF pg_temp.err(s_disp, format('SELECT public.mark_pharmacy_sales_paid(NULL::uuid[], %L)', 'cash')) NOT LIKE '%NOTHING_SELECTED%' THEN RAISE EXCEPTION 'NULL array accepted'; END IF;
  IF pg_temp.err(s_disp, format('SELECT public.mark_pharmacy_sales_paid(ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 101)), %L)', 'cash')) NOT LIKE '%TOO_MANY%' THEN RAISE EXCEPTION '101 ids accepted'; END IF;
  IF pg_temp.err(s_disp, format('SELECT public.mark_pharmacy_sales_paid(ARRAY[%L]::uuid[], %L)', sc, 'bitcoin')) NOT LIKE '%PAYMENT_METHOD_INVALID%' THEN RAISE EXCEPTION 'bad method accepted'; END IF;
  IF pg_temp.err(s_disp, format('SELECT public.mark_pharmacy_sales_paid(ARRAY[%L]::uuid[], NULL)', sc)) NOT LIKE '%PAYMENT_METHOD_INVALID%' THEN RAISE EXCEPTION 'NULL method accepted'; END IF;

  -- who may settle: mark_pharmacy_sale_paid raises NOT_FOUND for no dispense right / another clinic's bill
  IF pg_temp.err(s_view, format('SELECT public.mark_pharmacy_sales_paid(ARRAY[%L]::uuid[], %L)', sc, 'cash')) NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'view-only staff must not settle'; END IF;
  IF pg_temp.err(s_none, format('SELECT public.mark_pharmacy_sales_paid(ARRAY[%L]::uuid[], %L)', sc, 'cash')) NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'staff without dispense must not settle'; END IF;
  IF pg_temp.err(stranger, format('SELECT public.mark_pharmacy_sales_paid(ARRAY[%L]::uuid[], %L)', sc, 'cash')) NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'stranger must not settle'; END IF;
  IF pg_temp.err(d2, format('SELECT public.mark_pharmacy_sales_paid(ARRAY[%L]::uuid[], %L)', sc, 'cash')) NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'other clinic must not settle'; END IF;
  -- no JWT at all
  IF pg_temp.err(NULL, format('SELECT public.mark_pharmacy_sales_paid(ARRAY[%L]::uuid[], %L)', sc, 'cash')) NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'anonymous call must be FORBIDDEN'; END IF;
  IF (SELECT payment_status FROM public.pharmacy_sales WHERE id = sc) <> 'unpaid' THEN RAISE EXCEPTION 'refused calls must change nothing'; END IF;

  -- the owner can settle the rest, a sale of another clinic stays untouched
  n := (pg_temp.jq(d, format('SELECT to_jsonb(public.mark_pharmacy_sales_paid(ARRAY[%L, %L]::uuid[], %L))', sc, sd, 'cash')))::text::int;
  IF n <> 2 THEN RAISE EXCEPTION 'owner settle expected 2, got %', n; END IF;
  IF (SELECT payment_status FROM public.pharmacy_sales WHERE id = sg) <> 'unpaid' THEN RAISE EXCEPTION 'other clinic bill changed'; END IF;
  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_outstanding(%L)', d));
  IF (r->>'bill_count')::int <> 0 OR (r->>'total_amount')::numeric <> 0 OR jsonb_array_length(r->'customers') <> 0 OR (r->>'oldest_days')::int <> 0 THEN
    RAISE EXCEPTION 'nothing should be outstanding now: %', r;
  END IF;

  RAISE NOTICE 'ok';
END $$;

SELECT '{"result":"pass"}'::jsonb AS result;
ROLLBACK;

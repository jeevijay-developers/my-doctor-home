-- Pharmacy Module 7a: catalog import checks. Rolled back; leaves no data. Prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/07a_migration_tool.sql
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

-- Import as a user; returns the jsonb answer (raises if the function raises).
CREATE FUNCTION pg_temp.imp(uid uuid, rows jsonb, fname text DEFAULT 'x.csv') RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.act(uid);
  r := public.import_pharmacy_catalog(rows, fname);
  PERFORM pg_temp.clear();
  RETURN r;
END $f$;

-- Import as a user; returns 'SQLSTATE:message' of the failure, or 'NO_ERROR'.
CREATE FUNCTION pg_temp.imp_err(uid uuid, rows jsonb) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    PERFORM pg_temp.act(uid);
    PERFORM public.import_pharmacy_catalog(rows, 'e.csv');
    PERFORM pg_temp.clear();
    RETURN 'NO_ERROR';
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.clear();
    RETURN SQLSTATE || ':' || SQLERRM;
  END;
END $f$;

CREATE FUNCTION pg_temp.access(uid uuid) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.act(uid);
  r := public.get_pharmacy_import_access();
  PERFORM pg_temp.clear();
  RETURN r;
END $f$;

CREATE FUNCTION pg_temp.mode_err(uid uuid, v boolean) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    PERFORM pg_temp.act(uid);
    PERFORM public.set_pharmacy_migration_mode(v);
    PERFORM pg_temp.clear();
    RETURN 'NO_ERROR';
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.clear();
    RETURN SQLSTATE || ':' || SQLERRM;
  END;
END $f$;

-- A good row. Stock rows carry a full batch; catalog-only rows have qty 0 and no batch.
CREATE FUNCTION pg_temp.mk(nm text, batch text DEFAULT NULL, qty numeric DEFAULT 0, expiry date DEFAULT NULL,
                           extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $f$
  SELECT jsonb_build_object(
    'name', nm, 'form', 'tablet', 'unit_of_measure', 'tablet', 'pack_size', 10,
    'opening_stock_qty', qty, 'batch_number', batch, 'expiry_date', expiry::text, 'mrp', 50
  ) || extra;
$f$;

CREATE FUNCTION pg_temp.rowerr(r jsonb) RETURNS text LANGUAGE sql AS $f$
  SELECT COALESCE(public.pharmacy_import_row_error(r), 'OK')
$f$;

DO $$
DECLARE
  d_pro uuid := gen_random_uuid();
  d_other uuid := gen_random_uuid();
  d_free uuid := gen_random_uuid();
  d_lapsed uuid := gen_random_uuid();
  s_ok uuid := gen_random_uuid();
  s_no uuid := gen_random_uuid();
  s_off uuid := gen_random_uuid();
  nobody uuid := gen_random_uuid();
  r jsonb;
  n integer;
  t text;
  item uuid;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{}'::jsonb
  FROM unnest(ARRAY[d_pro, d_other, d_free, d_lapsed]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb
  FROM unnest(ARRAY[s_ok, s_no, s_off]) AS u;
  -- 'nobody' has no auth user, profile or staff row: a signed-in stranger.

  EXECUTE format('UPDATE public.profiles SET plan_tier=%L, plan_status=%L WHERE id IN (%L,%L)', 'pro', 'active', d_pro, d_other);
  EXECUTE format('UPDATE public.profiles SET plan_tier=%L, plan_status=%L WHERE id=%L', 'free', 'active', d_free);
  EXECUTE format('UPDATE public.profiles SET plan_tier=%L, plan_status=%L, plan_end=%L WHERE id=%L',
                 'pro', 'active', now() - interval '2 days', d_lapsed);
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (s_ok,  d_pro, 'Staff Ok',  'ok-'  || s_ok,  '+1555' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.manage": true}'::jsonb, d_pro, 'active'),
         (s_no,  d_pro, 'Staff No',  'no-'  || s_no,  '+1556' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true}'::jsonb, d_pro, 'active'),
         (s_off, d_pro, 'Staff Off', 'off-' || s_off, '+1557' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.manage": true}'::jsonb, d_pro, 'inactive');

  -- Eligibility by plan.
  IF NOT public.pharmacy_import_eligible(d_pro) THEN RAISE EXCEPTION 'pro/active should be eligible'; END IF;
  IF public.pharmacy_import_eligible(d_free) THEN RAISE EXCEPTION 'free must not be eligible'; END IF;
  IF public.pharmacy_import_eligible(d_lapsed) THEN RAISE EXCEPTION 'active pro past plan_end must not be eligible'; END IF;
  IF public.pharmacy_import_eligible(nobody) THEN RAISE EXCEPTION 'unknown doctor must not be eligible'; END IF;
  IF public.pharmacy_import_eligible(NULL) IS NOT FALSE THEN RAISE EXCEPTION 'NULL doctor must be false, not null'; END IF;

  -- Row validator.
  IF pg_temp.rowerr(pg_temp.mk('Paracetamol 500')) <> 'OK' THEN RAISE EXCEPTION 'catalog-only row should be valid'; END IF;
  IF pg_temp.rowerr(pg_temp.mk('Amox', 'B1', 5, current_date + 100)) <> 'OK' THEN RAISE EXCEPTION 'stock row should be valid'; END IF;
  IF pg_temp.rowerr(pg_temp.mk('A')) <> 'NAME' THEN RAISE EXCEPTION 'one-character name'; END IF;
  IF pg_temp.rowerr(pg_temp.mk(repeat('x', 121))) <> 'NAME' THEN RAISE EXCEPTION 'name over 120 chars'; END IF;
  IF pg_temp.rowerr(pg_temp.mk('Zed', NULL, 0, NULL, '{"form":"pill"}')) <> 'FORM' THEN RAISE EXCEPTION 'bad form'; END IF;
  IF pg_temp.rowerr(pg_temp.mk('Zed', NULL, 0, NULL, '{"schedule_class":"z"}')) <> 'SCHEDULE_CLASS' THEN RAISE EXCEPTION 'bad schedule'; END IF;
  IF pg_temp.rowerr(pg_temp.mk('Zed', NULL, 0, NULL, '{"schedule_class":null}')) <> 'OK' THEN RAISE EXCEPTION 'null schedule is fine'; END IF;
  IF pg_temp.rowerr(pg_temp.mk('Zed', NULL, 0, NULL, '{"unit_of_measure":"box"}')) <> 'UNIT_OF_MEASURE' THEN RAISE EXCEPTION 'bad unit'; END IF;
  IF pg_temp.rowerr(pg_temp.mk('Zed', NULL, 0, NULL, '{"pack_size":0}')) <> 'PACK_SIZE' THEN RAISE EXCEPTION 'zero pack size'; END IF;
  IF pg_temp.rowerr(pg_temp.mk('Zed', NULL, 0, NULL, '{"opening_stock_qty":-1}')) <> 'OPENING_STOCK_QTY' THEN RAISE EXCEPTION 'negative qty'; END IF;
  IF pg_temp.rowerr(pg_temp.mk('Zed', NULL, 5, current_date + 10)) <> 'BATCH_NUMBER' THEN RAISE EXCEPTION 'stock without batch'; END IF;
  IF pg_temp.rowerr(pg_temp.mk('Zed', 'B1', 5, NULL)) <> 'EXPIRY_DATE' THEN RAISE EXCEPTION 'stock without expiry'; END IF;
  IF pg_temp.rowerr(pg_temp.mk('Zed', 'B1', 5, current_date + 10, '{"expiry_date":"2027-02-31"}')) <> 'EXPIRY_DATE' THEN RAISE EXCEPTION 'impossible date'; END IF;
  IF pg_temp.rowerr(pg_temp.mk('Zed', 'B1', 5, current_date + 10, '{"mrp":0}')) <> 'MRP' THEN RAISE EXCEPTION 'zero mrp'; END IF;
  IF pg_temp.rowerr(pg_temp.mk('Zed', 'B1', 5, current_date + 10, '{"cost_price":-2}')) <> 'COST_PRICE' THEN RAISE EXCEPTION 'negative cost'; END IF;
  IF pg_temp.rowerr(pg_temp.mk('Zed', NULL, 0, NULL, jsonb_build_object('manufacturer', repeat('m', 201)))) <> 'FIELD_LENGTH' THEN RAISE EXCEPTION 'long manufacturer'; END IF;
  IF pg_temp.rowerr('"not an object"'::jsonb) <> 'ROW_INVALID' THEN RAISE EXCEPTION 'non-object row'; END IF;

  -- Test 1: a good catalog-only row (no stock) imports and creates no batch.
  r := pg_temp.imp(d_pro, jsonb_build_array(pg_temp.mk('Paracetamol 500')), 'Stock List.CSV');
  IF (r->>'ok')::boolean IS NOT TRUE OR (r->>'inserted')::int <> 1 THEN RAISE EXCEPTION 'T1: %', r; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_batches WHERE doctor_id = d_pro;
  IF n <> 0 THEN RAISE EXCEPTION 'T1: catalog-only row created % batches', n; END IF;
  -- the log keeps only the extension, lower-cased
  SELECT file_name INTO t FROM public.pharmacy_catalog_imports WHERE doctor_id = d_pro ORDER BY created_at DESC LIMIT 1;
  IF t IS DISTINCT FROM '.csv' THEN RAISE EXCEPTION 'T1: file name stored as %', t; END IF;

  -- Test 2: stock creates a batch plus one opening_stock_import movement; cost defaults to MRP.
  r := pg_temp.imp(d_pro, jsonb_build_array(pg_temp.mk('Amoxicillin 250', 'B100', 50, current_date + 300)));
  IF (r->>'inserted')::int <> 1 OR (r->>'cost_price_assumed')::int <> 1 THEN RAISE EXCEPTION 'T2: %', r; END IF;
  SELECT id INTO item FROM public.pharmacy_items WHERE doctor_id = d_pro AND name = 'Amoxicillin 250';
  SELECT count(*) INTO n FROM public.pharmacy_stock_movements
   WHERE item_id = item AND reason = 'opening_stock_import' AND movement_type = 'adjustment' AND qty_delta = 50;
  IF n <> 1 THEN RAISE EXCEPTION 'T2: expected 1 opening movement, got %', n; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_batches
   WHERE item_id = item AND stock_qty = 50 AND cost_price = 50 AND mrp = 50 AND batch_number = 'B100';
  IF n <> 1 THEN RAISE EXCEPTION 'T2: batch not as expected'; END IF;
  -- an explicit cost price is kept and not counted as assumed
  r := pg_temp.imp(d_pro, jsonb_build_array(pg_temp.mk('Cetirizine 10', 'C1', 5, current_date + 300, '{"cost_price":31.5}')));
  IF (r->>'cost_price_assumed')::int <> 0 THEN RAISE EXCEPTION 'T2b: %', r; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_batches b JOIN public.pharmacy_items i ON i.id = b.item_id
   WHERE i.name = 'Cetirizine 10' AND b.cost_price = 31.5;
  IF n <> 1 THEN RAISE EXCEPTION 'T2b: cost price not stored'; END IF;

  -- Test 3: an existing item (same key) is skipped, never merged, even with different stock.
  r := pg_temp.imp(d_pro, jsonb_build_array(pg_temp.mk('  PARACETAMOL 500 ', 'B200', 999, current_date + 300)));
  IF (r->>'duplicates')::int <> 1 OR (r->>'inserted')::int <> 0 THEN RAISE EXCEPTION 'T3: %', r; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_batches b JOIN public.pharmacy_items i ON i.id = b.item_id
   WHERE i.doctor_id = d_pro AND i.name = 'Paracetamol 500';
  IF n <> 0 THEN RAISE EXCEPTION 'T3: a batch was created for a skipped duplicate (%)', n; END IF;
  -- a different strength is a different item
  r := pg_temp.imp(d_pro, jsonb_build_array(pg_temp.mk('Paracetamol 500', NULL, 0, NULL, '{"strength":"650mg"}')));
  IF (r->>'inserted')::int <> 1 THEN RAISE EXCEPTION 'T3b: %', r; END IF;
  -- surrounding spaces in strength/manufacturer do not make a new item
  r := pg_temp.imp(d_pro, jsonb_build_array(pg_temp.mk('Paracetamol 500', NULL, 0, NULL, '{"strength":" 650mg ","manufacturer":" "}')));
  IF (r->>'duplicates')::int <> 1 OR (r->>'inserted')::int <> 0 THEN RAISE EXCEPTION 'T3c: %', r; END IF;

  -- Test 4: a batch already past expiry still imports and is counted.
  r := pg_temp.imp(d_pro, jsonb_build_array(pg_temp.mk('OldStockItem', 'B300', 5, DATE '2020-01-01')));
  IF (r->>'inserted')::int <> 1 OR (r->>'batches_past_expiry')::int <> 1 THEN RAISE EXCEPTION 'T4: %', r; END IF;

  -- Test 5: a bad row is rejected by index and does not block the good rows; in-file repeats count as duplicates.
  r := pg_temp.imp(d_pro, jsonb_build_array(
    pg_temp.mk('GoodItemInMixedFile'),
    jsonb_build_object('name', 'BadItem', 'form', 'not-a-real-form', 'unit_of_measure', 'tablet', 'pack_size', 1, 'opening_stock_qty', 0),
    pg_temp.mk('gooditeminmixedfile')));
  IF (r->>'inserted')::int <> 1 OR (r->>'rejected_count')::int <> 1 OR (r->>'duplicates')::int <> 1
     OR (r#>>'{rejected,0,error}') <> 'FORM' OR (r#>>'{rejected,0,index}')::int <> 2 THEN
    RAISE EXCEPTION 'T5: %', r;
  END IF;

  DELETE FROM public.pharmacy_catalog_imports WHERE doctor_id = d_pro;  -- start a fresh daily window for the next checks
  -- Test 5b: one row per batch (Marg style): later batches of a new item are kept, not dropped.
  r := pg_temp.imp(d_pro, jsonb_build_array(
    pg_temp.mk('MultiBatchItem', NULL, 10, current_date + 300) || jsonb_build_object('batch_number', 'MB1'),
    pg_temp.mk('MultiBatchItem', NULL, 20, current_date + 400) || jsonb_build_object('batch_number', 'MB2')));
  IF (r->>'inserted')::int <> 1 OR (r->>'duplicates')::int <> 0 THEN RAISE EXCEPTION 'T5b: %', r; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_batches b JOIN public.pharmacy_items i ON i.id = b.item_id
   WHERE i.doctor_id = d_pro AND i.name = 'MultiBatchItem';
  IF n <> 2 THEN RAISE EXCEPTION 'T5b: expected 2 batches, got % (result %)', n, r; END IF;

  -- Test 6: payload shape.
  IF (pg_temp.imp(d_pro, '[]'::jsonb))->>'error' <> 'PAYLOAD_INVALID' THEN RAISE EXCEPTION 'T6: empty array'; END IF;
  IF (pg_temp.imp(d_pro, '{"a":1}'::jsonb))->>'error' <> 'PAYLOAD_INVALID' THEN RAISE EXCEPTION 'T6: object payload'; END IF;
  IF (pg_temp.imp(d_pro, (SELECT jsonb_agg(pg_temp.mk('Big ' || g)) FROM generate_series(1, 1001) g)))->>'error' <> 'PAYLOAD_INVALID' THEN
    RAISE EXCEPTION 'T6: over the row cap';
  END IF;

  -- Test 7: strangers are refused, per RPC (anonymous, signed-in without a clinic, staff without
  -- pharmacy.manage, inactive staff).
  t := pg_temp.imp_err(NULL, jsonb_build_array(pg_temp.mk('Stranger A')));
  IF t NOT LIKE '%NOT_ALLOWED%' THEN RAISE EXCEPTION 'T7 anon import: %', t; END IF;
  t := pg_temp.imp_err(nobody, jsonb_build_array(pg_temp.mk('Stranger B')));
  IF t NOT LIKE '%NOT_ALLOWED%' THEN RAISE EXCEPTION 'T7 stranger import: %', t; END IF;
  t := pg_temp.imp_err(s_no, jsonb_build_array(pg_temp.mk('Stranger C')));
  IF t NOT LIKE '%NOT_ALLOWED%' THEN RAISE EXCEPTION 'T7 view-only staff import: %', t; END IF;
  t := pg_temp.imp_err(s_off, jsonb_build_array(pg_temp.mk('Stranger D')));
  IF t NOT LIKE '%NOT_ALLOWED%' THEN RAISE EXCEPTION 'T7 inactive staff import: %', t; END IF;
  IF pg_temp.access(NULL)->>'reason' <> 'no_permission' THEN RAISE EXCEPTION 'T7 anon access'; END IF;
  IF pg_temp.access(nobody)->>'reason' <> 'no_permission' THEN RAISE EXCEPTION 'T7 stranger access'; END IF;
  IF pg_temp.access(s_no)->>'reason' <> 'no_permission' THEN RAISE EXCEPTION 'T7 view-only access'; END IF;
  t := pg_temp.mode_err(NULL, true);
  IF t NOT LIKE '%NOT_ALLOWED%' THEN RAISE EXCEPTION 'T7 anon mode: %', t; END IF;
  t := pg_temp.mode_err(nobody, true);
  IF t NOT LIKE '%NOT_ALLOWED%' THEN RAISE EXCEPTION 'T7 stranger mode: %', t; END IF;
  t := pg_temp.mode_err(s_no, true);
  IF t NOT LIKE '%NOT_ALLOWED%' THEN RAISE EXCEPTION 'T7 view-only mode: %', t; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_items WHERE name LIKE 'Stranger %';
  IF n <> 0 THEN RAISE EXCEPTION 'T7: a refused import still wrote % items', n; END IF;

  -- Test 8: staff with pharmacy.manage imports into THEIR doctor's clinic only.
  r := pg_temp.imp(s_ok, jsonb_build_array(pg_temp.mk('Staff Imported')));
  IF (r->>'inserted')::int <> 1 THEN RAISE EXCEPTION 'T8: %', r; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_items WHERE name = 'Staff Imported' AND doctor_id = d_pro;
  IF n <> 1 THEN RAISE EXCEPTION 'T8: staff import landed in the wrong clinic'; END IF;
  IF pg_temp.access(s_ok)->>'reason' <> 'ok' THEN RAISE EXCEPTION 'T8 staff access'; END IF;

  -- Test 9: plan gating. Free and lapsed clinics get NOT_ELIGIBLE and nothing is written.
  r := pg_temp.imp(d_free, jsonb_build_array(pg_temp.mk('Free Item')));
  IF r->>'error' <> 'NOT_ELIGIBLE' THEN RAISE EXCEPTION 'T9 free: %', r; END IF;
  r := pg_temp.imp(d_lapsed, jsonb_build_array(pg_temp.mk('Lapsed Item')));
  IF r->>'error' <> 'NOT_ELIGIBLE' THEN RAISE EXCEPTION 'T9 lapsed: %', r; END IF;
  r := pg_temp.access(d_free);
  IF (r->>'eligible')::boolean OR r->>'reason' <> 'plan' THEN RAISE EXCEPTION 'T9 access: %', r; END IF;
  -- an override turning the pharmacy feature off also blocks a Pro clinic
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by)
  VALUES (d_other, 'pharmacy', false, d_other);
  r := pg_temp.imp(d_other, jsonb_build_array(pg_temp.mk('Feature Off')));
  IF r->>'error' <> 'NOT_ELIGIBLE' THEN RAISE EXCEPTION 'T9 feature off: %', r; END IF;
  DELETE FROM public.doctor_feature_overrides WHERE doctor_id = d_other AND feature_key = 'pharmacy';

  -- Test 10: clinics are isolated; the same item imports into another clinic.
  r := pg_temp.imp(d_other, jsonb_build_array(pg_temp.mk('Paracetamol 500')));
  IF (r->>'inserted')::int <> 1 THEN RAISE EXCEPTION 'T10: %', r; END IF;

  -- Test 11: migration mode: the owner sets it (row created if missing), staff with manage too.
  t := pg_temp.mode_err(d_pro, true);
  IF t <> 'NO_ERROR' THEN RAISE EXCEPTION 'T11: %', t; END IF;
  IF NOT (SELECT migration_mode FROM public.pharmacy_settings WHERE doctor_id = d_pro) THEN RAISE EXCEPTION 'T11: flag not set'; END IF;
  t := pg_temp.mode_err(s_ok, false);
  IF t <> 'NO_ERROR' OR (SELECT migration_mode FROM public.pharmacy_settings WHERE doctor_id = d_pro) THEN RAISE EXCEPTION 'T11: staff toggle %', t; END IF;

  -- Test 12: the daily limits. Lower the cap to the number of imports already logged for d_other.
  SELECT count(*) INTO n FROM public.pharmacy_catalog_imports WHERE doctor_id = d_other;
  UPDATE public.platform_settings SET value = to_jsonb(n) WHERE key = 'pharmacy_import_max_per_day';
  r := pg_temp.imp(d_other, jsonb_build_array(pg_temp.mk('Over The Limit')));
  IF r->>'error' <> 'DAILY_LIMIT' THEN RAISE EXCEPTION 'T12 imports/day: %', r; END IF;
  UPDATE public.platform_settings SET value = '5'::jsonb WHERE key = 'pharmacy_import_max_per_day';
  UPDATE public.platform_settings SET value = '2'::jsonb WHERE key = 'pharmacy_import_max_rows_per_day';
  r := pg_temp.imp(d_other, jsonb_build_array(pg_temp.mk('Row A'), pg_temp.mk('Row B')));
  IF r->>'error' <> 'DAILY_LIMIT' THEN RAISE EXCEPTION 'T12 rows/day (incoming over): %', r; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_items WHERE doctor_id = d_other AND name IN ('Row A', 'Row B');
  IF n <> 0 THEN RAISE EXCEPTION 'T12: a refused import wrote % items', n; END IF;
  UPDATE public.platform_settings SET value = '2000'::jsonb WHERE key = 'pharmacy_import_max_rows_per_day';

  RAISE NOTICE 'pass';
END $$;

SELECT 'pass' AS result;

ROLLBACK;

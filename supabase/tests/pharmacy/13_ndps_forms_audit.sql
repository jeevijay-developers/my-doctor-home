-- NDPS Forms 3D/3E/3H, day close and status (20261204110000_pharmacy_modes_registers.sql).
-- Rolled back; leaves no data. Prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/13_ndps_forms_audit.sql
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

-- Run a statement as a user; returns 'NO_ERROR' or 'SQLSTATE:message'.
CREATE FUNCTION pg_temp.q(uid uuid, stmt text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    PERFORM pg_temp.act(uid);
    EXECUTE stmt;
    PERFORM pg_temp.clear();
    RETURN 'NO_ERROR';
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.clear();
    RETURN SQLSTATE || ':' || SQLERRM;
  END;
END $f$;

-- Run a statement that returns one uuid, as a user (raises if it fails).
CREATE FUNCTION pg_temp.u(uid uuid, stmt text) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE r uuid;
BEGIN
  PERFORM pg_temp.act(uid);
  EXECUTE stmt INTO r;
  PERFORM pg_temp.clear();
  RETURN r;
END $f$;

-- Run a statement that returns one bigint (e.g. a count), as a user.
CREATE FUNCTION pg_temp.n(uid uuid, stmt text) RETURNS bigint LANGUAGE plpgsql AS $f$
DECLARE r bigint;
BEGIN
  PERFORM pg_temp.act(uid);
  EXECUTE stmt INTO r;
  PERFORM pg_temp.clear();
  RETURN r;
END $f$;

-- Run a statement that returns jsonb, as a user.
CREATE FUNCTION pg_temp.j(uid uuid, stmt text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.act(uid);
  EXECUTE stmt INTO r;
  PERFORM pg_temp.clear();
  RETURN r;
END $f$;

-- Run a statement as the superuser (no JWT) and report 'NO_ERROR' or the message.
CREATE FUNCTION pg_temp.su(stmt text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  EXECUTE stmt;
  RETURN 'NO_ERROR';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE || ':' || SQLERRM;
END $f$;

DO $$
DECLARE
  d  uuid := gen_random_uuid();
  d2 uuid := gen_random_uuid();
  viewer uuid := gen_random_uuid();      -- pharmacy.view
  mgr uuid := gen_random_uuid();         -- pharmacy.view + pharmacy.manage + pharmacy.dispense
  noperm uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  item uuid; item_plain uuid; b uuid;
  pat uuid;
  sup uuid; grn uuid; grnl uuid;
  s1 uuid; s2 uuid; s3 uuid; ln2 uuid;
  res text; n bigint; k int;
  j jsonb; pack jsonb;
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Narc"}'::jsonb
  FROM unnest(ARRAY[d, d2]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb
  FROM unnest(ARRAY[viewer, mgr, noperm, stranger]) AS u;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (viewer, d, 'Viewer', 'v-' || viewer, '+1791' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"pharmacy.view": true}'::jsonb, d, 'active'),
         (mgr, d, 'Manager', 'm-' || mgr, '+1792' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"pharmacy.view": true, "pharmacy.manage": true, "pharmacy.dispense": true}'::jsonb, d, 'active'),
         (noperm, d, 'Nobody', 'n-' || noperm, '+1793' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{}'::jsonb, d, 'active');

  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, schedule_class, strength)
    VALUES (d, 'Morphine Inj', 'injection', 1, 'ndps', '10 mg/ml') RETURNING id INTO item;
  INSERT INTO public.pharmacy_gst_rates (item_id, rate_percent, effective_from) VALUES (item, 5, current_date - 30);
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size) VALUES (d, 'Plain', 'tablet', 1) RETURNING id INTO item_plain;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, item, 'N1', current_date + 200, 50, 30, 50) RETURNING id INTO b;
  -- yesterday's receipt of 50 from a supplier through a GRN
  INSERT INTO public.pharmacy_suppliers (doctor_id, name) VALUES (d, 'Govt Stores') RETURNING id INTO sup;
  INSERT INTO public.pharmacy_grn (doctor_id, supplier_id, grn_number) VALUES (d, sup, 'GRN-N-1') RETURNING id INTO grn;
  INSERT INTO public.pharmacy_grn_lines (grn_id, item_id, batch_number, expiry_date, received_qty, unit_cost, mrp)
    VALUES (grn, item, 'N1', current_date + 200, 50, 30, 50) RETURNING id INTO grnl;
  INSERT INTO public.pharmacy_stock_movements (doctor_id, batch_id, item_id, movement_type, qty_delta, reference_table, reference_id, created_at)
    VALUES (d, b, item, 'grn_receipt', 50, 'pharmacy_grn_lines', grnl, now() - interval '1 day');
  INSERT INTO public.patients (doctor_id, name, phone, age, gender, address)
    VALUES (d, 'Chandra Patient', '9000013001', 60, 'male', '5 Hill Street') RETURNING id INTO pat;

  -- today: two sales (5 and 3 units) and a return of 1
  s1 := pg_temp.u(d, format('SELECT public.create_otc_sale(%L, %L::jsonb, ''cash'', NULL)', pat,
                    jsonb_build_array(jsonb_build_object('item_id', item, 'qty', 5))));
  s2 := pg_temp.u(mgr, format('SELECT public.create_otc_sale(%L, %L::jsonb, ''cash'', NULL)', pat,
                    jsonb_build_array(jsonb_build_object('item_id', item, 'qty', 3))));
  SELECT id INTO ln2 FROM public.pharmacy_sale_lines WHERE sale_id = s2;
  PERFORM pg_temp.q(d, format('SELECT public.return_sale_line(%L, 1, ''patient refused'')', ln2));

  -- ---- Form 3D ----
  j := pg_temp.j(viewer, format('SELECT jsonb_agg(to_jsonb(f) ORDER BY f.entry_date) FROM public.get_ndps_form_register(%L, ''3D'', current_date - 3, current_date + 1) f', d));
  IF jsonb_array_length(j) <> 2 THEN RAISE EXCEPTION '3D should have 2 day rows, got %', j; END IF;
  IF j -> 0 ->> 'form' <> '3D' OR (j -> 0 ->> 'entry_date')::date <> today - 1
     OR (j -> 0 ->> 'opening_stock')::numeric <> 0 OR (j -> 0 ->> 'qty_received')::numeric <> 50
     OR j -> 0 ->> 'received_from' <> 'Govt Stores' OR j -> 0 ->> 'document_ref' <> 'GRN-N-1'
     OR (j -> 0 ->> 'closing_stock')::numeric <> 50 OR (j -> 0 ->> 'day_closed')::boolean THEN
    RAISE EXCEPTION '3D yesterday wrong: %', j -> 0;
  END IF;
  IF (j -> 1 ->> 'opening_stock')::numeric <> 50 OR (j -> 1 ->> 'qty_received')::numeric <> 0
     OR (j -> 1 ->> 'qty_dispensed')::numeric <> 8 OR (j -> 1 ->> 'qty_returned')::numeric <> 1
     OR (j -> 1 ->> 'closing_stock')::numeric <> 43 OR j -> 1 -> 'authorised_limit' <> 'null'::jsonb
     OR j -> 1 ->> 'item_name' <> 'Morphine Inj' THEN
    RAISE EXCEPTION '3D today wrong: %', j -> 1;
  END IF;
  IF jsonb_array_length(j -> 1 -> 'dispensed_to') <> 1
     OR j -> 1 -> 'dispensed_to' -> 0 ->> 'name' <> 'Chandra Patient'
     OR j -> 1 -> 'dispensed_to' -> 0 ->> 'address' <> '5 Hill Street'
     OR (j -> 1 -> 'dispensed_to' -> 0 ->> 'qty')::numeric <> 8 THEN
    RAISE EXCEPTION '3D dispensed_to wrong: %', j -> 1 -> 'dispensed_to';
  END IF;
  -- ---- Form 3H: same account, patient reference + qty only ----
  j := pg_temp.j(d, format('SELECT jsonb_agg(to_jsonb(f) ORDER BY f.entry_date) FROM public.get_ndps_form_register(%L, ''3H'', current_date - 3, current_date + 1) f', d));
  IF j -> 0 ->> 'form' <> '3H' OR (j -> 1 ->> 'closing_stock')::numeric <> 43
     OR (j -> 1 -> 'dispensed_to' -> 0) ? 'name' OR NOT ((j -> 1 -> 'dispensed_to' -> 0) ? 'patient_ref') THEN
    RAISE EXCEPTION '3H wrong: %', j -> 1;
  END IF;
  -- ---- Form 3E: per patient dispensing + the return ----
  j := pg_temp.j(viewer, format('SELECT jsonb_agg(to_jsonb(f) ORDER BY f.drug_qty DESC) FROM public.get_ndps_form_register(%L, ''3E'', current_date - 3, current_date + 1) f', d));
  IF jsonb_array_length(j) <> 3 OR (j -> 0 ->> 'drug_qty')::numeric <> 5 OR (j -> 2 ->> 'drug_qty')::numeric <> -1
     OR j -> 0 ->> 'patient_name' <> 'Chandra Patient' OR j -> 0 ->> 'patient_address' <> '5 Hill Street'
     OR j -> 0 ->> 'patient_phone' <> '9000013001' OR j -> 2 ->> 'remarks' NOT LIKE 'Returned to stock: patient refused' THEN
    RAISE EXCEPTION '3E wrong: %', j;
  END IF;
  -- ranges / form / permissions
  res := pg_temp.q(d, format('SELECT * FROM public.get_ndps_form_register(%L, ''3X'', current_date - 3, current_date)', d));
  IF res NOT LIKE '%INVALID_FORM%' THEN RAISE EXCEPTION 'bad form: %', res; END IF;
  res := pg_temp.q(d, format('SELECT * FROM public.get_ndps_form_register(%L, ''3D'', current_date, current_date - 3)', d));
  IF res NOT LIKE '%INVALID_DATE_RANGE%' THEN RAISE EXCEPTION 'inverted: %', res; END IF;
  res := pg_temp.q(d, format('SELECT * FROM public.get_ndps_form_register(%L, ''3D'', current_date - 500, current_date)', d));
  IF res NOT LIKE '%RANGE_TOO_WIDE%' THEN RAISE EXCEPTION 'wide: %', res; END IF;
  FOREACH k IN ARRAY ARRAY[1,2,3,4] LOOP
    res := pg_temp.q(CASE k WHEN 1 THEN NULL WHEN 2 THEN stranger WHEN 3 THEN noperm ELSE d2 END,
      format('SELECT * FROM public.get_ndps_form_register(%L, ''3E'', current_date - 3, current_date)', d));
    IF res NOT LIKE '%PERMISSION_DENIED%' THEN RAISE EXCEPTION 'form RPC case % must be denied, got %', k, res; END IF;
    res := pg_temp.q(CASE k WHEN 1 THEN NULL WHEN 2 THEN stranger WHEN 3 THEN noperm ELSE d2 END,
      format('SELECT * FROM public.get_ndps_day_close_status(%L, current_date - 3, current_date)', d));
    IF res NOT LIKE '%PERMISSION_DENIED%' THEN RAISE EXCEPTION 'status RPC case % must be denied, got %', k, res; END IF;
    res := pg_temp.q(CASE k WHEN 1 THEN NULL WHEN 2 THEN stranger WHEN 3 THEN noperm ELSE d2 END,
      format('SELECT public.close_ndps_day(%L, current_date - 1)', d));
    IF res NOT LIKE '%PERMISSION_DENIED%' THEN RAISE EXCEPTION 'close RPC case % must be denied, got %', k, res; END IF;
  END LOOP;
  -- the clinic's own ledger is invisible to others
  IF pg_temp.n(d2, 'SELECT count(*) FROM public.pharmacy_ndps_ledger') <> 0 THEN RAISE EXCEPTION 'ledger leaked'; END IF;
  IF pg_temp.n(d, 'SELECT count(*) FROM public.pharmacy_ndps_ledger') <> 4 THEN RAISE EXCEPTION 'owner ledger should have 4 rows'; END IF;

  -- ---- Day close ----
  -- view-only staff reads the status but cannot close
  j := pg_temp.j(viewer, format('SELECT jsonb_agg(to_jsonb(s) ORDER BY s.close_date) FROM public.get_ndps_day_close_status(%L, current_date - 3, current_date + 1) s', d));
  IF jsonb_array_length(j) <> 2 OR j -> 0 ->> 'status' <> 'open' OR j -> 1 ->> 'status' <> 'open'
     OR (j -> 1 ->> 'closing_stock')::numeric <> 43 OR (j -> 1 ->> 'movement_count')::int <> 3 THEN
    RAISE EXCEPTION 'initial status wrong: %', j;
  END IF;
  res := pg_temp.q(viewer, format('SELECT public.close_ndps_day(%L, current_date - 1)', d));
  IF res NOT LIKE '%PERMISSION_DENIED%' THEN RAISE EXCEPTION 'view-only staff must not close, got %', res; END IF;
  res := pg_temp.q(d, format('SELECT public.close_ndps_day(%L, %L)', d, today + 1));
  IF res NOT LIKE '%DATE_IN_FUTURE%' THEN RAISE EXCEPTION 'future date: %', res; END IF;
  res := pg_temp.q(d, format('SELECT public.close_ndps_day(%L, NULL)', d));
  IF res NOT LIKE '%INVALID_DATE_RANGE%' THEN RAISE EXCEPTION 'null date: %', res; END IF;
  res := pg_temp.q(d, format('SELECT public.close_ndps_day(%L, %L)', d, today - 10));
  IF res NOT LIKE '%NOTHING_TO_CLOSE%' THEN RAISE EXCEPTION 'empty day: %', res; END IF;

  IF pg_temp.n(d, format('SELECT public.close_ndps_day(%L, %L)', d, today - 1)) <> 1 THEN RAISE EXCEPTION 'should close 1 item'; END IF;
  res := pg_temp.q(d, format('SELECT public.close_ndps_day(%L, %L)', d, today - 1));
  IF res NOT LIKE '%ALREADY_CLOSED%' THEN RAISE EXCEPTION 'second close: %', res; END IF;
  SELECT opening_balance, closing_balance INTO n, k FROM public.pharmacy_ndps_day_close WHERE doctor_id = d AND close_date = today - 1;
  IF n <> 0 OR k <> 50 THEN RAISE EXCEPTION 'yesterday close balances wrong % / %', n, k; END IF;

  -- manager (pharmacy.manage) closes today; later sale shows up as a late entry
  PERFORM pg_temp.n(mgr, format('SELECT public.close_ndps_day(%L, %L)', d, today));
  IF (SELECT closed_by FROM public.pharmacy_ndps_day_close WHERE doctor_id = d AND close_date = today) <> mgr
     OR (SELECT closing_balance FROM public.pharmacy_ndps_day_close WHERE doctor_id = d AND close_date = today) <> 43
     OR (SELECT opening_balance FROM public.pharmacy_ndps_day_close WHERE doctor_id = d AND close_date = today) <> 50 THEN
    RAISE EXCEPTION 'today close wrong';
  END IF;
  j := pg_temp.j(viewer, format('SELECT jsonb_agg(to_jsonb(s) ORDER BY s.close_date) FROM public.get_ndps_day_close_status(%L, current_date - 3, current_date + 1) s', d));
  IF j -> 0 ->> 'status' <> 'closed' OR j -> 1 ->> 'status' <> 'closed' THEN RAISE EXCEPTION 'both days should be closed: %', j; END IF;
  -- the closed flag shows on the form
  j := pg_temp.j(d, format('SELECT jsonb_agg(to_jsonb(f) ORDER BY f.entry_date) FROM public.get_ndps_form_register(%L, ''3D'', current_date - 3, current_date + 1) f', d));
  IF NOT (j -> 0 ->> 'day_closed')::boolean OR NOT (j -> 1 ->> 'day_closed')::boolean THEN RAISE EXCEPTION '3D closed flag missing'; END IF;

  -- a movement recorded after the close (a transaction's now() is fixed, so date it 1 s ahead)
  INSERT INTO public.pharmacy_stock_movements (doctor_id, batch_id, item_id, movement_type, qty_delta, reason, created_at)
    VALUES (d, b, item, 'adjustment', -2, 'breakage', now() + interval '1 second');
  j := pg_temp.j(d, format('SELECT jsonb_agg(to_jsonb(s) ORDER BY s.close_date) FROM public.get_ndps_day_close_status(%L, current_date - 3, current_date + 1) s', d));
  IF j -> 1 ->> 'status' <> 'closed_late_entries' OR (j -> 1 ->> 'late_entry_count')::int <> 1 THEN
    RAISE EXCEPTION 'late entry not flagged: %', j -> 1;
  END IF;
  res := pg_temp.q(d, format('SELECT public.close_ndps_day(%L, %L)', d, today));
  IF res NOT LIKE '%ALREADY_CLOSED%' THEN RAISE EXCEPTION 're-close after late entry: %', res; END IF;

  -- closed rows are frozen for every role; only the RPC creates them
  res := pg_temp.su(format('UPDATE public.pharmacy_ndps_day_close SET closing_balance = 1 WHERE doctor_id = %L', d));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'day close update: %', res; END IF;
  res := pg_temp.su(format('DELETE FROM public.pharmacy_ndps_day_close WHERE doctor_id = %L', d));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'day close delete: %', res; END IF;
  res := pg_temp.q(d, format('UPDATE public.pharmacy_ndps_day_close SET closing_balance = 1 WHERE doctor_id = %L', d));
  IF res = 'NO_ERROR' AND EXISTS (SELECT 1 FROM public.pharmacy_ndps_day_close WHERE closing_balance = 1) THEN
    RAISE EXCEPTION 'owner changed a day close';
  END IF;
  res := pg_temp.q(d, format('INSERT INTO public.pharmacy_ndps_day_close (doctor_id, item_id, close_date, opening_balance, closing_balance) VALUES (%L, %L, current_date - 5, 0, 0)', d, item));
  IF res = 'NO_ERROR' THEN RAISE EXCEPTION 'clients must not insert day closes directly'; END IF;
  IF pg_temp.n(d2, 'SELECT count(*) FROM public.pharmacy_ndps_day_close') <> 0
     OR pg_temp.n(noperm, 'SELECT count(*) FROM public.pharmacy_ndps_day_close') <> 0
     OR pg_temp.n(viewer, 'SELECT count(*) FROM public.pharmacy_ndps_day_close') <> 2 THEN
    RAISE EXCEPTION 'day close RLS wrong';
  END IF;

  -- cascade from the clinic row still works (FK cascade is the only legal delete): clinic d2 has a mode log
  PERFORM pg_temp.q(d2, 'SELECT public.set_pharmacy_dispensing_mode(''licensed_pharmacy'')');
  res := pg_temp.su(format('DELETE FROM public.profiles WHERE id = %L', d2));
  IF res <> 'NO_ERROR' THEN RAISE EXCEPTION 'clinic delete cascade must still work, got %', res; END IF;
  IF EXISTS (SELECT 1 FROM public.pharmacy_mode_change_log WHERE doctor_id = d2) THEN
    RAISE EXCEPTION 'mode log should have cascaded away with its clinic';
  END IF;

  -- ---- Pack carries the new NDPS keys ----
  pack := pg_temp.j(viewer, format('SELECT public.get_inspection_pack(%L, current_date - 3, current_date + 1)', d));
  IF jsonb_array_length(pack -> 'ndps_form_3d') <> 2 OR jsonb_array_length(pack -> 'ndps_form_3h') <> 2
     OR jsonb_array_length(pack -> 'ndps_form_3e') <> 3 OR jsonb_array_length(pack -> 'ndps_day_close_status') <> 2 THEN
    RAISE EXCEPTION 'pack NDPS sections wrong: %', jsonb_build_object(
      '3d', jsonb_array_length(pack -> 'ndps_form_3d'), '3e', jsonb_array_length(pack -> 'ndps_form_3e'));
  END IF;

  RAISE NOTICE 'pass';
END $$;

SELECT 'pass' AS result;

ROLLBACK;

-- Pharmacy modes + registers (20261204110000_pharmacy_modes_registers.sql): dispensing mode is read
-- by sales (PATIENT_REQUIRED, gap-free per-clinic label_number, mode snapshot), mode change log,
-- Schedule K / Schedule X registers, append-only guards, inspection pack additions.
-- Rolled back; leaves no data. Prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/12_modes_registers.sql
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
  viewer uuid := gen_random_uuid();      -- staff of d: pharmacy.view
  disp uuid := gen_random_uuid();        -- staff of d: pharmacy.dispense only
  noperm uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  item uuid; item_x uuid; item2 uuid;
  p1 uuid; p2 uuid; p_other uuid;
  rx_pat uuid; rx_nopat uuid;
  s_legacy uuid; s1 uuid; s2 uuid; s_o uuid; s3 uuid; s_rx uuid; s_lic uuid; s5 uuid; s_x uuid;
  l_x uuid;
  res text;
  n bigint;
  lines jsonb; lines_x jsonb; lines_big jsonb;
  pack jsonb;
  j jsonb;
  rec record;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Pharm"}'::jsonb
  FROM unnest(ARRAY[d, d2]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb
  FROM unnest(ARRAY[viewer, disp, noperm, stranger]) AS u;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (viewer, d, 'Viewer', 'v-' || viewer, '+1781' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"pharmacy.view": true}'::jsonb, d, 'active'),
         (disp, d, 'Dispenser', 'd-' || disp, '+1782' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"pharmacy.dispense": true}'::jsonb, d, 'active'),
         (noperm, d, 'Nobody', 'n-' || noperm, '+1783' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{}'::jsonb, d, 'active');

  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, strength) VALUES (d, 'Paracetamol 500', 'tablet', 10, '500 mg')
    RETURNING id INTO item;
  INSERT INTO public.pharmacy_gst_rates (item_id, rate_percent, effective_from) VALUES (item, 5, current_date - 30);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, item, 'K1', current_date + 200, 20, 15, 500);
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, schedule_class) VALUES (d, 'Isotretinoin X', 'capsule', 10, 'x')
    RETURNING id INTO item_x;
  INSERT INTO public.pharmacy_gst_rates (item_id, rate_percent, effective_from) VALUES (item_x, 12, current_date - 30);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, item_x, 'X1', current_date + 200, 100, 60, 50);
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size) VALUES (d2, 'Other Paracetamol', 'tablet', 10)
    RETURNING id INTO item2;
  INSERT INTO public.pharmacy_gst_rates (item_id, rate_percent, effective_from) VALUES (item2, 5, current_date - 30);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d2, item2, 'O1', current_date + 200, 20, 15, 500);

  INSERT INTO public.patients (doctor_id, name, phone, age, gender, address)
    VALUES (d, 'Asha One', '9000012001', 30, 'female', '12 Park Road') RETURNING id INTO p1;
  INSERT INTO public.patients (doctor_id, name, phone, age, gender)
    VALUES (d, 'Bela Two', '9000012002', 41, 'female') RETURNING id INTO p2;
  INSERT INTO public.patients (doctor_id, name, phone, age, gender)
    VALUES (d2, 'Other Clinic Pat', '9000012003', 50, 'male') RETURNING id INTO p_other;
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date)
    VALUES (d, p1, 'Asha One', current_date) RETURNING id INTO rx_pat;
  INSERT INTO public.prescriptions (doctor_id, patient_name, date)
    VALUES (d, 'Walk In Rx', current_date) RETURNING id INTO rx_nopat;

  lines := jsonb_build_array(jsonb_build_object('item_id', item, 'qty', 2));
  lines_x := jsonb_build_array(jsonb_build_object('item_id', item_x, 'qty', 3));
  lines_big := jsonb_build_array(jsonb_build_object('item_id', item, 'qty', 100000));

  -- ---- 1. No mode confirmed yet: legacy behaviour (no patient needed, nothing recorded) ----
  s_legacy := pg_temp.u(d, format('SELECT public.create_otc_sale(NULL, %L::jsonb, ''cash'', NULL)', lines));
  IF (SELECT dispensing_mode FROM public.pharmacy_sales WHERE id = s_legacy) IS NOT NULL
     OR (SELECT label_number FROM public.pharmacy_sales WHERE id = s_legacy) IS NOT NULL THEN
    RAISE EXCEPTION 'unconfigured clinic must not get mode/label';
  END IF;

  -- ---- 2. Switching mode: owner only, logged ----
  res := pg_temp.q(viewer, 'SELECT public.set_pharmacy_dispensing_mode(''doctor_dispensary'')');
  IF res NOT LIKE '%PERMISSION_DENIED%' THEN RAISE EXCEPTION 'staff must not set the mode, got %', res; END IF;
  res := pg_temp.q(stranger, 'SELECT public.set_pharmacy_dispensing_mode(''doctor_dispensary'')');
  IF res NOT LIKE '%PERMISSION_DENIED%' THEN RAISE EXCEPTION 'stranger must not set the mode, got %', res; END IF;
  res := pg_temp.q(d, 'SELECT public.set_pharmacy_dispensing_mode(''bogus'')');
  IF res NOT LIKE '%MODE_INVALID%' THEN RAISE EXCEPTION 'bad mode should be MODE_INVALID, got %', res; END IF;
  PERFORM pg_temp.q(d, 'SELECT public.set_pharmacy_dispensing_mode(''doctor_dispensary'')');
  SELECT count(*) INTO n FROM public.pharmacy_mode_change_log
   WHERE doctor_id = d AND from_mode IS NULL AND to_mode = 'doctor_dispensary' AND changed_by = d;
  IF n <> 1 THEN RAISE EXCEPTION 'first mode choice not logged (%)', n; END IF;
  PERFORM pg_temp.q(d, 'SELECT public.set_pharmacy_dispensing_mode(''doctor_dispensary'')');  -- same mode again
  SELECT count(*) INTO n FROM public.pharmacy_mode_change_log WHERE doctor_id = d;
  IF n <> 1 THEN RAISE EXCEPTION 'unchanged mode must not add a log row (%)', n; END IF;

  -- ---- 3. Dispensary mode: patient required, labels gap-free ----
  res := pg_temp.q(d, format('SELECT public.create_otc_sale(NULL, %L::jsonb, ''cash'', NULL)', lines));
  IF res NOT LIKE '%PATIENT_REQUIRED%' THEN RAISE EXCEPTION 'dispensary sale without patient: %', res; END IF;
  res := pg_temp.q(d, format('SELECT public.create_otc_sale(%L, %L::jsonb, ''cash'', NULL)', p_other, lines));
  IF res NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'other clinic patient should be NOT_FOUND, got %', res; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_label_counters WHERE doctor_id = d;
  IF n <> 0 THEN RAISE EXCEPTION 'refused sales must not touch the label counter'; END IF;

  s1 := pg_temp.u(d, format('SELECT public.create_otc_sale(%L, %L::jsonb, ''cash'', NULL)', p1, lines));
  s2 := pg_temp.u(disp, format('SELECT public.create_otc_sale(%L, %L::jsonb, NULL, NULL)', p2, lines));
  IF (SELECT label_number FROM public.pharmacy_sales WHERE id = s1) <> 1
     OR (SELECT label_number FROM public.pharmacy_sales WHERE id = s2) <> 2 THEN
    RAISE EXCEPTION 'labels should be 1 then 2';
  END IF;
  IF (SELECT dispensing_mode FROM public.pharmacy_sales WHERE id = s1) <> 'doctor_dispensary' THEN
    RAISE EXCEPTION 'mode snapshot missing';
  END IF;
  SELECT patient_name_snapshot, patient_age_snapshot, patient_gender_snapshot, patient_address_snapshot
    INTO rec FROM public.pharmacy_sales WHERE id = s1;
  IF rec.patient_name_snapshot <> 'Asha One' OR rec.patient_age_snapshot <> 30
     OR rec.patient_gender_snapshot <> 'female' OR rec.patient_address_snapshot <> '12 Park Road' THEN
    RAISE EXCEPTION 'patient snapshot wrong';
  END IF;

  -- another clinic has its own sequence
  PERFORM pg_temp.q(d2, 'SELECT public.set_pharmacy_dispensing_mode(''doctor_dispensary'')');
  s_o := pg_temp.u(d2, format('SELECT public.create_otc_sale(%L, %L::jsonb, ''cash'', NULL)', p_other,
                              jsonb_build_array(jsonb_build_object('item_id', item2, 'qty', 1))));
  IF (SELECT label_number FROM public.pharmacy_sales WHERE id = s_o) <> 1 THEN
    RAISE EXCEPTION 'clinic d2 must start at label 1';
  END IF;

  -- a failed sale (not enough stock) gives its number back: no gap
  res := pg_temp.q(d, format('SELECT public.create_otc_sale(%L, %L::jsonb, ''cash'', NULL)', p1, lines_big));
  IF res NOT LIKE '%INSUFFICIENT_STOCK%' THEN RAISE EXCEPTION 'expected INSUFFICIENT_STOCK, got %', res; END IF;
  s3 := pg_temp.u(d, format('SELECT public.create_otc_sale(%L, %L::jsonb, ''cash'', NULL)', p1, lines));
  IF (SELECT label_number FROM public.pharmacy_sales WHERE id = s3) <> 3 THEN
    RAISE EXCEPTION 'failed sale left a gap in labels';
  END IF;

  -- prescription dispensing: patient comes from the prescription
  s_rx := pg_temp.u(d, format('SELECT public.dispense_prescription(%L, %L::jsonb)', rx_pat, lines));
  IF (SELECT label_number FROM public.pharmacy_sales WHERE id = s_rx) <> 4 THEN
    RAISE EXCEPTION 'prescription sale should get label 4';
  END IF;
  res := pg_temp.q(d, format('SELECT public.dispense_prescription(%L, %L::jsonb)', rx_nopat, lines));
  IF res NOT LIKE '%PATIENT_REQUIRED%' THEN RAISE EXCEPTION 'rx without patient: %', res; END IF;

  -- ---- 4. Switch to licensed pharmacy: no patient, no label; history keeps its snapshot ----
  PERFORM pg_temp.q(d, 'SELECT public.set_pharmacy_dispensing_mode(''licensed_pharmacy'')');
  SELECT count(*) INTO n FROM public.pharmacy_mode_change_log
   WHERE doctor_id = d AND from_mode = 'doctor_dispensary' AND to_mode = 'licensed_pharmacy';
  IF n <> 1 THEN RAISE EXCEPTION 'mode switch not logged'; END IF;
  s_lic := pg_temp.u(d, format('SELECT public.create_otc_sale(NULL, %L::jsonb, ''cash'', NULL)', lines));
  IF (SELECT label_number FROM public.pharmacy_sales WHERE id = s_lic) IS NOT NULL
     OR (SELECT dispensing_mode FROM public.pharmacy_sales WHERE id = s_lic) <> 'licensed_pharmacy' THEN
    RAISE EXCEPTION 'licensed sale: no label, mode snapshot licensed_pharmacy';
  END IF;
  IF (SELECT dispensing_mode FROM public.pharmacy_sales WHERE id = s1) <> 'doctor_dispensary'
     OR (SELECT label_number FROM public.pharmacy_sales WHERE id = s1) <> 1 THEN
    RAISE EXCEPTION 'mode switch rewrote history';
  END IF;
  PERFORM pg_temp.q(d, 'SELECT public.set_pharmacy_dispensing_mode(''doctor_dispensary'')');
  s5 := pg_temp.u(d, format('SELECT public.create_otc_sale(%L, %L::jsonb, ''cash'', NULL)', p2, lines));
  IF (SELECT label_number FROM public.pharmacy_sales WHERE id = s5) <> 5 THEN
    RAISE EXCEPTION 'label sequence must continue across a mode switch (expected 5)';
  END IF;

  -- mode change log readable by viewer and owner, not by others
  IF pg_temp.n(viewer, format('SELECT count(*) FROM public.pharmacy_mode_change_log WHERE doctor_id = %L', d)) <> 3 THEN
    RAISE EXCEPTION 'viewer should see 3 log rows';
  END IF;
  IF pg_temp.n(d2, format('SELECT count(*) FROM public.pharmacy_mode_change_log WHERE doctor_id = %L', d)) <> 0
     OR pg_temp.n(noperm, 'SELECT count(*) FROM public.pharmacy_mode_change_log') <> 0 THEN
    RAISE EXCEPTION 'mode log leaked';
  END IF;
  res := pg_temp.q(d, format('INSERT INTO public.pharmacy_mode_change_log (doctor_id, to_mode) VALUES (%L, ''licensed_pharmacy'')', d));
  IF res = 'NO_ERROR' THEN RAISE EXCEPTION 'clients must not write the mode log'; END IF;

  -- ---- 5. Schedule K register ----
  res := pg_temp.q(NULL, format('SELECT * FROM public.get_schedule_k_register(%L, current_date - 1, current_date)', d));
  IF res NOT LIKE '%PERMISSION_DENIED%' THEN RAISE EXCEPTION 'no-JWT K should be denied, got %', res; END IF;
  res := pg_temp.q(stranger, format('SELECT * FROM public.get_schedule_k_register(%L, current_date - 1, current_date)', d));
  IF res NOT LIKE '%PERMISSION_DENIED%' THEN RAISE EXCEPTION 'stranger K: %', res; END IF;
  res := pg_temp.q(noperm, format('SELECT * FROM public.get_schedule_k_register(%L, current_date - 1, current_date)', d));
  IF res NOT LIKE '%PERMISSION_DENIED%' THEN RAISE EXCEPTION 'staff w/o view K: %', res; END IF;
  res := pg_temp.q(disp, format('SELECT * FROM public.get_schedule_k_register(%L, current_date - 1, current_date)', d));
  IF res NOT LIKE '%PERMISSION_DENIED%' THEN RAISE EXCEPTION 'dispense-only staff K: %', res; END IF;
  res := pg_temp.q(d2, format('SELECT * FROM public.get_schedule_k_register(%L, current_date - 1, current_date)', d));
  IF res NOT LIKE '%PERMISSION_DENIED%' THEN RAISE EXCEPTION 'other clinic K: %', res; END IF;
  res := pg_temp.q(d, format('SELECT * FROM public.get_schedule_k_register(%L, current_date, current_date - 1)', d));
  IF res NOT LIKE '%INVALID_DATE_RANGE%' THEN RAISE EXCEPTION 'K inverted range: %', res; END IF;
  res := pg_temp.q(d, format('SELECT * FROM public.get_schedule_k_register(%L, current_date - 400, current_date)', d));
  IF res NOT LIKE '%RANGE_TOO_WIDE%' THEN RAISE EXCEPTION 'K wide range: %', res; END IF;

  -- 1,2,3,4,5 labelled (one line each); the legacy and licensed sales are absent
  IF pg_temp.n(viewer, format('SELECT count(*) FROM public.get_schedule_k_register(%L, current_date - 1, current_date + 1)', d)) <> 5 THEN
    RAISE EXCEPTION 'viewer should read 5 Schedule K rows';
  END IF;
  IF pg_temp.n(d, format('SELECT count(*) FROM public.get_schedule_k_register(%L, current_date - 1, current_date + 1) WHERE patient_name IS NULL', d)) <> 0 THEN
    RAISE EXCEPTION 'K rows must carry the patient name';
  END IF;
  IF pg_temp.n(d, format('SELECT label_number FROM public.get_schedule_k_register(%L, current_date - 1, current_date + 1) WHERE sale_id = %L', d, s1)) <> 1
     OR pg_temp.n(d, format('SELECT count(*) FROM public.get_schedule_k_register(%L, current_date - 1, current_date + 1) WHERE batch_number = ''K1'' AND strength = ''500 mg'' AND prescriber_name_snapshot IS NULL', d)) < 1 THEN
    RAISE EXCEPTION 'K row content wrong';
  END IF;
  -- a later patient rename never rewrites the register
  UPDATE public.patients SET name = 'Renamed Person' WHERE id = p1;
  IF pg_temp.n(d, format('SELECT count(*) FROM public.get_schedule_k_register(%L, current_date - 1, current_date + 1) WHERE patient_name = ''Asha One''', d)) <> 3 THEN
    RAISE EXCEPTION 'patient rename rewrote the Schedule K register';
  END IF;

  -- ---- 6. Schedule X register ----
  s_x := pg_temp.u(d, format('SELECT public.dispense_prescription(%L, %L::jsonb)', rx_pat, lines_x));
  SELECT id INTO l_x FROM public.pharmacy_sale_lines WHERE sale_id = s_x;
  PERFORM pg_temp.q(d, format('SELECT public.return_sale_line(%L, 1, ''wrong strength'')', l_x));
  j := pg_temp.j(viewer, format('SELECT jsonb_agg(to_jsonb(x) ORDER BY x.direction) FROM public.get_schedule_x_register(%L, current_date - 1, current_date + 1) x', d));
  IF jsonb_array_length(j) <> 2 OR j -> 0 ->> 'direction' <> 'dispensed' OR j -> 1 ->> 'direction' <> 'returned'
     OR (j -> 0 ->> 'qty')::numeric <> 3 OR (j -> 1 ->> 'qty')::numeric <> 1
     OR j -> 0 ->> 'batch_number' <> 'X1' OR j -> 0 ->> 'prescription_id' <> rx_pat::text THEN
    RAISE EXCEPTION 'Schedule X rows wrong: %', j;
  END IF;
  res := pg_temp.q(stranger, format('SELECT * FROM public.get_schedule_x_register(%L, current_date - 1, current_date)', d));
  IF res NOT LIKE '%PERMISSION_DENIED%' THEN RAISE EXCEPTION 'stranger X: %', res; END IF;
  res := pg_temp.q(noperm, format('SELECT * FROM public.get_schedule_x_register(%L, current_date - 1, current_date)', d));
  IF res NOT LIKE '%PERMISSION_DENIED%' THEN RAISE EXCEPTION 'noperm X: %', res; END IF;
  res := pg_temp.q(d2, format('SELECT * FROM public.get_schedule_x_register(%L, current_date - 1, current_date)', d));
  IF res NOT LIKE '%PERMISSION_DENIED%' THEN RAISE EXCEPTION 'other clinic X: %', res; END IF;
  res := pg_temp.q(d, format('SELECT * FROM public.get_schedule_x_register(%L, current_date - 400, current_date)', d));
  IF res NOT LIKE '%RANGE_TOO_WIDE%' THEN RAISE EXCEPTION 'X wide range: %', res; END IF;

  -- ---- 7. Append-only guards (superuser / service role included) ----
  res := pg_temp.su(format('UPDATE public.pharmacy_sales SET label_number = 99 WHERE id = %L', s1));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'label_number must be immutable, got %', res; END IF;
  res := pg_temp.su(format('UPDATE public.pharmacy_sales SET dispensing_mode = ''licensed_pharmacy'' WHERE id = %L', s1));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'mode snapshot must be immutable, got %', res; END IF;
  res := pg_temp.su(format('UPDATE public.pharmacy_sales SET patient_name_snapshot = ''X'' WHERE id = %L', s1));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'patient snapshot must be immutable, got %', res; END IF;
  res := pg_temp.su(format('DELETE FROM public.pharmacy_sales WHERE id = %L', s1));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'sale delete must be refused, got %', res; END IF;
  res := pg_temp.su(format('UPDATE public.pharmacy_sales SET payment_status = ''unpaid'' WHERE id = %L', s2));
  IF res <> 'NO_ERROR' THEN RAISE EXCEPTION 'money columns stay updatable by trusted paths, got %', res; END IF;
  res := pg_temp.su(format('UPDATE public.pharmacy_sale_lines SET qty = 1 WHERE sale_id = %L', s1));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'sale line update must be refused, got %', res; END IF;
  res := pg_temp.su(format('DELETE FROM public.pharmacy_sale_lines WHERE sale_id = %L', s1));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'sale line delete must be refused, got %', res; END IF;
  res := pg_temp.su(format('UPDATE public.pharmacy_stock_movements SET qty_delta = 1 WHERE reference_id = %L', s1));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'stock movement update must be refused, got %', res; END IF;
  res := pg_temp.su(format('DELETE FROM public.pharmacy_stock_movements WHERE doctor_id = %L', d));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'stock movement delete must be refused, got %', res; END IF;
  -- the reason of a return was filled once by return_sale_line (legit set-once update): it worked above;
  -- a second change of it is refused
  res := pg_temp.su(format('UPDATE public.pharmacy_stock_movements SET reason = ''other'' WHERE reason = ''wrong strength'' AND doctor_id = %L', d));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'reason must be set-once, got %', res; END IF;
  -- batches are NOT append-only (stock_qty moves): a stock adjustment still works
  res := pg_temp.su('UPDATE public.pharmacy_batches SET shelf_location = ''A1'' WHERE batch_number = ''K1''');
  IF res <> 'NO_ERROR' THEN RAISE EXCEPTION 'batches must stay updatable, got %', res; END IF;
  res := pg_temp.su(format('UPDATE public.pharmacy_mode_change_log SET to_mode = ''licensed_pharmacy'' WHERE doctor_id = %L', d));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'mode log update must be refused, got %', res; END IF;
  res := pg_temp.su(format('DELETE FROM public.pharmacy_mode_change_log WHERE doctor_id = %L', d));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'mode log delete must be refused, got %', res; END IF;

  -- export log + access log (written by their RPCs, then frozen)
  PERFORM pg_temp.u(d, format('SELECT public.log_pharmacy_compliance_export(current_date - 1, current_date, ''pdf'')'));
  res := pg_temp.su(format('UPDATE public.pharmacy_compliance_export_log SET format = ''csv'' WHERE doctor_id = %L', d));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'export log update must be refused, got %', res; END IF;
  res := pg_temp.su(format('DELETE FROM public.pharmacy_compliance_export_log WHERE doctor_id = %L', d));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'export log delete must be refused, got %', res; END IF;

  -- ---- 8. Inspection pack: old keys intact, new keys present ----
  pack := pg_temp.j(viewer, format('SELECT public.get_inspection_pack(%L, current_date - 1, current_date + 1)', d));
  IF NOT (pack ?& ARRAY['h1_register','ndps_register','stock_movements','license_details',
                        'dispensing_mode','schedule_k_register','ndps_form_3d','ndps_form_3e','ndps_form_3h',
                        'schedule_x_register','ndps_day_close_status','mode_change_log','retention_notes']) THEN
    RAISE EXCEPTION 'pack keys missing: %', (SELECT array_agg(k) FROM jsonb_object_keys(pack) k);
  END IF;
  IF pack ->> 'dispensing_mode' <> 'doctor_dispensary' OR jsonb_array_length(pack -> 'schedule_k_register') <> 6
     OR jsonb_array_length(pack -> 'mode_change_log') <> 3 OR jsonb_array_length(pack -> 'schedule_x_register') <> 2 THEN
    RAISE EXCEPTION 'pack content wrong';
  END IF;
  -- licensed mode: Schedule K content is empty in the pack
  PERFORM pg_temp.q(d, 'SELECT public.set_pharmacy_dispensing_mode(''licensed_pharmacy'')');
  pack := pg_temp.j(d, format('SELECT public.get_inspection_pack(%L, current_date - 1, current_date + 1)', d));
  IF jsonb_array_length(pack -> 'schedule_k_register') <> 0 OR pack ->> 'dispensing_mode' <> 'licensed_pharmacy' THEN
    RAISE EXCEPTION 'licensed pack must not carry Schedule K rows';
  END IF;
  -- access log rows were written and are frozen
  res := pg_temp.su(format('UPDATE public.pharmacy_access_log SET action = ''x'' WHERE doctor_id = %L', d));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'access log update must be refused, got %', res; END IF;
  res := pg_temp.su(format('DELETE FROM public.pharmacy_access_log WHERE doctor_id = %L', d));
  IF res NOT LIKE '%IMMUTABLE_RECORD%' THEN RAISE EXCEPTION 'access log delete must be refused, got %', res; END IF;
  res := pg_temp.q(stranger, format('SELECT public.get_inspection_pack(%L, current_date - 1, current_date)', d));
  IF res NOT LIKE '%PERMISSION_DENIED%' THEN RAISE EXCEPTION 'stranger pack: %', res; END IF;

  RAISE NOTICE 'pass';
END $$;

SELECT 'pass' AS result;

ROLLBACK;

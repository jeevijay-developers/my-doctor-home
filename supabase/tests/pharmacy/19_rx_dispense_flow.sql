-- Prescription dispensing flow (20261208100000_rx_dispense_flow.sql). Rolled back; prints 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/19_rx_dispense_flow.sql
-- Run after the migration is applied.
-- NOTE: a true two-session race on the FOR UPDATE row lock cannot be run in one script; section 6 only
-- proves the lock is in the function source and that sequential calls in one transaction see each other.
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
-- One sale line; the prescribed_name key is left out when NULL.
CREATE FUNCTION pg_temp.ln(item uuid, qty numeric, pname text) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT jsonb_build_object('item_id', item, 'qty', qty) || CASE WHEN pname IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('prescribed_name', pname) END
$f$;
-- dispense_prescription as a user; returns the sale id.
CREATE FUNCTION pg_temp.disp(uid uuid, rx uuid, lines jsonb, method text DEFAULT NULL, ref text DEFAULT NULL, confirm boolean DEFAULT false) RETURNS uuid LANGUAGE plpgsql AS $f$
BEGIN
  RETURN pg_temp.uq(uid, format('SELECT public.dispense_prescription(%L, %L::jsonb, %L, %L, %L)', rx, lines, method, ref, confirm));
END $f$;
CREATE FUNCTION pg_temp.derr(uid uuid, rx uuid, lines jsonb, method text DEFAULT NULL, ref text DEFAULT NULL, confirm boolean DEFAULT false) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  RETURN pg_temp.err(uid, format('SELECT public.dispense_prescription(%L, %L::jsonb, %L, %L, %L)', rx, lines, method, ref, confirm));
END $f$;
CREATE FUNCTION pg_temp.status(uid uuid, rx uuid) RETURNS jsonb LANGUAGE plpgsql AS $f$
BEGIN
  RETURN pg_temp.jq(uid, format('SELECT public.get_prescription_dispense_status(%L)', rx));
END $f$;
-- One medicine of a status answer, by key.
CREATE FUNCTION pg_temp.med(st jsonb, k text) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT m FROM jsonb_array_elements(st->'medicines') m WHERE m->>'key' = k
$f$;

DO $$
DECLARE
  d uuid := gen_random_uuid();
  d2 uuid := gen_random_uuid();
  s_view uuid := gen_random_uuid();   -- pharmacy.view only
  s_disp uuid := gen_random_uuid();   -- pharmacy.dispense only
  s_both uuid := gen_random_uuid();   -- view + dispense
  s_none uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  dolo uuid; syrup uuid; pat uuid; bdolo uuid;
  meds jsonb := '[{"name":"Dolo","strength":"650","morning":1,"afternoon":0,"evening":1,"durationDays":5,"food":"after"},
                  {"name":"Cough syrup","strength":"","morning":0,"afternoon":0,"evening":0,"durationDays":0}]'::jsonb;
  dolo_only jsonb := '[{"name":"Dolo","strength":"650","morning":1,"afternoon":0,"evening":1,"durationDays":5,"food":"after"}]'::jsonb;
  rx1 uuid; rx2 uuid; rx3 uuid; rx4 uuid; rxN uuid; rxP uuid; rxL uuid; rxR uuid; rxR2 uuid; rxO uuid; rxOld uuid; rxNP uuid; rxNP2 uuid; rxNP3 uuid; rxNP4 uuid; rxS uuid;
  sale uuid; sale2 uuid; sl uuid;
  st jsonb; r jsonb; e text; ln160 text := repeat('x', 160); ln161 text := repeat('x', 161);
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Rx"}'::jsonb FROM unnest(ARRAY[d, d2]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb FROM unnest(ARRAY[s_view, s_disp, s_both, s_none, stranger]) AS u;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (s_view, d, 'Viewer', 'v-' || s_view, '+1951' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true}'::jsonb, d, 'active'),
         (s_disp, d, 'Dispenser', 'd-' || s_disp, '+1952' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.dispense": true}'::jsonb, d, 'active'),
         (s_both, d, 'Both', 'b-' || s_both, '+1953' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true, "pharmacy.dispense": true}'::jsonb, d, 'active'),
         (s_none, d, 'Nothing', 'n-' || s_none, '+1954' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"patients.view": true}'::jsonb, d, 'active');
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by)
  SELECT u, 'pharmacy', true, u FROM unnest(ARRAY[d, d2]) AS u;

  -- Catalog + stock (privileged inserts). Dolo: pack of 10 at MRP 20 => 2.00 per tablet.
  INSERT INTO public.pharmacy_items (doctor_id, name, strength, form, pack_size) VALUES (d, 'Dolo', '650', 'tablet', 10) RETURNING id INTO dolo;
  INSERT INTO public.pharmacy_gst_rates (item_id, rate_percent, effective_from) VALUES (dolo, 12, '2000-01-01');
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, dolo, 'DOLO1', current_date + 300, 20, 15, 500) RETURNING id INTO bdolo;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size) VALUES (d, 'Cough syrup', 'syrup', 1) RETURNING id INTO syrup;
  INSERT INTO public.pharmacy_gst_rates (item_id, rate_percent, effective_from) VALUES (syrup, 12, '2000-01-01');
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, syrup, 'SYR1', current_date + 300, 100, 70, 100);
  INSERT INTO public.patients (doctor_id, name, phone, age, gender) VALUES (d, 'Rita Rx', '9000019001', 40, 'female') RETURNING id INTO pat;

  -- ======== 1. Payment at dispense ========
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines) VALUES (d, pat, 'Rita Rx', current_date, dolo_only) RETURNING id INTO rx1;
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines) VALUES (d, pat, 'Rita Rx', current_date, dolo_only) RETURNING id INTO rx2;
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines) VALUES (d, pat, 'Rita Rx', current_date, dolo_only) RETURNING id INTO rx3;
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines) VALUES (d, pat, 'Rita Rx', current_date, dolo_only) RETURNING id INTO rx4;

  sale := pg_temp.disp(d, rx1, jsonb_build_array(pg_temp.ln(dolo, 2, NULL)), 'cash');
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sales WHERE id = sale AND payment_status = 'paid' AND payment_method = 'cash' AND prescription_id = rx1 AND sale_type = 'prescription') THEN
    RAISE EXCEPTION 'cash dispense must be a paid cash sale';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sales s JOIN public.invoices i ON i.id = s.invoice_id WHERE s.id = sale AND i.payment_method = 'cash') THEN
    RAISE EXCEPTION 'paid sale must have an invoice carrying the method';
  END IF;

  sale := pg_temp.disp(d, rx2, jsonb_build_array(pg_temp.ln(dolo, 2, NULL)), 'upi', '  123456789012  ');
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sales WHERE id = sale AND payment_status = 'paid' AND payment_method = 'upi' AND payment_reference = '123456789012') THEN
    RAISE EXCEPTION 'upi reference must be stored (trimmed)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sales s JOIN public.invoices i ON i.id = s.invoice_id WHERE s.id = sale AND i.payment_method = 'upi' AND i.payment_reference = '123456789012') THEN
    RAISE EXCEPTION 'invoice must carry upi method and reference';
  END IF;

  sale := pg_temp.disp(d, rx3, jsonb_build_array(pg_temp.ln(dolo, 2, NULL)), NULL, 'IGNORED-REF');
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sales WHERE id = sale AND payment_status = 'unpaid' AND payment_method IS NULL AND payment_reference IS NULL) THEN
    RAISE EXCEPTION 'NULL method must be unpaid with the reference dropped';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sales s JOIN public.invoices i ON i.id = s.invoice_id WHERE s.id = sale AND i.payment_method IS NULL AND i.payment_reference IS NULL) THEN
    RAISE EXCEPTION 'unpaid sale invoice must carry no method';
  END IF;

  e := pg_temp.derr(d, rx4, jsonb_build_array(pg_temp.ln(dolo, 2, NULL)), 'bitcoin');
  IF e NOT LIKE '%PAYMENT_METHOD_INVALID%' THEN RAISE EXCEPTION 'invalid method must be refused, got: %', e; END IF;
  IF EXISTS (SELECT 1 FROM public.pharmacy_sales WHERE prescription_id = rx4) THEN RAISE EXCEPTION 'refused call left a sale'; END IF;

  -- ======== 2. prescribed_name stored as sent (trimmed, 160 max) ========
  sale := pg_temp.disp(d, rx4, jsonb_build_array(pg_temp.ln(dolo, 1, '  Dolo 650  '), pg_temp.ln(dolo, 1, ln161), pg_temp.ln(dolo, 1, '   ')));
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sale_lines WHERE sale_id = sale AND prescribed_name = 'Dolo 650') THEN RAISE EXCEPTION 'prescribed_name must be trimmed'; END IF;
  -- 161 chars: left(...,160) cuts the last one off, no error
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sale_lines WHERE sale_id = sale AND prescribed_name = ln160) THEN
    RAISE EXCEPTION '161-char prescribed_name must be truncated to 160';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sale_lines WHERE sale_id = sale AND prescribed_name IS NULL) THEN RAISE EXCEPTION 'blank prescribed_name must be stored as NULL'; END IF;
  IF (SELECT count(*) FROM public.pharmacy_sale_lines WHERE sale_id = sale) <> 3 THEN RAISE EXCEPTION 'expected 3 lines'; END IF;

  -- ======== 3. Partial dispense and status ========
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines) VALUES (d, pat, 'Rita Rx', current_date, meds) RETURNING id INTO rxP;
  st := pg_temp.status(d, rxP);
  IF st->>'state' <> 'none' OR jsonb_array_length(st->'medicines') <> 2 OR jsonb_array_length(st->'sales') <> 0 OR (st->>'legacy')::boolean THEN
    RAISE EXCEPTION 'fresh prescription must be none with 2 medicines: %', st;
  END IF;
  IF (pg_temp.med(st, 'dolo 650')->>'prescribed_qty')::numeric <> 10 OR (pg_temp.med(st, 'cough syrup')->'prescribed_qty') <> 'null'::jsonb THEN
    RAISE EXCEPTION 'prescribed quantities wrong: %', st->'medicines';
  END IF;

  PERFORM pg_temp.disp(d, rxP, jsonb_build_array(pg_temp.ln(dolo, 4, 'Dolo 650')));
  st := pg_temp.status(d, rxP);
  IF st->>'state' <> 'partial' THEN RAISE EXCEPTION 'after 4 of 10 must be partial: %', st; END IF;
  IF (pg_temp.med(st, 'dolo 650')->>'dispensed_qty')::numeric <> 4 OR (pg_temp.med(st, 'dolo 650')->>'remaining_qty')::numeric <> 6
     OR (pg_temp.med(st, 'dolo 650')->>'done')::boolean THEN RAISE EXCEPTION 'dolo progress wrong: %', st->'medicines'; END IF;
  IF (pg_temp.med(st, 'cough syrup')->>'done')::boolean OR (pg_temp.med(st, 'cough syrup')->>'dispensed_qty')::numeric <> 0 THEN
    RAISE EXCEPTION 'syrup must not be done: %', st->'medicines';
  END IF;
  IF jsonb_array_length(st->'sales') <> 1 THEN RAISE EXCEPTION 'one sale expected: %', st->'sales'; END IF;

  -- remaining > 0: no confirmation needed
  PERFORM pg_temp.disp(d, rxP, jsonb_build_array(pg_temp.ln(dolo, 6, 'Dolo 650')));
  st := pg_temp.status(d, rxP);
  IF st->>'state' <> 'partial' OR NOT (pg_temp.med(st, 'dolo 650')->>'done')::boolean OR (pg_temp.med(st, 'dolo 650')->>'remaining_qty')::numeric <> 0
     OR (pg_temp.med(st, 'cough syrup')->>'done')::boolean THEN
    RAISE EXCEPTION 'dolo done, syrup not: must be partial: %', st;
  END IF;

  PERFORM pg_temp.disp(d, rxP, jsonb_build_array(pg_temp.ln(syrup, 1, 'Cough syrup')));
  st := pg_temp.status(d, rxP);
  IF st->>'state' <> 'full' OR NOT (pg_temp.med(st, 'cough syrup')->>'done')::boolean THEN RAISE EXCEPTION 'syrup given: must be full: %', st; END IF;
  IF jsonb_array_length(st->'sales') <> 3 THEN RAISE EXCEPTION 'three sales expected: %', st->'sales'; END IF;

  -- ======== 4. Repeat guard ========
  e := pg_temp.derr(d, rxP, jsonb_build_array(pg_temp.ln(dolo, 2, 'Dolo 650')));
  IF e NOT LIKE '%ALREADY_DISPENSED%' THEN RAISE EXCEPTION 'repeat of a done medicine must be refused, got: %', e; END IF;
  e := pg_temp.derr(d, rxP, jsonb_build_array(pg_temp.ln(dolo, 2, '  DOLO   650 ')));
  IF e NOT LIKE '%ALREADY_DISPENSED%' THEN RAISE EXCEPTION 'name match is case/space insensitive, got: %', e; END IF;
  e := pg_temp.derr(d, rxP, jsonb_build_array(pg_temp.ln(syrup, 1, 'Cough syrup')));
  IF e NOT LIKE '%ALREADY_DISPENSED%' THEN RAISE EXCEPTION 'repeat of an unknown-course medicine must be refused, got: %', e; END IF;
  sale := pg_temp.disp(d, rxP, jsonb_build_array(pg_temp.ln(dolo, 2, 'Dolo 650')), NULL, NULL, true);
  IF sale IS NULL THEN RAISE EXCEPTION 'confirmed repeat must work'; END IF;
  -- a medicine that is not on the prescription is not a repeat
  sale := pg_temp.disp(d, rxP, jsonb_build_array(pg_temp.ln(dolo, 1, 'Something else')));
  IF sale IS NULL THEN RAISE EXCEPTION 'a different medicine is not a repeat'; END IF;
  -- a line with no prescribed_name on a prescription that already has dispenses
  e := pg_temp.derr(d, rxP, jsonb_build_array(pg_temp.ln(dolo, 1, NULL)));
  IF e NOT LIKE '%ALREADY_DISPENSED%' THEN RAISE EXCEPTION 'unnamed line on a dispensed prescription must be refused, got: %', e; END IF;
  sale := pg_temp.disp(d, rxP, jsonb_build_array(pg_temp.ln(dolo, 1, NULL)), NULL, NULL, true);
  IF sale IS NULL THEN RAISE EXCEPTION 'confirmed unnamed repeat must work'; END IF;
  -- that unnamed line now makes rxP count as legacy, so even another medicine needs confirmation
  e := pg_temp.derr(d, rxP, jsonb_build_array(pg_temp.ln(dolo, 1, 'Something else')));
  IF e NOT LIKE '%ALREADY_DISPENSED%' THEN RAISE EXCEPTION 'prescription with an unnamed line is legacy, got: %', e; END IF;
  -- (the never-dispensed unnamed case was proved in section 1)

  -- legacy: an old-style sale (privileged inserts) whose line has no prescribed_name
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines) VALUES (d, pat, 'Rita Rx', current_date, meds) RETURNING id INTO rxL;
  PERFORM set_config('app.pharmacy_sales_rpc', 'on', true);
  INSERT INTO public.pharmacy_sales (doctor_id, patient_id, prescription_id, sale_type, payment_status, payment_method, total_amount, gst_amount)
    VALUES (d, pat, rxL, 'prescription', 'paid', 'cash', 20, 2) RETURNING id INTO sale;
  INSERT INTO public.pharmacy_sale_lines (sale_id, item_id, batch_id, qty, unit_price, gst_rate, line_total)
    VALUES (sale, dolo, bdolo, 10, 2, 12, 20);
  PERFORM set_config('app.pharmacy_sales_rpc', 'off', true);
  st := pg_temp.status(d, rxL);
  IF st->>'state' <> 'full' OR NOT (st->>'legacy')::boolean THEN RAISE EXCEPTION 'old-style sale must be full + legacy: %', st; END IF;
  e := pg_temp.derr(d, rxL, jsonb_build_array(pg_temp.ln(dolo, 1, 'Dolo 650')));
  IF e NOT LIKE '%ALREADY_DISPENSED%' THEN RAISE EXCEPTION 'legacy prescription needs confirm, got: %', e; END IF;
  sale := pg_temp.disp(d, rxL, jsonb_build_array(pg_temp.ln(dolo, 1, 'Dolo 650')), NULL, NULL, true);
  IF sale IS NULL THEN RAISE EXCEPTION 'confirmed legacy dispense must work'; END IF;

  -- ======== 5. Returns reopen it ========
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines) VALUES (d, pat, 'Rita Rx', current_date, dolo_only) RETURNING id INTO rxR;
  sale := pg_temp.disp(d, rxR, jsonb_build_array(pg_temp.ln(dolo, 10, 'Dolo 650')), 'cash');
  st := pg_temp.status(d, rxR);
  IF st->>'state' <> 'full' THEN RAISE EXCEPTION 'dispensed 10 of 10 must be full: %', st; END IF;
  e := pg_temp.derr(d, rxR, jsonb_build_array(pg_temp.ln(dolo, 1, 'Dolo 650')));
  IF e NOT LIKE '%ALREADY_DISPENSED%' THEN RAISE EXCEPTION 'full prescription repeat refused, got: %', e; END IF;
  SELECT id INTO sl FROM public.pharmacy_sale_lines WHERE sale_id = sale;
  e := pg_temp.err(d, format('SELECT public.return_sale_line(%L, 4, %L)', sl, 'patient returned'));
  IF e <> 'NO_ERROR' THEN RAISE EXCEPTION 'return failed: %', e; END IF;
  st := pg_temp.status(d, rxR);
  IF st->>'state' <> 'partial' OR (pg_temp.med(st, 'dolo 650')->>'dispensed_qty')::numeric <> 6 OR (pg_temp.med(st, 'dolo 650')->>'remaining_qty')::numeric <> 4 THEN
    RAISE EXCEPTION 'return of 4 must drop dispensed to 6 and reopen: %', st;
  END IF;
  PERFORM pg_temp.disp(d, rxR, jsonb_build_array(pg_temp.ln(dolo, 4, 'Dolo 650')));
  IF pg_temp.status(d, rxR)->>'state' <> 'full' THEN RAISE EXCEPTION 'redispense of the returned 4 must be full again'; END IF;

  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines) VALUES (d, pat, 'Rita Rx', current_date, dolo_only) RETURNING id INTO rxR2;
  sale := pg_temp.disp(d, rxR2, jsonb_build_array(pg_temp.ln(dolo, 10, 'Dolo 650')));
  SELECT id INTO sl FROM public.pharmacy_sale_lines WHERE sale_id = sale;
  e := pg_temp.err(d, format('SELECT public.return_sale_line(%L, 10, %L)', sl, 'all back'));
  IF e <> 'NO_ERROR' THEN RAISE EXCEPTION 'full return failed: %', e; END IF;
  st := pg_temp.status(d, rxR2);
  IF st->>'state' <> 'none' OR (pg_temp.med(st, 'dolo 650')->>'dispensed_qty')::numeric <> 0 THEN RAISE EXCEPTION 'full return must reset to none: %', st; END IF;
  sale2 := pg_temp.disp(d, rxR2, jsonb_build_array(pg_temp.ln(dolo, 10, 'Dolo 650')));
  IF sale2 IS NULL THEN RAISE EXCEPTION 'dispense after full return must work without confirm'; END IF;

  -- ======== 6. Row lock ========
  IF pg_get_functiondef('public.dispense_prescription(uuid,jsonb,text,text,boolean)'::regprocedure) NOT LIKE '%FOR UPDATE%' THEN
    RAISE EXCEPTION 'dispense_prescription must lock the prescription row';
  END IF;
  -- sequential calls in one transaction: the second sees the first (same as sections 3/4)
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines) VALUES (d, pat, 'Rita Rx', current_date, dolo_only) RETURNING id INTO rxS;
  PERFORM pg_temp.disp(d, rxS, jsonb_build_array(pg_temp.ln(dolo, 10, 'Dolo 650')));
  e := pg_temp.derr(d, rxS, jsonb_build_array(pg_temp.ln(dolo, 10, 'Dolo 650')));
  IF e NOT LIKE '%ALREADY_DISPENSED%' THEN RAISE EXCEPTION 'second call must see the first, got: %', e; END IF;

  -- ======== 7. get_prescriptions_dispense_summary ========
  INSERT INTO public.prescriptions (doctor_id, patient_name, date, medicines) VALUES (d, 'Never', current_date, dolo_only) RETURNING id INTO rxN;
  INSERT INTO public.prescriptions (doctor_id, patient_name, date, medicines) VALUES (d2, 'Other clinic', current_date, dolo_only) RETURNING id INTO rxO;
  r := pg_temp.jq(d, format('SELECT public.get_prescriptions_dispense_summary(%L::uuid[])', ARRAY[rx1, rx3, rxP, rxN, rxO, gen_random_uuid()]));
  IF (SELECT count(*) FROM jsonb_object_keys(r)) <> 3 THEN RAISE EXCEPTION 'expected 3 entries (none/other clinic/missing absent): %', r; END IF;
  IF r ? rxN::text OR r ? rxO::text THEN RAISE EXCEPTION 'never-dispensed and other-clinic ids must be absent: %', r; END IF;
  IF r->rx1::text->>'state' <> 'full' OR (r->rx1::text->>'unpaid')::boolean OR (r->rx1::text->>'sale_id') IS NULL THEN RAISE EXCEPTION 'rx1 entry wrong: %', r->rx1::text; END IF;
  IF (r->rx3::text->>'unpaid')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'rx3 must be unpaid: %', r->rx3::text; END IF;
  IF r->rxP::text->>'state' <> 'full' OR (r->rxP::text->>'sale_id') IS NULL THEN RAISE EXCEPTION 'rxP entry wrong: %', r->rxP::text; END IF;
  -- created_at is the transaction time for every row here, so only check the sale belongs to rxP
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sales WHERE id = (r->rxP::text->>'sale_id')::uuid AND prescription_id = rxP) THEN RAISE EXCEPTION 'sale_id not of rxP'; END IF;
  -- partial state shows too
  INSERT INTO public.prescriptions (doctor_id, patient_name, date, medicines) VALUES (d, 'Part', current_date, meds) RETURNING id INTO rxOld;
  PERFORM pg_temp.disp(d, rxOld, jsonb_build_array(pg_temp.ln(dolo, 2, 'Dolo 650')), 'cash');
  r := pg_temp.jq(d, format('SELECT public.get_prescriptions_dispense_summary(%L::uuid[])', ARRAY[rxOld]));
  IF r->rxOld::text->>'state' <> 'partial' OR (r->rxOld::text->>'unpaid')::boolean THEN RAISE EXCEPTION 'partial paid entry wrong: %', r; END IF;
  -- another clinic's owner sees nothing of d's
  r := pg_temp.jq(d2, format('SELECT public.get_prescriptions_dispense_summary(%L::uuid[])', ARRAY[rxP, rxO]));
  IF r <> '{}'::jsonb THEN RAISE EXCEPTION 'other clinic must see nothing: %', r; END IF;
  r := pg_temp.jq(s_view, format('SELECT public.get_prescriptions_dispense_summary(%L::uuid[])', ARRAY[rxP]));
  IF NOT r ? rxP::text THEN RAISE EXCEPTION 'staff with pharmacy.view must be allowed: %', r; END IF;
  r := pg_temp.jq(d, 'SELECT public.get_prescriptions_dispense_summary(NULL)');
  IF r <> '{}'::jsonb THEN RAISE EXCEPTION 'NULL ids must give {}: %', r; END IF;
  e := pg_temp.err(d, 'SELECT public.get_prescriptions_dispense_summary(ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 201)))');
  IF e NOT LIKE '%TOO_MANY%' THEN RAISE EXCEPTION '201 ids must be TOO_MANY, got: %', e; END IF;
  e := pg_temp.err(d, 'SELECT public.get_prescriptions_dispense_summary(ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 200)))');
  IF e <> 'NO_ERROR' THEN RAISE EXCEPTION '200 ids must be allowed, got: %', e; END IF;
  FOREACH e IN ARRAY ARRAY[s_disp::text, s_none::text] LOOP
    IF pg_temp.err(e::uuid, format('SELECT public.get_prescriptions_dispense_summary(%L::uuid[])', ARRAY[rxP])) NOT LIKE '%FORBIDDEN%' THEN
      RAISE EXCEPTION 'caller % must be FORBIDDEN for the summary', e;
    END IF;
  END LOOP;
  -- a stranger (no staff row) is the owner of their own, empty clinic: no error, but nothing of d's is visible
  r := pg_temp.jq(stranger, format('SELECT public.get_prescriptions_dispense_summary(%L::uuid[])', ARRAY[rxP, rx1]));
  IF r <> '{}'::jsonb THEN RAISE EXCEPTION 'stranger must see nothing of another clinic: %', r; END IF;
  IF pg_temp.err(NULL, format('SELECT public.get_prescriptions_dispense_summary(%L::uuid[])', ARRAY[rxP])) NOT LIKE '%FORBIDDEN%' THEN
    RAISE EXCEPTION 'no JWT must be FORBIDDEN for the summary';
  END IF;

  -- ======== 8. Refusals ========
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines) VALUES (d, pat, 'Rita Rx', current_date, dolo_only) RETURNING id INTO rxOld;
  e := pg_temp.derr(s_view, rxOld, jsonb_build_array(pg_temp.ln(dolo, 1, 'Dolo 650')));
  IF e NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'view-only staff must not dispense, got: %', e; END IF;
  e := pg_temp.derr(s_none, rxOld, jsonb_build_array(pg_temp.ln(dolo, 1, 'Dolo 650')));
  IF e NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'staff without rights must not dispense, got: %', e; END IF;
  e := pg_temp.derr(NULL, rxOld, jsonb_build_array(pg_temp.ln(dolo, 1, 'Dolo 650')));
  IF e NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'no JWT must be FORBIDDEN, got: %', e; END IF;
  e := pg_temp.derr(stranger, rxOld, jsonb_build_array(pg_temp.ln(dolo, 1, 'Dolo 650')));
  IF e NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'stranger dispensing another clinic prescription must be NOT_FOUND, got: %', e; END IF;
  e := pg_temp.derr(d2, rxOld, jsonb_build_array(pg_temp.ln(dolo, 1, 'Dolo 650')));
  IF e NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'other clinic owner dispensing must be NOT_FOUND, got: %', e; END IF;
  e := pg_temp.derr(d, gen_random_uuid(), jsonb_build_array(pg_temp.ln(dolo, 1, 'Dolo 650')));
  IF e NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'missing prescription must be NOT_FOUND, got: %', e; END IF;
  e := pg_temp.derr(d, rxOld, '[]'::jsonb);
  IF e NOT LIKE '%EMPTY_SALE%' THEN RAISE EXCEPTION 'empty lines must be EMPTY_SALE, got: %', e; END IF;
  IF EXISTS (SELECT 1 FROM public.pharmacy_sales WHERE prescription_id = rxOld) THEN RAISE EXCEPTION 'refused calls must leave no sale'; END IF;

  -- staff with view may read the status; stranger / other clinic / dispense-only / no JWT may not
  st := pg_temp.status(s_view, rxP);
  IF st->>'state' <> 'full' THEN RAISE EXCEPTION 'view staff must read status: %', st; END IF;
  st := pg_temp.status(s_both, rxP);
  IF st->>'state' <> 'full' THEN RAISE EXCEPTION 'view+dispense staff must read status: %', st; END IF;
  FOREACH e IN ARRAY ARRAY[stranger::text, d2::text, s_disp::text, s_none::text] LOOP
    IF pg_temp.err(e::uuid, format('SELECT public.get_prescription_dispense_status(%L)', rxP)) NOT LIKE '%NOT_FOUND%' THEN
      RAISE EXCEPTION 'caller % must get NOT_FOUND for status', e;
    END IF;
  END LOOP;
  e := pg_temp.err(NULL, format('SELECT public.get_prescription_dispense_status(%L)', rxP));
  IF e NOT LIKE '%NOT_FOUND%' AND e NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'no JWT status must be refused, got: %', e; END IF;
  e := pg_temp.err(d, format('SELECT public.get_prescription_dispense_status(%L)', gen_random_uuid()));
  IF e NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'missing prescription status must be NOT_FOUND, got: %', e; END IF;
  -- dispense-capable staff can dispense
  sale := pg_temp.disp(s_disp, rxOld, jsonb_build_array(pg_temp.ln(dolo, 1, 'Dolo 650')), 'card', 'AP1234');
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sales WHERE id = sale AND doctor_id = d AND created_by = s_disp AND payment_method = 'card') THEN
    RAISE EXCEPTION 'dispense staff sale wrong';
  END IF;

  -- old two-argument call still works through the defaults
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines) VALUES (d, pat, 'Rita Rx', current_date, dolo_only) RETURNING id INTO rxOld;
  sale := pg_temp.uq(d, format('SELECT public.dispense_prescription(%L, %L::jsonb)', rxOld, jsonb_build_array(pg_temp.ln(dolo, 1, NULL))));
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sales WHERE id = sale AND payment_status = 'unpaid' AND payment_method IS NULL) THEN
    RAISE EXCEPTION 'two-argument call must give an unpaid sale';
  END IF;

  -- ======== 9. Internal helpers are not client-callable ========
  FOREACH e IN ARRAY ARRAY[
    format('SELECT public.rx_dispense_state(%L)', rxP),
    'SELECT public.rx_norm(''x'')',
    'SELECT public.rx_med_key(''{}''::jsonb)',
    'SELECT public.rx_prescribed_qty(''{}''::jsonb)',
    'SELECT public.rx_medicine_done(1, 1)',
    format('SELECT * FROM public.rx_net_lines(%L)', rxP),
    format('SELECT * FROM public.rx_dispense_progress(%L)', rxP),
    format('SELECT public.pharmacy_sale_add_lines(%L, %L, ''[]''::jsonb)', gen_random_uuid(), d)
  ] LOOP
    IF pg_temp.err(d, e) NOT LIKE '%permission denied%' THEN RAISE EXCEPTION 'helper must be denied to clients: %', e; END IF;
  END LOOP;

  -- ======== 10. Prescription without a patient ========
  INSERT INTO public.prescriptions (doctor_id, patient_name, date, medicines) VALUES (d, 'Walkin Wally', current_date, dolo_only) RETURNING id INTO rxNP;
  sale := pg_temp.disp(d, rxNP, jsonb_build_array(pg_temp.ln(dolo, 1, 'Dolo 650')));
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sales WHERE id = sale AND patient_id IS NULL AND patient_name_snapshot = 'Walkin Wally' AND dispensing_mode IS NULL) THEN
    RAISE EXCEPTION 'no mode confirmed: legacy behaviour, name snapshot from the prescription';
  END IF;
  -- licensed pharmacy mode
  INSERT INTO public.pharmacy_settings (doctor_id, dispensing_mode, dispensing_mode_confirmed_at) VALUES (d, 'licensed_pharmacy', now())
    ON CONFLICT (doctor_id) DO UPDATE SET dispensing_mode = 'licensed_pharmacy', dispensing_mode_confirmed_at = now();
  INSERT INTO public.prescriptions (doctor_id, patient_name, date, medicines) VALUES (d, 'Walkin Wally', current_date, dolo_only) RETURNING id INTO rxNP2;
  sale := pg_temp.disp(d, rxNP2, jsonb_build_array(pg_temp.ln(dolo, 1, 'Dolo 650')), 'cash');
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sales WHERE id = sale AND patient_id IS NULL AND patient_name_snapshot = 'Walkin Wally' AND dispensing_mode = 'licensed_pharmacy' AND label_number IS NULL) THEN
    RAISE EXCEPTION 'licensed mode: name snapshot from the prescription, no label';
  END IF;
  -- blank patient name: snapshot NULL, still allowed in licensed mode
  INSERT INTO public.prescriptions (doctor_id, patient_name, date, medicines) VALUES (d, '   ', current_date, dolo_only) RETURNING id INTO rxNP3;
  sale := pg_temp.disp(d, rxNP3, jsonb_build_array(pg_temp.ln(dolo, 1, 'Dolo 650')));
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sales WHERE id = sale AND patient_name_snapshot IS NULL) THEN RAISE EXCEPTION 'blank patient name must leave snapshot NULL'; END IF;
  -- doctor dispensary mode
  UPDATE public.pharmacy_settings SET dispensing_mode = 'doctor_dispensary' WHERE doctor_id = d;
  INSERT INTO public.prescriptions (doctor_id, patient_name, date, medicines) VALUES (d, 'Walkin Wally', current_date, dolo_only) RETURNING id INTO rxNP4;
  e := pg_temp.derr(d, rxNP4, jsonb_build_array(pg_temp.ln(dolo, 1, 'Dolo 650')));
  IF e NOT LIKE '%PATIENT_REQUIRED%' THEN RAISE EXCEPTION 'dispensary mode without a patient must raise PATIENT_REQUIRED, got: %', e; END IF;
  IF EXISTS (SELECT 1 FROM public.pharmacy_sales WHERE prescription_id = rxNP4) THEN RAISE EXCEPTION 'refused dispensary sale left a row'; END IF;
  -- with a patient it works and gets a label
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name, date, medicines) VALUES (d, pat, 'Rita Rx', current_date, dolo_only) RETURNING id INTO rxNP4;
  sale := pg_temp.disp(d, rxNP4, jsonb_build_array(pg_temp.ln(dolo, 1, 'Dolo 650')), 'cash');
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_sales WHERE id = sale AND dispensing_mode = 'doctor_dispensary' AND label_number IS NOT NULL AND patient_name_snapshot = 'Rita Rx') THEN
    RAISE EXCEPTION 'dispensary sale with a patient must carry mode, label and snapshot';
  END IF;

  RAISE NOTICE 'ok';
END $$;

SELECT '{"result":"pass"}'::jsonb AS result;
ROLLBACK;

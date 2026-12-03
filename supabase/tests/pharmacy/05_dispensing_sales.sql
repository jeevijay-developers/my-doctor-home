-- Pharmacy Module 5 (20261203130000_pharmacy_05_dispensing_sales.sql): dispense_prescription,
-- create_otc_sale, return_sale_line, the invoice link, immutability and RLS.
-- Rolled back; leaves no data. Prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/05_dispensing_sales.sql
BEGIN;

-- Helpers (temp, gone with the rollback). auth.uid() reads the claims whatever the role is,
-- so every helper ends by clearing the claims AND resetting the role.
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

-- Rows of a table a user can see.
CREATE FUNCTION pg_temp.seen(uid uuid, tbl text) RETURNS bigint LANGUAGE plpgsql AS $f$
DECLARE r bigint;
BEGIN
  PERFORM pg_temp.act(uid);
  EXECUTE format('SELECT count(*) FROM public.%I', tbl) INTO r;
  PERFORM pg_temp.clear();
  RETURN r;
END $f$;

DO $$
DECLARE
  d  uuid := gen_random_uuid();           -- clinic owner
  d2 uuid := gen_random_uuid();           -- another clinic
  disp uuid := gen_random_uuid();         -- staff of d with pharmacy.dispense only (no view)
  nodisp uuid := gen_random_uuid();       -- staff of d with pharmacy.view only
  stranger uuid := gen_random_uuid();
  item uuid;
  item_nogst uuid;
  item_few uuid;
  b1 uuid;
  b2 uuid;
  rx uuid;
  rx2 uuid;
  sale uuid;
  sale2 uuid;
  line_b1 uuid;
  line_b2 uuid;
  res text;
  n bigint;
  v numeric;
  v2 numeric;
  rec record;
  lines jsonb;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Pharm"}'::jsonb
  FROM unnest(ARRAY[d, d2]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb
  FROM unnest(ARRAY[disp, nodisp, stranger]) AS u;

  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (disp, d, 'Dispenser', 'disp-' || disp,
          '+1593' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"pharmacy.dispense": true}'::jsonb, d, 'active');
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (nodisp, d, 'Viewer', 'view-' || nodisp,
          '+1594' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"pharmacy.view": true}'::jsonb, d, 'active');

  -- Catalog + stock for clinic d (superuser inserts; GST rate rows written directly).
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size) VALUES (d, 'Paracetamol 500', 'tablet', 10)
    RETURNING id INTO item;
  INSERT INTO public.pharmacy_gst_rates (item_id, rate_percent, effective_from) VALUES (item, 5, current_date - 30);
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size) VALUES (d, 'Unrated Ointment', 'ointment', 1)
    RETURNING id INTO item_nogst;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, item_nogst, 'NG1', current_date + 200, 50, 30, 10);
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size) VALUES (d, 'Cough Syrup', 'syrup', 1)
    RETURNING id INTO item_few;
  INSERT INTO public.pharmacy_gst_rates (item_id, rate_percent, effective_from) VALUES (item_few, 12, current_date - 30);
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, item_few, 'FEW1', current_date + 200, 100, 70, 2);

  -- b1 expires first (FEFO picks it first), b2 later. Pack of 10 at MRP 20 => 2.00 per tablet.
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, item, 'B1', current_date + 30, 20, 15, 3) RETURNING id INTO b1;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
    VALUES (d, item, 'B2', current_date + 90, 20, 15, 100) RETURNING id INTO b2;

  -- The owner's primary practitioner carries the name the prescriber snapshot must keep.
  UPDATE public.practitioners SET display_name = 'Dr. Asha Rao' WHERE doctor_id = d AND is_primary;
  INSERT INTO public.prescriptions (doctor_id, patient_name, date) VALUES (d, 'Patient One', current_date)
    RETURNING id INTO rx;
  INSERT INTO public.prescriptions (doctor_id, patient_name, date) VALUES (d2, 'Other Clinic Patient', current_date)
    RETURNING id INTO rx2;

  lines := jsonb_build_array(jsonb_build_object('item_id', item, 'qty', 5));

  -- ---- 1. Access control: stranger, no-JWT, viewer-only staff, other clinic ----
  res := pg_temp.q(NULL, format('SELECT public.dispense_prescription(%L, %L::jsonb)', rx, lines));
  IF res NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'no-JWT dispense should be FORBIDDEN, got %', res; END IF;
  res := pg_temp.q(NULL, format('SELECT public.create_otc_sale(NULL, %L::jsonb, ''cash'', NULL)', lines));
  IF res NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'no-JWT otc should be FORBIDDEN, got %', res; END IF;
  res := pg_temp.q(NULL, format('SELECT public.return_sale_line(%L, 1, ''x'')', gen_random_uuid()));
  IF res NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'no-JWT return should be FORBIDDEN, got %', res; END IF;

  res := pg_temp.q(nodisp, format('SELECT public.dispense_prescription(%L, %L::jsonb)', rx, lines));
  IF res NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'staff without dispense should be FORBIDDEN, got %', res; END IF;
  res := pg_temp.q(nodisp, format('SELECT public.create_otc_sale(NULL, %L::jsonb, ''cash'', NULL)', lines));
  IF res NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'staff without dispense otc should be FORBIDDEN, got %', res; END IF;
  res := pg_temp.q(nodisp, format('SELECT public.return_sale_line(%L, 1, ''x'')', gen_random_uuid()));
  IF res NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'staff without dispense return should be FORBIDDEN, got %', res; END IF;

  -- A stranger (no clinic of their own) is refused everywhere.
  res := pg_temp.q(stranger, format('SELECT public.dispense_prescription(%L, %L::jsonb)', rx, lines));
  IF res = 'NO_ERROR' THEN RAISE EXCEPTION 'stranger dispense must be refused'; END IF;
  res := pg_temp.q(stranger, format('SELECT public.create_otc_sale(NULL, %L::jsonb, ''cash'', NULL)', lines));
  IF res = 'NO_ERROR' THEN RAISE EXCEPTION 'stranger otc sale must be refused'; END IF;

  -- Another clinic's owner cannot dispense against d's prescription, and d cannot against d2's.
  res := pg_temp.q(d2, format('SELECT public.dispense_prescription(%L, %L::jsonb)', rx, lines));
  IF res NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'cross-clinic dispense should be NOT_FOUND, got %', res; END IF;
  res := pg_temp.q(d, format('SELECT public.dispense_prescription(%L, %L::jsonb)', rx2, lines));
  IF res NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'cross-clinic dispense (reverse) should be NOT_FOUND, got %', res; END IF;
  -- d2 cannot sell d's item (the item is not in d2's catalog).
  res := pg_temp.q(d2, format('SELECT public.create_otc_sale(NULL, %L::jsonb, ''cash'', NULL)', lines));
  IF res = 'NO_ERROR' THEN RAISE EXCEPTION 'selling another clinic''s item must be refused'; END IF;

  SELECT count(*) INTO n FROM public.pharmacy_sales WHERE doctor_id IN (d, d2);
  IF n <> 0 THEN RAISE EXCEPTION 'refused calls left % sales behind', n; END IF;

  -- ---- 2. Empty sale, insufficient stock, missing GST: refused AND atomic ----
  res := pg_temp.q(d, 'SELECT public.create_otc_sale(NULL, ''[]''::jsonb, ''cash'', NULL)');
  IF res NOT LIKE '%EMPTY_SALE%' THEN RAISE EXCEPTION 'empty sale should be refused, got %', res; END IF;
  res := pg_temp.q(d, format('SELECT public.create_otc_sale(NULL, %L::jsonb, ''cash'', NULL)',
        jsonb_build_array(jsonb_build_object('item_id', item_few, 'qty', 5))));
  IF res NOT LIKE '%INSUFFICIENT_STOCK%' THEN RAISE EXCEPTION 'over-quantity should be INSUFFICIENT_STOCK, got %', res; END IF;
  res := pg_temp.q(d, format('SELECT public.create_otc_sale(NULL, %L::jsonb, ''cash'', NULL)',
        jsonb_build_array(jsonb_build_object('item_id', item_nogst, 'qty', 1))));
  IF res NOT LIKE '%GST_RATE_NOT_SET%' THEN RAISE EXCEPTION 'missing GST rate should be refused, got %', res; END IF;
  res := pg_temp.q(d, format('SELECT public.create_otc_sale(NULL, %L::jsonb, ''cash'', NULL)',
        jsonb_build_array(jsonb_build_object('item_id', item, 'qty', 0))));
  IF res NOT LIKE '%INVALID_QTY%' THEN RAISE EXCEPTION 'zero qty should be refused, got %', res; END IF;
  -- A failure on the SECOND line must not leave the first line's stock taken.
  res := pg_temp.q(d, format('SELECT public.create_otc_sale(NULL, %L::jsonb, ''cash'', NULL)',
        jsonb_build_array(jsonb_build_object('item_id', item, 'qty', 1),
                          jsonb_build_object('item_id', item_few, 'qty', 5))));
  IF res NOT LIKE '%INSUFFICIENT_STOCK%' THEN RAISE EXCEPTION 'second-line failure expected, got %', res; END IF;
  SELECT stock_qty INTO v FROM public.pharmacy_batches WHERE id = b1;
  IF v <> 3 THEN RAISE EXCEPTION 'failed sale must roll stock back, b1 has %', v; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_sales WHERE doctor_id IN (d, d2);
  IF n <> 0 THEN RAISE EXCEPTION 'failed sales left % rows behind', n; END IF;

  -- ---- 3. OTC sale: FEFO across two batches, GST, invoice, stock movements ----
  sale := pg_temp.u(d, format('SELECT public.create_otc_sale(NULL, %L::jsonb, ''cash'', NULL)', lines));
  SELECT count(*) INTO n FROM public.pharmacy_sale_lines WHERE sale_id = sale;
  IF n <> 2 THEN RAISE EXCEPTION 'expected 2 sale lines (FEFO split), got %', n; END IF;
  SELECT id, qty INTO line_b1, v FROM public.pharmacy_sale_lines WHERE sale_id = sale AND batch_id = b1;
  IF v <> 3 THEN RAISE EXCEPTION 'b1 line qty expected 3, got %', v; END IF;
  SELECT id, qty INTO line_b2, v FROM public.pharmacy_sale_lines WHERE sale_id = sale AND batch_id = b2;
  IF v <> 2 THEN RAISE EXCEPTION 'b2 line qty expected 2, got %', v; END IF;
  SELECT total_amount, gst_amount INTO v, v2 FROM public.pharmacy_sales WHERE id = sale;
  IF v <> 10.00 OR v2 <> 0.48 THEN RAISE EXCEPTION 'totals wrong: % / %', v, v2; END IF;
  IF (SELECT payment_status FROM public.pharmacy_sales WHERE id = sale) <> 'paid' THEN
    RAISE EXCEPTION 'cash OTC sale should be paid';
  END IF;
  IF (SELECT stock_qty FROM public.pharmacy_batches WHERE id = b1) <> 0
     OR (SELECT stock_qty FROM public.pharmacy_batches WHERE id = b2) <> 98 THEN
    RAISE EXCEPTION 'stock not deducted FEFO';
  END IF;
  SELECT count(*) INTO n FROM public.pharmacy_stock_movements
   WHERE reference_table = 'pharmacy_sales' AND reference_id = sale AND movement_type = 'sale';
  IF n <> 2 THEN RAISE EXCEPTION 'expected 2 sale movements referencing pharmacy_sales, got %', n; END IF;

  SELECT i.* INTO rec FROM public.invoices i WHERE i.pharmacy_sale_id = sale;
  IF NOT FOUND THEN RAISE EXCEPTION 'sale has no invoice'; END IF;
  IF rec.appointment_id IS NOT NULL OR rec.total_amount <> 10.00 OR rec.gst_amount <> 0.48
     OR rec.patient_name <> 'Walk-in Customer' OR rec.payment_method <> 'cash'
     OR rec.invoice_number !~ '^INV-[0-9]{4}-[0-9]{4}$' THEN
    RAISE EXCEPTION 'pharmacy invoice wrong: %', to_jsonb(rec);
  END IF;
  IF (SELECT invoice_id FROM public.pharmacy_sales WHERE id = sale) IS DISTINCT FROM rec.id THEN
    RAISE EXCEPTION 'sale.invoice_id not linked';
  END IF;
  -- Idempotent.
  PERFORM public.ensure_invoice_for_pharmacy_sale(sale);
  SELECT count(*) INTO n FROM public.invoices WHERE pharmacy_sale_id = sale;
  IF n <> 1 THEN RAISE EXCEPTION 'ensure_invoice_for_pharmacy_sale not idempotent'; END IF;
  -- Not callable by clients.
  res := pg_temp.q(d, format('SELECT public.ensure_invoice_for_pharmacy_sale(%L)', sale));
  IF res = 'NO_ERROR' THEN RAISE EXCEPTION 'ensure_invoice_for_pharmacy_sale must not be client-callable'; END IF;
  res := pg_temp.q(d, format('SELECT public.pharmacy_sale_add_lines(%L, %L, %L::jsonb)', sale, d, lines));
  IF res = 'NO_ERROR' THEN RAISE EXCEPTION 'pharmacy_sale_add_lines must not be client-callable'; END IF;
  -- The appointment-invoice rules are unchanged: still one invoice per appointment, source check exists.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_one_source_chk') THEN
    RAISE EXCEPTION 'invoices_one_source_chk missing';
  END IF;

  -- ---- 4. Immutability: clients cannot write the sales tables directly ----
  res := pg_temp.q(d, format('UPDATE public.pharmacy_sales SET total_amount = 0 WHERE id = %L', sale));
  IF res = 'NO_ERROR' THEN RAISE EXCEPTION 'direct UPDATE of a sale must be refused'; END IF;
  res := pg_temp.q(d, format('DELETE FROM public.pharmacy_sale_lines WHERE sale_id = %L', sale));
  IF res = 'NO_ERROR' THEN RAISE EXCEPTION 'direct DELETE of sale lines must be refused'; END IF;
  res := pg_temp.q(d, format('INSERT INTO public.pharmacy_sales (doctor_id, sale_type) VALUES (%L, ''otc'')', d));
  IF res = 'NO_ERROR' THEN RAISE EXCEPTION 'direct INSERT of a sale must be refused'; END IF;
  IF (SELECT total_amount FROM public.pharmacy_sales WHERE id = sale) <> 10.00 THEN
    RAISE EXCEPTION 'sale changed behind the guard';
  END IF;

  -- ---- 5. RLS: owner sees it; viewer staff sees it; dispense-only staff / other clinic / stranger do not ----
  IF pg_temp.seen(d, 'pharmacy_sales') <> 1 OR pg_temp.seen(d, 'pharmacy_sale_lines') <> 2 THEN
    RAISE EXCEPTION 'owner should see 1 sale / 2 lines';
  END IF;
  IF pg_temp.seen(nodisp, 'pharmacy_sales') <> 1 THEN RAISE EXCEPTION 'pharmacy.view staff should see the sale'; END IF;
  IF pg_temp.seen(disp, 'pharmacy_sales') <> 0 THEN RAISE EXCEPTION 'dispense-only staff has no pharmacy.view'; END IF;
  IF pg_temp.seen(d2, 'pharmacy_sales') <> 0 OR pg_temp.seen(d2, 'pharmacy_sale_lines') <> 0 THEN
    RAISE EXCEPTION 'other clinic leaked';
  END IF;
  IF pg_temp.seen(stranger, 'pharmacy_sales') <> 0 THEN RAISE EXCEPTION 'stranger leaked'; END IF;

  -- ---- 6. Returns ----
  res := pg_temp.q(d2, format('SELECT public.return_sale_line(%L, 1, ''x'')', line_b2));
  IF res NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'cross-clinic return should be NOT_FOUND, got %', res; END IF;
  res := pg_temp.q(d, format('SELECT public.return_sale_line(%L, 1, ''  '')', line_b2));
  IF res NOT LIKE '%REASON_REQUIRED%' THEN RAISE EXCEPTION 'blank reason should be refused, got %', res; END IF;
  res := pg_temp.q(d, format('SELECT public.return_sale_line(%L, 0, ''x'')', line_b2));
  IF res NOT LIKE '%INVALID_QTY%' THEN RAISE EXCEPTION 'zero return should be refused, got %', res; END IF;

  PERFORM pg_temp.q(d, format('SELECT public.return_sale_line(%L, 1, ''changed mind'')', line_b2));
  IF (SELECT stock_qty FROM public.pharmacy_batches WHERE id = b2) <> 99 THEN
    RAISE EXCEPTION 'return did not restore the original batch';
  END IF;
  SELECT * INTO rec FROM public.pharmacy_stock_movements
   WHERE movement_type = 'return_in' AND reference_table = 'pharmacy_sale_lines' AND reference_id = line_b2;
  IF NOT FOUND OR rec.qty_delta <> 1 OR rec.reason <> 'changed mind' OR rec.batch_id <> b2 THEN
    RAISE EXCEPTION 'return movement wrong (contract: reference_table pharmacy_sale_lines / line id)';
  END IF;
  SELECT total_amount, gst_amount INTO v, v2 FROM public.pharmacy_sales WHERE id = sale;
  IF v <> 8.00 OR v2 <> 0.38 THEN RAISE EXCEPTION 'totals after partial return wrong: % / %', v, v2; END IF;
  IF (SELECT payment_status FROM public.pharmacy_sales WHERE id = sale) <> 'paid' THEN
    RAISE EXCEPTION 'partial return must not flip the sale to refunded';
  END IF;

  -- 1 + 5 > 2 sold on that line: cumulative over-return refused.
  res := pg_temp.q(d, format('SELECT public.return_sale_line(%L, 2, ''again'')', line_b2));
  IF res NOT LIKE '%RETURN_EXCEEDS_SOLD%' THEN RAISE EXCEPTION 'over-return should be refused, got %', res; END IF;

  -- Return everything else: now the whole paid sale is refunded.
  PERFORM pg_temp.q(d, format('SELECT public.return_sale_line(%L, 1, ''rest'')', line_b2));
  IF (SELECT payment_status FROM public.pharmacy_sales WHERE id = sale) <> 'paid' THEN
    RAISE EXCEPTION 'line b1 still unreturned, sale must stay paid';
  END IF;
  PERFORM pg_temp.q(d, format('SELECT public.return_sale_line(%L, 3, ''rest'')', line_b1));
  IF (SELECT payment_status FROM public.pharmacy_sales WHERE id = sale) <> 'refunded' THEN
    RAISE EXCEPTION 'fully returned paid sale should be refunded';
  END IF;
  SELECT total_amount INTO v FROM public.pharmacy_sales WHERE id = sale;
  IF v <> 0 THEN RAISE EXCEPTION 'fully returned sale total should be 0, got %', v; END IF;
  IF (SELECT stock_qty FROM public.pharmacy_batches WHERE id = b1) <> 3
     OR (SELECT stock_qty FROM public.pharmacy_batches WHERE id = b2) <> 100 THEN
    RAISE EXCEPTION 'stock not fully restored';
  END IF;

  -- ---- 7. Prescription dispense by dispense-only staff + prescriber snapshot ----
  sale2 := pg_temp.u(disp, format('SELECT public.dispense_prescription(%L, %L::jsonb)', rx,
            jsonb_build_array(jsonb_build_object('item_id', item, 'qty', 2))));
  IF (SELECT doctor_id FROM public.pharmacy_sales WHERE id = sale2) <> d
     OR (SELECT prescription_id FROM public.pharmacy_sales WHERE id = sale2) <> rx
     OR (SELECT sale_type FROM public.pharmacy_sales WHERE id = sale2) <> 'prescription'
     OR (SELECT created_by FROM public.pharmacy_sales WHERE id = sale2) <> disp THEN
    RAISE EXCEPTION 'staff dispense attributed wrongly';
  END IF;
  IF (SELECT payment_status FROM public.pharmacy_sales WHERE id = sale2) <> 'unpaid' THEN
    RAISE EXCEPTION 'prescription dispense starts unpaid';
  END IF;
  IF (SELECT prescriber_name_snapshot FROM public.pharmacy_sales WHERE id = sale2) <> 'Asha Rao' THEN
    RAISE EXCEPTION 'prescriber snapshot should strip Dr., got %',
      (SELECT prescriber_name_snapshot FROM public.pharmacy_sales WHERE id = sale2);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.invoices WHERE pharmacy_sale_id = sale2) THEN
    RAISE EXCEPTION 'prescription dispense has no invoice';
  END IF;

  UPDATE public.practitioners SET display_name = 'Someone Else' WHERE doctor_id = d AND is_primary;
  IF (SELECT prescriber_name_snapshot FROM public.pharmacy_sales WHERE id = sale2) <> 'Asha Rao' THEN
    RAISE EXCEPTION 'snapshot must survive a later rename of the practitioner';
  END IF;

  -- Deleting the prescription (clinic cleanup, no JWT) keeps the sale; the guard lets SET NULL through.
  DELETE FROM public.prescriptions WHERE id = rx;
  IF (SELECT prescription_id FROM public.pharmacy_sales WHERE id = sale2) IS NOT NULL THEN
    RAISE EXCEPTION 'prescription_id should be SET NULL on prescription delete';
  END IF;

  RAISE NOTICE 'pass';
END $$;

SELECT 'pass' AS result;

ROLLBACK;

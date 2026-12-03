-- Pharmacy suppliers / purchase orders / receipts / recall (20261204150000). Rolled back; prints 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/17_procurement_recall.sql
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
  s_mgr uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  iA uuid; sup uuid; sup2 uuid; po uuid; po2 uuid; line uuid; grn uuid; sale uuid; batch uuid;
  r jsonb;
  lines text;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Proc"}'::jsonb FROM unnest(ARRAY[d, d2]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb FROM unnest(ARRAY[s_buy, s_view, s_mgr, stranger]) AS u;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (s_buy, d, 'Buyer', 'b-' || s_buy, '+1931' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true, "pharmacy.purchase": true}'::jsonb, d, 'active'),
         (s_view, d, 'Viewer', 'v-' || s_view, '+1932' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true}'::jsonb, d, 'active'),
         (s_mgr, d, 'Mgr', 'm-' || s_mgr, '+1933' || lpad((floor(random()*1e7))::int::text, 7, '0'), '{"pharmacy.view": true, "pharmacy.manage": true}'::jsonb, d, 'active');
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by)
  SELECT u, 'pharmacy', true, u FROM unnest(ARRAY[d, d2]) AS u;

  INSERT INTO public.pharmacy_items (doctor_id, name, strength, form, pack_size) VALUES (d, 'Alpha', '10mg', 'tablet', 10) RETURNING id INTO iA;
  INSERT INTO public.pharmacy_gst_rates (item_id, rate_percent, effective_from) VALUES (iA, 12, '2000-01-01');

  -- ---- suppliers ----
  sup := pg_temp.uq(d, format('SELECT public.upsert_pharmacy_supplier(NULL, %L, NULL, NULL, NULL, NULL, NULL)', 'Sup One'));
  sup2 := pg_temp.uq(d, format('SELECT public.upsert_pharmacy_supplier(NULL, %L, NULL, NULL, NULL, NULL, NULL)', 'Sup Two'));
  PERFORM pg_temp.act(d);
  PERFORM public.set_pharmacy_supplier_terms(sup, ' DL-123 ', 30, 'pays on 30th');
  PERFORM pg_temp.clear();
  IF pg_temp.err(d, format('SELECT public.set_pharmacy_supplier_terms(%L, NULL, 999, NULL)', sup)) NOT LIKE '%CREDIT_DAYS_INVALID%' THEN RAISE EXCEPTION 'credit days not validated'; END IF;
  IF pg_temp.err(s_view, format('SELECT public.set_pharmacy_supplier_terms(%L, NULL, 5, NULL)', sup)) NOT LIKE '%NOT_AUTHORIZED%' THEN RAISE EXCEPTION 'viewer must not set terms'; END IF;
  IF pg_temp.err(d2, format('SELECT public.set_pharmacy_supplier_terms(%L, NULL, 5, NULL)', sup)) NOT LIKE '%SUPPLIER_NOT_FOUND%' THEN RAISE EXCEPTION 'other clinic must not set terms'; END IF;
  IF pg_temp.err(stranger, format('SELECT public.set_pharmacy_supplier_terms(%L, NULL, 5, NULL)', sup)) NOT LIKE '%NOT_AUTHORIZED%' THEN RAISE EXCEPTION 'stranger must not set terms'; END IF;

  -- ---- PO + receipt with a supplier invoice ----
  po := pg_temp.uq(s_buy, format('SELECT public.create_purchase_order(%L, %L::jsonb, %L)', sup,
        jsonb_build_array(jsonb_build_object('item_id', iA, 'ordered_qty', 100, 'unit_cost', 1.5)), today + 5));
  SELECT id INTO line FROM public.pharmacy_po_lines WHERE po_id = po;

  r := pg_temp.jq(s_view, format('SELECT public.get_pharmacy_pos_page(%L)', d));
  IF (r->>'total')::int <> 1 OR (r->'counts'->>'draft')::int <> 1 THEN RAISE EXCEPTION 'po page: %', r; END IF;
  IF (r->'rows'->0->>'ordered_value')::numeric <> 150 THEN RAISE EXCEPTION 'ordered value expected 150: %', r; END IF;
  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_pos_page(%L, %L)', d, 'alpha'));
  IF (r->>'total')::int <> 1 THEN RAISE EXCEPTION 'search by item failed'; END IF;
  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_pos_page(%L, %L)', d, '%'));
  IF (r->>'total')::int <> 0 THEN RAISE EXCEPTION 'percent must be literal'; END IF;
  IF pg_temp.err(d, format('SELECT public.get_pharmacy_pos_page(%L, NULL, %L)', d, 'bogus')) NOT LIKE '%INVALID_STATUS%' THEN RAISE EXCEPTION 'bad status accepted'; END IF;
  IF pg_temp.err(stranger, format('SELECT public.get_pharmacy_pos_page(%L)', d)) NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'stranger must not list POs'; END IF;
  IF pg_temp.err(d2, format('SELECT public.get_pharmacy_pos_page(%L)', d)) NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'other clinic must not list POs'; END IF;

  -- edit a draft
  PERFORM pg_temp.act(s_buy);
  PERFORM public.replace_draft_po(po, today + 7, jsonb_build_array(jsonb_build_object('item_id', iA, 'ordered_qty', 50, 'unit_cost', 2)));
  PERFORM pg_temp.clear();
  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_po_detail(%L)', po));
  IF (r->'lines'->0->>'ordered_qty')::numeric <> 50 OR (r->'lines'->0->>'line_value')::numeric <> 100 THEN RAISE EXCEPTION 'draft edit not applied: %', r; END IF;
  IF pg_temp.err(s_view, format('SELECT public.replace_draft_po(%L, NULL, %L::jsonb)', po, '[]')) NOT LIKE '%NOT_AUTHORIZED%' THEN RAISE EXCEPTION 'viewer must not edit'; END IF;
  IF pg_temp.err(d2, format('SELECT public.get_pharmacy_po_detail(%L)', po)) NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'other clinic must not read PO'; END IF;

  PERFORM pg_temp.act(s_buy);
  PERFORM public.update_po_status(po, 'sent');
  PERFORM pg_temp.clear();
  IF pg_temp.err(s_buy, format('SELECT public.replace_draft_po(%L, NULL, %L::jsonb)', po,
        jsonb_build_array(jsonb_build_object('item_id', iA, 'ordered_qty', 1, 'unit_cost', 1)))) NOT LIKE '%PO_NOT_DRAFT%' THEN RAISE EXCEPTION 'sent PO must not be editable'; END IF;

  SELECT id INTO line FROM public.pharmacy_po_lines WHERE po_id = po;  -- the draft edit replaced the lines
  lines := jsonb_build_array(jsonb_build_object('po_line_id', line, 'item_id', iA, 'received_qty', 20, 'unit_cost', 2, 'mrp', 3,
                                                'batch_number', 'B1', 'expiry_date', (today + 400)::text))::text;
  grn := pg_temp.uq(s_buy, format('SELECT public.receive_grn_with_invoice(%L, %L, %L::jsonb, %L, %L)', po, sup, lines, 'INV-001', today));
  IF (SELECT supplier_invoice_number FROM public.pharmacy_grn WHERE id = grn) <> 'INV-001' THEN RAISE EXCEPTION 'invoice number not stored'; END IF;
  IF (SELECT status FROM public.pharmacy_purchase_orders WHERE id = po) <> 'partially_received' THEN RAISE EXCEPTION 'po should be partial'; END IF;
  IF pg_temp.err(s_buy, format('SELECT public.receive_grn_with_invoice(%L, %L, %L::jsonb, %L, NULL)', po, sup,
        replace(lines, 'B1', 'B2'), ' inv-001 ')) NOT LIKE '%DUPLICATE_INVOICE%' THEN RAISE EXCEPTION 'duplicate invoice accepted'; END IF;
  IF pg_temp.err(s_buy, format('SELECT public.receive_grn_with_invoice(%L, %L, %L::jsonb, %L, %L)', po, sup,
        replace(lines, 'B1', 'B3'), 'INV-009', today + 3)) NOT LIKE '%INVOICE_DATE_IN_FUTURE%' THEN RAISE EXCEPTION 'future invoice date accepted'; END IF;
  -- the failed attempts above wrote nothing
  IF (SELECT count(*) FROM public.pharmacy_grn WHERE doctor_id = d) <> 1 THEN RAISE EXCEPTION 'failed receipts left rows behind'; END IF;

  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_po_detail(%L)', po));
  IF (r->'lines'->0->>'remaining_qty')::numeric <> 30 OR jsonb_array_length(r->'receipts') <> 1 THEN RAISE EXCEPTION 'po detail receipts: %', r; END IF;
  r := pg_temp.jq(s_view, format('SELECT public.get_pharmacy_grns_page(%L, %L)', d, 'inv-001'));
  IF (r->>'total')::int <> 1 OR (r->>'sum_value')::numeric <> 40 THEN RAISE EXCEPTION 'grn page: %', r; END IF;
  IF pg_temp.err(stranger, format('SELECT public.get_pharmacy_grns_page(%L)', d)) NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'stranger must not list receipts'; END IF;

  -- close short
  IF pg_temp.err(s_buy, format('SELECT public.close_po_short(%L, NULL)', po)) NOT LIKE '%REASON_REQUIRED%' THEN RAISE EXCEPTION 'reason required'; END IF;
  IF pg_temp.err(s_view, format('SELECT public.close_po_short(%L, %L)', po, 'x')) NOT LIKE '%NOT_AUTHORIZED%' THEN RAISE EXCEPTION 'viewer must not close'; END IF;
  PERFORM pg_temp.act(s_buy);
  PERFORM public.close_po_short(po, 'Supplier cannot deliver the rest');
  PERFORM pg_temp.clear();
  IF (SELECT status FROM public.pharmacy_purchase_orders WHERE id = po) <> 'closed_short' THEN RAISE EXCEPTION 'not closed short'; END IF;
  IF pg_temp.err(s_buy, format('SELECT public.receive_grn_with_invoice(%L, %L, %L::jsonb, NULL, NULL)', po, sup, replace(lines, 'B1', 'B4'))) NOT LIKE '%PO_CLOSED%' THEN RAISE EXCEPTION 'closed PO must refuse receipts'; END IF;
  IF pg_temp.err(s_buy, format('SELECT public.close_po_short(%L, %L)', po, 'again')) NOT LIKE '%INVALID_TRANSITION%' THEN RAISE EXCEPTION 'double close accepted'; END IF;

  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_pos_page(%L, NULL, %L)', d, 'cancelled'));
  IF (r->>'total')::int <> 1 THEN RAISE EXCEPTION 'closed_short should show in the closed bucket: %', r; END IF;

  -- overdue
  po2 := pg_temp.uq(s_buy, format('SELECT public.create_purchase_order(%L, %L::jsonb, %L)', sup2,
        jsonb_build_array(jsonb_build_object('item_id', iA, 'ordered_qty', 10, 'unit_cost', 1)), today + 1));
  PERFORM pg_temp.act(s_buy); PERFORM public.update_po_status(po2, 'sent'); PERFORM pg_temp.clear();
  UPDATE public.pharmacy_purchase_orders SET expected_date = today - 2 WHERE id = po2;
  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_pos_page(%L, NULL, %L)', d, 'overdue'));
  IF (r->>'total')::int <> 1 OR (r->'counts'->>'overdue')::int <> 1 THEN RAISE EXCEPTION 'overdue filter: %', r; END IF;
  IF (r->>'open_value')::numeric <> 10 THEN RAISE EXCEPTION 'open value expected 10: %', r; END IF;

  -- supplier overview and detail
  r := pg_temp.jq(s_view, format('SELECT public.get_pharmacy_suppliers_overview(%L)', d));
  IF jsonb_array_length(r) <> 2 THEN RAISE EXCEPTION 'overview rows: %', r; END IF;
  IF (SELECT x->>'received_value' FROM jsonb_array_elements(r) x WHERE x->>'name' = 'Sup One')::numeric <> 40 THEN RAISE EXCEPTION 'received value wrong: %', r; END IF;
  IF (SELECT x->>'credit_days' FROM jsonb_array_elements(r) x WHERE x->>'name' = 'Sup One') <> '30' THEN RAISE EXCEPTION 'credit days missing'; END IF;
  r := pg_temp.jq(d, format('SELECT public.get_pharmacy_suppliers_overview(%L, %L)', d, 'two'));
  IF jsonb_array_length(r) <> 1 THEN RAISE EXCEPTION 'supplier search failed'; END IF;
  IF pg_temp.err(stranger, format('SELECT public.get_pharmacy_suppliers_overview(%L)', d)) NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'stranger must not list suppliers'; END IF;
  r := pg_temp.jq(s_view, format('SELECT public.get_pharmacy_supplier_detail(%L)', sup));
  IF (r->'item_prices'->0->>'last_unit_cost')::numeric <> 2 THEN RAISE EXCEPTION 'price history: %', r; END IF;
  IF pg_temp.err(d2, format('SELECT public.get_pharmacy_supplier_detail(%L)', sup)) NOT LIKE '%NOT_FOUND%' THEN RAISE EXCEPTION 'other clinic must not read supplier'; END IF;

  -- ---- recall ----
  SELECT id INTO batch FROM public.pharmacy_batches WHERE doctor_id = d AND batch_number = 'B1';
  PERFORM pg_temp.act(d);
  SELECT public.create_otc_sale(NULL, jsonb_build_array(jsonb_build_object('item_id', iA, 'qty', 5)), 'cash', NULL) INTO sale;
  PERFORM pg_temp.clear();

  r := pg_temp.jq(s_mgr, format('SELECT public.get_batch_recall_context(%L)', batch));
  IF (r->>'sold_qty')::numeric <> 5 OR (r->>'stock_qty')::numeric <> 15 THEN RAISE EXCEPTION 'recall context: %', r; END IF;
  IF r->'suppliers'->0->>'name' <> 'Sup One' THEN RAISE EXCEPTION 'recall supplier missing: %', r; END IF;
  IF pg_temp.err(s_view, format('SELECT public.get_batch_recall_context(%L)', batch)) NOT LIKE '%NOT_AUTHORIZED%' THEN RAISE EXCEPTION 'viewer must not open recall'; END IF;
  IF pg_temp.err(d2, format('SELECT public.get_batch_recall_context(%L)', batch)) NOT LIKE '%BATCH_NOT_FOUND%' THEN RAISE EXCEPTION 'other clinic must not open recall'; END IF;
  IF pg_temp.err(stranger, format('SELECT public.start_batch_recall(%L, %L)', batch, 'spurious')) NOT LIKE '%NOT_AUTHORIZED%' THEN RAISE EXCEPTION 'stranger must not recall'; END IF;
  IF pg_temp.err(s_buy, format('SELECT public.start_batch_recall(%L, %L)', batch, 'spurious')) NOT LIKE '%NOT_AUTHORIZED%' THEN RAISE EXCEPTION 'buyer must not recall'; END IF;
  IF pg_temp.err(s_mgr, format('SELECT public.start_batch_recall(%L, %L)', batch, 'bogus')) NOT LIKE '%REASON_INVALID%' THEN RAISE EXCEPTION 'bad reason accepted'; END IF;
  IF pg_temp.err(s_mgr, format('SELECT public.start_batch_recall(%L, %L)', batch, 'other')) NOT LIKE '%NOTE_REQUIRED%' THEN RAISE EXCEPTION 'other needs a note'; END IF;

  r := pg_temp.jq(s_mgr, format('SELECT public.start_batch_recall(%L, %L, %L)', batch, 'manufacturer_recall', 'Notice 12/2026'));
  IF (r->>'stock_zeroed')::numeric <> 15 OR (r->>'anonymous_sales')::int <> 1 OR r->>'supplier_name' <> 'Sup One' THEN RAISE EXCEPTION 'recall result: %', r; END IF;
  IF (SELECT stock_qty FROM public.pharmacy_batches WHERE id = batch) <> 0 THEN RAISE EXCEPTION 'stock not zeroed'; END IF;

  r := pg_temp.jq(s_mgr, format('SELECT public.get_pharmacy_recalls_page(%L)', d));
  IF (r->>'total')::int <> 1 OR r->'rows'->0->>'reason_code' <> 'manufacturer_recall' OR r->'rows'->0->>'supplier_name' <> 'Sup One' THEN RAISE EXCEPTION 'recall history: %', r; END IF;
  IF pg_temp.err(s_view, format('SELECT public.get_pharmacy_recalls_page(%L)', d)) NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'viewer must not read recall history'; END IF;
  IF pg_temp.err(d2, format('SELECT public.get_pharmacy_recalls_page(%L)', d)) NOT LIKE '%FORBIDDEN%' THEN RAISE EXCEPTION 'other clinic must not read recall history'; END IF;
  r := pg_temp.jq(d, format('SELECT public.get_batch_recall_context(%L)', batch));
  IF jsonb_array_length(r->'previous_recalls') <> 1 THEN RAISE EXCEPTION 'previous recall not shown'; END IF;

  -- the record is permanent
  IF pg_temp.err(d, format('UPDATE public.pharmacy_recalls SET note = %L WHERE doctor_id = %L', 'x', d)) NOT LIKE '%permission%'
     AND pg_temp.err(d, format('UPDATE public.pharmacy_recalls SET note = %L WHERE doctor_id = %L', 'x', d)) NOT LIKE '%IMMUTABLE%' THEN
    RAISE EXCEPTION 'recall record must not be editable by a client';
  END IF;
  IF pg_temp.err(d, format('DELETE FROM public.pharmacy_recalls WHERE doctor_id = %L', d)) = 'NO_ERROR' THEN RAISE EXCEPTION 'recall record must not be deletable'; END IF;

  RAISE NOTICE 'ok';
END $$;

SELECT 'pass' AS result;
ROLLBACK;

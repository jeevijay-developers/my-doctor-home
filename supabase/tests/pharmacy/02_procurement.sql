-- Pharmacy Module 2 (20261203100000_pharmacy_02_procurement.sql): suppliers, purchase orders, GRN.
-- Rolled back; prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/02_procurement.sql
BEGIN;
DO $$
DECLARE
  d uuid := gen_random_uuid();          -- clinic owner (pharmacy feature granted)
  d2 uuid := gen_random_uuid();         -- other clinic owner (pharmacy feature granted)
  buyer uuid := gen_random_uuid();      -- staff of d with pharmacy.view + pharmacy.purchase
  viewer uuid := gen_random_uuid();     -- staff of d with pharmacy.view only
  stranger uuid := gen_random_uuid();   -- not in any clinic
  nofeat uuid := gen_random_uuid();     -- owner WITHOUT the pharmacy feature
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  sup uuid; sup2 uuid; sup_off uuid; item uuid; item2 uuid; other_item uuid; inactive_item uuid;
  po uuid; po2 uuid; cancelled_po uuid; line1 uuid; other_po_line uuid; grn uuid;
  n text; n1 text; n2 text; n3 text;
  v numeric; c int;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Test"}'::jsonb
  FROM unnest(ARRAY[d, d2, nofeat]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb
  FROM unnest(ARRAY[buyer, viewer, stranger]) AS u;

  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (buyer, d, 'Buyer', 'buy-' || buyer, '+1593' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"pharmacy.view": true, "pharmacy.purchase": true}'::jsonb, d, 'active');
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (viewer, d, 'Viewer', 'view-' || viewer, '+1594' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"pharmacy.view": true}'::jsonb, d, 'active');

  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by)
  SELECT u, 'pharmacy', true, u FROM unnest(ARRAY[d, d2]) AS u;
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by)
  VALUES (nofeat, 'pharmacy', false, nofeat);

  INSERT INTO public.pharmacy_items (doctor_id, name, form) VALUES (d, 'Paracetamol', 'tablet') RETURNING id INTO item;
  INSERT INTO public.pharmacy_items (doctor_id, name, form) VALUES (d, 'Amoxicillin', 'capsule') RETURNING id INTO item2;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, is_active) VALUES (d, 'Retired', 'syrup', false) RETURNING id INTO inactive_item;
  INSERT INTO public.pharmacy_items (doctor_id, name, form) VALUES (d2, 'Other Clinic Item', 'tablet') RETURNING id INTO other_item;

  -- ---- 1. Schema shape ----
  IF to_regclass('public.pharmacy_suppliers') IS NULL OR to_regclass('public.pharmacy_purchase_orders') IS NULL
     OR to_regclass('public.pharmacy_po_lines') IS NULL OR to_regclass('public.pharmacy_grn') IS NULL
     OR to_regclass('public.pharmacy_grn_lines') IS NULL OR to_regclass('public.pharmacy_po_counters') IS NULL
     OR to_regclass('public.pharmacy_batches') IS NULL THEN
    RAISE EXCEPTION 'a procurement table is missing';
  END IF;

  -- ---- 2. Number generator: sequential, independent per type, rejects bad type ----
  n1 := public.next_pharmacy_number(d, 'po', 'PO');
  n2 := public.next_pharmacy_number(d, 'po', 'PO');
  n3 := public.next_pharmacy_number(d, 'grn', 'GRN');
  IF n1 <> 'PO-000001' OR n2 <> 'PO-000002' OR n3 <> 'GRN-000001' THEN
    RAISE EXCEPTION 'numbers wrong: %, %, %', n1, n2, n3;
  END IF;
  BEGIN
    PERFORM public.next_pharmacy_number(d, 'invalid', 'X');
    RAISE EXCEPTION 'should have rejected invalid counter_type';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'INVALID_COUNTER_TYPE' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  DELETE FROM public.pharmacy_po_counters WHERE doctor_id = d;  -- start PO numbering clean for the rest

  -- ---- 3. Suppliers ----
  SET LOCAL role = 'authenticated';
  PERFORM set_config('request.jwt.claim.sub', d::text, true);
  sup := public.upsert_pharmacy_supplier(NULL, 'Acme Pharma', 'Ravi', '+91 98765 43210', 'ravi@acme.test', '27aabcu9603r1zm', 'Pune', NULL);
  IF (SELECT gstin FROM public.pharmacy_suppliers WHERE id = sup) <> '27AABCU9603R1ZM' THEN
    RAISE EXCEPTION 'gstin should be stored upper-case';
  END IF;
  sup_off := public.upsert_pharmacy_supplier(NULL, 'Dormant Co', NULL, NULL, NULL, NULL, NULL, false);

  BEGIN
    PERFORM public.upsert_pharmacy_supplier(NULL, ' acme pharma ', NULL, NULL, NULL, NULL, NULL, NULL);
    RAISE EXCEPTION 'duplicate supplier name should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'DUPLICATE_SUPPLIER' THEN RAISE EXCEPTION 'expected DUPLICATE_SUPPLIER, got %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.upsert_pharmacy_supplier(NULL, 'Bad Gst', NULL, NULL, NULL, 'NOTAGSTIN', NULL, NULL);
    RAISE EXCEPTION 'bad gstin should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'GSTIN_INVALID' THEN RAISE EXCEPTION 'expected GSTIN_INVALID, got %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.upsert_pharmacy_supplier(NULL, '   ', NULL, NULL, NULL, NULL, NULL, NULL);
    RAISE EXCEPTION 'blank name should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'NAME_REQUIRED' THEN RAISE EXCEPTION 'expected NAME_REQUIRED, got %', SQLERRM; END IF;
  END;

  -- Clients cannot write the tables directly.
  BEGIN
    INSERT INTO public.pharmacy_suppliers (doctor_id, name) VALUES (d, 'Direct');
    RAISE EXCEPTION 'direct supplier insert should be refused';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.pharmacy_purchase_orders SET status = 'received';
    RAISE EXCEPTION 'direct PO update should be refused';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.pharmacy_po_counters;
    RAISE EXCEPTION 'counters should not be readable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.next_pharmacy_number(d, 'po', 'PO');
    RAISE EXCEPTION 'clients should not call next_pharmacy_number';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Staff: buyer may write, viewer may read but not write, stranger is refused everywhere.
  PERFORM set_config('request.jwt.claim.sub', buyer::text, true);
  sup2 := public.upsert_pharmacy_supplier(NULL, 'Buyer Made', NULL, NULL, NULL, NULL, NULL, NULL);
  SELECT count(*) INTO c FROM public.pharmacy_suppliers;
  IF c <> 3 THEN RAISE EXCEPTION 'buyer should see 3 suppliers, saw %', c; END IF;

  PERFORM set_config('request.jwt.claim.sub', viewer::text, true);
  SELECT count(*) INTO c FROM public.pharmacy_suppliers;
  IF c <> 3 THEN RAISE EXCEPTION 'viewer should read 3 suppliers, saw %', c; END IF;
  BEGIN
    PERFORM public.upsert_pharmacy_supplier(NULL, 'Viewer Made', NULL, NULL, NULL, NULL, NULL, NULL);
    RAISE EXCEPTION 'view-only staff must not create suppliers';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'NOT_AUTHORIZED' THEN RAISE EXCEPTION 'expected NOT_AUTHORIZED, got %', SQLERRM; END IF;
  END;

  PERFORM set_config('request.jwt.claim.sub', stranger::text, true);
  SELECT count(*) INTO c FROM public.pharmacy_suppliers;
  IF c <> 0 THEN RAISE EXCEPTION 'stranger saw % suppliers', c; END IF;
  BEGIN
    PERFORM public.upsert_pharmacy_supplier(NULL, 'Stranger Made', NULL, NULL, NULL, NULL, NULL, NULL);
    RAISE EXCEPTION 'stranger must be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'NOT_AUTHORIZED' THEN RAISE EXCEPTION 'expected NOT_AUTHORIZED, got %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.create_purchase_order(sup, jsonb_build_array(jsonb_build_object('item_id', item, 'ordered_qty', 1, 'unit_cost', 1)));
    RAISE EXCEPTION 'stranger must not create a PO';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'NOT_AUTHORIZED' THEN RAISE EXCEPTION 'expected NOT_AUTHORIZED, got %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.receive_grn_with_invoice(NULL, sup, jsonb_build_array(jsonb_build_object(
      'item_id', item, 'batch_number', 'B-HACK', 'expiry_date', (today + 365)::text,
      'received_qty', 1, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
    RAISE EXCEPTION 'stranger must not receive stock';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'NOT_AUTHORIZED' THEN RAISE EXCEPTION 'expected NOT_AUTHORIZED, got %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.update_po_status(gen_random_uuid(), 'sent');
    RAISE EXCEPTION 'stranger must not change a PO';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'NOT_AUTHORIZED' THEN RAISE EXCEPTION 'expected NOT_AUTHORIZED, got %', SQLERRM; END IF;
  END;

  -- Owner without the pharmacy feature is refused.
  PERFORM set_config('request.jwt.claim.sub', nofeat::text, true);
  BEGIN
    PERFORM public.upsert_pharmacy_supplier(NULL, 'No Feature', NULL, NULL, NULL, NULL, NULL, NULL);
    RAISE EXCEPTION 'clinic without the feature must be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'FEATURE_NOT_AVAILABLE' THEN RAISE EXCEPTION 'expected FEATURE_NOT_AVAILABLE, got %', SQLERRM; END IF;
  END;

  -- ---- 4. create_purchase_order ----
  PERFORM set_config('request.jwt.claim.sub', d::text, true);
  po := public.create_purchase_order(sup, jsonb_build_array(jsonb_build_object('item_id', item, 'ordered_qty', 100, 'unit_cost', 2.5)));
  SELECT po_number INTO n FROM public.pharmacy_purchase_orders WHERE id = po;
  IF n <> 'PO-000001' THEN RAISE EXCEPTION 'expected PO-000001, got %', n; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_po_lines WHERE po_id = po AND ordered_qty = 100 AND unit_cost = 2.5) THEN
    RAISE EXCEPTION 'po line not created correctly';
  END IF;
  SELECT id INTO line1 FROM public.pharmacy_po_lines WHERE po_id = po;

  BEGIN
    PERFORM public.create_purchase_order(sup, jsonb_build_array(jsonb_build_object('item_id', other_item, 'ordered_qty', 1, 'unit_cost', 1)));
    RAISE EXCEPTION 'cross-clinic item should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'ITEM_NOT_FOUND_OR_INACTIVE' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.create_purchase_order(sup, jsonb_build_array(jsonb_build_object('item_id', inactive_item, 'ordered_qty', 1, 'unit_cost', 1)));
    RAISE EXCEPTION 'inactive item should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'ITEM_NOT_FOUND_OR_INACTIVE' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.create_purchase_order(sup_off, jsonb_build_array(jsonb_build_object('item_id', item, 'ordered_qty', 1, 'unit_cost', 1)));
    RAISE EXCEPTION 'inactive supplier should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'SUPPLIER_NOT_FOUND' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.create_purchase_order(sup, '[]'::jsonb);
    RAISE EXCEPTION 'empty lines should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'LINES_REQUIRED' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.create_purchase_order(sup, jsonb_build_array(jsonb_build_object('item_id', item, 'ordered_qty', 0, 'unit_cost', 1)));
    RAISE EXCEPTION 'zero qty should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'INVALID_QTY' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.create_purchase_order(sup, jsonb_build_array(jsonb_build_object('item_id', 'not-a-uuid', 'ordered_qty', 1, 'unit_cost', 1)));
    RAISE EXCEPTION 'garbage input should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'INVALID_INPUT' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  -- The failed attempts above rolled back their numbers' PO rows (sub-blocks), so only 1 PO exists.
  SELECT count(*) INTO c FROM public.pharmacy_purchase_orders;
  IF c <> 1 THEN RAISE EXCEPTION 'failed creates left % POs behind', c; END IF;

  -- Clinic isolation on reads.
  PERFORM set_config('request.jwt.claim.sub', d2::text, true);
  SELECT count(*) INTO c FROM public.pharmacy_purchase_orders;
  IF c <> 0 THEN RAISE EXCEPTION 'other clinic saw % POs', c; END IF;
  SELECT count(*) INTO c FROM public.pharmacy_po_lines;
  IF c <> 0 THEN RAISE EXCEPTION 'other clinic saw % po lines', c; END IF;
  BEGIN
    PERFORM public.create_purchase_order(sup, jsonb_build_array(jsonb_build_object('item_id', other_item, 'ordered_qty', 1, 'unit_cost', 1)));
    RAISE EXCEPTION 'other clinic must not order from our supplier';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'SUPPLIER_NOT_FOUND' THEN RAISE EXCEPTION 'expected SUPPLIER_NOT_FOUND, got %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.update_po_status(po, 'cancelled');
    RAISE EXCEPTION 'other clinic must not touch our PO';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'PO_NOT_FOUND' THEN RAISE EXCEPTION 'expected PO_NOT_FOUND, got %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.receive_grn_with_invoice(NULL, sup, jsonb_build_array(jsonb_build_object(
      'item_id', other_item, 'batch_number', 'B-HACK', 'expiry_date', (today + 365)::text,
      'received_qty', 1, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
    RAISE EXCEPTION 'cross-tenant receipt should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'SUPPLIER_NOT_FOUND' THEN RAISE EXCEPTION 'expected SUPPLIER_NOT_FOUND, got %', SQLERRM; END IF;
  END;

  -- ---- 5. update_po_status transitions ----
  PERFORM set_config('request.jwt.claim.sub', d::text, true);
  po2 := public.create_purchase_order(sup, jsonb_build_array(jsonb_build_object('item_id', item, 'ordered_qty', 5, 'unit_cost', 2)));
  PERFORM public.update_po_status(po2, 'sent');
  IF (SELECT status FROM public.pharmacy_purchase_orders WHERE id = po2) <> 'sent' THEN RAISE EXCEPTION 'expected sent'; END IF;
  BEGIN
    PERFORM public.update_po_status(po2, 'received');
    RAISE EXCEPTION 'client-direct received should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'STATUS_SET_BY_RECEIPT_ONLY' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.update_po_status(po2, 'partially_received');
    RAISE EXCEPTION 'client-direct partially_received should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'STATUS_SET_BY_RECEIPT_ONLY' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.update_po_status(po2, 'sent');
    RAISE EXCEPTION 'sent -> sent should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'INVALID_TRANSITION' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  PERFORM public.update_po_status(po2, 'cancelled');
  BEGIN
    PERFORM public.update_po_status(po2, 'cancelled');
    RAISE EXCEPTION 'double cancel should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'PO_ALREADY_CANCELLED' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.update_po_status(po2, 'sent');
    RAISE EXCEPTION 'cancelled PO must not be re-sent';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'PO_ALREADY_CANCELLED' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;

  -- ---- 6. receive_grn edge cases ----
  -- direct receipt (no PO)
  grn := public.receive_grn_with_invoice(NULL, sup, jsonb_build_array(jsonb_build_object(
    'item_id', item, 'batch_number', 'B-DIRECT', 'expiry_date', (today + 365)::text,
    'received_qty', 10, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
  IF grn IS NULL THEN RAISE EXCEPTION 'direct receipt should succeed'; END IF;
  IF (SELECT grn_number FROM public.pharmacy_grn WHERE id = grn) <> 'GRN-000001' THEN
    RAISE EXCEPTION 'expected GRN-000001';
  END IF;

  -- expiry == received date is refused
  BEGIN
    PERFORM public.receive_grn_with_invoice(NULL, sup, jsonb_build_array(jsonb_build_object(
      'item_id', item, 'batch_number', 'B-TODAY', 'expiry_date', today::text,
      'received_qty', 1, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
    RAISE EXCEPTION 'expiry == received_date should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'EXPIRY_NOT_AFTER_RECEIPT' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;

  -- same batch, different expiry is refused; same expiry adds stock
  BEGIN
    PERFORM public.receive_grn_with_invoice(NULL, sup, jsonb_build_array(jsonb_build_object(
      'item_id', item, 'batch_number', 'B-DIRECT', 'expiry_date', (today + 400)::text,
      'received_qty', 1, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
    RAISE EXCEPTION 'batch expiry mismatch should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'BATCH_EXPIRY_MISMATCH' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  PERFORM public.receive_grn_with_invoice(NULL, sup, jsonb_build_array(jsonb_build_object(
    'item_id', item, 'batch_number', 'B-DIRECT', 'expiry_date', (today + 365)::text,
    'received_qty', 5, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);

  -- zero / negative qty, bad mrp
  BEGIN
    PERFORM public.receive_grn_with_invoice(NULL, sup, jsonb_build_array(jsonb_build_object(
      'item_id', item, 'batch_number', 'B-Z', 'expiry_date', (today + 365)::text,
      'received_qty', 0, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
    RAISE EXCEPTION 'zero qty should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'INVALID_QTY' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.receive_grn_with_invoice(NULL, sup, jsonb_build_array(jsonb_build_object(
      'item_id', item, 'batch_number', 'B-M', 'expiry_date', (today + 365)::text,
      'received_qty', 1, 'unit_cost', 2, 'mrp', 0)), NULL, NULL);
    RAISE EXCEPTION 'zero mrp should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'INVALID_MRP' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;

  -- cross-clinic item on our own supplier
  BEGIN
    PERFORM public.receive_grn_with_invoice(NULL, sup, jsonb_build_array(jsonb_build_object(
      'item_id', other_item, 'batch_number', 'B-X', 'expiry_date', (today + 365)::text,
      'received_qty', 1, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
    RAISE EXCEPTION 'cross-clinic item should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'ITEM_NOT_FOUND_FOR_CLINIC' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;

  -- a draft PO (never sent) cannot receive stock
  BEGIN
    PERFORM public.receive_grn_with_invoice(po, sup, jsonb_build_array(jsonb_build_object(
      'po_line_id', line1, 'item_id', item, 'batch_number', 'B-DRAFT', 'expiry_date', (today + 365)::text,
      'received_qty', 1, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
    RAISE EXCEPTION 'draft PO should refuse a receipt';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'PO_NOT_SENT' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  PERFORM public.update_po_status(po, 'sent');

  -- partial receipt against the real PO -> partially_received
  PERFORM public.receive_grn_with_invoice(po, sup, jsonb_build_array(jsonb_build_object(
    'po_line_id', line1, 'item_id', item, 'batch_number', 'B-PARTIAL', 'expiry_date', (today + 365)::text,
    'received_qty', 40, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
  IF (SELECT status FROM public.pharmacy_purchase_orders WHERE id = po) <> 'partially_received' THEN
    RAISE EXCEPTION 'expected partially_received';
  END IF;

  -- po_line from a different PO is refused
  po2 := public.create_purchase_order(sup, jsonb_build_array(jsonb_build_object('item_id', item, 'ordered_qty', 5, 'unit_cost', 2)));
  SELECT id INTO other_po_line FROM public.pharmacy_po_lines WHERE po_id = po2;
  BEGIN
    PERFORM public.receive_grn_with_invoice(po, sup, jsonb_build_array(jsonb_build_object(
      'po_line_id', other_po_line, 'item_id', item, 'batch_number', 'B-XPO', 'expiry_date', (today + 365)::text,
      'received_qty', 1, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
    RAISE EXCEPTION 'cross-PO line should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'PO_LINE_PO_MISMATCH' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  -- a po_line_id with no PO at all is refused too
  BEGIN
    PERFORM public.receive_grn_with_invoice(NULL, sup, jsonb_build_array(jsonb_build_object(
      'po_line_id', line1, 'item_id', item, 'batch_number', 'B-NOPO', 'expiry_date', (today + 365)::text,
      'received_qty', 1, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
    RAISE EXCEPTION 'po_line without po should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'PO_LINE_PO_MISMATCH' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  -- po_line for a different item is refused
  BEGIN
    PERFORM public.receive_grn_with_invoice(po, sup, jsonb_build_array(jsonb_build_object(
      'po_line_id', line1, 'item_id', item2, 'batch_number', 'B-ITEM', 'expiry_date', (today + 365)::text,
      'received_qty', 1, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
    RAISE EXCEPTION 'po_line item mismatch should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'PO_LINE_ITEM_MISMATCH' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;
  -- a PO from another supplier is refused
  sup2 := public.upsert_pharmacy_supplier(NULL, 'Second Supplier', NULL, NULL, NULL, NULL, NULL, NULL);
  BEGIN
    PERFORM public.receive_grn_with_invoice(po, sup2, jsonb_build_array(jsonb_build_object(
      'po_line_id', line1, 'item_id', item, 'batch_number', 'B-SUP', 'expiry_date', (today + 365)::text,
      'received_qty', 1, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
    RAISE EXCEPTION 'supplier/PO mismatch should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'PO_SUPPLIER_MISMATCH' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;

  -- over-receipt is recorded and completes the PO
  PERFORM public.receive_grn_with_invoice(po, sup, jsonb_build_array(jsonb_build_object(
    'po_line_id', line1, 'item_id', item, 'batch_number', 'B-OVER', 'expiry_date', (today + 365)::text,
    'received_qty', 70, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
  IF (SELECT received_qty FROM public.pharmacy_po_lines WHERE id = line1) <= 100 THEN
    RAISE EXCEPTION 'over-receipt should be recorded past ordered_qty';
  END IF;
  IF (SELECT status FROM public.pharmacy_purchase_orders WHERE id = po) <> 'received' THEN
    RAISE EXCEPTION 'expected received once every line is covered';
  END IF;
  BEGIN
    PERFORM public.receive_grn_with_invoice(po, sup, jsonb_build_array(jsonb_build_object(
      'po_line_id', line1, 'item_id', item, 'batch_number', 'B-LATE', 'expiry_date', (today + 365)::text,
      'received_qty', 1, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
    RAISE EXCEPTION 'fully received PO should refuse more';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'PO_ALREADY_FULLY_RECEIVED' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;

  -- two-line PO: over-receiving line A must NOT mark the PO received while line B is untouched
  po2 := public.create_purchase_order(sup, jsonb_build_array(
    jsonb_build_object('item_id', item, 'ordered_qty', 10, 'unit_cost', 2),
    jsonb_build_object('item_id', item2, 'ordered_qty', 10, 'unit_cost', 3)));
  PERFORM public.update_po_status(po2, 'sent');
  PERFORM public.receive_grn_with_invoice(po2, sup, jsonb_build_array(jsonb_build_object(
    'po_line_id', (SELECT id FROM public.pharmacy_po_lines WHERE po_id = po2 AND item_id = item), 'item_id', item,
    'batch_number', 'B-A', 'expiry_date', (today + 365)::text, 'received_qty', 50, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
  IF (SELECT status FROM public.pharmacy_purchase_orders WHERE id = po2) <> 'partially_received' THEN
    RAISE EXCEPTION 'two-line PO must stay partially_received until every line is covered';
  END IF;

  -- receiving against a cancelled PO is refused
  cancelled_po := public.create_purchase_order(sup, jsonb_build_array(jsonb_build_object('item_id', item, 'ordered_qty', 5, 'unit_cost', 2)));
  PERFORM public.update_po_status(cancelled_po, 'cancelled');
  BEGIN
    PERFORM public.receive_grn_with_invoice(cancelled_po, sup, jsonb_build_array(jsonb_build_object(
      'item_id', item, 'batch_number', 'B-CANCEL', 'expiry_date', (today + 365)::text,
      'received_qty', 1, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
    RAISE EXCEPTION 'receipt against a cancelled PO should be refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'PO_CANCELLED' THEN RAISE EXCEPTION 'wrong error: %', SQLERRM; END IF;
  END;

  -- buyer staff can receive; viewer cannot
  PERFORM set_config('request.jwt.claim.sub', buyer::text, true);
  PERFORM public.receive_grn_with_invoice(NULL, sup, jsonb_build_array(jsonb_build_object(
    'item_id', item2, 'batch_number', 'B-STAFF', 'expiry_date', (today + 365)::text,
    'received_qty', 3, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
  PERFORM set_config('request.jwt.claim.sub', viewer::text, true);
  BEGIN
    PERFORM public.receive_grn_with_invoice(NULL, sup, jsonb_build_array(jsonb_build_object(
      'item_id', item2, 'batch_number', 'B-VIEW', 'expiry_date', (today + 365)::text,
      'received_qty', 3, 'unit_cost', 2, 'mrp', 5)), NULL, NULL);
    RAISE EXCEPTION 'view-only staff must not receive stock';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'NOT_AUTHORIZED' THEN RAISE EXCEPTION 'expected NOT_AUTHORIZED, got %', SQLERRM; END IF;
  END;

  RESET ROLE;

  -- ---- 7. Stock landed in batches (direct 10 + 5 on the same batch; failures left nothing) ----
  SELECT stock_qty INTO v FROM public.pharmacy_batches WHERE doctor_id = d AND batch_number = 'B-DIRECT';
  IF v <> 15 THEN RAISE EXCEPTION 'expected B-DIRECT stock 15, got %', v; END IF;
  SELECT stock_qty INTO v FROM public.pharmacy_batches WHERE doctor_id = d AND batch_number = 'B-STAFF';
  IF v <> 3 THEN RAISE EXCEPTION 'expected B-STAFF stock 3, got %', v; END IF;
  IF EXISTS (SELECT 1 FROM public.pharmacy_batches WHERE doctor_id = d
             AND batch_number IN ('B-TODAY', 'B-Z', 'B-M', 'B-X', 'B-XPO', 'B-NOPO', 'B-ITEM', 'B-SUP', 'B-LATE', 'B-CANCEL', 'B-VIEW', 'B-HACK')) THEN
    RAISE EXCEPTION 'a refused receipt left a batch behind';
  END IF;
  SELECT count(*) INTO c FROM public.pharmacy_batches WHERE doctor_id = d2;
  IF c <> 0 THEN RAISE EXCEPTION 'other clinic got % batches', c; END IF;

  RAISE NOTICE 'pass';
END $$;
SELECT 'pass' AS result;
ROLLBACK;

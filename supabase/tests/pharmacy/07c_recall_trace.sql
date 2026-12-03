-- Pharmacy Module 7c: drug recall trace tests. Rolled back; prints 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/07c_recall_trace.sql
-- Note: a sale whose patient row is gone cannot be built here (pharmacy_sales.patient_id is a
-- real FK), so patient_record_missing is a defensive flag and only the false case is asserted.
BEGIN;
DO $$
DECLARE
  d  uuid := gen_random_uuid();   -- clinic A owner
  d2 uuid := gen_random_uuid();   -- clinic B owner (stranger)
  s_ok uuid := gen_random_uuid(); -- clinic A staff with pharmacy.manage
  s_no uuid := gen_random_uuid(); -- clinic A staff without it
  item_a uuid; item_b uuid;
  batch_a uuid; batch_b uuid; batch_zero uuid;
  pat1 uuid; pat2 uuid;
  sale uuid;
  pid uuid;
  n int;
  stock numeric;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Recall","clinic_name":"Recall Clinic"}'::jsonb
  FROM unnest(ARRAY[d, d2]) AS u;
  UPDATE public.profiles SET clinic_name = 'Recall Clinic' WHERE id IN (d, d2);  -- signup trigger does not copy it
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb
  FROM unnest(ARRAY[s_ok, s_no]) AS u;

  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (s_ok, d, 'Pharm', 'ph-' || s_ok, '+1700' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"pharmacy.view": true, "pharmacy.manage": true}'::jsonb, d, 'active'),
         (s_no, d, 'Counter', 'ct-' || s_no, '+1701' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"pharmacy.view": true, "pharmacy.dispense": true}'::jsonb, d, 'active');

  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, reorder_level)
  VALUES (d, 'Recall Tablet', 'tablet', 10, 5) RETURNING id INTO item_a;
  INSERT INTO public.pharmacy_items (doctor_id, name, form, pack_size, reorder_level)
  VALUES (d2, 'Recall Tablet', 'tablet', 10, 5) RETURNING id INTO item_b;

  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
  VALUES (d, item_a, 'RC-A', current_date + 90, 100, 60, 5) RETURNING id INTO batch_a;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
  VALUES (d, item_a, 'RC-ZERO', current_date + 90, 100, 60, 0) RETURNING id INTO batch_zero;
  INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty)
  VALUES (d2, item_b, 'RC-B', current_date + 90, 100, 60, 5) RETURNING id INTO batch_b;

  INSERT INTO public.patients (doctor_id, name, phone, age, gender) VALUES (d, 'Asha One', '9000007001', 30, 'female') RETURNING id INTO pat1;
  INSERT INTO public.patients (doctor_id, name, phone, age, gender) VALUES (d, 'Bela Two', '9000007002', 40, 'female') RETURNING id INTO pat2;

  -- batch_a: pat1 twice (two sales), pat2 once, anonymous once.
  FOREACH pid IN ARRAY ARRAY[pat1, pat1, pat2, NULL]::uuid[] LOOP
    INSERT INTO public.pharmacy_sales (doctor_id, patient_id, sale_type) VALUES (d, pid, 'otc') RETURNING id INTO sale;
    INSERT INTO public.pharmacy_sale_lines (sale_id, item_id, batch_id, qty, unit_price, gst_rate, line_total)
    VALUES (sale, item_a, batch_a, 1, 10, 5, 10);
  END LOOP;
  -- batch_zero: pat1 once.
  INSERT INTO public.pharmacy_sales (doctor_id, patient_id, sale_type) VALUES (d, pat1, 'otc') RETURNING id INTO sale;
  INSERT INTO public.pharmacy_sale_lines (sale_id, item_id, batch_id, qty, unit_price, gst_rate, line_total)
  VALUES (sale, item_a, batch_zero, 1, 10, 5, 10);

  -- ---- trace as the owner -------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);

  SELECT count(*) INTO n FROM public.get_batch_recall_trace(batch_a);
  IF n <> 4 THEN RAISE EXCEPTION 'trace should list 4 sale rows, got %', n; END IF;
  SELECT count(*) INTO n FROM public.get_batch_recall_trace(batch_a) WHERE patient_id IS NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'expected 1 anonymous row, got %', n; END IF;
  SELECT count(*) INTO n FROM public.get_batch_recall_trace(batch_a) WHERE patient_id IS NOT NULL AND NOT patient_record_missing;
  IF n <> 3 THEN RAISE EXCEPTION 'expected 3 named rows, got %', n; END IF;
  SELECT count(*) INTO n FROM public.get_batch_recall_trace(batch_a) WHERE patient_record_missing;
  IF n <> 0 THEN RAISE EXCEPTION 'no row should be flagged record-missing here, got %', n; END IF;

  -- Cross-tenant batch id: zero rows, not an error and not B's data.
  SELECT count(*) INTO n FROM public.get_batch_recall_trace(batch_b);
  IF n <> 0 THEN RAISE EXCEPTION 'cross-tenant batch leaked % rows', n; END IF;

  -- ---- strangers / staff without the permission ---------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d2, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.get_batch_recall_trace(batch_a);
  IF n <> 0 THEN RAISE EXCEPTION 'stranger saw clinic A trace (% rows)', n; END IF;
  BEGIN
    PERFORM public.enqueue_batch_recall_notifications(batch_a, 'x');
    RAISE EXCEPTION 'stranger enqueue should have been refused';
  EXCEPTION WHEN no_data_found THEN
    IF SQLERRM <> 'BATCH_NOT_FOUND' THEN RAISE EXCEPTION 'wrong refusal: %', SQLERRM; END IF;
  END;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_no, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM * FROM public.get_batch_recall_trace(batch_a);
    RAISE EXCEPTION 'staff without pharmacy.manage should be refused (trace)';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'FORBIDDEN' THEN RAISE EXCEPTION 'wrong refusal: %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.enqueue_batch_recall_notifications(batch_a, 'x');
    RAISE EXCEPTION 'staff without pharmacy.manage should be refused (enqueue)';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'FORBIDDEN' THEN RAISE EXCEPTION 'wrong refusal: %', SQLERRM; END IF;
  END;

  -- No JWT at all (anon / no identity) is refused.
  PERFORM set_config('request.jwt.claims', '', true);
  BEGIN
    PERFORM * FROM public.get_batch_recall_trace(batch_a);
    RAISE EXCEPTION 'no-identity trace should be refused';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.enqueue_batch_recall_notifications(batch_a, 'x');
    RAISE EXCEPTION 'no-identity enqueue should be refused';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- ---- staff with pharmacy.manage: the real recall ------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_ok, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.get_batch_recall_trace(batch_a);
  IF n <> 4 THEN RAISE EXCEPTION 'staff trace should list 4 rows, got %', n; END IF;

  n := public.enqueue_batch_recall_notifications(batch_a, 'internal note');
  IF n <> 2 THEN RAISE EXCEPTION 'expected 2 reachable patients (pat1 once, pat2), got %', n; END IF;

  SELECT stock_qty INTO stock FROM public.pharmacy_batches WHERE id = batch_a;
  IF stock <> 0 THEN RAISE EXCEPTION 'recall must zero the batch, stock is %', stock; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_stock_movements
   WHERE batch_id = batch_a AND movement_type = 'adjustment' AND reason = 'batch_recall' AND qty_delta = -5;
  IF n <> 1 THEN RAISE EXCEPTION 'expected one batch_recall movement of -5, got %', n; END IF;

  SELECT count(*) INTO n FROM public.whatsapp_outbox
   WHERE template_name = 'pharmacy_batch_recall' AND doctor_id = d AND appointment_id IS NULL
     AND dedupe_key LIKE 'pharmacy_batch_recall:' || batch_a::text || ':%';
  IF n <> 2 THEN RAISE EXCEPTION 'expected 2 outbox rows, got %', n; END IF;

  -- Re-run: no second outbox row, no second movement, no error on the now-empty batch.
  n := public.enqueue_batch_recall_notifications(batch_a, 'again');
  IF n <> 2 THEN RAISE EXCEPTION 're-run should report the same reachable count, got %', n; END IF;
  SELECT count(*) INTO n FROM public.whatsapp_outbox
   WHERE dedupe_key LIKE 'pharmacy_batch_recall:' || batch_a::text || ':%';
  IF n <> 2 THEN RAISE EXCEPTION 'dedupe failed: % outbox rows after re-run', n; END IF;
  SELECT count(*) INTO n FROM public.pharmacy_stock_movements WHERE batch_id = batch_a AND reason = 'batch_recall';
  IF n <> 1 THEN RAISE EXCEPTION 'empty batch must not log a second movement, got %', n; END IF;

  -- Zero-stock batch from the start: no error, still notifies.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  n := public.enqueue_batch_recall_notifications(batch_zero, NULL);
  IF n <> 1 THEN RAISE EXCEPTION 'zero-stock batch should notify 1 patient, got %', n; END IF;

  -- The note is stored for staff records only; the template text never carries it.
  SELECT count(*) INTO n FROM public.whatsapp_outbox
   WHERE dedupe_key = 'pharmacy_batch_recall:' || batch_a::text || ':' || pat1::text
     AND payload ->> 'patient_name' = 'Asha One' AND payload ->> 'clinic_name' = 'Recall Clinic';
  IF n <> 1 THEN RAISE EXCEPTION 'outbox payload missing patient/clinic name'; END IF;

  -- Unknown batch id.
  BEGIN
    PERFORM public.enqueue_batch_recall_notifications(gen_random_uuid(), 'x');
    RAISE EXCEPTION 'unknown batch should be refused';
  EXCEPTION WHEN no_data_found THEN
    IF SQLERRM <> 'BATCH_NOT_FOUND' THEN RAISE EXCEPTION 'wrong refusal: %', SQLERRM; END IF;
  END;
END $$;
ROLLBACK;
SELECT 'pass' AS result;

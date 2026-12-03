-- Pharmacy Module 1 (20261203090000_pharmacy_01_catalog.sql): catalog RLS for owner/staff/stranger,
-- GST rate history (close-and-reopen, slab validation, no-retroactive-rewrite), compute_prorata_mrp,
-- and the owner-only dispensing-mode setting. Rolled back; prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/01_catalog.sql
BEGIN;
DO $$
DECLARE
  d uuid := gen_random_uuid();            -- clinic owner
  pharmacist uuid := gen_random_uuid();   -- staff with pharmacy.view + pharmacy.manage
  dispenser uuid := gen_random_uuid();    -- staff with pharmacy.dispense only (no pharmacy.view)
  stranger uuid := gen_random_uuid();
  item1 uuid;
  rate1 uuid;
  v numeric;
  ok boolean;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (d, 'authenticated', 'authenticated', d::text || '@example.test', '{"full_name":"Dr Owner"}'::jsonb);
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb
  FROM unnest(ARRAY[pharmacist, dispenser, stranger]) AS u;

  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (pharmacist, d, 'Pharmacist', 'pharm-' || pharmacist,
          '+1591' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"pharmacy.view": true, "pharmacy.manage": true}'::jsonb, d, 'active');
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (dispenser, d, 'Dispenser', 'disp-' || dispenser,
          '+1592' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"pharmacy.dispense": true}'::jsonb, d, 'active');

  -- ---- 1. Owner creates an item ----
  SET LOCAL role = 'authenticated';
  PERFORM set_config('request.jwt.claim.sub', d::text, true);
  item1 := public.upsert_pharmacy_item(NULL, 'Paracetamol', 'Paracetamol', 'Crocin', '500mg', 'tablet',
    '3004', 'GSK', 'none', 'tablet', 10, 50, 100, 'A1');
  IF item1 IS NULL THEN RAISE EXCEPTION 'owner should be able to create an item'; END IF;

  -- ---- 2. Duplicate item (same name/strength/form/manufacturer) is refused, not silently merged ----
  BEGIN
    PERFORM public.upsert_pharmacy_item(NULL, 'paracetamol', NULL, NULL, '500mg', 'tablet',
      NULL, 'GSK', 'none', 'tablet', 10, 0, 0, NULL);
    RAISE EXCEPTION 'duplicate item (case-insensitive) should have been refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'DUPLICATE_ITEM' THEN RAISE EXCEPTION 'expected DUPLICATE_ITEM, got %', SQLERRM; END IF;
  END;

  -- ---- 3. pack_size <= 0 is refused ----
  BEGIN
    PERFORM public.upsert_pharmacy_item(NULL, 'BadItem', NULL, NULL, NULL, 'tablet',
      NULL, NULL, 'none', 'tablet', 0, 0, 0, NULL);
    RAISE EXCEPTION 'pack_size 0 should have been refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'PACK_SIZE_INVALID' THEN RAISE EXCEPTION 'expected PACK_SIZE_INVALID, got %', SQLERRM; END IF;
  END;

  -- ---- 4. A stranger cannot read or write the item ----
  PERFORM set_config('request.jwt.claim.sub', stranger::text, true);
  PERFORM 1 FROM public.pharmacy_items WHERE id = item1;
  IF FOUND THEN RAISE EXCEPTION 'stranger should not see the item via RLS'; END IF;
  BEGIN
    PERFORM public.upsert_pharmacy_item(item1, 'Hacked', NULL, NULL, NULL, 'tablet',
      NULL, NULL, 'none', 'tablet', 10, 0, 0, NULL);
    RAISE EXCEPTION 'stranger should not be able to update the item';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'ITEM_NOT_FOUND' THEN RAISE EXCEPTION 'expected ITEM_NOT_FOUND, got %', SQLERRM; END IF;
  END;

  -- ---- 5. GST rate: set, then re-set with an earlier/equal effective_from is refused ----
  PERFORM set_config('request.jwt.claim.sub', d::text, true);
  rate1 := public.set_pharmacy_gst_rate(item1, 12, '2025-01-01');
  IF rate1 IS NULL THEN RAISE EXCEPTION 'owner should be able to set a gst rate'; END IF;
  BEGIN
    PERFORM public.set_pharmacy_gst_rate(item1, 5, '2025-01-01');
    RAISE EXCEPTION 'same effective_from as the open rate should have been refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'EFFECTIVE_FROM_NOT_AFTER_CURRENT' THEN
      RAISE EXCEPTION 'expected EFFECTIVE_FROM_NOT_AFTER_CURRENT, got %', SQLERRM;
    END IF;
  END;

  -- ---- 6. An invalid slab is refused ----
  BEGIN
    PERFORM public.set_pharmacy_gst_rate(item1, 9, '2025-09-22');
    RAISE EXCEPTION 'rate 9 should have been refused (not a valid slab)';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'RATE_INVALID' THEN RAISE EXCEPTION 'expected RATE_INVALID, got %', SQLERRM; END IF;
  END;

  -- ---- 7. Setting a new rate closes the previous one (GST 2.0 transition, 22 Sep 2025) ----
  PERFORM public.set_pharmacy_gst_rate(item1, 5, '2025-09-22');
  v := public.get_pharmacy_item_gst_rate(item1, '2025-06-01'); -- before the cutover
  IF v <> 12 THEN RAISE EXCEPTION 'expected 12 before cutover, got %', v; END IF;
  v := public.get_pharmacy_item_gst_rate(item1, '2025-10-01'); -- after the cutover
  IF v <> 5 THEN RAISE EXCEPTION 'expected 5 after cutover, got %', v; END IF;

  -- ---- 8. An item with no rate row yet returns NULL, does not raise ----
  DECLARE
    item2 uuid;
  BEGIN
    item2 := public.upsert_pharmacy_item(NULL, 'NoRateYet', NULL, NULL, NULL, 'tablet',
      NULL, NULL, 'none', 'tablet', 10, 0, 0, NULL);
    v := public.get_pharmacy_item_gst_rate(item2);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'expected NULL for an item with no rate row, got %', v; END IF;
  END;

  -- ---- 9. A dispense-only staffer (no pharmacy.view) can still read the GST rate ----
  PERFORM set_config('request.jwt.claim.sub', dispenser::text, true);
  v := public.get_pharmacy_item_gst_rate(item1, '2025-10-01');
  IF v <> 5 THEN RAISE EXCEPTION 'dispense-only staff should still be able to read gst rate, got %', v; END IF;
  -- ...but cannot browse the catalog table directly (pharmacy.view required for SELECT policy)
  PERFORM 1 FROM public.pharmacy_items WHERE id = item1;
  IF FOUND THEN RAISE EXCEPTION 'dispense-only staff should not see the catalog table directly'; END IF;

  -- ---- 10. compute_prorata_mrp: normal case, qty > pack_size, and invalid inputs ----
  v := public.compute_prorata_mrp(100, 10, 3);     -- 100/10*3 = 30
  IF v <> 30 THEN RAISE EXCEPTION 'expected 30, got %', v; END IF;
  v := public.compute_prorata_mrp(100, 10, 15);    -- qty > pack_size is allowed (multi-pack sale)
  IF v <> 150 THEN RAISE EXCEPTION 'expected 150, got %', v; END IF;
  v := public.compute_prorata_mrp(100, 0, 3);      -- pack_size 0 returns NULL, does not raise
  IF v IS NOT NULL THEN RAISE EXCEPTION 'expected NULL for pack_size 0, got %', v; END IF;

  -- ---- 11. Dispensing mode: owner can set it, staff with pharmacy.manage cannot ----
  PERFORM set_config('request.jwt.claim.sub', d::text, true);
  PERFORM public.set_pharmacy_dispensing_mode('licensed_pharmacy');
  SELECT dispensing_mode = 'licensed_pharmacy' INTO ok FROM public.pharmacy_settings WHERE doctor_id = d;
  IF NOT ok THEN RAISE EXCEPTION 'owner should be able to set dispensing mode'; END IF;

  PERFORM set_config('request.jwt.claim.sub', pharmacist::text, true);
  BEGIN
    PERFORM public.set_pharmacy_dispensing_mode('doctor_dispensary');
    RAISE EXCEPTION 'staff with pharmacy.manage should NOT be able to set dispensing mode';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'PERMISSION_DENIED' THEN RAISE EXCEPTION 'expected PERMISSION_DENIED, got %', SQLERRM; END IF;
  END;

  RAISE NOTICE 'all pharmacy module 1 checks passed';
END;
$$;
SELECT 'pass' AS result;
ROLLBACK;

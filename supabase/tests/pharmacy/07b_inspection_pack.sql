-- Pharmacy Module 7b (20261203160000_pharmacy_07b_inspection_pack.sql): log_pharmacy_compliance_export.
-- A stranger and a staff member without pharmacy.view are refused; the owner and staff with
-- pharmacy.view succeed and the row records the right clinic; bad format/range are rejected; the
-- export log is readable only by its own clinic. Rolled back; prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/pharmacy/07b_inspection_pack.sql
BEGIN;
DO $$
DECLARE
  d uuid := gen_random_uuid();            -- clinic owner
  d2 uuid := gen_random_uuid();           -- another clinic
  viewer uuid := gen_random_uuid();       -- staff with pharmacy.view
  noperm uuid := gen_random_uuid();       -- staff without pharmacy.view
  stranger uuid := gen_random_uuid();
  v_id uuid;
  n int;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Owner"}'::jsonb
  FROM unnest(ARRAY[d, d2]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb
  FROM unnest(ARRAY[viewer, noperm, stranger]) AS u;

  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (viewer, d, 'Viewer', 'view-' || viewer,
          '+1771' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"pharmacy.view": true}'::jsonb, d, 'active');
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (noperm, d, 'No permission', 'noperm-' || noperm,
          '+1772' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{}'::jsonb, d, 'active');

  SET LOCAL role = 'authenticated';

  -- 1. Stranger (no profile, no staff row) is refused.
  PERFORM set_config('request.jwt.claim.sub', stranger::text, true);
  BEGIN
    PERFORM public.log_pharmacy_compliance_export(current_date - 7, current_date, 'pdf');
    RAISE EXCEPTION 'stranger should have been refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'NOT_FOUND' THEN RAISE EXCEPTION 'expected NOT_FOUND, got %', SQLERRM; END IF;
  END;

  -- 2. Staff without pharmacy.view is refused.
  PERFORM set_config('request.jwt.claim.sub', noperm::text, true);
  BEGIN
    PERFORM public.log_pharmacy_compliance_export(current_date - 7, current_date, 'pdf');
    RAISE EXCEPTION 'staff without pharmacy.view should have been refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'FORBIDDEN' THEN RAISE EXCEPTION 'expected FORBIDDEN, got %', SQLERRM; END IF;
  END;

  -- 3. Owner succeeds; the row names the right clinic.
  PERFORM set_config('request.jwt.claim.sub', d::text, true);
  v_id := public.log_pharmacy_compliance_export(current_date - 7, current_date, 'csv');
  IF v_id IS NULL THEN RAISE EXCEPTION 'owner should get an id back'; END IF;
  PERFORM 1 FROM public.pharmacy_compliance_export_log
   WHERE id = v_id AND doctor_id = d AND exported_by = d AND format = 'csv';
  IF NOT FOUND THEN RAISE EXCEPTION 'owner export row missing or wrong'; END IF;

  -- 4. Bad format and bad range are rejected.
  BEGIN
    PERFORM public.log_pharmacy_compliance_export(current_date - 7, current_date, 'xlsx');
    RAISE EXCEPTION 'bad format should have been refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'FORMAT_INVALID' THEN RAISE EXCEPTION 'expected FORMAT_INVALID, got %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.log_pharmacy_compliance_export(current_date, current_date - 7, 'pdf');
    RAISE EXCEPTION 'to < from should have been refused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'RANGE_INVALID' THEN RAISE EXCEPTION 'expected RANGE_INVALID, got %', SQLERRM; END IF;
  END;

  -- 5. Staff WITH pharmacy.view succeeds and records their own clinic + their own id.
  PERFORM set_config('request.jwt.claim.sub', viewer::text, true);
  v_id := public.log_pharmacy_compliance_export(current_date - 30, current_date, 'pdf');
  PERFORM 1 FROM public.pharmacy_compliance_export_log
   WHERE id = v_id AND doctor_id = d AND exported_by = viewer;
  IF NOT FOUND THEN RAISE EXCEPTION 'staff export did not record the right clinic / exported_by'; END IF;

  -- 6. Log is readable by its own clinic (owner + viewer) but not by other clinics, the
  --    permissionless staff member, or strangers; clients cannot write it directly.
  SELECT count(*) INTO n FROM public.pharmacy_compliance_export_log WHERE doctor_id = d;
  IF n <> 2 THEN RAISE EXCEPTION 'viewer should see the clinic''s 2 export rows, saw %', n; END IF;

  PERFORM set_config('request.jwt.claim.sub', noperm::text, true);
  SELECT count(*) INTO n FROM public.pharmacy_compliance_export_log;
  IF n <> 0 THEN RAISE EXCEPTION 'staff without pharmacy.view saw % export rows', n; END IF;

  PERFORM set_config('request.jwt.claim.sub', d2::text, true);
  SELECT count(*) INTO n FROM public.pharmacy_compliance_export_log;
  IF n <> 0 THEN RAISE EXCEPTION 'another clinic saw % export rows', n; END IF;

  PERFORM set_config('request.jwt.claim.sub', stranger::text, true);
  SELECT count(*) INTO n FROM public.pharmacy_compliance_export_log;
  IF n <> 0 THEN RAISE EXCEPTION 'stranger saw % export rows', n; END IF;

  PERFORM set_config('request.jwt.claim.sub', d::text, true);
  BEGIN
    INSERT INTO public.pharmacy_compliance_export_log (doctor_id, exported_by, from_date, to_date, format)
    VALUES (d, d, current_date, current_date, 'pdf');
    RAISE EXCEPTION 'direct client insert should have been refused';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  RAISE NOTICE 'all pharmacy module 7b checks passed';
END;
$$;
SELECT 'pass' AS result;
ROLLBACK;

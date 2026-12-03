-- MR signup + approval. Rolled back; prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/mr-program/01_mr_signup.sql
BEGIN;
DO $$
DECLARE
  mr_id uuid := gen_random_uuid();
  bogus_id uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  other_doctor_id uuid := gen_random_uuid();
  other_mr_id uuid := gen_random_uuid();
  row_count int;
  mr_row public.mr_profiles%ROWTYPE;
  caught boolean;
BEGIN
  -- 1. A signup with account_type 'mr' gets a pending mr_profiles row, never
  -- a profiles row or the 'doctor' role.
  INSERT INTO auth.users (id, aud, role, email, phone, raw_user_meta_data)
  VALUES (mr_id, 'authenticated', 'authenticated', mr_id::text || '@example.test', '+919800000001',
    jsonb_build_object('account_type', 'mr', 'full_name', 'Raj Kumar', 'city', 'Jaipur', 'company', 'Acme Pharma'));

  SELECT count(*) INTO row_count FROM public.profiles WHERE id = mr_id;
  IF row_count <> 0 THEN RAISE EXCEPTION 'MR signup created a profiles row'; END IF;
  SELECT count(*) INTO row_count FROM public.user_roles WHERE user_id = mr_id AND role = 'doctor';
  IF row_count <> 0 THEN RAISE EXCEPTION 'MR signup was granted the doctor role'; END IF;

  SELECT * INTO mr_row FROM public.mr_profiles WHERE id = mr_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'MR signup did not create an mr_profiles row'; END IF;
  IF mr_row.status <> 'pending' OR mr_row.full_name <> 'Raj Kumar' OR mr_row.city <> 'Jaipur'
     OR mr_row.company <> 'Acme Pharma' OR mr_row.phone <> '+919800000001' THEN
    RAISE EXCEPTION 'mr_profiles row has wrong data: %', row_to_json(mr_row);
  END IF;

  -- 2. An unrecognized/forged account_type is ignored, not honored as an
  -- exemption: it falls through to the ordinary doctor bootstrap, same as
  -- today's behavior for an unset account_type.
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (bogus_id, 'authenticated', 'authenticated', bogus_id::text || '@example.test',
    jsonb_build_object('account_type', 'bogus', 'full_name', 'Someone'));

  SELECT count(*) INTO row_count FROM public.profiles WHERE id = bogus_id;
  IF row_count <> 1 THEN RAISE EXCEPTION 'a forged account_type did not get the ordinary doctor bootstrap'; END IF;
  SELECT count(*) INTO row_count FROM public.user_roles WHERE user_id = bogus_id AND role = 'doctor';
  IF row_count <> 1 THEN RAISE EXCEPTION 'a forged account_type did not get the doctor role'; END IF;
  SELECT count(*) INTO row_count FROM public.mr_profiles WHERE id = bogus_id;
  IF row_count <> 0 THEN RAISE EXCEPTION 'a forged account_type was treated as an MR'; END IF;

  -- 3. A second MR, for RLS isolation checks below.
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (other_mr_id, 'authenticated', 'authenticated', other_mr_id::text || '@example.test',
    jsonb_build_object('account_type', 'mr', 'full_name', 'Other MR'));

  -- 4. A pending MR can read only their own mr_profiles row.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', mr_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO row_count FROM public.mr_profiles;
  RESET ROLE;
  IF row_count <> 1 THEN RAISE EXCEPTION 'a pending MR can see % mr_profiles rows, expected exactly their own', row_count; END IF;

  -- 5. Anonymous visitors cannot read mr_profiles at all.
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  SELECT count(*) INTO row_count FROM public.mr_profiles;
  RESET ROLE;
  IF row_count <> 0 THEN RAISE EXCEPTION 'anon can read mr_profiles'; END IF;

  -- 6. A caller without mr.manage (an ordinary doctor) is refused by review_mr_signup.
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (other_doctor_id, 'authenticated', 'authenticated', other_doctor_id::text || '@example.test', '{}'::jsonb);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', other_doctor_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  caught := false;
  BEGIN
    PERFORM public.review_mr_signup(mr_id, 'approve');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'not authorized' THEN caught := true; ELSE RESET ROLE; RAISE; END IF;
  END;
  RESET ROLE;
  IF NOT caught THEN RAISE EXCEPTION 'review_mr_signup did not reject a caller without mr.manage'; END IF;
  SELECT status INTO mr_row.status FROM public.mr_profiles WHERE id = mr_id;
  IF mr_row.status <> 'pending' THEN RAISE EXCEPTION 'an unauthorized caller changed the MR status'; END IF;

  -- 7. An owner (user_roles 'admin') can approve; status, reviewer and the
  -- audit log all update together.
  INSERT INTO public.user_roles (user_id, role) VALUES (owner_id, 'admin');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.review_mr_signup(mr_id, 'approve');
  RESET ROLE;

  SELECT * INTO mr_row FROM public.mr_profiles WHERE id = mr_id;
  IF mr_row.status <> 'approved' OR mr_row.reviewed_by <> owner_id OR mr_row.reviewed_at IS NULL THEN
    RAISE EXCEPTION 'approval did not update mr_profiles correctly: %', row_to_json(mr_row);
  END IF;
  SELECT count(*) INTO row_count FROM public.admin_audit_log
   WHERE action = 'approve_mr' AND target_table = 'mr_profiles' AND target_id = mr_id AND admin_user_id = owner_id;
  IF row_count <> 1 THEN RAISE EXCEPTION 'approval was not written to admin_audit_log'; END IF;

  -- 8. An already-reviewed MR cannot be reviewed again.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  caught := false;
  BEGIN
    PERFORM public.review_mr_signup(mr_id, 'reject');
  EXCEPTION WHEN OTHERS THEN caught := true;
  END;
  RESET ROLE;
  IF NOT caught THEN RAISE EXCEPTION 'review_mr_signup allowed re-reviewing an already-approved MR'; END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

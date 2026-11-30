-- Doctor verification (20261130120000). Rolled back; prints one 'pass' row. Run after the migration is applied:
--   npx supabase db query --linked -f supabase/tests/multi-doctor/29_doctor_verification.sql
BEGIN;
DO $$
DECLARE
  doc uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  failed boolean;
  st text;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data) VALUES
    (doc, 'authenticated', 'authenticated', doc::text || '@example.test', '{"full_name":"Dr Verify"}'::jsonb),
    (other, 'authenticated', 'authenticated', other::text || '@example.test', '{"full_name":"Dr Other"}'::jsonb);
  UPDATE public.profiles SET registration_number = 'REG-1', onboarding_completed = true WHERE id = doc;

  -- A doctor cannot set the status directly.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', doc, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  failed := false;
  BEGIN UPDATE public.profiles SET verification_status = 'verified' WHERE id = doc;
  EXCEPTION WHEN OTHERS THEN failed := true; END;
  EXECUTE 'RESET ROLE';
  IF NOT failed THEN RAISE EXCEPTION 'doctor set own status'; END IF;

  -- Submit needs a council, then moves unverified -> pending; a second submit is refused.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', doc, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  failed := false;
  BEGIN PERFORM public.submit_verification_request('', NULL); EXCEPTION WHEN OTHERS THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'empty council accepted'; END IF;
  failed := false;
  BEGIN PERFORM public.submit_verification_request('NMC', other::text || '/x.pdf'); EXCEPTION WHEN OTHERS THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'foreign certificate path accepted'; END IF;
  PERFORM public.submit_verification_request('NMC', doc::text || '/cert.pdf');
  failed := false;
  BEGIN PERFORM public.submit_verification_request('NMC', NULL); EXCEPTION WHEN OTHERS THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'double submit accepted'; END IF;
  EXECUTE 'RESET ROLE';
  IF (SELECT verification_status FROM public.profiles WHERE id = doc) <> 'pending' THEN RAISE EXCEPTION 'not pending'; END IF;

  -- A stranger (no team permission) cannot review or list.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  failed := false;
  BEGIN PERFORM public.review_doctor_verification(doc, 'verified', NULL); EXCEPTION WHEN OTHERS THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'stranger reviewed'; END IF;
  failed := false;
  BEGIN PERFORM * FROM public.list_verification_requests(NULL); EXCEPTION WHEN OTHERS THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'stranger listed requests'; END IF;
  EXECUTE 'RESET ROLE';

  -- Review as the platform owner.
  INSERT INTO public.user_roles (user_id, role) VALUES (other, 'admin');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  failed := false;
  BEGIN PERFORM public.review_doctor_verification(doc, 'rejected', ''); EXCEPTION WHEN OTHERS THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'reject without a note accepted'; END IF;
  PERFORM public.review_doctor_verification(doc, 'verified', NULL);
  EXECUTE 'RESET ROLE';
  IF (SELECT verification_status FROM public.profiles WHERE id = doc) <> 'verified' THEN RAISE EXCEPTION 'not verified'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.notifications WHERE doctor_id = doc AND source_type = 'verification') THEN
    RAISE EXCEPTION 'no notification';
  END IF;

  -- Public read shows verified only.
  SELECT public.get_public_verification(doc) INTO st;
  IF st <> 'verified' THEN RAISE EXCEPTION 'public status %', st; END IF;

  -- Changing the registration number removes the badge.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', doc, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  UPDATE public.profiles SET registration_number = 'REG-2' WHERE id = doc;
  EXECUTE 'RESET ROLE';
  IF (SELECT verification_status FROM public.profiles WHERE id = doc) <> 'unverified' THEN RAISE EXCEPTION 'badge kept after change'; END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

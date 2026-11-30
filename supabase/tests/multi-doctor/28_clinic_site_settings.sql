-- Clinic site settings (20261130100000). Rolled back; prints one 'pass' row. Run it only after the migration
-- is applied, or inside BEGIN; <migration> <this body> ROLLBACK; in a scratch file:
--   npx supabase db query --linked -f supabase/tests/multi-doctor/28_clinic_site_settings.sql
BEGIN;
DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  nobody_id uuid := gen_random_uuid();
  base text := 'https://abc.supabase.co/storage/v1/object/public/doctor-uploads/';
  n int; failed boolean;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data) VALUES
    (owner_id, 'authenticated', 'authenticated', owner_id::text || '@example.test', '{"full_name":"Dr Site"}'::jsonb),
    (other_id, 'authenticated', 'authenticated', other_id::text || '@example.test', '{"full_name":"Dr Other"}'::jsonb);
  INSERT INTO public.website_settings (doctor_id) VALUES (owner_id) ON CONFLICT DO NOTHING;
  INSERT INTO public.website_settings (doctor_id) VALUES (other_id) ON CONFLICT DO NOTHING;

  -- Defaults: a row shows the doctors section, the rest is NULL.
  IF NOT (SELECT show_doctors AND logo_url IS NULL AND clinic_about IS NULL AND doctors_title IS NULL AND doctors_subtitle IS NULL
            FROM public.website_settings WHERE doctor_id = owner_id) THEN
    RAISE EXCEPTION 'defaults wrong';
  END IF;

  -- The owner sets everything, as an authenticated user.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  UPDATE public.website_settings SET logo_url = base || owner_id || '/logo.png?v=1', clinic_about = repeat('a', 1500),
         show_doctors = false, doctors_title = repeat('t', 80), doctors_subtitle = repeat('s', 200) WHERE doctor_id = owner_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  EXECUTE 'RESET ROLE';
  IF n <> 1 THEN RAISE EXCEPTION 'owner update touched % rows', n; END IF;
  IF (SELECT show_doctors FROM public.website_settings WHERE doctor_id = owner_id) THEN RAISE EXCEPTION 'show_doctors not saved'; END IF;

  -- Another clinic's owner cannot write this clinic's settings (RLS: zero rows).
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other_id, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  UPDATE public.website_settings SET clinic_about = 'hijack' WHERE doctor_id = owner_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  EXECUTE 'RESET ROLE';
  IF n <> 0 THEN RAISE EXCEPTION 'stranger updated % rows', n; END IF;

  -- A signed-in user who is neither the owner nor staff cannot either.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', nobody_id, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  UPDATE public.website_settings SET show_doctors = true WHERE doctor_id = owner_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  EXECUTE 'RESET ROLE';
  IF n <> 0 THEN RAISE EXCEPTION 'unknown user updated % rows', n; END IF;
  IF (SELECT clinic_about FROM public.website_settings WHERE doctor_id = owner_id) = 'hijack' THEN RAISE EXCEPTION 'hijacked'; END IF;

  -- Anon can read the public columns.
  PERFORM set_config('request.jwt.claims', '', true);
  EXECUTE 'SET LOCAL ROLE anon';
  SELECT count(*) INTO n FROM public.website_settings WHERE doctor_id = owner_id AND char_length(clinic_about) = 1500 AND show_doctors = false;
  EXECUTE 'RESET ROLE';
  IF n <> 1 THEN RAISE EXCEPTION 'anon cannot read new columns'; END IF;

  -- Constraints apply to everyone.
  failed := false; BEGIN UPDATE public.website_settings SET clinic_about = repeat('a', 1501) WHERE doctor_id = owner_id; EXCEPTION WHEN check_violation THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'clinic_about 1501 accepted'; END IF;
  failed := false; BEGIN UPDATE public.website_settings SET doctors_title = repeat('t', 81) WHERE doctor_id = owner_id; EXCEPTION WHEN check_violation THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'doctors_title 81 accepted'; END IF;
  failed := false; BEGIN UPDATE public.website_settings SET doctors_subtitle = repeat('s', 201) WHERE doctor_id = owner_id; EXCEPTION WHEN check_violation THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'doctors_subtitle 201 accepted'; END IF;
  failed := false; BEGIN UPDATE public.website_settings SET logo_url = 'http://x.test/storage/v1/object/public/doctor-uploads/a/logo.png' WHERE doctor_id = owner_id; EXCEPTION WHEN check_violation THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'http logo accepted'; END IF;
  failed := false; BEGIN UPDATE public.website_settings SET logo_url = 'javascript:alert(1)' WHERE doctor_id = owner_id; EXCEPTION WHEN check_violation THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'javascript logo accepted'; END IF;
  failed := false; BEGIN UPDATE public.website_settings SET logo_url = 'https://evil.test/track.png' WHERE doctor_id = owner_id; EXCEPTION WHEN check_violation THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'off-bucket logo accepted'; END IF;
  failed := false; BEGIN UPDATE public.website_settings SET logo_url = base || repeat('a', 500) WHERE doctor_id = owner_id; EXCEPTION WHEN check_violation THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'over-long logo accepted'; END IF;

  -- NULL clears them.
  UPDATE public.website_settings SET logo_url = NULL, clinic_about = NULL, doctors_title = NULL, doctors_subtitle = NULL WHERE doctor_id = owner_id;
  RAISE NOTICE 'ok';
END $$;
SELECT 'pass' AS result;
ROLLBACK;

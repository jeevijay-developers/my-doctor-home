-- Manual doctor registration verification. A superadmin looks at the registration number, the
-- council and an optional uploaded certificate and records the outcome. There is no official API
-- to check a registration automatically, so nothing here claims government verification.
--
-- profiles carries only what may be shown (status, date, council). Notes, the certificate path and
-- reviewer live in doctor_verifications, because signed-in users can read other doctors' profile rows.

-- ---------- 1. columns ----------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS medical_council text;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_verification_status_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_verification_status_check
  CHECK (verification_status IN ('unverified', 'pending', 'verified', 'rejected'));
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_medical_council_len;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_medical_council_len
  CHECK (medical_council IS NULL OR char_length(medical_council) <= 120) NOT VALID;

CREATE TABLE IF NOT EXISTS public.doctor_verifications (
  doctor_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  certificate_path text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid,
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.doctor_verifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Doctor reads own verification" ON public.doctor_verifications;
CREATE POLICY "Doctor reads own verification" ON public.doctor_verifications
  FOR SELECT TO authenticated USING (doctor_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "Superadmin reads verifications" ON public.doctor_verifications;
CREATE POLICY "Superadmin reads verifications" ON public.doctor_verifications
  FOR SELECT TO authenticated
  USING (COALESCE(public.sa_has_permission((SELECT auth.uid()), 'doctors.view'), false));
REVOKE INSERT, UPDATE, DELETE ON public.doctor_verifications FROM anon, authenticated;

-- ---------- 2. status columns are RPC-only; changing the registration resets a pending/verified status ----------
CREATE OR REPLACE FUNCTION public.guard_doctor_verification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR current_setting('app.verification_write_ok', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
     OR NEW.verified_at IS DISTINCT FROM OLD.verified_at THEN
    RAISE EXCEPTION 'Verification can only be changed through the verification request' USING ERRCODE = '42501';
  END IF;
  IF OLD.verification_status IN ('pending', 'verified')
     AND (NEW.registration_number IS DISTINCT FROM OLD.registration_number
          OR NEW.medical_council IS DISTINCT FROM OLD.medical_council) THEN
    NEW.verification_status := 'unverified';
    NEW.verified_at := NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_doctor_verification() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_a1_guard_doctor_verification ON public.profiles;
CREATE TRIGGER trg_a1_guard_doctor_verification
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_doctor_verification();

-- ---------- 3. notification type ----------
DO $$
DECLARE def text; vals text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
   WHERE conrelid = 'public.notifications'::regclass AND conname = 'notifications_source_type_check';
  IF def IS NOT NULL AND def NOT LIKE '%verification%' THEN
    IF def LIKE '%{%' THEN
      vals := string_to_array(substring(def FROM '\{([^}]*)\}'), ',');
    ELSE
      SELECT array_agg(DISTINCT m[1]) INTO vals FROM regexp_matches(def, '''([a-z_]+)''', 'g') AS m;
    END IF;
    IF vals IS NULL OR cardinality(vals) = 0 THEN
      RAISE EXCEPTION 'could not read the existing notification types';
    END IF;
    SELECT array_agg(DISTINCT x) INTO vals
      FROM (SELECT unnest(vals) AS x UNION SELECT 'verification' UNION SELECT source_type FROM public.notifications) u;
    ALTER TABLE public.notifications DROP CONSTRAINT notifications_source_type_check;
    EXECUTE format('ALTER TABLE public.notifications ADD CONSTRAINT notifications_source_type_check CHECK (source_type = ANY (%L::text[]))', vals);
  END IF;
END $$;

-- ---------- 4. private certificate bucket (own folder <uid>/..., reviewers read) ----------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('doctor-verification', 'doctor-verification', false, 10485760,
        ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 10485760,
  allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

DROP POLICY IF EXISTS "Doctor uploads own verification file" ON storage.objects;
CREATE POLICY "Doctor uploads own verification file" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'doctor-verification' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);
DROP POLICY IF EXISTS "Doctor reads own verification file" ON storage.objects;
CREATE POLICY "Doctor reads own verification file" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'doctor-verification' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);
DROP POLICY IF EXISTS "Doctor deletes own verification file" ON storage.objects;
CREATE POLICY "Doctor deletes own verification file" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'doctor-verification' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);
DROP POLICY IF EXISTS "Reviewers read verification files" ON storage.objects;
CREATE POLICY "Reviewers read verification files" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'doctor-verification'
         AND COALESCE(public.sa_has_permission((SELECT auth.uid()), 'doctors.view'), false));

-- ---------- 5. doctor: submit ----------
CREATE OR REPLACE FUNCTION public.submit_verification_request(_council text, _certificate_path text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  p public.profiles%ROWTYPE;
  v_council text := btrim(COALESCE(_council, ''));
  v_path text := NULLIF(btrim(COALESCE(_certificate_path, '')), '');
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHORIZED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO p FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_AUTHORIZED' USING ERRCODE = '42501'; END IF;
  IF p.verification_status NOT IN ('unverified', 'rejected') THEN
    RAISE EXCEPTION 'INVALID_STATE';
  END IF;
  IF btrim(COALESCE(p.registration_number, '')) = '' THEN RAISE EXCEPTION 'REGISTRATION_REQUIRED'; END IF;
  IF char_length(v_council) < 2 OR char_length(v_council) > 120 THEN RAISE EXCEPTION 'COUNCIL_INVALID'; END IF;
  IF v_path IS NOT NULL AND (position(v_uid::text || '/' IN v_path) <> 1 OR char_length(v_path) > 300
                              OR v_path LIKE '%..%') THEN
    RAISE EXCEPTION 'CERTIFICATE_PATH_INVALID';
  END IF;

  PERFORM set_config('app.verification_write_ok', 'on', true);
  UPDATE public.profiles SET verification_status = 'pending', verified_at = NULL, medical_council = v_council
   WHERE id = v_uid;
  PERFORM set_config('app.verification_write_ok', 'off', true);
  INSERT INTO public.doctor_verifications (doctor_id, certificate_path, submitted_at, reviewed_at, reviewed_by, note, updated_at)
  VALUES (v_uid, v_path, now(), NULL, NULL, NULL, now())
  ON CONFLICT (doctor_id) DO UPDATE
    SET certificate_path = COALESCE(EXCLUDED.certificate_path, public.doctor_verifications.certificate_path),
        submitted_at = now(), reviewed_at = NULL, reviewed_by = NULL, note = NULL, updated_at = now();
  RETURN jsonb_build_object('status', 'pending');
END $$;
REVOKE ALL ON FUNCTION public.submit_verification_request(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_verification_request(text, text) TO authenticated;

-- ---------- 6. superadmin: list + review ----------
CREATE OR REPLACE FUNCTION public.list_verification_requests(_doctor_id uuid DEFAULT NULL)
RETURNS TABLE (doctor_id uuid, full_name text, clinic_name text, city text, registration_number text,
               medical_council text, verification_status text, certificate_path text,
               submitted_at timestamptz, reviewed_at timestamptz, note text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT COALESCE(public.sa_has_permission(auth.uid(), 'doctors.view'), false) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT p.id, p.full_name, p.clinic_name, p.city, p.registration_number, p.medical_council,
           p.verification_status, v.certificate_path, v.submitted_at, v.reviewed_at, v.note
      FROM public.profiles p
      LEFT JOIN public.doctor_verifications v ON v.doctor_id = p.id
     WHERE (_doctor_id IS NOT NULL AND p.id = _doctor_id)
        OR (_doctor_id IS NULL AND p.verification_status = 'pending')
     ORDER BY v.submitted_at NULLS LAST
     LIMIT 200;
END $$;
REVOKE ALL ON FUNCTION public.list_verification_requests(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_verification_requests(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.review_doctor_verification(_doctor_id uuid, _decision text, _note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_old text;
  v_note text := NULLIF(btrim(COALESCE(_note, '')), '');
BEGIN
  IF NOT COALESCE(public.sa_has_permission(v_uid, 'doctors.edit'), false) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED' USING ERRCODE = '42501';
  END IF;
  IF _decision NOT IN ('verified', 'rejected') THEN RAISE EXCEPTION 'DECISION_INVALID'; END IF;
  IF _doctor_id = v_uid THEN RAISE EXCEPTION 'SELF_REVIEW'; END IF;
  IF _decision = 'rejected' AND v_note IS NULL THEN RAISE EXCEPTION 'NOTE_REQUIRED'; END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN RAISE EXCEPTION 'NOTE_TOO_LONG'; END IF;

  SELECT verification_status INTO v_old FROM public.profiles WHERE id = _doctor_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT ((v_old = 'pending' AND _decision IN ('verified', 'rejected'))
          OR (v_old = 'verified' AND _decision = 'rejected')) THEN
    RAISE EXCEPTION 'INVALID_STATE';
  END IF;

  PERFORM set_config('app.verification_write_ok', 'on', true);
  UPDATE public.profiles SET verification_status = _decision,
         verified_at = CASE WHEN _decision = 'verified' THEN now() ELSE NULL END
   WHERE id = _doctor_id;
  PERFORM set_config('app.verification_write_ok', 'off', true);
  INSERT INTO public.doctor_verifications (doctor_id, reviewed_at, reviewed_by, note, updated_at)
  VALUES (_doctor_id, now(), v_uid, v_note, now())
  ON CONFLICT (doctor_id) DO UPDATE
    SET reviewed_at = now(), reviewed_by = v_uid, note = v_note, updated_at = now();

  INSERT INTO public.notifications (doctor_id, recipient_user_id, source_type, title, message)
  VALUES (_doctor_id, _doctor_id, 'verification',
          CASE WHEN _decision = 'verified' THEN 'Your registration was verified' ELSE 'Your registration could not be verified' END,
          CASE WHEN _decision = 'verified'
               THEN 'Our team checked your registration details. A "Registration verified" badge now shows on your website.'
               ELSE 'Reason: ' || v_note || '. You can correct your details and submit again from Settings.' END);
  RETURN jsonb_build_object('status', _decision);
END $$;
REVOKE ALL ON FUNCTION public.review_doctor_verification(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_doctor_verification(uuid, text, text) TO authenticated;

-- ---------- 7. public read: status only, and only 'verified' is ever shown ----------
CREATE OR REPLACE FUNCTION public.get_public_verification(_doctor_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT CASE WHEN p.verification_status = 'verified' THEN 'verified' ELSE 'unverified' END
    FROM public.profiles p WHERE p.id = _doctor_id AND p.onboarding_completed = true
$$;
REVOKE ALL ON FUNCTION public.get_public_verification(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_verification(uuid) TO anon, authenticated;

-- MR invites, follow-up to 20261206125000_mr_invites.
--
--  1. has_active_mr_invite(phone): a yes/no used by the login screen so a doctor an MR has invited, who has no
--     account yet, is told to sign up instead of "No account found". Service role only (called by the
--     check-phone-invite edge function, which rate-limits it); it returns a bare boolean, never who invited.
--  2. The MR no longer picks the doctor's plan. mr_invites.suggested_plan becomes optional and unused (the column
--     and its CHECK stay so existing rows remain valid), and the RPCs stop taking / returning it.
-- Does not touch payments, commissions, referrals_and_discounts or the Step 1 migration.

-- =====================================================================================================
-- 1. Invite hint
-- =====================================================================================================
-- _phone may be '+919876543210', '919876543210' or the 10 digits; only Indian mobiles can match an invite.
CREATE OR REPLACE FUNCTION public.has_active_mr_invite(_phone text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_digits text := regexp_replace(COALESCE(_phone, ''), '\D', '', 'g');
BEGIN
  IF length(v_digits) = 10 THEN v_digits := '91' || v_digits; END IF;
  IF v_digits !~ '^91[6-9][0-9]{9}$' THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.mr_invites i
    WHERE i.phone = v_digits
      AND i.status = 'invited'
      AND i.invited_at > now() - make_interval(days => public.mr_invite_expiry_days())
  );
END;
$$;
REVOKE ALL ON FUNCTION public.has_active_mr_invite(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_active_mr_invite(text) TO service_role;

-- =====================================================================================================
-- 2. Plan is no longer chosen by the MR
-- =====================================================================================================
ALTER TABLE public.mr_invites ALTER COLUMN suggested_plan DROP NOT NULL;

-- Old signatures must go first: a changed parameter list or result column list cannot be replaced in place, and
-- leaving the old overloads would keep requiring a plan.
DROP FUNCTION IF EXISTS public.create_mr_invite(text, text, text, text, text, text, text, text, boolean);
DROP FUNCTION IF EXISTS public.update_mr_invite(uuid, text, text, text, text, text, text, text, text, boolean);
DROP FUNCTION IF EXISTS public.get_my_mr_invites();
DROP FUNCTION IF EXISTS public._mr_invite_clean(text, text, text, text, text, text, text, text, boolean);

CREATE OR REPLACE FUNCTION public._mr_invite_clean(
  _doctor_name text, _phone text, _specialty text, _state text, _city text,
  _clinic_name text, _notes text, _contact_consent boolean)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_name text := btrim(COALESCE(_doctor_name, ''));
  v_digits text := regexp_replace(COALESCE(_phone, ''), '\D', '', 'g');
  v_specialty text := btrim(COALESCE(_specialty, ''));
  v_state text := btrim(COALESCE(_state, ''));
  v_city text := btrim(COALESCE(_city, ''));
  v_clinic text := NULLIF(btrim(COALESCE(_clinic_name, '')), '');
  v_notes text := NULLIF(btrim(COALESCE(_notes, '')), '');
BEGIN
  IF char_length(v_name) < 2 OR char_length(v_name) > 80 THEN RAISE EXCEPTION 'INVALID_NAME' USING ERRCODE = '22023'; END IF;

  IF length(v_digits) = 12 AND left(v_digits, 2) = '91' THEN v_digits := substr(v_digits, 3);
  ELSIF length(v_digits) = 11 AND left(v_digits, 1) = '0' THEN v_digits := substr(v_digits, 2);
  END IF;
  IF v_digits !~ '^[6-9][0-9]{9}$' THEN RAISE EXCEPTION 'INVALID_PHONE' USING ERRCODE = '22023'; END IF;

  IF v_specialty = '' OR char_length(v_specialty) > 80 THEN RAISE EXCEPTION 'INVALID_SPECIALTY' USING ERRCODE = '22023'; END IF;
  IF v_state = '' OR char_length(v_state) > 80 THEN RAISE EXCEPTION 'INVALID_STATE' USING ERRCODE = '22023'; END IF;
  IF v_city = '' OR char_length(v_city) > 80 THEN RAISE EXCEPTION 'INVALID_CITY' USING ERRCODE = '22023'; END IF;
  IF v_clinic IS NOT NULL AND char_length(v_clinic) > 120 THEN RAISE EXCEPTION 'INVALID_CLINIC' USING ERRCODE = '22023'; END IF;
  IF v_notes IS NOT NULL AND char_length(v_notes) > 500 THEN RAISE EXCEPTION 'INVALID_NOTES' USING ERRCODE = '22023'; END IF;
  IF _contact_consent IS NOT TRUE THEN RAISE EXCEPTION 'CONSENT_REQUIRED' USING ERRCODE = '22023'; END IF;

  RETURN jsonb_build_object(
    'doctor_name', v_name, 'phone', '91' || v_digits, 'specialty', v_specialty, 'state', v_state, 'city', v_city,
    'clinic_name', v_clinic, 'notes', v_notes);
END;
$$;
REVOKE ALL ON FUNCTION public._mr_invite_clean(text, text, text, text, text, text, text, boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_mr_invite(
  _doctor_name text, _phone text, _specialty text, _state text, _city text,
  _clinic_name text, _notes text, _contact_consent boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := public._mr_invite_caller();
  c jsonb := public._mr_invite_clean(_doctor_name, _phone, _specialty, _state, _city, _clinic_name, _notes, _contact_consent);
  v_phone text := c ->> 'phone';
  own public.mr_invites%ROWTYPE;
  v_id uuid;
  v_renewed boolean := false;
BEGIN
  IF NOT public.consume_rate_limit('mr_invite_create:' || uid::text, 20, 3600) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'RATE_LIMITED');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('mr_invite:' || v_phone));

  IF public._mr_invite_phone_blocked(v_phone, uid) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_REGISTERED_OR_INVITED');
  END IF;

  SELECT * INTO own FROM public.mr_invites WHERE mr_id = uid AND phone = v_phone FOR UPDATE;
  IF FOUND THEN
    IF own.invited_at > now() - make_interval(days => public.mr_invite_expiry_days()) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_REGISTERED_OR_INVITED');
    END IF;
    UPDATE public.mr_invites
    SET doctor_name = c ->> 'doctor_name', specialty = c ->> 'specialty', state = c ->> 'state', city = c ->> 'city',
        clinic_name = c ->> 'clinic_name', notes = c ->> 'notes',
        contact_consent = true, status = 'invited', invited_at = now()
    WHERE id = own.id;
    v_id := own.id;
    v_renewed := true;
  ELSE
    INSERT INTO public.mr_invites (mr_id, doctor_name, phone, specialty, state, city, clinic_name, notes, contact_consent)
    VALUES (uid, c ->> 'doctor_name', v_phone, c ->> 'specialty', c ->> 'state', c ->> 'city',
            c ->> 'clinic_name', c ->> 'notes', true)
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'phone', v_phone, 'renewed', v_renewed);
END;
$$;
REVOKE ALL ON FUNCTION public.create_mr_invite(text, text, text, text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_mr_invite(text, text, text, text, text, text, text, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_mr_invite(
  _id uuid, _doctor_name text, _phone text, _specialty text, _state text, _city text,
  _clinic_name text, _notes text, _contact_consent boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := public._mr_invite_caller();
  c jsonb := public._mr_invite_clean(_doctor_name, _phone, _specialty, _state, _city, _clinic_name, _notes, _contact_consent);
  v_phone text := c ->> 'phone';
  cur public.mr_invites%ROWTYPE;
BEGIN
  IF NOT public.consume_rate_limit('mr_invite_update:' || uid::text, 60, 3600) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'RATE_LIMITED');
  END IF;

  SELECT * INTO cur FROM public.mr_invites WHERE id = _id AND mr_id = uid FOR UPDATE;
  IF NOT FOUND OR cur.status <> 'invited' THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF cur.invited_at <= now() - make_interval(days => public.mr_invite_expiry_days()) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'EXPIRED');
  END IF;

  IF v_phone <> cur.phone THEN
    PERFORM pg_advisory_xact_lock(hashtext('mr_invite:' || v_phone));
    IF public._mr_invite_phone_blocked(v_phone, uid)
       OR EXISTS (SELECT 1 FROM public.mr_invites WHERE mr_id = uid AND phone = v_phone AND id <> cur.id) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_REGISTERED_OR_INVITED');
    END IF;
  END IF;

  UPDATE public.mr_invites
  SET doctor_name = c ->> 'doctor_name', phone = v_phone, specialty = c ->> 'specialty', state = c ->> 'state',
      city = c ->> 'city', clinic_name = c ->> 'clinic_name', notes = c ->> 'notes'
  WHERE id = cur.id;

  RETURN jsonb_build_object('ok', true, 'id', cur.id, 'phone', v_phone);
END;
$$;
REVOKE ALL ON FUNCTION public.update_mr_invite(uuid, text, text, text, text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_mr_invite(uuid, text, text, text, text, text, text, text, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_my_mr_invites()
RETURNS TABLE (
  id uuid, doctor_name text, phone text, specialty text, state text, city text, clinic_name text,
  notes text, status text, effective_status text,
  invited_at timestamptz, expires_at timestamptz, created_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := public._mr_invite_caller();
  v_days integer := public.mr_invite_expiry_days();
BEGIN
  RETURN QUERY
  SELECT i.id, i.doctor_name, i.phone, i.specialty, i.state, i.city, i.clinic_name,
         i.notes, i.status,
         CASE WHEN i.status = 'invited' AND i.invited_at <= now() - make_interval(days => v_days) THEN 'expired' ELSE i.status END,
         i.invited_at, i.invited_at + make_interval(days => v_days), i.created_at
  FROM public.mr_invites i
  WHERE i.mr_id = uid
  ORDER BY i.created_at DESC
  LIMIT 500;
END;
$$;
REVOKE ALL ON FUNCTION public.get_my_mr_invites() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_mr_invites() TO authenticated;

NOTIFY pgrst, 'reload schema';

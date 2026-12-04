-- MR doctor invites (leads), step 2 of the MR dashboard.
--
-- An MR records a doctor they intend to pitch (name, phone, specialty, place, suggested plan). This is NOT a
-- doctor account and carries no referral link yet; linking an invite to a signed-up doctor comes later.
--
--  * Clients can only READ their own rows (RLS). Every write goes through the SECURITY DEFINER functions below,
--    which always act on auth.uid() and re-validate everything in SQL.
--  * One phone can be "held" by one MR at a time. An invite holds the phone for mr_invite_expiry_days (setting,
--    default 60). After that it is EXPIRED: it no longer blocks the phone, so another MR can invite that doctor,
--    and the owner of the expired invite can re-invite it. Expiry is computed at read/check time, no cron.
--  * A phone that already belongs to any account (doctor, staff, MR, admin) can never be invited.
--  * Duplicate / rate-limit answers are RETURNED as {ok:false, code}, not raised, so the rate-limit counter
--    survives (an exception would roll the counter back and let a client probe phone numbers freely). All of
--    them give the same answer for "registered" and "invited by someone".
-- Does not touch payments, commissions, referrals_and_discounts or the Step 1 migration.

-- =====================================================================================================
-- 1. Setting
-- =====================================================================================================
INSERT INTO public.platform_settings (key, value, updated_at)
VALUES ('mr_invite_expiry_days', to_jsonb(60), now())
ON CONFLICT (key) DO NOTHING;

-- Days an invite holds a phone. Clamped to 1..365 so a bad value can never make invites eternal or instant.
CREATE OR REPLACE FUNCTION public.mr_invite_expiry_days()
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT GREATEST(1, LEAST(365, COALESCE(
    (SELECT round(NULLIF(value #>> '{}', '')::numeric)::integer FROM public.platform_settings WHERE key = 'mr_invite_expiry_days'),
    60)))
$$;
REVOKE ALL ON FUNCTION public.mr_invite_expiry_days() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mr_invite_expiry_days() TO service_role;

-- =====================================================================================================
-- 2. Table
-- =====================================================================================================
CREATE TABLE IF NOT EXISTS public.mr_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mr_id uuid NOT NULL REFERENCES public.mr_profiles(id) ON DELETE CASCADE,
  doctor_name text NOT NULL CHECK (char_length(doctor_name) BETWEEN 2 AND 80),
  -- Same shape as auth.users.phone ('91' + 10 digits, no plus) so a later signup match is a plain equality.
  phone text NOT NULL CHECK (phone ~ '^91[6-9][0-9]{9}$'),
  specialty text NOT NULL CHECK (char_length(specialty) BETWEEN 1 AND 80),
  state text NOT NULL CHECK (char_length(state) BETWEEN 1 AND 80),
  city text NOT NULL CHECK (char_length(city) BETWEEN 1 AND 80),
  clinic_name text CHECK (clinic_name IS NULL OR char_length(clinic_name) BETWEEN 1 AND 120),
  suggested_plan text NOT NULL CHECK (suggested_plan IN ('pro', 'premium')),
  notes text CHECK (notes IS NULL OR char_length(notes) <= 500),
  contact_consent boolean NOT NULL CHECK (contact_consent),
  -- Only 'invited' exists for now; later phases widen this. 'Expired' is derived from invited_at, never stored.
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited')),
  invited_at timestamptz NOT NULL DEFAULT now(),   -- the expiry clock; reset by a re-invite
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_mr_invites_mr_phone UNIQUE (mr_id, phone)
);

CREATE INDEX IF NOT EXISTS idx_mr_invites_phone ON public.mr_invites (phone, invited_at);
CREATE INDEX IF NOT EXISTS idx_mr_invites_mr ON public.mr_invites (mr_id, created_at DESC);

DROP TRIGGER IF EXISTS update_mr_invites_updated_at ON public.mr_invites;
CREATE TRIGGER update_mr_invites_updated_at BEFORE UPDATE ON public.mr_invites
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.mr_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mr_invites FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mr_invites TO authenticated;   -- still gated by the policies below; no write grants at all

DROP POLICY IF EXISTS "MR reads own invites" ON public.mr_invites;
CREATE POLICY "MR reads own invites" ON public.mr_invites
  FOR SELECT USING (mr_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Team reads invites" ON public.mr_invites;
CREATE POLICY "Team reads invites" ON public.mr_invites
  FOR SELECT USING (COALESCE((SELECT public.sa_has_permission((SELECT auth.uid()), 'mr.view')), false));

-- =====================================================================================================
-- 3. Helpers (server-side only)
-- =====================================================================================================
-- The caller must be an MR whose account is active (approved, or still pending: approval is no longer a rule).
CREATE OR REPLACE FUNCTION public._mr_invite_caller()
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  v_status text;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '28000';
  END IF;
  SELECT status INTO v_status FROM public.mr_profiles WHERE id = uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_AN_MR' USING ERRCODE = '42501';
  END IF;
  IF v_status NOT IN ('approved', 'pending') THEN
    RAISE EXCEPTION 'ACCOUNT_NOT_ACTIVE' USING ERRCODE = '42501';
  END IF;
  RETURN uid;
END;
$$;
REVOKE ALL ON FUNCTION public._mr_invite_caller() FROM PUBLIC, anon, authenticated;

-- Trims and validates every field; returns the cleaned values or raises a field code (22023).
CREATE OR REPLACE FUNCTION public._mr_invite_clean(
  _doctor_name text, _phone text, _specialty text, _state text, _city text,
  _clinic_name text, _suggested_plan text, _notes text, _contact_consent boolean)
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
  IF _suggested_plan IS NULL OR _suggested_plan NOT IN ('pro', 'premium') THEN RAISE EXCEPTION 'INVALID_PLAN' USING ERRCODE = '22023'; END IF;
  IF v_notes IS NOT NULL AND char_length(v_notes) > 500 THEN RAISE EXCEPTION 'INVALID_NOTES' USING ERRCODE = '22023'; END IF;
  IF _contact_consent IS NOT TRUE THEN RAISE EXCEPTION 'CONSENT_REQUIRED' USING ERRCODE = '22023'; END IF;

  RETURN jsonb_build_object(
    'doctor_name', v_name, 'phone', '91' || v_digits, 'specialty', v_specialty, 'state', v_state, 'city', v_city,
    'clinic_name', v_clinic, 'suggested_plan', _suggested_plan, 'notes', v_notes);
END;
$$;
REVOKE ALL ON FUNCTION public._mr_invite_clean(text, text, text, text, text, text, text, text, boolean) FROM PUBLIC, anon, authenticated;

-- Is this phone unavailable to MR _mr_id? Yes if it already belongs to ANY account, or ANOTHER MR holds an
-- invite on it that has not expired. (Their own invite is handled by the caller.)
CREATE OR REPLACE FUNCTION public._mr_invite_phone_blocked(_phone text, _mr_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM auth.users u WHERE u.phone = _phone)
      OR EXISTS (SELECT 1 FROM public.mr_invites i
                  WHERE i.phone = _phone
                    AND i.mr_id <> _mr_id
                    AND i.status = 'invited'
                    AND i.invited_at > now() - make_interval(days => public.mr_invite_expiry_days()))
$$;
REVOKE ALL ON FUNCTION public._mr_invite_phone_blocked(text, uuid) FROM PUBLIC, anon, authenticated;

-- =====================================================================================================
-- 4. RPCs the dashboard calls
-- =====================================================================================================
-- Creates an invite. If this MR already has an EXPIRED invite for the phone, it is renewed with the new details
-- instead (that is the "re-invite"). Returns {ok:true,id,phone,renewed} or {ok:false,code}:
--   ALREADY_REGISTERED_OR_INVITED  (registered, someone else's live invite, or their own live invite)
--   RATE_LIMITED                   (20 per hour per MR)
CREATE OR REPLACE FUNCTION public.create_mr_invite(
  _doctor_name text, _phone text, _specialty text, _state text, _city text,
  _clinic_name text, _suggested_plan text, _notes text, _contact_consent boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := public._mr_invite_caller();
  c jsonb := public._mr_invite_clean(_doctor_name, _phone, _specialty, _state, _city, _clinic_name, _suggested_plan, _notes, _contact_consent);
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
        clinic_name = c ->> 'clinic_name', suggested_plan = c ->> 'suggested_plan', notes = c ->> 'notes',
        contact_consent = true, status = 'invited', invited_at = now()
    WHERE id = own.id;
    v_id := own.id;
    v_renewed := true;
  ELSE
    INSERT INTO public.mr_invites (mr_id, doctor_name, phone, specialty, state, city, clinic_name, suggested_plan, notes, contact_consent)
    VALUES (uid, c ->> 'doctor_name', v_phone, c ->> 'specialty', c ->> 'state', c ->> 'city',
            c ->> 'clinic_name', c ->> 'suggested_plan', c ->> 'notes', true)
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'phone', v_phone, 'renewed', v_renewed);
END;
$$;
REVOKE ALL ON FUNCTION public.create_mr_invite(text, text, text, text, text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_mr_invite(text, text, text, text, text, text, text, text, boolean) TO authenticated;

-- Edits the MR's own LIVE invite. An expired invite cannot be edited (re-invite it instead).
-- Returns {ok:true,id,phone} or {ok:false,code}: EXPIRED, ALREADY_REGISTERED_OR_INVITED, RATE_LIMITED.
CREATE OR REPLACE FUNCTION public.update_mr_invite(
  _id uuid, _doctor_name text, _phone text, _specialty text, _state text, _city text,
  _clinic_name text, _suggested_plan text, _notes text, _contact_consent boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := public._mr_invite_caller();
  c jsonb := public._mr_invite_clean(_doctor_name, _phone, _specialty, _state, _city, _clinic_name, _suggested_plan, _notes, _contact_consent);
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
      city = c ->> 'city', clinic_name = c ->> 'clinic_name', suggested_plan = c ->> 'suggested_plan', notes = c ->> 'notes'
  WHERE id = cur.id;

  RETURN jsonb_build_object('ok', true, 'id', cur.id, 'phone', v_phone);
END;
$$;
REVOKE ALL ON FUNCTION public.update_mr_invite(uuid, text, text, text, text, text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_mr_invite(uuid, text, text, text, text, text, text, text, text, boolean) TO authenticated;

-- Re-invites the MR's own EXPIRED invite: the same details, a fresh expiry clock. Refused if the doctor has
-- registered meanwhile or another MR now holds a live invite on the number.
-- Returns {ok:true,id,phone} or {ok:false,code}: ALREADY_REGISTERED_OR_INVITED, RATE_LIMITED.
CREATE OR REPLACE FUNCTION public.reinvite_mr_invite(_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := public._mr_invite_caller();
  cur public.mr_invites%ROWTYPE;
BEGIN
  IF NOT public.consume_rate_limit('mr_invite_create:' || uid::text, 20, 3600) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'RATE_LIMITED');
  END IF;

  SELECT * INTO cur FROM public.mr_invites WHERE id = _id AND mr_id = uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF cur.invited_at > now() - make_interval(days => public.mr_invite_expiry_days()) THEN
    RAISE EXCEPTION 'NOT_EXPIRED' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('mr_invite:' || cur.phone));
  IF public._mr_invite_phone_blocked(cur.phone, uid) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_REGISTERED_OR_INVITED');
  END IF;

  UPDATE public.mr_invites SET invited_at = now() WHERE id = cur.id;
  RETURN jsonb_build_object('ok', true, 'id', cur.id, 'phone', cur.phone);
END;
$$;
REVOKE ALL ON FUNCTION public.reinvite_mr_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reinvite_mr_invite(uuid) TO authenticated;

-- Deletes the MR's own invite (live or expired). Anything else raises NOT_FOUND.
CREATE OR REPLACE FUNCTION public.delete_mr_invite(_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := public._mr_invite_caller();
BEGIN
  DELETE FROM public.mr_invites WHERE id = _id AND mr_id = uid AND status = 'invited';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_mr_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_mr_invite(uuid) TO authenticated;

-- The caller's own invites, newest first (max 500). effective_status is 'expired' for a live-status invite whose
-- hold has run out. Nothing about other MRs is ever returned.
CREATE OR REPLACE FUNCTION public.get_my_mr_invites()
RETURNS TABLE (
  id uuid, doctor_name text, phone text, specialty text, state text, city text, clinic_name text,
  suggested_plan text, notes text, status text, effective_status text,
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
         i.suggested_plan, i.notes, i.status,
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

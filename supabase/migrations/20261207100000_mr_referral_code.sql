-- MR referral code + doctor attribution (separate from the teammate's referrals_and_discounts feature:
-- different names on purpose: mr_code / referred_by_mr_id / mr_referred_at, and the link parameter is ?mr=).
--
--  * Every MR has ONE permanent, unique code: 'MR' + 6 characters from the no-confusion alphabet (e.g. MR7K2QPX).
--    It is not per doctor: the same code/link is shared with any number of doctors. It is unique across BOTH
--    systems (mr_profiles.mr_code and profiles.referral_code). Only a Super Admin (mr.manage) can regenerate it,
--    and that is audit-logged.
--  * MRs no longer enter doctor details: they only share their code / link. (mr_invites and its RPCs stay in the
--    database untouched; nothing in this file reads or writes them.)
--  * A doctor is attributed to an MR in one of two places, ONCE, never to two MRs and never to an MR AND a doctor:
--      1. at signup, by handle_new_user, from the ?mr= code in the signup metadata;
--      2. during onboarding, by apply_referral_code (one field: an MR code OR a doctor referral code).
--    Only an active MR (approved / pending; not suspended or rejected) can be applied. An invalid or missing code
--    never blocks a signup, and neither does any attribution error (fail-safe).
--  * A guard trigger stops clients changing the attribution later; only the Super Admin RPC below can.
--  * An MR sees only name, specialty, city, clinic, phone, signup date, onboarding status and plan status of the
--    doctors who used their code (get_my_mr_doctors), never patients, appointments, revenue, invoices or prescriptions.
-- Does not touch payments, commissions, apply_plan_upgrade_payment or the Step 1 migration. The only change to the
-- doctor referral feature is ONE marked line in get_my_referral_code (section 7, "MR prefix").

-- =====================================================================================================
-- 1. MR code
-- =====================================================================================================
-- 'MR' + 6 random characters from the 31-letter alphabet (rejection sampling, so no modulo bias). Unique in
-- mr_profiles.mr_code AND in the doctors' profiles.referral_code, so one code can never mean two things.
CREATE OR REPLACE FUNCTION public.generate_mr_code()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text;
  b bytea;
  idx integer;
  v_byte integer;
BEGIN
  LOOP
    v_code := 'MR';
    WHILE length(v_code) < 8 LOOP
      b := uuid_send(gen_random_uuid());
      -- bytes 6 and 8 carry the uuid version/variant bits, so they are skipped
      FOREACH idx IN ARRAY ARRAY[0, 1, 2, 3, 4, 5, 7, 9, 10, 11, 12, 13, 14, 15] LOOP
        v_byte := get_byte(b, idx);
        IF v_byte < 248 AND length(v_code) < 8 THEN      -- 248 = 31 * 8: reject the rest to stay uniform
          v_code := v_code || substr(alphabet, (v_byte % 31) + 1, 1);
        END IF;
      END LOOP;
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.mr_profiles WHERE mr_code = v_code)
          AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE referral_code = v_code);
  END LOOP;
  RETURN v_code;
END;
$$;
REVOKE ALL ON FUNCTION public.generate_mr_code() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_mr_code() TO service_role;

ALTER TABLE public.mr_profiles ADD COLUMN IF NOT EXISTS mr_code text;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT id FROM public.mr_profiles WHERE mr_code IS NULL LOOP
    UPDATE public.mr_profiles SET mr_code = public.generate_mr_code() WHERE id = r.id;
  END LOOP;
END $$;

-- Every new MR gets a code from the column default, i.e. inside the existing signup insert in handle_new_user.
ALTER TABLE public.mr_profiles ALTER COLUMN mr_code SET DEFAULT public.generate_mr_code();
ALTER TABLE public.mr_profiles ALTER COLUMN mr_code SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_mr_profiles_mr_code ON public.mr_profiles (mr_code);
ALTER TABLE public.mr_profiles DROP CONSTRAINT IF EXISTS mr_profiles_mr_code_format;
ALTER TABLE public.mr_profiles ADD CONSTRAINT mr_profiles_mr_code_format
  CHECK (mr_code ~ '^MR[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{6}$');

-- The code never changes on its own: only admin_regenerate_mr_code (which sets a transaction-local flag).
CREATE OR REPLACE FUNCTION public.guard_mr_code()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.mr_code IS DISTINCT FROM OLD.mr_code
     AND current_setting('app.mr_code_write_ok', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'The MR code can only be changed by a Super Admin';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_a1_guard_mr_code ON public.mr_profiles;
CREATE TRIGGER trg_a1_guard_mr_code BEFORE UPDATE ON public.mr_profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_mr_code();

-- =====================================================================================================
-- 2. Doctor attribution columns + guard
-- =====================================================================================================
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS referred_by_mr_id uuid REFERENCES public.mr_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS mr_referred_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_profiles_referred_by_mr ON public.profiles (referred_by_mr_id)
  WHERE referred_by_mr_id IS NOT NULL;

-- A signed-in client can neither set nor change the attribution. Signup (handle_new_user), the service role,
-- cron and migrations have no JWT, so they pass; the Super Admin RPC sets a transaction-local flag.
CREATE OR REPLACE FUNCTION public.guard_mr_attribution()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND current_setting('app.mr_attribution_write_ok', true) IS DISTINCT FROM 'on' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.referred_by_mr_id IS NOT NULL OR NEW.mr_referred_at IS NOT NULL THEN
        RAISE EXCEPTION 'MR attribution can only be set by the system';
      END IF;
    ELSIF NEW.referred_by_mr_id IS DISTINCT FROM OLD.referred_by_mr_id
       OR NEW.mr_referred_at    IS DISTINCT FROM OLD.mr_referred_at THEN
      RAISE EXCEPTION 'MR attribution can only be changed by a Super Admin';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_a1_guard_mr_attribution ON public.profiles;
CREATE TRIGGER trg_a1_guard_mr_attribution BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_mr_attribution();

-- =====================================================================================================
-- 3. Attribution decision (server-side; called by handle_new_user and the dev path)
-- =====================================================================================================
-- Returns the id of the active MR (approved / pending) that owns _code, or NULL. No invites are involved.
CREATE OR REPLACE FUNCTION public._mr_attribution_for_signup(_code text)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code text := upper(btrim(COALESCE(_code, '')));
  v_mr_id uuid;
BEGIN
  IF v_code !~ '^MR[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{6}$' THEN
    RETURN NULL;
  END IF;
  SELECT m.id INTO v_mr_id
  FROM public.mr_profiles m
  WHERE m.mr_code = v_code AND m.status IN ('approved', 'pending');
  RETURN v_mr_id;   -- NULL when the code is unknown or its MR is suspended / rejected
END;
$$;
REVOKE ALL ON FUNCTION public._mr_attribution_for_signup(text) FROM PUBLIC, anon, authenticated;

-- =====================================================================================================
-- 4. handle_new_user: the exact live version plus only the attribution lines (marked "MR attribution")
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_phone_digits text;
  v_mr_id uuid;                                                   -- MR attribution
BEGIN
  IF NEW.raw_user_meta_data->>'account_type' IN ('staff', 'superadmin_team') THEN
    RETURN NEW;
  END IF;

  IF NEW.raw_user_meta_data->>'account_type' = 'mr' THEN
    INSERT INTO public.mr_profiles (id, full_name, phone, city, company, state, email, status)
    VALUES (
      NEW.id,
      COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
      COALESCE(NEW.phone, NEW.raw_user_meta_data->>'phone', ''),
      NEW.raw_user_meta_data->>'city',
      NEW.raw_user_meta_data->>'company',
      COALESCE(NEW.raw_user_meta_data->>'state', ''),
      lower(COALESCE(NEW.raw_user_meta_data->>'email', '')),
      'approved'
    );
    RETURN NEW;
  END IF;

  v_phone_digits := regexp_replace(COALESCE(NEW.phone, NEW.raw_user_meta_data->>'phone', ''), '[^\d]', '', 'g');

  -- Permanent superadmin-only number.
  IF right(v_phone_digits, 10) = '8871876376' THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (NEW.id, 'admin')
    ON CONFLICT (user_id, role) DO NOTHING;
    RETURN NEW;
  END IF;

  -- MR attribution (fail-safe: any error leaves the doctor unattributed and never blocks the signup).
  BEGIN
    v_mr_id := public._mr_attribution_for_signup(NEW.raw_user_meta_data->>'mr_code');
  EXCEPTION WHEN OTHERS THEN
    v_mr_id := NULL;
  END;

  INSERT INTO public.profiles (id, full_name, referred_by_mr_id, mr_referred_at)   -- MR attribution
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
          v_mr_id, CASE WHEN v_mr_id IS NOT NULL THEN now() END);                  -- MR attribution

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'doctor');

  IF right(v_phone_digits, 10) = '9752430783' THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (NEW.id, 'admin')
    ON CONFLICT (user_id, role) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$function$;

-- =====================================================================================================
-- 5. Dev / test-OTP signups (service role only)
-- =====================================================================================================
-- mock-otp-login creates the dev user through get_or_create_dev_user (whose signature must not change), so the
-- ?mr= code cannot ride on the signup metadata there. After the user exists, the edge function calls this once to
-- apply the same rule (it does nothing when the doctor is already attributed). Limited to fresh
-- dev.<digits>@doctylia.com users.
CREATE OR REPLACE FUNCTION public.dev_attribute_mr_signup(_user_id uuid, _mr_code text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mr_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = _user_id
      AND u.email LIKE 'dev.%@doctylia.com'
      AND u.created_at > now() - interval '10 minutes'
  ) THEN
    RETURN false;
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = _user_id AND referred_by_mr_id IS NOT NULL) THEN
    RETURN false;
  END IF;

  v_mr_id := public._mr_attribution_for_signup(_mr_code);
  IF v_mr_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.profiles
  SET referred_by_mr_id = v_mr_id, mr_referred_at = now()
  WHERE id = _user_id AND referred_by_mr_id IS NULL;
  RETURN FOUND;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.dev_attribute_mr_signup(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dev_attribute_mr_signup(uuid, text) TO service_role;

-- =====================================================================================================
-- 6. RPCs
-- =====================================================================================================
-- The caller's own code and link, nothing else.
CREATE OR REPLACE FUNCTION public.get_my_mr_referral()
RETURNS TABLE (code text, link text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  v_code text;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '28000';
  END IF;
  SELECT m.mr_code INTO v_code FROM public.mr_profiles m WHERE m.id = uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_AN_MR' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT v_code, 'https://doctylia.com/auth?mode=signup&mr=' || v_code;
END;
$$;
REVOKE ALL ON FUNCTION public.get_my_mr_referral() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_mr_referral() TO authenticated;

-- Super Admin (mr.manage): give an MR a new code. Old links stop attributing new signups; doctors already
-- attributed stay with the MR.
CREATE OR REPLACE FUNCTION public.admin_regenerate_mr_code(_mr_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  m public.mr_profiles%ROWTYPE;
  v_new text;
BEGIN
  IF NOT COALESCE(public.sa_has_permission(uid, 'mr.manage'), false) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;

  SELECT * INTO m FROM public.mr_profiles WHERE id = _mr_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MR not found'; END IF;

  v_new := public.generate_mr_code();
  PERFORM set_config('app.mr_code_write_ok', 'on', true);
  UPDATE public.mr_profiles SET mr_code = v_new WHERE id = _mr_id;
  PERFORM set_config('app.mr_code_write_ok', 'off', true);

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (uid, 'regenerate_mr_code', 'mr_profiles', _mr_id,
          jsonb_build_object('full_name', m.full_name, 'old_code', m.mr_code, 'new_code', v_new));
  RETURN v_new;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_regenerate_mr_code(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_regenerate_mr_code(uuid) TO authenticated;

-- Super Admin (mr.manage): correct a doctor's MR attribution. _mr_id NULL clears it.
CREATE OR REPLACE FUNCTION public.admin_set_doctor_mr(_doctor_id uuid, _mr_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  v_old uuid;
BEGIN
  IF NOT COALESCE(public.sa_has_permission(uid, 'mr.manage'), false) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;

  SELECT referred_by_mr_id INTO v_old FROM public.profiles WHERE id = _doctor_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Doctor not found'; END IF;
  IF _mr_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.mr_profiles WHERE id = _mr_id) THEN
    RAISE EXCEPTION 'MR not found';
  END IF;

  PERFORM set_config('app.mr_attribution_write_ok', 'on', true);
  UPDATE public.profiles
  SET referred_by_mr_id = _mr_id,
      mr_referred_at = CASE WHEN _mr_id IS NULL THEN NULL ELSE now() END
  WHERE id = _doctor_id;
  PERFORM set_config('app.mr_attribution_write_ok', 'off', true);

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (uid, 'set_doctor_mr', 'profiles', _doctor_id,
          jsonb_build_object('from_mr_id', v_old, 'to_mr_id', _mr_id));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_set_doctor_mr(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_doctor_mr(uuid, uuid) TO authenticated;

-- =====================================================================================================
-- 7. Doctor side: one referral field at onboarding (MR code OR doctor referral code)
-- =====================================================================================================
-- MR prefix: the doctors' generator is get_my_referral_code (referrals_and_discounts). It is copied here exactly as
-- it is live, with ONE added line (marked), so a doctor code can never start with "MR" and so never collides with an MR code.
CREATE OR REPLACE FUNCTION public.get_my_referral_code()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_code text;
  v_alpha constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  i integer; tries integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHORIZED'; END IF;
  SELECT referral_code INTO v_code FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_A_DOCTOR'; END IF;
  IF v_code IS NOT NULL THEN RETURN v_code; END IF;
  PERFORM set_config('app.referral_write_ok', 'on', true);
  LOOP
    v_code := '';
    FOR i IN 1..8 LOOP
      v_code := v_code || substr(v_alpha, 1 + floor(random() * length(v_alpha))::int, 1);
    END LOOP;
    CONTINUE WHEN v_code LIKE 'MR%';   -- MR prefix: reserved for MR codes (the only added line)
    BEGIN
      UPDATE public.profiles SET referral_code = v_code WHERE id = auth.uid() AND referral_code IS NULL;
      PERFORM set_config('app.referral_write_ok', 'off', true);
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      tries := tries + 1;
      IF tries > 10 THEN RAISE EXCEPTION 'CODE_GENERATION_FAILED'; END IF;
    END;
  END LOOP;
  SELECT referral_code INTO v_code FROM public.profiles WHERE id = auth.uid();
  RETURN v_code;
END $function$;

-- The MR code this doctor is linked to (NULL when none). Shown read-only in onboarding as "Referred by your MR".
CREATE OR REPLACE FUNCTION public.get_my_mr_link()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT m.mr_code
  FROM public.profiles p
  JOIN public.mr_profiles m ON m.id = p.referred_by_mr_id
  WHERE p.id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.get_my_mr_link() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_mr_link() TO authenticated;

-- ONE onboarding field. Returns jsonb like claim_referral: {ok:true, kind:'mr'|'doctor', ...} or {ok:false, code}.
--   * 'MR...' that matches an active MR (approved / pending) -> links the doctor to that MR (onboarding only).
--   * 'MR...' of a suspended / rejected MR -> INVALID_CODE.
--   * anything else -> the existing claim_referral, unchanged.
-- One code per doctor: a doctor who already has an MR or a doctor referrer gets ALREADY_APPLIED.
CREATE OR REPLACE FUNCTION public.apply_referral_code(_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  me public.profiles%ROWTYPE;
  m public.mr_profiles%ROWTYPE;
  v_code text := upper(btrim(COALESCE(_code, '')));
  v_me10 text;
  r jsonb;
BEGIN
  IF uid IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED'); END IF;

  SELECT * INTO me FROM public.profiles WHERE id = uid FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_A_DOCTOR'); END IF;

  -- The doctor's phone: profiles.phone is only filled in at step 2 of onboarding, so fall back to the sign-in phone.
  SELECT right(regexp_replace(COALESCE(NULLIF(btrim(me.phone), ''), NULLIF(btrim(u.phone), ''),
                                       NULLIF(btrim(u.raw_user_meta_data->>'phone'), ''), ''), '\D', '', 'g'), 10)
    INTO v_me10
  FROM auth.users u WHERE u.id = uid;

  IF me.referred_by_mr_id IS NOT NULL OR me.referred_by IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_APPLIED');
  END IF;
  IF public._code_rate_limited(uid, 'referral') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'RATE_LIMITED');
  END IF;
  IF v_code !~ '^[A-Z0-9]{4,12}$' THEN
    INSERT INTO public.code_attempts (user_id, kind) VALUES (uid, 'referral');
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_CODE');
  END IF;

  IF v_code LIKE 'MR%' THEN
    SELECT * INTO m FROM public.mr_profiles WHERE mr_code = v_code;
    IF FOUND THEN
      -- Suspended / rejected MR, or the doctor's own MR account: same answer as an unknown code.
      IF m.status NOT IN ('approved', 'pending')
         OR (right(regexp_replace(COALESCE(m.phone, ''), '\D', '', 'g'), 10) <> ''
             AND right(regexp_replace(COALESCE(m.phone, ''), '\D', '', 'g'), 10) = COALESCE(v_me10, '')) THEN
        INSERT INTO public.code_attempts (user_id, kind) VALUES (uid, 'referral');
        RETURN jsonb_build_object('ok', false, 'code', 'INVALID_CODE');
      END IF;
      -- An MR code can only be applied while onboarding is not finished.
      IF COALESCE(me.onboarding_completed, false) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'ONBOARDING_DONE');
      END IF;

      PERFORM set_config('app.mr_attribution_write_ok', 'on', true);
      UPDATE public.profiles SET referred_by_mr_id = m.id, mr_referred_at = now() WHERE id = uid;
      PERFORM set_config('app.mr_attribution_write_ok', 'off', true);
      RETURN jsonb_build_object('ok', true, 'kind', 'mr');
    END IF;
  END IF;

  -- Not an MR code: the doctor referral claim, untouched (it does its own checks and rate limiting).
  r := public.claim_referral(v_code);
  RETURN jsonb_build_object('kind', 'doctor') || COALESCE(r, '{}'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.apply_referral_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_referral_code(text) TO authenticated;

-- =====================================================================================================
-- 8. MR side: the doctors who used this MR's code (read-only, fixed columns)
-- =====================================================================================================
-- plan_status: 'paying' = Pro/Premium, active and not past its end; 'trial' = trial still running; otherwise 'expired'.
-- A custom plan is a price/feature set on top of a Pro or Premium tier (profiles.plan_tier is only ever
-- free / pro / premium), so a doctor on a custom plan is already counted as 'paying' while active and not past plan_end.
-- onboarding_status: 'live' once onboarding is completed, else 'onboarding'. No ids, no clinical or money data.
-- phone: profiles.phone is only set at step 2 of onboarding, so it falls back to the sign-in phone (auth.users).
CREATE OR REPLACE FUNCTION public.get_my_mr_doctors()
RETURNS TABLE (
  full_name text,
  specialization text,
  city text,
  clinic_name text,
  phone text,
  signed_up_at timestamptz,
  onboarding_status text,
  plan_status text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '28000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mr_profiles WHERE id = uid) THEN
    RAISE EXCEPTION 'NOT_AN_MR' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    p.full_name::text,
    p.specialization::text,
    p.city::text,
    p.clinic_name::text,
    COALESCE(NULLIF(btrim(p.phone), ''), NULLIF(btrim(u.phone), ''), NULLIF(btrim(u.raw_user_meta_data->>'phone'), ''))::text,
    p.created_at,
    CASE WHEN COALESCE(p.onboarding_completed, false) THEN 'live' ELSE 'onboarding' END,
    CASE
      WHEN p.plan_tier IN ('pro', 'premium') AND p.plan_status = 'active' AND p.plan_end > now() THEN 'paying'
      WHEN p.plan_status = 'trial' AND (p.trial_end IS NULL OR p.trial_end > now()) THEN 'trial'
      ELSE 'expired'
    END
  FROM public.profiles p
  LEFT JOIN auth.users u ON u.id = p.id
  WHERE p.referred_by_mr_id = uid
  ORDER BY p.created_at DESC
  LIMIT 1000;
END;
$$;
REVOKE ALL ON FUNCTION public.get_my_mr_doctors() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_mr_doctors() TO authenticated;

NOTIFY pgrst, 'reload schema';

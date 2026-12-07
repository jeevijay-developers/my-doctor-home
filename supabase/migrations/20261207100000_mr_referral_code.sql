-- MR referral code + doctor attribution (separate from the teammate's referrals_and_discounts feature:
-- different names on purpose: mr_code / referred_by_mr_id / mr_referred_at, and the link parameter is ?mr=).
--
--  * Every MR has ONE permanent, unique 8-character code (same no-confusion alphabet as booking tokens). It is not
--    per doctor: the same code/link is shared with any number of doctors. Only a Super Admin (mr.manage) can
--    regenerate it, and that is audit-logged.
--  * A doctor who signs up is attributed to an MR ONCE, at insert, by handle_new_user. FIRST TOUCH WINS:
--      1. an active (unexpired) invite on the doctor's phone from an active MR decides it, and the ?mr= code in the
--         link is ignored; that invite becomes 'signed_up' and any other invite for the phone becomes 'expired';
--      2. only when there is no such invite does a valid ?mr= code of an active MR (approved / pending, not
--         suspended or rejected) decide it.
--    An invalid or missing code never blocks a signup, and neither does any attribution error (fail-safe).
--  * A guard trigger stops clients changing the attribution later; only the Super Admin RPC below can.
-- Does not touch payments, commissions, apply_plan_upgrade_payment, referrals_and_discounts or the Step 1 migration.

-- =====================================================================================================
-- 1. MR code
-- =====================================================================================================
-- 8 random characters from the 31-letter alphabet (rejection sampling, so no modulo bias), unique in mr_profiles.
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
    v_code := '';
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
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.mr_profiles WHERE mr_code = v_code);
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
  CHECK (mr_code ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{8}$');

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
-- 3. Invite status can now also be 'signed_up' / 'expired'
-- =====================================================================================================
ALTER TABLE public.mr_invites DROP CONSTRAINT IF EXISTS mr_invites_status_check;
ALTER TABLE public.mr_invites ADD CONSTRAINT mr_invites_status_check
  CHECK (status IN ('invited', 'signed_up', 'expired'));

-- =====================================================================================================
-- 4. Attribution decision (server-side, called by handle_new_user)
-- =====================================================================================================
-- Returns the MR id the new doctor belongs to, or NULL. _phone_digits may be NULL (code-only decision).
-- Side effects, all inside the caller's (sub)transaction: the winning invite becomes 'signed_up' and every other
-- still-'invited' row for that phone becomes 'expired'.
CREATE OR REPLACE FUNCTION public._mr_attribution_for_signup(_code text, _phone_digits text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ten text := right(regexp_replace(COALESCE(_phone_digits, ''), '\D', '', 'g'), 10);
  v_phone text;
  v_code text := upper(btrim(COALESCE(_code, '')));
  v_invite_id uuid;
  v_mr_id uuid;
BEGIN
  IF v_ten ~ '^[6-9][0-9]{9}$' THEN
    v_phone := '91' || v_ten;

    -- 1. First touch: an active invite from an active MR decides it (earliest invite first).
    SELECT i.id, i.mr_id INTO v_invite_id, v_mr_id
    FROM public.mr_invites i
    JOIN public.mr_profiles m ON m.id = i.mr_id
    WHERE i.phone = v_phone
      AND i.status = 'invited'
      AND i.invited_at > now() - make_interval(days => public.mr_invite_expiry_days())
      AND m.status IN ('approved', 'pending')
    ORDER BY i.invited_at ASC
    LIMIT 1
    FOR UPDATE OF i;

    IF v_invite_id IS NOT NULL THEN
      UPDATE public.mr_invites SET status = 'signed_up' WHERE id = v_invite_id;
      UPDATE public.mr_invites SET status = 'expired' WHERE phone = v_phone AND status = 'invited' AND id <> v_invite_id;
      RETURN v_mr_id;
    END IF;

    -- No active invite: leftover 'invited' rows for this phone (all time-expired or from inactive MRs) are closed.
    UPDATE public.mr_invites SET status = 'expired' WHERE phone = v_phone AND status = 'invited';
  END IF;

  -- 2. Otherwise the ?mr= code decides, if it belongs to an active MR.
  IF v_code ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{8}$' THEN
    SELECT m.id INTO v_mr_id
    FROM public.mr_profiles m
    WHERE m.mr_code = v_code AND m.status IN ('approved', 'pending');
    RETURN v_mr_id;   -- NULL when the code is unknown or its MR is not active
  END IF;

  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._mr_attribution_for_signup(text, text) FROM PUBLIC, anon, authenticated;

-- =====================================================================================================
-- 5. handle_new_user: the exact live version plus only the attribution lines (marked "MR attribution")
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
    v_mr_id := public._mr_attribution_for_signup(NEW.raw_user_meta_data->>'mr_code', v_phone_digits);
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
-- 6. Dev / test-OTP signups (service role only)
-- =====================================================================================================
-- mock-otp-login creates the dev user through get_or_create_dev_user (whose signature must not change), so the
-- ?mr= code cannot ride on the signup metadata there. After the user exists, the edge function calls this once to
-- apply the same rules. The phone-invite part already ran in the trigger, so only the code is considered here
-- (first touch: it does nothing when the doctor is already attributed). Limited to fresh dev.<digits>@doctylia.com users.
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

  v_mr_id := public._mr_attribution_for_signup(_mr_code, NULL);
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
-- 7. RPCs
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

NOTIFY pgrst, 'reload schema';

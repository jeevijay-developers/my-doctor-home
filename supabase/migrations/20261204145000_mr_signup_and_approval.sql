-- MR (Medical Representative) referral program — signup + pending approval only.
-- MR accounts sign up through the same public phone+OTP form as doctors
-- (account_type: 'mr' in the client's signInWithOtp options.data), but must
-- never get a profiles row or the 'doctor' role. Super Admin approves/rejects
-- them from a new mr.view/mr.manage-gated screen (keys added in
-- src/lib/superadminPermissions.ts and its hand-synced Deno twin).

CREATE TABLE public.mr_profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  phone text NOT NULL,
  city text,
  company text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'suspended', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES auth.users(id),
  reviewed_at timestamptz
);

CREATE TRIGGER update_mr_profiles_updated_at BEFORE UPDATE ON public.mr_profiles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.mr_profiles ENABLE ROW LEVEL SECURITY;

-- An MR reads only their own row (whatever its status); no client write
-- policy at all — the row is created by handle_new_user() and its status is
-- changed only by review_mr_signup() below.
CREATE POLICY "MR can view own record" ON public.mr_profiles
  FOR SELECT USING (auth.uid() = id);

CREATE POLICY "Team can view mr_profiles" ON public.mr_profiles
  FOR SELECT USING (public.sa_has_permission(auth.uid(), 'mr.view'));

-- ---------- handle_new_user: add the 'mr' exemption ----------
-- Unrecognized account_type values (including a forged 'staff'/'superadmin_team'
-- from the public signup client, which this trigger has no way to distinguish
-- from a legitimately privileged admin.auth.admin.createUser() call — a
-- pre-existing limitation, unchanged here) fall through to the ordinary
-- doctor bootstrap unchanged, same as today.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_phone_digits text;
BEGIN
  IF NEW.raw_user_meta_data->>'account_type' IN ('staff', 'superadmin_team') THEN
    RETURN NEW;
  END IF;

  IF NEW.raw_user_meta_data->>'account_type' = 'mr' THEN
    INSERT INTO public.mr_profiles (id, full_name, phone, city, company)
    VALUES (
      NEW.id,
      COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
      COALESCE(NEW.phone, NEW.raw_user_meta_data->>'phone', ''),
      NEW.raw_user_meta_data->>'city',
      NEW.raw_user_meta_data->>'company'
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

  INSERT INTO public.profiles (id, full_name)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'full_name', ''));

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'doctor');

  IF right(v_phone_digits, 10) = '9752430783' THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (NEW.id, 'admin')
    ON CONFLICT (user_id, role) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

-- ---------- Super Admin approve/reject ----------
CREATE OR REPLACE FUNCTION public.review_mr_signup(_mr_id uuid, _decision text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  m public.mr_profiles%ROWTYPE;
BEGIN
  IF NOT public.sa_has_permission(uid, 'mr.manage') THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF _decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'decision must be approve or reject';
  END IF;

  SELECT * INTO m FROM public.mr_profiles WHERE id = _mr_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MR not found'; END IF;
  IF m.status <> 'pending' THEN
    RAISE EXCEPTION 'This MR was already % — refresh to see the latest', m.status;
  END IF;

  UPDATE public.mr_profiles
  SET status = CASE WHEN _decision = 'approve' THEN 'approved' ELSE 'rejected' END,
      reviewed_by = uid,
      reviewed_at = now()
  WHERE id = _mr_id;

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (
    uid,
    CASE WHEN _decision = 'approve' THEN 'approve_mr' ELSE 'reject_mr' END,
    'mr_profiles',
    _mr_id,
    jsonb_build_object('full_name', m.full_name, 'phone', m.phone)
  );
END;
$$;
GRANT EXECUTE ON FUNCTION public.review_mr_signup(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

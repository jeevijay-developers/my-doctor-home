-- MR accounts are active immediately after OTP signup (no Super Admin
-- approval gate). Super Admin can still suspend / reactivate an MR, and a
-- payout_verified flag is added for the future payout KYC step (flag only,
-- no payout flow yet). 'pending' and 'rejected' stay valid in the CHECK
-- constraint but are no longer produced by anything.

ALTER TABLE public.mr_profiles ADD COLUMN payout_verified boolean NOT NULL DEFAULT false;

-- Anyone still waiting for approval is approved now.
UPDATE public.mr_profiles SET status = 'approved' WHERE status = 'pending';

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

DROP FUNCTION IF EXISTS public.review_mr_signup(uuid, text);

CREATE OR REPLACE FUNCTION public.set_mr_status(_mr_id uuid, _status text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  m public.mr_profiles%ROWTYPE;
BEGIN
  IF NOT COALESCE(public.sa_has_permission(uid, 'mr.manage'), false) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF _status NOT IN ('approved', 'suspended') THEN
    RAISE EXCEPTION 'status must be approved or suspended';
  END IF;

  SELECT * INTO m FROM public.mr_profiles WHERE id = _mr_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MR not found'; END IF;
  IF m.status = _status THEN
    RAISE EXCEPTION 'This MR is already % — refresh to see the latest', m.status;
  END IF;

  UPDATE public.mr_profiles
  SET status = _status,
      reviewed_by = uid,
      reviewed_at = now()
  WHERE id = _mr_id;

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (
    uid,
    CASE WHEN _status = 'suspended' THEN 'suspend_mr' ELSE 'reactivate_mr' END,
    'mr_profiles',
    _mr_id,
    jsonb_build_object('full_name', m.full_name, 'phone', m.phone, 'from_status', m.status)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_mr_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_mr_status(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

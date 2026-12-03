-- Server-side pre-check for "can this phone register as an MR/Doctor",
-- called by the check-phone-registration edge function BEFORE an OTP is
-- sent (see src/components/auth/PhoneOtpForm.tsx). service_role only —
-- never exposed to anon/authenticated, so a client can't use this to probe
-- who owns a phone number; it only ever answers true/false.
CREATE OR REPLACE FUNCTION public.check_phone_registration(_phone text, _intended_account_type text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
BEGIN
  -- GoTrue stores auth.users.phone without the leading '+'.
  SELECT id INTO v_user_id FROM auth.users WHERE phone = regexp_replace(COALESCE(_phone, ''), '^\+', '');
  IF v_user_id IS NULL THEN
    RETURN true;
  END IF;

  IF _intended_account_type = 'mr' THEN
    RETURN NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_user_id)
       AND NOT EXISTS (SELECT 1 FROM public.staff_members WHERE id = v_user_id)
       AND NOT EXISTS (SELECT 1 FROM public.superadmin_team_members WHERE id = v_user_id)
       AND NOT EXISTS (SELECT 1 FROM public.mr_profiles WHERE id = v_user_id);
  ELSIF _intended_account_type = 'doctor' THEN
    RETURN NOT EXISTS (SELECT 1 FROM public.mr_profiles WHERE id = v_user_id);
  ELSE
    RETURN false;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.check_phone_registration(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_phone_registration(text, text) TO service_role;

NOTIFY pgrst, 'reload schema';

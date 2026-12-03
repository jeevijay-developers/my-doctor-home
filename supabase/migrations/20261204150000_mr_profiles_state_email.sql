-- MR signup: add required State + Email, captured alongside the other MR
-- fields in handle_new_user() (see 20261204140000_mr_signup_and_approval.sql).

ALTER TABLE public.mr_profiles ADD COLUMN state text NOT NULL DEFAULT '';
ALTER TABLE public.mr_profiles ALTER COLUMN state DROP DEFAULT;

ALTER TABLE public.mr_profiles ADD COLUMN email text NOT NULL DEFAULT ''
  CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');
ALTER TABLE public.mr_profiles ALTER COLUMN email DROP DEFAULT;

-- ---------- handle_new_user: also capture state + email for the 'mr' branch ----------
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
    INSERT INTO public.mr_profiles (id, full_name, phone, city, company, state, email)
    VALUES (
      NEW.id,
      COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
      COALESCE(NEW.phone, NEW.raw_user_meta_data->>'phone', ''),
      NEW.raw_user_meta_data->>'city',
      NEW.raw_user_meta_data->>'company',
      COALESCE(NEW.raw_user_meta_data->>'state', ''),
      lower(COALESCE(NEW.raw_user_meta_data->>'email', ''))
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

NOTIFY pgrst, 'reload schema';

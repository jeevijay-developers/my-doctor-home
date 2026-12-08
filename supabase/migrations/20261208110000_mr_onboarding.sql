-- MR onboarding: a short signup (name + phone) followed by an onboarding screen
-- that collects state, city, email and company.
--
-- 1. mr_profiles.onboarding_completed (existing MRs with details are backfilled to true)
-- 2. email CHECK relaxed so a brand-new MR row may carry an empty email until onboarding
-- 3. complete_mr_onboarding(): the single write path for the onboarding form
--
-- handle_new_user() is NOT changed: its MR branch already inserts '' for state/email.
-- Deploy order: this migration first, then the frontend.

-- 1. Column + backfill -------------------------------------------------------
ALTER TABLE public.mr_profiles
  ADD COLUMN IF NOT EXISTS onboarding_completed boolean NOT NULL DEFAULT false;

UPDATE public.mr_profiles
SET onboarding_completed = true
WHERE onboarding_completed = false
  AND btrim(COALESCE(state, '')) <> ''
  AND btrim(COALESCE(city, '')) <> ''
  AND btrim(COALESCE(email, '')) <> '';

-- 2. Email check: empty is allowed (not yet onboarded), otherwise must look like an email
ALTER TABLE public.mr_profiles DROP CONSTRAINT IF EXISTS mr_profiles_email_check;
ALTER TABLE public.mr_profiles
  ADD CONSTRAINT mr_profiles_email_check
  CHECK (email = '' OR email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');

-- 3. complete_mr_onboarding --------------------------------------------------
-- The row is always auth.uid(); there is no id parameter. Writes only the five
-- profile fields plus onboarding_completed. Never status, phone or mr_code.
-- Idempotent: calling it again just re-saves the same fields.
CREATE OR REPLACE FUNCTION public.complete_mr_onboarding(
  _full_name text,
  _state     text,
  _city      text,
  _email     text,
  _company   text DEFAULT ''
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_status  text;
  v_name    text := btrim(COALESCE(_full_name, ''));
  v_email   text := lower(btrim(COALESCE(_email, '')));
  v_state   text := btrim(COALESCE(_state, ''));
  v_city    text := btrim(COALESCE(_city, ''));
  v_company text := btrim(COALESCE(_company, ''));
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '28000';
  END IF;

  SELECT status INTO v_status FROM public.mr_profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_AN_MR' USING ERRCODE = '42501';
  END IF;

  IF v_status NOT IN ('pending', 'approved') THEN
    RAISE EXCEPTION 'ACCOUNT_NOT_ACTIVE' USING ERRCODE = '42501';
  END IF;

  IF char_length(v_name) < 2 OR char_length(v_name) > 80 THEN
    RAISE EXCEPTION 'INVALID_NAME' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_email) = 0 OR char_length(v_email) > 254
     OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'INVALID_EMAIL' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_state) = 0 OR char_length(v_state) > 80 THEN
    RAISE EXCEPTION 'INVALID_STATE' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_city) = 0 OR char_length(v_city) > 80 THEN
    RAISE EXCEPTION 'INVALID_CITY' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_company) > 80 THEN
    RAISE EXCEPTION 'INVALID_COMPANY' USING ERRCODE = '22023';
  END IF;

  UPDATE public.mr_profiles
  SET full_name            = v_name,
      email                = v_email,
      state                = v_state,
      city                 = v_city,
      company              = NULLIF(v_company, ''),
      onboarding_completed = true,
      updated_at           = now()
  WHERE id = v_uid;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_mr_onboarding(text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.complete_mr_onboarding(text, text, text, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.complete_mr_onboarding(text, text, text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- MR self-service profile edit.
--
-- mr_profiles has no client write policy (only SELECT for the MR's own row and for Team), so a direct
-- UPDATE from the browser is refused. This function is the single write path for the MR's own details:
--   * it takes NO id parameter: the row is always auth.uid(), so an MR can never touch another MR's row;
--   * it writes ONLY full_name, email, state, city and company, and can never change status, phone,
--     reviewed_by / reviewed_at or any other column;
--   * it validates every field again in SQL (the browser's checks are only for convenience);
--   * pending and approved MRs may edit; suspended and rejected MRs are refused.
-- Uses only columns that exist on the live mr_profiles table.

CREATE OR REPLACE FUNCTION public.update_my_mr_profile(
  _full_name text,
  _email text,
  _state text,
  _city text,
  _company text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  m public.mr_profiles%ROWTYPE;
  v_name text := btrim(COALESCE(_full_name, ''));
  v_email text := lower(btrim(COALESCE(_email, '')));
  v_state text := btrim(COALESCE(_state, ''));
  v_city text := btrim(COALESCE(_city, ''));
  v_company text := NULLIF(btrim(COALESCE(_company, '')), '');
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO m FROM public.mr_profiles WHERE id = uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_AN_MR' USING ERRCODE = '42501';
  END IF;
  IF m.status NOT IN ('approved', 'pending') THEN
    RAISE EXCEPTION 'ACCOUNT_NOT_ACTIVE' USING ERRCODE = '42501';
  END IF;

  IF char_length(v_name) < 2 OR char_length(v_name) > 80 THEN
    RAISE EXCEPTION 'INVALID_NAME' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_email) > 254 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'INVALID_EMAIL' USING ERRCODE = '22023';
  END IF;
  IF v_state = '' OR char_length(v_state) > 80 THEN
    RAISE EXCEPTION 'INVALID_STATE' USING ERRCODE = '22023';
  END IF;
  IF v_city = '' OR char_length(v_city) > 80 THEN
    RAISE EXCEPTION 'INVALID_CITY' USING ERRCODE = '22023';
  END IF;
  IF v_company IS NOT NULL AND char_length(v_company) > 80 THEN
    RAISE EXCEPTION 'INVALID_COMPANY' USING ERRCODE = '22023';
  END IF;

  UPDATE public.mr_profiles
  SET full_name = v_name,
      email = v_email,
      state = v_state,
      city = v_city,
      company = v_company
  WHERE id = uid;
END;
$$;

REVOKE ALL ON FUNCTION public.update_my_mr_profile(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_my_mr_profile(text, text, text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

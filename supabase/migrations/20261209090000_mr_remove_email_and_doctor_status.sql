-- Two MR changes in one migration.
--
-- 1) EMAIL IS NO LONGER ASKED OF AN MR.
--    complete_mr_onboarding / update_my_mr_profile get new 4-argument versions (no email). The old 5-argument
--    versions stay as thin wrappers that ignore the email and call the new ones, so the OLD and the NEW frontend
--    both work while the frontend is being deployed. mr_profiles.email (and its CHECK, which already allows '')
--    is kept: existing values stay and the new functions never write the column.
--    PostgREST chooses between the two by the argument NAMES sent (_email only exists on the old ones).
--
-- 2) ONE CLEAR STATUS PER DOCTOR for the MR panel.
--    get_my_mr_doctor_list() now also returns status (onboarding | unpaid | paid | expired), is_test, the plan,
--    billing period, plan_end, trial_end and trial days left. Every column it had before is kept, including
--    plan_status with its old values (paying / trial / expired), so nothing that reads them breaks.
--    Still MR-only (doctors with referred_by_mr_id = auth.uid()): no patients, appointments, revenue, invoices
--    or Razorpay ids; is_test is only a yes/no.
--    Payment, commission and discount code is NOT touched: plan_upgrade_payments is only read.

-- =====================================================================================================
-- 1. Email removal
-- =====================================================================================================

-- 1a. complete_mr_onboarding, new 4-argument version. Same rules as before minus the email.
CREATE OR REPLACE FUNCTION public.complete_mr_onboarding(
  _full_name text,
  _state     text,
  _city      text,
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
      state                = v_state,
      city                 = v_city,
      company              = NULLIF(v_company, ''),
      onboarding_completed = true,
      updated_at           = now()
  WHERE id = v_uid;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_mr_onboarding(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_mr_onboarding(text, text, text, text) TO authenticated;

-- 1b. complete_mr_onboarding, old 5-argument signature: compatibility wrapper. The email is ignored.
-- remove after the new frontend is live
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
BEGIN
  PERFORM public.complete_mr_onboarding(_full_name, _state, _city, _company);
END;
$$;
REVOKE ALL ON FUNCTION public.complete_mr_onboarding(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_mr_onboarding(text, text, text, text, text) TO authenticated;

-- 1c. update_my_mr_profile, new 4-argument version. Same rules as before minus the email.
CREATE OR REPLACE FUNCTION public.update_my_mr_profile(
  _full_name text,
  _state     text,
  _city      text,
  _company   text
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
      state = v_state,
      city = v_city,
      company = v_company
  WHERE id = uid;
END;
$$;
REVOKE ALL ON FUNCTION public.update_my_mr_profile(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_my_mr_profile(text, text, text, text) TO authenticated;

-- 1d. update_my_mr_profile, old 5-argument signature: compatibility wrapper. The email is ignored.
-- remove after the new frontend is live
CREATE OR REPLACE FUNCTION public.update_my_mr_profile(
  _full_name text,
  _email     text,
  _state     text,
  _city      text,
  _company   text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.update_my_mr_profile(_full_name, _state, _city, _company);
END;
$$;
REVOKE ALL ON FUNCTION public.update_my_mr_profile(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_my_mr_profile(text, text, text, text, text) TO authenticated;

-- =====================================================================================================
-- 2. Doctor status for the MR panel
-- =====================================================================================================

-- The single place the status rule lives (used by get_my_mr_doctor_list). Internal: not callable from the API.
--   onboarding : onboarding not finished
--   paid       : Pro/Premium, plan_status 'active', plan_end still in the future (a plan set by a superadmin
--                without a payment counts as paid too)
--   expired    : not paid now, and had a paid plan before: any captured plan payment (test ones included), or a
--                Pro/Premium plan whose end date has passed
--   unpaid     : everything else (free trial running, or trial ended)
CREATE OR REPLACE FUNCTION public._mr_doctor_status(
  _onboarded boolean,
  _tier text,
  _plan_status text,
  _plan_end timestamptz,
  _had_payment boolean
)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN NOT COALESCE(_onboarded, false) THEN 'onboarding'
    WHEN _tier IN ('pro', 'premium') AND _plan_status = 'active' AND _plan_end > now() THEN 'paid'
    WHEN COALESCE(_had_payment, false)
         OR (_tier IN ('pro', 'premium') AND _plan_end IS NOT NULL AND _plan_end <= now()) THEN 'expired'
    ELSE 'unpaid'
  END;
$$;
REVOKE ALL ON FUNCTION public._mr_doctor_status(boolean, text, text, timestamptz, boolean) FROM PUBLIC, anon, authenticated;

-- The columns change, so the old function has to be dropped first (CREATE OR REPLACE cannot change them).
DROP FUNCTION IF EXISTS public.get_my_mr_doctor_list();

CREATE FUNCTION public.get_my_mr_doctor_list()
RETURNS TABLE (
  doctor_id uuid,
  full_name text,
  specialization text,
  city text,
  clinic_name text,
  phone text,
  signed_up_at timestamptz,
  onboarding_status text,
  plan_status text,
  cycles_done integer,
  max_cycles integer,
  earned numeric,
  -- new
  status text,
  is_test boolean,
  plan_tier text,
  plan_billing_period text,
  plan_end timestamptz,
  trial_end timestamptz,
  trial_active boolean,
  trial_days_left integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  v_max integer;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '28000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mr_profiles WHERE id = uid) THEN
    RAISE EXCEPTION 'NOT_AN_MR' USING ERRCODE = '42501';
  END IF;
  SELECT r.max_cycles INTO v_max FROM public.effective_mr_rates(uid) r;

  RETURN QUERY
  SELECT
    q.id,
    q.full_name,
    q.specialization,
    q.city,
    q.clinic_name,
    q.phone,
    q.created_at,
    q.onboarding_status,
    q.old_plan_status,
    q.cycles_done,
    v_max,
    q.earned,
    q.status,
    -- 'paid' with the latest captured plan payment made in test mode: shown as "Paid (test)"
    (q.status = 'paid' AND COALESCE(q.last_mock, false)),
    CASE WHEN q.plan_tier IN ('pro', 'premium') THEN q.plan_tier END,
    CASE WHEN q.plan_tier IN ('pro', 'premium')
         THEN CASE WHEN COALESCE(q.billing, 'monthly') = 'annual' THEN 'yearly' ELSE 'monthly' END END,
    q.plan_end,
    q.trial_end,
    q.trial_active,
    CASE WHEN q.trial_active AND q.trial_end IS NOT NULL
         THEN GREATEST(1, ceil(extract(epoch FROM (q.trial_end - now())) / 86400.0))::integer END
  FROM (
    SELECT
      p.id,
      p.full_name::text AS full_name,
      p.specialization::text AS specialization,
      p.city::text AS city,
      p.clinic_name::text AS clinic_name,
      COALESCE(NULLIF(btrim(p.phone), ''), NULLIF(btrim(u.phone), ''), NULLIF(btrim(u.raw_user_meta_data->>'phone'), ''))::text AS phone,
      p.created_at,
      CASE WHEN COALESCE(p.onboarding_completed, false) THEN 'live' ELSE 'onboarding' END AS onboarding_status,
      CASE
        WHEN p.plan_tier IN ('pro', 'premium') AND p.plan_status = 'active' AND p.plan_end > now() THEN 'paying'
        WHEN p.plan_status = 'trial' AND (p.trial_end IS NULL OR p.trial_end > now()) THEN 'trial'
        ELSE 'expired'
      END AS old_plan_status,
      (SELECT count(*)::integer FROM public.mr_commissions c
        WHERE c.mr_id = uid AND c.doctor_id = p.id AND c.status <> 'reversed') AS cycles_done,
      COALESCE((SELECT sum(c.commission) FROM public.mr_commissions c
                 WHERE c.mr_id = uid AND c.doctor_id = p.id AND c.status IN ('pending', 'approved', 'paid')), 0) AS earned,
      public._mr_doctor_status(COALESCE(p.onboarding_completed, false), p.plan_tier::text, p.plan_status::text,
                               p.plan_end, pay.n > 0) AS status,
      pay.last_mock,
      p.plan_tier::text AS plan_tier,
      p.plan_billing_period::text AS billing,
      p.plan_end,
      p.trial_end,
      (p.plan_status::text = 'trial' AND (p.trial_end IS NULL OR p.trial_end > now())) AS trial_active
    FROM public.profiles p
    LEFT JOIN auth.users u ON u.id = p.id
    LEFT JOIN LATERAL (
      SELECT count(*) AS n,
             (array_agg(pp.is_mock ORDER BY pp.updated_at DESC))[1] AS last_mock
      FROM public.plan_upgrade_payments pp
      WHERE pp.doctor_id = p.id AND pp.kind = 'plan' AND pp.status = 'captured'
    ) pay ON true
    WHERE p.referred_by_mr_id = uid
    ORDER BY p.created_at DESC
    LIMIT 1000
  ) q
  ORDER BY q.created_at DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.get_my_mr_doctor_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_mr_doctor_list() TO authenticated;

NOTIFY pgrst, 'reload schema';

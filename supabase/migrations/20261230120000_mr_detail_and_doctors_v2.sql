-- Super Admin MR detail page: the full MR details + totals, and the full referred-doctors list.
--
--   * admin_get_mr_detail(_mr_id): one row with the MR's own fields (incl. onboarding yes/no, payout verified, last
--     sign-in from auth.users) and the totals. Totals use the same definitions as admin_mr_summary():
--       doctors_linked = profiles with referred_by_mr_id = the MR
--       paid_doctors   = linked doctors with at least one non-reversed commission row
--       earned = pending + approved + paid, pending = pending + approved, paid_out = paid
--   * admin_get_mr_doctors_v2(_mr_id): every doctor linked to the MR (up to 1000) with the fields the MR panel shows:
--     the status from _mr_doctor_status (same rules as the MR panel), plan, plan end, trial, and the commission earned
--     from that doctor (pending + approved + paid, as in get_my_mr_doctor_list).
--   Both need mr.view and return nothing about patients, appointments, invoices or Razorpay ids. Read only: commission
--   and payment logic are not touched. The older admin_get_mr_doctors stays as it is (the previous front end uses it).

CREATE OR REPLACE FUNCTION public.admin_get_mr_detail(_mr_id uuid)
RETURNS TABLE (
  id uuid,
  full_name text,
  phone text,
  mr_code text,
  state text,
  city text,
  company text,
  email text,
  status text,
  created_at timestamptz,
  onboarding_completed boolean,
  payout_verified boolean,
  last_sign_in_at timestamptz,
  doctors_linked integer,
  paid_doctors integer,
  earned numeric,
  pending numeric,
  paid_out numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT COALESCE(public.sa_has_permission((SELECT auth.uid()), 'mr.view'), false) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;

  RETURN QUERY
  SELECT m.id,
         m.full_name::text,
         m.phone::text,
         m.mr_code::text,
         m.state::text,
         m.city::text,
         m.company::text,
         m.email::text,
         m.status::text,
         m.created_at,
         COALESCE(m.onboarding_completed, false),
         COALESCE(m.payout_verified, false),
         u.last_sign_in_at,
         (SELECT count(*)::integer FROM public.profiles p WHERE p.referred_by_mr_id = m.id),
         (SELECT count(DISTINCT c.doctor_id)::integer FROM public.mr_commissions c
           WHERE c.mr_id = m.id AND c.status <> 'reversed' AND c.doctor_id IS NOT NULL),
         COALESCE((SELECT sum(c.commission) FROM public.mr_commissions c
                    WHERE c.mr_id = m.id AND c.status IN ('pending', 'approved', 'paid')), 0),
         COALESCE((SELECT sum(c.commission) FROM public.mr_commissions c
                    WHERE c.mr_id = m.id AND c.status IN ('pending', 'approved')), 0),
         COALESCE((SELECT sum(c.commission) FROM public.mr_commissions c
                    WHERE c.mr_id = m.id AND c.status = 'paid'), 0)
  FROM public.mr_profiles m
  LEFT JOIN auth.users u ON u.id = m.id
  WHERE m.id = _mr_id;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_get_mr_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_mr_detail(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_get_mr_doctors_v2(_mr_id uuid)
RETURNS TABLE (
  doctor_id uuid,
  full_name text,
  specialization text,
  clinic_name text,
  city text,
  phone text,
  signed_up_at timestamptz,
  status text,
  is_test boolean,
  plan_tier text,
  plan_billing_period text,
  plan_end timestamptz,
  trial_active boolean,
  trial_days_left integer,
  earned numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT COALESCE(public.sa_has_permission((SELECT auth.uid()), 'mr.view'), false) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;

  RETURN QUERY
  SELECT
    q.id,
    q.full_name,
    q.specialization,
    q.clinic_name,
    q.city,
    q.phone,
    q.created_at,
    q.status,
    (q.status = 'paid' AND COALESCE(q.last_mock, false)),
    CASE WHEN q.plan_tier IN ('pro', 'premium') THEN q.plan_tier END,
    CASE WHEN q.plan_tier IN ('pro', 'premium')
         THEN CASE WHEN COALESCE(q.billing, 'monthly') = 'annual' THEN 'yearly' ELSE 'monthly' END END,
    q.plan_end,
    q.trial_active,
    CASE WHEN q.trial_active AND q.trial_end IS NOT NULL
         THEN GREATEST(1, ceil(extract(epoch FROM (q.trial_end - now())) / 86400.0))::integer END,
    q.earned
  FROM (
    SELECT
      p.id,
      p.full_name::text AS full_name,
      p.specialization::text AS specialization,
      p.clinic_name::text AS clinic_name,
      p.city::text AS city,
      COALESCE(NULLIF(btrim(p.phone), ''), NULLIF(btrim(u.phone), ''), NULLIF(btrim(u.raw_user_meta_data->>'phone'), ''))::text AS phone,
      p.created_at,
      public._mr_doctor_status(COALESCE(p.onboarding_completed, false), p.plan_tier::text, p.plan_status::text,
                               p.plan_end, pay.n > 0) AS status,
      pay.last_mock,
      p.plan_tier::text AS plan_tier,
      p.plan_billing_period::text AS billing,
      p.plan_end,
      p.trial_end,
      (p.plan_status::text = 'trial' AND (p.trial_end IS NULL OR p.trial_end > now())) AS trial_active,
      COALESCE((SELECT sum(c.commission) FROM public.mr_commissions c
                 WHERE c.mr_id = _mr_id AND c.doctor_id = p.id AND c.status IN ('pending', 'approved', 'paid')), 0) AS earned
    FROM public.profiles p
    LEFT JOIN auth.users u ON u.id = p.id
    LEFT JOIN LATERAL (
      SELECT count(*) AS n,
             (array_agg(pp.is_mock ORDER BY pp.updated_at DESC))[1] AS last_mock
      FROM public.plan_upgrade_payments pp
      WHERE pp.doctor_id = p.id AND pp.kind = 'plan' AND pp.status = 'captured'
    ) pay ON true
    WHERE p.referred_by_mr_id = _mr_id
    ORDER BY p.created_at DESC
    LIMIT 1000
  ) q
  ORDER BY q.created_at DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_get_mr_doctors_v2(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_mr_doctors_v2(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

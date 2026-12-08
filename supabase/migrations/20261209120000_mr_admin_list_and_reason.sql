-- Super Admin MR improvements: the MRs list summary, an MR's doctors, and a recorded reason for two actions.
--
--   * admin_mr_summary(): ONE call for the MRs list. Per MR: doctors linked, paid doctors, earned, pending, paid out.
--       doctors_linked = profiles with referred_by_mr_id = the MR
--       paid_doctors   = linked doctors with at least one non-reversed commission row
--       earned         = pending + approved + paid (lifetime; excludes reversed rows and not-yet-due annual slices)
--       pending        = pending + approved (money still owed)
--       paid_out       = paid
--     Read only. Needs mr.view. Commission and payment logic are not touched.
--   * admin_get_mr_doctors(_mr_id): the doctors linked to one MR (name, city, plan, status, signup date), so a
--     team member with only mr.view does not need read rights on the whole doctors table. Needs mr.view.
--   * admin_regenerate_mr_code(_mr_id, _reason) and admin_set_doctor_mr(_doctor_id, _mr_id, _reason): new overloads
--     that require a reason (5-500 characters) and call the existing functions unchanged, then add the reason to
--     the audit row those functions just wrote. The old 1- and 2-argument versions stay as they are.

-- 1. List summary -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_mr_summary()
RETURNS TABLE (
  mr_id uuid,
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
  WITH docs AS (
    SELECT p.referred_by_mr_id AS mr, count(*)::integer AS n
    FROM public.profiles p
    WHERE p.referred_by_mr_id IS NOT NULL
    GROUP BY p.referred_by_mr_id
  ),
  com AS (
    SELECT c.mr_id AS mr,
           count(DISTINCT c.doctor_id) FILTER (WHERE c.status <> 'reversed' AND c.doctor_id IS NOT NULL)::integer AS paid_docs,
           COALESCE(sum(c.commission) FILTER (WHERE c.status IN ('pending', 'approved', 'paid')), 0) AS earned,
           COALESCE(sum(c.commission) FILTER (WHERE c.status IN ('pending', 'approved')), 0) AS pending,
           COALESCE(sum(c.commission) FILTER (WHERE c.status = 'paid'), 0) AS paid_out
    FROM public.mr_commissions c
    WHERE c.mr_id IS NOT NULL
    GROUP BY c.mr_id
  )
  SELECT m.id,
         COALESCE(d.n, 0),
         COALESCE(k.paid_docs, 0),
         COALESCE(k.earned, 0),
         COALESCE(k.pending, 0),
         COALESCE(k.paid_out, 0)
  FROM public.mr_profiles m
  LEFT JOIN docs d ON d.mr = m.id
  LEFT JOIN com k ON k.mr = m.id;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_mr_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mr_summary() TO authenticated;

-- 2. One MR's doctors ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_get_mr_doctors(_mr_id uuid)
RETURNS TABLE (
  doctor_id uuid,
  full_name text,
  clinic_name text,
  city text,
  plan_tier text,
  plan_status text,
  onboarded boolean,
  signed_up_at timestamptz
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
  SELECT p.id, p.full_name, p.clinic_name, p.city, p.plan_tier, p.plan_status,
         COALESCE(p.onboarding_completed, false), p.created_at
  FROM public.profiles p
  WHERE p.referred_by_mr_id = _mr_id
  ORDER BY p.created_at DESC
  LIMIT 500;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_get_mr_doctors(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_mr_doctors(uuid) TO authenticated;

-- 3. Reason overloads -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_regenerate_mr_code(_mr_id uuid, _reason text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  v_reason text := btrim(COALESCE(_reason, ''));
  v_new text;
BEGIN
  IF NOT COALESCE(public.sa_has_permission(uid, 'mr.manage'), false) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF char_length(v_reason) < 5 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'Give a reason (5 to 500 characters)';
  END IF;

  v_new := public.admin_regenerate_mr_code(_mr_id);

  UPDATE public.admin_audit_log
  SET details = details || jsonb_build_object('reason', v_reason)
  WHERE id = (
    SELECT id FROM public.admin_audit_log
    WHERE admin_user_id = uid AND action = 'regenerate_mr_code' AND target_id = _mr_id
    ORDER BY created_at DESC, id DESC LIMIT 1
  );
  RETURN v_new;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_regenerate_mr_code(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_regenerate_mr_code(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_doctor_mr(_doctor_id uuid, _mr_id uuid, _reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  v_reason text := btrim(COALESCE(_reason, ''));
BEGIN
  IF NOT COALESCE(public.sa_has_permission(uid, 'mr.manage'), false) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF char_length(v_reason) < 5 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'Give a reason (5 to 500 characters)';
  END IF;
  -- A new owner must be able to take doctors: approved MRs only (unlinking, _mr_id NULL, is always allowed).
  IF _mr_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.mr_profiles WHERE id = _mr_id AND status = 'approved') THEN
    RAISE EXCEPTION 'Choose an approved MR';
  END IF;

  PERFORM public.admin_set_doctor_mr(_doctor_id, _mr_id);

  UPDATE public.admin_audit_log
  SET details = details || jsonb_build_object('reason', v_reason)
  WHERE id = (
    SELECT id FROM public.admin_audit_log
    WHERE admin_user_id = uid AND action = 'set_doctor_mr' AND target_id = _doctor_id
    ORDER BY created_at DESC, id DESC LIMIT 1
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_set_doctor_mr(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_doctor_mr(uuid, uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

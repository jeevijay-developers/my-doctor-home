-- Super Admin "Delete MR".
--
--   * Commission rows are accounting history, so deleting an MR must NOT delete them. mr_commissions.mr_id was
--     NOT NULL with ON DELETE NO ACTION (it blocked the delete). It becomes nullable with ON DELETE SET NULL,
--     and every row carries the MR's name and code as a snapshot (no phone: name + code + UTR are enough).
--     A row can only lose its MR if it has a name snapshot (CHECK).
--   * admin_prepare_mr_delete(): the numbers shown in the confirm dialog (read only, service role only).
--   * admin_delete_mr_data(): the data side of the delete, in ONE transaction: locks the MR, refuses while any
--     commission is scheduled / pending / approved, stamps the snapshots, deletes the mr_profiles row (CASCADE
--     removes mr_invites, mr_commission_overrides, support_tickets; SET NULL unlinks doctors) and writes the
--     admin_audit_log row. The edge function admin-delete-mr calls it, then deletes the auth user.
--   * Doctors and profiles rows are never deleted: profiles.referred_by_mr_id is already ON DELETE SET NULL.
--   * There is no MR-recruits-MR column in this schema, so there is no recruiter link to clear.
--
-- Deploy order: this migration, then the edge function admin-delete-mr, then the frontend.

-- 1. Snapshot columns ------------------------------------------------------------
ALTER TABLE public.mr_commissions
  ADD COLUMN IF NOT EXISTS mr_name_snapshot text,
  ADD COLUMN IF NOT EXISTS mr_code_snapshot text;

UPDATE public.mr_commissions c
SET mr_name_snapshot = m.full_name,
    mr_code_snapshot = m.mr_code
FROM public.mr_profiles m
WHERE m.id = c.mr_id
  AND (c.mr_name_snapshot IS NULL OR c.mr_code_snapshot IS NULL);

-- Every new row (and any row that still lacks one) gets the snapshot from the MR it belongs to.
CREATE OR REPLACE FUNCTION public.fill_mr_commission_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.mr_id IS NOT NULL AND (NEW.mr_name_snapshot IS NULL OR NEW.mr_code_snapshot IS NULL) THEN
    SELECT COALESCE(NEW.mr_name_snapshot, m.full_name), COALESCE(NEW.mr_code_snapshot, m.mr_code)
      INTO NEW.mr_name_snapshot, NEW.mr_code_snapshot
    FROM public.mr_profiles m WHERE m.id = NEW.mr_id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fill_mr_commission_snapshot() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_a0_mr_commission_snapshot ON public.mr_commissions;
CREATE TRIGGER trg_a0_mr_commission_snapshot
  BEFORE INSERT OR UPDATE ON public.mr_commissions
  FOR EACH ROW EXECUTE FUNCTION public.fill_mr_commission_snapshot();

-- 2. Keep the rows when the MR goes ----------------------------------------------
ALTER TABLE public.mr_commissions ALTER COLUMN mr_id DROP NOT NULL;
ALTER TABLE public.mr_commissions DROP CONSTRAINT IF EXISTS mr_commissions_mr_id_fkey;
ALTER TABLE public.mr_commissions
  ADD CONSTRAINT mr_commissions_mr_id_fkey
  FOREIGN KEY (mr_id) REFERENCES public.mr_profiles(id) ON DELETE SET NULL;

ALTER TABLE public.mr_commissions DROP CONSTRAINT IF EXISTS mr_commissions_owner_snapshot_check;
ALTER TABLE public.mr_commissions
  ADD CONSTRAINT mr_commissions_owner_snapshot_check
  CHECK (mr_id IS NOT NULL OR mr_name_snapshot IS NOT NULL);

-- 3. Dialog numbers ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_prepare_mr_delete(_mr_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  m public.mr_profiles%ROWTYPE;
BEGIN
  SELECT * INTO m FROM public.mr_profiles WHERE id = _mr_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'id', m.id,
    'full_name', m.full_name,
    'phone', m.phone,
    'mr_code', m.mr_code,
    'status', m.status,
    'linked_doctors', (SELECT count(*) FROM public.profiles WHERE referred_by_mr_id = m.id),
    'support_tickets', (SELECT count(*) FROM public.support_tickets WHERE mr_id = m.id),
    'invites', (SELECT count(*) FROM public.mr_invites WHERE mr_id = m.id),
    'paid_total', COALESCE((SELECT sum(commission) FROM public.mr_commissions WHERE mr_id = m.id AND status = 'paid'), 0),
    'unpaid_total', COALESCE((SELECT sum(commission) FROM public.mr_commissions
                               WHERE mr_id = m.id AND status IN ('scheduled', 'pending', 'approved')), 0),
    'unpaid_count', (SELECT count(*) FROM public.mr_commissions
                      WHERE mr_id = m.id AND status IN ('scheduled', 'pending', 'approved'))
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_prepare_mr_delete(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_prepare_mr_delete(uuid) TO service_role;

-- 4. The delete itself (one transaction) ---------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_delete_mr_data(_mr_id uuid, _caller uuid, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  m public.mr_profiles%ROWTYPE;
  v_doctors integer;
  v_tickets integer;
  v_invites integer;
  v_paid numeric;
  v_unpaid numeric;
  v_unpaid_n integer;
  v_kept integer;
BEGIN
  IF _caller IS NULL OR btrim(COALESCE(_reason, '')) = '' THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  -- Lock the MR row: a commission insert for this MR now waits for us (FK key-share lock).
  SELECT * INTO m FROM public.mr_profiles WHERE id = _mr_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MR_NOT_FOUND';
  END IF;

  SELECT COALESCE(sum(commission), 0), count(*) INTO v_unpaid, v_unpaid_n
  FROM public.mr_commissions WHERE mr_id = _mr_id AND status IN ('scheduled', 'pending', 'approved');
  IF v_unpaid_n > 0 THEN
    RAISE EXCEPTION 'UNPAID_COMMISSION' USING DETAIL = jsonb_build_object('amount', v_unpaid, 'count', v_unpaid_n)::text;
  END IF;

  SELECT count(*) INTO v_doctors FROM public.profiles WHERE referred_by_mr_id = _mr_id;
  SELECT count(*) INTO v_tickets FROM public.support_tickets WHERE mr_id = _mr_id;
  SELECT count(*) INTO v_invites FROM public.mr_invites WHERE mr_id = _mr_id;
  SELECT COALESCE(sum(commission), 0) INTO v_paid FROM public.mr_commissions WHERE mr_id = _mr_id AND status = 'paid';

  -- Whatever is left is paid or reversed: keep it, with the MR's name and code on the row.
  UPDATE public.mr_commissions
  SET mr_name_snapshot = COALESCE(mr_name_snapshot, m.full_name),
      mr_code_snapshot = COALESCE(mr_code_snapshot, m.mr_code)
  WHERE mr_id = _mr_id;
  GET DIAGNOSTICS v_kept = ROW_COUNT;

  -- CASCADE: mr_invites, mr_commission_overrides, support_tickets. SET NULL: profiles.referred_by_mr_id, mr_commissions.mr_id.
  DELETE FROM public.mr_profiles WHERE id = _mr_id;

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (_caller, 'delete_mr', 'mr_profiles', _mr_id, jsonb_build_object(
    'reason', btrim(_reason),
    'name', m.full_name,
    'phone', m.phone,
    'mr_code', m.mr_code,
    'status', m.status,
    'linked_doctors', v_doctors,
    'support_tickets', v_tickets,
    'invites', v_invites,
    'paid_total', v_paid,
    'commission_rows_kept', v_kept
  ));

  RETURN jsonb_build_object('linked_doctors', v_doctors, 'support_tickets', v_tickets, 'paid_total', v_paid, 'commission_rows_kept', v_kept);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_delete_mr_data(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_mr_data(uuid, uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';

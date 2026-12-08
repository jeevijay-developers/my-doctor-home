-- MR commission ledger, rates, payouts and the payment hook.
--
-- Design copied from the old Step 1 draft (mr-dashboard branch, never applied), rebuilt on top of current main.
-- Does NOT touch _apply_plan_upgrade_payment_core, settle_plan_payment, reverse_discounts_on_refund, claim_referral,
-- referrals_and_discounts tables or any payment/discount logic. The ONLY existing function replaced is the
-- apply_plan_upgrade_payment WRAPPER, where one fail-safe block is ADDED (section 7) after the settlement block.
--
-- Rules (all Super Admin editable, nothing hard-coded in the app):
--   * A doctor linked to an MR (profiles.referred_by_mr_id) who pays for a PLAN (captured, not mock, kind = 'plan';
--     seat payments never earn) earns the MR a % of the amount ACTUALLY paid (after any discount), with GST backed
--     out using mr_commission_gst_percent (default 0 = amount as paid).
--   * Cycles 1..tier1_cycles earn tier1_percent, the following ones up to max_cycles earn tier2_percent, after that 0.
--     Per-MR override (NULL = global). The rate used is STORED on every row, so later changes never touch past rows.
--   * An annual payment is split into annual_split_months slices; only slices that fall inside max_cycles earn
--     (slice 1 is pending now, the others are 'scheduled' and released month by month by a nightly job).
--   * Cycle numbers are COUNTED from the doctor's non-reversed rows for that MR, so a reversed cycle is re-used.
--   * Status flow: scheduled -> pending -> approved -> paid, or reversed. Super Admin approves and marks paid with a
--     UTR / reference. No money is moved by the app.
--   * A plan payment set to 'refunded' reverses its rows automatically; plan refunds are done by hand in Razorpay,
--     so Super Admin can also reverse a payment's commission manually (reason required, audit-logged).
--   * A suspended / rejected MR keeps earning on doctors who were already linked to them.
--   * Rates live in PRIVATE tables (platform_settings is publicly readable).

-- Safety: refuse to run if the wrapper structure this migration relies on is not what is live.
DO $$
BEGIN
  IF to_regprocedure('public._apply_plan_upgrade_payment_core(uuid,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Expected _apply_plan_upgrade_payment_core to exist (referrals_and_discounts wrapper not found)';
  END IF;
  IF to_regprocedure('public.settle_plan_payment(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Expected settle_plan_payment to exist';
  END IF;
  IF pg_get_functiondef('public.apply_plan_upgrade_payment(uuid,text,text)'::regprocedure)
       NOT LIKE '%_apply_plan_upgrade_payment_core%'
     OR pg_get_functiondef('public.apply_plan_upgrade_payment(uuid,text,text)'::regprocedure)
       NOT LIKE '%settle_plan_payment%' THEN
    RAISE EXCEPTION 'apply_plan_upgrade_payment is not the expected wrapper; refusing to replace it';
  END IF;
END $$;

-- =====================================================================================================
-- 1. Settings (private) + per-MR override
-- =====================================================================================================
CREATE TABLE IF NOT EXISTS public.mr_commission_settings (
  key text PRIMARY KEY CHECK (key IN (
    'mr_commission_tier1_cycles', 'mr_commission_tier1_percent', 'mr_commission_tier2_percent',
    'mr_commission_max_cycles', 'mr_commission_gst_percent', 'mr_annual_split_months',
    'mr_doctor_discount_percent', 'mr_doctor_discount_payments')),
  value numeric NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

ALTER TABLE public.mr_commission_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mr_commission_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mr_commission_settings TO authenticated;   -- still gated by the policy below

DROP POLICY IF EXISTS "Super Admin reads MR commission settings" ON public.mr_commission_settings;
CREATE POLICY "Super Admin reads MR commission settings" ON public.mr_commission_settings
  FOR SELECT USING (COALESCE((SELECT public.sa_has_permission((SELECT auth.uid()), 'mr.manage')), false));

INSERT INTO public.mr_commission_settings (key, value)
VALUES
  ('mr_commission_tier1_cycles',  3),     -- cycles 1..N use the tier 1 rate
  ('mr_commission_tier1_percent', 15),
  ('mr_commission_tier2_percent', 8.2),   -- cycles N+1..max use the tier 2 rate
  ('mr_commission_max_cycles',    5),     -- nothing is earned after this cycle
  ('mr_commission_gst_percent',   0),     -- % backed out of the payment before commission (0 = amount as paid)
  ('mr_annual_split_months',      12),    -- an annual payment is split into this many slices
  ('mr_doctor_discount_percent',   5),     -- % off for a doctor linked to an MR (applied in plan_discount_quote)
  ('mr_doctor_discount_payments',  5)      -- ... on the doctor's first N real (non-mock) captured plan payments; 0 = off
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.validate_mr_commission_setting()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.key IN ('mr_commission_tier1_percent', 'mr_commission_tier2_percent') THEN
    IF NEW.value < 0 OR NEW.value > 100 THEN RAISE EXCEPTION '% must be between 0 and 100', NEW.key USING ERRCODE = '22023'; END IF;
  ELSIF NEW.key = 'mr_commission_gst_percent' THEN
    IF NEW.value < 0 OR NEW.value > 50 THEN RAISE EXCEPTION '% must be between 0 and 50', NEW.key USING ERRCODE = '22023'; END IF;
  ELSIF NEW.key IN ('mr_commission_tier1_cycles', 'mr_commission_max_cycles') THEN
    IF NEW.value < 1 OR NEW.value > 60 OR NEW.value <> trunc(NEW.value) THEN RAISE EXCEPTION '% must be a whole number from 1 to 60', NEW.key USING ERRCODE = '22023'; END IF;
  ELSIF NEW.key = 'mr_doctor_discount_percent' THEN
    IF NEW.value < 0 OR NEW.value > 50 THEN RAISE EXCEPTION '% must be between 0 and 50', NEW.key USING ERRCODE = '22023'; END IF;
  ELSIF NEW.key = 'mr_doctor_discount_payments' THEN
    IF NEW.value < 0 OR NEW.value > 60 OR NEW.value <> trunc(NEW.value) THEN RAISE EXCEPTION '% must be a whole number from 0 to 60', NEW.key USING ERRCODE = '22023'; END IF;
  ELSIF NEW.key = 'mr_annual_split_months' THEN
    IF NEW.value < 1 OR NEW.value > 36 OR NEW.value <> trunc(NEW.value) THEN RAISE EXCEPTION '% must be a whole number from 1 to 36', NEW.key USING ERRCODE = '22023'; END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_mr_commission_setting ON public.mr_commission_settings;
CREATE TRIGGER trg_validate_mr_commission_setting
  BEFORE INSERT OR UPDATE ON public.mr_commission_settings
  FOR EACH ROW EXECUTE FUNCTION public.validate_mr_commission_setting();

-- Server-side read of one setting; the fallback only applies if a row was deleted.
CREATE OR REPLACE FUNCTION public.mr_setting_num(_key text, _fallback numeric)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT value FROM public.mr_commission_settings WHERE key = _key), _fallback)
$$;
REVOKE ALL ON FUNCTION public.mr_setting_num(text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mr_setting_num(text, numeric) TO service_role;

-- Per-MR override. A NULL column means "use the global value". The reason for the last change is kept on the row.
CREATE TABLE IF NOT EXISTS public.mr_commission_overrides (
  mr_id uuid PRIMARY KEY REFERENCES public.mr_profiles(id) ON DELETE CASCADE,
  tier1_percent numeric(5, 2) CHECK (tier1_percent IS NULL OR (tier1_percent >= 0 AND tier1_percent <= 100)),
  tier2_percent numeric(5, 2) CHECK (tier2_percent IS NULL OR (tier2_percent >= 0 AND tier2_percent <= 100)),
  max_cycles integer CHECK (max_cycles IS NULL OR (max_cycles >= 1 AND max_cycles <= 60)),
  reason text,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.mr_commission_overrides ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mr_commission_overrides FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mr_commission_overrides TO authenticated;   -- still gated by the policy below

DROP POLICY IF EXISTS "Super Admin reads MR commission overrides" ON public.mr_commission_overrides;
CREATE POLICY "Super Admin reads MR commission overrides" ON public.mr_commission_overrides
  FOR SELECT USING (COALESCE((SELECT public.sa_has_permission((SELECT auth.uid()), 'mr.manage')), false));

-- The rates that apply to one MR right now: their override where set, otherwise the global value.
CREATE OR REPLACE FUNCTION public.effective_mr_rates(_mr_id uuid)
RETURNS TABLE (tier1_cycles integer, tier1_percent numeric, tier2_percent numeric, max_cycles integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.mr_setting_num('mr_commission_tier1_cycles', 3)::integer,
    COALESCE(o.tier1_percent, public.mr_setting_num('mr_commission_tier1_percent', 15)),
    COALESCE(o.tier2_percent, public.mr_setting_num('mr_commission_tier2_percent', 8.2)),
    COALESCE(o.max_cycles, public.mr_setting_num('mr_commission_max_cycles', 5)::integer)
  FROM (SELECT 1) s
  LEFT JOIN public.mr_commission_overrides o ON o.mr_id = _mr_id
$$;
REVOKE ALL ON FUNCTION public.effective_mr_rates(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.effective_mr_rates(uuid) TO service_role;

-- What the MR dashboard shows: ONLY the caller's own effective rates. Nothing for anyone who is not an MR;
-- no GST, no other MR, and it does not say whether a value is a custom override.
CREATE OR REPLACE FUNCTION public.get_my_commission_rates()
RETURNS TABLE (tier1_cycles integer, tier1_percent numeric, tier2_percent numeric, max_cycles integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT r.tier1_cycles, r.tier1_percent, r.tier2_percent, r.max_cycles
  FROM public.effective_mr_rates((SELECT auth.uid())) r
  WHERE EXISTS (SELECT 1 FROM public.mr_profiles WHERE id = (SELECT auth.uid()))
$$;
REVOKE ALL ON FUNCTION public.get_my_commission_rates() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_commission_rates() TO authenticated;

-- Super Admin saves any subset of the eight keys (commission rates and the doctor MR discount) in one all-or-nothing call, audit-logged (old -> new).
CREATE OR REPLACE FUNCTION public.set_mr_commission_settings(_values jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  k text;
  v jsonb;
  v_old jsonb;
  v_changes jsonb := '{}'::jsonb;
BEGIN
  IF NOT COALESCE(public.sa_has_permission(uid, 'mr.manage'), false) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF _values IS NULL OR jsonb_typeof(_values) <> 'object' OR _values = '{}'::jsonb THEN
    RAISE EXCEPTION 'No settings given';
  END IF;

  FOR k, v IN SELECT * FROM jsonb_each(_values) LOOP
    IF jsonb_typeof(v) <> 'number' THEN
      RAISE EXCEPTION '% must be a number', k USING ERRCODE = '22023';
    END IF;
    SELECT to_jsonb(value) INTO v_old FROM public.mr_commission_settings WHERE key = k FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown setting %', k USING ERRCODE = '22023'; END IF;
    UPDATE public.mr_commission_settings
    SET value = (v #>> '{}')::numeric, updated_by = uid
    WHERE key = k;   -- the trigger range-checks it; any failure rolls the whole call back
    v_changes := v_changes || jsonb_build_object(k, jsonb_build_object('from', v_old, 'to', v));
  END LOOP;

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (uid, 'set_mr_commission_settings', 'mr_commission_settings', NULL, v_changes);
END;
$$;
REVOKE ALL ON FUNCTION public.set_mr_commission_settings(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_mr_commission_settings(jsonb) TO authenticated;

-- Super Admin sets (or clears) one MR's override. All three values are sent every time: NULL = use the global
-- value; all three NULL removes the override. A reason is required and the change is audit-logged (old -> new).
CREATE OR REPLACE FUNCTION public.set_mr_commission_override(
  _mr_id uuid, _tier1_percent numeric, _tier2_percent numeric, _max_cycles integer, _reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  v_old jsonb;
BEGIN
  IF NOT COALESCE(public.sa_has_permission(uid, 'mr.manage'), false) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF length(btrim(COALESCE(_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'A reason is required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mr_profiles WHERE id = _mr_id) THEN
    RAISE EXCEPTION 'MR not found';
  END IF;
  IF _tier1_percent < 0 OR _tier1_percent > 100 OR _tier2_percent < 0 OR _tier2_percent > 100 THEN
    RAISE EXCEPTION 'Percentages must be between 0 and 100' USING ERRCODE = '22023';
  END IF;
  IF _max_cycles < 1 OR _max_cycles > 60 THEN
    RAISE EXCEPTION 'Max cycles must be a whole number from 1 to 60' USING ERRCODE = '22023';
  END IF;

  SELECT to_jsonb(o) - 'mr_id' - 'updated_by' - 'updated_at' INTO v_old
  FROM public.mr_commission_overrides o WHERE o.mr_id = _mr_id FOR UPDATE;

  IF _tier1_percent IS NULL AND _tier2_percent IS NULL AND _max_cycles IS NULL THEN
    DELETE FROM public.mr_commission_overrides WHERE mr_id = _mr_id;
  ELSE
    INSERT INTO public.mr_commission_overrides (mr_id, tier1_percent, tier2_percent, max_cycles, reason, updated_by, updated_at)
    VALUES (_mr_id, _tier1_percent, _tier2_percent, _max_cycles, btrim(_reason), uid, now())
    ON CONFLICT (mr_id) DO UPDATE
      SET tier1_percent = EXCLUDED.tier1_percent,
          tier2_percent = EXCLUDED.tier2_percent,
          max_cycles = EXCLUDED.max_cycles,
          reason = EXCLUDED.reason,
          updated_by = EXCLUDED.updated_by,
          updated_at = now();
  END IF;

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (uid, 'set_mr_commission_override', 'mr_commission_overrides', _mr_id,
    jsonb_build_object(
      'from', COALESCE(v_old, '{}'::jsonb),
      'to', jsonb_build_object('tier1_percent', _tier1_percent, 'tier2_percent', _tier2_percent, 'max_cycles', _max_cycles),
      'reason', btrim(_reason)));
END;
$$;
REVOKE ALL ON FUNCTION public.set_mr_commission_override(uuid, numeric, numeric, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_mr_commission_override(uuid, numeric, numeric, integer, text) TO authenticated;

-- =====================================================================================================
-- 2. Ledger
-- =====================================================================================================
CREATE TABLE IF NOT EXISTS public.mr_commissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mr_id uuid NOT NULL REFERENCES public.mr_profiles(id),
  -- Money records outlive the doctor / payment rows: deleting either only blanks the link.
  doctor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  doctor_label text,
  payment_id uuid REFERENCES public.plan_upgrade_payments(id) ON DELETE SET NULL,
  slice_no integer NOT NULL DEFAULT 1 CHECK (slice_no >= 1),
  slices_total integer NOT NULL DEFAULT 1 CHECK (slices_total >= 1),
  billing_period text NOT NULL DEFAULT 'monthly' CHECK (billing_period IN ('monthly', 'annual')),
  cycle_no integer NOT NULL CHECK (cycle_no >= 1),
  gross_amount numeric(12, 2) NOT NULL,            -- the whole payment as charged (what the doctor paid)
  gst_percent numeric(5, 2) NOT NULL,              -- GST backed out when this row was written
  base_amount numeric(12, 2) NOT NULL,             -- this slice, ex-GST
  rate numeric(5, 2) NOT NULL CHECK (rate >= 0 AND rate <= 100),   -- STORED: later rate changes never touch it
  commission numeric(12, 2) NOT NULL CHECK (commission >= 0),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('scheduled', 'pending', 'approved', 'paid', 'reversed')),
  due_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  approved_by uuid,
  paid_at timestamptz,
  paid_by uuid,
  payment_reference text,                          -- UTR / transfer reference entered by Super Admin
  reversed_at timestamptz,
  reversed_by uuid,                                -- NULL = automatic (refund)
  reversed_from_status text,
  reverse_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_mr_commissions_payment_slice UNIQUE (payment_id, slice_no)
);

CREATE INDEX IF NOT EXISTS idx_mr_commissions_mr_due ON public.mr_commissions(mr_id, due_at);
CREATE INDEX IF NOT EXISTS idx_mr_commissions_doctor ON public.mr_commissions(doctor_id);
CREATE INDEX IF NOT EXISTS idx_mr_commissions_status ON public.mr_commissions(status);
CREATE INDEX IF NOT EXISTS idx_mr_commissions_scheduled ON public.mr_commissions(due_at) WHERE status = 'scheduled';

DROP TRIGGER IF EXISTS update_mr_commissions_updated_at ON public.mr_commissions;
CREATE TRIGGER update_mr_commissions_updated_at BEFORE UPDATE ON public.mr_commissions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.mr_commissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mr_commissions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mr_commissions TO authenticated;   -- still gated by the policy below

-- Only the Super Admin team reads the table directly. An MR reads their own figures through the RPCs in section 6,
-- which never return payment ids or anything from Razorpay.
DROP POLICY IF EXISTS "Team reads commissions" ON public.mr_commissions;
CREATE POLICY "Team reads commissions" ON public.mr_commissions
  FOR SELECT USING (COALESCE((SELECT public.sa_has_permission((SELECT auth.uid()), 'mr.view')), false));

-- Which payments have been looked at, so a payment that legitimately earned nothing (no MR, or past max cycles) is
-- never picked up again by the sweep after a later reversal frees a cycle.
CREATE TABLE IF NOT EXISTS public.mr_commission_checked (
  payment_id uuid PRIMARY KEY REFERENCES public.plan_upgrade_payments(id) ON DELETE CASCADE,
  checked_at timestamptz NOT NULL DEFAULT now(),
  rows_written integer NOT NULL DEFAULT 0
);
ALTER TABLE public.mr_commission_checked ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mr_commission_checked FROM PUBLIC, anon, authenticated;

-- =====================================================================================================
-- 3. Writing the ledger
-- =====================================================================================================
-- Records the commission slices of one captured plan payment. Idempotent: a payment that was already looked at is
-- skipped, and (payment_id, slice_no) is unique. Returns the number of rows written. Raises nothing for a payment
-- that simply does not qualify.
CREATE OR REPLACE FUNCTION public.record_mr_commission(_payment_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  pay public.plan_upgrade_payments%ROWTYPE;
  v_mr uuid;
  v_label text;
  v_gst numeric := public.mr_setting_num('mr_commission_gst_percent', 0);
  v_tier1_cycles integer;   -- these four come from effective_mr_rates(v_mr): the MR's override, else global
  v_rate1 numeric;
  v_rate2 numeric;
  v_max integer;
  v_split integer := public.mr_setting_num('mr_annual_split_months', 12)::integer;
  v_slices integer;
  v_done integer;
  v_total numeric;
  v_slice_base numeric;
  v_cycle integer;
  v_rate numeric;
  v_written integer := 0;
  k integer;
BEGIN
  SELECT * INTO pay FROM public.plan_upgrade_payments WHERE id = _payment_id;
  IF NOT FOUND
     OR pay.status <> 'captured'
     OR pay.kind IS DISTINCT FROM 'plan'
     OR COALESCE(pay.is_mock, false)
     OR COALESCE(pay.amount, 0) <= 0 THEN
    RETURN 0;
  END IF;

  IF EXISTS (SELECT 1 FROM public.mr_commission_checked WHERE payment_id = pay.id)
     OR EXISTS (SELECT 1 FROM public.mr_commissions WHERE payment_id = pay.id) THEN
    RETURN 0;
  END IF;

  -- Serialise per doctor so two payments of the same doctor cannot take the same cycle numbers.
  SELECT p.referred_by_mr_id, COALESCE(NULLIF(btrim(p.clinic_name), ''), NULLIF(btrim(p.full_name), ''))
    INTO v_mr, v_label
  FROM public.profiles p WHERE p.id = pay.doctor_id FOR UPDATE;

  IF v_mr IS NULL OR NOT EXISTS (SELECT 1 FROM public.mr_profiles WHERE id = v_mr) THEN
    INSERT INTO public.mr_commission_checked (payment_id, rows_written) VALUES (pay.id, 0) ON CONFLICT DO NOTHING;
    RETURN 0;
  END IF;

  SELECT r.tier1_cycles, r.tier1_percent, r.tier2_percent, r.max_cycles
    INTO v_tier1_cycles, v_rate1, v_rate2, v_max
  FROM public.effective_mr_rates(v_mr) r;

  v_slices := CASE WHEN COALESCE(pay.billing_period, 'monthly') = 'annual' THEN GREATEST(v_split, 1) ELSE 1 END;

  -- Cycles are COUNTED from this doctor's existing non-reversed rows for this MR (a reversed cycle is re-used).
  SELECT count(*) INTO v_done
  FROM public.mr_commissions
  WHERE mr_id = v_mr AND doctor_id = pay.doctor_id AND status <> 'reversed';

  v_total := round(pay.amount / (1 + v_gst / 100), 2);
  v_slice_base := round(v_total / v_slices, 2);

  FOR k IN 1..v_slices LOOP
    v_cycle := v_done + k;
    EXIT WHEN v_cycle > v_max;
    v_rate := CASE WHEN v_cycle <= v_tier1_cycles THEN v_rate1 ELSE v_rate2 END;

    INSERT INTO public.mr_commissions (
      mr_id, doctor_id, doctor_label, payment_id, slice_no, slices_total, billing_period, cycle_no,
      gross_amount, gst_percent, base_amount, rate, commission, status, due_at
    ) VALUES (
      v_mr, pay.doctor_id, v_label, pay.id, k, v_slices, COALESCE(pay.billing_period, 'monthly'), v_cycle,
      pay.amount, v_gst, v_slice_base, v_rate, round(v_slice_base * v_rate / 100, 2),
      CASE WHEN k = 1 THEN 'pending' ELSE 'scheduled' END,
      CASE WHEN k = 1 THEN now() ELSE now() + make_interval(months => k - 1) END
    )
    ON CONFLICT (payment_id, slice_no) DO NOTHING;
    v_written := v_written + 1;
  END LOOP;

  INSERT INTO public.mr_commission_checked (payment_id, rows_written) VALUES (pay.id, v_written) ON CONFLICT DO NOTHING;
  RETURN v_written;
END;
$$;
REVOKE ALL ON FUNCTION public.record_mr_commission(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_mr_commission(uuid) TO service_role;

-- Annual slices are released as they fall due.
CREATE OR REPLACE FUNCTION public.release_due_mr_commissions()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n integer;
BEGIN
  UPDATE public.mr_commissions
  SET status = 'pending'
  WHERE status = 'scheduled' AND due_at <= now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.release_due_mr_commissions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_due_mr_commissions() TO service_role;

-- Nightly sweep: a captured plan payment of the last 7 days that was never looked at (the hook failed, or the
-- payment was applied before this migration) is recorded now, oldest first so cycle numbers stay in order. A failure
-- on one payment is logged and does not stop the others.
CREATE OR REPLACE FUNCTION public.sweep_mr_commissions()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  n integer := 0;
BEGIN
  FOR r IN
    SELECT p.id
    FROM public.plan_upgrade_payments p
    JOIN public.profiles d ON d.id = p.doctor_id AND d.referred_by_mr_id IS NOT NULL
    WHERE p.status = 'captured' AND p.kind = 'plan'
      AND NOT COALESCE(p.is_mock, false) AND COALESCE(p.amount, 0) > 0
      AND p.updated_at > now() - interval '7 days'
      AND NOT EXISTS (SELECT 1 FROM public.mr_commission_checked c WHERE c.payment_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM public.mr_commissions m WHERE m.payment_id = p.id)
    ORDER BY p.updated_at, p.id
  LOOP
    BEGIN
      n := n + public.record_mr_commission(r.id);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
      VALUES (NULL, 'mr_commission_sweep_failed', 'plan_upgrade_payments', r.id, jsonb_build_object('error', SQLERRM));
    END;
  END LOOP;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.sweep_mr_commissions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sweep_mr_commissions() TO service_role;

DO $$
BEGIN
  PERFORM cron.unschedule('mr-commission-nightly')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'mr-commission-nightly');
  PERFORM cron.schedule('mr-commission-nightly', '20 0 * * *',
    'SELECT public.release_due_mr_commissions(); SELECT public.sweep_mr_commissions();');
END $$;

-- =====================================================================================================
-- 4. Reversal on refund (automatic) and by hand (Super Admin)
-- =====================================================================================================
-- A plan payment marked refunded reverses every non-reversed slice of it (paid ones too: the original status is
-- kept in reversed_from_status so a clawback is visible). Fail-safe: it can never block the refund update itself.
CREATE OR REPLACE FUNCTION public.reverse_mr_commissions_on_refund()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  BEGIN
    UPDATE public.mr_commissions
    SET reversed_from_status = status, status = 'reversed', reversed_at = now(),
        reverse_reason = 'Plan payment refunded'
    WHERE payment_id = NEW.id AND status <> 'reversed';
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
    VALUES (NULL, 'mr_commission_reverse_on_refund_failed', 'plan_upgrade_payments', NEW.id, jsonb_build_object('error', SQLERRM));
  END;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reverse_mr_commissions_on_refund() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_mr_commission_reverse_on_refund ON public.plan_upgrade_payments;
CREATE TRIGGER trg_mr_commission_reverse_on_refund
  AFTER UPDATE OF status ON public.plan_upgrade_payments
  FOR EACH ROW
  WHEN (NEW.status = 'refunded' AND OLD.status IS DISTINCT FROM 'refunded')
  EXECUTE FUNCTION public.reverse_mr_commissions_on_refund();

-- Plan refunds are made by hand in Razorpay, so a Super Admin can reverse a payment's commission explicitly.
CREATE OR REPLACE FUNCTION public.reverse_mr_commission(_payment_id uuid, _reason text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  n integer;
BEGIN
  IF NOT COALESCE(public.sa_has_permission(uid, 'mr.manage'), false) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF length(btrim(COALESCE(_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'A reason is required';
  END IF;

  UPDATE public.mr_commissions
  SET reversed_from_status = status, status = 'reversed', reversed_at = now(), reversed_by = uid,
      reverse_reason = btrim(_reason)
  WHERE payment_id = _payment_id AND status <> 'reversed';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'No open commission for this payment'; END IF;

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (uid, 'reverse_mr_commission', 'plan_upgrade_payments', _payment_id,
    jsonb_build_object('rows', n, 'reason', btrim(_reason)));
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.reverse_mr_commission(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reverse_mr_commission(uuid, text) TO authenticated;

-- =====================================================================================================
-- 5. Payouts: approve, then mark paid with a reference (no automatic transfer)
-- =====================================================================================================
-- pending -> approved. Rows in any other status are skipped; returns how many were approved.
CREATE OR REPLACE FUNCTION public.approve_mr_commissions(_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  n integer;
BEGIN
  IF NOT COALESCE(public.sa_has_permission(uid, 'mr.manage'), false) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF _ids IS NULL OR cardinality(_ids) = 0 OR cardinality(_ids) > 500 THEN
    RAISE EXCEPTION 'Choose between 1 and 500 commissions';
  END IF;

  UPDATE public.mr_commissions
  SET status = 'approved', approved_at = now(), approved_by = uid
  WHERE id = ANY (_ids) AND status = 'pending';
  GET DIAGNOSTICS n = ROW_COUNT;

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (uid, 'approve_mr_commissions', 'mr_commissions', NULL,
    jsonb_build_object('requested', cardinality(_ids), 'approved', n, 'ids', to_jsonb(_ids)));
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.approve_mr_commissions(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_mr_commissions(uuid[]) TO authenticated;

-- approved -> paid, with the transfer reference (UTR) the Super Admin made outside the app.
CREATE OR REPLACE FUNCTION public.mark_mr_commissions_paid(_ids uuid[], _reference text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  n integer;
BEGIN
  IF NOT COALESCE(public.sa_has_permission(uid, 'mr.manage'), false) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF length(btrim(COALESCE(_reference, ''))) < 4 OR length(btrim(_reference)) > 100 THEN
    RAISE EXCEPTION 'A payment reference (UTR) of 4 to 100 characters is required';
  END IF;
  IF _ids IS NULL OR cardinality(_ids) = 0 OR cardinality(_ids) > 500 THEN
    RAISE EXCEPTION 'Choose between 1 and 500 commissions';
  END IF;

  UPDATE public.mr_commissions
  SET status = 'paid', paid_at = now(), paid_by = uid, payment_reference = btrim(_reference)
  WHERE id = ANY (_ids) AND status = 'approved';
  GET DIAGNOSTICS n = ROW_COUNT;

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (uid, 'mark_mr_commissions_paid', 'mr_commissions', NULL,
    jsonb_build_object('requested', cardinality(_ids), 'paid', n, 'reference', btrim(_reference), 'ids', to_jsonb(_ids)));
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_mr_commissions_paid(uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_mr_commissions_paid(uuid[], text) TO authenticated;

-- =====================================================================================================
-- 6. What the MR sees (own rows only; never payment ids, Razorpay data, invoices, patients or revenue)
-- =====================================================================================================
-- Month = IST calendar month of the row's due date ('YYYY-MM', default this month).
--   earned   = pending + approved + paid        (money the MR has earned, whether or not yet paid out)
--   pending  = pending + approved               (earned, not yet paid out)
--   paid     = paid
--   reversed = reversed
-- Scheduled (future annual) slices are in none of these until they fall due.
CREATE OR REPLACE FUNCTION public.get_my_commission_summary(_month text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  v_month text := COALESCE(NULLIF(btrim(_month), ''), to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM'));
  v_from timestamptz;
  v_to timestamptz;
  v_max integer;
  v_result jsonb;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '28000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mr_profiles WHERE id = uid) THEN
    RAISE EXCEPTION 'NOT_AN_MR' USING ERRCODE = '42501';
  END IF;
  IF v_month !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Month must look like 2026-12' USING ERRCODE = '22023';
  END IF;

  v_from := (v_month || '-01')::date::timestamp AT TIME ZONE 'Asia/Kolkata';
  v_to := ((v_month || '-01')::date + interval '1 month')::timestamp AT TIME ZONE 'Asia/Kolkata';
  SELECT max_cycles INTO v_max FROM public.effective_mr_rates(uid);

  SELECT jsonb_build_object(
    'month', v_month,
    'totals', (
      SELECT jsonb_build_object(
        'earned',   COALESCE(sum(commission) FILTER (WHERE status IN ('pending', 'approved', 'paid')), 0),
        'pending',  COALESCE(sum(commission) FILTER (WHERE status IN ('pending', 'approved')), 0),
        'paid',     COALESCE(sum(commission) FILTER (WHERE status = 'paid'), 0),
        'reversed', COALESCE(sum(commission) FILTER (WHERE status = 'reversed'), 0))
      FROM public.mr_commissions WHERE mr_id = uid AND due_at >= v_from AND due_at < v_to),
    'lifetime', (
      SELECT jsonb_build_object(
        'earned',   COALESCE(sum(commission) FILTER (WHERE status IN ('pending', 'approved', 'paid')), 0),
        'pending',  COALESCE(sum(commission) FILTER (WHERE status IN ('pending', 'approved')), 0),
        'paid',     COALESCE(sum(commission) FILTER (WHERE status = 'paid'), 0),
        'reversed', COALESCE(sum(commission) FILTER (WHERE status = 'reversed'), 0))
      FROM public.mr_commissions WHERE mr_id = uid),
    'doctors', COALESCE((
      SELECT jsonb_agg(d ORDER BY d->>'label')
      FROM (
        SELECT jsonb_build_object(
          'doctor_id', c.doctor_id,
          'label', COALESCE(max(c.doctor_label), 'Doctor'),
          'earned',   COALESCE(sum(c.commission) FILTER (WHERE c.status IN ('pending', 'approved', 'paid') AND c.due_at >= v_from AND c.due_at < v_to), 0),
          'pending',  COALESCE(sum(c.commission) FILTER (WHERE c.status IN ('pending', 'approved') AND c.due_at >= v_from AND c.due_at < v_to), 0),
          'paid',     COALESCE(sum(c.commission) FILTER (WHERE c.status = 'paid' AND c.due_at >= v_from AND c.due_at < v_to), 0),
          'reversed', COALESCE(sum(c.commission) FILTER (WHERE c.status = 'reversed' AND c.due_at >= v_from AND c.due_at < v_to), 0),
          'cycles_done', count(*) FILTER (WHERE c.status <> 'reversed'),
          'max_cycles', v_max) AS d
        FROM public.mr_commissions c
        WHERE c.mr_id = uid
        GROUP BY c.doctor_id
      ) s), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_my_commission_summary(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_commission_summary(text) TO authenticated;

-- One doctor's status for the MR who brought them: profile basics, plan, cycle count, and each commission line.
-- 'status' on a line is the ledger status, plus 'estimated' for the one upcoming monthly cycle that is predicted
-- (not stored). A doctor who is not this MR's gets the same error as an unknown id.
CREATE OR REPLACE FUNCTION public.get_my_mr_doctor_detail(_doctor_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  p public.profiles%ROWTYPE;
  v_t1c integer; v_r1 numeric; v_r2 numeric; v_max integer;
  v_gst numeric := public.mr_setting_num('mr_commission_gst_percent', 0);
  v_done integer;
  v_first_paid timestamptz;
  v_last_amount numeric;
  v_paying boolean;
  v_lines jsonb;
  v_est jsonb := NULL;
  v_cycle integer;
  v_base numeric;
  v_rate numeric;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '28000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mr_profiles WHERE id = uid) THEN
    RAISE EXCEPTION 'NOT_AN_MR' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO p FROM public.profiles WHERE id = _doctor_id AND referred_by_mr_id = uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_YOUR_DOCTOR' USING ERRCODE = '42501';
  END IF;

  SELECT r.tier1_cycles, r.tier1_percent, r.tier2_percent, r.max_cycles
    INTO v_t1c, v_r1, v_r2, v_max
  FROM public.effective_mr_rates(uid) r;

  SELECT count(*) INTO v_done
  FROM public.mr_commissions WHERE mr_id = uid AND doctor_id = p.id AND status <> 'reversed';

  SELECT min(pp.updated_at) INTO v_first_paid
  FROM public.plan_upgrade_payments pp
  WHERE pp.doctor_id = p.id AND pp.kind = 'plan' AND pp.status = 'captured' AND NOT COALESCE(pp.is_mock, false) AND pp.amount > 0;

  SELECT pp.amount INTO v_last_amount
  FROM public.plan_upgrade_payments pp
  WHERE pp.doctor_id = p.id AND pp.kind = 'plan' AND pp.status = 'captured' AND NOT COALESCE(pp.is_mock, false) AND pp.amount > 0
  ORDER BY pp.updated_at DESC LIMIT 1;

  v_paying := p.plan_tier IN ('pro', 'premium') AND p.plan_status = 'active' AND p.plan_end > now();

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'cycle_no', c.cycle_no,
           'slice_no', c.slice_no,
           'slices_total', c.slices_total,
           'billing_period', c.billing_period,
           'paid_at', pp.updated_at,
           'due_at', c.due_at,
           'amount_paid', c.gross_amount,
           'rate', c.rate,
           'commission', c.commission,
           'status', c.status,
           'estimated', false) ORDER BY c.cycle_no, c.slice_no), '[]'::jsonb)
    INTO v_lines
  FROM public.mr_commissions c
  LEFT JOIN public.plan_upgrade_payments pp ON pp.id = c.payment_id
  WHERE c.mr_id = uid AND c.doctor_id = p.id;

  -- One predicted next monthly cycle: only while the doctor is on an active paid MONTHLY plan and cycles remain.
  -- (An annual payment already has its future slices as 'scheduled' rows.)
  IF v_paying AND COALESCE(p.plan_billing_period, 'monthly') = 'monthly' AND v_done < v_max AND v_last_amount IS NOT NULL THEN
    v_cycle := v_done + 1;
    v_rate := CASE WHEN v_cycle <= v_t1c THEN v_r1 ELSE v_r2 END;
    v_base := round(v_last_amount / (1 + v_gst / 100), 2);
    v_est := jsonb_build_object(
      'cycle_no', v_cycle, 'slice_no', 1, 'slices_total', 1, 'billing_period', 'monthly',
      'paid_at', NULL, 'due_at', p.plan_end, 'amount_paid', v_last_amount, 'rate', v_rate,
      'commission', round(v_base * v_rate / 100, 2), 'status', 'estimated', 'estimated', true);
  END IF;

  RETURN jsonb_build_object(
    'doctor', jsonb_build_object(
      'doctor_id', p.id,
      'full_name', p.full_name,
      'clinic_name', p.clinic_name,
      'city', p.city,
      'specialization', p.specialization,
      'signed_up_at', p.created_at,
      'onboarding_completed', COALESCE(p.onboarding_completed, false),
      'trial_start', p.trial_start,
      'trial_end', p.trial_end,
      'plan_tier', p.plan_tier,
      'plan_status', p.plan_status,
      'plan_end', p.plan_end,
      'billing_period', COALESCE(p.plan_billing_period, 'monthly'),
      'paying', v_paying),
    'cycles_done', v_done,
    'max_cycles', v_max,
    'first_payment_at', v_first_paid,
    'lines', v_lines || CASE WHEN v_est IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(v_est) END);
END;
$$;
REVOKE ALL ON FUNCTION public.get_my_mr_doctor_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_mr_doctor_detail(uuid) TO authenticated;

-- The MR's doctor list for the dashboard: the same columns as get_my_mr_doctors (which is already live and stays
-- as it is) plus the doctor id (so a row can open the doctor's detail page), how many commission cycles are done
-- and what the doctor has earned this MR so far. Still nothing about patients, appointments, invoices or Razorpay.
CREATE OR REPLACE FUNCTION public.get_my_mr_doctor_list()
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
  earned numeric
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
    p.id,
    p.full_name::text,
    p.specialization::text,
    p.city::text,
    p.clinic_name::text,
    COALESCE(NULLIF(btrim(p.phone), ''), NULLIF(btrim(u.phone), ''), NULLIF(btrim(u.raw_user_meta_data->>'phone'), ''))::text,
    p.created_at,
    CASE WHEN COALESCE(p.onboarding_completed, false) THEN 'live' ELSE 'onboarding' END,
    CASE
      WHEN p.plan_tier IN ('pro', 'premium') AND p.plan_status = 'active' AND p.plan_end > now() THEN 'paying'
      WHEN p.plan_status = 'trial' AND (p.trial_end IS NULL OR p.trial_end > now()) THEN 'trial'
      ELSE 'expired'
    END,
    (SELECT count(*)::integer FROM public.mr_commissions c WHERE c.mr_id = uid AND c.doctor_id = p.id AND c.status <> 'reversed'),
    v_max,
    COALESCE((SELECT sum(c.commission) FROM public.mr_commissions c
               WHERE c.mr_id = uid AND c.doctor_id = p.id AND c.status IN ('pending', 'approved', 'paid')), 0)
  FROM public.profiles p
  LEFT JOIN auth.users u ON u.id = p.id
  WHERE p.referred_by_mr_id = uid
  ORDER BY p.created_at DESC
  LIMIT 1000;
END;
$$;
REVOKE ALL ON FUNCTION public.get_my_mr_doctor_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_mr_doctor_list() TO authenticated;

-- =====================================================================================================
-- 7. THE HOOK: apply_plan_upgrade_payment wrapper
--    EXACT copy of the live wrapper (20261205130000_referrals_and_discounts.sql) with ONE addition: the marked
--    "MR commission" block, in its own exception block after the settlement block. _apply_plan_upgrade_payment_core
--    and settle_plan_payment are not touched. A commission error is logged to admin_audit_log and swallowed: it can
--    never fail or roll back the doctor's payment, and it cannot affect the settlement block above it.
-- =====================================================================================================
-- NOTE: any later change to the payment logic must edit _apply_plan_upgrade_payment_core, NOT replace this wrapper
-- (replacing it would silently stop discount/referral settlement AND MR commission).
CREATE OR REPLACE FUNCTION public.apply_plan_upgrade_payment(_payment_id uuid, _razorpay_payment_id text, _signature text DEFAULT NULL::text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r jsonb;
BEGIN
  r := public._apply_plan_upgrade_payment_core(_payment_id, _razorpay_payment_id, _signature);
  -- settle_plan_payment is idempotent, so a replay (already_verified) also finishes a settlement that failed earlier.
  IF COALESCE((r ->> 'ok')::boolean, false) THEN
    -- Rewards must never be able to undo a payment that was applied.
    BEGIN
      PERFORM public.settle_plan_payment(_payment_id);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
      VALUES (NULL, 'settle_plan_payment_failed', 'plan_upgrade_payments', _payment_id, jsonb_build_object('error', SQLERRM));
    END;
    -- MR commission (added): idempotent, and a failure here must never undo the payment or the settlement.
    BEGIN
      PERFORM public.record_mr_commission(_payment_id);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
      VALUES (NULL, 'record_mr_commission_failed', 'plan_upgrade_payments', _payment_id, jsonb_build_object('error', SQLERRM));
    END;
  END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.apply_plan_upgrade_payment(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_plan_upgrade_payment(uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';

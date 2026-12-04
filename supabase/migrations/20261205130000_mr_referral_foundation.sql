-- MR referral program, step 1: foundation (no UI).
--
--  * Each MR gets a unique referral_code. A doctor who signs up with ?ref=CODE is attributed to that MR
--    (profiles.referred_by_mr_id), and an MR who signs up with ?ref=CODE is recorded as recruited
--    (mr_profiles.recruited_by). Both are written ONLY by handle_new_user() after validating the code against
--    an approved MR; the browser can never set them (guard trigger below). Only Super Admin can change a
--    doctor's referrer (set_doctor_referrer, audit-logged). Recruiting earns NO commission.
--  * mr_commissions is the ledger: one row per commission slice of a captured plan payment. A monthly
--    payment is one slice; an annual payment is split into annual_split_months monthly slices, of which only
--    the first slices that still fall inside the max cycles are recorded. Slice 1 is 'pending' at once, later
--    slices are 'scheduled' with a due_at and are released to 'pending' by a daily job as they fall due.
--  * Commission = (payment amount / (1 + gst%)) / slices * rate%. Rates, tier boundary, max cycles, GST and the
--    annual split all live in the PRIVATE table mr_commission_settings (not the publicly readable
--    platform_settings): readable by Super Admin (mr.manage) only, saved via set_mr_commission_settings().
--    Tier 1 %, tier 2 % and max cycles can be overridden per MR (mr_commission_overrides, set_mr_commission_override);
--    the MR dashboard reads only its own effective rates through get_my_commission_rates(). A rate is stored on every
--    ledger row when it is written, so a later change affects future payments only.
--  * The commission is written from apply_plan_upgrade_payment through ONE fail-safe call: an error in it is
--    swallowed and can never fail or undo the doctor's payment.
--  * Payout details (PAN / bank / UPI) live in their own table so Team members with only mr.view never see
--    them; any change resets mr_profiles.payout_verified to false.

-- =====================================================================================================
-- 1. Commission settings: a PRIVATE table (platform_settings is publicly readable, so the rates must not
--    live there). No anon access at all; Super Admin (mr.manage) reads through RLS and writes only through
--    set_mr_commission_settings(); server functions read through mr_setting_num().
-- =====================================================================================================
CREATE TABLE IF NOT EXISTS public.mr_commission_settings (
  key text PRIMARY KEY CHECK (key IN (
    'mr_commission_tier1_cycles', 'mr_commission_tier1_percent', 'mr_commission_tier2_percent',
    'mr_commission_max_cycles', 'mr_commission_gst_percent', 'mr_annual_split_months')),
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
  ('mr_annual_split_months',      12)     -- an annual payment is split into this many slices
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

-- Super Admin saves any subset of the six keys in one all-or-nothing call, audit-logged (old -> new).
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

-- -----------------------------------------------------------------------------------------------------
-- 1b. Per-MR commission override (private, mr.manage only). A NULL column means "use the global value".
--     Overridable: tier 1 %, tier 2 %, max cycles. The tier boundary (mr_commission_tier1_cycles) stays global.
-- -----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mr_commission_overrides (
  mr_id uuid PRIMARY KEY REFERENCES public.mr_profiles(id) ON DELETE CASCADE,
  tier1_percent numeric(5, 2) CHECK (tier1_percent IS NULL OR (tier1_percent >= 0 AND tier1_percent <= 100)),
  tier2_percent numeric(5, 2) CHECK (tier2_percent IS NULL OR (tier2_percent >= 0 AND tier2_percent <= 100)),
  max_cycles integer CHECK (max_cycles IS NULL OR (max_cycles >= 1 AND max_cycles <= 60)),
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

-- Super Admin sets (or clears) one MR's override. All three values are sent every time: NULL = use the global
-- value; all three NULL removes the override. A reason is required and the change is audit-logged (old -> new).
-- It only affects payments recorded afterwards: existing commission rows keep the rate stored on them.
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
    INSERT INTO public.mr_commission_overrides (mr_id, tier1_percent, tier2_percent, max_cycles, updated_by, updated_at)
    VALUES (_mr_id, _tier1_percent, _tier2_percent, _max_cycles, uid, now())
    ON CONFLICT (mr_id) DO UPDATE
      SET tier1_percent = EXCLUDED.tier1_percent,
          tier2_percent = EXCLUDED.tier2_percent,
          max_cycles = EXCLUDED.max_cycles,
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
-- 2. MR referral code, recruiter, payout details
-- =====================================================================================================
-- 8 characters from the same 31-letter alphabet as booking tokens (no 0/O/1/I/L), from core random bytes.
CREATE OR REPLACE FUNCTION public.generate_mr_referral_code()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_idx constant int[] := ARRAY[0, 1, 2, 3, 4, 5, 7, 9];  -- skip the fixed version/variant bytes of a v4 uuid
  v_bytes bytea;
  v_code text;
  i int;
BEGIN
  LOOP
    v_bytes := uuid_send(gen_random_uuid());
    v_code := '';
    FOREACH i IN ARRAY v_idx LOOP
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % length(v_alphabet)) + 1, 1);
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.mr_profiles WHERE referral_code = v_code);
  END LOOP;
  RETURN v_code;
END;
$$;
REVOKE ALL ON FUNCTION public.generate_mr_referral_code() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_mr_referral_code() TO service_role;

ALTER TABLE public.mr_profiles ADD COLUMN IF NOT EXISTS referral_code text;
ALTER TABLE public.mr_profiles ADD COLUMN IF NOT EXISTS recruited_by uuid REFERENCES public.mr_profiles(id) ON DELETE SET NULL;

-- Backfill one row at a time so each generated code sees the ones before it.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM public.mr_profiles WHERE referral_code IS NULL LOOP
    UPDATE public.mr_profiles SET referral_code = public.generate_mr_referral_code() WHERE id = r.id;
  END LOOP;
END $$;

ALTER TABLE public.mr_profiles ALTER COLUMN referral_code SET DEFAULT public.generate_mr_referral_code();
ALTER TABLE public.mr_profiles ALTER COLUMN referral_code SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_mr_profiles_referral_code ON public.mr_profiles(referral_code);
CREATE INDEX IF NOT EXISTS idx_mr_profiles_recruited_by ON public.mr_profiles(recruited_by);

-- PAN / bank / UPI. Written only through an RPC added with the Profile tab (no client write policy).
CREATE TABLE IF NOT EXISTS public.mr_payout_details (
  mr_id uuid PRIMARY KEY REFERENCES public.mr_profiles(id) ON DELETE CASCADE,
  pan text,
  bank_account_holder text,
  bank_account_number text,
  bank_ifsc text,
  upi_id text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.mr_payout_details ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON public.mr_payout_details FROM anon, authenticated;

DROP POLICY IF EXISTS "MR reads own payout details" ON public.mr_payout_details;
CREATE POLICY "MR reads own payout details" ON public.mr_payout_details
  FOR SELECT USING (mr_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Team reads payout details" ON public.mr_payout_details;
CREATE POLICY "Team reads payout details" ON public.mr_payout_details
  FOR SELECT USING (COALESCE((SELECT public.sa_has_permission((SELECT auth.uid()), 'mr.manage')), false));

-- Any change to PAN / bank / UPI un-verifies the payout (server-side, whoever made the change).
CREATE OR REPLACE FUNCTION public.reset_mr_payout_verified()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT'
     OR (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
    NEW.updated_at := now();
    UPDATE public.mr_profiles SET payout_verified = false WHERE id = NEW.mr_id AND payout_verified;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reset_mr_payout_verified ON public.mr_payout_details;
CREATE TRIGGER trg_reset_mr_payout_verified
  BEFORE INSERT OR UPDATE ON public.mr_payout_details
  FOR EACH ROW EXECUTE FUNCTION public.reset_mr_payout_verified();

-- =====================================================================================================
-- 3. Doctor attribution: profiles.referred_by_mr_id (server-side only)
-- =====================================================================================================
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS referred_by_mr_id uuid REFERENCES public.mr_profiles(id) ON DELETE SET NULL;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS referred_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_profiles_referred_by_mr ON public.profiles(referred_by_mr_id) WHERE referred_by_mr_id IS NOT NULL;

-- A signed-in user (doctor, staff, anyone with a JWT) can never set or change these two columns. The only
-- writers are handle_new_user() and set_doctor_referrer(), which raise the transaction-local flag below;
-- service role / cron / migrations have no JWT and are trusted, as elsewhere in this project.
CREATE OR REPLACE FUNCTION public.guard_profile_referrer()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_setting('app.mr_referrer_write', true) = 'on' THEN RETURN NEW; END IF;
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.referred_by_mr_id := NULL;
    NEW.referred_at := NULL;
  ELSIF NEW.referred_by_mr_id IS DISTINCT FROM OLD.referred_by_mr_id
     OR NEW.referred_at IS DISTINCT FROM OLD.referred_at THEN
    RAISE EXCEPTION 'REFERRER_LOCKED' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_referrer ON public.profiles;
CREATE TRIGGER trg_guard_profile_referrer
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_referrer();

-- =====================================================================================================
-- 4. handle_new_user: validate ?ref= for doctors (attribution) and MRs (recruiter)
--    Body = 20261205120000 plus the two lookups. An invalid / unknown / non-approved code is ignored; it never
--    blocks a signup. First valid code wins because the value is written once, at insert.
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_phone_digits text;
  v_ref text;
  v_referrer uuid;
BEGIN
  IF NEW.raw_user_meta_data->>'account_type' IN ('staff', 'superadmin_team') THEN
    RETURN NEW;
  END IF;

  v_ref := upper(btrim(COALESCE(NEW.raw_user_meta_data->>'ref', '')));
  IF v_ref ~ '^[A-Z0-9]{6,12}$' THEN
    SELECT id INTO v_referrer FROM public.mr_profiles WHERE referral_code = v_ref AND status = 'approved';
  END IF;

  IF NEW.raw_user_meta_data->>'account_type' = 'mr' THEN
    INSERT INTO public.mr_profiles (id, full_name, phone, city, company, state, email, status, recruited_by)
    VALUES (
      NEW.id,
      COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
      COALESCE(NEW.phone, NEW.raw_user_meta_data->>'phone', ''),
      NEW.raw_user_meta_data->>'city',
      NEW.raw_user_meta_data->>'company',
      COALESCE(NEW.raw_user_meta_data->>'state', ''),
      lower(COALESCE(NEW.raw_user_meta_data->>'email', '')),
      'approved',
      v_referrer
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

  PERFORM set_config('app.mr_referrer_write', 'on', true);
  INSERT INTO public.profiles (id, full_name, referred_by_mr_id, referred_at)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    v_referrer,
    CASE WHEN v_referrer IS NOT NULL THEN now() END
  );
  PERFORM set_config('app.mr_referrer_write', 'off', true);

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

-- =====================================================================================================
-- 5. Commission ledger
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
  gross_amount numeric(12, 2) NOT NULL,            -- the whole payment, GST included
  gst_percent numeric(5, 2) NOT NULL,              -- GST backed out when this row was written
  base_amount numeric(12, 2) NOT NULL,             -- this slice, ex-GST
  rate numeric(5, 2) NOT NULL CHECK (rate >= 0 AND rate <= 100),
  commission numeric(12, 2) NOT NULL CHECK (commission >= 0),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('scheduled', 'pending', 'approved', 'paid', 'reversed')),
  due_at timestamptz NOT NULL DEFAULT now(),
  reversed_at timestamptz,
  reversed_from_status text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_mr_commissions_payment_slice UNIQUE (payment_id, slice_no)
);

CREATE INDEX IF NOT EXISTS idx_mr_commissions_mr_due ON public.mr_commissions(mr_id, due_at);
CREATE INDEX IF NOT EXISTS idx_mr_commissions_doctor ON public.mr_commissions(doctor_id);
CREATE INDEX IF NOT EXISTS idx_mr_commissions_scheduled ON public.mr_commissions(due_at) WHERE status = 'scheduled';

DROP TRIGGER IF EXISTS update_mr_commissions_updated_at ON public.mr_commissions;
CREATE TRIGGER update_mr_commissions_updated_at BEFORE UPDATE ON public.mr_commissions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.mr_commissions ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON public.mr_commissions FROM anon, authenticated;

DROP POLICY IF EXISTS "MR reads own commissions" ON public.mr_commissions;
CREATE POLICY "MR reads own commissions" ON public.mr_commissions
  FOR SELECT USING (mr_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Team reads commissions" ON public.mr_commissions;
CREATE POLICY "Team reads commissions" ON public.mr_commissions
  FOR SELECT USING (COALESCE((SELECT public.sa_has_permission((SELECT auth.uid()), 'mr.view')), false));

-- =====================================================================================================
-- 6. Writing the ledger
-- =====================================================================================================
-- Records the commission slices of one captured plan payment. Idempotent (a payment that already has rows is
-- skipped, and (payment_id, slice_no) is unique). Cycles are COUNTED from the doctor's existing non-reversed
-- rows for this MR, never recomputed from dates. Returns the number of rows written.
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

  IF EXISTS (SELECT 1 FROM public.mr_commissions WHERE payment_id = pay.id) THEN
    RETURN 0;
  END IF;

  SELECT p.referred_by_mr_id, COALESCE(NULLIF(btrim(p.clinic_name), ''), NULLIF(btrim(p.full_name), ''))
    INTO v_mr, v_label
  FROM public.profiles p WHERE p.id = pay.doctor_id;
  IF v_mr IS NULL OR NOT EXISTS (SELECT 1 FROM public.mr_profiles WHERE id = v_mr) THEN
    RETURN 0;
  END IF;

  SELECT r.tier1_cycles, r.tier1_percent, r.tier2_percent, r.max_cycles
    INTO v_tier1_cycles, v_rate1, v_rate2, v_max
  FROM public.effective_mr_rates(v_mr) r;

  v_slices := CASE WHEN COALESCE(pay.billing_period, 'monthly') = 'annual' THEN GREATEST(v_split, 1) ELSE 1 END;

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

  RETURN v_written;
END;
$$;
REVOKE ALL ON FUNCTION public.record_mr_commission(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_mr_commission(uuid) TO service_role;

-- Annual slices are recorded as they fall due, not all upfront.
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

DO $$
BEGIN
  PERFORM cron.unschedule('release-due-mr-commissions')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'release-due-mr-commissions');
  PERFORM cron.schedule('release-due-mr-commissions', '20 0 * * *', 'SELECT public.release_due_mr_commissions();');
END $$;

-- A plan payment marked refunded reverses every open commission slice of it (paid ones too: the original
-- status is kept in reversed_from_status so a clawback is visible). There is no in-app refund flow for plan
-- payments yet; today this fires only if someone sets status = 'refunded', or via reverse_mr_commission below.
CREATE OR REPLACE FUNCTION public.reverse_mr_commissions_on_refund()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.mr_commissions
  SET reversed_from_status = status, status = 'reversed', reversed_at = now()
  WHERE payment_id = NEW.id AND status <> 'reversed';
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_mr_commission_reverse_on_refund ON public.plan_upgrade_payments;
CREATE TRIGGER trg_mr_commission_reverse_on_refund
  AFTER UPDATE OF status ON public.plan_upgrade_payments
  FOR EACH ROW
  WHEN (NEW.status = 'refunded' AND OLD.status IS DISTINCT FROM 'refunded')
  EXECUTE FUNCTION public.reverse_mr_commissions_on_refund();

-- =====================================================================================================
-- 7. Super Admin controls (mr.manage, audit-logged)
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.set_doctor_referrer(_doctor_id uuid, _mr_id uuid, _reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  v_old uuid;
BEGIN
  IF NOT COALESCE(public.sa_has_permission(uid, 'mr.manage'), false) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF length(btrim(COALESCE(_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'A reason is required';
  END IF;
  IF _mr_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.mr_profiles WHERE id = _mr_id) THEN
    RAISE EXCEPTION 'MR not found';
  END IF;

  SELECT referred_by_mr_id INTO v_old FROM public.profiles WHERE id = _doctor_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Doctor not found'; END IF;

  PERFORM set_config('app.mr_referrer_write', 'on', true);
  UPDATE public.profiles
  SET referred_by_mr_id = _mr_id,
      referred_at = CASE WHEN _mr_id IS NULL THEN NULL ELSE now() END
  WHERE id = _doctor_id;
  PERFORM set_config('app.mr_referrer_write', 'off', true);

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (uid, 'set_doctor_referrer', 'profiles', _doctor_id,
    jsonb_build_object('from_mr_id', v_old, 'to_mr_id', _mr_id, 'reason', btrim(_reason)));
END;
$$;
REVOKE ALL ON FUNCTION public.set_doctor_referrer(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_doctor_referrer(uuid, uuid, text) TO authenticated;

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
  SET reversed_from_status = status, status = 'reversed', reversed_at = now()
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
-- 8. apply_plan_upgrade_payment
--    EXACT copy of the live body (20261205100000_premium_includes_multi_doctor.sql) with ONE addition: the
--    fail-safe record_mr_commission call, placed after every refusal and before the plan is applied, so it
--    covers both the scheduled and the immediate success path. See the marked block.
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.apply_plan_upgrade_payment(_payment_id uuid, _razorpay_payment_id text, _signature text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  pay public.plan_upgrade_payments%ROWTYPE;
  prof public.profiles%ROWTYPE;
  v_old_payment uuid;
  v_seats integer;
  v_clamped boolean := false;
  v_period text;
  v_span interval;
BEGIN
  SELECT * INTO pay FROM public.plan_upgrade_payments WHERE id = _payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found');
  END IF;

  SELECT * INTO prof FROM public.profiles WHERE id = pay.doctor_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'doctor_not_found');
  END IF;

  -- Annual billing (20261205090000_annual_billing.sql): one year instead of 30 days.
  v_period := COALESCE(pay.billing_period, 'monthly');
  v_span := CASE WHEN v_period = 'annual' THEN interval '1 year' ELSE interval '30 days' END;

  IF pay.status = 'captured' THEN
    IF pay.kind = 'seats' THEN
      -- "Applied" only if the seats actually exist (a historical order); otherwise it stays an open refund.
      IF EXISTS (SELECT 1 FROM public.clinic_seat_periods WHERE payment_id = pay.id) THEN
        RETURN jsonb_build_object('ok', true, 'already_verified', true, 'plan_tier', COALESCE(prof.plan_tier, pay.target_tier), 'kind', 'seats');
      END IF;
      RETURN jsonb_build_object('ok', false, 'code', 'not_applied', 'kind', 'seats', 'needs_refund', true);
    END IF;
    RETURN jsonb_build_object('ok', true, 'already_verified', true, 'plan_tier', COALESCE(prof.plan_tier, pay.target_tier));
  END IF;
  IF pay.status NOT IN ('created', 'failed', 'abandoned') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_payable', 'status', pay.status);
  END IF;

  BEGIN
    UPDATE public.plan_upgrade_payments
    SET status = 'captured',
        razorpay_payment_id = _razorpay_payment_id,
        razorpay_signature = COALESCE(_signature, razorpay_signature),
        updated_at = now()
    WHERE id = pay.id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'code', 'payment_reused');
  END;

  PERFORM set_config('app.plan_write_ok', 'on', true);

  -- Seats are no longer sold: money recorded, flagged for refund, nothing applied.
  IF pay.kind = 'seats' THEN
    INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
    VALUES (NULL, 'seat_payment_not_applied_seats_retired', 'plan_upgrade_payments', pay.id,
      jsonb_build_object('doctor_id', pay.doctor_id, 'seats', pay.seats_quantity, 'amount', pay.amount));
    PERFORM public.flag_payment_needs_refund(pay.id, 'seats_retired',
      'Extra doctor seats are no longer sold: multiple doctors is included in Premium. We will refund this payment.');
    RETURN jsonb_build_object('ok', false, 'code', 'seats_retired', 'kind', 'seats', 'needs_refund', true);
  END IF;

  -- A suspended doctor cannot buy their way out of suspension; the money is
  -- recorded and flagged for manual refund instead.
  IF prof.plan_status = 'cancelled' THEN
    INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
    VALUES (NULL, 'plan_payment_not_applied_suspended', 'plan_upgrade_payments', pay.id,
      jsonb_build_object('doctor_id', pay.doctor_id, 'target_tier', pay.target_tier, 'amount', pay.amount));
    RETURN jsonb_build_object('ok', false, 'code', 'suspended');
  END IF;

  -- Seats inside a renewal order: never applied.
  v_seats := COALESCE(pay.seats_quantity, 0);
  IF v_seats > 0 THEN
    INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
    VALUES (NULL, 'renewal_seats_not_applied_retired', 'plan_upgrade_payments', pay.id,
      jsonb_build_object('doctor_id', pay.doctor_id, 'target_tier', pay.target_tier, 'seats', v_seats));
    PERFORM public.flag_payment_needs_refund(pay.id, 'renewal_seats_retired',
      'Your renewal included extra doctor seats, which are no longer sold: multiple doctors is included in Premium. We will refund the seats.');
    v_clamped := true;
  END IF;

  -- MR commission (20261205130000). Fail-safe: the payment is captured and about to be applied, so an
  -- error here must never fail or undo it. The sub-block rolls back only its own work and we go on.
  BEGIN
    PERFORM public.record_mr_commission(pay.id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'record_mr_commission failed for payment %: %', pay.id, SQLERRM;
  END;

  -- Live paid plan -> schedule for the end of the current period.
  IF prof.plan_status = 'active' AND prof.plan_end IS NOT NULL AND prof.plan_end > now() THEN
    SELECT payment_id INTO v_old_payment FROM public.pending_plans WHERE doctor_id = pay.doctor_id LIMIT 1;
    IF v_old_payment IS NOT NULL AND v_old_payment IS DISTINCT FROM pay.id THEN
      INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
      VALUES (NULL, 'superseded_scheduled_plan_needs_refund', 'plan_upgrade_payments', v_old_payment,
        jsonb_build_object('doctor_id', pay.doctor_id, 'replaced_by_payment', pay.id));
      -- A historical order's not-yet-started seats go with it.
      DELETE FROM public.clinic_seat_periods WHERE payment_id = v_old_payment AND starts_at > now();
    END IF;
    DELETE FROM public.pending_plans WHERE doctor_id = pay.doctor_id;
    INSERT INTO public.pending_plans (doctor_id, target_tier, activation_date, payment_id, billing_period)
    VALUES (pay.doctor_id, pay.target_tier, prof.plan_end, pay.id, v_period);
    RETURN jsonb_build_object('ok', true, 'plan_tier', pay.target_tier, 'scheduled', true,
      'activation_date', prof.plan_end, 'billing_period', v_period)
      || CASE WHEN v_clamped THEN jsonb_build_object('seats_clamped', true) ELSE '{}'::jsonb END;
  END IF;

  -- No live paid plan (trial, expired, lapsed, or manual plan with no end) -> immediate.
  UPDATE public.profiles
  SET plan_tier = pay.target_tier,
      plan_status = 'active',
      trial_end = NULL,
      plan_end = now() + v_span,
      plan_billing_period = v_period
  WHERE id = pay.doctor_id;
  RETURN jsonb_build_object('ok', true, 'plan_tier', pay.target_tier, 'scheduled', false, 'billing_period', v_period)
    || CASE WHEN v_clamped THEN jsonb_build_object('seats_clamped', true) ELSE '{}'::jsonb END;
END;
$function$;

NOTIFY pgrst, 'reload schema';

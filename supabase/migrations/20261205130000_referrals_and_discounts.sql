-- Doctor referrals + superadmin-controlled discounts (coupons and automatic sales).
-- Spec: docs/superpowers/specs/2026-12-04-referrals-and-discounts-design.md
--
-- Rules (owner decisions 2026-12-04):
--  * Only the REFERRER is rewarded: a one-time % off their next plan payment, created when the
--    referred doctor's FIRST paid plan payment is captured.
--  * One discount per payment: the biggest rupee saving among automatic sale / coupon / referral reward.
--  * Prices are decided only here (price_plan_order), never by the browser.
--  * Refunds reverse automatically (trigger on plan_upgrade_payments).
-- Order matters: this file must run after 20261205100000 (it wraps that version of apply_plan_upgrade_payment).

-- ============================================================================
-- 1. Settings (public read is fine: none of these is a secret; coupon codes are NOT here)
-- ============================================================================
INSERT INTO public.platform_settings (key, value) VALUES
  ('referral_enabled',              to_jsonb(false)),
  ('referral_reward_percent',       to_jsonb(20)),
  ('referral_max_rewards_per_year', to_jsonb(10)),
  ('referral_reward_expiry_days',   to_jsonb(365)),
  ('referral_claim_window_days',    to_jsonb(30)),
  ('discount_max_percent',          to_jsonb(60)),
  ('discount_min_charge',           to_jsonb(100))
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public._ps_num(_key text, _default numeric)
RETURNS numeric LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE((SELECT NULLIF(value #>> '{}', '')::numeric FROM public.platform_settings WHERE key = _key), _default)
$$;

CREATE OR REPLACE FUNCTION public._ps_bool(_key text, _default boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE((SELECT (value #>> '{}') = 'true' FROM public.platform_settings WHERE key = _key), _default)
$$;

REVOKE ALL ON FUNCTION public._ps_num(text, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._ps_bool(text, boolean) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. Profile columns (written only by claim_referral / get_my_referral_code)
-- ============================================================================
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS referral_code text,
  ADD COLUMN IF NOT EXISTS referred_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS referred_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_referral_code ON public.profiles (referral_code) WHERE referral_code IS NOT NULL;

CREATE OR REPLACE FUNCTION public.guard_referral_columns()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND NOT public.has_role(auth.uid(), 'admin')
     AND current_setting('app.referral_write_ok', true) IS DISTINCT FROM 'on' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.referral_code IS NOT NULL OR NEW.referred_by IS NOT NULL OR NEW.referred_at IS NOT NULL THEN
        RAISE EXCEPTION 'Referral fields can only be set through the referral functions';
      END IF;
    ELSIF NEW.referral_code IS DISTINCT FROM OLD.referral_code
       OR NEW.referred_by   IS DISTINCT FROM OLD.referred_by
       OR NEW.referred_at   IS DISTINCT FROM OLD.referred_at THEN
      RAISE EXCEPTION 'Referral fields can only be set through the referral functions';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_referral_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_a1_guard_referral_columns ON public.profiles;
CREATE TRIGGER trg_a1_guard_referral_columns
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_referral_columns();

-- ============================================================================
-- 3. Tables
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.discount_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  kind text NOT NULL CHECK (kind IN ('coupon', 'auto')),
  code text CHECK (code IS NULL OR code ~ '^[A-Z0-9_-]{6,20}$'),
  discount_type text NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  value numeric NOT NULL CHECK (value > 0),
  tiers text[] NOT NULL DEFAULT ARRAY['pro', 'premium'] CHECK (tiers <@ ARRAY['pro', 'premium'] AND cardinality(tiers) > 0),
  periods text[] NOT NULL DEFAULT ARRAY['monthly', 'annual'] CHECK (periods <@ ARRAY['monthly', 'annual'] AND cardinality(periods) > 0),
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,
  max_redemptions integer CHECK (max_redemptions IS NULL OR max_redemptions > 0),
  per_doctor_limit integer DEFAULT 1 CHECK (per_doctor_limit IS NULL OR per_doctor_limit > 0),
  new_doctors_only boolean NOT NULL DEFAULT false,
  banner_text text CHECK (banner_text IS NULL OR char_length(banner_text) <= 140),
  active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (discount_type <> 'percent' OR value <= 100),
  CHECK (ends_at IS NULL OR ends_at > starts_at),
  CHECK ((kind = 'coupon' AND code IS NOT NULL) OR (kind = 'auto' AND code IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_discount_campaigns_code ON public.discount_campaigns (code) WHERE code IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  referred_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'qualified', 'rejected', 'void')),
  qualifying_payment_id uuid REFERENCES public.plan_upgrade_payments(id) ON DELETE SET NULL,
  reject_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  qualified_at timestamptz,
  CHECK (referrer_id <> referred_id)
);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON public.referrals (referrer_id);

CREATE TABLE IF NOT EXISTS public.referral_rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  referral_id uuid NOT NULL UNIQUE REFERENCES public.referrals(id) ON DELETE CASCADE,
  percent numeric NOT NULL CHECK (percent > 0 AND percent <= 100),
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'reserved', 'used', 'void', 'owed_back', 'settled')),
  expires_at timestamptz NOT NULL,
  used_payment_id uuid REFERENCES public.plan_upgrade_payments(id) ON DELETE SET NULL,
  void_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_referral_rewards_referrer ON public.referral_rewards (referrer_id, status);

ALTER TABLE public.plan_upgrade_payments
  ADD COLUMN IF NOT EXISTS list_amount numeric,
  ADD COLUMN IF NOT EXISTS discount_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_source text,
  ADD COLUMN IF NOT EXISTS campaign_id uuid REFERENCES public.discount_campaigns(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reward_id uuid REFERENCES public.referral_rewards(id) ON DELETE SET NULL;
ALTER TABLE public.plan_upgrade_payments DROP CONSTRAINT IF EXISTS plan_upgrade_payments_discount_source_check;
ALTER TABLE public.plan_upgrade_payments
  ADD CONSTRAINT plan_upgrade_payments_discount_source_check
  CHECK (discount_source IS NULL OR discount_source IN ('coupon', 'sale', 'referral'));

CREATE TABLE IF NOT EXISTS public.discount_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.discount_campaigns(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  payment_id uuid NOT NULL UNIQUE REFERENCES public.plan_upgrade_payments(id) ON DELETE CASCADE,
  amount_off numeric NOT NULL CHECK (amount_off >= 0),
  status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'redeemed', 'released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_discount_redemptions_campaign ON public.discount_redemptions (campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_discount_redemptions_doctor ON public.discount_redemptions (doctor_id, campaign_id);

CREATE INDEX IF NOT EXISTS idx_profiles_referred_by ON public.profiles (referred_by) WHERE referred_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_referrals_qualifying_payment ON public.referrals (qualifying_payment_id) WHERE qualifying_payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_referral_rewards_used_payment ON public.referral_rewards (used_payment_id) WHERE used_payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_plan_payments_campaign ON public.plan_upgrade_payments (campaign_id) WHERE campaign_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_plan_payments_reward ON public.plan_upgrade_payments (reward_id) WHERE reward_id IS NOT NULL;

-- Failed referral-claim / coupon-guess attempts (rate limit; keeps codes from being enumerated).
CREATE TABLE IF NOT EXISTS public.code_attempts (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('referral', 'coupon')),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_code_attempts_user ON public.code_attempts (user_id, kind, at DESC);

-- ============================================================================
-- 4. RLS: nobody writes from the browser; doctors read their own rewards, superadmin reads campaigns
-- ============================================================================
ALTER TABLE public.discount_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_rewards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discount_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.code_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sa read campaigns" ON public.discount_campaigns;
CREATE POLICY "sa read campaigns" ON public.discount_campaigns FOR SELECT TO authenticated
  USING (COALESCE(public.sa_has_permission((SELECT auth.uid()), 'discounts.view'), false));

DROP POLICY IF EXISTS "own rewards" ON public.referral_rewards;
CREATE POLICY "own rewards" ON public.referral_rewards FOR SELECT TO authenticated
  USING (referrer_id = (SELECT auth.uid()));

-- referrals, discount_redemptions, code_attempts: no policies = no client access (RPCs only).

-- ============================================================================
-- 5. Eligibility + quote (service role / internal)
-- ============================================================================
CREATE OR REPLACE FUNCTION public._campaign_check(_cid uuid, _doctor uuid, _tier text, _period text, _is_new boolean)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.discount_campaigns%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.discount_campaigns WHERE id = _cid;
  IF NOT FOUND OR NOT c.active THEN RETURN 'invalid'; END IF;
  IF c.starts_at > now() THEN RETURN 'not_started'; END IF;
  IF c.ends_at IS NOT NULL AND c.ends_at <= now() THEN RETURN 'expired'; END IF;
  IF NOT (_tier = ANY (c.tiers)) OR NOT (_period = ANY (c.periods)) THEN RETURN 'not_eligible'; END IF;
  IF c.new_doctors_only AND NOT _is_new THEN RETURN 'not_new'; END IF;
  IF c.max_redemptions IS NOT NULL AND
     (SELECT count(*) FROM public.discount_redemptions WHERE campaign_id = c.id AND status IN ('reserved', 'redeemed')) >= c.max_redemptions
  THEN RETURN 'exhausted'; END IF;
  IF c.per_doctor_limit IS NOT NULL AND
     (SELECT count(*) FROM public.discount_redemptions WHERE campaign_id = c.id AND doctor_id = _doctor AND status IN ('reserved', 'redeemed')) >= c.per_doctor_limit
  THEN RETURN 'used'; END IF;
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public._campaign_check(uuid, uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._code_rate_limited(_user uuid, _kind text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (SELECT count(*) FROM public.code_attempts WHERE user_id = _user AND kind = _kind AND at > now() - interval '15 minutes') >= 8
$$;
REVOKE ALL ON FUNCTION public._code_rate_limited(uuid, text) FROM PUBLIC, anon, authenticated;

-- Pure decision: which single discount wins for this doctor / plan / list price. No reservations here.
CREATE OR REPLACE FUNCTION public.plan_discount_quote(_doctor uuid, _tier text, _period text, _list numeric, _code text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_code text := NULLIF(upper(btrim(COALESCE(_code, ''))), '');
  v_cap numeric;
  v_is_new boolean;
  v_best jsonb := NULL;
  v_best_off numeric := 0;
  v_off numeric;
  v_status text := NULL;
  v_coupon_applied boolean := false;
  c public.discount_campaigns%ROWTYPE;
  rw public.referral_rewards%ROWTYPE;
BEGIN
  IF _list IS NULL OR _list <= 0 OR _tier NOT IN ('pro', 'premium') OR _period NOT IN ('monthly', 'annual') THEN
    RETURN jsonb_build_object('source', NULL, 'amount_off', 0, 'final_amount', _list, 'coupon_status', NULL, 'coupon_applied', false);
  END IF;

  v_cap := GREATEST(0, LEAST(_list * public._ps_num('discount_max_percent', 60) / 100, _list - GREATEST(public._ps_num('discount_min_charge', 100), 1)));
  v_is_new := NOT EXISTS (SELECT 1 FROM public.plan_upgrade_payments
                          WHERE doctor_id = _doctor AND kind = 'plan' AND status = 'captured' AND amount > 0);

  -- 1. Coupon typed by the doctor
  IF v_code IS NOT NULL THEN
    IF public._code_rate_limited(_doctor, 'coupon') THEN
      RETURN jsonb_build_object('source', NULL, 'amount_off', 0, 'final_amount', _list, 'coupon_status', 'rate_limited', 'coupon_applied', false);
    END IF;
    SELECT * INTO c FROM public.discount_campaigns WHERE code = v_code AND kind = 'coupon';
    IF NOT FOUND THEN
      v_status := 'invalid';
      INSERT INTO public.code_attempts (user_id, kind) VALUES (_doctor, 'coupon');
    ELSE
      v_status := public._campaign_check(c.id, _doctor, _tier, _period, v_is_new);
      IF v_status = 'ok' THEN
        v_off := LEAST(CASE WHEN c.discount_type = 'percent' THEN round(_list * c.value / 100, 2) ELSE round(c.value, 2) END, v_cap);
        IF v_off > 0 THEN
          v_best_off := v_off;
          v_best := jsonb_build_object('source', 'coupon', 'campaign_id', c.id, 'campaign_name', c.name);
        ELSE
          v_status := 'no_effect';
        END IF;
      END IF;
    END IF;
  END IF;

  -- 2. Automatic sales (strict > so a coupon wins a tie)
  FOR c IN SELECT * FROM public.discount_campaigns WHERE kind = 'auto' AND active ORDER BY created_at LOOP
    IF public._campaign_check(c.id, _doctor, _tier, _period, v_is_new) = 'ok' THEN
      v_off := LEAST(CASE WHEN c.discount_type = 'percent' THEN round(_list * c.value / 100, 2) ELSE round(c.value, 2) END, v_cap);
      IF v_off > v_best_off THEN
        v_best_off := v_off;
        v_best := jsonb_build_object('source', 'sale', 'campaign_id', c.id, 'campaign_name', c.name);
      END IF;
    END IF;
  END LOOP;

  -- 3. Referral reward (oldest unexpired first)
  SELECT * INTO rw FROM public.referral_rewards
   WHERE referrer_id = _doctor AND status = 'available' AND expires_at > now()
   ORDER BY created_at LIMIT 1;
  IF FOUND THEN
    v_off := LEAST(round(_list * rw.percent / 100, 2), v_cap);
    IF v_off > v_best_off THEN
      v_best_off := v_off;
      v_best := jsonb_build_object('source', 'referral', 'reward_id', rw.id, 'percent', rw.percent);
    END IF;
  END IF;

  v_coupon_applied := v_status = 'ok' AND v_best IS NOT NULL AND (v_best ->> 'source') = 'coupon';
  IF v_status = 'ok' AND NOT v_coupon_applied THEN v_status := 'better_offer'; END IF;

  RETURN COALESCE(v_best, jsonb_build_object('source', NULL))
    || jsonb_build_object('amount_off', v_best_off, 'final_amount', _list - v_best_off,
                          'coupon_status', v_status, 'coupon_applied', v_coupon_applied);
END $$;
REVOKE ALL ON FUNCTION public.plan_discount_quote(uuid, text, text, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.plan_discount_quote(uuid, text, text, numeric, text) TO service_role;

-- Browser preview (no reservation). The list price is a display hint; the order recomputes it.
CREATE OR REPLACE FUNCTION public.get_discount_quote(_tier text, _period text, _list numeric, _code text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d uuid;
BEGIN
  SELECT id INTO d FROM public.profiles WHERE id = auth.uid();
  IF d IS NULL THEN
    d := public.staff_doctor_id(auth.uid());
    IF d IS NOT NULL AND NOT COALESCE(public.staff_has_permission(auth.uid(), 'billing.manage'), false) THEN d := NULL; END IF;
  END IF;
  IF d IS NULL THEN RAISE EXCEPTION 'NOT_AUTHORIZED'; END IF;
  RETURN public.plan_discount_quote(d, _tier, _period, _list, _code);
END $$;
REVOKE ALL ON FUNCTION public.get_discount_quote(text, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_discount_quote(text, text, numeric, text) TO authenticated;

-- ============================================================================
-- 6. Order pricing + reservation (called by create-plan-upgrade-order after it inserts the order)
-- ============================================================================
-- An unpaid order loses its discount (back to list price) when it is superseded or too old, so one coupon /
-- reward can never be paid on several orders. Mock/real gateway amounts are kept in step in raw_response.
CREATE OR REPLACE FUNCTION public._strip_order_discount(_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _ids IS NULL OR cardinality(_ids) = 0 THEN RETURN; END IF;
  UPDATE public.discount_redemptions SET status = 'released', updated_at = now()
   WHERE payment_id = ANY (_ids) AND status = 'reserved';
  UPDATE public.referral_rewards SET status = 'available', updated_at = now()
   WHERE status = 'reserved' AND id IN (SELECT reward_id FROM public.plan_upgrade_payments WHERE id = ANY (_ids) AND reward_id IS NOT NULL);
  UPDATE public.plan_upgrade_payments
     SET amount = list_amount, discount_amount = 0, discount_source = NULL, campaign_id = NULL, reward_id = NULL,
         raw_response = CASE WHEN raw_response IS NOT NULL AND raw_response ? 'amount'
                             THEN jsonb_set(raw_response, '{amount}', to_jsonb(round(list_amount * 100)::bigint)) ELSE raw_response END,
         updated_at = now()
   WHERE id = ANY (_ids) AND status IN ('created', 'abandoned') AND list_amount IS NOT NULL AND discount_amount > 0;
END $$;
REVOKE ALL ON FUNCTION public._strip_order_discount(uuid[]) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.price_plan_order(_payment_id uuid, _code text DEFAULT NULL, _discountable boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  pay public.plan_upgrade_payments%ROWTYPE;
  q jsonb;
  v_off numeric;
  v_list numeric;
  v_code text := NULLIF(upper(btrim(COALESCE(_code, ''))), '');
BEGIN
  SELECT * INTO pay FROM public.plan_upgrade_payments WHERE id = _payment_id FOR UPDATE;
  IF NOT FOUND OR pay.status <> 'created' OR pay.kind <> 'plan' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ORDER_NOT_PRICEABLE');
  END IF;

  -- One order priced at a time per doctor; campaign counters are checked under a global lock.
  PERFORM pg_advisory_xact_lock(hashtext('plan_order:' || pay.doctor_id::text));
  PERFORM pg_advisory_xact_lock(hashtext('discount_campaigns'));

  v_list := pay.list_amount;
  IF v_list IS NULL THEN v_list := pay.amount; END IF;

  -- The doctor's other unpaid orders lose their discount: only the newest order can carry one.
  PERFORM public._strip_order_discount(ARRAY(
    SELECT id FROM public.plan_upgrade_payments
     WHERE doctor_id = pay.doctor_id AND id <> pay.id AND status IN ('created', 'abandoned') AND discount_amount > 0));

  IF NOT _discountable THEN
    IF v_code IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'COUPON_NOT_ALLOWED'); END IF;
    UPDATE public.plan_upgrade_payments SET list_amount = v_list, discount_amount = 0, updated_at = now() WHERE id = pay.id;
    RETURN jsonb_build_object('ok', true, 'amount', v_list, 'list_amount', v_list, 'discount_amount', 0, 'source', NULL);
  END IF;

  q := public.plan_discount_quote(pay.doctor_id, pay.target_tier, COALESCE(pay.billing_period, 'monthly'), v_list, v_code);

  IF v_code IS NOT NULL AND (q ->> 'coupon_status') NOT IN ('ok', 'better_offer') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'COUPON_' || upper(q ->> 'coupon_status'));
  END IF;

  v_off := COALESCE((q ->> 'amount_off')::numeric, 0);
  IF v_off <= 0 OR (q ->> 'source') IS NULL THEN
    UPDATE public.plan_upgrade_payments SET list_amount = v_list, amount = v_list, discount_amount = 0, discount_source = NULL,
           campaign_id = NULL, reward_id = NULL, updated_at = now() WHERE id = pay.id;
    RETURN jsonb_build_object('ok', true, 'amount', v_list, 'list_amount', v_list, 'discount_amount', 0, 'source', NULL,
                              'coupon_status', q ->> 'coupon_status');
  END IF;

  UPDATE public.plan_upgrade_payments
     SET list_amount = v_list, discount_amount = v_off, amount = v_list - v_off,
         discount_source = q ->> 'source',
         campaign_id = NULLIF(q ->> 'campaign_id', '')::uuid,
         reward_id = NULLIF(q ->> 'reward_id', '')::uuid,
         updated_at = now()
   WHERE id = pay.id;

  IF (q ->> 'campaign_id') IS NOT NULL THEN
    INSERT INTO public.discount_redemptions (campaign_id, doctor_id, payment_id, amount_off, status)
    VALUES ((q ->> 'campaign_id')::uuid, pay.doctor_id, pay.id, v_off, 'reserved')
    ON CONFLICT (payment_id) DO UPDATE SET status = 'reserved', amount_off = EXCLUDED.amount_off, updated_at = now();
  END IF;
  IF (q ->> 'reward_id') IS NOT NULL THEN
    UPDATE public.referral_rewards SET status = 'reserved', updated_at = now() WHERE id = (q ->> 'reward_id')::uuid;
  END IF;

  RETURN jsonb_build_object('ok', true, 'amount', v_list - v_off, 'list_amount', v_list, 'discount_amount', v_off,
                            'source', q ->> 'source', 'campaign_name', q ->> 'campaign_name',
                            'percent', q -> 'percent', 'coupon_status', q ->> 'coupon_status');
END $$;
REVOKE ALL ON FUNCTION public.price_plan_order(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.price_plan_order(uuid, text, boolean) TO service_role;

-- ============================================================================
-- 7. Capture hook: wrap the live apply_plan_upgrade_payment (body untouched)
-- ============================================================================
CREATE OR REPLACE FUNCTION public._qualify_referral(_referred uuid, _payment uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  ref public.referrals%ROWTYPE;
  v_status text;
  v_count integer;
  v_pct numeric := public._ps_num('referral_reward_percent', 20);
  v_reward uuid;
BEGIN
  SELECT * INTO ref FROM public.referrals WHERE referred_id = _referred AND status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT plan_status INTO v_status FROM public.profiles WHERE id = ref.referrer_id;
  IF NOT FOUND THEN
    UPDATE public.referrals SET status = 'rejected', reject_reason = 'referrer_missing' WHERE id = ref.id; RETURN;
  END IF;
  IF NOT public._ps_bool('referral_enabled', false) THEN
    UPDATE public.referrals SET status = 'rejected', reject_reason = 'program_off' WHERE id = ref.id; RETURN;
  END IF;
  IF v_status = 'cancelled' THEN
    UPDATE public.referrals SET status = 'rejected', reject_reason = 'referrer_suspended' WHERE id = ref.id; RETURN;
  END IF;

  SELECT count(*) INTO v_count FROM public.referral_rewards
   WHERE referrer_id = ref.referrer_id AND status <> 'void' AND created_at > now() - interval '365 days';
  IF v_count >= public._ps_num('referral_max_rewards_per_year', 10) THEN
    UPDATE public.referrals SET status = 'rejected', reject_reason = 'cap_reached' WHERE id = ref.id; RETURN;
  END IF;

  UPDATE public.referrals SET status = 'qualified', qualifying_payment_id = _payment, qualified_at = now() WHERE id = ref.id;
  INSERT INTO public.referral_rewards (referrer_id, referral_id, percent, expires_at)
  VALUES (ref.referrer_id, ref.id, v_pct, now() + make_interval(days => public._ps_num('referral_reward_expiry_days', 365)::int))
  RETURNING id INTO v_reward;

  BEGIN
    INSERT INTO public.notifications (doctor_id, source_type, title, message)
    VALUES (ref.referrer_id, 'direct_message', 'Referral reward earned!',
            'A doctor you referred has subscribed. You now have ' || trim_scale(v_pct)::text
            || '% off your next plan payment, applied automatically at checkout.');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
END $$;
REVOKE ALL ON FUNCTION public._qualify_referral(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.settle_plan_payment(_payment_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE pay public.plan_upgrade_payments%ROWTYPE;
BEGIN
  SELECT * INTO pay FROM public.plan_upgrade_payments WHERE id = _payment_id;
  IF NOT FOUND OR pay.status <> 'captured' OR pay.kind <> 'plan' THEN RETURN; END IF;

  -- Honour the price that was paid, even if the order was released or the campaign was switched off meanwhile.
  IF pay.campaign_id IS NOT NULL AND pay.discount_amount > 0 THEN
    INSERT INTO public.discount_redemptions (campaign_id, doctor_id, payment_id, amount_off, status)
    VALUES (pay.campaign_id, pay.doctor_id, pay.id, pay.discount_amount, 'redeemed')
    ON CONFLICT (payment_id) DO UPDATE SET status = 'redeemed', amount_off = EXCLUDED.amount_off, updated_at = now();
  END IF;

  IF pay.reward_id IS NOT NULL AND pay.discount_amount > 0 THEN
    UPDATE public.referral_rewards SET status = 'used', used_payment_id = pay.id, updated_at = now()
     WHERE id = pay.reward_id AND status IN ('reserved', 'available');
    IF NOT FOUND THEN
      INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
      VALUES (NULL, 'referral_reward_overused', 'plan_upgrade_payments', pay.id,
              jsonb_build_object('doctor_id', pay.doctor_id, 'reward_id', pay.reward_id));
    END IF;
  END IF;

  -- A first payment squeezed down by a big discount (a throw-away account paying the minimum) does not qualify.
  IF pay.amount > 0 AND pay.amount >= 0.5 * COALESCE(pay.list_amount, pay.amount) AND NOT EXISTS (
       SELECT 1 FROM public.plan_upgrade_payments o
        WHERE o.doctor_id = pay.doctor_id AND o.id <> pay.id AND o.kind = 'plan' AND o.status = 'captured' AND o.amount > 0) THEN
    PERFORM public._qualify_referral(pay.doctor_id, pay.id);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.settle_plan_payment(uuid) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regprocedure('public._apply_plan_upgrade_payment_core(uuid,text,text)') IS NULL THEN
    ALTER FUNCTION public.apply_plan_upgrade_payment(uuid, text, text) RENAME TO _apply_plan_upgrade_payment_core;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public._apply_plan_upgrade_payment_core(uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;

-- NOTE: any later change to the payment logic must edit _apply_plan_upgrade_payment_core, NOT replace this wrapper
-- (replacing it would silently stop discount/referral settlement; supabase/tests/referrals_discounts.sql checks it).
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
  END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.apply_plan_upgrade_payment(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_plan_upgrade_payment(uuid, text, text) TO service_role;

-- ============================================================================
-- 8. Abandoned orders give their reservation back; refunds reverse automatically
-- ============================================================================
CREATE OR REPLACE FUNCTION public.expire_abandoned_plan_orders()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  UPDATE public.plan_upgrade_payments SET status = 'abandoned', updated_at = now()
   WHERE status = 'created' AND created_at < now() - interval '24 hours';
  GET DIAGNOSTICS n = ROW_COUNT;
  -- An abandoned order keeps its discount hold (it can still be paid late) for 7 days, then goes back to list price.
  PERFORM public._strip_order_discount(ARRAY(
    SELECT id FROM public.plan_upgrade_payments
     WHERE status IN ('created', 'abandoned') AND discount_amount > 0 AND created_at < now() - interval '7 days'));
  -- Give back holds nobody can use any more (order deleted after pricing, ...), and finish settlements that never ran.
  UPDATE public.referral_rewards w SET status = 'available', updated_at = now()
   WHERE w.status = 'reserved'
     AND NOT EXISTS (SELECT 1 FROM public.plan_upgrade_payments p WHERE p.reward_id = w.id AND p.status IN ('created', 'abandoned'));
  UPDATE public.discount_redemptions r SET status = 'released', updated_at = now()
   WHERE r.status = 'reserved'
     AND NOT EXISTS (SELECT 1 FROM public.plan_upgrade_payments p WHERE p.id = r.payment_id AND p.status IN ('created', 'abandoned'));
  PERFORM public.settle_plan_payment(p.id) FROM public.plan_upgrade_payments p
   WHERE p.status = 'captured' AND p.kind = 'plan' AND p.discount_amount > 0 AND p.updated_at > now() - interval '3 days'
     AND ((p.campaign_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.discount_redemptions r WHERE r.payment_id = p.id AND r.status = 'redeemed'))
       OR (p.reward_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.referral_rewards w WHERE w.id = p.reward_id AND w.status = 'reserved')));
  DELETE FROM public.code_attempts WHERE at < now() - interval '1 day';
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION public.expire_abandoned_plan_orders() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.reverse_discounts_on_refund()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ref public.referrals%ROWTYPE;
BEGIN
  -- (a) this payment used a coupon / reward: give them back
  UPDATE public.discount_redemptions SET status = 'released', updated_at = now()
   WHERE payment_id = NEW.id AND status IN ('reserved', 'redeemed');
  UPDATE public.referral_rewards
     SET status = CASE WHEN expires_at > now() THEN 'available' ELSE 'void' END,
         used_payment_id = NULL,
         void_reason = CASE WHEN expires_at > now() THEN void_reason ELSE 'expired_after_refund' END,
         updated_at = now()
   WHERE used_payment_id = NEW.id AND status = 'used';

  -- (b) this payment earned someone a reward: take it back (owed back if already spent)
  FOR ref IN SELECT * FROM public.referrals WHERE qualifying_payment_id = NEW.id AND status = 'qualified' LOOP
    PERFORM public._strip_order_discount(ARRAY(
      SELECT p.id FROM public.plan_upgrade_payments p
       WHERE p.status IN ('created', 'abandoned') AND p.discount_amount > 0
         AND p.reward_id IN (SELECT w.id FROM public.referral_rewards w WHERE w.referral_id = ref.id)));
    UPDATE public.referrals SET status = 'void', reject_reason = 'qualifying_payment_refunded' WHERE id = ref.id;
    UPDATE public.referral_rewards
       SET status = CASE WHEN status = 'used' THEN 'owed_back' ELSE 'void' END,
           void_reason = 'qualifying_payment_refunded', updated_at = now()
     WHERE referral_id = ref.id AND status IN ('available', 'reserved', 'used');
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.reverse_discounts_on_refund() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_reverse_discounts_on_refund ON public.plan_upgrade_payments;
CREATE TRIGGER trg_reverse_discounts_on_refund
  AFTER UPDATE OF status ON public.plan_upgrade_payments
  FOR EACH ROW WHEN (NEW.status = 'refunded' AND OLD.status IS DISTINCT FROM 'refunded')
  EXECUTE FUNCTION public.reverse_discounts_on_refund();

-- ============================================================================
-- 9. Doctor-facing referral RPCs
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_my_referral_code()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_code text;
  v_alpha constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  i integer; tries integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHORIZED'; END IF;
  SELECT referral_code INTO v_code FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_A_DOCTOR'; END IF;
  IF v_code IS NOT NULL THEN RETURN v_code; END IF;
  PERFORM set_config('app.referral_write_ok', 'on', true);
  LOOP
    v_code := '';
    FOR i IN 1..8 LOOP
      v_code := v_code || substr(v_alpha, 1 + floor(random() * length(v_alpha))::int, 1);
    END LOOP;
    BEGIN
      UPDATE public.profiles SET referral_code = v_code WHERE id = auth.uid() AND referral_code IS NULL;
      PERFORM set_config('app.referral_write_ok', 'off', true);
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      tries := tries + 1;
      IF tries > 10 THEN RAISE EXCEPTION 'CODE_GENERATION_FAILED'; END IF;
    END;
  END LOOP;
  SELECT referral_code INTO v_code FROM public.profiles WHERE id = auth.uid();
  RETURN v_code;
END $$;
REVOKE ALL ON FUNCTION public.get_my_referral_code() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_referral_code() TO authenticated;

CREATE OR REPLACE FUNCTION public.claim_referral(_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me public.profiles%ROWTYPE;
  ref public.profiles%ROWTYPE;
  v_code text := upper(btrim(COALESCE(_code, '')));
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED'); END IF;
  SELECT * INTO me FROM public.profiles WHERE id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_A_DOCTOR'); END IF;
  IF me.referred_by IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_REFERRED'); END IF;
  IF NOT public._ps_bool('referral_enabled', false) THEN RETURN jsonb_build_object('ok', false, 'code', 'PROGRAM_OFF'); END IF;
  IF public._code_rate_limited(me.id, 'referral') THEN RETURN jsonb_build_object('ok', false, 'code', 'RATE_LIMITED'); END IF;
  IF me.created_at < now() - make_interval(days => public._ps_num('referral_claim_window_days', 30)::int) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'CLAIM_WINDOW_PASSED');
  END IF;
  IF EXISTS (SELECT 1 FROM public.plan_upgrade_payments WHERE doctor_id = me.id AND kind = 'plan' AND status = 'captured') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_PAID');
  END IF;

  SELECT * INTO ref FROM public.profiles WHERE referral_code = v_code;
  -- Same answer for unknown code, own code, shared phone and mutual referral: nothing to enumerate.
  IF NOT FOUND OR ref.id = me.id OR ref.referred_by = me.id
     OR (ref.phone IS NOT NULL AND me.phone IS NOT NULL AND ref.phone = me.phone) THEN
    INSERT INTO public.code_attempts (user_id, kind) VALUES (me.id, 'referral');
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_CODE');
  END IF;

  PERFORM set_config('app.referral_write_ok', 'on', true);
  UPDATE public.profiles SET referred_by = ref.id, referred_at = now() WHERE id = me.id;
  PERFORM set_config('app.referral_write_ok', 'off', true);
  INSERT INTO public.referrals (referrer_id, referred_id) VALUES (ref.id, me.id);
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.claim_referral(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_referral(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_my_referrals()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid();
BEGIN
  IF me IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = me) THEN RAISE EXCEPTION 'NOT_A_DOCTOR'; END IF;
  RETURN jsonb_build_object(
    'enabled', public._ps_bool('referral_enabled', false),
    'reward_percent', public._ps_num('referral_reward_percent', 20),
    'max_per_year', public._ps_num('referral_max_rewards_per_year', 10),
    'expiry_days', public._ps_num('referral_reward_expiry_days', 365),
    'referrals', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'name', COALESCE(NULLIF(split_part(btrim(p.full_name), ' ', 1), ''), 'Doctor')
                       || CASE WHEN position(' ' IN btrim(p.full_name)) > 0
                               THEN ' ' || upper(left(regexp_replace(btrim(p.full_name), '^.*\s', ''), 1)) || '.' ELSE '' END,
               'status', r.status, 'created_at', r.created_at, 'qualified_at', r.qualified_at) ORDER BY r.created_at DESC)
        FROM public.referrals r JOIN public.profiles p ON p.id = r.referred_id WHERE r.referrer_id = me), '[]'::jsonb),
    'rewards', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', w.id, 'percent', w.percent, 'status', w.status, 'expires_at', w.expires_at,
                                          'created_at', w.created_at) ORDER BY w.created_at DESC)
        FROM public.referral_rewards w WHERE w.referrer_id = me), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.get_my_referrals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_referrals() TO authenticated;

-- Public: the one best automatic sale that has a banner (pricing page / dashboard). Nothing else is exposed.
CREATE OR REPLACE FUNCTION public.get_active_sale()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT to_jsonb(s) FROM (
    SELECT name, banner_text, discount_type, value, tiers, periods, ends_at
      FROM public.discount_campaigns
     WHERE kind = 'auto' AND active AND banner_text IS NOT NULL AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())
       AND (max_redemptions IS NULL OR (SELECT count(*) FROM public.discount_redemptions r
                                         WHERE r.campaign_id = discount_campaigns.id AND r.status IN ('reserved', 'redeemed')) < max_redemptions)
     ORDER BY CASE WHEN discount_type = 'percent' THEN value ELSE 0 END DESC, created_at LIMIT 1) s
$$;
REVOKE ALL ON FUNCTION public.get_active_sale() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_active_sale() TO anon, authenticated;

-- ============================================================================
-- 10. Superadmin RPCs (permission checked, audited)
-- ============================================================================
CREATE OR REPLACE FUNCTION public._sa_require(_perm text)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT COALESCE(public.sa_has_permission(auth.uid(), _perm), false) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
END $$;
REVOKE ALL ON FUNCTION public._sa_require(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_referral_discount_settings(_changes jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  k text; v jsonb; n numeric; v_ok boolean;
  v_old jsonb := '{}'::jsonb;
BEGIN
  IF _changes IS NULL OR jsonb_typeof(_changes) <> 'object' OR _changes = '{}'::jsonb THEN RAISE EXCEPTION 'NOTHING_TO_SAVE'; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(_changes) LOOP
    IF k LIKE 'referral_%' THEN PERFORM public._sa_require('referrals.manage');
    ELSIF k LIKE 'discount_%' THEN PERFORM public._sa_require('discounts.manage');
    ELSE RAISE EXCEPTION 'UNKNOWN_SETTING %', k; END IF;

    IF k = 'referral_enabled' THEN
      IF jsonb_typeof(v) <> 'boolean' THEN RAISE EXCEPTION 'INVALID_VALUE %', k; END IF;
    ELSE
      IF jsonb_typeof(v) <> 'number' THEN RAISE EXCEPTION 'INVALID_VALUE %', k; END IF;
      n := (v #>> '{}')::numeric;
      IF n <> trunc(n) THEN RAISE EXCEPTION 'INVALID_VALUE %', k; END IF;
      v_ok := CASE k
        WHEN 'referral_reward_percent' THEN n BETWEEN 1 AND 90
        WHEN 'referral_max_rewards_per_year' THEN n BETWEEN 1 AND 100
        WHEN 'referral_reward_expiry_days' THEN n BETWEEN 7 AND 1095
        WHEN 'referral_claim_window_days' THEN n BETWEEN 1 AND 365
        WHEN 'discount_max_percent' THEN n BETWEEN 1 AND 100
        WHEN 'discount_min_charge' THEN n BETWEEN 1 AND 100000
        ELSE false END;
      IF NOT v_ok THEN RAISE EXCEPTION 'INVALID_VALUE %', k; END IF;
    END IF;
  END LOOP;

  FOR k, v IN SELECT * FROM jsonb_each(_changes) LOOP
    v_old := v_old || jsonb_build_object(k, (SELECT value FROM public.platform_settings WHERE key = k));
    INSERT INTO public.platform_settings (key, value, updated_at) VALUES (k, v, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  END LOOP;
  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (auth.uid(), 'update_referral_discount_settings', 'platform_settings', NULL, jsonb_build_object('old', v_old, 'new', _changes));
END $$;
REVOKE ALL ON FUNCTION public.set_referral_discount_settings(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_referral_discount_settings(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.upsert_discount_campaign(_id uuid, _data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id uuid := _id;
  v_kind text := _data ->> 'kind';
  v_code text := NULLIF(upper(btrim(COALESCE(_data ->> 'code', ''))), '');
  v_tiers text[]; v_periods text[];
BEGIN
  PERFORM public._sa_require('discounts.manage');
  IF v_kind NOT IN ('coupon', 'auto') THEN RAISE EXCEPTION 'INVALID_KIND'; END IF;
  IF v_kind = 'auto' THEN v_code := NULL; END IF;
  IF v_kind = 'coupon' AND v_code IS NULL THEN RAISE EXCEPTION 'CODE_REQUIRED'; END IF;
  v_tiers := CASE WHEN jsonb_typeof(_data -> 'tiers') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(_data -> 'tiers')) ELSE ARRAY['pro', 'premium'] END;
  v_periods := CASE WHEN jsonb_typeof(_data -> 'periods') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(_data -> 'periods')) ELSE ARRAY['monthly', 'annual'] END;

  BEGIN
    IF v_id IS NULL THEN
      INSERT INTO public.discount_campaigns
        (name, kind, code, discount_type, value, tiers, periods, starts_at, ends_at, max_redemptions, per_doctor_limit,
         new_doctors_only, banner_text, active, created_by)
      VALUES (btrim(_data ->> 'name'), v_kind, v_code, _data ->> 'discount_type', (_data ->> 'value')::numeric, v_tiers, v_periods,
              COALESCE((_data ->> 'starts_at')::timestamptz, now()), (_data ->> 'ends_at')::timestamptz,
              (_data ->> 'max_redemptions')::int,
              CASE WHEN _data ? 'per_doctor_limit' THEN (_data ->> 'per_doctor_limit')::int ELSE 1 END,
              COALESCE((_data ->> 'new_doctors_only')::boolean, false), NULLIF(btrim(_data ->> 'banner_text'), ''),
              COALESCE((_data ->> 'active')::boolean, true), auth.uid())
      RETURNING id INTO v_id;
    ELSE
      UPDATE public.discount_campaigns SET
        name = btrim(_data ->> 'name'), kind = v_kind, code = v_code, discount_type = _data ->> 'discount_type',
        value = (_data ->> 'value')::numeric, tiers = v_tiers, periods = v_periods,
        starts_at = COALESCE((_data ->> 'starts_at')::timestamptz, starts_at), ends_at = (_data ->> 'ends_at')::timestamptz,
        max_redemptions = (_data ->> 'max_redemptions')::int,
        per_doctor_limit = CASE WHEN _data ? 'per_doctor_limit' THEN (_data ->> 'per_doctor_limit')::int ELSE per_doctor_limit END,
        new_doctors_only = COALESCE((_data ->> 'new_doctors_only')::boolean, false),
        banner_text = NULLIF(btrim(_data ->> 'banner_text'), ''),
        active = COALESCE((_data ->> 'active')::boolean, active), updated_at = now()
      WHERE id = v_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
    END IF;
  EXCEPTION
    WHEN unique_violation THEN RAISE EXCEPTION 'CODE_TAKEN';
    WHEN check_violation OR invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format THEN
      RAISE EXCEPTION 'INVALID_CAMPAIGN';
  END;

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (auth.uid(), CASE WHEN _id IS NULL THEN 'create_discount_campaign' ELSE 'update_discount_campaign' END,
          'discount_campaigns', v_id, _data - 'banner_text');
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.upsert_discount_campaign(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_discount_campaign(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_discount_campaign_active(_id uuid, _active boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public._sa_require('discounts.manage');
  UPDATE public.discount_campaigns SET active = _active, updated_at = now() WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (auth.uid(), 'set_discount_campaign_active', 'discount_campaigns', _id, jsonb_build_object('active', _active));
END $$;
REVOKE ALL ON FUNCTION public.set_discount_campaign_active(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_discount_campaign_active(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.sa_list_referrals()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public._sa_require('referrals.view');
  RETURN jsonb_build_object(
    'referrals', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'status', r.status, 'reject_reason', r.reject_reason, 'created_at', r.created_at, 'qualified_at', r.qualified_at,
        'referrer_id', r.referrer_id, 'referrer_name', a.full_name, 'referred_id', r.referred_id, 'referred_name', b.full_name,
        'reward', (SELECT jsonb_build_object('id', w.id, 'percent', w.percent, 'status', w.status, 'expires_at', w.expires_at)
                     FROM public.referral_rewards w WHERE w.referral_id = r.id)
      ) ORDER BY r.created_at DESC)
      FROM (SELECT * FROM public.referrals ORDER BY created_at DESC LIMIT 500) r
      JOIN public.profiles a ON a.id = r.referrer_id JOIN public.profiles b ON b.id = r.referred_id), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.sa_list_referrals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sa_list_referrals() TO authenticated;

CREATE OR REPLACE FUNCTION public.sa_void_referral_reward(_reward_id uuid, _reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public._sa_require('referrals.manage');
  UPDATE public.referral_rewards SET status = 'void', void_reason = COALESCE(NULLIF(btrim(_reason), ''), 'voided_by_admin'), updated_at = now()
   WHERE id = _reward_id AND status IN ('available', 'reserved');
  IF NOT FOUND THEN RAISE EXCEPTION 'REWARD_NOT_VOIDABLE'; END IF;
  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (auth.uid(), 'void_referral_reward', 'referral_rewards', _reward_id, jsonb_build_object('reason', _reason));
END $$;
REVOKE ALL ON FUNCTION public.sa_void_referral_reward(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sa_void_referral_reward(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.sa_resolve_owed_back(_reward_id uuid, _note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public._sa_require('referrals.manage');
  UPDATE public.referral_rewards SET status = 'settled', void_reason = COALESCE(NULLIF(btrim(_note), ''), void_reason), updated_at = now()
   WHERE id = _reward_id AND status = 'owed_back';
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_OWED_BACK'; END IF;
  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (auth.uid(), 'resolve_owed_back_reward', 'referral_rewards', _reward_id, jsonb_build_object('note', _note));
END $$;
REVOKE ALL ON FUNCTION public.sa_resolve_owed_back(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sa_resolve_owed_back(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.sa_list_redemptions(_campaign uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public._sa_require('discounts.view');
  RETURN jsonb_build_object(
    'counts', COALESCE((SELECT jsonb_object_agg(campaign_id, jsonb_build_object('used', used, 'off', off))
                          FROM (SELECT campaign_id, count(*) FILTER (WHERE status IN ('reserved', 'redeemed')) AS used,
                                       COALESCE(sum(amount_off) FILTER (WHERE status = 'redeemed'), 0) AS off
                                  FROM public.discount_redemptions GROUP BY campaign_id) t), '{}'::jsonb),
    'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'campaign_id', r.campaign_id, 'doctor_name', p.full_name,
                         'amount_off', r.amount_off, 'status', r.status, 'created_at', r.created_at) ORDER BY r.created_at DESC)
                        FROM (SELECT * FROM public.discount_redemptions WHERE _campaign IS NULL OR campaign_id = _campaign
                               ORDER BY created_at DESC LIMIT 200) r
                        JOIN public.profiles p ON p.id = r.doctor_id), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.sa_list_redemptions(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sa_list_redemptions(uuid) TO authenticated;

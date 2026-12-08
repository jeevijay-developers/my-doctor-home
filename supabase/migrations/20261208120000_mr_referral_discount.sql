-- MR referral DISCOUNT for doctors (for review by the referrals/discounts owner).
--
-- A doctor linked to an MR (profiles.referred_by_mr_id) gets an "MR referral" discount on plan payments:
-- mr_doctor_discount_percent (default 5) on the doctor's first mr_doctor_discount_payments (default 5) REAL
-- captured plan payments. Both values are Super Admin settings in mr_commission_settings (see 20261208100000).
--
-- WHAT THIS CHANGES IN EXISTING (referrals_and_discounts) CODE - nothing else is touched:
--   1. plan_discount_quote: ONE new candidate block ("4. MR referral discount") added after the referral
--      reward block, plus two new variables. Same best-single-discount rule: it only wins when its rupee
--      saving is STRICTLY bigger than the coupon / sale / referral reward found before it (a tie keeps the
--      earlier source), it is capped by discount_max_percent and discount_min_charge like the others, and it
--      never stacks. Every other line of the function is byte-for-byte what is live today.
--   2. plan_upgrade_payments_discount_source_check: 'mr_referral' added to the allowed sources.
-- price_plan_order, _strip_order_discount, settle_plan_payment, get_discount_quote and the refund triggers are
-- NOT replaced. price_plan_order already writes discount_source / percent from the quote and only reserves a
-- coupon or reward when the quote carries a campaign_id / reward_id; an mr_referral quote carries neither, so
-- there is nothing to reserve, release or restore, and the abandoned-order strip resets it like any discount.
-- Custom-plan / per-doctor prices are never discounted (price_plan_order(_discountable => false)), as before.
--
-- The commission is already computed on plan_upgrade_payments.amount, i.e. what the doctor actually paid
-- AFTER this discount.
--
-- "First N payments": captured, kind = 'plan', amount > 0, NOT is_mock. Test payments never use a slot, a
-- refunded payment (status no longer 'captured') frees its slot again, an annual payment counts as one.
--
-- Requires 20261208100000_mr_commission.sql (mr_commission_settings + mr_setting_num) to be applied first.

DO $$
BEGIN
  IF to_regprocedure('public.mr_setting_num(text,numeric)') IS NULL THEN
    RAISE EXCEPTION 'Apply 20261208100000_mr_commission.sql first (mr_setting_num not found)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mr_commission_settings WHERE key = 'mr_doctor_discount_percent')
     OR NOT EXISTS (SELECT 1 FROM public.mr_commission_settings WHERE key = 'mr_doctor_discount_payments') THEN
    RAISE EXCEPTION 'mr_doctor_discount_* settings are missing; apply 20261208100000_mr_commission.sql first';
  END IF;
  IF to_regprocedure('public.plan_discount_quote(uuid,text,text,numeric,text)') IS NULL THEN
    RAISE EXCEPTION 'plan_discount_quote not found';
  END IF;
END $$;

-- 1. Allowed discount sources ---------------------------------------------------------------------------
ALTER TABLE public.plan_upgrade_payments DROP CONSTRAINT IF EXISTS plan_upgrade_payments_discount_source_check;
ALTER TABLE public.plan_upgrade_payments
  ADD CONSTRAINT plan_upgrade_payments_discount_source_check
  CHECK (discount_source IS NULL OR discount_source IN ('coupon', 'sale', 'referral', 'referral_welcome', 'mr_referral'));

-- 2. plan_discount_quote: live body + one new candidate block (marked NEW) -----------------------------------
CREATE OR REPLACE FUNCTION public.plan_discount_quote(_doctor uuid, _tier text, _period text, _list numeric, _code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_code text := NULLIF(upper(btrim(COALESCE(_code, ''))), '');
  v_cap numeric;
  v_is_new boolean;
  v_best jsonb := NULL;
  v_best_off numeric := 0;
  v_off numeric;
  v_status text := NULL;
  v_coupon_applied boolean := false;
  v_mr_pct numeric;      -- NEW
  v_mr_n integer;        -- NEW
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

  -- 3. Referral reward or welcome discount (biggest percent, then oldest)
  SELECT * INTO rw FROM public.referral_rewards
   WHERE referrer_id = _doctor AND status = 'available' AND expires_at > now()
     AND (kind = 'referrer' OR v_is_new)   -- the welcome discount is for the first paid plan payment only
   ORDER BY percent DESC, created_at LIMIT 1;
  IF FOUND THEN
    v_off := LEAST(round(_list * rw.percent / 100, 2), v_cap);
    IF v_off > v_best_off THEN
      v_best_off := v_off;
      v_best := jsonb_build_object('source', CASE WHEN rw.kind = 'referee' THEN 'referral_welcome' ELSE 'referral' END, 'reward_id', rw.id, 'percent', rw.percent);
    END IF;
  END IF;

  -- 4. NEW: MR referral discount. The doctor was linked to an MR; applies to the doctor's first N REAL captured
  --    plan payments (is_mock rows never use a slot; a refunded payment is no longer 'captured', so it frees its
  --    slot). A candidate like the others: strict > so an equal coupon / sale / reward keeps priority; same cap.
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = _doctor AND referred_by_mr_id IS NOT NULL) THEN
    v_mr_pct := public.mr_setting_num('mr_doctor_discount_percent', 5);
    v_mr_n   := public.mr_setting_num('mr_doctor_discount_payments', 5)::integer;
    IF v_mr_pct > 0 AND v_mr_n > 0
       AND (SELECT count(*) FROM public.plan_upgrade_payments
             WHERE doctor_id = _doctor AND kind = 'plan' AND status = 'captured' AND amount > 0
               AND NOT COALESCE(is_mock, false)) < v_mr_n THEN
      v_off := LEAST(round(_list * v_mr_pct / 100, 2), v_cap);
      IF v_off > v_best_off THEN
        v_best_off := v_off;
        v_best := jsonb_build_object('source', 'mr_referral', 'percent', v_mr_pct);
      END IF;
    END IF;
  END IF;

  v_coupon_applied := v_status = 'ok' AND v_best IS NOT NULL AND (v_best ->> 'source') = 'coupon';
  IF v_status = 'ok' AND NOT v_coupon_applied THEN v_status := 'better_offer'; END IF;

  RETURN COALESCE(v_best, jsonb_build_object('source', NULL))
    || jsonb_build_object('amount_off', v_best_off, 'final_amount', _list - v_best_off,
                          'coupon_status', v_status, 'coupon_applied', v_coupon_applied);
END $function$;

-- 3. What a doctor / MR may read: only the discount, never the commission rates -------------------------
-- Returns the two configured values to any signed-in user (doctor onboarding and the MR dashboard both state them).
-- Whether a given doctor actually gets the discount is decided only in plan_discount_quote.
CREATE OR REPLACE FUNCTION public.get_mr_referral_discount()
RETURNS TABLE (percent numeric, payments integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := (SELECT auth.uid());
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '28000';
  END IF;
  RETURN QUERY SELECT public.mr_setting_num('mr_doctor_discount_percent', 5),
                      public.mr_setting_num('mr_doctor_discount_payments', 5)::integer;
END;
$$;
REVOKE ALL ON FUNCTION public.get_mr_referral_discount() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_mr_referral_discount() TO authenticated;

NOTIFY pgrst, 'reload schema';

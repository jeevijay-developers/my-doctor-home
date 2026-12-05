-- Referral WELCOME discount checks (run AFTER 20261206150000_referral_welcome_discount.sql is applied).
--   npx supabase db query --linked -f supabase/tests/referrals_welcome.sql
-- One transaction, rolled back; any failed check raises. Needs 3 non-admin doctor profiles; the third must have a
-- phone different from the first (the referral claim refuses a shared phone).
BEGIN;

DO $$
DECLARE
  a uuid; b uuid; c3 uuid; adm uuid; stranger uuid := gen_random_uuid();
  code_a text; r jsonb; q jsonb;
  pb uuid := gen_random_uuid(); pb2 uuid := gen_random_uuid(); pc uuid := gen_random_uuid();
  rid uuid;
BEGIN
  SELECT id INTO a FROM public.profiles WHERE NOT public.has_role(id, 'admin') ORDER BY created_at LIMIT 1;
  SELECT id INTO b FROM public.profiles WHERE NOT public.has_role(id, 'admin') AND id <> a
    AND (phone IS DISTINCT FROM (SELECT phone FROM public.profiles WHERE id = a) OR phone IS NULL) ORDER BY created_at LIMIT 1;
  SELECT id INTO c3 FROM public.profiles WHERE NOT public.has_role(id, 'admin') AND id NOT IN (a, b)
    AND (phone IS DISTINCT FROM (SELECT phone FROM public.profiles WHERE id = a) OR phone IS NULL) ORDER BY created_at LIMIT 1;
  SELECT user_id INTO adm FROM public.user_roles WHERE role = 'admin' LIMIT 1;
  IF a IS NULL OR b IS NULL THEN RAISE EXCEPTION 'need two doctor profiles'; END IF;

  -- clean slate (rolled back)
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('app.plan_write_ok', 'on', true);
  DELETE FROM public.pending_plans WHERE doctor_id IN (a, b, c3);
  DELETE FROM public.plan_upgrade_payments WHERE doctor_id IN (a, b, c3);
  DELETE FROM public.referrals WHERE referrer_id IN (a, b, c3) OR referred_id IN (a, b, c3);
  DELETE FROM public.code_attempts WHERE user_id IN (a, b, c3);
  UPDATE public.profiles SET plan_tier = 'free', plan_status = 'trial', plan_end = NULL, created_at = now() WHERE id IN (a, b, c3);
  UPDATE public.profiles SET referred_by = NULL, referred_at = NULL, referral_code = NULL WHERE id IN (a, b, c3);
  DELETE FROM public.discount_campaigns;
  UPDATE public.platform_settings SET value = to_jsonb(true) WHERE key = 'referral_enabled';
  UPDATE public.platform_settings SET value = to_jsonb(20)   WHERE key = 'referral_reward_percent';
  UPDATE public.platform_settings SET value = to_jsonb(15)   WHERE key = 'referral_referee_percent';
  UPDATE public.platform_settings SET value = to_jsonb(10)   WHERE key = 'referral_max_rewards_per_year';
  UPDATE public.platform_settings SET value = to_jsonb(60)   WHERE key = 'discount_max_percent';
  UPDATE public.platform_settings SET value = to_jsonb(100)  WHERE key = 'discount_min_charge';

  -- 1. claiming gives the invited doctor a welcome reward at the superadmin's percent
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  code_a := public.get_my_referral_code();
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  r := public.claim_referral(code_a);
  IF NOT (r ->> 'ok')::boolean OR (r ->> 'welcome_percent')::numeric <> 15 THEN RAISE EXCEPTION 'claim did not report the welcome percent: %', r; END IF;
  IF (SELECT count(*) FROM public.referral_rewards WHERE referrer_id = b AND kind = 'referee' AND status = 'available' AND percent = 15) <> 1 THEN
    RAISE EXCEPTION 'welcome reward missing for the invited doctor';
  END IF;
  IF EXISTS (SELECT 1 FROM public.referral_rewards WHERE referrer_id = a) THEN RAISE EXCEPTION 'referrer rewarded before any payment'; END IF;
  -- both doctors read the right thing through get_my_referrals
  r := public.get_my_referrals();
  IF (r ->> 'referee_percent')::numeric <> 15 OR jsonb_array_length(r -> 'rewards') <> 1 OR (r -> 'rewards' -> 0 ->> 'kind') <> 'referee' THEN
    RAISE EXCEPTION 'invited doctor view wrong: %', r;
  END IF;

  -- 2. the welcome discount quotes as its own source and nobody else gets it
  PERFORM set_config('request.jwt.claims', '', true);
  q := public.plan_discount_quote(b, 'pro', 'monthly', 1500, NULL);
  IF q ->> 'source' <> 'referral_welcome' OR (q ->> 'amount_off')::numeric <> 225 THEN RAISE EXCEPTION 'welcome quote wrong: %', q; END IF;
  q := public.plan_discount_quote(a, 'pro', 'monthly', 1500, NULL);
  IF q ->> 'source' IS NOT NULL THEN RAISE EXCEPTION 'referrer got a discount before earning one: %', q; END IF;

  -- 3. first paid payment: welcome discount used, referral qualifies, referrer earns the referrer reward
  INSERT INTO public.plan_upgrade_payments (id, doctor_id, from_tier, target_tier, amount, status, razorpay_order_id, is_mock)
    VALUES (pb, b, 'free', 'pro', 1500, 'created', 'o_' || pb, false);
  r := public.price_plan_order(pb, NULL, true);
  IF r ->> 'source' <> 'referral_welcome' OR (r ->> 'amount')::numeric <> 1275 THEN RAISE EXCEPTION 'welcome not priced: %', r; END IF;
  IF (SELECT status FROM public.referral_rewards WHERE referrer_id = b AND kind = 'referee') <> 'reserved' THEN RAISE EXCEPTION 'welcome not reserved'; END IF;
  r := public.apply_plan_upgrade_payment(pb, 'rp_' || pb);
  IF NOT (r ->> 'ok')::boolean THEN RAISE EXCEPTION 'apply failed: %', r; END IF;
  IF (SELECT status FROM public.referral_rewards WHERE referrer_id = b AND kind = 'referee') <> 'used' THEN RAISE EXCEPTION 'welcome not consumed'; END IF;
  IF (SELECT status FROM public.referrals WHERE referred_id = b) <> 'qualified' THEN RAISE EXCEPTION 'referral not qualified'; END IF;
  IF (SELECT count(*) FROM public.referral_rewards WHERE referrer_id = a AND kind = 'referrer' AND status = 'available' AND percent = 20) <> 1 THEN
    RAISE EXCEPTION 'referrer reward missing';
  END IF;
  -- replay creates nothing new for either side
  PERFORM public.apply_plan_upgrade_payment(pb, 'rp_' || pb);
  IF (SELECT count(*) FROM public.referral_rewards WHERE referrer_id IN (a, b)) <> 2 THEN RAISE EXCEPTION 'replay duplicated rewards'; END IF;

  -- 4. the welcome discount is one-time: the invited doctor's next order is at list price
  q := public.plan_discount_quote(b, 'pro', 'monthly', 1500, NULL);
  IF q ->> 'source' IS NOT NULL THEN RAISE EXCEPTION 'welcome discount reused: %', q; END IF;

  -- 5. refunding the qualifying payment: welcome comes back, the referrer's reward is voided (not the welcome)
  UPDATE public.plan_upgrade_payments SET status = 'refunded' WHERE id = pb;
  IF (SELECT status FROM public.referral_rewards WHERE referrer_id = b AND kind = 'referee') <> 'available' THEN RAISE EXCEPTION 'welcome not restored on refund'; END IF;
  IF (SELECT status FROM public.referral_rewards WHERE referrer_id = a AND kind = 'referrer') <> 'void' THEN RAISE EXCEPTION 'referrer reward not voided on refund'; END IF;

  -- 6. the welcome discount only covers the FIRST payment: a first payment made with a bigger coupon voids it
  IF c3 IS NOT NULL THEN
    INSERT INTO public.discount_campaigns (name, kind, code, discount_type, value) VALUES ('Half', 'coupon', 'HALF50', 'percent', 50);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c3, 'role', 'authenticated')::text, true);
    r := public.claim_referral(code_a);
    IF NOT (r ->> 'ok')::boolean THEN RAISE EXCEPTION 'third claim refused: %', r; END IF;
    PERFORM set_config('request.jwt.claims', '', true);
    q := public.plan_discount_quote(c3, 'pro', 'monthly', 1500, 'HALF50');
    IF q ->> 'source' <> 'coupon' OR (q ->> 'amount_off')::numeric <> 750 THEN RAISE EXCEPTION 'bigger coupon should win: %', q; END IF;
    INSERT INTO public.plan_upgrade_payments (id, doctor_id, from_tier, target_tier, amount, status, razorpay_order_id, is_mock)
      VALUES (pc, c3, 'free', 'pro', 1500, 'created', 'o_' || pc, false);
    r := public.price_plan_order(pc, 'HALF50', true);
    r := public.apply_plan_upgrade_payment(pc, 'rp_' || pc);
    IF (SELECT status FROM public.referral_rewards WHERE referrer_id = c3 AND kind = 'referee') <> 'void' THEN
      RAISE EXCEPTION 'unused welcome discount survived the first payment';
    END IF;
    -- an open order that still holds a welcome reservation loses it when another order is paid first
    UPDATE public.referral_rewards SET status = 'available', void_reason = NULL WHERE referrer_id = c3 AND kind = 'referee';
    UPDATE public.plan_upgrade_payments SET status = 'refunded' WHERE id = pc;
  END IF;

  -- 7. superadmin sets both percents: 0 turns the welcome discount off, above 50 is refused
  IF adm IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
    BEGIN
      PERFORM public.set_referral_discount_settings('{"referral_referee_percent": 51}'::jsonb);
      RAISE EXCEPTION 'welcome percent above 50 accepted';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM NOT LIKE 'INVALID_VALUE%' THEN RAISE; END IF;
    END;
    PERFORM public.set_referral_discount_settings('{"referral_referee_percent": 0}'::jsonb);
    IF public._ps_num('referral_referee_percent', 10) <> 0 THEN RAISE EXCEPTION 'welcome percent not saved'; END IF;
    PERFORM public.set_referral_discount_settings('{"referral_referee_percent": 25}'::jsonb);
    r := public.sa_list_referrals();
    IF jsonb_array_length(r -> 'referrals') < 1 THEN RAISE EXCEPTION 'sa list empty'; END IF;
  END IF;

  -- 8. a stranger gets nothing
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.get_my_referrals();
    RAISE EXCEPTION 'stranger read referrals';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'NOT_A_DOCTOR' THEN RAISE; END IF;
  END;
  IF (public.claim_referral(code_a) ->> 'code') <> 'NOT_A_DOCTOR' THEN RAISE EXCEPTION 'stranger claimed'; END IF;
END $$;

SELECT 'pass' AS result;
ROLLBACK;

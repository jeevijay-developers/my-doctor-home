-- Referral + discount regression checks (run AFTER 20261205130000_referrals_and_discounts.sql and 20261206150000_referral_welcome_discount.sql are applied).
--   npx supabase db query --linked -f supabase/tests/referrals_discounts.sql
-- One transaction, rolled back; any failed check raises. Needs >= 2 doctor profiles with different phones.
BEGIN;

DO $$
DECLARE
  a uuid; b uuid; c3 uuid; adm uuid; stranger uuid := gen_random_uuid();
  code_a text; code_a2 text; r jsonb; q jsonb;
  pb uuid := gen_random_uuid(); px uuid := gen_random_uuid(); pa uuid := gen_random_uuid(); pa2 uuid := gen_random_uuid(); pb2 uuid := gen_random_uuid();
  camp uuid; sale uuid; n int; st text; msg text;
BEGIN
  SELECT id INTO a FROM public.profiles WHERE NOT public.has_role(id, 'admin') ORDER BY created_at LIMIT 1;
  SELECT id INTO b FROM public.profiles WHERE NOT public.has_role(id, 'admin') AND id <> a AND (phone IS DISTINCT FROM (SELECT phone FROM public.profiles WHERE id = a) OR phone IS NULL)
    ORDER BY created_at LIMIT 1;
  SELECT id INTO c3 FROM public.profiles WHERE NOT public.has_role(id, 'admin') AND id NOT IN (a, b) ORDER BY created_at LIMIT 1;
  SELECT user_id INTO adm FROM public.user_roles WHERE role = 'admin' LIMIT 1;
  IF a IS NULL OR b IS NULL THEN RAISE EXCEPTION 'need two doctor profiles'; END IF;

  -- clean slate for these doctors (rolled back)
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('app.plan_write_ok', 'on', true);
  DELETE FROM public.pending_plans WHERE doctor_id IN (a, b);
  DELETE FROM public.plan_upgrade_payments WHERE doctor_id IN (a, b);
  DELETE FROM public.referrals WHERE referrer_id IN (a, b) OR referred_id IN (a, b);
  UPDATE public.profiles SET plan_tier = 'free', plan_status = 'trial', plan_end = NULL, created_at = now() WHERE id IN (a, b);
  UPDATE public.profiles SET referred_by = NULL, referred_at = NULL, referral_code = NULL WHERE id IN (a, b);
  DELETE FROM public.discount_campaigns;

  UPDATE public.platform_settings SET value = to_jsonb(true) WHERE key = 'referral_enabled';
  UPDATE public.platform_settings SET value = to_jsonb(20)   WHERE key = 'referral_reward_percent';
  -- this file tests the referrer side on its own; the invited doctor's welcome discount is covered by referrals_welcome.sql
  INSERT INTO public.platform_settings (key, value) VALUES ('referral_referee_percent', to_jsonb(0)) ON CONFLICT (key) DO UPDATE SET value = to_jsonb(0);
  UPDATE public.platform_settings SET value = to_jsonb(10)   WHERE key = 'referral_max_rewards_per_year';
  UPDATE public.platform_settings SET value = to_jsonb(60)   WHERE key = 'discount_max_percent';
  UPDATE public.platform_settings SET value = to_jsonb(100)  WHERE key = 'discount_min_charge';

  -- 1. referral code: 8 chars, stable
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  code_a := public.get_my_referral_code();
  IF code_a !~ '^[A-HJKMNP-Z2-9]{8}$' THEN RAISE EXCEPTION 'bad code %', code_a; END IF;
  IF public.get_my_referral_code() <> code_a THEN RAISE EXCEPTION 'code not stable'; END IF;

  -- 2. a client cannot write referral columns directly
  BEGIN
    UPDATE public.profiles SET referred_by = a WHERE id = b;
    -- (this runs as the same JWT user a, targeting b: guard must refuse regardless of row)
    RAISE EXCEPTION 'direct referral write was allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Referral fields%' THEN RAISE; END IF;
  END;

  -- 3. claim rules
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  IF (public.claim_referral(code_a) ->> 'code') <> 'INVALID_CODE' THEN RAISE EXCEPTION 'self referral allowed'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  IF (public.claim_referral('ZZZZZZZZ') ->> 'code') <> 'INVALID_CODE' THEN RAISE EXCEPTION 'unknown code accepted'; END IF;
  r := public.claim_referral(lower(' ' || code_a || ' '));
  IF NOT (r ->> 'ok')::boolean THEN RAISE EXCEPTION 'valid claim refused: %', r; END IF;
  IF (public.claim_referral(code_a) ->> 'code') <> 'ALREADY_REFERRED' THEN RAISE EXCEPTION 'double claim'; END IF;
  -- mutual referral: a cannot claim b's code now (b was referred by a)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  code_a2 := public.get_my_referral_code();
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  IF (public.claim_referral(code_a2) ->> 'code') <> 'INVALID_CODE' THEN RAISE EXCEPTION 'referral loop allowed'; END IF;

  -- 4. coupon + sale quoting (superuser inserts campaigns)
  PERFORM set_config('request.jwt.claims', '', true);
  INSERT INTO public.discount_campaigns (name, kind, code, discount_type, value, per_doctor_limit)
    VALUES ('Welcome', 'coupon', 'WELCOME30', 'percent', 30, 1) RETURNING id INTO camp;
  INSERT INTO public.discount_campaigns (name, kind, discount_type, value, tiers, banner_text, per_doctor_limit)
    VALUES ('Winter Sale', 'auto', 'percent', 10, ARRAY['pro'], 'Winter sale: 10% off Pro', NULL) RETURNING id INTO sale;

  q := public.plan_discount_quote(b, 'pro', 'monthly', 1500, NULL);
  IF q ->> 'source' <> 'sale' OR (q ->> 'amount_off')::numeric <> 150 THEN RAISE EXCEPTION 'sale quote wrong: %', q; END IF;
  q := public.plan_discount_quote(b, 'premium', 'monthly', 4000, NULL);
  IF q ->> 'source' IS NOT NULL THEN RAISE EXCEPTION 'sale leaked to premium: %', q; END IF;
  q := public.plan_discount_quote(b, 'pro', 'monthly', 1500, 'welcome30');
  IF q ->> 'source' <> 'coupon' OR (q ->> 'amount_off')::numeric <> 450 OR NOT (q ->> 'coupon_applied')::boolean THEN RAISE EXCEPTION 'coupon should win: %', q; END IF;
  q := public.plan_discount_quote(b, 'pro', 'monthly', 1500, 'NOPE');
  IF q ->> 'coupon_status' <> 'invalid' THEN RAISE EXCEPTION 'invalid coupon not flagged: %', q; END IF;
  -- caps: max 60 percent and minimum charge
  UPDATE public.discount_campaigns SET discount_type = 'fixed', value = 5000 WHERE id = camp;
  q := public.plan_discount_quote(b, 'pro', 'monthly', 1500, 'WELCOME30');
  IF (q ->> 'amount_off')::numeric <> 900 THEN RAISE EXCEPTION 'cap (60%%) not applied: %', q; END IF;
  UPDATE public.platform_settings SET value = to_jsonb(100) WHERE key = 'discount_max_percent';
  q := public.plan_discount_quote(b, 'pro', 'monthly', 1500, 'WELCOME30');
  IF (q ->> 'amount_off')::numeric <> 1400 THEN RAISE EXCEPTION 'min charge not applied: %', q; END IF;
  UPDATE public.platform_settings SET value = to_jsonb(60) WHERE key = 'discount_max_percent';
  UPDATE public.discount_campaigns SET discount_type = 'percent', value = 30 WHERE id = camp;

  -- 5. rate limit on wrong codes
  IF c3 IS NOT NULL THEN
    FOR n IN 1..8 LOOP PERFORM public.plan_discount_quote(c3, 'pro', 'monthly', 1500, 'WRONG' || n); END LOOP;
    q := public.plan_discount_quote(c3, 'pro', 'monthly', 1500, 'WELCOME30');
    IF q ->> 'coupon_status' <> 'rate_limited' THEN RAISE EXCEPTION 'rate limit missing: %', q; END IF;
  END IF;

  -- 6. order pricing reserves the coupon; a newer order takes it over; an abandoned order keeps its hold
  INSERT INTO public.plan_upgrade_payments (id, doctor_id, from_tier, target_tier, amount, status, razorpay_order_id, is_mock, raw_response)
    VALUES (px, b, 'free', 'pro', 1500, 'created', 'o_' || px, false, '{"amount":150000}'::jsonb);
  r := public.price_plan_order(px, 'welcome30', true);
  IF NOT (r ->> 'ok')::boolean OR (r ->> 'amount')::numeric <> 1050 OR r ->> 'source' <> 'coupon' THEN RAISE EXCEPTION 'order not priced: %', r; END IF;
  IF (SELECT status FROM public.discount_redemptions WHERE payment_id = px) <> 'reserved' THEN RAISE EXCEPTION 'not reserved'; END IF;
  INSERT INTO public.plan_upgrade_payments (id, doctor_id, from_tier, target_tier, amount, status, razorpay_order_id, is_mock)
    VALUES (pb, b, 'free', 'pro', 1500, 'created', 'o_' || pb, false);
  r := public.price_plan_order(pb, 'BADCODE', true);
  IF (r ->> 'ok')::boolean OR r ->> 'code' <> 'COUPON_INVALID' THEN RAISE EXCEPTION 'bad code accepted at order: %', r; END IF;
  r := public.price_plan_order(pb, 'welcome30', true);
  IF NOT (r ->> 'ok')::boolean OR (r ->> 'amount')::numeric <> 1050 THEN RAISE EXCEPTION 'second order not priced: %', r; END IF;
  -- the older order is back at list price: the same coupon cannot be paid twice
  IF (SELECT amount FROM public.plan_upgrade_payments WHERE id = px) <> 1500
     OR (SELECT discount_amount FROM public.plan_upgrade_payments WHERE id = px) <> 0
     OR (SELECT (raw_response ->> 'amount')::int FROM public.plan_upgrade_payments WHERE id = px) <> 150000
     OR (SELECT status FROM public.discount_redemptions WHERE payment_id = px) <> 'released' THEN
    RAISE EXCEPTION 'older order kept its discount';
  END IF;
  UPDATE public.plan_upgrade_payments SET created_at = now() - interval '2 days' WHERE id = pb;
  PERFORM public.expire_abandoned_plan_orders();
  IF (SELECT status FROM public.discount_redemptions WHERE payment_id = pb) <> 'reserved'
     OR (SELECT status FROM public.plan_upgrade_payments WHERE id = pb) <> 'abandoned' THEN RAISE EXCEPTION 'abandoned hold lost too early'; END IF;
  UPDATE public.plan_upgrade_payments SET created_at = now() - interval '8 days' WHERE id = pb;
  PERFORM public.expire_abandoned_plan_orders();
  IF (SELECT amount FROM public.plan_upgrade_payments WHERE id = pb) <> 1500
     OR (SELECT status FROM public.discount_redemptions WHERE payment_id = pb) <> 'released' THEN RAISE EXCEPTION '8-day-old order kept discount'; END IF;
  -- re-price it for the rest of the test
  UPDATE public.plan_upgrade_payments SET created_at = now(), status = 'abandoned' WHERE id = pb;
  UPDATE public.plan_upgrade_payments SET status = 'created' WHERE id = pb;
  r := public.price_plan_order(pb, 'welcome30', true);
  IF (r ->> 'amount')::numeric <> 1050 THEN RAISE EXCEPTION 'reprice failed: %', r; END IF;
  UPDATE public.plan_upgrade_payments SET created_at = now() - interval '2 days' WHERE id = pb;
  PERFORM public.expire_abandoned_plan_orders();

  -- 7. a late payment on the abandoned order is honoured; first paid payment qualifies the referral
  r := public.apply_plan_upgrade_payment(pb, 'rp_' || pb);
  IF NOT (r ->> 'ok')::boolean THEN RAISE EXCEPTION 'apply failed: %', r; END IF;
  IF (SELECT status FROM public.discount_redemptions WHERE payment_id = pb) <> 'redeemed' THEN RAISE EXCEPTION 'redemption not redeemed'; END IF;
  IF (SELECT status FROM public.referrals WHERE referred_id = b) <> 'qualified' THEN RAISE EXCEPTION 'referral not qualified'; END IF;
  IF (SELECT count(*) FROM public.referral_rewards WHERE referrer_id = a AND status = 'available' AND percent = 20) <> 1 THEN
    RAISE EXCEPTION 'reward missing';
  END IF;
  -- replay creates nothing new
  PERFORM public.apply_plan_upgrade_payment(pb, 'rp_' || pb);
  IF (SELECT count(*) FROM public.referral_rewards WHERE referrer_id = a) <> 1 THEN RAISE EXCEPTION 'replay duplicated reward'; END IF;
  -- one use per doctor: the coupon is now used up for b
  IF public.plan_discount_quote(b, 'pro', 'monthly', 1500, 'WELCOME30') ->> 'coupon_status' <> 'used' THEN RAISE EXCEPTION 'per-doctor limit not enforced'; END IF;

  -- 8. the referrer's next order picks the reward (20% beats the 10% sale), reserves it, abandon gives it back
  INSERT INTO public.plan_upgrade_payments (id, doctor_id, from_tier, target_tier, amount, status, razorpay_order_id, is_mock)
    VALUES (pa, a, 'free', 'pro', 1500, 'created', 'o_' || pa, false);
  r := public.price_plan_order(pa, NULL, true);
  IF r ->> 'source' <> 'referral' OR (r ->> 'amount')::numeric <> 1200 THEN RAISE EXCEPTION 'reward not used: %', r; END IF;
  IF (SELECT status FROM public.referral_rewards WHERE referrer_id = a) <> 'reserved' THEN RAISE EXCEPTION 'reward not reserved'; END IF;
  -- custom-price doctors get no discount
  INSERT INTO public.plan_upgrade_payments (id, doctor_id, from_tier, target_tier, amount, status, razorpay_order_id, is_mock)
    VALUES (pa2, a, 'free', 'pro', 999, 'created', 'o_' || pa2, false);
  r := public.price_plan_order(pa2, NULL, false);
  IF (r ->> 'amount')::numeric <> 999 OR (r ->> 'discount_amount')::numeric <> 0 THEN RAISE EXCEPTION 'custom price discounted: %', r; END IF;
  IF (SELECT status FROM public.referral_rewards WHERE referrer_id = a) <> 'available' THEN RAISE EXCEPTION 'older order did not release reward'; END IF;
  DELETE FROM public.plan_upgrade_payments WHERE id = pa2;
  r := public.price_plan_order(pa, NULL, true);
  r := public.apply_plan_upgrade_payment(pa, 'rp_' || pa);
  IF (SELECT status FROM public.referral_rewards WHERE referrer_id = a) <> 'used' THEN RAISE EXCEPTION 'reward not consumed'; END IF;

  -- 9. refunds reverse: the referrer's own payment gives the reward back ...
  UPDATE public.plan_upgrade_payments SET status = 'refunded' WHERE id = pa;
  IF (SELECT status FROM public.referral_rewards WHERE referrer_id = a) <> 'available' THEN RAISE EXCEPTION 'refund did not restore reward'; END IF;
  --    ... and refunding the payment that earned it voids it
  UPDATE public.plan_upgrade_payments SET status = 'refunded' WHERE id = pb;
  IF (SELECT status FROM public.referral_rewards WHERE referrer_id = a) <> 'void' THEN RAISE EXCEPTION 'earning refund did not void reward'; END IF;
  IF (SELECT status FROM public.referrals WHERE referred_id = b) <> 'void' THEN RAISE EXCEPTION 'referral not voided'; END IF;
  IF (SELECT status FROM public.discount_redemptions WHERE payment_id = pb) <> 'released' THEN RAISE EXCEPTION 'coupon not released on refund'; END IF;

  -- 10. spent reward becomes owed_back (fresh referral: new referred doctor needed, so simulate on the row)
  UPDATE public.referrals SET status = 'qualified', qualifying_payment_id = pb WHERE referred_id = b;
  UPDATE public.referral_rewards SET status = 'used', void_reason = NULL WHERE referrer_id = a;
  UPDATE public.plan_upgrade_payments SET status = 'captured' WHERE id = pb;
  UPDATE public.plan_upgrade_payments SET status = 'refunded' WHERE id = pb;
  IF (SELECT status FROM public.referral_rewards WHERE referrer_id = a) <> 'owed_back' THEN RAISE EXCEPTION 'spent reward not owed_back'; END IF;

  -- 11. cap per year rejects further rewards
  IF c3 IS NOT NULL THEN
    DELETE FROM public.referrals WHERE referred_id = c3;
    DELETE FROM public.plan_upgrade_payments WHERE doctor_id = c3;
    UPDATE public.platform_settings SET value = to_jsonb(0) WHERE key = 'referral_max_rewards_per_year';
    PERFORM set_config('app.referral_write_ok', 'on', true);
    UPDATE public.profiles SET referred_by = a, referred_at = now() WHERE id = c3;
    INSERT INTO public.referrals (referrer_id, referred_id) VALUES (a, c3);
    PERFORM public._qualify_referral(c3, NULL);
    IF (SELECT reject_reason FROM public.referrals WHERE referred_id = c3) <> 'cap_reached' THEN RAISE EXCEPTION 'cap not enforced'; END IF;
    UPDATE public.platform_settings SET value = to_jsonb(10) WHERE key = 'referral_max_rewards_per_year';
  END IF;

  -- 12. permissions: strangers are refused everywhere
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  FOREACH msg IN ARRAY ARRAY['settings', 'campaign', 'toggle', 'list', 'void', 'redemptions', 'quote', 'myref'] LOOP
    BEGIN
      IF msg = 'settings' THEN PERFORM public.set_referral_discount_settings('{"discount_max_percent": 90}'::jsonb);
      ELSIF msg = 'campaign' THEN PERFORM public.upsert_discount_campaign(NULL, '{"kind":"auto","name":"x","discount_type":"percent","value":5}'::jsonb);
      ELSIF msg = 'toggle' THEN PERFORM public.set_discount_campaign_active(camp, false);
      ELSIF msg = 'list' THEN PERFORM public.sa_list_referrals();
      ELSIF msg = 'void' THEN PERFORM public.sa_void_referral_reward(gen_random_uuid());
      ELSIF msg = 'redemptions' THEN PERFORM public.sa_list_redemptions();
      ELSIF msg = 'quote' THEN PERFORM public.get_discount_quote('pro', 'monthly', 1500, NULL);
      ELSE PERFORM public.get_my_referrals(); END IF;
      RAISE EXCEPTION 'stranger allowed on %', msg;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'stranger allowed%' THEN RAISE; END IF;
    END;
  END LOOP;

  -- 13. superadmin path
  IF adm IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
    PERFORM public.set_referral_discount_settings('{"discount_max_percent": 55, "referral_reward_percent": 25}'::jsonb);
    IF public._ps_num('discount_max_percent', 0) <> 55 THEN RAISE EXCEPTION 'settings not saved'; END IF;
    BEGIN
      PERFORM public.set_referral_discount_settings('{"discount_max_percent": 55, "referral_reward_percent": 500}'::jsonb);
      RAISE EXCEPTION 'out of range accepted';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'out of range%' THEN RAISE; END IF; END;
    IF public._ps_num('referral_reward_percent', 0) <> 25 THEN RAISE EXCEPTION 'settings not all-or-nothing'; END IF;
    camp := public.upsert_discount_campaign(NULL, '{"kind":"coupon","name":"Spring","code":"spring-10","discount_type":"percent","value":10,"tiers":["pro"]}'::jsonb);
    IF (SELECT code FROM public.discount_campaigns WHERE id = camp) <> 'SPRING-10' THEN RAISE EXCEPTION 'code not normalised'; END IF;
    BEGIN
      PERFORM public.upsert_discount_campaign(NULL, '{"kind":"coupon","name":"Dup","code":"SPRING-10","discount_type":"percent","value":10}'::jsonb);
      RAISE EXCEPTION 'duplicate code accepted';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'duplicate%' THEN RAISE; END IF; END;
    BEGIN
      PERFORM public.upsert_discount_campaign(NULL, '{"kind":"coupon","name":"Bad","code":"BADONE","discount_type":"percent","value":150}'::jsonb);
      RAISE EXCEPTION 'percent over 100 accepted';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'percent%' THEN RAISE; END IF; END;
    IF (SELECT count(*) FROM public.admin_audit_log WHERE action IN ('create_discount_campaign', 'update_referral_discount_settings') AND created_at > now() - interval '1 minute') < 2 THEN
      RAISE EXCEPTION 'audit rows missing';
    END IF;
  END IF;

  -- 13b. wrapper still settles; min charge can never be 0; stranded reward holds come back
  IF pg_get_functiondef('public.apply_plan_upgrade_payment(uuid,text,text)'::regprocedure) NOT LIKE '%settle_plan_payment%' THEN
    RAISE EXCEPTION 'apply_plan_upgrade_payment lost its settlement hook';
  END IF;
  IF adm IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
    BEGIN
      PERFORM public.set_referral_discount_settings('{"discount_min_charge": 0}'::jsonb);
      RAISE EXCEPTION 'zero min charge accepted';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'zero%' THEN RAISE; END IF; END;
  END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.referral_rewards SET status = 'available' WHERE referrer_id = a;
  UPDATE public.referral_rewards SET status = 'reserved' WHERE referrer_id = a;
  PERFORM public.expire_abandoned_plan_orders();
  IF (SELECT status FROM public.referral_rewards WHERE referrer_id = a) <> 'available' THEN RAISE EXCEPTION 'stranded reward not released'; END IF;

  -- 14. public banner works for anon (no secrets in it)
  PERFORM set_config('request.jwt.claims', '', true);
  IF public.get_active_sale() ->> 'name' <> 'Winter Sale' OR (public.get_active_sale() ? 'code') THEN RAISE EXCEPTION 'active sale wrong'; END IF;
END $$;

SELECT 'pass' AS referrals_discounts;
ROLLBACK;

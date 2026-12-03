-- Annual billing regression checks (run AFTER 20261205090000_annual_billing.sql is applied).
--   npx supabase db query --linked -f supabase/tests/annual_billing.sql
-- One transaction, rolled back; any failed check raises an exception.
BEGIN;

DO $$
DECLARE
  d uuid;
  pay uuid := gen_random_uuid();
  pay2 uuid := gen_random_uuid();
  r jsonb;
  pr public.profiles%ROWTYPE;
  pp public.pending_plans%ROWTYPE;
BEGIN
  SELECT id INTO d FROM public.profiles ORDER BY created_at LIMIT 1;
  IF d IS NULL THEN RAISE EXCEPTION 'no doctor profile to test with'; END IF;

  -- trusted context for the setup
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('app.plan_write_ok', 'on', true);
  DELETE FROM public.pending_plans WHERE doctor_id = d;
  UPDATE public.profiles SET plan_tier = 'free', plan_status = 'trial', plan_end = NULL, plan_billing_period = 'monthly' WHERE id = d;

  -- 0. The annual prices are seeded and positive.
  IF (SELECT count(*) FROM public.platform_settings WHERE key IN ('pro_annual_price', 'premium_annual_price') AND (value)::numeric > 0) <> 2 THEN
    RAISE EXCEPTION 'annual prices are not seeded';
  END IF;

  -- 1. A monthly payment still gives 30 days and a monthly period (default column value).
  INSERT INTO public.plan_upgrade_payments (id, doctor_id, from_tier, target_tier, amount, status, razorpay_order_id, is_mock)
  VALUES (pay, d, 'free', 'pro', 1499, 'created', 'order_m_' || pay, false);
  r := public.apply_plan_upgrade_payment(pay, 'pay_m_' || pay);
  SELECT * INTO pr FROM public.profiles WHERE id = d;
  IF pr.plan_billing_period <> 'monthly' OR pr.plan_end > now() + interval '31 days' OR pr.plan_end < now() + interval '29 days' THEN
    RAISE EXCEPTION 'monthly payment wrong: % %', pr.plan_billing_period, pr.plan_end;
  END IF;

  -- 2. An annual payment on a live plan is scheduled for the end of the period and keeps its billing period.
  INSERT INTO public.plan_upgrade_payments (id, doctor_id, from_tier, target_tier, amount, status, razorpay_order_id, is_mock, billing_period)
  VALUES (pay2, d, 'pro', 'premium', 25000, 'created', 'order_a_' || pay2, false, 'annual');
  r := public.apply_plan_upgrade_payment(pay2, 'pay_a_' || pay2);
  IF (r->>'scheduled')::boolean IS NOT TRUE OR r->>'billing_period' <> 'annual' THEN RAISE EXCEPTION 'annual not scheduled: %', r; END IF;
  SELECT * INTO pp FROM public.pending_plans WHERE doctor_id = d;
  IF pp.billing_period <> 'annual' THEN RAISE EXCEPTION 'pending plan lost the billing period: %', pp.billing_period; END IF;

  -- 3. When it activates the year starts at the old period's end.
  UPDATE public.pending_plans SET activation_date = now() - interval '1 minute' WHERE doctor_id = d;
  UPDATE public.profiles SET plan_end = now() - interval '1 minute' WHERE id = d;
  PERFORM public.activate_scheduled_plans();
  SELECT * INTO pr FROM public.profiles WHERE id = d;
  IF pr.plan_tier <> 'premium' OR pr.plan_billing_period <> 'annual'
     OR pr.plan_end < now() + interval '364 days' OR pr.plan_end > now() + interval '367 days' THEN
    RAISE EXCEPTION 'annual activation wrong: % % %', pr.plan_tier, pr.plan_billing_period, pr.plan_end;
  END IF;

  -- 4. An annual payment with no live plan is immediate, for one year.
  DELETE FROM public.pending_plans WHERE doctor_id = d;
  UPDATE public.profiles SET plan_status = 'expired', plan_end = now() - interval '3 days', plan_billing_period = 'monthly' WHERE id = d;
  INSERT INTO public.plan_upgrade_payments (doctor_id, from_tier, target_tier, amount, status, razorpay_order_id, is_mock, billing_period)
  VALUES (d, 'premium', 'pro', 18000, 'created', 'order_a2_' || pay, false, 'annual')
  RETURNING id INTO pay2;
  r := public.apply_plan_upgrade_payment(pay2, 'pay_a2_' || pay);
  SELECT * INTO pr FROM public.profiles WHERE id = d;
  IF pr.plan_tier <> 'pro' OR pr.plan_billing_period <> 'annual' OR pr.plan_end < now() + interval '364 days' THEN
    RAISE EXCEPTION 'immediate annual wrong: % % %', pr.plan_tier, pr.plan_billing_period, pr.plan_end;
  END IF;

  -- 5. Only monthly / annual are accepted.
  BEGIN
    INSERT INTO public.plan_upgrade_payments (doctor_id, from_tier, target_tier, amount, status, billing_period)
    VALUES (d, 'pro', 'pro', 1, 'created', 'weekly');
    RAISE EXCEPTION 'a weekly billing period was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  RAISE NOTICE 'annual_billing checks passed';
END $$;

ROLLBACK;

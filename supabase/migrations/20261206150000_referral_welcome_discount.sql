-- Referral welcome discount: BOTH doctors are rewarded (owner decision 2026-12-05).
--  * The referrer keeps the reward from 20261205130000 (one-time % off their next plan payment, created when the
--    referred doctor's first paid plan payment is captured).
--  * NEW: the invited doctor gets a one-time % off their FIRST plan payment, created the moment they claim the code.
--    It lives in referral_rewards as kind = 'referee' so it reuses the whole reserve / use / refund lifecycle.
--  * Both percents are set by superadmin (referral_reward_percent, referral_referee_percent; 0 = no welcome discount).
--  * Still one discount per payment (biggest saving wins). The welcome discount only applies to the first paid plan
--    payment: once that payment is captured, an unused welcome discount is voided.
--  * The welcome percent is capped at 50 so it can never push the first payment below the 50%-of-list rule that
--    qualifies the referrer's reward.

INSERT INTO public.platform_settings (key, value) VALUES ('referral_referee_percent', to_jsonb(10))
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.referral_rewards
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'referrer' CHECK (kind IN ('referrer', 'referee'));
COMMENT ON COLUMN public.referral_rewards.referrer_id IS 'The doctor who holds the reward: the referrer (kind referrer) or the invited doctor (kind referee).';
ALTER TABLE public.referral_rewards DROP CONSTRAINT IF EXISTS referral_rewards_referral_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_referral_rewards_referral_kind ON public.referral_rewards (referral_id, kind);

ALTER TABLE public.plan_upgrade_payments DROP CONSTRAINT IF EXISTS plan_upgrade_payments_discount_source_check;
ALTER TABLE public.plan_upgrade_payments
  ADD CONSTRAINT plan_upgrade_payments_discount_source_check
  CHECK (discount_source IS NULL OR discount_source IN ('coupon', 'sale', 'referral', 'referral_welcome'));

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

  v_coupon_applied := v_status = 'ok' AND v_best IS NOT NULL AND (v_best ->> 'source') = 'coupon';
  IF v_status = 'ok' AND NOT v_coupon_applied THEN v_status := 'better_offer'; END IF;

  RETURN COALESCE(v_best, jsonb_build_object('source', NULL))
    || jsonb_build_object('amount_off', v_best_off, 'final_amount', _list - v_best_off,
                          'coupon_status', v_status, 'coupon_applied', v_coupon_applied);
END $$;
REVOKE ALL ON FUNCTION public.plan_discount_quote(uuid, text, text, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.plan_discount_quote(uuid, text, text, numeric, text) TO service_role;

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
   WHERE referrer_id = ref.referrer_id AND kind = 'referrer' AND status <> 'void' AND created_at > now() - interval '365 days';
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

  -- The welcome discount is for the FIRST paid plan payment only: once that payment is in, nothing else may use it.
  IF pay.amount > 0 AND NOT EXISTS (
       SELECT 1 FROM public.plan_upgrade_payments o
        WHERE o.doctor_id = pay.doctor_id AND o.id <> pay.id AND o.kind = 'plan' AND o.status = 'captured' AND o.amount > 0) THEN
    PERFORM public._strip_order_discount(ARRAY(
      SELECT p.id FROM public.plan_upgrade_payments p JOIN public.referral_rewards w ON w.id = p.reward_id
       WHERE p.doctor_id = pay.doctor_id AND p.id <> pay.id AND p.status IN ('created', 'abandoned')
         AND p.discount_amount > 0 AND w.kind = 'referee'));
    UPDATE public.referral_rewards SET status = 'void', void_reason = 'first_payment_made', updated_at = now()
     WHERE referrer_id = pay.doctor_id AND kind = 'referee' AND status IN ('available', 'reserved')
       AND id IS DISTINCT FROM pay.reward_id;
  END IF;

  -- A first payment squeezed down by a big discount (a throw-away account paying the minimum) does not qualify.
  IF pay.amount > 0 AND pay.amount >= 0.5 * COALESCE(pay.list_amount, pay.amount) AND NOT EXISTS (
       SELECT 1 FROM public.plan_upgrade_payments o
        WHERE o.doctor_id = pay.doctor_id AND o.id <> pay.id AND o.kind = 'plan' AND o.status = 'captured' AND o.amount > 0) THEN
    PERFORM public._qualify_referral(pay.doctor_id, pay.id);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.settle_plan_payment(uuid) FROM PUBLIC, anon, authenticated;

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
         AND p.reward_id IN (SELECT w.id FROM public.referral_rewards w WHERE w.referral_id = ref.id AND w.kind = 'referrer')));
    UPDATE public.referrals SET status = 'void', reject_reason = 'qualifying_payment_refunded' WHERE id = ref.id;
    UPDATE public.referral_rewards
       SET status = CASE WHEN status = 'used' THEN 'owed_back' ELSE 'void' END,
           void_reason = 'qualifying_payment_refunded', updated_at = now()
     WHERE referral_id = ref.id AND kind = 'referrer' AND status IN ('available', 'reserved', 'used');
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.reverse_discounts_on_refund() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.claim_referral(_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me public.profiles%ROWTYPE;
  ref public.profiles%ROWTYPE;
  v_code text := upper(btrim(COALESCE(_code, '')));
  v_ref_id uuid;
  v_welcome numeric := public._ps_num('referral_referee_percent', 10);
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
  INSERT INTO public.referrals (referrer_id, referred_id) VALUES (ref.id, me.id) RETURNING id INTO v_ref_id;
  -- The invited doctor's own welcome discount (superadmin sets the percent; 0 turns it off).
  IF v_welcome > 0 THEN
    INSERT INTO public.referral_rewards (referrer_id, referral_id, kind, percent, expires_at)
    VALUES (me.id, v_ref_id, 'referee', v_welcome, now() + make_interval(days => public._ps_num('referral_reward_expiry_days', 365)::int));
  END IF;
  RETURN jsonb_build_object('ok', true, 'welcome_percent', CASE WHEN v_welcome > 0 THEN v_welcome ELSE NULL END);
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
    'referee_percent', public._ps_num('referral_referee_percent', 10),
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
                                          'created_at', w.created_at, 'kind', w.kind) ORDER BY w.created_at DESC)
        FROM public.referral_rewards w WHERE w.referrer_id = me), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.get_my_referrals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_referrals() TO authenticated;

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
                     FROM public.referral_rewards w WHERE w.referral_id = r.id AND w.kind = 'referrer'),
        'welcome', (SELECT jsonb_build_object('id', w.id, 'percent', w.percent, 'status', w.status, 'expires_at', w.expires_at)
                     FROM public.referral_rewards w WHERE w.referral_id = r.id AND w.kind = 'referee')
      ) ORDER BY r.created_at DESC)
      FROM (SELECT * FROM public.referrals ORDER BY created_at DESC LIMIT 500) r
      JOIN public.profiles a ON a.id = r.referrer_id JOIN public.profiles b ON b.id = r.referred_id), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.sa_list_referrals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sa_list_referrals() TO authenticated;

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
        WHEN 'referral_referee_percent' THEN n BETWEEN 0 AND 50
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

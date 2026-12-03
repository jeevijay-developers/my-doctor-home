-- Annual plans for doctors.
--
-- * Prices live in platform_settings (pro_annual_price / premium_annual_price), next to the monthly
--   pro_default_price / premium_default_price, and are editable by superadmin (Flags > Plan Pricing).
-- * A purchase records its billing period ('monthly' | 'annual') on plan_upgrade_payments; a scheduled
--   plan carries it on pending_plans; the doctor's current period is profiles.plan_billing_period.
-- * Annual = one year of access (interval '1 year'); monthly stays 30 days. Annual is for the standard
--   price only: a custom plan / per-doctor custom price is monthly (create-plan-upgrade-order refuses annual then).

-- 1. Default annual prices (ON CONFLICT DO NOTHING: a price superadmin already set is never overwritten).
INSERT INTO public.platform_settings (key, value, updated_at)
VALUES
  ('pro_annual_price',     to_jsonb(18000), now()),
  ('premium_annual_price', to_jsonb(25000), now())
ON CONFLICT (key) DO NOTHING;

-- 2. Billing period columns.
ALTER TABLE public.plan_upgrade_payments
  ADD COLUMN IF NOT EXISTS billing_period text NOT NULL DEFAULT 'monthly';
ALTER TABLE public.plan_upgrade_payments DROP CONSTRAINT IF EXISTS plan_upgrade_payments_billing_period_check;
ALTER TABLE public.plan_upgrade_payments
  ADD CONSTRAINT plan_upgrade_payments_billing_period_check CHECK (billing_period IN ('monthly', 'annual'));

ALTER TABLE public.pending_plans
  ADD COLUMN IF NOT EXISTS billing_period text NOT NULL DEFAULT 'monthly';
ALTER TABLE public.pending_plans DROP CONSTRAINT IF EXISTS pending_plans_billing_period_check;
ALTER TABLE public.pending_plans
  ADD CONSTRAINT pending_plans_billing_period_check CHECK (billing_period IN ('monthly', 'annual'));

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS plan_billing_period text NOT NULL DEFAULT 'monthly';
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_plan_billing_period_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_plan_billing_period_check CHECK (plan_billing_period IN ('monthly', 'annual'));

-- 3. A doctor or their staff can never write the billing period from the browser (same guard as plan_end).
--    Bodies are the live ones (20261028120000) plus plan_billing_period.
CREATE OR REPLACE FUNCTION public.guard_doctor_plan_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND auth.uid() = OLD.id
     AND NOT public.has_role(auth.uid(), 'admin')
     AND current_setting('app.plan_write_ok', true) IS DISTINCT FROM 'on' THEN
    IF NEW.plan_tier IS DISTINCT FROM OLD.plan_tier
       OR NEW.plan_status IS DISTINCT FROM OLD.plan_status
       OR NEW.plan_end IS DISTINCT FROM OLD.plan_end
       OR NEW.plan_billing_period IS DISTINCT FROM OLD.plan_billing_period
       OR NEW.trial_start IS DISTINCT FROM OLD.trial_start
       OR NEW.trial_end IS DISTINCT FROM OLD.trial_end
       OR NEW.custom_plan_price IS DISTINCT FROM OLD.custom_plan_price
       OR NEW.commission_percent IS DISTINCT FROM OLD.commission_percent
       OR NEW.razorpay_account_id IS DISTINCT FROM OLD.razorpay_account_id
       OR NEW.razorpay_account_status IS DISTINCT FROM OLD.razorpay_account_status
       OR NEW.razorpay_payment_enabled IS DISTINCT FROM OLD.razorpay_payment_enabled THEN
      RAISE EXCEPTION 'Plan and billing settings can only be changed through checkout or by support';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_staff_profile_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.staff_doctor_id(auth.uid()) IS NOT NULL THEN
    IF NEW.plan_status IS DISTINCT FROM OLD.plan_status
       OR NEW.plan_tier IS DISTINCT FROM OLD.plan_tier
       OR NEW.plan_end IS DISTINCT FROM OLD.plan_end
       OR NEW.plan_billing_period IS DISTINCT FROM OLD.plan_billing_period
       OR NEW.trial_start IS DISTINCT FROM OLD.trial_start
       OR NEW.trial_end IS DISTINCT FROM OLD.trial_end
       OR NEW.custom_plan_price IS DISTINCT FROM OLD.custom_plan_price
       OR NEW.commission_percent IS DISTINCT FROM OLD.commission_percent
       OR NEW.razorpay_account_id IS DISTINCT FROM OLD.razorpay_account_id
       OR NEW.razorpay_account_status IS DISTINCT FROM OLD.razorpay_account_status
       OR NEW.razorpay_payment_enabled IS DISTINCT FROM OLD.razorpay_payment_enabled THEN
      RAISE EXCEPTION 'Staff are not permitted to change billing/plan settings';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- 4. apply_plan_upgrade_payment: the LIVE production body (seat logic included, untouched) with the billing
--    period carried through. This migration is numbered BEFORE 20261205100000_premium_includes_multi_doctor.sql,
--    whose version of this function carries the same billing-period lines, so applying that one later (or in
--    order) can never drop annual billing.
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
  v_reason text;
  v_qty integer;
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

  v_period := COALESCE(pay.billing_period, 'monthly');
  v_span := CASE WHEN v_period = 'annual' THEN interval '1 year' ELSE interval '30 days' END;

  IF pay.status = 'captured' THEN
    IF pay.kind = 'seats' THEN
      -- "Applied" only if the seats actually exist; a captured payment that was not applied
      -- stays an open refund, never a success.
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

  -- Extra doctor seats: re-check everything inside the lock. If the order is stale, the plan lapsed,
  -- was cancelled or shortened, the feature was switched off or the cap was reached between order
  -- and capture, the money is recorded, flagged needs_refund and the owner is told.
  IF pay.kind = 'seats' THEN
    v_qty := COALESCE(pay.seats_quantity, 0);
    v_reason := CASE
      WHEN prof.plan_status = 'cancelled' THEN 'cancelled'
      WHEN NOT (prof.plan_tier = 'premium' AND prof.plan_status = 'active'
                AND prof.plan_end IS NOT NULL AND prof.plan_end > now()) THEN 'plan_lapsed'
      WHEN NOT COALESCE(public.clinic_multi_doctor_enabled(pay.doctor_id), false) THEN 'not_enabled'
      WHEN v_qty < 1 THEN 'invalid_qty'
      WHEN pay.period_end IS NULL OR pay.period_end <= now() THEN 'order_expired'
      WHEN prof.plan_end < pay.period_end - interval '60 seconds' THEN 'plan_changed'
      WHEN COALESCE((SELECT extra_seats FROM public.clinic_doctor_seats WHERE doctor_id = pay.doctor_id), 0)
           + COALESCE((SELECT sum(quantity)::integer FROM public.clinic_seat_periods
                        WHERE doctor_id = pay.doctor_id AND starts_at <= now() AND ends_at > now()), 0)
           + v_qty > public.platform_int_setting('doctor_seat_max', 15) - 1 THEN 'cap_exceeded'
    END;
    IF v_reason IS NOT NULL THEN
      INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
      VALUES (NULL, 'seat_payment_not_applied_' || v_reason, 'plan_upgrade_payments', pay.id,
        jsonb_build_object('doctor_id', pay.doctor_id, 'seats', v_qty, 'amount', pay.amount));
      PERFORM public.flag_payment_needs_refund(pay.id, v_reason,
        'We received your payment for extra doctor seats, but the seats could not be added to your clinic. We will refund the payment or help you buy the seats again.');
      RETURN jsonb_build_object('ok', false, 'code', v_reason, 'kind', 'seats', 'needs_refund', true);
    END IF;
    -- The period is exactly what was ordered and paid for: [now, the order's period_end).
    INSERT INTO public.clinic_seat_periods (doctor_id, quantity, starts_at, ends_at, payment_id)
    VALUES (pay.doctor_id, v_qty, now(), pay.period_end, pay.id);
    RETURN jsonb_build_object('ok', true, 'kind', 'seats', 'plan_tier', prof.plan_tier,
      'seats_quantity', v_qty, 'period_end', pay.period_end,
      'seat_limit', public.clinic_doctor_seat_limit(pay.doctor_id));
  END IF;

  -- A suspended doctor cannot buy their way out of suspension; the money is
  -- recorded and flagged for manual refund instead.
  IF prof.plan_status = 'cancelled' THEN
    INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
    VALUES (NULL, 'plan_payment_not_applied_suspended', 'plan_upgrade_payments', pay.id,
      jsonb_build_object('doctor_id', pay.doctor_id, 'target_tier', pay.target_tier, 'amount', pay.amount));
    RETURN jsonb_build_object('ok', false, 'code', 'suspended');
  END IF;

  -- Seats bought inside a renewal order (Premium renewals only).
  v_seats := COALESCE(pay.seats_quantity, 0);
  IF v_seats > 0 AND pay.target_tier <> 'premium' THEN
    INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
    VALUES (NULL, 'renewal_seats_not_applied_tier', 'plan_upgrade_payments', pay.id,
      jsonb_build_object('doctor_id', pay.doctor_id, 'target_tier', pay.target_tier, 'seats', v_seats));
    PERFORM public.flag_payment_needs_refund(pay.id, 'renewal_seats_not_applied_tier',
      'Your renewal included extra doctor seats, but seats can only be added to a Premium plan. We will refund the seats or help you buy them again.');
    v_clamped := true;
    v_seats := 0;
  END IF;

  -- Live paid plan -> schedule for the end of the current period.
  IF prof.plan_status = 'active' AND prof.plan_end IS NOT NULL AND prof.plan_end > now() THEN
    SELECT payment_id INTO v_old_payment FROM public.pending_plans WHERE doctor_id = pay.doctor_id LIMIT 1;
    IF v_old_payment IS NOT NULL AND v_old_payment IS DISTINCT FROM pay.id THEN
      INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
      VALUES (NULL, 'superseded_scheduled_plan_needs_refund', 'plan_upgrade_payments', v_old_payment,
        jsonb_build_object('doctor_id', pay.doctor_id, 'replaced_by_payment', pay.id));
      -- The superseded order's not-yet-started seats go with it (its money is flagged for refund).
      DELETE FROM public.clinic_seat_periods WHERE payment_id = v_old_payment AND starts_at > now();
    END IF;
    DELETE FROM public.pending_plans WHERE doctor_id = pay.doctor_id;
    INSERT INTO public.pending_plans (doctor_id, target_tier, activation_date, payment_id, billing_period)
    VALUES (pay.doctor_id, pay.target_tier, prof.plan_end, pay.id, v_period);
    IF v_seats > 0 THEN
      IF public.grant_renewal_seat_period(pay.id, pay.doctor_id, v_seats, prof.plan_end) THEN
        v_clamped := true;
      END IF;
    END IF;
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
  IF v_seats > 0 THEN
    IF public.grant_renewal_seat_period(pay.id, pay.doctor_id, v_seats, now()) THEN
      v_clamped := true;
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'plan_tier', pay.target_tier, 'scheduled', false, 'billing_period', v_period)
    || CASE WHEN v_clamped THEN jsonb_build_object('seats_clamped', true) ELSE '{}'::jsonb END;
END;
$function$;
REVOKE ALL ON FUNCTION public.apply_plan_upgrade_payment(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_plan_upgrade_payment(uuid, text, text) TO service_role;

-- 5. activate_scheduled_plans: live body (20261028130000) with the scheduled plan's billing period.
CREATE OR REPLACE FUNCTION public.activate_scheduled_plans()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  pending_row RECORD;
BEGIN
  PERFORM set_config('app.plan_write_ok', 'on', true);
  FOR pending_row IN
    DELETE FROM public.pending_plans
    WHERE id IN (
      SELECT id FROM public.pending_plans
      WHERE activation_date <= now()
      ORDER BY activation_date
      FOR UPDATE SKIP LOCKED
    )
    RETURNING doctor_id, target_tier, payment_id, activation_date, billing_period
  LOOP
    UPDATE public.profiles
    SET plan_tier = pending_row.target_tier,
        plan_status = CASE WHEN plan_status = 'cancelled'::public.plan_status
                           THEN 'cancelled'::public.plan_status
                           ELSE 'active'::public.plan_status END,
        plan_end = GREATEST(pending_row.activation_date, now() - interval '1 day')
                   + CASE WHEN pending_row.billing_period = 'annual' THEN interval '1 year' ELSE interval '30 days' END,
        plan_billing_period = pending_row.billing_period
    WHERE id = pending_row.doctor_id;

    INSERT INTO public.notifications (doctor_id, source_type, title, message)
    VALUES (
      pending_row.doctor_id,
      'direct_message',
      'Scheduled Plan Activated!',
      'Your ' || INITCAP(pending_row.target_tier) || CASE WHEN pending_row.billing_period = 'annual' THEN ' annual' ELSE '' END
        || ' plan is now active. Enjoy your upgraded features!'
    );

    INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
    VALUES (
      NULL, 'scheduled_plan_activated', 'profiles', pending_row.doctor_id,
      jsonb_build_object('tier', pending_row.target_tier, 'payment_id', pending_row.payment_id,
                         'billing_period', pending_row.billing_period, 'activated_at', now())
    );
  END LOOP;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.activate_scheduled_plans() FROM PUBLIC, anon, authenticated;

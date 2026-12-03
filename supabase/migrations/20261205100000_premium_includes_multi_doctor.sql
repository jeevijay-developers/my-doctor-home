-- Owner decision 2026-12-03: Multiple doctors is INCLUDED in Premium at no extra cost per doctor.
-- No seats are sold or charged any more.
--
--  * clinic_doctor_seat_limit(): feature off (Free/Pro/lapsed Premium, or the platform flag off) = 1;
--    otherwise the clinic's own override (clinic_doctor_seats.max_doctors_override) or the platform
--    fair-use cap `doctor_seat_max` ("maximum doctors per Premium clinic"). The free trial has Premium
--    access, so it gets the same limit. No extra_seats, no clinic_seat_periods, no trial seats.
--  * clinic_doctor_seats.extra_seats and old clinic_seat_periods rows are kept but IGNORED by the limit.
--  * set_clinic_doctor_limit(): superadmin sets / clears one clinic's override.
--    set_clinic_doctor_seats() is retired (answers SEATS_RETIRED).
--  * Seat purchase is refused everywhere in SQL (quote, renewal check, apply) whatever the price setting
--    says; the doctor_seat_price row is deleted. A historical seats order (none exist) can never create a
--    period: it is flagged needs_refund, and every replay keeps saying not_applied.
--  * get_clinic_doctor_access(): every old key stays (seat_limit = doctors allowed, seats_used = doctors in
--    use) but the purchase keys are inert, plus included_in_plan / doctor_limit_source.
--  * practitioner_within_seats() and the SEAT_LIMIT trigger are unchanged: a doctor ranked past the limit
--    (Premium lapsed) keeps every booking but takes no new ones.

-- 1. Per-clinic override ------------------------------------------------------------------------------
ALTER TABLE public.clinic_doctor_seats
  ADD COLUMN IF NOT EXISTS max_doctors_override integer;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.clinic_doctor_seats'::regclass
                   AND conname = 'clinic_doctor_seats_max_doctors_override_check') THEN
    ALTER TABLE public.clinic_doctor_seats
      ADD CONSTRAINT clinic_doctor_seats_max_doctors_override_check
      CHECK (max_doctors_override IS NULL OR max_doctors_override BETWEEN 1 AND 500);
  END IF;
END $$;

COMMENT ON TABLE public.clinic_doctor_seats IS
  'Per-clinic doctor settings set by a superadmin. max_doctors_override = maximum doctors for this clinic (NULL = platform doctor_seat_max). extra_seats is RETIRED (2026-12-03, Premium includes multiple doctors): kept for history, ignored by clinic_doctor_seat_limit().';
COMMENT ON COLUMN public.clinic_doctor_seats.extra_seats IS 'RETIRED: ignored. Kept for history only.';
COMMENT ON COLUMN public.clinic_doctor_seats.max_doctors_override IS 'Maximum doctors for this clinic (1..500). NULL = the platform setting doctor_seat_max.';

-- 2. The limit ----------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.clinic_doctor_seat_limit(_doctor_id uuid)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT COALESCE(public.clinic_multi_doctor_enabled(_doctor_id), false) THEN
    RETURN 1;
  END IF;
  RETURN GREATEST(1, COALESCE(
    (SELECT max_doctors_override FROM public.clinic_doctor_seats WHERE doctor_id = _doctor_id),
    public.platform_int_setting('doctor_seat_max', 15)));
END;
$$;
REVOKE ALL ON FUNCTION public.clinic_doctor_seat_limit(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clinic_doctor_seat_limit(uuid) TO authenticated, service_role;

-- 3. Superadmin: set / clear one clinic's limit (same authorization as the old set_clinic_doctor_seats) --
CREATE OR REPLACE FUNCTION public.set_clinic_doctor_limit(_doctor_id uuid, _limit integer, _reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_reason text := NULLIF(btrim(COALESCE(_reason, '')), '');
  v_old    integer;
BEGIN
  IF v_uid IS NULL
     OR NOT COALESCE(public.has_role(v_uid, 'admin') OR public.sa_has_permission(v_uid, 'plan_requests.manage'), false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  IF v_uid = _doctor_id THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  IF _doctor_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _doctor_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  END IF;
  IF _limit IS NOT NULL AND (_limit < 1 OR _limit > 500) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID');
  END IF;

  SELECT max_doctors_override INTO v_old FROM public.clinic_doctor_seats WHERE doctor_id = _doctor_id;
  INSERT INTO public.clinic_doctor_seats (doctor_id, extra_seats, max_doctors_override, set_by, set_at)
  VALUES (_doctor_id, 0, _limit, v_uid, now())
  ON CONFLICT (doctor_id) DO UPDATE
    SET max_doctors_override = EXCLUDED.max_doctors_override, set_by = EXCLUDED.set_by, set_at = now();
  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (v_uid, 'set_doctor_limit', 'clinic_doctor_seats', _doctor_id,
          jsonb_build_object('old', v_old, 'new', _limit, 'reason', v_reason));
  RETURN jsonb_build_object('ok', true, 'seat_limit', public.clinic_doctor_seat_limit(_doctor_id),
                            'max_doctors_override', _limit);
END;
$$;
REVOKE ALL ON FUNCTION public.set_clinic_doctor_limit(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_clinic_doctor_limit(uuid, integer, text) TO authenticated;

-- Retired: granting seats no longer changes anything.
CREATE OR REPLACE FUNCTION public.set_clinic_doctor_seats(_doctor_id uuid, _extra integer, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL
     OR NOT COALESCE(public.has_role(v_uid, 'admin') OR public.sa_has_permission(v_uid, 'plan_requests.manage'), false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  RETURN jsonb_build_object('ok', false, 'error', 'SEATS_RETIRED');
END;
$$;
REVOKE ALL ON FUNCTION public.set_clinic_doctor_seats(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_clinic_doctor_seats(uuid, integer, text) TO authenticated;

-- 4. Seat purchase: refused whatever the price setting says --------------------------------------------
DELETE FROM public.platform_settings WHERE key = 'doctor_seat_price';

CREATE OR REPLACE FUNCTION public.seat_order_quote(_doctor_id uuid, _qty integer)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT jsonb_build_object('ok', false, 'error', 'SEATS_RETIRED')
$$;
REVOKE ALL ON FUNCTION public.seat_order_quote(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seat_order_quote(uuid, integer) TO service_role;

-- Same caller rules as before (owner, or staff with billing.manage); the answer is always "not for sale".
CREATE OR REPLACE FUNCTION public.get_seat_order_quote(_qty integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_clinic uuid;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  v_clinic := CASE
    WHEN EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid) THEN v_uid
    WHEN COALESCE(public.staff_has_permission(v_uid, 'billing.manage'), false) THEN public.staff_doctor_id(v_uid)
  END;
  IF v_clinic IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  RETURN public.seat_order_quote(v_clinic, _qty);
END;
$$;
REVOKE ALL ON FUNCTION public.get_seat_order_quote(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_seat_order_quote(integer) TO authenticated;

-- A renewal order may carry no seats (NULL / 0); anything else is refused.
CREATE OR REPLACE FUNCTION public.renewal_seats_check(_doctor_id uuid, _qty integer)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT CASE WHEN COALESCE(_qty, 0) = 0 THEN jsonb_build_object('ok', true)
              ELSE jsonb_build_object('ok', false, 'error', 'SEATS_RETIRED') END
$$;
REVOKE ALL ON FUNCTION public.renewal_seats_check(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.renewal_seats_check(uuid, integer) TO service_role;

-- 5. apply_plan_upgrade_payment: live body (20261127100500) minus every way to create a seat period. ----
--    A seats order or renewal seats that somehow exist are recorded, flagged needs_refund, never applied.
DROP FUNCTION IF EXISTS public.grant_renewal_seat_period(uuid, uuid, integer, timestamptz);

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

-- 6. Launch settings: price and trial seats are retired (ignored and reported); max is 1..500 ------------
CREATE OR REPLACE FUNCTION public.multi_doctor_setting_valid(_key text, _value jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $$
DECLARE
  n numeric;
BEGIN
  IF _value IS NULL THEN
    RETURN false;
  END IF;
  IF _key = 'multi_doctor_enabled' THEN
    RETURN jsonb_typeof(_value) = 'boolean';
  ELSIF _key = 'doctor_seat_price' THEN
    IF jsonb_typeof(_value) = 'null' THEN
      RETURN true;   -- unset
    END IF;
    IF jsonb_typeof(_value) <> 'number' THEN
      RETURN false;
    END IF;
    n := (_value #>> '{}')::numeric;
    RETURN n > 0 AND n <= 100000;
  ELSIF _key IN ('doctor_seat_max', 'trial_extra_doctor_seats') THEN
    IF jsonb_typeof(_value) <> 'number' THEN
      RETURN false;
    END IF;
    n := (_value #>> '{}')::numeric;
    IF n <> trunc(n) THEN
      RETURN false;
    END IF;
    IF _key = 'doctor_seat_max' THEN
      RETURN n BETWEEN 1 AND 500;   -- maximum doctors per Premium clinic
    END IF;
    RETURN n BETWEEN 0 AND 5;
  END IF;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.multi_doctor_setting_valid(text, jsonb) FROM PUBLIC, anon, authenticated;

-- Keys doctor_seat_price and trial_extra_doctor_seats are RETIRED: accepted (so an older screen can still
-- save) but not written; the answer lists them in `ignored`. multi_doctor_enabled and doctor_seat_max
-- ("maximum doctors per Premium clinic") are validated and audited as before.
CREATE OR REPLACE FUNCTION public.set_multi_doctor_settings(_changes jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  k         text;
  v         jsonb;
  v_cur     jsonb;
  v_changed text[] := ARRAY[]::text[];
  v_ignored text[] := ARRAY[]::text[];
BEGIN
  IF v_uid IS NULL
     OR NOT COALESCE(public.has_role(v_uid, 'admin') OR public.sa_has_permission(v_uid, 'flags.manage'), false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  IF _changes IS NULL OR jsonb_typeof(_changes) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_VALUE');
  END IF;
  FOR k, v IN SELECT key, value FROM jsonb_each(_changes) LOOP
    IF k NOT IN ('multi_doctor_enabled', 'doctor_seat_price', 'doctor_seat_max', 'trial_extra_doctor_seats') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'INVALID_VALUE', 'key', k);
    END IF;
    IF k IN ('doctor_seat_price', 'trial_extra_doctor_seats') THEN
      CONTINUE;
    END IF;
    IF NOT COALESCE(public.multi_doctor_setting_valid(k, v), false) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'INVALID_VALUE', 'key', k);
    END IF;
  END LOOP;
  FOR k, v IN SELECT key, value FROM jsonb_each(_changes) LOOP
    IF k IN ('doctor_seat_price', 'trial_extra_doctor_seats') THEN
      v_ignored := v_ignored || k;
      CONTINUE;
    END IF;
    SELECT value INTO v_cur FROM public.platform_settings WHERE key = k;
    IF NOT FOUND OR v_cur IS DISTINCT FROM v THEN
      INSERT INTO public.platform_settings (key, value, updated_at) VALUES (k, v, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
      v_changed := v_changed || k;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true,
    'changed', (SELECT COALESCE(jsonb_agg(x ORDER BY x), '[]'::jsonb) FROM unnest(v_changed) AS x),
    'ignored', (SELECT COALESCE(jsonb_agg(x ORDER BY x), '[]'::jsonb) FROM unnest(v_ignored) AS x));
END;
$$;
REVOKE ALL ON FUNCTION public.set_multi_doctor_settings(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_multi_doctor_settings(jsonb) TO authenticated;

-- 7. Access summary: old keys stay, purchase keys are inert, plus included_in_plan / doctor_limit_source.
CREATE OR REPLACE FUNCTION public.get_clinic_doctor_access(_doctor_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_enabled boolean;
  v_over    integer;
BEGIN
  -- COALESCE: staff_doctor_id() is NULL for a non-staff caller, and NOT (false OR NULL) is
  -- NULL, which IF would treat as "not refused".
  IF NOT COALESCE(v_uid = _doctor_id OR public.staff_doctor_id(v_uid) = _doctor_id
                  OR public.has_role(v_uid, 'admin') OR public.sa_has_permission(v_uid, 'doctors.view'), false) THEN
    RETURN jsonb_build_object('error', 'FORBIDDEN');
  END IF;
  v_enabled := COALESCE(public.clinic_multi_doctor_enabled(_doctor_id), false);
  SELECT max_doctors_override INTO v_over FROM public.clinic_doctor_seats WHERE doctor_id = _doctor_id;
  RETURN jsonb_build_object(
    'enabled',     v_enabled,
    'has_feature', public.doctor_has_feature(_doctor_id, 'multi_doctor'),
    'seat_limit',  public.clinic_doctor_seat_limit(_doctor_id),
    'seats_used',  (SELECT count(*) FROM public.practitioners WHERE doctor_id = _doctor_id AND is_active AND is_bookable),
    'extra_seats', 0,
    'seat_max',    public.platform_int_setting('doctor_seat_max', 15),
    'seat_price',  NULL,
    'purchased_seats', 0,
    'seats_valid_until', NULL,
    'can_buy_seats', false,
    'included_in_plan', v_enabled,
    'doctor_limit_source', CASE WHEN v_enabled AND v_over IS NOT NULL THEN 'override' ELSE 'plan' END
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_clinic_doctor_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_clinic_doctor_access(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

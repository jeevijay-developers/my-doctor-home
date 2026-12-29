-- Easebuzz payment gateway (2026-12-28).
--
-- * payments.gateway / plan_upgrade_payments.gateway say which gateway an order belongs to:
--   'mock' (test payments, PAYMENT_MODE=mock) or 'easebuzz'. The razorpay_* columns are reused
--   for every gateway: razorpay_order_id = our order / Easebuzz txnid, razorpay_payment_id =
--   the gateway's payment id (Easebuzz easepayid), razorpay_signature = the verified gateway hash.
-- * doctor_payment_routing holds each clinic's Easebuzz split label: online booking money is split
--   to the doctor's own settlement account by Easebuzz. Superadmin sets it (doctors.edit) through
--   set_doctor_easebuzz_split_label; clients have no write policy. The clinic can read its own row.

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS gateway text;
ALTER TABLE public.plan_upgrade_payments
  ADD COLUMN IF NOT EXISTS gateway text;

UPDATE public.payments SET gateway = 'mock' WHERE gateway IS NULL AND is_mock;
UPDATE public.plan_upgrade_payments SET gateway = 'mock' WHERE gateway IS NULL AND is_mock;

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_gateway_check;
ALTER TABLE public.payments
  ADD CONSTRAINT payments_gateway_check CHECK (gateway IS NULL OR gateway IN ('mock', 'easebuzz'));
ALTER TABLE public.plan_upgrade_payments DROP CONSTRAINT IF EXISTS plan_upgrade_payments_gateway_check;
ALTER TABLE public.plan_upgrade_payments
  ADD CONSTRAINT plan_upgrade_payments_gateway_check CHECK (gateway IS NULL OR gateway IN ('mock', 'easebuzz'));

-- The callback/webhook looks orders up by txnid.
CREATE INDEX IF NOT EXISTS payments_gateway_order_idx
  ON public.payments (razorpay_order_id) WHERE gateway = 'easebuzz';
CREATE INDEX IF NOT EXISTS plan_upgrade_payments_gateway_order_idx
  ON public.plan_upgrade_payments (razorpay_order_id) WHERE gateway = 'easebuzz';

CREATE TABLE IF NOT EXISTS public.doctor_payment_routing (
  doctor_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  easebuzz_split_label text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT doctor_payment_routing_label_format
    CHECK (easebuzz_split_label IS NULL OR easebuzz_split_label ~ '^[A-Za-z0-9_.-]{1,64}$')
);

ALTER TABLE public.doctor_payment_routing ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Superadmin reads payment routing" ON public.doctor_payment_routing;
CREATE POLICY "Superadmin reads payment routing" ON public.doctor_payment_routing
  FOR SELECT USING (
    (SELECT public.has_role((SELECT auth.uid()), 'admin'::app_role))
    OR (SELECT public.sa_has_permission((SELECT auth.uid()), 'doctors.view'))
  );

DROP POLICY IF EXISTS "Clinic owner reads own payment routing" ON public.doctor_payment_routing;
CREATE POLICY "Clinic owner reads own payment routing" ON public.doctor_payment_routing
  FOR SELECT USING (doctor_id = (SELECT auth.uid()));

REVOKE ALL ON public.doctor_payment_routing FROM anon;
GRANT SELECT ON public.doctor_payment_routing TO authenticated;

-- Superadmin sets or clears (NULL / '') a clinic's split label. Owner or doctors.edit only.
CREATE OR REPLACE FUNCTION public.set_doctor_easebuzz_split_label(_doctor_id uuid, _label text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_label text := NULLIF(btrim(COALESCE(_label, '')), '');
  v_old text;
BEGIN
  IF NOT COALESCE(public.has_role(v_uid, 'admin'::app_role) OR public.sa_has_permission(v_uid, 'doctors.edit'), false) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _doctor_id) THEN
    RAISE EXCEPTION 'DOCTOR_NOT_FOUND';
  END IF;
  IF v_label IS NOT NULL AND v_label !~ '^[A-Za-z0-9_.-]{1,64}$' THEN
    RAISE EXCEPTION 'INVALID_LABEL';
  END IF;

  SELECT easebuzz_split_label INTO v_old FROM public.doctor_payment_routing WHERE doctor_id = _doctor_id;

  INSERT INTO public.doctor_payment_routing (doctor_id, easebuzz_split_label, updated_at, updated_by)
  VALUES (_doctor_id, v_label, now(), v_uid)
  ON CONFLICT (doctor_id) DO UPDATE
    SET easebuzz_split_label = EXCLUDED.easebuzz_split_label,
        updated_at = now(),
        updated_by = v_uid;

  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (v_uid, 'set_easebuzz_split_label', 'doctor_payment_routing', _doctor_id,
    jsonb_build_object('old', v_old, 'new', v_label));

  RETURN jsonb_build_object('ok', true, 'easebuzz_split_label', v_label);
END;
$$;

REVOKE ALL ON FUNCTION public.set_doctor_easebuzz_split_label(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_doctor_easebuzz_split_label(uuid, text) TO authenticated;

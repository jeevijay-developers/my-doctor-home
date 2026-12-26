-- Issuing is the side effect of printing, sharing or dispensing, so whoever may do one of those in the
-- clinic can issue. Same function as in 20261224143500_erx_audit.sql except for the caller rule.
-- Amending keeps the stricter rule: erx_can_change_rx(), amend_prescription() and the lock are untouched.
-- Check: supabase/tests/erx/17_issue_callers.sql
SET LOCAL lock_timeout = '5s';

-- Idempotent: a second call answers with the first issue time and logs nothing.
CREATE OR REPLACE FUNCTION public.issue_prescription(_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  rx public.prescriptions%ROWTYPE;
BEGIN
  SELECT * INTO rx FROM public.prescriptions WHERE id = _id FOR UPDATE;
  -- An unknown id and another clinic's id get the same answer.
  -- erx_can_change_rx: the owner and the author doctor login. The rest: any login of this clinic
  -- (doctor logins included) that may view, write or dispense it AND can see it under the clinic's clinical-visibility setting.
  IF NOT FOUND OR NOT (
       COALESCE(public.erx_can_change_rx(rx.doctor_id, rx.practitioner_id), false)
       OR (COALESCE(public.staff_doctor_id(auth.uid()) = rx.doctor_id, false)
           AND COALESCE(public.clinical_row_visible(rx.doctor_id, rx.patient_id, rx.practitioner_id), false)
           AND (COALESCE(public.staff_has_permission(auth.uid(), 'prescriptions.view'), false)
                OR COALESCE(public.staff_has_permission(auth.uid(), 'prescriptions.create'), false)
                OR COALESCE(public.staff_has_permission(auth.uid(), 'prescriptions.edit'), false)
                OR COALESCE(public.staff_has_permission(auth.uid(), 'pharmacy.dispense'), false)))) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT COALESCE(public.clinic_erx_enabled(rx.doctor_id), false) THEN
    RETURN jsonb_build_object('issued', false, 'reason', 'FEATURE_OFF');
  END IF;
  IF rx.issued_at IS NULL THEN
    UPDATE public.prescriptions SET issued_at = now(), issued_by = auth.uid()
     WHERE id = _id RETURNING * INTO rx;
    INSERT INTO public.erx_events (doctor_id, practitioner_id, user_id, kind, ref)
    VALUES (rx.doctor_id, rx.practitioner_id, auth.uid(), 'rx_issued',
            jsonb_build_object('prescription_id', rx.id, 'version', rx.version));
  END IF;
  RETURN jsonb_build_object('issued', true, 'issued_at', rx.issued_at);
END;
$$;
REVOKE ALL ON FUNCTION public.issue_prescription(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_prescription(uuid) TO authenticated;

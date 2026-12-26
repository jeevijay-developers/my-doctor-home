-- The slip prints its verification code before the PDF exists, but a prescription is only issued after
-- the file was saved. reserve_verify_code() gives it the code on its own, without issuing it:
-- verify_prescription() keeps answering {"ok": false} until issue_prescription() is called, and that
-- keeps the reserved code. Additive only. Check: supabase/tests/erx/19_reserve_code.sql
SET LOCAL lock_timeout = '5s';

-- Caller rule and code generation are the same as in issue_prescription()
-- (20261224205300_erx_verify.sql): change them together.
-- Idempotent. NULL when the clinic has no smart prescribing. Logs nothing: nothing was issued.
CREATE FUNCTION public.reserve_verify_code(_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  rx      public.prescriptions%ROWTYPE;
  v_alpha constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  v_bytes bytea;
  v_code  text;
BEGIN
  -- The row lock makes two devices reserving at once get the same code.
  SELECT * INTO rx FROM public.prescriptions WHERE id = _id FOR UPDATE;
  -- An unknown id and another clinic's id get the same answer.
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
    RETURN NULL;
  END IF;
  IF rx.verify_code IS NULL THEN
    FOR attempt IN 1..5 LOOP
      -- The 12 fully random bytes of a v4 uuid (6 to 9 hold its fixed bits).
      v_bytes := uuid_send(gen_random_uuid());
      SELECT string_agg(substr(v_alpha, 1 + get_byte(v_bytes, i) % 62, 1), '') INTO v_code
        FROM unnest(ARRAY[0, 1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15]) AS i;
      BEGIN
        UPDATE public.prescriptions SET verify_code = v_code WHERE id = _id RETURNING * INTO rx;
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        IF attempt = 5 THEN RAISE; END IF;
      END;
    END LOOP;
  END IF;
  RETURN rx.verify_code;
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_verify_code(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_verify_code(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- Verification code: issuing a prescription gives it one random 12-character code, printed on the slip,
-- and verify_prescription() lets anyone with the code check who issued it, when, and whether it was
-- amended. It never says anything about the patient or the medicines.
-- Additive only. Check: supabase/tests/erx/16_verify.sql
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.prescriptions ADD COLUMN verify_code text;
CREATE UNIQUE INDEX uq_prescriptions_verify_code ON public.prescriptions (verify_code)
  WHERE verify_code IS NOT NULL;

-- Clients may write prescriptions directly, so without this a login could clear a printed code or move
-- it to another prescription, or backdate or un-amend what verify_prescription() vouches for: only
-- issue_prescription() and amend_prescription() write these columns. Runs as the caller: inside those
-- two current_user is their owner.
CREATE FUNCTION public.guard_rx_issue_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION '%', TG_ARGV[0] USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_rx_issue_columns() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_a3_guard_rx_verify_code_insert
  BEFORE INSERT ON public.prescriptions
  FOR EACH ROW WHEN (NEW.verify_code IS NOT NULL)
  EXECUTE FUNCTION public.guard_rx_issue_columns('VERIFY_CODE_LOCKED');
CREATE TRIGGER trg_a3_guard_rx_verify_code_update
  BEFORE UPDATE ON public.prescriptions
  FOR EACH ROW WHEN (NEW.verify_code IS DISTINCT FROM OLD.verify_code)
  EXECUTE FUNCTION public.guard_rx_issue_columns('VERIFY_CODE_LOCKED');
CREATE TRIGGER trg_a3_guard_rx_issue_fields_insert
  BEFORE INSERT ON public.prescriptions
  FOR EACH ROW WHEN (NEW.issued_at IS NOT NULL OR NEW.issued_by IS NOT NULL OR NEW.version IS DISTINCT FROM 1)
  EXECUTE FUNCTION public.guard_rx_issue_columns('ISSUE_FIELDS_LOCKED');
CREATE TRIGGER trg_a3_guard_rx_issue_fields_update
  BEFORE UPDATE ON public.prescriptions
  FOR EACH ROW WHEN ((NEW.issued_at, NEW.issued_by, NEW.version) IS DISTINCT FROM (OLD.issued_at, OLD.issued_by, OLD.version))
  EXECUTE FUNCTION public.guard_rx_issue_columns('ISSUE_FIELDS_LOCKED');

-- Same function as in 20261224165800_erx_issue_callers.sql (the latest caller rule) plus the code.
-- Idempotent: a second call answers with the first issue time and code and logs nothing. A prescription
-- issued before codes existed gets its code on the next call.
CREATE OR REPLACE FUNCTION public.issue_prescription(_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  rx      public.prescriptions%ROWTYPE;
  v_first boolean;
  v_alpha constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  v_bytes bytea;
  v_code  text;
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
  v_first := rx.issued_at IS NULL;
  IF v_first OR rx.verify_code IS NULL THEN
    FOR attempt IN 1..5 LOOP
      -- The 12 fully random bytes of a v4 uuid (6 to 9 hold its fixed bits), from the server's strong
      -- random source; random() would be guessable.
      v_bytes := uuid_send(gen_random_uuid());
      SELECT string_agg(substr(v_alpha, 1 + get_byte(v_bytes, i) % 62, 1), '') INTO v_code
        FROM unnest(ARRAY[0, 1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15]) AS i;
      BEGIN
        UPDATE public.prescriptions
           SET issued_at = COALESCE(issued_at, now()),
               issued_by = CASE WHEN v_first THEN auth.uid() ELSE issued_by END,
               verify_code = COALESCE(verify_code, v_code)
         WHERE id = _id RETURNING * INTO rx;
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        IF attempt = 5 THEN RAISE; END IF;
      END;
    END LOOP;
  END IF;
  IF v_first THEN
    INSERT INTO public.erx_events (doctor_id, practitioner_id, user_id, kind, ref)
    VALUES (rx.doctor_id, rx.practitioner_id, auth.uid(), 'rx_issued',
            jsonb_build_object('prescription_id', rx.id, 'version', rx.version));
  END IF;
  RETURN jsonb_build_object('issued', true, 'issued_at', rx.issued_at, 'verify_code', rx.verify_code);
END;
$$;
REVOKE ALL ON FUNCTION public.issue_prescription(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_prescription(uuid) TO authenticated;

-- Public. Malformed, unknown and "clinic no longer has smart prescribing" all get the same answer.
-- The doctor is the prescription's own practitioners row (the owner's row mirrors their profile). A
-- doctor with no credentials on record gets null, never the owner's: this answer vouches for someone.
CREATE FUNCTION public.verify_prescription(_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_answer jsonb;
BEGIN
  IF COALESCE(_code, '') ~ '^[A-Za-z0-9]{12}$' THEN
    SELECT jsonb_build_object(
             'ok', true,
             'status', CASE WHEN rx.version > 1 THEN 'amended' ELSE 'issued' END,
             'issued_on', (rx.issued_at AT TIME ZONE 'Asia/Kolkata')::date,
             'version', rx.version,
             'doctor', jsonb_build_object(
               'name', regexp_replace(regexp_replace(pr.display_name, '^\s+|\s+$', '', 'g'), '^dr\.?\s+', '', 'i'),
               'registration_number', NULLIF(btrim(pr.registration_number), ''),
               'qualifications', NULLIF(btrim(pr.qualifications), ''),
               'clinic_name', COALESCE(NULLIF(btrim(p.clinic_name), ''),
                                       'Dr. ' || NULLIF(btrim(p.full_name), '') || ' Clinic')))
      INTO v_answer
      FROM public.prescriptions rx
      JOIN public.profiles p ON p.id = rx.doctor_id
      JOIN public.practitioners pr ON pr.id = rx.practitioner_id AND pr.doctor_id = rx.doctor_id
     WHERE rx.verify_code = _code
       AND rx.issued_at IS NOT NULL
       AND COALESCE(public.clinic_erx_enabled(rx.doctor_id), false);
  END IF;
  RETURN COALESCE(v_answer, '{"ok": false}'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.verify_prescription(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_prescription(text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

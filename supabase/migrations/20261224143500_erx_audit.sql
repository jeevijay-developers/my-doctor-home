-- Issued prescriptions: once issued, a prescription only changes through amend_prescription(), which
-- keeps the previous state in prescription_versions; prescribing events go to erx_events.
-- Applies only to clinics with smart prescribing (clinic_erx_enabled). Nothing is issued yet, so no
-- existing row is locked. Additive only. Check: supabase/tests/erx/06_audit.sql
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.prescriptions
  ADD COLUMN issued_at timestamptz,
  ADD COLUMN issued_by uuid,
  ADD COLUMN version integer NOT NULL DEFAULT 1,
  ADD COLUMN safety jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT prescriptions_safety_shape
      CHECK (jsonb_typeof(safety) = 'object' AND octet_length(safety::text) < 16384);

-- ---------------------------------------------------------------------------
-- Previous states of amended prescriptions. Written only by amend_prescription().
-- ---------------------------------------------------------------------------
CREATE TABLE public.prescription_versions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id uuid NOT NULL REFERENCES public.prescriptions(id) ON DELETE CASCADE,
  doctor_id       uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  version         integer NOT NULL,
  snapshot        jsonb NOT NULL,
  reason          text NOT NULL,
  changed_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT prescription_versions_unique UNIQUE (prescription_id, version)
);
CREATE INDEX idx_prescription_versions_doctor ON public.prescription_versions (doctor_id);

ALTER TABLE public.prescription_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prescription_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.prescription_versions TO authenticated;

CREATE POLICY "Owner views prescription versions" ON public.prescription_versions
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = doctor_id);

-- The EXISTS runs under the caller's own prescriptions policies, so a doctor login in an "own
-- patients only" clinic sees old versions only of prescriptions it can open.
CREATE POLICY "Staff view versions of visible prescriptions" ON public.prescription_versions
  FOR SELECT TO authenticated
  USING ((SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
         AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'prescriptions.view'))
         AND EXISTS (SELECT 1 FROM public.prescriptions p WHERE p.id = prescription_id));

-- ---------------------------------------------------------------------------
-- Insert-only event log (same pattern as queue_events). Written only by the functions below.
-- ---------------------------------------------------------------------------
CREATE TABLE public.erx_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id       uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  practitioner_id uuid,   -- no foreign key: the log must not block removing a doctor
  user_id         uuid,
  kind            text NOT NULL
    CONSTRAINT erx_events_kind_check CHECK (kind IN (
      'suggestion_shown', 'suggestion_accepted', 'suggestion_edited', 'suggestion_rejected',
      'safety_alert', 'safety_override', 'rx_issued', 'rx_amended')),
  ref             jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT erx_events_ref_shape CHECK (jsonb_typeof(ref) = 'object' AND octet_length(ref::text) <= 4096),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_erx_events_doctor_kind_created ON public.erx_events (doctor_id, kind, created_at DESC);

ALTER TABLE public.erx_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erx_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.erx_events TO authenticated;

CREATE POLICY "Owner views erx events" ON public.erx_events
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = doctor_id);
CREATE POLICY "Staff view erx events" ON public.erx_events
  FOR SELECT TO authenticated
  USING ((SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
         AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'prescriptions.view')));

-- ---------------------------------------------------------------------------
-- The lock
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_issued_rx()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_result public.prescriptions%ROWTYPE;
  v_patient_gone boolean := false;
BEGIN
  IF TG_OP = 'DELETE' THEN v_result := OLD; ELSE v_result := NEW; END IF;

  -- Service role, cron and migrations have no auth.uid(); amend_prescription() sets the flag.
  IF OLD.issued_at IS NULL
     OR auth.uid() IS NULL
     OR COALESCE(current_setting('app.rx_amend', true), '') = '1'
     OR NOT COALESCE(public.clinic_erx_enabled(OLD.doctor_id), false) THEN
    RETURN v_result;
  END IF;

  IF TG_OP = 'DELETE' THEN
    -- Depth > 1: removed because the whole clinic is being deleted (delete_clinic_prescriptions).
    IF pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'RX_ISSUED_LOCKED' USING ERRCODE = 'check_violation';
  END IF;

  -- Deleting a patient clears patient_id through the foreign key; that must keep working.
  IF OLD.patient_id IS NOT NULL AND NEW.patient_id IS NULL THEN
    v_patient_gone := NOT EXISTS (SELECT 1 FROM public.patients WHERE id = OLD.patient_id);
  END IF;

  -- Clearing issued_at would take the lock off, so it counts as a locked change.
  IF NEW.issued_at IS NULL
     OR (NEW.patient_id IS DISTINCT FROM OLD.patient_id AND NOT v_patient_gone)
     OR (NEW.patient_name, NEW.diagnosis, NEW.medicines, NEW.medications, NEW.advice, NEW.diet_advice,
         NEW.lifestyle_advice, NEW.follow_up_date, NEW.follow_up_instructions, NEW.date,
         NEW.patient_age, NEW.patient_weight, NEW.extra, NEW.practitioner_id, NEW.notes)
        IS DISTINCT FROM
        (OLD.patient_name, OLD.diagnosis, OLD.medicines, OLD.medications, OLD.advice, OLD.diet_advice,
         OLD.lifestyle_advice, OLD.follow_up_date, OLD.follow_up_instructions, OLD.date,
         OLD.patient_age, OLD.patient_weight, OLD.extra, OLD.practitioner_id, OLD.notes) THEN
    RAISE EXCEPTION 'RX_ISSUED_LOCKED' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_issued_rx() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_a2_guard_issued_rx
  BEFORE UPDATE OR DELETE ON public.prescriptions
  FOR EACH ROW WHEN (OLD.issued_at IS NOT NULL)
  EXECUTE FUNCTION public.guard_issued_rx();

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------
-- The clinic owner, the doctor who wrote it, or non-doctor staff with prescriptions.edit.
-- A doctor login never acts on another doctor's prescription. Internal: not callable by clients.
CREATE OR REPLACE FUNCTION public.erx_can_change_rx(_doctor_id uuid, _practitioner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(
    auth.uid() = _doctor_id
    OR CASE WHEN public.is_doctor_login(_doctor_id)
         THEN _practitioner_id = public.my_practitioner_id(_doctor_id)
         ELSE public.staff_doctor_id(auth.uid()) = _doctor_id
              AND public.staff_has_permission(auth.uid(), 'prescriptions.edit')
       END,
    false)
$$;
REVOKE ALL ON FUNCTION public.erx_can_change_rx(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- rx_issued / rx_amended are written only by the two functions below, so they can be trusted.
CREATE OR REPLACE FUNCTION public.log_erx_event(_kind text, _ref jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_staff  uuid := public.staff_doctor_id(v_uid);
  v_clinic uuid := COALESCE(v_staff, v_uid);
BEGIN
  IF v_uid IS NULL OR NOT COALESCE(
       CASE WHEN v_staff IS NOT NULL
         THEN public.staff_has_permission(v_uid, 'prescriptions.view')
              OR public.staff_has_permission(v_uid, 'prescriptions.create')
              OR public.staff_has_permission(v_uid, 'prescriptions.edit')
         ELSE EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid)
       END, false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT COALESCE(public.clinic_erx_enabled(v_clinic), false) THEN
    RETURN;
  END IF;
  IF NOT COALESCE(
       _kind IN ('suggestion_shown', 'suggestion_accepted', 'suggestion_edited', 'suggestion_rejected',
                 'safety_alert', 'safety_override')
       AND jsonb_typeof(_ref) = 'object' AND octet_length(_ref::text) <= 4096, false) THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.erx_events (doctor_id, practitioner_id, user_id, kind, ref)
  VALUES (v_clinic, public.my_practitioner_id(v_clinic), v_uid, _kind, _ref);
END;
$$;
REVOKE ALL ON FUNCTION public.log_erx_event(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_erx_event(text, jsonb) TO authenticated;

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
  IF NOT FOUND OR NOT public.erx_can_change_rx(rx.doctor_id, rx.practitioner_id) THEN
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

CREATE OR REPLACE FUNCTION public.amend_prescription(_id uuid, _patch jsonb, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  rx       public.prescriptions%ROWTYPE;
  nw       public.prescriptions%ROWTYPE;
  v_reason text := btrim(COALESCE(_reason, ''));
  k        text;
  v        jsonb;
  t        text;
  ok       boolean;
BEGIN
  SELECT * INTO rx FROM public.prescriptions WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.erx_can_change_rx(rx.doctor_id, rx.practitioner_id) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  -- This function bypasses row-level security, so it repeats the two update policies: everyone but
  -- the owner needs prescriptions.edit (a doctor login can have it revoked), and in a multi-doctor
  -- clinic only the author or the owner changes a prescription, not reception.
  IF auth.uid() <> rx.doctor_id
     AND (NOT COALESCE(public.staff_has_permission(auth.uid(), 'prescriptions.edit'), false)
          OR (NOT public.is_doctor_login(rx.doctor_id)
              AND COALESCE(public.clinic_multi_doctor_enabled(rx.doctor_id), true))) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT COALESCE(public.clinic_erx_enabled(rx.doctor_id), false) THEN
    RAISE EXCEPTION 'FEATURE_OFF' USING ERRCODE = 'check_violation';
  END IF;
  IF char_length(v_reason) NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION 'REASON_REQUIRED' USING ERRCODE = 'check_violation';
  END IF;

  IF _patch IS NULL OR jsonb_typeof(_patch) <> 'object' OR _patch = '{}'::jsonb THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  FOR k, v IN SELECT key, value FROM jsonb_each(_patch) LOOP
    t := jsonb_typeof(v);
    ok := CASE
      WHEN k = 'medicines' THEN t = 'array' AND NOT jsonb_path_exists(v, 'strict $[*] ? (@.type() != "object")')
      WHEN k IN ('extra', 'safety') THEN t = 'object'
      WHEN k IN ('patient_age', 'patient_weight') THEN t IN ('number', 'null')
      WHEN k = 'follow_up_date' THEN t = 'null' OR (t = 'string' AND (v #>> '{}') ~ '^\d{4}-\d{2}-\d{2}$')
      WHEN k IN ('diagnosis', 'advice', 'diet_advice', 'lifestyle_advice', 'follow_up_instructions', 'consult_mode')
        THEN t IN ('string', 'null')
      ELSE false
    END;
    IF NOT COALESCE(ok, false) THEN
      RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;

  INSERT INTO public.prescription_versions (prescription_id, doctor_id, version, snapshot, reason, changed_by)
  VALUES (rx.id, rx.doctor_id, rx.version, to_jsonb(rx), v_reason, auth.uid());

  BEGIN
    nw := jsonb_populate_record(rx, _patch);   -- keys that are not in the patch keep their value
    PERFORM set_config('app.rx_amend', '1', true);
    UPDATE public.prescriptions SET
      medicines = nw.medicines, diagnosis = nw.diagnosis, advice = nw.advice,
      diet_advice = nw.diet_advice, lifestyle_advice = nw.lifestyle_advice,
      follow_up_date = nw.follow_up_date, follow_up_instructions = nw.follow_up_instructions,
      extra = nw.extra, patient_age = nw.patient_age, patient_weight = nw.patient_weight,
      consult_mode = nw.consult_mode, safety = nw.safety, version = rx.version + 1
    WHERE id = rx.id;
    PERFORM set_config('app.rx_amend', '', true);   -- the flag covers this one update only
  EXCEPTION WHEN data_exception OR check_violation THEN
    -- A value the column refuses: an impossible date, an unknown consult mode, an oversized object.
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END;

  INSERT INTO public.erx_events (doctor_id, practitioner_id, user_id, kind, ref)
  VALUES (rx.doctor_id, rx.practitioner_id, auth.uid(), 'rx_amended',
          jsonb_build_object('prescription_id', rx.id, 'version', rx.version + 1));
  RETURN jsonb_build_object('ok', true, 'version', rx.version + 1);
END;
$$;
REVOKE ALL ON FUNCTION public.amend_prescription(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.amend_prescription(uuid, jsonb, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

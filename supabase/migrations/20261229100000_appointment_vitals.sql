-- Vitals recorded at the appointment (reception / nurse), so they arrive pre-filled on New prescription.
-- Plan: docs/superpowers/plans/2026-12-29-rx-autofill-vitals-plan.md (Task 4). Additive only.
-- Check: npx supabase db query --linked -f supabase/tests/appointment-vitals/01_vitals.sql
--
--  1. patient_vitals.visit_id stops being NOT NULL (an appointment-linked row has no visit) and the
--     table gains appointment_id (FK appointments, ON DELETE CASCADE, one row per appointment).
--     A CHECK says every row hangs off a visit OR an appointment. Existing rows all have a visit.
--  2. Trigger: an appointment-linked row must carry the appointment's own clinic and patient.
--  3. RPC record_appointment_vitals(_appointment_id, _vitals jsonb) -> jsonb (the only write path
--     the UI uses; validates like src/lib/prescriptionTemplate/vitals.ts).
--  4. A staff read policy so reception with appointments.view/edit can read the rows they record
--     (the old staff policy needs patients.medical_records). The existing RESTRICTIVE
--     "Clinical visibility between doctors" policy still narrows doctor logins; unchanged.
--  5. release_provisional_patient(): appointment-only vitals no longer keep a provisional patient alive.

-- ---- 1. Column, constraint, index -------------------------------------------------------------
ALTER TABLE public.patient_vitals ALTER COLUMN visit_id DROP NOT NULL;
ALTER TABLE public.patient_vitals
  ADD COLUMN IF NOT EXISTS appointment_id uuid REFERENCES public.appointments(id) ON DELETE CASCADE;

ALTER TABLE public.patient_vitals
  ADD CONSTRAINT patient_vitals_visit_or_appointment CHECK (visit_id IS NOT NULL OR appointment_id IS NOT NULL) NOT VALID;
ALTER TABLE public.patient_vitals VALIDATE CONSTRAINT patient_vitals_visit_or_appointment;

CREATE UNIQUE INDEX IF NOT EXISTS idx_patient_vitals_appointment
  ON public.patient_vitals(appointment_id) WHERE appointment_id IS NOT NULL;

-- ---- 2. Consistency trigger ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_patient_vitals_appointment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.appointment_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.appointments a
                  WHERE a.id = NEW.appointment_id
                    AND a.doctor_id = NEW.doctor_id
                    AND a.patient_id IS NOT DISTINCT FROM NEW.patient_id) THEN
    RAISE EXCEPTION 'VITALS_APPOINTMENT_MISMATCH' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_patient_vitals_appointment() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_a0_guard_patient_vitals_appointment ON public.patient_vitals;
CREATE TRIGGER trg_a0_guard_patient_vitals_appointment
BEFORE INSERT OR UPDATE OF appointment_id, doctor_id, patient_id ON public.patient_vitals
FOR EACH ROW EXECUTE FUNCTION public.guard_patient_vitals_appointment();

-- ---- 3. The RPC ---------------------------------------------------------------------------------
-- Keys of _vitals: blood_pressure ('sys/dia'), pulse, temperature (degF), spo2, respiratory_rate,
-- height (cm), weight (kg). Absent key = keep; JSON null or '' = clear. 'bmi' is ignored (computed).
-- Errors (message starts with the code): NOT_FOUND, FORBIDDEN, BAD_STATUS (cancelled / no_show),
-- NO_PATIENT, EMPTY (no vitals key given), INVALID_VALUE:<field>.
-- If every value ends up cleared the row is deleted and '{}' is returned.
-- created_at is refreshed on every save, so it means "last recorded at".
CREATE OR REPLACE FUNCTION public.record_appointment_vitals(_appointment_id uuid, _vitals jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  a       public.appointments%ROWTYPE;
  ex      public.patient_vitals%ROWTYPE;
  k       text;
  raw     jsonb;
  seen    int := 0;
  num     numeric;
  txt     text;
  m       text[];
  bp      text;  pulse numeric; temp numeric; spo2 numeric; rr numeric; ht numeric; wt numeric; bmi numeric;
  today   date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  saved   public.patient_vitals%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _vitals IS NULL OR jsonb_typeof(_vitals) <> 'object' THEN RAISE EXCEPTION 'EMPTY'; END IF;

  SELECT * INTO a FROM public.appointments WHERE id = _appointment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;

  IF NOT COALESCE(
       v_uid = a.doctor_id
       OR (public.staff_doctor_id(v_uid) = a.doctor_id
           AND (COALESCE(public.staff_has_permission(v_uid, 'appointments.edit'), false)
                OR EXISTS (SELECT 1 FROM public.staff_members sm
                            WHERE sm.id = v_uid AND sm.doctor_id = a.doctor_id AND sm.role = 'doctor'
                              AND sm.status = 'active' AND sm.practitioner_id IS NOT NULL
                              AND sm.practitioner_id = a.practitioner_id))),
       false) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF a.status::text IN ('cancelled', 'no_show') THEN RAISE EXCEPTION 'BAD_STATUS'; END IF;
  IF a.patient_id IS NULL THEN RAISE EXCEPTION 'NO_PATIENT'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('appt_vitals:' || _appointment_id::text));
  SELECT * INTO ex FROM public.patient_vitals WHERE appointment_id = _appointment_id;
  IF FOUND THEN
    bp := ex.blood_pressure; pulse := ex.pulse; temp := ex.temperature; spo2 := ex.spo2;
    rr := ex.respiratory_rate; ht := ex.height; wt := ex.weight;
  END IF;

  FOR k, raw IN SELECT * FROM jsonb_each(_vitals) LOOP
    IF k = 'bmi' THEN CONTINUE; END IF;
    IF k NOT IN ('blood_pressure', 'pulse', 'temperature', 'spo2', 'respiratory_rate', 'height', 'weight') THEN
      RAISE EXCEPTION 'INVALID_VALUE:%', k;
    END IF;
    seen := seen + 1;

    IF jsonb_typeof(raw) = 'null' OR (jsonb_typeof(raw) = 'string' AND btrim(raw #>> '{}') = '') THEN
      -- clear
      CASE k
        WHEN 'blood_pressure' THEN bp := NULL;
        WHEN 'pulse' THEN pulse := NULL;
        WHEN 'temperature' THEN temp := NULL;
        WHEN 'spo2' THEN spo2 := NULL;
        WHEN 'respiratory_rate' THEN rr := NULL;
        WHEN 'height' THEN ht := NULL;
        WHEN 'weight' THEN wt := NULL;
      END CASE;
      CONTINUE;
    END IF;

    IF k = 'blood_pressure' THEN
      IF jsonb_typeof(raw) <> 'string' THEN RAISE EXCEPTION 'INVALID_VALUE:blood_pressure'; END IF;
      m := regexp_match(btrim(raw #>> '{}'), '^(\d{2,3})\s*/\s*(\d{2,3})$');
      IF m IS NULL
         OR m[1]::int NOT BETWEEN 50 AND 300 OR m[2]::int NOT BETWEEN 30 AND 200
         OR m[2]::int >= m[1]::int THEN
        RAISE EXCEPTION 'INVALID_VALUE:blood_pressure';
      END IF;
      bp := m[1]::int || '/' || m[2]::int;
      CONTINUE;
    END IF;

    -- numeric vitals: a JSON number or a plain numeric string
    IF jsonb_typeof(raw) = 'number' THEN
      num := (raw #>> '{}')::numeric;
    ELSIF jsonb_typeof(raw) = 'string' AND btrim(raw #>> '{}') ~ '^\d{1,4}(\.\d{1,2})?$' THEN
      num := btrim(raw #>> '{}')::numeric;
    ELSE
      RAISE EXCEPTION 'INVALID_VALUE:%', k;
    END IF;

    CASE k
      WHEN 'pulse' THEN
        IF num NOT BETWEEN 20 AND 250 THEN RAISE EXCEPTION 'INVALID_VALUE:pulse'; END IF;
        pulse := num;
      WHEN 'temperature' THEN   -- always degF: a Celsius-looking 37.5 is refused
        IF num NOT BETWEEN 80 AND 115 THEN RAISE EXCEPTION 'INVALID_VALUE:temperature'; END IF;
        temp := num;
      WHEN 'spo2' THEN
        IF num NOT BETWEEN 50 AND 100 THEN RAISE EXCEPTION 'INVALID_VALUE:spo2'; END IF;
        spo2 := num;
      WHEN 'respiratory_rate' THEN
        IF num NOT BETWEEN 4 AND 80 THEN RAISE EXCEPTION 'INVALID_VALUE:respiratory_rate'; END IF;
        rr := num;
      WHEN 'height' THEN
        IF num NOT BETWEEN 30 AND 250 THEN RAISE EXCEPTION 'INVALID_VALUE:height'; END IF;
        ht := num;
      WHEN 'weight' THEN
        IF num NOT BETWEEN 1 AND 400 THEN RAISE EXCEPTION 'INVALID_VALUE:weight'; END IF;
        wt := num;
    END CASE;
  END LOOP;

  IF seen = 0 THEN RAISE EXCEPTION 'EMPTY'; END IF;

  IF ht IS NOT NULL AND wt IS NOT NULL THEN
    bmi := round(wt / ((ht / 100) ^ 2), 1);
    IF bmi NOT BETWEEN 5 AND 80 THEN bmi := NULL; END IF;
  END IF;

  IF bp IS NULL AND pulse IS NULL AND temp IS NULL AND spo2 IS NULL AND rr IS NULL AND ht IS NULL AND wt IS NULL THEN
    DELETE FROM public.patient_vitals WHERE appointment_id = _appointment_id;
    RETURN '{}'::jsonb;
  END IF;

  INSERT INTO public.patient_vitals AS pv
    (patient_id, doctor_id, appointment_id, recorded_date, blood_pressure, pulse, temperature, spo2,
     respiratory_rate, height, weight, bmi, created_by)
  VALUES (a.patient_id, a.doctor_id, a.id, today, bp, pulse, temp, spo2, rr, ht, wt, bmi, v_uid)
  ON CONFLICT (appointment_id) WHERE appointment_id IS NOT NULL DO UPDATE
    SET recorded_date = EXCLUDED.recorded_date, blood_pressure = EXCLUDED.blood_pressure,
        pulse = EXCLUDED.pulse, temperature = EXCLUDED.temperature, spo2 = EXCLUDED.spo2,
        respiratory_rate = EXCLUDED.respiratory_rate, height = EXCLUDED.height, weight = EXCLUDED.weight,
        bmi = EXCLUDED.bmi, created_at = now(), created_by = v_uid
  RETURNING pv.* INTO saved;

  -- Deliberately NOT copied to patients.weight / appointments.patient_weight: writing those fires
  -- trg_a6_sync_patient_vitals and the booking triggers. Vitals stay in patient_vitals only.
  RETURN to_jsonb(saved);
END;
$$;

REVOKE ALL ON FUNCTION public.record_appointment_vitals(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_appointment_vitals(uuid, jsonb) TO authenticated;

-- ---- 4. Staff read access to appointment-linked rows -------------------------------------------
DROP POLICY IF EXISTS "Staff read appointment vitals" ON public.patient_vitals;
CREATE POLICY "Staff read appointment vitals" ON public.patient_vitals
  FOR SELECT TO authenticated
  USING (
    appointment_id IS NOT NULL
    AND (SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
    AND (COALESCE(public.staff_has_permission((SELECT auth.uid()), 'appointments.view'), false)
         OR COALESCE(public.staff_has_permission((SELECT auth.uid()), 'appointments.edit'), false))
  );

-- ---- 5. Provisional patients: appointment-only vitals must not keep them alive -------------------
-- Same body as 20261029120000, except that patient_vitals rows with no visit (taken at an
-- appointment) do not count as a dependency; they go with the patient (ON DELETE CASCADE).
CREATE OR REPLACE FUNCTION public.release_provisional_patient(_pid uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  p   public.patients%ROWTYPE;
  fk  record;
  hit boolean;
BEGIN
  IF _pid IS NULL THEN RETURN false; END IF;

  SELECT * INTO p FROM public.patients WHERE id = _pid;
  IF NOT FOUND OR NOT p.auto_created OR p.total_visits <> 0
     OR COALESCE(btrim(p.notes), '') <> '' THEN
    RETURN false;
  END IF;

  IF p.phone <> '' THEN
    PERFORM pg_advisory_xact_lock(hashtext('patient:' || p.doctor_id::text || p.phone));
  END IF;

  IF EXISTS (SELECT 1 FROM public.appointments a
              WHERE a.patient_id = _pid
                AND a.status::text IN ('pending', 'confirmed', 'completed')) THEN
    RETURN false;
  END IF;

  FOR fk IN
    SELECT c.conrelid::regclass AS tbl, a.attname AS col
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
     WHERE c.contype = 'f'
       AND c.confrelid = 'public.patients'::regclass
       AND c.conrelid <> 'public.appointments'::regclass
  LOOP
    IF fk.tbl = 'public.patient_vitals'::regclass THEN
      SELECT EXISTS (SELECT 1 FROM public.patient_vitals WHERE patient_id = _pid AND visit_id IS NOT NULL) INTO hit;
    ELSE
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1)', fk.tbl, fk.col) INTO hit USING _pid;
    END IF;
    IF hit THEN RETURN false; END IF;
  END LOOP;

  DELETE FROM public.patients WHERE id = _pid;   -- appointments.patient_id -> NULL
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.release_provisional_patient(uuid) FROM PUBLIC, anon, authenticated;

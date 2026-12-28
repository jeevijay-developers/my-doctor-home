-- Patient facts for the prescribing safety checks: clinical flags (pregnancy, lactation, kidney), a link
-- from a drug allergy to the drug master, and prescribed medicines copied to the patient's medication list.
-- Flags and allergies are part of the medical record, so they do not depend on smart prescribing; the
-- medication write-back does (clinic_erx_enabled). Additive only.
-- Check: supabase/tests/erx/09_patient_flags.sql
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Clinical flags: one row per patient, same access rules as patient_allergies
-- ---------------------------------------------------------------------------
CREATE TABLE public.patient_clinical_flags (
  patient_id uuid PRIMARY KEY REFERENCES public.patients(id) ON DELETE CASCADE,
  doctor_id  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  pregnancy  text NOT NULL DEFAULT 'unknown'
    CONSTRAINT patient_clinical_flags_pregnancy CHECK (pregnancy IN ('unknown', 'no', 'yes')),
  lactating  boolean NOT NULL DEFAULT false,
  kidney     text NOT NULL DEFAULT 'unknown'
    CONSTRAINT patient_clinical_flags_kidney CHECK (kidney IN ('unknown', 'normal', 'mild', 'moderate', 'severe')),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_patient_clinical_flags_doctor ON public.patient_clinical_flags (doctor_id);

ALTER TABLE public.patient_clinical_flags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.patient_clinical_flags FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.patient_clinical_flags TO authenticated;

CREATE POLICY "Doctors can manage own patient clinical flags" ON public.patient_clinical_flags
  FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = doctor_id)
  WITH CHECK ((SELECT auth.uid()) = doctor_id);

CREATE POLICY "Staff can manage patient_clinical_flags with permission" ON public.patient_clinical_flags
  FOR ALL TO authenticated
  USING ((SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
         AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'patients.medical_records')))
  WITH CHECK ((SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
              AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'patients.medical_records')));

CREATE POLICY "Clinical visibility between doctors" ON public.patient_clinical_flags
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
         OR public.clinical_row_visible(doctor_id, patient_id, NULL::uuid))
  WITH CHECK (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
              OR public.clinical_row_visible(doctor_id, patient_id, NULL::uuid));

-- Keeps the row in the patient's own clinic and stamps who changed it, whichever way it is written.
CREATE OR REPLACE FUNCTION public.patient_clinical_flags_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.patients WHERE id = NEW.patient_id AND doctor_id = NEW.doctor_id) THEN
    RAISE EXCEPTION 'FLAGS_CLINIC_MISMATCH' USING ERRCODE = 'check_violation';
  END IF;
  NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.patient_clinical_flags_before_write() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_patient_clinical_flags_before_write
  BEFORE INSERT OR UPDATE ON public.patient_clinical_flags
  FOR EACH ROW EXECUTE FUNCTION public.patient_clinical_flags_before_write();

CREATE OR REPLACE FUNCTION public.set_patient_clinical_flags(
  _patient_id uuid, _pregnancy text, _lactating boolean, _kidney text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_clinic uuid;
BEGIN
  SELECT doctor_id INTO v_clinic FROM public.patients WHERE id = _patient_id;
  -- An unknown patient and another clinic's patient get the same answer. This function bypasses
  -- row-level security, so it repeats the policies above, clinical visibility included.
  IF NOT COALESCE(
       v_uid = v_clinic
       OR (public.staff_doctor_id(v_uid) = v_clinic
           AND public.staff_has_permission(v_uid, 'patients.medical_records')
           AND public.clinical_row_visible(v_clinic, _patient_id, NULL::uuid)),
       false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT COALESCE(
       _pregnancy IN ('unknown', 'no', 'yes')
       AND _lactating IS NOT NULL
       AND _kidney IN ('unknown', 'normal', 'mild', 'moderate', 'severe'),
       false) THEN
    RAISE EXCEPTION 'INVALID_VALUE' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.patient_clinical_flags (patient_id, doctor_id, pregnancy, lactating, kidney, updated_by)
  VALUES (_patient_id, v_clinic, _pregnancy, _lactating, _kidney, v_uid)
  ON CONFLICT (patient_id) DO UPDATE
    SET pregnancy = EXCLUDED.pregnancy, lactating = EXCLUDED.lactating, kidney = EXCLUDED.kidney,
        updated_by = EXCLUDED.updated_by;
END;
$$;
REVOKE ALL ON FUNCTION public.set_patient_clinical_flags(uuid, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_patient_clinical_flags(uuid, text, boolean, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. A drug allergy can name a drug master row
-- ---------------------------------------------------------------------------
ALTER TABLE public.patient_allergies
  ADD COLUMN drug_id uuid REFERENCES public.drug_master(id) ON DELETE SET NULL;
CREATE INDEX idx_patient_allergies_drug ON public.patient_allergies (drug_id) WHERE drug_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. Prescribed medicines in the patient's medication list
-- ---------------------------------------------------------------------------
ALTER TABLE public.patient_medications
  ADD COLUMN prescription_id uuid REFERENCES public.prescriptions(id) ON DELETE SET NULL,
  ADD COLUMN source text NOT NULL DEFAULT 'manual'
    CONSTRAINT patient_medications_source_valid CHECK (source IN ('manual', 'prescription'));
CREATE UNIQUE INDEX uq_patient_medications_prescription_line
  ON public.patient_medications (prescription_id, lower(medicine_name)) WHERE prescription_id IS NOT NULL;

-- Clients can write this table directly. Without this check a clinic could tag its row with another
-- clinic's prescription and, through the unique index above, block that clinic's write-back.
CREATE OR REPLACE FUNCTION public.patient_medications_check_prescription()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.prescriptions WHERE id = NEW.prescription_id AND doctor_id = NEW.doctor_id) THEN
    RAISE EXCEPTION 'MEDICATION_CLINIC_MISMATCH' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.patient_medications_check_prescription() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_patient_medications_check_prescription
  BEFORE INSERT OR UPDATE OF prescription_id, doctor_id ON public.patient_medications
  FOR EACH ROW WHEN (NEW.prescription_id IS NOT NULL)
  EXECUTE FUNCTION public.patient_medications_check_prescription();

-- The three helpers below are internal. They read a medicine line the way src/lib/rx/medicineLine.ts does.

-- A positive number from a line (old rows may hold it as text), else NULL. Never raises.
CREATE OR REPLACE FUNCTION public.erx_line_num(_v jsonb)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE WHEN (_v #>> '{}') ~ '^\d{1,6}(\.\d+)?$' THEN NULLIF(trim_scale((_v #>> '{}')::numeric), 0) END
$$;
REVOKE ALL ON FUNCTION public.erx_line_num(jsonb) FROM PUBLIC, anon, authenticated;

-- '2 tablets', '5 ml', 'Dose 2' when the unit is not known; NULL without an amount.
CREATE OR REPLACE FUNCTION public.erx_amount_text(_amount numeric, _unit text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN _unit IN ('tablet', 'capsule') THEN _amount || ' ' || _unit || CASE WHEN _amount > 1 THEN 's' ELSE '' END
    WHEN _unit IN ('drops', 'puffs', 'units') THEN _amount || ' ' || CASE WHEN _amount > 1 THEN _unit ELSE rtrim(_unit, 's') END
    WHEN _unit IN ('ml', 'g') THEN _amount || ' ' || _unit
    ELSE 'Dose ' || _amount
  END
$$;
REVOKE ALL ON FUNCTION public.erx_amount_text(numeric, text) FROM PUBLIC, anon, authenticated;

-- How often a line is taken, how much per dose, and for how many days (0 = that day only, NULL = open).
-- Precedence as in doseKind(): taper, stat, sos, every N hours, times of the day.
CREATE OR REPLACE FUNCTION public.erx_line_schedule(_m jsonb, OUT frequency text, OUT amount text, OUT days integer)
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $$
DECLARE
  v_dose  numeric := public.erx_line_num(_m -> 'dose_amount');
  v_hours numeric := public.erx_line_num(_m -> 'every_hours');
  v_days  numeric := public.erx_line_num(_m -> 'durationDays');
  v_note  text := NULLIF(btrim(COALESCE(_m ->> 'instruction', '')), '');
BEGIN
  amount := public.erx_amount_text(v_dose, _m ->> 'unit');
  IF jsonb_typeof(_m -> 'taper') = 'array' AND _m -> 'taper' <> '[]'::jsonb THEN
    -- Each step names its own amount. The steps, not durationDays, give the length of the course.
    SELECT 'Tapering: ' || string_agg(
             concat_ws(' ',
               public.erx_amount_text(COALESCE(public.erx_line_num(s -> 'dose_amount'), v_dose), _m ->> 'unit'),
               concat_ws('-', COALESCE(public.erx_line_num(s -> 'morning'), 0),
                              COALESCE(public.erx_line_num(s -> 'afternoon'), 0),
                              COALESCE(public.erx_line_num(s -> 'evening'), 0)),
               'for ' || public.erx_line_num(s -> 'days') || ' days'),
             ', then ' ORDER BY ord),
           sum(public.erx_line_num(s -> 'days'))
      INTO frequency, v_days
      FROM jsonb_array_elements(_m -> 'taper') WITH ORDINALITY AS t(s, ord);
    amount := NULL;
  ELSIF _m -> 'stat' = 'true'::jsonb THEN
    frequency := 'Once';
    v_days := 0;   -- a single dose must not stay in the list as an open-ended course
  ELSIF _m -> 'sos' = 'true'::jsonb THEN
    frequency := 'When needed';
  ELSIF v_hours IS NOT NULL THEN
    frequency := CASE WHEN v_hours = 1 THEN 'Every hour' ELSE 'Every ' || v_hours || ' hours' END;
  ELSE
    frequency := NULLIF(concat_ws('-', COALESCE(public.erx_line_num(_m -> 'morning'), 0),
                                       COALESCE(public.erx_line_num(_m -> 'afternoon'), 0),
                                       COALESCE(public.erx_line_num(_m -> 'evening'), 0)), '0-0-0');
  END IF;
  -- 'Once a week only' changes the meaning of 1-0-0, so a written instruction is never dropped.
  IF v_note IS NOT NULL THEN
    frequency := COALESCE(frequency || ' (' || v_note || ')', v_note);
  END IF;
  IF v_days <= 3650 THEN days := ceil(v_days)::integer; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.erx_line_schedule(jsonb) FROM PUBLIC, anon, authenticated;

-- Copies the medicines of a prescription to the patient's medication list. Only ever inserts, so
-- medicines added or edited by hand, and rows from an earlier call, stay as they are.
CREATE OR REPLACE FUNCTION public.sync_prescription_medications(_prescription_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  rx         public.prescriptions%ROWTYPE;
  v_doctor   text;
  v_inserted integer;
  v_skipped  integer;
BEGIN
  SELECT * INTO rx FROM public.prescriptions WHERE id = _prescription_id;
  -- An unknown id and another clinic's id get the same answer.
  IF NOT COALESCE(
       v_uid = rx.doctor_id
       OR (public.staff_doctor_id(v_uid) = rx.doctor_id
           AND public.staff_has_permission(v_uid, 'prescriptions.view')
           AND public.staff_has_permission(v_uid, 'prescriptions.edit')
           AND public.clinical_row_visible(rx.doctor_id, rx.patient_id, rx.practitioner_id)),
       false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT COALESCE(public.clinic_erx_enabled(rx.doctor_id), false) THEN
    RAISE EXCEPTION 'FEATURE_OFF' USING ERRCODE = 'check_violation';
  END IF;
  -- A prescription can be written without a patient record.
  IF NOT EXISTS (SELECT 1 FROM public.patients WHERE id = rx.patient_id AND doctor_id = rx.doctor_id) THEN
    RAISE EXCEPTION 'PATIENT_REQUIRED' USING ERRCODE = 'check_violation';
  END IF;

  v_doctor := COALESCE((SELECT display_name FROM public.practitioners WHERE id = rx.practitioner_id),
                       (SELECT full_name FROM public.profiles WHERE id = rx.doctor_id));

  WITH named AS (
    SELECT l.m, l.ord,
           btrim(regexp_replace(l.m ->> 'name', '\s+', ' ', 'g')) AS name,
           btrim(regexp_replace(COALESCE(l.m ->> 'strength', ''), '\s+', ' ', 'g')) AS strength
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(rx.medicines) = 'array' THEN rx.medicines ELSE '[]'::jsonb END)
           WITH ORDINALITY AS l(m, ord)
     WHERE jsonb_typeof(l.m) = 'object' AND COALESCE(l.m ->> 'name', '') ~ '\S'
  ), lines AS (
    SELECT n.ord, NULLIF(n.strength, '') AS strength, s.amount, s.frequency, s.days,
           -- 'Dolo 650 mg' with strength '650 mg' is not repeated. The cut keeps the index entry in bounds.
           left(CASE WHEN n.strength = '' OR right(lower(n.name), length(n.strength) + 1) = ' ' || lower(n.strength)
                  THEN n.name ELSE n.name || ' ' || n.strength END, 500) AS medicine_name,
           -- A taper already spells out the days of each step.
           CASE WHEN s.days > 0 AND NOT COALESCE(jsonb_typeof(n.m -> 'taper') = 'array' AND n.m -> 'taper' <> '[]'::jsonb, false)
             THEN 'for ' || s.days || CASE WHEN s.days = 1 THEN ' day' ELSE ' days' END END AS duration
      FROM named n CROSS JOIN LATERAL public.erx_line_schedule(n.m) s
  ), schedules AS (
    -- The same medicine with the same schedule twice is one entry.
    SELECT DISTINCT ON (lower(medicine_name), amount, frequency, days) *
      FROM lines
     ORDER BY lower(medicine_name), amount, frequency, days, ord
  ), compared AS (
    SELECT *, min(COALESCE(amount, '')) OVER w <> max(COALESCE(amount, '')) OVER w AS amounts_differ
      FROM schedules
    WINDOW w AS (PARTITION BY lower(medicine_name))
  ), meds AS (
    -- One row per medicine. A step-down or loading dose on a second line must not be lost, so different
    -- schedules are joined in line order: '1-0-1 for 5 days; 1-0-0 for 10 days'.
    SELECT min(ord) AS ord, count(*) AS parts,
           (array_agg(medicine_name ORDER BY ord))[1] AS medicine_name,
           NULLIF(concat_ws(', ', (array_agg(strength ORDER BY ord) FILTER (WHERE strength IS NOT NULL))[1],
                                  CASE WHEN NOT bool_or(amounts_differ) THEN min(amount) END), '') AS dosage,
           CASE WHEN count(*) = 1 THEN min(frequency)
                ELSE string_agg(NULLIF(concat_ws(' ', NULLIF(concat_ws(', ', CASE WHEN amounts_differ THEN amount END, frequency), ''),
                                                      duration), ''), '; ' ORDER BY ord) END AS frequency,
           -- The longest course; open when any of them is open.
           CASE WHEN count(days) = count(*) THEN max(days) END AS days
      FROM compared
     GROUP BY lower(medicine_name)
  ), added AS (
    INSERT INTO public.patient_medications
      (patient_id, doctor_id, medicine_name, dosage, frequency, start_date, end_date, purpose, status,
       prescribed_by, source, prescription_id, created_by, updated_by)
    SELECT rx.patient_id, rx.doctor_id, x.medicine_name, x.dosage, x.frequency, rx.date, rx.date + x.days,
           NULLIF(btrim(rx.diagnosis), ''), 'active'::public.medication_status, v_doctor, 'prescription', rx.id, v_uid, v_uid
      FROM meds x
     ORDER BY x.ord
    ON CONFLICT (prescription_id, lower(medicine_name)) WHERE prescription_id IS NOT NULL DO NOTHING
    RETURNING medicine_name
  )
  SELECT (SELECT count(*) FROM added),
         (SELECT count(*) FROM lines) - (SELECT COALESCE(sum(x.parts), 0) FROM meds x JOIN added a USING (medicine_name))
    INTO v_inserted, v_skipped;

  -- inserted = rows added; skipped = lines that added nothing (exact repeats, or a medicine already copied).
  RETURN jsonb_build_object('inserted', v_inserted, 'skipped', v_skipped);
END;
$$;
REVOKE ALL ON FUNCTION public.sync_prescription_medications(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_prescription_medications(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

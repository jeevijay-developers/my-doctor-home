-- "Follow-ups due": patients whose prescription asks them to come back in a date window, with their
-- phone and whether they are already booked (or have been seen again).
-- SECURITY INVOKER on purpose: the row-level security of prescriptions decides which ones are listed,
-- and the phone is empty for a login that may not view patients. Additive only.
-- Check: supabase/tests/erx/14_followups.sql
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_prescriptions_doctor_follow_up ON public.prescriptions (doctor_id, follow_up_date)
  WHERE follow_up_date IS NOT NULL;

-- Which of these prescriptions already have a next step: a non-cancelled appointment, or another
-- prescription, dated after them. SECURITY DEFINER because a login without appointments.view, or a doctor
-- who may not open a colleague's later prescription, would otherwise be told "not booked" and call the
-- patient for nothing. Online bookings have no patient_id until the visit starts, so those are matched by
-- phone (last 10 digits, idx_appointments_doctor_phone10) and name, as sync_appointment_patient will link them.
-- It answers only yes/no, and only for prescriptions the caller may view.
CREATE OR REPLACE FUNCTION public.erx_booked_followups(_prescription_ids uuid[])
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH clinic AS MATERIALIZED (
    SELECT c.id FROM (SELECT COALESCE(public.staff_doctor_id(auth.uid()), auth.uid()) AS id) c
     WHERE public.clinic_erx_enabled(c.id)
       AND (c.id = auth.uid() OR COALESCE(public.staff_has_permission(auth.uid(), 'prescriptions.view'), false))
  )
  SELECT p.id
    FROM public.prescriptions p
   WHERE p.id = ANY (_prescription_ids)
     AND p.doctor_id = (SELECT id FROM clinic)
     AND public.clinical_row_visible(p.doctor_id, p.patient_id, p.practitioner_id)
     AND (EXISTS (SELECT 1 FROM public.appointments a
                   WHERE a.patient_id = p.patient_id AND a.doctor_id = p.doctor_id
                     AND a.date > p.date AND a.status <> 'cancelled')
          OR EXISTS (SELECT 1 FROM public.patients pt
                       JOIN public.appointments a
                         ON a.doctor_id = pt.doctor_id
                        AND right(regexp_replace(a.patient_phone, '\D', '', 'g'), 10)
                          = right(regexp_replace(pt.phone, '\D', '', 'g'), 10)
                        AND lower(btrim(a.patient_name)) = lower(btrim(pt.name))
                      WHERE pt.id = p.patient_id AND pt.doctor_id = p.doctor_id AND pt.phone ~ '\d'
                        AND a.patient_id IS NULL AND a.date > p.date AND a.status <> 'cancelled')
          OR EXISTS (SELECT 1 FROM public.prescriptions l
                      WHERE l.patient_id = p.patient_id AND l.doctor_id = p.doctor_id AND l.date > p.date))
$$;
REVOKE ALL ON FUNCTION public.erx_booked_followups(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.erx_booked_followups(uuid[]) TO authenticated;

-- One row per patient: the newest prescription with a follow-up date in the window (both days included).
-- A prescription without a patient record is left out: there is no phone and nothing to match a booking to.
-- plpgsql only because SQL cannot raise.
CREATE OR REPLACE FUNCTION public.get_followups_due(
  _from date, _to date, _practitioner_id uuid DEFAULT NULL, _limit int DEFAULT 200)
RETURNS TABLE(prescription_id uuid, patient_id uuid, patient_name text, phone text, follow_up_date date,
              follow_up_instructions text, practitioner_id uuid, rx_date date, already_booked boolean)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $$
#variable_conflict use_column
DECLARE
  v_clinic uuid := COALESCE(public.staff_doctor_id(auth.uid()), auth.uid());
BEGIN
  -- First, so a caller without access gets an empty answer whatever they send.
  IF NOT COALESCE(public.clinic_erx_enabled(v_clinic), false) THEN
    RETURN;
  END IF;
  IF _from IS NULL OR _to IS NULL OR _to - _from > 120 THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;

  RETURN QUERY
  WITH newest AS (
    SELECT DISTINCT ON (p.patient_id)
           p.id, p.patient_id, p.patient_name, p.follow_up_date, p.follow_up_instructions, p.practitioner_id, p.date
      FROM public.prescriptions p
     WHERE p.doctor_id = v_clinic
       AND p.follow_up_date BETWEEN _from AND _to
       AND p.patient_id IS NOT NULL
       AND (_practitioner_id IS NULL OR p.practitioner_id = _practitioner_id)
     ORDER BY p.patient_id, p.date DESC, p.created_at DESC, p.id DESC
  ), due AS MATERIALIZED (
    SELECT n.* FROM newest n
     ORDER BY n.follow_up_date, n.patient_id
     LIMIT LEAST(GREATEST(COALESCE(_limit, 200), 0), 500)
  ), booked AS MATERIALIZED (
    SELECT b.id FROM public.erx_booked_followups(ARRAY(SELECT due.id FROM due)) AS b(id)
  )
  SELECT d.id, d.patient_id, COALESCE(pt.name, d.patient_name), pt.phone, d.follow_up_date,
         d.follow_up_instructions, d.practitioner_id, d.date,
         EXISTS (SELECT 1 FROM booked WHERE booked.id = d.id)
    FROM due d
    LEFT JOIN public.patients pt ON pt.id = d.patient_id AND pt.doctor_id = v_clinic
   ORDER BY d.follow_up_date, d.patient_id;
END;
$$;
REVOKE ALL ON FUNCTION public.get_followups_due(date, date, uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_followups_due(date, date, uuid, int) TO authenticated;

NOTIFY pgrst, 'reload schema';

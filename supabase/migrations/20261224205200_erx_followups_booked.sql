-- "Already booked" on the follow-ups list means the patient has a visit still to come. Until now any
-- non-cancelled appointment after the prescription counted, so a patient who missed the follow-up (no-show)
-- or whose visit was already over was shown as booked and could not be reminded.
-- Only erx_booked_followups changes; get_followups_due reads it and stays as it is.
-- Check: supabase/tests/erx/18_followups_booked.sql
SET LOCAL lock_timeout = '5s';

-- Which of these prescriptions already have a next step: an appointment dated after them that is today (IST)
-- or later and not cancelled, no-show or completed, or a later prescription. "After them" also keeps today's
-- own visit from counting for a prescription written during it.
-- SECURITY DEFINER because a login without appointments.view, or a doctor who may not open a colleague's later
-- prescription, would otherwise be told "not booked" and call the patient for nothing. Online bookings have no
-- patient_id until the visit starts, so those are matched by phone (last 10 digits) and name.
-- It answers only yes/no, and only for prescriptions the caller may view.
CREATE OR REPLACE FUNCTION public.erx_booked_followups(_prescription_ids uuid[])
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH clinic AS MATERIALIZED (
    SELECT c.id, (now() AT TIME ZONE 'Asia/Kolkata')::date AS today
      FROM (SELECT COALESCE(public.staff_doctor_id(auth.uid()), auth.uid()) AS id) c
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
                     AND a.date > p.date AND a.date >= (SELECT today FROM clinic)
                     AND a.status NOT IN ('cancelled', 'no_show', 'completed'))
          OR EXISTS (SELECT 1 FROM public.patients pt
                       JOIN public.appointments a
                         ON a.doctor_id = pt.doctor_id
                        AND right(regexp_replace(a.patient_phone, '\D', '', 'g'), 10)
                          = right(regexp_replace(pt.phone, '\D', '', 'g'), 10)
                        AND lower(btrim(a.patient_name)) = lower(btrim(pt.name))
                      WHERE pt.id = p.patient_id AND pt.doctor_id = p.doctor_id AND pt.phone ~ '\d'
                        AND a.patient_id IS NULL AND a.date > p.date AND a.date >= (SELECT today FROM clinic)
                        AND a.status NOT IN ('cancelled', 'no_show', 'completed'))
          OR EXISTS (SELECT 1 FROM public.prescriptions l
                      WHERE l.patient_id = p.patient_id AND l.doctor_id = p.doctor_id AND l.date > p.date))
$$;
REVOKE ALL ON FUNCTION public.erx_booked_followups(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.erx_booked_followups(uuid[]) TO authenticated;

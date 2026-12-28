-- Prescriptions can name the appointment they were written for and how the patient was seen.
-- Both columns are optional: a prescription that uses neither behaves exactly as before.
-- Check: supabase/tests/erx/05_rx_link.sql
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.prescriptions
  ADD COLUMN appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  ADD COLUMN consult_mode text
    CONSTRAINT prescriptions_consult_mode_check CHECK (consult_mode IN ('in_person', 'video', 'audio', 'chat'));

CREATE INDEX idx_prescriptions_appointment_id ON public.prescriptions (appointment_id)
  WHERE appointment_id IS NOT NULL;

-- The appointment must belong to the prescription's clinic and, when both name a patient, to the
-- same patient. SECURITY DEFINER: the writer may not be allowed to view appointments. An unknown id
-- gives the same answer as another clinic's, so the error reveals nothing.
CREATE OR REPLACE FUNCTION public.check_rx_appointment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.appointment_id IS NULL THEN RETURN NEW; END IF;
  -- Service role, cron and migrations are trusted, as in the other guards.
  IF auth.role() IS NULL OR auth.role() = 'service_role' THEN RETURN NEW; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.appointments a
     WHERE a.id = NEW.appointment_id
       AND a.doctor_id = NEW.doctor_id
       AND (a.patient_id IS NULL OR NEW.patient_id IS NULL OR a.patient_id = NEW.patient_id)
  ) THEN
    RAISE EXCEPTION 'APPOINTMENT_MISMATCH' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_rx_appointment() FROM PUBLIC, anon, authenticated;

-- Sorts after trg_a00_fill_practitioner.
CREATE TRIGGER trg_a1_check_rx_appointment
  BEFORE INSERT OR UPDATE OF appointment_id ON public.prescriptions
  FOR EACH ROW EXECUTE FUNCTION public.check_rx_appointment();

NOTIFY pgrst, 'reload schema';

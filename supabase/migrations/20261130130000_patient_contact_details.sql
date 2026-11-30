-- Optional contact and clinical details collected when a patient is added.
-- Allergies and existing conditions already have their own tables; these are the columns that did not exist.
ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS blood_group text;
ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS address text;
ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS emergency_contact_name text;
ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS emergency_contact_phone text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patients_contact_details_check' AND conrelid = 'public.patients'::regclass) THEN
    ALTER TABLE public.patients ADD CONSTRAINT patients_contact_details_check CHECK (
      (blood_group IS NULL OR blood_group IN ('A+','A-','B+','B-','AB+','AB-','O+','O-'))
      AND (address IS NULL OR char_length(address) <= 200)
      AND (emergency_contact_name IS NULL OR char_length(emergency_contact_name) <= 100)
      AND (emergency_contact_phone IS NULL OR char_length(emergency_contact_phone) <= 20)
    ) NOT VALID;
  END IF;
END $$;

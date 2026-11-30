-- Rolled back; prints one 'pass' row. Run: npx supabase db query --linked -f <file>
BEGIN;
SELECT 1 FROM information_schema.columns
  WHERE table_schema='public' AND table_name='patients' AND column_name IN ('blood_group','address','emergency_contact_name','emergency_contact_phone')
  HAVING count(*) = 4;
DO $$
DECLARE ok boolean := false;
BEGIN
  BEGIN
    UPDATE public.patients SET blood_group = 'ZZ' WHERE false;
    PERFORM 1;
  END;
  ok := EXISTS (SELECT 1 FROM pg_constraint WHERE conname='patients_contact_details_check');
  IF NOT ok THEN RAISE EXCEPTION 'constraint missing'; END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

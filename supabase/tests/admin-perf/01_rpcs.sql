-- Admin perf RPCs (20261206120000_admin_perf_rpcs.sql). Rolled back; prints 'pass'.
--   npx supabase db query --linked -f supabase/tests/admin-perf/01_rpcs.sql
BEGIN;
CREATE FUNCTION pg_temp.as_user(u uuid, r text DEFAULT 'authenticated') RETURNS void
LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', CASE WHEN u IS NULL THEN '' ELSE json_build_object('sub', u, 'role', r)::text END, true)
$$;
DO $$
DECLARE
  d uuid := gen_random_uuid(); s_rec uuid := gen_random_uuid(); stranger uuid := gen_random_uuid();
  pa uuid; r jsonb; n int; dts date[];
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (d, 'authenticated', 'authenticated', d::text || '@example.test', '{"full_name":"Dr Perf"}'::jsonb);
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (s_rec, 'authenticated', 'authenticated', s_rec::text || '@example.test', '{"account_type":"staff"}'::jsonb);
  INSERT INTO public.website_settings (doctor_id) VALUES (d) ON CONFLICT DO NOTHING;
  pa := public.primary_practitioner_id(d);
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (s_rec, d, 'Reception', 'rec-' || s_rec, '+1593' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"billing.view": true}'::jsonb, d, 'active');

  INSERT INTO public.invoices (doctor_id, invoice_number, patient_name, service_name, amount, total_amount, status, payment_method, practitioner_id)
  VALUES (d, 'INV-P-A', 'P A', 'Visit', 100, 100, 'generated', 'cash', pa),
         (d, 'INV-P-B', 'P B', 'Visit', 250, 250, 'generated', 'cash', pa);
  INSERT INTO public.patients (doctor_id, name, phone, age, gender, auto_created)
  VALUES (d, 'Perf Patient', '+919100000001', 30, 'male', false);

  SET LOCAL ROLE authenticated;

  -- owner
  PERFORM pg_temp.as_user(d);
  r := public.get_dashboard_stats();
  IF (r->>'revenue')::numeric <> 350 THEN RAISE EXCEPTION 'owner revenue wrong: %', r; END IF;
  IF (r->>'patients')::int <> 1 THEN RAISE EXCEPTION 'owner patients wrong: %', r; END IF;
  IF jsonb_array_length(r->'series') <> 30 THEN RAISE EXCEPTION 'series not 30 days: %', r; END IF;
  IF (r->>'monthly_revenue')::numeric <> 350 THEN RAISE EXCEPTION 'monthly wrong: %', r; END IF;
  r := public.get_dashboard_stats(NULL, false);
  IF (r->>'revenue')::numeric <> 0 THEN RAISE EXCEPTION 'revenue not skipped: %', r; END IF;
  r := public.get_appointment_status_counts();
  IF (r->>'total')::int <> 0 THEN RAISE EXCEPTION 'unexpected appointments: %', r; END IF;
  SELECT array_agg(x) INTO dts FROM public.get_patient_created_dates(today - 1, today + 1) x;
  IF dts IS NULL OR NOT (today = ANY (dts)) THEN RAISE EXCEPTION 'patient date missing: %', dts; END IF;
  SELECT count(*) INTO n FROM public.get_appointment_dates(today - 30, today + 30);
  IF n <> 0 THEN RAISE EXCEPTION 'unexpected appointment dates'; END IF;

  -- reception staff: same clinic resolved from the login, never from the client
  PERFORM pg_temp.as_user(s_rec);
  r := public.get_dashboard_stats();
  IF (r->>'revenue')::numeric <> 350 THEN RAISE EXCEPTION 'staff revenue wrong: %', r; END IF;

  -- stranger: resolves to no clinic, sees nothing
  PERFORM pg_temp.as_user(stranger);
  IF public.admin_perf_clinic() IS NOT NULL THEN RAISE EXCEPTION 'stranger got a clinic'; END IF;
  r := public.get_dashboard_stats();
  IF (r->>'revenue')::numeric <> 0 OR (r->>'patients')::int <> 0 OR (r->>'appointments')::int <> 0 THEN
    RAISE EXCEPTION 'stranger saw data: %', r;
  END IF;
  r := public.get_appointment_status_counts();
  IF (r->>'total')::int <> 0 THEN RAISE EXCEPTION 'stranger saw appointments: %', r; END IF;
  SELECT count(*) INTO n FROM public.get_patient_created_dates(today - 1, today + 1);
  IF n <> 0 THEN RAISE EXCEPTION 'stranger saw patient dates'; END IF;
  SELECT count(*) INTO n FROM public.get_appointment_dates(today - 30, today + 30);
  IF n <> 0 THEN RAISE EXCEPTION 'stranger saw appointment dates'; END IF;

  -- anon: not granted
  RESET ROLE;
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM public.get_dashboard_stats();
    RAISE EXCEPTION 'anon could call get_dashboard_stats';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  -- trigram indexes exist
  SELECT count(*) INTO n FROM pg_indexes WHERE schemaname = 'public' AND indexname IN (
    'idx_patients_name_trgm', 'idx_patients_phone_trgm', 'idx_appointments_patient_name_trgm',
    'idx_prescriptions_patient_name_trgm', 'idx_prescriptions_diagnosis_trgm');
  IF n <> 5 THEN RAISE EXCEPTION 'expected 5 trigram indexes, found %', n; END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

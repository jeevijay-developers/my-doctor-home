-- find_my_appointments: token or phone, what each may see, and the throttles.
-- Rolled back; prints one row 'pass'.
--   npx supabase db query --linked -f supabase/tests/manage_lookup.sql
BEGIN;
DO $$
DECLARE
  d uuid := gen_random_uuid();
  tmr date := (now() AT TIME ZONE 'Asia/Kolkata')::date + 1;
  r jsonb;
  i int;
  blocked boolean;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (d, 'authenticated', 'authenticated', d::text || '@example.test', '{"full_name":"Dr Lookup"}'::jsonb);
  UPDATE public.profiles SET onboarding_completed = true WHERE id = d;
  INSERT INTO public.appointments (doctor_id, patient_name, patient_phone, service_name, appointment_type,
                                   date, time_slot, status, token_number, amount, chief_complaint, payment_status)
  VALUES (d, 'Ravi Kumar Sharma', '9876543210', 'Consultation', 'clinic', tmr, '10:00', 'confirmed',
          'TK7M2QX9', 500, 'chest pain', 'pay_at_clinic'),
         (d, 'Old Timer', '9876543210', 'Consultation', 'clinic', tmr + 1, '11:00', 'confirmed',
          'T123', 500, NULL, 'pay_at_clinic');
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;

  -- 1. token only -> full row, any case
  r := public.find_my_appointments(d, ' tk7m2qx9 ', '');
  IF r->>'mode' <> 'full' OR r->'appointment'->>'chief_complaint' <> 'chest pain' THEN
    RAISE EXCEPTION 'token only should give the full row: %', r;
  END IF;

  -- 2. token + phone typed in another format -> full
  r := public.find_my_appointments(d, 'TK7M2QX9', '+91 98765-43210');
  IF r->>'mode' <> 'full' THEN RAISE EXCEPTION 'token + formatted phone: %', r; END IF;

  -- 3. token + wrong phone -> none
  r := public.find_my_appointments(d, 'TK7M2QX9', '9000000000');
  IF r->>'mode' <> 'none' THEN RAISE EXCEPTION 'wrong phone must not match: %', r; END IF;

  -- 4. old short token alone is refused, with the phone it works
  r := public.find_my_appointments(d, 'T123', '');
  IF r->>'mode' <> 'needs_phone' THEN RAISE EXCEPTION 'legacy token alone: %', r; END IF;
  r := public.find_my_appointments(d, 'T123', '9876543210');
  IF r->>'mode' <> 'full' THEN RAISE EXCEPTION 'legacy token + phone: %', r; END IF;

  -- 5. phone only -> short masked list, nothing sensitive, soonest first
  r := public.find_my_appointments(d, '', '98765 43210');
  IF r->>'mode' <> 'list' OR jsonb_array_length(r->'appointments') <> 2 THEN
    RAISE EXCEPTION 'phone only should list 2: %', r;
  END IF;
  IF r->'appointments'->0->>'patient_name' <> 'Ravi S.' THEN
    RAISE EXCEPTION 'name must be masked and the soonest visit first: %', r;
  END IF;
  IF r::text ~* 'TK7M2QX9|chest pain|9876543210|amount|token|payment' THEN
    RAISE EXCEPTION 'phone-only result leaks: %', r;
  END IF;

  -- 6. nothing given
  IF public.find_my_appointments(d, '', '')->>'mode' <> 'empty' THEN RAISE EXCEPTION 'empty'; END IF;

  -- 7. throttles: 8 unknown tokens lock the token path, the phone path is unaffected
  FOR i IN 2..9 LOOP PERFORM public.find_my_appointments(d, 'TAAAAAA' || i, ''); END LOOP;
  BEGIN
    PERFORM public.find_my_appointments(d, 'TAAAAAAA', '');
    blocked := false;
  EXCEPTION WHEN OTHERS THEN blocked := SQLERRM LIKE '%TOO_MANY_ATTEMPTS%';
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'token-only guessing must lock'; END IF;
  IF public.find_my_appointments(d, '', '9876543210')->>'mode' <> 'list' THEN
    RAISE EXCEPTION 'phone lookups should still work while token guessing is locked';
  END IF;
  -- 8 numbers with no appointment lock the phone path
  FOR i IN 1..8 LOOP PERFORM public.find_my_appointments(d, '', '70000000' || lpad(i::text, 2, '0')); END LOOP;
  BEGIN
    PERFORM public.find_my_appointments(d, '', '9876543210');
    blocked := false;
  EXCEPTION WHEN OTHERS THEN blocked := SQLERRM LIKE '%TOO_MANY_ATTEMPTS%';
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'phone-only guessing must lock'; END IF;
  RESET ROLE;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

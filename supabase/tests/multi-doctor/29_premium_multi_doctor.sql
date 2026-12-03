-- Premium includes multiple doctors (owner decision 2026-12-03): no seats are sold, the limit is the
-- platform cap `doctor_seat_max` or a per-clinic override. Rolled back; prints 'pass'.
-- Needs migration 20261205100000 applied (run it wrapped in BEGIN; <migration> <this file>).
--   Errors per case (exact codes): Pro/Free/lapsed Premium extra doctor ->
--     direct insert / re-enable: SEAT_LIMIT (check_violation); upsert_practitioner(NULL, ...): MULTI_DOCTOR_NOT_ENABLED;
--     Premium over the cap: SEAT_LIMIT (insert) / upsert_practitioner returns error SEAT_LIMIT.
BEGIN;
DO $$
DECLARE
  d     uuid := gen_random_uuid();   -- active Premium clinic
  d_pro uuid := gen_random_uuid();
  d_free uuid := gen_random_uuid();
  d_tr  uuid := gen_random_uuid();   -- free trial
  d_lap uuid := gen_random_uuid();   -- Premium that lapsed
  d_old uuid := gen_random_uuid();   -- premium with retired seat rows
  sa    uuid := gen_random_uuid();   -- platform admin (user_roles 'admin')
  tm_yes uuid := gen_random_uuid();  -- superadmin team member WITH plan_requests.manage / flags.manage
  tm_no  uuid := gen_random_uuid();  -- superadmin team member without
  stranger uuid := gen_random_uuid();
  s_rec  uuid := gen_random_uuid();  -- reception login of d
  s_doc  uuid := gen_random_uuid();  -- doctor login of d
  pids   uuid[] := ARRAY[]::uuid[];
  pb uuid; pc uuid; p16 uuid; plap uuid; pay uuid;
  r jsonb; n int; i int;
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_priv boolean;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"full_name":"Dr Premium"}'::jsonb
    FROM unnest(ARRAY[d, d_pro, d_free, d_tr, d_lap, d_old]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{}'::jsonb
    FROM unnest(ARRAY[sa, tm_yes, tm_no, stranger]) AS u;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (s_rec, 'authenticated', 'authenticated', s_rec::text || '@example.test', '{"account_type":"staff"}'::jsonb);
  DELETE FROM public.profiles WHERE id IN (sa, tm_yes, tm_no, stranger);

  -- Deterministic platform settings (production values may differ).
  INSERT INTO public.platform_settings (key, value) VALUES ('multi_doctor_enabled', 'true'::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = 'true'::jsonb;
  INSERT INTO public.platform_settings (key, value) VALUES ('doctor_seat_max', '15'::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = '15'::jsonb;
  INSERT INTO public.platform_settings (key, value) VALUES ('trial_extra_doctor_seats', '3'::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = '3'::jsonb;

  UPDATE public.profiles SET plan_tier = 'premium', plan_status = 'active', plan_end = now() + interval '30 days' WHERE id IN (d, d_old);
  UPDATE public.profiles SET plan_tier = 'pro',     plan_status = 'active', plan_end = now() + interval '30 days' WHERE id = d_pro;
  UPDATE public.profiles SET plan_tier = 'free',    plan_status = 'active', plan_end = NULL WHERE id = d_free;
  UPDATE public.profiles SET plan_tier = 'free',    plan_status = 'trial', trial_end = now() + interval '5 days' WHERE id = d_tr;
  UPDATE public.profiles SET plan_tier = 'premium', plan_status = 'active', plan_end = now() + interval '30 days' WHERE id = d_lap;

  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  INSERT INTO public.superadmin_team_members (id, name, phone, status, permissions, created_by) VALUES
    (tm_yes, 'TM Yes', '+1601' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active',
     '{"plan_requests.manage": true, "plan_requests.view": true, "flags.manage": true, "flags.view": true}'::jsonb, sa),
    (tm_no,  'TM No',  '+1602' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"doctors.view": true}'::jsonb, sa);
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (s_rec, d, 'Reception', 'rec-' || s_rec, '+1603' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"billing.manage": true, "billing.view": true, "appointments.create": true}'::jsonb, d, 'active');

  ----------------------------------------------------------------------------- 1. Premium: 3 doctors, no seats bought
  IF NOT public.clinic_multi_doctor_enabled(d) THEN RAISE EXCEPTION '1: Premium clinic not enabled'; END IF;
  IF public.clinic_doctor_seat_limit(d) <> 15 THEN RAISE EXCEPTION '1: Premium limit should be the platform cap 15, got %', public.clinic_doctor_seat_limit(d); END IF;
  IF EXISTS (SELECT 1 FROM public.clinic_seat_periods WHERE doctor_id = d) OR EXISTS (SELECT 1 FROM public.clinic_doctor_seats WHERE doctor_id = d) THEN
    RAISE EXCEPTION '1: setup should have no seat rows';
  END IF;
  pids := pids || public.primary_practitioner_id(d);
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr B', 'dr-b-pm') RETURNING id INTO pb;
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr C', 'dr-c-pm') RETURNING id INTO pc;
  pids := pids || pb || pc;
  FOR i IN 1..3 LOOP
    IF NOT public.practitioner_within_seats(pids[i]) THEN RAISE EXCEPTION '1: doctor % not within seats', i; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  FOR i IN 1..3 LOOP
    INSERT INTO public.appointments (doctor_id, patient_name, patient_phone, service_name, appointment_type, date, amount, token_number, payment_status, practitioner_id)
    VALUES (d, 'P' || i, '90000006' || lpad(i::text, 2, '0'), 'Visit', 'clinic', today, 100, 'PM0' || i, 'pending', pids[i]);
  END LOOP;
  SELECT count(*) INTO n FROM public.appointments WHERE doctor_id = d;
  IF n <> 3 THEN RAISE EXCEPTION '1: expected 3 bookings, got %', n; END IF;
  -- Access summary: old keys stay, purchase keys are inert, new keys describe the plan.
  r := public.get_clinic_doctor_access(d);
  IF (r->>'enabled')::boolean IS DISTINCT FROM true OR (r->>'seat_limit')::int <> 15 OR (r->>'seats_used')::int <> 3
     OR (r->>'seat_max')::int <> 15 OR (r->>'extra_seats')::int <> 0 THEN RAISE EXCEPTION '1: access summary: %', r; END IF;
  IF NOT (r ? 'seat_price' AND r ? 'seats_valid_until' AND r ? 'purchased_seats' AND r ? 'can_buy_seats' AND r ? 'has_feature') THEN
    RAISE EXCEPTION '1: an old access key is missing: %', r;
  END IF;
  IF r->'seat_price' <> 'null'::jsonb OR r->'seats_valid_until' <> 'null'::jsonb OR (r->>'purchased_seats')::int <> 0
     OR (r->>'can_buy_seats')::boolean IS DISTINCT FROM false
     OR (r->>'included_in_plan')::boolean IS DISTINCT FROM true OR r->>'doctor_limit_source' IS DISTINCT FROM 'plan' THEN
    RAISE EXCEPTION '1: access purchase/plan keys wrong: %', r;
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  r := public.get_clinic_doctor_access(d);
  IF r->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '1: stranger read the access summary: %', r; END IF;
  PERFORM set_config('request.jwt.claims', '', true);

  ----------------------------------------------------------------------------- 2. The 16th doctor is refused (cap 15)
  FOR i IN 4..15 LOOP
    INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr N' || i, 'dr-n' || i || '-pm') RETURNING id INTO pc;
    pids := pids || pc;
  END LOOP;
  SELECT count(*) INTO n FROM public.practitioners WHERE doctor_id = d AND is_active AND is_bookable;
  IF n <> 15 THEN RAISE EXCEPTION '2: expected 15 doctors, got %', n; END IF;
  BEGIN
    INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr 16', 'dr-16-pm');
    RAISE EXCEPTION '2: 16th doctor accepted';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'SEAT_LIMIT' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  r := public.upsert_practitioner(NULL, '{"display_name":"Dr 16"}'::jsonb);
  IF (r->>'ok')::boolean IS DISTINCT FROM false OR r->>'error' IS DISTINCT FROM 'SEAT_LIMIT' THEN
    RAISE EXCEPTION '2: upsert_practitioner over the cap: %', r;
  END IF;
  PERFORM set_config('request.jwt.claims', '', true);

  ----------------------------------------------------------------------------- 3. set_clinic_doctor_limit: who may call it
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);   -- the owner
  r := public.set_clinic_doctor_limit(d, 20, 'self');
  IF r->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '3: owner set own limit: %', r; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_rec, 'role', 'authenticated')::text, true);   -- staff login
  r := public.set_clinic_doctor_limit(d, 20, 'staff');
  IF r->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '3: staff set the limit: %', r; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', pids[2], 'role', 'authenticated')::text, true);  -- no such user
  r := public.set_clinic_doctor_limit(d, 20, 'nobody');
  IF r->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '3: unknown caller set the limit: %', r; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  r := public.set_clinic_doctor_limit(d, 20, 'stranger');
  IF r->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '3: stranger set the limit: %', r; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', tm_no, 'role', 'authenticated')::text, true);
  r := public.set_clinic_doctor_limit(d, 20, 'team without permission');
  IF r->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '3: team member without plan_requests.manage: %', r; END IF;
  PERFORM set_config('request.jwt.claims', '', true);                                       -- no JWT at all
  r := public.set_clinic_doctor_limit(d, 20, 'nobody');
  IF r->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '3: no caller set the limit: %', r; END IF;
  SET LOCAL ROLE anon;
  v_priv := false;
  BEGIN
    r := public.set_clinic_doctor_limit(d, 20, 'anon');
    RESET ROLE;
    IF r->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '3: anon set the limit: %', r; END IF;
  EXCEPTION WHEN insufficient_privilege THEN RESET ROLE; v_priv := true;
  END;
  RESET ROLE;
  IF public.clinic_doctor_seat_limit(d) <> 15 THEN RAISE EXCEPTION '3: a refused call changed the limit'; END IF;
  IF EXISTS (SELECT 1 FROM public.clinic_doctor_seats WHERE doctor_id = d AND max_doctors_override IS NOT NULL) THEN
    RAISE EXCEPTION '3: a refused call wrote an override';
  END IF;

  ----------------------------------------------------------------------------- 4. superadmin: validation, set, 16th allowed, clear
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  FOREACH i IN ARRAY ARRAY[0, -1, 501, 100000] LOOP
    r := public.set_clinic_doctor_limit(d, i, 'bad');
    IF r->>'error' IS DISTINCT FROM 'INVALID' THEN RAISE EXCEPTION '4: limit % should be INVALID: %', i, r; END IF;
  END LOOP;
  r := public.set_clinic_doctor_limit(gen_random_uuid(), 5, 'ghost');
  IF r->>'error' IS DISTINCT FROM 'NOT_FOUND' THEN RAISE EXCEPTION '4: unknown clinic: %', r; END IF;
  r := public.set_clinic_doctor_limit(sa, 5, 'self');
  IF r->>'error' IS NULL THEN RAISE EXCEPTION '4: admin set a limit on their own id: %', r; END IF;
  r := public.set_clinic_doctor_limit(d, 20, 'big group practice');
  IF NOT COALESCE((r->>'ok')::boolean, false) OR (r->>'seat_limit')::int <> 20 THEN RAISE EXCEPTION '4: set 20: %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.admin_audit_log WHERE action = 'set_doctor_limit' AND target_id = d
                   AND details->>'reason' = 'big group practice' AND (details->>'new')::int = 20) THEN
    RAISE EXCEPTION '4: no audit row';
  END IF;
  IF public.clinic_doctor_seat_limit(d) <> 20 THEN RAISE EXCEPTION '4: limit not 20'; END IF;
  INSERT INTO public.practitioners (doctor_id, display_name, slug, sort_order) VALUES (d, 'Dr 16', 'dr-16-pm', 99) RETURNING id INTO p16;   -- ranked last (created_at ties inside one transaction)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  r := public.get_clinic_doctor_access(d);
  IF (r->>'seat_limit')::int <> 20 OR r->>'doctor_limit_source' IS DISTINCT FROM 'override' OR (r->>'seats_used')::int <> 16 THEN
    RAISE EXCEPTION '4: access with override: %', r;
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  -- Boundaries 1 and 500 are valid; then 20 again.
  r := public.set_clinic_doctor_limit(d, 500, NULL);
  IF NOT COALESCE((r->>'ok')::boolean, false) OR public.clinic_doctor_seat_limit(d) <> 500 THEN RAISE EXCEPTION '4: 500: %', r; END IF;
  r := public.set_clinic_doctor_limit(d, 1, NULL);
  IF NOT COALESCE((r->>'ok')::boolean, false) OR public.clinic_doctor_seat_limit(d) <> 1 THEN RAISE EXCEPTION '4: 1: %', r; END IF;
  -- A limit below the doctors already in use: nothing is deleted, the extra doctors take no NEW bookings.
  IF public.practitioner_within_seats(p16) THEN RAISE EXCEPTION '4: doctor 16 within a limit of 1'; END IF;
  IF NOT public.practitioner_within_seats(pids[1]) THEN RAISE EXCEPTION '4: main doctor outside a limit of 1'; END IF;
  r := public.set_clinic_doctor_limit(d, 20, NULL);
  -- Team member WITH plan_requests.manage may clear it; cleared = back to the platform cap.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', tm_yes, 'role', 'authenticated')::text, true);
  r := public.set_clinic_doctor_limit(d, NULL, 'back to plan');
  IF NOT COALESCE((r->>'ok')::boolean, false) OR (r->>'seat_limit')::int <> 15 THEN RAISE EXCEPTION '4: clear by team member: %', r; END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  IF public.clinic_doctor_seat_limit(d) <> 15 THEN RAISE EXCEPTION '4: cleared override did not fall back to 15'; END IF;
  IF EXISTS (SELECT 1 FROM public.clinic_doctor_seats WHERE doctor_id = d AND max_doctors_override IS NOT NULL) THEN
    RAISE EXCEPTION '4: override not cleared';
  END IF;
  -- Cleared with 16 doctors in use: doctor 16 is outside the limit -> keeps history, takes no new bookings.
  IF public.practitioner_within_seats(p16) THEN RAISE EXCEPTION '4: doctor 16 should be outside the cap after clearing'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  BEGIN
    INSERT INTO public.appointments (doctor_id, patient_name, patient_phone, service_name, appointment_type, date, amount, token_number, payment_status, practitioner_id)
    VALUES (d, 'Late', '9000000699', 'Visit', 'clinic', today, 100, 'PM99', 'pending', p16);
    RAISE EXCEPTION '4: booking for a doctor over the cap accepted';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'SEAT_LIMIT' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  DELETE FROM public.practitioners WHERE id = p16;

  ----------------------------------------------------------------------------- 5. Pro and Free stay at one doctor
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d_pro, 'role', 'authenticated')::text, true);
  IF public.clinic_multi_doctor_enabled(d_pro) OR public.clinic_doctor_seat_limit(d_pro) <> 1 THEN RAISE EXCEPTION '5: pro clinic not at 1'; END IF;
  r := public.upsert_practitioner(NULL, '{"display_name":"Dr Second"}'::jsonb);
  IF (r->>'ok')::boolean IS DISTINCT FROM false OR r->>'error' IS DISTINCT FROM 'MULTI_DOCTOR_NOT_ENABLED' THEN
    RAISE EXCEPTION '5: pro upsert_practitioner: %', r;
  END IF;
  r := public.get_clinic_doctor_access(d_pro);
  IF (r->>'included_in_plan')::boolean IS DISTINCT FROM false OR (r->>'seat_limit')::int <> 1 OR r->>'doctor_limit_source' <> 'plan' THEN
    RAISE EXCEPTION '5: pro access: %', r;
  END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  BEGIN
    INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d_pro, 'Dr Second', 'dr-second-pm');
    RAISE EXCEPTION '5: pro clinic got a second doctor';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'SEAT_LIMIT' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d_free, 'role', 'authenticated')::text, true);
  IF public.clinic_doctor_seat_limit(d_free) <> 1 THEN RAISE EXCEPTION '5: free clinic not at 1'; END IF;
  r := public.upsert_practitioner(NULL, '{"display_name":"Dr Second"}'::jsonb);
  IF r->>'error' IS DISTINCT FROM 'MULTI_DOCTOR_NOT_ENABLED' THEN RAISE EXCEPTION '5: free upsert_practitioner: %', r; END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  -- A superadmin override (pilot) still enables a Pro clinic, at the platform cap.
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, reason, granted_by)
  VALUES (d_pro, 'multi_doctor', true, 'test: pilot', d_pro);
  IF public.clinic_doctor_seat_limit(d_pro) <> 15 THEN RAISE EXCEPTION '5: pilot override clinic limit should be 15'; END IF;
  DELETE FROM public.doctor_feature_overrides WHERE doctor_id = d_pro;
  IF public.clinic_doctor_seat_limit(d_pro) <> 1 THEN RAISE EXCEPTION '5: pilot removed, limit should be 1'; END IF;

  ----------------------------------------------------------------------------- 6. Free trial = same limit as Premium (trial seats retired)
  IF public.clinic_doctor_seat_limit(d_tr) <> public.clinic_doctor_seat_limit(d) THEN
    RAISE EXCEPTION '6: trial limit % differs from premium %', public.clinic_doctor_seat_limit(d_tr), public.clinic_doctor_seat_limit(d);
  END IF;
  UPDATE public.platform_settings SET value = '4'::jsonb WHERE key = 'doctor_seat_max';
  IF public.clinic_doctor_seat_limit(d_tr) <> 4 OR public.clinic_doctor_seat_limit(d) <> 4 THEN
    RAISE EXCEPTION '6: with cap 4 trial=% premium=% (trial_extra_doctor_seats must add nothing)', public.clinic_doctor_seat_limit(d_tr), public.clinic_doctor_seat_limit(d);
  END IF;
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d_tr, 'T2', 't2-pm'), (d_tr, 'T3', 't3-pm'), (d_tr, 'T4', 't4-pm');
  BEGIN
    INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d_tr, 'T5', 't5-pm');
    RAISE EXCEPTION '6: trial clinic got a 5th doctor on a cap of 4';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'SEAT_LIMIT' THEN RAISE; END IF;
  END;
  -- An expired trial is back to one doctor.
  UPDATE public.profiles SET trial_end = now() - interval '1 day' WHERE id = d_tr;
  IF public.clinic_doctor_seat_limit(d_tr) <> 1 THEN RAISE EXCEPTION '6: expired trial limit should be 1'; END IF;
  UPDATE public.platform_settings SET value = '15'::jsonb WHERE key = 'doctor_seat_max';

  ----------------------------------------------------------------------------- 7. Lapsed Premium: history kept, extra doctors take no NEW bookings, none can be added
  INSERT INTO public.practitioners (doctor_id, display_name, slug, sort_order) VALUES (d_lap, 'Dr L2', 'dr-l2-pm', 99) RETURNING id INTO plap;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d_lap, 'role', 'authenticated')::text, true);
  INSERT INTO public.appointments (doctor_id, patient_name, patient_phone, service_name, appointment_type, date, amount, token_number, payment_status, practitioner_id)
  VALUES (d_lap, 'Old', '9000000701', 'Visit', 'clinic', today, 100, 'LP01', 'pending', plap);
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.profiles SET plan_status = 'expired', plan_end = now() - interval '3 days' WHERE id = d_lap;
  IF public.clinic_multi_doctor_enabled(d_lap) OR public.clinic_doctor_seat_limit(d_lap) <> 1 THEN RAISE EXCEPTION '7: lapsed clinic not at 1'; END IF;
  IF public.practitioner_within_seats(plap) THEN RAISE EXCEPTION '7: second doctor still within seats after lapse'; END IF;
  IF NOT public.practitioner_within_seats(public.primary_practitioner_id(d_lap)) THEN RAISE EXCEPTION '7: main doctor lost its seat'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.appointments WHERE doctor_id = d_lap AND practitioner_id = plap) THEN RAISE EXCEPTION '7: history lost'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d_lap, 'role', 'authenticated')::text, true);
  BEGIN
    INSERT INTO public.appointments (doctor_id, patient_name, patient_phone, service_name, appointment_type, date, amount, token_number, payment_status, practitioner_id)
    VALUES (d_lap, 'New', '9000000702', 'Visit', 'clinic', today, 100, 'LP02', 'pending', plap);
    RAISE EXCEPTION '7: new booking for a doctor outside the plan accepted';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'SEAT_LIMIT' THEN RAISE; END IF;
  END;
  -- A booking with no doctor named falls back to the main doctor instead of failing.
  INSERT INTO public.appointments (doctor_id, patient_name, patient_phone, service_name, appointment_type, date, amount, token_number, payment_status)
  VALUES (d_lap, 'Anyone', '9000000703', 'Visit', 'clinic', today, 100, 'LP03', 'pending') RETURNING practitioner_id INTO pc;
  IF pc IS DISTINCT FROM public.primary_practitioner_id(d_lap) THEN RAISE EXCEPTION '7: no-doctor booking did not go to the main doctor'; END IF;
  r := public.upsert_practitioner(NULL, '{"display_name":"Dr L3"}'::jsonb);
  IF r->>'error' IS DISTINCT FROM 'MULTI_DOCTOR_NOT_ENABLED' THEN RAISE EXCEPTION '7: lapsed upsert_practitioner: %', r; END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  BEGIN
    INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d_lap, 'Dr L3', 'dr-l3-pm');
    RAISE EXCEPTION '7: lapsed clinic got another doctor';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'SEAT_LIMIT' THEN RAISE; END IF;
  END;
  -- Renewing brings the extra doctor back (no one was deleted).
  UPDATE public.profiles SET plan_status = 'active', plan_end = now() + interval '30 days' WHERE id = d_lap;
  IF NOT public.practitioner_within_seats(plap) THEN RAISE EXCEPTION '7: renewal did not restore the doctor'; END IF;

  ----------------------------------------------------------------------------- 8. Seat purchase is refused whatever the price is
  INSERT INTO public.platform_settings (key, value) VALUES ('doctor_seat_price', '2500'::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = '2500'::jsonb;
  r := public.seat_order_quote(d, 1);
  IF (r->>'ok')::boolean IS DISTINCT FROM false OR r->>'error' IS DISTINCT FROM 'SEATS_RETIRED' THEN RAISE EXCEPTION '8: quote with a price set: %', r; END IF;
  r := public.seat_order_quote(d, 0);
  IF r->>'error' IS DISTINCT FROM 'SEATS_RETIRED' THEN RAISE EXCEPTION '8: quote qty 0: %', r; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.get_seat_order_quote(2);
  RESET ROLE;
  IF r->>'error' IS DISTINCT FROM 'SEATS_RETIRED' THEN RAISE EXCEPTION '8: owner get_seat_order_quote: %', r; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', s_rec, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.get_seat_order_quote(2);
  RESET ROLE;
  IF r->>'error' IS DISTINCT FROM 'SEATS_RETIRED' THEN RAISE EXCEPTION '8: billing staff get_seat_order_quote: %', r; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.get_seat_order_quote(2);
  RESET ROLE;
  IF r->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '8: stranger get_seat_order_quote: %', r; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_priv := false;
  BEGIN
    r := public.seat_order_quote(d, 1);
  EXCEPTION WHEN insufficient_privilege THEN v_priv := true;
  END;
  RESET ROLE;
  IF NOT v_priv THEN RAISE EXCEPTION '8: authenticated can call seat_order_quote directly'; END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  r := public.renewal_seats_check(d, 2);
  IF r->>'error' IS DISTINCT FROM 'SEATS_RETIRED' THEN RAISE EXCEPTION '8: renewal seats: %', r; END IF;
  r := public.renewal_seats_check(d, 0);
  IF (r->>'ok')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION '8: renewal with no seats: %', r; END IF;
  r := public.renewal_seats_check(d, NULL);
  IF (r->>'ok')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION '8: renewal seats NULL: %', r; END IF;
  -- Access summary stays inert even with a price in settings.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  r := public.get_clinic_doctor_access(d);
  IF r->'seat_price' <> 'null'::jsonb OR (r->>'can_buy_seats')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION '8: access shows a price: %', r; END IF;
  PERFORM set_config('request.jwt.claims', '', true);

  -- A seats order that somehow exists is never applied: flagged, no period, every replay says not_applied.
  pay := gen_random_uuid();
  INSERT INTO public.plan_upgrade_payments (id, doctor_id, from_tier, target_tier, amount, status, razorpay_order_id, is_mock,
                                            kind, seats_quantity, unit_price, period_start, period_end)
  VALUES (pay, d, 'premium', 'premium', 2500, 'created', 'order_seat_' || pay, false, 'seats', 1, 2500, now(), now() + interval '15 days');
  r := public.apply_plan_upgrade_payment(pay, 'pay_seat_' || pay);
  IF COALESCE((r->>'ok')::boolean, true) OR r->>'code' IS DISTINCT FROM 'seats_retired' OR (r->>'needs_refund')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION '8: seats order applied: %', r;
  END IF;
  IF EXISTS (SELECT 1 FROM public.clinic_seat_periods WHERE doctor_id = d) THEN RAISE EXCEPTION '8: seats order created a period'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.plan_upgrade_payments WHERE id = pay AND needs_refund AND needs_refund_reason = 'seats_retired' AND status::text = 'captured') THEN
    RAISE EXCEPTION '8: seats order not flagged needs_refund';
  END IF;
  r := public.apply_plan_upgrade_payment(pay, 'pay_seat_' || pay);
  IF COALESCE((r->>'ok')::boolean, true) OR r->>'code' IS DISTINCT FROM 'not_applied' THEN RAISE EXCEPTION '8: replay of a seats order: %', r; END IF;
  IF public.clinic_doctor_seat_limit(d) <> 15 THEN RAISE EXCEPTION '8: seats order changed the limit'; END IF;
  -- A renewal order that carries seats: the plan renews, the seats do not, and the seat money is flagged.
  pay := gen_random_uuid();
  INSERT INTO public.plan_upgrade_payments (id, doctor_id, from_tier, target_tier, amount, status, razorpay_order_id, is_mock, seats_quantity, unit_price)
  VALUES (pay, d, 'premium', 'premium', 8999, 'created', 'order_ren_' || pay, false, 2, 2500);
  r := public.apply_plan_upgrade_payment(pay, 'pay_ren_' || pay);
  IF NOT COALESCE((r->>'ok')::boolean, false) OR (r->>'seats_clamped')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION '8: renewal with seats: %', r; END IF;
  IF EXISTS (SELECT 1 FROM public.clinic_seat_periods WHERE doctor_id = d) THEN RAISE EXCEPTION '8: renewal created a seat period'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.plan_upgrade_payments WHERE id = pay AND needs_refund AND needs_refund_reason = 'renewal_seats_retired') THEN
    RAISE EXCEPTION '8: renewal seats not flagged';
  END IF;
  -- A plain renewal still works and is not flagged.
  UPDATE public.profiles SET plan_status = 'expired', plan_end = now() - interval '3 days' WHERE id = d_pro;   -- lapsed Pro: the upgrade applies at once
  pay := gen_random_uuid();
  INSERT INTO public.plan_upgrade_payments (id, doctor_id, from_tier, target_tier, amount, status, razorpay_order_id, is_mock)
  VALUES (pay, d_pro, 'pro', 'premium', 3999, 'created', 'order_plain_' || pay, false);
  r := public.apply_plan_upgrade_payment(pay, 'pay_plain_' || pay);
  IF NOT COALESCE((r->>'ok')::boolean, false) OR r ? 'seats_clamped' OR r->>'plan_tier' <> 'premium' THEN RAISE EXCEPTION '8: plain upgrade: %', r; END IF;
  IF (SELECT needs_refund FROM public.plan_upgrade_payments WHERE id = pay) THEN RAISE EXCEPTION '8: plain upgrade flagged'; END IF;
  IF public.clinic_doctor_seat_limit(d_pro) <> 15 THEN RAISE EXCEPTION '8: upgraded clinic should now get the Premium limit'; END IF;
  DELETE FROM public.platform_settings WHERE key = 'doctor_seat_price';

  ----------------------------------------------------------------------------- 9. Retired grants and periods never change the limit
  UPDATE public.platform_settings SET value = '3'::jsonb WHERE key = 'doctor_seat_max';
  INSERT INTO public.clinic_doctor_seats (doctor_id, extra_seats, reason) VALUES (d_old, 10, 'old superadmin grant');
  INSERT INTO public.clinic_seat_periods (doctor_id, quantity, starts_at, ends_at) VALUES (d_old, 5, now() - interval '1 day', now() + interval '5 days');
  IF public.clinic_doctor_seat_limit(d_old) <> 3 THEN
    RAISE EXCEPTION '9: old grant/period changed the limit: %', public.clinic_doctor_seat_limit(d_old);
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d_old, 'role', 'authenticated')::text, true);
  r := public.get_clinic_doctor_access(d_old);
  IF (r->>'seat_limit')::int <> 3 OR (r->>'extra_seats')::int <> 0 OR (r->>'purchased_seats')::int <> 0 OR r->'seats_valid_until' <> 'null'::jsonb THEN
    RAISE EXCEPTION '9: access shows retired seats: %', r;
  END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  -- The superadmin override is the only per-clinic lever now; set_clinic_doctor_seats is retired.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  r := public.set_clinic_doctor_seats(d_old, 7, 'try');
  IF r->>'error' IS DISTINCT FROM 'SEATS_RETIRED' THEN RAISE EXCEPTION '9: set_clinic_doctor_seats: %', r; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  r := public.set_clinic_doctor_seats(d_old, 7, 'try');
  IF r->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '9: stranger set_clinic_doctor_seats: %', r; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  r := public.set_clinic_doctor_limit(d_old, 2, 'override beats old grants');
  IF public.clinic_doctor_seat_limit(d_old) <> 2 THEN RAISE EXCEPTION '9: override with old grants: %', public.clinic_doctor_seat_limit(d_old); END IF;
  -- Old grant row survives an override clear (extra_seats untouched).
  r := public.set_clinic_doctor_limit(d_old, NULL, NULL);
  IF (SELECT extra_seats FROM public.clinic_doctor_seats WHERE doctor_id = d_old) <> 10 THEN RAISE EXCEPTION '9: extra_seats was modified'; END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.platform_settings SET value = '15'::jsonb WHERE key = 'doctor_seat_max';
  -- Clinic members read, never write, their own row.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d_old, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.clinic_doctor_seats SET max_doctors_override = 400 WHERE doctor_id = d_old;
  GET DIAGNOSTICS n = ROW_COUNT;
  RESET ROLE;
  IF n <> 0 THEN RAISE EXCEPTION '9: clinic edited its own override'; END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  BEGIN
    UPDATE public.clinic_doctor_seats SET max_doctors_override = 0 WHERE doctor_id = d_old;
    RAISE EXCEPTION '9: override 0 accepted by the table';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.clinic_doctor_seats SET max_doctors_override = 501 WHERE doctor_id = d_old;
    RAISE EXCEPTION '9: override 501 accepted by the table';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  ----------------------------------------------------------------------------- 10. Launch settings: cap 1..500, retired keys ignored, audited
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  r := public.set_multi_doctor_settings('{"doctor_seat_max": 20}'::jsonb);
  IF r->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '10: owner changed platform settings: %', r; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', tm_no, 'role', 'authenticated')::text, true);
  r := public.set_multi_doctor_settings('{"doctor_seat_max": 20}'::jsonb);
  IF r->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '10: team member without flags.manage: %', r; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  r := public.set_multi_doctor_settings('{"doctor_seat_max": 20}'::jsonb);
  IF r->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '10: stranger changed platform settings: %', r; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  FOREACH i IN ARRAY ARRAY[0, -3, 501] LOOP
    r := public.set_multi_doctor_settings(jsonb_build_object('doctor_seat_max', i));
    IF r->>'error' IS DISTINCT FROM 'INVALID_VALUE' THEN RAISE EXCEPTION '10: doctor_seat_max % accepted: %', i, r; END IF;
  END LOOP;
  r := public.set_multi_doctor_settings('{"doctor_seat_max": 2.5}'::jsonb);
  IF r->>'error' IS DISTINCT FROM 'INVALID_VALUE' THEN RAISE EXCEPTION '10: fractional cap accepted: %', r; END IF;
  r := public.set_multi_doctor_settings('{"bogus": 1}'::jsonb);
  IF r->>'error' IS DISTINCT FROM 'INVALID_VALUE' THEN RAISE EXCEPTION '10: unknown key accepted: %', r; END IF;
  r := public.set_multi_doctor_settings('{"doctor_seat_max": 1}'::jsonb);
  IF NOT COALESCE((r->>'ok')::boolean, false) OR public.clinic_doctor_seat_limit(d) <> 1 THEN RAISE EXCEPTION '10: cap 1: %', r; END IF;
  r := public.set_multi_doctor_settings('{"doctor_seat_max": 500}'::jsonb);
  IF NOT COALESCE((r->>'ok')::boolean, false) OR public.clinic_doctor_seat_limit(d) <> 500 THEN RAISE EXCEPTION '10: cap 500: %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.admin_audit_log WHERE action = 'platform_setting_changed' AND details->>'key' = 'doctor_seat_max'
                   AND details->>'new' = '500') THEN RAISE EXCEPTION '10: cap change not audited'; END IF;
  INSERT INTO public.platform_settings (key, value) VALUES ('doctor_seat_price', '777'::jsonb);
  r := public.set_multi_doctor_settings('{"doctor_seat_price": 100, "trial_extra_doctor_seats": 2, "doctor_seat_max": 15}'::jsonb);
  IF NOT COALESCE((r->>'ok')::boolean, false) OR r->'ignored' <> '["doctor_seat_price", "trial_extra_doctor_seats"]'::jsonb
     OR r->'changed' <> '["doctor_seat_max"]'::jsonb THEN RAISE EXCEPTION '10: retired keys: %', r; END IF;
  IF (SELECT value FROM public.platform_settings WHERE key = 'doctor_seat_price') <> '777'::jsonb
     OR (SELECT value FROM public.platform_settings WHERE key = 'trial_extra_doctor_seats') <> '3'::jsonb THEN
    RAISE EXCEPTION '10: a retired key was written';
  END IF;
  r := public.set_multi_doctor_settings('{"multi_doctor_enabled": "yes"}'::jsonb);
  IF r->>'error' IS DISTINCT FROM 'INVALID_VALUE' THEN RAISE EXCEPTION '10: non-boolean flag accepted: %', r; END IF;
  PERFORM set_config('request.jwt.claims', '', true);
END $$;
SELECT 'pass' AS result;
ROLLBACK;

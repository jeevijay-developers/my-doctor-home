-- Follow-ups due: "already booked" is only a visit still to come (or a later prescription). Also repeats the
-- checks of 14_followups.sql (window, order, limits, clinical visibility, who gets nothing) under that rule.
-- Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/18_followups_booked.sql
BEGIN;
DO $$
DECLARE
  d   uuid := gen_random_uuid();   -- clinic owner (Dr A, the primary)
  e   uuid := gen_random_uuid();   -- owner of another clinic
  ub  uuid := gen_random_uuid();   -- Dr B's login
  ur  uuid := gen_random_uuid();   -- reception: prescriptions.view + patients.view, no appointments.view
  uv  uuid := gen_random_uuid();   -- staff with prescriptions.view only
  un  uuid := gen_random_uuid();   -- staff without prescriptions.view
  stranger uuid := gen_random_uuid();
  u uuid; pa uuid; pb uuid; pe uuid;
  pt uuid[];                       -- patients One..Twenty
  t date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  everyone jsonb; expected jsonb; r record; j jsonb; n int; refused boolean; all_ids uuid[]; st text;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Owner"}'::jsonb
    FROM unnest(ARRAY[d, e]) AS x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[ub, ur, uv, un]) AS x;
  UPDATE public.profiles SET plan_tier = 'premium', plan_status = 'active', plan_end = now() + interval '30 days'
   WHERE id IN (d, e);
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, reason, granted_by) VALUES
    (d, 'multi_doctor', true, 'test: erx followups booked', d),
    (d, 'erx_smart', true, 'test: erx followups booked', d),
    (e, 'erx_smart', true, 'test: erx followups booked', e);
  INSERT INTO public.clinic_doctor_seats (doctor_id, extra_seats, reason) VALUES (d, 2, 'test');
  INSERT INTO public.website_settings (doctor_id) VALUES (d) ON CONFLICT DO NOTHING;
  pa := public.primary_practitioner_id(d);
  pe := public.primary_practitioner_id(e);
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr B', 'dr-b-followups-booked') RETURNING id INTO pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status, role, practitioner_id)
  VALUES (ub, d, 'Dr B', 'drb-' || ub, '+1586' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"prescriptions.view": true, "patients.view": true}'::jsonb, d, 'active', 'doctor', pb);
  UPDATE public.practitioners SET user_id = ub WHERE id = pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (ur, d, 'Reception', 'rec-' || ur, '+1587' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true, "patients.view": true}'::jsonb, d, 'active'),
    (uv, d, 'Rx only', 'rx-' || uv, '+1589' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true}'::jsonb, d, 'active'),
    (un, d, 'No Rx', 'norx-' || un, '+1588' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"appointments.view": true, "patients.view": true}'::jsonb, d, 'active');

  -- ---- Data (trusted, no JWT) ----
  FOR n IN 1..20 LOOP
    INSERT INTO public.patients (doctor_id, name, phone)
    VALUES (d, (ARRAY['One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten',
                      'Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen','Twenty'])[n],
            CASE WHEN n = 10 THEN '' ELSE '90000003' || lpad(n::text, 2, '0') END)
    RETURNING id INTO u;
    pt := pt || u;
  END LOOP;
  INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_id, patient_name, date, created_at, follow_up_date, follow_up_instructions)
  SELECT d, CASE WHEN x.b THEN pb ELSE pa END, pt[x.p], 'Old spelling', t + x.on_day, now() + make_interval(mins => x.mins), t + x.due,
         CASE WHEN x.due IS NOT NULL THEN 'Review ' || x.due END
    FROM (VALUES
      (1, false, -20, 0, 2),      -- One: the older prescription must not produce a second row
      (1, false, -10, 0, 9),
      (2, false, -10, 0, 0),      -- Two: first day of the window; has a booking
      (3, false, -10, 0, 30),     -- Three: last day of the window; prescribed again since
      (3, false,  -2, 0, NULL),
      (4, false, -10, 0, -1),     -- Four: just outside on both sides
      (4, false,  -9, 0, 31),
      (5, false, -10, 0, NULL),   -- Five: no follow-up
      (6, false,  -5, 0, 5),      -- Six: two on one day, the later one counts and is not "seen again"
      (6, false,  -5, 5, 6),
      (7, true,  -10, 0, 3),      -- Seven: Dr B's patient, prescribed again by Dr A
      (7, false,  -1, 0, NULL),
      (8, false, -10, 0, 12),     -- Eight: a completed visit since, nothing to come
      (9, false, -10, 0, 20),     -- Nine: booked online, not linked to the patient record yet
      (10, false, -10, 0, 25),    -- Ten: no phone on record
      (11, false, -10, 0, 13),    -- Eleven: missed the visit
      (12, false, -10, 0, 14),    -- Twelve: booked for today
      (13, false, -10, 0, 15),    -- Thirteen: no-show today
      (14, false, -10, 0, 16),    -- Fourteen: visit completed today
      (15, false, -10, 0, 17),    -- Fifteen: yesterday's visit, never closed
      (16, false, -10, 0, 18),    -- Sixteen: booked online and missed it
      (17, false, -10, 0, 19),    -- Seventeen: booked online for today
      (18, false,   0, 0, 21),    -- Eighteen: prescribed during today's visit, which is still open
      (19, false, -10, 0, 22),    -- Nineteen: a confirmed visit to come
      (20, false, -10, 0, 23)     -- Twenty: missed one visit, booked another
    ) AS x(p, b, on_day, mins, due);
  -- No patient record: nobody to call.
  INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_name, date, follow_up_date)
  VALUES (d, pa, 'No Record', t - 10, t + 4);

  INSERT INTO public.appointments (doctor_id, practitioner_id, patient_id, patient_name, patient_phone, service_name,
                                   appointment_type, date, amount, token_number, payment_status, status)
  SELECT d, CASE WHEN x.p = 2 THEN pb ELSE pa END, pt[x.p], x.nm, '90000003' || lpad(x.p::text, 2, '0'), 'Visit', 'clinic', t + x.on_day, 300,
         'FU' || lpad(x.k::text, 2, '0'), 'pending', x.st::public.appointment_status
    FROM (VALUES
      (1, 1, 'One', -15, 'completed'),   -- before the prescription
      (2, 1, 'One', -10, 'completed'),   -- the visit it was written at
      (3, 1, 'One',   8, 'pending'),     -- cancelled below
      (4, 2, 'Two',   1, 'pending'),
      (5, 8, 'Eight', -3, 'completed'),
      (6, 11, 'Eleven', -2, 'pending'),  -- no-show below
      (7, 12, 'Twelve', 0, 'pending'),
      (8, 13, 'Thirteen', 0, 'pending'), -- no-show below
      (9, 14, 'Fourteen', 0, 'completed'),
      (10, 15, 'Fifteen', -1, 'confirmed'),
      (11, 18, 'Eighteen', 0, 'confirmed'),
      (12, 19, 'Nineteen', 7, 'confirmed'),
      (13, 20, 'Twenty', -2, 'pending'), -- no-show below
      (14, 20, 'Twenty', 4, 'pending')
    ) AS x(k, p, nm, on_day, st);
  UPDATE public.appointments SET status = 'cancelled' WHERE doctor_id = d AND token_number = 'FU03';
  UPDATE public.appointments SET status = 'no_show' WHERE doctor_id = d AND token_number IN ('FU06', 'FU08', 'FU13');
  SELECT count(*) INTO n FROM public.appointments a WHERE a.doctor_id = d AND a.patient_id = ANY (pt);
  IF n <> 14 THEN RAISE EXCEPTION 'setup: % appointments kept their patient', n; END IF;
  SELECT string_agg(a.token_number || ' ' || a.status, ', ' ORDER BY a.token_number) INTO st FROM public.appointments a
   WHERE a.doctor_id = d AND a.token_number LIKE 'FU%';
  IF st IS DISTINCT FROM 'FU01 completed, FU02 completed, FU03 cancelled, FU04 pending, FU05 completed, FU06 no_show, '
     'FU07 pending, FU08 no_show, FU09 completed, FU10 confirmed, FU11 confirmed, FU12 confirmed, FU13 no_show, FU14 pending' THEN
    RAISE EXCEPTION 'setup: statuses: %', st;
  END IF;
  -- Online bookings: stored without a patient until the visit starts. Only Nine's and Seventeen's may count.
  INSERT INTO public.appointments (doctor_id, practitioner_id, patient_name, patient_phone, service_name,
                                   appointment_type, date, amount, token_number, payment_status, status)
  SELECT CASE WHEN x.other THEN e ELSE d END, CASE WHEN x.other THEN pe ELSE pa END, x.nm, x.ph, 'Visit', 'clinic',
         t + x.on_day, 300, 'FW0' || x.k, 'pending', 'pending'
    FROM (VALUES
      (1, false, ' nine ', '+91 90000 00309', 5),   -- same person, typed differently
      (2, false, 'Sibling', '9000000301', 5),       -- One's phone, another person
      (3, false, 'One', '9000000399', 5),           -- One's name, another phone
      (4, false, 'One', '9000000301', -10),         -- not after the prescription
      (5, false, 'One', '9000000301', 6),           -- cancelled below
      (6, true,  'One', '9000000301', 5),           -- at another clinic
      (7, false, 'Ten', '', 5),                     -- two empty phones are not a match
      (8, false, 'Sixteen', '9000000316', -2),      -- no-show below
      (9, false, 'Seventeen', '9000000317', 0)
    ) AS x(k, other, nm, ph, on_day);
  UPDATE public.appointments SET status = 'cancelled' WHERE doctor_id = d AND token_number = 'FW05';
  UPDATE public.appointments SET status = 'no_show' WHERE doctor_id = d AND token_number = 'FW08';
  SELECT count(*) INTO n FROM public.appointments a
   WHERE a.doctor_id IN (d, e) AND a.token_number LIKE 'FW0%' AND a.patient_id IS NULL
     AND a.status = (CASE a.token_number WHEN 'FW05' THEN 'cancelled' WHEN 'FW08' THEN 'no_show' ELSE 'pending' END)::public.appointment_status;
  IF n <> 9 THEN RAISE EXCEPTION 'setup: % online bookings are unlinked', n; END IF;
  SELECT array_agg(p.id) INTO all_ids FROM public.prescriptions p WHERE p.doctor_id = d;

  everyone := '[["Two",0,true],["Seven",3,true],["Six",6,false],["One",9,false],["Eight",12,false],
    ["Eleven",13,false],["Twelve",14,true],["Thirteen",15,false],["Fourteen",16,false],["Fifteen",17,false],
    ["Sixteen",18,false],["Seventeen",19,true],["Nine",20,true],["Eighteen",21,false],["Nineteen",22,true],
    ["Twenty",23,true],["Ten",25,false],["Three",30,true]]';

  -- ---- 1. The owner: window, order, one row per patient, booked flags ----
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT jsonb_agg(jsonb_build_array(f.patient_name, f.follow_up_date - t, f.already_booked) ORDER BY f.ord) INTO j
    FROM public.get_followups_due(t, t + 30) WITH ORDINALITY AS f(prescription_id, patient_id, patient_name, phone,
         follow_up_date, follow_up_instructions, practitioner_id, rx_date, already_booked, ord);
  IF j IS DISTINCT FROM everyone THEN RAISE EXCEPTION '1: %', j; END IF;
  SELECT * INTO r FROM public.get_followups_due(t + 9, t + 9);
  IF r.patient_id IS DISTINCT FROM pt[1] OR r.phone IS DISTINCT FROM '9000000301' OR r.rx_date IS DISTINCT FROM t - 10
     OR r.practitioner_id IS DISTINCT FROM pa OR r.follow_up_instructions IS DISTINCT FROM 'Review 9'
     OR NOT EXISTS (SELECT 1 FROM public.prescriptions p WHERE p.id = r.prescription_id AND p.follow_up_date = t + 9) THEN
    RAISE EXCEPTION '1: columns: %', r;
  END IF;
  -- One doctor only; another clinic's doctor gives nothing.
  SELECT jsonb_agg(f.patient_name) INTO j FROM public.get_followups_due(t, t + 30, pb) f;
  IF j IS DISTINCT FROM '["Seven"]'::jsonb THEN RAISE EXCEPTION '1: Dr B only: %', j; END IF;
  SELECT count(*) INTO n FROM public.get_followups_due(t, t + 30, pe);
  IF n <> 0 THEN RAISE EXCEPTION '1: another clinic''s doctor gave %', n; END IF;
  -- The limit keeps the earliest.
  SELECT jsonb_agg(f.patient_name ORDER BY f.follow_up_date) INTO j FROM public.get_followups_due(t, t + 30, NULL, 2) f;
  IF j IS DISTINCT FROM '["Two","Seven"]'::jsonb THEN RAISE EXCEPTION '1: limit 2: %', j; END IF;
  SELECT count(*) INTO n FROM public.get_followups_due(t, t + 30, NULL, -1);
  IF n <> 0 THEN RAISE EXCEPTION '1: a negative limit gave %', n; END IF;

  -- ---- 2. The window is capped at 120 days ----
  SELECT count(*) INTO n FROM public.get_followups_due(t, t + 120);
  IF n <> 19 THEN RAISE EXCEPTION '2: 120 days gave %', n; END IF;   -- Four joins with its later date
  FOR n IN 1..3 LOOP
    refused := false;
    BEGIN
      PERFORM * FROM public.get_followups_due(CASE WHEN n = 2 THEN NULL ELSE t END,
                                              CASE n WHEN 1 THEN t + 121 WHEN 2 THEN t END);
    EXCEPTION WHEN check_violation THEN refused := SQLERRM = 'PAYLOAD_INVALID';
    END;
    IF NOT refused THEN RAISE EXCEPTION '2: bad window % was accepted', n; END IF;
  END LOOP;
  RESET ROLE;

  -- ---- 3. Staff: rows follow prescriptions.view, the flag does not depend on appointments.view ----
  FOREACH u IN ARRAY ARRAY[ur, uv, ub] LOOP   -- Dr B too: the clinic is in shared mode here
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT jsonb_agg(jsonb_build_array(f.patient_name, f.follow_up_date - t, f.already_booked) ORDER BY f.follow_up_date),
           count(f.phone) INTO j, n
      FROM public.get_followups_due(t, t + 30) f;
    -- Without patients.view there is no phone, and the name is the one on the prescription.
    expected := everyone;
    IF u = uv THEN
      SELECT jsonb_agg(jsonb_set(x, '{0}', '"Old spelling"') ORDER BY o) INTO expected
        FROM jsonb_array_elements(everyone) WITH ORDINALITY AS a(x, o);
    END IF;
    IF j IS DISTINCT FROM expected OR n <> (CASE WHEN u = uv THEN 0 ELSE 18 END) THEN
      RAISE EXCEPTION '3: staff % got % phones and %', u, n, j;
    END IF;
    RESET ROLE;
  END LOOP;

  -- ---- 4. Treating mode: Dr B sees only their own; reception still sees all ----
  PERFORM set_config('request.jwt.claims', '', true);
  -- A booking with Dr B makes Two's records visible to Dr B, so remove it.
  DELETE FROM public.appointments WHERE doctor_id = d AND practitioner_id = pb;
  UPDATE public.website_settings SET clinical_visibility = 'treating' WHERE doctor_id = d;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  -- Dr A's later prescription is hidden from Dr B, yet Seven is not reported as still to be called.
  SELECT jsonb_agg(jsonb_build_array(f.patient_name, f.follow_up_date - t, f.already_booked)) INTO j
    FROM public.get_followups_due(t, t + 30) f;
  IF j IS DISTINCT FROM '[["Seven",3,true]]'::jsonb THEN RAISE EXCEPTION '4: treating: %', j; END IF;
  SELECT count(*) INTO n FROM public.get_followups_due(t, t + 30, pa);
  IF n <> 0 THEN RAISE EXCEPTION '4: Dr B sees Dr A''s follow-ups'; END IF;
  SELECT count(*) INTO n FROM public.erx_booked_followups(all_ids);
  IF n <> 1 THEN RAISE EXCEPTION '4: the flag helper told Dr B about % prescriptions', n; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', ur, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.get_followups_due(t, t + 30);
  IF n <> 18 THEN RAISE EXCEPTION '4: reception sees % rows', n; END IF;
  RESET ROLE;

  -- ---- 5. Default 200, never more than 500 rows ----
  PERFORM set_config('request.jwt.claims', '', true);
  WITH p AS (
    INSERT INTO public.patients (doctor_id, name, phone)
    SELECT e, 'Bulk ' || g, '91' || lpad(g::text, 8, '0') FROM generate_series(1, 501) g RETURNING id, name
  )
  INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_id, patient_name, date, follow_up_date)
  SELECT e, pe, p.id, p.name, t - 5, t + 1 FROM p;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.get_followups_due(t, t + 30);
  IF n <> 200 THEN RAISE EXCEPTION '5: default limit gave %', n; END IF;
  SELECT count(*) INTO n FROM public.get_followups_due(t, t + 30, NULL, 100000);
  IF n <> 500 THEN RAISE EXCEPTION '5: limit cap gave %', n; END IF;
  -- The other clinic's owner learns nothing about this clinic.
  SELECT (SELECT count(*) FROM public.get_followups_due(t, t + 30, pa)) + (SELECT count(*) FROM public.erx_booked_followups(all_ids)) INTO n;
  IF n <> 0 THEN RAISE EXCEPTION '5: another clinic''s owner got % rows', n; END IF;
  RESET ROLE;

  -- ---- 6. Nothing (and no error, even for a bad window) without access ----
  FOREACH u IN ARRAY ARRAY[un, stranger, d, ur] LOOP
    IF u = d THEN  -- the owner and reception, once smart prescribing is off for the clinic
      UPDATE public.platform_settings SET value = 'false'::jsonb WHERE key = 'erx_smart_enabled';
      UPDATE public.doctor_feature_overrides SET enabled = false WHERE doctor_id = d AND feature_key = 'erx_smart';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT (SELECT count(*) FROM public.get_followups_due(t, t + 30))
         + (SELECT count(*) FROM public.get_followups_due(t, t + 30, pa))
         + (SELECT count(*) FROM public.erx_booked_followups(all_ids)) INTO n;
    IF n <> 0 THEN RAISE EXCEPTION '6: % got % rows', u, n; END IF;
    IF u <> un THEN
      SELECT count(*) INTO n FROM public.get_followups_due(t, t + 999);
      IF n <> 0 THEN RAISE EXCEPTION '6: % got % rows for a bad window', u, n; END IF;
    END IF;
    RESET ROLE;
  END LOOP;

  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  FOR n IN 1..2 LOOP
    refused := false;
    BEGIN
      IF n = 1 THEN PERFORM * FROM public.get_followups_due(t, t + 30);
      ELSE PERFORM * FROM public.erx_booked_followups(all_ids);
      END IF;
    EXCEPTION WHEN insufficient_privilege THEN refused := true;
    END;
    IF NOT refused THEN RAISE EXCEPTION '6: anon can call function %', n; END IF;
  END LOOP;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
END $$;
SELECT 'pass' AS result;
ROLLBACK;

-- Usual dose and recent medicines: most common dose, tie rule, legacy and odd lines, the time window,
-- clinical visibility, who gets nothing. Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/08_usual.sql
BEGIN;
DO $$
DECLARE
  d   uuid := gen_random_uuid();   -- clinic owner (Dr A, the primary)
  e   uuid := gen_random_uuid();   -- owner of another clinic
  ub  uuid := gen_random_uuid();   -- Dr B's login
  ur  uuid := gen_random_uuid();   -- reception with prescriptions.view
  un  uuid := gen_random_uuid();   -- staff without prescriptions permissions
  stranger uuid := gen_random_uuid();
  drug uuid := gen_random_uuid();
  u uuid; pa uuid; pb uuid; pe uuid;
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  -- doses
  bd  jsonb := '{"morning":1,"afternoon":0,"evening":1,"durationDays":5,"food":"after"}';
  od  jsonb := '{"morning":1,"afternoon":0,"evening":0,"durationDays":3,"food":"before"}';
  v2  jsonb := '{"morning":0,"afternoon":0,"evening":0,"durationDays":2,"food":"after","every_hours":6,"dose_amount":5,"unit":"ml","route":"oral","sos":true,"max_per_day":4,"stat":true}';
  dolo jsonb := '{"name":"Dolo","strength":"650 mg"}';
  r record; j jsonb; n int; refused boolean; keys text[];
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Owner"}'::jsonb
    FROM unnest(ARRAY[d, e]) AS x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[ub, ur, un]) AS x;
  UPDATE public.profiles SET plan_tier = 'premium', plan_status = 'active', plan_end = now() + interval '30 days'
   WHERE id IN (d, e);
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, reason, granted_by) VALUES
    (d, 'multi_doctor', true, 'test: erx usual', d),
    (d, 'erx_smart', true, 'test: erx usual', d),
    (e, 'erx_smart', true, 'test: erx usual', e);
  INSERT INTO public.clinic_doctor_seats (doctor_id, extra_seats, reason) VALUES (d, 2, 'test');
  INSERT INTO public.website_settings (doctor_id) VALUES (d) ON CONFLICT DO NOTHING;
  pa := public.primary_practitioner_id(d);
  pe := public.primary_practitioner_id(e);
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr B', 'dr-b-usual') RETURNING id INTO pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status, role, practitioner_id)
  VALUES (ub, d, 'Dr B', 'drb-' || ub, '+1586' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"prescriptions.view": true, "prescriptions.create": true}'::jsonb, d, 'active', 'doctor', pb);
  UPDATE public.practitioners SET user_id = ub WHERE id = pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (ur, d, 'Reception', 'rec-' || ur, '+1587' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true}'::jsonb, d, 'active'),
    (un, d, 'No Rx', 'norx-' || un, '+1588' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"appointments.view": true}'::jsonb, d, 'active');

  -- ---- Dr A's history (trusted, no JWT) ----
  INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_name, date, created_at, medicines)
  SELECT d, pa, 'Test Patient', today - x.ago, now() - make_interval(days => x.ago, mins => x.mins), x.meds
    FROM (VALUES
      -- Dolo: 1-0-1 three times (one spelled differently), 1-0-0 twice and most recently.
      (1,   0, jsonb_build_array(dolo || od)),
      (2,   0, jsonb_build_array(dolo || od)),
      (40,  0, jsonb_build_array(dolo || bd)),
      (41,  0, jsonb_build_array('{"name":" DOLO ","strength":"650  MG"}'::jsonb || bd)),
      (365, 0, jsonb_build_array(dolo || bd)),
      -- Outside the window: these would make 1-0-0 win.
      (366, 0, jsonb_build_array(dolo || od, dolo || od)),
      (-1,  0, jsonb_build_array(dolo || od, dolo || od)),
      -- Another strength is another medicine.
      (50,  0, jsonb_build_array('{"name":"Dolo","strength":"500 mg"}'::jsonb || od)),
      -- Tie, same day: the later prescription wins; and it carries every v2 key.
      (60, 10, jsonb_build_array('{"name":"Tie","strength":"1"}'::jsonb || bd)),
      (60,  5, jsonb_build_array('{"name":"Tie","strength":"1"}'::jsonb || v2)),
      -- A null or missing key is "not given": together these two beat the single 1-0-1.
      (70,  0, jsonb_build_array('{"name":"Nulls","strength":"1","morning":1,"route":null}'::jsonb)),
      (71,  0, jsonb_build_array('{"name":"Nulls","strength":"1","morning":1,"generic":"x","instruction":"  "}'::jsonb)),
      (69,  0, jsonb_build_array('{"name":"Nulls","strength":"1"}'::jsonb || bd)),
      -- Tapers count as uses, never as the usual dose.
      (80,  0, jsonb_build_array('{"name":"Pred","strength":"10 mg","taper":[{"days":3,"morning":1,"afternoon":0,"evening":0}]}'::jsonb || bd)),
      (81,  0, jsonb_build_array('{"name":"Pred","strength":"10 mg","taper":[{"days":3,"morning":1,"afternoon":0,"evening":0}]}'::jsonb || bd)),
      (82,  0, jsonb_build_array('{"name":"Pred","strength":"10 mg"}'::jsonb || od)),
      (83,  0, jsonb_build_array('{"name":"OnlyTaper","strength":"1","taper":[{"days":3,"morning":1,"afternoon":0,"evening":0}]}'::jsonb || bd)),
      -- Drug ids: the newest line has none, an older one is junk, the oldest is valid.
      (90,  0, jsonb_build_array('{"name":"Linked","strength":"5 mg"}'::jsonb || od)),
      (91,  0, jsonb_build_array('{"name":"linked","strength":"5 mg","drug_id":"junk"}'::jsonb || od)),
      (92,  0, jsonb_build_array('{"name":"linked","strength":"5 mg"}'::jsonb || od || jsonb_build_object('drug_id', drug))),
      -- A written instruction can change what the dose means (once a week, not daily), so it is never
      -- dropped: two weekly lines, worded differently, outvote the newest plain line.
      (100, 0, jsonb_build_array('{"name":"Weekly","strength":"1"}'::jsonb || od)),
      (101, 0, jsonb_build_array('{"name":"Weekly","strength":"1","instruction":"Once a week only"}'::jsonb || od)),
      (102, 0, jsonb_build_array('{"name":"Weekly","strength":"1","instruction":"weekly, on Sunday"}'::jsonb || od)),
      -- A plain dose that is the most common still wins over one instructed line.
      (110, 0, jsonb_build_array('{"name":"Mostly plain","strength":"1","instruction":"Alternate days"}'::jsonb || bd)),
      (111, 0, jsonb_build_array('{"name":"Mostly plain","strength":"1"}'::jsonb || od)),
      (112, 0, jsonb_build_array('{"name":"Mostly plain","strength":"1"}'::jsonb || od)),
      -- Recency: day 30 still counts double, day 31 does not.
      (30,  0, jsonb_build_array('{"name":"Day30","strength":"1"}'::jsonb || od)),
      (30,  1, jsonb_build_array('{"name":"Day30","strength":"1"}'::jsonb || od)),
      (31,  0, jsonb_build_array('{"name":"Day31","strength":"1"}'::jsonb || od)),
      (31,  1, jsonb_build_array('{"name":"Day31","strength":"1"}'::jsonb || od)),
      -- Odd rows never break the read.
      (3,   0, '{}'::jsonb),
      (3,   1, '["text", null, 5, {"name":"  ","strength":"1"}, {"strength":"1"}]'::jsonb)
    ) AS x(ago, mins, meds);
  -- Dr B: Dolo once with another dose, plus a medicine of their own.
  INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_name, date, medicines) VALUES
    (d, pb, 'Test Patient', today - 100, jsonb_build_array(dolo || v2, '{"name":"OnlyB","strength":"1"}'::jsonb || od));
  -- The other clinic.
  INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_name, date, medicines) VALUES
    (e, pe, 'Test Patient', today, jsonb_build_array('{"name":"OnlyE","strength":"1"}'::jsonb || od));

  -- ---- 1. Usual dose, as the owner ----
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT * INTO r FROM public.get_rx_medicine_stats(pa, ARRAY['dolo 650 mg']);
  IF r.med_key IS DISTINCT FROM 'dolo 650 mg' OR r.uses <> 5 OR r.last_used <> today - 1 OR r.usual IS DISTINCT FROM bd THEN
    RAISE EXCEPTION '1: most common dose: %', r;   -- also: a legacy line yields only the legacy keys
  END IF;
  SELECT * INTO r FROM public.get_rx_medicine_stats(pa, ARRAY['tie 1']);
  IF r.uses IS DISTINCT FROM 2 OR r.usual IS DISTINCT FROM v2 THEN RAISE EXCEPTION '1: tie goes to the newest, with every key: %', r; END IF;
  SELECT * INTO r FROM public.get_rx_medicine_stats(pa, ARRAY['nulls 1']);
  IF r.uses IS DISTINCT FROM 3 OR r.usual IS DISTINCT FROM '{"morning":1}'::jsonb THEN RAISE EXCEPTION '1: absent keys: %', r; END IF;
  SELECT * INTO r FROM public.get_rx_medicine_stats(pa, ARRAY['pred 10 mg']);
  IF r.uses IS DISTINCT FROM 3 OR r.usual IS DISTINCT FROM od THEN RAISE EXCEPTION '1: a taper became the usual dose: %', r; END IF;
  SELECT * INTO r FROM public.get_rx_medicine_stats(pa, ARRAY['onlytaper 1']);
  IF r.uses IS DISTINCT FROM 1 OR r.usual IS NOT NULL THEN RAISE EXCEPTION '1: only tapers: %', r; END IF;
  SELECT * INTO r FROM public.get_rx_medicine_stats(pa, ARRAY['weekly 1']);
  IF r.uses IS DISTINCT FROM 3 OR r.usual IS NOT NULL THEN RAISE EXCEPTION '1: a weekly medicine was offered as a daily dose: %', r; END IF;
  SELECT * INTO r FROM public.get_rx_medicine_stats(pa, ARRAY['mostly plain 1']);
  IF r.uses IS DISTINCT FROM 3 OR r.usual IS DISTINCT FROM od THEN RAISE EXCEPTION '1: mostly plain: %', r; END IF;
  SELECT count(*) INTO n FROM public.get_rx_medicine_stats(pa, ARRAY['dolo 650 mg', 'dolo 650 mg', 'dolo 500 mg', 'unknown', NULL]);
  IF n <> 2 THEN RAISE EXCEPTION '1: expected one row per known key, got %', n; END IF;
  -- NULL doctor = the whole clinic, and never another clinic.
  SELECT * INTO r FROM public.get_rx_medicine_stats(NULL, ARRAY['dolo 650 mg']);
  IF r.uses IS DISTINCT FROM 6 THEN RAISE EXCEPTION '1: any doctor: %', r; END IF;
  SELECT count(*) INTO n FROM public.get_rx_medicine_stats(NULL, ARRAY['onlye 1']);
  IF n <> 0 THEN RAISE EXCEPTION '1: another clinic''s history'; END IF;
  SELECT (SELECT count(*) FROM public.get_rx_medicine_stats(pe, ARRAY['onlye 1'])) + (SELECT count(*) FROM public.get_recent_medicines(pe)) INTO n;
  IF n <> 0 THEN RAISE EXCEPTION '1: another clinic''s doctor gave % rows', n; END IF;

  -- ---- 2. Limits on the keys ----
  SELECT array_agg('k' || g) INTO keys FROM generate_series(1, 50) g;
  SELECT count(*) INTO n FROM public.get_rx_medicine_stats(pa, keys);
  IF n <> 0 THEN RAISE EXCEPTION '2: 50 unknown keys gave % rows', n; END IF;
  refused := false;
  BEGIN
    PERFORM * FROM public.get_rx_medicine_stats(pa, keys || 'k51'::text);
  EXCEPTION WHEN check_violation THEN refused := SQLERRM = 'PAYLOAD_INVALID';
  END;
  IF NOT refused THEN RAISE EXCEPTION '2: 51 keys were accepted'; END IF;
  SELECT (SELECT count(*) FROM public.get_rx_medicine_stats(pa, NULL)) + (SELECT count(*) FROM public.get_rx_medicine_stats(pa, '{}')) INTO n;
  IF n <> 0 THEN RAISE EXCEPTION '2: no keys gave % rows', n; END IF;

  -- ---- 3. Recent medicines ----
  -- Scores: Dolo 650 = 3 + 2x2 = 7; Day30 = 2x2 = 4, ahead of the five medicines used three times but
  -- longer ago (3 each, last used first); Day31 and Tie 2; then the single uses.
  SELECT jsonb_agg(m.med_key ORDER BY m.ord) INTO j
    FROM public.get_recent_medicines(pa) WITH ORDINALITY AS m(med_key, name, strength, drug_id, uses, last_used, score, ord);
  IF j IS DISTINCT FROM '["dolo 650 mg","day30 1","nulls 1","pred 10 mg","linked 5 mg","weekly 1","mostly plain 1","day31 1","tie 1","dolo 500 mg","onlytaper 1"]'::jsonb THEN
    RAISE EXCEPTION '3: order %', j;
  END IF;
  SELECT * INTO r FROM public.get_recent_medicines(pa, 1);
  IF r.name <> 'Dolo' OR r.strength <> '650 mg' OR r.drug_id IS NOT NULL OR r.uses <> 5
     OR r.last_used <> today - 1 OR r.score <> 7 THEN RAISE EXCEPTION '3: top row %', r; END IF;
  SELECT * INTO r FROM public.get_recent_medicines(pa) m WHERE m.med_key = 'linked 5 mg';
  IF r.name <> 'Linked' OR r.drug_id IS DISTINCT FROM drug THEN RAISE EXCEPTION '3: newest spelling and valid drug id: %', r; END IF;
  SELECT count(*) INTO n FROM public.get_recent_medicines(pa, 1);
  IF n <> 1 THEN RAISE EXCEPTION '3: limit 1 gave %', n; END IF;
  SELECT count(*) INTO n FROM public.get_recent_medicines(pa, -5);
  IF n <> 0 THEN RAISE EXCEPTION '3: a negative limit gave %', n; END IF;
  RESET ROLE;

  -- ---- 4. Clinical visibility: Dr B's login ----
  PERFORM set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT * INTO r FROM public.get_rx_medicine_stats(NULL, ARRAY['dolo 650 mg']);
  IF r.uses IS DISTINCT FROM 6 THEN RAISE EXCEPTION '4: shared mode: %', r; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.website_settings SET clinical_visibility = 'treating' WHERE doctor_id = d;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT * INTO r FROM public.get_rx_medicine_stats(NULL, ARRAY['dolo 650 mg']);
  IF r.uses IS DISTINCT FROM 1 OR r.usual IS DISTINCT FROM v2 THEN RAISE EXCEPTION '4: treating mode: %', r; END IF;
  SELECT (SELECT count(*) FROM public.get_rx_medicine_stats(pa, ARRAY['dolo 650 mg'])) + (SELECT count(*) FROM public.get_recent_medicines(pa)) INTO n;
  IF n <> 0 THEN RAISE EXCEPTION '4: Dr B reads Dr A''s habits in treating mode'; END IF;
  SELECT jsonb_agg(m.med_key ORDER BY m.med_key) INTO j FROM public.get_recent_medicines(NULL) m;
  IF j IS DISTINCT FROM '["dolo 650 mg","onlyb 1"]'::jsonb THEN RAISE EXCEPTION '4: treating recent %', j; END IF;
  RESET ROLE;
  -- Reception with prescriptions.view reads the doctor it prescribes for.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', ur, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT * INTO r FROM public.get_rx_medicine_stats(pa, ARRAY['dolo 650 mg']);
  IF r.uses IS DISTINCT FROM 5 THEN RAISE EXCEPTION '4: reception: %', r; END IF;
  RESET ROLE;

  -- ---- 5. Only the 400 newest prescriptions count, and at most 30 medicines come back ----
  PERFORM set_config('request.jwt.claims', '', true);
  INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_name, date, medicines)
  SELECT e, pe, 'Test Patient', today - 10, jsonb_build_array(jsonb_build_object('name', 'Bulk ' || (g % 40), 'strength', '1'))
    FROM generate_series(1, 399) g;
  INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_name, date, medicines) VALUES
    (e, pe, 'Test Patient', today - 20, '[{"name":"TooOld","strength":"1"}]');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT jsonb_agg(s.med_key) INTO j FROM public.get_rx_medicine_stats(pe, ARRAY['onlye 1', 'tooold 1']) s;
  IF j IS DISTINCT FROM '["onlye 1"]'::jsonb THEN RAISE EXCEPTION '5: 400 newest: %', j; END IF;
  SELECT count(*) INTO n FROM public.get_recent_medicines(NULL, 1000);
  IF n <> 30 THEN RAISE EXCEPTION '5: limit cap gave %', n; END IF;
  SELECT count(*) INTO n FROM public.get_recent_medicines(NULL);
  IF n <> 12 THEN RAISE EXCEPTION '5: default limit gave %', n; END IF;
  RESET ROLE;

  -- ---- 6. Nothing (and no error, even for a bad payload) without access ----
  FOREACH u IN ARRAY ARRAY[un, stranger, d] LOOP
    IF u = d THEN  -- the owner, once smart prescribing is off for the clinic
      UPDATE public.doctor_feature_overrides SET enabled = false WHERE doctor_id = d AND feature_key = 'erx_smart';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT (SELECT count(*) FROM public.get_rx_medicine_stats(pa, ARRAY['dolo 650 mg']))
         + (SELECT count(*) FROM public.get_rx_medicine_stats(NULL, ARRAY['dolo 650 mg']))
         + (SELECT count(*) FROM public.get_recent_medicines(pa))
         + (SELECT count(*) FROM public.get_recent_medicines(NULL))
         + (SELECT count(*) FROM public.erx_history_lines(NULL)) INTO n;
    IF n <> 0 THEN RAISE EXCEPTION '6: % got % rows', u, n; END IF;
    IF u <> un THEN
      SELECT count(*) INTO n FROM public.get_rx_medicine_stats(pa, keys || 'k51'::text);
      IF n <> 0 THEN RAISE EXCEPTION '6: % got % rows for 51 keys', u, n; END IF;
    END IF;
    RESET ROLE;
  END LOOP;

  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  FOR n IN 1..2 LOOP
    refused := false;
    BEGIN
      IF n = 1 THEN PERFORM * FROM public.get_rx_medicine_stats(NULL, ARRAY['x']);
      ELSE PERFORM * FROM public.get_recent_medicines(NULL);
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

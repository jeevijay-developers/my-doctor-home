-- Suggestions by diagnosis: matching, ranking (uses, recency, accepted and rejected suggestions), windows,
-- sets by tag, clinical visibility, who gets nothing. Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/13_suggestions.sql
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
  pay jsonb := '{"medicines":[{"name":"Dolo"}]}';
  r record; j jsonb; n int; t text; refused boolean;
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
    (d, 'multi_doctor', true, 'test: erx suggestions', d),
    (d, 'erx_smart', true, 'test: erx suggestions', d),
    (e, 'erx_smart', true, 'test: erx suggestions', e);
  INSERT INTO public.clinic_doctor_seats (doctor_id, extra_seats, reason) VALUES (d, 2, 'test');
  INSERT INTO public.website_settings (doctor_id) VALUES (d) ON CONFLICT DO NOTHING;
  pa := public.primary_practitioner_id(d);
  pe := public.primary_practitioner_id(e);
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr B', 'dr-b-sugg') RETURNING id INTO pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status, role, practitioner_id)
  VALUES (ub, d, 'Dr B', 'drb-' || ub, '+1589' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"prescriptions.view": true, "prescriptions.create": true}'::jsonb, d, 'active', 'doctor', pb);
  UPDATE public.practitioners SET user_id = ub WHERE id = pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (ur, d, 'Reception', 'rec-' || ur, '+1590' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true}'::jsonb, d, 'active'),
    (un, d, 'No Rx', 'norx-' || un, '+1591' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"appointments.view": true}'::jsonb, d, 'active');

  -- ---- History (trusted, no JWT). Everything is asked for as "viral fever". ----
  INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_name, date, diagnosis, medicines)
  SELECT d, pa, 'Test Patient', today - x.ago, x.diagnosis, x.meds
    FROM (VALUES
      -- Dolo: 3 uses, none recent; the last day of the window counts. Newest spelling, newest valid drug id.
      (40,  'Viral Fever', '[{"name":"Dolo","strength":"650 mg"}]'::jsonb),
      (41,  E'  VIRAL  fever\n', jsonb_build_array(jsonb_build_object('name', ' DOLO ', 'strength', '650  MG', 'drug_id', drug))),
      (365, 'Acute viral fever with cough', '[{"name":"dolo","strength":"650 mg","drug_id":"junk"}]'),
      -- 2 uses, one exactly 30 days ago: the bonus applies.
      (30,  'viral fever', '[{"name":"Day30","strength":"1"}]'),
      (50,  'viral fever', '[{"name":"Day30","strength":"1"}]'),
      -- 2 uses, the last one 31 days ago: no bonus.
      (31,  'viral fever', '[{"name":"Day31","strength":"1"}]'),
      (32,  'viral fever', '[{"name":"Day31","strength":"1"}]'),
      -- The stored diagnosis is contained in the typed one.
      (60,  'Fever', '[{"name":"Short","strength":"1"}]'),
      -- Outside the window.
      (366, 'viral fever', '[{"name":"TooOld","strength":"1"}]'),
      (-1,  'viral fever', '[{"name":"Future","strength":"1"}]'),
      -- Not a similar diagnosis. An empty or tiny text is "contained" in anything, but says nothing.
      (1,   'Acidity', '[{"name":"Other","strength":"1"}]'),
      (1,   NULL, '[{"name":"Other","strength":"1"}]'),
      (1,   '', '[{"name":"Other","strength":"1"}]'),
      (1,   '   ', '[{"name":"Other","strength":"1"}]'),
      (1,   'fe', '[{"name":"Other","strength":"1"}]'),
      (1,   '%', '[{"name":"Other","strength":"1"}]'),
      -- A two-letter diagnosis matches as a whole word.
      (100, 'DM', '[{"name":"Metformin","strength":"500 mg"}]'),
      -- Odd rows never break the read.
      (3,   'viral fever', '{}'),
      (3,   'viral fever', '["text", null, 5, {"name":"  ","strength":"1"}, {"strength":"1"}]')
    ) AS x(ago, diagnosis, meds);
  INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_name, date, diagnosis, medicines) VALUES
    (d, pb, 'Test Patient', today - 70, 'viral fever', '[{"name":"OnlyB","strength":"1"},{"name":"Dolo","strength":"650 mg"}]'),
    (e, pe, 'Test Patient', today, 'viral fever', '[{"name":"OnlyE","strength":"1"}]');

  -- ---- 1. Uses, recency bonus, order, windows, matching ----
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  -- Day30 (2 + 1) and Dolo (3) tie: the one used last comes first.
  SELECT jsonb_agg(jsonb_build_array(s.med_key, s.uses, s.score) ORDER BY s.ord) INTO j
    FROM public.get_rx_suggestions(pa, '  Viral   FEVER ') WITH ORDINALITY AS s(med_key, name, strength, drug_id, uses, last_used, score, ord);
  IF j IS DISTINCT FROM '[["day30 1",2,3],["dolo 650 mg",3,3],["day31 1",2,2],["short 1",1,1]]'::jsonb THEN
    RAISE EXCEPTION '1: ranking %', j;
  END IF;
  SELECT * INTO r FROM public.get_rx_suggestions(pa, 'viral fever') s WHERE s.med_key = 'dolo 650 mg';
  IF r.name <> 'Dolo' OR r.strength <> '650 mg' OR r.drug_id IS DISTINCT FROM drug OR r.last_used <> today - 40 THEN
    RAISE EXCEPTION '1: newest spelling and valid drug id: %', r;
  END IF;
  -- NULL doctor = every doctor of this clinic, never another clinic.
  SELECT jsonb_object_agg(s.med_key, s.uses) INTO j FROM public.get_rx_suggestions(NULL, 'viral fever') s;
  IF j IS DISTINCT FROM '{"day30 1":2,"dolo 650 mg":4,"day31 1":2,"short 1":1,"onlyb 1":1}'::jsonb THEN
    RAISE EXCEPTION '1: any doctor %', j;
  END IF;
  SELECT count(*) INTO n FROM public.get_rx_suggestions(pe, 'viral fever');
  IF n <> 0 THEN RAISE EXCEPTION '1: another clinic''s doctor gave % rows', n; END IF;
  -- At least 3 characters after trimming; % and _ are not wildcards.
  FOREACH t IN ARRAY ARRAY[NULL, '', '   ', 'fe', '  fe  ', 'v%r', '%%%', '___', 'admission', 'migraine'] LOOP
    SELECT count(*) INTO n FROM public.get_rx_suggestions(pa, t);
    IF n <> 0 THEN RAISE EXCEPTION '1: "%" gave % rows', t, n; END IF;
  END LOOP;
  SELECT count(*) INTO n FROM public.get_rx_suggestions(pa, 'vir');
  IF n <> 3 THEN RAISE EXCEPTION '1: 3 characters gave % rows', n; END IF;
  SELECT jsonb_agg(s.med_key) INTO j FROM public.get_rx_suggestions(pa, 'Type 2 DM, new') s;
  IF j IS DISTINCT FROM '["metformin 500 mg"]'::jsonb THEN RAISE EXCEPTION '1: whole word %', j; END IF;
  -- Limits.
  SELECT count(*) INTO n FROM public.get_rx_suggestions(pa, 'viral fever', 2);
  IF n <> 2 THEN RAISE EXCEPTION '1: limit 2 gave %', n; END IF;
  SELECT count(*) INTO n FROM public.get_rx_suggestions(pa, 'viral fever', -5);
  IF n <> 0 THEN RAISE EXCEPTION '1: a negative limit gave %', n; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);

  -- ---- 2. Accepted suggestions raise a medicine, rejected ones lower it ----
  INSERT INTO public.erx_events (doctor_id, practitioner_id, kind, ref, created_at)
  SELECT x.clinic, x.doc, x.kind, jsonb_build_object('med_key', x.k), now() - make_interval(days => x.ago)
    FROM (VALUES
      (d, pa,         'suggestion_accepted', 'day31 1',     1,   7),   -- capped at 5: +2.5
      (d, NULL::uuid, 'suggestion_rejected', 'day30 1',     179, 1),   -- no doctor: counts for all: -0.3
      (d, pa,         'suggestion_rejected', 'short 1',     1,   9),   -- capped at 5, floored at 0
      (d, pb,         'suggestion_rejected', 'dolo 650 mg', 1,   2),   -- another doctor's
      (d, pa,         'suggestion_rejected', 'onlyb 1',     1,   1),   -- Dr A's view of Dr B's medicine
      (d, pa,         'suggestion_accepted', 'dolo 650 mg', 181, 5),   -- too old
      (d, pa,         'suggestion_shown',    'dolo 650 mg', 1,   5),   -- not a decision
      (d, pa,         'suggestion_accepted', 'dolo 500 mg', 1,   5),   -- another medicine
      (e, NULL,       'suggestion_accepted', 'dolo 650 mg', 1,   5)    -- another clinic
    ) AS x(clinic, doc, kind, k, ago, times)
   CROSS JOIN LATERAL generate_series(1, x.times);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT jsonb_agg(jsonb_build_array(s.med_key, s.score) ORDER BY s.ord) INTO j
    FROM public.get_rx_suggestions(pa, 'viral fever') WITH ORDINALITY AS s(med_key, name, strength, drug_id, uses, last_used, score, ord);
  IF j IS DISTINCT FROM '[["day31 1",4.5],["dolo 650 mg",3],["day30 1",2.7],["short 1",0]]'::jsonb THEN
    RAISE EXCEPTION '2: learned ranking %', j;
  END IF;
  SELECT jsonb_object_agg(s.med_key, s.score) INTO j FROM public.get_rx_suggestions(NULL, 'viral fever') s;
  IF j IS DISTINCT FROM '{"day31 1":4.5,"dolo 650 mg":3.4,"day30 1":2.7,"onlyb 1":0.7,"short 1":0}'::jsonb THEN
    RAISE EXCEPTION '2: any doctor %', j;
  END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);

  -- ---- 3. Sets by tag ----
  INSERT INTO public.rx_sets (doctor_id, practitioner_id, name, diagnosis_tags, payload, use_count) VALUES
    (d, NULL, 'Little used', ARRAY['cough', 'fever'], pay, 1),
    (d, NULL, 'Much used', ARRAY['fever'], pay, 5),
    (d, pa,   'Exact', ARRAY['fever', 'viral fever'], pay, 0),
    (d, pb,   'Of Dr B', ARRAY['fever'], pay, 99),
    (d, NULL, 'Longer tag', ARRAY['acute viral fever with rash'], pay, 50),
    (d, NULL, 'Diabetes', ARRAY['dm'], pay, 80),
    (d, NULL, 'No tags', '{}', pay, 80),
    (e, NULL, 'Other clinic', ARRAY['viral fever'], pay, 80);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT jsonb_agg(jsonb_build_array(s.name, s.matched_tag, s.use_count) ORDER BY s.ord) INTO j
    FROM public.get_rx_set_suggestions(pa, ' Viral  Fever ') WITH ORDINALITY AS s(set_id, name, matched_tag, use_count, ord);
  IF j IS DISTINCT FROM '[["Exact","viral fever",0],["Much used","fever",5],["Little used","fever",1],["Longer tag","acute viral fever with rash",50]]'::jsonb THEN
    RAISE EXCEPTION '3: sets %', j;
  END IF;
  SELECT jsonb_agg(s.name ORDER BY s.ord) INTO j
    FROM public.get_rx_set_suggestions(NULL, 'viral fever') WITH ORDINALITY AS s(set_id, name, matched_tag, use_count, ord);
  IF j IS DISTINCT FROM '["Exact","Of Dr B","Much used","Little used","Longer tag"]'::jsonb THEN
    RAISE EXCEPTION '3: sets of any doctor %', j;
  END IF;
  SELECT count(*) INTO n FROM public.get_rx_set_suggestions(pa, 'Type 2 DM') s
    JOIN public.rx_sets x ON x.id = s.set_id AND x.name = 'Diabetes';
  IF n <> 1 THEN RAISE EXCEPTION '3: a two-letter tag as a word gave %', n; END IF;
  FOREACH t IN ARRAY ARRAY[NULL, '', 'dm', 'fe', '%%%', 'admission'] LOOP
    SELECT count(*) INTO n FROM public.get_rx_set_suggestions(pa, t);
    IF n <> 0 THEN RAISE EXCEPTION '3: "%" gave % sets', t, n; END IF;
  END LOOP;
  RESET ROLE;

  -- ---- 4. Clinical visibility: Dr B's login, then reception ----
  PERFORM set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT jsonb_object_agg(s.med_key, s.score) INTO j FROM public.get_rx_suggestions(NULL, 'viral fever') s;
  IF j IS DISTINCT FROM '{"day31 1":4.5,"dolo 650 mg":3.4,"day30 1":2.7,"onlyb 1":0.7,"short 1":0}'::jsonb THEN
    RAISE EXCEPTION '4: shared mode %', j;
  END IF;
  -- Another doctor's sets are private to that doctor and the owner.
  SELECT jsonb_agg(s.name ORDER BY s.ord) INTO j
    FROM public.get_rx_set_suggestions(NULL, 'viral fever') WITH ORDINALITY AS s(set_id, name, matched_tag, use_count, ord);
  IF j IS DISTINCT FROM '["Of Dr B","Much used","Little used","Longer tag"]'::jsonb THEN RAISE EXCEPTION '4: Dr B''s sets %', j; END IF;
  SELECT count(*) INTO n FROM public.get_rx_set_suggestions(pa, 'viral fever') s WHERE s.name = 'Exact';
  IF n <> 0 THEN RAISE EXCEPTION '4: Dr B sees Dr A''s set'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.website_settings SET clinical_visibility = 'treating' WHERE doctor_id = d;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  -- Only its own prescriptions, and Dr A's rejection of OnlyB no longer counts. Dolo: 1 - 2 x 0.3.
  SELECT jsonb_object_agg(s.med_key, jsonb_build_array(s.uses, s.score)) INTO j FROM public.get_rx_suggestions(NULL, 'viral fever') s;
  IF j IS DISTINCT FROM '{"onlyb 1":[1,1],"dolo 650 mg":[1,0.4]}'::jsonb THEN RAISE EXCEPTION '4: treating mode %', j; END IF;
  SELECT count(*) INTO n FROM public.get_rx_suggestions(pa, 'viral fever');
  IF n <> 0 THEN RAISE EXCEPTION '4: Dr B reads Dr A''s habits in treating mode'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', ur, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT (SELECT count(*) FROM public.get_rx_suggestions(pa, 'viral fever')) * 10
       + (SELECT count(*) FROM public.get_rx_set_suggestions(pa, 'viral fever')) INTO n;
  IF n <> 44 THEN RAISE EXCEPTION '4: reception got %', n; END IF;
  RESET ROLE;

  -- ---- 5. The 600 newest matching prescriptions; at most 20 medicines and 5 sets ----
  PERFORM set_config('request.jwt.claims', '', true);
  INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_name, date, diagnosis, medicines)
  SELECT e, pe, 'Test Patient', today - 10, 'viral fever', jsonb_build_array(jsonb_build_object('name', 'Bulk ' || (g % 30), 'strength', '1'))
    FROM generate_series(1, 598) g;
  INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_name, date, diagnosis, medicines) VALUES
    (e, pe, 'Test Patient', today - 19, 'viral fever', '[{"name":"Number 600","strength":"many"},{"name":"Number 600","strength":"many"}]'),
    (e, pe, 'Test Patient', today - 20, 'viral fever', (SELECT jsonb_agg('{"name":"Number 601","strength":"1"}'::jsonb) FROM generate_series(1, 50))),
    -- Another diagnosis does not use up a place.
    (e, pe, 'Test Patient', today - 1, 'Acidity', '[{"name":"Other","strength":"1"}]');
  INSERT INTO public.erx_events (doctor_id, kind, ref)
  SELECT e, 'suggestion_accepted', '{"med_key":"number 600 many"}' FROM generate_series(1, 5);
  -- Fewer medicines so that number 600 is inside the 20 returned.
  UPDATE public.prescriptions SET medicines = '[{"name":"Bulk 0","strength":"1"}]'
   WHERE doctor_id = e AND medicines -> 0 ->> 'name' IN ('Bulk 1','Bulk 2','Bulk 3','Bulk 4','Bulk 5','Bulk 6','Bulk 7','Bulk 8','Bulk 9','Bulk 10','Bulk 11','Bulk 12');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) FILTER (WHERE s.med_key = 'number 600 many') * 10 + count(*) FILTER (WHERE s.med_key = 'number 601 1') INTO n
    FROM public.get_rx_suggestions(pe, 'viral fever', 20) s;
  IF n <> 10 THEN RAISE EXCEPTION '5: the 600 newest: %', n; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_name, date, diagnosis, medicines)
  SELECT e, pe, 'Test Patient', today, 'viral fever', jsonb_build_array(jsonb_build_object('name', 'More ' || g, 'strength', '1'))
    FROM generate_series(1, 25) g;
  INSERT INTO public.rx_sets (doctor_id, name, diagnosis_tags, payload)
  SELECT e, 'Set ' || g, ARRAY['fever'], pay FROM generate_series(1, 7) g;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.get_rx_suggestions(NULL, 'viral fever', 1000);
  IF n <> 20 THEN RAISE EXCEPTION '5: limit cap gave %', n; END IF;
  SELECT (SELECT count(*) FROM public.get_rx_suggestions(NULL, 'viral fever')) * 100
       + (SELECT count(*) FROM public.get_rx_suggestions(NULL, 'viral fever', NULL)) INTO n;
  IF n <> 1010 THEN RAISE EXCEPTION '5: default limit gave %', n; END IF;
  SELECT count(*) INTO n FROM public.get_rx_set_suggestions(NULL, 'viral fever');
  IF n <> 5 THEN RAISE EXCEPTION '5: % sets', n; END IF;
  RESET ROLE;

  -- ---- 6. Nothing without access ----
  FOREACH u IN ARRAY ARRAY[un, stranger, d, ur] LOOP
    IF u = d THEN  -- the owner and reception, once smart prescribing is off for the clinic
      UPDATE public.doctor_feature_overrides SET enabled = false WHERE doctor_id = d AND feature_key = 'erx_smart';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT (SELECT count(*) FROM public.get_rx_suggestions(pa, 'viral fever'))
         + (SELECT count(*) FROM public.get_rx_suggestions(NULL, 'viral fever'))
         + (SELECT count(*) FROM public.get_rx_set_suggestions(pa, 'viral fever'))
         + (SELECT count(*) FROM public.get_rx_set_suggestions(NULL, 'viral fever')) INTO n;
    IF n <> 0 THEN RAISE EXCEPTION '6: % got % rows', u, n; END IF;
    RESET ROLE;
  END LOOP;

  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  FOR n IN 1..2 LOOP
    refused := false;
    BEGIN
      IF n = 1 THEN PERFORM * FROM public.get_rx_suggestions(NULL, 'viral fever');
      ELSE PERFORM * FROM public.get_rx_set_suggestions(NULL, 'viral fever');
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

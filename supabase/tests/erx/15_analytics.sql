-- Prescribing analytics: every section of the report, who may call it, what a doctor login sees, the
-- unusual-month thresholds, the range cap. Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/15_analytics.sql
BEGIN;
DO $$
DECLARE
  d   uuid := gen_random_uuid();   -- clinic owner (Dr A, the primary)
  e   uuid := gen_random_uuid();   -- owner of another clinic
  ub  uuid := gen_random_uuid();   -- Dr B's login, with prescriptions.insights
  ui  uuid := gen_random_uuid();   -- staff with prescriptions.view + insights
  uv  uuid := gen_random_uuid();   -- staff with prescriptions.view only
  uo  uuid := gen_random_uuid();   -- staff with insights but not prescriptions.view
  stranger uuid := gen_random_uuid();
  u uuid; pa uuid; pb uuid; pe uuid; p1 uuid; p2 uuid; p3 uuid;
  ab uuid; h1 uuid; nx uuid; pl uuid;   -- antibacterial, schedule H1, schedule X by the clinic's item, plain
  ab_line jsonb; pl_line jsonb; j jsonb; want jsonb; own jsonb;
  f date := '2026-05-10'; t date := '2026-06-20';
  c record; m date; n int; refused boolean; mode text; q text;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Owner"}'::jsonb
    FROM unnest(ARRAY[d, e]) AS x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[ub, ui, uv, uo]) AS x;
  UPDATE public.profiles SET plan_tier = 'premium', plan_status = 'active', plan_end = now() + interval '30 days'
   WHERE id IN (d, e);
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, reason, granted_by) VALUES
    (d, 'multi_doctor', true, 'test: erx analytics', d),
    (d, 'erx_smart', true, 'test: erx analytics', d),
    (e, 'erx_smart', true, 'test: erx analytics', e);
  INSERT INTO public.clinic_doctor_seats (doctor_id, extra_seats, reason) VALUES (d, 2, 'test');
  INSERT INTO public.website_settings (doctor_id) VALUES (d) ON CONFLICT DO NOTHING;
  pa := public.primary_practitioner_id(d);
  pe := public.primary_practitioner_id(e);
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr B', 'dr-b-analytics') RETURNING id INTO pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status, role, practitioner_id)
  VALUES (ub, d, 'Dr B', 'drb-' || ub, '+1589' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"prescriptions.view": true, "prescriptions.insights": true}'::jsonb, d, 'active', 'doctor', pb);
  UPDATE public.practitioners SET user_id = ub WHERE id = pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (ui, d, 'Insights', 'ins-' || ui, '+1590' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true, "prescriptions.insights": true}'::jsonb, d, 'active'),
    (uv, d, 'Viewer', 'vie-' || uv, '+1591' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true}'::jsonb, d, 'active'),
    (uo, d, 'No Rx', 'nor-' || uo, '+1592' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.insights": true}'::jsonb, d, 'active');
  INSERT INTO public.patients (doctor_id, name, phone) VALUES (d, 'Ana One', '9000000821') RETURNING id INTO p1;
  INSERT INTO public.patients (doctor_id, name, phone) VALUES (d, 'Ana Two', '9000000822') RETURNING id INTO p2;
  INSERT INTO public.patients (doctor_id, name, phone) VALUES (d, 'Ana Three', '9000000823') RETURNING id INTO p3;

  INSERT INTO public.drug_master (generic_name, strength, form, schedule_class, therapeutic_class)
    VALUES ('Zzqanabact', '500 mg', 'tablet', 'h', 'antibacterial') RETURNING id INTO ab;
  INSERT INTO public.drug_master (generic_name, strength, form, schedule_class) VALUES ('Zzqanahone', '1 mg', 'tablet', 'h1') RETURNING id INTO h1;
  INSERT INTO public.drug_master (generic_name, strength, form) VALUES ('Zzqanaitem', '2 mg', 'tablet') RETURNING id INTO nx;
  INSERT INTO public.drug_master (generic_name, strength, form) VALUES ('Zzqanaplain', '3 mg', 'tablet') RETURNING id INTO pl;
  -- Clinic d's own item makes nx controlled; clinic e's item makes pl controlled for e only.
  INSERT INTO public.pharmacy_items (doctor_id, name, strength, form, schedule_class, master_drug_id) VALUES
    (d, 'Zzqanaitem', '2 mg', 'tablet', 'x', nx), (e, 'Zzqanaplain', '3 mg', 'tablet', 'ndps', pl);
  ab_line := jsonb_build_object('name', 'Abx', 'strength', '500 mg', 'drug_id', ab, 'generic', 'Zzqanabact');
  pl_line := jsonb_build_object('name', 'Plain', 'strength', '3 mg', 'drug_id', pl);

  INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_id, patient_name, date, diagnosis, medicines) VALUES
    -- First and last day of the range; the diagnosis and Dolo are spelled two ways; Dolo is a legacy line.
    (d, pa, p1, 'Ana One', f, E' Viral  Fever\n', jsonb_build_array('{"name":"Dolo","strength":"650 mg","morning":1}'::jsonb, ab_line)),
    (d, pa, p1, 'Ana One', t, 'viral fever', jsonb_build_array('{"name":" dolo ","strength":"650  MG"}'::jsonb,
        jsonb_build_object('name', 'Item X', 'strength', '2 mg', 'drug_id', nx), '{"name":"  "}'::jsonb, 'text', NULL)),
    -- The same antibacterial under a newer name, id in capitals, no generic; a blank generic is not a generic.
    (d, pa, p2, 'Ana Two', '2026-06-01', '  ', jsonb_build_array(
        jsonb_build_object('name', 'Abx New', 'strength', '500 mg', 'drug_id', upper(ab::text)),
        jsonb_build_object('name', 'H One', 'drug_id', h1), pl_line || '{"generic":" "}')),
    -- No patient record: the same written name is one patient. Odd medicines never break the report.
    (d, pa, NULL, 'Walk In', '2026-06-02', NULL, '{}'),
    (d, pa, NULL, ' walk in ', '2026-06-03', 'Cough', '[{"name":"Junk","strength":"1","drug_id":"junk"}]'),
    -- Dr B.
    (d, pb, p2, 'Ana Two', '2026-06-05', 'COUGH', '[{"name":"OnlyB","strength":"1","generic":"Bgen"}]'),
    -- One day outside on each side.
    (d, pa, p3, 'Ana Three', f - 1, 'outside', '[{"name":"Outside","strength":"1"}]'),
    (d, pa, p3, 'Ana Three', t + 1, 'outside', '[{"name":"Outside","strength":"1"}]'),
    -- Another clinic.
    (e, pe, NULL, 'Other', '2026-06-05', 'other clinic', '[{"name":"OnlyE","strength":"1"}]');

  want := jsonb_build_object(
    'ok', true, 'range', '{"from":"2026-05-10","to":"2026-06-20"}'::jsonb,
    'totals', '{"prescriptions":6,"lines":9,"patients":3}'::jsonb,
    'top_diagnoses', '[{"diagnosis":"cough","count":2},{"diagnosis":"viral fever","count":2}]'::jsonb,
    'top_medicines', '[{"name":"dolo","strength":"650  MG","generic":null,"uses":2},
                       {"name":"Abx New","strength":"500 mg","generic":"Zzqanabact","uses":2},
                       {"name":"Item X","strength":"2 mg","generic":null,"uses":1},
                       {"name":"OnlyB","strength":"1","generic":"Bgen","uses":1},
                       {"name":"Junk","strength":"1","generic":null,"uses":1},
                       {"name":"H One","strength":null,"generic":null,"uses":1},
                       {"name":"Plain","strength":"3 mg","generic":null,"uses":1}]'::jsonb,
    'generic_share', 0.2222,
    'by_month', '[{"month":"2026-05","prescriptions":1,"lines":2},{"month":"2026-06","prescriptions":5,"lines":7}]'::jsonb,
    'antibacterial', '{"lines":2,"share":0.4}'::jsonb,
    'controlled', '{"lines":2}'::jsonb,
    'unusual', '[]'::jsonb);
  own := '{"ok":true,"range":{"from":"2026-05-10","to":"2026-06-20"},
           "totals":{"prescriptions":1,"lines":1,"patients":1},
           "top_diagnoses":[{"diagnosis":"cough","count":1}],
           "top_medicines":[{"name":"OnlyB","strength":"1","generic":"Bgen","uses":1}],
           "generic_share":1,
           "by_month":[{"month":"2026-05","prescriptions":0,"lines":0},{"month":"2026-06","prescriptions":1,"lines":1}],
           "antibacterial":{"lines":0,"share":null},"controlled":{"lines":0},"unusual":[]}';

  -- ---- 1. The whole report: the owner, and staff with prescriptions.insights (no pharmacy access) ----
  FOREACH u IN ARRAY ARRAY[d, ui] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    j := public.get_prescribing_analytics(f, t);
    IF j IS DISTINCT FROM want THEN RAISE EXCEPTION '1: report for % is %', CASE WHEN u = d THEN 'the owner' ELSE 'staff' END, j; END IF;
    j := public.get_prescribing_analytics(f, t, pb);
    IF j IS DISTINCT FROM own THEN RAISE EXCEPTION '1: one doctor: %', j; END IF;
    -- Another clinic's doctor gives nothing.
    j := public.get_prescribing_analytics(f, t, pe);
    IF j -> 'totals' IS DISTINCT FROM '{"prescriptions":0,"lines":0,"patients":0}'::jsonb THEN RAISE EXCEPTION '1: foreign doctor: %', j; END IF;
    RESET ROLE;
  END LOOP;

  -- ---- 2. A doctor login gets its own rows only, in both visibility modes and whatever it asks for ----
  FOREACH mode IN ARRAY ARRAY['shared', 'treating'] LOOP
    PERFORM set_config('request.jwt.claims', '', true);
    UPDATE public.website_settings SET clinical_visibility = mode WHERE doctor_id = d;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    FOREACH u IN ARRAY ARRAY[NULL, pa, pb]::uuid[] LOOP
      j := public.get_prescribing_analytics(f, t, u);
      IF j IS DISTINCT FROM own THEN RAISE EXCEPTION '2: Dr B in % mode asking for %: %', mode, u, j; END IF;
    END LOOP;
    RESET ROLE;
  END LOOP;

  -- ---- 3. Who is refused ----
  FOREACH u IN ARRAY ARRAY[uv, stranger] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    j := public.get_prescribing_analytics(f, t);
    IF j IS DISTINCT FROM '{"ok":false,"error":"FORBIDDEN"}'::jsonb THEN RAISE EXCEPTION '3: % got %', u, j; END IF;
    SELECT count(*) INTO n FROM public.erx_drug_flags(ARRAY[ab, h1]);
    IF n <> 0 THEN RAISE EXCEPTION '3: % read drug flags', u; END IF;
    RESET ROLE;
  END LOOP;
  -- insights without prescriptions.view: allowed to ask, but no prescription is visible.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uo, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.get_prescribing_analytics(f, t);
  IF j -> 'totals' IS DISTINCT FROM '{"prescriptions":0,"lines":0,"patients":0}'::jsonb THEN RAISE EXCEPTION '3: no prescriptions.view: %', j; END IF;
  RESET ROLE;
  -- A deactivated login.
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.staff_members SET status = 'inactive' WHERE id = ui;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', ui, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.get_prescribing_analytics(f, t);
  IF j ->> 'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '3: inactive staff got %', j; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  FOREACH q IN ARRAY ARRAY['SELECT public.get_prescribing_analytics(current_date, current_date)',
                           'SELECT * FROM public.erx_insights_scope()',
                           'SELECT * FROM public.erx_drug_flags(NULL)'] LOOP
    refused := false;
    BEGIN
      EXECUTE q;
    EXCEPTION WHEN insufficient_privilege THEN refused := true;
    END;
    IF NOT refused THEN RAISE EXCEPTION '3: anon can run %', q; END IF;
  END LOOP;
  RESET ROLE;

  -- ---- 4. The range: 366 days at most, in order, both ends given; an empty one gives zeros ----
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.get_prescribing_analytics('2025-01-01', '2026-01-02');
  IF j ->> 'ok' <> 'true' OR jsonb_array_length(j -> 'by_month') <> 13 THEN RAISE EXCEPTION '4: 366 days: %', j; END IF;
  FOR c IN SELECT * FROM (VALUES ('2025-01-01'::date, '2026-01-03'::date), ('2026-01-02', '2026-01-01'),
                                 (NULL, '2026-01-01'), ('2026-01-01', NULL), ('-infinity', 'infinity')) AS x(a, b) LOOP
    j := public.get_prescribing_analytics(c.a, c.b);
    IF j IS DISTINCT FROM '{"ok":false,"error":"PAYLOAD_INVALID"}'::jsonb THEN RAISE EXCEPTION '4: % to % gave %', c.a, c.b, j; END IF;
  END LOOP;
  j := public.get_prescribing_analytics('1999-01-31', '1999-02-01');
  IF j IS DISTINCT FROM '{"ok":true,"range":{"from":"1999-01-31","to":"1999-02-01"},
        "totals":{"prescriptions":0,"lines":0,"patients":0},"top_diagnoses":[],"top_medicines":[],"generic_share":null,
        "by_month":[{"month":"1999-01","prescriptions":0,"lines":0},{"month":"1999-02","prescriptions":0,"lines":0}],
        "antibacterial":{"lines":0,"share":null},"controlled":{"lines":0},"unusual":[]}'::jsonb THEN
    RAISE EXCEPTION '4: empty range: %', j;
  END IF;
  RESET ROLE;

  -- ---- 5. Unusual months, and at most 10 rows per list (clinic e, where pl is controlled) ----
  -- Each case has its own year; the month is December and its baseline June to November. The current lines are
  -- dated after _to (the whole month counts), and 100 lines on 31 May and 1 January must not matter.
  FOR c IN SELECT * FROM (VALUES
      (2001, 0, 4, NULL::numeric), (2003, 0, 5, 0),            -- 4 vs 5
      (2005, 60, 19, NULL), (2007, 60, 20, 10),                -- 1.9x vs 2x
      (2009, 31, 10, NULL), (2011, 31, 11, 5.17), (2013, 30, 10, 5)) AS x(yr, before, cur, avg) LOOP
    FOREACH q IN ARRAY ARRAY['antibacterial_lines', 'controlled_lines'] LOOP
      PERFORM set_config('request.jwt.claims', '', true);
      m := make_date(c.yr, 12, 1);
      DELETE FROM public.prescriptions WHERE doctor_id = e;
      INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_name, date, medicines)
      SELECT e, pe, 'Other', x.day, (SELECT jsonb_agg(CASE WHEN q = 'antibacterial_lines' THEN ab_line ELSE pl_line END)
                                       FROM generate_series(1, x.k))
        FROM (VALUES (make_date(c.yr, 5, 31), 100), (make_date(c.yr, 6, 1), c.before / 2),
                     (make_date(c.yr, 11, 30), c.before - c.before / 2),
                     (make_date(c.yr, 12, 31), c.cur), (make_date(c.yr + 1, 1, 1), 100)) AS x(day, k)
       WHERE x.k > 0;
      PERFORM set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
      SET LOCAL ROLE authenticated;
      -- _from does not matter: neither a one-day nor a one-year range changes the answer.
      FOREACH n IN ARRAY ARRAY[0, 365] LOOP
        j := public.get_prescribing_analytics(m + 9 - n, m + 9) -> 'unusual';
        IF j IS DISTINCT FROM (CASE WHEN c.avg IS NULL THEN '[]'::jsonb
             ELSE jsonb_build_array(jsonb_build_object('metric', q, 'current', c.cur, 'baseline_avg', c.avg)) END) THEN
          RAISE EXCEPTION '5: % with % before and % now gave %', q, c.before, c.cur, j;
        END IF;
      END LOOP;
      RESET ROLE;
    END LOOP;
  END LOOP;
  PERFORM set_config('request.jwt.claims', '', true);
  INSERT INTO public.prescriptions (doctor_id, practitioner_id, patient_name, date, diagnosis, medicines)
  SELECT e, pe, 'Other', '2020-02-10', 'diag ' || g, jsonb_build_array(jsonb_build_object('name', 'Med ' || g))
    FROM generate_series(1, 12) g;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.get_prescribing_analytics('2020-02-01', '2020-02-29');
  IF jsonb_array_length(j -> 'top_diagnoses') <> 10 OR jsonb_array_length(j -> 'top_medicines') <> 10
     OR j #>> '{totals,lines}' <> '12' THEN RAISE EXCEPTION '5: list length: %', j; END IF;
  RESET ROLE;

  -- ---- 6. Smart prescribing off ----
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.doctor_feature_overrides SET enabled = false WHERE doctor_id = d AND feature_key = 'erx_smart';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.get_prescribing_analytics(f, t);
  IF j IS DISTINCT FROM '{"ok":false,"error":"FEATURE_OFF"}'::jsonb THEN RAISE EXCEPTION '6: feature off gave %', j; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
END $$;
SELECT 'pass' AS result;
ROLLBACK;

-- Favourites and prescription sets: payload shapes, RLS for the owner / a doctor login / reception /
-- strangers, limits and the use counters. Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/07_sets.sql
BEGIN;
DO $$
DECLARE
  d   uuid := gen_random_uuid();   -- clinic owner (Dr A, the primary)
  e   uuid := gen_random_uuid();   -- owner of another clinic
  ub  uuid := gen_random_uuid();   -- Dr B's login (role 'doctor')
  ur  uuid := gen_random_uuid();   -- reception with every prescriptions permission
  un  uuid := gen_random_uuid();   -- staff without prescriptions permissions
  stranger uuid := gen_random_uuid();
  u uuid; pa uuid; pb uuid; pe uuid;
  tbl text; fn text; col text; body text; lim text; cap int;
  id_clinic uuid; id_a uuid; id_b uuid; id_new uuid; id_e uuid;
  fav_clinic uuid; set_clinic uuid;
  bad jsonb; tags text[];
  r jsonb; n int; refused boolean; stamp timestamptz;
  line jsonb := '{"name":"Dolo","strength":"650 mg","morning":1,"durationDays":3}';
  good jsonb := '{"medicines":[{"name":"Dolo"}],"advice":"Rest","diet_advice":"Fluids","lifestyle_advice":"","follow_up_days":7}';
BEGIN
  -- ---- setup (same shape as prescription-templates/01) ----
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
    (d, 'multi_doctor', true, 'test: erx sets', d),
    (d, 'erx_smart', true, 'test: erx sets', d),
    (e, 'erx_smart', true, 'test: erx sets', e);
  INSERT INTO public.clinic_doctor_seats (doctor_id, extra_seats, reason) VALUES (d, 2, 'test');
  pa := public.primary_practitioner_id(d);
  pe := public.primary_practitioner_id(e);
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr B', 'dr-b-sets') RETURNING id INTO pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status, role, practitioner_id)
  VALUES (ub, d, 'Dr B', 'drb-' || ub, '+1583' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"prescriptions.view": true, "prescriptions.create": true, "prescriptions.edit": true}'::jsonb, d, 'active', 'doctor', pb);
  UPDATE public.practitioners SET user_id = ub WHERE id = pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (ur, d, 'Reception', 'rec-' || ur, '+1584' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true, "prescriptions.create": true, "prescriptions.edit": true}'::jsonb, d, 'active'),
    (un, d, 'No Rx', 'norx-' || un, '+1585' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"appointments.view": true}'::jsonb, d, 'active');

  -- ---- 1. Shapes (as the owner, through the table API) ----
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  FOREACH bad IN ARRAY ARRAY[
      '[]', '"x"', 'null', '{}', '{"name":""}', '{"name":" \n "}', '{"name":5}', '{"name":null}']::jsonb[]
      || jsonb_build_object('name', 'x', 'pad', repeat('a', 4096)) LOOP
    refused := false;
    BEGIN
      INSERT INTO public.rx_favorites (doctor_id, label, line) VALUES (d, 'Bad', bad);
    EXCEPTION WHEN check_violation THEN refused := true;
    END;
    IF NOT refused THEN RAISE EXCEPTION '1: bad line accepted: %', left(bad::text, 80); END IF;
  END LOOP;
  FOREACH body IN ARRAY ARRAY['', '   ', repeat('x', 81)] LOOP
    refused := false;
    BEGIN
      INSERT INTO public.rx_favorites (doctor_id, label, line) VALUES (d, body, line);
    EXCEPTION WHEN check_violation THEN refused := true;
    END;
    IF NOT refused THEN RAISE EXCEPTION '1: bad label accepted: "%"', body; END IF;
    refused := false;
    BEGIN
      INSERT INTO public.rx_sets (doctor_id, name, payload) VALUES (d, body, good);
    EXCEPTION WHEN check_violation THEN refused := true;
    END;
    IF NOT refused THEN RAISE EXCEPTION '1: bad set name accepted: "%"', body; END IF;
  END LOOP;
  FOREACH bad IN ARRAY ARRAY[
      '[]', '"x"', 'null', '{}', '{"advice":"Rest"}', '{"medicines":{}}', '{"medicines":null}',
      '{"medicines":["Dolo"]}', '{"medicines":[{"name":"Dolo"},null]}',
      '{"medicines":[],"advice":5}', '{"medicines":[],"diet_advice":null}', '{"medicines":[],"lifestyle_advice":["x"]}',
      '{"medicines":[],"follow_up_days":0}', '{"medicines":[],"follow_up_days":366}', '{"medicines":[],"follow_up_days":1.5}',
      '{"medicines":[],"follow_up_days":"7"}', '{"medicines":[],"follow_up_days":null}']::jsonb[]
      || jsonb_build_object('medicines', '[]'::jsonb, 'advice', repeat('a', 1001))
      || jsonb_build_object('medicines', '[]'::jsonb, 'diet_advice', repeat('a', 1001))
      || jsonb_build_object('medicines', '[]'::jsonb, 'lifestyle_advice', repeat('a', 1001))
      || jsonb_build_object('medicines', '[]'::jsonb, 'pad', repeat('a', 32768))
      || jsonb_build_object('medicines', (SELECT jsonb_agg('{"name":"x"}'::jsonb) FROM generate_series(1, 21))) LOOP
    refused := false;
    BEGIN
      INSERT INTO public.rx_sets (doctor_id, name, payload) VALUES (d, 'Bad', bad);
    EXCEPTION WHEN check_violation THEN refused := true;
    END;
    IF NOT refused THEN RAISE EXCEPTION '1: bad payload accepted: %', left(bad::text, 80); END IF;
  END LOOP;
  FOREACH bad IN ARRAY ARRAY['["Fever"]', '["x"]', '[" fever"]', '[null]',
      '["aa","ab","ac","ad","ae","af","ag","ah","ai","aj","ak"]']::jsonb[]
      || jsonb_build_array(repeat('x', 61)) LOOP
    tags := ARRAY(SELECT jsonb_array_elements_text(bad));
    refused := false;
    BEGIN
      INSERT INTO public.rx_sets (doctor_id, name, diagnosis_tags, payload) VALUES (d, 'Bad', tags, good);
    EXCEPTION WHEN check_violation THEN refused := true;
    END;
    IF NOT refused THEN RAISE EXCEPTION '1: bad tags accepted: %', tags; END IF;
  END LOOP;
  -- The edges are allowed: 20 medicines, 1000 characters, 365 days, 10 tags, 80-character name.
  INSERT INTO public.rx_sets (doctor_id, name, diagnosis_tags, payload)
  VALUES (d, repeat('x', 80), ARRAY(SELECT 'tag ' || g FROM generate_series(1, 10) g),
          jsonb_build_object('medicines', (SELECT jsonb_agg('{"name":"x"}'::jsonb) FROM generate_series(1, 20)),
                             'advice', repeat('a', 1000), 'follow_up_days', 365))
  RETURNING id INTO id_new;
  DELETE FROM public.rx_sets WHERE id = id_new;
  RESET ROLE;

  -- ---- 2 to 6 run the same checks on both tables ----
  FOREACH tbl IN ARRAY ARRAY['rx_favorites', 'rx_sets'] LOOP
    IF tbl = 'rx_favorites' THEN
      col := 'label'; fn := 'bump_rx_favorite_use'; lim := 'FAVORITE_LIMIT'; cap := 200;
      body := format('INSERT INTO public.rx_favorites (doctor_id, practitioner_id, label, line) VALUES ($1, $2, $3, %L) RETURNING id', line);
    ELSE
      col := 'name'; fn := 'bump_rx_set_use'; lim := 'SET_LIMIT'; cap := 100;
      body := format('INSERT INTO public.rx_sets (doctor_id, practitioner_id, name, payload) VALUES ($1, $2, $3, %L) RETURNING id', good);
    END IF;

    -- 2. The owner writes every scope of the own clinic, never another clinic's.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE body INTO id_clinic USING d, NULL::uuid, 'Clinic';
    EXECUTE body INTO id_a USING d, pa, 'Dr A';
    EXECUTE body INTO id_b USING d, pb, 'Dr B';
    EXECUTE format('UPDATE public.%I SET %I = %L WHERE id = $1', tbl, col, 'Dr B edited') USING id_b;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN RAISE EXCEPTION '2 %: owner cannot edit a doctor''s row', tbl; END IF;
    refused := false;
    BEGIN
      EXECUTE body INTO id_new USING e, NULL::uuid, 'Forged';
    EXCEPTION WHEN insufficient_privilege THEN refused := true;
    END;
    IF NOT refused THEN RAISE EXCEPTION '2 %: owner wrote into another clinic', tbl; END IF;
    refused := false;
    BEGIN
      EXECUTE body INTO id_new USING d, pe, 'Foreign doctor';
    EXCEPTION WHEN foreign_key_violation THEN refused := true;
    END;
    IF NOT refused THEN RAISE EXCEPTION '2 %: a doctor of another clinic was accepted', tbl; END IF;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE body INTO id_e USING e, NULL::uuid, 'Other clinic';
    EXECUTE format('SELECT count(*) FROM public.%I', tbl) INTO n;
    IF n <> 1 THEN RAISE EXCEPTION '2 %: the other owner sees % rows', tbl, n; END IF;
    RESET ROLE;

    -- 3. Dr B's login: reads the clinic's and its own rows, writes only its own.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE format('SELECT count(*) FROM public.%I WHERE id IN ($1, $2)', tbl) INTO n USING id_clinic, id_b;
    IF n <> 2 THEN RAISE EXCEPTION '3 %: doctor login misses the clinic''s or its own row', tbl; END IF;
    EXECUTE format('SELECT count(*) FROM public.%I', tbl) INTO n;
    IF n <> 2 THEN RAISE EXCEPTION '3 %: doctor login sees % rows, expected 2', tbl, n; END IF;
    EXECUTE body INTO id_new USING d, pb, 'B own';
    EXECUTE format('UPDATE public.%I SET %I = %L WHERE id = $1', tbl, col, 'B own edited') USING id_new;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN RAISE EXCEPTION '3 %: doctor login cannot edit its own row', tbl; END IF;
    FOREACH u IN ARRAY ARRAY[NULL, pa]::uuid[] LOOP
      refused := false;
      BEGIN
        EXECUTE body INTO id_new USING d, u, 'B forges';
      EXCEPTION WHEN insufficient_privilege THEN refused := true;
      END;
      IF NOT refused THEN RAISE EXCEPTION '3 %: doctor login inserted for %', tbl, u; END IF;
      refused := false;
      BEGIN
        EXECUTE format('UPDATE public.%I SET practitioner_id = $1 WHERE id = $2', tbl) USING u, id_new;
      EXCEPTION WHEN insufficient_privilege THEN refused := true;
      END;
      IF NOT refused THEN RAISE EXCEPTION '3 %: doctor login moved its row to %', tbl, u; END IF;
    END LOOP;
    EXECUTE format('UPDATE public.%I SET %I = %L WHERE id IN ($1, $2)', tbl, col, 'hijack') USING id_clinic, id_a;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION '3 %: doctor login edited % foreign rows', tbl, n; END IF;
    EXECUTE format('DELETE FROM public.%I WHERE id IN ($1, $2)', tbl) USING id_clinic, id_a;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION '3 %: doctor login deleted % foreign rows', tbl, n; END IF;
    EXECUTE format('DELETE FROM public.%I WHERE id = $1', tbl) USING id_new;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN RAISE EXCEPTION '3 %: doctor login cannot delete its own row', tbl; END IF;
    -- It counts uses of what it can read, not of Dr A's row.
    EXECUTE format('SELECT public.%I($1)', fn) INTO r USING id_a;
    IF r IS DISTINCT FROM '{"ok":false,"error":"NOT_FOUND"}'::jsonb THEN RAISE EXCEPTION '3 %: Dr B bumped Dr A''s row: %', tbl, r; END IF;
    EXECUTE format('SELECT public.%I($1)', fn) INTO r USING id_b;
    IF r IS DISTINCT FROM '{"ok":true}'::jsonb THEN RAISE EXCEPTION '3 %: Dr B cannot bump its own row: %', tbl, r; END IF;
    RESET ROLE;

    -- 4. Reception reads everything in the clinic and counts uses, but never writes (even with prescriptions.edit).
    PERFORM set_config('request.jwt.claims', json_build_object('sub', ur, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE format('SELECT count(*) FROM public.%I', tbl) INTO n;
    IF n <> 3 THEN RAISE EXCEPTION '4 %: reception sees % rows, expected 3', tbl, n; END IF;
    FOREACH u IN ARRAY ARRAY[NULL, pa, pb]::uuid[] LOOP
      refused := false;
      BEGIN
        EXECUTE body INTO id_new USING d, u, 'Reception';
      EXCEPTION WHEN insufficient_privilege THEN refused := true;
      END;
      IF NOT refused THEN RAISE EXCEPTION '4 %: reception inserted for %', tbl, u; END IF;
    END LOOP;
    EXECUTE format('UPDATE public.%I SET %I = %L', tbl, col, 'reception');
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION '4 %: reception edited % rows', tbl, n; END IF;
    EXECUTE format('DELETE FROM public.%I', tbl);
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION '4 %: reception deleted % rows', tbl, n; END IF;
    EXECUTE format('SELECT public.%I($1)', fn) INTO r USING id_b;
    IF r IS DISTINCT FROM '{"ok":true}'::jsonb THEN RAISE EXCEPTION '4 %: reception cannot bump: %', tbl, r; END IF;
    RESET ROLE;
    EXECUTE format('SELECT use_count, last_used_at FROM public.%I WHERE id = $1', tbl) INTO n, stamp USING id_b;
    IF n <> 2 OR stamp IS NULL THEN RAISE EXCEPTION '4 %: use_count % / last_used_at %, expected 2 uses', tbl, n, stamp; END IF;

    -- 5. No prescriptions permission, another clinic, a stranger: nothing to read, write or bump.
    FOREACH u IN ARRAY ARRAY[un, e, stranger] LOOP
      PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
      SET LOCAL ROLE authenticated;
      EXECUTE format('SELECT count(*) FROM public.%I WHERE doctor_id = $1', tbl) INTO n USING d;
      IF n <> 0 THEN RAISE EXCEPTION '5 %: % sees % rows', tbl, u, n; END IF;
      refused := false;
      BEGIN
        EXECUTE body INTO id_new USING d, NULL::uuid, 'Outsider';
      EXCEPTION WHEN insufficient_privilege THEN refused := true;
      END;
      IF NOT refused THEN RAISE EXCEPTION '5 %: % inserted a row', tbl, u; END IF;
      EXECUTE format('UPDATE public.%I SET %I = %L WHERE doctor_id = $1', tbl, col, 'x') USING d;
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n <> 0 THEN RAISE EXCEPTION '5 %: % edited % rows', tbl, u, n; END IF;
      EXECUTE format('SELECT public.%I($1)', fn) INTO r USING id_clinic;
      IF r IS DISTINCT FROM '{"ok":false,"error":"NOT_FOUND"}'::jsonb THEN RAISE EXCEPTION '5 %: % bumped: %', tbl, u, r; END IF;
      RESET ROLE;
    END LOOP;
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
    SET LOCAL ROLE anon;
    refused := false;
    BEGIN
      EXECUTE format('SELECT count(*) FROM public.%I', tbl) INTO n;
    EXCEPTION WHEN insufficient_privilege THEN refused := true;
    END;
    IF NOT refused THEN RAISE EXCEPTION '5 %: anon can query the table', tbl; END IF;
    refused := false;
    BEGIN
      EXECUTE format('SELECT public.%I($1)', fn) INTO r USING id_clinic;
    EXCEPTION WHEN insufficient_privilege THEN refused := true;
    END;
    IF NOT refused THEN RAISE EXCEPTION '5 %: anon can call %', tbl, fn; END IF;
    RESET ROLE;
    EXECUTE format('SELECT use_count FROM public.%I WHERE id = $1', tbl) INTO n USING id_clinic;
    IF n <> 0 THEN RAISE EXCEPTION '5 %: a refused caller changed use_count to %', tbl, n; END IF;

    -- 6. Limits. Favourites count per scope, sets per clinic.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
    IF tbl = 'rx_favorites' THEN
      SELECT count(*) INTO n FROM public.rx_favorites WHERE doctor_id = d AND practitioner_id IS NULL;
    ELSE
      SELECT count(*) INTO n FROM public.rx_sets WHERE doctor_id = d;
    END IF;
    SET LOCAL ROLE authenticated;
    WHILE n < cap LOOP
      EXECUTE body INTO id_new USING d, NULL::uuid, 'Filler ' || n;
      n := n + 1;
    END LOOP;
    refused := false;
    BEGIN
      EXECUTE body INTO id_new USING d, NULL::uuid, 'One too many';
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM <> lim THEN RAISE EXCEPTION '6 %: wrong limit error: %', tbl, SQLERRM; END IF;
      refused := true;
    END;
    IF NOT refused THEN RAISE EXCEPTION '6 %: row % was accepted', tbl, cap + 1; END IF;
    -- A full scope can still be edited.
    EXECUTE format('UPDATE public.%I SET %I = %L, practitioner_id = NULL WHERE id = $1', tbl, col, 'Clinic edited') USING id_clinic;
    IF tbl = 'rx_favorites' THEN
      -- Another scope still has room, but moving a row into the full one is refused.
      EXECUTE body INTO id_new USING d, pa, 'Room for Dr A';
      refused := false;
      BEGIN
        UPDATE public.rx_favorites SET practitioner_id = NULL WHERE id = id_new;
      EXCEPTION WHEN check_violation THEN refused := SQLERRM = lim;
      END;
      IF NOT refused THEN RAISE EXCEPTION '6: moving a favourite went past the limit'; END IF;
      fav_clinic := id_clinic;
    ELSE
      refused := false;
      BEGIN
        EXECUTE body INTO id_new USING d, pb, 'Another scope';
      EXCEPTION WHEN check_violation THEN refused := SQLERRM = lim;
      END;
      IF NOT refused THEN RAISE EXCEPTION '6: the set limit is not clinic-wide'; END IF;
      set_clinic := id_clinic;
    END IF;
    RESET ROLE;
    -- A stranger gets the plain RLS refusal, never the limit error (it would reveal the count).
    PERFORM set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    refused := false;
    BEGIN
      EXECUTE body INTO id_new USING d, NULL::uuid, 'Probe';
    EXCEPTION
      WHEN insufficient_privilege THEN refused := true;
      WHEN check_violation THEN RAISE EXCEPTION '6 %: a stranger learned the row count', tbl;
    END;
    IF NOT refused THEN RAISE EXCEPTION '6 %: a stranger inserted into a full clinic', tbl; END IF;
    RESET ROLE;
  END LOOP;

  -- ---- 7. Using a set is not an edit; with smart prescribing off nothing is counted ----
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  UPDATE public.rx_sets SET updated_at = now() - interval '1 day' WHERE id = set_clinic;
  SET LOCAL ROLE authenticated;
  r := public.bump_rx_set_use(set_clinic);
  RESET ROLE;
  IF r IS DISTINCT FROM '{"ok":true}'::jsonb THEN RAISE EXCEPTION '7: the owner cannot bump: %', r; END IF;
  IF (SELECT updated_at FROM public.rx_sets WHERE id = set_clinic) >= now() THEN RAISE EXCEPTION '7: a use moved updated_at'; END IF;
  SET LOCAL ROLE authenticated;
  UPDATE public.rx_sets SET name = 'Edited again' WHERE id = set_clinic;
  RESET ROLE;
  IF (SELECT updated_at FROM public.rx_sets WHERE id = set_clinic) < now() THEN RAISE EXCEPTION '7: an edit did not move updated_at'; END IF;

  UPDATE public.doctor_feature_overrides SET enabled = false WHERE doctor_id = d AND feature_key = 'erx_smart';
  SET LOCAL ROLE authenticated;
  r := jsonb_build_array(public.bump_rx_favorite_use(fav_clinic), public.bump_rx_set_use(set_clinic));
  RESET ROLE;
  IF r IS DISTINCT FROM '[{"ok":false,"error":"FEATURE_OFF"},{"ok":false,"error":"FEATURE_OFF"}]'::jsonb THEN
    RAISE EXCEPTION '7: counted while smart prescribing is off: %', r;
  END IF;
  IF (SELECT use_count FROM public.rx_favorites WHERE id = fav_clinic) <> 0
     OR (SELECT use_count FROM public.rx_sets WHERE id = set_clinic) <> 1 THEN
    RAISE EXCEPTION '7: a refused bump changed a counter';
  END IF;
  PERFORM set_config('request.jwt.claims', '', true);
END $$;
SELECT 'pass' AS result;
ROLLBACK;

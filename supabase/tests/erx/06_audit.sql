-- Issued prescriptions: the lock, amend_prescription + versions, the event log, who may call what.
-- Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/06_audit.sql
BEGIN;

-- Runs a statement as a signed-in user; returns 'ok:<rows>' or the error text.
CREATE FUNCTION pg_temp.run_as(_uid uuid, _sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE n int; res text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE _sql;
    GET DIAGNOSTICS n = ROW_COUNT;
    res := 'ok:' || n;
  EXCEPTION WHEN insufficient_privilege THEN res := 'denied';
            WHEN OTHERS THEN res := SQLERRM;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN res;
END $f$;

-- Same, for a statement returning one jsonb / text / count value.
CREATE FUNCTION pg_temp.val_as(_uid uuid, _sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE res text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE _sql INTO res;
  EXCEPTION WHEN insufficient_privilege THEN res := 'denied';
            WHEN OTHERS THEN res := SQLERRM;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN res;
END $f$;

DO $$
DECLARE
  d   uuid := gen_random_uuid();   -- multi-doctor clinic owner (Dr A)
  s   uuid := gen_random_uuid();   -- single-doctor clinic owner
  o   uuid := gen_random_uuid();   -- clinic without smart prescribing
  ub  uuid := gen_random_uuid();   -- Dr B's login at d
  ur  uuid := gen_random_uuid();   -- reception at d, prescriptions.view + edit
  us  uuid := gen_random_uuid();   -- reception at s, prescriptions.view + edit
  un  uuid := gen_random_uuid();   -- staff at s without prescription permissions
  stranger uuid := gen_random_uuid();
  pa uuid; pb uuid; pat uuid;
  rx uuid; rx_b uuid; rx_a uuid; rx_off uuid; rx_pat uuid; rx_c uuid;
  r public.prescriptions%ROWTYPE;
  v public.prescription_versions%ROWTYPE;
  u uuid; q text; t text; n int; ts timestamptz;
  old_meds jsonb := '[{"name":"Old med"}]';
  new_meds jsonb := '[{"name":"New med"}]';
BEGIN
  -- ---- setup ----
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Owner"}'::jsonb
    FROM unnest(ARRAY[d, s, o]) AS x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[ub, ur, us, un, stranger]) AS x;
  UPDATE public.profiles SET plan_tier = 'premium', plan_status = 'active', plan_end = now() + interval '30 days'
   WHERE id IN (d, s, o);
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, reason, granted_by) VALUES
    (d, 'multi_doctor', true, 'test', d), (d, 'erx_smart', true, 'test', d),
    (s, 'multi_doctor', false, 'test', s), (s, 'erx_smart', true, 'test', s),
    (o, 'erx_smart', false, 'test', o);
  INSERT INTO public.clinic_doctor_seats (doctor_id, extra_seats, reason) VALUES (d, 2, 'test');
  pa := public.primary_practitioner_id(d);
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr B', 'dr-b-audit') RETURNING id INTO pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status, role, practitioner_id)
  VALUES (ub, d, 'Dr B', 'drb-' || ub, '+1593' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"prescriptions.view": true, "prescriptions.create": true, "prescriptions.edit": true}', d, 'active', 'doctor', pb);
  UPDATE public.practitioners SET user_id = ub WHERE id = pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (ur, d, 'Rec D', 'recd-' || ur, '+1594' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true, "prescriptions.edit": true}', d, 'active'),
    (us, s, 'Rec S', 'recs-' || us, '+1595' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true, "prescriptions.edit": true}', s, 'active'),
    (un, s, 'No Rx', 'norx-' || un, '+1596' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"appointments.view": true}', s, 'active');
  IF NOT public.clinic_erx_enabled(d) OR NOT public.clinic_erx_enabled(s) OR public.clinic_erx_enabled(o)
     OR NOT public.clinic_multi_doctor_enabled(d) OR public.clinic_multi_doctor_enabled(s) THEN
    RAISE EXCEPTION 'setup: feature switches';
  END IF;

  INSERT INTO public.patients (doctor_id, name, phone) VALUES (s, 'Audit Patient', '9000000811') RETURNING id INTO pat;
  INSERT INTO public.prescriptions (doctor_id, patient_name, medicines, diagnosis)
  VALUES (s, 'Audit One', old_meds, 'Fever') RETURNING * INTO r;
  rx := r.id;
  IF r.issued_at IS NOT NULL OR r.issued_by IS NOT NULL OR r.version <> 1 OR r.safety <> '{}'::jsonb THEN
    RAISE EXCEPTION '0: defaults wrong: %', to_jsonb(r);
  END IF;
  INSERT INTO public.prescriptions (doctor_id, patient_id, patient_name) VALUES (s, pat, 'Audit Patient') RETURNING id INTO rx_pat;
  INSERT INTO public.prescriptions (doctor_id, patient_name, medicines) VALUES (o, 'Audit Off', old_meds) RETURNING id INTO rx_off;
  INSERT INTO public.prescriptions (doctor_id, patient_name, practitioner_id, medicines) VALUES (d, 'By A', pa, old_meds) RETURNING id INTO rx_a;
  INSERT INTO public.prescriptions (doctor_id, patient_name, practitioner_id, medicines) VALUES (d, 'By B', pb, old_meds) RETURNING id INTO rx_b;

  -- ---- 1. Not issued: edits work as before. safety must be a small object ----
  t := pg_temp.run_as(s, format('UPDATE public.prescriptions SET diagnosis = ''Viral fever'' WHERE id = %L', rx));
  IF t <> 'ok:1' THEN RAISE EXCEPTION '1: a draft is locked: %', t; END IF;
  FOREACH q IN ARRAY ARRAY['[]', '"x"', jsonb_build_object('a', repeat('x', 16384))::text] LOOP
    t := pg_temp.run_as(s, format('UPDATE public.prescriptions SET safety = %L WHERE id = %L', q, rx));
    IF t NOT LIKE '%prescriptions_safety_shape%' THEN RAISE EXCEPTION '1: bad safety accepted: %', t; END IF;
  END LOOP;

  -- ---- 2. Refused callers, on every RPC, before anything is issued ----
  FOREACH u IN ARRAY ARRAY[stranger, un, o, ub] LOOP
    t := pg_temp.val_as(u, format('SELECT public.issue_prescription(%L)', rx));
    IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '2: % issued: %', u, t; END IF;
    t := pg_temp.val_as(u, format('SELECT public.amend_prescription(%L, ''{"diagnosis":"x"}'', ''good reason'')', rx));
    IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '2: % amended: %', u, t; END IF;
  END LOOP;
  t := pg_temp.val_as(s, format('SELECT public.issue_prescription(%L)', gen_random_uuid()));
  IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '2: unknown id: %', t; END IF;
  FOREACH u IN ARRAY ARRAY[stranger, un] LOOP
    t := pg_temp.run_as(u, 'SELECT public.log_erx_event(''safety_alert'', ''{}'')');
    IF t <> 'FORBIDDEN' THEN RAISE EXCEPTION '2: % logged: %', u, t; END IF;
  END LOOP;
  FOREACH q IN ARRAY ARRAY['issue_prescription(uuid)', 'amend_prescription(uuid,jsonb,text)', 'log_erx_event(text,jsonb)',
                           'erx_can_change_rx(uuid,uuid)', 'guard_issued_rx()'] LOOP
    IF has_function_privilege('anon', 'public.' || q, 'EXECUTE') THEN RAISE EXCEPTION '2: anon can call %', q; END IF;
  END LOOP;
  IF has_function_privilege('authenticated', 'public.erx_can_change_rx(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '2: the internal helper is public';
  END IF;

  -- ---- 3. Issue: once, by the owner; the second call changes nothing ----
  t := pg_temp.val_as(s, format('SELECT public.issue_prescription(%L)', rx));
  SELECT * INTO r FROM public.prescriptions WHERE id = rx;
  IF r.issued_at IS NULL OR r.verify_code IS NULL OR r.issued_by IS DISTINCT FROM s OR r.version <> 1
     OR t::jsonb IS DISTINCT FROM jsonb_build_object('issued', true, 'issued_at', r.issued_at, 'verify_code', r.verify_code) THEN
    RAISE EXCEPTION '3: issue: % / %', t, to_jsonb(r);
  END IF;
  ts := now() - interval '1 day';
  UPDATE public.prescriptions SET issued_at = ts WHERE id = rx;
  t := pg_temp.val_as(us, format('SELECT public.issue_prescription(%L)', rx));
  IF (t::jsonb->>'issued_at')::timestamptz IS DISTINCT FROM ts
     OR (SELECT issued_by FROM public.prescriptions WHERE id = rx) IS DISTINCT FROM s
     OR (SELECT count(*) FROM public.erx_events WHERE doctor_id = s AND kind = 'rx_issued'
          AND user_id = s AND ref->>'prescription_id' = rx::text) <> 1
     OR (SELECT count(*) FROM public.erx_events WHERE doctor_id = s) <> 1 THEN
    RAISE EXCEPTION '3: issue is not idempotent: %', t;
  END IF;

  -- ---- 4. The lock: every clinical column and the delete; other columns stay open ----
  FOREACH u IN ARRAY ARRAY[s, us] LOOP
    FOREACH q IN ARRAY ARRAY[
      'medicines = ''[]''', 'medications = ''x''', 'diagnosis = ''x''', 'diagnosis = NULL', 'advice = ''x''', 'diet_advice = ''x''',
      'lifestyle_advice = ''x''', 'follow_up_date = ''2030-01-01''', 'follow_up_instructions = ''x''',
      'date = ''2020-01-01''', 'patient_age = 9', 'patient_weight = 9', 'extra = ''{"a":1}''', 'patient_name = ''x''',
      'patient_id = ' || quote_literal(pat), 'issued_at = NULL', 'issued_at = NULL, medicines = ''[]'''] LOOP
      t := pg_temp.run_as(u, format('UPDATE public.prescriptions SET %s WHERE id = %L', q, rx));
      IF t <> 'RX_ISSUED_LOCKED' THEN RAISE EXCEPTION '4: % by %: %', q, u, t; END IF;
    END LOOP;
  END LOOP;
  t := pg_temp.run_as(s, format('DELETE FROM public.prescriptions WHERE id = %L', rx));
  IF t <> 'RX_ISSUED_LOCKED' THEN RAISE EXCEPTION '4: delete: %', t; END IF;
  FOREACH q IN ARRAY ARRAY['safety = ''{"seen":true}''', 'consult_mode = ''video''', 'template_id = NULL', 'diagnosis = diagnosis',
                           'visit_id = NULL', 'appointment_id = NULL'] LOOP
    t := pg_temp.run_as(s, format('UPDATE public.prescriptions SET %s WHERE id = %L', q, rx));
    IF t <> 'ok:1' THEN RAISE EXCEPTION '4: % refused: %', q, t; END IF;
  END LOOP;
  IF (SELECT medicines FROM public.prescriptions WHERE id = rx) IS DISTINCT FROM old_meds THEN RAISE EXCEPTION '4: medicines changed'; END IF;

  -- ---- 5. Amend: bad input first, nothing is stored ----
  FOREACH q IN ARRAY ARRAY['', '    ', 'four', '  four  ', repeat('x', 301)] LOOP
    t := pg_temp.val_as(s, format('SELECT public.amend_prescription(%L, ''{"diagnosis":"x"}'', %L)', rx, q));
    IF t IS DISTINCT FROM 'REASON_REQUIRED' THEN RAISE EXCEPTION '5: reason "%": %', left(q, 20), t; END IF;
  END LOOP;
  t := pg_temp.val_as(s, format('SELECT public.amend_prescription(%L, ''{"diagnosis":"x"}'', NULL)', rx));
  IF t IS DISTINCT FROM 'REASON_REQUIRED' THEN RAISE EXCEPTION '5: NULL reason: %', t; END IF;
  FOREACH q IN ARRAY ARRAY['{}', '[]', 'null', '"x"', '{"doctor_id":"x"}', '{"patient_name":"x"}', '{"version":9}',
      '{"issued_at":null}', '{"diagnosis":"x","practitioner_id":null}', '{"medicines":null}', '{"medicines":{}}',
      '{"medicines":["x"]}', '{"medicines":[[{"name":"x"}]]}', '{"extra":null}', '{"safety":[]}', '{"diagnosis":5}', '{"follow_up_date":"2030-02-31"}',
      '{"follow_up_date":"today"}', '{"patient_age":"x"}', '{"patient_age":99999999999}', '{"consult_mode":"fax"}'] LOOP
    t := pg_temp.val_as(s, format('SELECT public.amend_prescription(%L, %L, ''good reason'')', rx, q));
    IF t IS DISTINCT FROM 'PAYLOAD_INVALID' THEN RAISE EXCEPTION '5: patch %: %', q, t; END IF;
  END LOOP;
  t := pg_temp.val_as(s, format('SELECT public.amend_prescription(%L, NULL, ''good reason'')', rx));
  IF t IS DISTINCT FROM 'PAYLOAD_INVALID' THEN RAISE EXCEPTION '5: NULL patch: %', t; END IF;
  IF EXISTS (SELECT 1 FROM public.prescription_versions WHERE prescription_id = rx)
     OR (SELECT version FROM public.prescriptions WHERE id = rx) <> 1 THEN
    RAISE EXCEPTION '5: a refused amend stored something';
  END IF;

  -- ---- 6. A good amend keeps the old state as version 1; the lock is back afterwards ----
  t := pg_temp.val_as(s, format('SELECT public.amend_prescription(%L, %L, ''  Wrong medicine  '')', rx,
         jsonb_build_object('medicines', new_meds, 'follow_up_date', '2030-01-05', 'patient_age', 40)));
  IF t::jsonb IS DISTINCT FROM '{"ok": true, "version": 2}'::jsonb THEN RAISE EXCEPTION '6: amend: %', t; END IF;
  SELECT * INTO r FROM public.prescriptions WHERE id = rx;
  IF r.medicines IS DISTINCT FROM new_meds OR r.version <> 2 OR r.follow_up_date IS DISTINCT FROM date '2030-01-05'
     OR r.patient_age IS DISTINCT FROM 40 OR r.diagnosis IS DISTINCT FROM 'Viral fever' OR r.issued_at IS DISTINCT FROM ts
     OR r.safety IS DISTINCT FROM '{"seen":true}'::jsonb THEN
    RAISE EXCEPTION '6: amended row: %', to_jsonb(r);
  END IF;
  SELECT * INTO v FROM public.prescription_versions WHERE prescription_id = rx;
  IF v.version IS DISTINCT FROM 1 OR v.snapshot->'medicines' IS DISTINCT FROM old_meds OR v.snapshot->>'version' <> '1'
     OR v.reason <> 'Wrong medicine' OR v.changed_by IS DISTINCT FROM s OR v.doctor_id IS DISTINCT FROM s THEN
    RAISE EXCEPTION '6: version row: %', to_jsonb(v);
  END IF;
  IF COALESCE(current_setting('app.rx_amend', true), '') <> '' THEN RAISE EXCEPTION '6: the amend flag is still set'; END IF;
  t := pg_temp.run_as(s, format('UPDATE public.prescriptions SET medicines = ''[]'' WHERE id = %L', rx));
  IF t <> 'RX_ISSUED_LOCKED' THEN RAISE EXCEPTION '6: unlocked after an amend: %', t; END IF;
  -- Single-doctor clinic: reception with prescriptions.edit may amend too. null clears a text field.
  t := pg_temp.val_as(us, format('SELECT public.amend_prescription(%L, ''{"diagnosis":null}'', ''Cleared it'')', rx));
  IF t::jsonb IS DISTINCT FROM '{"ok": true, "version": 3}'::jsonb
     OR (SELECT diagnosis FROM public.prescriptions WHERE id = rx) IS NOT NULL
     OR (SELECT snapshot->'medicines' FROM public.prescription_versions WHERE prescription_id = rx AND version = 2) IS DISTINCT FROM new_meds
     OR (SELECT count(*) FROM public.erx_events WHERE doctor_id = s AND kind = 'rx_amended') <> 2 THEN
    RAISE EXCEPTION '6: second amend: %', t;
  END IF;

  -- ---- 7. Multi-doctor clinic: the author and the owner amend; reception and other doctors only issue ----
  t := pg_temp.val_as(ub, format('SELECT public.issue_prescription(%L)', rx_a));
  IF (t::jsonb->>'issued') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '7: Dr B cannot issue Dr A''s: %', t; END IF;
  t := pg_temp.val_as(ub, format('SELECT public.amend_prescription(%L, ''{"advice":"x"}'', ''good reason'')', rx_a));
  IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '7: Dr B amended Dr A''s: %', t; END IF;
  t := pg_temp.val_as(ur, format('SELECT public.issue_prescription(%L)', rx_a));
  IF (t::jsonb->>'issued') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '7: reception cannot issue: %', t; END IF;
  t := pg_temp.val_as(ur, format('SELECT public.amend_prescription(%L, ''{"advice":"x"}'', ''good reason'')', rx_a));
  IF t IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '7: reception amended: %', t; END IF;
  t := pg_temp.val_as(ub, format('SELECT public.issue_prescription(%L)', rx_b));
  IF (t::jsonb->>'issued') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '7: the author cannot issue: %', t; END IF;
  t := pg_temp.run_as(d, format('UPDATE public.prescriptions SET practitioner_id = %L WHERE id = %L', pa, rx_b));
  IF t <> 'RX_ISSUED_LOCKED' THEN RAISE EXCEPTION '7: author changed: %', t; END IF;
  FOREACH u IN ARRAY ARRAY[ub, d] LOOP
    FOREACH q IN ARRAY ARRAY[rx_b::text] LOOP
      t := pg_temp.val_as(u, format('SELECT public.amend_prescription(%L, ''{"advice":"Rest"}'', ''good reason'')', q));
      IF (t::jsonb->>'ok') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '7: % cannot amend: %', u, t; END IF;
    END LOOP;
  END LOOP;
  -- The owner took prescriptions.edit away: the author still issues new ones, but no longer amends (as in the table policy).
  UPDATE public.staff_members SET permissions = '{"prescriptions.view": true, "prescriptions.create": true}' WHERE id = ub;
  INSERT INTO public.prescriptions (doctor_id, patient_name, practitioner_id, medicines) VALUES (d, 'By B, no edit', pb, old_meds) RETURNING id INTO rx_c;
  t := pg_temp.val_as(ub, format('SELECT public.issue_prescription(%L)', rx_c));
  IF (t::jsonb->>'issued') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '7: author without edit cannot issue: %', t; END IF;
  t := pg_temp.val_as(ub, format('SELECT public.amend_prescription(%L, ''{"advice":"x"}'', ''good reason'')', rx_c));
  IF t IS DISTINCT FROM 'FORBIDDEN' OR EXISTS (SELECT 1 FROM public.prescription_versions WHERE prescription_id = rx_c) THEN
    RAISE EXCEPTION '7: author without prescriptions.edit amended: %', t;
  END IF;
  t := pg_temp.val_as(d, format('SELECT public.amend_prescription(%L, ''{"advice":"Rest"}'', ''good reason'')', rx_a));
  IF (t::jsonb->>'ok') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '7: owner cannot amend: %', t; END IF;

  -- ---- 8. log_erx_event ----
  FOREACH q IN ARRAY ARRAY['''nope'', ''{}''', 'NULL, ''{}''', '''rx_issued'', ''{}''', '''rx_amended'', ''{}''', '''safety_alert'', NULL',
                           '''safety_alert'', ''[]''', '''safety_alert'', ''null''',
                           '''safety_alert'', jsonb_build_object(''a'', repeat(''x'', 4096))'] LOOP
    t := pg_temp.run_as(s, format('SELECT public.log_erx_event(%s)', q));
    IF t <> 'PAYLOAD_INVALID' THEN RAISE EXCEPTION '8: % accepted: %', q, t; END IF;
  END LOOP;
  t := pg_temp.run_as(ub, 'SELECT public.log_erx_event(''safety_override'', ''{"rule":"dup"}'')');
  IF t <> 'ok:1' OR NOT EXISTS (SELECT 1 FROM public.erx_events WHERE doctor_id = d AND practitioner_id = pb AND user_id = ub
                                  AND kind = 'safety_override' AND ref = '{"rule":"dup"}') THEN
    RAISE EXCEPTION '8: doctor login event: %', t;
  END IF;

  -- ---- 9. Both tables: clients never write; only the clinic reads ----
  FOREACH u IN ARRAY ARRAY[s, us, stranger] LOOP
    FOREACH q IN ARRAY ARRAY[
      format('INSERT INTO public.prescription_versions (prescription_id, doctor_id, version, snapshot, reason) VALUES (%L, %L, 99, ''{}'', ''forged'')', rx, s),
      'UPDATE public.prescription_versions SET reason = ''forged''', 'DELETE FROM public.prescription_versions',
      format('INSERT INTO public.erx_events (doctor_id, kind) VALUES (%L, ''rx_issued'')', s),
      'UPDATE public.erx_events SET ref = ''{}''', 'DELETE FROM public.erx_events'] LOOP
      t := pg_temp.run_as(u, q);
      IF t <> 'denied' THEN RAISE EXCEPTION '9: % ran % -> %', u, q, t; END IF;
    END LOOP;
  END LOOP;
  FOREACH q IN ARRAY ARRAY['prescription_versions', 'erx_events'] LOOP
    IF has_table_privilege('anon', 'public.' || q, 'SELECT,INSERT,UPDATE,DELETE')
       OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = ('public.' || q)::regclass) THEN
      RAISE EXCEPTION '9: % is open', q;
    END IF;
    FOREACH u IN ARRAY ARRAY[s, us] LOOP
      IF pg_temp.val_as(u, format('SELECT count(*) FROM public.%I WHERE doctor_id = %L', q, s)) NOT IN ('2', '3') THEN
        RAISE EXCEPTION '9: % cannot read %', u, q;
      END IF;
    END LOOP;
    FOREACH u IN ARRAY ARRAY[stranger, un, d, ub, o] LOOP
      IF pg_temp.val_as(u, format('SELECT count(*) FROM public.%I WHERE doctor_id = %L', q, s)) <> '0' THEN
        RAISE EXCEPTION '9: % reads %', u, q;
      END IF;
    END LOOP;
  END LOOP;
  -- "Own patients only": Dr B sees old versions of their own prescriptions, not of Dr A's.
  INSERT INTO public.website_settings (doctor_id) VALUES (d) ON CONFLICT DO NOTHING;
  UPDATE public.website_settings SET clinical_visibility = 'treating' WHERE doctor_id = d;
  t := pg_temp.val_as(ub, format('SELECT count(*) FILTER (WHERE prescription_id = %L) || ''/'' || count(*) FILTER (WHERE prescription_id = %L)
                                    FROM public.prescription_versions', rx_a, rx_b));
  IF t IS DISTINCT FROM '0/2' THEN RAISE EXCEPTION '9: treating mode versions: %', t; END IF;

  -- ---- 10. Deleting the patient still works on an issued prescription; clearing the link by hand does not ----
  PERFORM pg_temp.val_as(s, format('SELECT public.issue_prescription(%L)', rx_pat));
  t := pg_temp.run_as(s, format('UPDATE public.prescriptions SET patient_id = NULL WHERE id = %L', rx_pat));
  IF t <> 'RX_ISSUED_LOCKED' THEN RAISE EXCEPTION '10: patient link cleared: %', t; END IF;
  t := pg_temp.run_as(s, format('DELETE FROM public.patients WHERE id = %L', pat));
  IF t <> 'ok:1' THEN RAISE EXCEPTION '10: patient delete: %', t; END IF;
  SELECT * INTO r FROM public.prescriptions WHERE id = rx_pat;
  IF r.id IS NULL OR r.patient_id IS NOT NULL OR r.patient_name <> 'Audit Patient' THEN RAISE EXCEPTION '10: %', to_jsonb(r); END IF;

  -- ---- 11. Smart prescribing off: nothing is issued, logged or locked ----
  t := pg_temp.val_as(o, format('SELECT public.issue_prescription(%L)', rx_off));
  IF t::jsonb IS DISTINCT FROM '{"issued": false, "reason": "FEATURE_OFF"}'::jsonb
     OR (SELECT issued_at FROM public.prescriptions WHERE id = rx_off) IS NOT NULL THEN
    RAISE EXCEPTION '11: issued with the feature off: %', t;
  END IF;
  t := pg_temp.val_as(o, format('SELECT public.amend_prescription(%L, ''{"advice":"x"}'', ''good reason'')', rx_off));
  IF t IS DISTINCT FROM 'FEATURE_OFF' THEN RAISE EXCEPTION '11: amended with the feature off: %', t; END IF;
  t := pg_temp.run_as(o, 'SELECT public.log_erx_event(''safety_alert'', ''{}'')');
  IF t <> 'ok:1' OR EXISTS (SELECT 1 FROM public.erx_events WHERE doctor_id = o) THEN RAISE EXCEPTION '11: logged: %', t; END IF;
  UPDATE public.prescriptions SET issued_at = now() WHERE id = rx_off;   -- issued before it was switched off
  t := pg_temp.run_as(o, format('UPDATE public.prescriptions SET medicines = ''[]'' WHERE id = %L', rx_off));
  IF t <> 'ok:1' THEN RAISE EXCEPTION '11: locked with the feature off: %', t; END IF;
  t := pg_temp.run_as(o, format('DELETE FROM public.prescriptions WHERE id = %L', rx_off));
  IF t <> 'ok:1' THEN RAISE EXCEPTION '11: delete locked with the feature off: %', t; END IF;

  -- ---- 12. No JWT (service role, cron, migrations) is never locked; versions go with the row ----
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.prescriptions SET medicines = old_meds WHERE id = rx;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  UPDATE public.prescriptions SET diagnosis = 'By service' WHERE id = rx;
  DELETE FROM public.prescriptions WHERE id = rx;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 OR EXISTS (SELECT 1 FROM public.prescription_versions WHERE prescription_id = rx) THEN
    RAISE EXCEPTION '12: service delete: %', n;
  END IF;

  -- ---- 13. Deleting a whole clinic is not blocked by its issued prescriptions, even with a JWT ----
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  DELETE FROM auth.users WHERE id = d;
  PERFORM set_config('request.jwt.claims', '', true);
  IF EXISTS (SELECT 1 FROM public.prescriptions WHERE doctor_id = d)
     OR EXISTS (SELECT 1 FROM public.prescription_versions WHERE doctor_id = d)
     OR EXISTS (SELECT 1 FROM public.erx_events WHERE doctor_id = d) THEN
    RAISE EXCEPTION '13: the clinic left rows behind';
  END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

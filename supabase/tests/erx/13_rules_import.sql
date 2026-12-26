-- import_erx_rules(): who may import, always disabled and unreviewed, duplicates skipped, all-or-nothing, 500 rows.
-- Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/13_rules_import.sql
BEGIN;

DO $$
DECLARE
  d        uuid := gen_random_uuid();   -- clinic owner
  s_staff  uuid := gen_random_uuid();   -- staff of d
  sa       uuid := gen_random_uuid();   -- platform owner
  tm_yes   uuid := gen_random_uuid();   -- team member with flags.manage
  tm_no    uuid := gen_random_uuid();   -- team member with flags.view only
  stranger uuid := gen_random_uuid();   -- signed in, no account rows
  base constant jsonb := '{"kind":"interaction","name":"Zzqimp one","params":{"a":["zzqa"],"b":["zzqb"]},"severity":"warn","source":"zzq dataset"}';
  existing uuid; before_row jsonb; before_all jsonb; after_all jsonb;
  c record; u uuid; j jsonb; code text; det text; n int; r public.erx_rules;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (d, 'authenticated', 'authenticated', d::text || '@example.test', '{"full_name":"Dr Erx"}'::jsonb);
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[s_staff, sa, tm_yes, tm_no, stranger]) AS x;
  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  INSERT INTO public.superadmin_team_members (id, name, phone, status, permissions, created_by) VALUES
    (tm_yes, 'Erx Yes', '+1594' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.manage": true}'::jsonb, sa),
    (tm_no,  'Erx No',  '+1595' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.view": true}'::jsonb, sa);
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (s_staff, d, 'St', 's-' || s_staff, '+1151' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true, "prescriptions.create": true, "prescriptions.edit": true}', d, 'active');

  -- A rule that is reviewed and in use: an import must never touch it.
  INSERT INTO public.erx_rules (kind, name, params, severity, source, enabled, reviewed_by, reviewed_on, notes)
  VALUES ('dose_limit', 'Zzqimp existing', '{"generic":"zzqold","max_daily_mg":100}', 'block', 'zzq old', true, 'Dr Zzq', '2026-01-01', 'keep')
  RETURNING id INTO existing;
  SELECT to_jsonb(e) INTO before_row FROM public.erx_rules e WHERE e.id = existing;
  SELECT jsonb_object_agg(e.id, to_jsonb(e)) INTO before_all FROM public.erx_rules e;

  -- 1. Refused for everybody who may not manage rules, also with nothing to import; anon cannot call it at all.
  IF has_function_privilege('anon', 'public.import_erx_rules(jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.import_erx_rules(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION '1: wrong grants';
  END IF;
  FOREACH u IN ARRAY ARRAY[d, s_staff, tm_no, stranger] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    FOREACH j IN ARRAY ARRAY[jsonb_build_array(base), '[]'::jsonb, '{}'::jsonb] LOOP
      code := NULL;
      SET LOCAL ROLE authenticated;
      BEGIN PERFORM public.import_erx_rules(j); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
      RESET ROLE;
      IF code IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION '1: % got % for %', u, code, j; END IF;
    END LOOP;
  END LOOP;

  -- 2. Bad payloads. The bad row comes after a good one, and nothing of the call stays.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  FOR c IN SELECT * FROM (VALUES
    (NULL::jsonb, 'PAYLOAD_INVALID', ''), ('null'::jsonb, 'PAYLOAD_INVALID', ''), (base, 'PAYLOAD_INVALID', ''),
    ('"x"'::jsonb, 'PAYLOAD_INVALID', ''),
    ((SELECT jsonb_agg(base || jsonb_build_object('name', 'Zzqimp n' || g)) FROM generate_series(1, 501) AS g), 'TOO_MANY_ROWS', ''),
    (jsonb_build_array(base, 5), 'PAYLOAD_INVALID', 'Row 2'),
    (jsonb_build_array(base, NULL), 'PAYLOAD_INVALID', 'Row 2'),
    (jsonb_build_array(base, '["id"]'::jsonb), 'PAYLOAD_INVALID', 'Row 2'),
    (jsonb_build_array(base, base || '{"name":"Zzqimp two","kind":"other"}'), 'INVALID_KIND', 'Row 2'),
    (jsonb_build_array(base, base || '{"name":"Zzqimp two","severity":"stop"}'), 'INVALID_SEVERITY', 'Row 2'),
    (jsonb_build_array(base, base || '{"name":" "}'), 'INVALID_NAME', 'Row 2'),
    (jsonb_build_array(base, (base || '{"name":"Zzqimp two"}') - 'source'), 'SOURCE_REQUIRED', 'Row 2'),
    (jsonb_build_array(base, base || jsonb_build_object('name', 'Zzqimp two', 'notes', repeat('n', 2001))), 'PAYLOAD_INVALID', 'Row 2'),
    (jsonb_build_array(base, base || '{"name":"Zzqimp two","params":{"a":["zzqa"]}}'), 'INVALID_PARAMS', 'Row 2'),
    -- A row that would be skipped must be valid too.
    (jsonb_build_array(base, base || '{"kind":"dose_limit","name":"Zzqimp existing","params":{}}'), 'INVALID_PARAMS', 'Row 2')
  ) AS v(payload, want, detail) LOOP
    code := NULL; det := NULL;
    SET LOCAL ROLE authenticated;
    BEGIN PERFORM public.import_erx_rules(c.payload);
    EXCEPTION WHEN check_violation THEN GET STACKED DIAGNOSTICS code = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL; END;
    RESET ROLE;
    IF code IS DISTINCT FROM c.want OR det IS DISTINCT FROM c.detail THEN
      RAISE EXCEPTION '2: % gave % (%), expected % (%)', left(c.payload::text, 300), code, det, c.want, c.detail;
    END IF;
    SELECT jsonb_object_agg(e.id, to_jsonb(e)) INTO after_all FROM public.erx_rules e;
    IF after_all IS DISTINCT FROM before_all THEN RAISE EXCEPTION '2: % left something behind', c.want; END IF;
  END LOOP;

  -- 3. A team member with flags.manage imports. Whatever the payload says, every new rule is off and unreviewed; the
  -- existing rule and a name repeated in the file are skipped; an 'id' does not reach the rule it names.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', tm_yes, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.import_erx_rules(jsonb_build_array(
    base || '{"name":"  Zzqimp one ","notes":" n1 ","enabled":true,"reviewed_by":"Me","reviewed_on":"2026-01-01","version":9}',
    base || jsonb_build_object('name', 'Zzqimp id', 'id', existing, 'enabled', true),
    base || '{"severity":"block","source":"second copy"}',
    base || '{"kind":"dose_limit","name":"Zzqimp existing","params":{"generic":"zzqnew","max_daily_mg":9},"severity":"info"}',
    base || '{"kind":"elderly","params":{"generic":"zzqold","min_age":65},"enabled":true}'));
  RESET ROLE;
  IF j IS DISTINCT FROM '{"inserted":3,"skipped_existing":2}'::jsonb THEN RAISE EXCEPTION '3: answer %', j; END IF;
  SELECT count(*) INTO n FROM public.erx_rules WHERE name LIKE 'Zzqimp%' AND id <> existing;
  IF n <> 3 THEN RAISE EXCEPTION '3: % new rules', n; END IF;
  IF EXISTS (SELECT 1 FROM public.erx_rules WHERE name LIKE 'Zzqimp%' AND id <> existing
              AND (enabled OR reviewed_by IS NOT NULL OR reviewed_on IS NOT NULL OR version <> 1)) THEN
    RAISE EXCEPTION '3: an imported rule is enabled or reviewed';
  END IF;
  SELECT * INTO r FROM public.erx_rules WHERE kind = 'interaction' AND name = 'Zzqimp one';
  IF (r.params, r.severity, r.source, r.notes) IS DISTINCT FROM (base->'params', 'warn', 'zzq dataset', 'n1') THEN
    RAISE EXCEPTION '3: stored %', row_to_json(r);
  END IF;
  IF (SELECT to_jsonb(e) FROM public.erx_rules e WHERE e.id = existing) IS DISTINCT FROM before_row THEN
    RAISE EXCEPTION '3: the existing rule changed';
  END IF;

  -- An imported rule still needs a review before it can be switched on.
  code := NULL;
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.set_erx_rule_enabled(r.id, true); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
  RESET ROLE;
  IF code IS DISTINCT FROM 'REVIEW_REQUIRED' THEN RAISE EXCEPTION '3: enabling gave %', code; END IF;

  -- 4. The platform owner: exactly 500 rows are accepted, a second run adds nothing, an empty list is fine.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  FOR c IN SELECT * FROM (VALUES
    (1, 500, '{"inserted":500,"skipped_existing":0}'::jsonb),
    (2, 500, '{"inserted":0,"skipped_existing":500}'::jsonb),
    (3, 0,   '{"inserted":0,"skipped_existing":0}'::jsonb)) AS v(step, size, want) ORDER BY step LOOP
    SELECT COALESCE(jsonb_agg(base || jsonb_build_object('name', 'Zzqimp n' || g, 'enabled', true)), '[]'::jsonb)
      INTO j FROM generate_series(1, c.size) AS g;
    SET LOCAL ROLE authenticated;
    j := public.import_erx_rules(j);
    RESET ROLE;
    IF j IS DISTINCT FROM c.want THEN RAISE EXCEPTION '4: step % gave %', c.step, j; END IF;
  END LOOP;
  SELECT count(*) INTO n FROM public.erx_rules WHERE name LIKE 'Zzqimp n%' AND NOT enabled AND reviewed_by IS NULL;
  IF n <> 500 THEN RAISE EXCEPTION '4: % disabled rules', n; END IF;
END $$;

SELECT 'pass' AS result;
ROLLBACK;

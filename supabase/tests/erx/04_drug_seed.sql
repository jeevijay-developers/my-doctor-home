-- import_drug_master (who may call it, insert / update / reject) and the starter list's rules.
-- Rolled back; prints 'pass'. Imported names are made up, so real rows cannot interfere.
--   npx supabase db query --linked -f supabase/tests/erx/04_drug_seed.sql
BEGIN;
DO $$
DECLARE
  sa       uuid := gen_random_uuid();   -- platform owner
  tm_yes   uuid := gen_random_uuid();   -- team: flags.manage
  tm_no    uuid := gen_random_uuid();   -- team: flags.view only
  tm_off   uuid := gen_random_uuid();   -- team: flags.manage but inactive
  d        uuid := gen_random_uuid();   -- doctor
  stranger uuid := gen_random_uuid();
  good jsonb := '[{"generic_name": "Zzqimportol", "strength": "5 mg", "form": "tablet"}]';
  bad jsonb; p jsonb; j jsonb; u uuid; ok boolean; n int; n2 int; r record; first_id uuid;
BEGIN
  -- 1. The starter list (checked before anything is imported).
  SELECT count(*) INTO n FROM public.drug_master WHERE source = 'seed';
  IF n NOT BETWEEN 20 AND 150 THEN RAISE EXCEPTION '1: seed has % rows', n; END IF;
  SELECT count(*) INTO n2 FROM public.drug_master
   WHERE source = 'seed' AND (verified OR brand_name IS NOT NULL OR manufacturer IS NOT NULL
         OR schedule_class NOT IN ('none', 'h')
         OR COALESCE(therapeutic_class, 'antibacterial') <> 'antibacterial');
  IF n2 <> 0 THEN RAISE EXCEPTION '1: % seed rows break the rules', n2; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.drug_master WHERE generic_name = 'Paracetamol' AND strength = '500 mg' AND form = 'tablet') THEN
    RAISE EXCEPTION '1: paracetamol 500 mg missing';
  END IF;
  -- Same statement shape as the migration: a second run adds nothing, NULL strength included.
  INSERT INTO public.drug_master (generic_name, strength, form, source)
    SELECT upper(generic_name), strength, form, 'seed' FROM public.drug_master WHERE source = 'seed'
    ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n2 = ROW_COUNT;
  IF n2 <> 0 THEN RAISE EXCEPTION '1: re-seeding added % rows', n2; END IF;

  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[sa, tm_yes, tm_no, tm_off, stranger]) AS x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (d, 'authenticated', 'authenticated', d::text || '@example.test', '{"full_name":"Dr Erx"}'::jsonb);
  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  INSERT INTO public.superadmin_team_members (id, name, phone, status, permissions, created_by) VALUES
    (tm_yes, 'Yes', '+1595' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.manage": true}', sa),
    (tm_no,  'No',  '+1596' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.view": true}', sa),
    (tm_off, 'Off', '+1597' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'inactive', '{"flags.manage": true}', sa);

  -- 2. Refused callers, and nothing written.
  FOREACH u IN ARRAY ARRAY[stranger, d, tm_no, tm_off] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    ok := false;
    SET LOCAL ROLE authenticated;
    BEGIN j := public.import_drug_master(good); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'FORBIDDEN'); END;
    RESET ROLE;
    IF NOT ok THEN RAISE EXCEPTION '2: % could import', u; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims', '', true);
  ok := false;
  BEGIN j := public.import_drug_master(good); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'FORBIDDEN'); END;
  IF NOT ok THEN RAISE EXCEPTION '2: a call with no user could import'; END IF;
  IF has_function_privilege('anon', 'public.import_drug_master(jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.drug_import_row_error(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION '2: function grants too wide';
  END IF;
  IF EXISTS (SELECT 1 FROM public.drug_master WHERE generic_name ILIKE 'zzqimport%') THEN RAISE EXCEPTION '2: rows written'; END IF;

  -- 3. Payload shape.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  SELECT jsonb_agg(jsonb_build_object('generic_name', 'Zzqbulk', 'strength', g || ' mg', 'form', 'tablet')) INTO p
    FROM generate_series(1, 2001) g;
  FOREACH bad IN ARRAY ARRAY[p, '{}'::jsonb, '"x"'::jsonb, 'null'::jsonb, NULL] LOOP
    ok := false;
    SET LOCAL ROLE authenticated;
    BEGIN j := public.import_drug_master(bad); EXCEPTION WHEN check_violation THEN ok := (SQLERRM = 'PAYLOAD_INVALID'); END;
    RESET ROLE;
    IF NOT ok THEN RAISE EXCEPTION '3: accepted: %', left(bad::text, 60); END IF;
  END LOOP;
  SET LOCAL ROLE authenticated;
  j := public.import_drug_master(p - 0);
  RESET ROLE;
  IF j IS DISTINCT FROM '{"inserted": 2000, "updated": 0, "rejected": []}'::jsonb THEN RAISE EXCEPTION '3: 2000 rows: %', left(j::text, 200); END IF;
  SET LOCAL ROLE authenticated;
  j := public.import_drug_master('[]');
  RESET ROLE;
  IF j IS DISTINCT FROM '{"inserted": 0, "updated": 0, "rejected": []}'::jsonb THEN RAISE EXCEPTION '3: empty list: %', j; END IF;

  -- 4. Good rows land around every kind of bad row; source / verified in the file are ignored.
  SET LOCAL ROLE authenticated;
  j := public.import_drug_master(jsonb_build_array(
    '{"generic_name": " Zzqimportol ", "brand_name": "Zzqbrand", "composition": "Zzqimportol 5 mg", "strength": "5  mg",
      "form": "tablet", "route": "oral", "manufacturer": "Zzq Labs", "schedule_class": "h1", "therapeutic_class": "testclass",
      "is_nlem": true, "source": "seed", "verified": true}'::jsonb,
    '{"generic_name": "x", "form": "tablet"}'::jsonb,
    '{"form": "tablet"}'::jsonb,
    '{"generic_name": "Zzqimportbad"}'::jsonb,
    '{"generic_name": "Zzqimportbad", "form": "pill"}'::jsonb,
    '{"generic_name": "Zzqimportbad", "form": "tablet", "schedule_class": "z"}'::jsonb,
    '{"generic_name": "Zzqimportbad", "form": "tablet", "strength": 5}'::jsonb,
    jsonb_build_object('generic_name', 'Zzqimportbad', 'form', 'tablet', 'route', repeat('r', 41)),
    '{"generic_name": "Zzqimportbad", "form": "tablet", "is_nlem": "yes"}'::jsonb,
    '"text"'::jsonb,
    'null'::jsonb,
    jsonb_build_object('generic_name', 'Zzqimport' || repeat('g', 151), 'brand_name', repeat('b', 160), 'composition', repeat('c', 500),
      'strength', repeat('s', 60), 'form', 'syrup', 'route', repeat('r', 40), 'manufacturer', repeat('m', 160),
      'therapeutic_class', repeat('t', 120)),
    '{"generic_name": "Zzqimportlast", "form": "drops", "strength": null, "schedule_class": null, "is_nlem": null}'::jsonb));
  RESET ROLE;
  IF j IS DISTINCT FROM '{"inserted": 3, "updated": 0, "rejected": [
      {"index": 1, "reason": "GENERIC_NAME"}, {"index": 2, "reason": "GENERIC_NAME"}, {"index": 3, "reason": "FORM"},
      {"index": 4, "reason": "FORM"}, {"index": 5, "reason": "SCHEDULE_CLASS"}, {"index": 6, "reason": "FIELD_INVALID"},
      {"index": 7, "reason": "FIELD_INVALID"}, {"index": 8, "reason": "IS_NLEM"}, {"index": 9, "reason": "ROW_INVALID"},
      {"index": 10, "reason": "ROW_INVALID"}]}'::jsonb THEN
    RAISE EXCEPTION '4: mixed file: %', j;
  END IF;
  IF (SELECT count(*) FROM public.drug_master WHERE generic_name ILIKE 'zzqimport%') <> 3 THEN RAISE EXCEPTION '4: wrong rows stored'; END IF;
  SELECT * INTO r FROM public.drug_master WHERE generic_name = 'Zzqimportol';
  IF r.strength IS DISTINCT FROM '5 mg' OR r.source <> 'import' OR r.verified OR r.schedule_class <> 'h1' OR NOT r.is_nlem
     OR r.manufacturer IS DISTINCT FROM 'Zzq Labs' THEN
    RAISE EXCEPTION '4: stored row: %', row_to_json(r);
  END IF;
  first_id := r.id;

  -- 5. The same drug again (other case, by a team member) updates in place: blanks keep the stored
  --    values, given values win, and a reviewed row must be reviewed again.
  UPDATE public.drug_master SET verified = true WHERE id = first_id;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', tm_yes, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  j := public.import_drug_master('[{"generic_name": "ZZQIMPORTOL", "brand_name": "zzqBRAND", "strength": "5 MG", "form": "tablet",
    "manufacturer": "", "therapeutic_class": "newclass"}, {"generic_name": "Zzqimportlast", "form": "drops"}]');
  RESET ROLE;
  IF j IS DISTINCT FROM '{"inserted": 0, "updated": 2, "rejected": []}'::jsonb THEN RAISE EXCEPTION '5: second import: %', j; END IF;
  SELECT * INTO r FROM public.drug_master WHERE id = first_id;
  IF r.verified OR r.schedule_class <> 'h1' OR NOT r.is_nlem OR r.manufacturer IS DISTINCT FROM 'Zzq Labs'
     OR r.therapeutic_class IS DISTINCT FROM 'newclass' THEN
    RAISE EXCEPTION '5: updated row: %', row_to_json(r);
  END IF;
  IF (SELECT count(*) FROM public.drug_master WHERE generic_name ILIKE 'zzqimport%') <> 3 THEN RAISE EXCEPTION '5: duplicates'; END IF;

  -- 6. A drug listed twice in one file is stored once; importing a seeded drug updates the seed row.
  SET LOCAL ROLE authenticated;
  j := public.import_drug_master('[{"generic_name": "Zzqimporttwice", "form": "tablet"}, {"generic_name": "zzqimporttwice", "form": "tablet"},
    {"generic_name": "paracetamol", "strength": "500 mg", "form": "tablet"}]');
  RESET ROLE;
  IF j IS DISTINCT FROM '{"inserted": 1, "updated": 2, "rejected": []}'::jsonb THEN RAISE EXCEPTION '6: %', j; END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

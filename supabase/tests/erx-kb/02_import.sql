-- import_kb_batch() and finish_kb_release(): new rows arrive off and unreviewed, unchanged rows keep their approval,
-- changed rows lose it, missing rows are retired.
-- Rolled back; prints 'pass'. Synthetic Zzkb data only.
--   npx supabase db query --linked -f supabase/tests/erx-kb/02_import.sql
BEGIN;
DO $$
DECLARE
  d        uuid := gen_random_uuid();   -- clinic owner
  d2       uuid := gen_random_uuid();   -- owner of another clinic
  s_staff  uuid := gen_random_uuid();   -- staff of d
  sa       uuid := gen_random_uuid();   -- platform owner
  tm_view  uuid := gen_random_uuid();   -- team member with flags.view
  tm_man   uuid := gen_random_uuid();   -- team member with flags.manage (and view)
  stranger uuid := gen_random_uuid();   -- signed in, no account rows
  base constant jsonb := '{"source_ref":"zz-1","condition_label":"Zzkbitis","condition_code":"zzc1","icd11_code":"ZZ01",
    "medicine":"Zzkbmycin","atc_code":"Z01","list_type":"core","children_list":true,"formulations":"Zz 1 mg","restrictions":"> 1 month",
    "aware_group":"access"}';
  sha constant text := repeat('a', 64);
  r1 public.kb_recommendations; r2 public.kb_recommendations; r3 public.kb_recommendations; before_row jsonb;
  j jsonb; c record; code text; n int; drug uuid; own uuid; own_cond uuid; own_term uuid;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"full_name":"Dr Zzkb"}'::jsonb
    FROM unnest(ARRAY[d, d2]) AS x;
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT x, 'authenticated', 'authenticated', x::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[s_staff, sa, tm_view, tm_man, stranger]) AS x;
  INSERT INTO public.user_roles (user_id, role) VALUES (sa, 'admin');
  INSERT INTO public.superadmin_team_members (id, name, phone, status, permissions, created_by) VALUES
    (tm_view, 'Zzkb View', '+1594' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.view": true}'::jsonb, sa),
    (tm_man,  'Zzkb Manage', '+1595' || lpad((floor(random()*1e7))::int::text, 7, '0'), 'active', '{"flags.view": true, "flags.manage": true}'::jsonb, sa);
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status) VALUES
    (s_staff, d, 'St', 's-' || s_staff, '+1151' || lpad((floor(random()*1e7))::int::text, 7, '0'),
     '{"prescriptions.view": true, "prescriptions.create": true, "prescriptions.edit": true}', d, 'active');
  INSERT INTO public.kb_sources (code, title, publisher, licence, attribution, commercial_use_ok)
  VALUES ('zzkb_src', 'Zzkb list', 'Zzkb', 'none', 'Zzkb', true);
  INSERT INTO public.drug_master (generic_name, form) VALUES ('Zzkbmycin', 'tablet') RETURNING id INTO drug;

  -- 1. No JWT (command line). Review fields in the payload are ignored.
  j := public.import_kb_batch('zzkb_src', 'zz1', jsonb_build_array(
    base || jsonb_build_object('enabled', true, 'reviewed_by', 'Me', 'reviewed_on', '2026-01-01', 'reviewer_schedule', 'none',
                               'drug_id', drug, 'version', 9, 'is_active', false),
    base || '{"source_ref":"zz-2","medicine":"Zzkbcillin","children_list":null,"list_type":null,"aware_group":null}',
    base || '{"source_ref":"zz-3","condition_code":"zzc2","condition_label":"Zzkb fever","icd11_code":null}'));
  IF j IS DISTINCT FROM '{"inserted":3,"updated":0,"unchanged":0,"rejected":[]}'::jsonb THEN RAISE EXCEPTION '1: %', j; END IF;
  IF (SELECT count(*) FROM public.kb_recommendations WHERE source = 'zzkb_src' AND NOT enabled AND reviewed_by IS NULL AND reviewed_on IS NULL
        AND reviewer_schedule = 'unchecked' AND drug_id IS NULL AND version = 1 AND is_active AND origin = 'import') <> 3 THEN
    RAISE EXCEPTION '1: a row did not arrive off, unreviewed and unchecked';
  END IF;
  SELECT * INTO r1 FROM public.kb_recommendations WHERE source = 'zzkb_src' AND source_ref = 'zz-1';
  IF (r1.medicine, r1.generic_key, r1.atc_code, r1.list_type, r1.children_list, r1.formulations, r1.restrictions, r1.aware_group, r1.release)
     IS DISTINCT FROM ('Zzkbmycin', 'zzkbmycin', 'Z01', 'core', true, 'Zz 1 mg', '> 1 month', 'access', 'zz1') THEN
    RAISE EXCEPTION '1: stored %', row_to_json(r1);
  END IF;
  IF (SELECT count(*) FROM public.kb_conditions WHERE source = 'zzkb_src') <> 2
     OR (SELECT count(*) FROM public.kb_condition_terms t JOIN public.kb_conditions k ON k.id = t.condition_id
          WHERE k.source = 'zzkb_src' AND t.origin = 'source' AND NOT t.enabled AND t.reviewed_by IS NULL AND t.term = k.label) <> 2 THEN
    RAISE EXCEPTION '1: conditions or their terms';
  END IF;
  IF (SELECT count(*) FROM public.kb_review_events e JOIN public.kb_recommendations k ON k.id = e.target_id
       WHERE k.source = 'zzkb_src' AND e.action = 'import' AND e.actor IS NULL) <> 3 THEN RAISE EXCEPTION '1: import events'; END IF;

  -- 2. Bad calls and bad rows.
  FOR c IN SELECT * FROM (VALUES
    ('zzkb_none', 'zz1', '[]'::jsonb, 'SOURCE_INVALID'), (NULL, 'zz1', '[]', 'SOURCE_INVALID'),
    ('zzkb_src', ' ', '[]', 'PAYLOAD_INVALID'), ('zzkb_src', NULL, '[]', 'PAYLOAD_INVALID'), ('zzkb_src', 'reviewer', '[]', 'PAYLOAD_INVALID'),
    ('zzkb_src', 'zz1', '{}', 'PAYLOAD_INVALID'), ('zzkb_src', 'zz1', NULL, 'PAYLOAD_INVALID'),
    ('zzkb_src', 'zz1', (SELECT jsonb_agg(base) FROM generate_series(1, 1001)), 'TOO_MANY_ROWS')) AS v(src, rel, payload, want) LOOP
    code := NULL;
    BEGIN PERFORM public.import_kb_batch(c.src, c.rel, c.payload); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
    IF code IS DISTINCT FROM c.want THEN RAISE EXCEPTION '2: % % gave %, expected %', c.src, c.rel, code, c.want; END IF;
  END LOOP;
  FOR c IN SELECT * FROM (VALUES
    ('5'::jsonb, 'ROW_INVALID'), (base - 'source_ref', 'SOURCE_REF'), (base || '{"source_ref":7}', 'SOURCE_REF'),
    (base || '{"condition_label":" "}', 'CONDITION_LABEL'), (base || '{"condition_label":"?!"}', 'CONDITION_LABEL'),
    (base || jsonb_build_object('medicine', repeat('z', 161)), 'MEDICINE'), (base || '{"list_type":"other"}', 'LIST_TYPE'),
    (base || '{"aware_group":"other"}', 'AWARE_GROUP'), (base || '{"children_list":"yes"}', 'CHILDREN_LIST'),
    (base || jsonb_build_object('restrictions', repeat('z', 501)), 'RESTRICTIONS'),
    (base || jsonb_build_object('formulations', repeat('z', 2001)), 'FORMULATIONS'),
    -- One code with two indication texts in one release.
    (base || '{"source_ref":"zz-9","condition_label":"Zzkb other text"}', 'CONDITION_CONFLICT')) AS v(item, want) LOOP
    j := public.import_kb_batch('zzkb_src', 'zz1', jsonb_build_array(c.item));
    IF j->'rejected'->0->>'reason' IS DISTINCT FROM c.want OR (j->>'inserted')::int + (j->>'updated')::int <> 0 THEN
      RAISE EXCEPTION '2: row % gave %, expected %', left(c.item::text, 200), j, c.want;
    END IF;
  END LOOP;
  j := public.import_kb_batch('zzkb_src', 'zz1', jsonb_build_array(base, base || '{"medicine":"Zzkbother"}'));
  IF j IS DISTINCT FROM '{"inserted":0,"updated":0,"unchanged":1,"rejected":[{"source_ref":"zz-1","reason":"DUPLICATE_REF"}]}'::jsonb THEN
    RAISE EXCEPTION '2: duplicate gave %', j;
  END IF;
  -- A label too long to be a search term still loads, without a term.
  j := public.import_kb_batch('zzkb_src', 'zz1', jsonb_build_array(base || jsonb_build_object('source_ref', 'zz-4', 'condition_code', 'zzc4',
         'condition_label', repeat('z', 200))));
  IF j->>'inserted' <> '1' OR EXISTS (SELECT 1 FROM public.kb_condition_terms t JOIN public.kb_conditions k ON k.id = t.condition_id
       WHERE k.source = 'zzkb_src' AND k.source_code = 'zzc4') THEN RAISE EXCEPTION '2: long label %', j; END IF;

  -- 3. Finishing needs a known release and a real hash.
  FOR c IN SELECT * FROM (VALUES ('zz1', 'nope', 'PAYLOAD_INVALID'), ('zz1', NULL, 'PAYLOAD_INVALID'), ('zzx', sha, 'RELEASE_UNKNOWN')) AS v(rel, h, want) LOOP
    code := NULL;
    BEGIN PERFORM public.finish_kb_release('zzkb_src', c.rel, c.h); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
    IF code IS DISTINCT FROM c.want THEN RAISE EXCEPTION '3: % gave %', c.want, code; END IF;
  END LOOP;
  j := public.finish_kb_release('zzkb_src', 'zz1', upper(sha));
  IF j->>'retired' <> '0' OR NOT EXISTS (SELECT 1 FROM public.kb_releases WHERE source = 'zzkb_src' AND release = 'zz1'
       AND finished_at IS NOT NULL AND file_sha256 = sha AND inserted = 4) THEN RAISE EXCEPTION '3: finish %', j; END IF;

  -- 4. The owner reviews everything (rows and terms) and adds a reviewer row on an imported condition.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  FOR c IN SELECT id FROM public.kb_recommendations WHERE source = 'zzkb_src' LOOP
    PERFORM public.kb_save_recommendation(c.id, jsonb_build_object('reviewer_schedule', 'h', 'drug_id', drug, 'india_note', 'Zz note'));
    PERFORM public.kb_approve_recommendation(c.id, 'Zz', NULL, '2026-01-01', 2);
    PERFORM public.kb_set_recommendation_enabled(c.id, true);
  END LOOP;
  FOR c IN SELECT t.id FROM public.kb_condition_terms t JOIN public.kb_conditions k ON k.id = t.condition_id WHERE k.source = 'zzkb_src' LOOP
    PERFORM public.kb_approve_term(c.id, 'Zz', '2026-01-01');
    PERFORM public.kb_set_term_enabled(c.id, true);
  END LOOP;
  SELECT id INTO own_cond FROM public.kb_conditions WHERE source = 'zzkb_src' AND source_code = 'zzc2';
  own := public.kb_save_recommendation(NULL, jsonb_build_object('source', 'nlem_2022', 'condition_id', own_cond,
           'medicine', 'Zzkbown', 'citation', 'Zz p. 1', 'reviewer_schedule', 'none'));
  PERFORM public.kb_approve_recommendation(own, 'Zz', NULL, '2026-01-01', 1);
  PERFORM public.kb_set_recommendation_enabled(own, true);
  own_term := public.kb_add_term(own_cond, 'Zzkb local name', 'en');
  PERFORM public.kb_approve_term(own_term, 'Zz', '2026-01-01');
  PERFORM public.kb_set_term_enabled(own_term, true);

  -- 5. The same fields again, by the platform owner: only the release advances and the approval stays.
  SELECT to_jsonb(k) - 'release' - 'load_no' - 'updated_at' INTO before_row FROM public.kb_recommendations k WHERE k.id = r1.id;
  SET LOCAL ROLE authenticated;
  j := public.import_kb_batch('zzkb_src', 'zz2', jsonb_build_array(base || '{"enabled":false,"reviewer_schedule":"x"}'));
  RESET ROLE;
  IF j IS DISTINCT FROM '{"inserted":0,"updated":0,"unchanged":1,"rejected":[]}'::jsonb THEN RAISE EXCEPTION '5: %', j; END IF;
  IF (SELECT to_jsonb(k) - 'release' - 'load_no' - 'updated_at' FROM public.kb_recommendations k WHERE k.id = r1.id) IS DISTINCT FROM before_row
     OR (SELECT release FROM public.kb_recommendations WHERE id = r1.id) <> 'zz2' THEN
    RAISE EXCEPTION '5: an unchanged row changed';
  END IF;

  -- 6. A changed source field: off, unreviewed, next version, logged. A changed medicine also drops what the reviewer
  -- recorded about the old one; another field keeps it.
  j := public.import_kb_batch('zzkb_src', 'zz2', jsonb_build_array(
    base || '{"restrictions":"> 2 months"}',
    base || '{"source_ref":"zz-2","medicine":"Zzkbnew","children_list":null,"list_type":null,"aware_group":null}'));
  IF j->>'updated' <> '2' THEN RAISE EXCEPTION '6: %', j; END IF;
  SELECT * INTO r1 FROM public.kb_recommendations WHERE id = r1.id;
  SELECT * INTO r2 FROM public.kb_recommendations WHERE source = 'zzkb_src' AND source_ref = 'zz-2';
  IF r1.enabled OR r1.reviewed_by IS NOT NULL OR r1.reviewed_on IS NOT NULL OR r1.version <> 3
     OR (r1.reviewer_schedule, r1.drug_id, r1.india_note) IS DISTINCT FROM ('h', drug, 'Zz note') THEN
    RAISE EXCEPTION '6: %', row_to_json(r1);
  END IF;
  IF r2.enabled OR r2.reviewed_by IS NOT NULL OR r2.version <> 3 OR r2.reviewer_schedule <> 'unchecked'
     OR r2.drug_id IS NOT NULL OR r2.india_note IS NOT NULL OR r2.generic_key <> 'zzkbnew' THEN
    RAISE EXCEPTION '6: %', row_to_json(r2);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.kb_review_events WHERE target_id = r2.id AND action = 'release_change' AND version = 3
       AND before->>'medicine' = 'Zzkbcillin' AND after->>'medicine' = 'Zzkbnew') THEN RAISE EXCEPTION '6: no event'; END IF;

  -- 7. A changed indication text under the same code clears every row of that condition, the reviewer's own included, and
  -- all its terms, the reviewer's synonym included; the row in the file counts as updated.
  j := public.import_kb_batch('zzkb_src', 'zz2', jsonb_build_array(
    base || '{"source_ref":"zz-3","condition_code":"zzc2","condition_label":"Zzkb chronic fever","icd11_code":"ZZ02"}'));
  IF j->>'updated' <> '1' THEN RAISE EXCEPTION '7: %', j; END IF;
  SELECT * INTO r3 FROM public.kb_recommendations WHERE source = 'zzkb_src' AND source_ref = 'zz-3';
  IF r3.enabled OR r3.reviewed_by IS NOT NULL OR r3.version <> 3 THEN RAISE EXCEPTION '7: %', row_to_json(r3); END IF;
  IF EXISTS (SELECT 1 FROM public.kb_recommendations WHERE id = own AND (enabled OR reviewed_by IS NOT NULL)) THEN
    RAISE EXCEPTION '7: the reviewer row kept its approval';
  END IF;
  IF (SELECT array_agg(term ORDER BY term) FROM public.kb_condition_terms WHERE condition_id = own_cond AND NOT enabled AND reviewed_by IS NULL)
     IS DISTINCT FROM ARRAY['Zzkb chronic fever', 'Zzkb fever', 'Zzkb local name'] THEN RAISE EXCEPTION '7: terms'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.kb_review_events WHERE target_id = own_term AND action = 'term_disable'
       AND before->>'enabled' = 'true' AND after->>'enabled' = 'false') THEN RAISE EXCEPTION '7: no term event'; END IF;

  -- 8. Finish retires what the release did not list (zz-4), deletes nothing, and leaves reviewer rows alone.
  j := public.finish_kb_release('zzkb_src', 'zz2', sha);
  IF j->>'retired' <> '1' THEN RAISE EXCEPTION '8: %', j; END IF;
  IF (SELECT count(*) FROM public.kb_recommendations WHERE source = 'zzkb_src') <> 4
     OR (SELECT string_agg(source_ref, ',') FROM public.kb_recommendations WHERE source = 'zzkb_src' AND NOT is_active AND NOT enabled) <> 'zz-4'
     OR NOT (SELECT is_active FROM public.kb_recommendations WHERE id = own)
     OR (SELECT is_active FROM public.kb_conditions WHERE source = 'zzkb_src' AND source_code = 'zzc4') THEN
    RAISE EXCEPTION '8: wrong rows retired';
  END IF;
  -- A retired row cannot be switched on, and comes back switched off.
  SELECT id INTO r3.id FROM public.kb_recommendations WHERE source = 'zzkb_src' AND source_ref = 'zz-4';
  code := NULL;
  BEGIN PERFORM public.kb_set_recommendation_enabled(r3.id, true); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
  IF code IS DISTINCT FROM 'ROW_RETIRED' THEN RAISE EXCEPTION '8: enabling gave %', code; END IF;
  j := public.import_kb_batch('zzkb_src', 'zz3', jsonb_build_array(base || jsonb_build_object('source_ref', 'zz-4', 'condition_code', 'zzc4',
         'condition_label', repeat('z', 200))));
  IF NOT EXISTS (SELECT 1 FROM public.kb_recommendations WHERE id = r3.id AND is_active AND NOT enabled)
     OR NOT (SELECT is_active FROM public.kb_conditions WHERE source = 'zzkb_src' AND source_code = 'zzc4') THEN
    RAISE EXCEPTION '8: the row did not come back';
  END IF;

  -- 9. A release in which nothing could be read must not retire the source.
  j := public.import_kb_batch('zzkb_src', 'zz4', '[{"source_ref":"zz-1"}]');
  code := NULL;
  BEGIN PERFORM public.finish_kb_release('zzkb_src', 'zz4', sha); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
  IF code IS DISTINCT FROM 'RELEASE_EMPTY' THEN RAISE EXCEPTION '9: %', code; END IF;

  -- 10. An import never writes a reviewer row.
  SELECT to_jsonb(k) INTO before_row FROM public.kb_recommendations k WHERE k.id = own;
  j := public.import_kb_batch('nlem_2022', 'zz1', jsonb_build_array(base || jsonb_build_object('source_ref', before_row->>'source_ref')));
  IF j->'rejected'->0->>'reason' IS DISTINCT FROM 'SOURCE_REF_TAKEN'
     OR (SELECT to_jsonb(k) FROM public.kb_recommendations k WHERE k.id = own) IS DISTINCT FROM before_row THEN
    RAISE EXCEPTION '10: %', j;
  END IF;

  -- 11. A corrected file under the label of a finished release: a changed text clears the approval, a missing row and an
  -- unreadable row are retired, an unchanged row keeps its approval.
  INSERT INTO public.kb_sources (code, title, publisher, licence, attribution, commercial_use_ok)
  VALUES ('zzkb_re', 'Zzkb reload', 'Zzkb', 'none', 'Zzkb', true);
  j := public.import_kb_batch('zzkb_re', 'zz1', (SELECT jsonb_agg(base || jsonb_build_object('source_ref', 'zz-' || g,
         'condition_code', 'zzc' || g, 'condition_label', 'Zzkb text ' || g)) FROM generate_series(1, 4) AS g));
  IF j->>'inserted' <> '4' THEN RAISE EXCEPTION '11: first load %', j; END IF;
  PERFORM public.finish_kb_release('zzkb_re', 'zz1', sha);
  FOR c IN SELECT id FROM public.kb_recommendations WHERE source = 'zzkb_re' LOOP
    PERFORM public.kb_save_recommendation(c.id, '{"reviewer_schedule":"none"}');
    PERFORM public.kb_approve_recommendation(c.id, 'Zz', NULL, '2026-01-01', 2);
    PERFORM public.kb_set_recommendation_enabled(c.id, true);
  END LOOP;
  j := public.import_kb_batch('zzkb_re', 'zz1', jsonb_build_array(
    base || '{"source_ref":"zz-1","condition_code":"zzc1","condition_label":"Zzkb corrected"}',
    base || '{"source_ref":"zz-3","condition_code":"zzc3","condition_label":"Zzkb text 3"}',
    base || '{"source_ref":"zz-4","condition_code":"zzc4","condition_label":"Zzkb text 4","medicine":""}',
    base || '{"source_ref":"zz-5","condition_code":"zzc1","condition_label":"Zzkb second text"}'));
  IF j IS DISTINCT FROM '{"inserted":0,"updated":1,"unchanged":1,"rejected":[{"source_ref":"zz-4","reason":"MEDICINE"},
       {"source_ref":"zz-5","reason":"CONDITION_CONFLICT"}]}'::jsonb THEN RAISE EXCEPTION '11: reload %', j; END IF;
  j := public.finish_kb_release('zzkb_re', 'zz1', repeat('b', 64));
  IF j IS DISTINCT FROM '{"inserted":0,"updated":1,"unchanged":1,"retired":2}'::jsonb THEN RAISE EXCEPTION '11: finish %', j; END IF;
  IF (SELECT string_agg(concat_ws(':', source_ref, is_active, enabled, reviewed_by IS NOT NULL), ',' ORDER BY source_ref)
        FROM public.kb_recommendations WHERE source = 'zzkb_re')
     IS DISTINCT FROM 'zz-1:t:f:f,zz-2:f:f:t,zz-3:t:t:t,zz-4:f:f:t' THEN
    RAISE EXCEPTION '11: rows %', (SELECT jsonb_agg(to_jsonb(k)) FROM public.kb_recommendations k WHERE k.source = 'zzkb_re');
  END IF;
  IF (SELECT label FROM public.kb_conditions WHERE source = 'zzkb_re' AND source_code = 'zzc1') <> 'Zzkb corrected' THEN
    RAISE EXCEPTION '11: the old text stayed';
  END IF;
  -- Finishing an older release by mistake retires nothing the newer one listed.
  PERFORM public.import_kb_batch('zzkb_re', 'zz2', jsonb_build_array(
    base || '{"source_ref":"zz-3","condition_code":"zzc3","condition_label":"Zzkb text 3"}'));
  PERFORM public.finish_kb_release('zzkb_re', 'zz2', sha);
  code := NULL;
  BEGIN PERFORM public.finish_kb_release('zzkb_re', 'zz1', sha); EXCEPTION WHEN check_violation THEN code := SQLERRM; END;
  IF code IS DISTINCT FROM 'RELEASE_EMPTY'
     OR (SELECT string_agg(source_ref, ',') FROM public.kb_recommendations WHERE source = 'zzkb_re' AND enabled) IS DISTINCT FROM 'zz-3' THEN
    RAISE EXCEPTION '11: older release gave %', code;
  END IF;

  -- 12. 1,000 rows are accepted.
  SELECT jsonb_agg(base || jsonb_build_object('source_ref', 'zz-n' || g, 'condition_code', 'zzn', 'condition_label', 'Zzkb many')) INTO j
    FROM generate_series(1, 1000) AS g;
  j := public.import_kb_batch('zzkb_src', 'zz5', j);
  IF j->>'inserted' <> '1000' THEN RAISE EXCEPTION '12: %', left(j::text, 300); END IF;
END $$;
SELECT 'pass' AS result;
ROLLBACK;

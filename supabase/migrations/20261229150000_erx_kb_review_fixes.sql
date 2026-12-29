-- Fixes from review of the guideline suggestions: typo matching can no longer reach a different condition, names
-- containing "and" or "/" match, negated and history phrases are not matched, a drug-list X/NDPS always excludes, a
-- reviewer row keeps its duplicate protection after its citation is edited, and the review page can name a linked drug.
-- get_rx_kb_suggestions is the previous definition with only the schedule CASE changed.
SET LOCAL lock_timeout = '5s';

-- Edits (insert, delete, replace, swap of neighbours) to turn one text into the other.
CREATE OR REPLACE FUNCTION public.kb_edit_distance(_a text, _b text)
RETURNS int
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $$
DECLARE
  la int := char_length(_a); lb int := char_length(_b);
  older int[]; prev int[]; cur int[]; cost int;
BEGIN
  prev := ARRAY(SELECT g FROM generate_series(0, lb) g);
  FOR i IN 1..la LOOP
    cur := ARRAY[i];
    FOR j IN 1..lb LOOP
      cost := CASE WHEN substr(_a, i, 1) = substr(_b, j, 1) THEN 0 ELSE 1 END;
      cur := cur || LEAST(cur[j] + 1, prev[j + 1] + 1, prev[j] + cost);
      IF i > 1 AND j > 1 AND substr(_a, i, 1) = substr(_b, j - 1, 1) AND substr(_a, i - 1, 1) = substr(_b, j, 1) THEN
        cur[j + 1] := LEAST(cur[j + 1], older[j - 1] + 1);
      END IF;
    END LOOP;
    older := prev; prev := cur;
  END LOOP;
  RETURN prev[lb + 1];
END;
$$;

-- A spelling slip of the same word, not another diagnosis: one edit (two from 12 letters), same first letter, and
-- never across prefixes that reverse the meaning.
CREATE OR REPLACE FUNCTION public.kb_is_typo(_typed text, _term text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN char_length(_typed) < 4 OR abs(char_length(_typed) - char_length(_term)) > 2 OR left(_typed, 1) <> left(_term, 1) THEN false
    WHEN (_typed ~ '(^| )hyper') <> (_term ~ '(^| )hyper') OR (_typed ~ '(^| )hypo') <> (_term ~ '(^| )hypo')
      OR (_typed ~ '(^| )macro') <> (_term ~ '(^| )macro') OR (_typed ~ '(^| )micro') <> (_term ~ '(^| )micro') THEN false
    ELSE public.kb_edit_distance(_typed, _term) <= CASE WHEN char_length(_term) >= 12 THEN 2 ELSE 1 END
  END
$$;

-- The whole text and up to 3 parts of it are matched. A part that denies or only recalls a condition matches nothing
-- beyond the exact words. Typo matching applies only to a part that nothing else matched.
CREATE OR REPLACE FUNCTION public.kb_match_parts(_doctor uuid, _typed text)
RETURNS TABLE(condition_id uuid, matched_term text, how text, score numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH said AS (
    SELECT regexp_replace(regexp_replace(left(COALESCE(_typed, ''), 300), '\mh\s*/\s*o\M', 'history of ', 'gi'),
             '\mr\s*/\s*o\M', 'rule out ', 'gi') AS t
  ), raw AS (
    SELECT public.kb_term_key(said.t) AS k, 0::bigint AS n FROM said
    UNION ALL
    (SELECT public.kb_term_key(p.txt), p.n
       FROM said, regexp_split_to_table(said.t, '[,;+/]|\s+and\s+') WITH ORDINALITY AS p(txt, n)
      WHERE char_length(public.kb_term_key(p.txt)) >= 2
      ORDER BY p.n
      LIMIT 3)
  ), part AS (
    SELECT DISTINCT raw.k,
           raw.k ~ '(^| )(no|not|without|denies|family history|history of|past history|rule out|nahi|nahin)( |$)' AS doubtful
      FROM raw WHERE char_length(raw.k) >= 2
  ), term AS (
    SELECT t.condition_id, t.term, t.term_key
      FROM public.kb_condition_terms t
     WHERE t.enabled AND public.kb_condition_live(t.condition_id)
  ), sure AS (
    SELECT part.k, t.condition_id, t.term, 'exact'::text AS how, 1.0::numeric AS score, 1 AS tier
      FROM part JOIN term t ON t.term_key = part.k
    UNION ALL
    SELECT part.k, t.condition_id, t.term, 'term', 0.95, 2
      FROM part JOIN term t
        ON NOT part.doubtful AND char_length(t.term_key) >= 3 AND strpos(' ' || part.k || ' ', ' ' || t.term_key || ' ') > 0
    UNION ALL
    SELECT part.k, l.condition_id, l.term_key, 'clinic', 0.9, 3
      FROM part JOIN public.kb_clinic_term_links l
        ON l.doctor_id = _doctor AND public.kb_condition_live(l.condition_id)
       AND (l.term_key = part.k OR (NOT part.doubtful AND strpos(' ' || part.k || ' ', ' ' || l.term_key || ' ') > 0))
  ), hit AS (
    SELECT sure.condition_id, sure.term, sure.how, sure.score, sure.tier FROM sure
    UNION ALL
    SELECT t.condition_id, t.term, 'fuzzy', 0.6, 4
      FROM part JOIN term t ON NOT part.doubtful AND public.kb_is_typo(part.k, t.term_key)
     WHERE NOT EXISTS (SELECT 1 FROM sure WHERE strpos(' ' || sure.k || ' ', ' ' || part.k || ' ') > 0
                                             OR strpos(' ' || part.k || ' ', ' ' || sure.k || ' ') > 0)
  )
  SELECT DISTINCT ON (h.condition_id) h.condition_id, h.term, h.how, h.score
    FROM hit h
   ORDER BY h.condition_id, h.tier, h.term
$$;

CREATE OR REPLACE FUNCTION public.get_rx_kb_suggestions(
  _practitioner_id uuid, _diagnosis text, _patient_id uuid, _consult_mode text DEFAULT NULL,
  _medicines jsonb DEFAULT '[]'::jsonb, _limit int DEFAULT 5)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clinic uuid := public.kb_caller_clinic();
  v_current jsonb := CASE WHEN jsonb_typeof(_medicines) = 'array' THEN _medicines ELSE '[]'::jsonb END;
  v_line int;
  v_cap int := LEAST(GREATEST(COALESCE(_limit, 5), 0), 5);
  v_have text[];
  v_patient record;
  v_full boolean;
  v_items jsonb := '[]'::jsonb;
  v_count int := 0;
  v_hidden int := 0;
  v_matched jsonb;
  v_not_checked text[] := '{}';
  v_check jsonb;
  v_warnings jsonb;
  v_block boolean;
  c record;
BEGIN
  IF v_clinic IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); END IF;
  IF NOT public.clinic_kb_suggestions_enabled(v_clinic) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FEATURE_OFF');
  END IF;
  SELECT p.age, lower(COALESCE(p.gender, '')) AS gender, f.pregnancy, f.kidney
    INTO v_patient
    FROM public.patients p
    LEFT JOIN public.patient_clinical_flags f ON f.patient_id = p.id AND f.doctor_id = p.doctor_id
   WHERE p.id = _patient_id AND p.doctor_id = v_clinic;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'PATIENT_REQUIRED'); END IF;
  IF jsonb_array_length(v_current) > 49 THEN RETURN jsonb_build_object('ok', false, 'error', 'PAYLOAD_INVALID'); END IF;
  v_line := jsonb_array_length(v_current);

  -- Same rule as the safety check for who may read allergy facts.
  v_full := COALESCE(
    v_uid = v_clinic
    OR EXISTS (SELECT 1 FROM public.staff_members s
                WHERE s.id = v_uid AND s.doctor_id = v_clinic AND s.status = 'active' AND s.role = 'doctor')
    OR COALESCE(public.staff_has_permission(v_uid, 'patients.medical_records'), false), false);

  IF v_patient.age IS NULL THEN v_not_checked := array_append(v_not_checked, 'age'); END IF;
  IF v_patient.gender <> 'male' AND COALESCE(v_patient.age BETWEEN 12 AND 50, true)
     AND COALESCE(v_patient.pregnancy, 'unknown') = 'unknown' THEN
    v_not_checked := array_append(v_not_checked, 'pregnancy');
  END IF;
  IF COALESCE(v_patient.kidney, 'unknown') = 'unknown' THEN v_not_checked := array_append(v_not_checked, 'kidney'); END IF;
  IF v_full AND NOT EXISTS (SELECT 1 FROM public.patient_allergies a WHERE a.patient_id = _patient_id AND a.doctor_id = v_clinic AND a.is_active AND a.deleted_at IS NULL) THEN
    v_not_checked := array_append(v_not_checked, 'allergies');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('condition_id', m.condition_id, 'condition', k.label,
                  'term', m.matched_term, 'how', m.how) ORDER BY m.score DESC, k.label), '[]'::jsonb)
    INTO v_matched
    FROM public.kb_match_parts(v_clinic, _diagnosis) m
    JOIN public.kb_conditions k ON k.id = m.condition_id;

  -- What is already written is not offered again.
  SELECT COALESCE(array_agg(public.erx_ingredient_key(t.txt)), '{}') INTO v_have
    FROM jsonb_array_elements(v_current) AS l(item),
         LATERAL unnest(ARRAY[l.item->>'generic', l.item->>'name']) AS t(txt)
   WHERE btrim(COALESCE(t.txt, '')) <> '';

  FOR c IN
    WITH found AS (
      SELECT r.*, k.label AS condition_label, m.score,
             CASE m.how WHEN 'exact' THEN 1 WHEN 'term' THEN 2 WHEN 'clinic' THEN 3 ELSE 4 END AS tier,
             CASE WHEN d.schedule_known AND d.schedule_class IN ('x', 'ndps') THEN d.schedule_class
                  WHEN r.reviewer_schedule NOT IN ('unknown', 'unchecked') THEN r.reviewer_schedule
                  WHEN d.schedule_known THEN d.schedule_class ELSE 'unknown' END AS schedule,
             (SELECT count(*) FROM public.erx_events e
               WHERE e.doctor_id = v_clinic AND e.kind = 'suggestion_rejected' AND e.ref->>'rec_id' = r.id::text
                 AND e.created_at >= now() - interval '180 days') AS dismissed
        FROM public.kb_match_parts(v_clinic, _diagnosis) m
        JOIN public.kb_conditions k ON k.id = m.condition_id
        JOIN public.kb_recommendations r ON r.condition_id = k.id AND r.enabled AND r.is_active
        LEFT JOIN public.drug_master d ON d.id = r.drug_id
    ), ranked AS (
      SELECT f.*, row_number() OVER (PARTITION BY f.generic_key ORDER BY
               (f.dismissed >= 3), f.tier, f.score DESC, (f.india_note IS NULL), COALESCE(f.list_type = 'complementary', false),
               f.medicine, f.id) AS rn
        FROM found f
       -- Schedule X and NDPS are never offered, by the reviewer's schedule or the drug list's.
       WHERE NOT EXISTS (SELECT 1 FROM found x WHERE x.generic_key = f.generic_key AND x.schedule IN ('x', 'ndps'))
         AND NOT f.generic_key = ANY (v_have)
    )
    SELECT x.*, s.title, s.attribution, s.code AS source_code_name
      FROM ranked x JOIN public.kb_sources s ON s.code = x.source
     WHERE x.rn = 1
     ORDER BY (x.dismissed >= 3), x.tier, x.score DESC, (x.india_note IS NULL), COALESCE(x.list_type = 'complementary', false),
              CASE x.aware_group WHEN 'access' THEN 1 WHEN 'watch' THEN 2 WHEN 'reserve' THEN 3 ELSE 4 END, x.medicine, x.id
     LIMIT 12
  LOOP
    EXIT WHEN v_count >= v_cap;
    v_check := public.check_prescription_safety(v_clinic, _patient_id,
      v_current || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'name', c.medicine, 'generic', c.medicine, 'drug_id', c.drug_id))),
      _consult_mode);
    -- Fail closed: what could not be checked is not offered.
    IF NOT COALESCE((v_check->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object('ok', false, 'error', COALESCE(v_check->>'error', 'CHECK_FAILED'));
    END IF;

    WITH alert AS (
      SELECT a.item->>'tier' AS tier, a.item->>'code' AS code, a.item->>'message' AS message, a.item->>'rule_id' AS rule_id
        FROM jsonb_array_elements(v_check->'alerts') AS a(item)
       WHERE (a.item->>'line')::int = v_line
      UNION ALL
      -- The drug list may not know the schedule the reviewer recorded, so the policy is also applied from that.
      SELECT r.severity, 'SCHEDULE_POLICY', c.medicine || ' is Schedule ' || upper(c.schedule) || ': ' || r.name, r.id::text
        FROM public.erx_rules r
       WHERE r.enabled AND r.kind = 'schedule_policy' AND r.params->'schedules' ? c.schedule
         AND r.params->'consult_modes' ? _consult_mode
         AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_check->'alerts') AS a(item)
                          WHERE (a.item->>'line')::int = v_line AND a.item->>'rule_id' = r.id::text)
    )
    SELECT COALESCE(bool_or(tier = 'block'), false),
           COALESCE(jsonb_agg(jsonb_build_object('tier', tier, 'code', code, 'message', message)) FILTER (WHERE tier <> 'block'), '[]'::jsonb)
      INTO v_block, v_warnings
      FROM alert;

    IF v_block THEN
      v_hidden := v_hidden + 1;
      CONTINUE;
    END IF;
    v_count := v_count + 1;
    v_items := v_items || jsonb_build_object(
      'rec_id', c.id, 'medicine', c.medicine, 'generic_key', c.generic_key, 'drug_id', c.drug_id,
      'condition', c.condition_label, 'list_type', c.list_type, 'children_list', c.children_list,
      'aware_group', c.aware_group, 'restrictions', c.restrictions, 'schedule', c.schedule, 'warnings', v_warnings,
      'source', jsonb_build_object('code', c.source_code_name, 'title', c.title, 'attribution', c.attribution,
                                   'release', NULLIF(c.release, 'reviewer')),
      'reviewed_on', c.reviewed_on, 'reviewer', c.reviewed_by, 'india_note', c.india_note, 'citation', c.citation);
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'matched', v_matched, 'items', v_items,
    'hidden_for_patient', v_hidden, 'not_checked', to_jsonb(v_not_checked));
END;
$$;

-- A reviewer row's reference is built from its citation, so it follows the citation.
CREATE OR REPLACE FUNCTION public.kb_recommendations_reref()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  NEW.source_ref := 'r:' || md5(NEW.condition_id || '|' || public.erx_ingredient_key(NEW.medicine) || '|' || public.kb_term_key(NEW.citation));
  IF EXISTS (SELECT 1 FROM public.kb_recommendations k WHERE k.source = NEW.source AND k.source_ref = NEW.source_ref AND k.id <> NEW.id) THEN
    RAISE EXCEPTION 'DUPLICATE_ROW' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_kb_recommendations_reref
  BEFORE UPDATE OF citation ON public.kb_recommendations
  FOR EACH ROW WHEN (NEW.origin = 'reviewer' AND NEW.citation IS DISTINCT FROM OLD.citation)
  EXECUTE FUNCTION public.kb_recommendations_reref();

-- Names the drug-list entry a row is linked to, for the reviewer (search_drug_master refuses the platform owner).
CREATE OR REPLACE FUNCTION public.kb_get_drug(_id uuid)
RETURNS TABLE(id uuid, generic_name text, strength text, form text, schedule_class text, schedule_known boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT public.kb_is_platform_viewer() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  RETURN QUERY SELECT m.id, m.generic_name, m.strength, m.form, m.schedule_class, m.schedule_known FROM public.drug_master m WHERE m.id = _id;
END;
$$;

REVOKE ALL ON FUNCTION public.kb_edit_distance(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kb_is_typo(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kb_recommendations_reref() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kb_get_drug(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kb_get_drug(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

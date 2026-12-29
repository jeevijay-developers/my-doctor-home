-- Guideline suggestions: matching a typed diagnosis to reviewed conditions, the clinic-facing suggestion call, a
-- clinic's own wording links and the owner's coverage number. Additive only; check_prescription_safety is called,
-- never changed. Checks: supabase/tests/erx-kb/04_matching.sql, 05_suggestions.sql
SET LOCAL lock_timeout = '5s';

-- ---- who is asking (internal) ------------------------------------------------------------------
-- The caller's clinic, when the caller may write or read its prescriptions; otherwise NULL.
CREATE OR REPLACE FUNCTION public.kb_caller_clinic()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN public.staff_doctor_id(auth.uid()) IS NOT NULL THEN
      CASE WHEN COALESCE(public.staff_has_permission(auth.uid(), 'prescriptions.view')
                         OR public.staff_has_permission(auth.uid(), 'prescriptions.create'), false)
           THEN public.staff_doctor_id(auth.uid()) END
    WHEN EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid()) THEN auth.uid()
  END
$$;

CREATE OR REPLACE FUNCTION public.kb_is_platform_viewer()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(public.has_role(auth.uid(), 'admin'), false)
      OR COALESCE(public.sa_has_permission(auth.uid(), 'flags.view'), false)
$$;

-- A condition is offered only while it has at least one live row.
CREATE OR REPLACE FUNCTION public.kb_condition_live(_condition_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (SELECT 1 FROM public.kb_conditions c
                   JOIN public.kb_recommendations r ON r.condition_id = c.id
                  WHERE c.id = _condition_id AND c.is_active AND r.enabled AND r.is_active)
$$;

-- ---- matching ---------------------------------------------------------------------------------
-- The typed diagnosis is split into at most 3 parts. Per condition the best way it matched: the same words (1.0),
-- a term as whole words inside the typed text (0.95), this clinic's own wording (0.9), or a close spelling of a
-- reviewed term (trigram word similarity, 0.6 and up, 4 letters or more). Only reviewed, enabled terms count.
CREATE OR REPLACE FUNCTION public.kb_match_parts(_doctor uuid, _typed text)
RETURNS TABLE(condition_id uuid, matched_term text, how text, score numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH part AS (
    SELECT public.kb_term_key(p.txt) AS k
      FROM regexp_split_to_table(left(COALESCE(_typed, ''), 300), '[,;+/]|\s+and\s+') WITH ORDINALITY AS p(txt, n)
     WHERE char_length(public.kb_term_key(p.txt)) >= 2
     ORDER BY p.n
     LIMIT 3
  ), term AS (
    SELECT t.condition_id, t.term, t.term_key
      FROM public.kb_condition_terms t
     WHERE t.enabled
  ), hit AS (
    SELECT t.condition_id, t.term, 'exact'::text AS how, 1.0::numeric AS score, 1 AS tier
      FROM part JOIN term t ON t.term_key = part.k
    UNION ALL
    SELECT t.condition_id, t.term, 'term', 0.95, 2
      FROM part JOIN term t
        ON char_length(t.term_key) >= 3 AND strpos(' ' || part.k || ' ', ' ' || t.term_key || ' ') > 0
    UNION ALL
    SELECT l.condition_id, l.term_key, 'clinic', 0.9, 3
      FROM part JOIN public.kb_clinic_term_links l
        ON l.doctor_id = _doctor AND strpos(' ' || part.k || ' ', ' ' || l.term_key || ' ') > 0
    UNION ALL
    SELECT t.condition_id, t.term, 'fuzzy', round(extensions.word_similarity(t.term_key, part.k)::numeric, 3), 4
      FROM part JOIN term t ON char_length(part.k) >= 4 AND extensions.word_similarity(t.term_key, part.k) >= 0.6
  )
  SELECT DISTINCT ON (h.condition_id) h.condition_id, h.term, h.how, h.score
    FROM hit h
   WHERE public.kb_condition_live(h.condition_id)
   ORDER BY h.condition_id, h.tier, h.score DESC, h.term
$$;

-- _doctor NULL: the platform preview (reviewed terms only, no clinic's wording).
CREATE OR REPLACE FUNCTION public.kb_match_conditions(_doctor uuid, _typed text)
RETURNS TABLE(condition_id uuid, matched_term text, how text, score numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT COALESCE(CASE WHEN _doctor IS NULL THEN public.kb_is_platform_viewer()
                       ELSE public.kb_caller_clinic() = _doctor END, false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  RETURN QUERY SELECT * FROM public.kb_match_parts(_doctor, _typed) m ORDER BY m.score DESC, m.condition_id;
END;
$$;

-- ---- the suggestions ---------------------------------------------------------------------------
-- Guideline medicines for this diagnosis and patient. Every candidate is checked ON ITS OWN against the lines
-- already written (together they would look like one prescription and block each other). Only alerts of the
-- candidate's own line count: a block hides it (counted, never named), the rest travel with it.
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
             CASE WHEN r.reviewer_schedule NOT IN ('unknown', 'unchecked') THEN r.reviewer_schedule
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

-- ---- the clinic's own wording -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kb_list_conditions(_doctor uuid, _query text)
RETURNS TABLE(id uuid, label text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT COALESCE(public.kb_caller_clinic() = _doctor AND public.clinic_kb_suggestions_enabled(_doctor), false) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT k.id, k.label FROM public.kb_conditions k
     WHERE public.kb_condition_live(k.id)
       AND strpos(public.kb_term_key(k.label), public.kb_term_key(left(COALESCE(_query, ''), 100))) > 0
     ORDER BY char_length(k.label), k.label
     LIMIT 20;
END;
$$;

CREATE OR REPLACE FUNCTION public.kb_link_clinic_term(_typed text, _condition_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clinic uuid := public.kb_caller_clinic();
  v_key text := public.kb_term_key(_typed);
BEGIN
  IF v_clinic IS NULL
     OR (v_uid <> v_clinic AND NOT COALESCE(public.staff_has_permission(v_uid, 'prescriptions.create'), false)) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT public.clinic_kb_suggestions_enabled(v_clinic) THEN
    RAISE EXCEPTION 'FEATURE_OFF' USING ERRCODE = 'check_violation';
  END IF;
  IF char_length(v_key) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'INVALID_TERM' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT public.kb_condition_live(_condition_id) THEN
    RAISE EXCEPTION 'CONDITION_NOT_FOUND' USING ERRCODE = 'check_violation';
  END IF;
  IF (SELECT count(*) FROM public.kb_clinic_term_links l WHERE l.doctor_id = v_clinic AND l.term_key <> v_key) >= 200 THEN
    RAISE EXCEPTION 'TOO_MANY_LINKS' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.kb_clinic_term_links (doctor_id, term_key, condition_id, created_by)
  VALUES (v_clinic, v_key, _condition_id, v_uid)
  ON CONFLICT (doctor_id, term_key) DO UPDATE SET condition_id = EXCLUDED.condition_id, created_by = EXCLUDED.created_by;
END;
$$;

CREATE OR REPLACE FUNCTION public.kb_unlink_clinic_term(_term_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clinic uuid := public.kb_caller_clinic();
BEGIN
  IF v_clinic IS NULL
     OR (v_uid <> v_clinic AND NOT COALESCE(public.staff_has_permission(v_uid, 'prescriptions.create'), false)) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  DELETE FROM public.kb_clinic_term_links l WHERE l.doctor_id = v_clinic AND l.term_key = _term_key;
END;
$$;

-- ---- coverage ---------------------------------------------------------------------------------
-- How many prescriptions of the last 90 days have a diagnosis that reviewed wording would find. Numbers only:
-- no diagnosis text leaves the function.
CREATE OR REPLACE FUNCTION public.kb_coverage()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_total bigint;
  v_matched bigint;
BEGIN
  IF NOT public.kb_is_platform_viewer() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  WITH said AS (
    SELECT public.kb_term_key(left(p.diagnosis, 300)) AS k, count(*) AS n
      FROM public.prescriptions p
     WHERE p.date >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 90 AND btrim(COALESCE(p.diagnosis, '')) <> ''
     GROUP BY 1
  ), live AS MATERIALIZED (
    SELECT t.term_key FROM public.kb_condition_terms t WHERE t.enabled AND public.kb_condition_live(t.condition_id)
  )
  SELECT COALESCE(sum(s.n), 0),
         COALESCE(sum(s.n) FILTER (WHERE EXISTS (SELECT 1 FROM live l
                   WHERE strpos(' ' || s.k || ' ', ' ' || l.term_key || ' ') > 0)), 0)
    INTO v_total, v_matched
    FROM said s;
  RETURN jsonb_build_object('days', 90, 'total', v_total, 'matched', v_matched);
END;
$$;

-- ---- grants -----------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.kb_caller_clinic() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kb_is_platform_viewer() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kb_condition_live(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kb_match_parts(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kb_match_conditions(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_rx_kb_suggestions(uuid, text, uuid, text, jsonb, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kb_list_conditions(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kb_link_clinic_term(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kb_unlink_clinic_term(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kb_coverage() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kb_match_conditions(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_rx_kb_suggestions(uuid, text, uuid, text, jsonb, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kb_list_conditions(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kb_link_clinic_term(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kb_unlink_clinic_term(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kb_coverage() TO authenticated;

NOTIFY pgrst, 'reload schema';

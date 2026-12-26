-- Prescribing safety rules: the erx_rules table, its superadmin RPCs, the ingredient key shared with the browser,
-- and check_prescription_safety(), which so far evaluates only the schedule policy (teleconsultation limits).
-- Additive only.
--
-- A rule never turns itself on: creating or changing one leaves it disabled and unreviewed, and enabling needs a
-- recorded review. The two schedule policies below are the only exception: they are seeded enabled, not yet reviewed.
SET LOCAL lock_timeout = '5s';

-- ---- ingredient key ---------------------------------------------------------------------------
-- What a medicine text contains, for comparison: "Tab. Paracetamol 500 mg" -> "paracetamol",
-- "Clavulanic acid 125 mg / Amoxicillin" -> "amoxicillin + clavulanic acid".
-- Twin of ingredientKey() in src/lib/rx/safety.ts (and normalizeMedicineName() in src/lib/pharmacy/dispenseMatch.ts):
-- change both together. The shared case table in supabase/tests/erx/10_rules_framework.sql is checked on both sides.
CREATE OR REPLACE FUNCTION public.erx_ingredient_key(_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'public'
AS $$
  WITH plain AS (
    -- \s of the browser, whatever the database locale says about it.
    SELECT btrim(regexp_replace(lower(COALESCE(_text, '')),
      '[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+', ' ', 'g'), ' ') AS t
  ), no_strength AS (
    -- A whole strength with what it is measured in ("125 mg/5 ml", "100 mcg per puff", "1% w/w"). It goes before the
    -- split on "/", or the unit underneath would count as another ingredient.
    SELECT t, regexp_replace(t,
      '(?<![a-z0-9_])[0-9][0-9,]*(?:\.[0-9]+)?[ -]*(?:(?:million|lakh|lac) +)?'
      || '(?:%(?: *\(?[wv] */ *[wv]\)?)?|[wv] */ *[wv]|mg|mcg|[\u00b5\u03bcu]g|ng|gm?|ml|i\.?u\.?|units?|u|meq|mmol|puffs?|doses?|actuations?)(?![a-z0-9])'
      || '(?: *(?:/|(?<![a-z0-9_])per(?![a-z0-9_])) *(?:[0-9]+(?:\.[0-9]+)? *)?'
      || '(?:ml|gm?|kg|hrs?|hours?|day|min|dose|puff|actuation|spray|vial|l(?![ -]*[a-z]))(?![a-z0-9-]))*',
      ' ', 'g') AS s
    FROM plain
  ), cleaned AS (
    -- Then insulin "U-100", "60K" (60,000 IU), and "Vitamin B 12", whose number is part of the name.
    SELECT t, regexp_replace(regexp_replace(regexp_replace(s,
      '(?<![a-z0-9_])u[ -]?(?:40|100|200|300|500)(?![a-z0-9_])', ' ', 'g'),
      '(?<![a-z0-9_])[0-9]+(?:\.[0-9]+)?k(?![a-z0-9_])', ' ', 'g'),
      '(?<![a-z0-9_])(vit(?:amin)?\.? *[a-z])[ -]+([0-9]{1,2})(?![a-z0-9_])(?!\.[0-9])', '\1\2', 'g') AS s
    FROM no_strength
  ), parts AS (
    SELECT (
      SELECT string_agg(w.word, ' ' ORDER BY w.ord)
        FROM regexp_split_to_table(
               regexp_replace(regexp_replace(p.part, '([0-9])([a-z])', '\1 \2', 'g'), '[^a-z0-9]+', ' ', 'g'), ' '
             ) WITH ORDINALITY AS w(word, ord)
       WHERE w.word <> '' AND w.word !~ '^[0-9]+$'
         AND w.word NOT IN (
           'tab', 'tabs', 'tablet', 'tablets', 'cap', 'caps', 'capsule', 'capsules', 'syrup', 'syp', 'susp',
           'suspension', 'inj', 'injection', 'drops', 'drop', 'cream', 'ointment', 'oint', 'gel', 'lotion',
           'powder', 'sachet', 'spray', 'solution', 'sol', 'tb', 'cp', 'mg', 'mcg', 'ml', 'gm', 'g', 'iu')
    ) AS k
      FROM cleaned,
           regexp_split_to_table(cleaned.s, '[+/&,]|(?<![a-z0-9_])(?:and|with)(?![a-z0-9_])') AS p(part)
  )
  -- A name in another script has no letters left: it is compared as written.
  SELECT COALESCE((SELECT string_agg(k, ' + ' ORDER BY k COLLATE "C") FROM parts WHERE k <> ''), (SELECT t FROM plain))
$$;

-- ---- table ------------------------------------------------------------------------------------
CREATE TABLE public.erx_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('schedule_policy','allergy_class','interaction','dose_limit','banned_combo','pregnancy','kidney','elderly')),
  name text NOT NULL,
  params jsonb NOT NULL,
  severity text NOT NULL CHECK (severity IN ('block','warn','info')),
  source text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  reviewed_by text,
  reviewed_on date,
  notes text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_erx_rules_kind_name ON public.erx_rules (kind, name);

CREATE TRIGGER update_erx_rules_updated_at
  BEFORE UPDATE ON public.erx_rules
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Read-only to superadmins (the grant is needed for the policy to apply); every write goes through the RPCs below.
ALTER TABLE public.erx_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erx_rules FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.erx_rules TO authenticated;
CREATE POLICY "Admins read the prescribing rules" ON public.erx_rules
  FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin')));

-- ---- shape of params --------------------------------------------------------------------------
-- A JSON string that is not blank and has at most 120 characters.
CREATE OR REPLACE FUNCTION public.erx_rule_text_valid(_v jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT COALESCE(jsonb_typeof(_v) = 'string' AND btrim(_v #>> '{}') <> '' AND char_length(_v #>> '{}') <= 120, false)
$$;

-- A JSON array of 1 to 100 such strings, optionally only from _allowed.
CREATE OR REPLACE FUNCTION public.erx_rule_list_valid(_v jsonb, _allowed text[] DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE WHEN jsonb_typeof(_v) = 'array' THEN
    jsonb_array_length(_v) BETWEEN 1 AND 100
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(_v) AS e(item)
       WHERE NOT public.erx_rule_text_valid(e.item)
          OR (_allowed IS NOT NULL AND NOT (e.item #>> '{}') = ANY (_allowed)))
  ELSE false END
$$;

-- Unknown keys are refused, so a misspelt optional limit cannot be stored and then silently ignored.
CREATE OR REPLACE FUNCTION public.erx_rule_params_valid(_kind text, _params jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $$
DECLARE
  v_keys text[];
  k text;
BEGIN
  IF jsonb_typeof(_params) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  v_keys := CASE _kind
    WHEN 'schedule_policy' THEN ARRAY['schedules', 'consult_modes']
    WHEN 'allergy_class'   THEN ARRAY['label', 'members']
    WHEN 'interaction'     THEN ARRAY['a', 'b', 'note']
    WHEN 'dose_limit'      THEN ARRAY['generic', 'max_daily_mg', 'min_age_years', 'max_age_years']
    WHEN 'banned_combo'    THEN ARRAY['ingredients']
    WHEN 'pregnancy'       THEN ARRAY['generic', 'applies_to']
    WHEN 'kidney'          THEN ARRAY['generic', 'min_stage']
    WHEN 'elderly'         THEN ARRAY['generic', 'min_age']
  END;
  IF v_keys IS NULL OR (_params - v_keys) <> '{}'::jsonb THEN RETURN false; END IF;

  -- Every number that is there is a real one: limits above zero, ages 0 to 150.
  FOREACH k IN ARRAY ARRAY['max_daily_mg', 'min_age_years', 'max_age_years', 'min_age'] LOOP
    IF _params ? k THEN
      IF jsonb_typeof(_params->k) <> 'number' THEN RETURN false; END IF;
      IF (_params->>k)::numeric < 0
         OR (k IN ('max_daily_mg', 'min_age') AND (_params->>k)::numeric = 0)
         OR (k <> 'max_daily_mg' AND (_params->>k)::numeric > 150) THEN RETURN false; END IF;
    END IF;
  END LOOP;
  IF 'generic' = ANY (v_keys) AND NOT public.erx_rule_text_valid(_params->'generic') THEN RETURN false; END IF;

  RETURN COALESCE(CASE _kind
    WHEN 'schedule_policy' THEN
      public.erx_rule_list_valid(_params->'schedules', ARRAY['none', 'h', 'h1', 'x', 'ndps'])
      AND public.erx_rule_list_valid(_params->'consult_modes', ARRAY['in_person', 'video', 'audio', 'chat'])
    WHEN 'allergy_class' THEN
      public.erx_rule_text_valid(_params->'label') AND public.erx_rule_list_valid(_params->'members')
    WHEN 'interaction' THEN
      public.erx_rule_list_valid(_params->'a') AND public.erx_rule_list_valid(_params->'b')
      AND (NOT _params ? 'note' OR public.erx_rule_text_valid(_params->'note'))
    WHEN 'dose_limit' THEN
      _params ? 'max_daily_mg'
      AND COALESCE((_params->>'min_age_years')::numeric <= (_params->>'max_age_years')::numeric, true)
    WHEN 'banned_combo' THEN
      -- Two spellings of one ingredient would ban that ingredient on its own.
      CASE WHEN public.erx_rule_list_valid(_params->'ingredients') THEN
        (SELECT count(DISTINCT public.erx_ingredient_key(i)) >= 2 FROM jsonb_array_elements_text(_params->'ingredients') AS i)
      END
    WHEN 'pregnancy' THEN _params->'applies_to' IN ('"pregnant"'::jsonb, '"lactating"'::jsonb)
    WHEN 'kidney' THEN _params->'min_stage' IN ('"mild"'::jsonb, '"moderate"'::jsonb, '"severe"'::jsonb)
    WHEN 'elderly' THEN _params ? 'min_age'
  END, false);
END;
$$;

-- ---- superadmin RPCs --------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.erx_assert_can_manage_rules()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT COALESCE(public.has_role(auth.uid(), 'admin') OR public.sa_has_permission(auth.uid(), 'flags.manage'), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

-- Creates a rule, or changes the one named by _rule.id. The whole rule is sent (notes may be left out to keep them).
-- Never enables: 'enabled' and 'reviewed_*' in the payload are ignored. A change to anything the reviewer signed off
-- (all but notes) clears the review, disables the rule and bumps its version.
CREATE OR REPLACE FUNCTION public.upsert_erx_rule(_rule jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_kind text; v_name text; v_severity text; v_source text; v_notes text;
  v_params jsonb;
  v_id uuid;
  v_old public.erx_rules;
BEGIN
  PERFORM public.erx_assert_can_manage_rules();
  IF jsonb_typeof(_rule) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  v_kind := _rule->>'kind';
  v_name := btrim(COALESCE(_rule->>'name', ''));
  v_params := _rule->'params';
  v_severity := _rule->>'severity';
  v_source := btrim(COALESCE(_rule->>'source', ''));
  v_notes := NULLIF(btrim(_rule->>'notes'), '');

  IF COALESCE(v_kind NOT IN ('schedule_policy','allergy_class','interaction','dose_limit','banned_combo','pregnancy','kidney','elderly'), true) THEN
    RAISE EXCEPTION 'INVALID_KIND' USING ERRCODE = 'check_violation';
  END IF;
  IF COALESCE(v_severity NOT IN ('block','warn','info'), true) THEN
    RAISE EXCEPTION 'INVALID_SEVERITY' USING ERRCODE = 'check_violation';
  END IF;
  IF char_length(v_name) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'INVALID_NAME' USING ERRCODE = 'check_violation';
  END IF;
  IF v_source = '' THEN
    RAISE EXCEPTION 'SOURCE_REQUIRED' USING ERRCODE = 'check_violation';
  END IF;
  IF char_length(v_source) > 500 OR char_length(v_notes) > 2000 THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT public.erx_rule_params_valid(v_kind, v_params) THEN
    RAISE EXCEPTION 'INVALID_PARAMS' USING ERRCODE = 'check_violation';
  END IF;

  IF _rule->>'id' IS NULL THEN
    INSERT INTO public.erx_rules (kind, name, params, severity, source, notes)
    VALUES (v_kind, v_name, v_params, v_severity, v_source, v_notes)
    RETURNING id INTO v_id;
    RETURN v_id;
  END IF;

  -- Compared as text: an id that is not a uuid is simply not found.
  SELECT * INTO v_old FROM public.erx_rules WHERE id::text = lower(_rule->>'id') FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RULE_NOT_FOUND' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT _rule ? 'notes' THEN v_notes := v_old.notes; END IF;

  IF (v_old.kind, v_old.name, v_old.params, v_old.severity, v_old.source)
     IS DISTINCT FROM (v_kind, v_name, v_params, v_severity, v_source) THEN
    UPDATE public.erx_rules
       SET kind = v_kind, name = v_name, params = v_params, severity = v_severity, source = v_source, notes = v_notes,
           enabled = false, reviewed_by = NULL, reviewed_on = NULL, version = version + 1
     WHERE id = v_old.id;
  ELSIF v_notes IS DISTINCT FROM v_old.notes THEN
    UPDATE public.erx_rules SET notes = v_notes WHERE id = v_old.id;
  END IF;
  RETURN v_old.id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'DUPLICATE_RULE' USING ERRCODE = 'check_violation';
END;
$$;

CREATE OR REPLACE FUNCTION public.set_erx_rule_enabled(_id uuid, _enabled boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_old public.erx_rules;
BEGIN
  PERFORM public.erx_assert_can_manage_rules();
  IF _enabled IS NULL THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO v_old FROM public.erx_rules WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RULE_NOT_FOUND' USING ERRCODE = 'check_violation';
  END IF;
  IF _enabled AND (v_old.reviewed_by IS NULL OR v_old.reviewed_on IS NULL) THEN
    RAISE EXCEPTION 'REVIEW_REQUIRED' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.erx_rules SET enabled = _enabled WHERE id = _id AND enabled <> _enabled;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_erx_rule_reviewed(_id uuid, _reviewer text, _on date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_reviewer text := btrim(COALESCE(_reviewer, ''));
BEGIN
  PERFORM public.erx_assert_can_manage_rules();
  IF char_length(v_reviewer) NOT BETWEEN 1 AND 120
     OR _on IS NULL OR _on > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'INVALID_REVIEW' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.erx_rules SET reviewed_by = v_reviewer, reviewed_on = _on WHERE id = _id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RULE_NOT_FOUND' USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

-- ---- seeds ------------------------------------------------------------------------------------
INSERT INTO public.erx_rules (kind, name, params, severity, source, enabled) VALUES
  ('schedule_policy', 'Schedule X and NDPS drugs are not prescribed by teleconsultation',
   '{"schedules":["x","ndps"],"consult_modes":["video","audio","chat"]}', 'block',
   'Telemedicine Practice Guidelines 2020, as summarised in the e-prescription research report (not yet reviewed by counsel)', true),
  ('schedule_policy', 'Schedule H1 outside an in-person visit needs extra care',
   '{"schedules":["h1"],"consult_modes":["video","audio","chat"]}', 'warn',
   'Telemedicine Practice Guidelines 2020, as summarised in the e-prescription research report (not yet reviewed by counsel)', true),
  ('allergy_class', 'Penicillins',
   '{"label":"Penicillins","members":["penicillin","amoxicillin","ampicillin","cloxacillin","flucloxacillin","piperacillin","amoxicillin clavulanic acid"]}',
   'block', 'starter list, needs clinician review', false)
ON CONFLICT (kind, name) DO NOTHING;

-- ---- the check --------------------------------------------------------------------------------
-- Alerts for the medicine lines as they are being written; it reads only and never stops a save.
-- 'checked.rules' counts the enabled rules of every kind, so the caller can always say how much was checked.
-- A line that is not linked to the drug list has no known schedule and counts as 'none'.
-- _patient_id is for the patient-specific rules (allergies, age, kidney function), which are not evaluated yet.
CREATE OR REPLACE FUNCTION public.check_prescription_safety(
  _doctor_id uuid, _patient_id uuid, _medicines jsonb, _consult_mode text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ranks constant text[] := ARRAY['none', 'h', 'h1', 'x', 'ndps'];
  v_checked jsonb;
  v_alerts jsonb;
BEGIN
  IF NOT COALESCE(
    (v_uid = _doctor_id AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid))
    OR (public.staff_doctor_id(v_uid) = _doctor_id
        AND (COALESCE(public.staff_has_permission(v_uid, 'prescriptions.view'), false)
             OR COALESCE(public.staff_has_permission(v_uid, 'prescriptions.create'), false))),
    false
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  IF NOT COALESCE(public.clinic_erx_enabled(_doctor_id), false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FEATURE_OFF');
  END IF;
  -- An unknown consult mode would match no rule and look like a clean result.
  IF jsonb_typeof(_medicines) IS DISTINCT FROM 'array'
     OR _consult_mode NOT IN ('in_person', 'video', 'audio', 'chat') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PAYLOAD_INVALID');
  END IF;
  IF jsonb_array_length(_medicines) > 50 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PAYLOAD_INVALID');
  END IF;

  SELECT jsonb_build_object(
           'rules', count(*) FILTER (WHERE r.enabled),
           'kinds', (SELECT jsonb_agg(k ORDER BY k) FROM (
                       SELECT e.kind AS k FROM public.erx_rules e WHERE e.enabled UNION SELECT 'schedule') AS kinds),
           'version', COALESCE(floor(extract(epoch FROM max(r.updated_at)))::bigint, 0))
    INTO v_checked
    FROM public.erx_rules r;

  WITH line AS (
    SELECT (m.ord - 1)::int AS idx, left(m.item->>'generic', 300) AS generic, left(m.item->>'name', 300) AS name,
           CASE WHEN m.item->>'drug_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
                THEN (m.item->>'drug_id')::uuid END AS drug_id
      FROM jsonb_array_elements(_medicines) WITH ORDINALITY AS m(item, ord)
     WHERE jsonb_typeof(m.item) = 'object'
  ), med AS (
    SELECT l.idx,
           COALESCE(NULLIF(public.erx_ingredient_key(l.generic), ''),
                    NULLIF(public.erx_ingredient_key(d.generic_name), ''),
                    public.erx_ingredient_key(l.name)) AS ingredient,
           -- The stricter of the drug list and what this clinic recorded on its own stock (retired items too).
           v_ranks[GREATEST(
             COALESCE(array_position(v_ranks, d.schedule_class), 1),
             COALESCE((SELECT max(array_position(v_ranks, i.schedule_class)) FROM public.pharmacy_items i
                        WHERE i.doctor_id = _doctor_id AND i.master_drug_id = l.drug_id), 1))] AS schedule
      FROM line l
      LEFT JOIN public.drug_master d ON d.id = l.drug_id
  ), alert AS (
    SELECT r.severity AS tier, med.idx, r.name AS rule_name, r.id AS rule_id,
           jsonb_build_object(
             'tier', r.severity, 'code', 'SCHEDULE_POLICY', 'line', med.idx,
             'message', med.ingredient || ' is Schedule ' || upper(med.schedule) || ': ' || r.name,
             'source', r.source, 'rule_id', r.id) AS body
      FROM med
      JOIN public.erx_rules r
        ON r.enabled AND r.kind = 'schedule_policy'
       AND r.params->'schedules' ? med.schedule
       AND r.params->'consult_modes' ? _consult_mode
     WHERE med.ingredient <> ''
  )
  SELECT COALESCE(jsonb_agg(a.body ORDER BY array_position(ARRAY['block', 'warn', 'info'], a.tier), a.idx, a.rule_name, a.rule_id),
                  '[]'::jsonb)
    INTO v_alerts
    FROM alert a;

  RETURN jsonb_build_object('ok', true, 'checked', v_checked, 'alerts', v_alerts);
END;
$$;

REVOKE ALL ON FUNCTION public.erx_assert_can_manage_rules() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.erx_ingredient_key(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.erx_rule_text_valid(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.erx_rule_list_valid(jsonb, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.erx_rule_params_valid(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.upsert_erx_rule(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_erx_rule_enabled(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_erx_rule_reviewed(uuid, text, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.check_prescription_safety(uuid, uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.erx_ingredient_key(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.erx_rule_text_valid(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.erx_rule_list_valid(jsonb, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.erx_rule_params_valid(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_erx_rule(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_erx_rule_enabled(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_erx_rule_reviewed(uuid, text, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.check_prescription_safety(uuid, uuid, jsonb, text) TO authenticated;

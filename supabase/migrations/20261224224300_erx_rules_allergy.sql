-- Allergy checks in check_prescription_safety(): a recorded drug allergy blocks the same drug, and reviewed, enabled
-- 'allergy_class' rules extend it to related drugs. The rest of the function is unchanged from
-- 20261224221000_erx_rules_framework.sql. Additive only.
-- Check: supabase/tests/erx/11_allergy.sql
SET LOCAL lock_timeout = '5s';

-- ---- comparing ingredient keys ----------------------------------------------------------------
-- These take keys made by erx_ingredient_key(): ingredients joined by ' + '. Internal helpers.

-- _part is _whole, or stands in it as whole words ('amoxicillin' in 'amoxicillin trihydrate', never in 'xamoxicillin').
-- One or two letters only count when equal: an allergy typed as 'NA' must not match a name that has that word.
CREATE OR REPLACE FUNCTION public.erx_words_within(_part text, _whole text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT _part = _whole OR (char_length(_part) > 2 AND strpos(' ' || _whole || ' ', ' ' || _part || ' ') > 0)
$$;

-- The two have an ingredient in common, whichever is the combination. For the patient's own allergy.
CREATE OR REPLACE FUNCTION public.erx_keys_share_ingredient(_a text, _b text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM unnest(string_to_array(_a, ' + ')) AS a(p), unnest(string_to_array(_b, ' + ')) AS b(p)
     WHERE public.erx_words_within(a.p, b.p) OR public.erx_words_within(b.p, a.p))
$$;

-- One is wholly inside the other. For class members: 'cefixime + clavulanic acid' is not a penicillin only because
-- the list names 'amoxicillin clavulanic acid'.
CREATE OR REPLACE FUNCTION public.erx_keys_match(_a text, _b text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  WITH a AS (SELECT p FROM unnest(string_to_array(_a, ' + ')) AS t(p)),
       b AS (SELECT p FROM unnest(string_to_array(_b, ' + ')) AS t(p))
  SELECT _a <> '' AND _b <> '' AND (
    NOT EXISTS (SELECT 1 FROM a WHERE NOT EXISTS (SELECT 1 FROM b WHERE public.erx_words_within(a.p, b.p)))
    OR NOT EXISTS (SELECT 1 FROM b WHERE NOT EXISTS (SELECT 1 FROM a WHERE public.erx_words_within(b.p, a.p))))
$$;

-- The key without the words that do not say which drug it is, so that 'diclofenac sodium' meets 'diclofenac potassium'
-- and 'penicillin allergy' meets 'penicillin v'. Only for the allergy checks: erx_ingredient_key() and its browser twin
-- keep these words. An ingredient made only of such words stays as it is ('potassium chloride').
CREATE OR REPLACE FUNCTION public.erx_allergy_key(_key text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT COALESCE(string_agg(COALESCE(salt.k, plain.k), ' + ' ORDER BY part.ord), '')
    FROM unnest(string_to_array(_key, ' + ')) WITH ORDINALITY AS part(p, ord),
         -- First how the allergy, the route or the form is described. It goes before the salts, or 'sodium chloride eye'
         -- would be left as 'eye' and match every eye drop.
         LATERAL (SELECT COALESCE(string_agg(w.word, ' ' ORDER BY w.ord), part.p) AS k
                    FROM unnest(string_to_array(part.p, ' ')) WITH ORDINALITY AS w(word, ord)
                   WHERE w.word <> ALL (ARRAY[
                     'allergy', 'allergies', 'allergic', 'reaction', 'reactions', 'hypersensitivity', 'hypersensitive',
                     'sensitivity', 'sensitive', 'intolerance', 'intolerant', 'to', 'of', 'for', 'in', 'the', 'history',
                     'known', 'suspected', 'severe', 'mild', 'moderate', 'group', 'class', 'family', 'drug', 'drugs',
                     'medicine', 'medicines', 'medication', 'medications', 'antibiotic', 'antibiotics',
                     'eye', 'ear', 'nasal', 'nose', 'oral', 'mouth', 'topical', 'ophthalmic', 'otic', 'vaginal', 'rectal',
                     'iv', 'im', 'infusion', 'vial', 'ampoule', 'liquid', 'elixir', 'granules', 'lozenge', 'lozenges',
                     'inhaler', 'respules', 'patch', 'enema', 'suppository', 'wash', 'mouthwash', 'gargle', 'paste', 'foam',
                     'sterile', 'compound', 'chewable', 'dispersible', 'effervescent', 'coated', 'film', 'enteric',
                     'extended', 'sustained', 'prolonged', 'controlled', 'modified', 'delayed', 'release',
                     'paediatric', 'pediatric', 'junior', 'kid', 'kids', 'adult', 'forte', 'ds', 'dt', 'od',
                     'sr', 'xr', 'er', 'cr', 'mr', 'xl', 'ip', 'bp', 'usp'])) AS plain,
         -- Then the salt.
         LATERAL (SELECT string_agg(w.word, ' ' ORDER BY w.ord) AS k
                    FROM unnest(string_to_array(plain.k, ' ')) WITH ORDINALITY AS w(word, ord)
                   WHERE w.word <> ALL (ARRAY[
                     'sodium', 'disodium', 'na', 'potassium', 'calcium', 'magnesium', 'zinc', 'hydrogen', 'dihydrogen',
                     'hydrochloride', 'dihydrochloride', 'hcl', 'hydrobromide', 'hbr', 'chloride', 'bromide', 'iodide',
                     'sulfate', 'sulphate', 'bisulfate', 'bisulphate', 'phosphate', 'nitrate', 'carbonate', 'bicarbonate',
                     'hydroxide', 'oxide', 'peroxide', 'acetate', 'citrate', 'lactate', 'gluconate', 'maleate', 'fumarate',
                     'succinate', 'tartrate', 'bitartrate', 'mesylate', 'mesilate', 'besylate', 'besilate', 'tosylate',
                     'benzoate', 'propionate', 'dipropionate', 'valerate', 'furoate', 'pamoate', 'embonate',
                     'axetil', 'proxetil', 'medoxomil', 'acid', 'monobasic', 'dibasic', 'tribasic',
                     'anhydrous', 'hydrate', 'hemihydrate', 'monohydrate', 'dihydrate', 'trihydrate'])) AS salt
$$;

-- ---- the check --------------------------------------------------------------------------------
-- Alerts for the medicine lines as they are being written; it reads only and never stops a save.
-- 'checked.rules' counts the enabled rules of every kind, so the caller can always say how much was checked.
-- 'checked.kinds' names 'allergy' only when the allergies were really looked at: a patient of this clinic was given.
-- A line that is not linked to the drug list has no known schedule and counts as 'none'.
-- The allergy alerts deliberately ignore the clinic's 'treating doctors only' visibility: a doctor about to prescribe
-- must be warned even when a colleague recorded the allergy.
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
  v_own_patient boolean;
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

  v_own_patient := EXISTS (SELECT 1 FROM public.patients p WHERE p.id = _patient_id AND p.doctor_id = _doctor_id);

  SELECT jsonb_build_object(
           'rules', count(*) FILTER (WHERE r.enabled),
           'kinds', (SELECT jsonb_agg(k ORDER BY k) FROM (
                       SELECT e.kind AS k FROM public.erx_rules e WHERE e.enabled
                       UNION SELECT 'schedule'
                       UNION SELECT 'allergy' WHERE v_own_patient) AS kinds),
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
    SELECT l.idx, l.drug_id,
           -- Everything known about what the line contains, for the allergy checks: a brand or a combination may be
           -- recorded in only one of these. Each is kept as written and without its salt.
           ARRAY(SELECT DISTINCT k.key
                   FROM unnest(ARRAY[l.generic, d.generic_name, d.composition, d.brand_name, l.name]) AS t(txt),
                        LATERAL public.erx_ingredient_key(t.txt) AS i(key),
                        LATERAL (VALUES (i.key), (public.erx_allergy_key(i.key))) AS k(key)
                  WHERE k.key <> '') AS keys,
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
  ), allergy AS (
    -- The allergy row carries its own doctor_id, and a clinic can write any patient_id there: both must be this clinic.
    SELECT a.id, a.drug_id, a.allergy_name AS name,
           'Patient has a recorded allergy to ' || left(btrim(a.allergy_name), 120)
             || ' (' || concat_ws(', ', a.severity::text, NULLIF(left(btrim(a.reaction), 200), '')) || ')' AS label,
           -- The same fields of the linked drug as for a line, or an allergy would miss what a line would show.
           ARRAY(SELECT DISTINCT k.key
                   FROM unnest(ARRAY[left(a.allergy_name, 300), d.generic_name, d.composition, d.brand_name]) AS t(txt),
                        LATERAL public.erx_ingredient_key(t.txt) AS i(key),
                        LATERAL (VALUES (i.key), (public.erx_allergy_key(i.key))) AS k(key)
                  WHERE k.key <> '') AS keys
      FROM public.patient_allergies a
      LEFT JOIN public.drug_master d ON d.id = a.drug_id
     WHERE v_own_patient AND a.patient_id = _patient_id AND a.doctor_id = _doctor_id
       AND a.allergy_type = 'drug' AND COALESCE(a.is_active, true) AND a.deleted_at IS NULL
  ), direct AS (
    SELECT med.idx, al.id AS allergy_id, al.name, al.label
      FROM med
      JOIN allergy al
        ON al.drug_id = med.drug_id
        OR EXISTS (SELECT 1 FROM unnest(med.keys) AS m(key), unnest(al.keys) AS k(key)
                    WHERE public.erx_keys_share_ingredient(m.key, k.key))
  ), class_rule AS MATERIALIZED (
    -- Label and members are typed by hand ('Sulfa drugs', 'diclofenac sodium'), so they get the same two keys as a
    -- line and an allergy. Materialized: the keys are worked out once per rule, not once per pair compared.
    SELECT r.id, r.name, r.severity, r.source, r.params->>'label' AS label,
           ARRAY(SELECT DISTINCT k.key
                   FROM public.erx_ingredient_key(r.params->>'label') AS i(key),
                        LATERAL (VALUES (i.key), (public.erx_allergy_key(i.key))) AS k(key)
                  WHERE k.key <> '') AS label_keys,
           ARRAY(SELECT DISTINCT k.key
                   FROM jsonb_array_elements_text(r.params->'members') AS t(txt),
                        LATERAL public.erx_ingredient_key(t.txt) AS i(key),
                        LATERAL (VALUES (i.key), (public.erx_allergy_key(i.key))) AS k(key)
                  WHERE k.key <> '') AS members
      FROM public.erx_rules r
     WHERE v_own_patient AND r.enabled AND r.kind = 'allergy_class'
  ), class_hit AS (
    -- Two classes can name the same medicine: one alert per line and allergy, the strictest.
    SELECT DISTINCT ON (med.idx, al.id)
           med.idx, med.ingredient, al.id AS allergy_id, al.label AS allergy_label,
           cr.id AS rule_id, cr.name AS rule_name, cr.severity, cr.source, cr.label AS class_label
      FROM class_rule cr
      JOIN allergy al
        ON EXISTS (SELECT 1 FROM unnest(al.keys) AS k(key), unnest(cr.members || cr.label_keys) AS m(key)
                    WHERE public.erx_keys_match(k.key, m.key))
      JOIN med
        ON EXISTS (SELECT 1 FROM unnest(med.keys) AS k(key), unnest(cr.members) AS m(key)
                    WHERE public.erx_keys_match(k.key, m.key))
     WHERE NOT EXISTS (SELECT 1 FROM direct x WHERE x.idx = med.idx AND x.allergy_id = al.id)
     ORDER BY med.idx, al.id, array_position(ARRAY['block', 'warn', 'info'], cr.severity), cr.name, cr.id
  ), alert AS (
    SELECT 'block' AS tier, x.idx, 1 AS grp, x.name AS rule_name, x.allergy_id AS rule_id,
           jsonb_build_object(
             'tier', 'block', 'code', 'ALLERGY_DIRECT', 'line', x.idx,
             'message', x.label, 'source', 'patient record') AS body
      FROM direct x
    UNION ALL
    SELECT h.severity, h.idx, 2, h.rule_name, h.allergy_id,
           jsonb_build_object(
             'tier', h.severity, 'code', 'ALLERGY_CLASS', 'line', h.idx,
             'message', h.allergy_label || '; ' || h.ingredient || ' belongs to the same group: ' || h.class_label,
             'source', h.source, 'rule_id', h.rule_id)
      FROM class_hit h
    UNION ALL
    SELECT r.severity AS tier, med.idx, 3, r.name AS rule_name, r.id AS rule_id,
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
  SELECT COALESCE(jsonb_agg(a.body ORDER BY array_position(ARRAY['block', 'warn', 'info'], a.tier), a.idx, a.grp, a.rule_name, a.rule_id),
                  '[]'::jsonb)
    INTO v_alerts
    FROM alert a;

  RETURN jsonb_build_object('ok', true, 'checked', v_checked, 'alerts', v_alerts);
END;
$$;

REVOKE ALL ON FUNCTION public.erx_words_within(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.erx_keys_share_ingredient(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.erx_keys_match(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.erx_allergy_key(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_prescription_safety(uuid, uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_prescription_safety(uuid, uuid, jsonb, text) TO authenticated;

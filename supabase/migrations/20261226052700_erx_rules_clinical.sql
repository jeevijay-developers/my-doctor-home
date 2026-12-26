-- Clinical rules in check_prescription_safety(): daily dose limit, interaction, banned combination, pregnancy and
-- breastfeeding, kidney function and age. Schedule policy and allergies are unchanged from
-- 20261224224300_erx_rules_allergy.sql. No rule ships here: each one is written, reviewed and enabled by a superadmin.
-- Additive only.
-- Check: supabase/tests/erx/12_rules_clinical.sql
SET LOCAL lock_timeout = '5s';

-- ---- daily dose of a line ---------------------------------------------------------------------
-- Milligrams a day of one medicine line, or NULL when that is not known: strength ('500 mg', '1 g', '250 mcg') x units
-- per dose x doses a day. The kind of dose is chosen as in doseKind() in src/lib/rx/medicineLine.ts.
-- A strength per volume or of two ingredients ('125 mg/5 ml', '500 mg + 125 mg') is not known. Neither is an amount
-- measured in something the strength does not count ('5 ml', '10 units'); without an amount one dose is one strength.
CREATE OR REPLACE FUNCTION public.erx_line_daily_mg(_line jsonb)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $$
DECLARE
  v jsonb := jsonb_strip_nulls(_line);   -- a null key counts as absent
  v_strength text[] := regexp_match(lower(btrim(left(v->>'strength', 60))), '^([0-9]{1,6}(?:\.[0-9]+)?) *(mg|gm?|mcg|[\u00b5\u03bcu]g)$');
  v_countable boolean := COALESCE(v->>'unit', '') NOT IN ('ml', 'drops', 'units', 'g');
  v_mg numeric;
  v_dose numeric;    -- units per dose
  v_units numeric;   -- units a day
BEGIN
  IF v_strength IS NULL THEN RETURN NULL; END IF;
  v_mg := v_strength[1]::numeric * CASE WHEN v_strength[2] = 'mg' THEN 1 WHEN v_strength[2] IN ('g', 'gm') THEN 1000 ELSE 0.001 END;
  v_dose := CASE WHEN NOT v ? 'dose_amount' THEN 1 WHEN v_countable THEN public.erx_line_num(v->'dose_amount') END;

  IF jsonb_typeof(v->'taper') = 'array' AND v->'taper' <> '[]'::jsonb THEN
    -- The day with the most; a step can have its own amount. Not known when the amount of any step is not.
    SELECT CASE WHEN bool_and(d.dose IS NOT NULL) THEN max(d.times * d.dose) END INTO v_units
      FROM (SELECT COALESCE(public.erx_line_num(t.step->'morning'), 0) + COALESCE(public.erx_line_num(t.step->'afternoon'), 0)
                     + COALESCE(public.erx_line_num(t.step->'evening'), 0) AS times,
                   CASE WHEN NOT t.step ? 'dose_amount' THEN v_dose
                        WHEN v_countable THEN public.erx_line_num(t.step->'dose_amount') END AS dose
              FROM jsonb_array_elements(v->'taper') AS t(step)) AS d;
  ELSIF v->'stat' = 'true'::jsonb THEN
    v_units := v_dose;
  ELSIF v->'sos' = 'true'::jsonb THEN
    v_units := public.erx_line_num(v->'max_per_day') * v_dose;
  ELSIF v ? 'every_hours' THEN
    v_units := 24 / public.erx_line_num(v->'every_hours') * v_dose;
  ELSE
    v_units := (COALESCE(public.erx_line_num(v->'morning'), 0) + COALESCE(public.erx_line_num(v->'afternoon'), 0)
                + COALESCE(public.erx_line_num(v->'evening'), 0)) * v_dose;
  END IF;
  RETURN NULLIF(trim_scale(round(v_mg * v_units, 6)), 0);
END;
$$;
REVOKE ALL ON FUNCTION public.erx_line_daily_mg(jsonb) FROM PUBLIC, anon, authenticated;

-- ---- the check --------------------------------------------------------------------------------
-- Alerts for the medicine lines as they are being written; it reads only and never stops a save.
-- 'checked.rules' counts the enabled rules of every kind, so the caller can always say how much was checked.
-- 'checked.kinds' names 'allergy' only when the allergies were really looked at: a patient of this clinic was given.
-- The other kinds are named when a rule of that kind is enabled. A rule that needs something not recorded (a strength,
-- the patient's age, pregnancy or kidney function) is skipped without a word.
-- A line that is not linked to the drug list has no known schedule and counts as 'none'.
-- The patient's allergies, medicines and clinical flags deliberately ignore the clinic's 'treating doctors only'
-- visibility: a doctor about to prescribe must be warned even when a colleague recorded them.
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
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_age numeric;
  v_pregnant boolean;
  v_lactating boolean;
  v_kidney text;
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

  -- What is known about the patient. Everything stays NULL, and so matches no rule, when it was never recorded.
  SELECT p.age, f.pregnancy = 'yes', f.lactating, f.kidney
    INTO v_age, v_pregnant, v_lactating, v_kidney
    FROM public.patients p
    LEFT JOIN public.patient_clinical_flags f ON f.patient_id = p.id AND f.doctor_id = p.doctor_id
   WHERE p.id = _patient_id AND p.doctor_id = _doctor_id;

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
           public.erx_line_daily_mg(m.item) AS daily_mg,
           CASE WHEN m.item->>'drug_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
                THEN (m.item->>'drug_id')::uuid END AS drug_id
      FROM jsonb_array_elements(_medicines) WITH ORDINALITY AS m(item, ord)
     WHERE jsonb_typeof(m.item) = 'object'
  ), med AS (
    SELECT l.idx, l.drug_id, l.daily_mg,
           -- Everything known about what the line contains, for the allergy and clinical checks: a brand or a combination may be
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
  ), word AS MATERIALIZED (
    -- The medicine names of the clinical rules, compared without their salt like everything else. parts: what a
    -- medicine must contain to be this one (more than one for a name written as 'a + b').
    SELECT DISTINCT r.id AS rule_id, r.kind, t.side, c.core, string_to_array(c.core, ' + ') AS parts
      FROM public.erx_rules r,
           LATERAL (SELECT 'a' AS side, a.txt FROM jsonb_array_elements_text(r.params->'a') AS a(txt)
                    UNION ALL SELECT 'b', b.txt FROM jsonb_array_elements_text(r.params->'b') AS b(txt)
                    UNION ALL SELECT 'x', i.txt FROM jsonb_array_elements_text(r.params->'ingredients') AS i(txt)
                    UNION ALL SELECT 'x', r.params->>'generic') AS t(side, txt),
           LATERAL (SELECT public.erx_allergy_key(public.erx_ingredient_key(t.txt))) AS c(core)
     WHERE r.enabled AND r.kind IN ('dose_limit', 'interaction', 'banned_combo', 'pregnancy', 'kidney', 'elderly')
       AND c.core <> ''
  ), active AS MATERIALIZED (
    -- The patient's active medicines, only needed for the interactions.
    SELECT m.id, btrim(m.medicine_name) AS name, m.end_date, m.prescription_id,
           public.erx_ingredient_key(left(m.medicine_name, 300)) AS key
      FROM public.patient_medications m
     WHERE v_own_patient AND m.patient_id = _patient_id AND m.doctor_id = _doctor_id
       AND m.status = 'active' AND m.deleted_at IS NULL
       AND EXISTS (SELECT 1 FROM word WHERE word.kind = 'interaction')
  ), prescribed AS MATERIALIZED (
    -- A medicine copied from a prescription is listed by its name only, often a brand. The line it came from still
    -- knows the generic and the drug. The line is found by the name that sync_prescription_medications() gave it, so
    -- a row renamed since then is not taken for the old medicine.
    SELECT a.id, t.txt
      FROM active a
      JOIN public.prescriptions rx ON rx.id = a.prescription_id AND rx.doctor_id = _doctor_id,
           LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(rx.medicines) = 'array' THEN rx.medicines ELSE '[]'::jsonb END) AS l(item)
      LEFT JOIN public.drug_master d
        ON d.id = CASE WHEN l.item->>'drug_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN (l.item->>'drug_id')::uuid END,
           LATERAL (SELECT btrim(regexp_replace(l.item->>'name', '\s+', ' ', 'g')) AS name,
                           btrim(regexp_replace(COALESCE(l.item->>'strength', ''), '\s+', ' ', 'g')) AS strength) AS n,
           LATERAL unnest(ARRAY[left(l.item->>'generic', 300), d.generic_name, d.composition, d.brand_name]) AS t(txt)
     WHERE lower(a.name) = lower(btrim(left(
             CASE WHEN n.strength = '' OR right(lower(n.name), length(n.strength) + 1) = ' ' || lower(n.strength)
                  THEN n.name ELSE n.name || ' ' || n.strength END, 500)))
       AND t.txt ~ '\S'
  ), known AS MATERIALIZED (
    SELECT p.id, p.txt FROM prescribed p
    UNION ALL
    -- Typed by hand, or nothing more is known from the line: the drug list may have a brand of exactly this name.
    -- The longest run of letters is looked up first, so that the index on search_text finds the few candidates.
    SELECT a.id, t.txt
      FROM active a,
           LATERAL (SELECT w.m[1] AS run FROM regexp_matches(a.key, '[a-z]+', 'g') AS w(m)
                     ORDER BY char_length(w.m[1]) DESC, w.m[1] LIMIT 1) AS longest
      JOIN public.drug_master d ON d.search_text LIKE '%' || longest.run || '%',
           LATERAL unnest(ARRAY[d.generic_name, d.composition]) AS t(txt)
     WHERE d.brand_name IS NOT NULL AND public.erx_ingredient_key(d.brand_name) = a.key
       AND t.txt ~ '\S'
       AND NOT EXISTS (SELECT 1 FROM prescribed p WHERE p.id = a.id)
  ), listed AS (
    -- Each name once. A prescribed course stays 'active' after its last day, so it still counts, but the alert says
    -- that it has ended.
    SELECT - row_number() OVER (ORDER BY lower(a.name)) AS id, min(a.name) AS name, array_agg(a.id) AS row_ids,
           CASE WHEN bool_and(a.end_date < v_today) THEN max(a.end_date) END AS ended_on
      FROM active a
     GROUP BY lower(a.name)
  ), subject AS MATERIALIZED (
    -- What the names are looked for in: the lines (id = their index) and the patient's medicines (id below zero).
    -- hay holds every key with ' + ' around each ingredient.
    SELECT med.idx::bigint AS id, med.ingredient || ' on this prescription' AS label,
           ' + ' || array_to_string(med.keys, ' + ') || ' + ' AS hay
      FROM med
    UNION ALL
    SELECT l.id, left(l.name, 120) || ' on the patient''s medicine list'
             || COALESCE(' (course ended ' || to_char(l.ended_on, 'DD/MM/YYYY') || ')', ''),
           ' + ' || COALESCE((SELECT string_agg(DISTINCT k.key, ' + ')
                                FROM (SELECT left(l.name, 300)
                                      UNION ALL SELECT known.txt FROM known WHERE known.id = ANY (l.row_ids)) AS t(txt),
                                     LATERAL public.erx_ingredient_key(t.txt) AS i(key),
                                     LATERAL (VALUES (i.key), (public.erx_allergy_key(i.key))) AS k(key)
                               WHERE k.key <> ''), '') || ' + '
      FROM listed l
  ), hit AS MATERIALIZED (
    -- Whole words of one ingredient, as in erx_words_within(): one or two letters only count as a whole ingredient.
    SELECT w.rule_id, w.kind, w.side, w.core, s.id, s.label
      FROM word w
      JOIN subject s
        ON NOT EXISTS (SELECT 1 FROM unnest(w.parts) AS p(part)
                        WHERE strpos(s.hay, ' + ' || p.part || ' + ') = 0
                          AND (char_length(p.part) <= 2 OR strpos(s.hay, ' ' || p.part || ' ') = 0))
  ), dose AS (
    -- Lines of unknown strength add nothing to the sum, so the real dose can only be higher.
    SELECT h.rule_id, h.id, round(sum(med.daily_mg) OVER (PARTITION BY h.rule_id), 6) AS mg
      FROM hit h
      JOIN med ON med.idx = h.id
     WHERE h.kind = 'dose_limit'
  ), partner AS (
    -- The other medicine must match another name of the rule: when both sides list the same drug, taking that drug
    -- again (a refill of what the patient already takes) is not an interaction.
    SELECT DISTINCT x.rule_id, x.id, y.label, y.id < 0 AS from_list
      FROM hit x
      JOIN hit y ON y.rule_id = x.rule_id AND y.id <> x.id AND y.core <> x.core
                AND ((x.side = 'a' AND y.side = 'b') OR (x.side = 'b' AND y.side = 'a'))
     WHERE x.kind = 'interaction' AND x.id >= 0
  ), combo AS (
    -- Every ingredient is somewhere on the prescription, in one line or in several. What the patient already takes
    -- (id below zero) does not count.
    SELECT h.rule_id
      FROM hit h
     WHERE h.kind = 'banned_combo' AND h.id >= 0
     GROUP BY h.rule_id
    HAVING count(DISTINCT h.core) >= 2
       AND count(DISTINCT h.core) = (SELECT count(DISTINCT w.core) FROM word w WHERE w.rule_id = h.rule_id)
  ), clinical AS (
    SELECT r.id AS rule_id, d.id AS idx, 4 AS grp, 'DOSE_LIMIT' AS code,
           (r.params->>'generic') || ': about ' || trim_scale(round(d.mg, 3)) || ' mg a day is above the limit of '
             || trim_scale((r.params->>'max_daily_mg')::numeric) || ' mg' AS txt
      FROM dose d
      JOIN public.erx_rules r ON r.id = d.rule_id
     WHERE d.mg > (r.params->>'max_daily_mg')::numeric
       -- With an unknown age the comparison is NULL: a rule with an age band does not apply.
       AND (NOT r.params ? 'min_age_years' OR v_age >= (r.params->>'min_age_years')::numeric)
       AND (NOT r.params ? 'max_age_years' OR v_age <= (r.params->>'max_age_years')::numeric)
    UNION ALL
    SELECT r.id, p.id, 5, 'INTERACTION',
           med.ingredient || ' interacts with ' || string_agg(p.label, ', ' ORDER BY p.from_list, p.label)
             || COALESCE(': ' || (r.params->>'note'), '')
      FROM partner p
      JOIN med ON med.idx = p.id
      JOIN public.erx_rules r ON r.id = p.rule_id
     GROUP BY r.id, p.id, med.ingredient
    UNION ALL
    SELECT DISTINCT r.id, h.id, 6, 'BANNED_COMBO',
           'Banned combination: ' || (SELECT string_agg(i.txt, ' + ' ORDER BY i.ord)
                                        FROM jsonb_array_elements_text(r.params->'ingredients') WITH ORDINALITY AS i(txt, ord))
      FROM combo c
      JOIN hit h ON h.rule_id = c.rule_id
      JOIN public.erx_rules r ON r.id = c.rule_id
     WHERE h.id >= 0
    UNION ALL
    SELECT r.id, med.idx, 7, 'PREGNANCY',
           med.ingredient || ': the patient is ' || CASE r.params->>'applies_to' WHEN 'pregnant' THEN 'pregnant' ELSE 'breastfeeding' END
      FROM hit h
      JOIN med ON med.idx = h.id
      JOIN public.erx_rules r ON r.id = h.rule_id
     WHERE h.kind = 'pregnancy'
       AND CASE r.params->>'applies_to' WHEN 'pregnant' THEN v_pregnant WHEN 'lactating' THEN v_lactating END
    UNION ALL
    SELECT r.id, med.idx, 8, 'KIDNEY', med.ingredient || ': the patient has ' || v_kidney || ' kidney impairment'
      FROM hit h
      JOIN med ON med.idx = h.id
      JOIN public.erx_rules r ON r.id = h.rule_id
     WHERE h.kind = 'kidney'
       -- 'normal' and 'unknown' have no position, so they match nothing.
       AND array_position(ARRAY['mild', 'moderate', 'severe'], v_kidney)
           >= array_position(ARRAY['mild', 'moderate', 'severe'], r.params->>'min_stage')
    UNION ALL
    SELECT r.id, med.idx, 9, 'ELDERLY', med.ingredient || ': the patient is ' || trim_scale(v_age) || ' years old'
      FROM hit h
      JOIN med ON med.idx = h.id
      JOIN public.erx_rules r ON r.id = h.rule_id
     WHERE h.kind = 'elderly' AND v_age >= (r.params->>'min_age')::numeric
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
    UNION ALL
    SELECT r.severity, c.idx, c.grp, r.name, r.id,
           jsonb_build_object(
             'tier', r.severity, 'code', c.code, 'line', c.idx,
             'message', c.txt || ' (' || r.name || '; source: ' || r.source || ')',
             'source', r.source, 'rule_id', r.id)
      FROM clinical c
      JOIN public.erx_rules r ON r.id = c.rule_id
  )
  SELECT COALESCE(jsonb_agg(a.body ORDER BY array_position(ARRAY['block', 'warn', 'info'], a.tier), a.idx, a.grp, a.rule_name, a.rule_id),
                  '[]'::jsonb)
    INTO v_alerts
    FROM alert a;

  RETURN jsonb_build_object('ok', true, 'checked', v_checked, 'alerts', v_alerts);
END;
$$;

REVOKE ALL ON FUNCTION public.check_prescription_safety(uuid, uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_prescription_safety(uuid, uuid, jsonb, text) TO authenticated;

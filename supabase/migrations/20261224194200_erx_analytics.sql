-- Prescribing analytics: one read-only report over the prescriptions the caller can already see.
-- The report is SECURITY INVOKER on purpose: the row-level security of prescriptions decides which rows
-- count (a login without prescriptions.view gets zeros). Nothing is stored. Additive only.
-- Check: supabase/tests/erx/15_analytics.sql
SET LOCAL lock_timeout = '5s';

-- Who is asking, and for which clinic. No row = not allowed (stranger, or staff without
-- prescriptions.insights). A doctor login is locked to its own practitioner, like billing_scope().
CREATE OR REPLACE FUNCTION public.erx_insights_scope()
RETURNS TABLE(clinic_id uuid, is_doctor_login boolean, own_practitioner_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid) THEN
    RETURN QUERY SELECT v_uid, false, NULL::uuid;
    RETURN;
  END IF;
  IF COALESCE(public.staff_has_permission(v_uid, 'prescriptions.insights'), false) THEN
    RETURN QUERY
    SELECT s.doctor_id, COALESCE(s.role = 'doctor', false), s.practitioner_id
      FROM public.staff_members s
     WHERE s.id = v_uid AND s.status = 'active';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.erx_insights_scope() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.erx_insights_scope() TO authenticated;

-- The two facts the report needs about the drugs it met. SECURITY DEFINER because clinic users have no
-- access to drug_master and may lack pharmacy.view; it answers only callers of the report, and looks at
-- pharmacy items of the caller's own clinic only. Controlled = schedule H1, X or NDPS on the master row
-- or on an item linked to it (inactive items too: the drug's schedule does not change when it is retired).
CREATE OR REPLACE FUNCTION public.erx_drug_flags(_ids uuid[])
RETURNS TABLE(drug_id uuid, antibacterial boolean, controlled boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT m.id,
         COALESCE(m.therapeutic_class = 'antibacterial', false),
         m.schedule_class IN ('h1', 'x', 'ndps')
           OR EXISTS (SELECT 1 FROM public.pharmacy_items i
                       WHERE i.doctor_id = sc.clinic_id AND i.master_drug_id = m.id
                         AND i.schedule_class IN ('h1', 'x', 'ndps'))
    FROM public.erx_insights_scope() sc
    JOIN public.drug_master m ON m.id = ANY (_ids)
   WHERE public.clinic_erx_enabled(sc.clinic_id)
$$;
REVOKE ALL ON FUNCTION public.erx_drug_flags(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.erx_drug_flags(uuid[]) TO authenticated;

-- The report for prescriptions dated _from.._to (both included, at most 366 days apart).
--   * _practitioner_id NULL = every doctor; ignored for a doctor login, which only gets its own rows.
--   * A line is a medicine with a name; other entries of the medicines array are not counted.
--   * A prescription without a patient record counts its patient by the written name.
--   * generic_share: lines that carry a generic name / all lines. antibacterial.share: antibacterial lines /
--     lines with a drug_id. Both are NULL when there is nothing to divide by.
--   * by_month lists every month of the range, also the empty ones.
--   * top_medicines: name, strength and generic are spelled as on the newest line that has them.
--
-- `unusual` is a plain statistical flag, NOT a judgement about the prescriber. It ignores _from: it takes the
-- whole calendar month containing _to and compares it with the average of the six months before it
-- (their total / 6, so a month without prescriptions counts as zero). A metric is listed only when the
-- month has at least 5 such lines AND at least twice that average. The comparison uses the exact numbers;
-- only the baseline_avg shown is rounded.
CREATE OR REPLACE FUNCTION public.get_prescribing_analytics(_from date, _to date, _practitioner_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $$
DECLARE
  v_scope record;
  v_month date;      -- first day of the month that contains _to
  v_result jsonb;
BEGIN
  SELECT * INTO v_scope FROM public.erx_insights_scope();
  IF NOT FOUND OR v_scope.clinic_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  IF NOT COALESCE(public.clinic_erx_enabled(v_scope.clinic_id), false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FEATURE_OFF');
  END IF;
  IF _from IS NULL OR _to IS NULL OR NOT isfinite(_from) OR NOT isfinite(_to) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PAYLOAD_INVALID');
  END IF;
  IF _to - _from NOT BETWEEN 0 AND 366 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PAYLOAD_INVALID');
  END IF;
  v_month := date_trunc('month', _to::timestamp)::date;

  WITH rx AS MATERIALIZED (
    -- The range plus the months the unusual rule looks at.
    SELECT p.id, p.date, p.created_at, p.diagnosis, p.medicines,
           COALESCE(p.patient_id::text, lower(btrim(p.patient_name))) AS patient_key,
           p.date BETWEEN _from AND _to AS in_range,
           date_trunc('month', p.date::timestamp)::date AS month
      FROM public.prescriptions p
     WHERE p.doctor_id = v_scope.clinic_id
       AND CASE WHEN v_scope.is_doctor_login THEN p.practitioner_id = v_scope.own_practitioner_id
                ELSE _practitioner_id IS NULL OR p.practitioner_id = _practitioner_id END
       AND p.date >= LEAST(_from, (v_month - interval '6 months')::date)
       AND p.date < (v_month + interval '1 month')::date
  ), raw_line AS MATERIALIZED (
    SELECT rx.in_range, rx.month, l.m,
           CASE WHEN l.m ->> 'drug_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
                THEN (l.m ->> 'drug_id')::uuid END AS drug_id,
           CASE WHEN l.m ->> 'generic' ~ '\S' THEN btrim(l.m ->> 'generic') END AS generic,
           row_number() OVER (ORDER BY rx.date DESC, rx.created_at DESC, rx.id DESC, l.ord) AS pos   -- 1 = newest
      FROM rx
     CROSS JOIN LATERAL jsonb_array_elements(
             CASE WHEN jsonb_typeof(rx.medicines) = 'array' THEN rx.medicines ELSE '[]'::jsonb END)
           WITH ORDINALITY AS l(m, ord)
     WHERE jsonb_typeof(l.m) = 'object' AND COALESCE(l.m ->> 'name', '') ~ '\S'
  ), flag AS MATERIALIZED (
    SELECT f.* FROM public.erx_drug_flags((SELECT array_agg(DISTINCT r.drug_id) FROM raw_line r)) f
  ), line AS MATERIALIZED (
    SELECT r.*, COALESCE(f.antibacterial, false) AS antibacterial, COALESCE(f.controlled, false) AS controlled
      FROM raw_line r LEFT JOIN flag f ON f.drug_id = r.drug_id
  ), line_total AS (
    SELECT count(*) AS lines,
           count(*) FILTER (WHERE generic IS NOT NULL) AS with_generic,
           count(*) FILTER (WHERE drug_id IS NOT NULL) AS with_drug,
           count(*) FILTER (WHERE antibacterial) AS antibacterial,
           count(*) FILTER (WHERE controlled) AS controlled
      FROM line WHERE in_range
  ), diagnosis AS (
    SELECT d.name, count(*) AS n
      FROM (SELECT lower(btrim(regexp_replace(rx.diagnosis, '\s+', ' ', 'g'))) AS name FROM rx WHERE rx.in_range) d
     WHERE d.name <> ''
     GROUP BY d.name
     ORDER BY n DESC, d.name
     LIMIT 10
  ), medicine AS (
    SELECT (array_agg(k.m ORDER BY k.pos))[1] AS newest,
           (array_agg(k.generic ORDER BY k.pos) FILTER (WHERE k.generic IS NOT NULL))[1] AS generic,
           count(*) AS uses, min(k.pos) AS pos
      FROM (SELECT l.*, COALESCE(l.drug_id::text, 'text:' || public.erx_med_key(l.m)) AS med_key
              FROM line l WHERE l.in_range) k
     GROUP BY k.med_key
     ORDER BY uses DESC, pos
     LIMIT 10
  ), month AS (
    SELECT g.month::date AS month,
           (SELECT count(*) FROM rx WHERE rx.in_range AND rx.month = g.month::date) AS prescriptions,
           (SELECT count(*) FROM line l WHERE l.in_range AND l.month = g.month::date) AS lines
      FROM generate_series(date_trunc('month', _from::timestamp), v_month::timestamp, interval '1 month') AS g(month)
  ), metric AS (
    SELECT x.ord, x.metric,
           count(*) FILTER (WHERE x.hit AND l.month = v_month) AS current,
           count(*) FILTER (WHERE x.hit AND l.month < v_month
                              AND l.month >= (v_month - interval '6 months')::date) AS before
      FROM line l
     CROSS JOIN LATERAL (VALUES (1, 'antibacterial_lines', l.antibacterial),
                                (2, 'controlled_lines', l.controlled)) AS x(ord, metric, hit)
     GROUP BY x.ord, x.metric
  )
  SELECT jsonb_build_object(
    'ok', true,
    'range', jsonb_build_object('from', _from, 'to', _to),
    'totals', jsonb_build_object(
      'prescriptions', (SELECT count(*) FROM rx WHERE rx.in_range),
      'lines', t.lines,
      'patients', (SELECT count(DISTINCT rx.patient_key) FROM rx WHERE rx.in_range)),
    'top_diagnoses', (SELECT COALESCE(jsonb_agg(jsonb_build_object('diagnosis', d.name, 'count', d.n)
                                                ORDER BY d.n DESC, d.name), '[]'::jsonb) FROM diagnosis d),
    'top_medicines', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                               'name', btrim(k.newest ->> 'name'),
                               'strength', NULLIF(btrim(k.newest ->> 'strength'), ''),
                               'generic', k.generic, 'uses', k.uses) ORDER BY k.uses DESC, k.pos), '[]'::jsonb)
                        FROM medicine k),
    'generic_share', round(t.with_generic::numeric / NULLIF(t.lines, 0), 4),
    'by_month', (SELECT jsonb_agg(jsonb_build_object('month', to_char(b.month, 'YYYY-MM'),
                                                     'prescriptions', b.prescriptions, 'lines', b.lines)
                                  ORDER BY b.month) FROM month b),
    'antibacterial', jsonb_build_object('lines', t.antibacterial,
                                        'share', round(t.antibacterial::numeric / NULLIF(t.with_drug, 0), 4)),
    'controlled', jsonb_build_object('lines', t.controlled),
    'unusual', (SELECT COALESCE(jsonb_agg(jsonb_build_object('metric', x.metric, 'current', x.current,
                                                             'baseline_avg', round(x.before / 6.0, 2))
                                          ORDER BY x.ord), '[]'::jsonb)
                  FROM metric x
                 WHERE x.current >= 5 AND x.current * 6 >= 2 * x.before))   -- current >= 2 x (before / 6)
    INTO v_result
    FROM line_total t;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_prescribing_analytics(date, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_prescribing_analytics(date, date, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

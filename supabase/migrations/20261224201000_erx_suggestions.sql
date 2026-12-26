-- Suggestions for a typed diagnosis: medicines from the prescriptions the caller can already see, and
-- prescription sets tagged with a similar diagnosis. SECURITY INVOKER on purpose: the row-level security
-- of prescriptions, rx_sets and erx_events decides what counts. Nothing is stored. Additive only.
-- Check: supabase/tests/erx/13_suggestions.sql
SET LOCAL lock_timeout = '5s';

-- How close a stored diagnosis (or set tag) is to the typed one: 1 = the same text, less = one contains
-- the other, NULL = no match. The typed text needs 3 characters. A stored text of one or two ("dm")
-- must be a whole word of the typed one, otherwise it would match "admission"; an empty one never matches.
-- Case and extra spaces are ignored; % and _ are ordinary characters. Pure, reads no table.
CREATE OR REPLACE FUNCTION public.erx_diagnosis_match(_stored text, _typed text)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT LEAST(char_length(x.s), char_length(x.t))::numeric / GREATEST(char_length(x.s), char_length(x.t))
    FROM (SELECT lower(btrim(regexp_replace(_stored, '\s+', ' ', 'g'))) AS s,
                 lower(btrim(regexp_replace(_typed, '\s+', ' ', 'g'))) AS t) x
   WHERE char_length(x.t) >= 3
     AND x.s <> ''
     AND (strpos(x.s, x.t) > 0
          OR (char_length(x.s) >= 3 AND strpos(x.t, x.s) > 0)
          OR strpos(' ' || regexp_replace(x.t, '[^[:alnum:]]+', ' ', 'g') || ' ', ' ' || x.s || ' ') > 0)
$$;
REVOKE ALL ON FUNCTION public.erx_diagnosis_match(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.erx_diagnosis_match(text, text) TO authenticated;

-- Medicines prescribed for a similar diagnosis in the last 365 days (the 600 newest such prescriptions;
-- _practitioner_id NULL = every doctor the caller can see), best score first:
--   uses, +1 when used in the last 30 days, +0.5 per accepted and -0.3 per rejected suggestion of the
--   last 180 days (at most 5 of each), never below 0.
-- Name and strength are spelled as on the newest line; drug_id is the newest valid one.
CREATE OR REPLACE FUNCTION public.get_rx_suggestions(_practitioner_id uuid, _diagnosis text, _limit int DEFAULT 10)
RETURNS TABLE(med_key text, name text, strength text, drug_id uuid, uses int, last_used date, score numeric)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $$
  WITH clinic AS MATERIALIZED (
    SELECT c.id FROM (SELECT COALESCE(public.staff_doctor_id(auth.uid()), auth.uid()) AS id) c
     WHERE public.clinic_erx_enabled(c.id)
  ), today AS (
    SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d
  ), rx AS (
    SELECT p.id, p.date, p.created_at, p.medicines
      FROM public.prescriptions p
     WHERE p.doctor_id = (SELECT id FROM clinic)
       AND (_practitioner_id IS NULL OR p.practitioner_id = _practitioner_id)
       AND p.date BETWEEN (SELECT d - 365 FROM today) AND (SELECT d FROM today)
       AND public.erx_diagnosis_match(p.diagnosis, _diagnosis) IS NOT NULL
     ORDER BY p.date DESC, p.created_at DESC, p.id DESC
     LIMIT 600
  ), lines AS (
    SELECT public.erx_med_key(l.m) AS k, l.m AS line, rx.date AS used_on,
           row_number() OVER (ORDER BY rx.date DESC, rx.created_at DESC, rx.id DESC, l.ord) AS pos
      FROM rx
     CROSS JOIN LATERAL jsonb_array_elements(
             CASE WHEN jsonb_typeof(rx.medicines) = 'array' THEN rx.medicines ELSE '[]'::jsonb END)
           WITH ORDINALITY AS l(m, ord)
     WHERE jsonb_typeof(l.m) = 'object' AND COALESCE(l.m ->> 'name', '') ~ '\S'
  ), g AS (
    SELECT li.k,
           (array_agg(li.line ORDER BY li.pos))[1] AS newest,
           (array_agg(li.line ->> 'drug_id' ORDER BY li.pos) FILTER (
              WHERE li.line ->> 'drug_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'))[1] AS drug,
           count(*)::int AS n,
           max(li.used_on) AS last_day
      FROM lines li
     GROUP BY li.k
  ), feedback AS (
    -- An event of a doctor counts for that doctor; one without a doctor (reception) counts for everyone.
    -- With no doctor asked for, a doctor login in "treating" mode is not swayed by its colleagues.
    SELECT e.ref ->> 'med_key' AS k,
           count(*) FILTER (WHERE e.kind = 'suggestion_accepted') AS accepted,
           count(*) FILTER (WHERE e.kind = 'suggestion_rejected') AS rejected
      FROM public.erx_events e
     WHERE e.doctor_id = (SELECT id FROM clinic)
       AND e.kind IN ('suggestion_accepted', 'suggestion_rejected')
       AND e.created_at >= now() - interval '180 days'
       AND e.ref ->> 'med_key' IN (SELECT g.k FROM g)
       AND (e.practitioner_id IS NULL
            OR e.practitioner_id = _practitioner_id
            OR (_practitioner_id IS NULL
                AND public.clinical_row_visible(e.doctor_id, NULL::uuid, e.practitioner_id)))
     GROUP BY 1
  ), scored AS (
    SELECT g.*,
           GREATEST(0, g.n
             + CASE WHEN g.last_day >= (SELECT d - 30 FROM today) THEN 1 ELSE 0 END
             + LEAST(COALESCE(f.accepted, 0), 5) * 0.5
             - LEAST(COALESCE(f.rejected, 0), 5) * 0.3) AS points
      FROM g
      LEFT JOIN feedback f ON f.k = g.k
  )
  SELECT s.k, btrim(s.newest ->> 'name'), btrim(COALESCE(s.newest ->> 'strength', '')), s.drug::uuid,
         s.n, s.last_day, s.points
    FROM scored s
   ORDER BY s.points DESC, s.last_day DESC, s.k
   LIMIT LEAST(GREATEST(COALESCE(_limit, 10), 0), 20)
$$;
REVOKE ALL ON FUNCTION public.get_rx_suggestions(uuid, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_rx_suggestions(uuid, text, int) TO authenticated;

-- Up to 5 sets with a tag like the typed diagnosis: the clinic's own and those of _practitioner_id
-- (NULL = every set the caller can see). The closest tag first, then the most used set.
CREATE OR REPLACE FUNCTION public.get_rx_set_suggestions(_practitioner_id uuid, _diagnosis text)
RETURNS TABLE(set_id uuid, name text, matched_tag text, use_count int)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $$
  WITH clinic AS MATERIALIZED (
    SELECT c.id FROM (SELECT COALESCE(public.staff_doctor_id(auth.uid()), auth.uid()) AS id) c
     WHERE public.clinic_erx_enabled(c.id)
  )
  SELECT s.id, s.name, best.tag, s.use_count
    FROM public.rx_sets s
   CROSS JOIN LATERAL (
     SELECT m.tag, m.closeness
       FROM (SELECT t AS tag, public.erx_diagnosis_match(t, _diagnosis) AS closeness
               FROM unnest(s.diagnosis_tags) AS t) m
      WHERE m.closeness IS NOT NULL
      ORDER BY m.closeness DESC, m.tag
      LIMIT 1) best
   WHERE s.doctor_id = (SELECT id FROM clinic)
     AND (_practitioner_id IS NULL OR s.practitioner_id IS NULL OR s.practitioner_id = _practitioner_id)
   ORDER BY best.closeness DESC, s.use_count DESC, s.name, s.id
   LIMIT 5
$$;
REVOKE ALL ON FUNCTION public.get_rx_set_suggestions(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_rx_set_suggestions(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

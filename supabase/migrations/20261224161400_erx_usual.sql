-- "Your usual dose" and "recent medicines", read from the prescriptions the caller can already see.
-- SECURITY INVOKER on purpose: the row-level security of prescriptions (prescriptions.view, clinical
-- visibility between doctors) decides which history counts. Nothing is stored. Additive only.
-- Check: supabase/tests/erx/08_usual.sql
SET LOCAL lock_timeout = '5s';

-- rx_med_key is internal (clients may not call it), but the functions below run as the caller. This
-- wrapper keeps one definition of the key; it is pure and reads no table.
CREATE OR REPLACE FUNCTION public.erx_med_key(_m jsonb)
RETURNS text
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$ SELECT public.rx_med_key(_m) $$;
REVOKE ALL ON FUNCTION public.erx_med_key(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.erx_med_key(jsonb) TO authenticated;

-- The medicine lines of the 400 newest prescriptions of the last 365 days in the caller's own clinic
-- (_practitioner_id NULL = any doctor). `pos` 1 is the newest line. Empty when smart prescribing is off.
CREATE OR REPLACE FUNCTION public.erx_history_lines(_practitioner_id uuid)
RETURNS TABLE(med_key text, line jsonb, used_on date, pos bigint)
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
     ORDER BY p.date DESC, p.created_at DESC, p.id DESC
     LIMIT 400
  )
  SELECT public.erx_med_key(l.m), l.m, rx.date,
         row_number() OVER (ORDER BY rx.date DESC, rx.created_at DESC, rx.id DESC, l.ord)
    FROM rx
   CROSS JOIN LATERAL jsonb_array_elements(
           CASE WHEN jsonb_typeof(rx.medicines) = 'array' THEN rx.medicines ELSE '[]'::jsonb END)
         WITH ORDINALITY AS l(m, ord)
   WHERE jsonb_typeof(l.m) = 'object' AND COALESCE(l.m ->> 'name', '') ~ '\S'
$$;
REVOKE ALL ON FUNCTION public.erx_history_lines(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.erx_history_lines(uuid) TO authenticated;

-- How often each medicine was prescribed and its most common dose (a tie goes to the one used last).
-- plpgsql only because SQL cannot raise. A tapering line counts as a use but never as the usual dose:
-- without its steps its dose fields would be misleading. A line with a written instruction ("once a week
-- only") does vote, but for "no usual dose": its dose fields alone could turn a weekly medicine into a
-- daily one. So `usual` is NULL when only tapers exist or when instructed lines are the most common.
CREATE OR REPLACE FUNCTION public.get_rx_medicine_stats(_practitioner_id uuid, _keys text[])
RETURNS TABLE(med_key text, uses int, last_used date, usual jsonb)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $$
BEGIN
  -- First, so a caller without access gets an empty answer whatever they send.
  IF NOT COALESCE(public.clinic_erx_enabled(COALESCE(public.staff_doctor_id(auth.uid()), auth.uid())), false) THEN
    RETURN;
  END IF;
  IF cardinality(_keys) > 50 THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;

  RETURN QUERY
  WITH lines AS (
    SELECT h.med_key AS k, h.used_on, h.pos,
           COALESCE(jsonb_typeof(h.line -> 'taper') = 'array' AND h.line -> 'taper' <> '[]'::jsonb, false) AS tapers,
           CASE WHEN COALESCE(h.line ->> 'instruction', '') ~ '\S' THEN NULL
           ELSE jsonb_strip_nulls(jsonb_build_object(
             'morning', h.line -> 'morning', 'afternoon', h.line -> 'afternoon', 'evening', h.line -> 'evening',
             'durationDays', h.line -> 'durationDays', 'food', h.line -> 'food',
             'every_hours', h.line -> 'every_hours', 'dose_amount', h.line -> 'dose_amount',
             'unit', h.line -> 'unit', 'route', h.line -> 'route',
             'sos', h.line -> 'sos', 'max_per_day', h.line -> 'max_per_day', 'stat', h.line -> 'stat'))
           END AS dose
      FROM public.erx_history_lines(_practitioner_id) h
     WHERE h.med_key = ANY (_keys)
  ), best AS (
    SELECT DISTINCT ON (g.k) g.k, g.dose
      FROM (SELECT l.k, l.dose, count(*) AS n, min(l.pos) AS newest
              FROM lines l WHERE NOT l.tapers GROUP BY l.k, l.dose) g
     ORDER BY g.k, g.n DESC, g.newest
  )
  SELECT t.k, t.n, t.last_day, b.dose
    FROM (SELECT l.k, count(*)::int AS n, max(l.used_on) AS last_day FROM lines l GROUP BY l.k) t
    LEFT JOIN best b ON b.k = t.k;
END;
$$;
REVOKE ALL ON FUNCTION public.get_rx_medicine_stats(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_rx_medicine_stats(uuid, text[]) TO authenticated;

-- Most used medicines first; a use in the last 30 days counts double. Name and strength are spelled as
-- on the newest line; drug_id is the newest valid one.
CREATE OR REPLACE FUNCTION public.get_recent_medicines(_practitioner_id uuid, _limit int DEFAULT 12)
RETURNS TABLE(med_key text, name text, strength text, drug_id uuid, uses int, last_used date, score numeric)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $$
  WITH g AS (
    SELECT h.med_key,
           (array_agg(h.line ORDER BY h.pos))[1] AS newest,
           (array_agg(h.line ->> 'drug_id' ORDER BY h.pos) FILTER (
              WHERE h.line ->> 'drug_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'))[1] AS drug,
           count(*)::int AS uses,
           max(h.used_on) AS last_used,
           sum(CASE WHEN h.used_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 30 THEN 2.0 ELSE 1.0 END) AS score
      FROM public.erx_history_lines(_practitioner_id) h
     GROUP BY h.med_key
  )
  SELECT g.med_key, btrim(g.newest ->> 'name'), btrim(COALESCE(g.newest ->> 'strength', '')), g.drug::uuid,
         g.uses, g.last_used, g.score
    FROM g
   ORDER BY g.score DESC, g.last_used DESC, g.med_key
   LIMIT LEAST(GREATEST(COALESCE(_limit, 12), 0), 30)
$$;
REVOKE ALL ON FUNCTION public.get_recent_medicines(uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_recent_medicines(uuid, int) TO authenticated;

NOTIFY pgrst, 'reload schema';

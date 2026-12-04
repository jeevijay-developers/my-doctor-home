-- Admin panel speed-ups: server-side aggregates for the Dashboard, Appointments and Patients pages,
-- plus trigram indexes for the pages' ILIKE searches.
--
-- Replaces: (a) the dashboard downloading EVERY invoice row to sum revenue (silently truncated at 1000 rows),
-- (b) four head-count requests for the appointment status tiles, (c) paging through every appointment /
-- patient row just to draw calendar dots.
--
-- Design:
--  * All four functions are SECURITY INVOKER, so RLS still decides what the caller may read: a doctor login
--    only sees its own invoices (invoice_row_visible), staff only what their permissions allow, a stranger
--    nothing. The clinic is resolved from auth.uid() (admin_perf_clinic), never from a client-sent doctor_id.
--  * admin_perf_clinic() is the only SECURITY DEFINER piece; it returns just the caller's own clinic id
--    (owner = own profile, staff = staff_doctor_id) and NULL for strangers / no JWT. Every function then
--    fails closed: with no clinic they return zeros / no rows.
--  * _practitioner_id is only a convenience filter (same as the pages' existing doctor filter), never an
--    authorisation input.
--  * auth.uid() is wrapped in a scalar sub-select (RLS initplan note in CLAUDE.md).
--  * Days are IST (Asia/Kolkata), like clinicToday() in the browser.
--
-- Check: npx supabase db query --linked -f supabase/tests/admin-perf/01_rpcs.sql

-- The caller's clinic: the owner's own profile, or the doctor an active staff member works for.
CREATE OR REPLACE FUNCTION public.admin_perf_clinic()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN (SELECT auth.uid()) IS NULL THEN NULL
    ELSE COALESCE(
      (SELECT p.id FROM public.profiles p WHERE p.id = (SELECT auth.uid())),
      public.staff_doctor_id((SELECT auth.uid()))
    )
  END
$$;
REVOKE ALL ON FUNCTION public.admin_perf_clinic() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_perf_clinic() TO authenticated;

-- ---------------------------------------------------------------------------
-- 1. Dashboard numbers in one call.
--    Mirrors DashboardHome: appointments (optionally one doctor), patients that count as real patients
--    (not auto-created with zero visits; one doctor => via patients_with_doctors), lifetime invoice total,
--    30 IST days of revenue (zero filled), reviews (optionally one doctor).
--    _include_revenue = false skips the invoice reads (a login without billing.view).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_dashboard_stats(
  _practitioner_id uuid DEFAULT NULL,
  _include_revenue boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_clinic uuid := public.admin_perf_clinic();
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_appts bigint := 0;
  v_today_cnt bigint := 0;
  v_patients bigint := 0;
  v_revenue numeric := 0;
  v_series jsonb := '[]'::jsonb;
  v_month numeric := 0;
  v_rev_count bigint := 0;
  v_rev_avg numeric := 0;
BEGIN
  IF v_clinic IS NULL THEN
    RETURN jsonb_build_object(
      'appointments', 0, 'today_count', 0, 'patients', 0, 'revenue', 0,
      'monthly_revenue', 0, 'series', '[]'::jsonb, 'review_count', 0, 'avg_rating', 0);
  END IF;

  SELECT count(*), count(*) FILTER (WHERE a.date = v_today)
    INTO v_appts, v_today_cnt
    FROM public.appointments a
   WHERE a.doctor_id = v_clinic
     AND (_practitioner_id IS NULL OR a.practitioner_id = _practitioner_id);

  IF _practitioner_id IS NULL THEN
    SELECT count(*) INTO v_patients
      FROM public.patients p
     WHERE p.doctor_id = v_clinic AND (p.auto_created = false OR p.total_visits > 0);
  ELSE
    SELECT count(*) INTO v_patients
      FROM public.patients_with_doctors p
     WHERE p.doctor_id = v_clinic AND (p.auto_created = false OR p.total_visits > 0)
       AND p.practitioner_ids @> ARRAY[_practitioner_id];
  END IF;

  IF COALESCE(_include_revenue, true) THEN
    SELECT COALESCE(sum(i.amount), 0) INTO v_revenue
      FROM public.invoices i WHERE i.doctor_id = v_clinic;

    SELECT COALESCE(jsonb_agg(jsonb_build_object('day', to_char(d.day, 'YYYY-MM-DD'), 'value', COALESCE(r.amt, 0)) ORDER BY d.day), '[]'::jsonb),
           COALESCE(sum(COALESCE(r.amt, 0)), 0)
      INTO v_series, v_month
      FROM (SELECT g::date AS day FROM generate_series(v_today - 29, v_today, interval '1 day') g) d
      LEFT JOIN (
        SELECT (i.created_at AT TIME ZONE 'Asia/Kolkata')::date AS day, sum(i.amount) AS amt
          FROM public.invoices i
         WHERE i.doctor_id = v_clinic
           AND i.created_at >= ((v_today - 29)::timestamp AT TIME ZONE 'Asia/Kolkata')
         GROUP BY 1
      ) r ON r.day = d.day;
  END IF;

  SELECT count(*), COALESCE(avg(rv.rating), 0)
    INTO v_rev_count, v_rev_avg
    FROM public.reviews rv
   WHERE rv.doctor_id = v_clinic
     AND (_practitioner_id IS NULL OR rv.practitioner_id = _practitioner_id);

  RETURN jsonb_build_object(
    'appointments', v_appts,
    'today_count', v_today_cnt,
    'patients', v_patients,
    'revenue', v_revenue,
    'monthly_revenue', v_month,
    'series', v_series,
    'review_count', v_rev_count,
    'avg_rating', v_rev_avg
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_dashboard_stats(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_dashboard_stats(uuid, boolean) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. Appointment status tiles in one scan. _date NULL = every date.
--    pending = pending OR confirmed (as the page's Pending tile).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_appointment_status_counts(
  _date date DEFAULT NULL,
  _practitioner_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'total', count(*),
    'pending', count(*) FILTER (WHERE a.status IN ('pending', 'confirmed')),
    'completed', count(*) FILTER (WHERE a.status = 'completed'),
    'cancelled', count(*) FILTER (WHERE a.status = 'cancelled')
  )
  FROM public.appointments a
  WHERE a.doctor_id = public.admin_perf_clinic()
    AND (_date IS NULL OR a.date = _date)
    AND (_practitioner_id IS NULL OR a.practitioner_id = _practitioner_id)
$$;
REVOKE ALL ON FUNCTION public.get_appointment_status_counts(date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_appointment_status_counts(date, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Calendar dots for one visible range.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_appointment_dates(
  _from date,
  _to date,
  _practitioner_id uuid DEFAULT NULL
)
RETURNS SETOF date
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT DISTINCT a.date
    FROM public.appointments a
   WHERE a.doctor_id = public.admin_perf_clinic()
     AND a.date BETWEEN _from AND _to
     AND (_practitioner_id IS NULL OR a.practitioner_id = _practitioner_id)
   ORDER BY 1
$$;
REVOKE ALL ON FUNCTION public.get_appointment_dates(date, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_appointment_dates(date, date, uuid) TO authenticated;

-- Distinct IST days on which patients were added (the Patients page filters by created_at in IST).
CREATE OR REPLACE FUNCTION public.get_patient_created_dates(
  _from date,
  _to date,
  _practitioner_id uuid DEFAULT NULL
)
RETURNS SETOF date
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT DISTINCT (p.created_at AT TIME ZONE 'Asia/Kolkata')::date
    FROM public.patients p
   WHERE p.doctor_id = public.admin_perf_clinic()
     AND p.created_at >= (_from::timestamp AT TIME ZONE 'Asia/Kolkata')
     AND p.created_at <  ((_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
     AND (_practitioner_id IS NULL OR EXISTS (
           SELECT 1 FROM public.patients_with_doctors pw
            WHERE pw.id = p.id AND pw.practitioner_ids @> ARRAY[_practitioner_id]))
   ORDER BY 1
$$;
REVOKE ALL ON FUNCTION public.get_patient_created_dates(date, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_patient_created_dates(date, date, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Trigram indexes for the pages' `ilike '%term%'` searches.
--    pg_trgm lives in the extensions schema (doctor directory migration).
--    NOTE: plain CREATE INDEX takes a write lock on the table while it builds. CREATE INDEX CONCURRENTLY
--    cannot run inside a migration transaction; on a very large production table, create these by hand
--    with CONCURRENTLY first (same names) and this migration then skips them (IF NOT EXISTS).
-- ---------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

CREATE INDEX IF NOT EXISTS idx_patients_name_trgm
  ON public.patients USING gin (name extensions.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_patients_phone_trgm
  ON public.patients USING gin (phone extensions.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_appointments_patient_name_trgm
  ON public.appointments USING gin (patient_name extensions.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_prescriptions_patient_name_trgm
  ON public.prescriptions USING gin (patient_name extensions.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_prescriptions_diagnosis_trgm
  ON public.prescriptions USING gin (diagnosis extensions.gin_trgm_ops);

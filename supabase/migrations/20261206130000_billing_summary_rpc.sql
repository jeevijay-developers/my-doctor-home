-- Billing at scale: the Revenue page no longer downloads every appointment / invoice / ledger / payment
-- row and adds them up in the browser. Three read-only RPCs do it in SQL and return one small answer:
--   get_billing_summary(...)       totals, cards, mode split, status counts
--   get_billing_transactions(...)  one filtered page of the transactions list + the total count
--   get_billing_invoices(...)      one page of the Invoices tab + the total count
-- They reproduce the old client rules exactly (BillingPage.resolveSplit): commission / net come from the
-- invoice first, then the ledger, then the payment, refund and settlement labels, ex-GST amounts, IST days.
--
-- SECURITY INVOKER on purpose: row-level security stays in force, so a doctor login only ever sees its own
-- invoices (invoice_row_visible) and staff see exactly what the old page saw (payments / doctor_ledger have
-- no staff policy, so for staff those lookups are empty, as before). On top of RLS every call resolves the
-- caller through billing_scope() and fails closed: no clinic, no rows ({"ok":false,"error":"FORBIDDEN"}).
-- A doctor login is always narrowed to its own practitioner, whatever the caller passes.
-- Check: npx supabase db query --linked -f supabase/tests/admin-perf/02_billing.sql

-- Who is calling, and for which clinic. NULL clinic = stranger.
CREATE OR REPLACE FUNCTION public.billing_scope()
RETURNS TABLE (clinic_id uuid, is_doctor_login boolean, lock_practitioner_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_clinic uuid;
  v_role text;
  v_pid uuid;
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid) THEN
    RETURN QUERY SELECT v_uid, false, NULL::uuid;
    RETURN;
  END IF;
  IF COALESCE(public.staff_has_permission(v_uid, 'billing.view'), false) THEN
    v_clinic := public.staff_doctor_id(v_uid);
    IF v_clinic IS NULL THEN
      RETURN;
    END IF;
    SELECT s.role, s.practitioner_id INTO v_role, v_pid
      FROM public.staff_members s
     WHERE s.id = v_uid AND s.doctor_id = v_clinic AND s.status = 'active';
    RETURN QUERY SELECT v_clinic, COALESCE(v_role = 'doctor', false), v_pid;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.billing_scope() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_scope() TO authenticated;

-- Every transaction row of the caller's clinic (invoices + not-yet-invoiced appointments), already split.
-- Internal building block of the three RPCs.
CREATE OR REPLACE FUNCTION public.billing_tx(_practitioner_id uuid DEFAULT NULL, _unattributed boolean DEFAULT false)
RETURNS TABLE (
  src smallint,
  sort_ts timestamptz,
  row_id text,
  tx_key text,
  appointment_id text,
  practitioner_id uuid,
  patient_name text,
  service_name text,
  tx_date date,
  amount numeric,
  commission_percent numeric,
  commission_amount numeric,
  net_amount numeric,
  settlement_status text,
  settlement_label text,
  payment_status text,
  status text,
  is_mock boolean,
  payment_mode text,
  payment_reference text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $$
  WITH sc AS (SELECT * FROM public.billing_scope()),
  led AS (
    SELECT DISTINCT ON (l.appointment_id) l.*
      FROM public.doctor_ledger l, sc
     WHERE l.doctor_id = sc.clinic_id AND l.appointment_id IS NOT NULL
     ORDER BY l.appointment_id, l.created_at ASC NULLS LAST, l.id DESC   -- last row of the old (created_at desc, id) list
  ),
  pay AS (
    SELECT DISTINCT ON (p.appointment_id) p.*
      FROM public.payments p, sc
     WHERE p.doctor_id = sc.clinic_id AND p.appointment_id IS NOT NULL
     ORDER BY p.appointment_id, p.created_at ASC NULLS LAST, p.id DESC
  ),
  base AS (
    -- invoices in scope
    SELECT 1::smallint AS src, i.created_at AS sort_ts, i.id::text AS row_id, ('inv-' || i.id::text) AS tx_key,
           i.appointment_id::text AS appointment_id, i.practitioner_id AS practitioner_id,
           i.patient_name::text AS patient_name, i.service_name::text AS service_name,
           ((i.created_at AT TIME ZONE 'Asia/Kolkata')::date) AS tx_date,
           COALESCE(i.amount, 0)::numeric AS gross,
           NULL::text AS param_ps, ap.payment_status::text AS ap_ps, ap.payment_gateway::text AS gateway,
           i.payment_method::text AS own_method, i.payment_reference::text AS own_reference,
           i.status::text AS inv_status, i.commission_percent::numeric AS inv_pct, i.commission_amount::numeric AS inv_comm, i.net_amount::numeric AS inv_net,
           NULL::text AS appt_status
      FROM public.invoices i
      JOIN sc ON i.doctor_id = sc.clinic_id
      LEFT JOIN public.appointments ap ON ap.id = i.appointment_id AND ap.doctor_id = sc.clinic_id
     WHERE CASE WHEN sc.is_doctor_login THEN sc.lock_practitioner_id IS NOT NULL AND i.practitioner_id = sc.lock_practitioner_id
                WHEN _unattributed THEN i.practitioner_id IS NULL
                WHEN _practitioner_id IS NULL THEN true
                ELSE i.practitioner_id = _practitioner_id END
    UNION ALL
    -- appointments in scope that have no invoice yet (judged against ALL visible invoices)
    SELECT 2::smallint, NULL::timestamptz, a.id::text, ('apt-' || a.id::text),
           a.id::text, a.practitioner_id,
           a.patient_name::text, a.service_name::text,
           a.date::date,
           COALESCE(a.amount, 0)::numeric,
           a.payment_status::text, a.payment_status::text, a.payment_gateway::text,
           a.payment_method::text, a.payment_reference::text,
           NULL::text, NULL::numeric, NULL::numeric, NULL::numeric,
           a.status::text
      FROM public.appointments a
      JOIN sc ON a.doctor_id = sc.clinic_id
     WHERE CASE WHEN sc.is_doctor_login THEN sc.lock_practitioner_id IS NOT NULL AND a.practitioner_id = sc.lock_practitioner_id
                WHEN _unattributed THEN a.practitioner_id IS NULL
                WHEN _practitioner_id IS NULL THEN true
                ELSE a.practitioner_id = _practitioner_id END
       AND NOT EXISTS (SELECT 1 FROM public.invoices x WHERE x.doctor_id = sc.clinic_id AND x.appointment_id = a.id)
  ),
  j AS (
    SELECT b.*,
           l.refunded AS l_ref, l.commission_percent::numeric AS l_pct, l.commission_amount::numeric AS l_comm,
           l.doctor_share::numeric AS l_net, l.paid AS l_paid, (l.id IS NOT NULL) AS has_l,
           p.status::text AS p_status, p.transfer_status::text AS p_ts, p.commission_percent::numeric AS p_pct,
           p.commission_amount::numeric AS p_comm, p.doctor_share::numeric AS p_net, (p.id IS NOT NULL) AS has_p
      FROM base b
      LEFT JOIN led l ON l.appointment_id::text = b.appointment_id
      LEFT JOIN pay p ON p.appointment_id::text = b.appointment_id
  ),
  s AS (
    SELECT j.*,
           COALESCE(j.param_ps = 'pay_at_clinic' OR j.ap_ps = 'pay_at_clinic', false) AS is_pac,
           COALESCE(j.param_ps = 'refunded' OR j.inv_status = 'refunded' OR COALESCE(j.l_ref, false)
                    OR j.p_status = 'refunded' OR j.p_ts = 'reversed' OR j.ap_ps = 'refunded', false) AS is_ref,
           pct.v AS pct, comm.v AS comm
      FROM j
      CROSS JOIN LATERAL (SELECT COALESCE(
              CASE WHEN j.inv_pct > 0 THEN j.inv_pct END, CASE WHEN j.l_pct > 0 THEN j.l_pct END, CASE WHEN j.p_pct > 0 THEN j.p_pct END,
              j.inv_pct, j.l_pct, j.p_pct, 0) AS v) pct
      CROSS JOIN LATERAL (SELECT COALESCE(
              CASE WHEN j.inv_comm > 0 THEN j.inv_comm END, CASE WHEN j.l_comm > 0 THEN j.l_comm END, CASE WHEN j.p_comm > 0 THEN j.p_comm END,
              CASE WHEN pct.v > 0 THEN round(round(j.gross * pct.v) / 100.0, 2) ELSE 0 END) AS v) comm
  ),
  r AS (
    -- resolveSplit
    SELECT s.*,
           CASE WHEN s.is_pac THEN 0 ELSE s.pct END AS r_pct,
           CASE WHEN s.is_pac THEN 0 ELSE s.comm END AS r_comm,
           CASE WHEN s.is_pac THEN s.gross
                WHEN s.comm > 0 THEN COALESCE(
                       CASE WHEN s.inv_net < s.gross THEN s.inv_net END,
                       CASE WHEN s.l_net < s.gross THEN s.l_net END,
                       CASE WHEN s.p_net < s.gross THEN s.p_net END,
                       round(s.gross - s.comm, 2))
                ELSE COALESCE(s.inv_net, s.l_net, s.p_net, s.gross) END AS r_net,
           CASE WHEN s.is_pac THEN false ELSE s.is_ref END AS r_ref,
           CASE WHEN s.is_pac THEN 'pay_at_clinic'
                WHEN s.is_ref THEN 'refunded'
                WHEN s.p_ts = 'failed' THEN 'failed'
                WHEN s.p_ts = 'processed' OR s.l_paid IS TRUE THEN 'settled'
                WHEN s.has_p OR s.has_l THEN 'pending_settlement'
                ELSE 'settled' END AS r_sstatus,
           CASE WHEN s.is_pac THEN 'Pay at Clinic'
                WHEN s.is_ref THEN 'Refunded'
                WHEN s.p_ts = 'failed' THEN 'Settlement failed'
                WHEN s.p_ts = 'processed' OR s.l_paid IS TRUE THEN 'Settled'
                WHEN s.has_p OR s.has_l THEN 'Pending settlement'
                ELSE 'Settled' END AS r_slabel
      FROM s
  ),
  f AS (
    SELECT r.*,
           CASE WHEN r.src = 1 THEN (CASE WHEN r.r_ref THEN 'refunded' ELSE 'paid' END)
                ELSE (CASE WHEN r.r_ref THEN 'refunded' ELSE COALESCE(NULLIF(r.param_ps, ''), 'pending') END) END AS ps
      FROM r
  )
  SELECT f.src, f.sort_ts, f.row_id, f.tx_key, f.appointment_id, f.practitioner_id, f.patient_name, f.service_name, f.tx_date,
         f.gross,
         CASE WHEN f.src = 1 OR f.ps IN ('paid', 'refunded') THEN f.r_pct ELSE 0 END,
         CASE WHEN f.src = 1 OR f.ps IN ('paid', 'refunded') THEN f.r_comm ELSE 0 END,
         CASE WHEN f.src = 1 OR f.ps IN ('paid', 'refunded') THEN f.r_net ELSE f.gross END,
         f.r_sstatus,
         CASE WHEN f.src = 1 THEN f.r_slabel
              WHEN f.ps = 'pay_at_clinic' THEN 'Pay at Clinic'
              WHEN f.ps = 'refunded' THEN 'Refunded'
              WHEN f.ps = 'paid' THEN f.r_slabel
              ELSE 'Pending Payment' END,
         f.ps,
         CASE WHEN f.src = 1 THEN (CASE WHEN f.r_ref THEN 'cancelled' ELSE 'completed' END) ELSE f.appt_status END,
         COALESCE(f.gateway = 'razorpay_mock', false),
         CASE WHEN f.src = 1 THEN COALESCE(f.own_method, CASE WHEN NULLIF(f.gateway, '') IS NOT NULL THEN 'online' END)
              WHEN f.ps = 'paid' THEN (CASE WHEN NULLIF(f.gateway, '') IS NOT NULL THEN 'online' ELSE f.own_method END)
              ELSE NULL END,
         CASE WHEN f.src = 1 THEN f.own_reference WHEN f.ps = 'paid' THEN f.own_reference ELSE NULL END
    FROM f
$$;
REVOKE ALL ON FUNCTION public.billing_tx(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_tx(uuid, boolean) TO authenticated;

-- Summary: cards, mode split, status counts. Dates are IST calendar days.
--   _from/_to        the Transactions period (NULL = all time); drives the mode split
--   _card_from/_to   the Month card period (dates, both NULL = all time); drives period gross/net
--   _day, _week_*    the Day and Week cards (default: IST today and its Sunday-Saturday week)
CREATE OR REPLACE FUNCTION public.get_billing_summary(
  _from timestamptz,
  _to timestamptz,
  _practitioner_id uuid DEFAULT NULL,
  _unattributed boolean DEFAULT false,
  _card_from date DEFAULT NULL,
  _card_to date DEFAULT NULL,
  _day date DEFAULT NULL,
  _week_from date DEFAULT NULL,
  _week_to date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $$
DECLARE
  v_ok boolean;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_from date := CASE WHEN _from IS NULL THEN NULL ELSE (_from AT TIME ZONE 'Asia/Kolkata')::date END;
  v_to date := CASE WHEN _to IS NULL THEN NULL ELSE (_to AT TIME ZONE 'Asia/Kolkata')::date END;
  v_day date := COALESCE(_day, (now() AT TIME ZONE 'Asia/Kolkata')::date);
  v_wf date;
  v_wt date;
  v_out jsonb;
BEGIN
  SELECT COALESCE(bool_or(clinic_id IS NOT NULL), false) INTO v_ok FROM public.billing_scope();
  IF (SELECT auth.uid()) IS NULL OR NOT COALESCE(v_ok, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  IF v_from IS NOT NULL AND v_to IS NOT NULL AND v_from > v_to THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_RANGE');
  END IF;
  v_wf := COALESCE(_week_from, v_today - extract(dow FROM v_today)::int);
  v_wt := COALESCE(_week_to, v_wf + 6);

  WITH t AS MATERIALIZED (SELECT * FROM public.billing_tx(_practitioner_id, _unattributed)),
  paid AS (SELECT * FROM t WHERE t.payment_status = 'paid'),
  win AS (
    SELECT * FROM paid
     WHERE (v_from IS NULL OR paid.tx_date >= v_from) AND (v_to IS NULL OR paid.tx_date <= v_to)
  )
  SELECT jsonb_build_object(
    'ok', true,
    'v', 1,
    'total_gross', COALESCE((SELECT sum(amount) FROM paid), 0),
    'total_net', COALESCE((SELECT round(sum(net_amount), 2) FROM paid), 0),
    'day_gross', COALESCE((SELECT sum(amount) FROM paid WHERE tx_date = v_day), 0),
    'week_gross', COALESCE((SELECT sum(amount) FROM paid WHERE tx_date BETWEEN v_wf AND v_wt), 0),
    'period_gross', COALESCE((SELECT sum(amount) FROM paid
                               WHERE (_card_from IS NULL OR tx_date >= _card_from) AND (_card_to IS NULL OR tx_date <= _card_to)), 0),
    'period_net', COALESCE((SELECT round(sum(net_amount), 2) FROM paid
                             WHERE (_card_from IS NULL OR tx_date >= _card_from) AND (_card_to IS NULL OR tx_date <= _card_to)), 0),
    'modes', jsonb_build_object(
      'cash',   jsonb_build_object('count', (SELECT count(*) FROM win WHERE payment_mode = 'cash'),   'total', COALESCE((SELECT sum(amount) FROM win WHERE payment_mode = 'cash'), 0)),
      'upi',    jsonb_build_object('count', (SELECT count(*) FROM win WHERE payment_mode = 'upi'),    'total', COALESCE((SELECT sum(amount) FROM win WHERE payment_mode = 'upi'), 0)),
      'card',   jsonb_build_object('count', (SELECT count(*) FROM win WHERE payment_mode = 'card'),   'total', COALESCE((SELECT sum(amount) FROM win WHERE payment_mode = 'card'), 0)),
      'online', jsonb_build_object('count', (SELECT count(*) FROM win WHERE payment_mode = 'online'), 'total', COALESCE((SELECT sum(amount) FROM win WHERE payment_mode = 'online'), 0)),
      'unrecorded', jsonb_build_object(
        'count', (SELECT count(*) FROM win WHERE payment_mode IS NULL OR payment_mode NOT IN ('cash', 'upi', 'card', 'online')),
        'total', COALESCE((SELECT sum(amount) FROM win WHERE payment_mode IS NULL OR payment_mode NOT IN ('cash', 'upi', 'card', 'online')), 0))
    ),
    'paid_total', COALESCE((SELECT sum(amount) FROM win), 0),
    'counts', jsonb_build_object(
      'paid', (SELECT count(*) FROM t WHERE payment_status = 'paid'),
      'pending', (SELECT count(*) FROM t WHERE payment_status = 'pending'),
      'pay_at_clinic', (SELECT count(*) FROM t WHERE payment_status = 'pay_at_clinic'),
      'refunded', (SELECT count(*) FROM t WHERE payment_status = 'refunded'),
      'total', (SELECT count(*) FROM t)
    ),
    'earliest_date', (SELECT min(tx_date) FROM t),
    'invoice_count', (SELECT count(*) FROM t WHERE src = 1)
  ) INTO v_out;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.get_billing_summary(timestamptz, timestamptz, uuid, boolean, date, date, date, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_billing_summary(timestamptz, timestamptz, uuid, boolean, date, date, date, date, date) TO authenticated;

-- One page of the transactions list. _status: all | paid | pending | refunded | pay_at_clinic.
-- _mode: all | cash | upi | card | online. _search matches patient, service and payment reference.
CREATE OR REPLACE FUNCTION public.get_billing_transactions(
  _from timestamptz,
  _to timestamptz,
  _practitioner_id uuid DEFAULT NULL,
  _search text DEFAULT NULL,
  _status text DEFAULT 'all',
  _limit int DEFAULT 10,
  _offset int DEFAULT 0,
  _mode text DEFAULT 'all',
  _unattributed boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $$
DECLARE
  v_ok boolean;
  v_from date := CASE WHEN _from IS NULL THEN NULL ELSE (_from AT TIME ZONE 'Asia/Kolkata')::date END;
  v_to date := CASE WHEN _to IS NULL THEN NULL ELSE (_to AT TIME ZONE 'Asia/Kolkata')::date END;
  v_limit int := LEAST(GREATEST(COALESCE(_limit, 10), 1), 1000);
  v_offset int := GREATEST(COALESCE(_offset, 0), 0);
  v_search text := NULLIF(btrim(COALESCE(_search, '')), '');
  v_pat text;
  v_status text := COALESCE(NULLIF(_status, ''), 'all');
  v_mode text := COALESCE(NULLIF(_mode, ''), 'all');
  v_total bigint;
  v_rows jsonb;
BEGIN
  SELECT COALESCE(bool_or(clinic_id IS NOT NULL), false) INTO v_ok FROM public.billing_scope();
  IF (SELECT auth.uid()) IS NULL OR NOT COALESCE(v_ok, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  IF v_from IS NOT NULL AND v_to IS NOT NULL AND v_from > v_to THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_RANGE');
  END IF;
  IF v_status NOT IN ('all', 'paid', 'pending', 'refunded', 'pay_at_clinic') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_STATUS');
  END IF;
  IF v_search IS NOT NULL THEN
    v_pat := '%' || replace(replace(replace(left(v_search, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  WITH f AS MATERIALIZED (
    SELECT t.* FROM public.billing_tx(_practitioner_id, _unattributed) t
     WHERE (v_from IS NULL OR t.tx_date >= v_from) AND (v_to IS NULL OR t.tx_date <= v_to)
       AND (v_status = 'all' OR t.payment_status = v_status)
       AND (v_mode = 'all' OR t.payment_mode = v_mode)
       AND (v_pat IS NULL OR t.patient_name ILIKE v_pat OR t.service_name ILIKE v_pat OR COALESCE(t.payment_reference, '') ILIKE v_pat)
  ),
  pg AS (
    SELECT * FROM f
     ORDER BY f.tx_date DESC, f.src, f.sort_ts DESC NULLS LAST, f.row_id
     LIMIT v_limit OFFSET v_offset
  )
  SELECT (SELECT count(*) FROM f),
         COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'key', pg.tx_key, 'patient_name', pg.patient_name, 'service_name', pg.service_name,
            'date', pg.tx_date, 'amount', pg.amount, 'commission_percent', pg.commission_percent,
            'commission_amount', pg.commission_amount, 'net_amount', pg.net_amount,
            'settlement_status', pg.settlement_status, 'settlement_label', pg.settlement_label,
            'payment_status', pg.payment_status, 'status', pg.status, 'is_mock', pg.is_mock,
            'payment_mode', pg.payment_mode, 'payment_reference', pg.payment_reference,
            'practitioner_id', pg.practitioner_id)
            ORDER BY pg.tx_date DESC, pg.src, pg.sort_ts DESC NULLS LAST, pg.row_id) FROM pg), '[]'::jsonb)
    INTO v_total, v_rows;
  RETURN jsonb_build_object('ok', true, 'v', 1, 'total', v_total, 'rows', v_rows);
END;
$$;
REVOKE ALL ON FUNCTION public.get_billing_transactions(timestamptz, timestamptz, uuid, text, text, int, int, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_billing_transactions(timestamptz, timestamptz, uuid, text, text, int, int, text, boolean) TO authenticated;

-- One page of the Invoices tab (full invoice rows, newest first).
CREATE OR REPLACE FUNCTION public.get_billing_invoices(
  _practitioner_id uuid DEFAULT NULL,
  _unattributed boolean DEFAULT false,
  _limit int DEFAULT 10,
  _offset int DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $$
DECLARE
  v_clinic uuid;
  v_doc boolean;
  v_lock uuid;
  v_limit int := LEAST(GREATEST(COALESCE(_limit, 10), 1), 1000);
  v_offset int := GREATEST(COALESCE(_offset, 0), 0);
  v_total bigint;
  v_rows jsonb;
BEGIN
  SELECT s.clinic_id, s.is_doctor_login, s.lock_practitioner_id INTO v_clinic, v_doc, v_lock FROM public.billing_scope() s;
  IF (SELECT auth.uid()) IS NULL OR v_clinic IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;

  WITH f AS MATERIALIZED (
    SELECT i.* FROM public.invoices i
     WHERE i.doctor_id = v_clinic
       AND CASE WHEN COALESCE(v_doc, false) THEN v_lock IS NOT NULL AND i.practitioner_id = v_lock
                WHEN _unattributed THEN i.practitioner_id IS NULL
                WHEN _practitioner_id IS NULL THEN true
                ELSE i.practitioner_id = _practitioner_id END
  ),
  pg AS (SELECT * FROM f ORDER BY f.created_at DESC, f.id LIMIT v_limit OFFSET v_offset)
  SELECT (SELECT count(*) FROM f),
         COALESCE((SELECT jsonb_agg(to_jsonb(pg) ORDER BY pg.created_at DESC, pg.id) FROM pg), '[]'::jsonb)
    INTO v_total, v_rows;
  RETURN jsonb_build_object('ok', true, 'v', 1, 'total', v_total, 'rows', v_rows);
END;
$$;
REVOKE ALL ON FUNCTION public.get_billing_invoices(uuid, boolean, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_billing_invoices(uuid, boolean, int, int) TO authenticated;

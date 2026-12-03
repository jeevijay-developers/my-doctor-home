-- Pharmacy Reports: server-side aggregates for the Reports page (sales, GST, HSN, top items,
-- payment mode, margin, purchases, expiry loss, overview cards).
--
-- Source of truth and money rules
--  * Sales = pharmacy_sales rows by created_at (IST calendar day). The schema has no draft or
--    cancelled sale status, so every sale row counts. payment_status is NOT a filter: an unpaid or
--    refunded bill is still a bill.
--  * Gross sales/GST come from the STORED sale lines: line_total (GST-inclusive) and the line's
--    stored gst_rate; GST = round(line_total * rate / (100 + rate), 2), exactly the formula
--    pharmacy_sale_add_lines used to fill pharmacy_sales.gst_amount. Today's item rate is never used.
--  * pharmacy_sales.total_amount/gst_amount are REDUCED by return_sale_line, so they are not used.
--    A return is the 'return_in' stock movement (reference_table = 'pharmacy_sale_lines'); it is
--    netted out on the IST day the return happened, priced pro-rata from the line's stored total
--    exactly as return_sale_line did.
--  * Cost = qty * pharmacy_batches.cost_price of the batch the sale line drew from (a sale spanning
--    batches has one line per batch). It is the batch's cost as stored now.
--  * CGST/SGST: GST is split half and half (intra-state assumption); the schema stores no
--    place of supply.
-- Fail closed: owner or active staff of _doctor_id with the needed permission, else FORBIDDEN.
-- Costs/margins/purchases/write-offs need pharmacy.manage (purchases: manage or purchase).

CREATE INDEX IF NOT EXISTS idx_pharmacy_grn_doctor_received
  ON public.pharmacy_grn (doctor_id, received_date);

-- ---------------------------------------------------------------------------
-- Internal: range + permission check. Raises INVALID_DATE_RANGE / RANGE_TOO_WIDE / FORBIDDEN.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pharmacy_report_check(
  _doctor_id uuid, _from date, _to date, _perms text[]
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_ok boolean := false;
  p text;
BEGIN
  IF _from IS NULL OR _to IS NULL OR _from > _to THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE' USING ERRCODE = '22023';
  END IF;
  IF _to - _from > 366 THEN
    RAISE EXCEPTION 'RANGE_TOO_WIDE' USING ERRCODE = '22023';
  END IF;
  IF v_uid IS NULL OR _doctor_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF v_uid = _doctor_id THEN
    v_ok := true;
  ELSIF COALESCE(public.staff_doctor_id(v_uid) = _doctor_id, false) THEN
    FOREACH p IN ARRAY _perms LOOP
      IF COALESCE(public.staff_has_permission(v_uid, p), false) THEN v_ok := true; END IF;
    END LOOP;
  END IF;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.pharmacy_report_check(uuid, date, date, text[]) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Internal: one signed row per sale line (+) and per return movement (-) in the range.
-- amount/gst/qty/cost are positive for sales and negative for returns, so SUM = net.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pharmacy_report_events(_doctor_id uuid, _from date, _to date)
RETURNS TABLE(
  ev_date date, kind text, sale_id uuid, item_id uuid, batch_id uuid,
  qty numeric, amount numeric, gst numeric, rate numeric, cost numeric
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT (s.created_at AT TIME ZONE 'Asia/Kolkata')::date, 'sale'::text, s.id, l.item_id, l.batch_id,
         l.qty, l.line_total,
         round(l.line_total * l.gst_rate / (100 + l.gst_rate), 2),
         l.gst_rate, l.qty * b.cost_price
    FROM public.pharmacy_sales s
    JOIN public.pharmacy_sale_lines l ON l.sale_id = s.id
    JOIN public.pharmacy_batches b ON b.id = l.batch_id
   WHERE s.doctor_id = _doctor_id
     AND s.created_at >= (_from::timestamp AT TIME ZONE 'Asia/Kolkata')
     AND s.created_at <  ((_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
  UNION ALL
  SELECT (m.created_at AT TIME ZONE 'Asia/Kolkata')::date, 'return'::text, s.id, l.item_id, l.batch_id,
         -m.qty_delta,
         -round(l.line_total * m.qty_delta / l.qty, 2),
         -round(round(l.line_total * m.qty_delta / l.qty, 2) * l.gst_rate / (100 + l.gst_rate), 2),
         l.gst_rate, -(m.qty_delta * b.cost_price)
    FROM public.pharmacy_stock_movements m
    JOIN public.pharmacy_sale_lines l ON l.id = m.reference_id
    JOIN public.pharmacy_sales s ON s.id = l.sale_id AND s.doctor_id = _doctor_id
    JOIN public.pharmacy_batches b ON b.id = l.batch_id
   WHERE m.doctor_id = _doctor_id
     AND m.movement_type = 'return_in'
     AND m.reference_table = 'pharmacy_sale_lines'
     AND m.created_at >= (_from::timestamp AT TIME ZONE 'Asia/Kolkata')
     AND m.created_at <  ((_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata');
$$;
REVOKE ALL ON FUNCTION public.pharmacy_report_events(uuid, date, date) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Sales by day / month (pharmacy.view)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_pharmacy_sales_report(
  _doctor_id uuid, _from date, _to date, _group text DEFAULT 'day'
) RETURNS TABLE(
  period date, bills bigint, gross_sales numeric, returns_amount numeric,
  net_sales numeric, gst_collected numeric, items_sold numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.pharmacy_report_check(_doctor_id, _from, _to, ARRAY['pharmacy.view']);
  IF _group IS NULL OR _group NOT IN ('day', 'month') THEN
    RAISE EXCEPTION 'INVALID_GROUP' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT CASE WHEN _group = 'month' THEN date_trunc('month', e.ev_date)::date ELSE e.ev_date END AS p,
         count(DISTINCT e.sale_id) FILTER (WHERE e.kind = 'sale'),
         COALESCE(sum(e.amount) FILTER (WHERE e.kind = 'sale'), 0),
         COALESCE(-sum(e.amount) FILTER (WHERE e.kind = 'return'), 0),
         COALESCE(sum(e.amount), 0),
         COALESCE(sum(e.gst), 0),
         COALESCE(sum(e.qty), 0)
    FROM public.pharmacy_report_events(_doctor_id, _from, _to) e
   GROUP BY p
   ORDER BY p;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. GST by rate, and by HSN (pharmacy.view). Net of returns.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_pharmacy_gst_summary(_doctor_id uuid, _from date, _to date)
RETURNS TABLE(
  rate_percent numeric, taxable_value numeric, gst_amount numeric,
  cgst_amount numeric, sgst_amount numeric, lines bigint,
  returns_taxable_value numeric, returns_gst_amount numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.pharmacy_report_check(_doctor_id, _from, _to, ARRAY['pharmacy.view']);
  RETURN QUERY
  SELECT g.rate, g.taxable, g.gst, round(g.gst / 2, 2), g.gst - round(g.gst / 2, 2), g.lines,
         g.r_taxable, g.r_gst
    FROM (
      SELECT e.rate,
             sum(e.amount - e.gst) AS taxable,
             sum(e.gst) AS gst,
             count(*) FILTER (WHERE e.kind = 'sale') AS lines,
             COALESCE(-sum(e.amount - e.gst) FILTER (WHERE e.kind = 'return'), 0) AS r_taxable,
             COALESCE(-sum(e.gst) FILTER (WHERE e.kind = 'return'), 0) AS r_gst
        FROM public.pharmacy_report_events(_doctor_id, _from, _to) e
       GROUP BY e.rate
    ) g
   ORDER BY g.rate;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_pharmacy_hsn_summary(_doctor_id uuid, _from date, _to date)
RETURNS TABLE(hsn_code text, rate_percent numeric, quantity numeric, taxable_value numeric, gst_amount numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.pharmacy_report_check(_doctor_id, _from, _to, ARRAY['pharmacy.view']);
  -- A missing HSN comes back as NULL (the UI labels it); capped at 500 rows.
  RETURN QUERY
  SELECT NULLIF(btrim(i.hsn_code), ''), e.rate, sum(e.qty), sum(e.amount - e.gst), sum(e.gst)
    FROM public.pharmacy_report_events(_doctor_id, _from, _to) e
    JOIN public.pharmacy_items i ON i.id = e.item_id
   GROUP BY NULLIF(btrim(i.hsn_code), ''), e.rate
   ORDER BY 1 NULLS LAST, e.rate
   LIMIT 500;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Top items (pharmacy.view). revenue is GST-inclusive and net of returns.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_pharmacy_top_items(
  _doctor_id uuid, _from date, _to date, _limit int DEFAULT 20, _by text DEFAULT 'revenue'
) RETURNS TABLE(item_id uuid, name text, strength text, quantity numeric, revenue numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.pharmacy_report_check(_doctor_id, _from, _to, ARRAY['pharmacy.view']);
  IF _by IS NULL OR _by NOT IN ('revenue', 'quantity') THEN
    RAISE EXCEPTION 'INVALID_ORDER' USING ERRCODE = '22023';
  END IF;
  IF _limit IS NULL OR _limit < 1 OR _limit > 200 THEN
    RAISE EXCEPTION 'INVALID_LIMIT' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT i.id, i.name, i.strength, t.qty, t.rev
    FROM (
      SELECT e.item_id, sum(e.qty) AS qty, sum(e.amount) AS rev
        FROM public.pharmacy_report_events(_doctor_id, _from, _to) e
       GROUP BY e.item_id
      HAVING sum(e.qty) > 0
    ) t
    JOIN public.pharmacy_items i ON i.id = t.item_id
   ORDER BY CASE WHEN _by = 'quantity' THEN t.qty ELSE t.rev END DESC, i.name, i.id
   LIMIT _limit;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Margin (pharmacy.manage). Revenue excludes GST; cost = batch cost_price. Net of returns.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_pharmacy_margin_report(_doctor_id uuid, _from date, _to date)
RETURNS TABLE(
  item_id uuid, name text, quantity numeric, revenue_ex_gst numeric,
  cost numeric, margin numeric, margin_percent numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.pharmacy_report_check(_doctor_id, _from, _to, ARRAY['pharmacy.manage']);
  RETURN QUERY
  SELECT i.id, i.name, t.qty, t.rev, t.cost, t.rev - t.cost,
         CASE WHEN t.rev > 0 THEN round((t.rev - t.cost) / t.rev * 100, 2) END
    FROM (
      SELECT e.item_id, sum(e.qty) AS qty, sum(e.amount - e.gst) AS rev, sum(e.cost) AS cost
        FROM public.pharmacy_report_events(_doctor_id, _from, _to) e
       GROUP BY e.item_id
    ) t
    JOIN public.pharmacy_items i ON i.id = t.item_id
   ORDER BY (t.rev - t.cost) DESC, i.name, i.id
   LIMIT 500;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_pharmacy_margin_totals(_doctor_id uuid, _from date, _to date)
RETURNS TABLE(
  quantity numeric, revenue_ex_gst numeric, cost numeric, margin numeric, margin_percent numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.pharmacy_report_check(_doctor_id, _from, _to, ARRAY['pharmacy.manage']);
  RETURN QUERY
  SELECT t.qty, t.rev, t.cost, t.rev - t.cost,
         CASE WHEN t.rev > 0 THEN round((t.rev - t.cost) / t.rev * 100, 2) END
    FROM (
      SELECT COALESCE(sum(e.qty), 0) AS qty, COALESCE(sum(e.amount - e.gst), 0) AS rev,
             COALESCE(sum(e.cost), 0) AS cost
        FROM public.pharmacy_report_events(_doctor_id, _from, _to) e
    ) t;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Purchases by supplier (pharmacy.manage OR pharmacy.purchase). A GRN row exists only once
-- stock was received (receive_grn), so every GRN counts, by its received_date.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_pharmacy_purchase_summary(_doctor_id uuid, _from date, _to date)
RETURNS TABLE(
  supplier_id uuid, supplier_name text, grns bigint, items_received bigint,
  quantity_received numeric, value_at_cost numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.pharmacy_report_check(_doctor_id, _from, _to, ARRAY['pharmacy.manage', 'pharmacy.purchase']);
  RETURN QUERY
  SELECT sp.id, sp.name, count(DISTINCT g.id), count(DISTINCT l.item_id),
         COALESCE(sum(l.received_qty), 0), COALESCE(sum(l.received_qty * l.unit_cost), 0)
    FROM public.pharmacy_grn g
    JOIN public.pharmacy_suppliers sp ON sp.id = g.supplier_id AND sp.doctor_id = _doctor_id
    JOIN public.pharmacy_grn_lines l ON l.grn_id = g.id
   WHERE g.doctor_id = _doctor_id AND g.received_date BETWEEN _from AND _to
   GROUP BY sp.id, sp.name
   ORDER BY 6 DESC, sp.name, sp.id
   LIMIT 500;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Expiry write-off loss (pharmacy.manage), at the batch's cost.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_pharmacy_expiry_loss(_doctor_id uuid, _from date, _to date)
RETURNS TABLE(item_id uuid, name text, strength text, batches bigint, quantity numeric, cost_lost numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.pharmacy_report_check(_doctor_id, _from, _to, ARRAY['pharmacy.manage']);
  RETURN QUERY
  SELECT i.id, i.name, i.strength, count(DISTINCT m.batch_id), sum(-m.qty_delta),
         sum(-m.qty_delta * b.cost_price)
    FROM public.pharmacy_stock_movements m
    JOIN public.pharmacy_batches b ON b.id = m.batch_id
    JOIN public.pharmacy_items i ON i.id = m.item_id
   WHERE m.doctor_id = _doctor_id AND m.movement_type = 'expiry_writeoff'
     AND m.created_at >= (_from::timestamp AT TIME ZONE 'Asia/Kolkata')
     AND m.created_at <  ((_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
   GROUP BY i.id, i.name, i.strength
   ORDER BY 6 DESC, i.name, i.id
   LIMIT 500;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_pharmacy_expiry_loss_totals(_doctor_id uuid, _from date, _to date)
RETURNS TABLE(items bigint, batches bigint, quantity numeric, cost_lost numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.pharmacy_report_check(_doctor_id, _from, _to, ARRAY['pharmacy.manage']);
  RETURN QUERY
  SELECT count(DISTINCT m.item_id), count(DISTINCT m.batch_id), COALESCE(sum(-m.qty_delta), 0),
         COALESCE(sum(-m.qty_delta * b.cost_price), 0)
    FROM public.pharmacy_stock_movements m
    JOIN public.pharmacy_batches b ON b.id = m.batch_id
   WHERE m.doctor_id = _doctor_id AND m.movement_type = 'expiry_writeoff'
     AND m.created_at >= (_from::timestamp AT TIME ZONE 'Asia/Kolkata')
     AND m.created_at <  ((_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata');
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Sales by payment mode (pharmacy.view). payment_method is NULL for prescription dispenses and
-- unpaid sales; shown as 'unspecified'. A return counts under its ORIGINAL sale's method.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_pharmacy_sales_by_payment(_doctor_id uuid, _from date, _to date)
RETURNS TABLE(
  payment_method text, bills bigint, gross_sales numeric, returns_amount numeric, net_sales numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.pharmacy_report_check(_doctor_id, _from, _to, ARRAY['pharmacy.view']);
  RETURN QUERY
  SELECT COALESCE(s.payment_method, 'unspecified'),
         count(DISTINCT e.sale_id) FILTER (WHERE e.kind = 'sale'),
         COALESCE(sum(e.amount) FILTER (WHERE e.kind = 'sale'), 0),
         COALESCE(-sum(e.amount) FILTER (WHERE e.kind = 'return'), 0),
         COALESCE(sum(e.amount), 0)
    FROM public.pharmacy_report_events(_doctor_id, _from, _to) e
    JOIN public.pharmacy_sales s ON s.id = e.sale_id
   GROUP BY COALESCE(s.payment_method, 'unspecified')
   ORDER BY 5 DESC, 1;
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. Overview cards (pharmacy.view): net sales (GST included, after returns) and bills for
-- today / last 7 days (today and the 6 before) / month to date, IST.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_pharmacy_report_overview(_doctor_id uuid)
RETURNS TABLE(
  today_sales numeric, today_bills bigint,
  last7_sales numeric, last7_bills bigint,
  month_sales numeric, month_bills bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_today date := public.pharmacy_today();
  v_month date := date_trunc('month', public.pharmacy_today())::date;
BEGIN
  PERFORM public.pharmacy_report_check(_doctor_id, v_today, v_today, ARRAY['pharmacy.view']);
  RETURN QUERY
  SELECT COALESCE(sum(e.amount) FILTER (WHERE e.ev_date = v_today), 0),
         count(DISTINCT e.sale_id) FILTER (WHERE e.kind = 'sale' AND e.ev_date = v_today),
         COALESCE(sum(e.amount) FILTER (WHERE e.ev_date >= v_today - 6), 0),
         count(DISTINCT e.sale_id) FILTER (WHERE e.kind = 'sale' AND e.ev_date >= v_today - 6),
         COALESCE(sum(e.amount) FILTER (WHERE e.ev_date >= v_month), 0),
         count(DISTINCT e.sale_id) FILTER (WHERE e.kind = 'sale' AND e.ev_date >= v_month)
    FROM public.pharmacy_report_events(_doctor_id, LEAST(v_month, v_today - 6), v_today) e;
END;
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'get_pharmacy_sales_report(uuid, date, date, text)',
    'get_pharmacy_gst_summary(uuid, date, date)',
    'get_pharmacy_hsn_summary(uuid, date, date)',
    'get_pharmacy_top_items(uuid, date, date, int, text)',
    'get_pharmacy_margin_report(uuid, date, date)',
    'get_pharmacy_margin_totals(uuid, date, date)',
    'get_pharmacy_purchase_summary(uuid, date, date)',
    'get_pharmacy_expiry_loss(uuid, date, date)',
    'get_pharmacy_expiry_loss_totals(uuid, date, date)',
    'get_pharmacy_sales_by_payment(uuid, date, date)',
    'get_pharmacy_report_overview(uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;

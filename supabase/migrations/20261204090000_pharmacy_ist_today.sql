-- The pharmacy "day" is the IST calendar day everywhere. The Inventory page and several views
-- already used IST while pharmacy_sellable_batches, the catalog view, GST lookups and the licence
-- alerts used the database's UTC current_date, so for ~5.5 h around IST midnight a batch the page
-- called expired was still sellable. One function now defines "today"; every pharmacy use of
-- current_date is replaced by it (definitions copied unchanged otherwise; grants are preserved by
-- CREATE OR REPLACE). GST effective dates are calendar dates, so IST is the right day for them too.
-- Left alone: functions that already compute (now() AT TIME ZONE 'Asia/Kolkata')::date inline
-- (write_off_expired_stock, import validators, GRN defaults, WhatsApp) - same value, no gap.
BEGIN;

CREATE OR REPLACE FUNCTION public.pharmacy_today()
RETURNS date
LANGUAGE sql
STABLE
SET search_path = public
AS $$ SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date $$;

REVOKE ALL ON FUNCTION public.pharmacy_today() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pharmacy_today() TO authenticated, service_role;

-- Sellable batches: stock > 0 and not expired (a batch expiring TODAY is still sellable).
CREATE OR REPLACE VIEW public.pharmacy_sellable_batches
WITH (security_invoker = true) AS
SELECT *
FROM public.pharmacy_batches
WHERE stock_qty > 0 AND expiry_date >= public.pharmacy_today();

CREATE OR REPLACE VIEW public.pharmacy_catalog_v
WITH (security_invoker = true) AS
SELECT
  i.id, i.doctor_id, i.name, i.generic_name, i.brand_name, i.strength, i.form, i.hsn_code,
  i.manufacturer, i.schedule_class, i.unit_of_measure, i.pack_size, i.reorder_level, i.reorder_qty,
  i.shelf_location, i.is_active, i.created_at, i.updated_at,
  g.rate_percent   AS gst_rate,
  g.effective_from AS gst_effective_from,
  COALESCE(s.qty, 0) AS stock_qty,
  (i.reorder_level > 0 AND COALESCE(s.qty, 0) < i.reorder_level) AS is_low_stock
FROM public.pharmacy_items i
LEFT JOIN LATERAL (
  -- The rate that applies today (same rule as get_pharmacy_item_gst_rate). A rate dated in the
  -- future does not show until its date.
  SELECT r.rate_percent, r.effective_from
    FROM public.pharmacy_gst_rates r
   WHERE r.item_id = i.id
     AND r.effective_from <= public.pharmacy_today()
     AND public.pharmacy_today() <= COALESCE(r.effective_to, 'infinity'::date)
   ORDER BY r.effective_from DESC
   LIMIT 1
) g ON true
LEFT JOIN LATERAL (
  -- Sellable stock: same predicate as pharmacy_sellable_batches (positive stock, not expired).
  SELECT sum(b.stock_qty) AS qty
    FROM public.pharmacy_batches b
   WHERE b.item_id = i.id AND b.stock_qty > 0 AND b.expiry_date >= public.pharmacy_today()
) s ON true;

CREATE OR REPLACE VIEW public.pharmacy_stock_v
WITH (security_invoker = true) AS
WITH d AS (SELECT public.pharmacy_today() AS today)
SELECT
  i.doctor_id,
  i.id AS item_id,
  i.name,
  i.strength,
  i.form,
  i.is_active,
  i.reorder_level,
  i.reorder_qty,
  s.sellable_qty,
  s.expired_qty,
  s.batch_count,
  s.has_batches,
  s.nearest_expiry,
  s.expiring_30_qty,
  s.expiring_90_qty,
  s.value_mrp,
  s.value_cost,
  s.expired_value_cost,
  (i.is_active AND i.reorder_level > 0 AND s.sellable_qty < i.reorder_level) AS is_low_stock,
  (i.is_active AND s.sellable_qty = 0 AND (s.has_batches OR i.reorder_level > 0)) AS is_out_of_stock
FROM public.pharmacy_items i
CROSS JOIN d
LEFT JOIN LATERAL (
  SELECT
    COALESCE(sum(b.stock_qty) FILTER (WHERE b.expiry_date >= d.today), 0) AS sellable_qty,
    COALESCE(sum(b.stock_qty) FILTER (WHERE b.expiry_date < d.today), 0) AS expired_qty,
    count(*) FILTER (WHERE b.stock_qty > 0) AS batch_count,
    count(*) > 0 AS has_batches,
    min(b.expiry_date) FILTER (WHERE b.stock_qty > 0 AND b.expiry_date >= d.today) AS nearest_expiry,
    COALESCE(sum(b.stock_qty) FILTER (WHERE b.expiry_date >= d.today AND b.expiry_date <= d.today + 30), 0) AS expiring_30_qty,
    COALESCE(sum(b.stock_qty) FILTER (WHERE b.expiry_date >= d.today AND b.expiry_date <= d.today + 90), 0) AS expiring_90_qty,
    COALESCE(sum(b.stock_qty * b.mrp) FILTER (WHERE b.expiry_date >= d.today), 0) AS value_mrp,
    COALESCE(sum(b.stock_qty * b.cost_price) FILTER (WHERE b.expiry_date >= d.today), 0) AS value_cost,
    COALESCE(sum(b.stock_qty * b.cost_price) FILTER (WHERE b.expiry_date < d.today), 0) AS expired_value_cost
  FROM public.pharmacy_batches b
  WHERE b.item_id = i.id
) s ON true
-- inactive items stay visible while they still hold stock
WHERE i.is_active OR s.sellable_qty > 0 OR s.expired_qty > 0;

CREATE OR REPLACE VIEW public.pharmacy_batches_v
WITH (security_invoker = true) AS
WITH d AS (SELECT public.pharmacy_today() AS today)
SELECT
  b.id,
  b.doctor_id,
  b.item_id,
  i.name AS item_name,
  i.strength,
  i.form,
  i.is_active AS item_is_active,
  b.batch_number,
  b.expiry_date,
  b.mrp,
  b.stock_qty,
  b.shelf_location,
  b.created_at,
  (b.expiry_date - d.today) AS days_to_expiry,
  CASE
    WHEN b.expiry_date < d.today THEN 'expired'
    WHEN b.expiry_date <= d.today + 30 THEN 'critical'
    WHEN b.expiry_date <= d.today + 90 THEN 'warning'
    ELSE 'ok'
  END AS expiry_status
FROM public.pharmacy_batches b
JOIN public.pharmacy_items i ON i.id = b.item_id
CROSS JOIN d;

CREATE OR REPLACE FUNCTION public.get_pharmacy_item_gst_rate(_item_id uuid, _as_of date DEFAULT public.pharmacy_today())
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_doctor_id uuid := COALESCE(public.staff_doctor_id((SELECT auth.uid())), (SELECT auth.uid()));
  v_item_doctor_id uuid;
  v_rate numeric;
BEGIN
  SELECT doctor_id INTO v_item_doctor_id FROM public.pharmacy_items WHERE id = _item_id;
  IF v_item_doctor_id IS NULL OR v_item_doctor_id <> v_doctor_id THEN
    RAISE EXCEPTION 'ITEM_NOT_FOUND' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT (
    public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view')
    OR public.staff_has_permission((SELECT auth.uid()), 'pharmacy.manage')
    OR public.staff_has_permission((SELECT auth.uid()), 'pharmacy.purchase')
    OR public.staff_has_permission((SELECT auth.uid()), 'pharmacy.dispense')
    OR (SELECT auth.uid()) = v_doctor_id
  ) THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT rate_percent INTO v_rate
  FROM public.pharmacy_gst_rates
  WHERE item_id = _item_id
    AND _as_of >= effective_from
    AND _as_of <= COALESCE(effective_to, 'infinity'::date);

  RETURN v_rate; -- NULL when the item has no rate row yet for this date — see edge cases
END;
$$;

CREATE OR REPLACE FUNCTION public.pharmacy_sale_add_lines(_sale_id uuid, _doctor_id uuid, _lines jsonb)
RETURNS numeric[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_line jsonb;
  v_item_id uuid;
  v_qty numeric;
  v_pack_size numeric;
  v_gst_rate numeric;
  v_batch RECORD;
  v_unit_price numeric;
  v_line_total numeric;
  v_total numeric := 0;
  v_gst_total numeric := 0;
BEGIN
  IF COALESCE(current_setting('app.pharmacy_sales_rpc', true), '') <> 'on' THEN
    RAISE EXCEPTION 'INTERNAL_RPC_ONLY' USING ERRCODE = 'insufficient_privilege';
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(_lines)
  LOOP
    BEGIN
      v_item_id := (v_line ->> 'item_id')::uuid;
      v_qty := (v_line ->> 'qty')::numeric;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'INVALID_LINE' USING ERRCODE = 'check_violation';
    END;
    IF v_item_id IS NULL OR v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'INVALID_QTY' USING ERRCODE = 'check_violation';
    END IF;

    SELECT pack_size INTO v_pack_size FROM public.pharmacy_items
     WHERE id = v_item_id AND doctor_id = _doctor_id AND is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ITEM_NOT_FOUND' USING ERRCODE = 'check_violation';
    END IF;

    v_gst_rate := public.get_pharmacy_item_gst_rate(v_item_id, public.pharmacy_today());
    IF v_gst_rate IS NULL THEN
      RAISE EXCEPTION 'GST_RATE_NOT_SET' USING ERRCODE = 'check_violation';
    END IF;

    -- get_fefo_batches raises INSUFFICIENT_STOCK itself when it cannot cover v_qty.
    FOR v_batch IN SELECT * FROM public.get_fefo_batches(v_item_id, v_qty)
    LOOP
      v_unit_price := public.compute_prorata_mrp(v_batch.mrp, v_pack_size, 1);
      -- Priced from the pack MRP directly (not unit_price * qty) so rounding never drifts.
      v_line_total := public.compute_prorata_mrp(v_batch.mrp, v_pack_size, v_batch.available_qty);

      INSERT INTO public.pharmacy_sale_lines (sale_id, item_id, batch_id, qty, unit_price, gst_rate, line_total)
      VALUES (_sale_id, v_item_id, v_batch.batch_id, v_batch.available_qty, v_unit_price, v_gst_rate, v_line_total);

      PERFORM public.consume_stock(v_batch.batch_id, v_batch.available_qty, 'sale', 'pharmacy_sales', _sale_id);

      v_total := v_total + v_line_total;
      -- MRP is GST-inclusive by law (Legal Metrology), so GST is EXTRACTED from the line total, never added on top.
      v_gst_total := v_gst_total + round(v_line_total * v_gst_rate / (100 + v_gst_rate), 2);
    END LOOP;
  END LOOP;

  RETURN ARRAY[v_total, v_gst_total];
END;
$$;

CREATE OR REPLACE FUNCTION public.get_pharmacy_license_alerts(_doctor_id uuid)
RETURNS TABLE(kind text, expiry date, days_remaining int)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller uuid := (SELECT auth.uid());
BEGIN
  IF NOT COALESCE(
    v_caller = _doctor_id
    OR (public.staff_doctor_id(v_caller) = _doctor_id
        AND COALESCE(public.staff_has_permission(v_caller, 'pharmacy.view'), false)),
    false
  ) THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT 'pharmacy_license'::text, s.pharmacy_license_expiry,
         (s.pharmacy_license_expiry - public.pharmacy_today())::int
    FROM public.pharmacy_settings s
   WHERE s.doctor_id = _doctor_id
     AND s.pharmacy_license_expiry IS NOT NULL
     AND s.pharmacy_license_expiry <= public.pharmacy_today() + 60
  UNION ALL
  SELECT 'pharmacist_registration'::text, s.pharmacist_registration_expiry,
         (s.pharmacist_registration_expiry - public.pharmacy_today())::int
    FROM public.pharmacy_settings s
   WHERE s.doctor_id = _doctor_id
     AND s.pharmacist_registration_expiry IS NOT NULL
     AND s.pharmacist_registration_expiry <= public.pharmacy_today() + 60;
END;
$$;

COMMIT;

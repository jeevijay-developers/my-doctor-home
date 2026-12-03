-- Pharmacy Inventory page: server-side stock + batch views, a summary RPC and an expired-stock
-- write-off RPC. The page used to download every item and batch and aggregate in the browser, which
-- silently truncated at PostgREST's 1000-row cap and hid inactive items that still hold stock.
--
-- "Today" is the IST calendar day, the same day the page shows. (The sale guard's
-- pharmacy_sellable_batches uses the database's current_date; the two can differ for a few hours
-- around IST midnight. A batch the page calls expired is still blocked from sale by that view only
-- after UTC midnight. Kept as is so the page agrees with itself.)
BEGIN;

CREATE OR REPLACE VIEW public.pharmacy_stock_v
WITH (security_invoker = true) AS
WITH d AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today)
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
WITH d AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today)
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

REVOKE ALL ON public.pharmacy_stock_v, public.pharmacy_batches_v FROM PUBLIC, anon;
GRANT SELECT ON public.pharmacy_stock_v, public.pharmacy_batches_v TO authenticated;

-- Supports the per-item batch lookup inside the stock view and the batch list ordering.
CREATE INDEX IF NOT EXISTS idx_pharmacy_batches_item ON public.pharmacy_batches (doctor_id, item_id);
CREATE INDEX IF NOT EXISTS idx_pharmacy_batches_expiry ON public.pharmacy_batches (doctor_id, expiry_date);

-- One-row KPI summary for the page header. SECURITY INVOKER: the caller's RLS decides what it sees.
CREATE OR REPLACE FUNCTION public.get_inventory_summary(_doctor_id uuid)
RETURNS TABLE(
  stocked_items bigint, low_stock_items bigint, out_of_stock_items bigint,
  expiring_30_batches bigint, expiring_30_qty numeric,
  expiring_90_batches bigint,
  expired_batches bigint, expired_qty numeric, expired_value_cost numeric,
  value_mrp numeric, value_cost numeric
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT
    (SELECT count(*) FROM public.pharmacy_stock_v WHERE doctor_id = _doctor_id AND sellable_qty > 0),
    (SELECT count(*) FROM public.pharmacy_stock_v WHERE doctor_id = _doctor_id AND is_low_stock),
    (SELECT count(*) FROM public.pharmacy_stock_v WHERE doctor_id = _doctor_id AND is_out_of_stock),
    (SELECT count(*) FROM public.pharmacy_batches_v WHERE doctor_id = _doctor_id AND stock_qty > 0 AND expiry_status = 'critical'),
    (SELECT COALESCE(sum(stock_qty), 0) FROM public.pharmacy_batches_v WHERE doctor_id = _doctor_id AND expiry_status = 'critical'),
    (SELECT count(*) FROM public.pharmacy_batches_v WHERE doctor_id = _doctor_id AND stock_qty > 0 AND expiry_status IN ('critical', 'warning')),
    (SELECT count(*) FROM public.pharmacy_batches_v WHERE doctor_id = _doctor_id AND stock_qty > 0 AND expiry_status = 'expired'),
    (SELECT COALESCE(sum(stock_qty), 0) FROM public.pharmacy_batches_v WHERE doctor_id = _doctor_id AND expiry_status = 'expired'),
    (SELECT COALESCE(sum(expired_value_cost), 0) FROM public.pharmacy_stock_v WHERE doctor_id = _doctor_id),
    (SELECT COALESCE(sum(value_mrp), 0) FROM public.pharmacy_stock_v WHERE doctor_id = _doctor_id),
    (SELECT COALESCE(sum(value_cost), 0) FROM public.pharmacy_stock_v WHERE doctor_id = _doctor_id);
$$;

-- Takes expired batches off the shelf: zeroes the stock and records an 'expiry_writeoff' movement
-- (that movement type has existed since Module 3 but nothing wrote it). All-or-nothing; every
-- batch must be expired and belong to a clinic the caller manages.
CREATE OR REPLACE FUNCTION public.write_off_expired_stock(_batch_ids uuid[], _reason text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ids uuid[];
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_reason text := COALESCE(NULLIF(trim(_reason), ''), 'Expired stock written off');
  v_uid uuid := (SELECT auth.uid());
  r record;
  v_found int := 0;
  v_changed int := 0;
BEGIN
  IF length(v_reason) > 200 THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  v_ids := ARRAY(SELECT DISTINCT x FROM unnest(_batch_ids) AS x WHERE x IS NOT NULL ORDER BY x);
  IF COALESCE(array_length(v_ids, 1), 0) = 0 OR array_length(v_ids, 1) > 500 THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;

  FOR r IN
    SELECT id, doctor_id, item_id, expiry_date, stock_qty
    FROM public.pharmacy_batches WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE
  LOOP
    v_found := v_found + 1;
    IF NOT COALESCE(
      v_uid = r.doctor_id
      OR (public.staff_doctor_id(v_uid) = r.doctor_id AND public.staff_has_permission(v_uid, 'pharmacy.manage')),
      false
    ) THEN
      RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF r.expiry_date >= v_today THEN
      RAISE EXCEPTION 'NOT_EXPIRED' USING ERRCODE = 'check_violation';
    END IF;
    IF r.stock_qty > 0 THEN
      PERFORM set_config('app.pharmacy_rpc', '1', true);
      UPDATE public.pharmacy_batches SET stock_qty = 0 WHERE id = r.id;
      INSERT INTO public.pharmacy_stock_movements (doctor_id, batch_id, item_id, movement_type, qty_delta, reason, created_by)
      VALUES (r.doctor_id, r.id, r.item_id, 'expiry_writeoff', -r.stock_qty, v_reason, v_uid);
      PERFORM set_config('app.pharmacy_rpc', '0', true);
      v_changed := v_changed + 1;
    END IF;
  END LOOP;

  IF v_found <> array_length(v_ids, 1) THEN
    RAISE EXCEPTION 'BATCH_NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN v_changed;
END;
$$;

REVOKE ALL ON FUNCTION public.get_inventory_summary(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.write_off_expired_stock(uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_inventory_summary(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.write_off_expired_stock(uuid[], text) TO authenticated;

COMMIT;

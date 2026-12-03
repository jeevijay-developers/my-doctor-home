-- Pharmacy catalog list page: one view with everything the list needs (current GST rate, sellable
-- stock, low-stock flag) so search / filter / sort / paging all run in the database, plus a bulk
-- GST-rate RPC. CSV-imported items start with NO GST rate and Module 5 refuses to sell an item
-- without one (GST_RATE_NOT_SET), so setting rates for many items at once is a core workflow.

-- security_invoker: the caller's own RLS on pharmacy_items / pharmacy_gst_rates / pharmacy_batches
-- applies, so a clinic only ever sees its own rows and staff need pharmacy.view.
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
     AND r.effective_from <= current_date
     AND current_date <= COALESCE(r.effective_to, 'infinity'::date)
   ORDER BY r.effective_from DESC
   LIMIT 1
) g ON true
LEFT JOIN LATERAL (
  -- Sellable stock: same predicate as pharmacy_sellable_batches (positive stock, not expired).
  SELECT sum(b.stock_qty) AS qty
    FROM public.pharmacy_batches b
   WHERE b.item_id = i.id AND b.stock_qty > 0 AND b.expiry_date >= current_date
) s ON true;

REVOKE ALL ON public.pharmacy_catalog_v FROM PUBLIC, anon;
GRANT SELECT ON public.pharmacy_catalog_v TO authenticated;

-- Sets one GST rate for many items. All-or-nothing. Items that already have exactly this rate in
-- force are left alone (no churn in the rate history). Same dating rule as set_pharmacy_gst_rate:
-- the new date must be after the start of the item's current open rate; the previous rate is
-- closed the day before. Never rewrites history.
CREATE OR REPLACE FUNCTION public.set_pharmacy_gst_rate_bulk(
  _item_ids uuid[],
  _rate_percent numeric,
  _effective_from date
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_doctor_id uuid;
  v_id uuid;
  v_open_id uuid;
  v_open_from date;
  v_open_rate numeric;
  v_changed integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  v_doctor_id := COALESCE(public.staff_doctor_id(v_uid), v_uid);
  -- Fail closed: owner, or staff with pharmacy.manage. A NULL anywhere refuses.
  IF NOT COALESCE(v_doctor_id = v_uid OR public.staff_has_permission(v_uid, 'pharmacy.manage'), false) THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF _rate_percent IS NULL OR _rate_percent NOT IN (0, 5, 12, 18, 28) THEN
    RAISE EXCEPTION 'RATE_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  IF _effective_from IS NULL THEN
    RAISE EXCEPTION 'EFFECTIVE_FROM_REQUIRED' USING ERRCODE = 'check_violation';
  END IF;
  IF _item_ids IS NULL OR cardinality(_item_ids) = 0 THEN
    RAISE EXCEPTION 'NO_ITEMS' USING ERRCODE = 'check_violation';
  END IF;
  IF cardinality(_item_ids) > 1000 THEN
    RAISE EXCEPTION 'TOO_MANY_ITEMS' USING ERRCODE = 'check_violation';
  END IF;

  -- Every id must be one of this clinic's items (duplicates in the array are fine).
  IF (SELECT count(*) FROM public.pharmacy_items
       WHERE id = ANY(_item_ids) AND doctor_id = v_doctor_id)
     <> (SELECT count(DISTINCT x) FROM unnest(_item_ids) AS x) THEN
    RAISE EXCEPTION 'ITEM_NOT_FOUND' USING ERRCODE = 'check_violation';
  END IF;

  -- Sorted so two concurrent bulk calls lock rows in the same order.
  FOR v_id IN SELECT DISTINCT x FROM unnest(_item_ids) AS x ORDER BY x LOOP
    v_open_id := NULL; v_open_from := NULL; v_open_rate := NULL;
    SELECT id, effective_from, rate_percent INTO v_open_id, v_open_from, v_open_rate
      FROM public.pharmacy_gst_rates
     WHERE item_id = v_id AND effective_to IS NULL
       FOR UPDATE;

    IF v_open_id IS NOT NULL AND v_open_rate = _rate_percent AND v_open_from <= _effective_from THEN
      CONTINUE; -- already in force
    END IF;
    IF v_open_id IS NOT NULL AND _effective_from <= v_open_from THEN
      RAISE EXCEPTION 'EFFECTIVE_FROM_NOT_AFTER_CURRENT' USING ERRCODE = 'check_violation';
    END IF;
    IF v_open_id IS NOT NULL THEN
      UPDATE public.pharmacy_gst_rates SET effective_to = _effective_from - 1 WHERE id = v_open_id;
    END IF;
    INSERT INTO public.pharmacy_gst_rates (item_id, rate_percent, effective_from, created_by)
    VALUES (v_id, _rate_percent, _effective_from, v_uid);
    v_changed := v_changed + 1;
  END LOOP;

  RETURN v_changed;
END;
$$;

REVOKE ALL ON FUNCTION public.set_pharmacy_gst_rate_bulk(uuid[], numeric, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_pharmacy_gst_rate_bulk(uuid[], numeric, date) TO authenticated;

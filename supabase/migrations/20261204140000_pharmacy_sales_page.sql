-- Pharmacy Sales page: price preview before confirming, a searchable/paged sales list, one sale's
-- detail (with what is still returnable) and "mark paid" for sales recorded as pay-later.
-- Tests: supabase/tests/pharmacy/16_sales_page.sql
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Preview: exactly what create_otc_sale would charge, written to nothing.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_pharmacy_sale_preview(_doctor_id uuid, _lines jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_line jsonb;
  v_item public.pharmacy_items%ROWTYPE;
  v_item_id uuid;
  v_qty numeric;
  v_gst numeric;
  v_batch record;
  v_amount numeric;
  v_gst_amount numeric;
  v_batches jsonb;
  v_sellable numeric;
  v_nearest date;
  v_err text;
  v_out jsonb := '[]'::jsonb;
  v_total numeric := 0;
  v_gst_total numeric := 0;
  v_all_ok boolean := true;
BEGIN
  IF NOT COALESCE(public.pharmacy_caller_can(_doctor_id, 'pharmacy.dispense'), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _lines IS NULL OR jsonb_typeof(_lines) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_LINE' USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_array_length(_lines) > 100 THEN
    RAISE EXCEPTION 'TOO_MANY_LINES' USING ERRCODE = 'check_violation';
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(_lines)
  LOOP
    v_err := NULL; v_amount := 0; v_gst_amount := 0; v_batches := '[]'::jsonb;
    v_sellable := 0; v_nearest := NULL; v_gst := NULL;
    BEGIN
      v_item_id := (v_line ->> 'item_id')::uuid;
      v_qty := (v_line ->> 'qty')::numeric;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      v_item_id := NULL; v_qty := NULL;
    END;

    SELECT * INTO v_item FROM public.pharmacy_items WHERE id = v_item_id AND doctor_id = _doctor_id;
    IF NOT FOUND OR NOT v_item.is_active THEN
      v_err := 'ITEM_NOT_FOUND';
    ELSIF v_qty IS NULL OR v_qty <= 0 THEN
      v_err := 'INVALID_QTY';
    ELSE
      SELECT sv.sellable_qty, sv.nearest_expiry INTO v_sellable, v_nearest
        FROM public.pharmacy_stock_v sv WHERE sv.item_id = v_item.id AND sv.doctor_id = _doctor_id;
      v_gst := public.get_pharmacy_item_gst_rate(v_item.id, public.pharmacy_today());
      IF v_gst IS NULL THEN
        v_err := 'GST_RATE_NOT_SET';
      ELSE
        BEGIN
          FOR v_batch IN SELECT * FROM public.get_fefo_batches(v_item.id, v_qty)
          LOOP
            v_amount := v_amount + public.compute_prorata_mrp(v_batch.mrp, v_item.pack_size, v_batch.available_qty);
            v_gst_amount := v_gst_amount + round(
              public.compute_prorata_mrp(v_batch.mrp, v_item.pack_size, v_batch.available_qty) * v_gst / (100 + v_gst), 2);
            v_batches := v_batches || jsonb_build_object(
              'batch_number', v_batch.batch_number, 'expiry_date', v_batch.expiry_date,
              'qty', v_batch.available_qty, 'mrp', v_batch.mrp);
          END LOOP;
        EXCEPTION WHEN OTHERS THEN
          IF SQLERRM LIKE '%INSUFFICIENT_STOCK%' THEN
            v_err := 'INSUFFICIENT_STOCK'; v_amount := 0; v_gst_amount := 0; v_batches := '[]'::jsonb;
          ELSE
            RAISE;
          END IF;
        END;
      END IF;
    END IF;

    IF v_err IS NOT NULL THEN v_all_ok := false; ELSE
      v_total := v_total + v_amount; v_gst_total := v_gst_total + v_gst_amount;
    END IF;
    v_out := v_out || jsonb_build_object(
      'item_id', v_item_id, 'name', v_item.name, 'strength', v_item.strength, 'form', v_item.form,
      'schedule_class', v_item.schedule_class, 'pack_size', v_item.pack_size, 'qty', v_qty,
      'gst_rate', v_gst, 'amount', v_amount, 'gst_amount', v_gst_amount,
      'unit_price', CASE WHEN v_err IS NULL AND v_qty > 0 THEN round(v_amount / v_qty, 4) END,
      'sellable_qty', COALESCE(v_sellable, 0), 'nearest_expiry', v_nearest,
      'batches', v_batches, 'ok', v_err IS NULL, 'error', v_err);
  END LOOP;

  RETURN jsonb_build_object('lines', v_out, 'total', v_total, 'gst_total', v_gst_total, 'all_ok', v_all_ok);
END;
$$;
REVOKE ALL ON FUNCTION public.get_pharmacy_sale_preview(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_sale_preview(uuid, jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. Sales list: search, status and date filters, paging, and totals for the whole filter.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_pharmacy_sales_page(
  _doctor_id uuid, _search text DEFAULT NULL, _status text DEFAULT NULL,
  _from date DEFAULT NULL, _to date DEFAULT NULL, _limit int DEFAULT 25, _offset int DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_limit int := LEAST(GREATEST(COALESCE(_limit, 25), 1), 100);
  v_offset int := GREATEST(COALESCE(_offset, 0), 0);
  v_q text := NULLIF(btrim(left(COALESCE(_search, ''), 80)), '');
  v_like text;
  v_result jsonb;
BEGIN
  IF NOT COALESCE(public.pharmacy_caller_can(_doctor_id, 'pharmacy.view'), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _status IS NOT NULL AND _status NOT IN ('paid', 'unpaid', 'refunded') THEN
    RAISE EXCEPTION 'INVALID_STATUS' USING ERRCODE = 'check_violation';
  END IF;
  IF _from IS NOT NULL AND _to IS NOT NULL AND _from > _to THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE' USING ERRCODE = 'check_violation';
  END IF;
  IF v_q IS NOT NULL THEN
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  WITH base AS (
    SELECT s.*, COALESCE(s.patient_name_snapshot, p.name) AS pname, i.invoice_number
      FROM public.pharmacy_sales s
      LEFT JOIN public.patients p ON p.id = s.patient_id
      LEFT JOIN public.invoices i ON i.id = s.invoice_id
     WHERE s.doctor_id = _doctor_id
       AND (_status IS NULL OR s.payment_status = _status)
       AND (_from IS NULL OR (s.created_at AT TIME ZONE 'Asia/Kolkata')::date >= _from)
       AND (_to IS NULL OR (s.created_at AT TIME ZONE 'Asia/Kolkata')::date <= _to)
       AND (v_q IS NULL
            OR COALESCE(s.patient_name_snapshot, p.name, '') ILIKE v_like
            OR COALESCE(i.invoice_number, '') ILIKE v_like
            OR COALESCE(s.label_number::text, '') = v_q
            OR EXISTS (SELECT 1 FROM public.pharmacy_sale_lines l JOIN public.pharmacy_items it ON it.id = l.item_id
                        WHERE l.sale_id = s.id AND it.name ILIKE v_like))
  ), page AS (
    SELECT * FROM base ORDER BY created_at DESC, id LIMIT v_limit OFFSET v_offset
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM base),
    'sum_total', (SELECT COALESCE(sum(total_amount), 0) FROM base),
    'sum_gst', (SELECT COALESCE(sum(gst_amount), 0) FROM base),
    'unpaid_count', (SELECT count(*) FROM base WHERE payment_status = 'unpaid'),
    'unpaid_amount', (SELECT COALESCE(sum(total_amount), 0) FROM base WHERE payment_status = 'unpaid'),
    'rows', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pg.id, 'created_at', pg.created_at, 'sale_type', pg.sale_type,
        'total_amount', pg.total_amount, 'gst_amount', pg.gst_amount,
        'payment_status', pg.payment_status, 'payment_method', pg.payment_method,
        'patient_name', pg.pname, 'label_number', pg.label_number, 'invoice_number', pg.invoice_number,
        'line_count', (SELECT count(*) FROM public.pharmacy_sale_lines l WHERE l.sale_id = pg.id),
        'items', (SELECT string_agg(name, ', ') FROM (
                    SELECT it.name FROM public.pharmacy_sale_lines l JOIN public.pharmacy_items it ON it.id = l.item_id
                     WHERE l.sale_id = pg.id ORDER BY it.name LIMIT 3) x),
        'has_returns', EXISTS (
          SELECT 1 FROM public.pharmacy_stock_movements m
           WHERE m.movement_type = 'return_in' AND m.reference_table = 'pharmacy_sale_lines'
             AND m.reference_id IN (SELECT l.id FROM public.pharmacy_sale_lines l WHERE l.sale_id = pg.id))
      ) ORDER BY pg.created_at DESC, pg.id) FROM page pg), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_pharmacy_sales_page(uuid, text, text, date, date, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_sales_page(uuid, text, text, date, date, int, int) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. One sale in full, including how much of each line can still be returned.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_pharmacy_sale_detail(_sale_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  s public.pharmacy_sales%ROWTYPE;
  v_inv text;
  v_pname text;
BEGIN
  SELECT * INTO s FROM public.pharmacy_sales WHERE id = _sale_id;
  IF NOT FOUND OR NOT COALESCE(public.pharmacy_caller_can(s.doctor_id, 'pharmacy.view'), false) THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;
  SELECT invoice_number INTO v_inv FROM public.invoices WHERE id = s.invoice_id;
  SELECT COALESCE(s.patient_name_snapshot, p.name) INTO v_pname FROM (SELECT 1) x LEFT JOIN public.patients p ON p.id = s.patient_id;

  RETURN jsonb_build_object(
    'id', s.id, 'created_at', s.created_at, 'sale_type', s.sale_type,
    'total_amount', s.total_amount, 'gst_amount', s.gst_amount,
    'payment_status', s.payment_status, 'payment_method', s.payment_method, 'payment_reference', s.payment_reference,
    'patient_name', v_pname, 'label_number', s.label_number, 'invoice_number', v_inv,
    'prescriber_name', s.prescriber_name_snapshot,
    'lines', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'line_id', l.id, 'item_id', l.item_id, 'name', it.name, 'strength', it.strength, 'form', it.form,
        'batch_number', b.batch_number, 'expiry_date', b.expiry_date,
        'qty', l.qty, 'unit_price', l.unit_price, 'gst_rate', l.gst_rate, 'line_total', l.line_total,
        'returned_qty', r.returned,
        'returnable_qty', l.qty - r.returned
      ) ORDER BY it.name, b.expiry_date)
      FROM public.pharmacy_sale_lines l
      JOIN public.pharmacy_items it ON it.id = l.item_id
      JOIN public.pharmacy_batches b ON b.id = l.batch_id
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(m.qty_delta), 0) AS returned FROM public.pharmacy_stock_movements m
         WHERE m.movement_type = 'return_in' AND m.reference_table = 'pharmacy_sale_lines' AND m.reference_id = l.id) r
     WHERE l.sale_id = s.id), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_pharmacy_sale_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_sale_detail(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Pay later -> paid. Only an unpaid sale can be marked, and only once.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_pharmacy_sale_paid(_sale_id uuid, _method text, _reference text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  s public.pharmacy_sales%ROWTYPE;
  v_ref text := NULLIF(btrim(left(COALESCE(_reference, ''), 60)), '');
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _method IS NULL OR _method NOT IN ('cash', 'upi', 'card', 'online') THEN
    RAISE EXCEPTION 'PAYMENT_METHOD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO s FROM public.pharmacy_sales WHERE id = _sale_id FOR UPDATE;
  IF NOT FOUND OR NOT COALESCE(public.pharmacy_caller_can(s.doctor_id, 'pharmacy.dispense'), false) THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;
  IF s.payment_status <> 'unpaid' THEN
    RAISE EXCEPTION 'ALREADY_PAID' USING ERRCODE = 'check_violation';
  END IF;

  PERFORM set_config('app.pharmacy_sales_rpc', 'on', true);
  UPDATE public.pharmacy_sales
     SET payment_status = 'paid', payment_method = _method, payment_reference = v_ref
   WHERE id = s.id;
  IF s.invoice_id IS NOT NULL THEN
    UPDATE public.invoices SET payment_method = _method, payment_reference = v_ref WHERE id = s.invoice_id;
  END IF;
  PERFORM set_config('app.pharmacy_sales_rpc', 'off', true);
END;
$$;
REVOKE ALL ON FUNCTION public.mark_pharmacy_sale_paid(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_pharmacy_sale_paid(uuid, text, text) TO authenticated;

COMMIT;

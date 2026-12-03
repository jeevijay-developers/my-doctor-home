-- Pharmacy: close the old receive_grn bypass, validate shelf, and add the pay-later (outstanding) list.
--  1. receive_grn is no longer callable by clients. Every receipt goes through receive_grn_with_invoice,
--     which checks the supplier invoice (duplicate / future date), a closed PO and the shelf length.
--  2. get_pharmacy_outstanding(): unpaid ("pay later") bills grouped by customer, with ageing.
--  3. mark_pharmacy_sales_paid(): settle several of one customer's bills in one call.
BEGIN;

-- ---------------------------------------------------------------------------
-- 1. receive_grn becomes internal. receive_grn_with_invoice (SECURITY DEFINER, same owner) still calls it.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.receive_grn(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.receive_grn_with_invoice(
  _po_id uuid, _supplier_id uuid, _lines jsonb, _invoice_number text, _invoice_date date
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_clinic uuid := public.pharmacy_caller_clinic('pharmacy.purchase');
  v_inv text := NULLIF(btrim(left(COALESCE(_invoice_number, ''), 60)), '');
  v_grn uuid;
  v_line jsonb;
BEGIN
  IF _invoice_date IS NOT NULL AND _invoice_date > public.pharmacy_today() THEN
    RAISE EXCEPTION 'INVOICE_DATE_IN_FUTURE';
  END IF;
  IF v_inv IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.pharmacy_grn WHERE doctor_id = v_clinic AND supplier_id = _supplier_id
       AND lower(btrim(supplier_invoice_number)) = lower(v_inv)) THEN
    RAISE EXCEPTION 'DUPLICATE_INVOICE';
  END IF;
  IF _po_id IS NOT NULL AND (SELECT status FROM public.pharmacy_purchase_orders WHERE id = _po_id AND doctor_id = v_clinic) = 'closed_short' THEN
    RAISE EXCEPTION 'PO_CLOSED';
  END IF;
  IF _lines IS NOT NULL AND jsonb_typeof(_lines) = 'array' THEN
    FOR v_line IN SELECT * FROM jsonb_array_elements(_lines) LOOP
      IF char_length(btrim(COALESCE(v_line->>'shelf_location', ''))) > 40 THEN
        RAISE EXCEPTION 'SHELF_TOO_LONG';
      END IF;
    END LOOP;
  END IF;
  v_grn := public.receive_grn(_po_id, _supplier_id, _lines);
  UPDATE public.pharmacy_grn SET supplier_invoice_number = v_inv, supplier_invoice_date = _invoice_date WHERE id = v_grn;
  RETURN v_grn;
END;
$$;
REVOKE ALL ON FUNCTION public.receive_grn_with_invoice(uuid, uuid, jsonb, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_grn_with_invoice(uuid, uuid, jsonb, text, date) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. Outstanding (pay later) bills, grouped by customer, with ageing in IST days.
--    A customer is the linked patient, else the name typed at the counter, else "Walk-in".
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_pharmacy_outstanding(_doctor_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_today date := public.pharmacy_today();
  v_result jsonb;
BEGIN
  IF NOT COALESCE(public.pharmacy_caller_can(_doctor_id, 'pharmacy.view'), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;

  WITH bills AS (
    SELECT s.id, s.total_amount AS amount, s.created_at, s.label_number, i.invoice_number,
           s.patient_id,
           COALESCE(s.patient_name_snapshot, p.name) AS pname,
           p.phone AS pphone,
           GREATEST(v_today - (s.created_at AT TIME ZONE 'Asia/Kolkata')::date, 0) AS days
      FROM public.pharmacy_sales s
      LEFT JOIN public.patients p ON p.id = s.patient_id
      LEFT JOIN public.invoices i ON i.id = s.invoice_id
     WHERE s.doctor_id = _doctor_id AND s.payment_status = 'unpaid' AND s.total_amount > 0
  ), keyed AS (
    SELECT b.*,
           CASE WHEN b.patient_id IS NOT NULL THEN 'p:' || b.patient_id::text
                WHEN NULLIF(btrim(COALESCE(b.pname, '')), '') IS NOT NULL THEN 'n:' || lower(btrim(b.pname))
                ELSE 'walkin' END AS ckey
      FROM bills b
  ), grouped AS (
    SELECT k.ckey,
           (array_agg(k.patient_id) FILTER (WHERE k.patient_id IS NOT NULL))[1] AS patient_id,
           COALESCE(max(NULLIF(btrim(COALESCE(k.pname, '')), '')), 'Walk-in') AS name,
           max(k.pphone) AS phone,
           count(*) AS bill_count,
           round(sum(k.amount)::numeric, 2) AS total,
           min(k.created_at) AS oldest_at,
           max(k.days) AS oldest_days,
           jsonb_agg(jsonb_build_object(
             'id', k.id, 'label_number', k.label_number, 'invoice_number', k.invoice_number,
             'created_at', k.created_at, 'days', k.days, 'amount', k.amount
           ) ORDER BY k.created_at) AS bills
      FROM keyed k
     GROUP BY k.ckey
  ), top AS (
    SELECT * FROM grouped ORDER BY total DESC, oldest_at LIMIT 200
  )
  SELECT jsonb_build_object(
    'total_amount', COALESCE((SELECT round(sum(amount)::numeric, 2) FROM bills), 0),
    'bill_count', (SELECT count(*) FROM bills),
    'customer_count', (SELECT count(*) FROM grouped),
    'oldest_days', COALESCE((SELECT max(days) FROM bills), 0),
    'aging', jsonb_build_object(
      'd0_7',  jsonb_build_object('count', (SELECT count(*) FROM bills WHERE days <= 7),
                                  'amount', COALESCE((SELECT round(sum(amount)::numeric, 2) FROM bills WHERE days <= 7), 0)),
      'd8_30', jsonb_build_object('count', (SELECT count(*) FROM bills WHERE days BETWEEN 8 AND 30),
                                  'amount', COALESCE((SELECT round(sum(amount)::numeric, 2) FROM bills WHERE days BETWEEN 8 AND 30), 0)),
      'd31_plus', jsonb_build_object('count', (SELECT count(*) FROM bills WHERE days > 30),
                                     'amount', COALESCE((SELECT round(sum(amount)::numeric, 2) FROM bills WHERE days > 30), 0))
    ),
    'truncated', (SELECT count(*) FROM grouped) > 200,
    'customers', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'key', t.ckey, 'patient_id', t.patient_id, 'name', t.name, 'phone', t.phone,
        'bill_count', t.bill_count, 'total', t.total, 'oldest_at', t.oldest_at,
        'oldest_days', t.oldest_days, 'bills', t.bills
      ) ORDER BY t.total DESC, t.oldest_at) FROM top t
    ), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_pharmacy_outstanding(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_outstanding(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Settle several bills at once (all or nothing). No reference: one UPI/card reference cannot
--    back many bills. Each bill goes through mark_pharmacy_sale_paid, so every check applies.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_pharmacy_sales_paid(_sale_ids uuid[], _method text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_ids uuid[];
  v_id uuid;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT COALESCE(array_agg(DISTINCT x), '{}') INTO v_ids FROM unnest(COALESCE(_sale_ids, '{}')) AS x;
  IF COALESCE(array_length(v_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'NOTHING_SELECTED' USING ERRCODE = 'check_violation';
  END IF;
  IF array_length(v_ids, 1) > 100 THEN
    RAISE EXCEPTION 'TOO_MANY' USING ERRCODE = 'check_violation';
  END IF;
  FOREACH v_id IN ARRAY v_ids LOOP
    PERFORM public.mark_pharmacy_sale_paid(v_id, _method, NULL);
  END LOOP;
  RETURN array_length(v_ids, 1);
END;
$$;
REVOKE ALL ON FUNCTION public.mark_pharmacy_sales_paid(uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_pharmacy_sales_paid(uuid[], text) TO authenticated;

COMMIT;

-- Prescription dispensing flow: payment at dispense, a database-side repeat guard, a permanent
-- prescribed-vs-dispensed record on each sale line, and status reads for the UI.
-- Spec: docs/superpowers/specs/2026-12-08-prescription-dispensing-flow-design.md
-- Test: supabase/tests/pharmacy/19_rx_dispense_flow.sql
BEGIN;

-- ---------------------------------------------------------------------------
-- 1. What the prescription asked for, kept on each sale line (so a substitution is a permanent record).
-- ---------------------------------------------------------------------------
ALTER TABLE public.pharmacy_sale_lines ADD COLUMN IF NOT EXISTS prescribed_name text;
ALTER TABLE public.pharmacy_sale_lines DROP CONSTRAINT IF EXISTS pharmacy_sale_lines_prescribed_name_len;
ALTER TABLE public.pharmacy_sale_lines
  ADD CONSTRAINT pharmacy_sale_lines_prescribed_name_len CHECK (prescribed_name IS NULL OR char_length(prescribed_name) <= 160);

-- Same logic as before; the only change is that the optional `prescribed_name` of each line is stored.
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
  v_prescribed text;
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
    v_prescribed := NULLIF(btrim(left(COALESCE(v_line ->> 'prescribed_name', ''), 160)), '');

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

      INSERT INTO public.pharmacy_sale_lines (sale_id, item_id, batch_id, qty, unit_price, gst_rate, line_total, prescribed_name)
      VALUES (_sale_id, v_item_id, v_batch.batch_id, v_batch.available_qty, v_unit_price, v_gst_rate, v_line_total, v_prescribed);

      PERFORM public.consume_stock(v_batch.batch_id, v_batch.available_qty, 'sale', 'pharmacy_sales', _sale_id);

      v_total := v_total + v_line_total;
      -- MRP is GST-inclusive by law (Legal Metrology), so GST is EXTRACTED from the line total, never added on top.
      v_gst_total := v_gst_total + round(v_line_total * v_gst_rate / (100 + v_gst_rate), 2);
    END LOOP;
  END LOOP;

  RETURN ARRAY[v_total, v_gst_total];
END;
$$;
REVOKE EXECUTE ON FUNCTION public.pharmacy_sale_add_lines(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Internal helpers (never callable by clients).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rx_norm(_t text)
RETURNS text LANGUAGE sql IMMUTABLE
AS $$ SELECT lower(regexp_replace(btrim(COALESCE(_t, '')), '\s+', ' ', 'g')) $$;

-- A prescription medicine is identified by its name and strength.
CREATE OR REPLACE FUNCTION public.rx_med_key(_m jsonb)
RETURNS text LANGUAGE sql IMMUTABLE
AS $$ SELECT public.rx_norm(COALESCE(_m ->> 'name', '') || ' ' || COALESCE(_m ->> 'strength', '')) $$;

-- Doses per day x days, or NULL when either is missing (a syrup or cream has no countable course).
CREATE OR REPLACE FUNCTION public.rx_prescribed_qty(_m jsonb)
RETURNS numeric
LANGUAGE plpgsql IMMUTABLE
AS $$
DECLARE
  v_per_day numeric;
  v_days numeric;
BEGIN
  v_per_day := COALESCE((_m ->> 'morning')::numeric, 0) + COALESCE((_m ->> 'afternoon')::numeric, 0)
             + COALESCE((_m ->> 'evening')::numeric, 0);
  v_days := COALESCE((_m ->> 'durationDays')::numeric, 0);
  IF v_per_day > 0 AND v_days > 0 THEN RETURN v_per_day * v_days; END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

-- A medicine is done when its known course is covered, or (unknown course) when anything was given.
CREATE OR REPLACE FUNCTION public.rx_medicine_done(_prescribed numeric, _dispensed numeric)
RETURNS boolean LANGUAGE sql IMMUTABLE
AS $$ SELECT CASE WHEN _prescribed IS NULL THEN COALESCE(_dispensed, 0) > 0 ELSE COALESCE(_dispensed, 0) >= _prescribed END $$;

-- Every sale line of the prescription with what is still out after returns.
CREATE OR REPLACE FUNCTION public.rx_net_lines(_rx uuid)
RETURNS TABLE(line_id uuid, sale_id uuid, prescribed_name text, net numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT l.id, s.id, l.prescribed_name,
         l.qty - COALESCE((SELECT sum(m.qty_delta) FROM public.pharmacy_stock_movements m
                            WHERE m.movement_type = 'return_in' AND m.reference_table = 'pharmacy_sale_lines'
                              AND m.reference_id = l.id), 0)
    FROM public.pharmacy_sales s
    JOIN public.pharmacy_sale_lines l ON l.sale_id = s.id
   WHERE s.prescription_id = _rx
$$;

CREATE OR REPLACE FUNCTION public.rx_dispense_progress(_rx uuid)
RETURNS TABLE(key text, name text, strength text, prescribed_qty numeric, dispensed_qty numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT g.key, g.name, g.strength, g.pq, COALESCE(d.q, 0)
    FROM (
      SELECT public.rx_med_key(t.m) AS key,
             min(t.m ->> 'name') AS name,
             min(t.m ->> 'strength') AS strength,
             CASE WHEN bool_or(public.rx_prescribed_qty(t.m) IS NULL) THEN NULL
                  ELSE sum(public.rx_prescribed_qty(t.m)) END AS pq,
             min(t.ord) AS ord
        FROM public.prescriptions p
       CROSS JOIN LATERAL jsonb_array_elements(
              CASE WHEN jsonb_typeof(p.medicines) = 'array' THEN p.medicines ELSE '[]'::jsonb END
            ) WITH ORDINALITY AS t(m, ord)
       WHERE p.id = _rx AND jsonb_typeof(t.m) = 'object'
       GROUP BY 1
    ) g
    LEFT JOIN (
      SELECT public.rx_norm(n.prescribed_name) AS key, sum(n.net) AS q
        FROM public.rx_net_lines(_rx) n
       WHERE n.prescribed_name IS NOT NULL
       GROUP BY 1
    ) d ON d.key = g.key
   ORDER BY g.ord
$$;

-- 'none' | 'partial' | 'full'. A sale made before prescribed_name existed counts as full.
CREATE OR REPLACE FUNCTION public.rx_dispense_state(_rx uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_any numeric;
  v_all_done boolean;
  v_n int;
BEGIN
  SELECT COALESCE(sum(net), 0) INTO v_any FROM public.rx_net_lines(_rx);
  IF v_any <= 0 THEN RETURN 'none'; END IF;
  IF EXISTS (SELECT 1 FROM public.rx_net_lines(_rx) n WHERE n.prescribed_name IS NULL AND n.net > 0) THEN
    RETURN 'full';
  END IF;
  SELECT COALESCE(bool_and(public.rx_medicine_done(pr.prescribed_qty, pr.dispensed_qty)), true), count(*)
    INTO v_all_done, v_n FROM public.rx_dispense_progress(_rx) pr;
  IF v_n = 0 THEN RETURN 'full'; END IF;
  RETURN CASE WHEN v_all_done THEN 'full' ELSE 'partial' END;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rx_norm(text), public.rx_med_key(jsonb), public.rx_prescribed_qty(jsonb),
  public.rx_medicine_done(numeric, numeric), public.rx_net_lines(uuid), public.rx_dispense_progress(uuid),
  public.rx_dispense_state(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. dispense_prescription: payment at dispense, row lock, repeat guard, prescribed_name.
--    The old two-argument function is dropped: an overload would make PostgREST calls ambiguous.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.dispense_prescription(uuid, jsonb);

CREATE OR REPLACE FUNCTION public.dispense_prescription(
  _prescription_id uuid, _lines jsonb,
  _payment_method text DEFAULT NULL, _payment_reference text DEFAULT NULL, _confirm_repeat boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_doctor_id uuid;
  v_patient_id uuid;
  v_patient_name text;
  v_practitioner_id uuid;
  v_sale_id uuid;
  v_totals numeric[];
  v_line jsonb;
  v_key text;
  v_ref text := NULLIF(btrim(left(COALESCE(_payment_reference, ''), 60)), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;
  v_doctor_id := COALESCE(public.staff_doctor_id(v_uid), v_uid);
  -- Fail closed: a NULL anywhere in the chain refuses.
  IF NOT COALESCE(
       v_doctor_id = v_uid
       OR COALESCE(public.staff_has_permission(v_uid, 'pharmacy.dispense'), false),
       false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF _lines IS NULL OR jsonb_typeof(_lines) <> 'array' OR jsonb_array_length(_lines) = 0 THEN
    RAISE EXCEPTION 'EMPTY_SALE' USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_array_length(_lines) > 100 THEN
    RAISE EXCEPTION 'TOO_MANY_LINES' USING ERRCODE = 'check_violation';
  END IF;
  IF _payment_method IS NOT NULL AND _payment_method NOT IN ('cash', 'upi', 'card', 'online') THEN
    RAISE EXCEPTION 'PAYMENT_METHOD_INVALID' USING ERRCODE = 'check_violation';
  END IF;

  -- Scoped by clinic, so another clinic's prescription is indistinguishable from a missing one.
  -- FOR UPDATE makes two dispenses of one prescription run one after the other, so the guard below
  -- always sees the first one's lines.
  SELECT patient_id, practitioner_id, patient_name INTO v_patient_id, v_practitioner_id, v_patient_name
    FROM public.prescriptions
   WHERE id = _prescription_id AND doctor_id = v_doctor_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;

  IF NOT COALESCE(_confirm_repeat, false) THEN
    -- A sale made before prescribed_name existed: details unknown, so ask first.
    IF EXISTS (SELECT 1 FROM public.rx_net_lines(_prescription_id) n WHERE n.prescribed_name IS NULL AND n.net > 0) THEN
      RAISE EXCEPTION 'ALREADY_DISPENSED' USING ERRCODE = 'check_violation';
    END IF;
    FOR v_line IN SELECT * FROM jsonb_array_elements(_lines)
    LOOP
      v_key := public.rx_norm(v_line ->> 'prescribed_name');
      IF v_key = '' THEN
        IF public.rx_dispense_state(_prescription_id) <> 'none' THEN
          RAISE EXCEPTION 'ALREADY_DISPENSED' USING ERRCODE = 'check_violation';
        END IF;
      ELSIF EXISTS (
        SELECT 1 FROM public.rx_dispense_progress(_prescription_id) pr
         WHERE pr.key = v_key AND public.rx_medicine_done(pr.prescribed_qty, pr.dispensed_qty)
      ) THEN
        RAISE EXCEPTION 'ALREADY_DISPENSED' USING ERRCODE = 'check_violation';
      END IF;
    END LOOP;
  END IF;

  PERFORM set_config('app.pharmacy_sales_rpc', 'on', true);

  INSERT INTO public.pharmacy_sales (doctor_id, patient_id, patient_name_snapshot, prescription_id, practitioner_id,
                                     sale_type, payment_method, payment_reference, created_by)
  VALUES (v_doctor_id, v_patient_id, CASE WHEN v_patient_id IS NULL THEN NULLIF(btrim(v_patient_name), '') END,
          _prescription_id, v_practitioner_id, 'prescription',
          _payment_method, CASE WHEN _payment_method IS NULL THEN NULL ELSE v_ref END, v_uid)
  RETURNING id INTO v_sale_id;

  v_totals := public.pharmacy_sale_add_lines(v_sale_id, v_doctor_id, _lines);

  UPDATE public.pharmacy_sales
     SET total_amount = v_totals[1], gst_amount = v_totals[2],
         payment_status = CASE WHEN _payment_method IS NOT NULL THEN 'paid' ELSE 'unpaid' END
   WHERE id = v_sale_id;

  PERFORM public.ensure_invoice_for_pharmacy_sale(v_sale_id);

  PERFORM set_config('app.pharmacy_sales_rpc', 'off', true);
  RETURN v_sale_id;
END;
$$;
REVOKE ALL ON FUNCTION public.dispense_prescription(uuid, jsonb, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispense_prescription(uuid, jsonb, text, text, boolean) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Status reads for the UI.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_prescription_dispense_status(_prescription_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_clinic uuid;
  v_date date;
BEGIN
  SELECT doctor_id, date INTO v_clinic, v_date FROM public.prescriptions WHERE id = _prescription_id;
  -- A stranger and a missing prescription look the same.
  IF NOT FOUND OR NOT COALESCE(public.pharmacy_caller_can(v_clinic, 'pharmacy.view'), false) THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;

  RETURN jsonb_build_object(
    'state', public.rx_dispense_state(_prescription_id),
    'issued_on', v_date,
    'today', public.pharmacy_today(),
    'legacy', EXISTS (SELECT 1 FROM public.rx_net_lines(_prescription_id) n WHERE n.prescribed_name IS NULL AND n.net > 0),
    'medicines', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'key', pr.key, 'name', pr.name, 'strength', pr.strength,
        'prescribed_qty', pr.prescribed_qty, 'dispensed_qty', pr.dispensed_qty,
        'remaining_qty', CASE WHEN pr.prescribed_qty IS NULL THEN NULL ELSE greatest(pr.prescribed_qty - pr.dispensed_qty, 0) END,
        'done', public.rx_medicine_done(pr.prescribed_qty, pr.dispensed_qty)))
        FROM public.rx_dispense_progress(_prescription_id) pr), '[]'::jsonb),
    'sales', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id, 'created_at', s.created_at, 'label_number', s.label_number, 'invoice_number', i.invoice_number,
        'payment_status', s.payment_status, 'payment_method', s.payment_method, 'total_amount', s.total_amount
      ) ORDER BY s.created_at DESC)
        FROM (SELECT * FROM public.pharmacy_sales WHERE prescription_id = _prescription_id
               ORDER BY created_at DESC LIMIT 20) s
        LEFT JOIN public.invoices i ON i.id = s.invoice_id), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_prescription_dispense_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_prescription_dispense_status(uuid) TO authenticated;

-- One call per page of prescriptions: { "<id>": { state, sale_id, unpaid } } for the caller's clinic only.
CREATE OR REPLACE FUNCTION public.get_prescriptions_dispense_summary(_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_clinic uuid;
  v_out jsonb := '{}'::jsonb;
  v_id uuid;
  v_state text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;
  v_clinic := COALESCE(public.staff_doctor_id(v_uid), v_uid);
  IF NOT COALESCE(public.pharmacy_caller_can(v_clinic, 'pharmacy.view'), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF COALESCE(array_length(_ids, 1), 0) > 200 THEN
    RAISE EXCEPTION 'TOO_MANY' USING ERRCODE = 'check_violation';
  END IF;

  FOR v_id IN
    SELECT p.id FROM public.prescriptions p WHERE p.id = ANY (COALESCE(_ids, '{}')) AND p.doctor_id = v_clinic
  LOOP
    v_state := public.rx_dispense_state(v_id);
    IF v_state <> 'none' THEN
      v_out := v_out || jsonb_build_object(v_id::text, jsonb_build_object(
        'state', v_state,
        'sale_id', (SELECT s.id FROM public.pharmacy_sales s WHERE s.prescription_id = v_id ORDER BY s.created_at DESC LIMIT 1),
        'unpaid', EXISTS (SELECT 1 FROM public.pharmacy_sales s WHERE s.prescription_id = v_id AND s.payment_status = 'unpaid')));
    END IF;
  END LOOP;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.get_prescriptions_dispense_summary(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_prescriptions_dispense_summary(uuid[]) TO authenticated;

COMMIT;

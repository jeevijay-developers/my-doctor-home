-- Pharmacy Module 5: Dispensing & Sales.
-- Depends on Module 1 (pharmacy_items, compute_prorata_mrp, get_pharmacy_item_gst_rate),
-- Module 3 (pharmacy_batches, get_fefo_batches, consume_stock) and the pharmacy.* permission keys
-- (Module 4), all already applied.
--
-- Notes on the design (differences from the plan are deliberate, see the module report):
--  * invoices.appointment_id is ALREADY nullable (20260728072458, FK ON DELETE SET NULL), so no
--    DROP NOT NULL is needed and a pre-existing invoice may have NO source at all. The "one source"
--    CHECK is therefore "at most one" (<= 1), never "exactly one".
--  * This module's guard uses its OWN transaction-local flag (app.pharmacy_sales_rpc), because
--    Module 3's consume_stock resets app.pharmacy_rpc to '0' at the end of every call.
--  * Stock moves only through consume_stock; the original sale movement carries
--    reference_table = 'pharmacy_sales' / reference_id = <sale id>, and a return carries
--    reference_table = 'pharmacy_sale_lines' / reference_id = <sale line id> (Module 6 relies on it).

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
CREATE TABLE public.pharmacy_sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- SET NULL (not NO ACTION) so a clinic deletion can still remove prescriptions / patients /
  -- practitioners first; the snapshot columns keep the register entry readable.
  patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  prescription_id uuid REFERENCES public.prescriptions(id) ON DELETE SET NULL,
  practitioner_id uuid REFERENCES public.practitioners(id) ON DELETE SET NULL,
  prescriber_name_snapshot text,
  prescriber_address_snapshot text,
  sale_type text NOT NULL CHECK (sale_type IN ('otc','prescription')),
  invoice_id uuid REFERENCES public.invoices(id),
  total_amount numeric NOT NULL DEFAULT 0,
  gst_amount numeric NOT NULL DEFAULT 0,
  payment_status text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','paid','refunded')),
  payment_method text CHECK (payment_method IS NULL OR payment_method IN ('cash','upi','card','online')),
  payment_reference text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.pharmacy_sale_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid NOT NULL REFERENCES public.pharmacy_sales(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.pharmacy_items(id),
  batch_id uuid NOT NULL REFERENCES public.pharmacy_batches(id),
  qty numeric NOT NULL CHECK (qty > 0),
  unit_price numeric NOT NULL CHECK (unit_price >= 0),
  gst_rate numeric NOT NULL,
  line_total numeric NOT NULL
);

-- ---------------------------------------------------------------------------
-- Let an invoice belong to a pharmacy sale (additive; appointment invoices are untouched).
-- Existing UNIQUE (appointment_id), UNIQUE (doctor_id, invoice_number), triggers and policies stay
-- exactly as they are; a pharmacy invoice simply has appointment_id NULL.
-- ---------------------------------------------------------------------------
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS pharmacy_sale_id uuid;
ALTER TABLE public.invoices
  ADD CONSTRAINT invoices_pharmacy_sale_id_fkey
    FOREIGN KEY (pharmacy_sale_id) REFERENCES public.pharmacy_sales(id) ON DELETE CASCADE;
ALTER TABLE public.invoices
  ADD CONSTRAINT invoices_pharmacy_sale_id_key UNIQUE (pharmacy_sale_id);
ALTER TABLE public.invoices
  ADD CONSTRAINT invoices_one_source_chk
    CHECK (num_nonnulls(appointment_id, pharmacy_sale_id) <= 1);

CREATE INDEX idx_pharmacy_sales_doctor ON public.pharmacy_sales (doctor_id, created_at DESC);
CREATE INDEX idx_pharmacy_sales_prescription ON public.pharmacy_sales (prescription_id) WHERE prescription_id IS NOT NULL;
CREATE INDEX idx_pharmacy_sale_lines_sale ON public.pharmacy_sale_lines (sale_id);
CREATE INDEX IF NOT EXISTS idx_pharmacy_sale_lines_batch ON public.pharmacy_sale_lines (batch_id);

-- ---------------------------------------------------------------------------
-- RLS: read-only for clients; every write goes through the SECURITY DEFINER RPCs below.
-- ---------------------------------------------------------------------------
REVOKE ALL ON public.pharmacy_sales FROM PUBLIC, anon;
REVOKE ALL ON public.pharmacy_sale_lines FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pharmacy_sales FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pharmacy_sale_lines FROM authenticated;
GRANT SELECT ON public.pharmacy_sales TO authenticated;
GRANT SELECT ON public.pharmacy_sale_lines TO authenticated;

ALTER TABLE public.pharmacy_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pharmacy_sale_lines ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Clinic reads its pharmacy sales" ON public.pharmacy_sales
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) = doctor_id
    OR COALESCE(
      (SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
      AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view')),
      false)
  );

CREATE POLICY "Clinic reads its pharmacy sale lines" ON public.pharmacy_sale_lines
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.pharmacy_sales s
      WHERE s.id = pharmacy_sale_lines.sale_id
        AND (
          (SELECT auth.uid()) = s.doctor_id
          OR COALESCE(
            (SELECT public.staff_doctor_id((SELECT auth.uid()))) = s.doctor_id
            AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view')),
            false)
        )
    )
  );

-- ---------------------------------------------------------------------------
-- Immutability guard. A signed-in client can change these rows only inside this module's RPCs
-- (transaction-local flag). Callers with no JWT (service role, cron, migrations, FK cascades from a
-- clinic deletion) are trusted, as elsewhere in this repo.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_pharmacy_sales_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND COALESCE(current_setting('app.pharmacy_sales_rpc', true), '') <> 'on' THEN
    RAISE EXCEPTION 'PHARMACY_SALE_LOCKED' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_pharmacy_sales_immutable() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_a0_pharmacy_sales_guard
  BEFORE UPDATE OR DELETE ON public.pharmacy_sales
  FOR EACH ROW EXECUTE FUNCTION public.guard_pharmacy_sales_immutable();

CREATE TRIGGER trg_a0_pharmacy_sale_lines_guard
  BEFORE UPDATE OR DELETE ON public.pharmacy_sale_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_pharmacy_sales_immutable();

-- ---------------------------------------------------------------------------
-- Prescriber snapshot, filled once at INSERT, so a later rename/deactivation of the doctor never
-- changes a historical sale. Strips a leading 'Dr.'/'Dr ' (never 'Drake').
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_pharmacy_sale_prescriber_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_name text;
  v_address text;
BEGIN
  IF NEW.practitioner_id IS NOT NULL THEN
    SELECT regexp_replace(btrim(display_name), '^[Dd]r(\.\s*|\s+)', '')
      INTO v_name
      FROM public.practitioners
     WHERE id = NEW.practitioner_id AND doctor_id = NEW.doctor_id;
  END IF;
  SELECT NULLIF(btrim(address), '') INTO v_address FROM public.profiles WHERE id = NEW.doctor_id;
  NEW.prescriber_name_snapshot := COALESCE(v_name, NEW.prescriber_name_snapshot);
  NEW.prescriber_address_snapshot := COALESCE(v_address, NEW.prescriber_address_snapshot);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.set_pharmacy_sale_prescriber_snapshot() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_a1_pharmacy_sale_prescriber_snapshot
  BEFORE INSERT ON public.pharmacy_sales
  FOR EACH ROW EXECUTE FUNCTION public.set_pharmacy_sale_prescriber_snapshot();

-- ---------------------------------------------------------------------------
-- ensure_invoice_for_pharmacy_sale: sibling of ensure_invoice_for_appointment
-- (as in 20261118100000): same INV-<year>-<seq> series and advisory lock, idempotent.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_invoice_for_pharmacy_sale(_sale_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  s public.pharmacy_sales%ROWTYPE;
  prof RECORD;
  patient_name text;
  item_count integer;
  yr text;
  prefix text;
  seq integer;
  v_invoice_id uuid;
BEGIN
  SELECT * INTO s FROM public.pharmacy_sales WHERE id = _sale_id;
  IF NOT FOUND THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.invoices WHERE pharmacy_sale_id = _sale_id) THEN RETURN; END IF;

  SELECT gst_registered, gstin INTO prof FROM public.profiles WHERE id = s.doctor_id;

  IF s.patient_id IS NOT NULL THEN
    SELECT name INTO patient_name FROM public.patients WHERE id = s.patient_id;
  END IF;
  patient_name := COALESCE(patient_name, 'Walk-in Customer');

  SELECT count(*) INTO item_count FROM public.pharmacy_sale_lines WHERE sale_id = _sale_id;

  yr := to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY');
  prefix := 'INV-' || yr || '-';

  PERFORM pg_advisory_xact_lock(hashtext('invoice:' || s.doctor_id::text || yr));
  SELECT COALESCE(MAX(substring(invoice_number FROM length(prefix) + 1)::int), 0) + 1 INTO seq
    FROM public.invoices
   WHERE doctor_id = s.doctor_id AND invoice_number LIKE prefix || '%'
     AND substring(invoice_number FROM length(prefix) + 1) ~ '^[0-9]{1,9}$';

  INSERT INTO public.invoices (doctor_id, pharmacy_sale_id, invoice_number, patient_name, service_name,
                               amount, gst_rate, gst_amount, total_amount, clinic_gstin, status,
                               net_amount, payment_method, payment_reference)
  VALUES (
    s.doctor_id, s.id, prefix || lpad(seq::text, 4, '0'), patient_name,
    'Pharmacy Sale (' || item_count || ' item' || CASE WHEN item_count = 1 THEN '' ELSE 's' END || ')',
    s.total_amount - s.gst_amount,
    CASE WHEN s.total_amount > s.gst_amount THEN round(s.gst_amount / (s.total_amount - s.gst_amount) * 100, 2) ELSE 0 END,
    s.gst_amount, s.total_amount, prof.gstin, 'generated',
    s.total_amount, s.payment_method, s.payment_reference
  )
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_invoice_id;

  IF v_invoice_id IS NOT NULL THEN
    PERFORM set_config('app.pharmacy_sales_rpc', 'on', true);
    UPDATE public.pharmacy_sales SET invoice_id = v_invoice_id WHERE id = _sale_id;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.ensure_invoice_for_pharmacy_sale(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Internal helper shared by dispense_prescription and create_otc_sale: validates each line, picks
-- batches FEFO (Module 3), writes sale lines, moves stock through consume_stock. Returns
-- {total, gst}. Not callable by clients.
-- ---------------------------------------------------------------------------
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

    v_gst_rate := public.get_pharmacy_item_gst_rate(v_item_id, current_date);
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
REVOKE ALL ON FUNCTION public.pharmacy_sale_add_lines(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- dispense_prescription
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dispense_prescription(_prescription_id uuid, _lines jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_doctor_id uuid;
  v_patient_id uuid;
  v_practitioner_id uuid;
  v_sale_id uuid;
  v_totals numeric[];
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

  -- Scoped by clinic, so another clinic's prescription is indistinguishable from a missing one.
  SELECT patient_id, practitioner_id INTO v_patient_id, v_practitioner_id
    FROM public.prescriptions
   WHERE id = _prescription_id AND doctor_id = v_doctor_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;

  PERFORM set_config('app.pharmacy_sales_rpc', 'on', true);

  INSERT INTO public.pharmacy_sales (doctor_id, patient_id, prescription_id, practitioner_id, sale_type, created_by)
  VALUES (v_doctor_id, v_patient_id, _prescription_id, v_practitioner_id, 'prescription', v_uid)
  RETURNING id INTO v_sale_id;

  v_totals := public.pharmacy_sale_add_lines(v_sale_id, v_doctor_id, _lines);

  UPDATE public.pharmacy_sales
     SET total_amount = v_totals[1], gst_amount = v_totals[2]
   WHERE id = v_sale_id;

  PERFORM public.ensure_invoice_for_pharmacy_sale(v_sale_id);

  PERFORM set_config('app.pharmacy_sales_rpc', 'off', true);
  RETURN v_sale_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.dispense_prescription(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispense_prescription(uuid, jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- create_otc_sale (patient optional: a walk-in has no patient record)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_otc_sale(
  _patient_id uuid, _lines jsonb, _payment_method text, _payment_reference text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_doctor_id uuid;
  v_sale_id uuid;
  v_totals numeric[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;
  v_doctor_id := COALESCE(public.staff_doctor_id(v_uid), v_uid);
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
  IF _payment_method IS NOT NULL AND _payment_method NOT IN ('cash','upi','card','online') THEN
    RAISE EXCEPTION 'PAYMENT_METHOD_INVALID' USING ERRCODE = 'check_violation';
  END IF;

  IF _patient_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.patients WHERE id = _patient_id AND doctor_id = v_doctor_id
  ) THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;

  PERFORM set_config('app.pharmacy_sales_rpc', 'on', true);

  INSERT INTO public.pharmacy_sales (doctor_id, patient_id, sale_type, payment_method, payment_reference, created_by)
  VALUES (v_doctor_id, _patient_id, 'otc', _payment_method, NULLIF(btrim(_payment_reference), ''), v_uid)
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
REVOKE EXECUTE ON FUNCTION public.create_otc_sale(uuid, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_otc_sale(uuid, jsonb, text, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- return_sale_line: puts stock back on the SAME batch it came from. The running "already returned"
-- total is the sum of return_in movements with reference_table = 'pharmacy_sale_lines' and
-- reference_id = the sale line id (Module 6 contract).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.return_sale_line(_sale_line_id uuid, _qty numeric, _reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_doctor_id uuid;
  v_line public.pharmacy_sale_lines%ROWTYPE;
  v_sale public.pharmacy_sales%ROWTYPE;
  v_already_returned numeric;
  v_allowed numeric;
  v_return_amount numeric;
  v_return_gst numeric;
  v_unreturned numeric;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;
  v_doctor_id := COALESCE(public.staff_doctor_id(v_uid), v_uid);
  IF NOT COALESCE(
       v_doctor_id = v_uid
       OR COALESCE(public.staff_has_permission(v_uid, 'pharmacy.dispense'), false),
       false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF _qty IS NULL OR _qty <= 0 THEN
    RAISE EXCEPTION 'INVALID_QTY' USING ERRCODE = 'check_violation';
  END IF;
  IF _reason IS NULL OR length(btrim(_reason)) = 0 THEN
    RAISE EXCEPTION 'REASON_REQUIRED' USING ERRCODE = 'check_violation';
  END IF;

  -- Row-locked so two concurrent returns of the same line serialize.
  SELECT l.* INTO v_line
    FROM public.pharmacy_sale_lines l
    JOIN public.pharmacy_sales s ON s.id = l.sale_id
   WHERE l.id = _sale_line_id AND s.doctor_id = v_doctor_id
   FOR UPDATE OF l;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;
  SELECT * INTO v_sale FROM public.pharmacy_sales WHERE id = v_line.sale_id FOR UPDATE;

  SELECT COALESCE(SUM(qty_delta), 0) INTO v_already_returned
    FROM public.pharmacy_stock_movements
   WHERE movement_type = 'return_in'
     AND reference_table = 'pharmacy_sale_lines'
     AND reference_id = _sale_line_id;

  v_allowed := v_line.qty - v_already_returned;
  IF _qty > v_allowed THEN
    RAISE EXCEPTION 'RETURN_EXCEEDS_SOLD' USING ERRCODE = 'check_violation';
  END IF;

  PERFORM set_config('app.pharmacy_sales_rpc', 'on', true);

  PERFORM public.consume_stock(v_line.batch_id, _qty, 'return_in', 'pharmacy_sale_lines', _sale_line_id);

  -- consume_stock has no reason parameter; record it on the movement it just wrote.
  UPDATE public.pharmacy_stock_movements
     SET reason = btrim(_reason)
   WHERE movement_type = 'return_in'
     AND reference_table = 'pharmacy_sale_lines'
     AND reference_id = _sale_line_id
     AND reason IS NULL;

  -- Pro-rata share of the line's stored total, so partial returns never drift by rounding.
  v_return_amount := round(v_line.line_total * _qty / v_line.qty, 2);
  v_return_gst := round(v_return_amount * v_line.gst_rate / (100 + v_line.gst_rate), 2);

  SELECT COALESCE(SUM(l.qty), 0) - COALESCE((
           SELECT SUM(m.qty_delta) FROM public.pharmacy_stock_movements m
            WHERE m.movement_type = 'return_in' AND m.reference_table = 'pharmacy_sale_lines'
              AND m.reference_id IN (SELECT id FROM public.pharmacy_sale_lines WHERE sale_id = v_sale.id)
         ), 0)
    INTO v_unreturned
    FROM public.pharmacy_sale_lines l
   WHERE l.sale_id = v_sale.id;

  UPDATE public.pharmacy_sales
     SET total_amount = total_amount - v_return_amount,
         gst_amount = GREATEST(gst_amount - v_return_gst, 0),
         -- 'refunded' only once EVERY line of a paid sale has been fully returned.
         payment_status = CASE WHEN payment_status = 'paid' AND v_unreturned <= 0 THEN 'refunded' ELSE payment_status END
   WHERE id = v_sale.id;

  PERFORM set_config('app.pharmacy_sales_rpc', 'off', true);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.return_sale_line(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.return_sale_line(uuid, numeric, text) TO authenticated;

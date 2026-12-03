-- Pharmacy: Suppliers (terms, overview, detail with price history), Purchase orders (paged list,
-- detail, edit a draft, close short), Receipts (supplier invoice number, history) and Drug recall
-- (a permanent recall record with reason, supplier and delivery status).
-- Tests: supabase/tests/pharmacy/17_procurement_recall.sql
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.pharmacy_suppliers
  ADD COLUMN IF NOT EXISTS drug_licence_no text,
  ADD COLUMN IF NOT EXISTS credit_days int,
  ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE public.pharmacy_suppliers
  ADD CONSTRAINT pharmacy_suppliers_credit_days_chk CHECK (credit_days IS NULL OR credit_days BETWEEN 0 AND 365);

ALTER TABLE public.pharmacy_grn
  ADD COLUMN IF NOT EXISTS supplier_invoice_number text,
  ADD COLUMN IF NOT EXISTS supplier_invoice_date date;
CREATE UNIQUE INDEX IF NOT EXISTS uq_pharmacy_grn_supplier_invoice
  ON public.pharmacy_grn (doctor_id, supplier_id, lower(btrim(supplier_invoice_number)))
  WHERE supplier_invoice_number IS NOT NULL;

ALTER TABLE public.pharmacy_purchase_orders
  ADD COLUMN IF NOT EXISTS closed_reason text;
ALTER TABLE public.pharmacy_purchase_orders DROP CONSTRAINT IF EXISTS pharmacy_purchase_orders_status_check;
ALTER TABLE public.pharmacy_purchase_orders
  ADD CONSTRAINT pharmacy_purchase_orders_status_check
  CHECK (status IN ('draft', 'sent', 'partially_received', 'received', 'cancelled', 'closed_short'));

-- ---------------------------------------------------------------------------
-- 2. Suppliers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_pharmacy_supplier_terms(
  _supplier_id uuid, _drug_licence_no text, _credit_days int, _notes text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_clinic uuid := public.pharmacy_caller_clinic('pharmacy.purchase');
  v_lic text := NULLIF(btrim(left(COALESCE(_drug_licence_no, ''), 60)), '');
BEGIN
  IF _credit_days IS NOT NULL AND (_credit_days < 0 OR _credit_days > 365) THEN
    RAISE EXCEPTION 'CREDIT_DAYS_INVALID';
  END IF;
  UPDATE public.pharmacy_suppliers
     SET drug_licence_no = v_lic, credit_days = _credit_days,
         notes = NULLIF(btrim(left(COALESCE(_notes, ''), 500)), '')
   WHERE id = _supplier_id AND doctor_id = v_clinic;
  IF NOT FOUND THEN RAISE EXCEPTION 'SUPPLIER_NOT_FOUND'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.set_pharmacy_supplier_terms(uuid, text, int, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_pharmacy_supplier_terms(uuid, text, int, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_pharmacy_suppliers_overview(
  _doctor_id uuid, _search text DEFAULT NULL, _status text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_q text := NULLIF(btrim(left(COALESCE(_search, ''), 80)), '');
  v_like text;
BEGIN
  IF NOT COALESCE(public.pharmacy_caller_can(_doctor_id, 'pharmacy.view'), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _status IS NOT NULL AND _status NOT IN ('active', 'inactive') THEN
    RAISE EXCEPTION 'INVALID_STATUS' USING ERRCODE = 'check_violation';
  END IF;
  IF v_q IS NOT NULL THEN
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', s.id, 'name', s.name, 'contact_person', s.contact_person, 'phone', s.phone, 'email', s.email,
      'gstin', s.gstin, 'address', s.address, 'is_active', s.is_active,
      'drug_licence_no', s.drug_licence_no, 'credit_days', s.credit_days, 'notes', s.notes,
      'po_count', (SELECT count(*) FROM public.pharmacy_purchase_orders p WHERE p.supplier_id = s.id),
      'open_po_count', (SELECT count(*) FROM public.pharmacy_purchase_orders p
                         WHERE p.supplier_id = s.id AND p.status IN ('draft', 'sent', 'partially_received')),
      'last_order_date', (SELECT max(p.order_date) FROM public.pharmacy_purchase_orders p WHERE p.supplier_id = s.id),
      'last_received_date', (SELECT max(g.received_date) FROM public.pharmacy_grn g WHERE g.supplier_id = s.id),
      'received_value', COALESCE((SELECT sum(gl.received_qty * gl.unit_cost)
                                    FROM public.pharmacy_grn g JOIN public.pharmacy_grn_lines gl ON gl.grn_id = g.id
                                   WHERE g.supplier_id = s.id), 0)
    ) ORDER BY s.is_active DESC, lower(s.name))
    FROM public.pharmacy_suppliers s
    WHERE s.doctor_id = _doctor_id
      AND (_status IS NULL OR (_status = 'active') = s.is_active)
      AND (v_q IS NULL OR s.name ILIKE v_like OR COALESCE(s.contact_person, '') ILIKE v_like
           OR COALESCE(s.phone, '') ILIKE v_like OR COALESCE(s.gstin, '') ILIKE v_like)
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.get_pharmacy_suppliers_overview(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_suppliers_overview(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_pharmacy_supplier_detail(_supplier_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  s public.pharmacy_suppliers%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.pharmacy_suppliers WHERE id = _supplier_id;
  IF NOT FOUND OR NOT COALESCE(public.pharmacy_caller_can(s.doctor_id, 'pharmacy.view'), false) THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN jsonb_build_object(
    'id', s.id, 'name', s.name, 'contact_person', s.contact_person, 'phone', s.phone, 'email', s.email,
    'gstin', s.gstin, 'address', s.address, 'is_active', s.is_active,
    'drug_licence_no', s.drug_licence_no, 'credit_days', s.credit_days, 'notes', s.notes,
    'recent_pos', COALESCE((
      SELECT jsonb_agg(x ORDER BY (x->>'order_date') DESC, (x->>'po_number') DESC) FROM (
        SELECT jsonb_build_object('id', p.id, 'po_number', p.po_number, 'status', p.status, 'order_date', p.order_date,
                 'value', COALESCE((SELECT sum(l.ordered_qty * l.unit_cost) FROM public.pharmacy_po_lines l WHERE l.po_id = p.id), 0)) AS x
          FROM public.pharmacy_purchase_orders p WHERE p.supplier_id = s.id ORDER BY p.created_at DESC LIMIT 8) q), '[]'::jsonb),
    'recent_grns', COALESCE((
      SELECT jsonb_agg(x ORDER BY (x->>'received_date') DESC, (x->>'grn_number') DESC) FROM (
        SELECT jsonb_build_object('id', g.id, 'grn_number', g.grn_number, 'received_date', g.received_date,
                 'supplier_invoice_number', g.supplier_invoice_number,
                 'value', COALESCE((SELECT sum(gl.received_qty * gl.unit_cost) FROM public.pharmacy_grn_lines gl WHERE gl.grn_id = g.id), 0)) AS x
          FROM public.pharmacy_grn g WHERE g.supplier_id = s.id ORDER BY g.created_at DESC LIMIT 8) q), '[]'::jsonb),
    -- Last and previous purchase cost per item from this supplier, to spot price creep.
    'item_prices', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('item_id', r.item_id, 'name', r.name, 'strength', r.strength,
               'last_unit_cost', r.unit_cost, 'last_mrp', r.mrp, 'last_date', r.received_date,
               'previous_unit_cost', r.prev_cost) ORDER BY r.name)
      FROM (
        SELECT DISTINCT ON (t.item_id) t.item_id, it.name, it.strength, t.unit_cost, t.mrp, t.received_date, t.prev_cost
          FROM (
            SELECT gl.item_id, gl.unit_cost, gl.mrp, g.received_date, g.created_at,
                   lag(gl.unit_cost) OVER (PARTITION BY gl.item_id ORDER BY g.received_date, g.created_at) AS prev_cost
              FROM public.pharmacy_grn g JOIN public.pharmacy_grn_lines gl ON gl.grn_id = g.id
             WHERE g.supplier_id = s.id) t
          JOIN public.pharmacy_items it ON it.id = t.item_id
         ORDER BY t.item_id, t.received_date DESC, t.created_at DESC) r), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_pharmacy_supplier_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_supplier_detail(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Purchase orders
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_pharmacy_pos_page(
  _doctor_id uuid, _search text DEFAULT NULL, _status text DEFAULT NULL, _supplier_id uuid DEFAULT NULL,
  _from date DEFAULT NULL, _to date DEFAULT NULL, _limit int DEFAULT 25, _offset int DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_limit int := LEAST(GREATEST(COALESCE(_limit, 25), 1), 100);
  v_offset int := GREATEST(COALESCE(_offset, 0), 0);
  v_q text := NULLIF(btrim(left(COALESCE(_search, ''), 80)), '');
  v_like text;
  v_today date := public.pharmacy_today();
  v_result jsonb;
BEGIN
  IF NOT COALESCE(public.pharmacy_caller_can(_doctor_id, 'pharmacy.view'), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _status IS NOT NULL AND _status NOT IN ('draft', 'sent', 'partially_received', 'received', 'cancelled', 'closed_short', 'overdue', 'open') THEN
    RAISE EXCEPTION 'INVALID_STATUS' USING ERRCODE = 'check_violation';
  END IF;
  IF _from IS NOT NULL AND _to IS NOT NULL AND _from > _to THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE' USING ERRCODE = 'check_violation';
  END IF;
  IF v_q IS NOT NULL THEN
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  WITH base AS (
    SELECT p.*, s.name AS supplier_name,
           (p.expected_date IS NOT NULL AND p.expected_date < v_today AND p.status IN ('sent', 'partially_received')) AS is_overdue
      FROM public.pharmacy_purchase_orders p JOIN public.pharmacy_suppliers s ON s.id = p.supplier_id
     WHERE p.doctor_id = _doctor_id
       AND (_supplier_id IS NULL OR p.supplier_id = _supplier_id)
       AND (_from IS NULL OR p.order_date >= _from) AND (_to IS NULL OR p.order_date <= _to)
       AND (v_q IS NULL OR p.po_number ILIKE v_like OR s.name ILIKE v_like
            OR EXISTS (SELECT 1 FROM public.pharmacy_po_lines l JOIN public.pharmacy_items it ON it.id = l.item_id
                        WHERE l.po_id = p.id AND it.name ILIKE v_like))
  ), filtered AS (
    SELECT * FROM base
     WHERE _status IS NULL
        OR (_status = 'overdue' AND is_overdue)
        OR (_status = 'open' AND status IN ('draft', 'sent', 'partially_received'))
        OR (_status = 'cancelled' AND status IN ('cancelled', 'closed_short'))
        OR (_status NOT IN ('overdue', 'open', 'cancelled') AND status = _status)
  ), page AS (
    SELECT * FROM filtered ORDER BY created_at DESC, id LIMIT v_limit OFFSET v_offset
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM filtered),
    'counts', jsonb_build_object(
      'all', (SELECT count(*) FROM base),
      'open', (SELECT count(*) FROM base WHERE status IN ('draft', 'sent', 'partially_received')),
      'draft', (SELECT count(*) FROM base WHERE status = 'draft'),
      'sent', (SELECT count(*) FROM base WHERE status = 'sent'),
      'partially_received', (SELECT count(*) FROM base WHERE status = 'partially_received'),
      'received', (SELECT count(*) FROM base WHERE status = 'received'),
      'cancelled', (SELECT count(*) FROM base WHERE status IN ('cancelled', 'closed_short')),
      'overdue', (SELECT count(*) FROM base WHERE is_overdue)),
    'open_value', (SELECT COALESCE(sum((SELECT sum(GREATEST(l.ordered_qty - l.received_qty, 0) * l.unit_cost)
                                          FROM public.pharmacy_po_lines l WHERE l.po_id = b.id)), 0)
                     FROM base b WHERE b.status IN ('sent', 'partially_received')),
    'rows', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pg.id, 'po_number', pg.po_number, 'status', pg.status, 'order_date', pg.order_date,
        'expected_date', pg.expected_date, 'supplier_id', pg.supplier_id, 'supplier_name', pg.supplier_name,
        'is_overdue', pg.is_overdue,
        'line_count', (SELECT count(*) FROM public.pharmacy_po_lines l WHERE l.po_id = pg.id),
        'ordered_value', COALESCE((SELECT sum(l.ordered_qty * l.unit_cost) FROM public.pharmacy_po_lines l WHERE l.po_id = pg.id), 0),
        'ordered_qty', COALESCE((SELECT sum(l.ordered_qty) FROM public.pharmacy_po_lines l WHERE l.po_id = pg.id), 0),
        'received_qty', COALESCE((SELECT sum(LEAST(l.received_qty, l.ordered_qty)) FROM public.pharmacy_po_lines l WHERE l.po_id = pg.id), 0)
      ) ORDER BY pg.created_at DESC, pg.id) FROM page pg), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_pharmacy_pos_page(uuid, text, text, uuid, date, date, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_pos_page(uuid, text, text, uuid, date, date, int, int) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_pharmacy_po_detail(_po_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  p public.pharmacy_purchase_orders%ROWTYPE;
BEGIN
  SELECT * INTO p FROM public.pharmacy_purchase_orders WHERE id = _po_id;
  IF NOT FOUND OR NOT COALESCE(public.pharmacy_caller_can(p.doctor_id, 'pharmacy.view'), false) THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN jsonb_build_object(
    'id', p.id, 'po_number', p.po_number, 'status', p.status, 'order_date', p.order_date,
    'expected_date', p.expected_date, 'closed_reason', p.closed_reason, 'supplier_id', p.supplier_id,
    'supplier', (SELECT jsonb_build_object('name', s.name, 'phone', s.phone, 'email', s.email, 'gstin', s.gstin,
                         'address', s.address, 'contact_person', s.contact_person)
                   FROM public.pharmacy_suppliers s WHERE s.id = p.supplier_id),
    'lines', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'line_id', l.id, 'item_id', l.item_id, 'name', it.name, 'strength', it.strength, 'form', it.form,
        'ordered_qty', l.ordered_qty, 'received_qty', l.received_qty,
        'remaining_qty', GREATEST(l.ordered_qty - l.received_qty, 0), 'unit_cost', l.unit_cost,
        'line_value', l.ordered_qty * l.unit_cost) ORDER BY it.name, l.id)
      FROM public.pharmacy_po_lines l JOIN public.pharmacy_items it ON it.id = l.item_id WHERE l.po_id = p.id), '[]'::jsonb),
    'receipts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', g.id, 'grn_number', g.grn_number, 'received_date', g.received_date,
        'supplier_invoice_number', g.supplier_invoice_number, 'supplier_invoice_date', g.supplier_invoice_date,
        'value', COALESCE((SELECT sum(gl.received_qty * gl.unit_cost) FROM public.pharmacy_grn_lines gl WHERE gl.grn_id = g.id), 0))
        ORDER BY g.created_at DESC)
      FROM public.pharmacy_grn g WHERE g.po_id = p.id), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_pharmacy_po_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_po_detail(uuid) TO authenticated;

-- Edit a draft: replace its lines and expected date. Only a draft can change.
CREATE OR REPLACE FUNCTION public.replace_draft_po(_po_id uuid, _expected_date date, _lines jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_clinic uuid := public.pharmacy_caller_clinic('pharmacy.purchase');
  v_status text;
  v_line jsonb; v_item uuid; v_qty numeric; v_cost numeric;
  v_today date := public.pharmacy_today();
BEGIN
  SELECT status INTO v_status FROM public.pharmacy_purchase_orders WHERE id = _po_id AND doctor_id = v_clinic FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PO_NOT_FOUND'; END IF;
  IF v_status <> 'draft' THEN RAISE EXCEPTION 'PO_NOT_DRAFT'; END IF;
  IF _lines IS NULL OR jsonb_typeof(_lines) <> 'array' OR jsonb_array_length(_lines) = 0 THEN RAISE EXCEPTION 'LINES_REQUIRED'; END IF;
  IF jsonb_array_length(_lines) > 200 THEN RAISE EXCEPTION 'TOO_MANY_LINES'; END IF;
  IF _expected_date IS NOT NULL AND _expected_date < v_today THEN RAISE EXCEPTION 'EXPECTED_DATE_IN_PAST'; END IF;

  DELETE FROM public.pharmacy_po_lines WHERE po_id = _po_id;
  FOR v_line IN SELECT * FROM jsonb_array_elements(_lines) LOOP
    BEGIN
      v_item := (v_line->>'item_id')::uuid; v_qty := (v_line->>'ordered_qty')::numeric; v_cost := (v_line->>'unit_cost')::numeric;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RAISE EXCEPTION 'INVALID_INPUT';
    END;
    PERFORM 1 FROM public.pharmacy_items WHERE id = v_item AND doctor_id = v_clinic;
    IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_NOT_FOUND_FOR_CLINIC'; END IF;
    IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'INVALID_QTY'; END IF;
    IF v_cost IS NULL OR v_cost < 0 THEN RAISE EXCEPTION 'INVALID_COST'; END IF;
    INSERT INTO public.pharmacy_po_lines (po_id, item_id, ordered_qty, unit_cost) VALUES (_po_id, v_item, v_qty, v_cost);
  END LOOP;
  UPDATE public.pharmacy_purchase_orders SET expected_date = _expected_date WHERE id = _po_id;
END;
$$;
REVOKE ALL ON FUNCTION public.replace_draft_po(uuid, date, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_draft_po(uuid, date, jsonb) TO authenticated;

-- A supplier will not deliver the rest: close the PO with a reason instead of leaving it open forever.
CREATE OR REPLACE FUNCTION public.close_po_short(_po_id uuid, _reason text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_clinic uuid := public.pharmacy_caller_clinic('pharmacy.purchase');
  v_status text;
  v_reason text := NULLIF(btrim(left(COALESCE(_reason, ''), 300)), '');
BEGIN
  IF v_reason IS NULL THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;
  SELECT status INTO v_status FROM public.pharmacy_purchase_orders WHERE id = _po_id AND doctor_id = v_clinic FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PO_NOT_FOUND'; END IF;
  IF v_status <> 'partially_received' THEN RAISE EXCEPTION 'INVALID_TRANSITION'; END IF;
  UPDATE public.pharmacy_purchase_orders SET status = 'closed_short', closed_reason = v_reason WHERE id = _po_id;
END;
$$;
REVOKE ALL ON FUNCTION public.close_po_short(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_po_short(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Receipts: the supplier's invoice number is recorded atomically with the receipt.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.receive_grn_with_invoice(
  _po_id uuid, _supplier_id uuid, _lines jsonb, _invoice_number text, _invoice_date date
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_clinic uuid := public.pharmacy_caller_clinic('pharmacy.purchase');
  v_inv text := NULLIF(btrim(left(COALESCE(_invoice_number, ''), 60)), '');
  v_grn uuid;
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
  v_grn := public.receive_grn(_po_id, _supplier_id, _lines);
  UPDATE public.pharmacy_grn SET supplier_invoice_number = v_inv, supplier_invoice_date = _invoice_date WHERE id = v_grn;
  RETURN v_grn;
END;
$$;
REVOKE ALL ON FUNCTION public.receive_grn_with_invoice(uuid, uuid, jsonb, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_grn_with_invoice(uuid, uuid, jsonb, text, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_pharmacy_grns_page(
  _doctor_id uuid, _search text DEFAULT NULL, _from date DEFAULT NULL, _to date DEFAULT NULL,
  _limit int DEFAULT 25, _offset int DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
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
  IF _from IS NOT NULL AND _to IS NOT NULL AND _from > _to THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE' USING ERRCODE = 'check_violation';
  END IF;
  IF v_q IS NOT NULL THEN
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;
  WITH base AS (
    SELECT g.*, s.name AS supplier_name, p.po_number,
           COALESCE((SELECT sum(gl.received_qty * gl.unit_cost) FROM public.pharmacy_grn_lines gl WHERE gl.grn_id = g.id), 0) AS value
      FROM public.pharmacy_grn g JOIN public.pharmacy_suppliers s ON s.id = g.supplier_id
      LEFT JOIN public.pharmacy_purchase_orders p ON p.id = g.po_id
     WHERE g.doctor_id = _doctor_id
       AND (_from IS NULL OR g.received_date >= _from) AND (_to IS NULL OR g.received_date <= _to)
       AND (v_q IS NULL OR g.grn_number ILIKE v_like OR s.name ILIKE v_like OR COALESCE(g.supplier_invoice_number, '') ILIKE v_like
            OR COALESCE(p.po_number, '') ILIKE v_like)
  ), page AS (SELECT * FROM base ORDER BY received_date DESC, created_at DESC, id LIMIT v_limit OFFSET v_offset)
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM base), 'sum_value', (SELECT COALESCE(sum(value), 0) FROM base),
    'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', pg.id, 'grn_number', pg.grn_number, 'received_date', pg.received_date, 'supplier_id', pg.supplier_id,
        'supplier_name', pg.supplier_name, 'po_number', pg.po_number,
        'supplier_invoice_number', pg.supplier_invoice_number, 'supplier_invoice_date', pg.supplier_invoice_date,
        'line_count', (SELECT count(*) FROM public.pharmacy_grn_lines gl WHERE gl.grn_id = pg.id), 'value', pg.value)
        ORDER BY pg.received_date DESC, pg.created_at DESC, pg.id) FROM page pg), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_pharmacy_grns_page(uuid, text, date, date, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_grns_page(uuid, text, date, date, int, int) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Drug recall: a permanent record of every recall.
-- ---------------------------------------------------------------------------
CREATE TABLE public.pharmacy_recalls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  batch_id uuid REFERENCES public.pharmacy_batches(id) ON DELETE SET NULL,
  item_name text NOT NULL,
  strength text,
  batch_number text NOT NULL,
  expiry_date date,
  supplier_name text,
  reason_code text NOT NULL CHECK (reason_code IN
    ('not_of_standard_quality', 'spurious', 'manufacturer_recall', 'supplier_notice', 'storage_damage', 'other')),
  note text,
  stock_zeroed numeric NOT NULL DEFAULT 0,
  sales_count int NOT NULL DEFAULT 0,
  patients_notified int NOT NULL DEFAULT 0,
  anonymous_sales int NOT NULL DEFAULT 0,
  unreachable_sales int NOT NULL DEFAULT 0,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_pharmacy_recalls_doctor ON public.pharmacy_recalls (doctor_id, created_at DESC);
CREATE INDEX idx_pharmacy_recalls_batch ON public.pharmacy_recalls (batch_id) WHERE batch_id IS NOT NULL;
ALTER TABLE public.pharmacy_recalls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pharmacy_recalls FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pharmacy_recalls FROM authenticated;
GRANT SELECT ON public.pharmacy_recalls TO authenticated;
CREATE POLICY "Clinic reads its pharmacy recalls" ON public.pharmacy_recalls
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) = doctor_id
    OR COALESCE((SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
                AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.manage')), false)
  );
CREATE TRIGGER trg_a0_pharmacy_recalls_append_only
  BEFORE UPDATE OR DELETE ON public.pharmacy_recalls
  FOR EACH ROW EXECUTE FUNCTION public.pharmacy_append_only_guard();

CREATE OR REPLACE FUNCTION public.get_batch_recall_context(_batch_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_clinic uuid := public.pharmacy_caller_clinic('pharmacy.manage');
  b record;
BEGIN
  SELECT pb.id, pb.batch_number, pb.expiry_date, pb.stock_qty, pb.item_id, it.name, it.strength
    INTO b FROM public.pharmacy_batches pb JOIN public.pharmacy_items it ON it.id = pb.item_id
   WHERE pb.id = _batch_id AND pb.doctor_id = v_clinic;
  IF NOT FOUND THEN RAISE EXCEPTION 'BATCH_NOT_FOUND' USING ERRCODE = 'no_data_found'; END IF;
  RETURN jsonb_build_object(
    'batch_id', b.id, 'item_name', b.name, 'strength', b.strength, 'batch_number', b.batch_number,
    'expiry_date', b.expiry_date, 'stock_qty', b.stock_qty,
    'sold_qty', COALESCE((SELECT sum(sl.qty) FROM public.pharmacy_sale_lines sl WHERE sl.batch_id = b.id), 0),
    'suppliers', COALESCE((
      SELECT jsonb_agg(DISTINCT jsonb_build_object('name', s.name, 'phone', s.phone, 'received_date', g.received_date))
        FROM public.pharmacy_grn_lines gl JOIN public.pharmacy_grn g ON g.id = gl.grn_id
        JOIN public.pharmacy_suppliers s ON s.id = g.supplier_id
       WHERE g.doctor_id = v_clinic AND gl.item_id = b.item_id AND gl.batch_number = b.batch_number), '[]'::jsonb),
    'previous_recalls', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'created_at', r.created_at, 'reason_code', r.reason_code) ORDER BY r.created_at DESC)
        FROM public.pharmacy_recalls r WHERE r.batch_id = b.id AND r.doctor_id = v_clinic), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_batch_recall_context(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_batch_recall_context(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.start_batch_recall(_batch_id uuid, _reason_code text, _note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_clinic uuid := public.pharmacy_caller_clinic('pharmacy.manage');
  b record;
  v_note text := NULLIF(btrim(left(COALESCE(_note, ''), 500)), '');
  v_supplier text;
  v_sales int; v_anon int; v_unreach int; v_notified int; v_recall uuid;
BEGIN
  IF _reason_code IS NULL OR _reason_code NOT IN
     ('not_of_standard_quality', 'spurious', 'manufacturer_recall', 'supplier_notice', 'storage_damage', 'other') THEN
    RAISE EXCEPTION 'REASON_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  IF _reason_code = 'other' AND v_note IS NULL THEN
    RAISE EXCEPTION 'NOTE_REQUIRED' USING ERRCODE = 'check_violation';
  END IF;
  SELECT pb.id, pb.item_id, pb.batch_number, pb.expiry_date, pb.stock_qty, it.name, it.strength
    INTO b FROM public.pharmacy_batches pb JOIN public.pharmacy_items it ON it.id = pb.item_id
   WHERE pb.id = _batch_id AND pb.doctor_id = v_clinic;
  IF NOT FOUND THEN RAISE EXCEPTION 'BATCH_NOT_FOUND' USING ERRCODE = 'no_data_found'; END IF;

  SELECT s.name INTO v_supplier
    FROM public.pharmacy_grn_lines gl JOIN public.pharmacy_grn g ON g.id = gl.grn_id
    JOIN public.pharmacy_suppliers s ON s.id = g.supplier_id
   WHERE g.doctor_id = v_clinic AND gl.item_id = b.item_id AND gl.batch_number = b.batch_number
   ORDER BY g.received_date DESC, g.created_at DESC LIMIT 1;

  SELECT count(DISTINCT t.sale_id),
         count(DISTINCT t.sale_id) FILTER (WHERE t.patient_id IS NULL),
         count(DISTINCT t.sale_id) FILTER (WHERE t.patient_id IS NOT NULL
                                           AND (t.patient_record_missing OR btrim(COALESCE(t.patient_phone, '')) = ''))
    INTO v_sales, v_anon, v_unreach
    FROM public.get_batch_recall_trace(_batch_id) t;

  v_notified := public.enqueue_batch_recall_notifications(_batch_id, NULL);

  INSERT INTO public.pharmacy_recalls (doctor_id, batch_id, item_name, strength, batch_number, expiry_date, supplier_name,
      reason_code, note, stock_zeroed, sales_count, patients_notified, anonymous_sales, unreachable_sales, created_by)
  VALUES (v_clinic, b.id, b.name, b.strength, b.batch_number, b.expiry_date, v_supplier,
      _reason_code, v_note, b.stock_qty, COALESCE(v_sales, 0), v_notified, COALESCE(v_anon, 0), COALESCE(v_unreach, 0), (SELECT auth.uid()))
  RETURNING id INTO v_recall;

  RETURN jsonb_build_object('recall_id', v_recall, 'patients_notified', v_notified, 'stock_zeroed', b.stock_qty,
                            'anonymous_sales', COALESCE(v_anon, 0), 'unreachable_sales', COALESCE(v_unreach, 0),
                            'supplier_name', v_supplier);
END;
$$;
REVOKE ALL ON FUNCTION public.start_batch_recall(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_batch_recall(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_pharmacy_recalls_page(_doctor_id uuid, _limit int DEFAULT 25, _offset int DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_limit int := LEAST(GREATEST(COALESCE(_limit, 25), 1), 100);
  v_offset int := GREATEST(COALESCE(_offset, 0), 0);
BEGIN
  IF NOT COALESCE(public.pharmacy_caller_can(_doctor_id, 'pharmacy.manage'), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM public.pharmacy_recalls WHERE doctor_id = _doctor_id),
    'rows', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'created_at', r.created_at, 'item_name', r.item_name, 'strength', r.strength,
        'batch_number', r.batch_number, 'expiry_date', r.expiry_date, 'supplier_name', r.supplier_name,
        'reason_code', r.reason_code, 'note', r.note, 'stock_zeroed', r.stock_zeroed, 'sales_count', r.sales_count,
        'patients_notified', r.patients_notified, 'anonymous_sales', r.anonymous_sales, 'unreachable_sales', r.unreachable_sales,
        'delivery', jsonb_build_object(
          'sent', (SELECT count(*) FROM public.whatsapp_outbox o WHERE o.doctor_id = r.doctor_id
                     AND o.dedupe_key LIKE 'pharmacy_batch_recall:' || r.batch_id::text || ':%' AND o.status = 'sent'),
          'waiting', (SELECT count(*) FROM public.whatsapp_outbox o WHERE o.doctor_id = r.doctor_id
                     AND o.dedupe_key LIKE 'pharmacy_batch_recall:' || r.batch_id::text || ':%' AND o.status IN ('pending', 'processing')),
          'failed', (SELECT count(*) FROM public.whatsapp_outbox o WHERE o.doctor_id = r.doctor_id
                     AND o.dedupe_key LIKE 'pharmacy_batch_recall:' || r.batch_id::text || ':%' AND o.status IN ('failed', 'skipped'))))
        ORDER BY r.created_at DESC, r.id)
      FROM (SELECT * FROM public.pharmacy_recalls WHERE doctor_id = _doctor_id
             ORDER BY created_at DESC, id LIMIT v_limit OFFSET v_offset) r), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_pharmacy_recalls_page(uuid, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_recalls_page(uuid, int, int) TO authenticated;

COMMIT;

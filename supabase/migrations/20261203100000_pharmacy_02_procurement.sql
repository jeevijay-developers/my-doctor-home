-- Pharmacy Module 2: Suppliers, Purchase Orders, GRN (goods received notes).
-- Spec: docs/superpowers/specs/2026-12-02-pharmacy-02-procurement-design.md
-- Plan: docs/superpowers/plans/2026-12-03-pharmacy-02-procurement-plan.md
--
-- Order: runs after the pharmacy feature flag (20261203085000), Module 1 catalog
-- (20261203090000, pharmacy_items) and Module 4's permission keys. staff_has_permission()
-- returns false for an unknown key, so applying it early is harmless.
--
-- Rules:
--  * Every write goes through a SECURITY DEFINER RPC; clients only SELECT these tables.
--  * Clinic resolution + permission + feature gate live in ONE helper (pharmacy_caller_clinic),
--    which fails closed: a stranger, a staff member without the key, or a clinic without the
--    'pharmacy' feature is refused.
--  * app.pharmacy_rpc = '1' is the transaction-local flag Module 3's upsert_pharmacy_batch_from_grn_line
--    and stock guard check (same value, '1' on / '0' off).
--  * pharmacy_batches below is a PLACEHOLDER. Module 3 (20261203110000) upgrades it in place: keep
--    the index name uq_pharmacy_batches_placeholder and the policy name
--    "Doctors manage own pharmacy_batches (placeholder)" EXACTLY, and keep cost_price off it.

-- ============================================================
-- Tables
-- ============================================================

-- Per-clinic sequential counters for PO / GRN numbers. Never touched by clients.
CREATE TABLE public.pharmacy_po_counters (
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  counter_type text NOT NULL CHECK (counter_type IN ('po', 'grn')),
  next_number integer NOT NULL DEFAULT 1,
  PRIMARY KEY (doctor_id, counter_type)
);

CREATE TABLE public.pharmacy_suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  contact_person text,
  phone text,
  email text,
  gstin text,
  address text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_pharmacy_suppliers_doctor ON public.pharmacy_suppliers (doctor_id);
CREATE UNIQUE INDEX uq_pharmacy_suppliers_doctor_name
  ON public.pharmacy_suppliers (doctor_id, lower(btrim(name)));

CREATE TABLE public.pharmacy_purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL REFERENCES public.pharmacy_suppliers(id),
  po_number text NOT NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'sent', 'partially_received', 'received', 'cancelled')),
  order_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  expected_date date,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_pharmacy_po_number ON public.pharmacy_purchase_orders (doctor_id, po_number);
CREATE INDEX idx_pharmacy_po_doctor_created ON public.pharmacy_purchase_orders (doctor_id, created_at DESC);
CREATE INDEX idx_pharmacy_po_supplier ON public.pharmacy_purchase_orders (supplier_id);

CREATE TABLE public.pharmacy_po_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_id uuid NOT NULL REFERENCES public.pharmacy_purchase_orders(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.pharmacy_items(id),
  ordered_qty numeric NOT NULL CHECK (ordered_qty > 0),
  unit_cost numeric NOT NULL CHECK (unit_cost >= 0),
  received_qty numeric NOT NULL DEFAULT 0 CHECK (received_qty >= 0)
);
CREATE INDEX idx_pharmacy_po_lines_po ON public.pharmacy_po_lines (po_id);

CREATE TABLE public.pharmacy_grn (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  po_id uuid REFERENCES public.pharmacy_purchase_orders(id),
  supplier_id uuid NOT NULL REFERENCES public.pharmacy_suppliers(id),
  grn_number text NOT NULL,
  received_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  received_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_pharmacy_grn_number ON public.pharmacy_grn (doctor_id, grn_number);
CREATE INDEX idx_pharmacy_grn_po ON public.pharmacy_grn (po_id);

CREATE TABLE public.pharmacy_grn_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grn_id uuid NOT NULL REFERENCES public.pharmacy_grn(id) ON DELETE CASCADE,
  po_line_id uuid REFERENCES public.pharmacy_po_lines(id),
  item_id uuid NOT NULL REFERENCES public.pharmacy_items(id),
  batch_number text NOT NULL CHECK (length(btrim(batch_number)) > 0),
  expiry_date date NOT NULL,
  manufacturing_date date,
  received_qty numeric NOT NULL CHECK (received_qty > 0),
  unit_cost numeric NOT NULL CHECK (unit_cost >= 0),
  mrp numeric NOT NULL CHECK (mrp > 0)
);
CREATE INDEX idx_pharmacy_grn_lines_grn ON public.pharmacy_grn_lines (grn_id);
CREATE INDEX idx_pharmacy_grn_lines_po_line ON public.pharmacy_grn_lines (po_line_id);

-- Expiry must be strictly AFTER the receipt date. A batch already expired on arrival is
-- almost certainly a typing error (wrong year) and is useless stock.
CREATE OR REPLACE FUNCTION public.trg_a0_grn_line_expiry_check()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_received_date date;
BEGIN
  SELECT received_date INTO v_received_date FROM public.pharmacy_grn WHERE id = NEW.grn_id;
  IF NEW.expiry_date <= v_received_date THEN
    RAISE EXCEPTION 'EXPIRY_NOT_AFTER_RECEIPT' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_a0_grn_line_expiry_check
  BEFORE INSERT OR UPDATE ON public.pharmacy_grn_lines
  FOR EACH ROW EXECUTE FUNCTION public.trg_a0_grn_line_expiry_check();

-- ============================================================
-- Privileges + RLS: clients may only READ. All writes are RPCs.
-- ============================================================

REVOKE ALL ON public.pharmacy_po_counters, public.pharmacy_suppliers, public.pharmacy_purchase_orders,
  public.pharmacy_po_lines, public.pharmacy_grn, public.pharmacy_grn_lines
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.pharmacy_suppliers, public.pharmacy_purchase_orders, public.pharmacy_po_lines,
  public.pharmacy_grn, public.pharmacy_grn_lines TO authenticated;

ALTER TABLE public.pharmacy_po_counters ENABLE ROW LEVEL SECURITY;  -- no policies: RPC-only
ALTER TABLE public.pharmacy_suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pharmacy_purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pharmacy_po_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pharmacy_grn ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pharmacy_grn_lines ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Clinic reads its pharmacy_suppliers" ON public.pharmacy_suppliers
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) = doctor_id
    OR ((SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
        AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view')))
  );

CREATE POLICY "Clinic reads its pharmacy_purchase_orders" ON public.pharmacy_purchase_orders
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) = doctor_id
    OR ((SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
        AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view')))
  );

CREATE POLICY "Clinic reads its pharmacy_po_lines" ON public.pharmacy_po_lines
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) = (SELECT p.doctor_id FROM public.pharmacy_purchase_orders p WHERE p.id = po_id)
    OR ((SELECT public.staff_doctor_id((SELECT auth.uid())))
          = (SELECT p.doctor_id FROM public.pharmacy_purchase_orders p WHERE p.id = po_id)
        AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view')))
  );

CREATE POLICY "Clinic reads its pharmacy_grn" ON public.pharmacy_grn
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) = doctor_id
    OR ((SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
        AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view')))
  );

CREATE POLICY "Clinic reads its pharmacy_grn_lines" ON public.pharmacy_grn_lines
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) = (SELECT g.doctor_id FROM public.pharmacy_grn g WHERE g.id = grn_id)
    OR ((SELECT public.staff_doctor_id((SELECT auth.uid())))
          = (SELECT g.doctor_id FROM public.pharmacy_grn g WHERE g.id = grn_id)
        AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view')))
  );

-- ============================================================
-- Caller resolution (fails closed)
-- ============================================================

-- Resolves the clinic the caller acts for and checks permission + the 'pharmacy' feature.
--   owner  : has a profiles row -> the clinic is their own id
--   staff  : active staff_members row -> the assigned doctor, and the staff key must be true
--   anyone else (no JWT, stranger, staff without the key) -> NOT_AUTHORIZED
CREATE OR REPLACE FUNCTION public.pharmacy_caller_clinic(_permission text)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_clinic uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED';
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid) THEN
    v_clinic := v_uid;
  ELSE
    v_clinic := public.staff_doctor_id(v_uid);
    IF v_clinic IS NULL OR NOT COALESCE(public.staff_has_permission(v_uid, _permission), false) THEN
      RAISE EXCEPTION 'NOT_AUTHORIZED';
    END IF;
  END IF;

  IF NOT COALESCE(public.doctor_has_feature(v_clinic, 'pharmacy'), false) THEN
    RAISE EXCEPTION 'FEATURE_NOT_AVAILABLE';
  END IF;

  RETURN v_clinic;
END;
$$;

REVOKE ALL ON FUNCTION public.pharmacy_caller_clinic(text) FROM PUBLIC, anon, authenticated;

-- ============================================================
-- Number generator (race-safe)
-- ============================================================

-- An advisory lock serializes concurrent callers for the same clinic+counter before the row
-- lock, so two concurrent creates can never hand out the same number. Internal only.
CREATE OR REPLACE FUNCTION public.next_pharmacy_number(_doctor_id uuid, _counter_type text, _prefix text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_next integer;
BEGIN
  IF _counter_type NOT IN ('po', 'grn') THEN
    RAISE EXCEPTION 'INVALID_COUNTER_TYPE';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('pharmacy_counter:' || _doctor_id::text || ':' || _counter_type));

  INSERT INTO public.pharmacy_po_counters (doctor_id, counter_type, next_number)
  VALUES (_doctor_id, _counter_type, 1)
  ON CONFLICT (doctor_id, counter_type) DO NOTHING;

  SELECT next_number INTO v_next
  FROM public.pharmacy_po_counters
  WHERE doctor_id = _doctor_id AND counter_type = _counter_type
  FOR UPDATE;

  UPDATE public.pharmacy_po_counters
  SET next_number = v_next + 1
  WHERE doctor_id = _doctor_id AND counter_type = _counter_type;

  RETURN _prefix || '-' || lpad(v_next::text, 6, '0');
END;
$$;

REVOKE ALL ON FUNCTION public.next_pharmacy_number(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- ============================================================
-- Suppliers
-- ============================================================

CREATE OR REPLACE FUNCTION public.upsert_pharmacy_supplier(
  _id uuid,
  _name text,
  _contact_person text,
  _phone text,
  _email text,
  _gstin text,
  _address text,
  _is_active boolean DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic uuid := public.pharmacy_caller_clinic('pharmacy.purchase');
  v_name text := btrim(COALESCE(_name, ''));
  v_phone text := NULLIF(btrim(COALESCE(_phone, '')), '');
  v_email text := NULLIF(btrim(COALESCE(_email, '')), '');
  v_gstin text := NULLIF(upper(btrim(COALESCE(_gstin, ''))), '');
  v_id uuid;
BEGIN
  IF v_name = '' THEN
    RAISE EXCEPTION 'NAME_REQUIRED';
  END IF;
  IF char_length(v_name) > 120 THEN
    RAISE EXCEPTION 'NAME_TOO_LONG';
  END IF;
  IF v_phone IS NOT NULL
     AND char_length(regexp_replace(v_phone, '\D', '', 'g')) NOT BETWEEN 7 AND 15 THEN
    RAISE EXCEPTION 'PHONE_INVALID';
  END IF;
  IF v_email IS NOT NULL AND v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
    RAISE EXCEPTION 'EMAIL_INVALID';
  END IF;
  IF v_gstin IS NOT NULL AND v_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' THEN
    RAISE EXCEPTION 'GSTIN_INVALID';
  END IF;

  BEGIN
    IF _id IS NULL THEN
      INSERT INTO public.pharmacy_suppliers (doctor_id, name, contact_person, phone, email, gstin, address, is_active)
      VALUES (
        v_clinic, v_name, NULLIF(btrim(COALESCE(_contact_person, '')), ''), v_phone, v_email, v_gstin,
        NULLIF(btrim(COALESCE(_address, '')), ''), COALESCE(_is_active, true)
      )
      RETURNING id INTO v_id;
    ELSE
      UPDATE public.pharmacy_suppliers SET
        name = v_name,
        contact_person = NULLIF(btrim(COALESCE(_contact_person, '')), ''),
        phone = v_phone,
        email = v_email,
        gstin = v_gstin,
        address = NULLIF(btrim(COALESCE(_address, '')), ''),
        is_active = COALESCE(_is_active, is_active)
      WHERE id = _id AND doctor_id = v_clinic
      RETURNING id INTO v_id;
      IF v_id IS NULL THEN
        RAISE EXCEPTION 'SUPPLIER_NOT_FOUND';
      END IF;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'DUPLICATE_SUPPLIER';
  END;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_pharmacy_supplier(uuid, text, text, text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_pharmacy_supplier(uuid, text, text, text, text, text, text, boolean) TO authenticated;

-- ============================================================
-- Purchase orders
-- ============================================================

CREATE OR REPLACE FUNCTION public.create_purchase_order(
  _supplier_id uuid,
  _lines jsonb,
  _expected_date date DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic uuid := public.pharmacy_caller_clinic('pharmacy.purchase');
  v_po_id uuid;
  v_po_number text;
  v_line jsonb;
  v_item_id uuid;
  v_qty numeric;
  v_cost numeric;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF _lines IS NULL OR jsonb_typeof(_lines) <> 'array' OR jsonb_array_length(_lines) = 0 THEN
    RAISE EXCEPTION 'LINES_REQUIRED';
  END IF;
  IF jsonb_array_length(_lines) > 200 THEN
    RAISE EXCEPTION 'TOO_MANY_LINES';
  END IF;
  IF _expected_date IS NOT NULL AND _expected_date < v_today THEN
    RAISE EXCEPTION 'EXPECTED_DATE_INVALID';
  END IF;

  PERFORM 1 FROM public.pharmacy_suppliers
    WHERE id = _supplier_id AND doctor_id = v_clinic AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUPPLIER_NOT_FOUND';
  END IF;

  v_po_number := public.next_pharmacy_number(v_clinic, 'po', 'PO');

  INSERT INTO public.pharmacy_purchase_orders (doctor_id, supplier_id, po_number, expected_date, created_by)
  VALUES (v_clinic, _supplier_id, v_po_number, _expected_date, (SELECT auth.uid()))
  RETURNING id INTO v_po_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(_lines) LOOP
    BEGIN
      v_item_id := (v_line->>'item_id')::uuid;
      v_qty := (v_line->>'ordered_qty')::numeric;
      v_cost := (v_line->>'unit_cost')::numeric;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'INVALID_INPUT';
    END;

    PERFORM 1 FROM public.pharmacy_items
      WHERE id = v_item_id AND doctor_id = v_clinic AND is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ITEM_NOT_FOUND_OR_INACTIVE';
    END IF;
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'INVALID_QTY';
    END IF;
    IF v_cost IS NULL OR v_cost < 0 THEN
      RAISE EXCEPTION 'INVALID_COST';
    END IF;

    INSERT INTO public.pharmacy_po_lines (po_id, item_id, ordered_qty, unit_cost)
    VALUES (v_po_id, v_item_id, v_qty, v_cost);
  END LOOP;

  RETURN v_po_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_purchase_order(uuid, jsonb, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_purchase_order(uuid, jsonb, date) TO authenticated;

-- Clients may only send a draft PO (draft -> sent) or cancel an unreceived one
-- (draft/sent -> cancelled). 'partially_received' / 'received' are set only by receive_grn.
CREATE OR REPLACE FUNCTION public.update_po_status(_po_id uuid, _status text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic uuid := public.pharmacy_caller_clinic('pharmacy.purchase');
  v_current text;
BEGIN
  SELECT status INTO v_current
  FROM public.pharmacy_purchase_orders
  WHERE id = _po_id AND doctor_id = v_clinic
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PO_NOT_FOUND';
  END IF;

  IF _status IS NULL OR _status NOT IN ('draft', 'sent', 'partially_received', 'received', 'cancelled') THEN
    RAISE EXCEPTION 'INVALID_STATUS';
  END IF;
  IF _status IN ('partially_received', 'received') THEN
    RAISE EXCEPTION 'STATUS_SET_BY_RECEIPT_ONLY';
  END IF;

  IF v_current = 'cancelled' THEN
    RAISE EXCEPTION 'PO_ALREADY_CANCELLED';
  END IF;
  IF v_current = 'received' THEN
    RAISE EXCEPTION 'PO_ALREADY_RECEIVED';
  END IF;

  IF _status = 'sent' AND v_current <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_TRANSITION';
  END IF;
  IF _status = 'cancelled' AND v_current NOT IN ('draft', 'sent') THEN
    RAISE EXCEPTION 'INVALID_TRANSITION';
  END IF;
  IF _status = 'draft' THEN
    RAISE EXCEPTION 'INVALID_TRANSITION';
  END IF;

  UPDATE public.pharmacy_purchase_orders SET status = _status WHERE id = _po_id;
END;
$$;

REVOKE ALL ON FUNCTION public.update_po_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_po_status(uuid, text) TO authenticated;

-- ============================================================
-- PLACEHOLDER pharmacy_batches (superseded in place by Module 3)
-- ============================================================
-- Module 3's migration uses CREATE TABLE IF NOT EXISTS + ALTER TABLE ADD COLUMN, drops the index
-- and policy named below, and CREATE OR REPLACEs the function with this exact signature.
CREATE TABLE public.pharmacy_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.pharmacy_items(id),
  batch_number text NOT NULL,
  expiry_date date NOT NULL,
  mrp numeric NOT NULL,
  stock_qty numeric NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_pharmacy_batches_placeholder
  ON public.pharmacy_batches (doctor_id, item_id, batch_number);
REVOKE ALL ON public.pharmacy_batches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.pharmacy_batches TO authenticated;  -- stock changes only via RPCs
ALTER TABLE public.pharmacy_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Doctors manage own pharmacy_batches (placeholder)" ON public.pharmacy_batches
  FOR ALL USING ((SELECT auth.uid()) = doctor_id) WITH CHECK ((SELECT auth.uid()) = doctor_id);

CREATE OR REPLACE FUNCTION public.upsert_pharmacy_batch_from_grn_line(
  _doctor_id uuid, _item_id uuid, _batch_number text, _expiry_date date,
  _manufacturing_date date, _mrp numeric, _cost_price numeric, _qty numeric,
  _grn_line_id uuid, _shelf_location text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_batch_id uuid;
BEGIN
  SELECT id INTO v_batch_id FROM public.pharmacy_batches
    WHERE doctor_id = _doctor_id AND item_id = _item_id AND batch_number = _batch_number;
  IF FOUND THEN
    UPDATE public.pharmacy_batches SET stock_qty = stock_qty + _qty WHERE id = v_batch_id;
  ELSE
    INSERT INTO public.pharmacy_batches (doctor_id, item_id, batch_number, expiry_date, mrp, stock_qty)
    VALUES (_doctor_id, _item_id, _batch_number, _expiry_date, _mrp, _qty)
    RETURNING id INTO v_batch_id;
  END IF;
  RETURN v_batch_id;
END;
$$;

-- Internal helper: only receive_grn (SECURITY DEFINER, same owner) may call it.
REVOKE ALL ON FUNCTION public.upsert_pharmacy_batch_from_grn_line(
  uuid, uuid, text, date, date, numeric, numeric, numeric, uuid, text
) FROM PUBLIC, anon, authenticated;

-- ============================================================
-- GRN receipt (the only way stock enters the system)
-- ============================================================

CREATE OR REPLACE FUNCTION public.receive_grn(_po_id uuid, _supplier_id uuid, _lines jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic uuid := public.pharmacy_caller_clinic('pharmacy.purchase');
  v_po public.pharmacy_purchase_orders%ROWTYPE;
  v_grn_id uuid;
  v_grn_number text;
  v_line jsonb;
  v_po_line_id uuid;
  v_po_line_po_id uuid;
  v_po_line_item uuid;
  v_po_line_ordered numeric;
  v_po_line_received numeric;
  v_item_id uuid;
  v_qty numeric;
  v_cost numeric;
  v_mrp numeric;
  v_expiry date;
  v_mfg date;
  v_batch text;
  v_shelf text;
  v_existing_expiry date;
  v_grn_line_id uuid;
BEGIN
  PERFORM 1 FROM public.pharmacy_suppliers WHERE id = _supplier_id AND doctor_id = v_clinic;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUPPLIER_NOT_FOUND';
  END IF;

  -- A direct receipt with no PO is allowed (supplier walk-in delivery).
  IF _po_id IS NOT NULL THEN
    SELECT * INTO v_po FROM public.pharmacy_purchase_orders
    WHERE id = _po_id AND doctor_id = v_clinic
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'PO_NOT_FOUND';
    END IF;
    IF v_po.supplier_id <> _supplier_id THEN
      RAISE EXCEPTION 'PO_SUPPLIER_MISMATCH';
    END IF;
    IF v_po.status = 'cancelled' THEN
      RAISE EXCEPTION 'PO_CANCELLED';
    END IF;
    IF v_po.status = 'received' THEN
      RAISE EXCEPTION 'PO_ALREADY_FULLY_RECEIVED';
    END IF;
  END IF;

  IF _lines IS NULL OR jsonb_typeof(_lines) <> 'array' OR jsonb_array_length(_lines) = 0 THEN
    RAISE EXCEPTION 'LINES_REQUIRED';
  END IF;
  IF jsonb_array_length(_lines) > 200 THEN
    RAISE EXCEPTION 'TOO_MANY_LINES';
  END IF;

  -- Flag checked by Module 3's upsert_pharmacy_batch_from_grn_line and its stock guard.
  PERFORM set_config('app.pharmacy_rpc', '1', true);

  v_grn_number := public.next_pharmacy_number(v_clinic, 'grn', 'GRN');
  INSERT INTO public.pharmacy_grn (doctor_id, po_id, supplier_id, grn_number, received_by)
  VALUES (v_clinic, _po_id, _supplier_id, v_grn_number, (SELECT auth.uid()))
  RETURNING id INTO v_grn_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(_lines) LOOP
    BEGIN
      v_po_line_id := NULLIF(v_line->>'po_line_id', '')::uuid;
      v_item_id := (v_line->>'item_id')::uuid;
      v_qty := (v_line->>'received_qty')::numeric;
      v_cost := (v_line->>'unit_cost')::numeric;
      v_mrp := (v_line->>'mrp')::numeric;
      v_expiry := (v_line->>'expiry_date')::date;
      v_mfg := NULLIF(v_line->>'manufacturing_date', '')::date;
    EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format
              OR datetime_field_overflow OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'INVALID_INPUT';
    END;
    v_batch := btrim(COALESCE(v_line->>'batch_number', ''));
    v_shelf := NULLIF(btrim(COALESCE(v_line->>'shelf_location', '')), '');

    -- Item must belong to this clinic (clear error code instead of a silent empty join).
    PERFORM 1 FROM public.pharmacy_items WHERE id = v_item_id AND doctor_id = v_clinic;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ITEM_NOT_FOUND_FOR_CLINIC';
    END IF;
    IF v_batch = '' OR v_expiry IS NULL THEN
      RAISE EXCEPTION 'INVALID_INPUT';
    END IF;
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'INVALID_QTY';
    END IF;
    IF v_cost IS NULL OR v_cost < 0 THEN
      RAISE EXCEPTION 'INVALID_COST';
    END IF;
    IF v_mrp IS NULL OR v_mrp <= 0 THEN
      RAISE EXCEPTION 'INVALID_MRP';
    END IF;
    IF v_mfg IS NOT NULL AND v_mfg > v_expiry THEN
      RAISE EXCEPTION 'MANUFACTURING_AFTER_EXPIRY';
    END IF;

    -- Same batch number must carry the same expiry; stock is added to the existing batch.
    SELECT expiry_date INTO v_existing_expiry FROM public.pharmacy_batches
      WHERE doctor_id = v_clinic AND item_id = v_item_id AND batch_number = v_batch;
    IF FOUND AND v_existing_expiry <> v_expiry THEN
      RAISE EXCEPTION 'BATCH_EXPIRY_MISMATCH';
    END IF;

    IF v_po_line_id IS NOT NULL THEN
      SELECT po_id, item_id, ordered_qty, received_qty
        INTO v_po_line_po_id, v_po_line_item, v_po_line_ordered, v_po_line_received
      FROM public.pharmacy_po_lines WHERE id = v_po_line_id
      FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'PO_LINE_NOT_FOUND';
      END IF;
      -- A po_line_id must belong to the _po_id passed in.
      IF _po_id IS NULL OR v_po_line_po_id <> _po_id THEN
        RAISE EXCEPTION 'PO_LINE_PO_MISMATCH';
      END IF;
      IF v_po_line_item <> v_item_id THEN
        RAISE EXCEPTION 'PO_LINE_ITEM_MISMATCH';
      END IF;
      -- Over-receipt is allowed (suppliers round to pack sizes) but flagged.
      IF v_po_line_received + v_qty > v_po_line_ordered THEN
        RAISE NOTICE 'OVER_RECEIPT: po_line % received % of % ordered',
          v_po_line_id, v_po_line_received + v_qty, v_po_line_ordered;
      END IF;
      UPDATE public.pharmacy_po_lines SET received_qty = received_qty + v_qty WHERE id = v_po_line_id;
    END IF;

    INSERT INTO public.pharmacy_grn_lines
      (grn_id, po_line_id, item_id, batch_number, expiry_date, manufacturing_date, received_qty, unit_cost, mrp)
    VALUES (v_grn_id, v_po_line_id, v_item_id, v_batch, v_expiry, v_mfg, v_qty, v_cost, v_mrp)
    RETURNING id INTO v_grn_line_id;

    PERFORM public.upsert_pharmacy_batch_from_grn_line(
      v_clinic, v_item_id, v_batch, v_expiry, v_mfg, v_mrp, v_cost, v_qty, v_grn_line_id, v_shelf
    );
  END LOOP;

  -- PO status rollup: received once EVERY line has received >= ordered, partially_received once
  -- anything has arrived. No-op for a direct receipt.
  IF _po_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.pharmacy_po_lines WHERE po_id = _po_id AND received_qty < ordered_qty
    ) THEN
      UPDATE public.pharmacy_purchase_orders SET status = 'received' WHERE id = _po_id;
    ELSIF EXISTS (
      SELECT 1 FROM public.pharmacy_po_lines WHERE po_id = _po_id AND received_qty > 0
    ) THEN
      UPDATE public.pharmacy_purchase_orders SET status = 'partially_received' WHERE id = _po_id;
    END IF;
  END IF;

  PERFORM set_config('app.pharmacy_rpc', '0', true);
  RETURN v_grn_id;
END;
$$;

REVOKE ALL ON FUNCTION public.receive_grn(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_grn(uuid, uuid, jsonb) TO authenticated;

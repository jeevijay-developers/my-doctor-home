-- Pharmacy Module 3: Inventory & Batch/Stock Management.
-- Depends on Module 1 (pharmacy_items) and Module 2 (pharmacy_grn_lines) already being applied.

-- IMPORTANT: Module 2 (Procurement) creates a MINIMAL placeholder
-- `pharmacy_batches` table + `upsert_pharmacy_batch_from_grn_line` function so
-- its own `receive_grn` RPC can be written and tested before this module
-- lands. This migration turns that placeholder into the real table: it must
-- NOT plain-CREATE the table (it would fail with "relation already exists"),
-- and it replaces, not duplicates, the placeholder's index/policy.
CREATE TABLE IF NOT EXISTS public.pharmacy_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id),
  item_id uuid NOT NULL REFERENCES public.pharmacy_items(id),
  batch_number text NOT NULL,
  expiry_date date NOT NULL,
  mrp numeric NOT NULL CHECK (mrp > 0),
  stock_qty numeric NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Add the columns Module 2's placeholder didn't have. Safe whether the table
-- was just created above or already existed from Module 2's placeholder.
ALTER TABLE public.pharmacy_batches
  ADD COLUMN IF NOT EXISTS manufacturing_date date,
  ADD COLUMN IF NOT EXISTS cost_price numeric,
  ADD COLUMN IF NOT EXISTS grn_line_id uuid REFERENCES public.pharmacy_grn_lines(id),
  ADD COLUMN IF NOT EXISTS shelf_location text;
-- cost_price must end up NOT NULL + CHECK (>= 0); backfill any pre-existing
-- placeholder row first so the NOT NULL cannot fail.
UPDATE public.pharmacy_batches SET cost_price = mrp WHERE cost_price IS NULL;
ALTER TABLE public.pharmacy_batches ALTER COLUMN cost_price SET NOT NULL;
ALTER TABLE public.pharmacy_batches
  ADD CONSTRAINT pharmacy_batches_cost_price_check CHECK (cost_price >= 0);

-- Replace Module 2's placeholder index/policy with the real ones.
DROP INDEX IF EXISTS public.uq_pharmacy_batches_placeholder;
DROP POLICY IF EXISTS "Doctors manage own pharmacy_batches (placeholder)" ON public.pharmacy_batches;
CREATE UNIQUE INDEX IF NOT EXISTS uq_pharmacy_batches
  ON public.pharmacy_batches (doctor_id, item_id, batch_number);

CREATE TABLE public.pharmacy_stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id),
  batch_id uuid NOT NULL REFERENCES public.pharmacy_batches(id),
  item_id uuid NOT NULL REFERENCES public.pharmacy_items(id),
  movement_type text NOT NULL
    CHECK (movement_type IN ('grn_receipt','sale','return_in','return_out','adjustment','expiry_writeoff')),
  qty_delta numeric NOT NULL,
  reference_table text,
  reference_id uuid,
  reason text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_pharmacy_stock_movements_doctor_date
  ON public.pharmacy_stock_movements (doctor_id, created_at);
CREATE INDEX idx_pharmacy_stock_movements_batch
  ON public.pharmacy_stock_movements (batch_id);

ALTER TABLE public.pharmacy_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pharmacy_stock_movements ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Clinic reads its pharmacy batches" ON public.pharmacy_batches
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) = doctor_id
    OR COALESCE(
      public.staff_doctor_id((SELECT auth.uid())) = doctor_id
      AND public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view'),
      false)
  );

CREATE POLICY "Clinic reads its pharmacy stock movements" ON public.pharmacy_stock_movements
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) = doctor_id
    OR COALESCE(
      public.staff_doctor_id((SELECT auth.uid())) = doctor_id
      AND public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view'),
      false)
  );

-- No direct client INSERT/UPDATE/DELETE policies on either table: every write goes through
-- the SECURITY DEFINER RPCs below, which check permissions internally (same pattern as
-- appointments/queue_action). No policy = no direct client write, by default-deny RLS.

-- Stock-field guard: stock_qty can only change inside an RPC that set app.pharmacy_rpc = '1'.
CREATE OR REPLACE FUNCTION public.pharmacy_stock_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.stock_qty IS DISTINCT FROM OLD.stock_qty THEN
    IF COALESCE(current_setting('app.pharmacy_rpc', true), '') <> '1' THEN
      RAISE EXCEPTION 'STOCK_QTY_LOCKED' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Named trg_a0_* per project convention (triggers fire alphabetically by name).
CREATE TRIGGER trg_a0_pharmacy_stock_guard
  BEFORE UPDATE ON public.pharmacy_batches
  FOR EACH ROW EXECUTE FUNCTION public.pharmacy_stock_guard();

-- Sellable batches: stock > 0 and not expired. A batch expiring TODAY is still sellable (>=).
-- security_invoker so the querying role's RLS on pharmacy_batches applies (a plain view would
-- run as its owner and leak other clinics' rows).
CREATE VIEW public.pharmacy_sellable_batches
WITH (security_invoker = true) AS
SELECT *
FROM public.pharmacy_batches
WHERE stock_qty > 0 AND expiry_date >= current_date;

-- GRN receipt -> batch. Internal helper: only callable from an RPC that already set the flag.
CREATE OR REPLACE FUNCTION public.upsert_pharmacy_batch_from_grn_line(
  _doctor_id uuid,
  _item_id uuid,
  _batch_number text,
  _expiry_date date,
  _manufacturing_date date,
  _mrp numeric,
  _cost_price numeric,
  _qty numeric,
  _grn_line_id uuid,
  _shelf_location text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_batch_id uuid;
BEGIN
  IF COALESCE(current_setting('app.pharmacy_rpc', true), '') <> '1' THEN
    RAISE EXCEPTION 'INTERNAL_RPC_ONLY' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF _qty <= 0 THEN
    RAISE EXCEPTION 'INVALID_QTY' USING ERRCODE = 'check_violation';
  END IF;

  SELECT id INTO v_batch_id
  FROM public.pharmacy_batches
  WHERE doctor_id = _doctor_id AND item_id = _item_id AND batch_number = _batch_number
  FOR UPDATE;

  IF v_batch_id IS NULL THEN
    INSERT INTO public.pharmacy_batches (
      doctor_id, item_id, batch_number, expiry_date, manufacturing_date,
      mrp, cost_price, stock_qty, grn_line_id, shelf_location
    ) VALUES (
      _doctor_id, _item_id, _batch_number, _expiry_date, _manufacturing_date,
      _mrp, _cost_price, _qty, _grn_line_id, _shelf_location
    ) RETURNING id INTO v_batch_id;
  ELSE
    UPDATE public.pharmacy_batches
    SET stock_qty = stock_qty + _qty
    WHERE id = v_batch_id;
  END IF;

  INSERT INTO public.pharmacy_stock_movements (
    doctor_id, batch_id, item_id, movement_type, qty_delta, reference_table, reference_id, created_by
  ) VALUES (
    _doctor_id, v_batch_id, _item_id, 'grn_receipt', _qty, 'pharmacy_grn_lines', _grn_line_id, (SELECT auth.uid())
  );

  RETURN v_batch_id;
END;
$$;

-- Manual correction; reason is mandatory (audit trail).
CREATE OR REPLACE FUNCTION public.adjust_stock(
  _batch_id uuid,
  _qty_delta numeric,
  _reason text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_doctor_id uuid;
  v_item_id uuid;
  v_stock numeric;
BEGIN
  IF _qty_delta = 0 THEN
    RAISE EXCEPTION 'INVALID_QTY' USING ERRCODE = 'check_violation';
  END IF;
  IF _reason IS NULL OR length(trim(_reason)) = 0 THEN
    RAISE EXCEPTION 'REASON_REQUIRED' USING ERRCODE = 'check_violation';
  END IF;

  SELECT doctor_id, item_id, stock_qty INTO v_doctor_id, v_item_id, v_stock
  FROM public.pharmacy_batches
  WHERE id = _batch_id
  FOR UPDATE;

  IF v_doctor_id IS NULL THEN
    RAISE EXCEPTION 'BATCH_NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;
  IF NOT COALESCE(
    (SELECT auth.uid()) = v_doctor_id
    OR (public.staff_doctor_id((SELECT auth.uid())) = v_doctor_id
        AND public.staff_has_permission((SELECT auth.uid()), 'pharmacy.manage')),
    false
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF v_stock + _qty_delta < 0 THEN
    RAISE EXCEPTION 'INSUFFICIENT_STOCK' USING ERRCODE = 'check_violation';
  END IF;

  PERFORM set_config('app.pharmacy_rpc', '1', true);
  UPDATE public.pharmacy_batches SET stock_qty = stock_qty + _qty_delta WHERE id = _batch_id;

  INSERT INTO public.pharmacy_stock_movements (
    doctor_id, batch_id, item_id, movement_type, qty_delta, reason, created_by
  ) VALUES (
    v_doctor_id, _batch_id, v_item_id, 'adjustment', _qty_delta, _reason, (SELECT auth.uid())
  );
  PERFORM set_config('app.pharmacy_rpc', '0', true);
END;
$$;

-- Sale / return consumption helper (Module 5 calls it once per batch). Row-locked so two
-- concurrent sales of the last units serialize and the loser gets a clean INSUFFICIENT_STOCK.
CREATE OR REPLACE FUNCTION public.consume_stock(
  _batch_id uuid,
  _qty numeric,
  _movement_type text,
  _reference_table text,
  _reference_id uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_doctor_id uuid;
  v_item_id uuid;
  v_stock numeric;
  v_signed_qty numeric;
BEGIN
  IF _movement_type NOT IN ('sale', 'return_in') THEN
    RAISE EXCEPTION 'INVALID_MOVEMENT_TYPE' USING ERRCODE = 'check_violation';
  END IF;
  IF _qty <= 0 THEN
    RAISE EXCEPTION 'INVALID_QTY' USING ERRCODE = 'check_violation';
  END IF;

  -- Row-locked read: the second of two concurrent calls on the same batch blocks here
  -- until the first transaction commits or rolls back, then sees the true current stock.
  SELECT doctor_id, item_id, stock_qty INTO v_doctor_id, v_item_id, v_stock
  FROM public.pharmacy_batches
  WHERE id = _batch_id
  FOR UPDATE;

  IF v_doctor_id IS NULL THEN
    RAISE EXCEPTION 'BATCH_NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;

  -- Not in the plan: this is SECURITY DEFINER and granted to clients by default, so without a
  -- check any signed-in user could move another clinic's stock. Callers with no JWT (service
  -- role, cron, migrations) are trusted, as elsewhere in this repo.
  IF (SELECT auth.uid()) IS NOT NULL AND NOT COALESCE(
    (SELECT auth.uid()) = v_doctor_id
    OR (public.staff_doctor_id((SELECT auth.uid())) = v_doctor_id
        AND public.staff_has_permission((SELECT auth.uid()), 'pharmacy.dispense')),
    false
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_signed_qty := CASE WHEN _movement_type = 'sale' THEN -_qty ELSE _qty END;

  IF v_stock + v_signed_qty < 0 THEN
    RAISE EXCEPTION 'INSUFFICIENT_STOCK' USING ERRCODE = 'check_violation';
  END IF;

  PERFORM set_config('app.pharmacy_rpc', '1', true);
  UPDATE public.pharmacy_batches SET stock_qty = stock_qty + v_signed_qty WHERE id = _batch_id;

  INSERT INTO public.pharmacy_stock_movements (
    doctor_id, batch_id, item_id, movement_type, qty_delta, reference_table, reference_id, created_by
  ) VALUES (
    v_doctor_id, _batch_id, v_item_id, _movement_type, v_signed_qty, _reference_table, _reference_id, (SELECT auth.uid())
  );
  PERFORM set_config('app.pharmacy_rpc', '0', true);
END;
$$;

-- FEFO pick list: earliest expiry first, ties by created_at then id. Runs as the caller, so
-- RLS on the (security_invoker) view applies.
CREATE OR REPLACE FUNCTION public.get_fefo_batches(
  _item_id uuid,
  _qty_needed numeric
) RETURNS TABLE(batch_id uuid, batch_number text, expiry_date date, available_qty numeric, mrp numeric)
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_remaining numeric := _qty_needed;
  v_total_available numeric;
  rec record;
BEGIN
  IF _qty_needed <= 0 THEN
    RAISE EXCEPTION 'INVALID_QTY' USING ERRCODE = 'check_violation';
  END IF;

  SELECT COALESCE(sum(stock_qty), 0) INTO v_total_available
  FROM public.pharmacy_sellable_batches
  WHERE item_id = _item_id;

  IF v_total_available < _qty_needed THEN
    RAISE EXCEPTION 'INSUFFICIENT_STOCK' USING ERRCODE = 'check_violation';
  END IF;

  FOR rec IN
    SELECT id, batch_number AS bn, expiry_date AS ed, stock_qty AS sq, mrp AS mp
    FROM public.pharmacy_sellable_batches
    WHERE item_id = _item_id
    ORDER BY expiry_date ASC, created_at ASC, id ASC
  LOOP
    EXIT WHEN v_remaining <= 0;
    batch_id := rec.id;
    batch_number := rec.bn;
    expiry_date := rec.ed;
    mrp := rec.mp;
    available_qty := LEAST(rec.sq, v_remaining);
    v_remaining := v_remaining - available_qty;
    RETURN NEXT;
  END LOOP;
END;
$$;

-- A partial index cannot use current_date (not immutable), so only stock > 0 is indexed.
CREATE INDEX idx_pharmacy_batches_positive_stock_by_item
  ON public.pharmacy_batches (doctor_id, item_id)
  WHERE stock_qty > 0;

CREATE OR REPLACE FUNCTION public.get_reorder_alerts(_doctor_id uuid)
RETURNS TABLE(item_id uuid, item_name text, current_stock numeric, reorder_level numeric, reorder_qty numeric)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT
    i.id,
    i.name,
    COALESCE(b.stock_sum, 0) AS current_stock,
    i.reorder_level,
    i.reorder_qty
  FROM public.pharmacy_items i
  LEFT JOIN (
    SELECT sb.item_id, sum(sb.stock_qty) AS stock_sum
    FROM public.pharmacy_sellable_batches sb
    WHERE sb.doctor_id = _doctor_id
    GROUP BY sb.item_id
  ) b ON b.item_id = i.id
  WHERE i.doctor_id = _doctor_id
    AND i.is_active
    AND COALESCE(b.stock_sum, 0) < i.reorder_level;
$$;

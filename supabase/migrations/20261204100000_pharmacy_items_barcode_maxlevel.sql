-- Pharmacy items: product barcode + maximum stock level, barcode lookup RPC, suggested order qty.
--
-- Depends on public.pharmacy_today() (migration 20261204090000, the IST "today").
--
-- Barcodes are PRODUCT-level (EAN-13 / UPC / GTIN-14 printed on the pack), not batch-level.
-- Uniqueness is per clinic on the NORMALISED code: upper-cased with leading zeros stripped, so a
-- GTIN-14 '08901234567890' and the EAN-13 '8901234567890' are the same product. Two clinics may use
-- the same code.
--
-- upsert_pharmacy_item gains _barcode / _max_stock_level. UPDATE semantics for these two NEW params
-- (deliberately different from the older "replace everything" params, so an old-style call that
-- does not know about them can never silently wipe a stored barcode or maximum):
--   _barcode          NULL = keep the stored value; '' (blank) = clear it; otherwise set it.
--   _max_stock_level  NULL = keep the stored value; 0 = clear it ("no maximum"); > 0 = set it.
-- On INSERT, NULL / '' / 0 all mean "none".

BEGIN;

-- ---- columns + checks -------------------------------------------------------------------------
ALTER TABLE public.pharmacy_items
  ADD COLUMN IF NOT EXISTS barcode text,
  ADD COLUMN IF NOT EXISTS max_stock_level numeric;

ALTER TABLE public.pharmacy_items
  ADD CONSTRAINT pharmacy_items_barcode_format CHECK (
    barcode IS NULL OR (barcode = btrim(barcode) AND char_length(barcode) BETWEEN 4 AND 64 AND barcode ~ '^[A-Za-z0-9./-]+$')
  ),
  ADD CONSTRAINT pharmacy_items_max_stock_valid CHECK (
    max_stock_level IS NULL OR (max_stock_level >= 0 AND max_stock_level >= reorder_level)
  );

-- Normalised form used for uniqueness and lookup. Leading zeros stripped ('0000' -> '0').
CREATE OR REPLACE FUNCTION public.pharmacy_normalize_barcode(_code text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN _code IS NULL OR pg_catalog.btrim(_code) = '' THEN NULL
    ELSE COALESCE(NULLIF(pg_catalog.regexp_replace(pg_catalog.upper(pg_catalog.btrim(_code)), '^0+', ''), ''), '0')
  END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_pharmacy_items_doctor_barcode
  ON public.pharmacy_items (doctor_id, public.pharmacy_normalize_barcode(barcode))
  WHERE barcode IS NOT NULL;

-- ---- upsert_pharmacy_item (one signature only) -----------------------------------------------
DROP FUNCTION IF EXISTS public.upsert_pharmacy_item(
  uuid, text, text, text, text, text, text, text, text, text, numeric, numeric, numeric, text
);

CREATE OR REPLACE FUNCTION public.upsert_pharmacy_item(
  _id uuid,
  _name text,
  _generic_name text,
  _brand_name text,
  _strength text,
  _form text,
  _hsn_code text,
  _manufacturer text,
  _schedule_class text,
  _unit_of_measure text,
  _pack_size numeric,
  _reorder_level numeric,
  _reorder_qty numeric,
  _shelf_location text,
  _barcode text DEFAULT NULL,
  _max_stock_level numeric DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $$
DECLARE
  v_doctor_id uuid := COALESCE(public.staff_doctor_id((SELECT auth.uid())), (SELECT auth.uid()));
  v_id uuid;
  v_barcode text := btrim(_barcode);
  v_old_barcode text;
  v_old_max numeric;
  v_new_barcode text;
  v_new_max numeric;
  v_constraint text;
BEGIN
  IF v_doctor_id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = 'check_violation';
  END IF;
  IF btrim(COALESCE(_name, '')) = '' THEN
    RAISE EXCEPTION 'NAME_REQUIRED' USING ERRCODE = 'check_violation';
  END IF;
  IF _pack_size IS NULL OR _pack_size <= 0 THEN
    RAISE EXCEPTION 'PACK_SIZE_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  IF v_barcode IS NOT NULL AND v_barcode <> ''
     AND (char_length(v_barcode) NOT BETWEEN 4 AND 64 OR v_barcode !~ '^[A-Za-z0-9./-]+$') THEN
    RAISE EXCEPTION 'BARCODE_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  IF _max_stock_level IS NOT NULL AND _max_stock_level < 0 THEN
    RAISE EXCEPTION 'MAX_INVALID' USING ERRCODE = 'check_violation';
  END IF;

  -- Effective values after this call (see header for NULL / clear rules).
  IF _id IS NOT NULL THEN
    SELECT barcode, max_stock_level INTO v_old_barcode, v_old_max
      FROM public.pharmacy_items WHERE id = _id AND doctor_id = v_doctor_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ITEM_NOT_FOUND' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  v_new_barcode := CASE WHEN v_barcode IS NULL THEN v_old_barcode ELSE NULLIF(v_barcode, '') END;
  v_new_max := CASE WHEN _max_stock_level IS NULL THEN v_old_max ELSE NULLIF(_max_stock_level, 0) END;
  IF v_new_max IS NOT NULL AND v_new_max < COALESCE(_reorder_level, 0) THEN
    RAISE EXCEPTION 'MAX_BELOW_REORDER' USING ERRCODE = 'check_violation';
  END IF;

  BEGIN
    IF _id IS NULL THEN
      INSERT INTO public.pharmacy_items (
        doctor_id, name, generic_name, brand_name, strength, form, hsn_code,
        manufacturer, schedule_class, unit_of_measure, pack_size, reorder_level,
        reorder_qty, shelf_location, barcode, max_stock_level
      ) VALUES (
        v_doctor_id, btrim(_name), _generic_name, _brand_name, _strength, _form, _hsn_code,
        _manufacturer, COALESCE(_schedule_class, 'none'), COALESCE(_unit_of_measure, 'unit'),
        _pack_size, COALESCE(_reorder_level, 0), COALESCE(_reorder_qty, 0), _shelf_location,
        v_new_barcode, v_new_max
      )
      RETURNING id INTO v_id;
    ELSE
      UPDATE public.pharmacy_items SET
        name = btrim(_name), generic_name = _generic_name, brand_name = _brand_name,
        strength = _strength, form = _form, hsn_code = _hsn_code, manufacturer = _manufacturer,
        schedule_class = COALESCE(_schedule_class, 'none'),
        unit_of_measure = COALESCE(_unit_of_measure, 'unit'), pack_size = _pack_size,
        reorder_level = COALESCE(_reorder_level, 0), reorder_qty = COALESCE(_reorder_qty, 0),
        shelf_location = _shelf_location,
        barcode = v_new_barcode, max_stock_level = v_new_max
      WHERE id = _id AND doctor_id = v_doctor_id
      RETURNING id INTO v_id;

      IF v_id IS NULL THEN
        RAISE EXCEPTION 'ITEM_NOT_FOUND' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'uq_pharmacy_items_doctor_barcode' THEN
      RAISE EXCEPTION 'BARCODE_IN_USE' USING ERRCODE = 'check_violation';
    END IF;
    RAISE EXCEPTION 'DUPLICATE_ITEM' USING ERRCODE = 'check_violation';
  END;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_pharmacy_item(
  uuid, text, text, text, text, text, text, text, text, text, numeric, numeric, numeric, text, text, numeric
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_pharmacy_item(
  uuid, text, text, text, text, text, text, text, text, text, numeric, numeric, numeric, text, text, numeric
) TO authenticated;

-- ---- barcode lookup ---------------------------------------------------------------------------
-- SECURITY INVOKER: the caller's RLS decides what is visible (own clinic; staff need pharmacy.view),
-- so a stranger or another clinic's code simply returns no rows.
-- Accepts a plain EAN/UPC/GTIN or a GS1 element string / DataMatrix text containing AI (01)
-- (human-readable '(01)<14 digits>...' or raw '01<14 digits>...' of 16+ digits, FNC1 = chr(29)
-- tolerated). Only the GTIN is used; batch (10) / expiry (17) are parsed by the client.
CREATE OR REPLACE FUNCTION public.lookup_pharmacy_item_by_barcode(_doctor_id uuid, _code text)
RETURNS TABLE(
  item_id uuid, name text, strength text, form text, pack_size numeric,
  is_active boolean, sellable_qty numeric, nearest_expiry date, mrp numeric
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_raw text := btrim(regexp_replace(COALESCE(_code, ''), '[\x00-\x1f\x7f]', '', 'g'));
  v_gtin text;
  v_norm_raw text;
  v_norm_gtin text;
  v_today date := public.pharmacy_today();
BEGIN
  IF _doctor_id IS NULL OR v_raw = '' OR char_length(v_raw) > 200 THEN
    RETURN;
  END IF;

  IF v_raw ~ '\(01\)[0-9]{14}' THEN
    v_gtin := substring(v_raw from '\(01\)([0-9]{14})');
  ELSIF v_raw ~ '^01[0-9]{14}' AND char_length(v_raw) > 16 THEN
    v_gtin := substring(v_raw from '^01([0-9]{14})');
  END IF;

  v_norm_raw := public.pharmacy_normalize_barcode(v_raw);
  v_norm_gtin := public.pharmacy_normalize_barcode(v_gtin);

  RETURN QUERY
  SELECT i.id, i.name, i.strength, i.form, i.pack_size, i.is_active,
         COALESCE(s.qty, 0), s.nearest, f.mrp
    FROM public.pharmacy_items i
    LEFT JOIN LATERAL (
      SELECT sum(b.stock_qty) AS qty, min(b.expiry_date) AS nearest
        FROM public.pharmacy_batches b
       WHERE b.item_id = i.id AND b.stock_qty > 0 AND b.expiry_date >= v_today
    ) s ON true
    LEFT JOIN LATERAL (
      SELECT b.mrp
        FROM public.pharmacy_batches b
       WHERE b.item_id = i.id AND b.stock_qty > 0 AND b.expiry_date >= v_today
       ORDER BY b.expiry_date ASC, b.created_at ASC, b.id ASC
       LIMIT 1
    ) f ON true
   WHERE i.doctor_id = _doctor_id
     AND i.barcode IS NOT NULL
     AND public.pharmacy_normalize_barcode(i.barcode) = ANY (ARRAY_REMOVE(ARRAY[v_norm_gtin, v_norm_raw], NULL))
   ORDER BY (public.pharmacy_normalize_barcode(i.barcode) IS NOT DISTINCT FROM v_norm_gtin) DESC
   LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.lookup_pharmacy_item_by_barcode(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lookup_pharmacy_item_by_barcode(uuid, text) TO authenticated;

-- ---- views: new columns appended at the END ---------------------------------------------------
CREATE OR REPLACE VIEW public.pharmacy_catalog_v
WITH (security_invoker = true) AS
SELECT
  i.id, i.doctor_id, i.name, i.generic_name, i.brand_name, i.strength, i.form, i.hsn_code,
  i.manufacturer, i.schedule_class, i.unit_of_measure, i.pack_size, i.reorder_level, i.reorder_qty,
  i.shelf_location, i.is_active, i.created_at, i.updated_at,
  g.rate_percent   AS gst_rate,
  g.effective_from AS gst_effective_from,
  COALESCE(s.qty, 0) AS stock_qty,
  (i.reorder_level > 0 AND COALESCE(s.qty, 0) < i.reorder_level) AS is_low_stock,
  i.barcode,
  i.max_stock_level
FROM public.pharmacy_items i
LEFT JOIN LATERAL (
  SELECT r.rate_percent, r.effective_from
    FROM public.pharmacy_gst_rates r
   WHERE r.item_id = i.id
     AND r.effective_from <= public.pharmacy_today()
     AND public.pharmacy_today() <= COALESCE(r.effective_to, 'infinity'::date)
   ORDER BY r.effective_from DESC
   LIMIT 1
) g ON true
LEFT JOIN LATERAL (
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
  (i.is_active AND s.sellable_qty = 0 AND (s.has_batches OR i.reorder_level > 0)) AS is_out_of_stock,
  i.max_stock_level,
  i.barcode,
  CASE
    WHEN NOT (i.is_active AND i.reorder_level > 0 AND s.sellable_qty < i.reorder_level) THEN 0::numeric
    WHEN i.max_stock_level IS NOT NULL THEN greatest(i.max_stock_level - s.sellable_qty, 0)
    WHEN i.reorder_qty > 0 THEN i.reorder_qty
    ELSE greatest(1, i.reorder_level - s.sellable_qty)
  END AS suggested_order_qty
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
WHERE i.is_active OR s.sellable_qty > 0 OR s.expired_qty > 0;

COMMIT;

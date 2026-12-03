-- Pharmacy Module 7a: per-row validator for import_pharmacy_catalog. Returns a reject code, or
-- NULL for a good row (mirrors patient_import_row_error). Limits match pharmacy_items CHECKs.
CREATE OR REPLACE FUNCTION public.pharmacy_import_row_error(_r jsonb)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  nm text; frm text; sc text; ps text; batch text; exp text; mrp text; qty text; cost text; k text;
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF jsonb_typeof(_r) IS DISTINCT FROM 'object' THEN RETURN 'ROW_INVALID'; END IF;

  IF jsonb_typeof(_r->'name') IS DISTINCT FROM 'string' THEN RETURN 'NAME'; END IF;
  nm := btrim(_r->>'name');
  IF length(nm) < 2 OR length(nm) > 120 THEN RETURN 'NAME'; END IF;

  -- Optional free-text fields: absent / null, or a string of at most 200 characters.
  FOREACH k IN ARRAY ARRAY['generic_name','brand_name','strength','manufacturer','hsn_code'] LOOP
    IF _r ? k AND jsonb_typeof(_r->k) <> 'null' THEN
      IF jsonb_typeof(_r->k) <> 'string' OR length(_r->>k) > 200 THEN RETURN 'FIELD_LENGTH'; END IF;
    END IF;
  END LOOP;

  IF jsonb_typeof(_r->'form') IS DISTINCT FROM 'string' THEN RETURN 'FORM'; END IF;
  frm := _r->>'form';
  IF frm NOT IN ('tablet','capsule','syrup','injection','ointment','drops','other') THEN RETURN 'FORM'; END IF;

  IF _r ? 'schedule_class' AND jsonb_typeof(_r->'schedule_class') <> 'null' THEN
    IF jsonb_typeof(_r->'schedule_class') <> 'string' THEN RETURN 'SCHEDULE_CLASS'; END IF;
    sc := _r->>'schedule_class';
    IF sc NOT IN ('none','h','h1','x','ndps') THEN RETURN 'SCHEDULE_CLASS'; END IF;
  END IF;

  IF jsonb_typeof(_r->'unit_of_measure') IS DISTINCT FROM 'string'
     OR (_r->>'unit_of_measure') NOT IN ('tablet','ml','strip','unit') THEN
    RETURN 'UNIT_OF_MEASURE';
  END IF;

  IF COALESCE(jsonb_typeof(_r->'pack_size'), '') NOT IN ('string','number') THEN RETURN 'PACK_SIZE'; END IF;
  ps := _r->>'pack_size';
  IF ps !~ '^[0-9]+(\.[0-9]+)?$' OR ps::numeric <= 0 THEN RETURN 'PACK_SIZE'; END IF;

  -- Opening stock is optional: a catalog-only row has opening_stock_qty = 0 and no batch fields.
  -- A row with stock > 0 must carry a full batch.
  IF COALESCE(jsonb_typeof(_r->'opening_stock_qty'), '') NOT IN ('string','number') THEN RETURN 'OPENING_STOCK_QTY'; END IF;
  qty := _r->>'opening_stock_qty';
  IF qty !~ '^[0-9]+(\.[0-9]+)?$' THEN RETURN 'OPENING_STOCK_QTY'; END IF;

  IF qty::numeric > 0 THEN
    IF jsonb_typeof(_r->'batch_number') IS DISTINCT FROM 'string' THEN RETURN 'BATCH_NUMBER'; END IF;
    batch := btrim(_r->>'batch_number');
    IF length(batch) < 1 OR length(batch) > 50 THEN RETURN 'BATCH_NUMBER'; END IF;

    IF jsonb_typeof(_r->'expiry_date') IS DISTINCT FROM 'string' THEN RETURN 'EXPIRY_DATE'; END IF;
    exp := _r->>'expiry_date';
    IF exp !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN 'EXPIRY_DATE'; END IF;
    BEGIN
      PERFORM exp::date;
    EXCEPTION WHEN OTHERS THEN
      RETURN 'EXPIRY_DATE';
    END;
    -- A past expiry is allowed (kept for compliance/recall history), but not absurdly old or far off.
    IF exp::date < DATE '2000-01-01' OR exp::date > today + INTERVAL '20 years' THEN RETURN 'EXPIRY_DATE'; END IF;

    IF COALESCE(jsonb_typeof(_r->'mrp'), '') NOT IN ('string','number') THEN RETURN 'MRP'; END IF;
    mrp := _r->>'mrp';
    IF mrp !~ '^[0-9]+(\.[0-9]+)?$' OR mrp::numeric <= 0 THEN RETURN 'MRP'; END IF;

    IF _r ? 'cost_price' AND jsonb_typeof(_r->'cost_price') <> 'null' THEN
      IF jsonb_typeof(_r->'cost_price') NOT IN ('string','number') THEN RETURN 'COST_PRICE'; END IF;
      cost := _r->>'cost_price';
      IF cost !~ '^[0-9]+(\.[0-9]+)?$' THEN RETURN 'COST_PRICE'; END IF;
    END IF;
  END IF;

  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.pharmacy_import_row_error(jsonb) FROM PUBLIC, anon, authenticated;

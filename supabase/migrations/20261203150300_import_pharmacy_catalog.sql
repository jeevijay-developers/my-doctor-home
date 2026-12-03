-- Pharmacy Module 7a: import_pharmacy_catalog + set_pharmacy_migration_mode.
-- Mirrors import_patients (20261123110000 / 20261123130000): the clinic comes from auth.uid(),
-- never the payload; good rows import, bad rows are reported, items that already exist are
-- skipped and never overwritten.
CREATE OR REPLACE FUNCTION public.import_pharmacy_catalog(_rows jsonb, _file_name text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic uuid;
  v_max_rows integer := public.platform_int_setting('pharmacy_import_max_rows', 1000);
  v_max_per_day integer := public.platform_int_setting('pharmacy_import_max_per_day', 5);
  v_max_rows_day integer := public.platform_int_setting('pharmacy_import_max_rows_per_day', 2000);
  v_imports integer;
  v_rows_today integer;
  v_received integer;
  v_rejected_n integer;
  v_rejected jsonb;
  v_dupes integer;
  v_good integer;
  v_new jsonb;
  v_incoming integer;
  v_inserted integer := 0;
  v_past_expiry integer := 0;
  v_cost_assumed integer := 0;
  v_ext text;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  rec record;
  v_item_id uuid;
  v_batch_id uuid;
  v_good_rows integer;
  v_extra integer := 0;
  eb record;
BEGIN
  v_clinic := public.pharmacy_import_clinic();
  IF v_clinic IS NULL THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NOT public.pharmacy_import_eligible(v_clinic) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_ELIGIBLE');
  END IF;

  IF _rows IS NULL OR jsonb_typeof(_rows) IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PAYLOAD_INVALID', 'max_rows', v_max_rows);
  END IF;
  v_received := jsonb_array_length(_rows);
  IF v_received = 0 OR v_received > v_max_rows THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PAYLOAD_INVALID', 'max_rows', v_max_rows);
  END IF;
  IF octet_length(_rows::text) > 2097152 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PAYLOAD_INVALID', 'max_rows', v_max_rows);
  END IF;

  -- One import per clinic at a time.
  PERFORM pg_advisory_xact_lock(hashtext('pharmacy_import:' || v_clinic::text));

  -- Cheap daily-limit pre-check (committed counts only) before the heavy validation CTE.
  SELECT count(*), COALESCE(sum(i.rows_inserted), 0) INTO v_imports, v_rows_today
    FROM public.pharmacy_catalog_imports i
   WHERE i.doctor_id = v_clinic AND i.created_at > now() - interval '24 hours';
  IF v_imports >= v_max_per_day OR v_rows_today >= v_max_rows_day THEN
    RETURN jsonb_build_object('ok', false, 'error', 'DAILY_LIMIT', 'imports_today', v_imports,
      'rows_today', v_rows_today, 'max_per_day', v_max_per_day, 'max_rows_per_day', v_max_rows_day);
  END IF;

  -- Validate every row, drop in-file repeats (first occurrence wins) and keep only rows that do
  -- not already match an existing item by Module 1's unique key (uq_pharmacy_items_doctor_name).
  -- The key is built from the trimmed values that are actually stored.
  WITH src AS MATERIALIZED (
    SELECT t.idx, t.row_json, public.pharmacy_import_row_error(t.row_json) AS row_err
      FROM jsonb_array_elements(_rows) WITH ORDINALITY AS t(row_json, idx)
  ), bad AS (
    SELECT idx, row_err FROM src WHERE row_err IS NOT NULL
  ), good AS (
    SELECT idx, row_json,
           lower(btrim(row_json->>'name')) || '|' || btrim(COALESCE(row_json->>'strength', '')) || '|'
             || (row_json->>'form') || '|' || btrim(COALESCE(row_json->>'manufacturer', '')) AS row_key
      FROM src WHERE row_err IS NULL
  ), first_of AS (
    SELECT DISTINCT ON (row_key) idx, row_json, row_key FROM good ORDER BY row_key, idx
  )
  SELECT (SELECT count(*) FROM bad),
         (SELECT COALESCE(jsonb_agg(jsonb_build_object('index', x.idx, 'error', x.row_err) ORDER BY x.idx), '[]'::jsonb)
            FROM (SELECT idx, row_err FROM bad ORDER BY idx LIMIT 100) x),
         (SELECT count(*) FROM good) - (SELECT count(*) FROM first_of),
         (SELECT count(*) FROM first_of),
         (SELECT COALESCE(jsonb_agg(f.row_json || jsonb_build_object('extra_batches', COALESCE((
              -- Marg/Busy exports list one row per BATCH: later rows of the same item with a different
              -- batch number become extra batches of the item created from the first row.
              SELECT jsonb_agg(x.row_json ORDER BY x.idx) FROM (
                SELECT DISTINCT ON (btrim(g.row_json->>'batch_number')) g.idx, g.row_json
                  FROM good g
                 WHERE g.row_key = f.row_key AND g.idx <> f.idx
                   AND COALESCE(NULLIF(g.row_json->>'opening_stock_qty', '')::numeric, 0) > 0
                   AND btrim(COALESCE(g.row_json->>'batch_number', '')) <> ''
                   AND btrim(g.row_json->>'batch_number') IS DISTINCT FROM btrim(COALESCE(f.row_json->>'batch_number', ''))
                 ORDER BY btrim(g.row_json->>'batch_number'), g.idx) x), '[]'::jsonb)) ORDER BY f.idx), '[]'::jsonb)
            FROM first_of f
           WHERE NOT EXISTS (
             SELECT 1 FROM public.pharmacy_items pi
              WHERE pi.doctor_id = v_clinic
                AND lower(pi.name) = lower(btrim(f.row_json->>'name'))
                AND COALESCE(pi.strength, '') = btrim(COALESCE(f.row_json->>'strength', ''))
                AND pi.form = f.row_json->>'form'
                AND COALESCE(pi.manufacturer, '') = btrim(COALESCE(f.row_json->>'manufacturer', ''))))
    INTO v_rejected_n, v_rejected, v_dupes, v_good, v_new;
  v_good_rows := v_dupes + v_good;
  v_incoming := jsonb_array_length(v_new);
  v_dupes := v_dupes + (v_good - v_incoming);

  -- Precise check with the real incoming count, before anything is written.
  IF v_rows_today + v_incoming > v_max_rows_day THEN
    RETURN jsonb_build_object('ok', false, 'error', 'DAILY_LIMIT', 'imports_today', v_imports,
      'rows_today', v_rows_today, 'max_per_day', v_max_per_day, 'max_rows_per_day', v_max_rows_day);
  END IF;

  -- Module 3's guard (pharmacy_stock_guard) looks for the literal '1' in app.pharmacy_rpc.
  -- This import writes batches + movements directly (there is no GRN behind an opening balance),
  -- so it raises the same transaction-local flag every other stock-writing RPC raises.
  PERFORM set_config('app.pharmacy_rpc', '1', true);
  FOR rec IN SELECT value AS j FROM jsonb_array_elements(v_new) AS t(value) LOOP
    v_item_id := NULL;
    INSERT INTO public.pharmacy_items (
      doctor_id, name, generic_name, brand_name, strength, form, hsn_code, manufacturer,
      schedule_class, unit_of_measure, pack_size
    ) VALUES (
      v_clinic,
      btrim(rec.j->>'name'),
      NULLIF(btrim(COALESCE(rec.j->>'generic_name', '')), ''),
      NULLIF(btrim(COALESCE(rec.j->>'brand_name', '')), ''),
      NULLIF(btrim(COALESCE(rec.j->>'strength', '')), ''),
      rec.j->>'form',
      NULLIF(btrim(COALESCE(rec.j->>'hsn_code', '')), ''),
      NULLIF(btrim(COALESCE(rec.j->>'manufacturer', '')), ''),
      COALESCE(NULLIF(rec.j->>'schedule_class', ''), 'none'),
      rec.j->>'unit_of_measure',
      (rec.j->>'pack_size')::numeric
    )
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_item_id;

    IF v_item_id IS NULL THEN
      -- Lost a race with a concurrent insert of the same item key: a duplicate, not an error.
      v_dupes := v_dupes + 1;
      CONTINUE;
    END IF;
    v_inserted := v_inserted + 1;

    IF (rec.j->>'opening_stock_qty')::numeric > 0 THEN
      INSERT INTO public.pharmacy_batches (
        doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty
      ) VALUES (
        v_clinic, v_item_id, btrim(rec.j->>'batch_number'), (rec.j->>'expiry_date')::date,
        (rec.j->>'mrp')::numeric,
        COALESCE(NULLIF(rec.j->>'cost_price', '')::numeric, (rec.j->>'mrp')::numeric),
        (rec.j->>'opening_stock_qty')::numeric
      )
      RETURNING id INTO v_batch_id;

      INSERT INTO public.pharmacy_stock_movements (
        doctor_id, batch_id, item_id, movement_type, qty_delta, reason, created_by
      ) VALUES (
        v_clinic, v_batch_id, v_item_id, 'adjustment', (rec.j->>'opening_stock_qty')::numeric,
        'opening_stock_import', auth.uid()
      );

      IF (rec.j->>'expiry_date')::date < v_today THEN
        v_past_expiry := v_past_expiry + 1;
      END IF;
      IF NULLIF(rec.j->>'cost_price', '') IS NULL THEN
        v_cost_assumed := v_cost_assumed + 1;
      END IF;
    END IF;

    FOR eb IN SELECT value AS j FROM jsonb_array_elements(COALESCE(rec.j->'extra_batches', '[]'::jsonb)) AS t(value) LOOP
      INSERT INTO public.pharmacy_batches (
        doctor_id, item_id, batch_number, expiry_date, mrp, cost_price, stock_qty
      ) VALUES (
        v_clinic, v_item_id, btrim(eb.j->>'batch_number'), (eb.j->>'expiry_date')::date,
        (eb.j->>'mrp')::numeric,
        COALESCE(NULLIF(eb.j->>'cost_price', '')::numeric, (eb.j->>'mrp')::numeric),
        (eb.j->>'opening_stock_qty')::numeric
      )
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_batch_id;
      IF v_batch_id IS NULL THEN CONTINUE; END IF;
      INSERT INTO public.pharmacy_stock_movements (
        doctor_id, batch_id, item_id, movement_type, qty_delta, reason, created_by
      ) VALUES (
        v_clinic, v_batch_id, v_item_id, 'adjustment', (eb.j->>'opening_stock_qty')::numeric,
        'opening_stock_import', auth.uid()
      );
      v_extra := v_extra + 1;
      IF (eb.j->>'expiry_date')::date < v_today THEN v_past_expiry := v_past_expiry + 1; END IF;
      IF NULLIF(eb.j->>'cost_price', '') IS NULL THEN v_cost_assumed := v_cost_assumed + 1; END IF;
    END LOOP;
  END LOOP;
  PERFORM set_config('app.pharmacy_rpc', '0', true);
  -- Rows that did not become an item or an extra batch are duplicates.
  v_dupes := v_good_rows - v_inserted - v_extra;

  -- Only the file extension is kept: file names can contain people's names.
  v_ext := lower(substring(btrim(COALESCE(_file_name, '')) from '\.([A-Za-z0-9]{1,10})$'));
  INSERT INTO public.pharmacy_catalog_imports (
    doctor_id, user_id, file_name, rows_received, rows_inserted, rows_duplicate, rows_rejected,
    batches_past_expiry, cost_price_assumed
  ) VALUES (
    v_clinic, auth.uid(), CASE WHEN v_ext IS NULL OR v_ext = '' THEN NULL ELSE '.' || v_ext END,
    v_received, v_inserted, v_dupes, v_rejected_n, v_past_expiry, v_cost_assumed
  );

  RETURN jsonb_build_object('ok', true, 'inserted', v_inserted, 'duplicates', v_dupes,
    'rejected', v_rejected, 'rejected_count', v_rejected_n,
    'batches_past_expiry', v_past_expiry, 'cost_price_assumed', v_cost_assumed);
END;
$$;
REVOKE ALL ON FUNCTION public.import_pharmacy_catalog(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_pharmacy_catalog(jsonb, text) TO authenticated;

-- Parallel-run banner flag. Cosmetic only (never read by any RPC), so a stale value in another
-- tab is harmless. Upserts because a clinic may have no pharmacy_settings row yet.
CREATE OR REPLACE FUNCTION public.set_pharmacy_migration_mode(_on boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic uuid := public.pharmacy_import_clinic();
BEGIN
  IF v_clinic IS NULL THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.pharmacy_settings (doctor_id, migration_mode)
  VALUES (v_clinic, COALESCE(_on, false))
  ON CONFLICT (doctor_id) DO UPDATE SET migration_mode = EXCLUDED.migration_mode;
END;
$$;
REVOKE ALL ON FUNCTION public.set_pharmacy_migration_mode(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_pharmacy_migration_mode(boolean) TO authenticated;

-- Prescribing-time pharmacy lookups: live stock for a medicine while the doctor writes a
-- prescription, stock chips for names already typed, and IN-STOCK substitute suggestions.
--
-- Prescriptions hold FREE-TEXT medicine names, so everything here matches by name against the
-- clinic's pharmacy_items. Stock is clinic-level (all doctors of a clinic share it).
--
-- Access: prescribers usually lack pharmacy.view (so RLS on pharmacy_items hides the catalog from
-- them). These are SECURITY DEFINER with an explicit check: the clinic owner, or ACTIVE staff of
-- that clinic holding pharmacy.view OR prescriptions.view OR prescriptions.create (doctor logins
-- are staff_members rows). Anyone else, and any clinic without the 'pharmacy' feature, gets an
-- EMPTY set (never an error), so the prescription form simply shows no stock. Only the listed
-- columns leave the database: no cost price, no batch numbers, no supplier.
-- "Today" comes from pharmacy_stock_v / pharmacy_batches_v; no date logic is repeated here.
-- Substitution is only ever a SUGGESTION: the UI must ask the doctor to confirm.
BEGIN;

-- ---- text helpers (immutable so the search index can use them) -----------------------------
-- Lower-case, accents folded (unaccent is not installed), every run of non-alphanumerics removed.
CREATE OR REPLACE FUNCTION public.pharmacy_text_key(_t text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public, pg_catalog
AS $$
  SELECT regexp_replace(
    translate(lower(COALESCE(_t, '')),
      'àáâãäåāçèéêëēìíîïīñòóôõöōùúûüūýÿ',
      'aaaaaaaceeeeeiiiiinooooouuuuuyy'),
    '[^a-z0-9]+', '', 'g')
$$;

-- Same folding, but words kept apart by single spaces (for token search). Name, generic, brand and
-- strength (spaces removed) are all searchable, so 'crocin 500' finds Crocin 500 mg.
CREATE OR REPLACE FUNCTION public.pharmacy_search_text(_name text, _generic text, _brand text, _strength text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public, pg_catalog
AS $$
  SELECT btrim(regexp_replace(
    translate(lower(COALESCE(_name, '') || ' ' || COALESCE(_generic, '') || ' ' || COALESCE(_brand, '') || ' '
          || regexp_replace(COALESCE(_strength, ''), '\s+', '', 'g')),
      'àáâãäåāçèéêëēìíîïīñòóôõöōùúûüūýÿ',
      'aaaaaaaceeeeeiiiiinooooouuuuuyy'),
    '[^a-z0-9]+', ' ', 'g'))
$$;

-- Strength compared with whitespace ignored only ('500 mg' = '500mg'); dots/slashes are kept so
-- '0.5 mg' never equals '05 mg' and '5mg/5ml' never equals '55ml'.
CREATE OR REPLACE FUNCTION public.pharmacy_strength_key(_t text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public, pg_catalog
AS $$
  SELECT regexp_replace(lower(COALESCE(_t, '')), '\s+', '', 'g')
$$;

REVOKE ALL ON FUNCTION public.pharmacy_text_key(text), public.pharmacy_search_text(text, text, text, text),
  public.pharmacy_strength_key(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pharmacy_text_key(text), public.pharmacy_search_text(text, text, text, text),
  public.pharmacy_strength_key(text) TO authenticated;

-- pg_trgm already lives in the extensions schema (doctor directory migration).
CREATE INDEX IF NOT EXISTS idx_pharmacy_items_rx_search_trgm
  ON public.pharmacy_items
  USING gin (public.pharmacy_search_text(name, generic_name, brand_name, strength) extensions.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_pharmacy_items_rx_name_key
  ON public.pharmacy_items (doctor_id, public.pharmacy_text_key(name)) WHERE is_active;

-- ---- access gate (internal) -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pharmacy_rx_can_read(_doctor_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL OR _doctor_id IS NULL THEN RETURN false; END IF;
  IF NOT COALESCE(
    v_uid = _doctor_id
    OR (
      public.staff_doctor_id(v_uid) = _doctor_id
      AND (
        COALESCE(public.staff_has_permission(v_uid, 'pharmacy.view'), false)
        OR COALESCE(public.staff_has_permission(v_uid, 'prescriptions.view'), false)
        OR COALESCE(public.staff_has_permission(v_uid, 'prescriptions.create'), false)
      )
    ),
    false
  ) THEN
    RETURN false;
  END IF;
  RETURN COALESCE(public.doctor_has_feature(_doctor_id, 'pharmacy'), false);
END;
$$;
REVOKE ALL ON FUNCTION public.pharmacy_rx_can_read(uuid) FROM PUBLIC, anon, authenticated;

-- ---- 1. search while typing -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.search_pharmacy_for_prescribing(
  _doctor_id uuid, _query text, _limit int DEFAULT 8
)
RETURNS TABLE(
  item_id uuid, name text, strength text, form text, generic_name text, schedule_class text,
  sellable_qty numeric, nearest_expiry date, expiring_90_qty numeric, mrp numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit int := LEAST(GREATEST(COALESCE(_limit, 8), 1), 20);
  v_q text;
  v_tokens text[];
  v_key text;
BEGIN
  IF NOT public.pharmacy_rx_can_read(_doctor_id) THEN RETURN; END IF;

  -- Sanitise: fold accents, keep only a-z0-9 words, cap length and token count.
  v_q := public.pharmacy_search_text(left(COALESCE(_query, ''), 100), '', '', '');
  v_key := public.pharmacy_text_key(left(COALESCE(_query, ''), 100));
  IF length(v_key) < 2 THEN RETURN; END IF;
  v_tokens := (string_to_array(v_q, ' '))[1:5];

  RETURN QUERY
  SELECT i.id, i.name, i.strength, i.form, i.generic_name, i.schedule_class,
         sv.sellable_qty, sv.nearest_expiry, sv.expiring_90_qty, mb.mrp
    FROM public.pharmacy_items i
    JOIN public.pharmacy_stock_v sv ON sv.item_id = i.id AND sv.doctor_id = _doctor_id
    LEFT JOIN LATERAL (
      SELECT b.mrp
        FROM public.pharmacy_batches_v b
       WHERE b.item_id = i.id AND b.doctor_id = _doctor_id
         AND b.stock_qty > 0 AND b.expiry_status <> 'expired'
       ORDER BY b.expiry_date, b.created_at
       LIMIT 1
    ) mb ON true
   WHERE i.doctor_id = _doctor_id
     AND i.is_active
     AND public.pharmacy_search_text(i.name, i.generic_name, i.brand_name, i.strength) LIKE '%' || v_tokens[1] || '%'
     AND NOT EXISTS (
       SELECT 1 FROM unnest(v_tokens) AS t
        WHERE t <> '' AND public.pharmacy_search_text(i.name, i.generic_name, i.brand_name, i.strength) NOT LIKE '%' || t || '%'
     )
   ORDER BY
     CASE WHEN public.pharmacy_text_key(i.name) = v_key THEN 0
          WHEN public.pharmacy_text_key(i.name) LIKE v_key || '%' THEN 1
          ELSE 2 END,
     (sv.sellable_qty > 0) DESC,
     i.name, i.strength NULLS FIRST, i.id
   LIMIT v_limit;
END;
$$;

-- ---- 2. substitutes -------------------------------------------------------------------------
-- Strictest rule only: same generic (case/space/punctuation-insensitive), same strength (whitespace
-- ignored) and same form, all present on the source, other item, active, in stock. Nothing looser.
CREATE OR REPLACE FUNCTION public.get_pharmacy_substitutes(
  _doctor_id uuid, _item_id uuid, _limit int DEFAULT 5
)
RETURNS TABLE(
  item_id uuid, name text, strength text, form text, generic_name text, schedule_class text,
  sellable_qty numeric, nearest_expiry date, expiring_90_qty numeric, mrp numeric, match_level text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit int := LEAST(GREATEST(COALESCE(_limit, 5), 1), 20);
  v_gen text;
  v_str text;
  v_form text;
BEGIN
  IF NOT public.pharmacy_rx_can_read(_doctor_id) OR _item_id IS NULL THEN RETURN; END IF;

  SELECT public.pharmacy_text_key(s.generic_name), public.pharmacy_strength_key(s.strength), s.form
    INTO v_gen, v_str, v_form
    FROM public.pharmacy_items s
   WHERE s.id = _item_id AND s.doctor_id = _doctor_id;
  IF NOT FOUND OR v_gen = '' OR v_str = '' THEN RETURN; END IF;

  RETURN QUERY
  SELECT i.id, i.name, i.strength, i.form, i.generic_name, i.schedule_class,
         sv.sellable_qty, sv.nearest_expiry, sv.expiring_90_qty, mb.mrp,
         'same_generic_strength_form'::text
    FROM public.pharmacy_items i
    JOIN public.pharmacy_stock_v sv ON sv.item_id = i.id AND sv.doctor_id = _doctor_id
    LEFT JOIN LATERAL (
      SELECT b.mrp
        FROM public.pharmacy_batches_v b
       WHERE b.item_id = i.id AND b.doctor_id = _doctor_id
         AND b.stock_qty > 0 AND b.expiry_status <> 'expired'
       ORDER BY b.expiry_date, b.created_at
       LIMIT 1
    ) mb ON true
   WHERE i.doctor_id = _doctor_id
     AND i.is_active
     AND i.id <> _item_id
     AND sv.sellable_qty > 0
     AND public.pharmacy_text_key(i.generic_name) = v_gen
     AND public.pharmacy_strength_key(i.strength) = v_str
     AND i.form = v_form
   ORDER BY sv.nearest_expiry NULLS LAST, sv.sellable_qty DESC, i.name, i.id
   LIMIT v_limit;
END;
$$;

-- ---- 3. stock chips for names already typed -------------------------------------------------
-- One row per distinct non-blank input name (trimmed). Match order: exact (name, or name+strength,
-- ignoring case/spaces/punctuation) -> unique prefix -> none. More than one candidate at the same
-- level is 'ambiguous' (no item returned; the UI should show no chip rather than guess).
CREATE OR REPLACE FUNCTION public.get_pharmacy_stock_for_names(
  _doctor_id uuid, _names text[]
)
RETURNS TABLE(input_name text, item_id uuid, name text, sellable_qty numeric, match_kind text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_names text[];
  n text;
  k text;
  v_ids uuid[];
  v_kind text;
BEGIN
  IF NOT public.pharmacy_rx_can_read(_doctor_id) THEN RETURN; END IF;

  v_names := ARRAY(
    SELECT DISTINCT btrim(left(x, 200)) FROM unnest(COALESCE(_names, ARRAY[]::text[])) AS x
     WHERE x IS NOT NULL AND btrim(x) <> ''
  );
  IF COALESCE(array_length(v_names, 1), 0) > 50 THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;

  FOREACH n IN ARRAY v_names LOOP
    k := public.pharmacy_text_key(n);
    v_ids := NULL;
    v_kind := 'none';
    IF length(k) >= 2 THEN
      SELECT array_agg(i.id) INTO v_ids
        FROM public.pharmacy_items i
       WHERE i.doctor_id = _doctor_id AND i.is_active
         AND (public.pharmacy_text_key(i.name) = k
              OR public.pharmacy_text_key(i.name || ' ' || COALESCE(i.strength, '')) = k);
      IF v_ids IS NOT NULL THEN
        v_kind := 'exact';
      ELSE
        SELECT array_agg(i.id) INTO v_ids
          FROM public.pharmacy_items i
         WHERE i.doctor_id = _doctor_id AND i.is_active
           AND public.pharmacy_text_key(i.name) LIKE k || '%';
        IF v_ids IS NOT NULL THEN v_kind := 'prefix'; END IF;
      END IF;
    END IF;

    IF v_ids IS NULL THEN
      input_name := n; item_id := NULL; name := NULL; sellable_qty := NULL; match_kind := 'none';
    ELSIF array_length(v_ids, 1) > 1 THEN
      input_name := n; item_id := NULL; name := NULL; sellable_qty := NULL; match_kind := 'ambiguous';
    ELSE
      input_name := n; match_kind := v_kind;
      SELECT i.id, i.name, COALESCE(sv.sellable_qty, 0)
        INTO item_id, name, sellable_qty
        FROM public.pharmacy_items i
        LEFT JOIN public.pharmacy_stock_v sv ON sv.item_id = i.id AND sv.doctor_id = _doctor_id
       WHERE i.id = v_ids[1];
    END IF;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.search_pharmacy_for_prescribing(uuid, text, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_pharmacy_substitutes(uuid, uuid, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_pharmacy_stock_for_names(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_pharmacy_for_prescribing(uuid, text, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_substitutes(uuid, uuid, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_stock_for_names(uuid, text[]) TO authenticated;

COMMIT;

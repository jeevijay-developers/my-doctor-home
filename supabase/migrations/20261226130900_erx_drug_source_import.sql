-- Loading an official drug list (source 'nrces', the NRCeS release) into drug_master in batches, plus a log of
-- releases. Additive: new columns, a widened source CHECK, a new table and new functions. Replaced with the same
-- signatures: the search_text trigger and search_drug_master (product names and combination totals become searchable),
-- import_drug_master (never takes over an official row) and check_prescription_safety (an official row's unknown
-- schedule is never read as 'none'). Test: supabase/tests/erx/22_drug_source_import.sql.
--
-- Rules:
--  * A source row is identified by its own code: (source, source_code). A batch writes only rows of its own source,
--    found by that key, and never a seed / import / clinic row.
--  * A new code whose drug identity (generic, brand, strength, form) already belongs to ANOTHER row is skipped
--    (IDENTITY_TAKEN) and that row stays as it is. One exception keeps a listed medicine from being lost: when the
--    holder is one of this source's own rows that the current release has not listed (renumbered, a dropped
--    duplicate, or retired earlier), that row takes the new code and is re-activated, keeping its id.
--  * An existing code whose identity changed only in formatting (spaces / case in the strength, punctuation in the
--    names) to a free identity is updated in place. Any other identity change (a different strength, form, generic or
--    brand) never rewrites the row, because stock links, prescriptions and allergies point at its id: the old row is
--    retired as it is and loses the code (never deleted), and the code goes to a new row, or to this source's own
--    unlisted / retired row that already holds the new identity (keeps its id, re-activated). Reported in
--    identity_changed. When the new identity is held by a row of another source or one this release already listed,
--    the code's row is kept as it is but still counts as listed (its source_release advances and it stays active),
--    reported as skipped IDENTITY_TAKEN. A row the batch rejects whose code exists also counts as listed. So finish
--    never retires a medicine the release lists.
--  * SCHEDULE IS UNKNOWN, NEVER 'none': the source has no schedule column and the national list contains H1 / X / NDPS
--    products. Every official row is stored with schedule_class 'none' AND schedule_known = false, a schedule stated in
--    the file is ignored, and nothing is inferred from other rows. check_prescription_safety treats such a drug like
--    an unlinked line for the drug list's schedule and lists those lines in schedule_unknown_lines. A reviewer who
--    sets the schedule sets schedule_known = true; a later release never changes either column of an existing row.
--  * finish_drug_source_release retires (is_active = false) the source's coded rows the release did not list. Nothing
--    is ever deleted: old prescriptions resolve their drugs by id.
--  * Callers: no JWT at all (CLI, cron, service role) or a platform admin / superadmin team member with flags.manage,
--    the same people who may run import_drug_master.
SET LOCAL lock_timeout = '5s';

-- ---- columns ----------------------------------------------------------------------------------
ALTER TABLE public.drug_master
  ADD COLUMN source_code text,
  ADD COLUMN source_release date,
  ADD COLUMN product_name text,
  ADD COLUMN is_jan_aushadhi boolean NOT NULL DEFAULT false,
  ADD COLUMN schedule_known boolean NOT NULL DEFAULT true;

ALTER TABLE public.drug_master
  ADD CONSTRAINT drug_master_source_code_len
    CHECK (source_code IS NULL OR char_length(btrim(source_code)) BETWEEN 1 AND 100),
  ADD CONSTRAINT drug_master_product_name_len
    CHECK (char_length(COALESCE(product_name, '')) <= 160);

-- Every value allowed before stays allowed; 'nrces' is added.
ALTER TABLE public.drug_master DROP CONSTRAINT drug_master_source_valid;
ALTER TABLE public.drug_master
  ADD CONSTRAINT drug_master_source_valid CHECK (source IN ('seed','import','clinic','nrces'));

CREATE UNIQUE INDEX uq_drug_master_source_code
  ON public.drug_master (source, source_code) WHERE source_code IS NOT NULL;
CREATE INDEX idx_drug_master_source_release
  ON public.drug_master (source, source_release) WHERE source_code IS NOT NULL;

COMMENT ON COLUMN public.drug_master.verified IS
  'For source ''nrces'' true means "taken from the official NRCeS release", NOT that a clinician reviewed the row '
  '(and nothing about its schedule: see schedule_known). For seed / import / clinic rows it means a platform reviewer '
  'checked the row.';
COMMENT ON COLUMN public.drug_master.schedule_known IS
  'false: nobody has recorded this drug''s schedule (every row of an official source starts so, because the source has '
  'no schedule). schedule_class is then not a statement and is ignored by the safety check. A reviewer who sets the '
  'schedule sets this to true.';
COMMENT ON COLUMN public.drug_master.source_code IS
  'The row''s own code in its official source (e.g. the NRCeS product code); unique per source.';
COMMENT ON COLUMN public.drug_master.source_release IS
  'Date of the last official release that listed this row.';
COMMENT ON COLUMN public.drug_master.product_name IS
  'Brand base name without strength or variant (e.g. "Augmentin" for "Augmentin DUO 625"); searchable.';

-- ---- release log ------------------------------------------------------------------------------
CREATE TABLE public.drug_master_releases (
  source text NOT NULL,
  release date NOT NULL,
  file_sha256 text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  inserted int NOT NULL DEFAULT 0,
  updated int NOT NULL DEFAULT 0,
  skipped int NOT NULL DEFAULT 0,
  rejected int NOT NULL DEFAULT 0,
  deactivated int NOT NULL DEFAULT 0,
  notes text,
  PRIMARY KEY (source, release),
  CONSTRAINT drug_master_releases_sha CHECK (file_sha256 IS NULL OR file_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT drug_master_releases_notes_len CHECK (char_length(COALESCE(notes, '')) <= 2000)
);
-- Written only by the functions below; read by the people who may import.
REVOKE ALL ON public.drug_master_releases FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.drug_master_releases TO authenticated;
ALTER TABLE public.drug_master_releases ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read drug master releases" ON public.drug_master_releases
  FOR SELECT TO authenticated
  USING (COALESCE((SELECT public.has_role((SELECT auth.uid()), 'admin')), false)
         OR COALESCE((SELECT public.sa_has_permission((SELECT auth.uid()), 'flags.manage')), false));

-- ---- search text --------------------------------------------------------------------------------
-- Sum of the mg strengths of a 2- or 3-part combination ('500 mg + 125 mg' -> '625mg'), else NULL. Only when every
-- part is a plain mg amount: mixed units or a per-volume strength give no total.
CREATE OR REPLACE FUNCTION public.drug_strength_mg_total(_strength text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'public', 'pg_catalog'
AS $$
DECLARE
  v_parts text[];
  v_part text;
  v_m text[];
  v_total numeric := 0;
BEGIN
  IF _strength IS NULL OR position('+' IN _strength) = 0 OR char_length(_strength) > 60 THEN RETURN NULL; END IF;
  v_parts := string_to_array(_strength, '+');
  IF cardinality(v_parts) NOT BETWEEN 2 AND 3 THEN RETURN NULL; END IF;
  FOREACH v_part IN ARRAY v_parts LOOP
    v_m := regexp_match(lower(v_part), '^\s*([0-9]{1,7}(\.[0-9]{1,4})?)\s*mg\s*$');
    IF v_m IS NULL THEN RETURN NULL; END IF;
    v_total := v_total + v_m[1]::numeric;
  END LOOP;
  RETURN trim_scale(v_total)::text || 'mg';
END;
$$;
REVOKE ALL ON FUNCTION public.drug_strength_mg_total(text) FROM PUBLIC, anon, authenticated;

-- search_text is unchanged for a row without product name or combination total; those are appended as extra words.
CREATE OR REPLACE FUNCTION public.drug_master_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  NEW.generic_name := btrim(NEW.generic_name);
  NEW.brand_name := NULLIF(btrim(NEW.brand_name), '');
  NEW.strength := NULLIF(btrim(NEW.strength), '');
  NEW.product_name := NULLIF(btrim(NEW.product_name), '');
  NEW.source_code := NULLIF(btrim(NEW.source_code), '');
  NEW.search_text := btrim(concat_ws(' ',
    public.pharmacy_search_text(NEW.generic_name, NEW.brand_name, NEW.composition, NEW.strength),
    NULLIF(public.pharmacy_search_text(NEW.product_name, '', '', ''), ''),
    NULLIF(public.pharmacy_search_text(public.drug_strength_mg_total(NEW.strength), '', '', ''), '')));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.drug_master_before_write() FROM PUBLIC, anon, authenticated;

-- Existing combinations get their total (the trigger recomputes search_text).
UPDATE public.drug_master SET strength = strength WHERE strength LIKE '%+%';

-- Ranking within a text match: generic-name prefix, then a brand whose product name starts with the query, then
-- verified, then the rest (rows without a product name keep their old order). Cap and permission check unchanged.
CREATE OR REPLACE FUNCTION public.search_drug_master(_doctor_id uuid, _query text, _limit int DEFAULT 10)
RETURNS TABLE(
  id uuid, generic_name text, brand_name text, composition text, strength text, form text,
  schedule_class text, verified boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_query text := left(COALESCE(_query, ''), 100);
  -- Both hold only a-z, 0-9 (and spaces), so they are safe inside LIKE patterns.
  v_key text := public.pharmacy_text_key(v_query);
  v_tokens text[] := string_to_array(public.pharmacy_search_text(v_query, '', '', ''), ' ');
  v_longest text;
BEGIN
  IF NOT public.erx_can_read_drugs(_doctor_id) OR length(v_key) < 2 THEN RETURN; END IF;
  -- The longest word is matched on its own so the trigram index can be used.
  SELECT t INTO v_longest FROM unnest(v_tokens) AS t ORDER BY length(t) DESC LIMIT 1;

  RETURN QUERY
  SELECT m.id, m.generic_name, m.brand_name, m.composition, m.strength, m.form, m.schedule_class, m.verified
    FROM public.drug_master m
   WHERE m.is_active
     AND m.search_text LIKE '%' || v_longest || '%'
     AND NOT EXISTS (SELECT 1 FROM unnest(v_tokens) AS t WHERE m.search_text NOT LIKE '%' || t || '%')
   ORDER BY
     (public.pharmacy_text_key(m.generic_name) LIKE v_key || '%') DESC,
     (m.brand_name IS NOT NULL AND m.product_name IS NOT NULL
      AND public.pharmacy_text_key(m.product_name) LIKE v_key || '%') DESC,
     m.verified DESC,
     m.generic_name, m.brand_name NULLS FIRST, m.strength NULLS FIRST, m.id
   LIMIT LEAST(GREATEST(COALESCE(_limit, 10), 1), 25);
END;
$$;

-- ---- who may import (internal) ----------------------------------------------------------------
-- No JWT at all (CLI, cron, migrations, service role) or a platform admin / flags.manage team member.
CREATE OR REPLACE FUNCTION public.drug_source_import_allowed()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(
    auth.role() IS NULL
    OR auth.role() = 'service_role'
    OR (auth.uid() IS NOT NULL
        AND (public.has_role(auth.uid(), 'admin') OR public.sa_has_permission(auth.uid(), 'flags.manage'))),
    false)
$$;
REVOKE ALL ON FUNCTION public.drug_source_import_allowed() FROM PUBLIC, anon, authenticated;

-- ---- row validator (internal) -----------------------------------------------------------------
-- The source-only keys first, then the same rules as import_drug_master. A schedule in the file is ignored (never
-- validated, never stored): the source does not record one.
CREATE OR REPLACE FUNCTION public.drug_source_row_error(_r jsonb)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $$
BEGIN
  IF jsonb_typeof(_r) IS DISTINCT FROM 'object' THEN RETURN 'ROW_INVALID'; END IF;
  IF jsonb_typeof(_r->'source_code') IS DISTINCT FROM 'string'
     OR char_length(btrim(_r->>'source_code')) NOT BETWEEN 1 AND 100 THEN
    RETURN 'SOURCE_CODE';
  END IF;
  IF COALESCE(jsonb_typeof(_r->'product_name'), 'null') <> 'null'
     AND (jsonb_typeof(_r->'product_name') <> 'string'
          OR char_length(btrim(regexp_replace(_r->>'product_name', '\s+', ' ', 'g'))) > 160) THEN
    RETURN 'PRODUCT_NAME';
  END IF;
  IF COALESCE(jsonb_typeof(_r->'is_jan_aushadhi'), 'null') NOT IN ('null', 'boolean') THEN RETURN 'IS_JAN_AUSHADHI'; END IF;
  RETURN public.drug_import_row_error(_r - 'schedule_class');
END;
$$;
REVOKE ALL ON FUNCTION public.drug_source_row_error(jsonb) FROM PUBLIC, anon, authenticated;

-- ---- batch import -----------------------------------------------------------------------------
-- Answer: {inserted, updated, skipped, skipped_rows: [{index, source_code, reason}], rejected: [{index, source_code,
-- reason}]}; index is 0-based in _rows. Every lookup goes through an index: (source, source_code) and the identity key.
CREATE OR REPLACE FUNCTION public.import_drug_source_batch(_source text, _release date, _rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_row record;
  v_reason text;
  v_code text;
  v_generic text; v_brand text; v_product text; v_composition text; v_strength text; v_form text;
  v_route text; v_manufacturer text; v_class text;
  v_nlem boolean; v_jan boolean;
  v_existing uuid;
  v_owner uuid;
  v_owner_movable boolean;
  v_cosmetic boolean;
  v_changed jsonb := '[]'::jsonb;
  v_inserted int := 0;
  v_updated int := 0;
  v_skipped int := 0;
  v_skipped_rows jsonb := '[]'::jsonb;
  v_rejected jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.drug_source_import_allowed() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  -- Official sources only: seed / import / clinic rows are never written here.
  IF _source IS NULL OR _source NOT IN ('nrces') THEN
    RAISE EXCEPTION 'SOURCE_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  IF _release IS NULL OR jsonb_typeof(_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_array_length(_rows) > 2000 THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;

  -- Same lock as import_drug_master: one writer of the drug list at a time.
  PERFORM pg_advisory_xact_lock(hashtextextended('import_drug_master', 0));

  -- A release older than one already finished would re-activate retired rows and age current ones.
  IF EXISTS (SELECT 1 FROM public.drug_master_releases r
              WHERE r.source = _source AND r.release > _release AND r.finished_at IS NOT NULL) THEN
    RAISE EXCEPTION 'RELEASE_OLD' USING ERRCODE = 'check_violation';
  END IF;

  FOR v_row IN SELECT e.value AS r, e.ordinality - 1 AS idx
                 FROM jsonb_array_elements(_rows) WITH ORDINALITY AS e ORDER BY e.ordinality LOOP
    v_code := CASE WHEN jsonb_typeof(v_row.r) = 'object' AND jsonb_typeof(v_row.r->'source_code') = 'string'
                   THEN NULLIF(left(btrim(v_row.r->>'source_code'), 100), '') END;
    v_reason := public.drug_source_row_error(v_row.r);
    IF v_reason IS NOT NULL THEN
      v_rejected := v_rejected || jsonb_build_object('index', v_row.idx, 'source_code', v_code, 'reason', v_reason);
      -- The release still lists this code: keep its row from being retired at finish (nothing else changes).
      IF v_code IS NOT NULL THEN
        UPDATE public.drug_master m SET source_release = GREATEST(m.source_release, _release)
         WHERE m.source = _source AND m.source_code = v_code
           AND m.source_release IS DISTINCT FROM GREATEST(m.source_release, _release);
      END IF;
      CONTINUE;
    END IF;

    v_generic := btrim(regexp_replace(v_row.r->>'generic_name', '\s+', ' ', 'g'));
    v_brand := NULLIF(btrim(regexp_replace(v_row.r->>'brand_name', '\s+', ' ', 'g')), '');
    v_product := NULLIF(btrim(regexp_replace(v_row.r->>'product_name', '\s+', ' ', 'g')), '');
    v_composition := NULLIF(btrim(regexp_replace(v_row.r->>'composition', '\s+', ' ', 'g')), '');
    v_strength := NULLIF(btrim(regexp_replace(v_row.r->>'strength', '\s+', ' ', 'g')), '');
    v_form := v_row.r->>'form';
    v_route := NULLIF(btrim(regexp_replace(v_row.r->>'route', '\s+', ' ', 'g')), '');
    v_manufacturer := NULLIF(btrim(regexp_replace(v_row.r->>'manufacturer', '\s+', ' ', 'g')), '');
    v_class := NULLIF(btrim(regexp_replace(v_row.r->>'therapeutic_class', '\s+', ' ', 'g')), '');
    v_nlem := COALESCE((v_row.r->>'is_nlem')::boolean, false);
    v_jan := COALESCE((v_row.r->>'is_jan_aushadhi')::boolean, false);

    v_existing := NULL;
    SELECT m.id INTO v_existing
      FROM public.drug_master m
     WHERE m.source = _source AND m.source_code = v_code
     FOR UPDATE;

    -- Who holds this drug identity (the unique index's key), if anyone, and whether it is one of this source's own
    -- rows that the current release has not listed yet (so it may take this code).
    v_owner := NULL;
    v_owner_movable := false;
    SELECT m.id, m.source = _source
                 AND (NOT m.is_active OR m.source_release IS NULL OR m.source_release < _release)
      INTO v_owner, v_owner_movable
      FROM public.drug_master m
     WHERE lower(m.generic_name) = lower(v_generic)
       AND lower(COALESCE(m.brand_name, '')) = lower(COALESCE(v_brand, ''))
       AND lower(COALESCE(m.strength, '')) = lower(COALESCE(v_strength, ''))
       AND m.form = v_form
     FOR UPDATE;

    IF v_existing IS NOT NULL AND v_owner IS NOT NULL AND v_owner <> v_existing AND NOT v_owner_movable THEN
      -- The code's new identity belongs to another row (another source, or listed by this release under another
      -- code): neither row is rewritten, but the code stays listed.
      UPDATE public.drug_master m SET
        source_release = GREATEST(m.source_release, _release),
        is_active = true
      WHERE m.id = v_existing;
      v_skipped := v_skipped + 1;
      v_skipped_rows := v_skipped_rows || jsonb_build_object('index', v_row.idx, 'source_code', v_code, 'reason', 'IDENTITY_TAKEN');
      CONTINUE;
    END IF;

    IF v_existing IS NOT NULL AND v_owner IS DISTINCT FROM v_existing THEN
      -- The code's identity changed. A drug id must keep meaning one product: clinic stock items
      -- (pharmacy_items.master_drug_id), old prescription lines and allergies point at it. So the row is rewritten in
      -- place only for a formatting change (same generic and brand letters, same strength apart from spaces and case,
      -- same form) to a free identity. Otherwise the old row is kept exactly as it is but retired and loses the code
      -- (never deleted), and the code moves to the row holding the new identity: this source's own unlisted or retired
      -- row (it keeps its id), or a new row.
      SELECT public.pharmacy_text_key(m.generic_name) = public.pharmacy_text_key(v_generic)
             AND public.pharmacy_text_key(COALESCE(m.brand_name, '')) = public.pharmacy_text_key(COALESCE(v_brand, ''))
             AND lower(regexp_replace(COALESCE(m.strength, ''), '\s+', '', 'g'))
                 = lower(regexp_replace(COALESCE(v_strength, ''), '\s+', '', 'g'))
             AND m.form = v_form
        INTO v_cosmetic
        FROM public.drug_master m WHERE m.id = v_existing;
      IF v_owner IS NOT NULL OR NOT COALESCE(v_cosmetic, false) THEN
        UPDATE public.drug_master m SET source_code = NULL, is_active = false WHERE m.id = v_existing;
        v_changed := v_changed || jsonb_build_object('index', v_row.idx, 'source_code', v_code, 'old_id', v_existing);
        IF v_owner IS NULL THEN
          INSERT INTO public.drug_master
            (generic_name, brand_name, product_name, composition, strength, form, route, manufacturer,
             therapeutic_class, schedule_class, schedule_known, is_nlem, is_jan_aushadhi, source, source_code,
             source_release, verified, is_active)
          VALUES
            (v_generic, v_brand, v_product, v_composition, v_strength, v_form, v_route, v_manufacturer,
             v_class, 'none', false, v_nlem, v_jan, _source, v_code,
             _release, true, true);
          v_inserted := v_inserted + 1;
          CONTINUE;
        END IF;
        v_existing := NULL;   -- the owner takes the code below
      END IF;
    END IF;

    IF v_existing IS NULL AND v_owner IS NOT NULL AND NOT v_owner_movable THEN
      -- The drug is listed by another row (another source, or this release under another code): never overwrite it.
      v_skipped := v_skipped + 1;
      v_skipped_rows := v_skipped_rows || jsonb_build_object('index', v_row.idx, 'source_code', v_code, 'reason', 'IDENTITY_TAKEN');
      CONTINUE;
    END IF;

    IF v_existing IS NULL AND v_owner IS NULL THEN
      INSERT INTO public.drug_master
        (generic_name, brand_name, product_name, composition, strength, form, route, manufacturer,
         therapeutic_class, schedule_class, schedule_known, is_nlem, is_jan_aushadhi, source, source_code,
         source_release, verified, is_active)
      VALUES
        (v_generic, v_brand, v_product, v_composition, v_strength, v_form, v_route, v_manufacturer,
         v_class, 'none', false, v_nlem, v_jan, _source, v_code,
         _release, true, true);
      v_inserted := v_inserted + 1;
      CONTINUE;
    END IF;

    -- The code's own row (its identity may change to a free one), or this source's unlisted row holding the drug,
    -- which takes the code. The schedule columns are never touched: a reviewer may have set them.
    UPDATE public.drug_master m SET
      source_code = v_code,
      generic_name = v_generic,
      brand_name = v_brand,
      strength = v_strength,
      form = v_form,
      product_name = v_product,
      composition = v_composition,
      route = v_route,
      manufacturer = v_manufacturer,
      therapeutic_class = v_class,
      is_nlem = v_nlem,
      is_jan_aushadhi = v_jan,
      source_release = GREATEST(m.source_release, _release),
      verified = true,
      is_active = true
    WHERE m.id = COALESCE(v_existing, v_owner);
    v_updated := v_updated + 1;
  END LOOP;

  INSERT INTO public.drug_master_releases AS r (source, release, inserted, updated, skipped, rejected)
  VALUES (_source, _release, v_inserted, v_updated, v_skipped, jsonb_array_length(v_rejected))
  ON CONFLICT (source, release) DO UPDATE SET
    inserted = r.inserted + EXCLUDED.inserted,
    updated = r.updated + EXCLUDED.updated,
    skipped = r.skipped + EXCLUDED.skipped,
    rejected = r.rejected + EXCLUDED.rejected;

  -- identity_changed (present only when a code moved to another row): [{index, source_code, old_id}], old_id being
  -- the retired row that kept the old identity; links to it (stock items, prescriptions, allergies) stay as they are.
  RETURN jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'skipped', v_skipped,
                            'skipped_rows', v_skipped_rows, 'rejected', v_rejected)
         || CASE WHEN jsonb_array_length(v_changed) > 0 THEN jsonb_build_object('identity_changed', v_changed)
                 ELSE '{}'::jsonb END;
END;
$$;
REVOKE ALL ON FUNCTION public.import_drug_source_batch(text, date, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_drug_source_batch(text, date, jsonb) TO authenticated;

-- ---- finish a release -------------------------------------------------------------------------
-- Retires the source's coded rows that this release did not list (source_release older than it). Refuses a release no
-- batch was run for, or one that lists no row, so a typo cannot retire the whole source.
CREATE OR REPLACE FUNCTION public.finish_drug_source_release(_source text, _release date, _sha text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_sha text := NULLIF(lower(btrim(COALESCE(_sha, ''))), '');
  v_deactivated int;
  v_rel record;
BEGIN
  IF NOT public.drug_source_import_allowed() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  IF _source IS NULL OR _source NOT IN ('nrces') THEN
    RAISE EXCEPTION 'SOURCE_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  IF _release IS NULL OR (v_sha IS NOT NULL AND v_sha !~ '^[0-9a-f]{64}$') THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('import_drug_master', 0));

  IF EXISTS (SELECT 1 FROM public.drug_master_releases r
              WHERE r.source = _source AND r.release > _release AND r.finished_at IS NOT NULL) THEN
    RAISE EXCEPTION 'RELEASE_OLD' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.drug_master_releases r WHERE r.source = _source AND r.release = _release) THEN
    RAISE EXCEPTION 'RELEASE_UNKNOWN' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.drug_master m
                  WHERE m.source = _source AND m.source_code IS NOT NULL AND m.source_release = _release) THEN
    RAISE EXCEPTION 'RELEASE_EMPTY' USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.drug_master m SET is_active = false
   WHERE m.source = _source AND m.source_code IS NOT NULL AND m.is_active
     AND m.source_release < _release;
  GET DIAGNOSTICS v_deactivated = ROW_COUNT;

  UPDATE public.drug_master_releases r SET
    finished_at = now(),
    file_sha256 = COALESCE(v_sha, r.file_sha256),
    deactivated = r.deactivated + v_deactivated
  WHERE r.source = _source AND r.release = _release
  RETURNING * INTO v_rel;

  RETURN jsonb_build_object('source', _source, 'release', _release, 'inserted', v_rel.inserted,
                            'updated', v_rel.updated, 'skipped', v_rel.skipped, 'rejected', v_rel.rejected,
                            'deactivated', v_deactivated);
END;
$$;
REVOKE ALL ON FUNCTION public.finish_drug_source_release(text, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_drug_source_release(text, date, text) TO authenticated;

-- ---- import_drug_master: copied WHOLE from 20261224162300_erx_drug_seed.sql ------------------------------------
-- Only change: a row whose identity belongs to an official ('nrces') row is skipped with reason OFFICIAL_ROW and counted
-- (keys skipped / skipped_rows, present only when something was skipped), never updated.
-- ---- import -----------------------------------------------------------------------------------
-- Upserts on the table's identity (generic, brand, strength, form; case-insensitive). Every imported
-- row becomes source 'import' and unverified, so changed data is always reviewed again. Rejected rows
-- are listed with their 0-based index in _rows and never stop the others.
-- On an update a missing, null or blank optional field KEEPS the stored value: a file without a
-- schedule column must not quietly turn a Schedule H1 drug into 'none'.
CREATE OR REPLACE FUNCTION public.import_drug_master(_rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row record;
  v_reason text;
  v_is_new boolean;
  v_inserted int := 0;
  v_updated int := 0;
  v_rejected jsonb := '[]'::jsonb;
  v_skipped int := 0;
  v_skipped_rows jsonb := '[]'::jsonb;
BEGIN
  IF NOT COALESCE(public.has_role(v_uid, 'admin') OR public.sa_has_permission(v_uid, 'flags.manage'), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_typeof(_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_array_length(_rows) > 2000 THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;

  -- One import at a time: two files listing the same drugs in a different order would deadlock.
  PERFORM pg_advisory_xact_lock(hashtextextended('import_drug_master', 0));

  FOR v_row IN SELECT e.value AS r, e.ordinality - 1 AS idx
                 FROM jsonb_array_elements(_rows) WITH ORDINALITY AS e ORDER BY e.ordinality LOOP
    v_reason := public.drug_import_row_error(v_row.r);
    IF v_reason IS NOT NULL THEN
      v_rejected := v_rejected || jsonb_build_object('index', v_row.idx, 'reason', v_reason);
      CONTINUE;
    END IF;

    -- A drug that an official source lists (its identity, the unique key below) is never taken over by a file: it
    -- would lose its code and verification and stop being updated or retired by its releases.
    IF EXISTS (SELECT 1 FROM public.drug_master m
                WHERE m.source = 'nrces'
                  AND lower(m.generic_name) = lower(btrim(regexp_replace(v_row.r->>'generic_name', '\s+', ' ', 'g')))
                  AND lower(COALESCE(m.brand_name, '')) = lower(COALESCE(NULLIF(btrim(regexp_replace(v_row.r->>'brand_name', '\s+', ' ', 'g')), ''), ''))
                  AND lower(COALESCE(m.strength, '')) = lower(COALESCE(NULLIF(btrim(regexp_replace(v_row.r->>'strength', '\s+', ' ', 'g')), ''), ''))
                  AND m.form = v_row.r->>'form') THEN
      v_skipped := v_skipped + 1;
      v_skipped_rows := v_skipped_rows || jsonb_build_object('index', v_row.idx, 'reason', 'OFFICIAL_ROW');
      CONTINUE;
    END IF;

    WITH c AS (
      SELECT
        btrim(regexp_replace(v_row.r->>'generic_name', '\s+', ' ', 'g')) AS generic_name,
        NULLIF(btrim(regexp_replace(v_row.r->>'brand_name', '\s+', ' ', 'g')), '') AS brand_name,
        NULLIF(btrim(regexp_replace(v_row.r->>'composition', '\s+', ' ', 'g')), '') AS composition,
        NULLIF(btrim(regexp_replace(v_row.r->>'strength', '\s+', ' ', 'g')), '') AS strength,
        NULLIF(btrim(regexp_replace(v_row.r->>'route', '\s+', ' ', 'g')), '') AS route,
        NULLIF(btrim(regexp_replace(v_row.r->>'manufacturer', '\s+', ' ', 'g')), '') AS manufacturer,
        NULLIF(btrim(regexp_replace(v_row.r->>'therapeutic_class', '\s+', ' ', 'g')), '') AS therapeutic_class
    )
    INSERT INTO public.drug_master AS d
      (generic_name, brand_name, composition, strength, form, route, manufacturer, therapeutic_class,
       schedule_class, is_nlem, source, verified)
    SELECT c.generic_name, c.brand_name, c.composition, c.strength, v_row.r->>'form', c.route, c.manufacturer,
           c.therapeutic_class, COALESCE(v_row.r->>'schedule_class', 'none'),
           COALESCE((v_row.r->>'is_nlem')::boolean, false), 'import', false
      FROM c
    ON CONFLICT (lower(generic_name), lower(COALESCE(brand_name, '')), lower(COALESCE(strength, '')), form)
    DO UPDATE SET
      composition = COALESCE(EXCLUDED.composition, d.composition),
      route = COALESCE(EXCLUDED.route, d.route),
      manufacturer = COALESCE(EXCLUDED.manufacturer, d.manufacturer),
      therapeutic_class = COALESCE(EXCLUDED.therapeutic_class, d.therapeutic_class),
      schedule_class = COALESCE(v_row.r->>'schedule_class', d.schedule_class),
      is_nlem = COALESCE((v_row.r->>'is_nlem')::boolean, d.is_nlem),
      source = 'import',
      verified = false
    RETURNING (d.xmax = 0) INTO v_is_new;   -- xmax is 0 only for a freshly inserted row

    IF v_is_new THEN v_inserted := v_inserted + 1; ELSE v_updated := v_updated + 1; END IF;
  END LOOP;

  -- skipped / skipped_rows only when a row was skipped, so the answer for every other file keeps its old shape.
  RETURN jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'rejected', v_rejected)
         || CASE WHEN v_skipped > 0 THEN jsonb_build_object('skipped', v_skipped, 'skipped_rows', v_skipped_rows)
                 ELSE '{}'::jsonb END;
END;
$$;
REVOKE ALL ON FUNCTION public.import_drug_master(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_drug_master(jsonb) TO authenticated;

-- ---- check_prescription_safety: copied WHOLE from 20261226115700_erx_allergy_privacy.sql ------------------------------
-- Only changes: (1) a linked drug with schedule_known = false contributes no schedule from the drug list, exactly like an
-- unlinked line (the clinic's own stock still can); (2) the answer gains schedule_unknown_lines, the indexes of the lines
-- that are unlinked or whose drug's schedule is unknown, so the screen can say the schedule was not checked for them.
-- It sits next to 'checked', not inside it: 'checked' is compared whole by the earlier tests and stored on prescriptions.
CREATE OR REPLACE FUNCTION public.check_prescription_safety(
  _doctor_id uuid, _patient_id uuid, _medicines jsonb, _consult_mode text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ranks constant text[] := ARRAY['none', 'h', 'h1', 'x', 'ndps'];
  v_own_patient boolean;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_age numeric;
  v_pregnant boolean;
  v_lactating boolean;
  v_kidney text;
  v_checked jsonb;
  v_alerts jsonb;
  v_full boolean;
  v_unknown jsonb;
  v_hidden constant text := 'This medicine matches an allergy recorded for this patient. Ask a doctor or check the patient record.';
BEGIN
  IF NOT COALESCE(
    (v_uid = _doctor_id AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid))
    OR (public.staff_doctor_id(v_uid) = _doctor_id
        AND (COALESCE(public.staff_has_permission(v_uid, 'prescriptions.view'), false)
             OR COALESCE(public.staff_has_permission(v_uid, 'prescriptions.create'), false))),
    false
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  IF NOT COALESCE(public.clinic_erx_enabled(_doctor_id), false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FEATURE_OFF');
  END IF;
  -- An unknown consult mode would match no rule and look like a clean result.
  IF jsonb_typeof(_medicines) IS DISTINCT FROM 'array'
     OR _consult_mode NOT IN ('in_person', 'video', 'audio', 'chat') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PAYLOAD_INVALID');
  END IF;
  IF jsonb_array_length(_medicines) > 50 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PAYLOAD_INVALID');
  END IF;

  -- Allergy details are a medical record. The owner, a doctor login of this clinic and staff with
  -- patients.medical_records (the permission that opens patient_allergies) see them; anyone else allowed to call is
  -- still blocked by the same alerts, but is told only that an allergy matches.
  v_full := COALESCE(
    v_uid = _doctor_id
    OR EXISTS (SELECT 1 FROM public.staff_members s
                WHERE s.id = v_uid AND s.doctor_id = _doctor_id AND s.status = 'active' AND s.role = 'doctor')
    OR (public.staff_doctor_id(v_uid) = _doctor_id
        AND COALESCE(public.staff_has_permission(v_uid, 'patients.medical_records'), false)),
    false);

  v_own_patient := EXISTS (SELECT 1 FROM public.patients p WHERE p.id = _patient_id AND p.doctor_id = _doctor_id);

  -- What is known about the patient. Everything stays NULL, and so matches no rule, when it was never recorded.
  SELECT p.age, f.pregnancy = 'yes', f.lactating, f.kidney
    INTO v_age, v_pregnant, v_lactating, v_kidney
    FROM public.patients p
    LEFT JOIN public.patient_clinical_flags f ON f.patient_id = p.id AND f.doctor_id = p.doctor_id
   WHERE p.id = _patient_id AND p.doctor_id = _doctor_id;

  SELECT jsonb_build_object(
           'rules', count(*) FILTER (WHERE r.enabled),
           'kinds', (SELECT jsonb_agg(k ORDER BY k) FROM (
                       SELECT e.kind AS k FROM public.erx_rules e WHERE e.enabled
                       UNION SELECT 'schedule'
                       UNION SELECT 'allergy' WHERE v_own_patient) AS kinds),
           'version', COALESCE(floor(extract(epoch FROM max(r.updated_at)))::bigint, 0))
    INTO v_checked
    FROM public.erx_rules r;

  WITH line AS (
    SELECT (m.ord - 1)::int AS idx, left(m.item->>'generic', 300) AS generic, left(m.item->>'name', 300) AS name,
           public.erx_line_daily_mg(m.item) AS daily_mg,
           CASE WHEN m.item->>'drug_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
                THEN (m.item->>'drug_id')::uuid END AS drug_id
      FROM jsonb_array_elements(_medicines) WITH ORDINALITY AS m(item, ord)
     WHERE jsonb_typeof(m.item) = 'object'
  ), med AS (
    SELECT l.idx, l.drug_id, l.daily_mg,
           -- Everything known about what the line contains, for the allergy and clinical checks: a brand or a combination may be
           -- recorded in only one of these. Each is kept as written and without its salt.
           ARRAY(SELECT DISTINCT k.key
                   FROM unnest(ARRAY[l.generic, d.generic_name, d.composition, d.brand_name, l.name]) AS t(txt),
                        LATERAL public.erx_ingredient_key(t.txt) AS i(key),
                        LATERAL (VALUES (i.key), (public.erx_allergy_key(i.key))) AS k(key)
                  WHERE k.key <> '') AS keys,
           COALESCE(NULLIF(public.erx_ingredient_key(l.generic), ''),
                    NULLIF(public.erx_ingredient_key(d.generic_name), ''),
                    public.erx_ingredient_key(l.name)) AS ingredient,
           -- The stricter of the drug list and what this clinic recorded on its own stock (retired items too).
           v_ranks[GREATEST(
             -- A drug whose schedule nobody recorded (schedule_known false: every official-source row) adds nothing,
             -- exactly as for an unlinked line; the clinic's own stock below can only make it stricter.
             COALESCE(array_position(v_ranks, CASE WHEN d.schedule_known THEN d.schedule_class END), 1),
             COALESCE((SELECT max(array_position(v_ranks, i.schedule_class)) FROM public.pharmacy_items i
                        WHERE i.doctor_id = _doctor_id AND i.master_drug_id = l.drug_id), 1))] AS schedule,
           (d.id IS NULL OR NOT d.schedule_known) AS schedule_unknown
      FROM line l
      LEFT JOIN public.drug_master d ON d.id = l.drug_id
  ), allergy AS (
    -- The allergy row carries its own doctor_id, and a clinic can write any patient_id there: both must be this clinic.
    SELECT a.id, a.drug_id, a.allergy_name AS name,
           'Patient has a recorded allergy to ' || left(btrim(a.allergy_name), 120)
             || ' (' || concat_ws(', ', a.severity::text, NULLIF(left(btrim(a.reaction), 200), '')) || ')' AS label,
           -- The same fields of the linked drug as for a line, or an allergy would miss what a line would show.
           ARRAY(SELECT DISTINCT k.key
                   FROM unnest(ARRAY[left(a.allergy_name, 300), d.generic_name, d.composition, d.brand_name]) AS t(txt),
                        LATERAL public.erx_ingredient_key(t.txt) AS i(key),
                        LATERAL (VALUES (i.key), (public.erx_allergy_key(i.key))) AS k(key)
                  WHERE k.key <> '') AS keys
      FROM public.patient_allergies a
      LEFT JOIN public.drug_master d ON d.id = a.drug_id
     WHERE v_own_patient AND a.patient_id = _patient_id AND a.doctor_id = _doctor_id
       AND a.allergy_type = 'drug' AND COALESCE(a.is_active, true) AND a.deleted_at IS NULL
  ), direct AS (
    SELECT med.idx, al.id AS allergy_id, al.name, al.label
      FROM med
      JOIN allergy al
        ON al.drug_id = med.drug_id
        OR EXISTS (SELECT 1 FROM unnest(med.keys) AS m(key), unnest(al.keys) AS k(key)
                    WHERE public.erx_keys_share_ingredient(m.key, k.key))
  ), class_rule AS MATERIALIZED (
    -- Label and members are typed by hand ('Sulfa drugs', 'diclofenac sodium'), so they get the same two keys as a
    -- line and an allergy. Materialized: the keys are worked out once per rule, not once per pair compared.
    SELECT r.id, r.name, r.severity, r.source, r.params->>'label' AS label,
           ARRAY(SELECT DISTINCT k.key
                   FROM public.erx_ingredient_key(r.params->>'label') AS i(key),
                        LATERAL (VALUES (i.key), (public.erx_allergy_key(i.key))) AS k(key)
                  WHERE k.key <> '') AS label_keys,
           ARRAY(SELECT DISTINCT k.key
                   FROM jsonb_array_elements_text(r.params->'members') AS t(txt),
                        LATERAL public.erx_ingredient_key(t.txt) AS i(key),
                        LATERAL (VALUES (i.key), (public.erx_allergy_key(i.key))) AS k(key)
                  WHERE k.key <> '') AS members
      FROM public.erx_rules r
     WHERE v_own_patient AND r.enabled AND r.kind = 'allergy_class'
  ), class_hit AS (
    -- Two classes can name the same medicine: one alert per line and allergy, the strictest.
    SELECT DISTINCT ON (med.idx, al.id)
           med.idx, med.ingredient, al.id AS allergy_id, al.label AS allergy_label,
           cr.id AS rule_id, cr.name AS rule_name, cr.severity, cr.source, cr.label AS class_label
      FROM class_rule cr
      JOIN allergy al
        ON EXISTS (SELECT 1 FROM unnest(al.keys) AS k(key), unnest(cr.members || cr.label_keys) AS m(key)
                    WHERE public.erx_keys_match(k.key, m.key))
      JOIN med
        ON EXISTS (SELECT 1 FROM unnest(med.keys) AS k(key), unnest(cr.members) AS m(key)
                    WHERE public.erx_keys_match(k.key, m.key))
     WHERE NOT EXISTS (SELECT 1 FROM direct x WHERE x.idx = med.idx AND x.allergy_id = al.id)
     ORDER BY med.idx, al.id, array_position(ARRAY['block', 'warn', 'info'], cr.severity), cr.name, cr.id
  ), word AS MATERIALIZED (
    -- The medicine names of the clinical rules, compared without their salt like everything else. parts: what a
    -- medicine must contain to be this one (more than one for a name written as 'a + b').
    SELECT DISTINCT r.id AS rule_id, r.kind, t.side, c.core, string_to_array(c.core, ' + ') AS parts
      FROM public.erx_rules r,
           LATERAL (SELECT 'a' AS side, a.txt FROM jsonb_array_elements_text(r.params->'a') AS a(txt)
                    UNION ALL SELECT 'b', b.txt FROM jsonb_array_elements_text(r.params->'b') AS b(txt)
                    UNION ALL SELECT 'x', i.txt FROM jsonb_array_elements_text(r.params->'ingredients') AS i(txt)
                    UNION ALL SELECT 'x', r.params->>'generic') AS t(side, txt),
           LATERAL (SELECT public.erx_allergy_key(public.erx_ingredient_key(t.txt))) AS c(core)
     WHERE r.enabled AND r.kind IN ('dose_limit', 'interaction', 'banned_combo', 'pregnancy', 'kidney', 'elderly')
       AND c.core <> ''
  ), active AS MATERIALIZED (
    -- The patient's active medicines, only needed for the interactions.
    SELECT m.id, btrim(m.medicine_name) AS name, m.end_date, m.prescription_id,
           public.erx_ingredient_key(left(m.medicine_name, 300)) AS key
      FROM public.patient_medications m
     WHERE v_own_patient AND m.patient_id = _patient_id AND m.doctor_id = _doctor_id
       AND m.status = 'active' AND m.deleted_at IS NULL
       AND EXISTS (SELECT 1 FROM word WHERE word.kind = 'interaction')
  ), prescribed AS MATERIALIZED (
    -- A medicine copied from a prescription is listed by its name only, often a brand. The line it came from still
    -- knows the generic and the drug. The line is found by the name that sync_prescription_medications() gave it, so
    -- a row renamed since then is not taken for the old medicine.
    SELECT a.id, t.txt
      FROM active a
      JOIN public.prescriptions rx ON rx.id = a.prescription_id AND rx.doctor_id = _doctor_id,
           LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(rx.medicines) = 'array' THEN rx.medicines ELSE '[]'::jsonb END) AS l(item)
      LEFT JOIN public.drug_master d
        ON d.id = CASE WHEN l.item->>'drug_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN (l.item->>'drug_id')::uuid END,
           LATERAL (SELECT btrim(regexp_replace(l.item->>'name', '\s+', ' ', 'g')) AS name,
                           btrim(regexp_replace(COALESCE(l.item->>'strength', ''), '\s+', ' ', 'g')) AS strength) AS n,
           LATERAL unnest(ARRAY[left(l.item->>'generic', 300), d.generic_name, d.composition, d.brand_name]) AS t(txt)
     WHERE lower(a.name) = lower(btrim(left(
             CASE WHEN n.strength = '' OR right(lower(n.name), length(n.strength) + 1) = ' ' || lower(n.strength)
                  THEN n.name ELSE n.name || ' ' || n.strength END, 500)))
       AND t.txt ~ '\S'
  ), known AS MATERIALIZED (
    SELECT p.id, p.txt FROM prescribed p
    UNION ALL
    -- Typed by hand, or nothing more is known from the line: the drug list may have a brand of exactly this name.
    -- The longest run of letters is looked up first, so that the index on search_text finds the few candidates.
    SELECT a.id, t.txt
      FROM active a,
           LATERAL (SELECT w.m[1] AS run FROM regexp_matches(a.key, '[a-z]+', 'g') AS w(m)
                     ORDER BY char_length(w.m[1]) DESC, w.m[1] LIMIT 1) AS longest
      JOIN public.drug_master d ON d.search_text LIKE '%' || longest.run || '%',
           LATERAL unnest(ARRAY[d.generic_name, d.composition]) AS t(txt)
     WHERE d.brand_name IS NOT NULL AND public.erx_ingredient_key(d.brand_name) = a.key
       AND t.txt ~ '\S'
       AND NOT EXISTS (SELECT 1 FROM prescribed p WHERE p.id = a.id)
  ), listed AS (
    -- Each name once. A prescribed course stays 'active' after its last day, so it still counts, but the alert says
    -- that it has ended.
    SELECT - row_number() OVER (ORDER BY lower(a.name)) AS id, min(a.name) AS name, array_agg(a.id) AS row_ids,
           CASE WHEN bool_and(a.end_date < v_today) THEN max(a.end_date) END AS ended_on
      FROM active a
     GROUP BY lower(a.name)
  ), subject AS MATERIALIZED (
    -- What the names are looked for in: the lines (id = their index) and the patient's medicines (id below zero).
    -- hay holds every key with ' + ' around each ingredient.
    SELECT med.idx::bigint AS id, med.ingredient || ' on this prescription' AS label,
           ' + ' || array_to_string(med.keys, ' + ') || ' + ' AS hay
      FROM med
    UNION ALL
    SELECT l.id, left(l.name, 120) || ' on the patient''s medicine list'
             || COALESCE(' (course ended ' || to_char(l.ended_on, 'DD/MM/YYYY') || ')', ''),
           ' + ' || COALESCE((SELECT string_agg(DISTINCT k.key, ' + ')
                                FROM (SELECT left(l.name, 300)
                                      UNION ALL SELECT known.txt FROM known WHERE known.id = ANY (l.row_ids)) AS t(txt),
                                     LATERAL public.erx_ingredient_key(t.txt) AS i(key),
                                     LATERAL (VALUES (i.key), (public.erx_allergy_key(i.key))) AS k(key)
                               WHERE k.key <> ''), '') || ' + '
      FROM listed l
  ), hit AS MATERIALIZED (
    -- Whole words of one ingredient, as in erx_words_within(): one or two letters only count as a whole ingredient.
    SELECT w.rule_id, w.kind, w.side, w.core, s.id, s.label
      FROM word w
      JOIN subject s
        ON NOT EXISTS (SELECT 1 FROM unnest(w.parts) AS p(part)
                        WHERE strpos(s.hay, ' + ' || p.part || ' + ') = 0
                          AND (char_length(p.part) <= 2 OR strpos(s.hay, ' ' || p.part || ' ') = 0))
  ), dose AS (
    -- Lines of unknown strength add nothing to the sum, so the real dose can only be higher.
    SELECT h.rule_id, h.id, round(sum(med.daily_mg) OVER (PARTITION BY h.rule_id), 6) AS mg
      FROM hit h
      JOIN med ON med.idx = h.id
     WHERE h.kind = 'dose_limit'
  ), partner AS (
    -- The other medicine must match another name of the rule: when both sides list the same drug, taking that drug
    -- again (a refill of what the patient already takes) is not an interaction.
    SELECT DISTINCT x.rule_id, x.id, y.label, y.id < 0 AS from_list
      FROM hit x
      JOIN hit y ON y.rule_id = x.rule_id AND y.id <> x.id AND y.core <> x.core
                AND ((x.side = 'a' AND y.side = 'b') OR (x.side = 'b' AND y.side = 'a'))
     WHERE x.kind = 'interaction' AND x.id >= 0
  ), combo AS (
    -- Every ingredient is somewhere on the prescription, in one line or in several. What the patient already takes
    -- (id below zero) does not count.
    SELECT h.rule_id
      FROM hit h
     WHERE h.kind = 'banned_combo' AND h.id >= 0
     GROUP BY h.rule_id
    HAVING count(DISTINCT h.core) >= 2
       AND count(DISTINCT h.core) = (SELECT count(DISTINCT w.core) FROM word w WHERE w.rule_id = h.rule_id)
  ), clinical AS (
    SELECT r.id AS rule_id, d.id AS idx, 4 AS grp, 'DOSE_LIMIT' AS code,
           (r.params->>'generic') || ': about ' || trim_scale(round(d.mg, 3)) || ' mg a day is above the limit of '
             || trim_scale((r.params->>'max_daily_mg')::numeric) || ' mg' AS txt
      FROM dose d
      JOIN public.erx_rules r ON r.id = d.rule_id
     WHERE d.mg > (r.params->>'max_daily_mg')::numeric
       -- With an unknown age the comparison is NULL: a rule with an age band does not apply.
       AND (NOT r.params ? 'min_age_years' OR v_age >= (r.params->>'min_age_years')::numeric)
       AND (NOT r.params ? 'max_age_years' OR v_age <= (r.params->>'max_age_years')::numeric)
    UNION ALL
    SELECT r.id, p.id, 5, 'INTERACTION',
           med.ingredient || ' interacts with ' || string_agg(p.label, ', ' ORDER BY p.from_list, p.label)
             || COALESCE(': ' || (r.params->>'note'), '')
      FROM partner p
      JOIN med ON med.idx = p.id
      JOIN public.erx_rules r ON r.id = p.rule_id
     GROUP BY r.id, p.id, med.ingredient
    UNION ALL
    SELECT DISTINCT r.id, h.id, 6, 'BANNED_COMBO',
           'Banned combination: ' || (SELECT string_agg(i.txt, ' + ' ORDER BY i.ord)
                                        FROM jsonb_array_elements_text(r.params->'ingredients') WITH ORDINALITY AS i(txt, ord))
      FROM combo c
      JOIN hit h ON h.rule_id = c.rule_id
      JOIN public.erx_rules r ON r.id = c.rule_id
     WHERE h.id >= 0
    UNION ALL
    SELECT r.id, med.idx, 7, 'PREGNANCY',
           med.ingredient || ': the patient is ' || CASE r.params->>'applies_to' WHEN 'pregnant' THEN 'pregnant' ELSE 'breastfeeding' END
      FROM hit h
      JOIN med ON med.idx = h.id
      JOIN public.erx_rules r ON r.id = h.rule_id
     WHERE h.kind = 'pregnancy'
       AND CASE r.params->>'applies_to' WHEN 'pregnant' THEN v_pregnant WHEN 'lactating' THEN v_lactating END
    UNION ALL
    SELECT r.id, med.idx, 8, 'KIDNEY', med.ingredient || ': the patient has ' || v_kidney || ' kidney impairment'
      FROM hit h
      JOIN med ON med.idx = h.id
      JOIN public.erx_rules r ON r.id = h.rule_id
     WHERE h.kind = 'kidney'
       -- 'normal' and 'unknown' have no position, so they match nothing.
       AND array_position(ARRAY['mild', 'moderate', 'severe'], v_kidney)
           >= array_position(ARRAY['mild', 'moderate', 'severe'], r.params->>'min_stage')
    UNION ALL
    SELECT r.id, med.idx, 9, 'ELDERLY', med.ingredient || ': the patient is ' || trim_scale(v_age) || ' years old'
      FROM hit h
      JOIN med ON med.idx = h.id
      JOIN public.erx_rules r ON r.id = h.rule_id
     WHERE h.kind = 'elderly' AND v_age >= (r.params->>'min_age')::numeric
  ), alert AS (
    SELECT 'block' AS tier, x.idx, 1 AS grp, x.name AS rule_name, x.allergy_id AS rule_id,
           jsonb_build_object(
             'tier', 'block', 'code', 'ALLERGY_DIRECT', 'line', x.idx,
             'message', CASE WHEN v_full THEN x.label ELSE v_hidden END, 'source', 'patient record') AS body
      FROM direct x
    UNION ALL
    SELECT h.severity, h.idx, 2, h.rule_name, h.allergy_id,
           jsonb_build_object(
             'tier', h.severity, 'code', 'ALLERGY_CLASS', 'line', h.idx,
             'message', CASE WHEN v_full THEN h.allergy_label || '; ' || h.ingredient || ' belongs to the same group: ' || h.class_label
                         ELSE v_hidden END,
             'source', h.source, 'rule_id', h.rule_id)
      FROM class_hit h
    UNION ALL
    SELECT r.severity AS tier, med.idx, 3, r.name AS rule_name, r.id AS rule_id,
           jsonb_build_object(
             'tier', r.severity, 'code', 'SCHEDULE_POLICY', 'line', med.idx,
             'message', med.ingredient || ' is Schedule ' || upper(med.schedule) || ': ' || r.name,
             'source', r.source, 'rule_id', r.id) AS body
      FROM med
      JOIN public.erx_rules r
        ON r.enabled AND r.kind = 'schedule_policy'
       AND r.params->'schedules' ? med.schedule
       AND r.params->'consult_modes' ? _consult_mode
     WHERE med.ingredient <> ''
    UNION ALL
    SELECT r.severity, c.idx, c.grp, r.name, r.id,
           jsonb_build_object(
             'tier', r.severity, 'code', c.code, 'line', c.idx,
             'message', c.txt || ' (' || r.name || '; source: ' || r.source || ')',
             'source', r.source, 'rule_id', r.id)
      FROM clinical c
      JOIN public.erx_rules r ON r.id = c.rule_id
  )
  SELECT COALESCE(jsonb_agg(a.body ORDER BY array_position(ARRAY['block', 'warn', 'info'], a.tier), a.idx, a.grp, a.rule_name, a.rule_id),
                  '[]'::jsonb),
         (SELECT COALESCE(jsonb_agg(u.idx ORDER BY u.idx), '[]'::jsonb) FROM med u WHERE u.schedule_unknown)
    INTO v_alerts, v_unknown
    FROM alert a;

  RETURN jsonb_build_object('ok', true, 'checked', v_checked, 'alerts', v_alerts, 'schedule_unknown_lines', v_unknown);
END;
$$;

REVOKE ALL ON FUNCTION public.check_prescription_safety(uuid, uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_prescription_safety(uuid, uuid, jsonb, text) TO authenticated;

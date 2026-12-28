-- Common drugs first in search_drug_master: 'para' listed Para-aminosalicylic acid before Paracetamol, because ties were
-- alphabetical. Additive: one column, one index, two internal functions; finish_drug_source_release and
-- search_drug_master are copied WHOLE with the same signatures, checks and grants.
-- Test: supabase/tests/erx/24_drug_popularity.sql.
--
-- THE RULE: popularity only separates DIFFERENT ingredients, never rows of one ingredient. The official list splits one
-- drug over several names ('Cetirizine' syrups, 'Cetirizine hydrochloride' tablets); ranking those against each other
-- would push the usual tablets out of the picker. So brands are counted per base ingredient word.
SET LOCAL lock_timeout = '5s';

-- ---- base ingredient word ---------------------------------------------------------------------
-- The first word of the generic name, cut at a space, '(', ',', '+' or '/' (which also drops any '(as ... salt)'):
-- 'Cetirizine (as cetirizine hydrochloride)' -> 'cetirizine', 'Amoxicillin + Clavulanic acid' -> 'amoxicillin'.
-- Acetaminophen is Paracetamol: the official list files its brands (about 1,000) under the first name, while doctors
-- type, and our own rows use, the second. For ranking only, not a clinical statement.
CREATE OR REPLACE FUNCTION public.drug_base_word(_generic text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog'
AS $$
DECLARE
  v_name text := lower(btrim(_generic));
  v_word text := COALESCE(substring(v_name FROM '^[^[:space:](,+/]+'), v_name);
BEGIN
  RETURN CASE v_word WHEN 'acetaminophen' THEN 'paracetamol' ELSE v_word END;
END;
$$;
REVOKE ALL ON FUNCTION public.drug_base_word(text) FROM PUBLIC, anon, authenticated;

ALTER TABLE public.drug_master ADD COLUMN generic_popularity integer NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.drug_master.generic_popularity IS
  'On ''nrces'' rows: how many active branded ''nrces'' rows have the same base ingredient (drug_base_word). 0 on rows of '
  'every other source. A search ranking hint, not a clinical statement. Written only by refresh_drug_popularity().';
-- For the lookup in search_drug_master. Built before the rows are counted: an index built after a bulk update may stay
-- unusable for the rest of that transaction.
CREATE INDEX idx_drug_master_base_word ON public.drug_master (public.drug_base_word(generic_name), generic_popularity);

-- ---- refresh (internal) -----------------------------------------------------------------------
-- Returns how many rows changed; a row whose count is already right is not rewritten. Same callers as
-- finish_drug_source_release, which runs it; no client may call it directly.
CREATE OR REPLACE FUNCTION public.refresh_drug_popularity()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_changed int;
BEGIN
  IF NOT public.drug_source_import_allowed() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  -- The same lock as the imports, so no batch changes the list while it is counted.
  PERFORM pg_advisory_xact_lock(hashtextextended('import_drug_master', 0));

  UPDATE public.drug_master m SET generic_popularity = c.brands
    FROM (
      SELECT public.drug_base_word(d.generic_name) AS base_word,
             (count(*) FILTER (WHERE d.is_active AND d.brand_name IS NOT NULL))::int AS brands
        FROM public.drug_master d
       WHERE d.source = 'nrces'
       GROUP BY 1
    ) c
   WHERE m.source = 'nrces'
     AND public.drug_base_word(m.generic_name) = c.base_word
     AND m.generic_popularity <> c.brands;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  RETURN v_changed;
END;
$$;
REVOKE ALL ON FUNCTION public.refresh_drug_popularity() FROM PUBLIC, anon, authenticated;
COMMENT ON FUNCTION public.refresh_drug_popularity() IS
  'Recounts drug_master.generic_popularity. It can rewrite most of the list, so finish a release through the CLI or the '
  'service role: the short statement_timeout of a signed-in session could cancel it.';

-- ---- finish_drug_source_release: copied WHOLE from 20261226130900_erx_drug_source_import.sql --------------------
-- Only change: refresh_drug_popularity() at the end.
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

  -- After the retirements above, so retired brands no longer count.
  PERFORM public.refresh_drug_popularity();

  RETURN jsonb_build_object('source', _source, 'release', _release, 'inserted', v_rel.inserted,
                            'updated', v_rel.updated, 'skipped', v_rel.skipped, 'rejected', v_rel.rejected,
                            'deactivated', v_deactivated);
END;
$$;
REVOKE ALL ON FUNCTION public.finish_drug_source_release(text, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_drug_source_release(text, date, text) TO authenticated;

-- ---- search_drug_master: copied WHOLE from 20261226144600_erx_drug_search_ranking.sql (its rules still hold) -----
-- Only change: for a query without a digit, rows whose generic name starts with the query are ordered by the popularity
-- of their ingredient first. Rows of one ingredient keep their earlier relative order (single before combination, ...).
-- Rows found by their brand are not touched: 'telma' must list Telma before its more common relatives.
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
  -- All hold only a-z, 0-9 (and spaces), so they are safe inside LIKE patterns.
  v_key text := public.pharmacy_text_key(v_query);
  v_words text := public.pharmacy_search_text(v_query, '', '', '');
  v_tokens text[] := string_to_array(v_words, ' ');
  v_longest text;
  -- 'pan d 40mg' -> v_lead 'pan d', v_numbers {40}. v_lead is NULL without a number after the first word.
  v_lead text := CASE WHEN v_words ~ ' [0-9]' THEN regexp_replace(v_words, ' [0-9].*$', '') END;
  v_numbers text[] := ARRAY(
    SELECT t FROM unnest(string_to_array(
      regexp_replace(substr(v_words, length(v_lead) + 2), '([0-9])([a-z])', '\1 \2', 'g'), ' ')) AS t
     WHERE t ~ '^[0-9]+$');
  -- Popularity ranks only a query without a digit; one with a strength ('metformin 500') keeps its order.
  v_by_popularity boolean := v_query !~ '[0-9]';
BEGIN
  IF NOT public.erx_can_read_drugs(_doctor_id) OR length(v_key) < 2 THEN RETURN; END IF;
  -- The longest word is matched on its own so the trigram index can be used.
  SELECT t INTO v_longest FROM unnest(v_tokens) AS t ORDER BY length(t) DESC LIMIT 1;

  RETURN QUERY
  SELECT h.id, h.generic_name, h.brand_name, h.composition, h.strength, h.form, h.schedule_class, h.verified
    FROM (
      SELECT m.id, m.generic_name, m.brand_name, m.composition, m.strength, m.form, m.schedule_class, m.verified,
             m.product_name, m.search_text, m.generic_popularity,
             -- The generic name is checked too: a combination can be stored without a strength.
             (position('+' IN COALESCE(m.strength, '')) > 0 OR position('+' IN m.generic_name) > 0) AS is_combo,
             -- search_text holds the folded generic, brand and product names, so a row without the key in it cannot
             -- start with the key anywhere: the slow folding functions below are skipped for it.
             replace(m.search_text, ' ', '') LIKE '%' || v_key || '%' AS has_key,
             -- Cheap first look for rule 2, so that the folding functions run on few rows.
             COALESCE(lower(m.brand_name) LIKE v_tokens[1] || '%'
                      AND ' ' || m.search_text LIKE '% ' || v_lead || ' %', false) AS maybe_brand
        FROM public.drug_master m
       WHERE m.is_active
         AND m.search_text LIKE '%' || v_longest || '%'
         AND NOT EXISTS (SELECT 1 FROM unnest(v_tokens) AS t WHERE m.search_text NOT LIKE '%' || t || '%')
      OFFSET 0  -- keeps these computed once per row
    ) h
    CROSS JOIN LATERAL (
      SELECT
        CASE WHEN (h.has_key AND cardinality(v_tokens) > 1) OR h.maybe_brand
             THEN public.pharmacy_search_text(h.brand_name, '', '', '') ELSE '' END AS brand_words,
        CASE WHEN h.has_key
             THEN public.pharmacy_text_key(h.generic_name) LIKE v_key || '%' ELSE false END AS generic_hit,
        CASE WHEN h.has_key AND h.brand_name IS NOT NULL AND h.product_name IS NOT NULL
             THEN public.pharmacy_text_key(h.product_name) LIKE v_key || '%' ELSE false END AS product_hit,
        CASE WHEN h.maybe_brand
             THEN ' ' || public.pharmacy_search_text(h.generic_name, '', '', '') || ' ' NOT LIKE '% ' || v_lead || ' %'
                  AND NOT EXISTS (
                    SELECT 1 FROM unnest(v_numbers) AS t
                     WHERE ' ' || regexp_replace(h.search_text, '([0-9])([a-z])', '\1 \2', 'g') || ' '
                           NOT LIKE '% ' || t || ' %')
             ELSE false END AS numbers_ok,
        -- A combination that has the typed name (without its numbers) as an ingredient. Without a number the last word
        -- may be half-typed ('sodium chlor').
        CASE WHEN h.is_combo AND h.has_key AND cardinality(v_tokens) > 1
             THEN ' ' || public.pharmacy_search_text(h.generic_name, '', '', '') || ' '
                  LIKE '% ' || COALESCE(v_lead || ' ', v_words) || '%'
             ELSE false END AS combo_of_typed
      OFFSET 0  -- same: the folding functions run once per row
    ) k
    CROSS JOIN LATERAL (
      -- One value for every row of an ingredient. The refresh gives all official rows of an ingredient the same count,
      -- so only a row with 0 (another source, or loaded after the last refresh) has to look its ingredient up.
      SELECT CASE
               WHEN NOT v_by_popularity OR NOT k.generic_hit THEN 0
               WHEN h.generic_popularity > 0 THEN h.generic_popularity
               ELSE (SELECT COALESCE(max(o.generic_popularity), 0) FROM public.drug_master o
                      WHERE public.drug_base_word(o.generic_name) = public.drug_base_word(h.generic_name))
             END AS popularity
    ) p
   ORDER BY
     CASE
       WHEN NOT k.combo_of_typed AND k.brand_words || ' ' LIKE v_words || ' %' THEN 0
       WHEN NOT k.combo_of_typed AND k.brand_words LIKE v_tokens[1] || ' %'
            AND replace(k.brand_words, ' ', '') LIKE v_key || '%' THEN 1
       WHEN k.numbers_ok AND (k.brand_words = v_lead OR k.brand_words ~ ('^' || v_lead || ' [0-9]')) THEN 2
       WHEN k.numbers_ok AND k.brand_words LIKE v_lead || ' %' THEN 3
       ELSE 4
     END,
     k.generic_hit DESC,
     p.popularity DESC,
     (k.generic_hit AND h.is_combo),
     k.product_hit DESC,
     (NOT k.product_hit AND h.is_combo),
     h.verified DESC,
     char_length(COALESCE(h.brand_name, '')),
     h.generic_name, h.brand_name NULLS FIRST, h.strength NULLS FIRST, h.id
   LIMIT LEAST(GREATEST(COALESCE(_limit, 10), 1), 25);
END;
$$;

REVOKE ALL ON FUNCTION public.search_drug_master(uuid, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_drug_master(uuid, text, int) TO authenticated;

-- The rows already loaded. ADD COLUMN holds its lock until the end, so drug searches and prescription safety checks wait
-- meanwhile: apply this in a quiet period.
SELECT public.refresh_drug_popularity();

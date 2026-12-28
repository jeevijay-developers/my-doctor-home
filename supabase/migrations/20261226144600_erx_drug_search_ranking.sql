-- Better ranking in search_drug_master, now that the drug list holds the whole official release (every row verified,
-- so the old tie-break was alphabetical: 'pan 40' listed Acepanac-SP before Pan 40). Replaces ONLY that function:
-- same signature, matched rows, permission check, 25-row cap and grants. Test: supabase/tests/erx/23_drug_search_ranking.sql.
--
-- Order within the matches:
--  1. The brand starts with the typed words ('pan 40' -> 'Pan 40 mg ...'); whole words before a half-typed last word
--     ('Pan 400 mg ...'). Only for two or more words: a single word keeps generic names first, as before.
--     Not for a combination when the typed name is one of its ingredients: 'sodium chloride' asks for plain saline, not
--     for a glucose + sodium chloride infusion branded 'Sodium Chloride ...'.
--  2. The typed words before the first number start the brand name, and every typed number is one of the row's numbers
--     or its combination total: 'pan d 40' -> 'Pan-D 30 mg + 40 mg ...', 'augmentin 625' -> 500 mg + 125 mg. The brand
--     named exactly so comes before a longer one ('Pan-D SR ...'). Not when those words are an ingredient of the row:
--     'metformin 500' asks for the generic, not for 'Metformin Plus ...'.
--  3. The generic name starts with the query (single-ingredient before combinations), then the product name does.
--  4. A single-ingredient product before a combination, except among product-name matches: someone who types a brand
--     family such as 'augmentin' is not asking for a single ingredient.
--  5. Verified, then the shorter brand name (none first), then the old tie-breakers.
SET LOCAL lock_timeout = '5s';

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
BEGIN
  IF NOT public.erx_can_read_drugs(_doctor_id) OR length(v_key) < 2 THEN RETURN; END IF;
  -- The longest word is matched on its own so the trigram index can be used.
  SELECT t INTO v_longest FROM unnest(v_tokens) AS t ORDER BY length(t) DESC LIMIT 1;

  RETURN QUERY
  SELECT h.id, h.generic_name, h.brand_name, h.composition, h.strength, h.form, h.schedule_class, h.verified
    FROM (
      SELECT m.id, m.generic_name, m.brand_name, m.composition, m.strength, m.form, m.schedule_class, m.verified,
             m.product_name, m.search_text,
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

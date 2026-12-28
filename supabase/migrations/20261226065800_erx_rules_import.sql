-- Bulk import of prescribing rules, so that a licensed interaction or dose dataset can be loaded without hand entry.
-- Additive only: one new function.
-- Check: supabase/tests/erx/13_rules_import.sql
SET LOCAL lock_timeout = '5s';

-- _rules: an array of at most 500 objects {kind, name, params, severity, source, notes}.
-- Every row goes through upsert_erx_rule(), so it meets the same checks as a rule typed by hand and always arrives
-- disabled and unreviewed: 'enabled' and 'reviewed_*' in the payload are ignored. 'id' is dropped, because with it a
-- row would change an existing rule instead of adding one.
-- A row whose (kind, name) already exists, or appeared earlier in the same call, is skipped and never overwritten. It
-- must still be valid. Any other refusal cancels the whole call, with the row number (from 1) in the error detail.
CREATE OR REPLACE FUNCTION public.import_erx_rules(_rules jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_row jsonb;
  v_no bigint;
  v_inserted integer := 0;
  v_skipped integer := 0;
BEGIN
  PERFORM public.erx_assert_can_manage_rules();
  IF jsonb_typeof(_rules) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_array_length(_rules) > 500 THEN
    RAISE EXCEPTION 'TOO_MANY_ROWS' USING ERRCODE = 'check_violation';
  END IF;

  FOR v_row, v_no IN
    SELECT e.item, e.ord FROM jsonb_array_elements(_rules) WITH ORDINALITY AS e(item, ord) ORDER BY e.ord
  LOOP
    BEGIN
      -- Anything but an object becomes NULL, which upsert_erx_rule() refuses.
      PERFORM public.upsert_erx_rule(CASE WHEN jsonb_typeof(v_row) = 'object' THEN v_row - 'id' END);
      v_inserted := v_inserted + 1;
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM <> 'DUPLICATE_RULE' THEN
        RAISE EXCEPTION USING MESSAGE = SQLERRM, ERRCODE = 'check_violation', DETAIL = 'Row ' || v_no;
      END IF;
      v_skipped := v_skipped + 1;
    END;
  END LOOP;

  RETURN jsonb_build_object('inserted', v_inserted, 'skipped_existing', v_skipped);
END;
$$;

REVOKE ALL ON FUNCTION public.import_erx_rules(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_erx_rules(jsonb) TO authenticated;

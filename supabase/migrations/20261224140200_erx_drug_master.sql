-- Platform-wide drug list (drug_master), id-based lookups for prescribing, and the link from a
-- clinic's pharmacy_items to it. Additive only.
--
-- Access: clinic users never touch drug_master directly (no grants); they go through the SECURITY
-- DEFINER RPCs below. Lookups give outsiders, and clinics without smart prescribing, an EMPTY set
-- (never an error), like the pharmacy lookups in 20261204130000.
-- pharmacy_items.master_drug_id is written only by link_pharmacy_items_to_master: stock and
-- dispensing trust it, so a wrong link would show another medicine's stock.
SET LOCAL lock_timeout = '5s';

-- ---- table ------------------------------------------------------------------------------------
CREATE TABLE public.drug_master (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  generic_name text NOT NULL,
  brand_name text,
  composition text,
  strength text,
  form text NOT NULL,
  route text,
  manufacturer text,
  schedule_class text NOT NULL DEFAULT 'none',
  therapeutic_class text,
  is_nlem boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'import',
  verified boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  search_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT drug_master_generic_len CHECK (char_length(btrim(generic_name)) BETWEEN 2 AND 160),
  CONSTRAINT drug_master_text_len CHECK (
    char_length(COALESCE(brand_name, '')) <= 160
    AND char_length(COALESCE(composition, '')) <= 500
    AND char_length(COALESCE(strength, '')) <= 60
    AND char_length(COALESCE(route, '')) <= 40
    AND char_length(COALESCE(manufacturer, '')) <= 160
    AND char_length(COALESCE(therapeutic_class, '')) <= 120
  ),
  -- Same values as pharmacy_items.form / schedule_class.
  CONSTRAINT drug_master_form_valid CHECK (form IN ('tablet','capsule','syrup','injection','ointment','drops','other')),
  CONSTRAINT drug_master_schedule_class_valid CHECK (schedule_class IN ('none','h','h1','x','ndps')),
  CONSTRAINT drug_master_source_valid CHECK (source IN ('seed','import','clinic'))
);

REVOKE ALL ON public.drug_master FROM PUBLIC, anon, authenticated;
ALTER TABLE public.drug_master ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read the drug master" ON public.drug_master
  FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin')));

-- Trims the identity columns (so ' Paracetamol' cannot become a second row) and keeps search_text:
-- lower-case words, accents folded, strength without spaces.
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
  NEW.search_text := public.pharmacy_search_text(NEW.generic_name, NEW.brand_name, NEW.composition, NEW.strength);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.drug_master_before_write() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_drug_master_before_write
  BEFORE INSERT OR UPDATE ON public.drug_master
  FOR EACH ROW EXECUTE FUNCTION public.drug_master_before_write();
CREATE TRIGGER update_drug_master_updated_at
  BEFORE UPDATE ON public.drug_master
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE UNIQUE INDEX uq_drug_master_identity
  ON public.drug_master (lower(generic_name), lower(COALESCE(brand_name, '')), lower(COALESCE(strength, '')), form);
CREATE INDEX idx_drug_master_search_trgm
  ON public.drug_master USING gin (search_text extensions.gin_trgm_ops);
CREATE INDEX idx_drug_master_link_key
  ON public.drug_master (public.pharmacy_text_key(generic_name), form) WHERE is_active;

-- ---- access gate (internal) -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.erx_can_read_drugs(_doctor_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(
    auth.uid() = _doctor_id
    OR (public.staff_doctor_id(auth.uid()) = _doctor_id
        AND (COALESCE(public.staff_has_permission(auth.uid(), 'prescriptions.view'), false)
             OR COALESCE(public.staff_has_permission(auth.uid(), 'prescriptions.create'), false))),
    false)
    AND COALESCE(public.clinic_erx_enabled(_doctor_id), false)
$$;
REVOKE ALL ON FUNCTION public.erx_can_read_drugs(uuid) FROM PUBLIC, anon, authenticated;

-- ---- search while typing ----------------------------------------------------------------------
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
     m.verified DESC,
     m.generic_name, m.brand_name NULLS FIRST, m.strength NULLS FIRST, m.id
   LIMIT LEAST(GREATEST(COALESCE(_limit, 10), 1), 25);
END;
$$;

-- ---- by id ------------------------------------------------------------------------------------
-- Inactive drugs are returned too: an old prescription must still resolve the drug it names.
CREATE OR REPLACE FUNCTION public.get_drug_master_by_ids(_doctor_id uuid, _ids uuid[])
RETURNS TABLE(
  id uuid, generic_name text, brand_name text, composition text, strength text, form text,
  schedule_class text, verified boolean, therapeutic_class text, is_nlem boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT public.erx_can_read_drugs(_doctor_id) THEN RETURN; END IF;
  IF cardinality(_ids) > 50 THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  RETURN QUERY
  SELECT m.id, m.generic_name, m.brand_name, m.composition, m.strength, m.form, m.schedule_class,
         m.verified, m.therapeutic_class, m.is_nlem
    FROM public.drug_master m
   WHERE m.id = ANY (_ids);
END;
$$;

-- ---- link from the clinic's catalog -----------------------------------------------------------
ALTER TABLE public.pharmacy_items
  ADD COLUMN master_drug_id uuid REFERENCES public.drug_master(id) ON DELETE SET NULL;
CREATE INDEX idx_pharmacy_items_master_drug ON public.pharmacy_items (doctor_id, master_drug_id);

-- SECURITY INVOKER on purpose: current_user is 'authenticated' for a direct table write and the
-- function owner inside link_pharmacy_items_to_master.
CREATE OR REPLACE FUNCTION public.guard_pharmacy_item_master_link()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.master_drug_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' OR NEW.master_drug_id IS DISTINCT FROM OLD.master_drug_id THEN
    IF current_user IN ('authenticated', 'anon') THEN
      RAISE EXCEPTION 'MASTER_LINK_LOCKED' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF public.pharmacy_text_key(COALESCE(NULLIF(btrim(NEW.generic_name), ''), NEW.name))
          IS DISTINCT FROM public.pharmacy_text_key(COALESCE(NULLIF(btrim(OLD.generic_name), ''), OLD.name))
     OR public.pharmacy_strength_key(NEW.strength) IS DISTINCT FROM public.pharmacy_strength_key(OLD.strength)
     OR NEW.form IS DISTINCT FROM OLD.form THEN
    -- The item was edited into a different medicine: the old link no longer holds.
    NEW.master_drug_id := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_pharmacy_item_master_link() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_guard_pharmacy_item_master_link
  BEFORE INSERT OR UPDATE ON public.pharmacy_items
  FOR EACH ROW EXECUTE FUNCTION public.guard_pharmacy_item_master_link();

-- Links each unlinked active item that has exactly ONE active master row with the same generic
-- (or name, when the item has no generic), strength and form. Several candidates = 'ambiguous',
-- never a guess. The dry run only counts.
CREATE OR REPLACE FUNCTION public.link_pharmacy_items_to_master(_dry_run boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clinic uuid := COALESCE(public.staff_doctor_id(v_uid), v_uid);
  v_dry boolean := COALESCE(_dry_run, true);
  v_matched int;
  v_ambiguous int;
  v_unmatched int;
  v_linked int;
BEGIN
  IF NOT COALESCE(
    (v_uid = v_clinic AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid))
    OR (v_uid <> v_clinic AND public.staff_has_permission(v_uid, 'pharmacy.manage')),
    false
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT COALESCE(public.clinic_erx_enabled(v_clinic) AND public.doctor_has_feature(v_clinic, 'pharmacy'), false) THEN
    RAISE EXCEPTION 'FEATURE_OFF' USING ERRCODE = 'check_violation';
  END IF;

  IF NOT v_dry THEN
    -- Hold the items so none is edited between matching and linking.
    PERFORM 1 FROM public.pharmacy_items i
      WHERE i.doctor_id = v_clinic AND i.is_active AND i.master_drug_id IS NULL
      ORDER BY i.id FOR UPDATE;
  END IF;

  WITH item AS (
    SELECT i.id, i.form,
           public.pharmacy_text_key(COALESCE(NULLIF(btrim(i.generic_name), ''), i.name)) AS name_key,
           public.pharmacy_strength_key(i.strength) AS strength_key
      FROM public.pharmacy_items i
     WHERE i.doctor_id = v_clinic AND i.is_active AND i.master_drug_id IS NULL
  ), cand AS (
    SELECT item.id, count(m.id) AS n, (array_agg(m.id))[1] AS drug_id
      FROM item
      LEFT JOIN public.drug_master m
        ON m.is_active
       AND item.name_key <> ''   -- a name with no a-z/0-9 has an empty key and matches nothing
       AND public.pharmacy_text_key(m.generic_name) = item.name_key
       AND public.pharmacy_strength_key(m.strength) = item.strength_key
       AND m.form = item.form
     GROUP BY item.id
  ), upd AS (
    UPDATE public.pharmacy_items i
       SET master_drug_id = cand.drug_id
      FROM cand
     WHERE i.id = cand.id AND cand.n = 1 AND NOT v_dry
    RETURNING i.id
  )
  SELECT count(*) FILTER (WHERE n = 1), count(*) FILTER (WHERE n > 1), count(*) FILTER (WHERE n = 0),
         (SELECT count(*) FROM upd)
    INTO v_matched, v_ambiguous, v_unmatched, v_linked
    FROM cand;

  RETURN jsonb_build_object('dry_run', v_dry, 'matched', v_matched, 'ambiguous', v_ambiguous,
                            'unmatched', v_unmatched, 'linked', v_linked);
END;
$$;

-- ---- stock and master by id -------------------------------------------------------------------
-- One row per active linked item, so a drug stocked under two items gives two rows.
CREATE OR REPLACE FUNCTION public.get_pharmacy_stock_for_drugs(_doctor_id uuid, _drug_ids uuid[])
RETURNS TABLE(drug_id uuid, item_id uuid, name text, sellable_qty numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT (public.pharmacy_rx_can_read(_doctor_id) AND COALESCE(public.clinic_erx_enabled(_doctor_id), false)) THEN
    RETURN;
  END IF;
  IF cardinality(_drug_ids) > 50 THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  RETURN QUERY
  SELECT i.master_drug_id, i.id, i.name, COALESCE(sv.sellable_qty, 0)
    FROM public.pharmacy_items i
    LEFT JOIN public.pharmacy_stock_v sv ON sv.item_id = i.id AND sv.doctor_id = _doctor_id
   WHERE i.doctor_id = _doctor_id AND i.is_active AND i.master_drug_id = ANY (_drug_ids)
   ORDER BY i.master_drug_id, COALESCE(sv.sellable_qty, 0) DESC, i.name, i.id;
END;
$$;

-- generic_name is the master's; both it and master_drug_id are NULL for an unlinked item.
CREATE OR REPLACE FUNCTION public.get_pharmacy_item_master(_doctor_id uuid, _item_ids uuid[])
RETURNS TABLE(item_id uuid, master_drug_id uuid, generic_name text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT (public.pharmacy_rx_can_read(_doctor_id) AND COALESCE(public.clinic_erx_enabled(_doctor_id), false)) THEN
    RETURN;
  END IF;
  IF cardinality(_item_ids) > 50 THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  RETURN QUERY
  SELECT i.id, i.master_drug_id, m.generic_name
    FROM public.pharmacy_items i
    LEFT JOIN public.drug_master m ON m.id = i.master_drug_id
   WHERE i.doctor_id = _doctor_id AND i.id = ANY (_item_ids);
END;
$$;

REVOKE ALL ON FUNCTION public.search_drug_master(uuid, text, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_drug_master_by_ids(uuid, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.link_pharmacy_items_to_master(boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_pharmacy_stock_for_drugs(uuid, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_pharmacy_item_master(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_drug_master(uuid, text, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_drug_master_by_ids(uuid, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.link_pharmacy_items_to_master(boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_stock_for_drugs(uuid, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_item_master(uuid, uuid[]) TO authenticated;

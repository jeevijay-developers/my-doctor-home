-- Pharmacy Module 1: catalog & classification. See
-- docs/superpowers/specs/2026-12-02-pharmacy-01-catalog-design.md and
-- docs/superpowers/plans/2026-12-03-pharmacy-01-catalog-plan.md.
--
--  * pharmacy_items      the clinic's drug catalog (no price, no stock — see pharmacy_batches in Module 3)
--  * pharmacy_gst_rates  effective-dated GST rate history per item (GST 2.0 moved most medicines'
--                        rates in Sep 2025 — rates must be versioned, never a single mutable column)
--  * pharmacy_settings   one row per clinic; currently only the dispensing-mode flag

SET LOCAL lock_timeout = '5s';

CREATE TABLE public.pharmacy_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name text NOT NULL,
  generic_name text,
  brand_name text,
  strength text,
  form text NOT NULL,
  hsn_code text,
  manufacturer text,
  schedule_class text NOT NULL DEFAULT 'none',
  unit_of_measure text NOT NULL DEFAULT 'unit',
  pack_size numeric NOT NULL DEFAULT 1,
  reorder_level numeric NOT NULL DEFAULT 0,
  reorder_qty numeric NOT NULL DEFAULT 0,
  shelf_location text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pharmacy_items_name_len CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  CONSTRAINT pharmacy_items_form_valid CHECK (form IN ('tablet','capsule','syrup','injection','ointment','drops','other')),
  CONSTRAINT pharmacy_items_schedule_class_valid CHECK (schedule_class IN ('none','h','h1','x','ndps')),
  CONSTRAINT pharmacy_items_unit_valid CHECK (unit_of_measure IN ('tablet','ml','strip','unit')),
  CONSTRAINT pharmacy_items_pack_size_positive CHECK (pack_size > 0),
  CONSTRAINT pharmacy_items_reorder_nonneg CHECK (reorder_level >= 0 AND reorder_qty >= 0)
);

REVOKE ALL ON public.pharmacy_items FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.pharmacy_items TO authenticated;

CREATE UNIQUE INDEX uq_pharmacy_items_doctor_name
  ON public.pharmacy_items (doctor_id, lower(name), COALESCE(strength, ''), form, COALESCE(manufacturer, ''));
CREATE INDEX idx_pharmacy_items_doctor_active
  ON public.pharmacy_items (doctor_id) WHERE is_active;

ALTER TABLE public.pharmacy_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Doctors manage own pharmacy items" ON public.pharmacy_items
  FOR ALL
  USING ((SELECT auth.uid()) = doctor_id)
  WITH CHECK ((SELECT auth.uid()) = doctor_id);

CREATE POLICY "Staff can view pharmacy items with permission" ON public.pharmacy_items
  FOR SELECT
  USING ((SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
         AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view')));

CREATE POLICY "Staff can manage pharmacy items with permission" ON public.pharmacy_items
  FOR INSERT
  WITH CHECK ((SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
              AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.manage')));

CREATE POLICY "Staff can update pharmacy items with permission" ON public.pharmacy_items
  FOR UPDATE
  USING ((SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
         AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.manage')))
  WITH CHECK ((SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
              AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.manage')));

CREATE TRIGGER update_pharmacy_items_updated_at BEFORE UPDATE ON public.pharmacy_items
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.pharmacy_gst_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES public.pharmacy_items(id) ON DELETE CASCADE,
  rate_percent numeric NOT NULL,
  effective_from date NOT NULL,
  effective_to date,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pharmacy_gst_rates_slab_valid CHECK (rate_percent IN (0,5,12,18,28)),
  CONSTRAINT pharmacy_gst_rates_dates_valid CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

REVOKE ALL ON public.pharmacy_gst_rates FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.pharmacy_gst_rates TO authenticated;

CREATE INDEX idx_pharmacy_gst_rates_item_open
  ON public.pharmacy_gst_rates (item_id) WHERE effective_to IS NULL;
CREATE INDEX idx_pharmacy_gst_rates_item_asof
  ON public.pharmacy_gst_rates (item_id, effective_from, effective_to);

ALTER TABLE public.pharmacy_gst_rates ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Doctors manage own gst rates" ON public.pharmacy_gst_rates
  FOR ALL
  USING ((SELECT auth.uid()) = (SELECT doctor_id FROM public.pharmacy_items WHERE id = item_id))
  WITH CHECK ((SELECT auth.uid()) = (SELECT doctor_id FROM public.pharmacy_items WHERE id = item_id));

CREATE POLICY "Staff can view gst rates with permission" ON public.pharmacy_gst_rates
  FOR SELECT
  USING ((SELECT public.staff_doctor_id((SELECT auth.uid()))) =
           (SELECT doctor_id FROM public.pharmacy_items WHERE id = item_id)
         AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view')));

CREATE POLICY "Staff can manage gst rates with permission" ON public.pharmacy_gst_rates
  FOR INSERT
  WITH CHECK ((SELECT public.staff_doctor_id((SELECT auth.uid()))) =
                (SELECT doctor_id FROM public.pharmacy_items WHERE id = item_id)
              AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.manage')));

CREATE POLICY "Staff can update gst rates with permission" ON public.pharmacy_gst_rates
  FOR UPDATE
  USING ((SELECT public.staff_doctor_id((SELECT auth.uid()))) =
           (SELECT doctor_id FROM public.pharmacy_items WHERE id = item_id)
         AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.manage')))
  WITH CHECK ((SELECT public.staff_doctor_id((SELECT auth.uid()))) =
                (SELECT doctor_id FROM public.pharmacy_items WHERE id = item_id)
              AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.manage')));

CREATE TABLE public.pharmacy_settings (
  doctor_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  dispensing_mode text NOT NULL DEFAULT 'doctor_dispensary',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pharmacy_settings_mode_valid CHECK (dispensing_mode IN ('licensed_pharmacy','doctor_dispensary'))
);

REVOKE ALL ON public.pharmacy_settings FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.pharmacy_settings TO authenticated;

ALTER TABLE public.pharmacy_settings ENABLE ROW LEVEL SECURITY;

-- Owner-only on purpose: the dispensing mode changes which statutory registers apply
-- (Module 6), so staff — even with pharmacy.manage — cannot change it themselves.
CREATE POLICY "Doctors manage own pharmacy settings" ON public.pharmacy_settings
  FOR ALL
  USING ((SELECT auth.uid()) = doctor_id)
  WITH CHECK ((SELECT auth.uid()) = doctor_id);

CREATE POLICY "Staff can view pharmacy settings with permission" ON public.pharmacy_settings
  FOR SELECT
  USING ((SELECT public.staff_doctor_id((SELECT auth.uid()))) = doctor_id
         AND (SELECT public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view')));

CREATE TRIGGER update_pharmacy_settings_updated_at BEFORE UPDATE ON public.pharmacy_settings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Pure math, no table access: round(pack MRP / pack size * qty, 2). DPCO 2013 caps loose-unit
-- pricing at this pro-rata figure — Module 5 uses this on every partial-pack sale line.
-- _qty may exceed _pack_size (selling more loose units than one pack holds, e.g. 15 tablets
-- from 10-tablet strips) — that's a legitimate multi-pack sale, not an error; the caller is
-- expected to have already summed qty across whichever batches FEFO selected.
CREATE OR REPLACE FUNCTION public.compute_prorata_mrp(_pack_mrp numeric, _pack_size numeric, _qty numeric)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN _pack_mrp IS NULL OR _pack_size IS NULL OR _qty IS NULL OR _pack_size <= 0 OR _qty < 0 THEN NULL
    ELSE round(_pack_mrp / _pack_size * _qty, 2)
  END;
$$;

REVOKE ALL ON FUNCTION public.compute_prorata_mrp(numeric, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.compute_prorata_mrp(numeric, numeric, numeric) TO authenticated;

-- Clinic is resolved server-side, never from a parameter — same rule import_patients follows.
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
  _shelf_location text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $$
DECLARE
  v_doctor_id uuid := COALESCE(public.staff_doctor_id((SELECT auth.uid())), (SELECT auth.uid()));
  v_id uuid;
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

  BEGIN
    IF _id IS NULL THEN
      INSERT INTO public.pharmacy_items (
        doctor_id, name, generic_name, brand_name, strength, form, hsn_code,
        manufacturer, schedule_class, unit_of_measure, pack_size, reorder_level,
        reorder_qty, shelf_location
      ) VALUES (
        v_doctor_id, btrim(_name), _generic_name, _brand_name, _strength, _form, _hsn_code,
        _manufacturer, COALESCE(_schedule_class, 'none'), COALESCE(_unit_of_measure, 'unit'),
        _pack_size, COALESCE(_reorder_level, 0), COALESCE(_reorder_qty, 0), _shelf_location
      )
      RETURNING id INTO v_id;
    ELSE
      UPDATE public.pharmacy_items SET
        name = btrim(_name), generic_name = _generic_name, brand_name = _brand_name,
        strength = _strength, form = _form, hsn_code = _hsn_code, manufacturer = _manufacturer,
        schedule_class = COALESCE(_schedule_class, 'none'),
        unit_of_measure = COALESCE(_unit_of_measure, 'unit'), pack_size = _pack_size,
        reorder_level = COALESCE(_reorder_level, 0), reorder_qty = COALESCE(_reorder_qty, 0),
        shelf_location = _shelf_location
      WHERE id = _id AND doctor_id = v_doctor_id
      RETURNING id INTO v_id;

      IF v_id IS NULL THEN
        RAISE EXCEPTION 'ITEM_NOT_FOUND' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'DUPLICATE_ITEM' USING ERRCODE = 'check_violation';
  END;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_pharmacy_item(
  uuid, text, text, text, text, text, text, text, text, text, numeric, numeric, numeric, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_pharmacy_item(
  uuid, text, text, text, text, text, text, text, text, text, numeric, numeric, numeric, text
) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_pharmacy_gst_rate(
  _item_id uuid,
  _rate_percent numeric,
  _effective_from date
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $$
DECLARE
  v_doctor_id uuid := COALESCE(public.staff_doctor_id((SELECT auth.uid())), (SELECT auth.uid()));
  v_item_doctor_id uuid;
  v_open_from date;
  v_new_id uuid;
BEGIN
  SELECT doctor_id INTO v_item_doctor_id FROM public.pharmacy_items WHERE id = _item_id;
  IF v_item_doctor_id IS NULL OR v_item_doctor_id <> v_doctor_id THEN
    RAISE EXCEPTION 'ITEM_NOT_FOUND' USING ERRCODE = 'check_violation';
  END IF;
  IF _rate_percent IS NULL OR _rate_percent NOT IN (0,5,12,18,28) THEN
    RAISE EXCEPTION 'RATE_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  IF _effective_from IS NULL THEN
    RAISE EXCEPTION 'EFFECTIVE_FROM_REQUIRED' USING ERRCODE = 'check_violation';
  END IF;

  SELECT effective_from INTO v_open_from
  FROM public.pharmacy_gst_rates
  WHERE item_id = _item_id AND effective_to IS NULL
  FOR UPDATE;

  IF v_open_from IS NOT NULL AND _effective_from <= v_open_from THEN
    RAISE EXCEPTION 'EFFECTIVE_FROM_NOT_AFTER_CURRENT' USING ERRCODE = 'check_violation';
  END IF;

  IF v_open_from IS NOT NULL THEN
    UPDATE public.pharmacy_gst_rates
    SET effective_to = _effective_from - 1
    WHERE item_id = _item_id AND effective_to IS NULL;
  END IF;

  INSERT INTO public.pharmacy_gst_rates (item_id, rate_percent, effective_from, created_by)
  VALUES (_item_id, _rate_percent, _effective_from, (SELECT auth.uid()))
  RETURNING id INTO v_new_id;

  RETURN v_new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_pharmacy_gst_rate(uuid, numeric, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_pharmacy_gst_rate(uuid, numeric, date) TO authenticated;

-- SECURITY DEFINER on purpose: called internally by Module 5's dispense/sale RPCs, which may run
-- for a staff member who has pharmacy.dispense but not pharmacy.view. Checking ANY pharmacy
-- permission here (rather than relying on the base table's pharmacy.view-only SELECT policy)
-- means a dispense-only staffer can still price a sale correctly.
CREATE OR REPLACE FUNCTION public.get_pharmacy_item_gst_rate(_item_id uuid, _as_of date DEFAULT current_date)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_doctor_id uuid := COALESCE(public.staff_doctor_id((SELECT auth.uid())), (SELECT auth.uid()));
  v_item_doctor_id uuid;
  v_rate numeric;
BEGIN
  SELECT doctor_id INTO v_item_doctor_id FROM public.pharmacy_items WHERE id = _item_id;
  IF v_item_doctor_id IS NULL OR v_item_doctor_id <> v_doctor_id THEN
    RAISE EXCEPTION 'ITEM_NOT_FOUND' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT (
    public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view')
    OR public.staff_has_permission((SELECT auth.uid()), 'pharmacy.manage')
    OR public.staff_has_permission((SELECT auth.uid()), 'pharmacy.purchase')
    OR public.staff_has_permission((SELECT auth.uid()), 'pharmacy.dispense')
    OR (SELECT auth.uid()) = v_doctor_id
  ) THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT rate_percent INTO v_rate
  FROM public.pharmacy_gst_rates
  WHERE item_id = _item_id
    AND _as_of >= effective_from
    AND _as_of <= COALESCE(effective_to, 'infinity'::date);

  RETURN v_rate; -- NULL when the item has no rate row yet for this date — see edge cases
END;
$$;

REVOKE ALL ON FUNCTION public.get_pharmacy_item_gst_rate(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_item_gst_rate(uuid, date) TO authenticated;

-- Owner-only: RLS on pharmacy_settings has no staff write policy at all (Task 1), so this
-- function relies on that for enforcement rather than re-checking a role here — SECURITY INVOKER
-- means a staff caller's own (permission-less) RLS context applies, and the UPSERT below simply
-- fails to affect any row / fails the WITH CHECK, which this function turns into a clear error.
CREATE OR REPLACE FUNCTION public.set_pharmacy_dispensing_mode(_mode text)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $$
DECLARE
  v_doctor_id uuid := (SELECT auth.uid());
  v_rows int;
BEGIN
  IF _mode NOT IN ('licensed_pharmacy','doctor_dispensary') THEN
    RAISE EXCEPTION 'MODE_INVALID' USING ERRCODE = 'check_violation';
  END IF;

  -- Owner only: staff have no profiles row of their own, and a NULL caller is refused too (fail closed).
  IF v_doctor_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_doctor_id) THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = 'insufficient_privilege';
  END IF;

  BEGIN
    INSERT INTO public.pharmacy_settings (doctor_id, dispensing_mode)
    VALUES (v_doctor_id, _mode)
    ON CONFLICT (doctor_id) DO UPDATE SET dispensing_mode = EXCLUDED.dispensing_mode;
  EXCEPTION WHEN insufficient_privilege THEN
    -- RLS WITH CHECK refusals (staff have no write policy) surface as 42501
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = 'insufficient_privilege';
  END;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = 'insufficient_privilege';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.set_pharmacy_dispensing_mode(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_pharmacy_dispensing_mode(text) TO authenticated;

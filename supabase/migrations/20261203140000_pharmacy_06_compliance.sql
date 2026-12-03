-- Pharmacy Module 6: compliance registers & audit.
-- Depends on Module 1 (pharmacy_items, pharmacy_settings), Module 3 (pharmacy_stock_movements)
-- and Module 5 (pharmacy_sales, pharmacy_sale_lines; return_sale_line must log its movement with
-- reference_table = 'pharmacy_sale_lines' and reference_id = the sale line id).
--
-- Registers are views over the append-only ledgers (no duplicated storage). Both are
-- security_invoker so the caller's RLS on the underlying tables applies.

-- ---------------------------------------------------------------------------
-- Licence / registration details (written only through set_pharmacy_license_details)
-- ---------------------------------------------------------------------------
ALTER TABLE public.pharmacy_settings
  ADD COLUMN IF NOT EXISTS pharmacy_license_number text,
  ADD COLUMN IF NOT EXISTS pharmacy_license_expiry date,
  ADD COLUMN IF NOT EXISTS pharmacist_registration_number text,
  ADD COLUMN IF NOT EXISTS pharmacist_registration_expiry date;

-- Owner-only: the owner policy on pharmacy_settings already allows direct writes, so this RPC is
-- the sanctioned path; the clinic owner is the only identity allowed (staff are refused).
CREATE OR REPLACE FUNCTION public.set_pharmacy_license_details(
  _license_number text,
  _license_expiry date,
  _pharmacist_reg_number text,
  _pharmacist_reg_expiry date
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = '42501';
  END IF;
  -- A staff login has a staff_members row; only the clinic owner may edit licence details.
  IF public.staff_doctor_id(v_uid) IS NOT NULL THEN
    RAISE EXCEPTION 'OWNER_ONLY' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid) THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.pharmacy_settings (doctor_id, pharmacy_license_number, pharmacy_license_expiry,
                                        pharmacist_registration_number, pharmacist_registration_expiry)
  VALUES (v_uid, NULLIF(btrim(_license_number), ''), _license_expiry,
          NULLIF(btrim(_pharmacist_reg_number), ''), _pharmacist_reg_expiry)
  ON CONFLICT (doctor_id) DO UPDATE
    SET pharmacy_license_number = EXCLUDED.pharmacy_license_number,
        pharmacy_license_expiry = EXCLUDED.pharmacy_license_expiry,
        pharmacist_registration_number = EXCLUDED.pharmacist_registration_number,
        pharmacist_registration_expiry = EXCLUDED.pharmacist_registration_expiry,
        updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.set_pharmacy_license_details(text, date, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_pharmacy_license_details(text, date, text, date) TO authenticated;

-- Returns zero rows (not an error) when the clinic has no pharmacy_settings row yet.
-- A caller who is neither the clinic nor staff with pharmacy.view is refused.
CREATE OR REPLACE FUNCTION public.get_pharmacy_license_alerts(_doctor_id uuid)
RETURNS TABLE(kind text, expiry date, days_remaining int)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller uuid := (SELECT auth.uid());
BEGIN
  IF NOT COALESCE(
    v_caller = _doctor_id
    OR (public.staff_doctor_id(v_caller) = _doctor_id
        AND COALESCE(public.staff_has_permission(v_caller, 'pharmacy.view'), false)),
    false
  ) THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT 'pharmacy_license'::text, s.pharmacy_license_expiry,
         (s.pharmacy_license_expiry - current_date)::int
    FROM public.pharmacy_settings s
   WHERE s.doctor_id = _doctor_id
     AND s.pharmacy_license_expiry IS NOT NULL
     AND s.pharmacy_license_expiry <= current_date + 60
  UNION ALL
  SELECT 'pharmacist_registration'::text, s.pharmacist_registration_expiry,
         (s.pharmacist_registration_expiry - current_date)::int
    FROM public.pharmacy_settings s
   WHERE s.doctor_id = _doctor_id
     AND s.pharmacist_registration_expiry IS NOT NULL
     AND s.pharmacist_registration_expiry <= current_date + 60;
END;
$$;

REVOKE ALL ON FUNCTION public.get_pharmacy_license_alerts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_license_alerts(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- H1 register: every dispensing of an H1 item, plus every return of one.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.pharmacy_h1_register WITH (security_invoker = true) AS
  SELECT
    s.id AS sale_id,
    s.created_at AS event_at,
    'dispensed'::text AS direction,
    s.prescriber_name_snapshot,
    s.prescriber_address_snapshot,
    s.patient_id,
    sl.item_id,
    i.name AS item_name,
    sl.qty AS qty,
    s.doctor_id
  FROM public.pharmacy_sale_lines sl
  JOIN public.pharmacy_sales s ON s.id = sl.sale_id
  JOIN public.pharmacy_items i ON i.id = sl.item_id
  WHERE i.schedule_class = 'h1'
  UNION ALL
  SELECT
    s.id AS sale_id,
    m.created_at AS event_at,
    'returned'::text AS direction,
    s.prescriber_name_snapshot,
    s.prescriber_address_snapshot,
    s.patient_id,
    sl.item_id,
    i.name AS item_name,
    m.qty_delta AS qty,
    m.doctor_id
  FROM public.pharmacy_stock_movements m
  JOIN public.pharmacy_sale_lines sl ON sl.id = m.reference_id AND m.reference_table = 'pharmacy_sale_lines'
  JOIN public.pharmacy_sales s ON s.id = sl.sale_id
  JOIN public.pharmacy_items i ON i.id = sl.item_id
  WHERE m.movement_type = 'return_in' AND i.schedule_class = 'h1';

REVOKE ALL ON public.pharmacy_h1_register FROM PUBLIC, anon;
GRANT SELECT ON public.pharmacy_h1_register TO authenticated;

-- ---------------------------------------------------------------------------
-- NDPS register: sourced from the signed stock-movement ledger (sale < 0, return_in > 0).
-- The window scans each item's FULL history; callers filter the returned rows by date afterwards
-- so the balance never resets at the start of an inspector's chosen window.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.pharmacy_ndps_register WITH (security_invoker = true) AS
  SELECT
    m.id AS movement_id,
    m.created_at AS event_at,
    m.movement_type,
    m.item_id,
    i.name AS item_name,
    m.qty_delta,
    m.doctor_id,
    sum(m.qty_delta) OVER (
      PARTITION BY m.item_id, m.doctor_id
      ORDER BY m.created_at, m.id
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS running_balance
  FROM public.pharmacy_stock_movements m
  JOIN public.pharmacy_items i ON i.id = m.item_id
  WHERE m.movement_type IN ('sale', 'return_in')
    AND i.schedule_class = 'ndps';

REVOKE ALL ON public.pharmacy_ndps_register FROM PUBLIC, anon;
GRANT SELECT ON public.pharmacy_ndps_register TO authenticated;

CREATE INDEX IF NOT EXISTS idx_pharmacy_stock_movements_item_doctor_created
  ON public.pharmacy_stock_movements (item_id, doctor_id, created_at);

-- ---------------------------------------------------------------------------
-- Access log + inspection pack
-- ---------------------------------------------------------------------------
-- Separate from clinical_access_log (patient-record views). Written only by get_inspection_pack.
CREATE TABLE IF NOT EXISTS public.pharmacy_access_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  accessed_by uuid NOT NULL,
  action text NOT NULL DEFAULT 'inspection_pack_export',
  from_date date NOT NULL,
  to_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.pharmacy_access_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Clinic reads its own pharmacy access log" ON public.pharmacy_access_log
  FOR SELECT TO authenticated
  USING (
    doctor_id = (SELECT auth.uid())
    OR COALESCE(
      public.staff_doctor_id((SELECT auth.uid())) = doctor_id
      AND public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view'),
      false)
  );

REVOKE ALL ON public.pharmacy_access_log FROM PUBLIC, anon;
GRANT SELECT ON public.pharmacy_access_log TO authenticated;
-- No client INSERT/UPDATE/DELETE policy: only get_inspection_pack (SECURITY DEFINER) writes.

CREATE OR REPLACE FUNCTION public.get_inspection_pack(_doctor_id uuid, _from date, _to date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller uuid := (SELECT auth.uid());
  v_result jsonb;
BEGIN
  IF _from IS NULL OR _to IS NULL OR _from > _to THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE' USING ERRCODE = '22023';
  END IF;
  IF _to - _from > 366 THEN
    RAISE EXCEPTION 'RANGE_TOO_WIDE' USING ERRCODE = '22023';
  END IF;

  IF NOT COALESCE(
    v_caller = _doctor_id
    OR (public.staff_doctor_id(v_caller) = _doctor_id
        AND COALESCE(public.staff_has_permission(v_caller, 'pharmacy.view'), false)),
    false
  ) THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'h1_register', COALESCE((
      SELECT jsonb_agg(h ORDER BY h.event_at)
        FROM public.pharmacy_h1_register h
       WHERE h.doctor_id = _doctor_id
         AND (h.event_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN _from AND _to
    ), '[]'::jsonb),
    'ndps_register', COALESCE((
      -- Balance is computed over full history inside the view; filter applies to returned rows.
      SELECT jsonb_agg(n ORDER BY n.event_at, n.movement_id)
        FROM public.pharmacy_ndps_register n
       WHERE n.doctor_id = _doctor_id
         AND (n.event_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN _from AND _to
    ), '[]'::jsonb),
    'stock_movements', COALESCE((
      SELECT jsonb_agg(m ORDER BY m.created_at, m.id)
        FROM public.pharmacy_stock_movements m
       WHERE m.doctor_id = _doctor_id
         AND (m.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN _from AND _to
    ), '[]'::jsonb),
    'license_details', COALESCE((
      SELECT to_jsonb(s) FROM public.pharmacy_settings s WHERE s.doctor_id = _doctor_id
    ), '{}'::jsonb)
  ) INTO v_result;

  INSERT INTO public.pharmacy_access_log (doctor_id, accessed_by, from_date, to_date)
  VALUES (_doctor_id, v_caller, _from, _to);

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_inspection_pack(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_inspection_pack(uuid, date, date) TO authenticated;

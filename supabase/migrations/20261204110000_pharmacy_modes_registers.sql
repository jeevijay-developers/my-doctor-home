-- Pharmacy: dispensing modes made real, Schedule K / Schedule X registers, NDPS Forms 3D/3E/3H with
-- day close, append-only audit guards, inspection pack additions.
-- Design note: docs/superpowers/specs/2026-12-04-pharmacy-modes-and-registers-notes.md
-- Tests: supabase/tests/pharmacy/12_modes_registers.sql, 13_ndps_forms_audit.sql

-- ---------------------------------------------------------------------------
-- 0. Permission helper used by every RPC below (fail closed: any NULL => false).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pharmacy_caller_can(_doctor_id uuid, _perm text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller uuid := (SELECT auth.uid());
BEGIN
  RETURN COALESCE(
    v_caller = _doctor_id
    OR (public.staff_doctor_id(v_caller) = _doctor_id
        AND COALESCE(public.staff_has_permission(v_caller, _perm), false)),
    false);
END;
$$;
REVOKE ALL ON FUNCTION public.pharmacy_caller_can(uuid, text) FROM PUBLIC, anon, authenticated;

-- Generic append-only guard (UPDATE always refused; DELETE refused unless it is an FK cascade from
-- the parent clinic row, where pg_trigger_depth() > 1). Applies to every role, owner and service
-- role included.
CREATE OR REPLACE FUNCTION public.pharmacy_append_only_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'IMMUTABLE_RECORD' USING ERRCODE = 'check_violation', DETAIL = TG_TABLE_NAME;
END;
$$;
REVOKE ALL ON FUNCTION public.pharmacy_append_only_guard() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Mode: confirmed flag, change log, trigger
-- ---------------------------------------------------------------------------
-- A clinic that never chose a mode keeps the old behaviour (no patient needed, no label). The
-- column default 'doctor_dispensary' only becomes binding once the owner has confirmed a mode.
ALTER TABLE public.pharmacy_settings
  ADD COLUMN IF NOT EXISTS dispensing_mode_confirmed_at timestamptz;

CREATE TABLE public.pharmacy_mode_change_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  from_mode text,            -- NULL = no mode had been confirmed yet
  to_mode text NOT NULL CHECK (to_mode IN ('licensed_pharmacy', 'doctor_dispensary')),
  changed_by uuid,           -- NULL = trusted path with no JWT
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_pharmacy_mode_change_log_doctor ON public.pharmacy_mode_change_log (doctor_id, changed_at);

ALTER TABLE public.pharmacy_mode_change_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Clinic reads its pharmacy mode log" ON public.pharmacy_mode_change_log
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) = doctor_id
    OR COALESCE(
      public.staff_doctor_id((SELECT auth.uid())) = doctor_id
      AND public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view'),
      false)
  );
REVOKE ALL ON public.pharmacy_mode_change_log FROM PUBLIC, anon;
GRANT SELECT ON public.pharmacy_mode_change_log TO authenticated;

CREATE TRIGGER trg_a0_pharmacy_mode_change_log_append_only
  BEFORE UPDATE OR DELETE ON public.pharmacy_mode_change_log
  FOR EACH ROW EXECUTE FUNCTION public.pharmacy_append_only_guard();

-- Any path that changes the mode (RPC or a direct owner write) confirms it and is logged.
CREATE OR REPLACE FUNCTION public.pharmacy_settings_mode_confirm()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.dispensing_mode IS DISTINCT FROM OLD.dispensing_mode THEN
    NEW.dispensing_mode_confirmed_at := COALESCE(NEW.dispensing_mode_confirmed_at, now());
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.pharmacy_settings_mode_confirm() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_a0_pharmacy_settings_mode_confirm
  BEFORE UPDATE ON public.pharmacy_settings
  FOR EACH ROW EXECUTE FUNCTION public.pharmacy_settings_mode_confirm();

CREATE OR REPLACE FUNCTION public.pharmacy_settings_mode_log()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.dispensing_mode_confirmed_at IS NOT NULL THEN
      INSERT INTO public.pharmacy_mode_change_log (doctor_id, from_mode, to_mode, changed_by)
      VALUES (NEW.doctor_id, NULL, NEW.dispensing_mode, (SELECT auth.uid()));
    END IF;
  ELSIF NEW.dispensing_mode IS DISTINCT FROM OLD.dispensing_mode
     OR (OLD.dispensing_mode_confirmed_at IS NULL AND NEW.dispensing_mode_confirmed_at IS NOT NULL) THEN
    INSERT INTO public.pharmacy_mode_change_log (doctor_id, from_mode, to_mode, changed_by)
    VALUES (NEW.doctor_id,
            CASE WHEN OLD.dispensing_mode_confirmed_at IS NULL THEN NULL ELSE OLD.dispensing_mode END,
            NEW.dispensing_mode, (SELECT auth.uid()));
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.pharmacy_settings_mode_log() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_a9_pharmacy_settings_mode_log
  AFTER INSERT OR UPDATE ON public.pharmacy_settings
  FOR EACH ROW EXECUTE FUNCTION public.pharmacy_settings_mode_log();

-- Same behaviour as before (owner only, RLS enforced, SECURITY INVOKER) plus the confirmation stamp.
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
  IF _mode IS NULL OR _mode NOT IN ('licensed_pharmacy','doctor_dispensary') THEN
    RAISE EXCEPTION 'MODE_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  IF v_doctor_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_doctor_id) THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = 'insufficient_privilege';
  END IF;

  BEGIN
    INSERT INTO public.pharmacy_settings (doctor_id, dispensing_mode, dispensing_mode_confirmed_at)
    VALUES (v_doctor_id, _mode, now())
    ON CONFLICT (doctor_id) DO UPDATE
      SET dispensing_mode = EXCLUDED.dispensing_mode,
          dispensing_mode_confirmed_at = COALESCE(public.pharmacy_settings.dispensing_mode_confirmed_at, now());
  EXCEPTION WHEN insufficient_privilege THEN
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

-- ---------------------------------------------------------------------------
-- 2. Sales: mode snapshot, label number, patient snapshot
-- ---------------------------------------------------------------------------
ALTER TABLE public.pharmacy_sales
  ADD COLUMN IF NOT EXISTS label_number int,
  ADD COLUMN IF NOT EXISTS dispensing_mode text,
  ADD COLUMN IF NOT EXISTS patient_name_snapshot text,
  ADD COLUMN IF NOT EXISTS patient_age_snapshot int,
  ADD COLUMN IF NOT EXISTS patient_gender_snapshot text,
  ADD COLUMN IF NOT EXISTS patient_address_snapshot text;
ALTER TABLE public.pharmacy_sales
  ADD CONSTRAINT pharmacy_sales_dispensing_mode_valid
    CHECK (dispensing_mode IS NULL OR dispensing_mode IN ('licensed_pharmacy', 'doctor_dispensary'));
CREATE UNIQUE INDEX uq_pharmacy_sales_label
  ON public.pharmacy_sales (doctor_id, label_number) WHERE label_number IS NOT NULL;

-- One continuous gap-free sequence per clinic. The counter row is locked by the UPDATE half of the
-- upsert until the sale's transaction ends, so a rolled-back sale gives its number back and two
-- concurrent sales queue up (dispensary mode only). Never max()+1.
CREATE TABLE public.pharmacy_label_counters (
  doctor_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_number int NOT NULL DEFAULT 0
);
ALTER TABLE public.pharmacy_label_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pharmacy_label_counters FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_pharmacy_sale_mode_and_label()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mode text;
  v_confirmed timestamptz;
  v_p record;
BEGIN
  SELECT dispensing_mode, dispensing_mode_confirmed_at INTO v_mode, v_confirmed
    FROM public.pharmacy_settings WHERE doctor_id = NEW.doctor_id;
  IF NOT FOUND OR v_confirmed IS NULL THEN
    RETURN NEW;                       -- no mode chosen yet: legacy behaviour, nothing recorded
  END IF;

  NEW.dispensing_mode := v_mode;
  IF v_mode <> 'doctor_dispensary' THEN
    RETURN NEW;
  END IF;

  IF NEW.patient_id IS NULL THEN
    -- Clients always arrive through the RPCs with a JWT; trusted no-JWT paths (migrations, service
    -- role) are not refused, but get no label, so they never appear in the Schedule K register.
    IF (SELECT auth.uid()) IS NOT NULL THEN
      RAISE EXCEPTION 'PATIENT_REQUIRED' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  SELECT name, age, gender, address INTO v_p
    FROM public.patients WHERE id = NEW.patient_id AND doctor_id = NEW.doctor_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PATIENT_NOT_IN_CLINIC' USING ERRCODE = 'check_violation';
  END IF;
  NEW.patient_name_snapshot := v_p.name;
  NEW.patient_age_snapshot := v_p.age;
  NEW.patient_gender_snapshot := v_p.gender;
  NEW.patient_address_snapshot := NULLIF(btrim(v_p.address), '');

  INSERT INTO public.pharmacy_label_counters AS c (doctor_id, last_number)
  VALUES (NEW.doctor_id, 1)
  ON CONFLICT (doctor_id) DO UPDATE SET last_number = c.last_number + 1
  RETURNING c.last_number INTO NEW.label_number;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.set_pharmacy_sale_mode_and_label() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_a2_pharmacy_sale_mode_label
  BEFORE INSERT ON public.pharmacy_sales
  FOR EACH ROW EXECUTE FUNCTION public.set_pharmacy_sale_mode_and_label();

-- Identity columns of a sale never change after insert (money columns still do, via the RPCs).
CREATE OR REPLACE FUNCTION public.pharmacy_sales_identity_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'IMMUTABLE_RECORD' USING ERRCODE = 'check_violation', DETAIL = TG_TABLE_NAME;
  END IF;
  IF NEW.doctor_id IS DISTINCT FROM OLD.doctor_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.sale_type IS DISTINCT FROM OLD.sale_type
     OR NEW.label_number IS DISTINCT FROM OLD.label_number
     OR NEW.dispensing_mode IS DISTINCT FROM OLD.dispensing_mode
     OR NEW.prescriber_name_snapshot IS DISTINCT FROM OLD.prescriber_name_snapshot
     OR NEW.prescriber_address_snapshot IS DISTINCT FROM OLD.prescriber_address_snapshot
     OR NEW.patient_name_snapshot IS DISTINCT FROM OLD.patient_name_snapshot
     OR NEW.patient_age_snapshot IS DISTINCT FROM OLD.patient_age_snapshot
     OR NEW.patient_gender_snapshot IS DISTINCT FROM OLD.patient_gender_snapshot
     OR NEW.patient_address_snapshot IS DISTINCT FROM OLD.patient_address_snapshot THEN
    RAISE EXCEPTION 'IMMUTABLE_RECORD' USING ERRCODE = 'check_violation', DETAIL = 'pharmacy_sales';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.pharmacy_sales_identity_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_a3_pharmacy_sales_identity_guard
  BEFORE UPDATE OR DELETE ON public.pharmacy_sales
  FOR EACH ROW EXECUTE FUNCTION public.pharmacy_sales_identity_guard();

-- ---------------------------------------------------------------------------
-- 3. Append-only guards on the other compliance evidence
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_a1_pharmacy_sale_lines_append_only
  BEFORE UPDATE OR DELETE ON public.pharmacy_sale_lines
  FOR EACH ROW EXECUTE FUNCTION public.pharmacy_append_only_guard();
CREATE TRIGGER trg_a1_pharmacy_access_log_append_only
  BEFORE UPDATE OR DELETE ON public.pharmacy_access_log
  FOR EACH ROW EXECUTE FUNCTION public.pharmacy_append_only_guard();
CREATE TRIGGER trg_a1_pharmacy_export_log_append_only
  BEFORE UPDATE OR DELETE ON public.pharmacy_compliance_export_log
  FOR EACH ROW EXECUTE FUNCTION public.pharmacy_append_only_guard();

-- Stock movements: return_sale_line fills `reason` on the return row it has just written (reason
-- was NULL). That single set-once fill stays legal; every other change is refused.
CREATE OR REPLACE FUNCTION public.pharmacy_stock_movements_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  ELSIF OLD.reason IS NULL AND NEW.reason IS NOT NULL
        AND (to_jsonb(OLD) - 'reason') = (to_jsonb(NEW) - 'reason') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'IMMUTABLE_RECORD' USING ERRCODE = 'check_violation', DETAIL = 'pharmacy_stock_movements';
END;
$$;
REVOKE ALL ON FUNCTION public.pharmacy_stock_movements_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_a1_pharmacy_stock_movements_append_only
  BEFORE UPDATE OR DELETE ON public.pharmacy_stock_movements
  FOR EACH ROW EXECUTE FUNCTION public.pharmacy_stock_movements_guard();

-- ---------------------------------------------------------------------------
-- 4. NDPS ledger (ALL movement types, running stock) + day close
-- ---------------------------------------------------------------------------
-- pharmacy_ndps_register (Module 6) keeps only sale/return_in, so its balance is a net-dispensed
-- figure, not stock on hand. Forms 3D/3H need the stock account, so this sibling view carries
-- every movement of an NDPS item.
CREATE OR REPLACE VIEW public.pharmacy_ndps_ledger WITH (security_invoker = true) AS
  SELECT
    m.id AS movement_id,
    m.doctor_id,
    m.item_id,
    i.name AS item_name,
    i.strength,
    m.created_at AS event_at,
    (m.created_at AT TIME ZONE 'Asia/Kolkata')::date AS event_date,
    m.movement_type,
    m.qty_delta,
    m.reference_table,
    m.reference_id,
    m.reason,
    sum(m.qty_delta) OVER (
      PARTITION BY m.item_id, m.doctor_id
      ORDER BY m.created_at, m.id
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS running_stock
  FROM public.pharmacy_stock_movements m
  JOIN public.pharmacy_items i ON i.id = m.item_id
  WHERE i.schedule_class = 'ndps';
REVOKE ALL ON public.pharmacy_ndps_ledger FROM PUBLIC, anon;
GRANT SELECT ON public.pharmacy_ndps_ledger TO authenticated;

CREATE TABLE public.pharmacy_ndps_day_close (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.pharmacy_items(id),
  close_date date NOT NULL,
  opening_balance numeric NOT NULL,
  closing_balance numeric NOT NULL,
  closed_by uuid,
  closed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_pharmacy_ndps_day_close UNIQUE (doctor_id, item_id, close_date)
);
CREATE INDEX idx_pharmacy_ndps_day_close_doctor_date ON public.pharmacy_ndps_day_close (doctor_id, close_date);
ALTER TABLE public.pharmacy_ndps_day_close ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Clinic reads its NDPS day close" ON public.pharmacy_ndps_day_close
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) = doctor_id
    OR COALESCE(
      public.staff_doctor_id((SELECT auth.uid())) = doctor_id
      AND public.staff_has_permission((SELECT auth.uid()), 'pharmacy.view'),
      false)
  );
REVOKE ALL ON public.pharmacy_ndps_day_close FROM PUBLIC, anon;
GRANT SELECT ON public.pharmacy_ndps_day_close TO authenticated;
CREATE TRIGGER trg_a1_pharmacy_ndps_day_close_append_only
  BEFORE UPDATE OR DELETE ON public.pharmacy_ndps_day_close
  FOR EACH ROW EXECUTE FUNCTION public.pharmacy_append_only_guard();

-- Closes the given IST day for every NDPS item that moved that day and is not closed yet.
-- Returns the number of items closed.
CREATE OR REPLACE FUNCTION public.close_ndps_day(_doctor_id uuid, _date date)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller uuid := (SELECT auth.uid());
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_moved int;
  v_closed int;
BEGIN
  IF NOT public.pharmacy_caller_can(_doctor_id, 'pharmacy.manage') THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = '42501';
  END IF;
  IF _date IS NULL THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE' USING ERRCODE = '22023';
  END IF;
  IF _date > v_today THEN
    RAISE EXCEPTION 'DATE_IN_FUTURE' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('ndps_close:' || _doctor_id::text, 0));

  SELECT count(DISTINCT item_id) INTO v_moved
    FROM public.pharmacy_ndps_ledger
   WHERE doctor_id = _doctor_id AND event_date = _date;
  IF v_moved = 0 THEN
    RAISE EXCEPTION 'NOTHING_TO_CLOSE' USING ERRCODE = 'no_data_found';
  END IF;

  WITH day AS (
    SELECT l.item_id,
           (array_agg(l.running_stock ORDER BY l.event_at DESC, l.movement_id DESC))[1] AS closing,
           sum(l.qty_delta) AS net
      FROM public.pharmacy_ndps_ledger l
     WHERE l.doctor_id = _doctor_id AND l.event_date = _date
     GROUP BY l.item_id
  ), ins AS (
    INSERT INTO public.pharmacy_ndps_day_close
      (doctor_id, item_id, close_date, opening_balance, closing_balance, closed_by)
    SELECT _doctor_id, d.item_id, _date, d.closing - d.net, d.closing, v_caller
      FROM day d
     WHERE NOT EXISTS (SELECT 1 FROM public.pharmacy_ndps_day_close c
                        WHERE c.doctor_id = _doctor_id AND c.item_id = d.item_id AND c.close_date = _date)
    RETURNING 1
  )
  SELECT count(*) INTO v_closed FROM ins;

  IF v_closed = 0 THEN
    RAISE EXCEPTION 'ALREADY_CLOSED' USING ERRCODE = 'check_violation';
  END IF;
  RETURN v_closed;
END;
$$;
REVOKE ALL ON FUNCTION public.close_ndps_day(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_ndps_day(uuid, date) TO authenticated;

-- One row per (NDPS item, IST day with movements) in the range, with status 'open' | 'closed' |
-- 'closed_late_entries' (movements recorded after the close). The UI warns on past 'open' days.
CREATE OR REPLACE FUNCTION public.get_ndps_day_close_status(_doctor_id uuid, _from date, _to date)
RETURNS TABLE(
  close_date date, item_id uuid, item_name text, movement_count int,
  opening_stock numeric, closing_stock numeric, status text,
  closed_at timestamptz, closed_by uuid, late_entry_count int
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
#variable_conflict use_column
BEGIN
  IF _from IS NULL OR _to IS NULL OR _from > _to THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE' USING ERRCODE = '22023';
  END IF;
  IF _to - _from > 366 THEN
    RAISE EXCEPTION 'RANGE_TOO_WIDE' USING ERRCODE = '22023';
  END IF;
  IF NOT public.pharmacy_caller_can(_doctor_id, 'pharmacy.view') THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH day AS (
    SELECT l.event_date AS d, l.item_id AS iid, max(l.item_name) AS iname,
           count(*)::int AS cnt, sum(l.qty_delta) AS net,
           (array_agg(l.running_stock ORDER BY l.event_at DESC, l.movement_id DESC))[1] AS closing,
           array_agg(l.event_at) AS times
      FROM public.pharmacy_ndps_ledger l
     WHERE l.doctor_id = _doctor_id AND l.event_date BETWEEN _from AND _to
     GROUP BY l.event_date, l.item_id
  )
  SELECT day.d, day.iid, day.iname, day.cnt,
         COALESCE(c.opening_balance, day.closing - day.net),
         COALESCE(c.closing_balance, day.closing),
         CASE WHEN c.id IS NULL THEN 'open'
              WHEN EXISTS (SELECT 1 FROM unnest(day.times) t WHERE t > c.closed_at) THEN 'closed_late_entries'
              ELSE 'closed' END,
         c.closed_at, c.closed_by,
         CASE WHEN c.id IS NULL THEN 0
              ELSE (SELECT count(*)::int FROM unnest(day.times) t WHERE t > c.closed_at) END
    FROM day
    LEFT JOIN public.pharmacy_ndps_day_close c
      ON c.doctor_id = _doctor_id AND c.item_id = day.iid AND c.close_date = day.d
   ORDER BY day.d, day.iname;
END;
$$;
REVOKE ALL ON FUNCTION public.get_ndps_day_close_status(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ndps_day_close_status(uuid, date, date) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. NDPS Forms 3D / 3E / 3H  (layouts: NDPS Rules 52H(2), 52H(3), 52R(1)(c))
-- ---------------------------------------------------------------------------
-- 3D and 3H: one row per (item, IST day with movements) = the daily account. 3E: one row per
-- dispensed (or returned) line per patient. Columns that do not apply to the requested form are NULL.
CREATE OR REPLACE FUNCTION public.get_ndps_form_register(_doctor_id uuid, _form text, _from date, _to date)
RETURNS TABLE(
  form text, entry_date date, item_id uuid, item_name text, strength text,
  opening_stock numeric, qty_received numeric, received_from text, document_ref text,
  qty_dispensed numeric, qty_returned numeric, qty_other_adjustments numeric, closing_stock numeric,
  dispensed_to jsonb, authorised_limit numeric, day_closed boolean, closed_at timestamptz, closed_by uuid,
  patient_id uuid, patient_name text, patient_address text, patient_phone text, illness text,
  drug_qty numeric, remarks text, sale_id uuid
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
#variable_conflict use_column
BEGIN
  IF _from IS NULL OR _to IS NULL OR _from > _to THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE' USING ERRCODE = '22023';
  END IF;
  IF _to - _from > 366 THEN
    RAISE EXCEPTION 'RANGE_TOO_WIDE' USING ERRCODE = '22023';
  END IF;
  IF _form IS NULL OR _form NOT IN ('3D', '3E', '3H') THEN
    RAISE EXCEPTION 'INVALID_FORM' USING ERRCODE = '22023';
  END IF;
  IF NOT public.pharmacy_caller_can(_doctor_id, 'pharmacy.view') THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = '42501';
  END IF;

  IF _form IN ('3D', '3H') THEN
    RETURN QUERY
    WITH disp AS (
      SELECT sl.item_id AS iid, (s.created_at AT TIME ZONE 'Asia/Kolkata')::date AS d, s.patient_id AS pid,
             COALESCE(s.patient_name_snapshot, p.name) AS pname,
             COALESCE(s.patient_address_snapshot, NULLIF(btrim(p.address), '')) AS paddr,
             sum(sl.qty) AS q
        FROM public.pharmacy_sale_lines sl
        JOIN public.pharmacy_sales s ON s.id = sl.sale_id
        JOIN public.pharmacy_items i ON i.id = sl.item_id AND i.schedule_class = 'ndps'
        LEFT JOIN public.patients p ON p.id = s.patient_id
       WHERE s.doctor_id = _doctor_id
         AND (s.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN _from AND _to
       GROUP BY 1, 2, 3, 4, 5
    ), disp_json AS (
      SELECT iid, d,
             jsonb_agg(
               CASE WHEN _form = '3D'
                    THEN jsonb_build_object('patient_ref', pid, 'name', pname, 'address', paddr, 'qty', q)
                    ELSE jsonb_build_object('patient_ref', pid, 'qty', q) END
               ORDER BY pname, pid) AS j
        FROM disp GROUP BY iid, d
    ), day AS (
      SELECT l.event_date AS d, l.item_id AS iid, max(l.item_name) AS iname, max(l.strength) AS istr,
             sum(l.qty_delta) AS net,
             sum(l.qty_delta) FILTER (WHERE l.movement_type = 'grn_receipt' AND l.qty_delta > 0) AS recd,
             -sum(l.qty_delta) FILTER (WHERE l.movement_type = 'sale') AS dsp,
             sum(l.qty_delta) FILTER (WHERE l.movement_type = 'return_in') AS ret,
             sum(l.qty_delta) FILTER (WHERE l.movement_type IN ('adjustment', 'return_out', 'expiry_writeoff')
                                         OR (l.movement_type = 'grn_receipt' AND l.qty_delta <= 0)) AS oth,
             (array_agg(l.running_stock ORDER BY l.event_at DESC, l.movement_id DESC))[1] AS closing,
             string_agg(DISTINCT sup.name, '; ') FILTER (WHERE l.movement_type = 'grn_receipt') AS frm,
             string_agg(DISTINCT g.grn_number, '; ') FILTER (WHERE l.movement_type = 'grn_receipt') AS docs
        FROM public.pharmacy_ndps_ledger l
        LEFT JOIN public.pharmacy_grn_lines gl ON l.reference_table = 'pharmacy_grn_lines' AND gl.id = l.reference_id
        LEFT JOIN public.pharmacy_grn g ON g.id = gl.grn_id
        LEFT JOIN public.pharmacy_suppliers sup ON sup.id = g.supplier_id
       WHERE l.doctor_id = _doctor_id AND l.event_date BETWEEN _from AND _to
       GROUP BY l.event_date, l.item_id
    )
    SELECT _form, day.d, day.iid, day.iname, day.istr,
           day.closing - day.net, COALESCE(day.recd, 0), day.frm, day.docs,
           COALESCE(day.dsp, 0), COALESCE(day.ret, 0), COALESCE(day.oth, 0),
           COALESCE(c.closing_balance, day.closing),
           COALESCE(dj.j, '[]'::jsonb), NULL::numeric,
           (c.id IS NOT NULL), c.closed_at, c.closed_by,
           NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text, NULL::numeric, NULL::text, NULL::uuid
      FROM day
      LEFT JOIN disp_json dj ON dj.iid = day.iid AND dj.d = day.d
      LEFT JOIN public.pharmacy_ndps_day_close c
        ON c.doctor_id = _doctor_id AND c.item_id = day.iid AND c.close_date = day.d
     ORDER BY day.iname, day.d;
    RETURN;
  END IF;

  -- Form 3E
  RETURN QUERY
  SELECT '3E'::text, (s.created_at AT TIME ZONE 'Asia/Kolkata')::date, i.id, i.name, i.strength,
         NULL::numeric, NULL::numeric, NULL::text, NULL::text, NULL::numeric, NULL::numeric, NULL::numeric, NULL::numeric,
         NULL::jsonb, NULL::numeric, NULL::boolean, NULL::timestamptz, NULL::uuid,
         s.patient_id, COALESCE(s.patient_name_snapshot, p.name),
         COALESCE(s.patient_address_snapshot, NULLIF(btrim(p.address), '')), p.phone,
         rx.diagnosis, sl.qty, NULL::text, s.id
    FROM public.pharmacy_sale_lines sl
    JOIN public.pharmacy_sales s ON s.id = sl.sale_id
    JOIN public.pharmacy_items i ON i.id = sl.item_id AND i.schedule_class = 'ndps'
    LEFT JOIN public.patients p ON p.id = s.patient_id
    LEFT JOIN public.prescriptions rx ON rx.id = s.prescription_id
   WHERE s.doctor_id = _doctor_id
     AND (s.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN _from AND _to
  UNION ALL
  SELECT '3E'::text, (m.created_at AT TIME ZONE 'Asia/Kolkata')::date, i.id, i.name, i.strength,
         NULL::numeric, NULL::numeric, NULL::text, NULL::text, NULL::numeric, NULL::numeric, NULL::numeric, NULL::numeric,
         NULL::jsonb, NULL::numeric, NULL::boolean, NULL::timestamptz, NULL::uuid,
         s.patient_id, COALESCE(s.patient_name_snapshot, p.name),
         COALESCE(s.patient_address_snapshot, NULLIF(btrim(p.address), '')), p.phone,
         rx.diagnosis, -m.qty_delta,
         'Returned to stock' || COALESCE(': ' || m.reason, ''), s.id
    FROM public.pharmacy_stock_movements m
    JOIN public.pharmacy_sale_lines sl ON sl.id = m.reference_id AND m.reference_table = 'pharmacy_sale_lines'
    JOIN public.pharmacy_sales s ON s.id = sl.sale_id
    JOIN public.pharmacy_items i ON i.id = sl.item_id AND i.schedule_class = 'ndps'
    LEFT JOIN public.patients p ON p.id = s.patient_id
    LEFT JOIN public.prescriptions rx ON rx.id = s.prescription_id
   WHERE m.movement_type = 'return_in' AND m.doctor_id = _doctor_id
     AND (m.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN _from AND _to
   ORDER BY 3, 2, 19, 26;
END;
$$;
REVOKE ALL ON FUNCTION public.get_ndps_form_register(uuid, text, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ndps_form_register(uuid, text, date, date) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Schedule K register (dispensary mode) and Schedule X register
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.pharmacy_schedule_k_register WITH (security_invoker = true) AS
  SELECT
    s.doctor_id,
    s.id AS sale_id,
    sl.id AS sale_line_id,
    s.created_at AS event_at,
    (s.created_at AT TIME ZONE 'Asia/Kolkata')::date AS sale_date,
    s.label_number,
    s.patient_id,
    s.patient_name_snapshot AS patient_name,
    s.patient_age_snapshot AS patient_age,
    s.patient_gender_snapshot AS patient_gender,
    s.patient_address_snapshot AS patient_address,
    sl.item_id,
    i.name AS item_name,
    i.strength,
    i.form,
    sl.batch_id,
    b.batch_number,
    sl.qty,
    s.prescriber_name_snapshot,
    s.prescriber_address_snapshot,
    s.prescription_id
  FROM public.pharmacy_sale_lines sl
  JOIN public.pharmacy_sales s ON s.id = sl.sale_id
  JOIN public.pharmacy_items i ON i.id = sl.item_id
  JOIN public.pharmacy_batches b ON b.id = sl.batch_id
  WHERE s.dispensing_mode = 'doctor_dispensary' AND s.label_number IS NOT NULL;
REVOKE ALL ON public.pharmacy_schedule_k_register FROM PUBLIC, anon;
GRANT SELECT ON public.pharmacy_schedule_k_register TO authenticated;

CREATE OR REPLACE FUNCTION public.get_schedule_k_register(_doctor_id uuid, _from date, _to date)
RETURNS SETOF public.pharmacy_schedule_k_register
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF _from IS NULL OR _to IS NULL OR _from > _to THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE' USING ERRCODE = '22023';
  END IF;
  IF _to - _from > 366 THEN
    RAISE EXCEPTION 'RANGE_TOO_WIDE' USING ERRCODE = '22023';
  END IF;
  IF NOT public.pharmacy_caller_can(_doctor_id, 'pharmacy.view') THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT k.* FROM public.pharmacy_schedule_k_register k
   WHERE k.doctor_id = _doctor_id AND k.sale_date BETWEEN _from AND _to
   ORDER BY k.label_number, k.sale_line_id;
END;
$$;
REVOKE ALL ON FUNCTION public.get_schedule_k_register(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_schedule_k_register(uuid, date, date) TO authenticated;

-- Schedule X: dispensed and returned lines of schedule_class 'x' (retention 2 years).
CREATE OR REPLACE VIEW public.pharmacy_schedule_x_register WITH (security_invoker = true) AS
  SELECT
    s.doctor_id,
    s.id AS sale_id,
    sl.id AS sale_line_id,
    s.created_at AS event_at,
    (s.created_at AT TIME ZONE 'Asia/Kolkata')::date AS sale_date,
    'dispensed'::text AS direction,
    s.patient_id,
    COALESCE(s.patient_name_snapshot, p.name) AS patient_name,
    s.prescriber_name_snapshot,
    s.prescriber_address_snapshot,
    sl.item_id,
    i.name AS item_name,
    i.strength,
    sl.batch_id,
    b.batch_number,
    sl.qty AS qty,
    s.prescription_id,
    rx.date AS prescription_date
  FROM public.pharmacy_sale_lines sl
  JOIN public.pharmacy_sales s ON s.id = sl.sale_id
  JOIN public.pharmacy_items i ON i.id = sl.item_id AND i.schedule_class = 'x'
  JOIN public.pharmacy_batches b ON b.id = sl.batch_id
  LEFT JOIN public.patients p ON p.id = s.patient_id
  LEFT JOIN public.prescriptions rx ON rx.id = s.prescription_id
  UNION ALL
  SELECT
    s.doctor_id,
    s.id,
    sl.id,
    m.created_at,
    (m.created_at AT TIME ZONE 'Asia/Kolkata')::date,
    'returned'::text,
    s.patient_id,
    COALESCE(s.patient_name_snapshot, p.name),
    s.prescriber_name_snapshot,
    s.prescriber_address_snapshot,
    sl.item_id,
    i.name,
    i.strength,
    sl.batch_id,
    b.batch_number,
    m.qty_delta,
    s.prescription_id,
    rx.date
  FROM public.pharmacy_stock_movements m
  JOIN public.pharmacy_sale_lines sl ON sl.id = m.reference_id AND m.reference_table = 'pharmacy_sale_lines'
  JOIN public.pharmacy_sales s ON s.id = sl.sale_id
  JOIN public.pharmacy_items i ON i.id = sl.item_id AND i.schedule_class = 'x'
  JOIN public.pharmacy_batches b ON b.id = sl.batch_id
  LEFT JOIN public.patients p ON p.id = s.patient_id
  LEFT JOIN public.prescriptions rx ON rx.id = s.prescription_id
  WHERE m.movement_type = 'return_in';
REVOKE ALL ON public.pharmacy_schedule_x_register FROM PUBLIC, anon;
GRANT SELECT ON public.pharmacy_schedule_x_register TO authenticated;

CREATE OR REPLACE FUNCTION public.get_schedule_x_register(_doctor_id uuid, _from date, _to date)
RETURNS SETOF public.pharmacy_schedule_x_register
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF _from IS NULL OR _to IS NULL OR _from > _to THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE' USING ERRCODE = '22023';
  END IF;
  IF _to - _from > 366 THEN
    RAISE EXCEPTION 'RANGE_TOO_WIDE' USING ERRCODE = '22023';
  END IF;
  IF NOT public.pharmacy_caller_can(_doctor_id, 'pharmacy.view') THEN
    RAISE EXCEPTION 'PERMISSION_DENIED' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT x.* FROM public.pharmacy_schedule_x_register x
   WHERE x.doctor_id = _doctor_id AND x.sale_date BETWEEN _from AND _to
   ORDER BY x.event_at, x.sale_line_id;
END;
$$;
REVOKE ALL ON FUNCTION public.get_schedule_x_register(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_schedule_x_register(uuid, date, date) TO authenticated;

-- ---------------------------------------------------------------------------
-- 7. Inspection pack: same keys as before, new keys added
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_inspection_pack(_doctor_id uuid, _from date, _to date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller uuid := (SELECT auth.uid());
  v_result jsonb;
  v_mode text;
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

  SELECT CASE WHEN dispensing_mode_confirmed_at IS NOT NULL THEN dispensing_mode END INTO v_mode
    FROM public.pharmacy_settings WHERE doctor_id = _doctor_id;

  SELECT jsonb_build_object(
    'h1_register', COALESCE((
      SELECT jsonb_agg(h ORDER BY h.event_at)
        FROM public.pharmacy_h1_register h
       WHERE h.doctor_id = _doctor_id
         AND (h.event_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN _from AND _to
    ), '[]'::jsonb),
    'ndps_register', COALESCE((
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
    ), '{}'::jsonb),
    -- additions
    'dispensing_mode', to_jsonb(v_mode),
    'schedule_k_register', CASE WHEN v_mode = 'doctor_dispensary' THEN COALESCE((
      SELECT jsonb_agg(to_jsonb(k)) FROM public.get_schedule_k_register(_doctor_id, _from, _to) k
    ), '[]'::jsonb) ELSE '[]'::jsonb END,
    'ndps_form_3d', COALESCE((
      SELECT jsonb_agg(to_jsonb(f)) FROM public.get_ndps_form_register(_doctor_id, '3D', _from, _to) f
    ), '[]'::jsonb),
    'ndps_form_3e', COALESCE((
      SELECT jsonb_agg(to_jsonb(f)) FROM public.get_ndps_form_register(_doctor_id, '3E', _from, _to) f
    ), '[]'::jsonb),
    'ndps_form_3h', COALESCE((
      SELECT jsonb_agg(to_jsonb(f)) FROM public.get_ndps_form_register(_doctor_id, '3H', _from, _to) f
    ), '[]'::jsonb),
    'schedule_x_register', COALESCE((
      SELECT jsonb_agg(to_jsonb(x)) FROM public.get_schedule_x_register(_doctor_id, _from, _to) x
    ), '[]'::jsonb),
    'ndps_day_close_status', COALESCE((
      SELECT jsonb_agg(to_jsonb(c)) FROM public.get_ndps_day_close_status(_doctor_id, _from, _to) c
    ), '[]'::jsonb),
    'mode_change_log', COALESCE((
      SELECT jsonb_agg(to_jsonb(l) ORDER BY l.changed_at)
        FROM public.pharmacy_mode_change_log l WHERE l.doctor_id = _doctor_id
    ), '[]'::jsonb),
    'retention_notes', jsonb_build_object(
      'schedule_h1', '3 years',
      'ndps_forms', '2 years from the date of last entry',
      'schedule_k', '2 years',
      'schedule_x', '2 years')
  ) INTO v_result;

  INSERT INTO public.pharmacy_access_log (doctor_id, accessed_by, from_date, to_date)
  VALUES (_doctor_id, v_caller, _from, _to);

  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_inspection_pack(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_inspection_pack(uuid, date, date) TO authenticated;

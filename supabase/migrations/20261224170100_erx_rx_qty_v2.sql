-- rx_prescribed_qty learns the v2 medicine keys (dose_amount, every_hours, sos, stat, taper). It must give
-- the same number as lineQuantity in src/lib/rx/medicineLine.ts: same precedence, rounded up once at the
-- end, NULL when any factor is missing or invalid. A line without v2 keys computes exactly as before.
-- Only this function is replaced; its signature, return type and (internal-only) access stay the same.
-- Check: supabase/tests/erx/03_rx_qty_v2.sql
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.rx_prescribed_qty(_m jsonb)
RETURNS numeric
LANGUAGE plpgsql IMMUTABLE
AS $$
DECLARE
  v_per_day numeric;
  v_days numeric;
  v jsonb;
  v_step jsonb;
  v_dose numeric;
  v_step_dose numeric;
  v_doses numeric;      -- number of doses in the course (not taper)
  v_hours numeric;
  v_total numeric := 0;
BEGIN
  IF NOT (_m ?| ARRAY['drug_id', 'generic', 'route', 'unit', 'dose_amount', 'every_hours', 'sos', 'max_per_day',
                      'stat', 'instruction', 'taper']) THEN
    -- Old line: doses per day x days.
    v_per_day := COALESCE((_m ->> 'morning')::numeric, 0) + COALESCE((_m ->> 'afternoon')::numeric, 0)
               + COALESCE((_m ->> 'evening')::numeric, 0);
    v_days := COALESCE((_m ->> 'durationDays')::numeric, 0);
    -- The upper bound only refuses the texts 'NaN' and 'Infinity', which numeric would accept.
    IF v_per_day > 0 AND v_days > 0 AND v_per_day * v_days < 'Infinity' THEN RETURN v_per_day * v_days; END IF;
    RETURN NULL;
  END IF;

  -- v2 line. A null key counts as absent. Casting jsonb (not text) to numeric accepts only real JSON
  -- numbers, as in TypeScript; anything else raises and becomes NULL below.
  v := jsonb_strip_nulls(_m);
  v_dose := COALESCE((v -> 'dose_amount')::numeric, 1);

  IF v ? 'taper' AND v -> 'taper' <> '[]'::jsonb THEN
    FOR v_step IN SELECT * FROM jsonb_array_elements(v -> 'taper') LOOP
      v_days := (v_step -> 'days')::numeric;
      v_per_day := COALESCE((v_step -> 'morning')::numeric, 0) + COALESCE((v_step -> 'afternoon')::numeric, 0)
                 + COALESCE((v_step -> 'evening')::numeric, 0);
      v_step_dose := COALESCE((v_step -> 'dose_amount')::numeric, v_dose);
      IF NOT COALESCE(v_days > 0 AND v_per_day > 0 AND v_step_dose > 0, false) THEN RETURN NULL; END IF;
      v_total := v_total + v_days * v_per_day * v_step_dose;
    END LOOP;
    RETURN ceil(round(v_total, 6));
  END IF;

  v_days := (v -> 'durationDays')::numeric;
  IF v -> 'stat' = 'true'::jsonb THEN
    v_doses := 1;
  ELSIF v -> 'sos' = 'true'::jsonb THEN
    v_per_day := (v -> 'max_per_day')::numeric;
    IF v_per_day > 0 AND v_days > 0 THEN v_doses := v_per_day * v_days; END IF;
  ELSIF v ? 'every_hours' THEN
    v_hours := (v -> 'every_hours')::numeric;
    -- Doses over the whole course, so an interval longer than a day (48 or 72 hours) is counted correctly.
    IF v_hours > 0 AND v_days > 0 THEN v_doses := ceil(v_days * 24 / v_hours); END IF;
  ELSE
    v_per_day := COALESCE((v -> 'morning')::numeric, 0) + COALESCE((v -> 'afternoon')::numeric, 0)
               + COALESCE((v -> 'evening')::numeric, 0);
    IF v_per_day > 0 AND v_days > 0 THEN v_doses := v_per_day * v_days; END IF;
  END IF;

  IF v_doses > 0 AND v_dose > 0 THEN RETURN ceil(round(v_doses * v_dose, 6)); END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.rx_prescribed_qty(jsonb) FROM PUBLIC, anon, authenticated;

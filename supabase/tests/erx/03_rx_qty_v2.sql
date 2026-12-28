-- rx_prescribed_qty for v2 medicine lines (20261224170100_erx_rx_qty_v2.sql). Rolled back; prints 'pass'.
--   npx supabase db query --linked -f supabase/tests/erx/03_rx_qty_v2.sql
-- src/lib/pharmacy/rxDispense.test.ts reads the shared cases below and runs them through the TypeScript
-- lineQuantity, so keep one ('label', '{json}', quantity) per line. Synthetic data only.
BEGIN;

-- The function as it was before v2 lines (20261208100000_rx_dispense_flow.sql), to compare old lines with.
CREATE FUNCTION pg_temp.old_qty(_m jsonb) RETURNS numeric LANGUAGE plpgsql AS $f$
DECLARE
  v_per_day numeric;
  v_days numeric;
BEGIN
  v_per_day := COALESCE((_m ->> 'morning')::numeric, 0) + COALESCE((_m ->> 'afternoon')::numeric, 0)
             + COALESCE((_m ->> 'evening')::numeric, 0);
  v_days := COALESCE((_m ->> 'durationDays')::numeric, 0);
  IF v_per_day > 0 AND v_days > 0 THEN RETURN v_per_day * v_days; END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END $f$;

CREATE TEMP TABLE qty_cases (label text, line jsonb, qty numeric) ON COMMIT DROP;
INSERT INTO qty_cases VALUES
-- shared cases: start
  ('legacy 1-0-1 x5', '{"morning":1,"afternoon":0,"evening":1,"durationDays":5,"food":"after"}', 10),
  ('legacy 1-1-1 x3', '{"morning":1,"afternoon":1,"evening":1,"durationDays":3,"food":"after"}', 9),
  ('legacy no days', '{"morning":1,"afternoon":0,"evening":1,"durationDays":0}', NULL),
  ('legacy days missing', '{"morning":1,"afternoon":0,"evening":1}', NULL),
  ('legacy no times', '{"morning":0,"afternoon":0,"evening":0,"durationDays":5}', NULL),
  ('schedule with only descriptive keys', '{"morning":1,"evening":1,"durationDays":5,"route":"oral","unit":"tablet","generic":"Paracetamol"}', 10),
  ('schedule dose 2', '{"morning":1,"evening":1,"durationDays":5,"dose_amount":2}', 20),
  ('schedule dose rounds up', '{"morning":1,"durationDays":5,"dose_amount":0.5}', 3),
  ('schedule dose 0.1 is exact', '{"morning":1,"afternoon":1,"evening":1,"durationDays":10,"dose_amount":0.1}', 3),
  ('schedule dose 0', '{"morning":1,"durationDays":5,"dose_amount":0}', NULL),
  ('null keys mean absent', '{"morning":1,"evening":1,"durationDays":5,"dose_amount":null,"every_hours":null,"taper":null,"stat":null,"sos":null}', 10),
  ('false and empty keys mean absent', '{"morning":1,"evening":1,"durationDays":5,"taper":[],"stat":false,"sos":false}', 10),
  ('every 8 h x3', '{"every_hours":8,"durationDays":3,"dose_amount":1}', 9),
  ('every 6 h x2 half', '{"every_hours":6,"durationDays":2,"dose_amount":0.5}', 4),
  ('every 5 h x1', '{"every_hours":5,"durationDays":1}', 5),
  ('every 5 h x3', '{"every_hours":5,"durationDays":3}', 15),
  ('every 7 h x7', '{"every_hours":7,"durationDays":7}', 24),
  ('every 48 h x4', '{"every_hours":48,"durationDays":4}', 2),
  ('every 48 h x5 dose 2', '{"every_hours":48,"durationDays":5,"dose_amount":2}', 6),
  ('every 72 h x3', '{"every_hours":72,"durationDays":3}', 1),
  ('every 8 h no days', '{"every_hours":8,"durationDays":0}', NULL),
  ('every 0 h', '{"every_hours":0,"durationDays":3}', NULL),
  ('every 8 h ignores the times', '{"every_hours":8,"morning":1,"evening":1,"durationDays":3}', 9),
  ('sos max 3 x5', '{"sos":true,"max_per_day":3,"durationDays":5}', 15),
  ('sos no days', '{"sos":true,"max_per_day":3}', NULL),
  ('sos no max', '{"sos":true,"durationDays":5}', NULL),
  ('sos beats every_hours', '{"sos":true,"max_per_day":2,"every_hours":4,"durationDays":5}', 10),
  ('stat', '{"stat":true}', 1),
  ('stat dose 2', '{"stat":true,"dose_amount":2}', 2),
  ('stat beats sos', '{"stat":true,"sos":true,"max_per_day":3,"durationDays":5}', 1),
  ('taper', '{"taper":[{"days":2,"morning":1,"afternoon":0,"evening":1},{"days":3,"morning":1,"afternoon":0,"evening":0}]}', 7),
  ('taper line dose', '{"dose_amount":2,"taper":[{"days":2,"morning":1,"evening":1},{"days":3,"morning":1}]}', 14),
  ('taper step dose wins', '{"dose_amount":2,"taper":[{"days":2,"morning":1,"evening":1,"dose_amount":3},{"days":3,"morning":1}]}', 18),
  ('taper is rounded once at the end', '{"taper":[{"days":1,"morning":1,"dose_amount":0.5},{"days":1,"morning":1,"dose_amount":0.5}]}', 1),
  ('taper beats stat', '{"stat":true,"taper":[{"days":2,"morning":1}]}', 2),
  ('taper step without times', '{"taper":[{"days":2,"morning":1},{"days":3,"morning":0,"afternoon":0,"evening":0}]}', NULL)
-- shared cases: end
;

DO $$
DECLARE
  d uuid := gen_random_uuid();
  c record; bad jsonb; got numeric; rx uuid; st jsonb;
BEGIN
  -- ---- 1. The table ----
  FOR c IN SELECT * FROM qty_cases LOOP
    got := public.rx_prescribed_qty(c.line);
    IF got IS DISTINCT FROM c.qty THEN RAISE EXCEPTION '1: % gave %, expected %', c.label, got, c.qty; END IF;
  END LOOP;

  -- ---- 2. Old lines compute exactly as before (also half tablets, odd days and numbers kept as text) ----
  FOR c IN
    SELECT l.line FROM (
      SELECT jsonb_build_object('name', 'Dolo', 'morning', m, 'afternoon', a, 'evening', e, 'durationDays', dd, 'food', 'after') AS line
        FROM unnest(ARRAY[0, 1, 0.5]) m, unnest(ARRAY[0, 1]) a, unnest(ARRAY[0, 1, 2]) e, unnest(ARRAY[0, 1, 2.5, 5, 30, -3]) dd
      UNION ALL
      SELECT unnest(ARRAY['{"morning":"1","evening":"1","durationDays":"5"}', '{"morning":1,"durationDays":null}',
                          '{"morning":"x","durationDays":5}', '{"morning":true,"durationDays":5}', '{}']::jsonb[])
    ) l
  LOOP
    IF public.rx_prescribed_qty(c.line) IS DISTINCT FROM pg_temp.old_qty(c.line) THEN
      RAISE EXCEPTION '2: old line % gave %, before %', c.line, public.rx_prescribed_qty(c.line), pg_temp.old_qty(c.line);
    END IF;
  END LOOP;

  -- ---- 3. Garbage gives NULL, never an error ----
  FOREACH bad IN ARRAY ARRAY[
      'null', '5', '"stat"', '[]', '["stat"]', '[{"stat":true}]',
      '{"morning":"NaN","durationDays":5}', '{"morning":1,"durationDays":"Infinity"}',
      '{"morning":1,"durationDays":"abc","dose_amount":1}', '{"morning":"x","durationDays":5,"dose_amount":1}',
      '{"morning":1,"durationDays":5,"dose_amount":"two"}', '{"morning":1,"durationDays":5,"dose_amount":"NaN"}',
      '{"morning":1,"durationDays":5,"dose_amount":-1}', '{"stat":true,"dose_amount":{}}', '{"stat":true,"dose_amount":0}',
      '{"every_hours":"8h","durationDays":3}', '{"every_hours":[8],"durationDays":3}', '{"every_hours":-8,"durationDays":3}',
      '{"every_hours":-8,"durationDays":-3}', '{"every_hours":8}',
      '{"sos":true,"max_per_day":"lots","durationDays":5}', '{"sos":true,"max_per_day":-1,"durationDays":-5}',
      '{"taper":"2 days"}', '{"taper":{"days":2,"morning":1}}', '{"taper":7,"morning":1,"durationDays":5}',
      '{"taper":[null]}', '{"taper":[5]}', '{"taper":[[]]}', '{"taper":[{}]}', '{"taper":[{"days":"x","morning":1}]}',
      '{"taper":[{"days":2,"morning":1},{"days":-1,"morning":1}]}',
      '{"taper":[{"days":2,"morning":1,"dose_amount":"x"}]}']::jsonb[] || NULL::jsonb
  LOOP
    got := public.rx_prescribed_qty(bad);
    IF got IS NOT NULL THEN RAISE EXCEPTION '3: % gave %, expected NULL', bad, got; END IF;
  END LOOP;

  -- ---- 4. Still internal: clients cannot call it ----
  IF has_function_privilege('anon', 'public.rx_prescribed_qty(jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.rx_prescribed_qty(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION '4: rx_prescribed_qty must not be callable by clients';
  END IF;

  -- ---- 5. The dispense status of a prescription with one old and one v2 line ----
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (d, 'authenticated', 'authenticated', d::text || '@example.test', '{"full_name":"Dr Qty"}'::jsonb);
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by) VALUES (d, 'pharmacy', true, d);
  INSERT INTO public.prescriptions (doctor_id, patient_name, date, medicines)
  VALUES (d, 'Rita Rx', current_date,
          '[{"name":"Dolo","strength":"650","morning":1,"afternoon":0,"evening":1,"durationDays":5,"food":"after"},
            {"name":"Azee","strength":"500","morning":0,"afternoon":0,"evening":0,"durationDays":4,"food":"after","every_hours":48}]'::jsonb)
  RETURNING id INTO rx;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  st := public.get_prescription_dispense_status(rx);
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  IF st ->> 'state' IS DISTINCT FROM 'none' OR jsonb_array_length(st -> 'medicines') <> 2
     OR (st #>> '{medicines,0,key}') IS DISTINCT FROM 'dolo 650' OR (st #>> '{medicines,0,prescribed_qty}')::numeric IS DISTINCT FROM 10
     OR (st #>> '{medicines,1,key}') IS DISTINCT FROM 'azee 500' OR (st #>> '{medicines,1,prescribed_qty}')::numeric IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION '5: dispense status wrong: %', st;
  END IF;
END $$;

SELECT 'pass' AS result;
ROLLBACK;

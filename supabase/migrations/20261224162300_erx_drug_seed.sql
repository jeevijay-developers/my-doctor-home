-- Loading data into drug_master: a superadmin import RPC and a small starter list. Additive only.
SET LOCAL lock_timeout = '5s';

-- ---- row validator (internal) -----------------------------------------------------------------
-- Returns a reject code, or NULL for a good row. Text is measured the way import_drug_master stores
-- it (trimmed, inner whitespace collapsed); limits match the drug_master CHECKs.
CREATE OR REPLACE FUNCTION public.drug_import_row_error(_r jsonb)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $$
DECLARE
  f record;
BEGIN
  IF jsonb_typeof(_r) IS DISTINCT FROM 'object' THEN RETURN 'ROW_INVALID'; END IF;

  IF jsonb_typeof(_r->'generic_name') IS DISTINCT FROM 'string'
     OR char_length(btrim(regexp_replace(_r->>'generic_name', '\s+', ' ', 'g'))) NOT BETWEEN 2 AND 160 THEN
    RETURN 'GENERIC_NAME';
  END IF;

  IF jsonb_typeof(_r->'form') IS DISTINCT FROM 'string'
     OR (_r->>'form') NOT IN ('tablet','capsule','syrup','injection','ointment','drops','other') THEN
    RETURN 'FORM';
  END IF;

  -- Optional text: absent / null, or a string within the column's limit.
  FOR f IN SELECT * FROM (VALUES ('brand_name', 160), ('composition', 500), ('strength', 60),
                                 ('route', 40), ('manufacturer', 160), ('therapeutic_class', 120)) AS t(k, max_len) LOOP
    IF COALESCE(jsonb_typeof(_r->f.k), 'null') <> 'null'
       AND (jsonb_typeof(_r->f.k) <> 'string'
            OR char_length(btrim(regexp_replace(_r->>f.k, '\s+', ' ', 'g'))) > f.max_len) THEN
      RETURN 'FIELD_INVALID';
    END IF;
  END LOOP;

  IF COALESCE(jsonb_typeof(_r->'schedule_class'), 'null') <> 'null'
     AND (jsonb_typeof(_r->'schedule_class') <> 'string'
          OR (_r->>'schedule_class') NOT IN ('none','h','h1','x','ndps')) THEN
    RETURN 'SCHEDULE_CLASS';
  END IF;

  IF COALESCE(jsonb_typeof(_r->'is_nlem'), 'null') NOT IN ('null', 'boolean') THEN RETURN 'IS_NLEM'; END IF;

  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.drug_import_row_error(jsonb) FROM PUBLIC, anon, authenticated;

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

  RETURN jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'rejected', v_rejected);
END;
$$;
REVOKE ALL ON FUNCTION public.import_drug_master(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_drug_master(jsonb) TO authenticated;

-- ---- starter list -----------------------------------------------------------------------------
-- Common generic presentations only: no brands, no manufacturers, nothing copied from a licensed list.
-- Every row is unverified. schedule_class 'none' means "not recorded as prescription-only here", not a
-- legal statement; drugs that belong to Schedule H1, X or NDPS are left out. is_nlem is not claimed.
INSERT INTO public.drug_master
  (generic_name, strength, form, route, schedule_class, therapeutic_class, source, verified)
SELECT v.generic_name, v.strength, v.form, v.route, v.schedule_class, v.therapeutic_class, 'seed', false
FROM (VALUES
  -- pain, fever, allergy, supplements
  ('Paracetamol', '500 mg', 'tablet', 'oral', 'none', NULL::text),
  ('Paracetamol', '650 mg', 'tablet', 'oral', 'none', NULL),
  ('Paracetamol', '125 mg/5 ml', 'syrup', 'oral', 'none', NULL),
  ('Paracetamol', '250 mg/5 ml', 'syrup', 'oral', 'none', NULL),
  ('Ibuprofen', '200 mg', 'tablet', 'oral', 'none', NULL),
  ('Ibuprofen', '400 mg', 'tablet', 'oral', 'none', NULL),
  ('Cetirizine', '10 mg', 'tablet', 'oral', 'none', NULL),
  ('Cetirizine', '5 mg/5 ml', 'syrup', 'oral', 'none', NULL),
  ('Levocetirizine', '5 mg', 'tablet', 'oral', 'none', NULL),
  ('Loratadine', '10 mg', 'tablet', 'oral', 'none', NULL),
  ('Oral rehydration salts', NULL, 'other', 'oral', 'none', NULL),
  ('Zinc sulfate', '20 mg', 'tablet', 'oral', 'none', NULL),
  ('Folic acid', '5 mg', 'tablet', 'oral', 'none', NULL),
  ('Ascorbic acid', '500 mg', 'tablet', 'oral', 'none', NULL),
  ('Cholecalciferol', '60000 IU', 'capsule', 'oral', 'none', NULL),
  ('Albendazole', '400 mg', 'tablet', 'oral', 'none', NULL),
  ('Bisacodyl', '5 mg', 'tablet', 'oral', 'none', NULL),
  ('Clotrimazole', '1%', 'ointment', 'topical', 'none', NULL),
  ('Povidone-iodine', '5%', 'ointment', 'topical', 'none', NULL),
  ('Diclofenac sodium', '50 mg', 'tablet', 'oral', 'h', NULL),
  ('Aceclofenac', '100 mg', 'tablet', 'oral', 'h', NULL),
  -- diabetes, thyroid
  ('Metformin', '500 mg', 'tablet', 'oral', 'h', NULL),
  ('Metformin', '850 mg', 'tablet', 'oral', 'h', NULL),
  ('Metformin', '1000 mg', 'tablet', 'oral', 'h', NULL),
  ('Glimepiride', '1 mg', 'tablet', 'oral', 'h', NULL),
  ('Glimepiride', '2 mg', 'tablet', 'oral', 'h', NULL),
  ('Gliclazide', '80 mg', 'tablet', 'oral', 'h', NULL),
  ('Sitagliptin', '50 mg', 'tablet', 'oral', 'h', NULL),
  ('Sitagliptin', '100 mg', 'tablet', 'oral', 'h', NULL),
  ('Vildagliptin', '50 mg', 'tablet', 'oral', 'h', NULL),
  ('Levothyroxine', '25 mcg', 'tablet', 'oral', 'h', NULL),
  ('Levothyroxine', '50 mcg', 'tablet', 'oral', 'h', NULL),
  ('Levothyroxine', '100 mcg', 'tablet', 'oral', 'h', NULL),
  ('Carbimazole', '5 mg', 'tablet', 'oral', 'h', NULL),
  ('Carbimazole', '10 mg', 'tablet', 'oral', 'h', NULL),
  -- heart, blood pressure, lipids
  ('Amlodipine', '2.5 mg', 'tablet', 'oral', 'h', NULL),
  ('Amlodipine', '5 mg', 'tablet', 'oral', 'h', NULL),
  ('Amlodipine', '10 mg', 'tablet', 'oral', 'h', NULL),
  ('Telmisartan', '20 mg', 'tablet', 'oral', 'h', NULL),
  ('Telmisartan', '40 mg', 'tablet', 'oral', 'h', NULL),
  ('Telmisartan', '80 mg', 'tablet', 'oral', 'h', NULL),
  ('Losartan', '25 mg', 'tablet', 'oral', 'h', NULL),
  ('Losartan', '50 mg', 'tablet', 'oral', 'h', NULL),
  ('Enalapril', '5 mg', 'tablet', 'oral', 'h', NULL),
  ('Atenolol', '25 mg', 'tablet', 'oral', 'h', NULL),
  ('Atenolol', '50 mg', 'tablet', 'oral', 'h', NULL),
  ('Furosemide', '40 mg', 'tablet', 'oral', 'h', NULL),
  ('Spironolactone', '25 mg', 'tablet', 'oral', 'h', NULL),
  ('Atorvastatin', '10 mg', 'tablet', 'oral', 'h', NULL),
  ('Atorvastatin', '20 mg', 'tablet', 'oral', 'h', NULL),
  ('Atorvastatin', '40 mg', 'tablet', 'oral', 'h', NULL),
  ('Rosuvastatin', '10 mg', 'tablet', 'oral', 'h', NULL),
  ('Rosuvastatin', '20 mg', 'tablet', 'oral', 'h', NULL),
  ('Clopidogrel', '75 mg', 'tablet', 'oral', 'h', NULL),
  -- stomach
  ('Omeprazole', '20 mg', 'capsule', 'oral', 'h', NULL),
  ('Pantoprazole', '40 mg', 'tablet', 'oral', 'h', NULL),
  ('Rabeprazole', '20 mg', 'tablet', 'oral', 'h', NULL),
  ('Domperidone', '10 mg', 'tablet', 'oral', 'h', NULL),
  ('Ondansetron', '4 mg', 'tablet', 'oral', 'h', NULL),
  -- chest, steroids, nervous system, others
  ('Montelukast', '10 mg', 'tablet', 'oral', 'h', NULL),
  ('Prednisolone', '5 mg', 'tablet', 'oral', 'h', NULL),
  ('Prednisolone', '10 mg', 'tablet', 'oral', 'h', NULL),
  ('Escitalopram', '5 mg', 'tablet', 'oral', 'h', NULL),
  ('Escitalopram', '10 mg', 'tablet', 'oral', 'h', NULL),
  ('Sertraline', '50 mg', 'tablet', 'oral', 'h', NULL),
  ('Fluoxetine', '20 mg', 'capsule', 'oral', 'h', NULL),
  ('Amitriptyline', '10 mg', 'tablet', 'oral', 'h', NULL),
  ('Amitriptyline', '25 mg', 'tablet', 'oral', 'h', NULL),
  ('Levetiracetam', '500 mg', 'tablet', 'oral', 'h', NULL),
  ('Carbamazepine', '200 mg', 'tablet', 'oral', 'h', NULL),
  ('Allopurinol', '100 mg', 'tablet', 'oral', 'h', NULL),
  ('Tamsulosin', '0.4 mg', 'capsule', 'oral', 'h', NULL),
  ('Tranexamic acid', '500 mg', 'tablet', 'oral', 'h', NULL),
  -- infections
  ('Fluconazole', '150 mg', 'tablet', 'oral', 'h', NULL),
  ('Metronidazole', '400 mg', 'tablet', 'oral', 'h', NULL),
  ('Amoxicillin', '250 mg', 'capsule', 'oral', 'h', 'antibacterial'),
  ('Amoxicillin', '500 mg', 'capsule', 'oral', 'h', 'antibacterial'),
  ('Amoxicillin + Clavulanic acid', '500 mg + 125 mg', 'tablet', 'oral', 'h', 'antibacterial'),
  ('Azithromycin', '250 mg', 'tablet', 'oral', 'h', 'antibacterial'),
  ('Azithromycin', '500 mg', 'tablet', 'oral', 'h', 'antibacterial'),
  ('Cefalexin', '500 mg', 'capsule', 'oral', 'h', 'antibacterial'),
  ('Ciprofloxacin', '500 mg', 'tablet', 'oral', 'h', 'antibacterial'),
  ('Doxycycline', '100 mg', 'capsule', 'oral', 'h', 'antibacterial'),
  ('Nitrofurantoin', '100 mg', 'capsule', 'oral', 'h', 'antibacterial')
) AS v(generic_name, strength, form, route, schedule_class, therapeutic_class)
ON CONFLICT DO NOTHING;

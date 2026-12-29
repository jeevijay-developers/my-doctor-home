-- Guideline suggestions, part 1: the knowledge tables, the source import, the owner's review functions and the switches.
-- Additive only. No clinical content ships here: rows come from a licensed source file or are typed by the reviewer.
-- Checks: supabase/tests/erx-kb/01_framework.sql, 02_import.sql, 03_review.sql, 06_settings.sql
--
-- Rules:
--  * Every row and every term arrives disabled and unreviewed. Only the platform owner (has_role admin) approves,
--    enables or edits; superadmin team members with flags.view can look. Clinics read none of the knowledge tables.
--  * An approval belongs to exactly what was approved: when a release changes the medicine, the indication text or any
--    other source field, the row is switched off, its review is cleared and its version goes up. A changed medicine
--    also drops the reviewer's drug link, schedule and notes, because they were about the previous medicine.
--  * Import: (source, source_code) names a condition, so one condition_code must always carry one indication text. A
--    release that gives a code a second text has that row rejected (CONDITION_CONFLICT). A row without a code uses the
--    normalised indication text as its code.
--  * A rejected row does not count as listed: finish_kb_release retires (switches off) an existing row whose new
--    content could not be read. Nothing is ever deleted.
--  * "Listed" is judged per load (load_no), not per release label, so a corrected file may be loaded again under the
--    label of a finished release. An unfinished load goes on with the same file: finish it before loading a corrected one.
--  * Reviewer rows (origin 'reviewer') are never written or retired by an import.
SET LOCAL lock_timeout = '5s';

-- ---- term key ---------------------------------------------------------------------------------
-- What a diagnosis text is compared by: NFC, lower case, punctuation to spaces, one space between words. Apostrophes
-- and invisible joiners vanish without splitting the word. Only punctuation is listed, so letters and vowel signs of
-- every script (Devanagari included) stay, whatever the database locale is.
CREATE OR REPLACE FUNCTION public.kb_term_key(_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'public'
AS $$
  SELECT btrim(regexp_replace(
    regexp_replace(lower(normalize(COALESCE(_text, ''), NFC)), '[''`\u00b4\u02bc\u2018\u2019\u00ad\u200b-\u200f\u2060\ufeff]+', '', 'g'),
    '[\u0001-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u00a9\u00ab-\u00b1\u00b6-\u00b8\u00bb\u00bf\u00d7\u00f7\u0964\u0965\u0970\u1680\u2000-\u206f\u3000-\u3003]+',
    ' ', 'g'), ' ')
$$;

-- ---- tables -----------------------------------------------------------------------------------
-- Who publishes and under what licence.
CREATE TABLE public.kb_sources (
  code text PRIMARY KEY CHECK (code ~ '^[a-z0-9_]{2,40}$'),
  title text NOT NULL,
  publisher text NOT NULL,
  licence text NOT NULL,
  licence_url text,
  attribution text NOT NULL,           -- shown to doctors, next to the release
  homepage text,
  commercial_use_ok boolean NOT NULL,  -- information for the owner's legal check, not a gate
  notes text
);

-- Each loaded file. The row opens with the first batch, so the file hash is only required once it is finished.
CREATE TABLE public.kb_releases (
  source text NOT NULL REFERENCES public.kb_sources(code),
  release text NOT NULL CHECK (char_length(btrim(release)) BETWEEN 1 AND 60),
  load_no int NOT NULL DEFAULT 0,          -- counts the loads of this source; reopening a release takes the next number
  retrieved_on date NOT NULL,
  file_sha256 text CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  inserted int NOT NULL DEFAULT 0,
  updated int NOT NULL DEFAULT 0,
  unchanged int NOT NULL DEFAULT 0,
  retired int NOT NULL DEFAULT 0,
  notes text,
  PRIMARY KEY (source, release),
  CONSTRAINT kb_releases_finished_has_hash CHECK (finished_at IS NULL OR file_sha256 IS NOT NULL)
);

CREATE TABLE public.kb_conditions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL REFERENCES public.kb_sources(code),
  source_code text NOT NULL CHECK (char_length(source_code) BETWEEN 1 AND 200),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 200),
  icd11_code text CHECK (icd11_code IS NULL OR char_length(icd11_code) <= 40),  -- verbatim, reference only
  release text,                            -- last release that listed it; NULL when a reviewer added it
  load_no int,                             -- last load that listed it (kb_releases.load_no)
  is_active boolean NOT NULL DEFAULT true, -- false = no active recommendation is left after a release
  UNIQUE (source, source_code)
);

CREATE TABLE public.kb_condition_terms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condition_id uuid NOT NULL REFERENCES public.kb_conditions(id) ON DELETE CASCADE,
  term text NOT NULL CHECK (char_length(btrim(term)) BETWEEN 2 AND 120),
  term_key text NOT NULL CHECK (term_key <> ''),  -- kb_term_key(term), set by trigger
  lang text NOT NULL CHECK (lang IN ('en','hi','hi-Latn')),
  origin text NOT NULL CHECK (origin IN ('source','reviewer')),
  enabled boolean NOT NULL DEFAULT false,
  reviewed_by text,
  reviewed_on date,
  UNIQUE (condition_id, term_key),
  CONSTRAINT kb_condition_terms_enabled_reviewed
    CHECK (NOT enabled OR (reviewed_by IS NOT NULL AND reviewed_on IS NOT NULL))
);
CREATE INDEX idx_kb_terms_trgm ON public.kb_condition_terms USING gin (term_key extensions.gin_trgm_ops) WHERE enabled;

CREATE TABLE public.kb_recommendations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL REFERENCES public.kb_sources(code),
  source_ref text NOT NULL CHECK (char_length(source_ref) BETWEEN 1 AND 200),
  release text NOT NULL,                   -- last release that listed it; 'reviewer' for a reviewer row
  load_no int,                             -- last load that listed it (kb_releases.load_no); NULL for a reviewer row
  condition_id uuid NOT NULL REFERENCES public.kb_conditions(id),
  medicine text NOT NULL CHECK (char_length(medicine) BETWEEN 1 AND 160),  -- generic name as in the source
  generic_key text NOT NULL,               -- erx_ingredient_key(medicine), set by trigger
  atc_code text CHECK (char_length(atc_code) <= 40),
  list_type text CHECK (list_type IN ('core','complementary')),
  children_list boolean NOT NULL DEFAULT false,
  formulations text CHECK (char_length(formulations) <= 2000),
  restrictions text CHECK (char_length(restrictions) <= 500),
  aware_group text CHECK (aware_group IN ('access','watch','reserve')),
  citation text CHECK (char_length(citation) <= 300),
  origin text NOT NULL CHECK (origin IN ('import','reviewer')),
  drug_id uuid REFERENCES public.drug_master(id),
  -- The schedule as checked BY THE REVIEWER, never inferred. 'unchecked' blocks approval.
  reviewer_schedule text NOT NULL DEFAULT 'unchecked'
    CHECK (reviewer_schedule IN ('unchecked','none','h','h1','x','ndps','unknown')),
  india_note text CHECK (char_length(india_note) <= 500),
  enabled boolean NOT NULL DEFAULT false,
  reviewed_by text,
  reviewer_registration text,
  reviewed_on date,
  version int NOT NULL DEFAULT 1,
  is_active boolean NOT NULL DEFAULT true, -- false = missing from the latest release
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, source_ref),
  CONSTRAINT kb_recommendations_reviewer_cites CHECK (origin <> 'reviewer' OR citation IS NOT NULL),
  CONSTRAINT kb_recommendations_enabled_reviewed
    CHECK (NOT enabled OR (reviewed_by IS NOT NULL AND reviewed_on IS NOT NULL AND reviewer_schedule <> 'unchecked')),
  CONSTRAINT kb_recommendations_enabled_active CHECK (NOT enabled OR is_active)
);
CREATE INDEX idx_kb_recommendations_condition ON public.kb_recommendations (condition_id);

-- Append-only. A load from the command line has no signed-in person, so only its two actions may lack an actor.
CREATE TABLE public.kb_review_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor uuid,
  action text NOT NULL CHECK (action IN
    ('import','approve','unapprove','enable','disable','edit','term_add','term_approve','term_disable','release_change')),
  target_table text NOT NULL,
  target_id uuid NOT NULL,
  version int,
  before jsonb,
  after jsonb,
  at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kb_review_events_actor CHECK (actor IS NOT NULL OR action IN ('import','release_change','term_disable'))
);
CREATE INDEX idx_kb_review_events_target ON public.kb_review_events (target_id, id);

-- A clinic's own wording for a condition. Clinical text of that clinic: never global, not shown to superadmins.
CREATE TABLE public.kb_clinic_term_links (
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  term_key text NOT NULL CHECK (char_length(term_key) BETWEEN 2 AND 120),
  condition_id uuid NOT NULL REFERENCES public.kb_conditions(id) ON DELETE CASCADE,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (doctor_id, term_key)
);

-- Per-clinic opt-out. No row = on.
CREATE TABLE public.erx_clinic_prefs (
  doctor_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  kb_suggestions boolean NOT NULL DEFAULT true,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---- access: read-only through RLS, every write goes through the functions below -----------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['kb_sources','kb_releases','kb_conditions','kb_condition_terms','kb_recommendations',
                           'kb_review_events','kb_clinic_term_links','erx_clinic_prefs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    IF t LIKE 'kb\_%' AND t <> 'kb_clinic_term_links' THEN
      EXECUTE format($p$CREATE POLICY "Superadmins read" ON public.%I FOR SELECT TO authenticated
        USING (COALESCE((SELECT public.has_role((SELECT auth.uid()), 'admin')), false)
               OR COALESCE((SELECT public.sa_has_permission((SELECT auth.uid()), 'flags.view')), false))$p$, t);
    ELSIF t IN ('kb_clinic_term_links', 'erx_clinic_prefs') THEN
      EXECUTE format($p$CREATE POLICY "Clinic reads its own" ON public.%I FOR SELECT TO authenticated
        USING (doctor_id = COALESCE((SELECT public.staff_doctor_id((SELECT auth.uid()))), (SELECT auth.uid())))$p$, t);
    END IF;
  END LOOP;
END $$;
REVOKE UPDATE, DELETE, TRUNCATE ON public.kb_review_events FROM service_role;

-- ---- trigger-maintained columns ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kb_condition_terms_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  NEW.term_key := public.kb_term_key(NEW.term);
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_kb_condition_terms_before_write
  BEFORE INSERT OR UPDATE ON public.kb_condition_terms
  FOR EACH ROW EXECUTE FUNCTION public.kb_condition_terms_before_write();

CREATE OR REPLACE FUNCTION public.kb_recommendations_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  NEW.generic_key := public.erx_ingredient_key(NEW.medicine);
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_kb_recommendations_before_write
  BEFORE INSERT OR UPDATE ON public.kb_recommendations
  FOR EACH ROW EXECUTE FUNCTION public.kb_recommendations_before_write();
CREATE TRIGGER update_kb_recommendations_updated_at
  BEFORE UPDATE ON public.kb_recommendations
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ---- who may act (internal) --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kb_assert_can_review()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT COALESCE(public.has_role(auth.uid(), 'admin'), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

-- No JWT at all (command line, migrations), the service role, or the platform owner.
CREATE OR REPLACE FUNCTION public.kb_assert_can_import()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT COALESCE(auth.role() IS NULL OR auth.role() = 'service_role' OR public.has_role(auth.uid(), 'admin'), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

-- Records an action. What a person did is copied to the admin audit log; an import's per-row events are not.
CREATE OR REPLACE FUNCTION public.kb_log_event(
  _action text, _table text, _id uuid, _version int, _before jsonb, _after jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  INSERT INTO public.kb_review_events (actor, action, target_table, target_id, version, before, after)
  VALUES (auth.uid(), _action, _table, _id, _version, _before, _after);
  IF auth.uid() IS NOT NULL AND _action NOT IN ('import', 'release_change') THEN
    INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
    VALUES (auth.uid(), 'kb_' || _action, _table, _id,
            jsonb_build_object('version', _version, 'before', _before, 'after', _after));
  END IF;
END;
$$;

-- ---- import -----------------------------------------------------------------------------------
-- Why a source row cannot be stored, or NULL. Keys that are not source fields are ignored.
CREATE OR REPLACE FUNCTION public.kb_import_row_error(_r jsonb)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $$
DECLARE
  f record;
  v_len int;
BEGIN
  IF jsonb_typeof(_r) IS DISTINCT FROM 'object' THEN RETURN 'ROW_INVALID'; END IF;
  FOR f IN SELECT * FROM (VALUES
    ('source_ref', 200, true), ('condition_label', 200, true), ('medicine', 160, true), ('condition_code', 200, false),
    ('icd11_code', 40, false), ('atc_code', 40, false), ('formulations', 2000, false), ('restrictions', 500, false),
    ('list_type', 40, false), ('aware_group', 40, false)) AS v(name, max_len, required) LOOP
    IF COALESCE(jsonb_typeof(_r->f.name), 'null') NOT IN ('null', 'string') THEN RETURN upper(f.name); END IF;
    v_len := char_length(btrim(COALESCE(_r->>f.name, '')));
    IF v_len > f.max_len OR (f.required AND v_len = 0) THEN RETURN upper(f.name); END IF;
  END LOOP;
  IF public.kb_term_key(_r->>'condition_label') = '' THEN RETURN 'CONDITION_LABEL'; END IF;
  IF COALESCE(NULLIF(btrim(_r->>'list_type'), ''), 'core') NOT IN ('core', 'complementary') THEN RETURN 'LIST_TYPE'; END IF;
  IF COALESCE(NULLIF(btrim(_r->>'aware_group'), ''), 'access') NOT IN ('access', 'watch', 'reserve') THEN RETURN 'AWARE_GROUP'; END IF;
  IF COALESCE(jsonb_typeof(_r->'children_list'), 'null') NOT IN ('null', 'boolean') THEN RETURN 'CHILDREN_LIST'; END IF;
  RETURN NULL;
END;
$$;

-- Offers the condition's own label as a (disabled, unreviewed) search term. A label too long or too short to be a term
-- is left out: the reviewer adds shorter wording.
CREATE OR REPLACE FUNCTION public.kb_add_source_term(_condition_id uuid, _label text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  INSERT INTO public.kb_condition_terms AS t (condition_id, term, term_key, lang, origin)
  SELECT _condition_id, _label, public.kb_term_key(_label), 'en', 'source'
   WHERE char_length(_label) BETWEEN 2 AND 120
  ON CONFLICT (condition_id, term_key) DO UPDATE SET term = EXCLUDED.term
    WHERE t.origin = 'source' AND t.term <> EXCLUDED.term
$$;

-- Answer: {inserted, updated, unchanged, rejected: [{source_ref, reason}]}. At most 1,000 rows.
CREATE OR REPLACE FUNCTION public.import_kb_batch(_source text, _release text, _rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_release text := btrim(COALESCE(_release, ''));
  v_load int;
  r jsonb;
  v_ref text; v_reason text; v_label text; v_code text; v_icd text;
  v_medicine text; v_atc text; v_list text; v_formulations text; v_restrictions text; v_aware text;
  v_children boolean;
  v_cond public.kb_conditions;
  v_cond_exists boolean;
  v_cond_changed boolean;
  v_changed_conditions uuid[] := '{}';
  v_seen text[] := '{}';
  v_old public.kb_recommendations;
  v_new public.kb_recommendations;
  v_term public.kb_condition_terms;
  v_inserted int := 0;
  v_updated int := 0;
  v_unchanged int := 0;
  v_rejected jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.kb_assert_can_import();
  IF NOT EXISTS (SELECT 1 FROM public.kb_sources s WHERE s.code = _source) THEN
    RAISE EXCEPTION 'SOURCE_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  -- 'reviewer' is the release of rows typed by the reviewer.
  IF char_length(v_release) NOT BETWEEN 1 AND 60 OR v_release = 'reviewer' OR jsonb_typeof(_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_array_length(_rows) > 1000 THEN
    RAISE EXCEPTION 'TOO_MANY_ROWS' USING ERRCODE = 'check_violation';
  END IF;
  -- One import of a source at a time.
  PERFORM pg_advisory_xact_lock(hashtextextended('import_kb:' || _source, 0));

  -- Loading a finished release again reopens it as a new load and starts its counts afresh.
  INSERT INTO public.kb_releases AS k (source, release, load_no, retrieved_on)
  VALUES (_source, v_release, (SELECT COALESCE(max(x.load_no), 0) + 1 FROM public.kb_releases x WHERE x.source = _source),
          (now() AT TIME ZONE 'Asia/Kolkata')::date)
  ON CONFLICT (source, release) DO UPDATE
    SET finished_at = NULL, started_at = now(), retrieved_on = EXCLUDED.retrieved_on, load_no = EXCLUDED.load_no,
        inserted = 0, updated = 0, unchanged = 0, retired = 0
    WHERE k.finished_at IS NOT NULL;
  SELECT k.load_no INTO v_load FROM public.kb_releases k WHERE k.source = _source AND k.release = v_release;

  FOR r IN SELECT e.value FROM jsonb_array_elements(_rows) WITH ORDINALITY AS e ORDER BY e.ordinality LOOP
    v_ref := CASE WHEN jsonb_typeof(r) = 'object' AND jsonb_typeof(r->'source_ref') = 'string'
                  THEN NULLIF(left(btrim(r->>'source_ref'), 200), '') END;
    v_reason := public.kb_import_row_error(r);
    IF v_reason IS NULL AND v_ref = ANY (v_seen) THEN v_reason := 'DUPLICATE_REF'; END IF;
    IF v_reason IS NULL AND EXISTS (SELECT 1 FROM public.kb_recommendations k
         WHERE k.source = _source AND k.source_ref = v_ref AND k.origin <> 'import') THEN
      v_reason := 'SOURCE_REF_TAKEN';
    END IF;

    IF v_reason IS NULL THEN
      v_label := btrim(regexp_replace(r->>'condition_label', '\s+', ' ', 'g'));
      v_code := COALESCE(NULLIF(btrim(r->>'condition_code'), ''), left(public.kb_term_key(v_label), 200));
      v_icd := NULLIF(btrim(r->>'icd11_code'), '');
      SELECT * INTO v_cond FROM public.kb_conditions c WHERE c.source = _source AND c.source_code = v_code FOR UPDATE;
      v_cond_exists := FOUND;
      -- A code that was missing before, or is missing now, is no change of the indication.
      v_cond_changed := v_cond_exists AND (v_cond.label <> v_label OR COALESCE(v_cond.icd11_code <> v_icd, false));
      IF v_cond_changed AND v_cond.load_no = v_load THEN v_reason := 'CONDITION_CONFLICT'; END IF;
    END IF;

    IF v_reason IS NOT NULL THEN
      v_rejected := v_rejected || jsonb_build_object('source_ref', v_ref, 'reason', v_reason);
      CONTINUE;
    END IF;
    v_seen := v_seen || v_ref;

    IF NOT v_cond_exists THEN
      INSERT INTO public.kb_conditions (source, source_code, label, icd11_code, release, load_no)
      VALUES (_source, v_code, v_label, v_icd, v_release, v_load)
      RETURNING * INTO v_cond;
      PERFORM public.kb_add_source_term(v_cond.id, v_label);
    ELSE
      IF v_cond_changed THEN
        v_changed_conditions := v_changed_conditions || v_cond.id;
        -- Everything approved for this condition was approved for the previous text, reviewer rows included.
        FOR v_old IN SELECT * FROM public.kb_recommendations k WHERE k.condition_id = v_cond.id ORDER BY k.id FOR UPDATE LOOP
          UPDATE public.kb_recommendations k
             SET enabled = false, reviewed_by = NULL, reviewer_registration = NULL, reviewed_on = NULL, version = k.version + 1
           WHERE k.id = v_old.id RETURNING * INTO v_new;
          PERFORM public.kb_log_event('release_change', 'kb_recommendations', v_new.id, v_new.version,
            to_jsonb(v_old) || jsonb_build_object('condition_label', v_cond.label, 'icd11_code', v_cond.icd11_code),
            to_jsonb(v_new) || jsonb_build_object('condition_label', v_label, 'icd11_code', COALESCE(v_icd, v_cond.icd11_code)));
        END LOOP;
        -- So were its names: a reviewer's synonym may not fit the new text.
        IF v_cond.label <> v_label THEN
          FOR v_term IN SELECT * FROM public.kb_condition_terms t
                         WHERE t.condition_id = v_cond.id AND t.reviewed_by IS NOT NULL ORDER BY t.id FOR UPDATE LOOP
            UPDATE public.kb_condition_terms SET enabled = false, reviewed_by = NULL, reviewed_on = NULL WHERE id = v_term.id;
            PERFORM public.kb_log_event('term_disable', 'kb_condition_terms', v_term.id, NULL, to_jsonb(v_term),
              (SELECT to_jsonb(t) FROM public.kb_condition_terms t WHERE t.id = v_term.id));
          END LOOP;
          PERFORM public.kb_add_source_term(v_cond.id, v_label);
        END IF;
      END IF;
      UPDATE public.kb_conditions c
         SET label = v_label, icd11_code = COALESCE(v_icd, c.icd11_code), release = v_release, load_no = v_load, is_active = true
       WHERE c.id = v_cond.id
         AND (c.label, c.icd11_code, c.release, c.load_no, c.is_active)
             IS DISTINCT FROM (v_label, COALESCE(v_icd, c.icd11_code), v_release, v_load, true);
    END IF;

    v_medicine := btrim(regexp_replace(r->>'medicine', '\s+', ' ', 'g'));
    v_atc := NULLIF(btrim(r->>'atc_code'), '');
    v_list := NULLIF(btrim(r->>'list_type'), '');
    v_children := COALESCE((r->>'children_list')::boolean, false);
    v_formulations := NULLIF(btrim(r->>'formulations'), '');
    v_restrictions := NULLIF(btrim(r->>'restrictions'), '');
    v_aware := NULLIF(btrim(r->>'aware_group'), '');

    SELECT * INTO v_old FROM public.kb_recommendations k WHERE k.source = _source AND k.source_ref = v_ref FOR UPDATE;
    IF NOT FOUND THEN
      INSERT INTO public.kb_recommendations (source, source_ref, release, load_no, condition_id, medicine, generic_key, atc_code,
        list_type, children_list, formulations, restrictions, aware_group, origin)
      VALUES (_source, v_ref, v_release, v_load, v_cond.id, v_medicine, '', v_atc,
        v_list, v_children, v_formulations, v_restrictions, v_aware, 'import')
      RETURNING * INTO v_new;
      PERFORM public.kb_log_event('import', 'kb_recommendations', v_new.id, v_new.version, NULL, to_jsonb(v_new));
      v_inserted := v_inserted + 1;
    ELSIF (v_old.condition_id, v_old.medicine, v_old.atc_code, v_old.list_type, v_old.children_list, v_old.formulations,
           v_old.restrictions, v_old.aware_group)
          IS DISTINCT FROM (v_cond.id, v_medicine, v_atc, v_list, v_children, v_formulations, v_restrictions, v_aware) THEN
      UPDATE public.kb_recommendations k
         SET release = v_release, load_no = v_load, condition_id = v_cond.id, medicine = v_medicine, atc_code = v_atc, list_type = v_list,
             children_list = v_children, formulations = v_formulations, restrictions = v_restrictions, aware_group = v_aware,
             drug_id = CASE WHEN k.medicine = v_medicine THEN k.drug_id END,
             reviewer_schedule = CASE WHEN k.medicine = v_medicine THEN k.reviewer_schedule ELSE 'unchecked' END,
             india_note = CASE WHEN k.medicine = v_medicine THEN k.india_note END,
             citation = CASE WHEN k.medicine = v_medicine THEN k.citation END,
             enabled = false, reviewed_by = NULL, reviewer_registration = NULL, reviewed_on = NULL,
             version = k.version + 1, is_active = true
       WHERE k.id = v_old.id RETURNING * INTO v_new;
      PERFORM public.kb_log_event('release_change', 'kb_recommendations', v_new.id, v_new.version, to_jsonb(v_old), to_jsonb(v_new));
      v_updated := v_updated + 1;
    ELSE
      UPDATE public.kb_recommendations k SET release = v_release, load_no = v_load, is_active = true
       WHERE k.id = v_old.id AND (k.release <> v_release OR k.load_no IS DISTINCT FROM v_load OR NOT k.is_active);
      -- Its condition changed in this call: the row did lose its approval above.
      IF v_cond.id = ANY (v_changed_conditions) THEN v_updated := v_updated + 1; ELSE v_unchanged := v_unchanged + 1; END IF;
    END IF;
  END LOOP;

  UPDATE public.kb_releases k
     SET inserted = k.inserted + v_inserted, updated = k.updated + v_updated, unchanged = k.unchanged + v_unchanged
   WHERE k.source = _source AND k.release = v_release;
  RETURN jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'unchanged', v_unchanged, 'rejected', v_rejected);
END;
$$;

-- Closes a release: imported rows its latest load did not list are switched off and marked inactive, never deleted. A review stays on
-- a retired row, so a row that comes back unchanged only has to be enabled again.
CREATE OR REPLACE FUNCTION public.finish_kb_release(_source text, _release text, _sha text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_release text := btrim(COALESCE(_release, ''));
  v_sha text := lower(btrim(COALESCE(_sha, '')));
  v_old public.kb_recommendations;
  v_new public.kb_recommendations;
  v_rel public.kb_releases;
  v_retired int := 0;
BEGIN
  PERFORM public.kb_assert_can_import();
  IF v_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('import_kb:' || COALESCE(_source, ''), 0));
  -- A mistyped release, or one with nothing in it, would otherwise retire the whole source.
  SELECT * INTO v_rel FROM public.kb_releases k WHERE k.source = _source AND k.release = v_release;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RELEASE_UNKNOWN' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.kb_recommendations k
                  WHERE k.source = _source AND k.origin = 'import' AND k.is_active AND k.load_no = v_rel.load_no) THEN
    RAISE EXCEPTION 'RELEASE_EMPTY' USING ERRCODE = 'check_violation';
  END IF;

  FOR v_old IN SELECT * FROM public.kb_recommendations k
                WHERE k.source = _source AND k.origin = 'import' AND k.is_active AND COALESCE(k.load_no, 0) < v_rel.load_no
                ORDER BY k.id FOR UPDATE LOOP
    UPDATE public.kb_recommendations SET is_active = false, enabled = false WHERE id = v_old.id RETURNING * INTO v_new;
    PERFORM public.kb_log_event('release_change', 'kb_recommendations', v_new.id, v_new.version, to_jsonb(v_old), to_jsonb(v_new));
    v_retired := v_retired + 1;
  END LOOP;
  UPDATE public.kb_conditions c SET is_active = false
   WHERE c.source = _source AND c.release IS NOT NULL AND c.is_active
     AND NOT EXISTS (SELECT 1 FROM public.kb_recommendations k WHERE k.condition_id = c.id AND k.is_active);

  UPDATE public.kb_releases k
     SET finished_at = now(), file_sha256 = v_sha, retired = k.retired + v_retired
   WHERE k.source = _source AND k.release = v_release RETURNING * INTO v_rel;
  RETURN jsonb_build_object('inserted', v_rel.inserted, 'updated', v_rel.updated, 'unchanged', v_rel.unchanged,
                            'retired', v_retired);
END;
$$;

-- ---- review: conditions and rows ---------------------------------------------------------------
-- A condition for India-only rows, under a source the reviewer cites. Never under the WHO list: that would present the
-- reviewer's wording as WHO's.
CREATE OR REPLACE FUNCTION public.kb_add_condition(_source text, _label text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_label text := btrim(regexp_replace(COALESCE(_label, ''), '\s+', ' ', 'g'));
  v_cond public.kb_conditions;
BEGIN
  PERFORM public.kb_assert_can_review();
  IF _source = 'who_eeml' OR NOT EXISTS (SELECT 1 FROM public.kb_sources s WHERE s.code = _source) THEN
    RAISE EXCEPTION 'SOURCE_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  -- 120 = the longest term, so the label can also be searched.
  IF char_length(v_label) NOT BETWEEN 2 AND 120 OR public.kb_term_key(v_label) = '' THEN
    RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.kb_conditions (source, source_code, label)
  VALUES (_source, left(public.kb_term_key(v_label), 200), v_label)
  ON CONFLICT (source, source_code) DO NOTHING
  RETURNING * INTO v_cond;
  IF v_cond.id IS NULL THEN
    RAISE EXCEPTION 'DUPLICATE_CONDITION' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM public.kb_log_event('edit', 'kb_conditions', v_cond.id, NULL, NULL, to_jsonb(v_cond));
  PERFORM public.kb_add_term(v_cond.id, v_label, CASE WHEN v_label ~ '[\u0900-\u097f]' THEN 'hi' ELSE 'en' END);
  RETURN v_cond.id;
END;
$$;

-- _id NULL creates a reviewer row: source, condition_id, medicine and citation are required. With an _id only drug_id,
-- reviewer_schedule, india_note and citation can change; source fields are read-only. Unknown keys are refused. Any real
-- change clears the approval, switches the row off and bumps its version.
CREATE OR REPLACE FUNCTION public.kb_save_recommendation(_id uuid, _patch jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_edit constant text[] := ARRAY['drug_id', 'reviewer_schedule', 'india_note', 'citation'];
  v_create constant text[] := ARRAY['source', 'condition_id', 'medicine'];
  v_uuid constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
  v_old public.kb_recommendations;
  v_new public.kb_recommendations;
BEGIN
  PERFORM public.kb_assert_can_review();
  IF jsonb_typeof(_patch) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  IF (_patch - (CASE WHEN _id IS NULL THEN v_edit || v_create ELSE v_edit END)) <> '{}'::jsonb
     OR EXISTS (SELECT 1 FROM jsonb_each(_patch) AS e WHERE jsonb_typeof(e.value) NOT IN ('string', 'null'))
     OR COALESCE(_patch->>'drug_id' !~* v_uuid, false) OR COALESCE(_patch->>'condition_id' !~* v_uuid, false)
     OR char_length(btrim(_patch->>'india_note')) > 500 OR char_length(btrim(_patch->>'citation')) > 300 THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;

  IF _id IS NOT NULL THEN
    SELECT * INTO v_old FROM public.kb_recommendations k WHERE k.id = _id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ROW_NOT_FOUND' USING ERRCODE = 'check_violation';
    END IF;
    v_new := v_old;
  ELSE
    v_new.origin := 'reviewer';
    v_new.reviewer_schedule := 'unchecked';
  END IF;
  IF _patch ? 'drug_id' THEN v_new.drug_id := (_patch->>'drug_id')::uuid; END IF;
  IF _patch ? 'reviewer_schedule' THEN v_new.reviewer_schedule := _patch->>'reviewer_schedule'; END IF;
  IF _patch ? 'india_note' THEN v_new.india_note := NULLIF(btrim(_patch->>'india_note'), ''); END IF;
  IF _patch ? 'citation' THEN v_new.citation := NULLIF(btrim(_patch->>'citation'), ''); END IF;

  IF COALESCE(v_new.reviewer_schedule NOT IN ('unchecked','none','h','h1','x','ndps','unknown'), true) THEN
    RAISE EXCEPTION 'INVALID_SCHEDULE' USING ERRCODE = 'check_violation';
  END IF;
  IF v_new.origin = 'reviewer' AND v_new.citation IS NULL THEN
    RAISE EXCEPTION 'CITATION_REQUIRED' USING ERRCODE = 'check_violation';
  END IF;
  -- Generic rows only: a suggestion must never lead to one brand.
  IF v_new.drug_id IS NOT NULL AND v_new.drug_id IS DISTINCT FROM v_old.drug_id
     AND NOT EXISTS (SELECT 1 FROM public.drug_master m WHERE m.id = v_new.drug_id AND m.brand_name IS NULL AND m.is_active) THEN
    RAISE EXCEPTION 'DRUG_INVALID' USING ERRCODE = 'check_violation';
  END IF;

  IF _id IS NULL THEN
    v_new.source := _patch->>'source';
    v_new.condition_id := (_patch->>'condition_id')::uuid;
    v_new.medicine := btrim(regexp_replace(COALESCE(_patch->>'medicine', ''), '\s+', ' ', 'g'));
    IF v_new.source = 'who_eeml' OR NOT EXISTS (SELECT 1 FROM public.kb_sources s WHERE s.code = v_new.source) THEN
      RAISE EXCEPTION 'SOURCE_INVALID' USING ERRCODE = 'check_violation';
    END IF;
    IF char_length(v_new.medicine) NOT BETWEEN 1 AND 160 THEN
      RAISE EXCEPTION 'INVALID_MEDICINE' USING ERRCODE = 'check_violation';
    END IF;
    UPDATE public.kb_conditions SET is_active = true WHERE id = v_new.condition_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'CONDITION_NOT_FOUND' USING ERRCODE = 'check_violation';
    END IF;
    -- The reference is built from what makes the row unique, so the same row cannot be added twice.
    INSERT INTO public.kb_recommendations (source, source_ref, release, condition_id, medicine, generic_key, citation, origin,
      drug_id, reviewer_schedule, india_note)
    VALUES (v_new.source,
      'r:' || md5(v_new.condition_id || '|' || public.erx_ingredient_key(v_new.medicine) || '|' || public.kb_term_key(v_new.citation)),
      'reviewer', v_new.condition_id, v_new.medicine, '', v_new.citation, 'reviewer',
      v_new.drug_id, v_new.reviewer_schedule, v_new.india_note)
    ON CONFLICT (source, source_ref) DO NOTHING
    RETURNING * INTO v_new;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'DUPLICATE_ROW' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM public.kb_log_event('edit', 'kb_recommendations', v_new.id, v_new.version, NULL, to_jsonb(v_new));
    RETURN v_new.id;
  END IF;

  IF (v_old.drug_id, v_old.reviewer_schedule, v_old.india_note, v_old.citation)
     IS DISTINCT FROM (v_new.drug_id, v_new.reviewer_schedule, v_new.india_note, v_new.citation) THEN
    UPDATE public.kb_recommendations k
       SET drug_id = v_new.drug_id, reviewer_schedule = v_new.reviewer_schedule, india_note = v_new.india_note,
           citation = v_new.citation, enabled = false, reviewed_by = NULL, reviewer_registration = NULL,
           reviewed_on = NULL, version = k.version + 1
     WHERE k.id = _id RETURNING * INTO v_new;
    PERFORM public.kb_log_event('edit', 'kb_recommendations', _id, v_new.version, to_jsonb(v_old), to_jsonb(v_new));
  END IF;
  RETURN _id;
END;
$$;

-- _version is the version the reviewer had on screen. Approving never enables.
CREATE OR REPLACE FUNCTION public.kb_approve_recommendation(
  _id uuid, _reviewer text, _registration text, _on date, _version int)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_reviewer text := btrim(COALESCE(_reviewer, ''));
  v_registration text := NULLIF(btrim(_registration), '');
  v_old public.kb_recommendations;
  v_new public.kb_recommendations;
BEGIN
  PERFORM public.kb_assert_can_review();
  IF char_length(v_reviewer) NOT BETWEEN 1 AND 120 OR char_length(v_registration) > 60
     OR _on IS NULL OR _on > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'INVALID_REVIEW' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO v_old FROM public.kb_recommendations k WHERE k.id = _id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROW_NOT_FOUND' USING ERRCODE = 'check_violation';
  END IF;
  IF v_old.version IS DISTINCT FROM _version THEN
    RAISE EXCEPTION 'STALE' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT v_old.is_active THEN
    RAISE EXCEPTION 'ROW_RETIRED' USING ERRCODE = 'check_violation';
  END IF;
  IF v_old.reviewer_schedule = 'unchecked' THEN
    RAISE EXCEPTION 'SCHEDULE_UNCHECKED' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.kb_recommendations
     SET reviewed_by = v_reviewer, reviewer_registration = v_registration, reviewed_on = _on
   WHERE id = _id RETURNING * INTO v_new;
  PERFORM public.kb_log_event('approve', 'kb_recommendations', _id, v_new.version, to_jsonb(v_old), to_jsonb(v_new));
END;
$$;

CREATE OR REPLACE FUNCTION public.kb_set_recommendation_enabled(_id uuid, _enabled boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_old public.kb_recommendations;
  v_new public.kb_recommendations;
BEGIN
  PERFORM public.kb_assert_can_review();
  IF _enabled IS NULL THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO v_old FROM public.kb_recommendations k WHERE k.id = _id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROW_NOT_FOUND' USING ERRCODE = 'check_violation';
  END IF;
  IF v_old.enabled = _enabled THEN RETURN; END IF;
  IF _enabled AND NOT v_old.is_active THEN
    RAISE EXCEPTION 'ROW_RETIRED' USING ERRCODE = 'check_violation';
  END IF;
  IF _enabled AND (v_old.reviewed_by IS NULL OR v_old.reviewed_on IS NULL OR v_old.reviewer_schedule = 'unchecked') THEN
    RAISE EXCEPTION 'REVIEW_REQUIRED' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.kb_recommendations SET enabled = _enabled WHERE id = _id RETURNING * INTO v_new;
  PERFORM public.kb_log_event(CASE WHEN _enabled THEN 'enable' ELSE 'disable' END, 'kb_recommendations', _id, v_new.version,
    to_jsonb(v_old), to_jsonb(v_new));
END;
$$;

-- ---- review: terms ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kb_add_term(_condition_id uuid, _term text, _lang text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_text text := btrim(regexp_replace(COALESCE(_term, ''), '\s+', ' ', 'g'));
  v_term public.kb_condition_terms;
BEGIN
  PERFORM public.kb_assert_can_review();
  IF char_length(v_text) NOT BETWEEN 2 AND 120 OR public.kb_term_key(v_text) = '' THEN
    RAISE EXCEPTION 'INVALID_TERM' USING ERRCODE = 'check_violation';
  END IF;
  IF COALESCE(_lang NOT IN ('en', 'hi', 'hi-Latn'), true) THEN
    RAISE EXCEPTION 'INVALID_LANG' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.kb_conditions c WHERE c.id = _condition_id) THEN
    RAISE EXCEPTION 'CONDITION_NOT_FOUND' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.kb_condition_terms (condition_id, term, term_key, lang, origin)
  VALUES (_condition_id, v_text, public.kb_term_key(v_text), _lang, 'reviewer')
  ON CONFLICT (condition_id, term_key) DO NOTHING
  RETURNING * INTO v_term;
  IF v_term.id IS NULL THEN
    RAISE EXCEPTION 'DUPLICATE_TERM' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM public.kb_log_event('term_add', 'kb_condition_terms', v_term.id, NULL, NULL, to_jsonb(v_term));
  RETURN v_term.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.kb_approve_term(_id uuid, _reviewer text, _on date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_reviewer text := btrim(COALESCE(_reviewer, ''));
  v_old public.kb_condition_terms;
  v_new public.kb_condition_terms;
BEGIN
  PERFORM public.kb_assert_can_review();
  IF char_length(v_reviewer) NOT BETWEEN 1 AND 120
     OR _on IS NULL OR _on > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'INVALID_REVIEW' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO v_old FROM public.kb_condition_terms t WHERE t.id = _id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TERM_NOT_FOUND' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.kb_condition_terms SET reviewed_by = v_reviewer, reviewed_on = _on WHERE id = _id RETURNING * INTO v_new;
  PERFORM public.kb_log_event('term_approve', 'kb_condition_terms', _id, NULL, to_jsonb(v_old), to_jsonb(v_new));
END;
$$;

CREATE OR REPLACE FUNCTION public.kb_set_term_enabled(_id uuid, _enabled boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_old public.kb_condition_terms;
  v_new public.kb_condition_terms;
BEGIN
  PERFORM public.kb_assert_can_review();
  IF _enabled IS NULL THEN
    RAISE EXCEPTION 'PAYLOAD_INVALID' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO v_old FROM public.kb_condition_terms t WHERE t.id = _id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TERM_NOT_FOUND' USING ERRCODE = 'check_violation';
  END IF;
  IF v_old.enabled = _enabled THEN RETURN; END IF;
  IF _enabled AND (v_old.reviewed_by IS NULL OR v_old.reviewed_on IS NULL) THEN
    RAISE EXCEPTION 'REVIEW_REQUIRED' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.kb_condition_terms SET enabled = _enabled WHERE id = _id RETURNING * INTO v_new;
  PERFORM public.kb_log_event(CASE WHEN _enabled THEN 'enable' ELSE 'term_disable' END, 'kb_condition_terms', _id, NULL,
    to_jsonb(v_old), to_jsonb(v_new));
END;
$$;

-- ---- the reviewer's drug picker ----------------------------------------------------------------
-- Generic-only rows of the drug list (search_drug_master is for clinics and refuses the platform owner).
CREATE OR REPLACE FUNCTION public.kb_search_generic_drugs(_query text)
RETURNS TABLE(id uuid, generic_name text, strength text, form text, schedule_class text, schedule_known boolean, source text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_query text := left(COALESCE(_query, ''), 160);
  -- Both hold only a-z, 0-9 (and spaces), so they are safe inside LIKE patterns.
  v_key text := public.pharmacy_text_key(v_query);
  v_tokens text[] := string_to_array(public.pharmacy_search_text(v_query, '', '', ''), ' ');
  v_longest text;
BEGIN
  PERFORM public.kb_assert_can_review();
  IF length(v_key) < 2 THEN RETURN; END IF;
  -- The longest word is matched on its own so the trigram index can be used.
  SELECT t INTO v_longest FROM unnest(v_tokens) AS t ORDER BY length(t) DESC LIMIT 1;
  RETURN QUERY
  SELECT m.id, m.generic_name, m.strength, m.form, m.schedule_class, m.schedule_known, m.source
    FROM public.drug_master m
   WHERE m.is_active AND m.brand_name IS NULL
     AND m.search_text LIKE '%' || v_longest || '%'
     AND NOT EXISTS (SELECT 1 FROM unnest(v_tokens) AS t WHERE m.search_text NOT LIKE '%' || t || '%')
   ORDER BY (public.pharmacy_text_key(m.generic_name) = v_key) DESC,
            (public.pharmacy_text_key(m.generic_name) LIKE v_key || '%') DESC,
            m.generic_popularity DESC, m.generic_name, m.strength NULLS FIRST, m.form, m.id
   LIMIT 25;
END;
$$;

-- ---- switches ---------------------------------------------------------------------------------
INSERT INTO public.features (key, label, description, default_min_tier, sort_order, is_active, is_requestable)
VALUES ('erx_kb', 'Guideline suggestions',
        'Medicines listed in reviewed public guidelines for the diagnosis you type, as an aid only.',
        'pro', 8, true, false)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.platform_settings (key, value) VALUES
  ('erx_kb_suggestions_enabled', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Smart prescribing is on for the clinic, the feature is not blocked for it, the platform switch is on or the clinic is
-- a pilot, and the clinic has not opted out.
CREATE OR REPLACE FUNCTION public.clinic_kb_suggestions_enabled(_doctor uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(
    public.clinic_erx_enabled(_doctor)
    AND public.doctor_has_feature(_doctor, 'erx_kb')
    AND (
      EXISTS (SELECT 1 FROM public.platform_settings WHERE key = 'erx_kb_suggestions_enabled' AND value = 'true'::jsonb)
      OR EXISTS (SELECT 1 FROM public.doctor_feature_overrides o
                  WHERE o.doctor_id = _doctor AND o.feature_key = 'erx_kb' AND o.enabled
                    AND (o.expires_at IS NULL OR o.expires_at > now()))
    )
    AND COALESCE((SELECT p.kb_suggestions FROM public.erx_clinic_prefs p WHERE p.doctor_id = _doctor), true),
    false)
$$;

-- Every write path to the switch is audited (same as audit_erx_setting).
CREATE OR REPLACE FUNCTION public.audit_erx_kb_setting()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_key   text := CASE WHEN TG_OP = 'DELETE' THEN OLD.key ELSE NEW.key END;
  v_old   jsonb := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.value END;
  v_new   jsonb := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE NEW.value END;
  v_actor uuid;
BEGIN
  -- AFTER trigger: the return value is ignored.
  IF v_key IS DISTINCT FROM 'erx_kb_suggestions_enabled' OR v_old IS NOT DISTINCT FROM v_new THEN
    RETURN NULL;
  END IF;
  SELECT id INTO v_actor FROM auth.users WHERE id = auth.uid();
  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (v_actor, 'platform_setting_changed', 'platform_settings', NULL,
          jsonb_build_object('key', v_key, 'old', v_old, 'new', v_new));
  RETURN NULL;
END;
$$;
CREATE TRIGGER trg_audit_erx_kb_setting
  AFTER INSERT OR UPDATE OR DELETE ON public.platform_settings
  FOR EACH ROW EXECUTE FUNCTION public.audit_erx_kb_setting();

-- Team members with flags.manage may write platform_settings directly ("Team can manage platform_settings"). This one
-- switch is the owner's alone, so it is taken out of that policy; every other key is unaffected.
CREATE POLICY "Only the owner adds the guideline switch" ON public.platform_settings AS RESTRICTIVE
  FOR INSERT TO authenticated
  WITH CHECK (key <> 'erx_kb_suggestions_enabled' OR COALESCE((SELECT public.has_role((SELECT auth.uid()), 'admin')), false));
CREATE POLICY "Only the owner changes the guideline switch" ON public.platform_settings AS RESTRICTIVE
  FOR UPDATE TO authenticated
  USING (key <> 'erx_kb_suggestions_enabled' OR COALESCE((SELECT public.has_role((SELECT auth.uid()), 'admin')), false))
  WITH CHECK (key <> 'erx_kb_suggestions_enabled' OR COALESCE((SELECT public.has_role((SELECT auth.uid()), 'admin')), false));
CREATE POLICY "Only the owner removes the guideline switch" ON public.platform_settings AS RESTRICTIVE
  FOR DELETE TO authenticated
  USING (key <> 'erx_kb_suggestions_enabled' OR COALESCE((SELECT public.has_role((SELECT auth.uid()), 'admin')), false));

CREATE OR REPLACE FUNCTION public.set_erx_kb_settings(_changes jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT COALESCE(public.has_role(auth.uid(), 'admin'), false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  IF jsonb_typeof(_changes) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_VALUE');
  END IF;
  IF (_changes - 'erx_kb_suggestions_enabled') <> '{}'::jsonb
     OR jsonb_typeof(_changes->'erx_kb_suggestions_enabled') IS DISTINCT FROM 'boolean' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_VALUE');
  END IF;
  INSERT INTO public.platform_settings AS s (key, value, updated_at)
  VALUES ('erx_kb_suggestions_enabled', _changes->'erx_kb_suggestions_enabled', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
   WHERE s.value IS DISTINCT FROM EXCLUDED.value;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- The clinic's own opt-out. The clinic is the caller: only its owner has a profile.
CREATE OR REPLACE FUNCTION public.set_erx_clinic_prefs(_kb_suggestions boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF public.staff_doctor_id(v_uid) IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'check_violation';
  END IF;
  IF _kb_suggestions IS NULL THEN
    RAISE EXCEPTION 'INVALID_VALUE' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.erx_clinic_prefs (doctor_id, kb_suggestions, updated_by)
  VALUES (v_uid, _kb_suggestions, v_uid)
  ON CONFLICT (doctor_id) DO UPDATE
    SET kb_suggestions = EXCLUDED.kb_suggestions, updated_by = EXCLUDED.updated_by, updated_at = now();
END;
$$;

-- ---- sources ----------------------------------------------------------------------------------
INSERT INTO public.kb_sources (code, title, publisher, licence, licence_url, attribution, homepage, commercial_use_ok, notes) VALUES
  ('who_eeml', 'WHO electronic Essential Medicines List (eEML)', 'World Health Organization', 'CC BY 3.0 IGO',
   'https://creativecommons.org/licenses/by/3.0/igo/',
   'WHO electronic Essential Medicines List (eEML), World Health Organization. Licence: CC BY 3.0 IGO.',
   'https://list.essentialmeds.org/', true,
   'Loaded from the export file. Generic names only, no WHO logo, no wording that suggests WHO endorsement.'),
  ('nlem_2022', 'National List of Essential Medicines (NLEM) 2022', 'Ministry of Health and Family Welfare, Government of India',
   'Government publication; reuse terms to be confirmed by counsel', NULL,
   'National List of Essential Medicines 2022, Ministry of Health and Family Welfare, Government of India.',
   NULL, false, 'Cited by the reviewer with section and page. Never copied in bulk.'),
  ('nhsrc_stg', 'NHSRC / MoHFW Standard Treatment Guidelines', 'National Health Systems Resource Centre, India',
   'NHSRC copyright policy: accurate reproduction with acknowledgement; commercial use to be confirmed by counsel',
   'https://www.nhsrcindia.org/copyright-policy',
   'Standard Treatment Guidelines, National Health Systems Resource Centre, Ministry of Health and Family Welfare, Government of India.',
   'https://www.nhsrcindia.org/', false, 'Cited by the reviewer with document and page. Never copied in bulk.')
ON CONFLICT (code) DO NOTHING;

-- ---- grants -----------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.kb_condition_terms_before_write() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kb_recommendations_before_write() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.audit_erx_kb_setting() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kb_assert_can_review() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kb_assert_can_import() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kb_log_event(text, text, uuid, int, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kb_import_row_error(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kb_add_source_term(uuid, text) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.kb_term_key(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.import_kb_batch(text, text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.finish_kb_release(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kb_add_condition(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kb_save_recommendation(uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kb_approve_recommendation(uuid, text, text, date, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kb_set_recommendation_enabled(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kb_add_term(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kb_approve_term(uuid, text, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kb_set_term_enabled(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kb_search_generic_drugs(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.clinic_kb_suggestions_enabled(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_erx_kb_settings(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_erx_clinic_prefs(boolean) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.kb_term_key(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.import_kb_batch(text, text, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.finish_kb_release(text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.kb_add_condition(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kb_save_recommendation(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kb_approve_recommendation(uuid, text, text, date, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kb_set_recommendation_enabled(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kb_add_term(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kb_approve_term(uuid, text, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kb_set_term_enabled(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kb_search_generic_drugs(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clinic_kb_suggestions_enabled(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_erx_kb_settings(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_erx_clinic_prefs(boolean) TO authenticated;

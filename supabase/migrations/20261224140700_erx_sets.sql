-- Prescribing shortcuts: favourite medicine lines (rx_favorites) and named prescription sets (rx_sets).
-- Same ownership and write rules as prescription_templates: practitioner_id NULL = the whole clinic,
-- otherwise that doctor's own; the owner writes everything, a doctor login only its own rows, reception
-- only reads. One difference: a doctor login does not see another doctor's rows. Additive only.
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Shape checks. IMMUTABLE, always true or false (a CHECK treats NULL as valid).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rx_set_payload_valid(_p jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $$
DECLARE
  k text;
BEGIN
  IF _p IS NULL OR jsonb_typeof(_p) <> 'object' THEN RETURN false; END IF;
  IF octet_length(_p::text) > 32768 THEN RETURN false; END IF;

  IF COALESCE(jsonb_typeof(_p -> 'medicines'), '') <> 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(_p -> 'medicines') > 20 THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_p -> 'medicines') m WHERE jsonb_typeof(m.value) <> 'object') THEN
    RETURN false;
  END IF;

  FOREACH k IN ARRAY ARRAY['advice', 'diet_advice', 'lifestyle_advice'] LOOP
    IF _p ? k THEN
      IF jsonb_typeof(_p -> k) <> 'string' THEN RETURN false; END IF;
      IF char_length(_p ->> k) > 1000 THEN RETURN false; END IF;
    END IF;
  END LOOP;

  IF _p ? 'follow_up_days' THEN
    IF jsonb_typeof(_p -> 'follow_up_days') <> 'number' THEN RETURN false; END IF;
    IF (_p ->> 'follow_up_days')::numeric NOT BETWEEN 1 AND 365
       OR (_p ->> 'follow_up_days')::numeric <> trunc((_p ->> 'follow_up_days')::numeric) THEN
      RETURN false;
    END IF;
  END IF;

  RETURN true;
END;
$$;

-- At most 10 tags; each trimmed, lower case, 2 to 60 characters.
CREATE OR REPLACE FUNCTION public.rx_set_tags_valid(_tags text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT _tags IS NOT NULL
     AND COALESCE(array_ndims(_tags), 1) = 1
     AND cardinality(_tags) <= 10
     AND NOT EXISTS (
       SELECT 1 FROM unnest(_tags) AS t
        WHERE t IS NULL OR t <> lower(btrim(t)) OR char_length(t) NOT BETWEEN 2 AND 60)
$$;

-- CHECK constraints run as the writer, so signed-in users need EXECUTE.
REVOKE ALL ON FUNCTION public.rx_set_payload_valid(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rx_set_tags_valid(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rx_set_payload_valid(jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rx_set_tags_valid(text[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
CREATE TABLE public.rx_favorites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- NULL = the whole clinic; otherwise that doctor's own favourite.
  practitioner_id uuid,
  label text NOT NULL,
  line jsonb NOT NULL,
  use_count integer NOT NULL DEFAULT 0,
  last_used_at timestamptz,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rx_favorites_label_len CHECK (label ~ '\S' AND char_length(label) <= 80),
  CONSTRAINT rx_favorites_line_valid CHECK (COALESCE(
    jsonb_typeof(line) = 'object'
    AND jsonb_typeof(line -> 'name') = 'string'
    AND (line ->> 'name') ~ '\S'
    AND octet_length(line::text) <= 4096, false)),
  CONSTRAINT rx_favorites_use_count_min CHECK (use_count >= 0),
  CONSTRAINT rx_favorites_practitioner_fk
    FOREIGN KEY (practitioner_id, doctor_id) REFERENCES public.practitioners (id, doctor_id) ON DELETE CASCADE
);

CREATE TABLE public.rx_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- NULL = the whole clinic; otherwise that doctor's own set.
  practitioner_id uuid,
  name text NOT NULL,
  diagnosis_tags text[] NOT NULL DEFAULT '{}',
  payload jsonb NOT NULL,
  use_count integer NOT NULL DEFAULT 0,
  last_used_at timestamptz,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rx_sets_name_len CHECK (name ~ '\S' AND char_length(name) <= 80),
  CONSTRAINT rx_sets_tags_valid CHECK (public.rx_set_tags_valid(diagnosis_tags)),
  CONSTRAINT rx_sets_payload_valid CHECK (public.rx_set_payload_valid(payload)),
  CONSTRAINT rx_sets_use_count_min CHECK (use_count >= 0),
  CONSTRAINT rx_sets_practitioner_fk
    FOREIGN KEY (practitioner_id, doctor_id) REFERENCES public.practitioners (id, doctor_id) ON DELETE CASCADE
);

REVOKE ALL ON public.rx_favorites, public.rx_sets FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rx_favorites, public.rx_sets TO authenticated;

CREATE INDEX idx_rx_favorites_scope ON public.rx_favorites (doctor_id, practitioner_id);
CREATE INDEX idx_rx_sets_scope ON public.rx_sets (doctor_id, practitioner_id);

-- updated_at is the last edit: using a set (use_count, last_used_at) does not move it.
CREATE TRIGGER update_rx_sets_updated_at
  BEFORE UPDATE OF practitioner_id, name, diagnosis_tags, payload ON public.rx_sets
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- Limits: 200 favourites per scope (the clinic, or one doctor) and 100 sets per clinic.
-- SECURITY DEFINER: the count must not depend on which rows the caller can see.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rx_shortcuts_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  -- Row-level security runs AFTER this trigger. A caller from outside the clinic learns nothing here
  -- (no limit error): RLS refuses the row.
  IF auth.uid() IS NOT NULL
     AND auth.uid() IS DISTINCT FROM NEW.doctor_id
     AND public.staff_doctor_id(auth.uid()) IS DISTINCT FROM NEW.doctor_id THEN
    RETURN NEW;
  END IF;
  -- An update only counts when it moves the row to another scope.
  IF TG_OP = 'UPDATE' THEN
    IF NEW.doctor_id = OLD.doctor_id AND NEW.practitioner_id IS NOT DISTINCT FROM OLD.practitioner_id THEN
      RETURN NEW;
    END IF;
  END IF;
  -- One writer at a time per clinic, so two devices cannot both take the last place.
  PERFORM pg_advisory_xact_lock(hashtextextended(TG_TABLE_NAME || ':' || NEW.doctor_id::text, 0));
  IF TG_TABLE_NAME = 'rx_favorites' THEN
    IF (SELECT count(*) FROM public.rx_favorites
         WHERE doctor_id = NEW.doctor_id AND practitioner_id IS NOT DISTINCT FROM NEW.practitioner_id
           AND id <> NEW.id) >= 200 THEN
      RAISE EXCEPTION 'FAVORITE_LIMIT' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF (SELECT count(*) FROM public.rx_sets WHERE doctor_id = NEW.doctor_id AND id <> NEW.id) >= 100 THEN
    RAISE EXCEPTION 'SET_LIMIT' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.rx_shortcuts_limit() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_rx_favorites_limit
  BEFORE INSERT OR UPDATE OF doctor_id, practitioner_id ON public.rx_favorites
  FOR EACH ROW EXECUTE FUNCTION public.rx_shortcuts_limit();
CREATE TRIGGER trg_rx_sets_limit
  BEFORE INSERT OR UPDATE OF doctor_id, practitioner_id ON public.rx_sets
  FOR EACH ROW EXECUTE FUNCTION public.rx_shortcuts_limit();

-- ---------------------------------------------------------------------------
-- Who may read and write a row (shared by both tables and the use-count functions).
-- They only ever answer for the caller; a stranger gets false.
-- ---------------------------------------------------------------------------
-- Read: the owner, and any login that views or issues prescriptions (as for the templates).
-- A doctor login sees the clinic's rows and its own, not another doctor's.
CREATE OR REPLACE FUNCTION public.rx_shortcut_can_read(_doctor_id uuid, _practitioner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(auth.uid() = _doctor_id, false)
      OR EXISTS (
        SELECT 1 FROM public.staff_members s
         WHERE s.id = auth.uid() AND s.doctor_id = _doctor_id AND s.status = 'active'
           AND (public.staff_has_permission(s.id, 'prescriptions.view')
                OR public.staff_has_permission(s.id, 'prescriptions.create'))
           AND (_practitioner_id IS NULL OR s.role <> 'doctor' OR s.practitioner_id = _practitioner_id))
$$;

-- Write: the owner (any row), or a doctor login with prescriptions.edit (only its own rows).
CREATE OR REPLACE FUNCTION public.rx_shortcut_can_write(_doctor_id uuid, _practitioner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(auth.uid() = _doctor_id, false)
      OR COALESCE(
        _practitioner_id = public.my_practitioner_id(_doctor_id)
        AND public.staff_doctor_id(auth.uid()) = _doctor_id
        AND public.staff_has_permission(auth.uid(), 'prescriptions.edit'),
        false)
$$;
REVOKE ALL ON FUNCTION public.rx_shortcut_can_read(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rx_shortcut_can_write(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rx_shortcut_can_read(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_shortcut_can_write(uuid, uuid) TO authenticated;

ALTER TABLE public.rx_favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rx_sets ENABLE ROW LEVEL SECURITY;

-- The clinic is compared first (once per query), so the per-row function only runs on the caller's clinic.
CREATE POLICY "Clinic reads its favourites" ON public.rx_favorites
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) = doctor_id
    OR COALESCE(doctor_id = (SELECT public.staff_doctor_id(auth.uid()))
                AND public.rx_shortcut_can_read(doctor_id, practitioner_id), false)
  );
CREATE POLICY "Owner or the doctor writes favourites (insert)" ON public.rx_favorites
  FOR INSERT TO authenticated
  WITH CHECK (public.rx_shortcut_can_write(doctor_id, practitioner_id));
CREATE POLICY "Owner or the doctor writes favourites (update)" ON public.rx_favorites
  FOR UPDATE TO authenticated
  USING (public.rx_shortcut_can_write(doctor_id, practitioner_id))
  WITH CHECK (public.rx_shortcut_can_write(doctor_id, practitioner_id));
CREATE POLICY "Owner or the doctor writes favourites (delete)" ON public.rx_favorites
  FOR DELETE TO authenticated
  USING (public.rx_shortcut_can_write(doctor_id, practitioner_id));

CREATE POLICY "Clinic reads its prescription sets" ON public.rx_sets
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) = doctor_id
    OR COALESCE(doctor_id = (SELECT public.staff_doctor_id(auth.uid()))
                AND public.rx_shortcut_can_read(doctor_id, practitioner_id), false)
  );
CREATE POLICY "Owner or the doctor writes prescription sets (insert)" ON public.rx_sets
  FOR INSERT TO authenticated
  WITH CHECK (public.rx_shortcut_can_write(doctor_id, practitioner_id));
CREATE POLICY "Owner or the doctor writes prescription sets (update)" ON public.rx_sets
  FOR UPDATE TO authenticated
  USING (public.rx_shortcut_can_write(doctor_id, practitioner_id))
  WITH CHECK (public.rx_shortcut_can_write(doctor_id, practitioner_id));
CREATE POLICY "Owner or the doctor writes prescription sets (delete)" ON public.rx_sets
  FOR DELETE TO authenticated
  USING (public.rx_shortcut_can_write(doctor_id, practitioner_id));

-- ---------------------------------------------------------------------------
-- Use counters: anyone who can read the row may count a use (reception cannot update the row itself).
-- A row the caller cannot read answers NOT_FOUND, the same as one that does not exist.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bump_rx_favorite_use(_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_clinic uuid;
BEGIN
  SELECT doctor_id INTO v_clinic FROM public.rx_favorites
   WHERE id = _id AND public.rx_shortcut_can_read(doctor_id, practitioner_id);
  IF v_clinic IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  END IF;
  IF NOT COALESCE(public.clinic_erx_enabled(v_clinic), false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FEATURE_OFF');
  END IF;
  UPDATE public.rx_favorites SET use_count = use_count + 1, last_used_at = now() WHERE id = _id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.bump_rx_set_use(_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_clinic uuid;
BEGIN
  SELECT doctor_id INTO v_clinic FROM public.rx_sets
   WHERE id = _id AND public.rx_shortcut_can_read(doctor_id, practitioner_id);
  IF v_clinic IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  END IF;
  IF NOT COALESCE(public.clinic_erx_enabled(v_clinic), false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FEATURE_OFF');
  END IF;
  UPDATE public.rx_sets SET use_count = use_count + 1, last_used_at = now() WHERE id = _id;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.bump_rx_favorite_use(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.bump_rx_set_use(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bump_rx_favorite_use(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bump_rx_set_use(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

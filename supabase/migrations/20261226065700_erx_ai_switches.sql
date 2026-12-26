-- Switches for the prescribing AI helper. It works for a clinic only when all three are on: smart prescribing
-- (clinic_erx_enabled), the platform switch (platform_settings.erx_ai_enabled) and the clinic owner's own switch
-- (erx_ai_clinic_settings). Everything starts off. Additive only.
-- Check: supabase/tests/erx/14_ai_switches.sql
SET LOCAL lock_timeout = '5s';

-- ---- platform switch --------------------------------------------------------------------------
INSERT INTO public.platform_settings (key, value) VALUES
  ('erx_ai_enabled', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Every write path (the RPC, the table API, SQL) to the platform switch is audited, as for erx_smart_enabled.
CREATE OR REPLACE FUNCTION public.audit_erx_ai_setting()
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
  IF v_key IS DISTINCT FROM 'erx_ai_enabled' OR v_old IS NOT DISTINCT FROM v_new THEN
    RETURN NULL;
  END IF;
  SELECT id INTO v_actor FROM auth.users WHERE id = auth.uid();
  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (v_actor, 'platform_setting_changed', 'platform_settings', NULL,
          jsonb_build_object('key', v_key, 'old', v_old, 'new', v_new));
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_erx_ai_setting() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER trg_audit_erx_ai_setting
  AFTER INSERT OR UPDATE OR DELETE ON public.platform_settings
  FOR EACH ROW EXECUTE FUNCTION public.audit_erx_ai_setting();

CREATE OR REPLACE FUNCTION public.set_erx_ai_platform(_on boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL
     OR NOT COALESCE(public.has_role(v_uid, 'admin') OR public.sa_has_permission(v_uid, 'flags.manage'), false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  IF _on IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_VALUE');
  END IF;
  INSERT INTO public.platform_settings AS s (key, value, updated_at)
  VALUES ('erx_ai_enabled', to_jsonb(_on), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
   WHERE s.value IS DISTINCT FROM EXCLUDED.value;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.set_erx_ai_platform(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_erx_ai_platform(boolean) TO authenticated;

-- ---- clinic switch ----------------------------------------------------------------------------
-- No row means off.
CREATE TABLE public.erx_ai_clinic_settings (
  doctor_id  uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  enabled    boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Read-only to the owner; the only client write is set_erx_ai_clinic().
ALTER TABLE public.erx_ai_clinic_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erx_ai_clinic_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.erx_ai_clinic_settings TO authenticated;
CREATE POLICY "Owner reads own AI helper switch" ON public.erx_ai_clinic_settings
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = doctor_id);

-- The clinic is always the caller's own: only an owner has a profile, and a staff or doctor login is refused
-- even if it has one.
CREATE OR REPLACE FUNCTION public.set_erx_ai_clinic(_on boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid)
     OR EXISTS (SELECT 1 FROM public.staff_members WHERE id = v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  IF _on IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_VALUE');
  END IF;
  INSERT INTO public.erx_ai_clinic_settings AS s (doctor_id, enabled)
  VALUES (v_uid, _on)
  ON CONFLICT (doctor_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()
   WHERE s.enabled IS DISTINCT FROM EXCLUDED.enabled;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.set_erx_ai_clinic(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_erx_ai_clinic(boolean) TO authenticated;

-- ---- the one check ----------------------------------------------------------------------------
-- A signed-in caller is answered for their own clinic only (no argument needed; another clinic's id gives false).
-- The service role and server-side SQL have no user, so they must name the clinic. Anything unknown is false.
CREATE OR REPLACE FUNCTION public.clinic_erx_ai_enabled(_doctor_id uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_clinic uuid := _doctor_id;
BEGIN
  IF v_uid IS NOT NULL THEN
    v_clinic := COALESCE(public.staff_doctor_id(v_uid), v_uid);
    IF _doctor_id IS NOT NULL AND _doctor_id <> v_clinic THEN
      RETURN false;
    END IF;
  ELSIF COALESCE(auth.role(), '') IN ('anon', 'authenticated') THEN
    RETURN false;
  END IF;

  RETURN COALESCE(
    public.clinic_erx_enabled(v_clinic)
    AND EXISTS (SELECT 1 FROM public.platform_settings WHERE key = 'erx_ai_enabled' AND value = 'true'::jsonb)
    AND EXISTS (SELECT 1 FROM public.erx_ai_clinic_settings WHERE doctor_id = v_clinic AND enabled),
    false);
END;
$$;
REVOKE ALL ON FUNCTION public.clinic_erx_ai_enabled(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clinic_erx_ai_enabled(uuid) TO authenticated, service_role;

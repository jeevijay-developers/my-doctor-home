-- Smart prescribing (e-prescribing) on/off switch: feature row, platform launch flag (off), the one
-- helper every erx function and policy checks, and the superadmin settings RPC (audited).
-- Additive only. Not requestable in custom plans until the platform launch flag is switched on.
SET LOCAL lock_timeout = '5s';

INSERT INTO public.features (key, label, description, default_min_tier, sort_order, is_active, is_requestable)
VALUES ('erx_smart', 'Smart prescribing',
        'Drug search, saved sets, usual doses, safety checks and prescription history while you prescribe.',
        'pro', 7, true, false)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.platform_settings (key, value) VALUES
  ('erx_smart_enabled', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- On for a clinic when it has the feature (plan or an override) AND either the platform launch flag
-- is on or a superadmin enabled it for this clinic (pilot).
CREATE OR REPLACE FUNCTION public.clinic_erx_enabled(_doctor_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT public.doctor_has_feature(_doctor_id, 'erx_smart')
     AND (
       EXISTS (SELECT 1 FROM public.platform_settings WHERE key = 'erx_smart_enabled' AND value = 'true'::jsonb)
       OR EXISTS (SELECT 1 FROM public.doctor_feature_overrides o
                   WHERE o.doctor_id = _doctor_id AND o.feature_key = 'erx_smart' AND o.enabled
                     AND (o.expires_at IS NULL OR o.expires_at > now()))
     )
$$;
REVOKE ALL ON FUNCTION public.clinic_erx_enabled(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clinic_erx_enabled(uuid) TO authenticated, service_role;

-- Every write path (the RPC, the table API, SQL) to the launch flag is audited.
CREATE OR REPLACE FUNCTION public.audit_erx_setting()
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
  IF v_key IS DISTINCT FROM 'erx_smart_enabled' OR v_old IS NOT DISTINCT FROM v_new THEN
    RETURN NULL;
  END IF;
  SELECT id INTO v_actor FROM auth.users WHERE id = auth.uid();
  INSERT INTO public.admin_audit_log (admin_user_id, action, target_table, target_id, details)
  VALUES (v_actor, 'platform_setting_changed', 'platform_settings', NULL,
          jsonb_build_object('key', v_key, 'old', v_old, 'new', v_new));
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_erx_setting() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER trg_audit_erx_setting
  AFTER INSERT OR UPDATE OR DELETE ON public.platform_settings
  FOR EACH ROW EXECUTE FUNCTION public.audit_erx_setting();

-- The superadmin switch saves through this: all-or-nothing, only this key, a real jsonb boolean.
CREATE OR REPLACE FUNCTION public.set_erx_settings(_changes jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  k     text;
  v     jsonb;
BEGIN
  IF v_uid IS NULL
     OR NOT COALESCE(public.has_role(v_uid, 'admin') OR public.sa_has_permission(v_uid, 'flags.manage'), false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  IF _changes IS NULL OR jsonb_typeof(_changes) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_VALUE');
  END IF;
  FOR k, v IN SELECT key, value FROM jsonb_each(_changes) LOOP
    IF k <> 'erx_smart_enabled' OR jsonb_typeof(v) <> 'boolean' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'INVALID_VALUE');
    END IF;
  END LOOP;
  IF _changes ? 'erx_smart_enabled' THEN
    INSERT INTO public.platform_settings AS s (key, value, updated_at)
    VALUES ('erx_smart_enabled', _changes->'erx_smart_enabled', now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
     WHERE s.value IS DISTINCT FROM EXCLUDED.value;
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.set_erx_settings(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_erx_settings(jsonb) TO authenticated;

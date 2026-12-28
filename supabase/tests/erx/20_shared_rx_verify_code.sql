-- The patient's /rx page gets the verification code only when verify_prescription() accepts it:
-- issued, and smart prescribing on for the clinic. Every other answer of get_shared_prescription
-- is unchanged. Rolled back; prints 'pass'. Synthetic data only.
--   npx supabase db query --linked -f supabase/tests/erx/20_shared_rx_verify_code.sql
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION pg_temp.add_user(_meta jsonb) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE u uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (u, 'authenticated', 'authenticated', u::text || '@example.test', _meta);
  RETURN u;
END $f$;

-- Runs as the signed-in clinic owner, like the browser does.
CREATE FUNCTION pg_temp.as_owner(_uid uuid) RETURNS void LANGUAGE sql AS $f$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true)
$f$;
CREATE FUNCTION pg_temp.signed_out() RETURNS void LANGUAGE sql AS $f$
  SELECT set_config('request.jwt.claims', '', true)
$f$;

-- A prescription with no patient record (so no phone check), shared and opened.
CREATE FUNCTION pg_temp.share_and_open(_owner uuid, _rx uuid) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE tok text; r jsonb;
BEGIN
  PERFORM pg_temp.as_owner(_owner);
  tok := public.create_prescription_share(_rx) ->> 'token';
  PERFORM pg_temp.signed_out();
  r := public.get_shared_prescription(tok, '');
  IF NOT COALESCE((r ->> 'ok')::boolean, false) THEN RAISE EXCEPTION 'share not ok: %', r; END IF;
  RETURN r;
END $f$;

DO $$
DECLARE
  s uuid := pg_temp.add_user('{"full_name":"Share Owner"}');
  off_clinic uuid := pg_temp.add_user('{"full_name":"Off Owner"}');
  rx uuid; rx2 uuid; rx3 uuid; code text; r jsonb; keys text[];
BEGIN
  -- ---- setup: one clinic with smart prescribing, one without ----
  UPDATE public.profiles SET plan_tier = 'premium', plan_status = 'active', plan_end = now() + interval '30 days',
         clinic_name = 'Share Clinic' WHERE id IN (s, off_clinic);
  UPDATE public.features SET is_active = true WHERE key = 'erx_smart';
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, reason, granted_by) VALUES
    (s, 'erx_smart', true, 'test', s), (off_clinic, 'erx_smart', false, 'test', off_clinic);
  INSERT INTO public.platform_settings (key, value) VALUES ('erx_smart_enabled', 'true'::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  IF NOT public.clinic_erx_enabled(s) OR public.clinic_erx_enabled(off_clinic) THEN
    RAISE EXCEPTION 'setup: feature switches';
  END IF;

  -- ---- 1. Issued (as sharing does) with smart prescribing on: the code is returned and verifies ----
  INSERT INTO public.prescriptions (doctor_id, patient_name, diagnosis, practitioner_id)
  VALUES (s, 'Share Patient', 'D', public.primary_practitioner_id(s)) RETURNING id INTO rx;
  PERFORM pg_temp.as_owner(s);
  code := public.issue_prescription(rx) ->> 'verify_code';
  PERFORM pg_temp.signed_out();
  r := pg_temp.share_and_open(s, rx);
  IF code IS NULL OR r #>> '{prescription,verify_code}' IS DISTINCT FROM code THEN
    RAISE EXCEPTION '1: expected code %, got %', code, r #>> '{prescription,verify_code}';
  END IF;
  IF NOT COALESCE((public.verify_prescription(code) ->> 'ok')::boolean, false) THEN
    RAISE EXCEPTION '1: the returned code does not verify';
  END IF;

  -- ---- 2. Code reserved but not issued: nothing is returned (it would not verify) ----
  INSERT INTO public.prescriptions (doctor_id, patient_name, diagnosis, practitioner_id)
  VALUES (s, 'Share Patient', 'D', public.primary_practitioner_id(s)) RETURNING id INTO rx2;
  PERFORM pg_temp.as_owner(s);
  PERFORM public.reserve_verify_code(rx2);
  PERFORM pg_temp.signed_out();
  IF (SELECT verify_code FROM public.prescriptions WHERE id = rx2) IS NULL THEN RAISE EXCEPTION '2: setup: no code reserved'; END IF;
  r := pg_temp.share_and_open(s, rx2);
  IF NOT (r -> 'prescription' ? 'verify_code') OR (r #> '{prescription,verify_code}') <> 'null'::jsonb THEN
    RAISE EXCEPTION '2: a not-issued code was returned: %', r -> 'prescription' -> 'verify_code';
  END IF;

  -- ---- 3. Smart prescribing turned off after issue: nothing is returned ----
  UPDATE public.doctor_feature_overrides SET enabled = false WHERE doctor_id = s AND feature_key = 'erx_smart';
  r := pg_temp.share_and_open(s, rx);
  IF (r #> '{prescription,verify_code}') <> 'null'::jsonb THEN
    RAISE EXCEPTION '3: a code was returned with the feature off';
  END IF;
  UPDATE public.doctor_feature_overrides SET enabled = true WHERE doctor_id = s AND feature_key = 'erx_smart';

  -- ---- 4. A clinic without smart prescribing: no code, and the rest of the answer is as before ----
  INSERT INTO public.prescriptions (doctor_id, patient_name, diagnosis, practitioner_id)
  VALUES (off_clinic, 'Share Patient', 'D', public.primary_practitioner_id(off_clinic)) RETURNING id INTO rx3;
  r := pg_temp.share_and_open(off_clinic, rx3);
  IF (r #> '{prescription,verify_code}') <> 'null'::jsonb THEN RAISE EXCEPTION '4: code for a clinic without the feature'; END IF;
  SELECT array_agg(k ORDER BY k) INTO keys FROM jsonb_object_keys(r -> 'prescription') k;
  IF keys <> ARRAY['advice','date','diagnosis','diet_advice','extra','follow_up_date','follow_up_instructions','id',
                   'lifestyle_advice','medications','medicines','patient_age','patient_gender','patient_id','patient_name',
                   'patient_weight','template_snapshot','verify_code','visit','vitals'] THEN
    RAISE EXCEPTION '4: prescription keys changed: %', keys;
  END IF;
  SELECT array_agg(k ORDER BY k) INTO keys FROM jsonb_object_keys(r) k;
  IF keys <> ARRAY['doctor','expires_at','ok','prescription'] THEN RAISE EXCEPTION '4: top-level keys changed: %', keys; END IF;

  -- ---- 5. Still callable by the public, and a bad token is still refused the same way ----
  IF NOT has_function_privilege('anon', 'public.get_shared_prescription(text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '5: anon lost EXECUTE';
  END IF;
  IF public.get_shared_prescription(repeat('x', 40), '') <> '{"ok": false, "error": "NOT_FOUND"}'::jsonb THEN
    RAISE EXCEPTION '5: unknown token answer changed';
  END IF;
END $$;

SELECT 'pass' AS result;
ROLLBACK;

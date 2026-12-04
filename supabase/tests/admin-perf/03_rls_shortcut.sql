-- Equivalence test for 20261206140000_rls_row_visible_shortcut.sql.
-- Run as: BEGIN; <migration>; <this file>  (or after the migration is applied). Rolls back, prints one 'pass' row.
-- For four identities (clinic owner, a non-doctor staff member, a doctor login, an anonymous/no-JWT caller)
-- and for EVERY (doctor_id, practitioner_id) pair that exists, the new policy expression must equal the
-- original function result. Also checks that all 12 policies carry the shortcut and that anon cannot call the helper.
BEGIN;

DO $$
DECLARE
  v_owner uuid; v_staff uuid; v_staff_clinic uuid; v_doc uuid; v_doc_clinic uuid;
  v_ident record; v_pair record; v_old boolean; v_new boolean; v_checked int := 0; v_n int;
BEGIN
  SELECT doctor_id INTO v_owner FROM public.invoices LIMIT 1;
  SELECT id, doctor_id INTO v_staff, v_staff_clinic FROM public.staff_members WHERE role <> 'doctor' AND status = 'active' LIMIT 1;
  SELECT id, doctor_id INTO v_doc, v_doc_clinic FROM public.staff_members WHERE role = 'doctor' AND status = 'active' LIMIT 1;

  FOR v_ident IN
    SELECT * FROM (VALUES ('owner', v_owner), ('staff', v_staff), ('doctor_login', v_doc), ('anonymous', NULL::uuid)) t(who, uid)
  LOOP
    PERFORM set_config('request.jwt.claims',
      CASE WHEN v_ident.uid IS NULL THEN '{}' ELSE json_build_object('sub', v_ident.uid, 'role', 'authenticated')::text END, true);

    FOR v_pair IN
      SELECT DISTINCT doctor_id, practitioner_id FROM public.invoices
      UNION SELECT DISTINCT doctor_id, practitioner_id FROM public.prescriptions
      UNION SELECT DISTINCT doctor_id, practitioner_id FROM public.patient_visits
    LOOP
      v_old := public.invoice_row_visible(v_pair.doctor_id, v_pair.practitioner_id);
      v_new := ((SELECT auth.uid()) = v_pair.doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
               OR public.invoice_row_visible(v_pair.doctor_id, v_pair.practitioner_id);
      IF v_old IS DISTINCT FROM v_new THEN
        RAISE EXCEPTION 'invoice expression differs for % on %/%: old=% new=%', v_ident.who, v_pair.doctor_id, v_pair.practitioner_id, v_old, v_new;
      END IF;

      v_old := public.clinical_row_visible(v_pair.doctor_id, NULL::uuid, v_pair.practitioner_id);
      v_new := ((SELECT auth.uid()) = v_pair.doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
               OR public.clinical_row_visible(v_pair.doctor_id, NULL::uuid, v_pair.practitioner_id);
      IF v_old IS DISTINCT FROM v_new THEN
        RAISE EXCEPTION 'clinical expression differs for % on %/%: old=% new=%', v_ident.who, v_pair.doctor_id, v_pair.practitioner_id, v_old, v_new;
      END IF;
      v_checked := v_checked + 1;
    END LOOP;
  END LOOP;

  IF v_checked = 0 THEN RAISE EXCEPTION 'no (doctor, practitioner) pairs to compare'; END IF;

  SELECT count(*) INTO v_n FROM pg_policies
   WHERE schemaname = 'public' AND qual ILIKE '%caller_is_doctor_login%'
     AND (qual ILIKE '%invoice_row_visible%' OR qual ILIKE '%clinical_row_visible%');
  IF v_n <> 12 THEN RAISE EXCEPTION 'expected 12 policies with the shortcut, found %', v_n; END IF;

  IF has_function_privilege('anon', 'public.caller_is_doctor_login()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must not execute caller_is_doctor_login()';
  END IF;
END $$;

SELECT 'pass' AS result;
ROLLBACK;

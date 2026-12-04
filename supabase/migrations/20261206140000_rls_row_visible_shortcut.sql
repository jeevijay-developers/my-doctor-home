-- Cheaper restrictive row-visibility policies (invoices + clinical tables).
--
-- invoice_row_visible() / clinical_row_visible() are STABLE plpgsql functions that take
-- columns of the row, so Postgres runs them once per scanned row (measured on 100k rows:
-- ~1.0 s owner, ~1.9 s doctor login, ~4.3 s reception/other staff, for both functions).
--
-- Both functions already return TRUE when
--   (a) the caller is the clinic owner (auth.uid() = doctor_id) or there is no caller, and
--   (b) the caller is not an ACTIVE doctor login of that clinic.
-- So adding two cheap, row-independent shortcuts in front of the unchanged function gives the
-- exact same answer for everyone:
--   (SELECT auth.uid()) = doctor_id           -- owner: no function call
--   NOT (SELECT caller_is_doctor_login())      -- anyone who is not a doctor login: evaluated ONCE per
--                                              -- statement (uncorrelated sub-select = initplan)
--   OR <original function call>                -- doctor logins only: unchanged logic
-- Equivalence: if either shortcut is true the original function is also true (see its first two
-- branches), and when both are false the original function still decides. A doctor login is
-- therefore restricted exactly as before; nothing becomes more permissive.
--
-- Only the policy expressions change (ALTER POLICY keeps names, commands, roles and PERMISSIVE
-- vs RESTRICTIVE). prescription_shares ("prescription_row_visible") is intentionally untouched.

CREATE OR REPLACE FUNCTION public.caller_is_doctor_login()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_members sm
    WHERE sm.id = (SELECT auth.uid())
      AND sm.role = 'doctor'
      AND sm.status = 'active'
  );
$$;

REVOKE ALL ON FUNCTION public.caller_is_doctor_login() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.caller_is_doctor_login() TO authenticated;

-- invoices ------------------------------------------------------------------------------------
ALTER POLICY "Doctor logins see only their own invoices" ON public.invoices
  USING (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
         OR public.invoice_row_visible(doctor_id, practitioner_id));

ALTER POLICY "Doctor logins change only their own invoices" ON public.invoices
  USING (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
         OR public.invoice_row_visible(doctor_id, practitioner_id));

ALTER POLICY "Doctor logins delete only their own invoices" ON public.invoices
  USING (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
         OR public.invoice_row_visible(doctor_id, practitioner_id));

-- clinical tables with (doctor_id, patient_id, NULL) -------------------------------------------
ALTER POLICY "Clinical visibility between doctors" ON public.patient_allergies
  USING (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
         OR public.clinical_row_visible(doctor_id, patient_id, NULL::uuid))
  WITH CHECK (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
              OR public.clinical_row_visible(doctor_id, patient_id, NULL::uuid));

ALTER POLICY "Clinical visibility between doctors" ON public.patient_conditions
  USING (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
         OR public.clinical_row_visible(doctor_id, patient_id, NULL::uuid))
  WITH CHECK (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
              OR public.clinical_row_visible(doctor_id, patient_id, NULL::uuid));

ALTER POLICY "Clinical visibility between doctors" ON public.patient_family_history
  USING (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
         OR public.clinical_row_visible(doctor_id, patient_id, NULL::uuid))
  WITH CHECK (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
              OR public.clinical_row_visible(doctor_id, patient_id, NULL::uuid));

ALTER POLICY "Clinical visibility between doctors" ON public.patient_medications
  USING (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
         OR public.clinical_row_visible(doctor_id, patient_id, NULL::uuid))
  WITH CHECK (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
              OR public.clinical_row_visible(doctor_id, patient_id, NULL::uuid));

ALTER POLICY "Clinical visibility between doctors" ON public.patient_surgeries
  USING (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
         OR public.clinical_row_visible(doctor_id, patient_id, NULL::uuid))
  WITH CHECK (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
              OR public.clinical_row_visible(doctor_id, patient_id, NULL::uuid));

ALTER POLICY "Clinical visibility between doctors" ON public.patient_vitals
  USING (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
         OR public.clinical_row_visible(doctor_id, patient_id, NULL::uuid))
  WITH CHECK (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
              OR public.clinical_row_visible(doctor_id, patient_id, NULL::uuid));

-- clinical tables with (doctor_id, patient_id, practitioner_id) --------------------------------
ALTER POLICY "Clinical visibility between doctors" ON public.patient_documents
  USING (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
         OR public.clinical_row_visible(doctor_id, patient_id, practitioner_id))
  WITH CHECK (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
              OR public.clinical_row_visible(doctor_id, patient_id, practitioner_id));

ALTER POLICY "Clinical visibility between doctors" ON public.patient_visits
  USING (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
         OR public.clinical_row_visible(doctor_id, patient_id, practitioner_id))
  WITH CHECK (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
              OR public.clinical_row_visible(doctor_id, patient_id, practitioner_id));

ALTER POLICY "Clinical visibility between doctors" ON public.prescriptions
  USING (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
         OR public.clinical_row_visible(doctor_id, patient_id, practitioner_id))
  WITH CHECK (((SELECT auth.uid()) = doctor_id) OR NOT (SELECT public.caller_is_doctor_login())
              OR public.clinical_row_visible(doctor_id, patient_id, practitioner_id));

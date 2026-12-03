-- ============================================================================
-- Pharmacy Module 7c: drug recall trace.
--
-- get_batch_recall_trace(): every sale a batch went into. Named patients and
-- anonymous OTC sales both appear (anonymous rows have patient_id NULL; a row
-- with patient_id set but no matching patients row is flagged
-- patient_record_missing so the UI can tell the two apart).
--
-- enqueue_batch_recall_notifications(): zeroes the batch's remaining stock (a
-- recall cannot be half-finished: notified but still sellable) then enqueues one
-- WhatsApp message per reachable named patient, deduplicated on
-- (batch_id, patient_id) so re-running a recall never double-sends.
--
-- The WhatsApp message carries NO clinical detail (no medicine, no batch). The
-- free-text note is staff-side record keeping only and is never sent.
--
-- Authorisation: the clinic owner, or active staff holding pharmacy.manage.
-- staff_has_permission() is NULL/false for an owner (no staff_members row), so
-- owner-ness is "staff_doctor_id() IS NULL" and a stranger is stopped by the
-- batch lookup, which is always scoped to the caller's own clinic.
-- ============================================================================

-- Module 5 already indexes sale_lines(batch_id); this is a safe no-op there and
-- keeps this module self-sufficient if it is ever applied on its own.
CREATE INDEX IF NOT EXISTS idx_pharmacy_sale_lines_batch
  ON public.pharmacy_sale_lines (batch_id);

CREATE OR REPLACE FUNCTION public.get_batch_recall_trace(_batch_id uuid)
RETURNS TABLE (
  sale_id uuid,
  sale_date timestamptz,
  patient_id uuid,
  patient_name text,
  patient_phone text,
  patient_record_missing boolean,
  qty numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _uid uuid := (SELECT auth.uid());
  _staff_clinic uuid := public.staff_doctor_id((SELECT auth.uid()));
  _clinic uuid := COALESCE(public.staff_doctor_id((SELECT auth.uid())), (SELECT auth.uid()));
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Staff need pharmacy.manage; an owner has no staff row and is the clinic itself.
  IF _staff_clinic IS NOT NULL
     AND NOT COALESCE(public.staff_has_permission(_uid, 'pharmacy.manage'), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- A batch of another clinic matches nothing below: fail closed and quiet.
  IF NOT EXISTS (
    SELECT 1 FROM public.pharmacy_batches b
     WHERE b.id = _batch_id AND b.doctor_id = _clinic
  ) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    s.id,
    s.created_at,
    s.patient_id,
    p.name,
    p.phone,
    (s.patient_id IS NOT NULL AND p.id IS NULL),
    sl.qty
  FROM public.pharmacy_sale_lines sl
  JOIN public.pharmacy_sales s ON s.id = sl.sale_id
  LEFT JOIN public.patients p ON p.id = s.patient_id AND p.doctor_id = s.doctor_id
  WHERE sl.batch_id = _batch_id
    AND s.doctor_id = _clinic
  ORDER BY s.created_at, s.id;
END;
$$;
REVOKE ALL ON FUNCTION public.get_batch_recall_trace(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_batch_recall_trace(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.enqueue_batch_recall_notifications(_batch_id uuid, _message_note text DEFAULT NULL)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _uid uuid := (SELECT auth.uid());
  _staff_clinic uuid := public.staff_doctor_id((SELECT auth.uid()));
  _clinic uuid := COALESCE(public.staff_doctor_id((SELECT auth.uid())), (SELECT auth.uid()));
  _clinic_name text;
  _stock numeric;
  _note text := left(btrim(COALESCE(_message_note, '')), 500);
  _r record;
  _notified int := 0;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _staff_clinic IS NOT NULL
     AND NOT COALESCE(public.staff_has_permission(_uid, 'pharmacy.manage'), false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Row lock: a concurrent sale of this batch serialises behind the recall.
  SELECT b.stock_qty INTO _stock
    FROM public.pharmacy_batches b
   WHERE b.id = _batch_id AND b.doctor_id = _clinic
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BATCH_NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;

  SELECT COALESCE(NULLIF(btrim(pr.clinic_name), ''), NULLIF(btrim(pr.full_name), ''), 'the clinic')
    INTO _clinic_name
    FROM public.profiles pr WHERE pr.id = _clinic;

  -- adjust_stock rejects a zero delta, so an already-empty batch skips it.
  IF _stock > 0 THEN
    PERFORM public.adjust_stock(_batch_id, -_stock, 'batch_recall');
  END IF;

  -- One message per patient, however many lines/sales of this batch they bought.
  FOR _r IN
    SELECT DISTINCT t.patient_id, t.patient_name, t.patient_phone
      FROM public.get_batch_recall_trace(_batch_id) t
     WHERE t.patient_id IS NOT NULL
       AND NOT t.patient_record_missing
       AND btrim(COALESCE(t.patient_phone, '')) <> ''
  LOOP
    -- Whether the number is a real WhatsApp number is decided by the worker
    -- (whatsappRecipient), not duplicated here.
    PERFORM public.whatsapp_enqueue(
      NULL,
      _clinic,
      'pharmacy_batch_recall',
      'pharmacy_batch_recall:' || _batch_id::text || ':' || _r.patient_id::text,
      jsonb_build_object(
        'patient_name', _r.patient_name,
        'patient_phone', _r.patient_phone,
        'clinic_name', _clinic_name,
        'note', _note
      )
    );
    _notified := _notified + 1;
  END LOOP;

  RETURN _notified;
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_batch_recall_notifications(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enqueue_batch_recall_notifications(uuid, text) TO authenticated;

-- Pharmacy WhatsApp notifications (Meta-approved Utility templates):
--
--   pharmacy_bill_generated    a sale gets its invoice (totals are final by then)
--   pharmacy_payment_received  a pay-later bill is collected later
--   pharmacy_return_processed  a PAID bill has items returned (money goes back)
--   pharmacy_payment_due       the oldest unpaid bill of a patient turns 7 / 30 days old
--   pharmacy_batch_recall      already enqueued by enqueue_batch_recall_notifications
--
-- Same outbox + worker as the appointment messages (20261201100000_whatsapp_notifications.sql).
-- Rows carry ids only; the worker re-reads the sale when it sends, so the message shows
-- current figures and is skipped when it no longer applies. No medicine, batch or
-- diagnosis ever goes into a payload or a message.
--
-- Best effort: every trigger swallows its own errors, so a sale, collection or return can
-- never fail because of WhatsApp. Only named patients with a phone number are messaged.

SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_whatsapp_outbox_pending_template
  ON public.whatsapp_outbox (template_name) WHERE status = 'pending';

-- True when the sale's patient has a phone (the worker still checks it is a real mobile).
CREATE OR REPLACE FUNCTION public.pharmacy_sale_patient_has_phone(_patient_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT _patient_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.patients p WHERE p.id = _patient_id AND btrim(COALESCE(p.phone, '')) <> ''
  );
$$;

CREATE OR REPLACE FUNCTION public.enqueue_pharmacy_sale_whatsapp_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_refund numeric;
BEGIN
  BEGIN
    IF NOT public.pharmacy_sale_patient_has_phone(NEW.patient_id) THEN
      RETURN NULL;
    END IF;

    -- 1. Bill: ensure_invoice_for_pharmacy_sale links the invoice once the totals are set.
    --    Sent 3 minutes later so a bill paid straight away at the counter reads "Paid".
    IF OLD.invoice_id IS NULL AND NEW.invoice_id IS NOT NULL THEN
      PERFORM public.whatsapp_enqueue(
        NULL, NEW.doctor_id, 'pharmacy_bill_generated',
        'pharmacy_bill_generated:' || NEW.id::text,
        jsonb_build_object('sale_id', NEW.id, 'patient_id', NEW.patient_id),
        now() + interval '3 minutes'
      );
    END IF;

    -- 2. Payment received: unpaid -> paid. Skipped while this sale's bill message is still
    --    queued (it will say "Paid" itself). Bills collected together (mark_pharmacy_sales_paid)
    --    merge into one message per patient.
    --    OLD.invoice_id IS NOT NULL: create_otc_sale sets 'paid' for a counter payment BEFORE the
    --    invoice exists; that is the sale itself, not a later collection.
    IF OLD.payment_status = 'unpaid' AND NEW.payment_status = 'paid'
       AND OLD.invoice_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.whatsapp_outbox o
          WHERE o.dedupe_key = 'pharmacy_bill_generated:' || NEW.id::text
            AND o.status IN ('pending', 'processing')
       ) THEN
      UPDATE public.whatsapp_outbox o
         SET payload = jsonb_set(o.payload, '{sale_ids}', COALESCE(o.payload -> 'sale_ids', '[]'::jsonb) || to_jsonb(NEW.id::text))
       WHERE o.template_name = 'pharmacy_payment_received'
         AND o.status = 'pending'
         AND o.doctor_id = NEW.doctor_id
         AND o.payload ->> 'patient_id' = NEW.patient_id::text;
      IF NOT FOUND THEN
        PERFORM public.whatsapp_enqueue(
          NULL, NEW.doctor_id, 'pharmacy_payment_received',
          'pharmacy_payment_received:' || NEW.patient_id::text || ':' || NEW.id::text,
          jsonb_build_object('patient_id', NEW.patient_id, 'sale_ids', jsonb_build_array(NEW.id::text)),
          now() + interval '1 minute'
        );
      END IF;
    END IF;

    -- 3. Return on a PAID bill (return_sale_line lowers total_amount; it never rises after the
    --    invoice exists). Returns on an unpaid bill only reduce what is owed: no message.
    --    Lines returned one after another merge into one message per sale.
    IF NEW.invoice_id IS NOT NULL AND OLD.invoice_id IS NOT NULL
       AND NEW.total_amount < OLD.total_amount
       AND OLD.payment_status = 'paid' THEN
      v_refund := OLD.total_amount - NEW.total_amount;
      UPDATE public.whatsapp_outbox o
         SET payload = jsonb_set(o.payload, '{refund_amount}',
                                 to_jsonb(COALESCE((o.payload ->> 'refund_amount')::numeric, 0) + v_refund)),
             run_after = now() + interval '2 minutes'
       WHERE o.template_name = 'pharmacy_return_processed'
         AND o.status = 'pending'
         AND o.payload ->> 'sale_id' = NEW.id::text;
      IF NOT FOUND THEN
        PERFORM public.whatsapp_enqueue(
          NULL, NEW.doctor_id, 'pharmacy_return_processed',
          'pharmacy_return_processed:' || NEW.id::text || ':' || floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint::text,
          jsonb_build_object('sale_id', NEW.id, 'patient_id', NEW.patient_id, 'refund_amount', v_refund),
          now() + interval '2 minutes'
        );
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'pharmacy whatsapp enqueue failed for sale %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_a9_pharmacy_sale_whatsapp ON public.pharmacy_sales;
CREATE TRIGGER trg_a9_pharmacy_sale_whatsapp
  AFTER UPDATE OF invoice_id, payment_status, total_amount ON public.pharmacy_sales
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_pharmacy_sale_whatsapp_events();

-- 4. Payment due: one reminder when a patient's oldest unpaid bill turns 7 days old and one at
--    30 days. The one-day windows keep a backlog from flooding patients; the dedupe key (patient
--    + oldest bill + stage) means each stage goes out once. Delivered in daytime (IST).
CREATE OR REPLACE FUNCTION public.enqueue_pharmacy_payment_due_reminders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  r record;
  v_count integer := 0;
BEGIN
  FOR r IN
    WITH oldest AS (
      SELECT DISTINCT ON (s.doctor_id, s.patient_id)
             s.doctor_id, s.patient_id, s.id AS sale_id, s.created_at
        FROM public.pharmacy_sales s
       WHERE s.payment_status = 'unpaid'
         AND s.total_amount > 0
         AND s.patient_id IS NOT NULL
         AND s.created_at < now() - interval '7 days'
         AND s.created_at >= now() - interval '31 days'
       ORDER BY s.doctor_id, s.patient_id, s.created_at
    )
    SELECT o.*,
           CASE WHEN o.created_at >= now() - interval '8 days' THEN 7
                WHEN o.created_at < now() - interval '30 days' THEN 30 END AS stage
      FROM oldest o
     WHERE (o.created_at >= now() - interval '8 days' OR o.created_at < now() - interval '30 days')
       AND public.pharmacy_sale_patient_has_phone(o.patient_id)
  LOOP
    PERFORM public.whatsapp_enqueue(
      NULL, r.doctor_id, 'pharmacy_payment_due',
      'pharmacy_payment_due:' || r.patient_id::text || ':' || r.sale_id::text || ':' || r.stage::text,
      jsonb_build_object('patient_id', r.patient_id, 'stage', r.stage),
      public.whatsapp_daytime(now())
    );
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.pharmacy_sale_patient_has_phone(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_pharmacy_sale_whatsapp_events() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_pharmacy_payment_due_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_pharmacy_payment_due_reminders() TO service_role;

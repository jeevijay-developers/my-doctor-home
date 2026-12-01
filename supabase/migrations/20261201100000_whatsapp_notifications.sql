-- ============================================================================
-- WhatsApp patient notifications (Meta WhatsApp Cloud API, approved templates)
-- ============================================================================
-- Flow: AFTER triggers on public.appointments write rows into public.whatsapp_outbox
-- (never failing, never blocking the write that fired them). The edge function
-- whatsapp-notification-worker runs every 2 minutes (pg_cron + pg_net). It enqueues the
-- time-based reminders, claims due outbox rows, re-checks each one against the
-- appointment's current state, sends the template and logs it in notification_logs.
--
-- At most once: whatsapp_outbox.dedupe_key and notification_logs.dedupe_key are unique.
--
-- Patient lifecycle: appointment messages log appointment_id and leave patient_id NULL.
-- release_provisional_patient() keeps any patient that another table references, so a
-- log row pointing at a provisional patient would stop a cancelled booking from
-- releasing it. Public bookings also have no patient_id until the visit starts.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_net;

-- ---------------------------------------------------------------------------
-- 1. notification_logs: link to appointments, template name, dedupe, delivery
-- ---------------------------------------------------------------------------
ALTER TABLE public.notification_logs ALTER COLUMN patient_id DROP NOT NULL;
ALTER TABLE public.notification_logs
  ADD COLUMN IF NOT EXISTS appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS template_name text,
  ADD COLUMN IF NOT EXISTS dedupe_key text,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS read_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS uq_notification_logs_dedupe_key
  ON public.notification_logs (dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notification_logs_appointment
  ON public.notification_logs (appointment_id) WHERE appointment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notification_logs_provider_message
  ON public.notification_logs (provider_message_id) WHERE provider_message_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. Outbox (service role only: RLS on, no policies, no grants)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.whatsapp_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid REFERENCES public.appointments(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  template_name text NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  run_after timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_outbox_due
  ON public.whatsapp_outbox (run_after) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_whatsapp_outbox_appointment
  ON public.whatsapp_outbox (appointment_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_outbox_doctor
  ON public.whatsapp_outbox (doctor_id);
ALTER TABLE public.whatsapp_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_outbox FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Helpers
-- ---------------------------------------------------------------------------
-- Non-urgent messages (missed visit, review request) are not sent at night: anything
-- falling between 21:00 and 08:00 IST moves to 09:00 IST. The nightly
-- expire_overdue_appointments() job runs just after midnight IST.
CREATE OR REPLACE FUNCTION public.whatsapp_daytime(_ts timestamptz)
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN extract(hour FROM _ts AT TIME ZONE 'Asia/Kolkata') >= 21
      THEN ((((_ts AT TIME ZONE 'Asia/Kolkata')::date + 1) + time '09:00') AT TIME ZONE 'Asia/Kolkata')
    WHEN extract(hour FROM _ts AT TIME ZONE 'Asia/Kolkata') < 8
      THEN ((((_ts AT TIME ZONE 'Asia/Kolkata')::date) + time '09:00') AT TIME ZONE 'Asia/Kolkata')
    ELSE _ts
  END;
$$;

CREATE OR REPLACE FUNCTION public.whatsapp_enqueue(
  _appointment_id uuid, _doctor_id uuid, _template text, _dedupe text,
  _payload jsonb DEFAULT '{}'::jsonb, _run_after timestamptz DEFAULT now()
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  INSERT INTO public.whatsapp_outbox (appointment_id, doctor_id, template_name, dedupe_key, payload, run_after)
  VALUES (_appointment_id, _doctor_id, _template, _dedupe, COALESCE(_payload, '{}'::jsonb), COALESCE(_run_after, now()))
  ON CONFLICT (dedupe_key) DO NOTHING;
END;
$$;

-- Live queue: the first three patients still waiting for a doctor today
-- (0, 1 or 2 ahead) get one "your turn is coming up" message each. Same waiting order
-- and filters as get_my_queue_status: priority DESC, sort_time, created_at, id.
CREATE OR REPLACE FUNCTION public.whatsapp_enqueue_queue_alerts(_doctor_id uuid, _practitioner_id uuid, _date date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  r record;
BEGIN
  IF _date IS DISTINCT FROM (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RETURN;
  END IF;
  FOR r IN
    SELECT a.id, (row_number() OVER (ORDER BY a.priority DESC, a.sort_time, a.created_at, a.id) - 1) AS ahead
      FROM public.appointments a
     WHERE a.doctor_id = _doctor_id
       AND a.practitioner_id IS NOT DISTINCT FROM _practitioner_id
       AND a.date = _date
       AND a.appointment_type = 'clinic'
       AND a.status IN ('pending', 'confirmed')
       AND a.skipped_at IS NULL
       AND a.serving_started_at IS NULL
       AND btrim(COALESCE(a.patient_phone, '')) <> ''
     ORDER BY a.priority DESC, a.sort_time, a.created_at, a.id
     LIMIT 3
  LOOP
    PERFORM public.whatsapp_enqueue(r.id, _doctor_id, 'queue_turn_alert', 'queue_turn_alert:' || r.id::text,
                                    jsonb_build_object('patients_ahead', r.ahead));
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Trigger: appointment events -> outbox
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enqueue_appointment_whatsapp_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  today   date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_id    text := NEW.id::text;
  v_link  text := NULLIF(btrim(COALESCE(NEW.zoom_join_url, NEW.meeting_link, '')), '');
  v_old_link text;
  v_recent boolean := NEW.date >= today - 1;   -- never message about old, back-filled visits
  v_confirm boolean := false;
BEGIN
  BEGIN
    -- Live queue moved (someone called, finished, skipped or left the queue). Runs even when
    -- this row has no phone: the alerts go to the patients behind it.
    IF TG_OP = 'UPDATE' AND NEW.appointment_type = 'clinic' AND NEW.date = today AND (
         (OLD.serving_started_at IS NULL AND NEW.serving_started_at IS NOT NULL)
      OR (OLD.skipped_at IS NULL AND NEW.skipped_at IS NOT NULL)
      OR (OLD.status::text IN ('pending', 'confirmed') AND NEW.status::text NOT IN ('pending', 'confirmed'))
    ) THEN
      PERFORM public.whatsapp_enqueue_queue_alerts(NEW.doctor_id, NEW.practitioner_id, NEW.date);
    END IF;

    IF btrim(COALESCE(NEW.patient_phone, '')) = '' THEN
      RETURN NULL;
    END IF;

    IF TG_OP = 'INSERT' THEN
      IF v_recent AND NEW.status::text = 'pending' THEN
        PERFORM public.whatsapp_enqueue(NEW.id, NEW.doctor_id, 'appointment_booking_received',
                                        'appointment_booking_received:' || v_id);
      END IF;
      v_confirm := v_recent AND NEW.status::text = 'confirmed';
      IF v_recent AND NEW.payment_status::text = 'paid' THEN
        PERFORM public.whatsapp_enqueue(NEW.id, NEW.doctor_id, 'payment_received', 'payment_received:' || v_id);
      END IF;
    ELSE
      v_old_link := NULLIF(btrim(COALESCE(OLD.zoom_join_url, OLD.meeting_link, '')), '');
      v_confirm := v_recent AND NEW.status::text = 'confirmed'
                   AND (OLD.status::text = 'pending'
                        OR (NEW.appointment_type = 'online' AND v_old_link IS NULL AND v_link IS NOT NULL));

      -- Rescheduled (the key carries the new slot, so each move sends once)
      IF (OLD.date IS DISTINCT FROM NEW.date OR OLD.time_slot IS DISTINCT FROM NEW.time_slot)
         AND NEW.status::text IN ('pending', 'confirmed')
         AND OLD.status::text IN ('pending', 'confirmed')
         AND NEW.date >= today THEN
        PERFORM public.whatsapp_enqueue(NEW.id, NEW.doctor_id, 'appointment_rescheduled',
          'appointment_rescheduled:' || v_id || ':' || COALESCE(NEW.reschedule_count, 0)::text || ':'
            || NEW.date::text || ':' || COALESCE(NEW.time_slot::text, ''),
          jsonb_build_object('date', NEW.date, 'time_slot', NEW.time_slot));
      END IF;

      IF OLD.status::text IS DISTINCT FROM 'cancelled' AND NEW.status::text = 'cancelled' AND NEW.date >= today THEN
        PERFORM public.whatsapp_enqueue(NEW.id, NEW.doctor_id, 'appointment_cancelled', 'appointment_cancelled:' || v_id);
      END IF;

      IF v_recent AND OLD.status::text IS DISTINCT FROM 'no_show' AND NEW.status::text = 'no_show' THEN
        PERFORM public.whatsapp_enqueue(NEW.id, NEW.doctor_id, 'appointment_missed', 'appointment_missed:' || v_id,
                                        '{}'::jsonb, public.whatsapp_daytime(now()));
      END IF;

      IF v_recent AND OLD.payment_status::text IS DISTINCT FROM 'paid' AND NEW.payment_status::text = 'paid' THEN
        PERFORM public.whatsapp_enqueue(NEW.id, NEW.doctor_id, 'payment_received', 'payment_received:' || v_id);
      END IF;

      IF OLD.payment_status::text IS DISTINCT FROM 'refunded' AND NEW.payment_status::text = 'refunded' THEN
        PERFORM public.whatsapp_enqueue(NEW.id, NEW.doctor_id, 'payment_refunded', 'payment_refunded:' || v_id);
      END IF;

      IF v_recent AND OLD.status::text IS DISTINCT FROM 'completed' AND NEW.status::text = 'completed' THEN
        PERFORM public.whatsapp_enqueue(NEW.id, NEW.doctor_id, 'review_request', 'review_request:' || v_id,
                                        '{}'::jsonb, public.whatsapp_daytime(now() + interval '2 hours'));
      END IF;
    END IF;

    IF v_confirm THEN
      IF NEW.appointment_type = 'online' THEN
        IF v_link IS NOT NULL THEN
          PERFORM public.whatsapp_enqueue(NEW.id, NEW.doctor_id, 'online_consultation_confirmed',
                                          'online_consultation_confirmed:' || v_id);
        END IF;
      ELSE
        PERFORM public.whatsapp_enqueue(NEW.id, NEW.doctor_id, 'appointment_confirmed', 'appointment_confirmed:' || v_id);
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- A notification must never block or roll back the appointment write.
    RAISE WARNING 'enqueue_appointment_whatsapp_events(%): %', v_id, SQLERRM;
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_appointment_whatsapp_events() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_a8_enqueue_whatsapp ON public.appointments;
CREATE TRIGGER trg_a8_enqueue_whatsapp
  AFTER INSERT OR UPDATE ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_appointment_whatsapp_events();

-- ---------------------------------------------------------------------------
-- 5. Time-based reminders (called by the worker on every run)
-- ---------------------------------------------------------------------------
-- The key carries the slot, so a rescheduled appointment gets reminded again for its new time.
-- A reminder is skipped when the booking itself was made too close to the start time.
CREATE OR REPLACE FUNCTION public.enqueue_whatsapp_time_reminders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  n integer := 0;
  c integer;
BEGIN
  WITH a AS (
    SELECT id, doctor_id, appointment_type, created_at, date, time_slot,
           ((date + time_slot) AT TIME ZONE 'Asia/Kolkata') AS starts_at,
           NULLIF(btrim(COALESCE(zoom_join_url, meeting_link, '')), '') AS link
      FROM public.appointments
     WHERE status = 'confirmed'
       AND time_slot IS NOT NULL
       AND date BETWEEN today AND today + 2
       AND btrim(COALESCE(patient_phone, '')) <> ''
  ), due AS (
    SELECT id, doctor_id, 'appointment_reminder'::text AS tpl,
           'appointment_reminder_24h:' || id || ':' || date || ':' || time_slot AS k
      FROM a
     WHERE appointment_type = 'clinic'
       AND starts_at BETWEEN now() + interval '23 hours' AND now() + interval '25 hours'
       AND created_at < starts_at - interval '6 hours'
    UNION ALL
    SELECT id, doctor_id, 'appointment_reminder',
           'appointment_reminder_2h:' || id || ':' || date || ':' || time_slot
      FROM a
     WHERE appointment_type = 'clinic'
       AND starts_at BETWEEN now() + interval '90 minutes' AND now() + interval '150 minutes'
       AND created_at < starts_at - interval '3 hours'
    UNION ALL
    SELECT id, doctor_id, 'online_consultation_reminder',
           'online_consultation_reminder:' || id || ':' || date || ':' || time_slot
      FROM a
     WHERE appointment_type = 'online' AND link IS NOT NULL
       AND starts_at BETWEEN now() + interval '10 minutes' AND now() + interval '35 minutes'
       AND created_at < starts_at - interval '40 minutes'
  )
  INSERT INTO public.whatsapp_outbox (appointment_id, doctor_id, template_name, dedupe_key)
  SELECT id, doctor_id, tpl, k FROM due
  ON CONFLICT (dedupe_key) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT;
  n := n + c;
  RETURN n;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Claiming due rows (FOR UPDATE SKIP LOCKED: overlapping runs never share a row)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_whatsapp_outbox(batch_limit integer DEFAULT 50)
RETURNS SETOF public.whatsapp_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  -- A run that died mid-send leaves rows in 'processing': retry them, up to 3 attempts.
  UPDATE public.whatsapp_outbox
     SET status = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'pending' END,
         last_error = COALESCE(last_error, 'Worker stopped while processing'),
         processed_at = CASE WHEN attempts >= 3 THEN now() ELSE processed_at END
   WHERE status = 'processing' AND COALESCE(processed_at, created_at) < now() - interval '10 minutes';

  -- Anything still pending a day after it was due is stale: say so instead of sending late.
  UPDATE public.whatsapp_outbox
     SET status = 'skipped', last_error = 'Expired before it could be sent', processed_at = now()
   WHERE status = 'pending' AND run_after < now() - interval '24 hours';

  RETURN QUERY
  UPDATE public.whatsapp_outbox o
     SET status = 'processing', attempts = o.attempts + 1, processed_at = now()
   WHERE o.id IN (
     SELECT id FROM public.whatsapp_outbox
      WHERE status = 'pending' AND run_after <= now()
      ORDER BY run_after
      LIMIT GREATEST(1, LEAST(COALESCE(batch_limit, 50), 200))
      FOR UPDATE SKIP LOCKED)
  RETURNING o.*;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Worker secret (random, generated here, lives only in Vault)
-- ---------------------------------------------------------------------------
-- The cron call sends it as x-worker-secret; the worker checks it through this RPC.
-- No service-role key has to be copied into Vault by hand.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'whatsapp_worker_secret') THEN
    PERFORM vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'whatsapp_worker_secret',
      'Shared secret pg_cron sends to the whatsapp-notification-worker edge function');
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_whatsapp_worker_secret(_secret text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(length(_secret) >= 32 AND _secret = (
    SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'whatsapp_worker_secret' LIMIT 1), false);
$$;

REVOKE ALL ON FUNCTION public.whatsapp_enqueue(uuid, uuid, text, text, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.whatsapp_enqueue_queue_alerts(uuid, uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_whatsapp_time_reminders() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_whatsapp_outbox(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.verify_whatsapp_worker_secret(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_whatsapp_time_reminders() TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_whatsapp_outbox(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.verify_whatsapp_worker_secret(text) TO service_role;

-- ---------------------------------------------------------------------------
-- 8. Schedule: every 2 minutes
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'whatsapp-notification-worker') THEN
    PERFORM cron.unschedule('whatsapp-notification-worker');
  END IF;
END;
$$;

SELECT cron.schedule(
  'whatsapp-notification-worker',
  '*/2 * * * *',
  $$
  SELECT net.http_post(
    url := 'https://atmelijhxsjzjixhdfcu.supabase.co/functions/v1/whatsapp-notification-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-worker-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'whatsapp_worker_secret' LIMIT 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  ) AS request_id;
  $$
);

-- IndexNow worker: remembers which sitemap URLs were already sent, and runs every 30 minutes.
-- Same pattern as the WhatsApp worker: random secret in Vault, pg_cron -> pg_net -> edge function.

CREATE TABLE IF NOT EXISTS public.indexnow_state (
  url text PRIMARY KEY,
  last_lastmod text,
  pinged_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.indexnow_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.indexnow_state FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.indexnow_state TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'indexnow_worker_secret') THEN
    PERFORM vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'indexnow_worker_secret',
      'Shared secret pg_cron sends to the indexnow-worker edge function');
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_indexnow_worker_secret(_secret text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(length(_secret) >= 32 AND _secret = (
    SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'indexnow_worker_secret' LIMIT 1), false);
$$;
REVOKE ALL ON FUNCTION public.verify_indexnow_worker_secret(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_indexnow_worker_secret(text) TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'indexnow-worker') THEN
    PERFORM cron.unschedule('indexnow-worker');
  END IF;
END;
$$;

SELECT cron.schedule(
  'indexnow-worker',
  '*/30 * * * *',
  $$
  SELECT net.http_post(
    url := 'https://atmelijhxsjzjixhdfcu.supabase.co/functions/v1/indexnow-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-worker-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'indexnow_worker_secret' LIMIT 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  ) AS request_id;
  $$
);

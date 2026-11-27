-- Worker de barridos: pg_cron + pg_net llaman a /api/cazador/tick cada 5 minutos.
-- La programación la hace scripts/configurar.mjs con la service role (el secreto no
-- se escribe en ningún archivo del repo ni lo ve nadie más).
-- Las extensiones solo existen en Supabase: en un Postgres común se saltean.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_net') THEN
    CREATE SCHEMA IF NOT EXISTS extensions;
    CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION cazador_programar_tick(p_url TEXT, p_secreto TEXT)
RETURNS BIGINT AS $$
DECLARE
  v_id BIGINT;
BEGIN
  IF p_url !~ '^https://' OR length(p_secreto) < 24 THEN
    RAISE EXCEPTION 'URL https y secreto de al menos 24 caracteres';
  END IF;
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'cazador-tick';
  SELECT cron.schedule(
    'cazador-tick',
    '*/5 * * * *',
    format(
      $cmd$SELECT net.http_post(url := %L, headers := jsonb_build_object('Content-Type', 'application/json', 'x-cazador-cron', %L), body := '{}'::jsonb, timeout_milliseconds := 60000)$cmd$,
      p_url || '/api/cazador/tick', p_secreto)
  ) INTO v_id;
  RETURN v_id;
END $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE EXECUTE ON FUNCTION cazador_programar_tick(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION cazador_programar_tick(TEXT, TEXT) TO service_role;

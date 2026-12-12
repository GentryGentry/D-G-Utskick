-- Schedules the sending worker: once a minute Supabase calls POST /api/worker on the app (D-006).
-- NOT a migration: it needs the extensions pg_cron and pg_net and two secrets, and the local test database has neither.
-- Run it by hand, once per Supabase project, in SQL Editor. Never commit real values into this file.
--
-- Before running:
--   1. Supabase -> Database -> Extensions: switch ON "pg_cron" and "pg_net". (Vault is on by default.)
--   2. Replace the two <...> values below with the real ones, run ONLY step A, then delete the values from the editor.
--      <APP_URL>   e.g. https://utskick.danielssongentry.se
--      <SECRET>    exactly the value of WORKER_SHARED_SECRET in the app's environment (at least 32 characters)

-- A. Store the address and the secret in Vault (encrypted at rest). Run once. To change later, use update_secret.
select vault.create_secret('<APP_URL>/api/worker', 'dg_worker_url');
select vault.create_secret('<SECRET>', 'dg_worker_secret');

-- B. The function cron calls. Reads the two secrets, does nothing if either is missing.
create or replace function private.call_worker() returns void
language plpgsql security definer set search_path = '' as $$
declare u text; s text;
begin
  select decrypted_secret into u from vault.decrypted_secrets where name = 'dg_worker_url';
  select decrypted_secret into s from vault.decrypted_secrets where name = 'dg_worker_secret';
  if u is null or s is null then return; end if;
  perform net.http_post(
    url := u,
    headers := jsonb_build_object('Authorization', 'Bearer ' || s, 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000);
end $$;
revoke all on function private.call_worker() from public, anon, authenticated;

-- C. Every minute. Re-running replaces the job with the same name.
select cron.schedule('dg-worker', '* * * * *', $$select private.call_worker()$$);

-- Check that it runs (a minute later):
--   select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
--   select status_code, created from net._http_response order by created desc limit 5;   -- 200 = the worker answered
-- Stop it (for example while testing, or if something is wrong):
--   select cron.unschedule('dg-worker');

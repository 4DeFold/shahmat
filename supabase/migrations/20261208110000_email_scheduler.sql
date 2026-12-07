-- Supabase provides these extensions; PGlite test databases do not.
-- The worker token is created out-of-band in Vault and Edge Function Secrets.
do $$ begin
 if exists(select 1 from pg_available_extensions where name='pg_net') then create extension if not exists pg_net with schema extensions; end if;
 if exists(select 1 from pg_available_extensions where name='pg_cron') then create extension if not exists pg_cron; end if;
end $$;

-- pg_net has broad table grants by default. Use a short-lived single-use HMAC,
-- never a bearer secret in its queue. Edge verification precedes nonce claim.
create table public.email_dispatch_nonces (nonce uuid primary key, issued_at timestamptz not null default now());
alter table public.email_dispatch_nonces enable row level security;
revoke all on public.email_dispatch_nonces from public,anon,authenticated;
create function public.email_consume_nonce(p_nonce uuid,p_issued bigint) returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare accepted uuid;
begin
 if p_nonce is null or p_issued is null or abs(extract(epoch from clock_timestamp())-p_issued)>120 then return false; end if;
 delete from public.email_dispatch_nonces where issued_at<now()-interval '10 minutes';
 insert into public.email_dispatch_nonces(nonce) values(p_nonce) on conflict do nothing returning nonce into accepted;
 return accepted is not null;
end $$;
revoke all on function public.email_consume_nonce(uuid,bigint) from public,anon,authenticated;
grant execute on function public.email_consume_nonce(uuid,bigint) to service_role;
create function public.email_dispatch_request(p_schedule boolean) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare secret text; nonce uuid:=gen_random_uuid(); issued bigint:=floor(extract(epoch from clock_timestamp())); payload text; signature text;
begin
 select decrypted_secret into secret from vault.decrypted_secrets where name='shahmat_email_worker_secret';
 if secret is null or p_schedule is null then return; end if;
 payload:=nonce::text||':'||issued::text||':'||p_schedule::text;
 signature:=encode(extensions.hmac(convert_to(payload,'utf8'),convert_to(secret,'utf8'),'sha256'),'hex');
 perform net.http_post(url:='https://eswyxbyddkajysogtglp.supabase.co/functions/v1/mail-dispatch',headers:='{"Content-Type":"application/json"}'::jsonb,body:=jsonb_build_object('action','dispatch','schedule',p_schedule,'nonce',nonce,'issued',issued,'signature',signature),timeout_milliseconds:=60000);
end $$;
revoke all on function public.email_dispatch_request(boolean) from public,anon,authenticated;
create or replace function public.email_dispatch_invitation() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if new.kind='invitation' then perform public.email_dispatch_request(false); end if;
 return new;
exception when others then return new;
end $$;
drop trigger if exists email_invitation_dispatch on public.email_notification_jobs;
create trigger email_invitation_dispatch after insert on public.email_notification_jobs for each row execute function public.email_dispatch_invitation();
do $$ begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.unschedule(jobid) from cron.job where jobname='shahmat-email-notifications';
  perform cron.schedule('shahmat-email-notifications','17 * * * *',$cron$select public.email_dispatch_request(true)$cron$);
  perform cron.unschedule(jobid) from cron.job where jobname='shahmat-email-cleanup';
  perform cron.schedule('shahmat-email-cleanup','3 4 * * *',$cron$delete from public.email_notification_jobs where created_at<now()-interval '90 days'$cron$);
 end if;
end $$;

-- Notifications are opt-in and separate from authentication messages.
create table public.email_preferences (
 user_id uuid primary key references auth.users(id) on delete cascade,
 invitations boolean not null default false,
 reminders boolean not null default false,
 unsubscribe_token uuid not null default gen_random_uuid(),
 updated_at timestamptz not null default now()
);
alter table public.email_preferences enable row level security;
revoke all on public.email_preferences from public, anon, authenticated;
create function public.email_preferences_get() returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare p public.email_preferences%rowtype; begin
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501'; end if;
 select * into p from public.email_preferences where user_id=auth.uid();
 return jsonb_build_object('invitations',coalesce(p.invitations,false),'reminders',coalesce(p.reminders,false));
end $$;
create function public.email_preferences_set(p_invitations boolean,p_reminders boolean) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501'; end if;
 if p_invitations is null or p_reminders is null then raise exception 'invalid_preferences'; end if;
 insert into public.email_preferences(user_id,invitations,reminders) values(auth.uid(),p_invitations,p_reminders)
 on conflict(user_id) do update set invitations=excluded.invitations,reminders=excluded.reminders,
 unsubscribe_token=case when excluded.reminders and not email_preferences.reminders then gen_random_uuid() else email_preferences.unsubscribe_token end,updated_at=now();
 return jsonb_build_object('invitations',p_invitations,'reminders',p_reminders);
end $$;
revoke all on function public.email_preferences_get(),public.email_preferences_set(boolean,boolean) from public,anon;
grant execute on function public.email_preferences_get(),public.email_preferences_set(boolean,boolean) to authenticated;

create table public.email_notification_jobs (
 id uuid primary key default gen_random_uuid(),
 kind text not null check(kind in ('invitation','puzzle_reminder')),
 recipient uuid not null references auth.users(id) on delete cascade,
 sender uuid references auth.users(id) on delete cascade,
 challenge_id uuid unique references public.direct_challenges(id) on delete cascade,
 created_at timestamptz not null default now(), claimed_at timestamptz,
 status text not null default 'pending' check(status in ('pending','claimed','sent','failed','discarded')),
 check((kind='invitation' and challenge_id is not null and sender is not null) or (kind='puzzle_reminder' and challenge_id is null and sender is null))
);
create index email_jobs_pending on public.email_notification_jobs(created_at) where status='pending';
create index email_jobs_recipient on public.email_notification_jobs(recipient,kind,claimed_at desc) where claimed_at is not null;
create index email_jobs_sender on public.email_notification_jobs(sender,claimed_at desc) where claimed_at is not null;
alter table public.email_notification_jobs enable row level security;
revoke all on public.email_notification_jobs from public,anon,authenticated;

-- Notification enqueueing is transactional but never performs network I/O.
create function public.email_enqueue_invitation() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if exists(select 1 from public.email_preferences where user_id=new.recipient and invitations) then
  insert into public.email_notification_jobs(kind,recipient,sender,challenge_id) values('invitation',new.recipient,new.sender,new.id) on conflict(challenge_id) do nothing;
 end if;
 return new;
exception when others then
 -- A failure in optional notifications must never block a chess invitation.
 return new;
end $$;
create trigger email_invitation_enqueue after insert on public.direct_challenges for each row execute function public.email_enqueue_invitation();
revoke all on function public.email_enqueue_invitation() from public,anon,authenticated;

-- Invoked by trusted worker only. A reservation is an attempt, including failures,
-- so SMTP errors and concurrent workers cannot defeat the quota. At-most-once.
create function public.email_notification_claim(p_schedule boolean default false) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare j public.email_notification_jobs%rowtype; u record; sender_name text; t uuid; n integer;
begin
 perform pg_advisory_xact_lock(1041372639);
 update public.email_notification_jobs set status='failed' where status='claimed' and claimed_at<now()-interval '10 minutes';
 update public.email_notification_jobs set status='discarded' where status='pending' and (created_at<now()-interval '2 minutes' and kind='invitation' or created_at<now()-interval '1 day' and kind='puzzle_reminder');
 if p_schedule then
  insert into public.email_notification_jobs(kind,recipient)
  select 'puzzle_reminder',p.user_id from public.email_preferences p
  join auth.users au on au.id=p.user_id and au.email_confirmed_at is not null and au.email is not null
  left join public.online_presence op on op.user_id=p.user_id
  where p.reminders and coalesce(op.last_seen,au.created_at)<now()-interval '14 days'
   and not exists(select 1 from public.email_notification_jobs x where x.recipient=p.user_id and x.kind='puzzle_reminder' and (x.status='pending' or x.claimed_at>now()-interval '30 days'))
  order by coalesce(op.last_seen,au.created_at) limit 20;
 end if;
 select count(*) into n from public.email_notification_jobs where claimed_at>=now()-interval '24 hours';
 if n>=20 then return null; end if;
 loop
  select * into j from public.email_notification_jobs where status='pending' order by case kind when 'invitation' then 0 else 1 end,created_at limit 1 for update skip locked;
  if not found then return null; end if;
  if not exists(select 1 from public.email_preferences p where p.user_id=j.recipient and case j.kind when 'invitation' then p.invitations else p.reminders end)
   or not exists(select 1 from auth.users a where a.id=j.recipient and a.email is not null and a.email_confirmed_at is not null and (a.banned_until is null or a.banned_until<now()))
   or (j.kind='invitation' and (not exists(select 1 from public.direct_challenges c where c.id=j.challenge_id and c.state='pending' and c.expires_at>now()+interval '30 seconds')
       or exists(select 1 from public.email_notification_jobs x where x.recipient=j.recipient and x.kind='invitation' and x.claimed_at>now()-interval '6 hours')
       or (select count(*) from public.email_notification_jobs x where x.sender=j.sender and x.kind='invitation' and x.claimed_at>now()-interval '24 hours')>=5))
   or (j.kind='puzzle_reminder' and (exists(select 1 from public.online_presence o where o.user_id=j.recipient and o.last_seen>=now()-interval '14 days')
       or exists(select 1 from public.email_notification_jobs x where x.recipient=j.recipient and x.kind='puzzle_reminder' and x.claimed_at>now()-interval '30 days'))) then
   update public.email_notification_jobs set status='discarded' where id=j.id; continue;
  end if;
  update public.email_notification_jobs set status='claimed',claimed_at=now() where id=j.id;
  select email into u from auth.users where id=j.recipient;
  select username into sender_name from public.profiles where id=j.sender;
  select unsubscribe_token into t from public.email_preferences where user_id=j.recipient;
  return jsonb_build_object('id',j.id,'kind',j.kind,'email',u.email,'sender',sender_name,'unsubscribe_token',t);
 end loop;
end $$;
create function public.email_notification_finish(p_id uuid,p_success boolean) returns void language sql security definer set search_path=pg_catalog,public as $$
 update public.email_notification_jobs set status=case when p_success then 'sent' else 'failed' end where id=p_id and status='claimed'
$$;
create function public.email_unsubscribe(p_token uuid) returns void language sql security definer set search_path=pg_catalog,public as $$
 update public.email_preferences set reminders=false,unsubscribe_token=gen_random_uuid(),updated_at=now() where unsubscribe_token=p_token
$$;
revoke all on function public.email_notification_claim(boolean),public.email_notification_finish(uuid,boolean),public.email_unsubscribe(uuid) from public,anon,authenticated;
grant execute on function public.email_notification_claim(boolean),public.email_notification_finish(uuid,boolean),public.email_unsubscribe(uuid) to service_role;

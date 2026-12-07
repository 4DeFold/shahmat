-- Reminder times are in Kazakhstan, independently of the browser timezone.
-- Choose a calendar day and then a random whole minute within 24h..8 days;
-- evening (17:00 through 21:59) is selected 70% of the time when available.
-- Stop selecting new slots at 23:28 to allow the minute worker to start safely.
create function public.email_next_reminder(p_after timestamptz) returns timestamptz
language plpgsql volatile set search_path=pg_catalog,public as $$
declare a timestamp:=p_after at time zone 'Asia/Almaty'; d date; lo timestamp; hi timestamp; elo timestamp; ehi timestamp; chosen timestamp;
begin
 select s.day::date, greatest(s.day + interval '7 hours', a + interval '1 day'),
        least(s.day + interval '23 hours 28 minutes', a + interval '8 days')
 into d,lo,hi from generate_series((a+interval '1 day')::date::timestamp,(a+interval '8 days')::date::timestamp,interval '1 day') s(day)
 where date_trunc('minute',greatest(s.day + interval '7 hours', a + interval '1 day')) + case when greatest(s.day + interval '7 hours', a + interval '1 day')>date_trunc('minute',greatest(s.day + interval '7 hours', a + interval '1 day')) then interval '1 minute' else interval '0' end <= date_trunc('minute',least(s.day + interval '23 hours 28 minutes', a + interval '8 days'))
 order by random() limit 1;
 lo:=date_trunc('minute',lo)+case when date_trunc('minute',lo)<lo then interval '1 minute' else interval '0' end;
 hi:=date_trunc('minute',hi);
 elo:=greatest(lo,d::timestamp+interval '17 hours'); ehi:=least(hi,d::timestamp+interval '21 hours 59 minutes');
 if elo<=ehi and random()<0.7 then lo:=elo;hi:=ehi; end if;
 chosen:=lo+floor(random()*(extract(epoch from hi-lo)/60+1))*interval '1 minute';
 return chosen at time zone 'Asia/Almaty';
end $$;
revoke all on function public.email_next_reminder(timestamptz) from public,anon,authenticated;

create table public.email_reminder_schedule (
 user_id uuid primary key references auth.users(id) on delete cascade,
 next_at timestamptz not null
);
alter table public.email_reminder_schedule enable row level security;
revoke all on public.email_reminder_schedule from public,anon,authenticated;

alter table public.email_notification_jobs drop constraint email_notification_jobs_kind_check;
alter table public.email_notification_jobs drop constraint email_notification_jobs_check;
alter table public.email_notification_jobs add constraint email_notification_jobs_kind_check check(kind in ('invitation','puzzle_reminder','rank_change'));
alter table public.email_notification_jobs add constraint email_notification_jobs_shape_check check((kind='invitation' and challenge_id is not null and sender is not null) or (kind in ('puzzle_reminder','rank_change') and challenge_id is null and sender is null));
create unique index email_jobs_one_pending_per_type on public.email_notification_jobs(recipient,kind) where status='pending' and kind in ('puzzle_reminder','rank_change');

-- A baseline is established without emailing; subsequent comparisons match the
-- site's sorting, including default category scores and null overall/puzzle rank.
create table public.email_rank_snapshot (
 user_id uuid not null references auth.users(id) on delete cascade,
 mode text not null check(mode in ('overall','bullet','blitz','rapid','classical','puzzle')),
 current_place bigint, baseline_place bigint,
 primary key(user_id,mode)
);
alter table public.email_rank_snapshot enable row level security;
revoke all on public.email_rank_snapshot from public,anon,authenticated;

create function public.email_refresh_rankings() returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 perform pg_advisory_xact_lock(1041372639);
 with scores as (
  select p.id,p.username::text username,m.mode,
   case when m.mode='overall' then public.rating_overall(p.id,false)
        when m.mode='puzzle' then public.puzzle_public_score(pp.progress)
        else coalesce(r.yar,1000) end score
  from public.profiles p cross join (values('overall'),('bullet'),('blitz'),('rapid'),('classical'),('puzzle')) m(mode)
  left join public.yar_mode_ratings r on r.user_id=p.id and r.mode=m.mode
  left join public.puzzle_progress pp on pp.user_id=p.id
 ), positions as (
  select id,mode,case when score is null then null else row_number() over(partition by mode order by score desc nulls last,lower(username),id) end place from scores
 )
 insert into public.email_rank_snapshot(user_id,mode,current_place,baseline_place)
 select id,mode,place,place from positions
 on conflict(user_id,mode) do update set
  baseline_place=case when not coalesce((select rating from public.email_preferences p where p.user_id=excluded.user_id),true)
    or email_rank_snapshot.current_place is null or excluded.current_place is null then excluded.current_place else email_rank_snapshot.baseline_place end,
  current_place=excluded.current_place;
 delete from public.email_rank_snapshot s where not exists(select 1 from public.profiles p where p.id=s.user_id);
 -- At most one digest per user per rolling day. Reverted changes vanish naturally.
 insert into public.email_notification_jobs(kind,recipient)
 select 'rank_change',s.user_id from public.email_rank_snapshot s
 left join public.email_preferences p on p.user_id=s.user_id
 join auth.users u on u.id=s.user_id and u.email is not null and u.email_confirmed_at is not null
 where coalesce(p.rating,true) and s.current_place is not null and s.baseline_place is not null and s.current_place<>s.baseline_place
 and not exists(select 1 from public.email_notification_jobs j where j.kind='rank_change' and j.recipient=s.user_id and j.claimed_at>now()-interval '1 day')
 group by s.user_id on conflict do nothing;
end $$;
revoke all on function public.email_refresh_rankings() from public,anon,authenticated;

-- Existing users with explicit choices retain them. Missing preference rows get
-- defaults on first scheduling or invitation; no opt-outs are overwritten.
create or replace function public.email_enqueue_invitation() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if coalesce((select invitations from public.email_preferences where user_id=new.recipient),true) then
  insert into public.email_preferences(user_id) values(new.recipient) on conflict(user_id) do nothing;
  insert into public.email_notification_jobs(kind,recipient,sender,challenge_id) values('invitation',new.recipient,new.sender,new.id) on conflict(challenge_id) do nothing;
 end if;
 return new;
exception when others then return new;
end $$;

create function public.email_preferences_schedule_reset() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if old.reminders is distinct from new.reminders then
  delete from public.email_reminder_schedule where user_id=new.user_id;
  update public.email_notification_jobs set status='discarded' where recipient=new.user_id and kind='puzzle_reminder' and status='pending';
 end if;
 if old.rating is distinct from new.rating then
  update public.email_rank_snapshot set baseline_place=current_place where user_id=new.user_id;
  update public.email_notification_jobs set status='discarded' where recipient=new.user_id and kind='rank_change' and status='pending';
 end if;
 return new;
end $$;
create trigger email_preferences_reset after update of reminders,rating on public.email_preferences for each row execute function public.email_preferences_schedule_reset();
revoke all on function public.email_preferences_schedule_reset() from public,anon,authenticated;

create function public.email_scheduler_tick() returns void language plpgsql security definer set search_path=pg_catalog,public,auth as $$
begin
 perform pg_advisory_xact_lock(1041372639);
 insert into public.email_preferences(user_id) select id from auth.users where email is not null and email_confirmed_at is not null on conflict do nothing;
 insert into public.email_reminder_schedule(user_id,next_at)
 select p.user_id,public.email_next_reminder(now()) from public.email_preferences p join auth.users a on a.id=p.user_id
 where p.reminders and a.email is not null and a.email_confirmed_at is not null
 and not exists(select 1 from public.email_reminder_schedule s where s.user_id=p.user_id) on conflict do nothing;
 insert into public.email_notification_jobs(kind,recipient)
 select 'puzzle_reminder',s.user_id from public.email_reminder_schedule s join public.email_preferences p on p.user_id=s.user_id
 where p.reminders and s.next_at<=now() on conflict do nothing;
 -- Do not enqueue requests every minute when quota is exhausted or it is night.
 if (now() at time zone 'Asia/Almaty')::time >= time '07:00' and (now() at time zone 'Asia/Almaty')::time < time '23:29'
 and (select count(*) from public.email_notification_jobs where claimed_at>=now()-interval '24 hours')<20
 and exists(select 1 from public.email_notification_jobs where status='pending' and kind in ('puzzle_reminder','rank_change')) then
  perform public.email_dispatch_request(false);
 end if;
end $$;
revoke all on function public.email_scheduler_tick() from public,anon,authenticated;

create or replace function public.email_notification_claim(p_schedule boolean default false) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare j public.email_notification_jobs%rowtype; u record; sender_name text; t uuid; n integer; changes jsonb; local_time time:=(clock_timestamp() at time zone 'Asia/Almaty')::time;
begin
 perform pg_advisory_xact_lock(1041372639);
 update public.email_notification_jobs set status='failed' where status='claimed' and claimed_at<now()-interval '10 minutes';
 update public.email_notification_jobs set status='discarded' where status='pending' and kind='invitation' and created_at<now()-interval '2 minutes';
 select count(*) into n from public.email_notification_jobs where claimed_at>=now()-interval '24 hours';
 if n>=20 then return null; end if;
 loop
  local_time:=(clock_timestamp() at time zone 'Asia/Almaty')::time;
  select * into j from public.email_notification_jobs where status='pending'
   and (kind='invitation' or local_time>=time '07:00' and local_time<time '23:29')
   order by case kind when 'invitation' then 0 else 1 end,created_at limit 1 for update skip locked;
  if not found then return null; end if;
  if not exists(select 1 from public.email_preferences p where p.user_id=j.recipient and case j.kind when 'invitation' then p.invitations when 'puzzle_reminder' then p.reminders else p.rating end)
   or not exists(select 1 from auth.users a where a.id=j.recipient and a.email is not null and a.email_confirmed_at is not null and (a.banned_until is null or a.banned_until<now()))
   or (j.kind='invitation' and (not exists(select 1 from public.direct_challenges c where c.id=j.challenge_id and c.state='pending' and c.expires_at>now()+interval '30 seconds')
       or exists(select 1 from public.email_notification_jobs x where x.recipient=j.recipient and x.kind='invitation' and x.claimed_at>now()-interval '6 hours')
       or (select count(*) from public.email_notification_jobs x where x.sender=j.sender and x.kind='invitation' and x.claimed_at>now()-interval '24 hours')>=5))
   or (j.kind='rank_change' and (exists(select 1 from public.email_notification_jobs x where x.recipient=j.recipient and x.kind='rank_change' and x.claimed_at>now()-interval '1 day')
       or not exists(select 1 from public.email_rank_snapshot s where s.user_id=j.recipient and s.current_place<>s.baseline_place))) then
   update public.email_notification_jobs set status='discarded' where id=j.id; continue;
  end if;
  if j.kind='rank_change' then
   select jsonb_agg(jsonb_build_object('mode',mode,'from',baseline_place,'to',current_place) order by mode) into changes
   from public.email_rank_snapshot where user_id=j.recipient and current_place<>baseline_place;
   update public.email_rank_snapshot set baseline_place=current_place where user_id=j.recipient;
  elsif j.kind='puzzle_reminder' then
   update public.email_reminder_schedule set next_at=public.email_next_reminder(clock_timestamp()) where user_id=j.recipient;
  end if;
  update public.email_notification_jobs set status='claimed',claimed_at=clock_timestamp() where id=j.id;
  select email into u from auth.users where id=j.recipient;
  select username into sender_name from public.profiles where id=j.sender;
  select case when j.kind='rank_change' then rating_unsubscribe_token else unsubscribe_token end into t from public.email_preferences where user_id=j.recipient;
  return jsonb_build_object('id',j.id,'kind',j.kind,'email',u.email,'sender',sender_name,'unsubscribe_token',t,'changes',changes);
 end loop;
end $$;

-- Establish a non-notifying baseline before the scheduled comparisons start.
select public.email_refresh_rankings();
do $$ begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.unschedule(jobid) from cron.job where jobname='shahmat-email-notifications';
  perform cron.schedule('shahmat-email-notifications','* * * * *',$cron$select public.email_scheduler_tick()$cron$);
  perform cron.schedule('shahmat-email-rankings','*/15 * * * *',$cron$select public.email_refresh_rankings()$cron$);
 end if;
end $$;

-- Preserve the previous puzzle progress and replay only the newly introduced
-- ЯР series. Existing Elo, attempts and active puzzles remain intact.
lock table public.puzzle_progress in share row exclusive mode;
create table public.puzzle_progress_rating_units_backup as table public.puzzle_progress;
alter table public.puzzle_progress_rating_units_backup enable row level security;
revoke all on public.puzzle_progress_rating_units_backup from public,anon,authenticated;

-- Old clients also pass through this normalizer. Elo retains the original K=32
-- calculation; puzzle ЯР uses K=20 and the puzzle's published difficulty as an
-- approximate opponent on the same numerical scale. It is not game ЯР.
create or replace function public.puzzle_rebase_1000(p jsonb) returns jsonb
language plpgsql immutable set search_path=pg_catalog as $$
declare entry jsonb; rebuilt jsonb:='[]'::jsonb; score integer:=1000; yar_score integer:=1000; before_score integer; before_yar integer; task_rating double precision; success boolean; raw double precision;
begin
 if p is null then return null; end if;
 if p->>'version' is distinct from '1' or jsonb_typeof(p->'history') is distinct from 'array' then raise exception 'Invalid puzzle progress history' using errcode='22023'; end if;
 for entry in select value from jsonb_array_elements(p->'history') order by (value->>'at')::numeric, value->>'id' collate "C" loop
   if jsonb_typeof(entry->'id') is distinct from 'string' or jsonb_typeof(entry->'success') is distinct from 'boolean' or jsonb_typeof(entry->'rating') is distinct from 'number' or jsonb_typeof(entry->'at') is distinct from 'number' or jsonb_typeof(entry->'themes') is distinct from 'array' then raise exception 'Invalid puzzle result' using errcode='22023'; end if;
   before_score:=score; before_yar:=yar_score; task_rating:=(entry->>'rating')::double precision; success:=(entry->>'success')::boolean;
   score:=greatest(100,least(3000,score+floor(32*((case when success then 1 else 0 end)-1/(1+power(10::double precision,(task_rating-score)/400)))+0.5)::integer));
   raw:=20*((case when success then 1 else 0 end)-1/(1+power(10::double precision,(task_rating-yar_score)/400)));
   yar_score:=greatest(100,least(3000,yar_score+round(raw::numeric)::integer));
   rebuilt:=jsonb_build_array(jsonb_set(jsonb_set(entry,'{delta}',to_jsonb(score-before_score)),'{deltaYar}',to_jsonb(yar_score-before_yar),true)) || rebuilt;
 end loop;
 return jsonb_set(jsonb_set(jsonb_set(jsonb_set(p,'{history}',rebuilt),'{rating}',to_jsonb(score)),'{ratingBase}','1000'::jsonb,true),'{yarRating}',to_jsonb(yar_score),true);
end $$;
-- Refuse to change any existing Elo or historical Elo deltas. This check runs
-- under the table lock, so a concurrent old client cannot invalidate it.
do $$ begin
 if exists(select 1 from public.puzzle_progress where progress is not null and
   (progress->'rating' is distinct from public.puzzle_rebase_1000(progress)->'rating' or
    progress->'history' is distinct from (select jsonb_agg(value - 'deltaYar' order by ord) from jsonb_array_elements(public.puzzle_rebase_1000(progress)->'history') with ordinality e(value,ord)) and jsonb_array_length(progress->'history')>0)) then
  raise exception 'Existing puzzle Elo does not match replay; migration aborted';
 end if;
end $$;
update public.puzzle_progress set progress=public.puzzle_rebase_1000(progress),revision=revision+1,updated_at=now() where progress is not null;

create function public.puzzle_public_yar(p jsonb) returns numeric language sql immutable set search_path=pg_catalog as $$
 select case when jsonb_typeof(p->'history')='array' and jsonb_typeof(p->'yarRating')='number'
 then case when jsonb_array_length(p->'history')>0 and (p->>'yarRating')::numeric between 100 and 3000 then round((p->>'yarRating')::numeric) end end
$$;
revoke all on function public.puzzle_public_yar(jsonb) from public,anon,authenticated;

-- New RPCs coexist with legacy endpoints; places and top 100 use the full
-- precision of the selected rating, with stable name/id tiebreakers.
create function public.rank_leaderboard_unit(p_mode text,p_unit text) returns table(username text,yar numeric,elo numeric,ranked boolean)
language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501'; end if;
 if p_mode is null or p_mode not in ('overall','bullet','blitz','rapid','classical','puzzle') or p_unit is null or p_unit not in ('yar','elo') then raise exception 'invalid mode or unit'; end if;
 return query with scores as (
  select p.id,p.username::text player_name,
   case when p_mode='puzzle' then public.puzzle_public_yar(pp.progress) when p_mode='overall' then public.rating_overall(p.id,false) else coalesce(max(r.yar) filter(where r.mode=p_mode),1000) end raw_yar,
   case when p_mode='puzzle' then public.puzzle_public_score(pp.progress) when p_mode='overall' then public.rating_overall(p.id,true) else coalesce(max(r.elo_shadow) filter(where r.mode=p_mode),1000) end raw_elo,
   case when p_mode='puzzle' then public.puzzle_public_yar(pp.progress) is not null when p_mode='overall' then public.rating_overall(p.id,false) is not null else coalesce(max(r.games) filter(where r.mode=p_mode),0)>=10 end is_ranked
  from public.profiles p left join public.yar_mode_ratings r on r.user_id=p.id left join public.puzzle_progress pp on pp.user_id=p.id group by p.id,p.username,pp.progress
 ) select s.player_name,s.raw_yar,round(s.raw_elo,1),s.is_ranked from scores s
 where p_mode<>'puzzle' or s.raw_yar is not null
 order by case when p_unit='elo' then s.raw_elo else s.raw_yar end desc nulls last,lower(s.player_name),s.id limit 100;
end $$;
create function public.rank_my_position_unit(p_mode text,p_unit text) returns table(username text,yar numeric,elo numeric,ranked boolean,place bigint)
language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501'; end if;
 if p_mode is null or p_mode not in ('overall','bullet','blitz','rapid','classical','puzzle') or p_unit is null or p_unit not in ('yar','elo') then raise exception 'invalid mode or unit'; end if;
 return query with scores as (
  select p.id,p.username::text player_name,
   case when p_mode='puzzle' then public.puzzle_public_yar(pp.progress) when p_mode='overall' then public.rating_overall(p.id,false) else coalesce(max(r.yar) filter(where r.mode=p_mode),1000) end raw_yar,
   case when p_mode='puzzle' then public.puzzle_public_score(pp.progress) when p_mode='overall' then public.rating_overall(p.id,true) else coalesce(max(r.elo_shadow) filter(where r.mode=p_mode),1000) end raw_elo,
   case when p_mode='puzzle' then public.puzzle_public_yar(pp.progress) is not null when p_mode='overall' then public.rating_overall(p.id,false) is not null else coalesce(max(r.games) filter(where r.mode=p_mode),0)>=10 end is_ranked
  from public.profiles p left join public.yar_mode_ratings r on r.user_id=p.id left join public.puzzle_progress pp on pp.user_id=p.id group by p.id,p.username,pp.progress
 ), ordered as (select s.*,row_number() over(order by case when p_unit='elo' then s.raw_elo else s.raw_yar end desc nulls last,lower(s.player_name),s.id) pos from scores s)
 select o.player_name,o.raw_yar,round(o.raw_elo,1),o.is_ranked,case when (case when p_unit='elo' then o.raw_elo else o.raw_yar end) is not null then o.pos end from ordered o where o.id=auth.uid();
end $$;
create function public.profile_rating_units(p_name text) returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare result jsonb;
begin
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501'; end if;
 select jsonb_build_object('elo',jsonb_build_object('overall',public.rating_overall(p.id,true),
  'bullet',coalesce((select round(elo_shadow,1) from public.yar_mode_ratings where user_id=p.id and mode='bullet'),1000),
  'blitz',coalesce((select round(elo_shadow,1) from public.yar_mode_ratings where user_id=p.id and mode='blitz'),1000),
  'rapid',coalesce((select round(elo_shadow,1) from public.yar_mode_ratings where user_id=p.id and mode='rapid'),1000),
  'classical',coalesce((select round(elo_shadow,1) from public.yar_mode_ratings where user_id=p.id and mode='classical'),1000),
  'puzzle',public.puzzle_public_score(pp.progress)), 'puzzle_yar',public.puzzle_public_yar(pp.progress)) into result
 from public.profiles p left join public.puzzle_progress pp on pp.user_id=p.id where lower(p.username)=lower(p_name);
 return result;
end $$;
revoke all on function public.rank_leaderboard_unit(text,text),public.rank_my_position_unit(text,text),public.profile_rating_units(text) from public,anon;
grant execute on function public.rank_leaderboard_unit(text,text),public.rank_my_position_unit(text,text),public.profile_rating_units(text) to authenticated;

-- Preserve the ЯР-based eligibility threshold; expose Elo separately.
create or replace function public.social_clan_detail(p_clan uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare actor uuid:=auth.uid(); result jsonb;
begin
 if actor is null then raise exception 'unauthorized' using errcode='42501'; end if;
 select jsonb_build_object('id',c.id,'name',c.name,'description',c.description,'open',c.open,'min_rating',c.min_rating,'owner',op.username,
 'is_owner',c.owner=actor,'is_member',exists(select 1 from public.social_clan_members where clan_id=c.id and user_id=actor),
 'requested',exists(select 1 from public.social_clan_requests where clan_id=c.id and user_id=actor),
 'members',coalesce((select jsonb_agg(jsonb_build_object('username',p.username,'owner',m.user_id=c.owner,'rating',public.rating_overall(m.user_id,false),'rating_elo',public.rating_overall(m.user_id,true)) || public.social_member_activity(m.user_id) order by (m.user_id=c.owner) desc,lower(p.username)) from public.social_clan_members m join public.profiles p on p.id=m.user_id where m.clan_id=c.id),'[]'::jsonb),
 'requests',case when c.owner=actor then coalesce((select jsonb_agg(jsonb_build_object('username',p.username) order by q.created_at) from public.social_clan_requests q join public.profiles p on p.id=q.user_id where q.clan_id=c.id),'[]'::jsonb) else '[]'::jsonb end)
 into result from public.social_clans c join public.profiles op on op.id=c.owner where c.id=p_clan;
 return result;
end $$;



create or replace function public.social_clans_snapshot(p_search text default '') returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare actor uuid:=auth.uid(); my_clan uuid;
begin
 if actor is null then raise exception 'unauthorized' using errcode='42501'; end if;
 select clan_id into my_clan from public.social_clan_members where user_id=actor;
 return jsonb_build_object(
  'clans',coalesce((with matching as materialized (select c.* from public.social_clans c where strpos(lower(c.name),lower(trim(coalesce(p_search,''))))>0), scores as materialized (select m.clan_id,m.user_id,public.rating_overall(m.user_id,false) score,public.rating_overall(m.user_id,true) elo_score from public.social_clan_members m join matching c on c.id=m.clan_id) select jsonb_agg(to_jsonb(x) order by x.rating desc nulls last,lower(x.name),x.id) from (select c.id,c.name,c.description,c.open,count(s.user_id)::int members,round(avg(s.score)) rating,round(avg(s.elo_score)) rating_elo,count(s.score)::int rated,exists(select 1 from public.social_clan_requests q where q.clan_id=c.id and q.user_id=actor) requested from matching c left join scores s on s.clan_id=c.id group by c.id,c.name,c.description,c.open order by rating desc nulls last,lower(c.name),c.id ) x),'[]'::jsonb),
  'my_clan',my_clan,
  'owned',exists(select 1 from public.social_clans where id=my_clan and owner=actor)
 );
end $$;


create or replace function public.spectator_game(p_game uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare result jsonb;
begin
 if auth.uid() is null then raise exception 'unauthorized'; end if;
 select jsonb_build_object('id',g.id,'white_name',w.username,'black_name',b.username,'mode',g.mode,'status',g.status,
  'result',g.result,'reason',g.reason,'moves',g.moves,'turn',g.turn,'version',g.version,
  'white_ms',case when g.status='active' and g.turn='w' then greatest(0,g.white_ms-floor(extract(epoch from (clock_timestamp()-g.turn_started_at))*1000)::bigint) else g.white_ms end,
  'black_ms',case when g.status='active' and g.turn='b' then greatest(0,g.black_ms-floor(extract(epoch from (clock_timestamp()-g.turn_started_at))*1000)::bigint) else g.black_ms end,
  'white_yar',coalesce(wr.yar,1000),'black_yar',coalesce(br.yar,1000),'white_elo',coalesce(wr.elo_shadow,1000),'black_elo',coalesce(br.elo_shadow,1000)) into result
 from public.online_games g join public.profiles w on w.id=g.white_id join public.profiles b on b.id=g.black_id
 left join public.yar_mode_ratings wr on wr.user_id=g.white_id and wr.mode=g.mode
 left join public.yar_mode_ratings br on br.user_id=g.black_id and br.mode=g.mode
 where g.id=p_game and (g.status='active' or (g.status='finished' and g.finished_at>clock_timestamp()-interval '10 minutes'));
 return result;
end $$;
-- Capture Elo at game creation; old games use recorded pre-game Elo where it
-- exists, never today's ratings or a guessed value.
alter table public.online_games add column white_elo_at_start numeric, add column black_elo_at_start numeric;
create or replace function public.online_capture_start_ratings() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 select coalesce((select yar from public.yar_mode_ratings where user_id=new.white_id and mode=new.mode),1000),
        coalesce((select yar from public.yar_mode_ratings where user_id=new.black_id and mode=new.mode),1000),
        coalesce((select elo_shadow from public.yar_mode_ratings where user_id=new.white_id and mode=new.mode),1000),
        coalesce((select elo_shadow from public.yar_mode_ratings where user_id=new.black_id and mode=new.mode),1000)
 into new.white_yar_at_start,new.black_yar_at_start,new.white_elo_at_start,new.black_elo_at_start;
 return new;
end $$;
create function public.my_archive_rating_units(p_games uuid[]) returns table(game_id uuid,white_yar numeric,black_yar numeric,white_elo numeric,black_elo numeric)
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501'; end if;
 if coalesce(cardinality(p_games),0)>40 then raise exception 'too many games'; end if;
 return query select g.id,coalesce(g.white_yar_at_start,w.before_yar),coalesce(g.black_yar_at_start,b.before_yar),coalesce(g.white_elo_at_start,w.before_elo),coalesce(g.black_elo_at_start,b.before_elo)
 from public.online_games g left join public.yar_history w on w.game_id=g.id and w.user_id=g.white_id left join public.yar_history b on b.game_id=g.id and b.user_id=g.black_id
 where g.id=any(p_games) and g.status='finished' and auth.uid() in (g.white_id,g.black_id);
end $$;
revoke all on function public.my_archive_rating_units(uuid[]) from public,anon;
grant execute on function public.my_archive_rating_units(uuid[]) to authenticated;

-- Email snapshots follow each recipient's selected unit. Changing the setting
-- creates a fresh baseline rather than sending a spurious ranking-change email.
alter table public.email_rank_snapshot add column unit text not null default 'yar' check(unit in ('yar','elo'));
create or replace function public.email_refresh_rankings() returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 perform pg_advisory_xact_lock(1041372639);
 with scores as (
  select p.id,p.username::text username,m.mode,u.unit,
   case when m.mode='overall' then public.rating_overall(p.id,u.unit='elo')
        when m.mode='puzzle' then case when u.unit='elo' then public.puzzle_public_score(pp.progress) else public.puzzle_public_yar(pp.progress) end
        when u.unit='elo' then coalesce(r.elo_shadow,1000) else coalesce(r.yar,1000) end score
  from public.profiles p cross join (values('overall'),('bullet'),('blitz'),('rapid'),('classical'),('puzzle')) m(mode)
  cross join (values('yar'),('elo')) u(unit)
  left join public.yar_mode_ratings r on r.user_id=p.id and r.mode=m.mode
  left join public.puzzle_progress pp on pp.user_id=p.id
 ), positions as (
  select id,mode,unit,case when score is null then null else row_number() over(partition by mode,unit order by score desc nulls last,lower(username),id) end place from scores
 )
 insert into public.email_rank_snapshot(user_id,mode,current_place,baseline_place,unit)
 select x.id,x.mode,x.place,x.place,x.unit from positions x join auth.users u on u.id=x.id
 where x.unit=case when u.raw_user_meta_data->>'rank_unit'='elo' then 'elo' else 'yar' end
 on conflict(user_id,mode) do update set
  baseline_place=case when email_rank_snapshot.unit<>excluded.unit or not coalesce((select rating from public.email_preferences p where p.user_id=excluded.user_id),true)
    or email_rank_snapshot.current_place is null or excluded.current_place is null then excluded.current_place else email_rank_snapshot.baseline_place end,
  current_place=excluded.current_place,unit=excluded.unit;
 delete from public.email_rank_snapshot s where not exists(select 1 from public.profiles p where p.id=s.user_id);
 insert into public.email_notification_jobs(kind,recipient)
 select 'rank_change',s.user_id from public.email_rank_snapshot s
 left join public.email_preferences p on p.user_id=s.user_id
 join auth.users u on u.id=s.user_id and u.email is not null and u.email_confirmed_at is not null
 where coalesce(p.rating,true) and s.current_place is not null and s.baseline_place is not null and s.current_place<>s.baseline_place
 and not exists(select 1 from public.email_notification_jobs j where j.kind='rank_change' and j.recipient=s.user_id and j.claimed_at>now()-interval '1 day')
 group by s.user_id on conflict do nothing;
end $$;
-- Old pending rank digests describe the previous ordering. Do not send them
-- after the schema change; the next actual change will create a new digest.
update public.email_notification_jobs set status='discarded' where kind='rank_change' and status='pending';
update public.email_rank_snapshot set current_place=null,baseline_place=null;
select public.email_refresh_rankings();

-- A preference switch between snapshots and claim must not send an old-unit digest.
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
   or (j.kind='rank_change' and (exists(select 1 from public.email_rank_snapshot s join auth.users u on u.id=s.user_id where s.user_id=j.recipient and s.unit<>case when u.raw_user_meta_data->>'rank_unit'='elo' then 'elo' else 'yar' end)
       or exists(select 1 from public.email_notification_jobs x where x.recipient=j.recipient and x.kind='rank_change' and x.claimed_at>now()-interval '1 day')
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

-- Show active bot games in the observe list without exposing user IDs or the
-- private bot_games table. Only a fresh activity heartbeat is observable.
create or replace function public.spectator_bot_modes() returns bigint
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare total bigint;
begin
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501'; end if;
 select count(*) into total
 from public.social_bot_activity a
 join public.bot_games g on g.id=a.game_id and g.user_id=a.user_id
 where g.status='active' and a.last_seen>clock_timestamp()-interval '40 seconds';
 return total;
end $$;

create or replace function public.spectator_bot_games(p_offset integer default 0)
returns table(id uuid,white_name text,black_name text,mode text,move_count integer,fen text,moves jsonb,version integer,white_yar numeric,black_yar numeric)
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501'; end if;
 return query
 select g.id,
  case when g.player_color='w' then p.username::text else ('Бот '||g.level::text||' уровня') end,
  case when g.player_color='b' then p.username::text else ('Бот '||g.level::text||' уровня') end,
  'bot'::text,cardinality(g.moves),null::text,to_jsonb(g.moves),cardinality(g.moves),null::numeric,null::numeric
 from public.social_bot_activity a
 join public.bot_games g on g.id=a.game_id and g.user_id=a.user_id
 join public.profiles p on p.id=g.user_id
 where g.status='active' and a.last_seen>clock_timestamp()-interval '40 seconds'
 order by a.last_seen desc,g.updated_at desc,g.id
 limit 50 offset greatest(0,least(coalesce(p_offset,0),10000));
end $$;

create or replace function public.spectator_bot_game(p_game uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare result jsonb;
begin
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501'; end if;
 select jsonb_build_object(
  'id',g.id,
  'white_name',case when g.player_color='w' then p.username else 'Бот '||g.level::text||' уровня' end,
  'black_name',case when g.player_color='b' then p.username else 'Бот '||g.level::text||' уровня' end,
  'mode','bot','status',g.status,'result',g.status,'reason',null,
  'moves',to_jsonb(g.moves),'turn',case when cardinality(g.moves)%2=0 then 'w' else 'b' end,
  'version',cardinality(g.moves),'white_ms',0,'black_ms',0,
  'white_yar',null,'black_yar',null
 ) into result
 from public.social_bot_activity a
 join public.bot_games g on g.id=a.game_id and g.user_id=a.user_id
 join public.profiles p on p.id=g.user_id
 where g.id=p_game and g.status='active'
   and a.last_seen>clock_timestamp()-interval '40 seconds';
 return result;
end $$;

revoke all on function public.spectator_bot_modes(),public.spectator_bot_games(integer),public.spectator_bot_game(uuid) from public,anon,authenticated;
grant execute on function public.spectator_bot_modes(),public.spectator_bot_games(integer),public.spectator_bot_game(uuid) to authenticated;

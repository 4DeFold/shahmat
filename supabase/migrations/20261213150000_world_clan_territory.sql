-- Individual holdings remain untouched. Clan holdings live in an independent world.
create table public.world_clan_ownership (
 cell_id integer primary key references public.world_cells(id),
 clan_id uuid not null references public.social_clans(id) on delete cascade,
 captured_at timestamptz not null default now()
);
alter table public.world_clan_ownership enable row level security;
revoke all on public.world_clan_ownership from public,anon,authenticated;
alter table public.world_games add column world_mode text not null default 'individual' check (world_mode in ('individual','clans')),
 add column clan_id uuid references public.social_clans(id) on delete cascade,
 add constraint world_game_clan_mode check ((world_mode='individual' and clan_id is null) or (world_mode='clans' and clan_id is not null));
drop index public.world_games_active_player_cell;
create unique index world_games_active_player_cell on public.world_games(player_id,cell_id,world_mode) where status='active';

create function public.world_clan_territory() returns table(cell_id integer,owner_id uuid,clan_name text,avatar_piece_set text,avatar_palette text)
language sql stable security definer set search_path=public,pg_temp as $$
 select o.cell_id,c.id,c.name,c.avatar_piece_set,c.avatar_palette from public.world_clan_ownership o join public.social_clans c on c.id=o.clan_id
$$;
revoke all on function public.world_clan_territory() from public,anon;
grant execute on function public.world_clan_territory() to authenticated;

create function public.world_my_clan() returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object('id',c.id,'name',c.name,'avatar_piece_set',c.avatar_piece_set,'avatar_palette',c.avatar_palette)
 from public.social_clan_members m join public.social_clans c on c.id=m.clan_id where m.user_id=auth.uid()
$$;
revoke all on function public.world_my_clan() from public,anon;
grant execute on function public.world_my_clan() to authenticated;

create function public.world_game_start_mode(p_user uuid,p_cell integer,p_color text,p_mode text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare g public.world_games; own_clan uuid;
begin
 if p_color is null or p_color not in ('w','b') or p_mode is null or p_mode not in ('individual','clans') then raise exception 'invalid game options'; end if;
 if p_mode='clans' then
  select clan_id into own_clan from public.social_clan_members where user_id=p_user for share;
  if own_clan is null then return jsonb_build_object('error','no_clan'); end if;
 end if;
 -- Retire an old clan game before locking the cell, matching commit's lock order.
 update public.world_games set status='contested',updated_at=now() where player_id=p_user and cell_id=p_cell and world_mode='clans' and status='active' and clan_id is distinct from own_clan and p_mode='clans';
 perform 1 from public.world_cells where id=p_cell for update;
 if not found then return jsonb_build_object('error','invalid_cell'); end if;
 if (p_mode='individual' and exists(select 1 from public.world_ownership where cell_id=p_cell)) or
    (p_mode='clans' and exists(select 1 from public.world_clan_ownership where cell_id=p_cell)) then
  return jsonb_build_object('error','occupied');
 end if;
 -- A game started for a former clan cannot be resumed on behalf of a new one.
 select * into g from public.world_games where player_id=p_user and cell_id=p_cell and world_mode=p_mode and status='active';
 if not found then
  insert into public.world_games(player_id,cell_id,player_color,world_mode,clan_id) values(p_user,p_cell,p_color,p_mode,own_clan) returning * into g;
 end if;
 return to_jsonb(g);
end $$;
create or replace function public.world_game_start_color(p_user uuid,p_cell integer,p_color text) returns jsonb
language sql security definer set search_path=public,pg_temp as $$ select public.world_game_start_mode(p_user,p_cell,p_color,'individual') $$;
create or replace function public.world_game_start(p_user uuid,p_cell integer) returns jsonb
language sql security definer set search_path=public,pg_temp as $$ select public.world_game_start_mode(p_user,p_cell,'w','individual') $$;

create or replace function public.world_game_commit(p_user uuid,p_game uuid,p_version integer,p_moves text[],p_status text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare g public.world_games;
begin
 select * into g from public.world_games where id=p_game and player_id=p_user for update;
 if not found then return null; end if;
 if g.status<>'active' or g.version<>p_version then return to_jsonb(g); end if;
 if p_status not in ('active','won','lost','draw') or p_moves is null or cardinality(p_moves) not between cardinality(g.moves)+1 and cardinality(g.moves)+2 or cardinality(p_moves)>1000 or p_moves[1:cardinality(g.moves)] is distinct from g.moves then raise exception 'invalid game update'; end if;
 if g.world_mode='clans' then
  perform 1 from public.social_clan_members where user_id=p_user and clan_id=g.clan_id for share;
  if not found then
   update public.world_games set status='contested',version=version+1,updated_at=now() where id=g.id returning * into g;
   return to_jsonb(g);
  end if;
 end if;
 if p_status='won' then
  perform 1 from public.world_cells where id=g.cell_id for update;
  if g.world_mode='clans' then
   insert into public.world_clan_ownership(cell_id,clan_id) values(g.cell_id,g.clan_id) on conflict do nothing;
  else
   insert into public.world_ownership(cell_id,owner_id) values(g.cell_id,p_user) on conflict do nothing;
  end if;
  if not found then p_status:='contested'; end if;
 end if;
 update public.world_games set moves=p_moves,status=p_status,version=version+1,updated_at=now() where id=g.id returning * into g;
 return to_jsonb(g);
end $$;
revoke all on function public.world_game_start_mode(uuid,integer,text,text) from public,anon,authenticated;
grant execute on function public.world_game_start_mode(uuid,integer,text,text) to service_role;

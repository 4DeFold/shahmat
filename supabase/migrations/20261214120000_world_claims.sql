-- Territory can only be awarded by the trusted game arbiter, never by a client.
create table public.world_ownership (
  cell_id integer primary key references public.world_cells(id),
  owner_id uuid not null references auth.users(id) on delete cascade,
  captured_at timestamptz not null default now()
);
create table public.world_games (
  id uuid primary key default gen_random_uuid(),
  cell_id integer not null references public.world_cells(id),
  player_id uuid not null references auth.users(id) on delete cascade,
  moves text[] not null default '{}',
  version integer not null default 0,
  status text not null default 'active' check (status in ('active','won','lost','draw','contested')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index world_games_active_player_cell on public.world_games(player_id,cell_id) where status='active';
alter table public.world_ownership enable row level security;
alter table public.world_games enable row level security;
revoke all on public.world_ownership, public.world_games from public, anon, authenticated;

-- Only public profile data, consistent with public_profile and the rating page.
create function public.world_territory() returns table(cell_id integer, owner_id uuid, username text, avatar text)
language sql stable security definer set search_path=public,pg_temp as $$
 select o.cell_id,o.owner_id,p.username,case when coalesce(r.avatar_unlocked,false) then m.avatar end
 from public.world_ownership o join public.profiles p on p.id=o.owner_id
 left join public.profile_media m on m.user_id=o.owner_id
 left join public.profile_rewards r on r.user_id=o.owner_id
$$;
revoke all on function public.world_territory() from public,anon;
grant execute on function public.world_territory() to authenticated;

-- These functions are service-role only. The edge arbiter authenticates the
-- player and validates chess moves and results before calling them.
create function public.world_game_start(p_user uuid,p_cell integer) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare g public.world_games; owner uuid;
begin
 perform 1 from public.world_cells where id=p_cell for update;
 if not found then return jsonb_build_object('error','invalid_cell'); end if;
 select owner_id into owner from public.world_ownership where cell_id=p_cell;
 if owner is not null then return jsonb_build_object('error','occupied'); end if;
 select * into g from public.world_games where player_id=p_user and cell_id=p_cell and status='active';
 if not found then
  insert into public.world_games(player_id,cell_id) values(p_user,p_cell) returning * into g;
 end if;
 return to_jsonb(g);
end $$;
create function public.world_game_snapshot(p_user uuid,p_game uuid) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select to_jsonb(g) from public.world_games g where g.id=p_game and g.player_id=p_user
$$;
create function public.world_game_commit(p_user uuid,p_game uuid,p_version integer,p_moves text[],p_status text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare g public.world_games; owner uuid;
begin
 select * into g from public.world_games where id=p_game and player_id=p_user for update;
 if not found then return null; end if;
 if g.status<>'active' or g.version<>p_version then return to_jsonb(g); end if;
 if p_status not in ('active','won','lost','draw') or p_moves is null or cardinality(p_moves) not between cardinality(g.moves)+1 and cardinality(g.moves)+2 or cardinality(p_moves)>1000 or p_moves[1:cardinality(g.moves)] is distinct from g.moves then
  raise exception 'invalid game update';
 end if;
 if p_status='won' then
  perform 1 from public.world_cells where id=g.cell_id for update;
  select owner_id into owner from public.world_ownership where cell_id=g.cell_id;
  if owner is null then insert into public.world_ownership(cell_id,owner_id) values(g.cell_id,p_user);
  else p_status:='contested'; end if;
 end if;
 update public.world_games set moves=p_moves,status=p_status,version=version+1,updated_at=now() where id=g.id returning * into g;
 return to_jsonb(g);
end $$;
revoke all on function public.world_game_start(uuid,integer),public.world_game_snapshot(uuid,uuid),public.world_game_commit(uuid,uuid,integer,text[],text) from public,anon,authenticated;
grant execute on function public.world_game_start(uuid,integer),public.world_game_snapshot(uuid,uuid),public.world_game_commit(uuid,uuid,integer,text[],text) to service_role;

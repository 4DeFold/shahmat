-- Preserve existing white-player games and the old start RPC for old clients.
alter table public.world_games add column player_color text not null default 'w' check (player_color in ('w','b'));
create function public.world_game_start_color(p_user uuid,p_cell integer,p_color text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare g public.world_games; owner uuid;
begin
 if p_color is null or p_color not in ('w','b') then raise exception 'invalid color'; end if;
 perform 1 from public.world_cells where id=p_cell for update;
 if not found then return jsonb_build_object('error','invalid_cell'); end if;
 select owner_id into owner from public.world_ownership where cell_id=p_cell;
 if owner is not null then return jsonb_build_object('error','occupied'); end if;
 select * into g from public.world_games where player_id=p_user and cell_id=p_cell and status='active';
 if not found then
  insert into public.world_games(player_id,cell_id,player_color) values(p_user,p_cell,p_color) returning * into g;
 end if;
 return to_jsonb(g);
end $$;
revoke all on function public.world_game_start_color(uuid,integer,text) from public,anon,authenticated;
grant execute on function public.world_game_start_color(uuid,integer,text) to service_role;

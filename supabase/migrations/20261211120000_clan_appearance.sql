-- Clan appearance belongs to the clan, not to the owner's profile.
alter table public.social_clans
 add column avatar_piece_set text not null default 'cburnett' check (avatar_piece_set in ('cburnett','chessnut','fantasy','spatial','celtic','merida','firi','rhosgfx','kiwen-suwi','mono')),
 add column avatar_palette text not null default 'monochrome' check (avatar_palette in ('monochrome','gray','forest','atelier','wood','earth','ocean','amber','lavender','sand'));

create or replace function public.social_clan_detail(p_clan uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare actor uuid:=auth.uid(); result jsonb;
begin
 if actor is null then raise exception 'unauthorized' using errcode='42501'; end if;
 select jsonb_build_object('id',c.id,'name',c.name,'description',c.description,'open',c.open,'min_rating',c.min_rating,'owner',op.username,
 'avatar_piece_set',c.avatar_piece_set,'avatar_palette',c.avatar_palette,
 'is_owner',c.owner=actor,'is_member',exists(select 1 from public.social_clan_members where clan_id=c.id and user_id=actor),
 'requested',exists(select 1 from public.social_clan_requests where clan_id=c.id and user_id=actor),
 'members',coalesce((select jsonb_agg(jsonb_build_object('username',p.username,'owner',m.user_id=c.owner,'rating',public.rating_overall(m.user_id,false),'rating_elo',public.rating_overall(m.user_id,true)) || public.social_member_activity(m.user_id) order by (m.user_id=c.owner) desc,lower(p.username)) from public.social_clan_members m join public.profiles p on p.id=m.user_id where m.clan_id=c.id),'[]'::jsonb),
 'requests',case when c.owner=actor then coalesce((select jsonb_agg(jsonb_build_object('username',p.username) order by q.created_at) from public.social_clan_requests q join public.profiles p on p.id=q.user_id where q.clan_id=c.id),'[]'::jsonb) else '[]'::jsonb end)
 into result from public.social_clans c join public.profiles op on op.id=c.owner where c.id=p_clan;
 return result;
end $$;

create function public.social_clan_set_appearance(p_clan uuid,p_piece_set text,p_palette text) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501'; end if;
 if p_piece_set is null or p_piece_set not in ('cburnett','chessnut','fantasy','spatial','celtic','merida','firi','rhosgfx','kiwen-suwi','mono') or p_palette is null or p_palette not in ('monochrome','gray','forest','atelier','wood','earth','ocean','amber','lavender','sand') then raise exception 'invalid clan appearance' using errcode='22023'; end if;
 update public.social_clans set avatar_piece_set=p_piece_set,avatar_palette=p_palette where id=p_clan and owner=auth.uid();
 if not found then raise exception 'not_owner' using errcode='42501'; end if;
end $$;
revoke all on function public.social_clan_set_appearance(uuid,text,text) from public,anon;
grant execute on function public.social_clan_set_appearance(uuid,text,text) to authenticated;

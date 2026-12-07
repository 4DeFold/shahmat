-- Keep explicit historical choices, while accounts without preferences start enabled.
alter table public.email_preferences alter column invitations set default true;
alter table public.email_preferences alter column reminders set default true;
alter table public.email_preferences add column rating boolean not null default true;
alter table public.email_preferences add column rating_unsubscribe_token uuid not null default gen_random_uuid();

create or replace function public.email_preferences_get() returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare p public.email_preferences%rowtype; begin
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501'; end if;
 insert into public.email_preferences(user_id) values(auth.uid()) on conflict(user_id) do nothing;
 select * into p from public.email_preferences where user_id=auth.uid();
 return jsonb_build_object('invitations',p.invitations,'reminders',p.reminders,'rating',p.rating);
end $$;

-- The old two-argument RPC remains for cached clients; it never resets rating.
create function public.email_preferences_set(p_invitations boolean,p_reminders boolean,p_rating boolean) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501'; end if;
 if p_invitations is null or p_reminders is null or p_rating is null then raise exception 'invalid_preferences'; end if;
 insert into public.email_preferences(user_id,invitations,reminders,rating) values(auth.uid(),p_invitations,p_reminders,p_rating)
 on conflict(user_id) do update set invitations=excluded.invitations,reminders=excluded.reminders,rating=excluded.rating,
 unsubscribe_token=case when excluded.reminders and not email_preferences.reminders then gen_random_uuid() else email_preferences.unsubscribe_token end,
 rating_unsubscribe_token=case when excluded.rating and not email_preferences.rating then gen_random_uuid() else email_preferences.rating_unsubscribe_token end,updated_at=now();
 return jsonb_build_object('invitations',p_invitations,'reminders',p_reminders,'rating',p_rating);
end $$;
revoke all on function public.email_preferences_set(boolean,boolean,boolean) from public,anon;
grant execute on function public.email_preferences_set(boolean,boolean,boolean) to authenticated;

create function public.email_unsubscribe_rating(p_token uuid) returns void language sql security definer set search_path=pg_catalog,public as $$
 update public.email_preferences set rating=false,rating_unsubscribe_token=gen_random_uuid(),updated_at=now() where rating_unsubscribe_token=p_token
$$;
revoke all on function public.email_unsubscribe_rating(uuid) from public,anon,authenticated;
grant execute on function public.email_unsubscribe_rating(uuid) to service_role;

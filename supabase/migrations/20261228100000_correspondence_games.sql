-- Correspondence (postal-style) chess. Deliberately separate from online_games,
-- bot_games and the archive views: nothing here feeds my_archive_* or ratings.
-- Writes happen only through the `correspondence` Edge Function (service role),
-- which validates every move with the shared FIDE rules module.
create table public.correspondence_games (
  id uuid primary key default gen_random_uuid(),
  white_id uuid not null references auth.users(id) on delete cascade,
  black_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'active' check (status in ('active','finished')),
  result text check (result in ('white_win','black_win','draw')),
  reason text,
  base_fen text not null default 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  fen text not null,
  turn text not null check (turn in ('w','b')),
  moves text[] not null default '{}',
  deadline_at timestamptz not null,
  draw_offer text check (draw_offer in ('w','b')),
  version integer not null default 0 check (version >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint correspondence_distinct_players check (white_id <> black_id),
  constraint correspondence_result_shape check ((status = 'active') or (result is not null and finished_at is not null))
);
create index correspondence_white_idx on public.correspondence_games(white_id, updated_at desc);
create index correspondence_black_idx on public.correspondence_games(black_id, updated_at desc);
create index correspondence_deadline_idx on public.correspondence_games(deadline_at) where status = 'active';

alter table public.correspondence_games enable row level security;
-- Participants may read their own games directly; there are no client write policies.
create policy "Participants read correspondence games" on public.correspondence_games
  for select to authenticated using ((select auth.uid()) in (white_id, black_id));
revoke all on public.correspondence_games from anon, authenticated;
grant select on public.correspondence_games to authenticated;

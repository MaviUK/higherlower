create table public.players (
  slug text primary key check (slug ~ '^[a-z0-9-]+$'),
  name text not null,
  nationality text,
  position text,
  clubs text[] not null default '{}',
  first_season smallint not null default 2006 check (first_season >= 2006),
  last_season smallint not null default 2025 check (last_season >= first_season),
  appearances integer check (appearances >= 0),
  goals integer check (goals >= 0),
  assists integer check (assists >= 0),
  minutes integer check (minutes >= 0),
  yellow_cards integer check (yellow_cards >= 0),
  red_cards integer check (red_cards >= 0),
  wins integer check (wins >= 0),
  draws integer check (draws >= 0),
  losses integer check (losses >= 0),
  international_caps integer check (international_caps >= 0),
  height_cm integer check (height_cm between 100 and 250),
  weight_kg numeric(5,1) check (weight_kg between 30 and 200),
  clean_sheets integer check (clean_sheets >= 0),
  source_url text not null,
  source_notes text not null default '',
  data_status text not null default 'draft' check (data_status in ('draft','pilot','verified')),
  updated_at timestamptz not null default now(),
  constraint outcome_total check (appearances is null or wins is null or draws is null or losses is null or wins + draws + losses = appearances)
);
alter table public.players enable row level security;
revoke all on public.players from anon, authenticated;
grant select on public.players to anon, authenticated;
grant select, insert, update, delete on public.players to service_role;
create policy "Published player records readable" on public.players for select to anon, authenticated using (data_status in ('pilot','verified'));
comment on table public.players is 'Premier League statistics from the 2006/07 season onward, frozen at end of the stated last_season; international caps and physical measurements are separate biography metrics. Missing data is NULL, never assumed zero.';

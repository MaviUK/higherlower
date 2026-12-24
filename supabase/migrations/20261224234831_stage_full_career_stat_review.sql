create table hl_import.career_stat_review (
  snapshot_date date not null,
  player_slug text not null,
  name text not null,
  first_season smallint not null check (first_season >= 1992),
  last_season smallint not null check (last_season >= first_season),
  previous_period_totals jsonb not null,
  season_totals jsonb not null,
  match_totals jsonb not null,
  disputed_metrics text[] not null default '{}',
  source_snapshots jsonb not null,
  external_evidence jsonb not null default '[]'::jsonb,
  review_state text not null default 'pending' check (review_state in ('pending','verified','blocked')),
  checked_at timestamptz not null default now(),
  primary key (snapshot_date,player_slug),
  check (jsonb_typeof(external_evidence)='array'),
  check ((match_totals->>'appearances')::int = (match_totals->>'wins')::int + (match_totals->>'draws')::int + (match_totals->>'losses')::int)
);
alter table hl_import.career_stat_review enable row level security;
revoke all on table hl_import.career_stat_review from public, anon, authenticated, service_role;
comment on table hl_import.career_stat_review is 'Private non-gameplay snapshot of career-total candidates. Independently verify each statistic and source reuse rights before promoting; current incomplete season excluded.';

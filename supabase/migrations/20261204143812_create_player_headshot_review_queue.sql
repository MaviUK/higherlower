-- Candidate portrait metadata stays private until a reviewer explicitly approves it.
-- Existing player photo_url/photo_credit/photo_license columns are preserved.
create table public.hl_player_headshots (
  player_slug text primary key references public.players(slug) on delete cascade,
  status text not null default 'missing' check(status in ('missing','needs_review','blocked','approved','error')),
  wikidata_id text check(wikidata_id is null or wikidata_id ~ '^Q[1-9][0-9]*$'),
  commons_file text,
  source_url text check(source_url is null or source_url ~ '^https://commons\.wikimedia\.org/wiki/File:'),
  original_url text check(original_url is null or original_url ~ '^https://upload\.wikimedia\.org/'),
  thumbnail_url text check(thumbnail_url is null or thumbnail_url ~ '^https://upload\.wikimedia\.org/'),
  author text,
  license_name text,
  license_url text check(license_url is null or license_url ~ '^https://creativecommons\.org/(licenses/(by|by-sa)/(2\.0|2\.5|3\.0|4\.0)/|publicdomain/zero/1\.0/)$'),
  image_width integer check(image_width is null or image_width>0),
  image_height integer check(image_height is null or image_height>0),
  identity_evidence jsonb not null default '{}'::jsonb,
  review_notes text not null default '',
  checked_at timestamptz,
  approved_at timestamptz,
  check(status<>'approved' or (
    commons_file is not null and source_url is not null and original_url is not null and thumbnail_url is not null
    and nullif(btrim(author),'') is not null and nullif(btrim(license_name),'') is not null and license_url is not null
    and nullif(btrim(review_notes),'') is not null and approved_at is not null
    and checked_at is not null and identity_evidence<>'{}'::jsonb))
);
alter table public.hl_player_headshots enable row level security;
revoke all on public.hl_player_headshots from public,anon,authenticated;
grant select,insert,update,delete on public.hl_player_headshots to service_role;
insert into public.hl_player_headshots(player_slug)
select slug from public.players where slug ~ '^pl-[0-9]+$' on conflict do nothing;
comment on table public.hl_player_headshots is 'Private portrait candidate and licence review queue. No automatic publication. Keep source, creator and exact licence with every approved photo.';

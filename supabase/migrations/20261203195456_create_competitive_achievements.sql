-- Permanent achievements earned only from server-validated competitive answers.
create table public.hl_play_days (
  token_hash text not null references public.hl_ranked_guests(token_hash) on delete cascade,
  played_on date not null,
  primary key(token_hash,played_on)
);
create table public.hl_achievements (
  token_hash text not null references public.hl_ranked_guests(token_hash) on delete cascade,
  code text not null check (code in ('debut','on_fire','clinical','world_class','legend','centurion','perfect_day','regular')),
  unlocked_at timestamptz not null,
  primary key(token_hash,code)
);
alter table public.hl_play_days enable row level security;
alter table public.hl_achievements enable row level security;
revoke all on public.hl_play_days,public.hl_achievements from public,anon,authenticated;
grant select,insert on public.hl_play_days,public.hl_achievements to service_role;

create function public.hl_record_achievement_answer(p_token_hash text,p_score integer,p_day date,p_answered_at timestamptz,p_perfect boolean)
returns void language plpgsql security invoker set search_path='' as $fn$
begin
  insert into public.hl_play_days(token_hash,played_on) values(p_token_hash,p_day) on conflict do nothing;
  insert into public.hl_achievements(token_hash,code,unlocked_at)
    select p_token_hash,m.code,p_answered_at
    from (values ('debut',1),('on_fire',5),('clinical',10),('world_class',25),('legend',50),('centurion',100)) m(code,threshold)
    where p_score>=m.threshold
    on conflict do nothing;
  if p_perfect then
    insert into public.hl_achievements(token_hash,code,unlocked_at) values(p_token_hash,'perfect_day',p_answered_at) on conflict do nothing;
  end if;
  if not exists (
    select 1 from generate_series(0,6) i
    where not exists (select 1 from public.hl_play_days d where d.token_hash=p_token_hash and d.played_on=p_day-i)
  ) then
    insert into public.hl_achievements(token_hash,code,unlocked_at) values(p_token_hash,'regular',p_answered_at) on conflict do nothing;
  end if;
end;
$fn$;

create function public.hl_ranked_achievement_trigger()
returns trigger language plpgsql security invoker set search_path='' as $fn$
begin
  if new.run_id is not null and new.run_id=old.run_id and new.last_answered_at is not null
    and new.last_answered_at is distinct from old.last_answered_at then
    perform public.hl_record_achievement_answer(new.token_hash,new.score,(new.last_answered_at at time zone 'Europe/London')::date,new.last_answered_at,false);
  end if;
  return new;
end;
$fn$;

create function public.hl_daily_achievement_trigger()
returns trigger language plpgsql security invoker set search_path='' as $fn$
begin
  if new.last_answered_at is not null and new.last_answered_at is distinct from old.last_answered_at then
    perform public.hl_record_achievement_answer(new.token_hash,new.score,new.challenge_date,new.last_answered_at,new.finished and new.score=10);
  end if;
  return new;
end;
$fn$;

create trigger hl_ranked_achievement_answer after update of last_answered_at on public.hl_ranked_guests
for each row execute function public.hl_ranked_achievement_trigger();
create trigger hl_daily_achievement_answer after update of last_answered_at on public.hl_daily_attempts
for each row execute function public.hl_daily_achievement_trigger();

-- Recover only historical evidence actually retained by the earlier releases.
insert into public.hl_play_days(token_hash,played_on)
select token_hash,(best_at at time zone 'Europe/London')::date from public.hl_ranked_guests where best_at is not null
union select token_hash,(last_answered_at at time zone 'Europe/London')::date from public.hl_ranked_guests where last_answered_at is not null
union select token_hash,challenge_date from public.hl_daily_attempts where last_answered_at is not null
union select token_hash,(achieved_at at time zone 'Europe/London')::date from public.hl_period_bests
on conflict do nothing;
insert into public.hl_achievements(token_hash,code,unlocked_at)
select token_hash,code,min(evidence_at) from (
  select g.token_hash,m.code,g.best_at evidence_at from public.hl_ranked_guests g
  cross join (values ('debut',1),('on_fire',5),('clinical',10),('world_class',25),('legend',50),('centurion',100)) m(code,threshold)
  where g.best_score>=m.threshold and g.best_at is not null
  union all
  select a.token_hash,m.code,a.achieved_at from public.hl_daily_attempts a
  cross join (values ('debut',1),('on_fire',5),('clinical',10)) m(code,threshold)
  where a.score>=m.threshold
  union all
  select token_hash,'perfect_day',achieved_at from public.hl_daily_attempts where finished and score=10
  union all
  select d.token_hash,'regular',((d.played_on+1)::timestamp at time zone 'Europe/London')-interval '1 second'
  from public.hl_play_days d where not exists (
    select 1 from generate_series(0,6) i where not exists (
      select 1 from public.hl_play_days x where x.token_hash=d.token_hash and x.played_on=d.played_on-i))
) evidence group by token_hash,code on conflict do nothing;

create function public.hl_achievement_status(p_token_hash text)
returns jsonb language plpgsql stable security invoker set search_path='' as $fn$
declare
  g public.hl_ranked_guests%rowtype;
  today date:=public.hl_uk_day();
  anchor date;
  days integer;
  peak integer;
begin
  select * into g from public.hl_ranked_guests where token_hash=p_token_hash;
  if not found then return jsonb_build_object('error','invalid_profile'); end if;
  anchor:=case when exists(select 1 from public.hl_play_days where token_hash=p_token_hash and played_on=today) then today else today-1 end;
  select coalesce(min(i) filter(where not exists(select 1 from public.hl_play_days d where d.token_hash=p_token_hash and d.played_on=anchor-i)),7)
    into days from generate_series(0,6) i;
  select greatest(g.best_score,coalesce(max(a.score),0)) into peak from public.hl_daily_attempts a where a.token_hash=p_token_hash;
  return jsonb_build_object('nickname',g.nickname,'peak_streak',peak,'consecutive_days',days,
    'day',today,'earned',coalesce((select jsonb_agg(jsonb_build_object('code',code,'unlocked_at',unlocked_at) order by unlocked_at,code)
      from public.hl_achievements where token_hash=p_token_hash),'[]'::jsonb));
end;
$fn$;
revoke all on function public.hl_record_achievement_answer(text,integer,date,timestamptz,boolean),public.hl_ranked_achievement_trigger(),public.hl_daily_achievement_trigger(),public.hl_achievement_status(text) from public,anon,authenticated;
grant execute on function public.hl_record_achievement_answer(text,integer,date,timestamptz,boolean),public.hl_ranked_achievement_trigger(),public.hl_daily_achievement_trigger(),public.hl_achievement_status(text) to service_role;
comment on table public.hl_achievements is 'Permanent competitive achievements; award timestamps written only by server-owned answer processing.';
comment on table public.hl_play_days is 'Distinct UK calendar dates with at least one validated competitive answer.';

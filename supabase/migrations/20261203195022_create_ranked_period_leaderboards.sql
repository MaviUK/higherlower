-- Store independent period bests, even when an answer does not improve all-time best.
create table public.hl_period_bests (
  period text not null check (period in ('weekly','monthly')),
  period_start date not null,
  token_hash text not null references public.hl_ranked_guests(token_hash) on delete cascade,
  score integer not null check (score between 1 and 1000),
  achieved_at timestamptz not null,
  primary key(period,period_start,token_hash)
);
create index hl_period_bests_order on public.hl_period_bests(period,period_start,score desc,achieved_at asc);
create index hl_period_bests_guest on public.hl_period_bests(token_hash);
alter table public.hl_period_bests enable row level security;
revoke all on public.hl_period_bests from public,anon,authenticated;
grant select,insert,update on public.hl_period_bests to service_role;

create function public.hl_period_start(p_period text,p_at timestamptz)
returns date language sql stable security invoker set search_path='' as $fn$
  select case p_period
    when 'weekly' then date_trunc('week',p_at at time zone 'Europe/London')::date
    when 'monthly' then date_trunc('month',p_at at time zone 'Europe/London')::date
  end;
$fn$;

create function public.hl_record_period_best()
returns trigger language plpgsql security invoker set search_path='' as $fn$
begin
  if new.run_id is not null and new.run_id=old.run_id and new.score>old.score and new.last_answered_at is not null then
    insert into public.hl_period_bests(period,period_start,token_hash,score,achieved_at)
    select p.period,public.hl_period_start(p.period,new.last_answered_at),new.token_hash,new.score,new.last_answered_at
    from (values ('weekly'),('monthly')) p(period)
    on conflict(period,period_start,token_hash) do update
      set score=excluded.score,achieved_at=excluded.achieved_at
      where excluded.score>hl_period_bests.score;
  end if;
  return new;
end;
$fn$;
create trigger hl_period_record_score after update of score on public.hl_ranked_guests
  for each row execute function public.hl_record_period_best();

-- Recover previously recorded all-time achievements only; older non-record runs were not stored.
insert into public.hl_period_bests(period,period_start,token_hash,score,achieved_at)
select p.period,public.hl_period_start(p.period,g.best_at),g.token_hash,g.best_score,g.best_at
from public.hl_ranked_guests g cross join (values ('weekly'),('monthly')) p(period)
where g.best_score>0 and g.best_at is not null
on conflict do nothing;

create function public.hl_period_board(p_period text)
returns jsonb language sql stable security invoker set search_path='' as $fn$
  with bounds as (
    select public.hl_period_start(p_period,now()) as start_date
  ), window_bounds as (
    select start_date,case p_period when 'weekly' then start_date+7 when 'monthly' then (start_date+interval '1 month')::date end as next_date
    from bounds
  )
  select case when p_period not in ('weekly','monthly') or p_period is null then jsonb_build_object('error','invalid_period')
    else jsonb_build_object('period',p_period,'start_date',b.start_date,'end_date',b.next_date-1,
      'reset_at',b.next_date::timestamp at time zone 'Europe/London',
      'entries',coalesce((select jsonb_agg(jsonb_build_object('rank',r.rank,'nickname',r.nickname,
       'score',r.score,'achieved_at',r.achieved_at) order by r.rank)
        from (select row_number() over(order by s.score desc,s.achieved_at asc,lower(g.nickname)) rank,
          g.nickname,s.score,s.achieved_at
          from public.hl_period_bests s join public.hl_ranked_guests g on g.token_hash=s.token_hash
          where s.period=p_period and s.period_start=b.start_date
          order by s.score desc,s.achieved_at asc,lower(g.nickname) limit 100) r),'[]'::jsonb))
  end from window_bounds b;
$fn$;
revoke all on function public.hl_period_start(text,timestamptz),public.hl_record_period_best(),public.hl_period_board(text) from public,anon,authenticated;
grant execute on function public.hl_period_start(text,timestamptz),public.hl_record_period_best(),public.hl_period_board(text) to service_role;
comment on table public.hl_period_bests is 'Private UK weekly and monthly ranked-game personal bests. Daily challenge and practice scores excluded.';

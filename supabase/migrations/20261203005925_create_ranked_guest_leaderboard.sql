-- Ranked competition is deliberately isolated from draft statistics.
create table public.hl_ranked_guests (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  nickname text not null check (nickname ~ '^[A-Za-z0-9][A-Za-z0-9 _-]{1,23}$' and nickname=btrim(nickname)),
  best_score integer not null default 0 check (best_score between 0 and 1000),
  best_at timestamptz,
  run_id uuid,
  score integer not null default 0 check (score between 0 and 1000),
  question jsonb,
  used_pairs text[] not null default '{}',
  last_round_id uuid,
  last_guess text,
  last_reply jsonb,
  last_started_at timestamptz,
  last_answered_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  check (best_score>=score),
  check ((best_score=0 and best_at is null) or (best_score>0 and best_at is not null))
);
create unique index hl_ranked_nickname_unique on public.hl_ranked_guests(lower(nickname));
create index hl_ranked_best_order on public.hl_ranked_guests(best_score desc,best_at asc,lower(nickname)) where best_score>0;
alter table public.hl_ranked_guests enable row level security;
revoke all on public.hl_ranked_guests from public,anon,authenticated;
grant select,insert,update,delete on public.hl_ranked_guests to service_role;

-- The entire private question (including the hidden answer) stays server-side.
create function public.hl_pick_round(p_used text[],p_previous text default null)
returns jsonb language sql volatile security invoker set search_path='' as $fn$
  with metrics as materialized (
    select p.slug,p.name,m.metric,m.value
    from public.players p
    cross join lateral (values
      ('goals',p.goals::numeric),
      ('appearances',p.appearances::numeric),
      ('assists',p.assists::numeric),
      ('minutes',p.minutes::numeric),
      ('yellow_cards',p.yellow_cards::numeric),
      ('red_cards',p.red_cards::numeric),
      ('wins',p.wins::numeric),
      ('draws',p.draws::numeric),
      ('losses',p.losses::numeric),
      ('clean_sheets',p.clean_sheets::numeric),
      ('international_caps',p.international_caps::numeric),
      ('international_goals',p.international_goals::numeric),
      ('height_cm',p.height_cm::numeric),
      ('weight_kg',round(p.weight_kg,1)),
      ('win_percentage',case when p.wins<=p.appearances then round(p.wins::numeric*100/nullif(p.appearances,0),1) end),
      ('goals_per_appearance',round(p.goals::numeric/nullif(p.appearances,0),2)),
      ('assists_per_appearance',round(p.assists::numeric/nullif(p.appearances,0),2)),
      ('minutes_per_appearance',round(p.minutes::numeric/nullif(p.appearances,0),1))
    ) m(metric,value)
    where p.data_status='pilot' and p.first_season=2006 and p.last_season=2025 and m.value is not null
  ), choices as (
    select a.slug as a_slug,b.slug as b_slug,a.name as a_name,b.name as b_name,a.metric,a.value as a_value,b.value as b_value,
      least(a.slug,b.slug)||'|'||greatest(a.slug,b.slug)||'|'||a.metric as pair_key
    from metrics a join metrics b on b.metric=a.metric and b.slug<>a.slug and b.value<>a.value
  )
  select jsonb_build_object('id',gen_random_uuid(),'a_slug',c.a_slug,'b_slug',c.b_slug,'a_name',c.a_name,
    'b_name',c.b_name,'metric',c.metric,'a_value',c.a_value,'b_value',c.b_value,'pair_key',c.pair_key)
  from choices c where not(c.pair_key=any(coalesce(p_used,'{}'::text[])))
  order by coalesce(c.a_slug=p_previous,false) desc,random() limit 1;
$fn$;

create function public.hl_public_question(p_question jsonb)
returns jsonb language sql immutable security invoker set search_path='' as $fn$
  select case when p_question is null then null else p_question - 'b_value' - 'pair_key' - 'a_slug' - 'b_slug' end;
$fn$;

create function public.hl_start_ranked(p_token_hash text,p_nickname text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare
  g public.hl_ranked_guests%rowtype;
  q jsonb;
  r uuid := gen_random_uuid();
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' or p_nickname is null
     or p_nickname !~ '^[A-Za-z0-9][A-Za-z0-9 _-]{1,23}$' or p_nickname<>btrim(p_nickname) then
    return jsonb_build_object('error','invalid_profile');
  end if;
  begin
    insert into public.hl_ranked_guests(token_hash,nickname) values(p_token_hash,p_nickname)
      on conflict(token_hash) do nothing;
  exception when unique_violation then
    return jsonb_build_object('error','name_taken');
  end;
  select * into g from public.hl_ranked_guests where token_hash=p_token_hash for update;
  if not found then return jsonb_build_object('error','invalid_profile'); end if;
  if lower(g.nickname)<>lower(p_nickname) then return jsonb_build_object('error','name_locked'); end if;
  if g.last_started_at>clock_timestamp()-interval '2 seconds' then return jsonb_build_object('error','slow_down'); end if;
  q:=public.hl_pick_round('{}'::text[],null);
  if q is null then return jsonb_build_object('error','no_questions'); end if;
  update public.hl_ranked_guests set run_id=r,score=0,question=q,used_pairs=array[q->>'pair_key'],
    last_round_id=null,last_guess=null,last_reply=null,last_started_at=clock_timestamp(),
    last_answered_at=null,expires_at=clock_timestamp()+interval '2 hours'
    where token_hash=p_token_hash;
  return jsonb_build_object('run_id',r,'nickname',g.nickname,'score',0,'best',g.best_score,'question',public.hl_public_question(q));
end;
$fn$;

create function public.hl_answer_ranked(p_token_hash text,p_run_id uuid,p_round_id uuid,p_guess text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare
  g public.hl_ranked_guests%rowtype;
  correct boolean;
  next_q jsonb;
  new_score integer;
  new_best integer;
  reply jsonb;
  answered_at timestamptz;
begin
  if p_guess is null or p_guess not in ('higher','lower') or p_run_id is null or p_round_id is null then
    return jsonb_build_object('error','invalid_answer');
  end if;
  select * into g from public.hl_ranked_guests where token_hash=p_token_hash for update;
  if not found or g.run_id is distinct from p_run_id then return jsonb_build_object('error','run_expired'); end if;
  if g.expires_at is null or g.expires_at<clock_timestamp() then return jsonb_build_object('error','run_expired'); end if;
  -- A lost network response can be retried without granting a second point.
  if g.last_round_id=p_round_id then
    if g.last_guess=p_guess then return g.last_reply; end if;
    return jsonb_build_object('error','round_answered');
  end if;
  if g.question is null or (g.question->>'id')::uuid is distinct from p_round_id then
    return jsonb_build_object('error','round_answered');
  end if;
  if g.last_answered_at>clock_timestamp()-interval '250 milliseconds' then
    return jsonb_build_object('error','slow_down');
  end if;
  correct:=case p_guess when 'higher' then (g.question->>'b_value')::numeric>(g.question->>'a_value')::numeric
                         else (g.question->>'b_value')::numeric<(g.question->>'a_value')::numeric end;
  new_score:=g.score+case when correct then 1 else 0 end;
  new_best:=greatest(g.best_score,new_score);
  answered_at:=clock_timestamp();
  if correct and new_score<1000 then next_q:=public.hl_pick_round(g.used_pairs,g.question->>'b_slug'); end if;
  reply:=jsonb_build_object('correct',correct,'score',new_score,'best',new_best,
    'revealed_value',(g.question->>'b_value')::numeric,'finished',next_q is null,
    'next_question',public.hl_public_question(next_q),'new_best',new_best>g.best_score);
  update public.hl_ranked_guests set score=new_score,best_score=new_best,
    best_at=case when new_best>g.best_score then answered_at else g.best_at end,
    question=next_q,used_pairs=case when next_q is not null then array_append(g.used_pairs,next_q->>'pair_key') else g.used_pairs end,
    last_round_id=p_round_id,last_guess=p_guess,last_reply=reply,last_answered_at=answered_at,
    expires_at=answered_at+interval '2 hours'
    where token_hash=p_token_hash;
  return reply;
end;
$fn$;

create function public.hl_ranked_board()
returns jsonb language sql stable security invoker set search_path='' as $fn$
  select coalesce(jsonb_agg(jsonb_build_object('rank',r.rank,'nickname',r.nickname,'score',r.best_score,'achieved_at',r.best_at) order by r.rank),'[]'::jsonb)
  from (select row_number() over(order by best_score desc,best_at asc,lower(nickname)) as rank,nickname,best_score,best_at
    from public.hl_ranked_guests where best_score>0 order by best_score desc,best_at asc,lower(nickname) limit 100) r;
$fn$;

revoke all on function public.hl_pick_round(text[],text), public.hl_public_question(jsonb),
  public.hl_start_ranked(text,text),public.hl_answer_ranked(text,uuid,uuid,text),public.hl_ranked_board()
  from public,anon,authenticated;
grant execute on function public.hl_pick_round(text[],text),public.hl_public_question(jsonb),
  public.hl_start_ranked(text,text),public.hl_answer_ranked(text,uuid,uuid,text),public.hl_ranked_board()
  to service_role;
comment on table public.hl_ranked_guests is 'Guest-ranked pilot mixed-statistics competition. Stores SHA-256 guest token hashes, one nickname and best streak per guest; private round state. Never exposed directly to visitors.';

-- UK daily challenge: one immutable shared deck and one attempt per guest/day.
create table public.hl_daily_decks (
  challenge_date date primary key,
  questions jsonb not null check (jsonb_typeof(questions)='array' and jsonb_array_length(questions)=10),
  created_at timestamptz not null default now()
);
create table public.hl_daily_attempts (
  challenge_date date not null references public.hl_daily_decks(challenge_date),
  token_hash text not null references public.hl_ranked_guests(token_hash),
  run_id uuid not null unique default gen_random_uuid(),
  score integer not null default 0 check (score between 0 and 10),
  finished boolean not null default false,
  started_at timestamptz not null default now(),
  achieved_at timestamptz not null default now(),
  last_round_id uuid,
  last_guess text,
  last_reply jsonb,
  last_answered_at timestamptz,
  primary key(challenge_date,token_hash),
  check (score<10 or finished)
);
create index hl_daily_attempt_order on public.hl_daily_attempts(challenge_date,score desc,achieved_at asc);
create index hl_daily_attempt_guest on public.hl_daily_attempts(token_hash);
alter table public.hl_daily_decks enable row level security;
alter table public.hl_daily_attempts enable row level security;
revoke all on public.hl_daily_decks,public.hl_daily_attempts from public,anon,authenticated;
grant select,insert,update on public.hl_daily_decks,public.hl_daily_attempts to service_role;

create function public.hl_uk_day()
returns date language sql stable security invoker set search_path='' as $fn$
  select (now() at time zone 'Europe/London')::date;
$fn$;

create function public.hl_daily_reset_at(p_date date)
returns timestamptz language sql immutable security invoker set search_path='' as $fn$
  select (p_date+1)::timestamp at time zone 'Europe/London';
$fn$;

create function public.hl_ensure_daily_deck(p_day date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare
  deck jsonb;
  q jsonb;
  used text[] := '{}';
  previous text;
begin
  if p_day is distinct from public.hl_uk_day() then return null; end if;
  select questions into deck from public.hl_daily_decks where challenge_date=p_day;
  if found then return deck; end if;
  -- Serialize the first creation; never replace an existing day's deck.
  perform pg_advisory_xact_lock(612030, p_day-date '2000-01-01');
  select questions into deck from public.hl_daily_decks where challenge_date=p_day;
  if found then return deck; end if;
  deck:='[]'::jsonb;
  for i in 1..10 loop
    q:=public.hl_pick_round(used,previous);
    if q is null then return null; end if;
    deck:=deck||jsonb_build_array(q);
    used:=array_append(used,q->>'pair_key');
    previous:=q->>'b_slug';
  end loop;
  insert into public.hl_daily_decks(challenge_date,questions) values(p_day,deck);
  return deck;
end;
$fn$;

create function public.hl_start_daily(p_token_hash text,p_nickname text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare
  d date:=public.hl_uk_day();
  g public.hl_ranked_guests%rowtype;
  a public.hl_daily_attempts%rowtype;
  deck jsonb;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' or p_nickname is null
    or p_nickname !~ '^[A-Za-z0-9][A-Za-z0-9 _-]{1,23}$' or p_nickname<>btrim(p_nickname) then
    return jsonb_build_object('error','invalid_profile');
  end if;
  begin
    insert into public.hl_ranked_guests(token_hash,nickname) values(p_token_hash,p_nickname)
      on conflict(token_hash) do nothing;
  exception when unique_violation then return jsonb_build_object('error','name_taken');
  end;
  select * into g from public.hl_ranked_guests where token_hash=p_token_hash for update;
  if not found then return jsonb_build_object('error','invalid_profile'); end if;
  if lower(g.nickname)<>lower(p_nickname) then return jsonb_build_object('error','name_locked'); end if;
  deck:=public.hl_ensure_daily_deck(d);
  if deck is null then return jsonb_build_object('error','no_questions'); end if;
  insert into public.hl_daily_attempts(challenge_date,token_hash) values(d,p_token_hash)
    on conflict(challenge_date,token_hash) do nothing;
  select * into a from public.hl_daily_attempts where challenge_date=d and token_hash=p_token_hash;
  return jsonb_build_object('run_id',a.run_id,'nickname',g.nickname,'score',a.score,'best',a.score,
    'day',d,'total',10,'reset_at',public.hl_daily_reset_at(d),'finished',a.finished,
    'question',case when not a.finished then public.hl_public_question(deck->a.score) end);
end;
$fn$;

create function public.hl_answer_daily(p_token_hash text,p_run_id uuid,p_round_id uuid,p_guess text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare
  d date:=public.hl_uk_day();
  a public.hl_daily_attempts%rowtype;
  deck jsonb;
  q jsonb;
  n integer;
  correct boolean;
  done boolean;
  reply jsonb;
  t timestamptz:=clock_timestamp();
begin
  if p_guess is null or p_guess not in ('higher','lower') or p_run_id is null or p_round_id is null then
    return jsonb_build_object('error','invalid_answer');
  end if;
  select * into a from public.hl_daily_attempts where challenge_date=d and token_hash=p_token_hash and run_id=p_run_id for update;
  if not found then return jsonb_build_object('error','daily_expired'); end if;
  if a.last_round_id=p_round_id then
    if a.last_guess=p_guess then return a.last_reply; end if;
    return jsonb_build_object('error','round_answered');
  end if;
  if a.finished then return jsonb_build_object('error','daily_finished'); end if;
  select questions into deck from public.hl_daily_decks where challenge_date=d;
  q:=deck->a.score;
  if q is null or (q->>'id')::uuid is distinct from p_round_id then return jsonb_build_object('error','round_answered'); end if;
  if a.last_answered_at>t-interval '250 milliseconds' then return jsonb_build_object('error','slow_down'); end if;
  correct:=case when p_guess='higher' then (q->>'b_value')::numeric>(q->>'a_value')::numeric
    else (q->>'b_value')::numeric<(q->>'a_value')::numeric end;
  n:=a.score+case when correct then 1 else 0 end;
  done:=not correct or n=10;
  reply:=jsonb_build_object('correct',correct,'score',n,'best',n,'day',d,'total',10,
    'revealed_value',(q->>'b_value')::numeric,'finished',done,
    'next_question',case when not done then public.hl_public_question(deck->n) end,'new_best',correct);
  update public.hl_daily_attempts set score=n,finished=done,
    achieved_at=case when correct then t else achieved_at end,
    last_round_id=p_round_id,last_guess=p_guess,last_reply=reply,last_answered_at=t
    where challenge_date=d and token_hash=p_token_hash;
  return reply;
end;
$fn$;

create function public.hl_daily_board()
returns jsonb language sql stable security invoker set search_path='' as $fn$
  select jsonb_build_object('day',public.hl_uk_day(),'reset_at',public.hl_daily_reset_at(public.hl_uk_day()),
    'total',10,'entries',coalesce((select jsonb_agg(jsonb_build_object('rank',r.rank,'nickname',r.nickname,
       'score',r.score,'finished',r.finished) order by r.rank)
      from (select row_number() over(order by a.score desc,a.achieved_at asc,lower(g.nickname)) rank,
        g.nickname,a.score,a.finished from public.hl_daily_attempts a
        join public.hl_ranked_guests g on g.token_hash=a.token_hash
        where a.challenge_date=public.hl_uk_day() and (a.score>0 or a.finished)
        order by a.score desc,a.achieved_at asc,lower(g.nickname) limit 100) r),'[]'::jsonb));
$fn$;

revoke all on function public.hl_uk_day(),public.hl_daily_reset_at(date),public.hl_ensure_daily_deck(date),
 public.hl_start_daily(text,text),public.hl_answer_daily(text,uuid,uuid,text),public.hl_daily_board()
 from public,anon,authenticated;
grant execute on function public.hl_uk_day(),public.hl_daily_reset_at(date),public.hl_ensure_daily_deck(date),
 public.hl_start_daily(text,text),public.hl_answer_daily(text,uuid,uuid,text),public.hl_daily_board()
 to service_role;
comment on table public.hl_daily_decks is 'Immutable daily pilot questions; private answers, created on first play by UK date.';
comment on table public.hl_daily_attempts is 'One resumable scored attempt per guest per UK date; independent of all-time ranked streaks.';

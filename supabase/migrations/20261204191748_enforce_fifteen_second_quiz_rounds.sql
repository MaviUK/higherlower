-- Per-question clocks are private and authoritative for competitive play.
-- Do not expose an upcoming question before the user opens it.
alter table public.hl_ranked_guests add column question_opened_at timestamptz;
alter table public.hl_daily_attempts add column question_opened_at timestamptz;
alter table public.hl_friend_attempts add column question_opened_at timestamptz;

create function public.hl_open_timed_question(p_token_hash text,p_run_id uuid,p_mode text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare
  g public.hl_ranked_guests%rowtype;
  d public.hl_daily_attempts%rowtype;
  f public.hl_friend_attempts%rowtype;
  c public.hl_friend_challenges%rowtype;
  deck jsonb; q jsonb; opened timestamptz; t timestamptz; remaining integer;
begin
  if p_run_id is null or p_token_hash is null or p_mode is null or p_mode not in ('ranked','daily','friend') then
    return jsonb_build_object('error','invalid_request');
  end if;
  if p_mode='ranked' then
    select * into g from public.hl_ranked_guests where token_hash=p_token_hash and run_id=p_run_id for update;
    if not found or g.expires_at is null or g.expires_at<=clock_timestamp() then return jsonb_build_object('error','run_expired');end if;
    q:=g.question;
    if q is null then return jsonb_build_object('error','round_answered');end if;
    opened:=coalesce(g.question_opened_at,clock_timestamp());
    if g.question_opened_at is null then update public.hl_ranked_guests set question_opened_at=opened where token_hash=p_token_hash;end if;
  elsif p_mode='daily' then
    select * into d from public.hl_daily_attempts where challenge_date=public.hl_uk_day() and token_hash=p_token_hash and run_id=p_run_id for update;
    if not found then return jsonb_build_object('error','daily_expired');end if;
    if d.finished then return jsonb_build_object('error','daily_finished');end if;
    select questions into deck from public.hl_daily_decks where challenge_date=d.challenge_date;
    q:=deck->d.score;
    if q is null then return jsonb_build_object('error','round_answered');end if;
    opened:=coalesce(d.question_opened_at,clock_timestamp());
    if d.question_opened_at is null then update public.hl_daily_attempts set question_opened_at=opened where challenge_date=d.challenge_date and token_hash=p_token_hash;end if;
  else
    select * into f from public.hl_friend_attempts where run_id=p_run_id and token_hash=p_token_hash for update;
    if not found then return jsonb_build_object('error','run_expired');end if;
    select * into c from public.hl_friend_challenges where id=f.challenge_id;
    if not found or c.expires_at<=clock_timestamp() then return jsonb_build_object('error','challenge_expired');end if;
    if f.finished then return jsonb_build_object('error','challenge_finished');end if;
    q:=c.questions->f.score;
    if q is null then return jsonb_build_object('error','round_answered');end if;
    opened:=coalesce(f.question_opened_at,clock_timestamp());
    if f.question_opened_at is null then update public.hl_friend_attempts set question_opened_at=opened where run_id=p_run_id and token_hash=p_token_hash;end if;
  end if;
  t:=clock_timestamp();
  remaining:=greatest(0,least(15000,floor(extract(epoch from (opened+interval '15 seconds'-t))*1000)::integer));
  return jsonb_build_object('question',public.hl_public_question(q),'time_left_ms',remaining);
end;
$fn$;
revoke all on function public.hl_open_timed_question(text,uuid,text) from public,anon,authenticated;
grant execute on function public.hl_open_timed_question(text,uuid,text) to service_role;

-- Old cached answer responses must not leak the next question.
update public.hl_ranked_guests set last_reply=(last_reply-'next_question')||jsonb_build_object('next_ready',not coalesce((last_reply->>'finished')::boolean,true)) where last_reply is not null;
update public.hl_daily_attempts set last_reply=(last_reply-'next_question')||jsonb_build_object('next_ready',not coalesce((last_reply->>'finished')::boolean,true)) where last_reply is not null;
update public.hl_friend_attempts set last_reply=(last_reply-'next_question')||jsonb_build_object('next_ready',not coalesce((last_reply->>'finished')::boolean,true)) where last_reply is not null;

CREATE OR REPLACE FUNCTION public.hl_start_ranked(p_token_hash text, p_nickname text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
  q:=public.hl_pick_round_variety('{}'::text[],null,g.recent_pairs,'mixed');
  if q is null then return jsonb_build_object('error','no_questions'); end if;
  update public.hl_ranked_guests set run_id=r,score=0,question=q,used_pairs=array[q->>'pair_key'],recent_pairs=public.hl_append_recent(g.recent_pairs,q->>'pair_key'),
    last_round_id=null,last_guess=null,last_reply=null,last_started_at=clock_timestamp(),
    last_answered_at=null,question_opened_at=null,expires_at=clock_timestamp()+interval '2 hours'
    where token_hash=p_token_hash;
  return jsonb_build_object('run_id',r,'nickname',g.nickname,'score',0,'best',g.best_score)||public.hl_open_timed_question(p_token_hash,r,'ranked');
end;
$function$
;

CREATE OR REPLACE FUNCTION public.hl_start_daily(p_token_hash text, p_nickname text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
    'question',null) || case when not a.finished then public.hl_open_timed_question(p_token_hash,a.run_id,'daily') else '{}'::jsonb end;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.hl_friend_resume(p_challenge_id uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE
 SET search_path TO ''
AS $function$
declare c public.hl_friend_challenges%rowtype; a public.hl_friend_attempts%rowtype; g public.hl_ranked_guests%rowtype;
begin
 select * into c from public.hl_friend_challenges where id=p_challenge_id;
 if not found then return jsonb_build_object('error','challenge_missing');end if;
 select * into a from public.hl_friend_attempts where challenge_id=c.id and token_hash=p_token_hash;
 if not found then return jsonb_build_object('error','not_joined');end if;
 select * into g from public.hl_ranked_guests where token_hash=p_token_hash;
 return jsonb_build_object('challenge_id',c.id,'nickname',g.nickname,'slot',a.slot,'run_id',a.run_id,'score',a.score,
  'finished',a.finished,'expired',c.expires_at<=now(),'question',null,
  'status',public.hl_friend_status(c.id)) || case when not a.finished and c.expires_at>clock_timestamp() then public.hl_open_timed_question(p_token_hash,a.run_id,'friend') else '{}'::jsonb end;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.hl_answer_ranked(p_token_hash text, p_run_id uuid, p_round_id uuid, p_guess text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  g public.hl_ranked_guests%rowtype;
  correct boolean;
  timed_out boolean;
  next_q jsonb;
  new_score integer;
  new_best integer;
  reply jsonb;
  answered_at timestamptz;
begin
  if p_guess is null or p_guess not in ('higher','lower','timeout') or p_run_id is null or p_round_id is null then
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
  if g.question_opened_at is null then return jsonb_build_object('error','round_not_open');end if;
  timed_out:=p_guess='timeout' or clock_timestamp()>=g.question_opened_at+interval '15 seconds';
  correct:=not timed_out and case p_guess when 'higher' then (g.question->>'b_value')::numeric>(g.question->>'a_value')::numeric
                         else (g.question->>'b_value')::numeric<(g.question->>'a_value')::numeric end;
  new_score:=g.score+case when correct then 1 else 0 end;
  new_best:=greatest(g.best_score,new_score);
  answered_at:=clock_timestamp();
  if correct and new_score<1000 then next_q:=public.hl_pick_round_variety(g.used_pairs,g.question->>'b_slug',g.recent_pairs,'mixed'); end if;
  reply:=jsonb_build_object('correct',correct,'score',new_score,'best',new_best,
    'revealed_value',(g.question->>'b_value')::numeric,'finished',next_q is null,
    'next_ready',next_q is not null,'timed_out',timed_out,'new_best',new_best>g.best_score);
  update public.hl_ranked_guests set score=new_score,best_score=new_best,
    best_at=case when new_best>g.best_score then answered_at else g.best_at end,
    question=next_q,used_pairs=case when next_q is not null then array_append(g.used_pairs,next_q->>'pair_key') else g.used_pairs end,
    recent_pairs=case when next_q is not null then public.hl_append_recent(g.recent_pairs,next_q->>'pair_key') else g.recent_pairs end,
    last_round_id=p_round_id,last_guess=p_guess,last_reply=reply,last_answered_at=answered_at,question_opened_at=null,
    expires_at=answered_at+interval '2 hours'
    where token_hash=p_token_hash;
  return reply;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.hl_answer_daily(p_token_hash text, p_run_id uuid, p_round_id uuid, p_guess text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  d date:=public.hl_uk_day();
  a public.hl_daily_attempts%rowtype;
  deck jsonb;
  q jsonb;
  n integer;
  correct boolean;
  timed_out boolean;
  done boolean;
  reply jsonb;
  t timestamptz:=clock_timestamp();
begin
  if p_guess is null or p_guess not in ('higher','lower','timeout') or p_run_id is null or p_round_id is null then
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
  if a.question_opened_at is null then return jsonb_build_object('error','round_not_open');end if;
  timed_out:=p_guess='timeout' or clock_timestamp()>=a.question_opened_at+interval '15 seconds';
  correct:=not timed_out and case when p_guess='higher' then (q->>'b_value')::numeric>(q->>'a_value')::numeric
    else (q->>'b_value')::numeric<(q->>'a_value')::numeric end;
  n:=a.score+case when correct then 1 else 0 end;
  done:=not correct or n=10;
  reply:=jsonb_build_object('correct',correct,'score',n,'best',n,'day',d,'total',10,
    'revealed_value',(q->>'b_value')::numeric,'finished',done,
    'next_ready',not done,'timed_out',timed_out,'new_best',correct);
  update public.hl_daily_attempts set score=n,finished=done,
    achieved_at=case when correct then t else achieved_at end,
    last_round_id=p_round_id,last_guess=p_guess,last_reply=reply,last_answered_at=t,question_opened_at=null
    where challenge_date=d and token_hash=p_token_hash;
  return reply;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.hl_friend_answer(p_token_hash text, p_run_id uuid, p_round_id uuid, p_guess text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare a public.hl_friend_attempts%rowtype;c public.hl_friend_challenges%rowtype;q jsonb;n integer;correct boolean;timed_out boolean;done boolean;reply jsonb;t timestamptz;
begin
 if p_guess is null or p_guess not in ('higher','lower','timeout') or p_run_id is null or p_round_id is null then return jsonb_build_object('error','invalid_answer');end if;
 select * into a from public.hl_friend_attempts where run_id=p_run_id and token_hash=p_token_hash for update;
 if not found then return jsonb_build_object('error','run_expired');end if;
 select * into c from public.hl_friend_challenges where id=a.challenge_id;
 if a.last_round_id=p_round_id then
   if a.last_guess=p_guess then return a.last_reply;end if;
   return jsonb_build_object('error','round_answered');
 end if;
 t:=clock_timestamp();
 if c.expires_at<=t then return jsonb_build_object('error','challenge_expired');end if;
 if a.finished then return jsonb_build_object('error','challenge_finished');end if;
 q:=c.questions->a.score;
 if q is null or (q->>'id')::uuid is distinct from p_round_id then return jsonb_build_object('error','round_answered');end if;
 if a.last_answered_at>t-interval '250 milliseconds' then return jsonb_build_object('error','slow_down');end if;
 if a.question_opened_at is null then return jsonb_build_object('error','round_not_open');end if;
 timed_out:=p_guess='timeout' or clock_timestamp()>=a.question_opened_at+interval '15 seconds';
 correct:=not timed_out and case when p_guess='higher' then (q->>'b_value')::numeric>(q->>'a_value')::numeric
    else (q->>'b_value')::numeric<(q->>'a_value')::numeric end;
 n:=a.score+case when correct then 1 else 0 end;done:=not correct or n=10;
 reply:=jsonb_build_object('correct',correct,'score',n,'finished',done,'revealed_value',(q->>'b_value')::numeric,
    'next_ready',not done,'timed_out',timed_out);
 update public.hl_friend_attempts set score=n,finished=done,last_round_id=p_round_id,last_guess=p_guess,last_reply=reply,last_answered_at=t,question_opened_at=null where challenge_id=c.id and token_hash=p_token_hash;
 return reply;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.hl_guest_request_budget(p_token_hash text, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  b text; ceiling integer; n integer;
  t timestamptz:=clock_timestamp();
  w timestamptz:=date_trunc('minute',t);
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('allowed',false,'retry_after',60);
  end if;
  if p_action in ('start','daily_start','friend_create','friend_join') then b:='start';ceiling:=12;
  elsif p_action in ('answer','daily_answer','friend_answer','next_question') then b:='answer';ceiling:=90;
  elsif p_action in ('achievements','profile_visibility','recovery_issue','recovery_revoke') then b:='profile';ceiling:=120;
  else return jsonb_build_object('allowed',false,'retry_after',60);
  end if;
  -- Do not allocate rate-limit storage for arbitrary unregistered token hashes.
  -- Initial profile creation remains subject to the existing nickname uniqueness rules.
  if not exists(select 1 from public.hl_ranked_guests where token_hash=p_token_hash) then
    return jsonb_build_object('allowed',true);
  end if;
  insert into public.hl_guest_rate_limits(token_hash,bucket,window_start,request_count)
    values(p_token_hash,b,w,1)
  on conflict(token_hash,bucket) do update
    set window_start=greatest(hl_guest_rate_limits.window_start,excluded.window_start),
        request_count=case when hl_guest_rate_limits.window_start<excluded.window_start then 1 else hl_guest_rate_limits.request_count+1 end
    where hl_guest_rate_limits.window_start<excluded.window_start
       or (hl_guest_rate_limits.window_start=excluded.window_start and hl_guest_rate_limits.request_count<ceiling)
  returning request_count into n;
  if found then return jsonb_build_object('allowed',true);end if;
  return jsonb_build_object('allowed',false,'retry_after',greatest(1,ceil(extract(epoch from w+interval '1 minute'-t))::integer));
end;
$function$
;

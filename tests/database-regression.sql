-- Run against the connected HigherLower database. All fixture changes are rolled back.
begin;
set local statement_timeout='45s';
do $qa$
declare
  t1 text:=md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text);
  t2 text:=md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text);
  t3 text:=md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text);
  n1 text:='QA_'||substr(t1,1,12); n2 text:='QA_'||substr(t2,1,12); n3 text:='QA_'||substr(t3,1,12);
  d date:=public.hl_uk_day();
  s1 jsonb; s2 jsonb; q jsonb; deck jsonb; r jsonb; p jsonb; result jsonb;
  run1 uuid; run2 uuid; rid uuid; cid uuid; request uuid:=gen_random_uuid();
  ans text; wrong text; previous text; h text[]:='{}'; seen text[]:='{}'; categories text[]:='{}';
begin
  if (public.hl_game_catalog()->>'player_count')::int is distinct from 300
     or jsonb_array_length(public.hl_game_catalog()->'metrics')<>13
     or public.hl_game_catalog()->'metrics' ? 'clean_sheets' then raise exception 'Catalogue mismatch'; end if;
  if public.hl_practice_round('{}',null,'{}','clean_sheets') is not null then raise exception 'Removed mode allowed'; end if;
  for i in 1..30 loop
    q:=public.hl_practice_round(h,previous,h,'mixed');
    if q is null or q->>'a_slug'=q->>'b_slug' or (q->>'a_value')::numeric=(q->>'b_value')::numeric
       or q->>'metric'='clean_sheets' or q->>'b_slug'=any(seen) or q->>'pair_key'=any(h) then
       raise exception 'Invalid/repeated practice round %',i;
    end if;
    if i=1 then seen:=array_append(seen,q->>'a_slug'); elsif q->>'a_slug'<>previous then raise exception 'Continuity broken'; end if;
    seen:=array_append(seen,q->>'b_slug'); categories:=array_append(categories,q->>'metric');
    h:=array_append(h,q->>'pair_key'); previous:=q->>'b_slug';
  end loop;
  if cardinality(seen)<>31 or (select count(distinct v) from unnest(categories) v)<8 then raise exception 'Variety failed'; end if;

  s1:=public.hl_start_ranked(t1,n1);
  if s1?'error' or (s1->'question')?'b_value' then raise exception 'Ranked start/answer leak %',s1;end if;
  run1:=(s1->>'run_id')::uuid;
  select question into q from public.hl_ranked_guests where token_hash=t1;
  rid:=(q->>'id')::uuid;
  ans:=case when (q->>'b_value')::numeric>(q->>'a_value')::numeric then 'higher' else 'lower' end;
  wrong:=case when ans='higher' then 'lower' else 'higher' end;
  r:=public.hl_answer_ranked(t1,run1,rid,ans);
  if (r->>'score')::int is distinct from 1 or (r->>'correct')::boolean is distinct from true
     or r?'next_question' or r->>'next_ready' is distinct from 'true' then raise exception 'Ranked correct score/answer leak %',r;end if;
  if public.hl_answer_ranked(t1,run1,rid,ans) is distinct from r then raise exception 'Ranked retry not idempotent';end if;
  if public.hl_answer_ranked(t1,run1,rid,wrong)->>'error' is distinct from 'round_answered' then raise exception 'Ranked answer replacement allowed';end if;
  if public.hl_answer_ranked(t2,run1,rid,ans)->>'error' is distinct from 'run_expired' then raise exception 'Cross-profile scoring allowed';end if;
  if not (public.hl_ranked_board() @> jsonb_build_array(jsonb_build_object('nickname',n1,'score',1)))
    or not (public.hl_period_board('weekly')->'entries' @> jsonb_build_array(jsonb_build_object('nickname',n1,'score',1)))
    or not (public.hl_period_board('monthly')->'entries' @> jsonb_build_array(jsonb_build_object('nickname',n1,'score',1))) then raise exception 'Ranked board score missing';end if;
  select question into q from public.hl_ranked_guests where token_hash=t1;
  perform pg_sleep(.27);
  ans:=case when (q->>'b_value')::numeric>(q->>'a_value')::numeric then 'higher' else 'lower' end;
  if public.hl_answer_ranked(t1,run1,(q->>'id')::uuid,ans)->>'error' is distinct from 'round_not_open' then raise exception 'Unopened question accepted';end if;
  if public.hl_open_timed_question(t2,run1,'ranked')->>'error' is distinct from 'run_expired' then raise exception 'Cross-profile question opening allowed';end if;
  p:=public.hl_open_timed_question(t1,run1,'ranked');
  if p->'question' is distinct from public.hl_public_question(q) or (p->>'time_left_ms')::int not between 14000 and 15000 then raise exception 'Next question clock incorrect';end if;
  update public.hl_ranked_guests set question_opened_at=clock_timestamp()-interval '16 seconds' where token_hash=t1;
  p:=public.hl_open_timed_question(t1,run1,'ranked');
  if p->>'time_left_ms' is distinct from '0' then raise exception 'Reopening reset expired clock';end if;
  r:=public.hl_answer_ranked(t1,run1,(q->>'id')::uuid,ans);
  if r->>'timed_out' is distinct from 'true' or r->>'correct' is distinct from 'false' then raise exception 'Late correct ranked guess earned credit';end if;
  if public.hl_answer_ranked(t1,run1,(q->>'id')::uuid,ans) is distinct from r then raise exception 'Late answer retry not idempotent';end if;
  if (r->>'finished')::boolean is distinct from true or (r->>'score')::int is distinct from 1 then raise exception 'Ranked wrong-answer result';end if;
  if not (public.hl_achievement_status(t1)->'earned' @> '[{"code":"debut"}]'::jsonb) then raise exception 'Debut absent';end if;

  -- Six previous dates are fixtures; the seventh must be earned by an actual answer.
  insert into public.hl_play_days(token_hash,played_on) select t1,d-i from generate_series(1,6)i on conflict do nothing;
  s1:=public.hl_start_daily(t1,n1);s2:=public.hl_start_daily(t2,n2);
  if s1?'error' or s2?'error' or s1->'question' is distinct from s2->'question' or (s1->'question')?'b_value' then raise exception 'Daily shared question/answer leak';end if;
  run1:=(s1->>'run_id')::uuid;run2:=(s2->>'run_id')::uuid;
  select questions into deck from public.hl_daily_decks where challenge_date=d;
  if jsonb_array_length(deck)<>10 or deck @> '[{"metric":"clean_sheets"}]'::jsonb then raise exception 'Invalid daily deck';end if;
  for i in 0..9 loop
    q:=deck->i;rid:=(q->>'id')::uuid;
    ans:=case when (q->>'b_value')::numeric>(q->>'a_value')::numeric then 'higher' else 'lower' end;
    if i>0 then perform pg_sleep(.27);end if;
    r:=public.hl_answer_daily(t1,run1,rid,ans);
    if (r->>'score')::int is distinct from i+1 or (r->>'correct')::boolean is distinct from true then raise exception 'Daily answer % failed %',i,r;end if;
    if public.hl_answer_daily(t1,run1,rid,ans) is distinct from r then raise exception 'Daily retry failed';end if;
    if i<9 then
      p:=public.hl_start_daily(t1,n1);
      if p->>'run_id' is distinct from run1::text or (p->>'score')::int is distinct from i+1 or p->'question' is distinct from public.hl_public_question(deck->(i+1)) or r?'next_question' or r->>'next_ready' is distinct from 'true' then raise exception 'Daily resume failed';end if;
    end if;
  end loop;
  if (r->>'finished')::boolean is distinct from true or public.hl_start_daily(t1,n1)->>'finished' is distinct from 'true' then raise exception 'Daily completion/reset failed';end if;
  q:=deck->0;ans:=case when (q->>'b_value')::numeric>(q->>'a_value')::numeric then 'higher' else 'lower' end;
  update public.hl_daily_attempts set question_opened_at=clock_timestamp()-interval '16 seconds' where token_hash=t2 and challenge_date=d;
  p:=public.hl_start_daily(t2,n2);
  if p->>'time_left_ms' is distinct from '0' then raise exception 'Daily resume restarted the clock';end if;
  r:=public.hl_answer_daily(t2,run2,(q->>'id')::uuid,ans);
  if r->>'timed_out' is distinct from 'true' or r->>'correct' is distinct from 'false' then raise exception 'Late daily answer accepted';end if;
  if (r->>'finished')::boolean is distinct from true or (r->>'score')::int is distinct from 0 then raise exception 'Daily wrong answer';end if;
  if not (public.hl_daily_board()->'entries' @> jsonb_build_array(jsonb_build_object('nickname',n1,'score',10))) then raise exception 'Daily leaderboard missing';end if;
  if (select best_score from public.hl_ranked_guests where token_hash=t1)<>1 then raise exception 'Daily contaminated ranked score';end if;
  p:=public.hl_achievement_status(t1);
  if not (p->'earned' @> '[{"code":"debut"},{"code":"on_fire"},{"code":"clinical"},{"code":"perfect_day"},{"code":"regular"}]'::jsonb) then raise exception 'Achievements failed %',p;end if;
  if public.hl_daily_reset_at(date '2026-07-01')<>timestamptz '2026-07-01 23:00:00+00'
    or public.hl_daily_reset_at(date '2026-12-01')<>timestamptz '2026-12-02 00:00:00+00'
    or public.hl_period_start('weekly',timestamptz '2026-07-05 23:00:00+00')<>date '2026-07-06'
    or public.hl_period_start('monthly',timestamptz '2026-06-30 23:00:00+00')<>date '2026-07-01' then raise exception 'UK calendar boundary';end if;

  s1:=public.hl_friend_create(t1,n1,request);
  if s1?'error' then raise exception 'Friend create %',s1;end if;
  cid:=(s1->>'challenge_id')::uuid;run1:=(s1->>'run_id')::uuid;
  if public.hl_friend_create(t1,n1,request)->>'challenge_id' is distinct from cid::text then raise exception 'Duplicate invitation';end if;
  s2:=public.hl_friend_join(t2,n2,cid);run2:=(s2->>'run_id')::uuid;
  if s2?'error' or s1->'question' is distinct from s2->'question' or s1->'question'?'b_value' then raise exception 'Friend deck mismatch';end if;
  if public.hl_friend_join(t3,n3,cid)->>'error' is distinct from 'challenge_full' then raise exception 'Third participant allowed';end if;
  select questions into deck from public.hl_friend_challenges where id=cid;
  if deck @> '[{"metric":"clean_sheets"}]'::jsonb then raise exception 'Excluded metric in friend challenge';end if;
  q:=deck->0;rid:=(q->>'id')::uuid;
  ans:=case when (q->>'b_value')::numeric>(q->>'a_value')::numeric then 'higher' else 'lower' end;
  wrong:=case when ans='higher' then 'lower' else 'higher' end;
  r:=public.hl_friend_answer(t1,run1,rid,ans);
  if (r->>'score')::int is distinct from 1 or public.hl_friend_answer(t1,run1,rid,ans) is distinct from r then raise exception 'Friend score or retry';end if;
  if public.hl_friend_join(t1,n1,cid)->>'score' is distinct from '1' then raise exception 'Friend resume failed';end if;
  if public.hl_friend_status(cid)->'players'->0->>'score' is not null then raise exception 'Premature opponent score';end if;
  update public.hl_friend_attempts set question_opened_at=clock_timestamp()-interval '16 seconds' where run_id=run2;
  p:=public.hl_friend_join(t2,n2,cid);
  if p->>'time_left_ms' is distinct from '0' then raise exception 'Friend resume restarted the clock';end if;
  r:=public.hl_friend_answer(t2,run2,rid,'timeout');
  if r->>'timed_out' is distinct from 'true' or r->>'score' is distinct from '0' then raise exception 'Friend timeout failed';end if;
  if public.hl_friend_answer(t2,run2,rid,'timeout') is distinct from r then raise exception 'Friend timeout retry failed';end if;
  if (r->>'finished')::boolean is distinct from true then raise exception 'Friend guest did not finish';end if;
  q:=deck->1;perform pg_sleep(.27);
  wrong:=case when (q->>'b_value')::numeric>(q->>'a_value')::numeric then 'lower' else 'higher' end;
  r:=public.hl_friend_answer(t1,run1,(q->>'id')::uuid,wrong);
  result:=public.hl_friend_status(cid);
  if result->>'state' is distinct from 'complete' or result->>'winner_slot' is distinct from '1' then raise exception 'Friend winner mismatch %',result;end if;
  if (select best_score from public.hl_ranked_guests where token_hash=t1)<>1 then raise exception 'Friend contaminated ranked score';end if;

  p:=public.hl_public_profile(n1);
  if p->'details' is distinct from 'null'::jsonb or p->>'all_time' is distinct from '1' or p->>'daily' is distinct from '10' then raise exception 'Public profile baseline';end if;
  perform public.hl_set_profile_visibility(t1,true);p:=public.hl_public_profile(lower(n1));
  if p->'details'->'friend_record'->>'wins' is distinct from '1' or p->'details'->>'playing_streak' is distinct from '7'
     or p->'details'->>'daily_perfect' is distinct from '1' or p::text like '%'||t1||'%' or p::text like '%'||cid::text||'%' then raise exception 'Public profile details/privacy';end if;
  perform public.hl_set_profile_visibility(t1,false);
  if public.hl_public_profile(n1)->'details' is distinct from 'null'::jsonb then raise exception 'Profile opt-out failed';end if;
  if has_table_privilege('anon','public.hl_ranked_guests','select')
    or has_table_privilege('anon','public.hl_daily_decks','select')
    or has_table_privilege('anon','public.hl_friend_challenges','select')
    or has_function_privilege('anon','public.hl_answer_ranked(text,uuid,uuid,text)','execute')
    or has_function_privilege('anon','public.hl_answer_daily(text,uuid,uuid,text)','execute')
    or has_function_privilege('anon','public.hl_friend_answer(text,uuid,uuid,text)','execute')
    or has_function_privilege('anon','public.hl_open_timed_question(text,uuid,text)','execute')
    or has_function_privilege('authenticated','public.hl_open_timed_question(text,uuid,text)','execute')
    or has_function_privilege('anon','public.hl_game_metrics()','execute')
    or has_function_privilege('anon','public.hl_set_profile_visibility(text,boolean)','execute') then raise exception 'Unsafe direct access';end if;
end $qa$;
select 'PASS' as regression, '30 practice rounds / 31 distinct players; ranked retries and 3 boards; 10-question daily completion and seven-day badges; friend invitations and results; profile privacy; UK boundaries; direct grants; 15-second deadline; unopened round gate; expired resume; timeout retries' as coverage;
rollback;
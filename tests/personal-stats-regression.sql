-- Exercise real RPCs and permissions in an isolated transaction; no persisted test users.
begin;
set local role service_role;
do $test$
declare
  h text:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  other text:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  n text:='StatTest'||substr(h,1,12);
  r jsonb; retry jsonb; q jsonb; run uuid; round_id uuid; g text; expected_metric text;
  totals record;
begin
  if has_table_privilege('anon','public.hl_category_stats','SELECT') or
     has_table_privilege('authenticated','public.hl_category_stats','SELECT') or
     has_table_privilege('anon','public.hl_category_stats','INSERT') or
     has_function_privilege('anon','public.hl_personal_stats(text)','EXECUTE') or
     has_function_privilege('authenticated','public.hl_personal_stats(text)','EXECUTE') then
    raise exception 'Private stats exposed';
  end if;
  r:=public.hl_start_ranked(h,n);run:=(r->>'run_id')::uuid;
  select question into q from public.hl_ranked_guests where token_hash=h;
  round_id:=(q->>'id')::uuid;expected_metric:=q->>'metric';
  g:=case when (q->>'b_value')::numeric>(q->>'a_value')::numeric then 'higher' else 'lower' end;
  r:=public.hl_answer_ranked(h,run,round_id,g);
  if r->>'correct' is distinct from 'true' then raise exception 'Ranked correct failed: %',r; end if;
  retry:=public.hl_answer_ranked(h,run,round_id,g);
  if retry is distinct from r then raise exception 'Retry must be idempotent';end if;
  if not exists(select 1 from public.hl_category_stats where token_hash=h and mode='ranked' and hl_category_stats.metric=expected_metric and attempted=1 and correct=1 and timeouts=0) then
    raise exception 'Ranked question counted more than once or in wrong category';
  end if;
  perform pg_sleep(0.3);
  r:=public.hl_open_timed_question(h,run,'ranked');
  r:=public.hl_answer_ranked(h,run,(r->'question'->>'id')::uuid,'timeout');
  if r->>'timed_out' is distinct from 'true' then raise exception 'Ranked timeout failed: %',r; end if;
  select sum(attempted) a,sum(correct) c,sum(timeouts) t into totals from public.hl_category_stats where token_hash=h and mode='ranked';
  if (totals.a,totals.c,totals.t) is distinct from (2::numeric,1::numeric,1::numeric) then raise exception 'Ranked aggregate mismatch';end if;

  r:=public.hl_start_daily(h,n);run:=(r->>'run_id')::uuid;
  r:=public.hl_answer_daily(h,run,(r->'question'->>'id')::uuid,'timeout');
  if r->>'timed_out' is distinct from 'true' then raise exception 'Daily timeout failed: %',r;end if;
  if not exists(select 1 from public.hl_category_stats where token_hash=h and mode='daily' and attempted=1 and correct=0 and timeouts=1) then raise exception 'Daily aggregate mismatch';end if;

  r:=public.hl_friend_create(h,n,gen_random_uuid());run:=(r->>'run_id')::uuid;
  select questions->0 into q from public.hl_friend_challenges where id=(r->>'challenge_id')::uuid;
  g:=case when (q->>'b_value')::numeric>(q->>'a_value')::numeric then 'lower' else 'higher' end;
  r:=public.hl_friend_answer(h,run,(q->>'id')::uuid,g);
  if r->>'correct' is distinct from 'false' or r->>'timed_out' is distinct from 'false' then raise exception 'Friend incorrect failed: %',r;end if;
  if not exists(select 1 from public.hl_category_stats where token_hash=h and mode='friend' and attempted=1 and correct=0 and timeouts=0) then raise exception 'Friend aggregate mismatch';end if;

  r:=public.hl_personal_stats(h);
  if (select sum((item->>'attempted')::int) from jsonb_array_elements(r->'rows') item) is distinct from 4::bigint then raise exception 'Private read mismatch';end if;
  perform public.hl_start_ranked(other,'StatTest'||substr(other,1,12));
  if public.hl_personal_stats(other)->'rows' is distinct from '[]'::jsonb then raise exception 'Another profile sees private statistics';end if;
end;
$test$;
rollback;

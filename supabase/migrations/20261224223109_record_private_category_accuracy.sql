-- Private aggregate category accuracy. Starts at deployment; do not infer old answers.
create table public.hl_category_stats (
  token_hash text not null references public.hl_ranked_guests(token_hash) on delete cascade,
  mode text not null check (mode in ('ranked','daily','friend')),
  metric text not null check (metric ~ '^[a-z_]{1,40}$'),
  attempted bigint not null default 0 check (attempted >= 0),
  correct bigint not null default 0 check (correct >= 0),
  timeouts bigint not null default 0 check (timeouts >= 0),
  primary key (token_hash,mode,metric),
  check (correct + timeouts <= attempted)
);
alter table public.hl_category_stats enable row level security;
revoke all on table public.hl_category_stats from public,anon,authenticated;
grant select,insert,update on table public.hl_category_stats to service_role;

-- Capture the exact question before the existing answer RPC replaces it.
-- The AFTER UPDATE trigger only runs for a newly committed round ID, not an
-- idempotent retry, start/resume, next-question request or incomplete run.
create function public.hl_category_answer_trigger()
returns trigger language plpgsql security invoker set search_path='' as $fn$
declare
  q jsonb;
  m text;
  game_mode text;
  c integer;
  t integer;
begin
  if new.last_round_id is null or new.last_round_id is not distinct from old.last_round_id
    or new.last_answered_at is null or new.run_id is distinct from old.run_id
    or jsonb_typeof(new.last_reply->'correct') is distinct from 'boolean' then
    return new;
  end if;
  if tg_table_name='hl_ranked_guests' then
    game_mode:='ranked';
    q:=old.question;
  elsif tg_table_name='hl_daily_attempts' then
    game_mode:='daily';
    select questions->old.score into q from public.hl_daily_decks where challenge_date=old.challenge_date;
  elsif tg_table_name='hl_friend_attempts' then
    game_mode:='friend';
    select questions->old.score into q from public.hl_friend_challenges where id=old.challenge_id;
  else
    return new;
  end if;
  m:=q->>'metric';
  if m is null or m !~ '^[a-z_]{1,40}$' or q->>'id' is distinct from new.last_round_id::text then
    return new;
  end if;
  c:=case when new.last_reply->>'correct'='true' then 1 else 0 end;
  t:=case when c=0 and new.last_reply->>'timed_out'='true' then 1 else 0 end;
  insert into public.hl_category_stats(token_hash,mode,metric,attempted,correct,timeouts)
    values(new.token_hash,game_mode,m,1,c,t)
  on conflict(token_hash,mode,metric) do update
    set attempted=hl_category_stats.attempted+excluded.attempted,
        correct=hl_category_stats.correct+excluded.correct,
        timeouts=hl_category_stats.timeouts+excluded.timeouts;
  return new;
end;
$fn$;
revoke all on function public.hl_category_answer_trigger() from public,anon,authenticated;
grant execute on function public.hl_category_answer_trigger() to service_role;

create trigger hl_ranked_category_answer after update of last_round_id on public.hl_ranked_guests
for each row when (new.last_round_id is not null and new.last_round_id is distinct from old.last_round_id)
execute function public.hl_category_answer_trigger();
create trigger hl_daily_category_answer after update of last_round_id on public.hl_daily_attempts
for each row when (new.last_round_id is not null and new.last_round_id is distinct from old.last_round_id)
execute function public.hl_category_answer_trigger();
create trigger hl_friend_category_answer after update of last_round_id on public.hl_friend_attempts
for each row when (new.last_round_id is not null and new.last_round_id is distinct from old.last_round_id)
execute function public.hl_category_answer_trigger();

create function public.hl_personal_stats(p_token_hash text)
returns jsonb language plpgsql stable security invoker set search_path='' as $fn$
begin
  if not exists(select 1 from public.hl_ranked_guests where token_hash=p_token_hash) then
    return jsonb_build_object('error','invalid_profile');
  end if;
  return jsonb_build_object('rows',coalesce((
    select jsonb_agg(jsonb_build_object('mode',mode,'metric',metric,'attempted',attempted,'correct',correct,'timeouts',timeouts) order by mode,metric)
    from public.hl_category_stats where token_hash=p_token_hash
  ),'[]'::jsonb));
end;
$fn$;
revoke all on function public.hl_personal_stats(text) from public,anon,authenticated;
grant execute on function public.hl_personal_stats(text) to service_role;
comment on table public.hl_category_stats is 'Private aggregate counts from confirmed competitive answers beginning at installation; no historical guesses or answer values stored.';

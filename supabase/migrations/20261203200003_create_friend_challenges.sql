-- Private, asynchronous head-to-head challenges; no changes to ranked or daily scoring.
create table public.hl_friend_challenges (
  id uuid primary key default gen_random_uuid(),
  host_token_hash text not null references public.hl_ranked_guests(token_hash),
  request_id uuid not null,
  questions jsonb not null check (jsonb_typeof(questions)='array' and jsonb_array_length(questions)=10),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now()+interval '7 days'),
  unique(host_token_hash,request_id)
);
create index hl_friend_created on public.hl_friend_challenges(host_token_hash,created_at desc);
create table public.hl_friend_attempts (
  challenge_id uuid not null references public.hl_friend_challenges(id) on delete cascade,
  token_hash text not null references public.hl_ranked_guests(token_hash),
  slot integer not null check (slot in (1,2)),
  run_id uuid not null unique default gen_random_uuid(),
  score integer not null default 0 check(score between 0 and 10),
  finished boolean not null default false,
  last_round_id uuid,
  last_guess text,
  last_reply jsonb,
  last_answered_at timestamptz,
  primary key(challenge_id,token_hash),
  unique(challenge_id,slot),
  check (score<10 or finished)
);
create index hl_friend_guest on public.hl_friend_attempts(token_hash);
alter table public.hl_friend_challenges enable row level security;
alter table public.hl_friend_attempts enable row level security;
revoke all on public.hl_friend_challenges,public.hl_friend_attempts from public,anon,authenticated;
grant select,insert,update on public.hl_friend_challenges,public.hl_friend_attempts to service_role;

create function public.hl_friend_profile(p_token_hash text,p_nickname text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare g public.hl_ranked_guests%rowtype;
begin
 if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' or p_nickname is null
   or p_nickname !~ '^[A-Za-z0-9][A-Za-z0-9 _-]{1,23}$' or p_nickname<>btrim(p_nickname) then
  return jsonb_build_object('error','invalid_profile');
 end if;
 begin
  insert into public.hl_ranked_guests(token_hash,nickname) values(p_token_hash,p_nickname) on conflict(token_hash) do nothing;
 exception when unique_violation then return jsonb_build_object('error','name_taken');
 end;
 select * into g from public.hl_ranked_guests where token_hash=p_token_hash for update;
 if not found then return jsonb_build_object('error','invalid_profile');end if;
 if lower(g.nickname)<>lower(p_nickname) then return jsonb_build_object('error','name_locked');end if;
 return jsonb_build_object('nickname',g.nickname);
end;
$fn$;

create function public.hl_friend_status(p_challenge_id uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $fn$
declare c public.hl_friend_challenges%rowtype; n integer; done integer; s1 integer; s2 integer; state text;
begin
 select * into c from public.hl_friend_challenges where id=p_challenge_id;
 if not found then return jsonb_build_object('error','challenge_missing');end if;
 select count(*),count(*) filter(where finished),max(score) filter(where slot=1),max(score) filter(where slot=2)
 into n,done,s1,s2 from public.hl_friend_attempts where challenge_id=c.id;
 state:=case when done=2 then 'complete' when c.expires_at<=now() then 'expired' when n=1 then 'waiting' else 'playing' end;
 return jsonb_build_object('challenge_id',c.id,'expires_at',c.expires_at,'state',state,'total',10,
  'winner_slot',case when state='complete' then case when s1>s2 then 1 when s2>s1 then 2 else 0 end end,
  'players',coalesce((select jsonb_agg(jsonb_build_object('slot',a.slot,'nickname',g.nickname,'finished',a.finished,
    'score',case when state='complete' then a.score end) order by a.slot)
   from public.hl_friend_attempts a join public.hl_ranked_guests g on g.token_hash=a.token_hash where a.challenge_id=c.id),'[]'::jsonb));
end;
$fn$;

create function public.hl_friend_resume(p_challenge_id uuid,p_token_hash text)
returns jsonb language plpgsql stable security invoker set search_path='' as $fn$
declare c public.hl_friend_challenges%rowtype; a public.hl_friend_attempts%rowtype; g public.hl_ranked_guests%rowtype;
begin
 select * into c from public.hl_friend_challenges where id=p_challenge_id;
 if not found then return jsonb_build_object('error','challenge_missing');end if;
 select * into a from public.hl_friend_attempts where challenge_id=c.id and token_hash=p_token_hash;
 if not found then return jsonb_build_object('error','not_joined');end if;
 select * into g from public.hl_ranked_guests where token_hash=p_token_hash;
 return jsonb_build_object('challenge_id',c.id,'nickname',g.nickname,'slot',a.slot,'run_id',a.run_id,'score',a.score,
  'finished',a.finished,'expired',c.expires_at<=now(),'question',case when not a.finished and c.expires_at>now() then public.hl_public_question(c.questions->a.score) end,
  'status',public.hl_friend_status(c.id));
end;
$fn$;

create function public.hl_friend_create(p_token_hash text,p_nickname text,p_request_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare profile jsonb;c_id uuid; deck jsonb:='[]'::jsonb;q jsonb;used text[]:='{}';previous text;
begin
 if p_request_id is null then return jsonb_build_object('error','invalid_request');end if;
 profile:=public.hl_friend_profile(p_token_hash,p_nickname);
 if profile?'error' then return profile;end if;
 select id into c_id from public.hl_friend_challenges where host_token_hash=p_token_hash and request_id=p_request_id;
 if found then return public.hl_friend_resume(c_id,p_token_hash);end if;
 if (select count(*) from public.hl_friend_challenges where host_token_hash=p_token_hash and created_at>now()-interval '24 hours')>=5 then return jsonb_build_object('error','challenge_limit');end if;
 for i in 1..10 loop
   q:=public.hl_pick_round(used,previous);
   if q is null then return jsonb_build_object('error','no_questions');end if;
   deck:=deck||jsonb_build_array(q);used:=array_append(used,q->>'pair_key');previous:=q->>'b_slug';
 end loop;
 insert into public.hl_friend_challenges(host_token_hash,request_id,questions) values(p_token_hash,p_request_id,deck) returning id into c_id;
 insert into public.hl_friend_attempts(challenge_id,token_hash,slot) values(c_id,p_token_hash,1);
 return public.hl_friend_resume(c_id,p_token_hash);
end;
$fn$;

create function public.hl_friend_join(p_token_hash text,p_nickname text,p_challenge_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare c public.hl_friend_challenges%rowtype;profile jsonb;
begin
 -- Serialize joins on the invitation row; an existing participant always resumes.
 select * into c from public.hl_friend_challenges where id=p_challenge_id for update;
 if not found then return jsonb_build_object('error','challenge_missing');end if;
 if exists(select 1 from public.hl_friend_attempts where challenge_id=c.id and token_hash=p_token_hash) then
   return public.hl_friend_resume(c.id,p_token_hash);
 end if;
 if c.expires_at<=clock_timestamp() then return jsonb_build_object('error','challenge_expired');end if;
 if exists(select 1 from public.hl_friend_attempts where challenge_id=c.id and slot=2) then return jsonb_build_object('error','challenge_full');end if;
 profile:=public.hl_friend_profile(p_token_hash,p_nickname);
 if profile?'error' then return profile;end if;
 insert into public.hl_friend_attempts(challenge_id,token_hash,slot) values(c.id,p_token_hash,2);
 return public.hl_friend_resume(c.id,p_token_hash);
end;
$fn$;

create function public.hl_friend_answer(p_token_hash text,p_run_id uuid,p_round_id uuid,p_guess text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare a public.hl_friend_attempts%rowtype;c public.hl_friend_challenges%rowtype;q jsonb;n integer;correct boolean;done boolean;reply jsonb;t timestamptz;
begin
 if p_guess is null or p_guess not in ('higher','lower') or p_run_id is null or p_round_id is null then return jsonb_build_object('error','invalid_answer');end if;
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
 correct:=case when p_guess='higher' then (q->>'b_value')::numeric>(q->>'a_value')::numeric
    else (q->>'b_value')::numeric<(q->>'a_value')::numeric end;
 n:=a.score+case when correct then 1 else 0 end;done:=not correct or n=10;
 reply:=jsonb_build_object('correct',correct,'score',n,'finished',done,'revealed_value',(q->>'b_value')::numeric,
    'next_question',case when not done then public.hl_public_question(c.questions->n) end);
 update public.hl_friend_attempts set score=n,finished=done,last_round_id=p_round_id,last_guess=p_guess,last_reply=reply,last_answered_at=t where challenge_id=c.id and token_hash=p_token_hash;
 return reply;
end;
$fn$;
revoke all on function public.hl_friend_profile(text,text),public.hl_friend_status(uuid),public.hl_friend_resume(uuid,text),public.hl_friend_create(text,text,uuid),public.hl_friend_join(text,text,uuid),public.hl_friend_answer(text,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.hl_friend_profile(text,text),public.hl_friend_status(uuid),public.hl_friend_resume(uuid,text),public.hl_friend_create(text,text,uuid),public.hl_friend_join(text,text,uuid),public.hl_friend_answer(text,uuid,uuid,text) to service_role;
comment on table public.hl_friend_challenges is 'Invite-only 10-question decks, immutable once created; playable for seven days.';
comment on table public.hl_friend_attempts is 'Independent one-attempt head-to-head scores; not ranked or achievement records.';

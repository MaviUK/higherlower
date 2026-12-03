-- Provisional quiz-only access to the imported top-300 candidate catalogue.
-- The draft table policy is unchanged; no public raw-data grant is added.
alter table public.hl_ranked_guests add column recent_pairs text[] not null default '{}' check(cardinality(recent_pairs)<=600);

create function public.hl_game_metrics()
returns table(slug text,name text,metric text,value numeric)
language sql stable security invoker set search_path='' as $fn$
select p.slug,p.name,m.metric,m.value
from public.players p cross join lateral (values
 ('goals',p.goals::numeric),('appearances',p.appearances::numeric),('assists',p.assists::numeric),('minutes',p.minutes::numeric),
 ('yellow_cards',p.yellow_cards::numeric),('red_cards',p.red_cards::numeric),('wins',p.wins::numeric),
 ('draws',p.draws::numeric),('losses',p.losses::numeric),('clean_sheets',p.clean_sheets::numeric),
 ('international_caps',p.international_caps::numeric),('international_goals',p.international_goals::numeric),
 ('height_cm',p.height_cm::numeric),('weight_kg',round(p.weight_kg,1)),
 ('win_percentage',case when p.wins<=p.appearances then round(p.wins::numeric*100/nullif(p.appearances,0),1) end),
 ('goals_per_appearance',round(p.goals::numeric/nullif(p.appearances,0),2)),
 ('assists_per_appearance',round(p.assists::numeric/nullif(p.appearances,0),2)),
 ('minutes_per_appearance',round(p.minutes::numeric/nullif(p.appearances,0),1))
) m(metric,value)
where p.slug ~ '^pl-[0-9]+$' and p.data_status in ('draft','pilot','verified')
  and p.first_season=2006 and p.last_season=2025 and m.value is not null;
$fn$;

create function public.hl_game_catalog()
returns jsonb language sql stable security invoker set search_path='' as $fn$
with m as materialized(select * from public.hl_game_metrics())
select jsonb_build_object('player_count',(select count(distinct slug) from m),
 'metrics',coalesce((select jsonb_agg(metric order by metric) from (select metric from m group by metric having count(distinct value)>1) x),'[]'::jsonb),
 'provisional',true,'first_season',2006,'last_season',2025);
$fn$;

create function public.hl_append_recent(p_recent text[],p_pair text)
returns text[] language sql immutable security invoker set search_path='' as $fn$
select coalesce(array_agg(k order by ord),'{}'::text[]) from (
 select k,ord from unnest(array_append(coalesce(p_recent,'{}'::text[]),p_pair)) with ordinality x(k,ord)
 order by ord desc limit 600
) t;
$fn$;

create function public.hl_pick_round_variety(p_used text[],p_previous text,p_recent text[],p_mode text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare anchor text; q jsonb; h text[]:=coalesce(p_recent,p_used,'{}'::text[]);
begin
 if p_mode is null or (p_mode<>'mixed' and not exists(select 1 from public.hl_game_metrics() m where m.metric=p_mode)) then return null;end if;
 for anchor in
   with history as (
     select split_part(k,'|',1) a,split_part(k,'|',2) b,ord
     from unnest(h) with ordinality u(k,ord)
   ), seen as (
     select x.slug,max(x.ord) last_seen from (
       select a slug,ord from history union all select b slug,ord from history
     ) x group by x.slug
   ), eligible as (
     select distinct m.slug from public.hl_game_metrics() m where p_mode='mixed' or m.metric=p_mode
   )
   select e.slug from eligible e left join seen s on s.slug=e.slug
   order by coalesce(e.slug=p_previous,false) desc,coalesce(s.last_seen,0),random()
 loop
   with history as (
     select split_part(k,'|',1) a,split_part(k,'|',2) b,split_part(k,'|',3) metric,ord
     from unnest(h) with ordinality u(k,ord)
   ), seen as (
     select x.slug,max(x.ord) last_seen from (
       select a slug,ord from history union all select b slug,ord from history
     ) x group by x.slug
   ), seen_pairs as (
     select a,b,max(ord) last_seen from history group by a,b
   ), seen_metrics as (
     select metric,max(ord) last_seen from history group by metric
   ), choices as (
     select a.slug a_slug,b.slug b_slug,a.name a_name,b.name b_name,a.metric,a.value a_value,b.value b_value,
       least(a.slug,b.slug)||'|'||greatest(a.slug,b.slug)||'|'||a.metric pair_key,
       coalesce(s.last_seen,0) player_recency,coalesce(sp.last_seen,0) pair_recency,coalesce(sm.last_seen,0) metric_recency
     from public.hl_game_metrics() a
     join public.hl_game_metrics() b on b.metric=a.metric and b.slug<>a.slug and b.value<>a.value
     left join seen s on s.slug=b.slug
     left join seen_pairs sp on sp.a=least(a.slug,b.slug) and sp.b=greatest(a.slug,b.slug)
     left join seen_metrics sm on sm.metric=a.metric
     where a.slug=anchor and (p_mode='mixed' or a.metric=p_mode)
   )
   select jsonb_build_object('id',gen_random_uuid(),'a_slug',c.a_slug,'b_slug',c.b_slug,'a_name',c.a_name,
     'b_name',c.b_name,'metric',c.metric,'a_value',c.a_value,'b_value',c.b_value,'pair_key',c.pair_key)
   into q from choices c
   where not(c.pair_key=any(coalesce(p_used,'{}'::text[])))
   order by c.player_recency,c.pair_recency,c.metric_recency,random() limit 1;
   if q is not null then return q;end if;
 end loop;
 return null;
end;
$fn$;

-- Daily/friend decks keep their existing immutable question snapshots.
create or replace function public.hl_pick_round(p_used text[],p_previous text default null)
returns jsonb language sql volatile security invoker set search_path='' as $fn$
select public.hl_pick_round_variety(p_used,p_previous,p_used,'mixed');
$fn$;

create function public.hl_practice_round(p_used text[],p_previous text,p_recent text[],p_mode text)
returns jsonb language sql volatile security invoker set search_path='' as $fn$
select public.hl_pick_round_variety(p_used,p_previous,p_recent,p_mode);
$fn$;

revoke all on function public.hl_game_metrics(),public.hl_game_catalog(),public.hl_append_recent(text[],text),public.hl_pick_round_variety(text[],text,text[],text),public.hl_practice_round(text[],text,text[],text) from public,anon,authenticated;
grant execute on function public.hl_game_metrics(),public.hl_game_catalog(),public.hl_append_recent(text[],text),public.hl_pick_round_variety(text[],text,text[],text),public.hl_practice_round(text[],text,text[],text) to service_role;
comment on function public.hl_game_metrics() is 'Quiz-only projection of provisional imported top-300 catalogue; source rights and independent validation remain pending. No direct visitor access.';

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
    last_answered_at=null,expires_at=clock_timestamp()+interval '2 hours'
    where token_hash=p_token_hash;
  return jsonb_build_object('run_id',r,'nickname',g.nickname,'score',0,'best',g.best_score,'question',public.hl_public_question(q));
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
  if correct and new_score<1000 then next_q:=public.hl_pick_round_variety(g.used_pairs,g.question->>'b_slug',g.recent_pairs,'mixed'); end if;
  reply:=jsonb_build_object('correct',correct,'score',new_score,'best',new_best,
    'revealed_value',(g.question->>'b_value')::numeric,'finished',next_q is null,
    'next_question',public.hl_public_question(next_q),'new_best',new_best>g.best_score);
  update public.hl_ranked_guests set score=new_score,best_score=new_best,
    best_at=case when new_best>g.best_score then answered_at else g.best_at end,
    question=next_q,used_pairs=case when next_q is not null then array_append(g.used_pairs,next_q->>'pair_key') else g.used_pairs end,
    recent_pairs=case when next_q is not null then public.hl_append_recent(g.recent_pairs,next_q->>'pair_key') else g.recent_pairs end,
    last_round_id=p_round_id,last_guess=p_guess,last_reply=reply,last_answered_at=answered_at,
    expires_at=answered_at+interval '2 hours'
    where token_hash=p_token_hash;
  return reply;
end;
$function$
;

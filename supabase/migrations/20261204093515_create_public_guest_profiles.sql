-- Public nickname profiles expose existing public scores; richer activity is opt-in.
alter table public.hl_ranked_guests add column public_profile_details boolean not null default false;

create function public.hl_public_profile(p_nickname text)
returns jsonb language plpgsql stable security invoker set search_path='' as $fn$
declare
 g public.hl_ranked_guests%rowtype;
 d date:=public.hl_uk_day();
 weekly integer; monthly integer; daily integer;
 details jsonb:=null;
 day_anchor date; streak integer;
begin
 if p_nickname is null or p_nickname !~ '^[A-Za-z0-9][A-Za-z0-9 _-]{1,23}$' or p_nickname<>btrim(p_nickname) then
   return jsonb_build_object('error','invalid_profile');
 end if;
 select * into g from public.hl_ranked_guests where lower(nickname)=lower(p_nickname);
 if not found then return jsonb_build_object('error','profile_missing');end if;
 select score into weekly from public.hl_period_bests where token_hash=g.token_hash and period='weekly' and period_start=public.hl_period_start('weekly',now());
 select score into monthly from public.hl_period_bests where token_hash=g.token_hash and period='monthly' and period_start=public.hl_period_start('monthly',now());
 select score into daily from public.hl_daily_attempts where token_hash=g.token_hash and challenge_date=d and (score>0 or finished);
 if g.public_profile_details then
   select max(played_on) into day_anchor from public.hl_play_days where token_hash=g.token_hash and played_on<=d;
   if day_anchor is null or day_anchor<d-1 then streak:=0;
   else
     select count(*)::int into streak from (
       select played_on,row_number() over(order by played_on desc) n
       from public.hl_play_days where token_hash=g.token_hash and played_on<=day_anchor
     ) x where played_on=day_anchor-(n-1)::int;
   end if;
   details:=jsonb_build_object(
     'playing_streak',streak,
     'earned',coalesce((select jsonb_agg(code order by code) from public.hl_achievements where token_hash=g.token_hash),'[]'::jsonb),
     'daily_completed',(select count(*) from public.hl_daily_attempts where token_hash=g.token_hash and finished),
     'daily_perfect',(select count(*) from public.hl_daily_attempts where token_hash=g.token_hash and finished and score=10),
     'daily_history',coalesce((select jsonb_agg(jsonb_build_object('day',x.challenge_date,'score',x.score) order by x.challenge_date desc)
       from (select challenge_date,score from public.hl_daily_attempts where token_hash=g.token_hash and finished order by challenge_date desc limit 30) x),'[]'::jsonb),
     'friend_record',(select jsonb_build_object('played',count(*),'wins',count(*) filter(where a.score>b.score),
       'draws',count(*) filter(where a.score=b.score),'losses',count(*) filter(where a.score<b.score))
       from public.hl_friend_attempts a join public.hl_friend_attempts b on a.challenge_id=b.challenge_id and a.slot<>b.slot
       where a.token_hash=g.token_hash and a.finished and b.finished)
   );
 end if;
 return jsonb_build_object('nickname',g.nickname,'all_time',g.best_score,'weekly',coalesce(weekly,0),'monthly',coalesce(monthly,0),'daily',daily,'day',d,'details',details);
end;
$fn$;

create function public.hl_set_profile_visibility(p_token_hash text,p_show_details boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare enabled boolean;
begin
 if p_show_details is null then return jsonb_build_object('error','invalid_request');end if;
 update public.hl_ranked_guests set public_profile_details=p_show_details where token_hash=p_token_hash returning public_profile_details into enabled;
 if not found then return jsonb_build_object('error','invalid_profile');end if;
 return jsonb_build_object('public_profile_details',enabled);
end;
$fn$;

revoke all on function public.hl_public_profile(text),public.hl_set_profile_visibility(text,boolean) from public,anon,authenticated;
grant execute on function public.hl_public_profile(text),public.hl_set_profile_visibility(text,boolean) to service_role;
comment on column public.hl_ranked_guests.public_profile_details is 'Guest-controlled opt-in for publishing achievements, completed daily history, playing streak and aggregate completed friend match record.';

CREATE OR REPLACE FUNCTION public.hl_achievement_status(p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
    'day',today,'public_profile_details',g.public_profile_details,'earned',coalesce((select jsonb_agg(jsonb_build_object('code',code,'unlocked_at',unlocked_at) order by unlocked_at,code)
      from public.hl_achievements where token_hash=p_token_hash),'[]'::jsonb));
end;
$function$
;

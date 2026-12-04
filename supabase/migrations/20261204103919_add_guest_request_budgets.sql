-- Bounded, atomic request budgets for existing competitive guest identities.
-- No IP address or raw guest credential is collected.
create table public.hl_guest_rate_limits (
  token_hash text not null references public.hl_ranked_guests(token_hash) on delete cascade,
  bucket text not null check(bucket in ('start','answer','profile')),
  window_start timestamptz not null,
  request_count integer not null check(request_count between 1 and 120),
  primary key(token_hash,bucket)
);
alter table public.hl_guest_rate_limits enable row level security;
revoke all on public.hl_guest_rate_limits from public,anon,authenticated;
grant select,insert,update on public.hl_guest_rate_limits to service_role;

create function public.hl_guest_request_budget(p_token_hash text,p_action text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare
  b text; ceiling integer; n integer;
  t timestamptz:=clock_timestamp();
  w timestamptz:=date_trunc('minute',t);
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('allowed',false,'retry_after',60);
  end if;
  if p_action in ('start','daily_start','friend_create','friend_join') then b:='start';ceiling:=12;
  elsif p_action in ('answer','daily_answer','friend_answer') then b:='answer';ceiling:=90;
  elsif p_action in ('achievements','profile_visibility') then b:='profile';ceiling:=120;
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
$fn$;
revoke all on function public.hl_guest_request_budget(text,text) from public,anon,authenticated;
grant execute on function public.hl_guest_request_budget(text,text) to service_role;
comment on table public.hl_guest_rate_limits is 'At most three rolling minute-bucket rows per registered guest; no IP addresses or raw tokens.';

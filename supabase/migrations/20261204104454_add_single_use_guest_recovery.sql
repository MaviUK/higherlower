-- One-time backup codes and device credentials linked to the original guest identity.
create table public.hl_guest_devices (
  credential_hash text primary key check (credential_hash ~ '^[0-9a-f]{64}$'),
  guest_hash text not null references public.hl_ranked_guests(token_hash) on delete cascade,
  created_at timestamptz not null default now()
);
create index hl_guest_devices_owner on public.hl_guest_devices(guest_hash);
create table public.hl_guest_recovery (
  guest_hash text primary key references public.hl_ranked_guests(token_hash) on delete cascade,
  code_hash text not null unique check(code_hash ~ '^[0-9a-f]{64}$'),
  issued_at timestamptz not null default now(),
  redeemed_by text references public.hl_guest_devices(credential_hash) on delete cascade,
  redeemed_at timestamptz,
  check ((redeemed_by is null)=(redeemed_at is null))
);
alter table public.hl_guest_devices enable row level security;
alter table public.hl_guest_recovery enable row level security;
revoke all on public.hl_guest_devices,public.hl_guest_recovery from public,anon,authenticated;
grant select,insert on public.hl_guest_devices to service_role;
grant select,insert,update,delete on public.hl_guest_recovery to service_role;

create function public.hl_guest_authorize(p_presented_hash text,p_action text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare owner_hash text; budget jsonb;
begin
 if p_presented_hash is null or p_presented_hash !~ '^[0-9a-f]{64}$' then
   return jsonb_build_object('error','invalid_profile');
 end if;
 select guest_hash into owner_hash from public.hl_guest_devices where credential_hash=p_presented_hash;
 owner_hash:=coalesce(owner_hash,p_presented_hash);
 if not exists(select 1 from public.hl_ranked_guests where token_hash=owner_hash) and
   p_action not in ('start','daily_start','friend_create','friend_join') then
   return jsonb_build_object('error','invalid_profile');
 end if;
 budget:=public.hl_guest_request_budget(owner_hash,p_action);
 if (budget->>'allowed')::boolean is distinct from true then
   return jsonb_build_object('error','rate_limited','retry_after',budget->'retry_after');
 end if;
 return jsonb_build_object('owner_hash',owner_hash);
end;
$fn$;

create function public.hl_issue_recovery(p_token_hash text,p_code_hash text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
begin
 if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$' or p_code_hash=p_token_hash
   or not exists(select 1 from public.hl_ranked_guests where token_hash=p_token_hash) then
   return jsonb_build_object('error','invalid_request');
 end if;
 -- A retry of an already redeemed code must not reactivate it.
 insert into public.hl_guest_recovery(guest_hash,code_hash) values(p_token_hash,p_code_hash)
 on conflict(guest_hash) do update set code_hash=excluded.code_hash,issued_at=now(),redeemed_by=null,redeemed_at=null
 where hl_guest_recovery.code_hash<>excluded.code_hash;
 if exists(select 1 from public.hl_guest_recovery where guest_hash=p_token_hash and code_hash=p_code_hash and redeemed_at is not null) then
   return jsonb_build_object('error','recovery_used');
 end if;
 return jsonb_build_object('issued',true);
exception when unique_violation then
 return jsonb_build_object('error','invalid_request');
end;
$fn$;

create function public.hl_revoke_recovery(p_token_hash text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
begin
 delete from public.hl_guest_recovery where guest_hash=p_token_hash;
 return jsonb_build_object('revoked',true);
end;
$fn$;

create function public.hl_redeem_recovery(p_code_hash text,p_new_hash text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare r public.hl_guest_recovery%rowtype; owner_name text; existing_owner text;
begin
 if p_code_hash is null or p_new_hash is null or p_code_hash !~ '^[0-9a-f]{64}$'
   or p_new_hash !~ '^[0-9a-f]{64}$' or p_code_hash=p_new_hash then
   return jsonb_build_object('error','recovery_invalid');
 end if;
 select * into r from public.hl_guest_recovery where code_hash=p_code_hash for update;
 if not found then return jsonb_build_object('error','recovery_invalid');end if;
 if r.redeemed_by is not null and r.redeemed_by<>p_new_hash then return jsonb_build_object('error','recovery_invalid');end if;
 select nickname into owner_name from public.hl_ranked_guests where token_hash=r.guest_hash;
 if owner_name is null then return jsonb_build_object('error','recovery_invalid');end if;
 if r.redeemed_by=p_new_hash then return jsonb_build_object('nickname',owner_name,'restored',true);end if;
 if exists(select 1 from public.hl_ranked_guests where token_hash=p_new_hash) then return jsonb_build_object('error','recovery_device_conflict');end if;
 insert into public.hl_guest_devices(credential_hash,guest_hash) values(p_new_hash,r.guest_hash)
 on conflict(credential_hash) do nothing;
 select guest_hash into existing_owner from public.hl_guest_devices where credential_hash=p_new_hash;
 if existing_owner is distinct from r.guest_hash then return jsonb_build_object('error','recovery_device_conflict');end if;
 update public.hl_guest_recovery set redeemed_by=p_new_hash,redeemed_at=now() where guest_hash=r.guest_hash;
 return jsonb_build_object('nickname',owner_name,'restored',true);
end;
$fn$;

revoke all on function public.hl_guest_authorize(text,text),public.hl_issue_recovery(text,text),public.hl_revoke_recovery(text),public.hl_redeem_recovery(text,text) from public,anon,authenticated;
grant execute on function public.hl_guest_authorize(text,text),public.hl_issue_recovery(text,text),public.hl_revoke_recovery(text),public.hl_redeem_recovery(text,text) to service_role;
comment on table public.hl_guest_recovery is 'One optional single-use backup credential per guest; only its SHA-256 hash is stored. Same-device redemption retry is idempotent.';
comment on table public.hl_guest_devices is 'Additional device credentials mapped to the unchanged original guest identity; hashes only, service-role access.';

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
  elsif p_action in ('answer','daily_answer','friend_answer') then b:='answer';ceiling:=90;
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

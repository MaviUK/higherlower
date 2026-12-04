-- Recovery and rate limit regression. No fixture data persists.
begin;
do $qa$
declare
  t1 text:=md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text);
  t2 text:=md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text);
  t3 text:=md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text);
  c1 text:=md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text);
  c2 text:=md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text);
  n1 text:='RecoveryQA_'||substr(t1,1,10); n2 text:='OtherQA_'||substr(t3,1,10);
  s jsonb; q jsonb; result jsonb; ans text;
begin
  s:=public.hl_start_ranked(t1,n1);
  if s?'error' then raise exception 'Fixture creation failed';end if;
  select question into q from public.hl_ranked_guests where token_hash=t1;
  ans:=case when (q->>'b_value')::numeric>(q->>'a_value')::numeric then 'higher' else 'lower' end;
  result:=public.hl_answer_ranked(t1,(s->>'run_id')::uuid,(q->>'id')::uuid,ans);
  if result->>'score' is distinct from '1' then raise exception 'Fixture scoring failed';end if;
  if public.hl_guest_authorize(t1,'recovery_issue')->>'owner_hash' is distinct from t1 then raise exception 'Original identity auth';end if;
  if public.hl_issue_recovery(t1,c1)->>'issued' is distinct from 'true' then raise exception 'Issue failed';end if;
  if public.hl_issue_recovery(t1,c1)->>'issued' is distinct from 'true' then raise exception 'Issue retry failed';end if;
  if public.hl_redeem_recovery(c1,t2)->>'nickname' is distinct from n1 then raise exception 'Restore failed';end if;
  if public.hl_redeem_recovery(c1,t2)->>'nickname' is distinct from n1 then raise exception 'Restore retry failed';end if;
  if public.hl_redeem_recovery(c1,t3)->>'error' is distinct from 'recovery_invalid' then raise exception 'Second redemption allowed';end if;
  if public.hl_issue_recovery(t1,c1)->>'error' is distinct from 'recovery_used' then raise exception 'Redeemed code reactivated';end if;
  result:=public.hl_guest_authorize(t2,'achievements');
  if result->>'owner_hash' is distinct from t1 then raise exception 'Restored identity mapping';end if;
  if not(public.hl_achievement_status(result->>'owner_hash')->'earned' @> '[{"code":"debut"}]'::jsonb) then raise exception 'Badge lost';end if;
  if public.hl_public_profile(n1)->>'all_time' is distinct from '1' then raise exception 'Score lost';end if;
  perform public.hl_start_ranked(t3,n2);
  if public.hl_issue_recovery(t1,c2)->>'issued' is distinct from 'true' then raise exception 'New code issue failed';end if;
  if public.hl_redeem_recovery(c1,t3)->>'error' is distinct from 'recovery_invalid' then raise exception 'Old code retained';end if;
  if public.hl_redeem_recovery(c2,t3)->>'error' is distinct from 'recovery_device_conflict' then raise exception 'Existing device overwritten';end if;
  if public.hl_revoke_recovery(t1)->>'revoked' is distinct from 'true' or public.hl_redeem_recovery(c2,t3)->>'error' is distinct from 'recovery_invalid' then raise exception 'Revoke failed';end if;
  -- Shared budget across both original and restored devices.
  for i in 1..12 loop
    result:=public.hl_guest_authorize(case when i%2=0 then t1 else t2 end,'start');
    if result->>'owner_hash' is distinct from t1 then raise exception 'Allowed start % refused',i;end if;
  end loop;
  if public.hl_guest_authorize(t2,'start')->>'error' is distinct from 'rate_limited' then raise exception 'Rate limit bypassed';end if;
  update public.hl_guest_rate_limits set window_start=date_trunc('minute',clock_timestamp())-interval '1 minute' where token_hash=t1 and bucket='start';
  if public.hl_guest_authorize(t2,'start')->>'owner_hash' is distinct from t1 then raise exception 'Budget failed to reset';end if;
  if has_table_privilege('anon','public.hl_guest_recovery','select')
    or has_table_privilege('anon','public.hl_guest_devices','select')
    or has_function_privilege('anon','public.hl_guest_authorize(text,text)','execute')
    or has_function_privilege('anon','public.hl_redeem_recovery(text,text)','execute') then raise exception 'Direct anonymous access';end if;
end $qa$;
select 'PASS' as recovery_and_rate_limits;
rollback;
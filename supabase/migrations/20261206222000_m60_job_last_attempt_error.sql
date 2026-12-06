-- m60: a retried job keeps the error of its previous attempt (MCP bug report 2026-12-06, EPS-08).
-- Claiming a job for its next attempt clears eps.jobs.error, so while a job retried, get_job and wait_for_job showed
-- `attempt` going up with error null, and the cause of each retry was lost. A BEFORE UPDATE trigger now copies the
-- error being cleared into eps.jobs.last_attempt_error ({code, attempt, at}; codes only, never messages or details).
-- eps.jobs_dto returns it as `last_attempt_error` to cycle 13 clients (X-EPS-Contract 2026-12-cycle13 or later), and
-- only for jobs that are retrying or failed, so earlier web releases that parse jobs strictly see no change and the
-- busy list_jobs path does no extra read for ordinary jobs.
-- Additive: one column, one trigger, eps.cycle13_client(); jobs_dto is replaced (pinned by md5). Applies after m59.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m60_target$begin
 if current_user<>'postgres'then raise exception'M60_TARGET_REQUIRED';end if;
 if to_regprocedure('eps.role_age_span(jsonb)')is null then raise exception'M60_REQUIRES_M59';end if;
 if to_regprocedure('eps.cycle13_client()')is not null then raise exception'M60_ALREADY_APPLIED';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.jobs_dto(uuid)'::regprocedure)<>'a0fb1589a3cc90645a5b4882473015e8'then raise exception'M60_TARGET_CHANGED';end if;
end$m60_target$;

create function eps.cycle13_client()returns boolean language sql stable parallel safe set search_path=''as $$
 select coalesce((nullif(current_setting('request.headers',true),'')::jsonb)->>'x-eps-contract','')>='2026-12-cycle13'$$;
revoke all on function eps.cycle13_client()from public,anon,authenticated,service_role;
do $m60_grants$declare grantee text;begin
 for grantee in select pg_get_userbyid(a.grantee)from pg_proc p cross join lateral aclexplode(p.proacl)a
   where p.oid='eps.cycle12_client()'::regprocedure and a.grantee<>0 and a.privilege_type='EXECUTE'loop
  execute format('grant execute on function eps.cycle13_client()to %I',grantee);
 end loop;
 if not has_function_privilege('eps_jobs_owner','eps.cycle13_client()','EXECUTE')then execute'grant execute on function eps.cycle13_client()to eps_jobs_owner';end if;
end$m60_grants$;

alter table eps.jobs add column last_attempt_error jsonb constraint jobs_last_attempt_error_shape check(last_attempt_error is null or jsonb_typeof(last_attempt_error)='object');

create function eps.jobs_keep_last_attempt_error()returns trigger language plpgsql security invoker set search_path=''as $$begin
 if old.error is not null and new.error is null and jsonb_typeof(old.error)='object'then
  new.last_attempt_error:=jsonb_strip_nulls(jsonb_build_object('code',left(old.error->>'code',64),
   'reason_code',case when(old.error->'details'->>'reason_code')~'^[A-Z][A-Z0-9_]{1,63}$'then old.error->'details'->>'reason_code'end,
   'attempt',old.attempt,'at',to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
 end if;
 return new;
end$$;
revoke all on function eps.jobs_keep_last_attempt_error()from public,anon,authenticated,service_role;
create trigger jobs_keep_last_attempt_error before update of error on eps.jobs for each row
 when(old.error is not null and new.error is null)execute function eps.jobs_keep_last_attempt_error();

create or replace function eps.jobs_dto(p_job uuid)returns jsonb language sql stable set search_path=''as $$
 select case when eps.previous_client() then full_value-'{candidate_result}'::text[] else full_value end
  ||case when eps.cycle13_client() and full_value->>'status' in('queued','running','failed') and coalesce((full_value->>'attempt')::integer,0)>0
   then jsonb_build_object('last_attempt_error',(select j.last_attempt_error from eps.jobs j where j.id=$1)) else'{}'::jsonb end
 from(select eps.jobs_dto_cycle7($1) full_value)s
$$;

do $m60_check$begin
 if(select pg_get_userbyid(proowner)from pg_proc where oid='eps.jobs_dto(uuid)'::regprocedure)<>'eps_jobs_owner'then raise exception'M60_DTO_OWNER';end if;
 if exists(select 1 from pg_proc p where p.oid in('eps.cycle13_client()'::regprocedure,'eps.jobs_keep_last_attempt_error()'::regprocedure)
   and exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner)))a where a.grantee=0))then raise exception'M60_PUBLIC_EXECUTE';end if;
 if exists(select 1 from pg_roles where rolname='eps_specs_runtime')and has_function_privilege('eps_specs_runtime','eps.cycle13_client()','EXECUTE')
 then raise exception'M60_WORKER_ALLOWLIST_MISMATCH';end if;
 -- Without the cycle 13 header the DTO is exactly what it was.
 perform set_config('request.headers','{"x-eps-contract":"2026-12-cycle12"}',true);
 if exists(select 1 from eps.jobs j where eps.jobs_dto(j.id)?'last_attempt_error' limit 1)then raise exception'M60_PREVIOUS_SHAPE_CHANGED';end if;
 perform set_config('request.headers','',true);
end$m60_check$;

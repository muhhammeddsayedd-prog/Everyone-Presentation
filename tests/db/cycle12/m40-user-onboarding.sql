-- m40 user onboarding: the user's own guide progress. New user default, first save, completing/resetting tutorials,
-- dismissing tips, idempotent replay, stale row_version, own-row isolation between two users, input validation,
-- reset, and no direct table access. Synthetic users only. Runs as supabase_admin on the disposable replica after m40;
-- one transaction, rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table m40_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M40_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m40_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.err(p_user uuid,p_sql text) returns text language plpgsql as $$begin perform pg_temp.as_user(p_user,p_sql);return 'none';
 exception when others then execute 'reset role';return sqlerrm;end$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) values
 ('c40a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m40-one@example.invalid'),
 ('c40a0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m40-two@example.invalid'),
 ('c40a0000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m40-none@example.invalid');
insert into public.app_capability_grants(principal_id,capability) values
 ('c40a0000-0000-4000-8000-0000000000a1','projects.read'),('c40a0000-0000-4000-8000-0000000000a2','projects.read');
set local session_replication_role=origin;

do $t$declare one uuid:='c40a0000-0000-4000-8000-0000000000a1';two uuid:='c40a0000-0000-4000-8000-0000000000a2';none uuid:='c40a0000-0000-4000-8000-0000000000a3';
 r jsonb;again jsonb;e text;
begin
 r:=pg_temp.as_user(one,'select public.eps_get_onboarding()');
 perform pg_temp.ok('new_user_default',r=jsonb_build_object('is_new',true,'welcome_completed_at',null,'checklist_dismissed_at',null,'tours','{}'::jsonb,'dismissed_tips','[]'::jsonb,'row_version',0,'updated_at',null),r);
 e:=pg_temp.err(none,'select public.eps_get_onboarding()');
 perform pg_temp.ok('capability_required',e='CAPABILITY_REQUIRED',to_jsonb(e));

 r:=pg_temp.as_user(one,$$select public.eps_update_onboarding('{"row_version":0,"welcome_completed":true,"complete_tours":["workspace"]}','m40-key-one-0000001')$$);
 perform pg_temp.ok('first_save',(r->>'is_new')::boolean=false and (r->>'row_version')::int=1 and r->>'welcome_completed_at' is not null and r->'tours'?'workspace',r);
 again:=pg_temp.as_user(one,$$select public.eps_update_onboarding('{"row_version":0,"welcome_completed":true,"complete_tours":["workspace"]}','m40-key-one-0000001')$$);
 perform pg_temp.ok('idempotent_replay',again=r,again);
 e:=pg_temp.err(one,$$select public.eps_update_onboarding('{"row_version":0,"welcome_completed":false}','m40-key-one-0000001')$$);
 perform pg_temp.ok('key_reuse_refused',e='IDEMPOTENCY_KEY_REUSED',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_onboarding('{"row_version":0,"checklist_dismissed":true}','m40-key-one-0000002')$$);
 perform pg_temp.ok('stale_version_refused',e='STALE_RESOURCE_VERSION',to_jsonb(e));

 r:=pg_temp.as_user(one,$$select public.eps_update_onboarding('{"row_version":1,"complete_tours":["workspace","cast"],"dismiss_tips":["lanes","reviewed"]}','m40-key-one-0000003')$$);
 perform pg_temp.ok('tours_keep_first_time',(r->>'row_version')::int=2 and r->'tours'->>'workspace'=again->'tours'->>'workspace' and r->'tours'?'cast'
  and r->'dismissed_tips'='["lanes","reviewed"]'::jsonb,r);
 r:=pg_temp.as_user(one,$$select public.eps_update_onboarding('{"row_version":2,"reset_tours":["cast"],"dismiss_tips":["lanes"],"welcome_completed":false}','m40-key-one-0000004')$$);
 perform pg_temp.ok('reset_tour_and_replay_welcome',not r->'tours'?'cast' and r->'tours'?'workspace' and r->'dismissed_tips'='["lanes","reviewed"]'::jsonb
  and r->'welcome_completed_at'='null'::jsonb,r);

 r:=pg_temp.as_user(two,'select public.eps_get_onboarding()');
 perform pg_temp.ok('own_row_isolation',(r->>'is_new')::boolean and (r->>'row_version')::int=0,r);
 r:=pg_temp.as_user(two,$$select public.eps_update_onboarding('{"row_version":0,"checklist_dismissed":true}','m40-key-one-0000001')$$);
 perform pg_temp.ok('same_key_other_user_independent',(r->>'row_version')::int=1 and r->>'checklist_dismissed_at' is not null and r->'tours'='{}'::jsonb,r);
 r:=pg_temp.as_user(one,'select public.eps_get_onboarding()');
 perform pg_temp.ok('other_user_unchanged',(r->>'row_version')::int=3 and r->'checklist_dismissed_at'='null'::jsonb,r);

 e:=pg_temp.err(one,$$select public.eps_update_onboarding('{"row_version":3,"complete_tours":["unknown"]}','m40-key-one-0000005')$$);
 perform pg_temp.ok('unknown_tour_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_onboarding('{"row_version":3,"complete_tours":["cast"],"reset_tours":["cast"]}','m40-key-one-0000006')$$);
 perform pg_temp.ok('complete_and_reset_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_onboarding('{"row_version":3,"dismiss_tips":["Bad Tip"]}','m40-key-one-0000007')$$);
 perform pg_temp.ok('bad_tip_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_onboarding('{"row_version":3,"reset":true,"welcome_completed":true}','m40-key-one-0000008')$$);
 perform pg_temp.ok('reset_alone',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_onboarding('{"row_version":3}','m40-key-one-0000009')$$);
 perform pg_temp.ok('empty_change_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_onboarding('{"row_version":3,"welcome_completed":true}','short')$$);
 perform pg_temp.ok('idempotency_key_required',e='IDEMPOTENCY_KEY_REQUIRED',to_jsonb(e));

 r:=pg_temp.as_user(one,$$select public.eps_update_onboarding('{"row_version":3,"reset":true}','m40-key-one-0000010')$$);
 perform pg_temp.ok('reset_everything',(r->>'row_version')::int=4 and not (r->>'is_new')::boolean and r->'tours'='{}'::jsonb and r->'dismissed_tips'='[]'::jsonb
  and r->'welcome_completed_at'='null'::jsonb,r);

 e:=pg_temp.err(one,'select to_jsonb(count(*)) from eps.user_onboarding');
 perform pg_temp.ok('no_direct_table_access',e like 'permission denied%',to_jsonb(e));
 perform pg_temp.ok('audit_recorded',(select count(*) from eps.audit_events where action='onboarding.update' and principal_id in(one,two))=5);
end$t$;

select jsonb_build_object('m40',jsonb_object_agg(key,value order by key),'checks',count(*)) from m40_result;
rollback;

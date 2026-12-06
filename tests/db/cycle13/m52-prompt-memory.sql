-- m52 prompt memory: the user's own recent prompt values. New user default, first save, newest first, dedupe of the same
-- value, 5 per kind, references kept, idempotent replay, key reuse, stale row_version, own-row isolation between two
-- users, input validation, clear (values and this operation's replies), no direct table access, and the worker role
-- reaching none of the new functions. Synthetic users only. Runs as supabase_admin on the disposable replica after m52;
-- one transaction, rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table m52_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M52_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m52_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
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
 ('c52a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m52-one@example.invalid'),
 ('c52a0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m52-two@example.invalid'),
 ('c52a0000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m52-none@example.invalid');
insert into public.app_capability_grants(principal_id,capability) values
 ('c52a0000-0000-4000-8000-0000000000a1','projects.read'),('c52a0000-0000-4000-8000-0000000000a2','projects.read');
set local session_replication_role=origin;

do $t$declare one uuid:='c52a0000-0000-4000-8000-0000000000a1';two uuid:='c52a0000-0000-4000-8000-0000000000a2';none uuid:='c52a0000-0000-4000-8000-0000000000a3';
 r jsonb;again jsonb;e text;p1 text:='c52b0000-0000-4000-8000-000000000001';
begin
 r:=pg_temp.as_user(one,'select public.eps_get_prompt_memory()');
 perform pg_temp.ok('new_user_default',r=jsonb_build_object('entries','{}'::jsonb,'row_version',0,'updated_at',null),r);
 e:=pg_temp.err(none,'select public.eps_get_prompt_memory()');
 perform pg_temp.ok('capability_required',e='CAPABILITY_REQUIRED',to_jsonb(e));

 r:=pg_temp.as_user(one,format($$select public.eps_update_prompt_memory('{"row_version":0,"remember":[{"kind":"project","label":"Synthetic Harbour","ref":{"project_id":"%s"}},{"kind":"role","label":"Young mother"}]}','m52-key-one-0000001')$$,p1));
 perform pg_temp.ok('first_save',(r->>'row_version')::int=1 and r->'entries'->'project'->0->>'label'='Synthetic Harbour'
  and r->'entries'->'project'->0->'ref'->>'project_id'=p1 and r->'entries'->'role'->0->'ref'='null'::jsonb and r->'entries'->'role'->0->>'used_at' is not null,r);
 again:=pg_temp.as_user(one,format($$select public.eps_update_prompt_memory('{"row_version":0,"remember":[{"kind":"project","label":"Synthetic Harbour","ref":{"project_id":"%s"}},{"kind":"role","label":"Young mother"}]}','m52-key-one-0000001')$$,p1));
 perform pg_temp.ok('idempotent_replay',again=r,again);
 e:=pg_temp.err(one,$$select public.eps_update_prompt_memory('{"row_version":0,"remember":[{"kind":"role","label":"Other"}]}','m52-key-one-0000001')$$);
 perform pg_temp.ok('key_reuse_refused',e='IDEMPOTENCY_KEY_REUSED',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_prompt_memory('{"row_version":0,"remember":[{"kind":"role","label":"Other"}]}','m52-key-one-0000002')$$);
 perform pg_temp.ok('stale_version_refused',e='STALE_RESOURCE_VERSION',to_jsonb(e));

 -- Newest first; the same label and reference counts once; a different reference is a different value.
 r:=pg_temp.as_user(one,format($$select public.eps_update_prompt_memory('{"row_version":1,"remember":[{"kind":"role","label":"Father"},{"kind":"project","label":"Synthetic Harbour","ref":{"project_id":"%s"}},{"kind":"project","label":"Synthetic Harbour"}]}','m52-key-one-0000003')$$,p1));
 perform pg_temp.ok('newest_first_and_dedupe',(r->>'row_version')::int=2 and jsonb_array_length(r->'entries'->'project')=2
  and r->'entries'->'project'->0->'ref'->>'project_id'=p1 and r->'entries'->'project'->1->'ref'='null'::jsonb
  and r->'entries'->'role'->0->>'label'='Father' and r->'entries'->'role'->1->>'label'='Young mother',r);
 r:=pg_temp.as_user(one,$$select public.eps_update_prompt_memory('{"row_version":2,"remember":[{"kind":"person","label":"A"},{"kind":"person","label":"B"},{"kind":"person","label":"C"},{"kind":"person","label":"D"},{"kind":"person","label":"E"},{"kind":"person","label":"F"},{"kind":"person","label":"G"}]}','m52-key-one-0000004')$$);
 perform pg_temp.ok('five_per_kind',jsonb_array_length(r->'entries'->'person')=5 and r->'entries'->'person'->0->>'label'='A' and r->'entries'->'person'->4->>'label'='E',r);
 r:=pg_temp.as_user(one,$$select public.eps_update_prompt_memory('{"row_version":3,"remember":[{"kind":"number","label":"3"},{"kind":"link","label":"Client team"}]}','m52-key-one-0000005')$$);
 perform pg_temp.ok('other_kinds_untouched',(r->>'row_version')::int=4 and jsonb_array_length(r->'entries'->'person')=5 and r->'entries'->'number'->0->>'label'='3' and r->'entries'?'link',r);

 r:=pg_temp.as_user(two,'select public.eps_get_prompt_memory()');
 perform pg_temp.ok('own_row_isolation',(r->>'row_version')::int=0 and r->'entries'='{}'::jsonb,r);
 r:=pg_temp.as_user(two,$$select public.eps_update_prompt_memory('{"row_version":0,"remember":[{"kind":"role","label":"Twin"}]}','m52-key-one-0000001')$$);
 perform pg_temp.ok('same_key_other_user_independent',(r->>'row_version')::int=1 and not r->'entries'?'project',r);

 e:=pg_temp.err(one,$$select public.eps_update_prompt_memory('{"row_version":4,"remember":[{"kind":"text","label":"x"}]}','m52-key-one-0000006')$$);
 perform pg_temp.ok('unknown_kind_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_prompt_memory('{"row_version":4,"remember":[{"kind":"role","label":"  "}]}','m52-key-one-0000007')$$);
 perform pg_temp.ok('blank_label_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,format($$select public.eps_update_prompt_memory('{"row_version":4,"remember":[{"kind":"role","label":"%s"}]}','m52-key-one-0000008')$$,repeat('x',201)));
 perform pg_temp.ok('long_label_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_prompt_memory('{"row_version":4,"remember":[{"kind":"role","label":"a\nb"}]}','m52-key-one-0000009')$$);
 perform pg_temp.ok('control_character_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_prompt_memory('{"row_version":4,"remember":[{"kind":"role","label":"R","ref":{"secret":"c52b0000-0000-4000-8000-000000000001"}}]}','m52-key-one-0000010')$$);
 perform pg_temp.ok('unknown_ref_key_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_prompt_memory('{"row_version":4,"remember":[{"kind":"role","label":"R","ref":{"role_id":"not-a-uuid"}}]}','m52-key-one-0000011')$$);
 perform pg_temp.ok('bad_ref_id_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_prompt_memory('{"row_version":4,"remember":[]}','m52-key-one-0000012')$$);
 perform pg_temp.ok('empty_remember_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_prompt_memory('{"row_version":4,"clear":true,"remember":[{"kind":"role","label":"R"}]}','m52-key-one-0000013')$$);
 perform pg_temp.ok('clear_alone',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_prompt_memory('{"row_version":4,"clear":true}','short')$$);
 perform pg_temp.ok('idempotency_key_required',e='IDEMPOTENCY_KEY_REQUIRED',to_jsonb(e));

 perform pg_temp.ok('replies_kept_before_clear',(select count(*) from eps.idempotency_records where principal_id=one and operation='prompt_memory.update')=4);
 r:=pg_temp.as_user(one,$$select public.eps_update_prompt_memory('{"row_version":4,"clear":true}','m52-key-one-0000014')$$);
 perform pg_temp.ok('clear_everything',(r->>'row_version')::int=5 and r->'entries'='{}'::jsonb,r);
 perform pg_temp.ok('clear_removes_old_replies',(select count(*) from eps.idempotency_records where principal_id=one and operation='prompt_memory.update'
  and response::text like '%Synthetic Harbour%')=0 and (select count(*) from eps.idempotency_records where principal_id=two and operation='prompt_memory.update')=1);

 e:=pg_temp.err(one,'select to_jsonb(count(*)) from eps.user_prompt_memory');
 perform pg_temp.ok('no_direct_table_access',e like 'permission denied%',to_jsonb(e));
 perform pg_temp.ok('audit_recorded',(select count(*) from eps.audit_events where action='prompt_memory.update' and principal_id in(one,two))=6);
 perform pg_temp.ok('not_public',not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where(n.nspname,p.proname)in(('eps','prompt_memory_dto'),('public','eps_get_prompt_memory'),('public','eps_update_prompt_memory'))
  and(has_function_privilege('public',p.oid,'EXECUTE')or has_function_privilege('anon',p.oid,'EXECUTE'))));
 perform pg_temp.ok('worker_role_unreached',not exists(select 1 from pg_roles where rolname='eps_specs_runtime')or not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where(n.nspname,p.proname)in(('eps','prompt_memory_dto'),('public','eps_get_prompt_memory'),('public','eps_update_prompt_memory'))
  and has_function_privilege('eps_specs_runtime',p.oid,'EXECUTE')));
end$t$;

select jsonb_build_object('m52',jsonb_object_agg(key,value order by key),'checks',count(*)) from m52_result;
rollback;

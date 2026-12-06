-- m57 display preferences: the user's own colour theme. Default dark before the first save, first save 0 -> 1, strict
-- input (exact keys, dark/light only), idempotent replay and key reuse, stale row_version, own-row isolation between two
-- users, capability, and no direct table access. Synthetic users only.
-- Runs as supabase_admin on the disposable replica after m57; one transaction, rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table m57_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M57_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m57_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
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
insert into auth.users(id,instance_id,aud,role,email,raw_user_meta_data,raw_app_meta_data) values
 ('c53a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m57-one@example.invalid','{}','{"provider":"google"}'),
 ('c53a0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m57-two@example.invalid','{}','{"provider":"google"}'),
 ('c53a0000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m57-none@example.invalid','{}','{}');
insert into public.app_capability_grants(principal_id,capability) values
 ('c53a0000-0000-4000-8000-0000000000a1','projects.read'),('c53a0000-0000-4000-8000-0000000000a2','projects.read');
set local session_replication_role=origin;

do $t$declare one uuid:='c53a0000-0000-4000-8000-0000000000a1';two uuid:='c53a0000-0000-4000-8000-0000000000a2';none uuid:='c53a0000-0000-4000-8000-0000000000a3';
 r jsonb;again jsonb;e text;
begin
 r:=pg_temp.as_user(one,'select public.eps_get_my_display_preferences()');
 perform pg_temp.ok('default_dark',r='{"theme":"dark","row_version":0,"updated_at":null}'::jsonb,r);
 e:=pg_temp.err(none,'select public.eps_get_my_display_preferences()');
 perform pg_temp.ok('capability_required',e='CAPABILITY_REQUIRED',to_jsonb(e));

 r:=pg_temp.as_user(one,$$select public.eps_update_my_display_preferences('{"row_version":0,"theme":"light"}','m57-key-one-0000001')$$);
 perform pg_temp.ok('first_save',r->>'theme'='light' and (r->>'row_version')::int=1 and r->>'updated_at' is not null
  and (select count(*) from jsonb_object_keys(r))=3,r);
 again:=pg_temp.as_user(one,$$select public.eps_update_my_display_preferences('{"row_version":0,"theme":"light"}','m57-key-one-0000001')$$);
 perform pg_temp.ok('idempotent_replay',again=r,again);
 e:=pg_temp.err(one,$$select public.eps_update_my_display_preferences('{"row_version":0,"theme":"dark"}','m57-key-one-0000001')$$);
 perform pg_temp.ok('key_reuse_refused',e='IDEMPOTENCY_KEY_REUSED',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_my_display_preferences('{"row_version":0,"theme":"dark"}','m57-key-one-0000002')$$);
 perform pg_temp.ok('stale_version_refused',e='STALE_RESOURCE_VERSION',to_jsonb(e));
 r:=pg_temp.as_user(one,$$select public.eps_update_my_display_preferences('{"row_version":1,"theme":"dark"}','m57-key-one-0000003')$$);
 perform pg_temp.ok('second_save',r->>'theme'='dark' and (r->>'row_version')::int=2,r);
 r:=pg_temp.as_user(one,'select public.eps_get_my_display_preferences()');
 perform pg_temp.ok('read_back',r->>'theme'='dark' and (r->>'row_version')::int=2,r);

 e:=pg_temp.err(one,$$select public.eps_update_my_display_preferences('{"row_version":2,"theme":"blue"}','m57-key-one-0000004')$$);
 perform pg_temp.ok('theme_checked',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_my_display_preferences('{"row_version":2,"theme":"light","font":"big"}','m57-key-one-0000005')$$);
 perform pg_temp.ok('unknown_field_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_my_display_preferences('{"row_version":2}','m57-key-one-0000006')$$);
 perform pg_temp.ok('theme_required',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_my_display_preferences('{"theme":"light"}','m57-key-one-0000007')$$);
 perform pg_temp.ok('row_version_required',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_my_display_preferences('{"row_version":-1,"theme":"light"}','m57-key-one-0000008')$$);
 perform pg_temp.ok('negative_version_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_my_display_preferences('{"row_version":2,"theme":"light"}','short')$$);
 perform pg_temp.ok('idempotency_key_required',e='IDEMPOTENCY_KEY_REQUIRED',to_jsonb(e));

 -- The other user's record is separate; the same key is scoped per user.
 r:=pg_temp.as_user(two,'select public.eps_get_my_display_preferences()');
 perform pg_temp.ok('own_row_isolation',r->>'theme'='dark' and (r->>'row_version')::int=0,r);
 r:=pg_temp.as_user(two,$$select public.eps_update_my_display_preferences('{"row_version":0,"theme":"light"}','m57-key-one-0000001')$$);
 perform pg_temp.ok('key_scoped_per_user',r->>'theme'='light' and (r->>'row_version')::int=1,r);

 e:=pg_temp.err(one,'select to_jsonb(count(*)) from eps.user_display_preferences');
 perform pg_temp.ok('no_direct_table_access',e like 'permission denied%',to_jsonb(e));
 e:=pg_temp.err(one,'select eps.display_preferences_dto()');
 perform pg_temp.ok('no_dto_access',e like 'permission denied%',to_jsonb(e));
 perform pg_temp.ok('public_cannot_execute',not has_function_privilege('anon','public.eps_get_my_display_preferences()','EXECUTE')
  and not has_function_privilege('service_role','public.eps_update_my_display_preferences(jsonb,text)','EXECUTE')
  and not has_function_privilege('authenticated','eps.display_preferences_dto()','EXECUTE'));
 perform pg_temp.ok('owner_functions',(select count(*) from pg_proc p join pg_roles o on o.oid=p.proowner where o.rolname='eps_user_pref_owner')=3);
 perform pg_temp.ok('audit_recorded',(select count(*) from eps.audit_events where action='preferences.update' and principal_id in(one,two))=3);
end$t$;

select jsonb_build_object('m57',jsonb_object_agg(key,value order by key),'checks',count(*)) from m57_result;
rollback;

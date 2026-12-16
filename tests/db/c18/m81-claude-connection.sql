-- m81 Claude connection: the caller's own live connector sessions only. Counts sessions from enabled connector clients
-- (production, staging, slides), ignores browser sessions, expired sessions and disabled clients, never shows another
-- user's sessions, caps at 99, works with RLS on auth.sessions as on the live project, and is closed to anon,
-- service_role and the worker. Synthetic users and clients only.
-- Runs as supabase_admin on a disposable replica: applies m81 inside one transaction, rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
create temp table m81_result(key text primary key,value jsonb not null);
grant all on m81_result to public;
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M81_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m81_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text,p_role text default 'authenticated') returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role',p_role,'is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',coalesce(p_user::text,''),true);
 execute format('set local role %I',p_role);execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.err(p_user uuid,p_sql text,p_role text default 'authenticated') returns text language plpgsql as $$begin perform pg_temp.as_user(p_user,p_sql,p_role);return 'none';
 exception when others then execute 'reset role';return sqlerrm;end$$;

-- The live project let m07 grant auth.sessions columns as postgres; this replica's auth schema is owned by
-- supabase_admin without that grant option, so give postgres the same option here (rolled back with everything else).
grant usage on schema auth to postgres with grant option;
grant select(user_id,oauth_client_id,not_after) on auth.sessions to postgres with grant option;
set local role postgres;
\ir ../../../supabase/migrations/20261216100000_m81_my_claude_connection.sql
reset role;
set local search_path='';

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email,raw_user_meta_data,raw_app_meta_data) values
 ('c81a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m81-one@example.invalid','{}','{"provider":"google"}'),
 ('c81a0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m81-two@example.invalid','{}','{"provider":"google"}'),
 ('c81a0000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m81-many@example.invalid','{}','{"provider":"google"}');
insert into eps.mcp_oauth_resources(resource,client_id,enabled) values
 ('https://m81-prod.example.invalid/mcp','c81c0000-0000-4000-8000-0000000000c1',true),
 ('https://m81-staging.example.invalid/mcp','c81c0000-0000-4000-8000-0000000000c2',true),
 ('https://m81-old.example.invalid/mcp','c81c0000-0000-4000-8000-0000000000c3',false);
insert into auth.sessions(id,user_id,oauth_client_id,not_after) values
 -- one: one live prod connector session, one browser session, one expired connector session, one from a disabled client
 (gen_random_uuid(),'c81a0000-0000-4000-8000-0000000000a1','c81c0000-0000-4000-8000-0000000000c1',clock_timestamp()+interval '30 days'),
 (gen_random_uuid(),'c81a0000-0000-4000-8000-0000000000a1',null,null),
 (gen_random_uuid(),'c81a0000-0000-4000-8000-0000000000a1','c81c0000-0000-4000-8000-0000000000c1',clock_timestamp()-interval '1 minute'),
 (gen_random_uuid(),'c81a0000-0000-4000-8000-0000000000a1','c81c0000-0000-4000-8000-0000000000c3',null),
 -- two: only a browser session
 (gen_random_uuid(),'c81a0000-0000-4000-8000-0000000000a2',null,null);
-- many: 120 live staging connector sessions
insert into auth.sessions(id,user_id,oauth_client_id,not_after)
 select gen_random_uuid(),'c81a0000-0000-4000-8000-0000000000a3','c81c0000-0000-4000-8000-0000000000c2',null from generate_series(1,120);
set local session_replication_role=origin;

do $t$declare one uuid:='c81a0000-0000-4000-8000-0000000000a1';two uuid:='c81a0000-0000-4000-8000-0000000000a2';many uuid:='c81a0000-0000-4000-8000-0000000000a3';
 r jsonb;e text;
begin
 r:=pg_temp.as_user(one,'select public.eps_get_my_claude_connection()');
 perform pg_temp.ok('own_live_enabled_only',r='{"connected":true,"sessions":1}'::jsonb,r);
 r:=pg_temp.as_user(two,'select public.eps_get_my_claude_connection()');
 perform pg_temp.ok('browser_session_is_not_connected',r='{"connected":false,"sessions":0}'::jsonb,r);
 r:=pg_temp.as_user(many,'select public.eps_get_my_claude_connection()');
 perform pg_temp.ok('staging_client_counted_and_capped',r='{"connected":true,"sessions":99}'::jsonb,r);

 -- A second connector client (staging) adds to one's count; two still sees nothing of one's sessions.
 insert into auth.sessions(id,user_id,oauth_client_id,not_after) values(gen_random_uuid(),one,'c81c0000-0000-4000-8000-0000000000c2',null);
 r:=pg_temp.as_user(one,'select public.eps_get_my_claude_connection()');
 perform pg_temp.ok('second_client_counted',r='{"connected":true,"sessions":2}'::jsonb,r);
 r:=pg_temp.as_user(two,'select public.eps_get_my_claude_connection()');
 perform pg_temp.ok('other_user_isolated',r='{"connected":false,"sessions":0}'::jsonb,r);

 -- Disabling a client in the registry stops counting its sessions.
 update eps.mcp_oauth_resources set enabled=false where client_id='c81c0000-0000-4000-8000-0000000000c2';
 r:=pg_temp.as_user(many,'select public.eps_get_my_claude_connection()');
 perform pg_temp.ok('disabled_client_not_counted',r='{"connected":false,"sessions":0}'::jsonb,r);
 update eps.mcp_oauth_resources set enabled=true where client_id='c81c0000-0000-4000-8000-0000000000c2';

 -- As on the live project: RLS on auth.sessions. The owner role's policy still lets the function read own connector sessions.
 alter table auth.sessions enable row level security;
 r:=pg_temp.as_user(one,'select public.eps_get_my_claude_connection()');
 perform pg_temp.ok('works_with_session_rls',r='{"connected":true,"sessions":2}'::jsonb,r);
 r:=pg_temp.as_user(two,'select public.eps_get_my_claude_connection()');
 perform pg_temp.ok('rls_other_user_isolated',r='{"connected":false,"sessions":0}'::jsonb,r);
 alter table auth.sessions disable row level security;

 e:=pg_temp.err(null,'select public.eps_get_my_claude_connection()','anon');
 perform pg_temp.ok('anon_cannot_execute',e like 'permission denied%',to_jsonb(e));
 e:=pg_temp.err(null,'select public.eps_get_my_claude_connection()');
 perform pg_temp.ok('no_principal_refused',e='ACCESS_DENIED',to_jsonb(e));
 perform pg_temp.ok('closed_to_public_and_service',not has_function_privilege('anon','public.eps_get_my_claude_connection()','EXECUTE')
  and not has_function_privilege('service_role','public.eps_get_my_claude_connection()','EXECUTE')
  and has_function_privilege('authenticated','public.eps_get_my_claude_connection()','EXECUTE'));
 perform pg_temp.ok('worker_cannot_execute',not exists(select 1 from pg_roles where rolname='eps_specs_runtime')
  or not has_function_privilege('eps_specs_runtime','public.eps_get_my_claude_connection()','EXECUTE'));
 perform pg_temp.ok('owner_is_narrow',(select not rolbypassrls and not rolsuper and not rolcanlogin from pg_roles where rolname='eps_claude_link_owner')
  and (select o.rolname from pg_proc p join pg_roles o on o.oid=p.proowner where p.oid='public.eps_get_my_claude_connection()'::regprocedure)='eps_claude_link_owner');
 perform pg_temp.ok('owner_reads_two_columns_sets',not has_column_privilege('eps_claude_link_owner','auth.sessions','scopes','SELECT')
  and not has_table_privilege('eps_claude_link_owner','auth.sessions','INSERT,UPDATE,DELETE'));
end$t$;

select jsonb_build_object('m81',jsonb_object_agg(key,value order by key),'checks',count(*)) from m81_result;
rollback;

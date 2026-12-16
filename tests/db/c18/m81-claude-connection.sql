-- m81 Claude connection (owner decision 2026-12-16: record Claude's use). Only a real Claude connector token (signed
-- delegation, enabled client, live session with openid) leaves a note; a browser token or a forged session does not.
-- The reader sees only the caller's own notes from enabled clients, seen in the last 60 days and not expired, capped at
-- 99. Notes are throttled to one write per 5 minutes per session. The table is closed to every client role; the
-- functions are closed to anon, service_role and the worker. Synthetic users, sessions and clients only.
-- Runs as supabase_admin on a disposable replica, with the replica's own grants (no extra auth grant is given: the
-- live project refuses those), applies m81 as postgres inside one transaction, rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
create temp table m81_result(key text primary key,value jsonb not null);
grant all on m81_result to public;
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M81_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m81_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
-- Claims as PostgREST would set them. A connector token carries session_id, client_id, aud=resource and eps_delegation.
create function pg_temp.claims(p_user uuid,p_session uuid default null,p_client uuid default null,p_resource text default null) returns jsonb language sql as $$
 select jsonb_strip_nulls(jsonb_build_object('sub',p_user,'role','authenticated','is_anonymous',false,
  'exp',extract(epoch from clock_timestamp())::bigint+3600,'iat',extract(epoch from clock_timestamp())::bigint-10,
  'scope','openid','session_id',p_session,'client_id',p_client,'aud',coalesce(p_resource,'authenticated'),
  'eps_delegation',case when p_client is null then null else jsonb_build_object('v',1,'resource',p_resource,'client_id',p_client,'capabilities',jsonb_build_array('projects.read'))end))
$$;
create function pg_temp.call(p_claims jsonb,p_sql text,p_role text default 'authenticated') returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',coalesce(p_claims::text,''),true);
 perform set_config('request.jwt.claim.sub',coalesce(p_claims->>'sub',''),true);
 execute format('set local role %I',p_role);execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.err(p_claims jsonb,p_sql text,p_role text default 'authenticated') returns text language plpgsql as $$begin perform pg_temp.call(p_claims,p_sql,p_role);return 'none';
 exception when others then execute 'reset role';return sqlerrm;end$$;

-- Mirror the live project (read-only check 2026-12-16): m07's eps_mcp_session_owner reads these auth.sessions columns
-- under RLS through its own-token-session policy. This replica's m07 could not grant them, so give them here as live has.
grant select(id,user_id,oauth_client_id,not_after,scopes) on auth.sessions to eps_mcp_session_owner;
alter table auth.sessions enable row level security;
-- The live policy, as pg_policies shows it on the live project (this replica never got it).
do $live$begin if not exists(select 1 from pg_policies where schemaname='auth' and tablename='sessions' and policyname='eps_mcp_own_session')then
 create policy eps_mcp_own_session on auth.sessions for select to eps_mcp_session_owner
  using(user_id=(select auth.uid())and id=(select eps.mcp_claim_uuid('session_id'))and oauth_client_id=(select eps.mcp_claim_uuid('client_id')));
end if;end$live$;

set local role postgres;
\ir ../../../supabase/migrations/20261216100000_m81_my_claude_connection.sql
reset role;
set local search_path='';

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email,raw_user_meta_data,raw_app_meta_data) values
 ('c81a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m81-one@example.invalid','{}','{"provider":"google"}'),
 ('c81a0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m81-two@example.invalid','{}','{"provider":"google"}');
insert into eps.mcp_oauth_resources(resource,client_id,enabled) values
 ('https://m81-prod.example.invalid/mcp','c81c0000-0000-4000-8000-0000000000c1',true),
 ('https://m81-staging.example.invalid/mcp','c81c0000-0000-4000-8000-0000000000c2',true),
 ('https://m81-old.example.invalid/mcp','c81c0000-0000-4000-8000-0000000000c3',false);
insert into auth.sessions(id,user_id,oauth_client_id,not_after,scopes) values
 ('c81e0000-0000-4000-8000-0000000000e1','c81a0000-0000-4000-8000-0000000000a1','c81c0000-0000-4000-8000-0000000000c1',clock_timestamp()+interval '30 days','openid email'),
 ('c81e0000-0000-4000-8000-0000000000e2','c81a0000-0000-4000-8000-0000000000a1','c81c0000-0000-4000-8000-0000000000c2',null,'openid'),
 ('c81e0000-0000-4000-8000-0000000000e3','c81a0000-0000-4000-8000-0000000000a1','c81c0000-0000-4000-8000-0000000000c3',null,'openid'),
 ('c81e0000-0000-4000-8000-0000000000eb','c81a0000-0000-4000-8000-0000000000a1',null,null,null),
 ('c81e0000-0000-4000-8000-0000000000f1','c81a0000-0000-4000-8000-0000000000a2','c81c0000-0000-4000-8000-0000000000c1',null,'openid');
set local session_replication_role=origin;

do $t$declare one uuid:='c81a0000-0000-4000-8000-0000000000a1';two uuid:='c81a0000-0000-4000-8000-0000000000a2';
 prod text:='https://m81-prod.example.invalid/mcp';staging text:='https://m81-staging.example.invalid/mcp';old text:='https://m81-old.example.invalid/mcp';
 c1 uuid:='c81c0000-0000-4000-8000-0000000000c1';c2 uuid:='c81c0000-0000-4000-8000-0000000000c2';c3 uuid:='c81c0000-0000-4000-8000-0000000000c3';
 e1 uuid:='c81e0000-0000-4000-8000-0000000000e1';e2 uuid:='c81e0000-0000-4000-8000-0000000000e2';e3 uuid:='c81e0000-0000-4000-8000-0000000000e3';f1 uuid:='c81e0000-0000-4000-8000-0000000000f1';
 note text:='select public.eps_note_claude_use(%L)';get text:='select public.eps_get_my_claude_connection()';
 r jsonb;e text;seen timestamptz;
begin
 r:=pg_temp.call(pg_temp.claims(one),get);
 perform pg_temp.ok('starts_not_connected',r='{"connected":false,"sessions":0}'::jsonb,r);
 -- A browser token (no delegation, no connector session) cannot mark anyone connected.
 r:=pg_temp.call(pg_temp.claims(one,'c81e0000-0000-4000-8000-0000000000eb'),format(note,prod));
 perform pg_temp.ok('browser_token_not_noted',r='{"noted":false}'::jsonb,r);
 -- A real connector token is noted, and the reader turns connected.
 r:=pg_temp.call(pg_temp.claims(one,e1,c1,prod),format(note,prod));
 perform pg_temp.ok('connector_token_noted',r='{"noted":true}'::jsonb,r);
 r:=pg_temp.call(pg_temp.claims(one),get);
 perform pg_temp.ok('connected_after_use',r='{"connected":true,"sessions":1}'::jsonb,r);
 perform pg_temp.ok('not_after_copied',(select not_after is not null from eps.claude_links where session_id=e1));
 -- Throttle: a second call within 5 minutes does not write again.
 select last_seen_at into seen from eps.claude_links where session_id=e1;
 perform pg_sleep(0.01);
 r:=pg_temp.call(pg_temp.claims(one,e1,c1,prod),format(note,prod));
 perform pg_temp.ok('throttled_within_5_minutes',(select last_seen_at=seen from eps.claude_links where session_id=e1));
 update eps.claude_links set last_seen_at=clock_timestamp()-interval '6 minutes' where session_id=e1;
 r:=pg_temp.call(pg_temp.claims(one,e1,c1,prod),format(note,prod));
 perform pg_temp.ok('renewed_after_5_minutes',(select last_seen_at>clock_timestamp()-interval '1 minute' from eps.claude_links where session_id=e1));
 -- The staging client counts too.
 r:=pg_temp.call(pg_temp.claims(one,e2,c2,staging),format(note,staging));
 r:=pg_temp.call(pg_temp.claims(one),get);
 perform pg_temp.ok('second_client_counted',r='{"connected":true,"sessions":2}'::jsonb,r);
 -- A disabled client is never noted.
 r:=pg_temp.call(pg_temp.claims(one,e3,c3,old),format(note,old));
 perform pg_temp.ok('disabled_client_not_noted',r='{"noted":false}'::jsonb,r);
 -- Forged: one's token naming two's session, or a mismatched resource, is not noted.
 r:=pg_temp.call(pg_temp.claims(one,f1,c1,prod),format(note,prod));
 perform pg_temp.ok('foreign_session_not_noted',r='{"noted":false}'::jsonb,r);
 r:=pg_temp.call(pg_temp.claims(one,e1,c1,prod),format(note,staging));
 perform pg_temp.ok('resource_mismatch_not_noted',r='{"noted":false}'::jsonb,r);
 -- Two sees nothing of one's notes.
 r:=pg_temp.call(pg_temp.claims(two),get);
 perform pg_temp.ok('other_user_isolated',r='{"connected":false,"sessions":0}'::jsonb,r);
 -- Disabling a client later stops counting its notes; expired and stale notes do not count.
 update eps.mcp_oauth_resources set enabled=false where client_id=c2;
 r:=pg_temp.call(pg_temp.claims(one),get);
 perform pg_temp.ok('disabled_later_not_counted',r='{"connected":true,"sessions":1}'::jsonb,r);
 update eps.mcp_oauth_resources set enabled=true where client_id=c2;
 update eps.claude_links set not_after=clock_timestamp()-interval '1 minute' where session_id=e1;
 update eps.claude_links set last_seen_at=clock_timestamp()-interval '61 days' where session_id=e2;
 r:=pg_temp.call(pg_temp.claims(one),get);
 perform pg_temp.ok('expired_and_stale_not_counted',r='{"connected":false,"sessions":0}'::jsonb,r);
 -- The next real use clears one's stale notes.
 update eps.claude_links set not_after=clock_timestamp()+interval '1 day',last_seen_at=clock_timestamp()-interval '6 minutes' where session_id=e1;
 r:=pg_temp.call(pg_temp.claims(one,e1,c1,prod),format(note,prod));
 perform pg_temp.ok('stale_notes_pruned',not exists(select 1 from eps.claude_links where session_id=e2));
 -- Cap.
 set local session_replication_role=replica;
 insert into eps.claude_links(user_id,session_id,client_id) select two,gen_random_uuid(),c1 from generate_series(1,120);
 set local session_replication_role=origin;
 r:=pg_temp.call(pg_temp.claims(two),get);
 perform pg_temp.ok('capped_at_99',r='{"connected":true,"sessions":99}'::jsonb,r);

 -- Closed doors.
 e:=pg_temp.err(pg_temp.claims(one),'select to_jsonb(count(*)) from eps.claude_links');
 perform pg_temp.ok('table_closed_to_authenticated',e like 'permission denied%',to_jsonb(e));
 e:=pg_temp.err(pg_temp.claims(one),format('insert into eps.claude_links(user_id,session_id,client_id) values(%L,gen_random_uuid(),%L) returning to_jsonb(true)',one,c1));
 perform pg_temp.ok('no_direct_insert',e like 'permission denied%',to_jsonb(e));
 e:=pg_temp.err(null,get,'anon');
 perform pg_temp.ok('anon_cannot_read',e like 'permission denied%',to_jsonb(e));
 e:=pg_temp.err(null,format(note,prod),'anon');
 perform pg_temp.ok('anon_cannot_note',e like 'permission denied%',to_jsonb(e));
 perform pg_temp.ok('closed_to_service_role',not has_function_privilege('service_role','public.eps_get_my_claude_connection()','EXECUTE')
  and not has_function_privilege('service_role','public.eps_note_claude_use(text)','EXECUTE'));
 perform pg_temp.ok('worker_cannot_execute',not exists(select 1 from pg_roles where rolname='eps_specs_runtime')
  or not has_function_privilege('eps_specs_runtime','public.eps_note_claude_use(text)','EXECUTE'));
 perform pg_temp.ok('owner_is_session_owner',(select bool_and(pg_get_userbyid(proowner)='eps_mcp_session_owner') from pg_proc
  where oid in('public.eps_get_my_claude_connection()'::regprocedure,'public.eps_note_claude_use(text)'::regprocedure)));
 perform pg_temp.ok('auth_untouched',not exists(select 1 from pg_policies where schemaname='auth' and policyname like 'claude%'));
end$t$;

select jsonb_build_object('m81',jsonb_object_agg(key,value order by key),'checks',count(*)) from m81_result;
rollback;

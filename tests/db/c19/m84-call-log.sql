-- m84 MCP call log. The write function's grants and validation (only readable ids are kept), the report's permission
-- check, percentiles, failures by code, session-linked calls, other workspaces left out, the 30-day delete rule, and
-- created_at on list_roles / list_slots / list_assignments for the new contract only. Synthetic users only.
-- Runs as postgres on the disposable replica after m84; one transaction, rolled back; last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
create temp table m84_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M84_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m84_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_role(p_role text,p_user uuid,p_sql text,p_contract text default null) returns jsonb language plpgsql as $$declare r jsonb;begin
 if p_user is not null then
  perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role',p_role,'is_anonymous',false)::text,true);
  perform set_config('request.jwt.claim.sub',p_user::text,true);
 else perform set_config('request.jwt.claims','{}',true);perform set_config('request.jwt.claim.sub','',true);
 end if;
 perform set_config('request.headers',case when p_contract is null then '{}' else json_build_object('x-eps-contract',p_contract)::text end,true);
 execute format('set local role %I',p_role);execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);perform set_config('request.headers','',true);
 return r;
end$$;
create function pg_temp.err(p_role text,p_user uuid,p_sql text) returns text language plpgsql as $$begin perform pg_temp.as_role(p_role,p_user,p_sql);return 'none';
 exception when others then execute 'reset role';perform set_config('request.jwt.claims','',true);return sqlerrm;end$$;
create function pg_temp.log_sql(p_entry jsonb) returns text language sql as $$
 select format('select jsonb_build_object(''ok'',true) from (select public.eps_log_mcp_call(%L::jsonb)) s',p_entry::text)$$;

-- prod: producer with read+write on project 1; reader: read only on project 1; outsider: member of project 2 only;
-- nocap: member of project 1 without workspaces.read.
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) values
 ('c1980000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m84-producer@example.invalid'),
 ('c1980000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m84-reader@example.invalid'),
 ('c1980000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m84-outsider@example.invalid'),
 ('c1980000-0000-4000-8000-0000000000a4','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m84-nocap@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c1980000-0000-4000-8000-0000000000a1',c from unnest(array['projects.read','projects.write','workspaces.read','workspaces.write','cast.read','cast.write'])c;
insert into public.app_capability_grants(principal_id,capability) select u,c from unnest(array['c1980000-0000-4000-8000-0000000000a2','c1980000-0000-4000-8000-0000000000a3']::uuid[])u,unnest(array['projects.read','workspaces.read','cast.read'])c;
insert into public.app_capability_grants(principal_id,capability) values('c1980000-0000-4000-8000-0000000000a4','projects.read');
insert into public.projects(id,name) values('c1980000-0000-4000-8000-00000000c001','M84 project'),('c1980000-0000-4000-8000-00000000c002','M84 other');
insert into public.project_memberships(project_id,principal_id,can_write) values
 ('c1980000-0000-4000-8000-00000000c001','c1980000-0000-4000-8000-0000000000a1',true),('c1980000-0000-4000-8000-00000000c001','c1980000-0000-4000-8000-0000000000a2',false),
 ('c1980000-0000-4000-8000-00000000c002','c1980000-0000-4000-8000-0000000000a3',false),('c1980000-0000-4000-8000-00000000c001','c1980000-0000-4000-8000-0000000000a4',false);
insert into eps.workspaces(id,project_id,draft_revision) values('c1980000-0000-4000-8000-00000000d001','c1980000-0000-4000-8000-00000000c001',1),
 ('c1980000-0000-4000-8000-00000000d002','c1980000-0000-4000-8000-00000000c002',1);
insert into eps.roles(id,workspace_id,name,requirements,sort_order,created_at) values('c1980000-0000-4000-8000-0000000e0101','c1980000-0000-4000-8000-00000000d001','Mother','{}',0,'2026-12-16 08:00:00+00');
insert into eps.slots(id,workspace_id,role_id,ordinal,label,sort_order,created_at) values
 ('c1980000-0000-4000-8000-0000000e0201','c1980000-0000-4000-8000-00000000d001','c1980000-0000-4000-8000-0000000e0101',1,'Slot 1',0,'2026-12-16 08:00:01+00');
insert into eps.candidates(id,facts,casting_id,source_kind,created_by) values('c1980000-0000-4000-8000-0000000000c1',
 jsonb_build_object('name','M84 Person','casting_id','M84-1','age_or_range',null,'stated_gender',null,'height_measurements',null,'languages','[]'::jsonb,'accents','[]'::jsonb,'skills_experience',null,'city',null,'previous_projects_roles',null,'classification',null),
 'M84-1','manual','c1980000-0000-4000-8000-0000000000a1');
insert into eps.workspace_candidates(id,workspace_id,candidate_id) values('c1980000-0000-4000-8000-0000000000f1','c1980000-0000-4000-8000-00000000d001','c1980000-0000-4000-8000-0000000000c1');
insert into eps.assignments(id,workspace_id,slot_id,workspace_candidate_id,position,shortlist_included,sort_order,created_at) values
 ('c1980000-0000-4000-8000-000000040001','c1980000-0000-4000-8000-00000000d001','c1980000-0000-4000-8000-0000000e0201','c1980000-0000-4000-8000-0000000000f1','option',true,0,'2026-12-16 08:00:02.5+00');
set local session_replication_role=origin;

do $t$declare prod uuid:='c1980000-0000-4000-8000-0000000000a1';reader uuid:='c1980000-0000-4000-8000-0000000000a2';outsider uuid:='c1980000-0000-4000-8000-0000000000a3';
 nocap uuid:='c1980000-0000-4000-8000-0000000000a4';ws uuid:='c1980000-0000-4000-8000-00000000d001';ws2 uuid:='c1980000-0000-4000-8000-00000000d002';
 p1 uuid:='c1980000-0000-4000-8000-00000000c001';p2 uuid:='c1980000-0000-4000-8000-00000000c002';
 sess text:=repeat('a',32);other_sess text:=repeat('b',32);entry jsonb;r jsonb;e text;n bigint;row eps.mcp_call_log;
 report text;from_ts timestamptz:=now()-interval'2 hours';to_ts timestamptz:=now()+interval'1 minute';begin
 entry:=jsonb_build_object('tool','run_operation','operation','list_roles','started_at',now(),'duration_ms',42,'result_code','ok',
  'session_hash',sess,'client_hash',repeat('c',16),'agent','matcher','workspace_id',ws,'project_id',p1);

 -- Grants: only authenticated may execute either function; nobody but the owner touches the table.
 perform pg_temp.ok('grant_anon_log',not has_function_privilege('anon','public.eps_log_mcp_call(jsonb)','execute'));
 perform pg_temp.ok('grant_anon_report',not has_function_privilege('anon','public.eps_mcp_call_report(uuid,timestamptz,timestamptz)','execute'));
 perform pg_temp.ok('grant_public_log',not exists(select 1 from pg_proc p,aclexplode(p.proacl)a where p.oid='public.eps_log_mcp_call(jsonb)'::regprocedure and a.grantee=0));
 perform pg_temp.ok('grant_service_role_log',not has_function_privilege('service_role','public.eps_log_mcp_call(jsonb)','execute'));
 perform pg_temp.ok('grant_authenticated_log',has_function_privilege('authenticated','public.eps_log_mcp_call(jsonb)','execute'));
 perform pg_temp.ok('grant_table_closed',not has_table_privilege('authenticated','eps.mcp_call_log','select') and not has_table_privilege('authenticated','eps.mcp_call_log','insert')
  and not has_table_privilege('anon','eps.mcp_call_log','select') and not has_table_privilege('service_role','eps.mcp_call_log','select'));
 perform pg_temp.ok('owner_security_definer',(select prosecdef and pg_get_userbyid(proowner)='eps_review_owner' from pg_proc where oid='public.eps_log_mcp_call(jsonb)'::regprocedure));
 e:=pg_temp.err('authenticated',reader,'select count(*)::text::jsonb from eps.mcp_call_log');
 perform pg_temp.ok('direct_read_refused',e like '%permission denied%',to_jsonb(e));
 e:=pg_temp.err('anon',null,pg_temp.log_sql(entry));
 perform pg_temp.ok('anon_log_refused',e like '%permission denied%',to_jsonb(e));
 e:=pg_temp.err('authenticated',null,pg_temp.log_sql(entry));
 perform pg_temp.ok('no_user_refused',e='AUTH_REQUIRED',to_jsonb(e));

 -- Writes: the caller's ids are kept only when the caller can read them.
 perform pg_temp.as_role('authenticated',reader,pg_temp.log_sql(entry));
 select * into row from eps.mcp_call_log order by id desc limit 1;
 perform pg_temp.ok('log_kept_ids',row.workspace_id=ws and row.project_id=p1 and row.agent='matcher' and row.operation='list_roles' and row.duration_ms=42);
 perform pg_temp.as_role('authenticated',outsider,pg_temp.log_sql(entry||jsonb_build_object('session_hash',other_sess)));
 select * into row from eps.mcp_call_log order by id desc limit 1;
 perform pg_temp.ok('log_unreadable_ids_dropped',row.workspace_id is null and row.project_id is null and row.session_hash=other_sess);
 foreach e in array array['{"tool":"Bad Tool"}','{"agent":"Matcher One"}','{"agent":"eyJhbGciOiJIUzI1NiJ9.payload.signature-that-is-long"}',
  '{"result_code":"not ok"}','{"duration_ms":-1}','{"duration_ms":3600001}','{"session_hash":"short"}','{"workspace_id":"not-a-uuid"}']loop
  perform pg_temp.ok('validation '||e,pg_temp.err('authenticated',reader,pg_temp.log_sql(entry||e::jsonb))='VALIDATION_FAILED');
 end loop;
 perform pg_temp.ok('validation unknown field',pg_temp.err('authenticated',reader,pg_temp.log_sql(entry||'{"arguments":{"name":"x"}}'))='VALIDATION_FAILED');
 perform pg_temp.ok('validation old start',pg_temp.err('authenticated',reader,pg_temp.log_sql(entry||jsonb_build_object('started_at',now()-interval'2 hours')))='VALIDATION_FAILED');
 perform pg_temp.ok('nulls_accepted',pg_temp.err('authenticated',reader,pg_temp.log_sql(jsonb_build_object('tool','find_project','started_at',now(),'duration_ms',0,
  'result_code','RESOURCE_NOT_FOUND','session_hash',null,'client_hash',null,'agent',null,'workspace_id',null,'project_id',null,'operation',null)))='none');

 -- Report fixture (as postgres): 100 find_people calls by the matcher on ws (1..100 ms; 5 DATABASE_BUSY, 2 RATE_LIMITED),
 -- 3 builder calls through run_operation, 2 calls of the matcher's session without ids (linked), 1 unlinked call without ids,
 -- 4 calls on another workspace, 1 call before the window.
 delete from eps.mcp_call_log;
 insert into eps.mcp_call_log(started_at,duration_ms,tool,operation,result_code,session_hash,client_hash,agent,workspace_id,project_id)
 select now()-interval'1 hour'+make_interval(secs=>g),g,'find_people',null,case when g<=5 then 'DATABASE_BUSY' when g<=7 then 'RATE_LIMITED' else 'ok' end,sess,repeat('c',16),'matcher',ws,null
 from generate_series(1,100)g;
 insert into eps.mcp_call_log(started_at,duration_ms,tool,operation,result_code,session_hash,client_hash,agent,workspace_id,project_id) values
  (now()-interval'50 minutes',300,'run_operation','cast_slots_bulk','ok',other_sess,repeat('c',16),'builder',ws,p1),
  (now()-interval'49 minutes',500,'run_operation','cast_slots_bulk','ok',other_sess,repeat('c',16),'builder',ws,p1),
  (now()-interval'48 minutes',700,'run_operation','cast_slots_bulk','STALE_RESOURCE_VERSION',other_sess,repeat('c',16),'builder',null,p1),
  (now()-interval'47 minutes',10,'find_project',null,'ok',sess,repeat('c',16),'matcher',null,null),
  (now()-interval'46 minutes',20,'find_project',null,'ok',sess,repeat('c',16),'matcher',null,null),
  (now()-interval'45 minutes',99999,'find_project',null,'ok',repeat('d',32),repeat('c',16),'stranger',null,null),
  (now()-interval'44 minutes',5,'project_status',null,'ok',repeat('d',32),repeat('c',16),'stranger',ws2,p2),
  (now()-interval'44 minutes',5,'project_status',null,'ok',repeat('d',32),repeat('c',16),'stranger',ws2,p2),
  (now()-interval'44 minutes',5,'project_status',null,'ok',sess,repeat('c',16),'matcher',ws2,p2),
  (now()-interval'44 minutes',5,'project_status',null,'ok',sess,repeat('c',16),'matcher',ws2,null),
  (now()-interval'3 hours',1,'find_people',null,'ok',sess,repeat('c',16),'matcher',ws,null);
 report:=format('select public.eps_mcp_call_report(%L::uuid,%L::timestamptz,%L::timestamptz)',ws,from_ts,to_ts);

 -- Permission: a reader of the workspace may; another project's member and a user without workspaces.read may not.
 r:=pg_temp.as_role('authenticated',reader,report);
 perform pg_temp.ok('report_reader_allowed',r->>'workspace_id'=ws::text,r->'totals');
 perform pg_temp.ok('report_outsider_404',pg_temp.err('authenticated',outsider,report)='RESOURCE_NOT_FOUND');
 perform pg_temp.ok('report_nocap_403',pg_temp.err('authenticated',nocap,report)='CAPABILITY_REQUIRED');
 perform pg_temp.ok('report_anon_refused',pg_temp.err('anon',null,report) like '%permission denied%');
 perform pg_temp.ok('report_window_checked',pg_temp.err('authenticated',reader,format('select public.eps_mcp_call_report(%L::uuid,%L::timestamptz,%L::timestamptz)',ws,to_ts,from_ts))='VALIDATION_FAILED'
  and pg_temp.err('authenticated',reader,format('select public.eps_mcp_call_report(%L::uuid,%L::timestamptz,%L::timestamptz)',ws,now()-interval'40 days',now()))='VALIDATION_FAILED');

 -- Totals: 100 + 3 + 2 linked = 105 (other workspace, stranger and before-window rows left out).
 perform pg_temp.ok('totals_calls',(r#>>'{totals,calls}')::int=105 and (r#>>'{totals,failures}')::int=8,r->'totals');
 perform pg_temp.ok('totals_codes',r#>'{totals,failures_by_code}'='{"DATABASE_BUSY":5,"RATE_LIMITED":2,"STALE_RESOURCE_VERSION":1}'::jsonb,r#>'{totals,failures_by_code}');
 -- Percentiles of 1..100 ms: p50 = 50.5 -> 51, p95 = 95.05 -> 95 (continuous, rounded half away from zero).
 select x into r from jsonb_array_elements(pg_temp.as_role('authenticated',reader,report)->'by_tool')x where x->>'tool'='find_people';
 perform pg_temp.ok('find_people_stats',(r->>'calls')::int=100 and (r->>'failures')::int=7 and (r->>'p50_ms')::int=51 and (r->>'p95_ms')::int=95
  and (r->>'total_ms')::int=5050 and r->'failures_by_code'='{"DATABASE_BUSY":5,"RATE_LIMITED":2}'::jsonb
  and r->>'first_call_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$' and r->>'first_call_at'<r->>'last_call_at',r);
 -- run_operation is reported under the operation it ran; the project-only row is included.
 select x into r from jsonb_array_elements(pg_temp.as_role('authenticated',reader,report)->'by_tool')x where x->>'tool'='cast_slots_bulk';
 perform pg_temp.ok('operation_named',(r->>'calls')::int=3 and (r->>'p50_ms')::int=500 and (r->>'p95_ms')::int=680 and r->'failures_by_code'='{"STALE_RESOURCE_VERSION":1}'::jsonb,r);
 perform pg_temp.ok('no_run_operation_row',not exists(select 1 from jsonb_array_elements(pg_temp.as_role('authenticated',reader,report)->'by_tool')x where x->>'tool'='run_operation'));
 -- Linked: the matcher's find_project calls count; the stranger's does not.
 select x into r from jsonb_array_elements(pg_temp.as_role('authenticated',reader,report)->'by_tool')x where x->>'tool'='find_project';
 perform pg_temp.ok('linked_session_calls',(r->>'calls')::int=2 and (r->>'p95_ms')::int<=20,r);
 r:=pg_temp.as_role('authenticated',reader,report);
 perform pg_temp.ok('by_agent',(select jsonb_object_agg(x->>'agent',(x->>'calls')::int) from jsonb_array_elements(r->'by_agent')x)='{"matcher":102,"builder":3}'::jsonb,r->'by_agent');
 perform pg_temp.ok('by_agent_tool',jsonb_array_length(r->'by_agent_tool')=3 and r#>>'{by_agent_tool,0,agent}'='matcher' and r#>>'{by_agent_tool,0,tool}'='find_people',r->'by_agent_tool');
 perform pg_temp.ok('no_other_workspace',not (r::text like '%project_status%') and not (r::text like '%stranger%'));
 perform pg_temp.ok('no_ids_or_hashes',not (r::text like '%'||sess||'%') and not (r::text like '%'||p1::text||'%'));
 -- An unlabelled session shows as session-<8 hex>.
 update eps.mcp_call_log set agent=null where operation='cast_slots_bulk';
 r:=pg_temp.as_role('authenticated',reader,report);
 perform pg_temp.ok('session_label',exists(select 1 from jsonb_array_elements(r->'by_agent')x where x->>'agent'='session-bbbbbbbb' and (x->>'calls')::int=3),r->'by_agent');
 -- Empty window.
 r:=pg_temp.as_role('authenticated',reader,format('select public.eps_mcp_call_report(%L::uuid,%L::timestamptz,%L::timestamptz)',ws,now()-interval'10 days',now()-interval'9 days'));
 perform pg_temp.ok('empty_window',(r#>>'{totals,calls}')::int=0 and r#>'{totals,p50_ms}'='null'::jsonb and r->'by_tool'='[]'::jsonb,r);

 -- Retention: the owner can delete only rows older than 30 days.
 insert into eps.mcp_call_log(started_at,duration_ms,tool,result_code) values(now()-interval'31 days',1,'find_project','ok'),(now()-interval'40 days',1,'find_project','ok');
 select count(*) into n from eps.mcp_call_log;
 set local role eps_review_owner;delete from eps.mcp_call_log;reset role;
 perform pg_temp.ok('retention_delete',(select count(*) from eps.mcp_call_log)=n-2 and not exists(select 1 from eps.mcp_call_log where started_at<now()-interval'30 days'));
 perform pg_temp.ok('cleanup_in_write_path',(select prosrc from pg_proc where oid='public.eps_log_mcp_call(jsonb)'::regprocedure) like '%interval''30 days''%');

 -- created_at on the list reads, for the new contract only.
 r:=pg_temp.as_role('authenticated',reader,format('select public.eps_list_roles(%L::uuid)',ws),'2026-12-cycle19-s8');
 perform pg_temp.ok('roles_created_at',r#>>'{data,0,created_at}'='2026-12-16T08:00:00.000000Z',r);
 r:=pg_temp.as_role('authenticated',reader,format('select public.eps_list_roles(%L::uuid)',ws),'2026-12-cycle14-j');
 perform pg_temp.ok('roles_old_contract',not (r#>'{data,0}' ? 'created_at'),r);
 r:=pg_temp.as_role('authenticated',reader,format('select public.eps_list_slots(%L::uuid)','c1980000-0000-4000-8000-0000000e0101'),'2026-12-cycle19-s8');
 perform pg_temp.ok('slots_created_at',r#>>'{data,0,created_at}'='2026-12-16T08:00:01.000000Z',r);
 r:=pg_temp.as_role('authenticated',reader,format('select public.eps_list_slots(%L::uuid)','c1980000-0000-4000-8000-0000000e0101'));
 perform pg_temp.ok('slots_no_contract',not (r#>'{data,0}' ? 'created_at'),r);
 r:=pg_temp.as_role('authenticated',reader,format('select public.eps_list_assignments(%L::uuid)',ws),'2026-12-cycle19-s8');
 perform pg_temp.ok('assignments_created_at',r#>>'{data,0,created_at}'='2026-12-16T08:00:02.500000Z',r);
 r:=pg_temp.as_role('authenticated',reader,format('select public.eps_list_assignments(%L::uuid)',ws),'2026-12-cycle14-j');
 perform pg_temp.ok('assignments_old_contract',not (r#>'{data,0}' ? 'created_at') and jsonb_array_length(r->'data')=1,r);
end$t$;

select jsonb_build_object('suite','m84-call-log','checks',count(*),'keys',jsonb_agg(key order by key)) from m84_result;
rollback;

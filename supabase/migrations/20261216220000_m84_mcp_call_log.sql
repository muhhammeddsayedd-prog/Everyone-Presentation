-- m84 (c19 S8): timing per MCP call and per agent, plus created_at on the list reads. Additive, forward-only.
--
-- 1. eps.mcp_call_log: one row per MCP tool call. Tool (and, for read_operation/run_operation, the operation it ran),
--    start time, duration, result code ('ok' or the public error code), a hash of the MCP session and of the client,
--    an optional agent label ([a-z0-9_-]{1,32}, from the X-EPS-Agent header) and the workspace/project id when the
--    arguments named one the caller can read. Never arguments, names, tokens or other personal data.
-- 2. public.eps_log_mcp_call(entry): the only write path (authenticated, the caller's own calls). The web server calls it
--    after the tool answered, without waiting; a failure here never changes a tool result. Rows older than 30 days are
--    removed in small batches from this same path (no pg_cron in this project).
-- 3. public.eps_mcp_call_report(workspace, from, to): per tool, per agent and per agent+tool: calls, failures by code,
--    p50/p95 duration, total time, first and last call. workspaces.read on that workspace (else 404). Calls without any
--    workspace/project id (e.g. find_project) are counted when the same session also worked on this workspace in the window.
-- 4. created_at on list_roles, list_slots and list_assignments rows, for the contract '2026-12-cycle19-s8' or later only
--    (older web releases keep their exact response shapes during the rollout).
-- Owner of the new functions and the table's only grantee: eps_review_owner. Every new function: PUBLIC execute revoked
-- (m50 rule). The three list bodies are pinned by md5 (live = replica, read 2026-12-16) and edited at one anchor each.
-- A second run is refused (M84_ALREADY_APPLIED). Local/replica only until the owner approves the release.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m84_target$
begin
 if current_user<>'postgres'then raise exception'M84_TARGET_REQUIRED';end if;
 if to_regclass('eps.mcp_call_log')is not null or to_regprocedure('public.eps_log_mcp_call(jsonb)')is not null then raise exception'M84_ALREADY_APPLIED';end if;
 if not exists(select 1 from pg_roles where rolname='eps_review_owner')or to_regprocedure('eps.review_scope(uuid,boolean)')is null
 or to_regprocedure('eps.project_scope(uuid,boolean)')is null or to_regprocedure('eps.presentation_time(timestamptz)')is null
 then raise exception'M84_PREREQUISITES_MISSING';end if;
 if(select md5(prosrc)from pg_proc where oid='public.eps_list_roles(uuid,text,integer)'::regprocedure)<>'079bd9b389b8f7b8ea1fc674137ae998'
 or(select md5(prosrc)from pg_proc where oid='public.eps_list_slots(uuid,text,integer)'::regprocedure)<>'5f97de2c6460f33211b749cbeb8491f2'
 or(select md5(prosrc)from pg_proc where oid='public.eps_list_assignments(uuid,text,text,integer)'::regprocedure)<>'76a3b376731b2fa7dd7275c42079461e'
 then raise exception'M84_LIST_BODIES_CHANGED';end if;
end$m84_target$;

-- 1. Table ------------------------------------------------------------------------------------------------------------
create table eps.mcp_call_log(
 id bigint generated always as identity primary key,
 started_at timestamptz not null,
 duration_ms integer not null check(duration_ms between 0 and 3600000),
 tool text not null check(tool~'^[a-z][a-z0-9_]{0,63}$'),
 operation text check(operation~'^[a-z][a-z0-9_]{0,63}$'),
 result_code text not null check(result_code~'^(ok|[A-Z][A-Z0-9_]{0,63})$'),
 session_hash text check(session_hash~'^[0-9a-f]{32}$'),
 client_hash text check(client_hash~'^[0-9a-f]{16}$'),
 agent text check(agent~'^[a-z0-9_-]{1,32}$'),
 workspace_id uuid,
 project_id uuid,
 logged_at timestamptz not null default clock_timestamp()
);
create index mcp_call_log_workspace_idx on eps.mcp_call_log(workspace_id,started_at)where workspace_id is not null;
create index mcp_call_log_project_idx on eps.mcp_call_log(project_id,started_at)where project_id is not null;
create index mcp_call_log_session_idx on eps.mcp_call_log(session_hash,started_at)where session_hash is not null;
create index mcp_call_log_started_idx on eps.mcp_call_log(started_at);
comment on table eps.mcp_call_log is 'm84: one row per MCP tool call (tool, timing, result code, session/client hash, agent label, workspace/project id). No arguments or personal data. Kept 30 days.';
alter table eps.mcp_call_log enable row level security;alter table eps.mcp_call_log force row level security;
revoke all on eps.mcp_call_log from public,anon,authenticated,service_role;
grant select,insert,delete on eps.mcp_call_log to eps_review_owner;
-- Reachable only through the two functions below (no other role has any grant).
create policy m84_call_log_insert on eps.mcp_call_log for insert to eps_review_owner with check(true);
create policy m84_call_log_read on eps.mcp_call_log for select to eps_review_owner using(true);
create policy m84_call_log_expire on eps.mcp_call_log for delete to eps_review_owner using(started_at<now()-interval'30 days');

-- 2. Write path -------------------------------------------------------------------------------------------------------
create function public.eps_log_mcp_call(p_entry jsonb)returns void language plpgsql volatile security definer set search_path=''as $$
declare key text;started timestamptz;duration integer;ws uuid;pr uuid;uuid_re constant text:='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';begin
 if auth.uid()is null or coalesce(auth.jwt()->'is_anonymous','false'::jsonb)<>'false'::jsonb then perform eps.fail('AUTH_REQUIRED','Sign in to continue.',401);end if;
 if jsonb_typeof(p_entry)is distinct from'object'then perform eps.fail('VALIDATION_FAILED','Send a JSON object.',400);end if;
 for key in select jsonb_object_keys(p_entry)loop
  if key not in('tool','operation','started_at','duration_ms','result_code','session_hash','client_hash','agent','workspace_id','project_id')
  then perform eps.fail('VALIDATION_FAILED','Unknown field.',400);end if;
 end loop;
 if jsonb_typeof(p_entry->'tool')is distinct from'string'or p_entry->>'tool'!~'^[a-z][a-z0-9_]{0,63}$'
 or jsonb_typeof(p_entry->'result_code')is distinct from'string'or p_entry->>'result_code'!~'^(ok|[A-Z][A-Z0-9_]{0,63})$'
 or jsonb_typeof(p_entry->'duration_ms')is distinct from'number'or(p_entry->>'duration_ms')!~'^[0-9]{1,7}$'
 or jsonb_typeof(p_entry->'started_at')is distinct from'string'
 or coalesce(p_entry->'operation','null'::jsonb)<>'null'::jsonb and(jsonb_typeof(p_entry->'operation')<>'string'or p_entry->>'operation'!~'^[a-z][a-z0-9_]{0,63}$')
 or coalesce(p_entry->'session_hash','null'::jsonb)<>'null'::jsonb and(jsonb_typeof(p_entry->'session_hash')<>'string'or p_entry->>'session_hash'!~'^[0-9a-f]{32}$')
 or coalesce(p_entry->'client_hash','null'::jsonb)<>'null'::jsonb and(jsonb_typeof(p_entry->'client_hash')<>'string'or p_entry->>'client_hash'!~'^[0-9a-f]{16}$')
 or coalesce(p_entry->'agent','null'::jsonb)<>'null'::jsonb and(jsonb_typeof(p_entry->'agent')<>'string'or p_entry->>'agent'!~'^[a-z0-9_-]{1,32}$')
 or coalesce(p_entry->'workspace_id','null'::jsonb)<>'null'::jsonb and(jsonb_typeof(p_entry->'workspace_id')<>'string'or p_entry->>'workspace_id'!~uuid_re)
 or coalesce(p_entry->'project_id','null'::jsonb)<>'null'::jsonb and(jsonb_typeof(p_entry->'project_id')<>'string'or p_entry->>'project_id'!~uuid_re)
 then perform eps.fail('VALIDATION_FAILED','The call record does not match its contract.',400);end if;
 duration:=(p_entry->>'duration_ms')::integer;
 if duration>3600000 then perform eps.fail('VALIDATION_FAILED','The call record does not match its contract.',400);end if;
 begin started:=(p_entry->>'started_at')::timestamptz;exception when others then perform eps.fail('VALIDATION_FAILED','The call record does not match its contract.',400);end;
 if started<now()-interval'1 hour'or started>now()+interval'5 minutes'then perform eps.fail('VALIDATION_FAILED','The call record is outside the accepted time window.',400);end if;
 -- Only ids the caller can read are kept, so nobody adds rows to another project's report.
 ws:=(p_entry->>'workspace_id')::uuid;pr:=(p_entry->>'project_id')::uuid;
 if ws is not null and not eps.review_scope(ws)then ws:=null;end if;
 if pr is not null and not eps.project_scope(pr)then pr:=null;end if;
 insert into eps.mcp_call_log(started_at,duration_ms,tool,operation,result_code,session_hash,client_hash,agent,workspace_id,project_id)
 values(started,duration,p_entry->>'tool',p_entry->>'operation',p_entry->>'result_code',p_entry->>'session_hash',p_entry->>'client_hash',
  p_entry->>'agent',ws,pr);
 -- Retention: 30 days, removed in small batches by about one call in fifty.
 if random()<0.02 then
  delete from eps.mcp_call_log where id in(select l.id from eps.mcp_call_log l where l.started_at<now()-interval'30 days'order by l.started_at limit 2000);
 end if;
end$$;

-- 3. Report -----------------------------------------------------------------------------------------------------------
create function eps.m84_codes(p_codes text[])returns jsonb language sql immutable security invoker set search_path=''as $$
 select coalesce(jsonb_object_agg(code,n order by code),'{}'::jsonb)from(select code,count(*)n from unnest(p_codes)code where code is not null group by code)c
$$;

create function public.eps_mcp_call_report(p_workspace_id uuid,p_from timestamptz default null,p_to timestamptz default null)returns jsonb
language plpgsql stable security definer set search_path=''as $$
declare window_from timestamptz:=coalesce(p_from,coalesce(p_to,now())-interval'24 hours');window_to timestamptz:=coalesce(p_to,now());project uuid;result jsonb;begin
 perform eps.require_capability('workspaces.read');
 if p_workspace_id is null or not eps.review_scope(p_workspace_id)then perform eps.fail('RESOURCE_NOT_FOUND','Workspace not found.',404);end if;
 if window_to<=window_from or window_to-window_from>interval'31 days'then
  perform eps.fail('VALIDATION_FAILED','Choose a window where from is before to, at most 31 days long.',400);end if;
 select w.project_id into project from eps.workspaces w where w.id=p_workspace_id;
 with mine as(
  select l.* from eps.mcp_call_log l where l.started_at>=window_from and l.started_at<window_to
   and(l.workspace_id=p_workspace_id or l.workspace_id is null and l.project_id=project)
 ),linked as(
  select l.* from eps.mcp_call_log l where l.started_at>=window_from and l.started_at<window_to and l.workspace_id is null and l.project_id is null
   and l.session_hash in(select m.session_hash from mine m where m.session_hash is not null)
 ),base as(
  select coalesce(b.operation,b.tool)t,coalesce(b.agent,'session-'||left(b.session_hash,8),'unlabelled')a,b.duration_ms d,b.result_code c,b.started_at s
  from(select * from mine union all select * from linked)b
 ),stats as(
  select grouping(a,t)g,a,t,count(*)calls,count(*)filter(where c<>'ok')failures,array_agg(c)filter(where c<>'ok')codes,
   round(percentile_cont(0.5)within group(order by d)::numeric)::bigint p50,round(percentile_cont(0.95)within group(order by d)::numeric)::bigint p95,
   coalesce(sum(d),0)total,min(s)first_at,max(s)last_at
  from base group by grouping sets((t),(a),(a,t),())
 ),shaped as(
  select g,a,t,calls,jsonb_build_object('calls',calls,'failures',failures,'failures_by_code',eps.m84_codes(codes),'p50_ms',p50,'p95_ms',p95,
   'total_ms',total,'first_call_at',eps.presentation_time(first_at),'last_call_at',eps.presentation_time(last_at))body from stats
 )
 select jsonb_build_object('workspace_id',p_workspace_id,'from',eps.presentation_time(window_from),'to',eps.presentation_time(window_to),'retention_days',30,
  'totals',coalesce((select body from shaped where g=3),jsonb_build_object('calls',0,'failures',0,'failures_by_code','{}'::jsonb,'p50_ms',null,'p95_ms',null,
   'total_ms',0,'first_call_at',null,'last_call_at',null)),
  'by_tool',coalesce((select jsonb_agg(jsonb_build_object('tool',t)||body order by calls desc,t)from shaped where g=2),'[]'::jsonb),
  'by_agent',coalesce((select jsonb_agg(jsonb_build_object('agent',a)||body order by calls desc,a)from shaped where g=1),'[]'::jsonb),
  'by_agent_tool',coalesce((select jsonb_agg(row_body order by calls desc,a,t)from(select jsonb_build_object('agent',a,'tool',t)||body row_body,calls,a,t
   from shaped where g=0 order by calls desc,a,t limit 500)x),'[]'::jsonb))
 into result;
 return result;
end$$;

-- 4. created_at on the list reads (contract '2026-12-cycle19-s8' or later) -----------------------------------------
create function eps.call_log_client()returns boolean language sql stable parallel safe set search_path=''as $$
 select coalesce((nullif(current_setting('request.headers',true),'')::jsonb)->>'x-eps-contract','')>='2026-12-cycle19-s8'$$;
create function eps.m84_created_at(p_value timestamptz)returns jsonb language sql stable parallel safe set search_path=''as $$
 select case when p_value is not null and eps.call_log_client()
  then jsonb_build_object('created_at',to_char(p_value at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))else'{}'::jsonb end$$;

do $m84_lists$
declare item record;definition text;begin
 for item in select * from(values
  ('public.eps_list_roles(uuid,text,integer)','eps.specs_role_dto(id) dto','eps.specs_role_dto(id)||eps.m84_created_at(created_at) dto'),
  ('public.eps_list_slots(uuid,text,integer)','eps.specs_slot_dto(id) dto','eps.specs_slot_dto(id)||eps.m84_created_at(created_at) dto'),
  ('public.eps_list_assignments(uuid,text,text,integer)','eps.casting_assignment_dto(a.id)dto','eps.casting_assignment_dto(a.id)||eps.m84_created_at(a.created_at)dto'))v(fn,anchor,replacement)
 loop
  definition:=pg_get_functiondef(item.fn::regprocedure);
  if(length(definition)-length(replace(definition,item.anchor,'')))/length(item.anchor)<>1 then raise exception'M84_ANCHOR_NOT_UNIQUE:%',item.fn;end if;
  execute replace(definition,item.anchor,item.replacement);
 end loop;
end$m84_lists$;

-- Owners and grants ---------------------------------------------------------------------------------------------------
do $m84_owner$
declare f text;begin
 execute 'grant create on schema eps,public to eps_review_owner';
 foreach f in array array['public.eps_log_mcp_call(jsonb)','public.eps_mcp_call_report(uuid,timestamptz,timestamptz)','eps.m84_codes(text[])']loop
  execute format('alter function %s owner to eps_review_owner',f);
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f);
 end loop;
 execute 'revoke create on schema eps,public from eps_review_owner';
 execute 'grant execute on function eps.m84_codes(text[]) to eps_review_owner';
 execute 'grant execute on function public.eps_log_mcp_call(jsonb),public.eps_mcp_call_report(uuid,timestamptz,timestamptz) to authenticated';
 foreach f in array array['eps.call_log_client()','eps.m84_created_at(timestamptz)']loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f);
  execute format('grant execute on function %s to eps_specs_owner,eps_casting_owner',f);
 end loop;
end$m84_owner$;

do $m84_readback$begin
 if(select prosrc from pg_proc where oid='public.eps_list_roles(uuid,text,integer)'::regprocedure)not like'%eps.m84_created_at(created_at)%'
 or(select prosrc from pg_proc where oid='public.eps_list_slots(uuid,text,integer)'::regprocedure)not like'%eps.m84_created_at(created_at)%'
 or(select prosrc from pg_proc where oid='public.eps_list_assignments(uuid,text,text,integer)'::regprocedure)not like'%eps.m84_created_at(a.created_at)%'
 or pg_get_userbyid((select proowner from pg_proc where oid='public.eps_list_roles(uuid,text,integer)'::regprocedure))<>'eps_specs_owner'
 or pg_get_userbyid((select proowner from pg_proc where oid='public.eps_list_assignments(uuid,text,text,integer)'::regprocedure))<>'eps_casting_owner'
 or has_function_privilege('anon','public.eps_log_mcp_call(jsonb)','execute')
 or has_function_privilege('anon','public.eps_mcp_call_report(uuid,timestamptz,timestamptz)','execute')
 or has_table_privilege('authenticated','eps.mcp_call_log','select')or has_table_privilege('authenticated','eps.mcp_call_log','insert')
 then raise exception'M84_READBACK_FAILED';end if;
end$m84_readback$;

-- c19 (m86) light project status, part 2: public.eps_get_workspace_summary reads its counts through
-- eps.status_summary_counts, and public.eps_workspace_job_counts counts a workspace's active jobs in one grouped read.
-- A synthetic 162-person presentation (36 roles, 108 slots, 160 assignments, like the m82 test) with 6000 queued frame
-- jobs requested by someone else (a backfill: invisible to the reader) and a few readable jobs in every state.
-- Checks: the summary equals the counts computed directly from the tables (with and without cast.read; refusals
-- unchanged); the job counts are exactly what list_jobs would page through for the same person (per kind and state),
-- for a reader, a person without cast.read, an outsider and a person without workspaces.read; examples are list_jobs'
-- DTOs, at most 5, running first; inner readers not callable; owners and budget; times (target < 1 s). Ready series
-- pointers: the latest ready versions listed, a broken pointer still refused (503).
-- Disposable replica only (development/c17/fresh-replica.sh + the c19 migrations + m86). Synthetic rows; rolled back;
-- the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
create temp table c19_result(key text primary key,value jsonb not null);
grant all on c19_result to public;
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C19_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c19_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
exception when others then execute 'reset role';raise;
end$$;
create function pg_temp.fails(p_user uuid,p_sql text) returns text language plpgsql as $$begin
 perform pg_temp.as_user(p_user,p_sql);return null;
exception when others then return sqlerrm;
end$$;
-- Milliseconds for one call as this user (the best of three, after one warm-up call).
create function pg_temp.ms(p_user uuid,p_sql text) returns numeric language plpgsql as $$declare t0 timestamptz;best numeric:=1e9;begin
 perform pg_temp.as_user(p_user,p_sql);
 for i in 1..3 loop t0:=clock_timestamp();perform pg_temp.as_user(p_user,p_sql);best:=least(best,extract(epoch from clock_timestamp()-t0)*1000);end loop;
 return round(best,1);
end$$;
create function pg_temp.id(p_prefix text,p_n integer) returns uuid language sql immutable as $$
 select (p_prefix||'-0000-4000-8000-'||lpad(p_n::text,12,'0'))::uuid
$$;
-- Every job list_jobs gives this person for one workspace and status (all pages of 100).
create function pg_temp.listed(p_user uuid,p_ws uuid,p_status text) returns jsonb language plpgsql as $$declare all_ids jsonb:='[]'::jsonb;page jsonb;cursor text;begin
 loop
  page:=pg_temp.as_user(p_user,format('select public.eps_list_jobs(%L,%L,%L,100)',p_ws,p_status,cursor));
  all_ids:=all_ids||(select coalesce(jsonb_agg(x->'id'),'[]'::jsonb) from jsonb_array_elements(page->'data') x);
  cursor:=page->'page'->>'next_cursor';exit when cursor is null;
 end loop;
 return all_ids;
end$$;
-- The counts list_jobs implies for this person: every active job it lists, grouped by kind and m86's state rule.
create function pg_temp.expected_jobs(p_user uuid,p_ws uuid) returns jsonb language sql as $$
 with ids as(select (x#>>'{}')::uuid id from jsonb_array_elements(pg_temp.listed(p_user,p_ws,'queued')||pg_temp.listed(p_user,p_ws,'running')||pg_temp.listed(p_user,p_ws,'waiting_for_input')) x),
 rows as(select j.kind,case when j.status='queued' and(j.error is not null or j.attempt>0 and j.last_attempt_error is not null) then 'retrying'
   when j.status='running' and j.lease_expires_at<now() then 'stalled' else j.status end state from eps.jobs j join ids on ids.id=j.id)
 select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'state',state,'count',n) order by n desc,kind,state),'[]'::jsonb) from(select kind,state,count(*) n from rows group by 1,2)g
$$;

-- People: reader (member, cast.read), nocast (member, no cast.read), outsider (cast.read, not a member), noread (member,
-- no workspaces.read), worker (the backfill's requester; no grants).
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) select pg_temp.id('c19a0000',n),'00000000-0000-0000-0000-000000000000','authenticated','authenticated','c19-speed-'||n||'@example.invalid' from generate_series(1,5) n;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.id('c19a0000',1),c from unnest(array['projects.read','workspaces.read','cast.read']) c;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.id('c19a0000',2),c from unnest(array['projects.read','workspaces.read']) c;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.id('c19a0000',3),c from unnest(array['projects.read','workspaces.read','cast.read']) c;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.id('c19a0000',4),c from unnest(array['projects.read','cast.read']) c;
insert into public.projects(id,name) values(pg_temp.id('c19b0000',1),'C19 speed synthetic project'),(pg_temp.id('c19b0000',2),'C19 speed archived project'),(pg_temp.id('c19b0000',3),'C19 speed other project');
update public.projects set archived_at=now() where id=pg_temp.id('c19b0000',2);
insert into public.project_memberships(project_id,principal_id,can_write) select pg_temp.id('c19b0000',p),pg_temp.id('c19a0000',u),true from generate_series(1,3) p cross join unnest(array[1,2,4]) u;
insert into eps.workspaces(id,project_id,draft_revision) values(pg_temp.id('c19c0000',1),pg_temp.id('c19b0000',1),3),(pg_temp.id('c19c0000',2),pg_temp.id('c19b0000',2),3),(pg_temp.id('c19c0000',3),pg_temp.id('c19b0000',3),1);
-- 36 roles (role 36 archived), 3 slots each (slot 3 of role 2 archived, slot 2 of role 5 hidden), role 3 without a
-- headcount, role 1 with open questions.
insert into eps.roles(id,workspace_id,name,headcount,sort_order,requirements,clarifications,archived_at)
select pg_temp.id('c19d0000',n),pg_temp.id('c19c0000',1),'C19 role '||n,case when n=3 then null else 3 end,37-n,'{}'::jsonb,
 case when n=1 then '[{"resolved":false},{"resolved":false},{"resolved":true},{}]'::jsonb when n=4 then '[{"resolved":true}]'::jsonb else '[]'::jsonb end,case when n=36 then now() end
from generate_series(1,36) n;
insert into eps.slots(id,workspace_id,role_id,ordinal,label,sort_order,hidden,archived_at)
select pg_temp.id('c19e0000',(r-1)*3+k),pg_temp.id('c19c0000',1),pg_temp.id('c19d0000',r),k,'Option '||k,4-k,(r=5 and k=2),case when r=2 and k=3 then now() end
from generate_series(1,36) r cross join generate_series(1,3) k;
-- 162 people in the pool (one archived: 163); every third one reviewed (fingerprint of its facts) but person 6.
insert into eps.candidates(id,casting_id,facts,source_kind,created_by)
select pg_temp.id('c19f0000',n),'C19P-'||n,jsonb_build_object('name','Synthetic Person '||n,'casting_id','C19P-'||n),'manual',pg_temp.id('c19a0000',1) from generate_series(1,163) n;
update eps.candidates set reviewed_facts_fingerprint=eps.cast_fingerprint(facts,field_sources),reviewed_at=now(),reviewed_by=pg_temp.id('c19a0000',1)
where id in(select pg_temp.id('c19f0000',n) from generate_series(3,163,3) n);
-- Person 6 was reviewed before its facts changed: unreviewed again.
update eps.candidates set reviewed_facts_fingerprint=md5('stale')||md5('stale2') where id=pg_temp.id('c19f0000',6);
insert into eps.workspace_candidates(id,workspace_id,candidate_id,media_selection_state,archived_at)
select pg_temp.id('c1910000',n),pg_temp.id('c19c0000',1),pg_temp.id('c19f0000',n),'unset',case when n=163 then now() end from generate_series(1,163) n;
insert into eps.assignments(id,workspace_id,slot_id,workspace_candidate_id,position,shortlist_included,final_included,sort_order,archived_at)
select pg_temp.id('c1930000',n),pg_temp.id('c19c0000',1),pg_temp.id('c19e0000',((n-1)%100)+1),pg_temp.id('c1910000',n),
 case when n%10=0 then 'main' when n%5=0 then 'backup' else 'option' end,n%2=0 or n%5=0,n%5=0,1000-n,case when n=160 then now() end
from generate_series(1,160) n;
-- Jobs. A backfill: 6000 queued frame jobs requested by the worker. Readable: 40 queued candidate scans, 3 retrying
-- (error), 1 retrying (last attempt error), 2 running (one past its lease: stalled), 1 waiting specs reading, 2 queued
-- frame jobs requested by the reader (cast.read only). Ignored: 5 failed, 10 succeeded, 10 queued in another workspace.
create function pg_temp.job(p_n integer,p_ws uuid,p_by uuid,p_kind text,p_status text,p_stage text) returns eps.jobs language sql as $$
 select row(pg_temp.id('c1940000',p_n),p_ws,p_by,p_kind,pg_temp.id('c1950000',p_n),null,null,'{}'::jsonb,md5(p_n::text)||md5(p_n::text||'h'),
  case p_kind when 'frame_extract' then 'eps.frame-input.pg-jsonb.v1' when 'specs_extract' then 'eps.specs-input.pg-jsonb.v1' else 'eps.candidate-input.pg-jsonb.v1' end,
  md5(p_n::text||'d')||md5(p_n::text||'e'),p_status,p_stage,0,
  case when p_status='running' then pg_temp.id('c1960000',p_n) end,case when p_status='running' then md5(p_n::text||'l')||md5(p_n::text||'m') end,
  case when p_status='running' then now()+interval '90 seconds' end,null,0,'{}'::jsonb,'[]'::jsonb,0,null,null,null,
  clock_timestamp(),null,1,'c19-speed-'||p_n,null,clock_timestamp()-make_interval(secs=>100000-p_n),clock_timestamp(),1,null)::eps.jobs
$$;
insert into eps.jobs select (pg_temp.job(n,pg_temp.id('c19c0000',1),pg_temp.id('c19a0000',5),'frame_extract','queued','extract_frames')).* from generate_series(1,6000) n;
insert into eps.jobs select (pg_temp.job(n,pg_temp.id('c19c0000',1),pg_temp.id('c19a0000',5),'candidate_scan','queued','prepare_candidate')).* from generate_series(6001,6040) n;
insert into eps.jobs select (pg_temp.job(n,pg_temp.id('c19c0000',1),pg_temp.id('c19a0000',5),'candidate_scan','queued','prepare_candidate')).* from generate_series(6041,6044) n;
update eps.jobs set attempt=1,error='{"code":"LEASE_EXPIRED","message":"x","details":{},"retryable":true}' where id in(select pg_temp.id('c1940000',n) from generate_series(6041,6043) n);
update eps.jobs set attempt=1,last_attempt_error='{"code":"DEPENDENCY_UNAVAILABLE","attempt":1,"at":"2026-12-16T10:00:00Z"}' where id=pg_temp.id('c1940000',6044);
insert into eps.jobs select (pg_temp.job(n,pg_temp.id('c19c0000',1),pg_temp.id('c19a0000',5),'candidate_scan','running','extract_candidate')).* from generate_series(6045,6046) n;
update eps.jobs set attempt=1,lease_expires_at=now()-interval '10 minutes' where id=pg_temp.id('c1940000',6046);
insert into eps.jobs select (pg_temp.job(6047,pg_temp.id('c19c0000',1),pg_temp.id('c19a0000',5),'specs_extract','waiting_for_input','apply_specs')).*;
insert into eps.jobs select (pg_temp.job(n,pg_temp.id('c19c0000',1),pg_temp.id('c19a0000',1),'frame_extract','queued','extract_frames')).* from generate_series(6048,6049) n;
insert into eps.jobs select (pg_temp.job(n,pg_temp.id('c19c0000',1),pg_temp.id('c19a0000',5),'candidate_scan','failed','prepare_candidate')).* from generate_series(6050,6054) n;
insert into eps.jobs select (pg_temp.job(n,pg_temp.id('c19c0000',1),pg_temp.id('c19a0000',5),'candidate_scan','succeeded','apply_candidate')).* from generate_series(6055,6064) n;
insert into eps.jobs select (pg_temp.job(n,pg_temp.id('c19c0000',3),pg_temp.id('c19a0000',5),'candidate_scan','queued','prepare_candidate')).* from generate_series(6065,6074) n;
-- Series: selection with ready version 2, final with none, an archived one with a broken pointer (ignored).
create function pg_temp.series(p_n integer,p_output text,p_archived boolean) returns eps.presentation_series language sql as $$
 select jsonb_populate_record(null::eps.presentation_series,jsonb_build_object('id',pg_temp.id('c1970000',p_n),'workspace_id',pg_temp.id('c19c0000',1),'output_type',p_output,
  'audience_preset_id',pg_temp.id('c1971000',p_n),'audience_snapshot','{}'::jsonb,'scope_fingerprint',md5('s'||p_n)||md5('t'||p_n),'title','C19 series '||p_n,'template_key','c19',
  'template_version','1.4.7','template_content_sha256',md5('c')||md5('d'),'font_key','c19','next_version_number',3,'row_version',1,'archived',p_archived,
  'created_at',now(),'updated_at',now()))
$$;
insert into eps.presentation_series select (pg_temp.series(n,o,a)).* from (values(1,'selection',false),(2,'final',false),(3,'shortlist',true)) v(n,o,a);
insert into eps.presentation_versions select (jsonb_populate_record(null::eps.presentation_versions,jsonb_build_object('id',pg_temp.id('c1972000',1),'series_id',pg_temp.id('c1970000',1),
 'workspace_id',pg_temp.id('c19c0000',1),'project_id',pg_temp.id('c19b0000',1),'status','ready','kind','rendered','version_number',2,'input_workspace_row_version',1,'source_draft_revision',3,
 'input_fingerprint',md5('i')||md5('j'),'hash_protocol','eps-cast-canonical-v1','snapshot','{}'::jsonb,'snapshot_sha256',md5('k')||md5('l'),'manifest','{}'::jsonb,'manifest_sha256',md5('m')||md5('n'),
 'inventory_sha256',md5('o')||md5('p'),'page_count',4,'generated_by',pg_temp.id('c19a0000',1),'generation_job_id',pg_temp.id('c1972000',9),'manifest_asset_id',pg_temp.id('c1973000',1),
 'pdf_asset_id',pg_temp.id('c1973000',2),'ready_at',now(),'created_at',now(),'updated_at',now(),'row_version',1))).*;
update eps.presentation_series set latest_ready_version_id=pg_temp.id('c1972000',1),latest_ready_version_no=2 where id=pg_temp.id('c1970000',1);
update eps.presentation_series set latest_ready_version_id=pg_temp.id('c1972000',8),latest_ready_version_no=7 where id=pg_temp.id('c1970000',3);
set local session_replication_role=origin;
analyze eps.jobs;

do $test$declare reader uuid:=pg_temp.id('c19a0000',1);nocast uuid:=pg_temp.id('c19a0000',2);outsider uuid:=pg_temp.id('c19a0000',3);noread uuid:=pg_temp.id('c19a0000',4);
 worker uuid:=pg_temp.id('c19a0000',5);ws uuid:=pg_temp.id('c19c0000',1);summary jsonb;expected jsonb;jobs jsonb;e text;u uuid;begin
 -- 1. The summary equals the counts read directly from the tables.
 expected:=jsonb_build_object('workspace_id',ws,'row_version',1,'draft_revision',3,'roles_needing_clarification',2,'project_candidate_count',162,
  'unreviewed_candidate_count',(select count(*) from eps.workspace_candidates p join eps.candidates c on c.id=p.candidate_id where p.workspace_id=ws and p.archived_at is null and not eps.cast_is_reviewed(c)),
  'open_slot_count',(select count(*) from eps.slots s join eps.roles r on r.id=s.role_id and r.archived_at is null where s.workspace_id=ws and s.archived_at is null
    and not exists(select 1 from eps.assignments a where a.slot_id=s.id and a.archived_at is null)),
  'assignment_count',jsonb_build_object('shortlist',(select count(*) from eps.assignments a join eps.slots s on s.id=a.slot_id and s.archived_at is null join eps.roles r on r.id=s.role_id and r.archived_at is null where a.workspace_id=ws and a.archived_at is null),
   'selection',(select count(*) from eps.assignments a join eps.slots s on s.id=a.slot_id and s.archived_at is null join eps.roles r on r.id=s.role_id and r.archived_at is null where a.workspace_id=ws and a.archived_at is null and a.shortlist_included),
   'final',(select count(*) from eps.assignments a join eps.slots s on s.id=a.slot_id and s.archived_at is null join eps.roles r on r.id=s.role_id and r.archived_at is null where a.workspace_id=ws and a.archived_at is null and a.final_included)),
  'latest_ready_versions',jsonb_build_array(jsonb_build_object('series_id',pg_temp.id('c1970000',1),'output_type','selection','version_no',2)),'review_issue_count',null);
 summary:=pg_temp.as_user(reader,format('select public.eps_get_workspace_summary(%L)',ws));
 perform pg_temp.ok('summary:reader',summary=expected,jsonb_build_object('got',summary,'expected',expected));
 perform pg_temp.ok('summary:unreviewed',(summary->>'unreviewed_candidate_count')::int=109,summary->'unreviewed_candidate_count');
 summary:=pg_temp.as_user(nocast,format('select public.eps_get_workspace_summary(%L)',ws));
 perform pg_temp.ok('summary:nocast',summary=jsonb_set(expected,'{unreviewed_candidate_count}','null'::jsonb),summary);
 -- The reviewed rule written inline in eps.status_summary_counts is eps.cast_is_reviewed's.
 perform pg_temp.ok('summary:reviewed-rule',not exists(select 1 from eps.candidates c where c.id in(select pg_temp.id('c19f0000',n) from generate_series(1,163) n)
  and eps.cast_is_reviewed(c) is distinct from(c.reviewed_facts_fingerprint is not null and c.reviewed_facts_fingerprint=eps.cast_fingerprint(c.facts,c.field_sources))));
 perform pg_temp.ok('summary:refuse:outsider',pg_temp.fails(outsider,format('select public.eps_get_workspace_summary(%L)',ws)) like 'RESOURCE_NOT_FOUND%');
 perform pg_temp.ok('summary:refuse:noread',pg_temp.fails(noread,format('select public.eps_get_workspace_summary(%L)',ws)) like 'CAPABILITY_REQUIRED%');
 perform pg_temp.ok('summary:refuse:archived',pg_temp.fails(reader,format('select public.eps_get_workspace_summary(%L)',pg_temp.id('c19c0000',2))) like 'RESOURCE_NOT_FOUND%');
 perform pg_temp.ok('summary:refuse:unknown',pg_temp.fails(reader,format('select public.eps_get_workspace_summary(%L)',pg_temp.id('c19c0000',9))) like 'RESOURCE_NOT_FOUND%');
 -- A broken ready pointer on an active series (another series' version; then a missing version) still answers 503.
 foreach u in array array[pg_temp.id('c1972000',1),pg_temp.id('c1972000',7)] loop
  begin
   perform set_config('session_replication_role','replica',true);
   update eps.presentation_series set latest_ready_version_id=u,latest_ready_version_no=2 where id=pg_temp.id('c1970000',2);
   perform set_config('session_replication_role','origin',true);
   e:=pg_temp.fails(reader,format('select public.eps_get_workspace_summary(%L)',ws));
   raise exception 'C19_UNDO';
  exception when others then if sqlerrm<>'C19_UNDO' then raise; end if;
  end;
  perform pg_temp.ok('summary:invalid-pointer:'||u,e like 'WORKSPACE_SUMMARY_INVALID%',to_jsonb(e));
 end loop;
 perform pg_temp.ok('summary:pointer-restored',pg_temp.as_user(reader,format('select public.eps_get_workspace_summary(%L)',ws))=expected);
 -- 2. Job counts: exactly what list_jobs pages through, per kind and state, for each person.
 jobs:=pg_temp.as_user(reader,format('select public.eps_workspace_job_counts(%L)',ws));
 perform pg_temp.ok('jobs:reader',jobs->'counts'=pg_temp.expected_jobs(reader,ws),jsonb_build_object('got',jobs->'counts','listed',pg_temp.expected_jobs(reader,ws)));
 perform pg_temp.ok('jobs:reader-total',(jobs->>'total')::int=49 and (select sum((x->>'count')::int) from jsonb_array_elements(jobs->'counts') x)=49,jobs->'total');
 perform pg_temp.ok('jobs:states',jobs->'counts' @> '[{"kind":"candidate_scan","state":"queued","count":40},{"kind":"candidate_scan","state":"retrying","count":4},
  {"kind":"candidate_scan","state":"running","count":1},{"kind":"candidate_scan","state":"stalled","count":1},{"kind":"specs_extract","state":"waiting_for_input","count":1},
  {"kind":"frame_extract","state":"queued","count":2}]'::jsonb and jsonb_array_length(jobs->'counts')=6,jobs->'counts');
 perform pg_temp.ok('jobs:workspace',jobs->>'workspace_id'=ws::text);
 -- Examples: at most 5, list_jobs' DTOs, running first, then waiting, then the oldest queued.
 perform pg_temp.ok('jobs:examples',jsonb_array_length(jobs->'examples')=5
  and (select jsonb_agg(x->>'status' order by n) from jsonb_array_elements(jobs->'examples') with ordinality e(x,n))='["running","running","waiting_for_input","queued","queued"]'::jsonb
  and not exists(select 1 from jsonb_array_elements(jobs->'examples') x where x<>pg_temp.as_user(reader,format('select public.eps_get_job(%L)',x->>'id'))),jobs->'examples');
 jobs:=pg_temp.as_user(nocast,format('select public.eps_workspace_job_counts(%L)',ws));
 perform pg_temp.ok('jobs:nocast',jobs->'counts'=pg_temp.expected_jobs(nocast,ws) and (jobs->>'total')::int=47,jobs);
 jobs:=pg_temp.as_user(outsider,format('select public.eps_workspace_job_counts(%L)',ws));
 perform pg_temp.ok('jobs:outsider',jobs->'counts'='[]'::jsonb and (jobs->>'total')::int=0 and jobs->'examples'='[]'::jsonb and pg_temp.expected_jobs(outsider,ws)='[]'::jsonb,jobs);
 jobs:=pg_temp.as_user(noread,format('select public.eps_workspace_job_counts(%L)',ws));
 perform pg_temp.ok('jobs:noread',jobs->'counts'=pg_temp.expected_jobs(noread,ws) and (jobs->>'total')::int=0,jobs);
 jobs:=pg_temp.as_user(reader,format('select public.eps_workspace_job_counts(%L)',pg_temp.id('c19c0000',2)));
 perform pg_temp.ok('jobs:archived-project',(jobs->>'total')::int=0,jobs);
 perform pg_temp.ok('jobs:refuse:no-capability',pg_temp.fails(worker,format('select public.eps_workspace_job_counts(%L)',ws)) like 'CAPABILITY_REQUIRED%');
 perform pg_temp.ok('jobs:refuse:null',pg_temp.fails(reader,'select public.eps_workspace_job_counts(null)') like 'INVALID_REQUEST%');
 -- 3. The inner readers (policies true) are callable only by the checked wrappers' owners.
 foreach e in array array[format('select eps.status_summary_counts(%L,true)',ws),format('select eps.status_job_counts(%L,true,%L)',ws,reader)] loop
  perform pg_temp.ok('refuse:inner:'||left(e,30),pg_temp.fails(reader,e) like 'permission denied%',to_jsonb(pg_temp.fails(reader,e)));
 end loop;
 perform pg_temp.ok('refuse:grants',not has_function_privilege('service_role','eps.status_summary_counts(uuid,boolean)','execute')
  and not has_function_privilege('service_role','eps.status_job_counts(uuid,boolean,uuid)','execute') and not has_function_privilege('anon','public.eps_workspace_job_counts(uuid)','execute')
  and has_function_privilege('eps_review_owner','eps.status_summary_counts(uuid,boolean)','execute') and has_function_privilege('eps_jobs_owner','eps.status_job_counts(uuid,boolean,uuid)','execute'));
 -- 4. Owners and time budget.
 perform pg_temp.ok('owners',(select pg_get_userbyid(proowner)='eps_review_owner' and prosecdef from pg_proc where oid='public.eps_get_workspace_summary(uuid)'::regprocedure)
  and (select pg_get_userbyid(proowner)='eps_jobs_owner' and prosecdef and 'statement_timeout=8s'=any(proconfig) and proconfig@>array['search_path=""'] from pg_proc where oid='public.eps_workspace_job_counts(uuid)'::regprocedure)
  and (select bool_and(pg_get_userbyid(proowner)='eps_status_owner' and prosecdef) from pg_proc where oid in('eps.status_summary_counts(uuid,boolean)'::regprocedure,'eps.status_job_counts(uuid,boolean,uuid)'::regprocedure)));
 -- 5. Time (ms, best of three after a warm-up), as the reader: the reads view counts makes, and list_jobs (the old path).
 perform pg_temp.ok('time',true,jsonb_build_object(
  'summary_ms',pg_temp.ms(reader,format('select public.eps_get_workspace_summary(%L)',ws)),
  'job_counts_ms',pg_temp.ms(reader,format('select public.eps_workspace_job_counts(%L)',ws)),
  'role_counts_ms',pg_temp.ms(reader,format('select public.eps_workspace_role_counts(%L)',ws)),
  'list_jobs_queued_50_ms',pg_temp.ms(reader,format('select public.eps_list_jobs(%L,%L,null,50)',ws,'queued')),
  'list_jobs_running_50_ms',pg_temp.ms(reader,format('select public.eps_list_jobs(%L,%L,null,50)',ws,'running'))));
 perform pg_temp.ok('time:under-1s',(select (value->>'summary_ms')::numeric<1000 and (value->>'job_counts_ms')::numeric<1000 from c19_result where key='time'),
  (select value from c19_result where key='time'));
end$test$;
select json_build_object('result','passed','checks',(select count(*) from c19_result),'time',(select value from c19_result where key='time'))::text;
rollback;

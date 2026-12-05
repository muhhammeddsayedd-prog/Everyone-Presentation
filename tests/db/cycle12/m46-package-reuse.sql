-- m46 download anytime: generation reuses the version that already captured exactly this draft (any idempotency key,
-- any caller), never a failed one, and captures again when the content changes. Synthetic identities only. Runs as
-- supabase_admin on the disposable replica after m46; one transaction, rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
-- A cycle 12 client (m48 gives the cycle 12 response shapes only to clients declaring this contract).
select set_config('request.headers','{"x-eps-contract":"2026-12-cycle12"}',true);
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table m46_result(key text primary key,value jsonb not null);
grant all on m46_result to public;
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M46_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m46_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub','c45a0000-0000-4000-8000-0000000000a1','role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub','c45a0000-0000-4000-8000-0000000000a1',true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);return r;
exception when others then execute 'reset role';perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);raise;end$$;
-- Measure the lane's layout through the real worker stage path (no overflow), as the cycle 7 tests do.
create function pg_temp.measure(p_series uuid,p_fingerprint text,p_key text)returns void language plpgsql as $$declare queued jsonb;job eps.jobs;claim jsonb;fonts jsonb;receipt jsonb;begin
 queued:=pg_temp.as_user(format('select public.eps_request_workspace_review_fit(%L::uuid,%L::uuid,%L::jsonb,%L)','c45a0000-0000-4000-8000-00000000d001',p_series,jsonb_build_object('expected_input_fingerprint',p_fingerprint),p_key));
 select * into job from eps.jobs where id=(queued->>'job_id')::uuid;
 claim:=eps.claim_review_job_stage(jsonb_build_object('job_id',job.id,'stage','measure_review_fit','input_hash',job.input_hash));
 select font_hashes into fonts from eps.presentation_templates where key='everyone-casting' and version='1.4.5';
 receipt:=eps.record_review_job_event(jsonb_build_object('event_id','m46-fit-'||p_key,'job_id',job.id,'attempt_id',claim->>'attempt_id','lease_token',claim->>'lease_token',
  'stage','measure_review_fit','sequence',1,'event_type','succeeded','input_hash',job.input_hash,'result_schema','review-fit-measurement.v1',
  'result',jsonb_build_object('schema_version','1.0','input_fingerprint',p_fingerprint,'template_content_sha256',job.input#>>'{template,content_sha256}',
   'renderer_version',job.input#>>'{configuration,renderer_version}','chromium_version','synthetic-chromium','font_hashes',fonts,'overflows','[]'::jsonb,
   'measured_at',to_char(clock_timestamp()at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))));
 if receipt->>'job_status'<>'succeeded' then raise exception 'M46_FIT_NOT_RECORDED %',receipt;end if;
end$$;
create function pg_temp.generate(p_series uuid,p_key text)returns jsonb language plpgsql as $$declare review jsonb;begin
 review:=pg_temp.as_user(format('select public.eps_get_workspace_review(%L::uuid,%L::uuid,null)','c45a0000-0000-4000-8000-00000000d001',p_series));
 return pg_temp.as_user(format('select public.eps_generate_version(%L::uuid,%L::jsonb,%L)',p_series,jsonb_build_object('expected_workspace_row_version',(select row_version from eps.workspaces where id='c45a0000-0000-4000-8000-00000000d001'),
  'expected_draft_revision',(review->>'draft_revision')::bigint,'expected_input_fingerprint',review->>'input_fingerprint'),p_key));
end$$;
create function pg_temp.fingerprint(p_series uuid)returns text language sql as $$select pg_temp.as_user(format('select public.eps_get_workspace_review(%L::uuid,%L::uuid,null)','c45a0000-0000-4000-8000-00000000d001',p_series))->>'input_fingerprint'$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) values('c45a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m46-producer@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c45a0000-0000-4000-8000-0000000000a1',capability
 from unnest(array['projects.read','workspaces.read','workspaces.write','cast.read','cast.write','presentations.generate','review_links.manage']) capability;
insert into public.projects(id,name) values('c45a0000-0000-4000-8000-00000000c001','M46 project');
insert into public.project_memberships(project_id,principal_id,can_write) values('c45a0000-0000-4000-8000-00000000c001','c45a0000-0000-4000-8000-0000000000a1',true);
insert into eps.workspaces(id,project_id,draft_revision) values('c45a0000-0000-4000-8000-00000000d001','c45a0000-0000-4000-8000-00000000c001',1);
insert into eps.app_settings(singleton,template_version) values(true,'1.4.5') on conflict(singleton) do update set template_version='1.4.5',default_audience_preset_id=null;
insert into eps.audience_presets(id,key,label,scope) values('c45a0000-0000-4000-8000-0000000a1c01','m46-client','Client','external');
insert into eps.roles(id,workspace_id,name,requirements,sort_order) values('c45a0000-0000-4000-8000-0000000e0101','c45a0000-0000-4000-8000-00000000d001','Mother','{}',0);
insert into eps.slots(id,workspace_id,role_id,ordinal,label,sort_order) values('c45a0000-0000-4000-8000-0000000e0201','c45a0000-0000-4000-8000-00000000d001','c45a0000-0000-4000-8000-0000000e0101',1,'Slot 1',0);
insert into eps.candidates(id,facts,casting_id,source_kind,created_by)
select ('c45a0000-0000-4000-8000-0000000000c'||n)::uuid,jsonb_build_object('name','M46 Person '||n,'casting_id','M46-'||n,'age_or_range',null,'stated_gender',null,'height_measurements',null,'languages','[]'::jsonb,'accents','[]'::jsonb,'skills_experience',null,'city',null,'previous_projects_roles',null,'classification',null),
 'M46-'||n,'manual','c45a0000-0000-4000-8000-0000000000a1' from generate_series(1,2) n;
insert into eps.workspace_candidates(id,workspace_id,candidate_id) select ('c45a0000-0000-4000-8000-0000000000f'||n)::uuid,'c45a0000-0000-4000-8000-00000000d001',('c45a0000-0000-4000-8000-0000000000c'||n)::uuid from generate_series(1,2) n;
insert into eps.assignments(id,workspace_id,slot_id,workspace_candidate_id,position,shortlist_included,sort_order) values
 ('c45a0000-0000-4000-8000-000000040001','c45a0000-0000-4000-8000-00000000d001','c45a0000-0000-4000-8000-0000000e0201','c45a0000-0000-4000-8000-0000000000f1','main',true,0),
 ('c45a0000-0000-4000-8000-000000040002','c45a0000-0000-4000-8000-00000000d001','c45a0000-0000-4000-8000-0000000e0201','c45a0000-0000-4000-8000-0000000000f2','backup',true,1);
set local session_replication_role=origin;
insert into eps.presentation_processing_config(id,enabled,renderer_version,application_origin) values(true,true,'everyone-casting-pdf-v1','http://127.0.0.1:3000')
 on conflict(id) do update set enabled=true,renderer_version='everyone-casting-pdf-v1',application_origin='http://127.0.0.1:3000';
insert into eps.review_processing_config(id,enabled,model,prompt_version,renderer_version) values(true,true,'synthetic-model','synthetic-prompt','everyone-casting-pdf-v1')
 on conflict(id) do update set enabled=true,renderer_version='everyone-casting-pdf-v1';
grant usage on schema extensions to eps_review_stage_owner;

do $t$declare series jsonb;sid uuid;fp text;first jsonb;second jsonb;third jsonb;count_before bigint;begin
 series:=pg_temp.as_user($q$select public.eps_create_presentation_series(jsonb_build_object('workspace_id','c45a0000-0000-4000-8000-00000000d001','output_type','shortlist','audience_preset_id','c45a0000-0000-4000-8000-0000000a1c01'),'m46-series-create-key')$q$);
 sid:=(series->>'id')::uuid;fp:=pg_temp.fingerprint(sid);perform pg_temp.measure(sid,fp,'m46-fit-key-00000001');
 first:=pg_temp.generate(sid,'m46-generate-key-00001');
 second:=pg_temp.generate(sid,'m46-generate-key-00002');
 perform pg_temp.ok('same_content_reused',second->>'resource_id'=first->>'resource_id' and second->>'job_id'=first->>'job_id',jsonb_build_object('first',first,'second',second));
 perform pg_temp.ok('one_version_captured',(select count(*) from eps.presentation_versions where series_id=sid and kind='rendered')=1);
 perform pg_temp.ok('reuse_replays_under_key',pg_temp.generate(sid,'m46-generate-key-00002')->>'resource_id'=first->>'resource_id');
 -- A failed capture is not reused: the next request captures again.
 set local session_replication_role=replica;
 update eps.presentation_versions set status='failed',failure_code='PDF_INVALID' where id=(first->>'resource_id')::uuid;
 set local session_replication_role=origin;
 third:=pg_temp.generate(sid,'m46-generate-key-00003');
 perform pg_temp.ok('failed_not_reused',third->>'resource_id'<>first->>'resource_id' and (select count(*) from eps.presentation_versions where series_id=sid and kind='rendered')=2,third);
 -- Changed content captures a new version (after measuring the new layout).
 update eps.candidates set facts=jsonb_set(facts,'{city}','"Cairo"') where id='c45a0000-0000-4000-8000-0000000000c1';
 fp:=pg_temp.fingerprint(sid);perform pg_temp.measure(sid,fp,'m46-fit-key-00000002');
 select count(*) into count_before from eps.presentation_versions where series_id=sid and kind='rendered';
 second:=pg_temp.generate(sid,'m46-generate-key-00004');
 perform pg_temp.ok('changed_content_new_version',second->>'resource_id'<>third->>'resource_id' and (select count(*) from eps.presentation_versions where series_id=sid and kind='rendered')=count_before+1,second);
end$t$;

-- A render that stopped moving, or a renderer change, is captured again rather than reused.
do $t$declare sid uuid;latest eps.presentation_versions;again jsonb;begin
 sid:=(select id from eps.presentation_series where workspace_id='c45a0000-0000-4000-8000-00000000d001' and output_type='shortlist');
 select * into latest from eps.presentation_versions where series_id=sid and kind='rendered' order by version_number desc limit 1;
 update eps.jobs set updated_at=clock_timestamp()-interval'1hour',heartbeat_at=null where id=latest.generation_job_id;
 again:=pg_temp.generate(sid,'m46-generate-key-00005');
 perform pg_temp.ok('stuck_render_not_reused',again->>'resource_id'<>latest.id::text,again);
 -- The renderer version is pinned by a constraint (one renderer today); reuse also requires it to match.
 perform pg_temp.ok('renderer_checked',position('render_configuration,renderer_version' in pg_get_functiondef('public.eps_generate_version(uuid,jsonb,text)'::regprocedure))>0);
end$t$;

select jsonb_object_agg(key,value) from m46_result;
rollback;

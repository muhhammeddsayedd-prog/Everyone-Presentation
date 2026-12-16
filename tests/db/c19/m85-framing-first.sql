-- c19 S4 (20261216230000_m85_framing_first): face detection is claimed with interactive work, ahead of bulk frame
-- backfills and scans, and each picture still waiting for detection names its detecting job. Disposable replica only,
-- after m85. Synthetic records only; one transaction, rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table c19f_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C19F_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c19f_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;

-- Seed: one producer, one project, three people with pinned archive photos (P1 face already known, P2 and P3 not).
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) values
 ('c19f0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c19f-producer@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c19f0000-0000-4000-8000-0000000000a1',capability
 from unnest(array['projects.read','workspaces.read','workspaces.write','cast.read','cast.write','operations.read']) capability;
insert into public.projects(id,name) values('c19f0000-0000-4000-8000-00000000c001','C19F synthetic project');
insert into public.project_memberships(project_id,principal_id,can_write) values('c19f0000-0000-4000-8000-00000000c001','c19f0000-0000-4000-8000-0000000000a1',true);
insert into eps.workspaces(id,project_id) values('c19f0000-0000-4000-8000-00000000d001','c19f0000-0000-4000-8000-00000000c001');
insert into eps.candidates(id,facts,casting_id,source_kind,created_by,reviewed_facts_fingerprint)
select id,jsonb_build_object('name','C19F Person '||n,'casting_id','C19F-'||n,'age_or_range',null,'stated_gender',null,'height_measurements',null,'languages','[]'::jsonb,'accents','[]'::jsonb,'skills_experience',null,'city',null,'previous_projects_roles',null,'classification',null),
 'C19F-'||n,'manual','c19f0000-0000-4000-8000-0000000000a1',null
from (values(1,'c19f0000-0000-4000-8000-0000000e0001'::uuid),(2,'c19f0000-0000-4000-8000-0000000e0002'),(3,'c19f0000-0000-4000-8000-0000000e0003')) v(n,id);
insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,sha256,width,height,status)
select ('c19f0000-0000-4000-8000-00000001000'||n)::uuid,'c19f0000-0000-4000-8000-00000000d001','candidate_photo','p'||n||'.jpg','image/jpeg','eps-candidate-photos','archive/c19f/p'||n||'.jpg',
 1000,repeat(n::text,64),800,1000,'ready' from generate_series(1,3) n;
insert into eps.workspace_candidates(id,workspace_id,candidate_id,selected_candidate_media_id,selected_frame_asset_ids,portrait_asset_id,portrait_source,portrait_crop,media_selection_state)
select ('c19f0000-0000-4000-8000-00000003000'||n)::uuid,'c19f0000-0000-4000-8000-00000000d001',('c19f0000-0000-4000-8000-0000000e000'||n)::uuid,null,'{}',
 ('c19f0000-0000-4000-8000-00000001000'||n)::uuid,'photo',null,'pinned' from generate_series(1,3) n;
insert into eps.portrait_subjects(asset_id,detector_version,status,face,eyes,score,faces,asset_sha256,job_id)
values('c19f0000-0000-4000-8000-000000010001','portrait-subject.v1','found','{416,112,90,195}','{437,183,475,182}',940,1,repeat('1',64),gen_random_uuid());
set local session_replication_role=origin;
update eps.portrait_framing_config set enabled=true,detector_version='portrait-subject.v1',native_image_id='sha256:'||repeat('9',64);

-- 1. Each picture waiting for detection names the job that holds it; a known face names none.
do $$declare producer uuid:='c19f0000-0000-4000-8000-0000000000a1';ws uuid:='c19f0000-0000-4000-8000-00000000d001';r jsonb;s jsonb;job eps.jobs;begin
 r:=pg_temp.as_user(producer,format('select public.eps_request_portrait_framing(%L::uuid)',ws));
 perform pg_temp.ok('request_counts',(r#>>'{data,portraits}')::int=3 and (r#>>'{data,framed}')::int=1 and (r#>>'{data,pending}')::int=2 and (r#>>'{data,queued_jobs}')::int=1,r);
 select * into job from eps.jobs where kind='portrait_framing' and workspace_id=ws;
 for s in select value from jsonb_array_elements(r#>'{data,subjects}') loop
  if s->>'status'='found' then perform pg_temp.ok('found_has_no_job',s->'job'='null'::jsonb and s->>'asset_id'='c19f0000-0000-4000-8000-000000010001',s);
  else perform pg_temp.ok('pending_names_job_'||right(s->>'asset_id',1),s#>>'{job,id}'=job.id::text and s#>>'{job,status}'='queued'
    and (s#>>'{job,created_at}')::timestamptz=job.created_at and jsonb_typeof(s->'job')='object'
    and (select count(*) from jsonb_object_keys(s->'job'))=3,s); end if;
  perform pg_temp.ok('subject_keys',(select array_agg(k order by k) from jsonb_object_keys(s) k)=array['asset_id','eyes','face','height','job','status','width'],s);
 end loop;
 -- A repeat queues nothing more and still names the same job.
 r:=pg_temp.as_user(producer,format('select public.eps_request_portrait_framing(%L::uuid)',ws));
 perform pg_temp.ok('repeat_same_job',(r#>>'{data,queued_jobs}')::int=0 and (select count(distinct v#>>'{job,id}') from jsonb_array_elements(r#>'{data,subjects}') v where v->>'status'='pending')=1
  and (select min(v#>>'{job,id}') from jsonb_array_elements(r#>'{data,subjects}') v where v->>'status'='pending')=job.id::text,r);
 -- A newer job for one picture (a pin after the request) is the one named for it.
 perform set_config('session_replication_role','replica',true);
 insert into eps.jobs(id,workspace_id,requested_by,kind,resource_id,input,input_hash,dedupe_key,stage,correlation_id,created_at)
 values('c19f0000-0000-4000-8000-0000000f0e01',ws,producer,'portrait_framing',ws,jsonb_build_object('media',jsonb_build_array(jsonb_build_object('asset_id','c19f0000-0000-4000-8000-000000010002'))),
  repeat('e',64),repeat('f',64),'detect_subjects','c19f-newer',clock_timestamp()+interval'1 second');
 perform set_config('session_replication_role','origin',true);
 r:=pg_temp.as_user(producer,format('select public.eps_request_portrait_framing(%L::uuid)',ws));
 perform pg_temp.ok('newest_wins',(select v#>>'{job,id}' from jsonb_array_elements(r#>'{data,subjects}') v where v->>'asset_id'='c19f0000-0000-4000-8000-000000010002')='c19f0000-0000-4000-8000-0000000f0e01'
  and (select v#>>'{job,id}' from jsonb_array_elements(r#>'{data,subjects}') v where v->>'asset_id'='c19f0000-0000-4000-8000-000000010003')=job.id::text,r);
 update eps.jobs set status='cancelled' where id='c19f0000-0000-4000-8000-0000000f0e01';
 -- A finished job is no longer named (the picture keeps waiting without a job: callers fall back to a default crop).
 update eps.jobs set status='failed',updated_at=clock_timestamp() where id=job.id;
 r:=pg_temp.as_user(producer,format('select public.eps_request_portrait_framing(%L::uuid)',ws));
 perform pg_temp.ok('failed_job_not_named',(select count(*) from jsonb_array_elements(r#>'{data,subjects}') v where v->>'status'='pending' and v->'job'='null'::jsonb)=2
  and (r#>>'{data,queued_jobs}')::int=0,r);
end$$;

-- 2. Claim order: portrait_framing (newest available) is offered with interactive work, before older bulk work.
set local session_replication_role=replica;
update eps.outbox_events set status='dead' where status in('pending','leased');
insert into eps.jobs(id,workspace_id,requested_by,kind,resource_id,input,input_hash,dedupe_key,stage,correlation_id,available_at)
select ('c19f0000-0000-4000-8000-00000000f00'||n)::uuid,'c19f0000-0000-4000-8000-00000000d001','c19f0000-0000-4000-8000-0000000000a1',k,gen_random_uuid(),i,repeat(n::text,64),
 encode(sha256(convert_to('c19f'||n,'UTF8')),'hex'),st,'c19f-'||n,clock_timestamp()-interval'2 hours'
from(values(1,'candidate_scan','prepare_candidate','{}'::jsonb),(2,'frame_extract','extract_frames','{"configuration":{"implementation_version":"frame-auto.v1"}}'::jsonb),
 (3,'frame_extract','extract_frames','{"configuration":{"implementation_version":"frame.v1"}}'::jsonb),(4,'specs_extract','prepare_document','{}'::jsonb),
 (5,'presentation_render','prepare_presentation','{}'::jsonb),(6,'candidate_appearance','analyze_appearance','{}'::jsonb),(7,'portrait_framing','detect_subjects','{}'::jsonb))v(n,k,st,i);
-- Bulk work became available two hours ago, interactive work one hour ago, the framing job just now.
insert into eps.outbox_events(job_id,stage,input_hash,dispatch_generation,dedupe_key,available_at)
select j.id,j.stage,j.input_hash,1,j.id::text||':1',clock_timestamp()-case when j.kind='portrait_framing' then interval'1 second'
  when j.kind in('candidate_scan','frame_extract','candidate_appearance') then interval'2 hours' else interval'1 hour' end
from eps.jobs j where j.correlation_id like 'c19f-%';
set local session_replication_role=origin;
do $l$declare got text[];begin
 select array_agg(e->'envelope'->>'kind' order by o)into got from jsonb_array_elements(eps.claim_job_outbox(20)->'leases')with ordinality x(e,o)
  where e->'envelope'->>'correlation_id' like 'c19f-%';
 perform pg_temp.ok('framing_before_bulk',got[1:3]=array['presentation_render','specs_extract','portrait_framing'] or got[1:3]=array['specs_extract','presentation_render','portrait_framing'],to_jsonb(got));
 perform pg_temp.ok('bulk_after',(select array_agg(x order by x) from unnest(got[4:])x)=array['candidate_appearance','candidate_scan','frame_extract','frame_extract'],to_jsonb(got));
end$l$;
update eps.outbox_events set status='pending',attempt_count=0,lease_token_digest=null,lease_expires_at=null where job_id in(select id from eps.jobs where correlation_id like 'c19f-%');
do $l$declare got text[];begin
 -- One at a time: the first lease is interactive, never the older bulk work.
 select array_agg(e->'envelope'->>'kind') into got from jsonb_array_elements(eps.claim_job_outbox(1)->'leases') e;
 perform pg_temp.ok('one_lease_interactive',got[1] in('presentation_render','specs_extract'),to_jsonb(got));
 select array_agg(e->'envelope'->>'kind') into got from jsonb_array_elements(eps.claim_job_outbox(1)->'leases') e;
 select array_agg(e->'envelope'->>'kind') into got from jsonb_array_elements(eps.claim_job_outbox(1)->'leases') e;
 perform pg_temp.ok('third_lease_framing',got=array['portrait_framing'],to_jsonb(got));
end$l$;
update eps.outbox_events set status='pending',attempt_count=0,lease_token_digest=null,lease_expires_at=null where job_id in(select id from eps.jobs where correlation_id like 'c19f-%');
do $l$declare got text[];begin
 perform set_config('eps.claim_lane','interactive',true);
 select array_agg(e->'envelope'->>'kind' order by o)into got from jsonb_array_elements(eps.claim_job_outbox(20)->'leases')with ordinality x(e,o)
  where e->'envelope'->>'correlation_id' like 'c19f-%';
 -- The c15 interactive lane still leaves bulk scans, appearance and automatic frame runs to the other loop.
 perform pg_temp.ok('interactive_lane',got[3]='portrait_framing' and (select array_agg(x order by x) from unnest(got[1:2])x)=array['presentation_render','specs_extract']
  and got[4:]=array['frame_extract'],to_jsonb(got));
 perform set_config('eps.claim_lane','',true);
end$l$;
select jsonb_build_object('result','passed','checks',count(*),'names',jsonb_agg(key order by key)) from c19f_result;
rollback;

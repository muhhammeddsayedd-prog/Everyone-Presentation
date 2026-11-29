-- m29 portrait framing: face-detection jobs (portrait_framing / detect_subjects) through the existing dispatchers,
-- stored subject geometry, the 1.4.3 review capture (framing keys and warnings), crop zoom, template admission, and
-- older templates unchanged. Synthetic metadata only (no real people or media). Runs as supabase_admin on the
-- disposable replica after m29; everything is rolled back and the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table a6_result(key text primary key);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'A6_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into a6_result values(p_key) on conflict do nothing;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.user_error(p_user uuid,p_sql text) returns text language plpgsql as $$begin
 perform pg_temp.as_user(p_user,p_sql);return 'NO_ERROR';
exception when others then execute 'reset role';return sqlerrm;end$$;
create function pg_temp.anon_error(p_sql text) returns text language plpgsql as $$begin
 perform set_config('request.jwt.claims','{"role":"anon"}',true);execute 'set local role anon';execute p_sql;execute 'reset role';return 'NO_ERROR';
exception when others then execute 'reset role';return sqlerrm;end$$;
-- Worker path, exactly as the runtime calls the service dispatchers: claim, input, one asset grant per image, event.
create function pg_temp.claim(p_job uuid) returns jsonb language plpgsql as $$declare j eps.jobs;begin
 select * into j from eps.jobs where id=p_job;
 return eps.claim_job_stage(jsonb_build_object('job_id',j.id,'stage','detect_subjects','input_hash',j.input_hash,'workflow_execution_id','synthetic-n8n-1'));
end$$;
create function pg_temp.event(p_job uuid,p_lease jsonb,p_type text,p_result jsonb,p_error jsonb default null,p_sequence int default 1,p_event uuid default gen_random_uuid()) returns jsonb language plpgsql as $$
declare j eps.jobs;begin
 select * into j from eps.jobs where id=p_job;
 return eps.record_job_event(jsonb_build_object('event_id',p_event,'job_id',j.id,'attempt_id',p_lease->>'attempt_id','lease_token',p_lease->>'lease_token','stage','detect_subjects',
  'sequence',p_sequence,'event_type',p_type,'input_hash',j.input_hash)
  ||case when p_type='succeeded' then jsonb_build_object('result_schema','portrait-framing-result.v1','result',p_result) else '{}'::jsonb end
  ||case when p_type='failed' then jsonb_build_object('error',p_error) else '{}'::jsonb end);
end$$;
-- A detection result for every image of the job: found (synthetic geometry) unless the asset is listed as faceless.
create function pg_temp.result(p_input jsonb,p_faceless uuid[] default '{}') returns jsonb language sql as $$
 select jsonb_build_object('schema_version','1.0','detector_version','portrait-subject.v1','model_sha256','8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
  'media',(select jsonb_agg(case when (m->>'asset_id')::uuid=any(p_faceless) then
     jsonb_build_object('media_ref',m->>'media_ref','asset_id',m->>'asset_id','status','none','face',null,'eyes',null,'score',null,'faces',0)
   else jsonb_build_object('media_ref',m->>'media_ref','asset_id',m->>'asset_id','status','found','face',jsonb_build_array(416,112,90,195),
     'eyes',jsonb_build_array(jsonb_build_array(437,183),jsonb_build_array(475,182)),'score',940,'faces',1) end order by o)
   from jsonb_array_elements(p_input->'media') with ordinality t(m,o)))$$;

-- Seed (synthetic). P1 frame portrait, P2 photo portrait with a chosen focus, P3 photo portrait added later, P4 viewer.
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) values
 ('a6000000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','a6-producer@example.invalid'),
 ('a6000000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','a6-viewer@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'a6000000-0000-4000-8000-0000000000a1',capability
 from unnest(array['projects.read','workspaces.read','workspaces.write','cast.read','cast.write','presentations.generate','settings.manage','review_links.manage','operations.read']) capability;
insert into public.app_capability_grants(principal_id,capability) values('a6000000-0000-4000-8000-0000000000a2','cast.read'),('a6000000-0000-4000-8000-0000000000a2','projects.read'),('a6000000-0000-4000-8000-0000000000a2','workspaces.read');
insert into public.projects(id,name) values('a6000000-0000-4000-8000-00000000c001','A6 synthetic project');
insert into public.project_memberships(project_id,principal_id,can_write) values('a6000000-0000-4000-8000-00000000c001','a6000000-0000-4000-8000-0000000000a1',true),
 ('a6000000-0000-4000-8000-00000000c001','a6000000-0000-4000-8000-0000000000a2',false);
insert into eps.workspaces(id,project_id) values('a6000000-0000-4000-8000-00000000d001','a6000000-0000-4000-8000-00000000c001');
insert into eps.app_settings(singleton,template_version) values(true,'1.4.2') on conflict(singleton) do update set template_version='1.4.2',default_audience_preset_id=null;
insert into eps.presentation_processing_config(id,enabled,renderer_version,application_origin) values(true,true,'everyone-casting-pdf-v1','http://127.0.0.1:3000')
 on conflict(id) do update set enabled=true,renderer_version='everyone-casting-pdf-v1',application_origin='http://127.0.0.1:3000';
insert into eps.audience_presets(id,key,label,scope) values('a6000000-0000-4000-8000-0000000a1c01','a6-client','Client','external');
insert into eps.roles(id,workspace_id,name,requirements,sort_order) values('a6000000-0000-4000-8000-0000000e0101','a6000000-0000-4000-8000-00000000d001','Synthetic Role','{}',0);
insert into eps.slots(id,workspace_id,role_id,ordinal,label,sort_order) values('a6000000-0000-4000-8000-0000000e0201','a6000000-0000-4000-8000-00000000d001','a6000000-0000-4000-8000-0000000e0101',1,'Slot 1',0);
insert into eps.candidates(id,facts,casting_id,source_kind,created_by,reviewed_facts_fingerprint)
select id,jsonb_build_object('name','A6 Person '||n,'casting_id','A6-'||n,'age_or_range',null,'stated_gender',null,'height_measurements',null,'languages','[]'::jsonb,'accents','[]'::jsonb,'skills_experience',null,'city',null,'previous_projects_roles',null,'classification',null),
 'A6-'||n,'manual','a6000000-0000-4000-8000-0000000000a1',null
from (values(1,'a6000000-0000-4000-8000-0000000e0001'::uuid),(2,'a6000000-0000-4000-8000-0000000e0002'),(3,'a6000000-0000-4000-8000-0000000e0003')) v(n,id);
insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,sha256,width,height,duration_ms,status) values
 ('a6000000-0000-4000-8000-0000000a0001','a6000000-0000-4000-8000-00000000d001','candidate_video','v1.mp4','video/mp4','eps-candidate-assets','assets/a6/v1.mp4',1000,repeat('a',64),800,480,10000,'ready');
insert into eps.candidate_media(id,candidate_id,source_asset_id,selected_frame_asset_ids) values
 ('a6000000-0000-4000-8000-0000000b0001','a6000000-0000-4000-8000-0000000e0001','a6000000-0000-4000-8000-0000000a0001','{a6000000-0000-4000-8000-0000000f0001}');
insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,sha256,width,height,status,source_asset_id,producing_job_id,producing_attempt_id,output_stage,output_key,source_timestamp_ms) values
 ('a6000000-0000-4000-8000-0000000f0001','a6000000-0000-4000-8000-00000000d001','candidate_frame','f1.jpg','image/jpeg','eps-candidate-outputs','frames/a6/f1.jpg',1000,repeat('c',64),800,480,'ready','a6000000-0000-4000-8000-0000000a0001',gen_random_uuid(),gen_random_uuid(),'prepare_candidate','frame_1',100);
insert into eps.candidate_media_frames(candidate_media_id,asset_id) values('a6000000-0000-4000-8000-0000000b0001','a6000000-0000-4000-8000-0000000f0001');
insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,sha256,width,height,status) values
 ('a6000000-0000-4000-8000-000000010001','a6000000-0000-4000-8000-00000000d001','candidate_photo','p2.jpg','image/jpeg','eps-candidate-photos','archive/a6/p2.jpg',1000,repeat('d',64),800,1000,'ready'),
 ('a6000000-0000-4000-8000-000000010002','a6000000-0000-4000-8000-00000000d001','candidate_photo','t2.jpg','image/jpeg','eps-candidate-photos','archive/a6/t2.jpg',100,repeat('e',64),80,100,'ready'),
 ('a6000000-0000-4000-8000-000000010003','a6000000-0000-4000-8000-00000000d001','candidate_photo','p3.jpg','image/jpeg','eps-candidate-photos','archive/a6/p3.jpg',1000,repeat('f',64),800,1000,'ready'),
 ('a6000000-0000-4000-8000-000000010004','a6000000-0000-4000-8000-00000000d001','candidate_photo','t3.jpg','image/jpeg','eps-candidate-photos','archive/a6/t3.jpg',100,repeat('b',64),80,100,'ready');
insert into eps.candidate_photos(id,candidate_id,position,asset_id,thumb_asset_id,width,height,source_key) values
 ('a6000000-0000-4000-8000-000000020002','a6000000-0000-4000-8000-0000000e0002',1,'a6000000-0000-4000-8000-000000010001','a6000000-0000-4000-8000-000000010002',800,1000,'a6/p2'),
 ('a6000000-0000-4000-8000-000000020003','a6000000-0000-4000-8000-0000000e0003',1,'a6000000-0000-4000-8000-000000010003','a6000000-0000-4000-8000-000000010004',800,1000,'a6/p3');
insert into eps.workspace_candidates(id,workspace_id,candidate_id,selected_candidate_media_id,selected_frame_asset_ids,portrait_asset_id,portrait_source,portrait_crop,media_selection_state) values
 ('a6000000-0000-4000-8000-000000030001','a6000000-0000-4000-8000-00000000d001','a6000000-0000-4000-8000-0000000e0001','a6000000-0000-4000-8000-0000000b0001','{a6000000-0000-4000-8000-0000000f0001}','a6000000-0000-4000-8000-0000000f0001','frame',null,'pinned'),
 ('a6000000-0000-4000-8000-000000030002','a6000000-0000-4000-8000-00000000d001','a6000000-0000-4000-8000-0000000e0002',null,'{}','a6000000-0000-4000-8000-000000010001','photo','{"focal_x":0.3,"focal_y":0.25}','pinned'),
 ('a6000000-0000-4000-8000-000000030003','a6000000-0000-4000-8000-00000000d001','a6000000-0000-4000-8000-0000000e0003',null,'{}',null,null,null,'unset');
insert into eps.assignments(id,workspace_id,slot_id,workspace_candidate_id,position,shortlist_included,sort_order) values
 ('a6000000-0000-4000-8000-000000040001','a6000000-0000-4000-8000-00000000d001','a6000000-0000-4000-8000-0000000e0201','a6000000-0000-4000-8000-000000030001','main',true,0),
 ('a6000000-0000-4000-8000-000000040002','a6000000-0000-4000-8000-00000000d001','a6000000-0000-4000-8000-0000000e0201','a6000000-0000-4000-8000-000000030002','backup',true,1),
 ('a6000000-0000-4000-8000-000000040003','a6000000-0000-4000-8000-00000000d001','a6000000-0000-4000-8000-0000000e0201','a6000000-0000-4000-8000-000000030003','option',true,2);
set local session_replication_role=origin;

do $$
declare producer uuid:='a6000000-0000-4000-8000-0000000000a1';viewer uuid:='a6000000-0000-4000-8000-0000000000a2';ws uuid:='a6000000-0000-4000-8000-00000000d001';
 f1 uuid:='a6000000-0000-4000-8000-0000000f0001';p2 uuid:='a6000000-0000-4000-8000-000000010001';p3 uuid:='a6000000-0000-4000-8000-000000010003';
 r jsonb;job eps.jobs;lease jsonb;input jsonb;access jsonb;receipt jsonb;replay jsonb;event_id uuid;series jsonb;series142 jsonb;review jsonb;legacy jsonb;settings jsonb;n integer;pool jsonb;err text;
begin
 -- 1. Disabled until the worker release: a request queues nothing and says so; anon and non-writers are refused.
 r:=pg_temp.as_user(producer,format('select public.eps_request_portrait_framing(%L::uuid)',ws));
 perform pg_temp.ok('disabled_reports',r#>>'{data,enabled}'='false' and (r#>>'{data,portraits}')::int=2 and (r#>>'{data,pending}')::int=2 and (r#>>'{data,queued_jobs}')::int=0,r);
 perform pg_temp.ok('disabled_no_jobs',not exists(select 1 from eps.jobs where kind='portrait_framing'));
 perform pg_temp.ok('anon_refused',pg_temp.anon_error(format('select public.eps_request_portrait_framing(%L::uuid)',ws))<>'NO_ERROR');
 err:=pg_temp.user_error(viewer,format('select public.eps_request_portrait_framing(%L::uuid)',ws));
 perform pg_temp.ok('viewer_refused',err='ACCESS_DENIED',to_jsonb(err));
 perform pg_temp.ok('config_requires_image',(select count(*) from (select 1) x where exists(select 1 from eps.portrait_framing_config where id and not enabled)) =1);

 update eps.portrait_framing_config set enabled=true,native_image_id='sha256:'||repeat('9',64);

 -- 2. A project request queues one job for the two pinned portraits (frame + photo); a repeat queues nothing more.
 r:=pg_temp.as_user(producer,format('select public.eps_request_portrait_framing(%L::uuid)',ws));
 perform pg_temp.ok('request_queues',(r#>>'{data,queued_jobs}')::int=1 and (r#>>'{data,pending}')::int=2,r);
 select * into job from eps.jobs where kind='portrait_framing';
 perform pg_temp.ok('job_shape',job.stage='detect_subjects' and job.status='queued' and job.resource_id=ws and job.requested_by=producer
  and jsonb_array_length(job.input->'media')=2 and job.input#>>'{configuration,native_image_id}'='sha256:'||repeat('9',64)
  and exists(select 1 from eps.outbox_events o where o.job_id=job.id and o.stage='detect_subjects' and o.dispatch_generation=1),to_jsonb(job));
 r:=pg_temp.as_user(producer,format('select public.eps_request_portrait_framing(%L::uuid)',ws));
 perform pg_temp.ok('request_idempotent',(r#>>'{data,queued_jobs}')::int=0 and (select count(*) from eps.jobs where kind='portrait_framing')=1,r);

 -- 3. Pinning a new portrait asks for its geometry (trigger, as the acting user); the pin itself never fails because of it.
 pool:=pg_temp.as_user(producer,format('select public.eps_update_workspace_candidate(%L::uuid,%L::jsonb,%L)','a6000000-0000-4000-8000-000000030003',
  jsonb_build_object('row_version',(select row_version from eps.workspace_candidates where id='a6000000-0000-4000-8000-000000030003'),'portrait_asset_id',p3,'portrait_source','photo'),'a6-pin-key-00000001'));
 perform pg_temp.ok('pin_enqueues',(select count(*) from eps.jobs where kind='portrait_framing')=2
  and exists(select 1 from eps.jobs j where kind='portrait_framing' and j.input->'media'@>jsonb_build_array(jsonb_build_object('asset_id',p3))));

 -- 4. Worker path through the existing dispatchers: input, one-minute read grants for exactly the frozen images, result.
 lease:=pg_temp.claim(job.id);
 perform pg_temp.ok('claim',lease->>'already_completed'='false' and lease->>'lease_token'~'^[a-f0-9]{64}$',lease);
 input:=eps.get_specs_stage_input(job.id,(lease->>'attempt_id')::uuid,lease->>'lease_token');
 perform pg_temp.ok('input',input->>'stage'='detect_subjects' and jsonb_array_length(input->'media')=2 and input->'media'->0?'media_ref' and input#>>'{configuration,detector_version}'='portrait-subject.v1',input);
 access:=eps.get_job_asset_access(jsonb_build_object('job_id',job.id,'attempt_id',lease->>'attempt_id','lease_token',lease->>'lease_token','asset_id',f1));
 perform pg_temp.ok('asset_grant',access->>'asset_id'=f1::text and access->>'bucket'='eps-candidate-outputs' and access->>'grant_token'~'^[A-Za-z0-9_-]{43}$',access);
 begin perform eps.get_job_asset_access(jsonb_build_object('job_id',job.id,'attempt_id',lease->>'attempt_id','lease_token',lease->>'lease_token','asset_id',p3));err:='NO_ERROR';
 exception when others then err:=sqlerrm;end;
 perform pg_temp.ok('grant_only_frozen',err<>'NO_ERROR',to_jsonb(err));
 perform set_config('request.headers',jsonb_build_object('x-eps-asset-grant',access->>'grant_token')::text,true);
 perform pg_temp.ok('storage_grant_live',eps.framing_capability_allowed('eps-candidate-outputs','frames/a6/f1.jpg','read') and not eps.framing_capability_allowed('eps-candidate-outputs','frames/a6/other.jpg','read'));
 perform set_config('request.headers','',true);
 -- An invalid result (eyes of the wrong shape) is refused and stores nothing.
 receipt:=pg_temp.event(job.id,lease,'succeeded',jsonb_set(pg_temp.result(input),'{media,0,eyes}','[[1,2,3]]'));
 select * into job from eps.jobs where id=job.id;
 perform pg_temp.ok('invalid_result_refused',job.status='failed' and job.error->>'code'='RESULT_INVALID' and not exists(select 1 from eps.portrait_subjects),to_jsonb(job.error));

 -- Second job (the pinned P3 photo) succeeds; P3 is faceless. A replayed event is a duplicate, never applied twice.
 select * into job from eps.jobs where kind='portrait_framing' and status='queued';
 lease:=pg_temp.claim(job.id);input:=eps.get_specs_stage_input(job.id,(lease->>'attempt_id')::uuid,lease->>'lease_token');
 event_id:=gen_random_uuid();
 receipt:=pg_temp.event(job.id,lease,'succeeded',pg_temp.result(input,array[p3]),null,1,event_id);
 replay:=pg_temp.event(job.id,lease,'succeeded',pg_temp.result(input,array[p3]),null,1,event_id);
 select * into job from eps.jobs where id=job.id;
 perform pg_temp.ok('result_applied',job.status='succeeded' and receipt->>'applied'='true' and replay->>'duplicate'='true'
  and exists(select 1 from eps.portrait_subjects where asset_id=p3 and status='none' and face is null and faces=0),jsonb_build_object('receipt',receipt,'replay',replay,'job',to_jsonb(job)));

 -- 5. The failed job's images are retried by a later request only after an hour; force that window and run it.
 update eps.jobs set updated_at=clock_timestamp()-interval '2 hours' where kind='portrait_framing' and status='failed';
 r:=pg_temp.as_user(producer,format('select public.eps_request_portrait_framing(%L::uuid)',ws));
 perform pg_temp.ok('retry_after_failure',(r#>>'{data,queued_jobs}')::int=1,r);
 select * into job from eps.jobs where kind='portrait_framing' and status='queued';
 lease:=pg_temp.claim(job.id);input:=eps.get_specs_stage_input(job.id,(lease->>'attempt_id')::uuid,lease->>'lease_token');
 receipt:=pg_temp.event(job.id,lease,'succeeded',pg_temp.result(input));
 perform pg_temp.ok('subjects_stored',(select count(*) from eps.portrait_subjects where status='found')=2
  and (select face from eps.portrait_subjects where asset_id=f1)=array[416,112,90,195] and (select eyes from eps.portrait_subjects where asset_id=f1)=array[437,183,475,182]);
 r:=pg_temp.as_user(producer,format('select public.eps_request_portrait_framing(%L::uuid)',ws));
 perform pg_temp.ok('request_counts',(r#>>'{data,framed}')::int=2 and (r#>>'{data,no_face}')::int=1 and (r#>>'{data,pending}')::int=0 and (r#>>'{data,portraits}')::int=3,r);
 perform pg_temp.ok('request_subjects',jsonb_array_length(r#>'{data,subjects}')=3
  and r#>'{data,subjects}'@>jsonb_build_array(jsonb_build_object('asset_id',f1,'status','found','width',800,'height',480,'face',jsonb_build_array(416,112,90,195),'eyes',jsonb_build_array(jsonb_build_array(437,183),jsonb_build_array(475,182))))
  and r#>'{data,subjects}'@>jsonb_build_array(jsonb_build_object('asset_id',p3,'status','none','face',null,'eyes',null)),r#>'{data,subjects}');

 -- 6. Template 1.4.3 is admitted by Settings and series; 1.4.3 portraits carry their framing; 1.4.2 keeps its shape.
 settings:=pg_temp.as_user(producer,'select public.eps_get_settings()');
 settings:=pg_temp.as_user(producer,format('select public.eps_update_settings(%L::jsonb,%L)',jsonb_build_object('row_version',(settings->>'row_version')::bigint,'template_version','1.4.3','default_audience_preset_id','a6000000-0000-4000-8000-0000000a1c01'),'a6-settings-key-000001'));
 series:=pg_temp.as_user(producer,format('select public.eps_create_presentation_series(%L::jsonb,%L)',jsonb_build_object('workspace_id',ws,'output_type','shortlist'),'a6-series-key-0000001'));
 perform pg_temp.ok('series_1_4_3',series->>'template_version'='1.4.3',series);
 review:=pg_temp.as_user(producer,format('select public.eps_get_workspace_review(%L::uuid,%L::uuid,null)',ws,series->>'id'));
 perform pg_temp.ok('portrait_auto',review#>'{presentation,slides,0,portrait}'=jsonb_build_object('asset_id',f1,'source','frame','width',800,'height',480,'sha256',repeat('c',64),'focal',jsonb_build_array(500,400),
  'framing','auto','subject',jsonb_build_object('face',jsonb_build_array(416,112,90,195),'eyes',jsonb_build_array(jsonb_build_array(437,183),jsonb_build_array(475,182)))),review#>'{presentation,slides,0,portrait}');
 perform pg_temp.ok('portrait_manual_focus',review#>'{presentation,slides,1,portrait}'@>jsonb_build_object('framing','manual','zoom',1000,'focal',jsonb_build_array(300,250))
  and not review#>'{presentation,slides,1,portrait}'?'subject',review#>'{presentation,slides,1,portrait}');
 perform pg_temp.ok('portrait_no_face',review#>>'{presentation,slides,2,portrait,framing}'='no_face'
  and exists(select 1 from jsonb_array_elements(review->'issues') i where i->>'code'='PORTRAIT_NO_FACE' and i->>'severity'='warning'),review->'issues');
 -- A chosen crop with zoom (1-4) is stored and captured; zoom outside 1-4 or any other key is refused.
 pool:=pg_temp.as_user(producer,format('select public.eps_update_workspace_candidate(%L::uuid,%L::jsonb,%L)','a6000000-0000-4000-8000-000000030001',
  jsonb_build_object('row_version',(select row_version from eps.workspace_candidates where id='a6000000-0000-4000-8000-000000030001'),'portrait_crop',jsonb_build_object('focal_x',0.45,'focal_y',0.2,'zoom',1.5)),'a6-crop-key-00000001'));
 err:=pg_temp.user_error(producer,format('select public.eps_update_workspace_candidate(%L::uuid,%L::jsonb,%L)','a6000000-0000-4000-8000-000000030001',
  jsonb_build_object('row_version',(select row_version from eps.workspace_candidates where id='a6000000-0000-4000-8000-000000030001'),'portrait_crop',jsonb_build_object('focal_x',0.45,'focal_y',0.2,'zoom',5)),'a6-crop-key-00000002'));
 perform pg_temp.ok('zoom_bounds',err<>'NO_ERROR' and (select portrait_crop from eps.workspace_candidates where id='a6000000-0000-4000-8000-000000030001')=jsonb_build_object('focal_x',0.45,'focal_y',0.2,'zoom',1.5),to_jsonb(err));
 review:=pg_temp.as_user(producer,format('select public.eps_get_workspace_review(%L::uuid,%L::uuid,null)',ws,series->>'id'));
 perform pg_temp.ok('portrait_manual_zoom',review#>'{presentation,slides,0,portrait}'@>jsonb_build_object('framing','manual','zoom',1500,'focal',jsonb_build_array(450,200)),review#>'{presentation,slides,0,portrait}');
 -- Pending detection is drawn with the default crop and says so.
 delete from eps.portrait_subjects where asset_id=p2;
 update eps.workspace_candidates set portrait_crop=null where id='a6000000-0000-4000-8000-000000030002';
 review:=pg_temp.as_user(producer,format('select public.eps_get_workspace_review(%L::uuid,%L::uuid,null)',ws,series->>'id'));
 perform pg_temp.ok('portrait_pending',review#>>'{presentation,slides,1,portrait,framing}'='pending'
  and exists(select 1 from jsonb_array_elements(review->'issues') i where i->>'code'='PORTRAIT_FRAMING_PENDING' and i->>'severity'='warning'),review->'issues');
 -- A 1.4.2 series of the same project captures exactly the pre-m29 portrait shape and no framing warning.
 settings:=pg_temp.as_user(producer,'select public.eps_get_settings()');
 settings:=pg_temp.as_user(producer,format('select public.eps_update_settings(%L::jsonb,%L)',jsonb_build_object('row_version',(settings->>'row_version')::bigint,'template_version','1.4.2'),'a6-settings-key-000002'));
 series142:=pg_temp.as_user(producer,format('select public.eps_create_presentation_series(%L::jsonb,%L)',jsonb_build_object('workspace_id',ws,'output_type','selection'),'a6-series-key-0000002'));
 legacy:=pg_temp.as_user(producer,format('select public.eps_get_workspace_review(%L::uuid,%L::uuid,null)',ws,series142->>'id'));
 perform pg_temp.ok('older_shape_unchanged',legacy#>>'{template,version}'='1.4.2'
  and not exists(select 1 from jsonb_array_elements(legacy#>'{presentation,slides}') s where s->'portrait'?'framing' or s->'portrait'?'zoom' or s->'portrait'?'subject')
  and not exists(select 1 from jsonb_array_elements(legacy->'issues') i where i->>'code' in('PORTRAIT_FRAMING_PENDING','PORTRAIT_NO_FACE')),legacy#>'{presentation,slides}');

 -- 7. Recovery: an expired framing lease is re-queued by the shared recovery port.
 r:=pg_temp.as_user(producer,format('select public.eps_request_portrait_framing(%L::uuid)',ws));
 select * into job from eps.jobs where kind='portrait_framing' and status='queued' order by created_at desc limit 1;
 lease:=pg_temp.claim(job.id);
 update eps.jobs set lease_expires_at=clock_timestamp()-interval '1 second' where id=job.id;
 perform eps.recover_job_stages(10);
 select * into job from eps.jobs where id=job.id;
 perform pg_temp.ok('recovery',job.status='queued' and job.dispatch_generation=2 and job.error->>'code'='LEASE_EXPIRED',to_jsonb(job));
 -- An image that changes after queueing makes the job wait for input instead of running on stale bytes.
 update eps.media_assets set sha256=repeat('7',64) where id=(job.input#>>'{media,0,asset_id}')::uuid;
 update eps.jobs set available_at=clock_timestamp() where id=job.id;
 begin perform pg_temp.claim(job.id);err:='NO_ERROR';exception when others then err:=sqlerrm;end;
 perform pg_temp.ok('input_changed',err like '%INPUT_CHANGED%',to_jsonb(err));
end$$;

-- 8. Rights: nothing new is executable by PUBLIC; the request is for signed-in users; the kernel only via dispatchers.
select pg_temp.ok('rights',not has_function_privilege('public','public.eps_request_portrait_framing(uuid)','EXECUTE')
 and has_function_privilege('authenticated','public.eps_request_portrait_framing(uuid)','EXECUTE')
 and not has_function_privilege('authenticated','eps.claim_framing_job_stage(jsonb)','EXECUTE')
 and not has_function_privilege('authenticated','eps.framing_enqueue(uuid,uuid,uuid[])','EXECUTE')
 and not has_function_privilege('authenticated','eps.framing_portrait(uuid,jsonb)','EXECUTE')
 and not has_table_privilege('authenticated','eps.portrait_subjects','SELECT'));

select json_build_object('result','passed','checks',(select json_agg(key order by key) from a6_result))::text;
rollback;

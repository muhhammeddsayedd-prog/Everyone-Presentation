-- Cycle 10 (m32) appearance suggestions after each scan. Disposable replica only; synthetic metadata, no bytes or providers; rolled back.
-- Reuses the cycle 7 A1 upload driver; then the trigger for a person with a ready photo.
\set ON_ERROR_STOP on
begin;
set local search_path='';
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
-- The replica image's extensions schema lacks the canonical USAGE grant for the stage owners (rolled back).
grant usage on schema extensions to eps_candidate_stage_owner,eps_candidate_assets_owner,eps_jobs_owner;
insert into auth.users(id,instance_id,aud,role,email) values('c1b00000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c10v@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c1b00000-0000-4000-8000-0000000000a1',capability from unnest(array['projects.read','workspaces.read','workspaces.write','cast.read','cast.write','cast.upload']) capability;
insert into public.projects(id,name) values('c1b00000-0000-4000-8000-00000000c001','C10 video project');
insert into public.project_memberships(project_id,principal_id,can_write) values('c1b00000-0000-4000-8000-00000000c001','c1b00000-0000-4000-8000-0000000000a1',true);
insert into eps.workspaces(id,project_id) values('c1b00000-0000-4000-8000-00000000d001','c1b00000-0000-4000-8000-00000000c001');
insert into eps.candidate_asset_config(id,enabled,transcription_model,extraction_model,profile_extraction_version) values(true,true,'synthetic-transcription-model','synthetic-extraction-model','1.0')
 on conflict (id) do update set enabled=true,transcription_model=excluded.transcription_model,extraction_model=excluded.extraction_model,english_transcript_version=null,profile_extraction_version='1.0';
create function pg_temp.c10v_claim(job uuid) returns jsonb language plpgsql as $$declare item eps.jobs;begin
 select * into strict item from eps.jobs where id=job;
 return eps.claim_job_stage(jsonb_build_object('job_id',item.id,'stage',item.stage,'input_hash',item.input_hash));
end $$;
create function pg_temp.c10v_event(lease jsonb,payload jsonb,schema_name text) returns jsonb language sql as $$
 select jsonb_build_object('event_id',gen_random_uuid(),'job_id',lease->'job_id','attempt_id',lease->'attempt_id','lease_token',lease->'lease_token',
  'stage',lease->'stage','sequence',1,'event_type','succeeded','input_hash',lease#>'{input,input_hash}','result',payload,'result_schema',schema_name)
$$;
-- Controlled provider results: a silent video with no usable frames (manual profile path).
create function pg_temp.c10v_process(job uuid) returns jsonb language plpgsql as $$
declare lease jsonb;receipt jsonb;asset uuid;apply_event jsonb;begin
 select input_asset_id into asset from eps.jobs where id=job;
 lease:=pg_temp.c10v_claim(job);receipt:=eps.record_job_event(pg_temp.c10v_event(lease,jsonb_build_object('source_asset_id',asset,'source_sha256',repeat('a',64),'probe',jsonb_build_object('duration_ms',1000,'width',640,'height',480,'rotation_degrees',0,'frame_rate',25,'video_codec','h264','audio_codec',null,'has_audio',false,'container','mp4','source_start_ms',0),
  'audio_chunks','[]'::jsonb,'sampled_frames','[]'::jsonb,'warnings','["NO_AUDIO"]'::jsonb,'implementation_version','video-preparation.v1','ffmpeg_version','synthetic-sql-metadata-fixture'),'media-preparation.v1'));
 if receipt->>'job_status'<>'queued' then raise exception 'C10V_FAIL prepare %',receipt;end if;
 lease:=pg_temp.c10v_claim(job);receipt:=eps.record_job_event(pg_temp.c10v_event(lease,jsonb_build_object('source_asset_id',asset,'transcript_asset',null,'original_transcript',null,'languages','[]'::jsonb,'segment_count',0,'timestamp_precision','chunk','missing_transcript_reason','NO_INTELLIGIBLE_AUDIO','provider_metadata','[]'::jsonb),'candidate-transcript-stage.v1'));
 if receipt->>'job_status'<>'queued' then raise exception 'C10V_FAIL transcribe %',receipt;end if;
 lease:=pg_temp.c10v_claim(job);receipt:=eps.record_job_event(pg_temp.c10v_event(lease,jsonb_build_object('source_asset_id',asset,'result',null,'manual_profile_required',true,'provider_metadata',null)||coalesce(nullif(current_setting('c10v.profile',true),''),'{"profile_extraction":{"status":"not_provided","result":null,"metadata":null,"failure_code":null}}')::jsonb,'candidate-extraction-stage.v1'));
 if receipt->>'job_status'<>'queued' then raise exception 'C10V_FAIL extract %',receipt;end if;
 lease:=pg_temp.c10v_claim(job);receipt:=eps.record_job_event(pg_temp.c10v_event(lease,jsonb_build_object('schema_version','1.0','source_asset_id',asset,'selected_frames','[]'::jsonb,'insufficient_frames_reason','No real source frames were prepared; manual material selection remains available.','selection_method','no_frames','metadata',null),'frame-selection-stage.v1'));
 if receipt->>'job_status'<>'queued' then raise exception 'C10V_FAIL select % %',receipt,(select error from eps.jobs where id=job);end if;
 lease:=pg_temp.c10v_claim(job);apply_event:=pg_temp.c10v_event(lease,jsonb_build_object('source_asset_id',asset),'candidate-application.v1');
 receipt:=eps.record_job_event(apply_event);
 if receipt->>'job_status'<>'succeeded' then raise exception 'C10V_FAIL apply %',receipt;end if;
 -- A duplicate callback (worker retry after an uncertain acknowledgement) is inert.
 receipt:=eps.record_job_event(apply_event);
 if receipt->'duplicate'<>'true'::jsonb then raise exception 'C10V_FAIL duplicate apply %',receipt;end if;
 return apply_event;
end $$;


create temp table c10a_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C10A_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c10a_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
update eps.appearance_config set enabled=true,model='synthetic-appearance-model',input_usd_per_mtok=1,output_usd_per_mtok=4,on_upload=true where id;

-- Part 1: a real upload journey starts suggestions for the new person (no frames here, so the item is skipped, not failed).
select set_config('request.jwt.claim.sub','c1b00000-0000-4000-8000-0000000000a1',true),set_config('request.jwt.claims','{"sub":"c1b00000-0000-4000-8000-0000000000a1","role":"authenticated","is_anonymous":false}',true);
set local role authenticated;
do $$declare reservation jsonb;completion jsonb;begin
 reservation:=public.eps_reserve_candidate_upload('{"workspace_id":"c1b00000-0000-4000-8000-00000000d001","purpose":"candidate_video","filename":"look.mp4","mime_type":"video/mp4","size_bytes":1000,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}','c10a-reserve-000001');
 completion:=public.eps_complete_candidate_upload((reservation->>'upload_id')::uuid,'{"actual_size_bytes":1000,"start_processing":true}','c10a-complete-00001');
 perform set_config('c10v.job',completion->>'processing_job_id',true);
end $$;
reset role;
select pg_temp.c10v_process(current_setting('c10v.job')::uuid) is not null;
do $$declare job eps.jobs;b eps.enrichment_batches;item eps.enrichment_batch_items;begin
 select * into job from eps.jobs where id=current_setting('c10v.job')::uuid;
 select * into b from eps.enrichment_batches where idempotency_key='upload:'||job.id;
 perform pg_temp.ok('batch_created',b.id is not null and b.requested_by=job.requested_by and b.workspace_id=job.workspace_id and b.item_limit=1 and b.spend_cap_cents=1000000,to_jsonb(b));
 select * into item from eps.enrichment_batch_items where batch_id=b.id;
 perform pg_temp.ok('item_for_new_person',item.candidate_id=(select candidate_id from eps.candidate_media where source_job_id=job.id) and item.status='skipped' and item.error_code='NO_READY_MEDIA',to_jsonb(item));
 perform pg_temp.ok('replayed_apply_one_batch',(select count(*) from eps.enrichment_batches where scope->>'scan_job_id'=job.id::text)=1);
 perform pg_temp.ok('scan_succeeded',job.status='succeeded',to_jsonb(job.status));
end $$;

-- Part 2: a person with a ready photo gets a queued appearance job through the m20 kernel; off means nothing.
set local session_replication_role=replica;
insert into eps.candidates(id,casting_id,facts,source_kind,created_by)values('c1b00000-0000-4000-8000-0000000000c9','C10A-PHOTO',jsonb_build_object('name','Synthetic Photo','casting_id','C10A-PHOTO',
 'age_or_range',null,'stated_gender',null,'height_measurements',null,'languages','[]'::jsonb,'accents','[]'::jsonb,'skills_experience',null,'city',null,'previous_projects_roles',null,'classification',null),
 'archive','c1b00000-0000-4000-8000-0000000000a1');
insert into eps.media_assets(id,purpose,filename,bucket,object_key,mime_type,size_bytes,sha256,width,height,status,origin_workspace_id)
select ('c1b00000-0000-4000-8000-0000000001'||k)::uuid,'candidate_photo',k||'.jpg','eps-candidate-photos','archive/c10a-'||k||'.jpg','image/jpeg',1000,repeat(k,32),400,500,'ready','c1b00000-0000-4000-8000-00000000d001'
from unnest(array['11','12']) k;
insert into eps.candidate_photos(id,candidate_id,position,asset_id,thumb_asset_id,width,height,source_key)values
 ('c1b00000-0000-4000-8000-000000000211','c1b00000-0000-4000-8000-0000000000c9',1,'c1b00000-0000-4000-8000-000000000111','c1b00000-0000-4000-8000-000000000112',400,500,'syn/c10a');
set local session_replication_role=origin;
do $$declare job eps.jobs;b eps.enrichment_batches;item eps.enrichment_batch_items;work eps.jobs;begin
 select * into job from eps.jobs where id=current_setting('c10v.job')::uuid;
 job.id:='c1b00000-0000-4000-8000-00000000e001';
 perform eps.appearance_on_scan(job,'c1b00000-0000-4000-8000-0000000000c9');
 perform eps.appearance_on_scan(job,'c1b00000-0000-4000-8000-0000000000c9');
 select * into b from eps.enrichment_batches where idempotency_key='upload:c1b00000-0000-4000-8000-00000000e001';
 select * into item from eps.enrichment_batch_items where batch_id=b.id;
 perform pg_temp.ok('photo_item_queued',item.status='queued' and item.job_id is not null,to_jsonb(item));
 select * into work from eps.jobs where id=item.job_id;
 perform pg_temp.ok('appearance_job',work.kind='candidate_appearance' and work.stage='analyze_appearance' and work.status='queued' and work.resource_id='c1b00000-0000-4000-8000-0000000000c9'
  and jsonb_array_length(work.input->'media')=1,to_jsonb(work));
 perform pg_temp.ok('outbox_event',exists(select 1 from eps.outbox_events where job_id=work.id and stage='analyze_appearance'));
 perform pg_temp.ok('idempotent_per_scan',(select count(*) from eps.enrichment_batches where idempotency_key='upload:c1b00000-0000-4000-8000-00000000e001')=1);
 update eps.appearance_config set on_upload=false where id;
 job.id:='c1b00000-0000-4000-8000-00000000e002';
 perform eps.appearance_on_scan(job,'c1b00000-0000-4000-8000-0000000000c9');
 perform pg_temp.ok('off_means_nothing',not exists(select 1 from eps.enrichment_batches where idempotency_key='upload:c1b00000-0000-4000-8000-00000000e002'));
 perform pg_temp.ok('apply_patched',(select prosrc like '%perform eps.appearance_on_scan(job,candidate_id);%' and pg_get_userbyid(proowner)='eps_candidate_apply_owner'
  from pg_proc where oid='eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)'::regprocedure));
 perform pg_temp.ok('no_public_execute',not has_function_privilege('public','eps.appearance_on_scan(eps.jobs,uuid)','execute')
  and not has_function_privilege('authenticated','eps.appearance_on_scan(eps.jobs,uuid)','execute'));
end $$;
select json_build_object('result','passed','checks',(select count(*) from c10a_result))::text;
rollback;

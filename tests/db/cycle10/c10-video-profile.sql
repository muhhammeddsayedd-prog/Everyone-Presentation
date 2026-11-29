-- Cycle 10 (m29) stated profile values from video. Disposable replica only; synthetic metadata, no bytes or providers; rolled back.
-- Part 1 reuses the cycle 7 A1 upload driver with profile_extraction_version on; part 2 checks the validator and recorder.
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


create temp table c10v_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C10V_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c10v_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;

-- Part 1: the real upload journey with the profile version on.
select set_config('request.jwt.claim.sub','c1b00000-0000-4000-8000-0000000000a1',true),set_config('request.jwt.claims','{"sub":"c1b00000-0000-4000-8000-0000000000a1","role":"authenticated","is_anonymous":false}',true);
set local role authenticated;
do $$declare reservation jsonb;completion jsonb;begin
 reservation:=public.eps_reserve_candidate_upload('{"workspace_id":"c1b00000-0000-4000-8000-00000000d001","purpose":"candidate_video","filename":"stated.mp4","mime_type":"video/mp4","size_bytes":1000,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}','c10v-reserve-000001');
 completion:=public.eps_complete_candidate_upload((reservation->>'upload_id')::uuid,'{"actual_size_bytes":1000,"start_processing":true}','c10v-complete-00001');
 perform set_config('c10v.job',completion->>'processing_job_id',true);
end $$;
reset role;
do $$declare job eps.jobs;begin
 select * into job from eps.jobs where id=current_setting('c10v.job')::uuid;
 perform pg_temp.ok('frozen_config',job.input#>>'{configuration,profile_extraction_version}'='1.0',job.input->'configuration');
end $$;
-- While the version is configured, an extraction result without the profile block is refused (the whole run rolls back).
do $$declare e text;begin
 perform set_config('c10v.profile','{}',true);
 begin perform pg_temp.c10v_process(current_setting('c10v.job')::uuid);e:='NO_ERROR';exception when others then e:=sqlerrm;end;
 perform pg_temp.ok('missing_block_refused',e like '%C10V_FAIL extract%',to_jsonb(e));
 perform set_config('c10v.profile','',true);
end $$;
select pg_temp.c10v_process(current_setting('c10v.job')::uuid) is not null;
do $$declare media eps.candidate_media;begin
 select * into media from eps.candidate_media where source_job_id=current_setting('c10v.job')::uuid;
 perform pg_temp.ok('scan_applied',media.id is not null);
 perform pg_temp.ok('duration_recorded',media.duration_ms=1000,to_jsonb(media.duration_ms));
end $$;

-- Part 2: validator and recorder with a synthetic transcript carrying stated values.
do $t$declare job eps.jobs;original jsonb;candidate uuid;media uuid;good jsonb;bad jsonb;e text;p jsonb;begin
 select * into job from eps.jobs where id=current_setting('c10v.job')::uuid;
 select m.candidate_id,m.id into candidate,media from eps.candidate_media m where m.source_job_id=job.id;
 original:=jsonb_build_object('source_asset_id',job.input_asset_id,'original_text','x','segments',jsonb_build_array(
  jsonb_build_object('index',0,'start_ms',0,'end_ms',1000,'text','I am 178 centimetres tall and my shoe size is 43.'),
  jsonb_build_object('index',1,'start_ms',900,'end_ms',2000,'text','I speak Najdi and I can travel.')));
 good:=jsonb_build_object('profile_extraction',jsonb_build_object('status','available','metadata',jsonb_build_object('provider','openai','sdk_version','7.45.1','prompt_version','candidate_profile_v1',
   'requested_model',job.input#>>'{configuration,extraction_model}','input_sha256',job.input_hash),
  'result',jsonb_build_object('schema_version','1.0','source_asset_id',job.input_asset_id,'uncertainties','[]'::jsonb,'values',jsonb_build_array(
   jsonb_build_object('key','height_cm','value',178,'raw','178 centimetres','segment_index',0,'quote','I am 178 centimetres tall'),
   jsonb_build_object('key','shoe_size','value',jsonb_build_object('system','eu','value',43),'raw','43','segment_index',0,'quote','my shoe size is 43'),
   jsonb_build_object('key','dialects','value','["najdi"]'::jsonb,'raw','Najdi','segment_index',1,'quote','I speak Najdi'),
   jsonb_build_object('key','will_travel','value',true,'raw','I can travel','segment_index',1,'quote','I can travel')))));
 perform eps.validate_candidate_profile_extraction(job,good,original);
 perform pg_temp.ok('valid_accepted',true);
 foreach bad in array array[
  jsonb_set(good,'{profile_extraction,result,values,0,quote}','"I am 190 centimetres tall"'),
  jsonb_set(good,'{profile_extraction,result,values,0,raw}','"190 centimetres"'),
  jsonb_set(good,'{profile_extraction,result,values,0,value}','400'),
  jsonb_set(good,'{profile_extraction,result,values,0,key}','"skin_tone"'),
  jsonb_set(good,'{profile_extraction,metadata,requested_model}','"another-model"'),
  jsonb_set(good,'{profile_extraction,status}','"unavailable"'),
  jsonb_set(good,'{profile_extraction,result,values,1,segment_index}','9'),
  '{}'::jsonb] loop
  begin perform eps.validate_candidate_profile_extraction(job,bad,original);e:='NO_ERROR';exception when others then e:=sqlerrm;end;
  perform pg_temp.ok('invalid_'||md5(bad::text),e<>'NO_ERROR',to_jsonb(e));
 end loop;
 begin perform eps.validate_candidate_profile_extraction(job,'{"profile_extraction":{"status":"unavailable","result":null,"metadata":null,"failure_code":"OPENAI_RATE_LIMITED"}}',original);e:='NO_ERROR';
 exception when others then e:=sqlerrm;end;
 perform pg_temp.ok('unavailable_accepted',e='NO_ERROR',to_jsonb(e));
 -- Recorder: video rows with quote evidence; a staff entry is kept and still wins.
 insert into eps.candidate_profiles(candidate_id) values(candidate) on conflict do nothing;
 insert into eps.candidate_profile_values(candidate_id,field_key,source,value,set_by) values(candidate,'shoe_size','staff','{"system":"eu","value":44}','c1b00000-0000-4000-8000-0000000000a1');
 perform eps.profile_record_scan(candidate,media,job.id,good->'profile_extraction',null);
 perform pg_temp.ok('video_rows',(select count(*) from eps.candidate_profile_values where candidate_id=candidate and source='video')=4);
 perform pg_temp.ok('video_evidence',(select evidence->>'quote'='I am 178 centimetres tall' and evidence->>'candidate_media_id'=media::text and as_of=current_date and job_id=job.id
  from eps.candidate_profile_values where candidate_id=candidate and field_key='height_cm' and source='video'));
 p:=eps.profile_effective_values(candidate);
 perform pg_temp.ok('stated_values_effective',p->'height_cm'='178'::jsonb and p->'dialects'='["najdi"]'::jsonb and p->'will_travel'='true'::jsonb,p);
 perform pg_temp.ok('staff_still_wins',p->'shoe_size'='{"system":"eu","value":44}'::jsonb,p);
 perform pg_temp.ok('staff_row_untouched',(select value from eps.candidate_profile_values where candidate_id=candidate and field_key='shoe_size' and source='staff')='{"system":"eu","value":44}'::jsonb);
 perform pg_temp.ok('facet_from_video',(select 'dialects:najdi'=any(facet_keys) from eps.candidate_search_projection where candidate_id=candidate));
 perform eps.profile_record_scan(candidate,media,job.id,'{"status":"unavailable","result":null,"metadata":null,"failure_code":"X_Y"}',null);
 perform pg_temp.ok('unavailable_writes_nothing',(select count(*) from eps.candidate_profile_values where candidate_id=candidate and source='video')=4);
 perform pg_temp.ok('no_public_execute',not has_function_privilege('public','eps.profile_record_scan(uuid,uuid,uuid,jsonb,bigint)','execute')
  and not has_function_privilege('authenticated','eps.validate_candidate_profile_extraction(eps.jobs,jsonb,jsonb)','execute'));
end$t$;
select json_build_object('result','passed','checks',(select count(*) from c10v_result))::text;
rollback;

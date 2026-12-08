-- Package J: background "Auto" frames. Run after tests/db/m03-frame-fixture.sql in one transaction that is rolled back:
--   begin; \i m03-frame-fixture.sql; \i cycle14/wpj-auto-frames.sql; rollback;
-- Synthetic metadata only (no real bytes, images or native runs). The fixture leaves a queued manual frame job
-- (timestamps 1000 and 4500) and one existing frame at 500 ms.
set local role postgres;
create function pg_temp.wpj_assert(value boolean,label text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'WPJ_ASSERTION: %',label;end if;raise notice 'ok - %',label;end $$;
create function pg_temp.wpj_as(principal text) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claim.sub',principal,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',principal,'role','authenticated')::text,true);
end $$;
create function pg_temp.wpj_request(principal text) returns jsonb language plpgsql as $$declare result jsonb;begin
 perform pg_temp.wpj_as(principal);execute 'set local role authenticated';
 result:=public.eps_request_auto_frames('7f3f0000-0000-4000-8000-000000000001');execute 'set local role postgres';return result;
end $$;
create function pg_temp.wpj_claim(p_job uuid,p_key text) returns jsonb language plpgsql as $$declare job eps.jobs;lease jsonb;begin
 select * into strict job from eps.jobs where id=p_job;execute 'set local role eps_jobs_executor';
 lease:=eps.claim_job_stage_replay(jsonb_build_object('job_id',job.id,'stage',job.stage,'input_hash',job.input_hash),p_key,'synthetic-frame-key',repeat('f',64));
 execute 'set local role postgres';return lease;
end $$;
create function pg_temp.wpj_event(lease jsonb,kind text,payload jsonb default null,schema_name text default null,seq integer default 1) returns jsonb language sql as $$
 select jsonb_build_object('event_id',gen_random_uuid(),'job_id',lease->'job_id','attempt_id',lease->'attempt_id','lease_token',lease->'lease_token',
  'stage',lease->'stage','sequence',seq,'event_type',kind,'input_hash',lease#>'{input,input_hash}')
 ||case when payload is null then '{}'::jsonb else jsonb_build_object('result',payload,'result_schema',schema_name) end
$$;
create function pg_temp.wpj_send(event jsonb) returns jsonb language plpgsql as $$declare receipt jsonb;begin
 execute 'set local role eps_jobs_executor';receipt:=eps.record_job_event(event);execute 'set local role postgres';return receipt;
end $$;
create function pg_temp.wpj_reserve(lease jsonb,output_name text,offset_ms bigint) returns jsonb language plpgsql as $$declare reserved jsonb;begin
 execute 'set local role eps_specs_assets_executor';
 reserved:=eps.reserve_job_output(jsonb_build_object('job_id',lease->'job_id','attempt_id',lease->'attempt_id','lease_token',lease->'lease_token',
  'asset_kind','candidate_frame','output_key',output_name,'filename',replace(output_name,'_','-')||'.jpg','mime_type','image/jpeg','expected_size_bytes',1000,
  'parent_asset_id','7f4f0000-0000-4000-8000-000000000001','time_offset_ms',offset_ms));
 execute 'set local role postgres';return reserved;
end $$;
create function pg_temp.wpj_output(lease jsonb,output_name text,offset_ms bigint,digest text) returns jsonb language plpgsql as $$declare reserved jsonb;completed jsonb;begin
 reserved:=pg_temp.wpj_reserve(lease,output_name,offset_ms);execute 'set local role eps_specs_assets_executor';
 completed:=eps.complete_job_output(jsonb_build_object('job_id',lease->'job_id','attempt_id',lease->'attempt_id','lease_token',lease->'lease_token','asset_id',reserved#>'{asset,id}',
  'sha256',digest,'actual_size_bytes',1000,'width',320,'height',240,'duration_ms',null));
 execute 'set local role postgres';
 return jsonb_build_object('asset_id',completed->'id','sha256',completed->'sha256','size_bytes',completed->'size_bytes','mime_type',completed->'mime_type',
  'source_asset_id','7f4f0000-0000-4000-8000-000000000001','timestamp_ms',offset_ms,'width',320,'height',240,'quality_flags','[]'::jsonb);
end $$;
create function pg_temp.wpj_payload(frames jsonb,considered integer,faces integer) returns jsonb language sql as $$
 select jsonb_build_object('source_asset_id','7f4f0000-0000-4000-8000-000000000001','source_sha256',repeat('a',64),'frames',frames,'considered_count',considered,'face_count',faces,
  'warnings','[]'::jsonb,'implementation_version','frame-auto.v1','native_image_id','sha256:'||repeat('e',64),'ffmpeg_version','synthetic-sql-metadata-fixture',
  'display_geometry',jsonb_build_object('sample_aspect_ratio',jsonb_build_object('numerator',1,'denominator',1),'display_aspect_ratio',jsonb_build_object('numerator',4,'denominator',3),'width',320,'height',240))
$$;

-- A second person who may only read the library, and one who may not.
insert into auth.users(id,is_anonymous,deleted_at,banned_until) values('7f1f0000-0000-4000-8000-000000000002',false,null,null),('7f1f0000-0000-4000-8000-000000000003',false,null,null);
insert into public.app_capability_grants(principal_id,capability) values('7f1f0000-0000-4000-8000-000000000002','cast.read');

do $wpj$
declare uploader text:='7f1f0000-0000-4000-8000-000000000001';reader text:='7f1f0000-0000-4000-8000-000000000002';outsider text:='7f1f0000-0000-4000-8000-000000000003';
 first jsonb;again jsonb;seen jsonb;auto_job uuid;job eps.jobs;lease jsonb;input_value jsonb;frames jsonb;receipt jsonb;manual uuid:=current_setting('eps.frame.fixture.job')::uuid;
 version_before bigint;dto jsonb;outcome jsonb;begin

 -- Request: one job per tape, whoever asks; only its starter gets the job id.
 first:=pg_temp.wpj_request(uploader);
 perform pg_temp.wpj_assert(jsonb_array_length(first->'items')=1 and first#>>'{items,0,status}'='queued' and (first#>'{items,0,created}')='true' and first#>>'{items,0,job_id}' is not null,'uploader starts one auto job for the tape');
 auto_job:=(first#>>'{items,0,job_id}')::uuid;select * into job from eps.jobs where id=auto_job;
 perform pg_temp.wpj_assert(job.kind='frame_extract' and job.stage='extract_frames' and job.input#>>'{configuration,implementation_version}'='frame-auto.v1'
  and not (job.input ? 'timestamps_ms') and job.input#>>'{configuration,native_image_id}'='sha256:'||repeat('e',64),'auto job is a frame_extract job with the auto configuration and no timestamps');
 perform pg_temp.wpj_assert(exists(select 1 from eps.outbox_events where job_id=job.id and stage='extract_frames') and exists(select 1 from eps.frame_extraction_requests where job_id=job.id and frozen_input=job.input),'auto job is dispatched with its frozen request');
 again:=pg_temp.wpj_request(uploader);
 perform pg_temp.wpj_assert(again#>>'{items,0,job_id}'=auto_job::text and (again#>'{items,0,created}')='false','asking again returns the same job');
 seen:=pg_temp.wpj_request(reader);
 perform pg_temp.wpj_assert(seen#>>'{items,0,status}'='queued' and seen#>'{items,0,job_id}'='null' and (seen#>'{items,0,created}')='false','a reader sees the status but not the job id, and starts nothing');
 perform pg_temp.wpj_assert((select count(*) from eps.jobs where kind='frame_extract' and input#>>'{configuration,implementation_version}'='frame-auto.v1')=1,'still exactly one auto job');
 begin perform pg_temp.wpj_request(outsider);raise exception 'WPJ_EXPECTED_DENIAL';
 exception when others then if sqlerrm='WPJ_EXPECTED_DENIAL' then raise;end if;execute 'set local role postgres';end;
 perform pg_temp.wpj_assert(true,'someone without cast.read is refused');
 begin
  perform pg_temp.wpj_as(uploader);execute 'set local role authenticated';perform public.eps_request_auto_frames('7f3f0000-0000-4000-8000-0000000000ff');
  raise exception 'WPJ_EXPECTED_DENIAL';
 exception when others then if sqlerrm='WPJ_EXPECTED_DENIAL' then raise;end if;execute 'set local role postgres';end;
 perform pg_temp.wpj_assert(true,'an unknown person is not found');

 -- Worker: the stage input carries the auto configuration and no timestamps; up to frame_11 may be reserved.
 lease:=pg_temp.wpj_claim(auto_job,'wpj-claim-extract');
 execute 'set local role eps_jobs_executor';input_value:=eps.get_specs_stage_input(auto_job,(lease->>'attempt_id')::uuid,lease->>'lease_token');execute 'set local role postgres';
 perform pg_temp.wpj_assert(input_value->>'stage'='extract_frames' and input_value->'timestamps_ms'='null' and input_value#>>'{configuration,implementation_version}'='frame-auto.v1','stage input: auto configuration, timestamps null');
 perform pg_temp.wpj_reserve(lease,'frame_11',4900);
 perform pg_temp.wpj_assert(true,'auto job may reserve frame_11');
 begin perform pg_temp.wpj_reserve(lease,'frame_12',4950);raise exception 'WPJ_EXPECTED_DENIAL';
 exception when others then if sqlerrm='WPJ_EXPECTED_DENIAL' then raise;end if;execute 'set local role postgres';end;
 perform pg_temp.wpj_assert(true,'auto job may not reserve frame_12');

 -- Manual cut finishes first and bumps the introduction's row_version: the auto job is not stopped by it.
 declare m_lease jsonb;ref jsonb;begin
  m_lease:=pg_temp.wpj_claim(manual,'wpj-claim-manual');
  ref:=pg_temp.wpj_output(m_lease,'frame_0',1000,repeat('9',64));
  receipt:=pg_temp.wpj_send(pg_temp.wpj_event(m_lease,'succeeded',jsonb_build_object('source_asset_id','7f4f0000-0000-4000-8000-000000000001','source_sha256',repeat('a',64),'frames',jsonb_build_array(ref),
   'requests',jsonb_build_array(jsonb_build_object('requested_timestamp_ms',1000,'frame_asset_id',ref->'asset_id','actual_timestamp_ms',1000,'unavailable_reason',null),
     jsonb_build_object('requested_timestamp_ms',4500,'frame_asset_id',null,'actual_timestamp_ms',null,'unavailable_reason','FRAME_TIMESTAMP_UNAVAILABLE')),
   'warnings','["FRAME_TIMESTAMP_UNAVAILABLE"]'::jsonb,'implementation_version','frame-extraction.v1','native_image_id','sha256:'||repeat('e',64),'ffmpeg_version','synthetic',
   'display_geometry',jsonb_build_object('sample_aspect_ratio',jsonb_build_object('numerator',1,'denominator',1),'display_aspect_ratio',jsonb_build_object('numerator',4,'denominator',3),'width',320,'height',240)),'frame-extraction-stage.v1'));
  m_lease:=pg_temp.wpj_claim(manual,'wpj-claim-manual-apply');
  receipt:=pg_temp.wpj_send(pg_temp.wpj_event(m_lease,'succeeded',jsonb_build_object('source_asset_id','7f4f0000-0000-4000-8000-000000000001'),'frame-application.v1'));
  perform pg_temp.wpj_assert(receipt->>'job_status'='succeeded','manual cut at 1000 ms applies while the auto job runs');
 end;
 select row_version into version_before from eps.candidate_media where id='7f5f0000-0000-4000-8000-000000000001';

 -- Heartbeat and progress still work for the auto job after the manual cut changed the introduction.
 receipt:=pg_temp.wpj_send(pg_temp.wpj_event(lease,'progress',null,null,2)||jsonb_build_object('result',jsonb_build_object('progress_completed',0,'progress_total',null)));
 perform pg_temp.wpj_assert(receipt->>'job_status'='running' and (receipt->>'applied')::boolean,'auto job keeps running after a manual cut (depends on the tape only)');

 -- Four chosen frames: 600 ms (within 250 ms of the existing 500 ms frame), 1100 ms (near the manual 1000 ms cut),
 -- 2000 ms and 3000 ms. A result that claims more frames than faces is refused.
 frames:=jsonb_build_array(pg_temp.wpj_output(lease,'frame_0',600,repeat('1',64)),pg_temp.wpj_output(lease,'frame_1',1100,repeat('2',64)),
  pg_temp.wpj_output(lease,'frame_2',2000,repeat('3',64)),pg_temp.wpj_output(lease,'frame_3',3000,repeat('4',64)));
 begin
  receipt:=pg_temp.wpj_send(pg_temp.wpj_event(lease,'succeeded',pg_temp.wpj_payload(frames,30,3),'frame-auto-stage.v1',3));
  perform pg_temp.wpj_assert(receipt->>'job_status'='failed','more frames than faces is refused');
  raise exception using errcode='PZ001',message='WPJ_ROLLBACK';
 exception when sqlstate 'PZ001' then null;end;
 begin
  receipt:=pg_temp.wpj_send(pg_temp.wpj_event(lease,'succeeded',pg_temp.wpj_payload(frames,30,10),'frame-extraction-stage.v1',3));
  perform pg_temp.wpj_assert(receipt->>'job_status'='failed','the manual result schema is refused for an auto job');
  raise exception using errcode='PZ001',message='WPJ_ROLLBACK';
 exception when sqlstate 'PZ001' then null;end;
 receipt:=pg_temp.wpj_send(pg_temp.wpj_event(lease,'succeeded',pg_temp.wpj_payload(frames,30,10),'frame-auto-stage.v1',3));
 perform pg_temp.wpj_assert(receipt->>'job_status'='queued' and (select stage from eps.jobs where id=auto_job)='apply_frames','auto extraction result accepted; job moves to apply');
 lease:=pg_temp.wpj_claim(auto_job,'wpj-claim-auto-apply');
 receipt:=pg_temp.wpj_send(pg_temp.wpj_event(lease,'succeeded',jsonb_build_object('source_asset_id','7f4f0000-0000-4000-8000-000000000001'),'frame-application.v1'));
 perform pg_temp.wpj_assert(receipt->>'job_status'='succeeded','auto apply succeeds after the manual cut');
 select * into job from eps.jobs where id=auto_job;
 perform pg_temp.wpj_assert(job.result->>'frame_count'='2' and job.result->>'requested_count'='30','two frames added (600 and 1100 skipped as near existing frames), 30 candidates looked at');
 perform pg_temp.wpj_assert((select count(*) from eps.candidate_media_frames f join eps.media_assets a on a.id=f.asset_id where f.candidate_media_id='7f5f0000-0000-4000-8000-000000000001' and f.auto_picked)=2
  and (select bool_and(a.source_timestamp_ms in(2000,3000)) from eps.candidate_media_frames f join eps.media_assets a on a.id=f.asset_id where f.candidate_media_id='7f5f0000-0000-4000-8000-000000000001' and f.auto_picked)
  and not exists(select 1 from eps.candidate_media_frames where candidate_media_id='7f5f0000-0000-4000-8000-000000000001' and not auto_picked and asset_id::text in(select value->>'asset_id' from jsonb_array_elements(frames))),'frames at 2000 and 3000 are marked auto; earlier frames are not');
 perform pg_temp.wpj_assert((select row_version from eps.candidate_media where id='7f5f0000-0000-4000-8000-000000000001')=version_before,'auto frames do not change the introduction row_version');

 -- Read side: the `auto` key and the auto outcome only for contract 2026-12-cycle14-j and later.
 perform pg_temp.wpj_as(uploader);execute 'set local role authenticated';
 perform set_config('request.headers','{"x-eps-contract":"2026-12-cycle14"}',true);
 dto:=(select value from jsonb_array_elements(public.eps_get_candidate_media('7f3f0000-0000-4000-8000-000000000001')) value where value->>'id'='7f5f0000-0000-4000-8000-000000000001');outcome:=public.eps_get_job(auto_job)->'frame_extraction';
 execute 'set local role postgres';
 perform pg_temp.wpj_assert(not exists(select 1 from jsonb_array_elements(dto->'available_frames') f where f ? 'auto'),'cycle14 client: frames have no auto key');
 perform pg_temp.wpj_assert(outcome=jsonb_build_object('requested_count',2,'extracted_count',2,'unavailable_timestamps_ms','[]'::jsonb,'warnings','[]'::jsonb),'cycle14 client: outcome fits the strict earlier parser');
 execute 'set local role authenticated';perform set_config('request.headers','{"x-eps-contract":"2026-12-cycle14-j"}',true);
 dto:=(select value from jsonb_array_elements(public.eps_get_candidate_media('7f3f0000-0000-4000-8000-000000000001')) value where value->>'id'='7f5f0000-0000-4000-8000-000000000001');outcome:=public.eps_get_job(auto_job)->'frame_extraction';
 execute 'set local role postgres';
 perform pg_temp.wpj_assert((select count(*) filter(where (f->'auto')='true')=2 and count(*) filter(where (f->'auto')='false')=count(*)-2 and count(*)=4 from jsonb_array_elements(dto->'available_frames') f),'cycle14-j client: every frame says auto true/false');
 perform pg_temp.wpj_assert(outcome=jsonb_build_object('requested_count',30,'extracted_count',2,'unavailable_timestamps_ms','[]'::jsonb,'warnings','[]'::jsonb,'auto',true),'cycle14-j client: auto outcome');

 -- After success the tape is done: asking again starts nothing.
 again:=pg_temp.wpj_request(uploader);
 perform pg_temp.wpj_assert(again#>>'{items,0,status}'='succeeded' and (again#>'{items,0,created}')='false','a finished tape is not run again');

 -- Disabled extraction: nothing starts, the status says unavailable.
 update eps.frame_extraction_config set enabled=false where id;
 delete from eps.candidate_media_frames where candidate_media_id='7f5f0000-0000-4000-8000-000000000001' and auto_picked;
 update eps.jobs set dedupe_key=repeat('0',64) where id=auto_job;
 again:=pg_temp.wpj_request(uploader);
 perform pg_temp.wpj_assert(again#>>'{items,0,status}'='unavailable' and again#>'{items,0,job_id}'='null','extraction switched off: unavailable, no job');
 raise notice 'WPJ AUTO FRAMES: all checks passed';
end$wpj$;

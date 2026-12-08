-- Package J (2026-12-08): background frame extraction ("Auto" frames).
-- When a tape is uploaded or opened, one background job per tape finds 6-12 good frames in it: a single decoding pass
-- with scene-change and periodic sampling, sharpness measured on the face, and the pinned face detector. The frames are
-- real frames of the tape (never generated) and are added to the frame grid marked "Auto". Manual "cut at this time"
-- (frame_extract with timestamps) is unchanged.
--
-- An auto run is a frame_extract job whose frozen configuration says implementation_version 'frame-auto.v1' (no
-- timestamps). It reuses the frame job machinery (claim, lease, events, outputs, recovery) and adds only:
--   * eps.candidate_media_frames.auto_picked, returned as `auto` on each available frame to contract 2026-12-cycle14-j+
--     (eps.auto_frames_client()); earlier releases parse frames strictly and see no change.
--   * public.eps_request_auto_frames(candidate) - idempotent: one auto job per tape (dedupe on introduction + source
--     sha256, whoever asks first). Readers get each tape's status; only the person who started a job gets its id.
--   * auto branches in frame_validate_stage, apply_frame_extraction, reserve_frame_job_output (frame_0..frame_11),
--     frame_user_outcome, and frame_source_matches (an auto job depends on the tape only, not on the introduction's
--     row_version, so a manual cut finishing first does not stop it; auto frames do not bump row_version either).
-- Patched bodies are pinned by md5 of the live source (2026-12-08, history 116). Every new function revokes PUBLIC.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $wpj_target$begin
 if current_user<>'postgres' then raise exception 'WPJ_TARGET_REQUIRED';end if;
 if to_regprocedure('eps.cycle13_client()') is null or to_regprocedure('eps.frame_validate_stage(eps.jobs,text,jsonb)') is null then raise exception 'WPJ_REQUIRES_M60';end if;
 if to_regprocedure('eps.auto_frames_client()') is not null then raise exception 'WPJ_ALREADY_APPLIED';end if;
 if (select count(*) from eps.frame_extraction_config)<>1 then raise exception 'WPJ_ONE_CONFIG_REQUIRED';end if;
end$wpj_target$;

-- 1. Where a frame came from.
alter table eps.candidate_media_frames add column auto_picked boolean not null default false;
comment on column eps.candidate_media_frames.auto_picked is 'Package J: added by a background auto-frames run (a real frame of the tape, chosen for a sharp, clear face).';

-- 2. Contract gate for the new `auto` key (same grantees as eps.cycle13_client()).
create function eps.auto_frames_client() returns boolean language sql stable parallel safe set search_path='' as $$
 select coalesce((nullif(current_setting('request.headers',true),'')::jsonb)->>'x-eps-contract','')>='2026-12-cycle14-j'$$;
revoke all on function eps.auto_frames_client() from public,anon,authenticated,service_role;
do $wpj_gate$declare grantee text;begin
 for grantee in select pg_get_userbyid(a.grantee) from pg_proc p cross join lateral aclexplode(p.proacl) a
   where p.oid='eps.cycle13_client()'::regprocedure and a.grantee<>0 and a.privilege_type='EXECUTE' and pg_get_userbyid(a.grantee) not in('postgres','anon','authenticated','service_role') loop
  execute format('grant execute on function eps.auto_frames_client() to %I',grantee);
 end loop;
 if not has_function_privilege('eps_cast_owner','eps.auto_frames_client()','EXECUTE') or not has_function_privilege('eps_jobs_owner','eps.auto_frames_client()','EXECUTE') then raise exception 'WPJ_GATE_GRANTS';end if;
end$wpj_gate$;

-- 3. Auto stage result: the chosen frames (at most 12), how many candidates were looked at and how many showed a face.
create function eps.frame_auto_validate_stage(p_job eps.jobs,p_schema text,p_payload jsonb) returns void language plpgsql volatile security invoker set search_path='' as $$
declare frame jsonb;geometry jsonb;ratio jsonb;begin
 perform eps.specs_stage_assert(p_job.stage='extract_frames' and p_schema='frame-auto-stage.v1'
  and eps.specs_stage_shape(p_payload,array['source_asset_id','source_sha256','frames','considered_count','face_count','warnings','implementation_version','native_image_id','ffmpeg_version','display_geometry'])
  and p_payload->>'source_asset_id'=p_job.input_asset_id::text and p_payload->>'source_sha256'=p_job.input->>'source_sha256'
  and p_payload->>'implementation_version'='frame-auto.v1' and p_payload->>'native_image_id'=p_job.input#>>'{configuration,native_image_id}'
  and jsonb_typeof(p_payload->'ffmpeg_version')='string' and length(p_payload->>'ffmpeg_version') between 1 and 500
  and eps.specs_stage_integer(p_payload->'considered_count',0,200) and eps.specs_stage_integer(p_payload->'face_count',0,(p_payload->>'considered_count')::bigint)
  and jsonb_typeof(p_payload->'frames')='array' and jsonb_array_length(p_payload->'frames')<=12 and jsonb_array_length(p_payload->'frames')<=(p_payload->>'face_count')::integer
  and eps.specs_stage_strings(p_payload->'warnings') and jsonb_array_length(p_payload->'warnings')<=8
  and not exists(select 1 from jsonb_array_elements_text(p_payload->'warnings') w where w!~'^[A-Z][A-Z0-9_]{1,63}$'),'RESULT_INVALID');
 geometry:=p_payload->'display_geometry';
 perform eps.specs_stage_assert(eps.specs_stage_shape(geometry,array['sample_aspect_ratio','display_aspect_ratio','width','height']) and eps.specs_stage_integer(geometry->'width',1,1280) and eps.specs_stage_integer(geometry->'height',1,1280),'RESULT_INVALID');
 foreach ratio in array array[geometry->'sample_aspect_ratio',geometry->'display_aspect_ratio'] loop
  perform eps.specs_stage_assert(eps.specs_stage_shape(ratio,array['numerator','denominator']) and eps.specs_stage_integer(ratio->'numerator',1) and eps.specs_stage_integer(ratio->'denominator',1),'RESULT_INVALID');
 end loop;
 for frame in select value from jsonb_array_elements(p_payload->'frames') loop
  perform eps.specs_stage_assert(eps.specs_stage_shape(frame,array['asset_id','sha256','size_bytes','mime_type','source_asset_id','timestamp_ms','width','height','quality_flags'])
   and frame->>'source_asset_id'=p_job.input_asset_id::text and frame->>'mime_type'='image/jpeg' and frame->'width'=geometry->'width' and frame->'height'=geometry->'height'
   and eps.specs_stage_integer(frame->'timestamp_ms',0,(p_job.input->>'source_duration_ms')::bigint-1) and eps.specs_stage_strings(frame->'quality_flags')
   and not exists(select 1 from jsonb_array_elements_text(frame->'quality_flags') flag where flag not in('EXPOSURE_LIMIT','LOW_DETAIL'))
   and exists(select 1 from eps.media_assets a where a.id::text=frame->>'asset_id' and a.origin_workspace_id=p_job.workspace_id and a.purpose='candidate_frame' and a.status='ready'
    and a.source_asset_id=p_job.input_asset_id and a.producing_job_id=p_job.id and a.producing_attempt_id=p_job.current_attempt_id and a.output_stage='extract_frames'
    and a.sha256=frame->>'sha256' and a.size_bytes::text=frame->>'size_bytes' and a.mime_type=frame->>'mime_type' and a.width::text=frame->>'width' and a.height::text=frame->>'height' and a.source_timestamp_ms::text=frame->>'timestamp_ms'),'RESULT_INVALID');
 end loop;
 perform eps.specs_stage_assert((select count(*)=count(distinct value->>'asset_id') and count(*)=count(distinct value->>'sha256') from jsonb_array_elements(p_payload->'frames')),'RESULT_INVALID');
end $$;

-- 4. Auto apply: adds the chosen frames marked auto_picked, skipping one within 250 ms of a frame the introduction
-- already has (the tape's first three picks, or a manual cut) and stopping at the 100-frame cap instead of failing.
create function eps.apply_frame_auto(p_job eps.jobs,p_input_hash text,p_result jsonb) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare payload jsonb;frame jsonb;new_ids jsonb:='[]';room integer;begin
 perform eps.specs_stage_assert(p_job.stage='apply_frames' and p_job.input_hash=p_input_hash and eps.specs_stage_shape(p_result,array['source_asset_id']) and p_result->>'source_asset_id'=p_job.input_asset_id::text,'RESULT_INVALID');
 select p.payload into payload from eps.candidate_stage_payloads p where p.job_id=p_job.id and p.input_hash=p_job.input_hash and p.stage='extract_frames' and p.result_schema='frame-auto-stage.v1'
  and exists(select 1 from jsonb_array_elements(p_job.completed_stages) s where s->>'stage'='extract_frames' and s#>>'{result,stage_output_id}'=p.id::text and s->>'attempt_id'=p.attempt_id::text);
 perform eps.specs_stage_assert(payload is not null and payload->>'source_sha256'=p_job.input->>'source_sha256','RESULT_INVALID');
 perform set_config('eps.frame_apply.job_id',p_job.id::text,true);
 room:=100-(select count(*) from eps.candidate_media_frames where candidate_media_id=p_job.resource_id);
 for frame in select value from jsonb_array_elements(payload->'frames') order by (value->>'timestamp_ms')::bigint loop
  exit when room<=0;
  continue when exists(select 1 from eps.candidate_media_frames f join eps.media_assets a on a.id=f.asset_id where f.candidate_media_id=p_job.resource_id
   and (f.asset_id=(frame->>'asset_id')::uuid or a.sha256=frame->>'sha256' or abs(a.source_timestamp_ms-(frame->>'timestamp_ms')::bigint)<250));
  insert into eps.candidate_media_frames(candidate_media_id,asset_id,quality_flags,auto_picked) values(p_job.resource_id,(frame->>'asset_id')::uuid,array(select jsonb_array_elements_text(frame->'quality_flags')),true);
  new_ids:=new_ids||jsonb_build_array(frame->>'asset_id');room:=room-1;
 end loop;
 insert into eps.audit_events(principal_id,action,resource_id,request_id,client_type) values(p_job.requested_by,'candidate.frames_extracted',p_job.resource_id,p_job.correlation_id,'api');
 return jsonb_build_object('candidate_media_id',p_job.resource_id,'source_asset_id',p_job.input_asset_id,'frame_asset_ids',new_ids,'requested_count',(payload->>'considered_count')::integer,
  'frame_count',jsonb_array_length(new_ids),'unavailable_count',0,'unavailable_timestamps_ms','[]'::jsonb,'warnings','[]'::jsonb);
end $$;

-- 5. Outcome on GET /jobs/{id}: auto runs report candidates looked at and frames added (+ auto:true) to cycle14-j
-- clients; earlier clients get a shape their strict parser accepts (1-10 requested, no timestamps).
create function eps.frame_auto_outcome(p_job eps.jobs) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare r jsonb:=p_job.result;added integer;considered integer;begin
 if jsonb_typeof(r) is distinct from 'object' or (select count(*) from jsonb_object_keys(r))<>8 or r->>'candidate_media_id' is distinct from p_job.resource_id::text
  or jsonb_typeof(r->'frame_asset_ids') is distinct from 'array' or jsonb_array_length(r->'frame_asset_ids')>12
  or exists(select 1 from jsonb_array_elements(r->'frame_asset_ids') v where jsonb_typeof(v)<>'string' or v#>>'{}'!~'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$')
  or jsonb_typeof(r->'requested_count') is distinct from 'number' or (r->'requested_count')::text!~'^[0-9]{1,3}$'
 then perform eps.fail('RESULT_INVALID','Frame extraction outcome is unavailable.',503);end if;
 added:=jsonb_array_length(r->'frame_asset_ids');considered:=(r->>'requested_count')::integer;
 if considered<added then perform eps.fail('RESULT_INVALID','Frame extraction outcome is unavailable.',503);end if;
 if eps.auto_frames_client() then
  return jsonb_build_object('requested_count',considered,'extracted_count',added,'unavailable_timestamps_ms','[]'::jsonb,'warnings','[]'::jsonb,'auto',true);
 end if;
 return jsonb_build_object('requested_count',greatest(1,least(10,added)),'extracted_count',least(10,added),'unavailable_timestamps_ms','[]'::jsonb,'warnings','[]'::jsonb);
end $$;

-- Owners and grants: stage helpers belong to the frame stage owner, the outcome to the jobs owner (its only caller).
grant create on schema eps to eps_candidate_stage_owner,eps_jobs_owner;
alter function eps.frame_auto_validate_stage(eps.jobs,text,jsonb) owner to eps_candidate_stage_owner;
alter function eps.apply_frame_auto(eps.jobs,text,jsonb) owner to eps_candidate_stage_owner;
alter function eps.frame_auto_outcome(eps.jobs) owner to eps_jobs_owner;
revoke create on schema eps from eps_candidate_stage_owner,eps_jobs_owner;
revoke all on function eps.frame_auto_validate_stage(eps.jobs,text,jsonb),eps.apply_frame_auto(eps.jobs,text,jsonb),eps.frame_auto_outcome(eps.jobs) from public,anon,authenticated,service_role;

-- 6. Branches into the existing frame functions, by anchor on the pinned live bodies.
do $wpj_patch$
declare item record;source text;definition text;patched text;n integer;begin
 for item in select * from (values
  ('eps.cast_media_dto(uuid)','bae55bef54c5c454223d2374e2e7e2e2',
   array['''quality_flags'',to_jsonb(frame.quality_flags))'],
   array['''quality_flags'',to_jsonb(frame.quality_flags))||case when eps.auto_frames_client() then jsonb_build_object(''auto'',frame.auto_picked) else ''{}''::jsonb end']),
  ('eps.frame_source_matches(eps.jobs)','167d935e3f65f83a95b3d1f660e3810f',
   array['and exists(select 1 from eps.frame_extraction_requests r join eps.candidate_media m on m.id=r.candidate_media_id where r.job_id=p_job.id and m.row_version=r.media_row_version)'],
   array['and (p_job.input#>>''{configuration,implementation_version}''=''frame-auto.v1'' or exists(select 1 from eps.frame_extraction_requests r join eps.candidate_media m on m.id=r.candidate_media_id where r.job_id=p_job.id and m.row_version=r.media_row_version))']),
  ('eps.frame_validate_stage(eps.jobs,text,jsonb)','52ed9de8aaca93147bff1a453f2bd132',
   array['if p_job.stage=''apply_frames'' then perform eps.specs_stage_assert(p_schema=''frame-application.v1'' and eps.specs_stage_shape(p_payload,array[''source_asset_id'']),''RESULT_INVALID'');return;end if;'],
   array['if p_job.stage=''apply_frames'' then perform eps.specs_stage_assert(p_schema=''frame-application.v1'' and eps.specs_stage_shape(p_payload,array[''source_asset_id'']),''RESULT_INVALID'');return;end if;'
    ||E'\n if p_job.input#>>''{configuration,implementation_version}''=''frame-auto.v1'' then perform eps.frame_auto_validate_stage(p_job,p_schema,p_payload);return;end if;']),
  ('eps.apply_frame_extraction(uuid,uuid,text,text,jsonb)','1147405969d9376579befbae3ba058b8',
   array['job:=eps.frame_stage_current(p_job_id,p_attempt_id,p_lease_token);'],
   array['job:=eps.frame_stage_current(p_job_id,p_attempt_id,p_lease_token);'
    ||E'\n if job.input#>>''{configuration,implementation_version}''=''frame-auto.v1'' then return eps.apply_frame_auto(job,p_input_hash,p_result);end if;']),
  ('eps.reserve_frame_job_output(jsonb)','e0190229c0f88363e221cf1f09394d5e',
   array['key_value~''^frame_[0-9]$'''],
   array['(key_value~''^frame_[0-9]$'' or key_value~''^frame_1[01]$'' and job.input#>>''{configuration,implementation_version}''=''frame-auto.v1'')']),
  ('eps.frame_user_outcome(eps.jobs)','c1f32ffa9883f71ce67a9425594899cb',
   array['if p_job.kind<>''frame_extract'' or p_job.status<>''succeeded'' then return null;end if;'],
   array['if p_job.kind<>''frame_extract'' or p_job.status<>''succeeded'' then return null;end if;'
    ||E'\n  if p_job.input#>>''{configuration,implementation_version}''=''frame-auto.v1'' then return eps.frame_auto_outcome(p_job);end if;'])
 ) as patches(signature,pinned,anchors,replacements) loop
  select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid=item.signature::regprocedure;
  if md5(replace(source,chr(13),''))<>item.pinned then raise exception 'WPJ_TARGET_CHANGED: %',item.signature;end if;
  patched:=source;
  for n in 1..array_length(item.anchors,1) loop
   if (length(patched)-length(replace(patched,item.anchors[n],'')))/length(item.anchors[n])<>1 then raise exception 'WPJ_ANCHOR_NOT_UNIQUE: % #%',item.signature,n;end if;
   patched:=replace(patched,item.anchors[n],item.replacements[n]);
  end loop;
  execute replace(definition,source,patched);
 end loop;
end$wpj_patch$;

-- 7. Starting and reading auto runs from the app (owner eps_cast_owner, like the manual eps_extract_candidate_frames).
-- The request function may see every auto frame job (for its once-per-tape check); nothing else gains reads.
create policy frame_auto_job_lookup on eps.jobs for select to eps_cast_owner
 using(kind='frame_extract' and input#>>'{configuration,implementation_version}'='frame-auto.v1' and eps.has_capability('cast.read'));

create function public.eps_request_auto_frames(p_candidate_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare config eps.frame_extraction_config;m record;job eps.jobs;captured jsonb;input_value jsonb;fingerprint text;key_value text;items jsonb:='[]';can_start boolean;created boolean;status_value text;begin
 perform eps.require_capability('cast.read');
 perform eps.specs_stage_assert(p_candidate_id is not null,'INVALID_REQUEST');
 if not exists(select 1 from eps.candidates c where c.id=p_candidate_id and c.archived_at is null and c.merged_into_candidate_id is null) then
  perform eps.fail('RESOURCE_NOT_FOUND','Person not found.',404);end if;
 can_start:=eps.has_capability('cast.upload');
 select * into config from eps.frame_extraction_config where id and enabled and native_image_id is not null;
 for m in select media.id,a.sha256 from eps.candidate_media media join eps.media_assets a on a.id=media.source_asset_id
   where media.candidate_id=p_candidate_id and a.purpose='candidate_video' and a.status='ready' and a.sha256~'^[a-f0-9]{64}$'
    and a.duration_ms between 1 and 1800000 and a.origin_workspace_id is not null
   order by media.created_at,media.id limit 5 loop
  job:=null;created:=false;status_value:=null;
  key_value:=encode(sha256(convert_to('frame_auto:v1:'||m.id::text||':'||m.sha256,'UTF8')),'hex');
  select * into job from eps.jobs where dedupe_key=key_value and kind='frame_extract';
  if job.id is null and config.id is not null and can_start
   and (select count(*) from eps.candidate_media_frames where candidate_media_id=m.id)<=88 then
   begin
    captured:=eps.frame_capture_input(m.id,auth.uid());
    input_value:=captured||jsonb_build_object('configuration',jsonb_build_object('implementation_version','frame-auto.v1','native_image_id',config.native_image_id));
    fingerprint:=eps.frame_job_hash(input_value);
    insert into eps.jobs(workspace_id,requested_by,kind,resource_id,input_asset_id,input,input_hash,input_hash_version,dedupe_key,stage,correlation_id)
     values((captured->>'workspace_id')::uuid,auth.uid(),'frame_extract',m.id,(captured->>'source_asset_id')::uuid,input_value,fingerprint,'eps.frame-input.pg-jsonb.v1',key_value,'extract_frames','frames-auto:'||gen_random_uuid()::text)
     returning * into job;
    insert into eps.frame_extraction_requests(job_id,candidate_media_id,candidate_id,source_asset_id,media_row_version,frozen_input)
     values(job.id,m.id,(captured->>'candidate_id')::uuid,job.input_asset_id,(captured->>'media_row_version')::bigint,input_value);
    insert into eps.outbox_events(job_id,stage,input_hash,dispatch_generation,dedupe_key) values(job.id,job.stage,job.input_hash,1,job.id::text||':1');
    insert into eps.audit_events(principal_id,action,resource_id,request_id,client_type) values(auth.uid(),'cast.extract_candidate_frames',m.id,job.correlation_id,'api');
    created:=true;
   exception
    when unique_violation then job:=null;select * into job from eps.jobs where dedupe_key=key_value and kind='frame_extract';
    when raise_exception then job:=null;status_value:='not_started';
   end;
  end if;
  status_value:=coalesce(job.status,status_value,case when config.id is null then 'unavailable' else 'not_started' end);
  items:=items||jsonb_build_array(jsonb_build_object('candidate_media_id',m.id,'status',status_value,'created',created,
   'job_id',case when job.requested_by=auth.uid() then job.id end,
   'progress_completed',coalesce(job.progress_completed,0),'progress_total',job.progress_total));
 end loop;
 return jsonb_build_object('candidate_id',p_candidate_id,'items',items);
end $$;
grant create on schema public to eps_cast_owner;
alter function public.eps_request_auto_frames(uuid) owner to eps_cast_owner;
revoke create on schema public from eps_cast_owner;
revoke all on function public.eps_request_auto_frames(uuid) from public,anon,authenticated,service_role;
grant execute on function public.eps_request_auto_frames(uuid) to authenticated;

do $wpj_verify$begin
 if exists(select 1 from pg_proc p cross join lateral aclexplode(p.proacl) a where p.oid in('eps.auto_frames_client()'::regprocedure,'eps.frame_auto_validate_stage(eps.jobs,text,jsonb)'::regprocedure,
   'eps.apply_frame_auto(eps.jobs,text,jsonb)'::regprocedure,'eps.frame_auto_outcome(eps.jobs)'::regprocedure,'public.eps_request_auto_frames(uuid)'::regprocedure) and a.grantee=0)
 then raise exception 'WPJ_PUBLIC_EXECUTE';end if;
 if exists(select 1 from pg_proc where proacl is null and oid in('eps.auto_frames_client()'::regprocedure,'eps.frame_auto_validate_stage(eps.jobs,text,jsonb)'::regprocedure,
   'eps.apply_frame_auto(eps.jobs,text,jsonb)'::regprocedure,'eps.frame_auto_outcome(eps.jobs)'::regprocedure,'public.eps_request_auto_frames(uuid)'::regprocedure))
 then raise exception 'WPJ_DEFAULT_ACL';end if;
end$wpj_verify$;

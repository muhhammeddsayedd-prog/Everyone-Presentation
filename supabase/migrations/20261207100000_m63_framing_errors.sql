-- m63: portrait framing failures are readable, and temporary ones are retried (cycle 14, Breadfast test 2026-12-07:
-- 169 of 169 framing attempts failed at detect_subjects with PROCESSING_FAILED and empty details).
--
-- Cause (live evidence, read-only): the 2026-12-06 16:27Z worker release (dpl_AUA3AhRG, native e23f7951) moved only
-- eps.frame_extraction_config.native_image_id. eps.portrait_framing_config kept the previous image (70d37181), every
-- new framing job froze that old image, and the worker correctly refused jobs frozen for another image (~1.6 s each).
-- The last framing success was 15:55Z on 70d37181; every job from 16:43Z failed. The database then flattened the
-- worker's code to PROCESSING_FAILED and dropped its message and details, so the cause was invisible.
--
--  1. eps.portrait_framing_config.native_image_id is realigned to eps.frame_extraction_config.native_image_id (both name
--     the one native worker image every task runs on), and a trigger keeps it in step whenever the frame pin moves.
--  2. eps.framing_error: same codes and messages as before plus one per detector failure; details.reason now carries
--     the plain-words reason (server text, never worker-supplied text).
--  3. eps.record_framing_job_event: the worker's code is kept when it is a known framing code (else PROCESSING_FAILED),
--     details.reason_code carries the native cause (codes only), and DETECTOR_BUSY / DETECTOR_TIMEOUT are retried like
--     DEPENDENCY_UNAVAILABLE, with a 15 s / 30 s backoff inside the existing three-attempt budget. Everything else in
--     the body is byte-for-byte the m29 body (md5 pinned below).
-- Additive: two function bodies replaced in place (md5 pinned), one trigger function + trigger added, one config value
-- realigned. Owners and grants are kept and re-checked. After m62 (history 106). Not repeatable (M63_ALREADY_APPLIED).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m63_target$begin
 if current_user<>'postgres'then raise exception'M63_TARGET_REQUIRED';end if;
 if to_regprocedure('eps.framing_follow_native_pin()')is not null then raise exception'M63_ALREADY_APPLIED';end if;
 if(select position('portrait_framing' in prosrc)from pg_proc where oid='eps.claim_job_outbox(integer)'::regprocedure)=0 then raise exception'M63_REQUIRES_M62';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.record_framing_job_event(jsonb)'::regprocedure)<>'d4750d71821216a5d3faaf8d996a14ef'
 or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.framing_error(text,boolean)'::regprocedure)<>'da69aefea4d8360d71079a1da15b7280'
  then raise exception'M63_TARGET_CHANGED';end if;
 if(select count(*)from eps.frame_extraction_config)<>1 or(select count(*)from eps.portrait_framing_config)<>1 then raise exception'M63_ONE_CONFIG_REQUIRED';end if;
end$m63_target$;

create temp table m63_acl as select oid,proowner,proacl::text acl from pg_proc where oid in('eps.record_framing_job_event(jsonb)'::regprocedure,'eps.framing_error(text,boolean)'::regprocedure);

create or replace function eps.framing_error(p_code text,p_retryable boolean default false) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('code',p_code,'message',m.message,'details',jsonb_build_object('reason',m.message),'retryable',p_retryable) from(select case p_code
  when 'PERMISSION_CHANGED' then 'The requester no longer has project write access. Existing framing was kept.'
  when 'INPUT_CHANGED' then 'A picture changed before face detection. Existing framing was kept.'
  when 'RESULT_INVALID' then 'Face detection returned an invalid result. Existing framing was kept.'
  when 'LEASE_EXPIRED' then 'The processing lease expired before completion.'
  when 'RETRY_EXHAUSTED' then 'Face detection retry budget exhausted. Existing framing was kept.'
  when 'DEPENDENCY_UNAVAILABLE' then 'A stored picture or the processing service was briefly unavailable; face detection will try again shortly. Existing framing was kept.'
  when 'SOURCE_UNREADABLE' then 'A picture could not be read for face detection. Replace the picture or choose another frame. Existing framing was kept.'
  when 'DETECTOR_BUSY' then 'Both face-detector slots on the worker were busy; face detection will try again shortly. Existing framing was kept.'
  when 'DETECTOR_TIMEOUT' then 'The face detector ran out of time on this batch; face detection will try again shortly. Existing framing was kept.'
  when 'DETECTOR_IMAGE_MISMATCH' then 'The worker runs a different face-detector release than the one this request was queued for. Ask for framing again to queue it on the current release. Existing framing was kept.'
  when 'DETECTOR_MODEL_INVALID' then 'The face-detector model on the worker failed its integrity check. The worker needs to be released again. Existing framing was kept.'
  when 'DETECTOR_UNAVAILABLE' then 'The face detector could not start on the worker. The worker needs to be released again. Existing framing was kept.'
  when 'DETECTOR_ISOLATION_FAILED' then 'The isolated machine that runs the face detector could not be prepared. Existing framing was kept.'
  when 'DETECTOR_OUTPUT_INVALID' then 'The face detector returned an unreadable answer. Existing framing was kept.'
  when 'DETECTOR_CONFIGURATION_INVALID' then 'The worker is not configured to run the face detector. Existing framing was kept.'
  when 'DETECTOR_CLEANUP_UNCONFIRMED' then 'The face detector machine could not be confirmed as cleaned up; the worker paused new detection for safety. Existing framing was kept.'
  when 'DETECTOR_INPUT_INVALID' then 'The pictures in this batch are larger or more numerous than the face detector accepts. Existing framing was kept.'
  when 'DETECTOR_RUN_FAILED' then 'The face detector stopped before it finished this batch. Existing framing was kept.'
  else 'Face detection failed. Existing framing was kept.' end message)m$$;

create or replace function eps.record_framing_job_event(p_event jsonb) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare job eps.jobs;previous eps.job_events;receipt jsonb;digest text;attempt uuid;sequence_value bigint;at_value timestamptz;safe_error jsonb;applied jsonb;failed_code text;reason_code text;begin
 perform eps.specs_stage_assert(eps.specs_stage_shape(p_event,array['event_id','job_id','attempt_id','lease_token','stage','sequence','event_type','input_hash','result_schema','result','error'],
  array['event_id','job_id','attempt_id','lease_token','stage','sequence','event_type','input_hash']) and octet_length(p_event::text)<=131072 and p_event->>'stage'='detect_subjects'
  and p_event->>'event_type' in('heartbeat','progress','succeeded','failed') and eps.specs_stage_integer(p_event->'sequence',1) and length(p_event->>'event_id') between 1 and 200
  and p_event->>'lease_token'~'^[a-f0-9]{64}$' and p_event->>'input_hash'~'^[a-f0-9]{64}$');
 job:=eps.framing_stage_lock((p_event->>'job_id')::uuid,false);at_value:=clock_timestamp();attempt:=(p_event->>'attempt_id')::uuid;sequence_value:=(p_event->>'sequence')::bigint;
 digest:=encode(sha256(convert_to(p_event::text,'UTF8')),'hex');
 select * into previous from eps.job_events where job_id=job.id and attempt_id=attempt and event_id=p_event->>'event_id';
 if found then perform eps.specs_stage_assert(previous.payload_digest=digest,'EVENT_ID_CONFLICT');return previous.receipt||'{"duplicate":true,"applied":false}'::jsonb;end if;
 perform eps.specs_stage_assert(not exists(select 1 from eps.job_events where job_id=job.id and attempt_id=attempt and sequence=sequence_value),'EVENT_SEQUENCE_CONFLICT');
 receipt:=jsonb_build_object('event_id',p_event->>'event_id','applied',false,'duplicate',false,'stale',false,'job_status',job.status);
 if job.status<>'running' or job.cancel_requested_at is not null or job.current_attempt_id<>attempt or job.stage<>p_event->>'stage' or job.lease_expires_at<=at_value then return receipt||'{"stale":true}'::jsonb;end if;
 perform eps.specs_stage_assert(job.lease_token_digest=encode(sha256(convert_to(p_event->>'lease_token','UTF8')),'hex'),'LEASE_INVALID');
 perform eps.specs_stage_assert(job.input_hash=p_event->>'input_hash','INPUT_HASH_MISMATCH');
 if sequence_value<=job.last_event_sequence then return receipt||'{"stale":true}'::jsonb;end if;
 if not eps.framing_can_write(job.requested_by,job.workspace_id) then safe_error:=eps.framing_error('PERMISSION_CHANGED');
 elsif not eps.framing_stage_matches(job) then safe_error:=eps.framing_error('INPUT_CHANGED');
 elsif p_event->>'event_type'='heartbeat' then
  perform eps.specs_stage_assert(not(p_event?'result') and not(p_event?'result_schema') and coalesce(p_event->'error','null')='null');job.heartbeat_at:=at_value;job.lease_expires_at:=at_value+interval '90 seconds';
 elsif p_event->>'event_type'='progress' then
  perform eps.specs_stage_assert(eps.specs_stage_shape(p_event->'result',array['progress_completed','progress_total']) and eps.specs_stage_integer(p_event#>'{result,progress_completed}',job.progress_completed)
   and (p_event#>'{result,progress_total}'='null' or eps.specs_stage_integer(p_event#>'{result,progress_total}',(p_event#>>'{result,progress_completed}')::bigint)),'INVALID_PROGRESS');
  job.progress_completed:=(p_event#>>'{result,progress_completed}')::bigint;job.progress_total:=(p_event#>>'{result,progress_total}')::bigint;
 elsif p_event->>'event_type'='failed' then
  perform eps.specs_stage_assert(not(p_event?'result') and eps.specs_stage_shape(p_event->'error',array['code','message','details','retryable']) and jsonb_typeof(p_event#>'{error,code}')='string'
   and length(p_event#>>'{error,code}') between 1 and 64 and jsonb_typeof(p_event#>'{error,retryable}')='boolean' and jsonb_typeof(p_event#>'{error,details}')='object'
   and octet_length((p_event#>'{error,details}')::text)<=16384);
  -- m63: every worker code keeps its own job code and a plain-words reason (details.reason, server text) plus the native
  -- cause (details.reason_code, codes only). Only temporary conditions are retried.
  failed_code:=case when p_event#>>'{error,code}' in('DEPENDENCY_UNAVAILABLE','DETECTOR_BUSY','DETECTOR_TIMEOUT','DETECTOR_IMAGE_MISMATCH','DETECTOR_MODEL_INVALID','DETECTOR_UNAVAILABLE','DETECTOR_ISOLATION_FAILED','DETECTOR_OUTPUT_INVALID','DETECTOR_CONFIGURATION_INVALID','DETECTOR_CLEANUP_UNCONFIRMED','DETECTOR_INPUT_INVALID','DETECTOR_RUN_FAILED','RESULT_INVALID','INPUT_CHANGED','SOURCE_UNREADABLE') then p_event#>>'{error,code}' else 'PROCESSING_FAILED' end;
  safe_error:=eps.framing_error(failed_code,(p_event#>>'{error,retryable}')::boolean and failed_code in('DEPENDENCY_UNAVAILABLE','DETECTOR_BUSY','DETECTOR_TIMEOUT'));
  reason_code:=coalesce(case when p_event#>>'{error,details,reason_code}'~'^[A-Z][A-Z0-9_]{1,63}$' then p_event#>>'{error,details,reason_code}' end,
   case when failed_code<>p_event#>>'{error,code}' and p_event#>>'{error,code}'~'^[A-Z][A-Z0-9_]{1,63}$' then p_event#>>'{error,code}' end);
  if reason_code is not null then safe_error:=jsonb_set(safe_error,'{details,reason_code}',to_jsonb(reason_code));end if;
 else
  begin
   perform eps.specs_stage_assert(p_event->>'result_schema'='portrait-framing-result.v1','RESULT_INVALID');applied:=eps.framing_apply(job,p_event->'result');
  exception when raise_exception then if sqlerrm in('RESULT_INVALID','INVALID_REQUEST') then safe_error:=eps.framing_error('RESULT_INVALID');else raise;end if;end;
  if safe_error is null then
   job.completed_stages:=job.completed_stages||jsonb_build_array(jsonb_build_object('stage',job.stage,'attempt_id',attempt,'input_hash',job.input_hash,'result_schema',p_event->>'result_schema',
    'result',applied,'completed_at',at_value));
   job.status:='succeeded';job.result:=applied;job.lease_token_digest:=null;job.lease_expires_at:=null;
  end if;
 end if;
 if safe_error is not null then
  job.error:=safe_error;job.lease_token_digest:=null;job.lease_expires_at:=null;
  if safe_error->'retryable'='true' and coalesce((job.stage_attempts->>job.stage)::integer,0)<3 then job.status:='queued';job.dispatch_generation:=job.dispatch_generation+1;
   job.available_at:=at_value+make_interval(secs=>least(300,15*power(2,greatest(coalesce((job.stage_attempts->>job.stage)::integer,1)-1,0)))::double precision);
  elsif safe_error->>'code'='INPUT_CHANGED' then job.status:='waiting_for_input';else job.status:='failed';end if;
 end if;
 update eps.jobs set status=job.status,stage=job.stage,completed_stages=job.completed_stages,result=job.result,error=job.error,last_event_sequence=sequence_value,heartbeat_at=job.heartbeat_at,
  lease_expires_at=job.lease_expires_at,lease_token_digest=job.lease_token_digest,available_at=job.available_at,dispatch_generation=job.dispatch_generation,progress_completed=job.progress_completed,
  progress_total=job.progress_total,row_version=row_version+1,updated_at=at_value where id=job.id;
 if job.status='queued' then insert into eps.outbox_events(job_id,stage,input_hash,dispatch_generation,dedupe_key,available_at)
  values(job.id,job.stage,job.input_hash,job.dispatch_generation,job.id::text||':'||job.dispatch_generation::text,job.available_at);end if;
 receipt:=receipt||jsonb_build_object('applied',true,'job_status',job.status);
 insert into eps.job_events(job_id,attempt_id,event_id,sequence,stage,event_type,payload_digest,receipt)values(job.id,attempt,p_event->>'event_id',sequence_value,p_event->>'stage',p_event->>'event_type',digest,receipt);
 return receipt;
end$$;

-- 1. One native image: the portrait pin follows the frame pin from now on, and is realigned once here.
create function eps.framing_follow_native_pin() returns trigger language plpgsql security definer set search_path='' as $$begin
 update eps.portrait_framing_config set native_image_id=new.native_image_id where id and native_image_id is distinct from new.native_image_id;
 return null;
end$$;
grant create on schema eps to eps_framing_owner;
alter function eps.framing_follow_native_pin() owner to eps_framing_owner;
revoke create on schema eps from eps_framing_owner;
revoke all on function eps.framing_follow_native_pin() from public,anon,authenticated,service_role;
create trigger framing_follow_native_pin after update of native_image_id on eps.frame_extraction_config for each row
 when(new.native_image_id is not null and new.native_image_id is distinct from old.native_image_id) execute function eps.framing_follow_native_pin();
update eps.portrait_framing_config c set native_image_id=f.native_image_id from eps.frame_extraction_config f
 where c.id and f.native_image_id is not null and c.native_image_id is distinct from f.native_image_id;

do $m63_check$declare e jsonb;begin
 if(select count(*)from pg_proc p join pg_temp.m63_acl a on a.oid=p.oid and a.proowner=p.proowner and a.acl=p.proacl::text)<>2 then raise exception'M63_ACL_CHANGED';end if;
 if(select proowner::regrole::text from pg_proc where oid='eps.framing_follow_native_pin()'::regprocedure)<>'eps_framing_owner'
 or has_function_privilege('public','eps.framing_follow_native_pin()','execute') or has_schema_privilege('eps_framing_owner','eps','create') then raise exception'M63_TRIGGER_FUNCTION_RIGHTS';end if;
 if not exists(select 1 from pg_trigger where tgrelid='eps.frame_extraction_config'::regclass and tgname='framing_follow_native_pin' and tgenabled='O') then raise exception'M63_TRIGGER_MISSING';end if;
 if exists(select 1 from eps.frame_extraction_config f,eps.portrait_framing_config c where f.native_image_id is not null and c.native_image_id is distinct from f.native_image_id)
  then raise exception'M63_PIN_NOT_ALIGNED';end if;
 e:=eps.framing_error('DETECTOR_BUSY',true);
 if e->>'code'<>'DETECTOR_BUSY' or e->'retryable'<>'true' or e#>>'{details,reason}' is null or e->>'message'<>e#>>'{details,reason}' then raise exception'M63_ERROR_SHAPE';end if;
 if(select prosrc from pg_proc where oid='eps.record_framing_job_event(jsonb)'::regprocedure)not like'%DETECTOR_TIMEOUT%reason_code%15*power%' then raise exception'M63_NOT_APPLIED';end if;
end$m63_check$;
drop table pg_temp.m63_acl;

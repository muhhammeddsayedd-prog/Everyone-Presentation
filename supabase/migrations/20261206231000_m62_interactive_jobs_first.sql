-- m62: interactive jobs are claimed before bulk media scans (owner report 2026-12-06: a cast breakdown upload stuck at
-- "The reading service is busy"). eps.claim_job_outbox offered pending dispatches strictly oldest first. A cast rescan
-- of ~380 people queued ~1,100 stage dispatches, each re-queued at the back after every stage, so a breakdown (three
-- stages) waited behind the whole rescan for hours. Now dispatches of candidate_scan, frame_extract,
-- candidate_appearance and portrait_framing are offered only after every other ready dispatch; order inside each group
-- is unchanged (available_at, id). Locking, lease, eligibility and dead-letter rules are byte-for-byte the same.
-- Additive: one function body replaced in place (pinned by md5); owner and grants are kept and re-checked. After m61.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m62_target$begin
 if current_user<>'postgres'then raise exception'M62_TARGET_REQUIRED';end if;
 if to_regprocedure('eps.profile_slide_facts(uuid,jsonb)')is null then raise exception'M62_REQUIRES_M61';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.claim_job_outbox(integer)'::regprocedure)<>'7960774c0cc094f10db2daaa13cf5441'then raise exception'M62_TARGET_CHANGED';end if;
end$m62_target$;

create temp table m62_acl as select proowner,proacl::text acl from pg_proc where oid='eps.claim_job_outbox(integer)'::regprocedure;

create or replace function eps.claim_job_outbox(p_limit integer default 25) returns jsonb language plpgsql security definer set search_path='' as $$
declare candidate record; event eps.outbox_events; job eps.jobs; token text; leases jsonb:='[]'; changed integer; begin
  perform set_config('eps.jobs.mode','dispatcher',true);
  if p_limit is null or p_limit not between 1 and 100 then perform eps.fail('INVALID_REQUEST','Bounded dispatch batch required.',400); end if;
  -- All mutators lock JOB before OUTBOX. This bounded initial read holds no row
  -- locks; both parent identity and eligibility are rechecked after parent lock.
  -- m62: interactive work (breakdown reading, renders, exports, fit checks) is offered before bulk media scans, so
  -- a large cast rescan cannot keep a person waiting; oldest first inside each group, as before.
  for candidate in select o.id,o.job_id from eps.outbox_events o join eps.jobs j on j.id=o.job_id
      where o.status='pending' and o.available_at<=clock_timestamp() or o.status='leased' and o.lease_expires_at<=clock_timestamp()
      order by j.kind in('candidate_scan','frame_extract','candidate_appearance','portrait_framing'),o.available_at,o.id limit least(1000,greatest(100,p_limit*10)) loop
    exit when jsonb_array_length(leases)>=p_limit;
    select * into job from eps.jobs where id=candidate.job_id for update skip locked;
    if not found then continue; end if;
    select * into event from eps.outbox_events current_event where current_event.id=candidate.id and current_event.job_id=job.id
      and (current_event.status='pending' and current_event.available_at<=clock_timestamp() or current_event.status='leased' and current_event.lease_expires_at<=clock_timestamp()) for update skip locked;
    if not found then continue; end if;
    if job.status not in('queued','running') or job.cancel_requested_at is not null or job.stage<>event.stage or job.dispatch_generation<>event.dispatch_generation or job.input_hash<>event.input_hash then
      update eps.outbox_events set status='dead',lease_token_digest=null,lease_expires_at=null,last_error=jsonb_build_object('code','DISPATCH_OBSOLETE','message','Dispatch no longer names the current job stage.','details','{}'::jsonb,'retryable',false) where id=event.id; continue;
    end if;
    if event.attempt_count>=5 then
      update eps.outbox_events set status='dead',lease_token_digest=null,lease_expires_at=null,last_error=jsonb_build_object('code','DISPATCH_UNAVAILABLE','message','The processing request could not be dispatched.','details','{}'::jsonb,'retryable',true) where id=event.id;
      if job.status='queued' then update eps.jobs set status='failed',error=jsonb_build_object('code','DISPATCH_UNAVAILABLE','message','The processing request could not be dispatched.','details','{}'::jsonb,'retryable',true),row_version=row_version+1,updated_at=clock_timestamp() where id=job.id; end if; continue;
    end if;
    token:=rtrim(translate(encode(extensions.gen_random_bytes(32),'base64'),'+/','-_'),'=');
    update eps.outbox_events set status='leased',attempt_count=attempt_count+1,lease_token_digest=encode(sha256(convert_to(token,'UTF8')),'hex'),lease_expires_at=clock_timestamp()+interval '90 seconds' where id=event.id;
    get diagnostics changed=row_count; if changed<>1 then perform eps.fail('INVALID_TRANSITION','Dispatch changed while claiming.',409); end if;
    leases:=leases||jsonb_build_array(jsonb_build_object('id',event.id,'lease_token',token,'lease_expires_at',(select lease_expires_at from eps.outbox_events where id=event.id),
      'envelope',jsonb_build_object('event_id',event.id,'event_type','job.stage_ready','contract_version','1.0','job_id',job.id,'kind',job.kind,'stage',job.stage,'input_hash',job.input_hash,'correlation_id',job.correlation_id)));
  end loop;
  return jsonb_build_object('leases',leases);
end $$;

do $m62_check$begin
 if(select count(*)from pg_proc p join pg_temp.m62_acl a on a.proowner=p.proowner and a.acl=p.proacl::text where p.oid='eps.claim_job_outbox(integer)'::regprocedure)<>1
  then raise exception'M62_ACL_CHANGED';end if;
 if(select position('candidate_appearance' in prosrc)from pg_proc where oid='eps.claim_job_outbox(integer)'::regprocedure)=0 then raise exception'M62_NOT_APPLIED';end if;
end$m62_check$;
drop table pg_temp.m62_acl;

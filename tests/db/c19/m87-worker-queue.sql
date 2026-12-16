-- c19 (20261217150000_m87_worker_queue): recovery examines only jobs that can need it (running jobs, queued jobs with a
-- rejected dispatch), bounded per run, with the same outcomes; database-only finishing stages are claimed ahead of bulk
-- extraction and the frames-zero backfill stays out of the interactive lane. Disposable replica only, as supabase_admin,
-- after m87. Synthetic records only (the snapshot's name-only people and tape metadata, no bytes); one transaction,
-- rolled back; the last line is one JSON result.
-- `psql -v pre=1` runs only the outcome checks shared with the recovery before m87 (on a replica without m87): they must
-- pass on both, which shows the outcomes are unchanged; the scale part then only reports the old timing.
\set ON_ERROR_STOP on
\if :{?pre}
\set m87 false
\else
\set m87 true
\endif
begin;
select set_config('c87.m87',:'m87',false) \gset c87_
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table c87_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C87_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c87_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
-- The worker's call: eps.recover_job_stages as the runtime role; returns {"recovered":n,"ms":elapsed}.
create function pg_temp.recover(p_limit integer) returns jsonb language plpgsql as $$declare r jsonb;t timestamptz:=clock_timestamp();begin
 execute 'set local role eps_jobs_executor';r:=eps.recover_job_stages(p_limit);execute 'reset role';
 return r||jsonb_build_object('ms',round(extract(epoch from clock_timestamp()-t)*1000));
end$$;
-- finish_job_outbox(accepted=false) on the job's newest dispatch: pending again, attempt counted, error recorded.
create function pg_temp.reject(p_job uuid) returns void language sql as $$
 update eps.outbox_events set status='pending',attempt_count=attempt_count+1,lease_token_digest=null,lease_expires_at=null,available_at=clock_timestamp()+interval'2 seconds',
  last_error=jsonb_build_object('code','DISPATCH_UNAVAILABLE','message','The processing request could not be dispatched.','details','{}'::jsonb,'retryable',true)
 where id=(select id from eps.outbox_events where job_id=p_job order by dispatch_generation desc limit 1)
$$;
-- A claimed stage: running with a lease (live or expired) and one attempt recorded.
create function pg_temp.run(p_job uuid,p_expires timestamptz,p_attempts integer) returns void language plpgsql as $$begin
 perform set_config('session_replication_role','replica',true);
 update eps.jobs set status='running',current_attempt_id=gen_random_uuid(),lease_token_digest=encode(sha256(convert_to(p_job::text,'UTF8')),'hex'),lease_expires_at=p_expires,
  attempt=p_attempts,stage_attempts=jsonb_build_object(stage,p_attempts),row_version=row_version+1 where id=p_job;
 update eps.outbox_events set status='delivered',delivered_at=clock_timestamp(),attempt_count=1 where job_id=p_job;
 perform set_config('session_replication_role','origin',true);
end$$;
-- A tape changed after its frame job was queued (frame_source_matches compares the media row version).
create function pg_temp.touch_media(p_job uuid) returns void language plpgsql as $$begin
 perform set_config('session_replication_role','replica',true);
 update eps.candidate_media set row_version=row_version+1 where id=(select candidate_media_id from eps.frame_extraction_requests where job_id=p_job);
 perform set_config('session_replication_role','origin',true);
end$$;

-- Seed: one producer; frame extraction and face detection enabled.
insert into auth.users(id,instance_id,aud,role,email) values
 ('c87f0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c87-producer@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c87f0000-0000-4000-8000-0000000000a1',capability
 from unnest(array['projects.read','workspaces.read','workspaces.write','cast.read','cast.upload','cast.write','operations.read']) capability;
update eps.frame_extraction_config set enabled=true,native_image_id='sha256:'||repeat('e',64) where id;
update eps.portrait_framing_config set enabled=true,detector_version='portrait-subject.v1',native_image_id='sha256:'||repeat('9',64);
-- Three projects for face detection (P3's requester loses write access later).
insert into public.projects(id,name) select ('c87f0000-0000-4000-8000-00000000c00'||n)::uuid,'C87 synthetic project '||n from generate_series(1,3) n;
insert into public.project_memberships(project_id,principal_id,can_write) select ('c87f0000-0000-4000-8000-00000000c00'||n)::uuid,'c87f0000-0000-4000-8000-0000000000a1',true from generate_series(1,3) n;
insert into eps.workspaces(id,project_id) select ('c87f0000-0000-4000-8000-00000000d00'||n)::uuid,('c87f0000-0000-4000-8000-00000000c00'||n)::uuid from generate_series(1,3) n;
set local session_replication_role=replica;
insert into eps.workspace_candidates(workspace_id,candidate_id,portrait_asset_id,portrait_source,media_selection_state)
select ('c87f0000-0000-4000-8000-00000000d00'||n)::uuid,candidate_id,asset_id,'photo','pinned' from(
 select candidate_id,asset_id,row_number()over(order by candidate_id) n from(select distinct on(p.candidate_id) p.candidate_id,p.asset_id from eps.candidate_photos p
  join eps.media_assets a on a.id=p.asset_id and a.status='ready' order by p.candidate_id,p.position) x order by candidate_id limit 3) y;
set local session_replication_role=origin;
create temp table c87_jobs(name text primary key,id uuid not null);
do $s$declare m record;j uuid;n integer:=0;begin
 -- Seven frames-zero jobs (one per tape) for the frame cases F1..F7.
 for m in select cm.id from eps.candidate_media cm join eps.media_assets v on v.id=cm.source_asset_id and v.status='ready' and v.purpose='candidate_video'
   where cm.duplicate_of_media_id is null order by cm.id loop
  j:=eps.frame_zero_enqueue(m.id,'c87f0000-0000-4000-8000-0000000000a1',clock_timestamp());
  if j is not null then n:=n+1;insert into c87_jobs values('F'||n,j);end if;
  exit when n=7;
 end loop;
 for n in 1..3 loop
  perform eps.framing_enqueue(('c87f0000-0000-4000-8000-00000000d00'||n)::uuid,'c87f0000-0000-4000-8000-0000000000a1',
   (select array_agg(portrait_asset_id) from eps.workspace_candidates where workspace_id=('c87f0000-0000-4000-8000-00000000d00'||n)::uuid));
  insert into c87_jobs select 'P'||n,id from eps.jobs where kind='portrait_framing' and workspace_id=('c87f0000-0000-4000-8000-00000000d00'||n)::uuid;
 end loop;
 perform pg_temp.ok('seed',(select count(*) from c87_jobs)=10 and (select count(*) from eps.jobs where status='queued')=10,(select jsonb_object_agg(name,id) from c87_jobs));
end$s$;

-- 1. Outcomes (identical before and after m87, except F7: see below).
-- F1 expired lease, 1 attempt -> queued again (LEASE_EXPIRED, next dispatch). F2 expired lease, 3 attempts -> failed.
-- F3 queued, tape changed, dispatch rejected -> waiting_for_input. F4 running (live lease), tape changed -> waiting.
-- F5 running, live lease -> untouched. F6 queued, dispatch rejected but nothing changed -> untouched.
-- F7 queued, tape changed, never dispatched: before m87 found by the full scan; after m87 found once its dispatch is
-- rejected (the claim refuses it with INPUT_CHANGED).
-- P1 detection lease expired -> queued again. P2 picture changed, dispatch rejected -> waiting_for_input.
-- P3 requester lost write access, dispatch rejected -> failed PERMISSION_CHANGED.
do $o$declare f1 uuid;f2 uuid;f3 uuid;f4 uuid;f5 uuid;f6 uuid;f7 uuid;p1 uuid;p2 uuid;p3 uuid;r jsonb;before jsonb;job eps.jobs;m87 boolean:=current_setting('c87.m87')::boolean;begin
 select id into f1 from c87_jobs where name='F1';select id into f2 from c87_jobs where name='F2';select id into f3 from c87_jobs where name='F3';
 select id into f4 from c87_jobs where name='F4';select id into f5 from c87_jobs where name='F5';select id into f6 from c87_jobs where name='F6';
 select id into f7 from c87_jobs where name='F7';select id into p1 from c87_jobs where name='P1';select id into p2 from c87_jobs where name='P2';
 select id into p3 from c87_jobs where name='P3';
 perform pg_temp.run(f1,clock_timestamp()-interval'1 minute',1);perform pg_temp.run(f2,clock_timestamp()-interval'2 minutes',3);
 perform pg_temp.touch_media(f3);perform pg_temp.reject(f3);
 perform pg_temp.run(f4,clock_timestamp()+interval'1 minute',1);perform pg_temp.touch_media(f4);
 perform pg_temp.run(f5,clock_timestamp()+interval'1 minute',1);
 perform pg_temp.reject(f6);
 perform pg_temp.touch_media(f7);
 perform pg_temp.run(p1,clock_timestamp()-interval'30 seconds',1);
 perform set_config('session_replication_role','replica',true);
 update eps.media_assets set sha256=repeat('7',64) where id=(select (input#>>'{media,0,asset_id}')::uuid from eps.jobs where id=p2);
 update public.project_memberships set can_write=false where project_id='c87f0000-0000-4000-8000-00000000c003';
 perform set_config('session_replication_role','origin',true);
 perform pg_temp.reject(p2);perform pg_temp.reject(p3);
 select jsonb_object_agg(id,to_jsonb(j)) into before from eps.jobs j where id in(f5,f6);
 r:=pg_temp.recover(25);
 perform pg_temp.ok('recovered_count',(r->>'recovered')::int=case when m87 then 7 else 8 end,r);
 select * into job from eps.jobs where id=f1;
 perform pg_temp.ok('f1_requeued',job.status='queued' and job.error->>'code'='LEASE_EXPIRED' and job.dispatch_generation=2 and job.lease_token_digest is null
  and job.available_at between clock_timestamp() and clock_timestamp()+interval'3 seconds'
  and exists(select 1 from eps.outbox_events o where o.job_id=f1 and o.dispatch_generation=2 and o.status='pending' and o.available_at=job.available_at),to_jsonb(job));
 select * into job from eps.jobs where id=f2;
 perform pg_temp.ok('f2_exhausted',job.status='failed' and job.error->>'code'='RETRY_EXHAUSTED' and job.dispatch_generation=1
  and not exists(select 1 from eps.outbox_events o where o.job_id=f2 and o.dispatch_generation=2),to_jsonb(job));
 select * into job from eps.jobs where id=f3;
 perform pg_temp.ok('f3_input_changed',job.status='waiting_for_input' and job.error->>'code'='INPUT_CHANGED',to_jsonb(job));
 select * into job from eps.jobs where id=f4;
 perform pg_temp.ok('f4_running_obsolete',job.status='waiting_for_input' and job.error->>'code'='INPUT_CHANGED' and job.lease_expires_at is null,to_jsonb(job));
 perform pg_temp.ok('f5_f6_untouched',(select jsonb_object_agg(id,to_jsonb(j)) from eps.jobs j where id in(f5,f6))=before);
 select * into job from eps.jobs where id=f7;
 if m87 then
  perform pg_temp.ok('f7_waits_for_rejection',job.status='queued' and job.row_version=1,to_jsonb(job));
  perform pg_temp.reject(f7);r:=pg_temp.recover(25);select * into job from eps.jobs where id=f7;
  perform pg_temp.ok('f7_after_rejection',(r->>'recovered')::int=1 and job.status='waiting_for_input' and job.error->>'code'='INPUT_CHANGED',to_jsonb(job));
 else
  perform pg_temp.ok('f7_full_scan',job.status='waiting_for_input' and job.error->>'code'='INPUT_CHANGED',to_jsonb(job));
 end if;
 select * into job from eps.jobs where id=p1;
 perform pg_temp.ok('p1_requeued',job.status='queued' and job.error->>'code'='LEASE_EXPIRED' and job.dispatch_generation=2
  and exists(select 1 from eps.outbox_events o where o.job_id=p1 and o.dispatch_generation=2 and o.status='pending'),to_jsonb(job));
 select * into job from eps.jobs where id=p2;
 perform pg_temp.ok('p2_input_changed',job.status='waiting_for_input' and job.error->>'code'='INPUT_CHANGED',to_jsonb(job));
 select * into job from eps.jobs where id=p3;
 perform pg_temp.ok('p3_permission',job.status='failed' and job.error->>'code'='PERMISSION_CHANGED',to_jsonb(job));
 -- Nothing more to do: a second run changes nothing.
 r:=pg_temp.recover(25);
 perform pg_temp.ok('second_run_idle',(r->>'recovered')::int=0,r);
end$o$;

-- 2. The per-run limit: n <= p_limit, the rest next run (as before).
do $l$declare r jsonb;total integer:=0;runs integer:=0;begin
 -- Five more expired leases: three frame cuts (F1 again, F5 now expired) and two detections.
 perform pg_temp.run(id,clock_timestamp()-interval'1 minute',1) from c87_jobs where name in('F1','F5','F6','P1','P2') and
  (select status from eps.jobs where id=c87_jobs.id) in('queued','running','waiting_for_input');
 loop
  r:=pg_temp.recover(2);runs:=runs+1;
  perform pg_temp.ok('limit_respected_'||runs,(r->>'recovered')::int<=2,r);
  total:=total+(r->>'recovered')::int;
  exit when (r->>'recovered')::int=0 or runs>5;
 end loop;
 perform pg_temp.ok('limit_rest_next_run',total=5 and runs=4,jsonb_build_object('total',total,'runs',runs));
end$l$;

-- 3. Scale (production shape on 2026-12-16): ~6,000 queued frames-zero cuts, 250 queued face detections, two expired
-- frame leases and three rejected dispatches of changed tapes. One recovery run must stay well under the worker's 8 s.
insert into public.projects(id,name) select ('c87f0000-0000-4000-8000-0000000c'||lpad(n::text,4,'0'))::uuid,'C87 scale project '||n from generate_series(1,25) n;
insert into public.project_memberships(project_id,principal_id,can_write) select ('c87f0000-0000-4000-8000-0000000c'||lpad(n::text,4,'0'))::uuid,'c87f0000-0000-4000-8000-0000000000a1',true from generate_series(1,25) n;
insert into eps.workspaces(id,project_id) select ('c87f0000-0000-4000-8000-0000000d'||lpad(n::text,4,'0'))::uuid,('c87f0000-0000-4000-8000-0000000c'||lpad(n::text,4,'0'))::uuid from generate_series(1,25) n;
set local session_replication_role=replica;
insert into eps.workspace_candidates(workspace_id,candidate_id,portrait_asset_id,portrait_source,media_selection_state)
select ('c87f0000-0000-4000-8000-0000000d'||lpad((1+(row_number()over(order by candidate_id)-1)%25)::text,4,'0'))::uuid,candidate_id,asset_id,'photo','pinned' from(
 select distinct on(p.candidate_id) p.candidate_id,p.asset_id from eps.candidate_photos p join eps.media_assets a on a.id=p.asset_id and a.status='ready'
 where p.candidate_id not in(select candidate_id from eps.workspace_candidates) order by p.candidate_id,p.position limit 3000) x;
set local session_replication_role=origin;
select sum(eps.framing_enqueue(w.id,'c87f0000-0000-4000-8000-0000000000a1',(select array_agg(distinct portrait_asset_id) from eps.workspace_candidates where workspace_id=w.id)))
 from eps.workspaces w where w.id::text like 'c87f0000-0000-4000-8000-0000000d%' \gset scale_
select eps.frame_zero_backfill('c87f0000-0000-4000-8000-0000000000a1',2000,0) \gset
select eps.frame_zero_backfill('c87f0000-0000-4000-8000-0000000000a1',2000,0) \gset
select eps.frame_zero_backfill('c87f0000-0000-4000-8000-0000000000a1',2000,0) \gset
-- Statistics as on the live database (thousands of jobs and dispatches). A fresh replica's jobs table looks empty to the
-- planner while this transaction holds 6,000 rows; live never does.
analyze eps.jobs,eps.outbox_events,eps.frame_extraction_requests;
do $x$declare r jsonb;q integer;pf integer;exp uuid[];rej uuid[];m87 boolean:=current_setting('c87.m87')::boolean;begin
 select count(*) filter(where kind='frame_extract'),count(*) filter(where kind='portrait_framing') into q,pf from eps.jobs where status='queued';
 perform pg_temp.ok('scale_seed',q>=5900 and pf>=250,jsonb_build_object('frame_extract',q,'portrait_framing',pf));
 select array_agg(id) into exp from(select id from eps.jobs where kind='frame_extract' and status='queued' and correlation_id like 'frames-zero:%' order by id limit 2) x;
 select array_agg(id) into rej from(select id from eps.jobs where kind='frame_extract' and status='queued' and correlation_id like 'frames-zero:%' order by id desc limit 3) x;
 perform pg_temp.run(id,timestamptz '2026-12-14 19:34:00+00',1) from unnest(exp) id;
 perform pg_temp.touch_media(id),pg_temp.reject(id) from unnest(rej) id;
 r:=pg_temp.recover(25);
 if not m87 then
  insert into c87_result values('old_scale_timing',r) on conflict(key) do update set value=excluded.value;return;
 end if;
 perform pg_temp.ok('scale_recovered',(r->>'recovered')::int=5
  and (select count(*) from eps.jobs where id=any(exp) and status='queued' and error->>'code'='LEASE_EXPIRED' and dispatch_generation=2)=2
  and (select count(*) from eps.jobs where id=any(rej) and status='waiting_for_input' and error->>'code'='INPUT_CHANGED')=3,r);
 perform pg_temp.ok('scale_timing_ms',(r->>'ms')::numeric<2000,r);
 -- Worst case: 3,000 dispatches rejected at once (say, a worker on the wrong native image). At most 50 per kind are
 -- examined per run; none of them changed, so none is touched.
 perform pg_temp.reject(id) from(select id from eps.jobs where kind='frame_extract' and status='queued' order by id limit 3000) x;
 r:=pg_temp.recover(25);
 perform pg_temp.ok('mass_rejection_timing_ms',(r->>'recovered')::int=0 and (r->>'ms')::numeric<2000,r);
 perform pg_temp.ok('mass_rejection_untouched',(select count(*) from eps.jobs where kind='frame_extract' and status='queued')=q-3,to_jsonb(q));
 -- Idle queue of the same size, nothing rejected or running: the run is a few index reads.
 update eps.outbox_events set last_error=null where last_error is not null;
 r:=pg_temp.recover(25);
 perform pg_temp.ok('idle_scale_timing_ms',(r->>'recovered')::int=0 and (r->>'ms')::numeric<500,r);
end$x$;

\if :m87
-- 4. Claim order: database-only finishing stages with interactive work; frames-zero never in the interactive lane.
set local session_replication_role=replica;
update eps.outbox_events set status='dead' where status in('pending','leased');
insert into eps.jobs(id,workspace_id,requested_by,kind,resource_id,input,input_hash,dedupe_key,stage,correlation_id)
select ('c87f0000-0000-4000-8000-00000000f00'||n)::uuid,'c87f0000-0000-4000-8000-00000000d001','c87f0000-0000-4000-8000-0000000000a1',k,gen_random_uuid(),i,repeat(n::text,64),
 encode(sha256(convert_to('c87f'||n,'UTF8')),'hex'),st,c
from(values
 (1,'frame_extract','extract_frames','{"configuration":{"implementation_version":"frame-extraction.v1"}}'::jsonb,'frames-zero:c87-1'),   -- backfill cut, 2 h old
 (2,'candidate_scan','prepare_candidate','{}'::jsonb,'c87f-2'),                                                                       -- bulk scan, 110 min old
 (3,'frame_extract','extract_frames','{"configuration":{"implementation_version":"frame-extraction.v1"}}'::jsonb,'c87f-3'),            -- a person's own cut, 90 min
 (4,'presentation_render','prepare_presentation','{}'::jsonb,'c87f-4'),                                                               -- interactive, 1 h
 (5,'frame_extract','apply_frames','{"configuration":{"implementation_version":"frame-extraction.v1"}}'::jsonb,'frames-zero:c87-5'),  -- backfill apply, 30 min
 (6,'candidate_scan','apply_candidate','{}'::jsonb,'c87f-6'),                                                                         -- scan apply, 20 min
 (7,'portrait_framing','detect_subjects','{}'::jsonb,'c87f-7'),                                                                       -- detection, now
 (8,'frame_extract','apply_frames','{"configuration":{"implementation_version":"frame-auto.v1"}}'::jsonb,'c87f-8'))                   -- auto apply, 10 min
 v(n,k,st,i,c);
insert into eps.outbox_events(job_id,stage,input_hash,dispatch_generation,dedupe_key,available_at)
select j.id,j.stage,j.input_hash,1,j.id::text||':1',clock_timestamp()-case right(j.id::text,1) when '1' then interval'2 hours' when '2' then interval'110 minutes'
 when '3' then interval'90 minutes' when '4' then interval'1 hour' when '5' then interval'30 minutes' when '6' then interval'20 minutes' when '8' then interval'10 minutes' else interval'1 second' end
from eps.jobs j where j.id::text like 'c87f0000-0000-4000-8000-00000000f00%';
set local session_replication_role=origin;
do $c$declare got text[];begin
 execute 'set local role eps_jobs_dispatcher';
 select array_agg((e->'envelope'->>'kind')||':'||(e->'envelope'->>'stage') order by o) into got from jsonb_array_elements(eps.claim_job_outbox(20)->'leases') with ordinality x(e,o);
 execute 'reset role';
 perform pg_temp.ok('claim_order',got=array['presentation_render:prepare_presentation','frame_extract:apply_frames','candidate_scan:apply_candidate','frame_extract:apply_frames',
  'portrait_framing:detect_subjects','frame_extract:extract_frames','candidate_scan:prepare_candidate','frame_extract:extract_frames'],to_jsonb(got));
end$c$;
update eps.outbox_events set status='pending',attempt_count=0,lease_token_digest=null,lease_expires_at=null where job_id::text like 'c87f0000-0000-4000-8000-00000000f00%';
do $c$declare got text[];begin
 -- One at a time, as the worker claims: the backfill's apply step comes before the older bulk cuts.
 execute 'set local role eps_jobs_dispatcher';
 select array_agg(e->'envelope'->>'correlation_id') into got from(select jsonb_array_elements(eps.claim_job_outbox(1)->'leases') e union all
  select jsonb_array_elements(eps.claim_job_outbox(1)->'leases') e) x;
 execute 'reset role';
 perform pg_temp.ok('one_at_a_time',got=array['c87f-4','frames-zero:c87-5'],to_jsonb(got));
end$c$;
update eps.outbox_events set status='pending',attempt_count=0,lease_token_digest=null,lease_expires_at=null where job_id::text like 'c87f0000-0000-4000-8000-00000000f00%';
do $c$declare got text[];begin
 execute 'set local role eps_jobs_dispatcher';perform set_config('eps.claim_lane','interactive',true);
 select array_agg(e->'envelope'->>'correlation_id' order by o) into got from jsonb_array_elements(eps.claim_job_outbox(20)->'leases') with ordinality x(e,o);
 perform set_config('eps.claim_lane','',true);execute 'reset role';
 -- Interactive lane: no frames-zero (cut or apply), no scans, no automatic frame runs; a person's own cut still allowed.
 perform pg_temp.ok('interactive_lane',got=array['c87f-4','c87f-7','c87f-3'],to_jsonb(got));
end$c$;
update eps.outbox_events set status='pending',attempt_count=0,lease_token_digest=null,lease_expires_at=null where job_id::text like 'c87f0000-0000-4000-8000-00000000f00%';

-- 5. Same functions, owners, rights and result shapes for the worker in production; the index is partial and small.
select pg_temp.ok('owners_rights',
 (select array_agg(p.oid::regprocedure::text||'|'||pg_get_userbyid(p.proowner)||'|'||p.prosecdef order by p.oid::regprocedure::text) from pg_proc p where p.oid in(
  'eps.claim_job_outbox(integer)'::regprocedure,'eps.recover_job_stages(integer)'::regprocedure,'eps.recover_frame_job_stages(integer)'::regprocedure,
  'eps.recover_framing_job_stages(integer)'::regprocedure,'eps.recover_candidate_job_stages(integer)'::regprocedure))=array[
  'eps.claim_job_outbox(integer)|eps_jobs_owner|true','eps.recover_candidate_job_stages(integer)|eps_candidate_stage_owner|true',
  'eps.recover_frame_job_stages(integer)|eps_candidate_stage_owner|true','eps.recover_framing_job_stages(integer)|eps_framing_owner|true',
  'eps.recover_job_stages(integer)|eps_specs_stage_owner|true']
 and has_function_privilege('eps_jobs_executor','eps.recover_job_stages(integer)','EXECUTE')
 and has_function_privilege('eps_jobs_dispatcher','eps.claim_job_outbox(integer)','EXECUTE')
 and not has_function_privilege('eps_jobs_executor','eps.recover_frame_job_stages(integer)','EXECUTE')
 and not has_function_privilege('public','eps.recover_job_stages(integer)','EXECUTE')
 and not has_function_privilege('authenticated','eps.claim_job_outbox(integer)','EXECUTE'));
select pg_temp.ok('no_new_functions',not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='eps' and p.proname like 'm87%'));
select pg_temp.ok('index',(select pg_get_indexdef('eps.outbox_rejected_dispatch'::regclass))
 ='CREATE INDEX outbox_rejected_dispatch ON eps.outbox_events USING btree (job_id, available_at) WHERE ((status = ANY (ARRAY[''pending''::text, ''leased''::text])) AND (last_error IS NOT NULL))');
select pg_temp.ok('result_shapes',(select jsonb_typeof(eps.recover_job_stages(1)->'recovered')='number')
 and (select array_agg(k) from jsonb_object_keys(eps.claim_job_outbox(1)) k)=array['leases']);
\endif
select jsonb_build_object('result','passed','m87',:'m87'::boolean,'checks',count(*),'names',jsonb_agg(key order by key),
 'timings',jsonb_object_agg(key,value) filter(where key like '%timing%')) from c87_result;
rollback;

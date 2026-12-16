-- m87 (c19, worker queue): stage recovery finishes again, and database-only finishing stages are not starved by bulk
-- extraction. Database-only; the worker in production (dpl_9SsZCP2v, 2026-12-08, native image 475bfdbb) keeps calling
-- the same functions with the same arguments and gets the same result shapes.
--
-- Found live on 2026-12-16 (history 137): every recovery run ended recovery_unconfirmed / RUNTIME_UNAVAILABLE after
-- ~10 s (the worker's query timeout; statement_timeout 8 s). eps.recover_job_stages and the per-kind recoveries it
-- calls checked every queued job on every run: recover_framing_job_stages locked and checked all ~255 queued
-- portrait_framing jobs, the specs loop and recover_candidate/frame_job_stages ran their source checks on every queued
-- job (~5,655 frame_extract rows of the frames-zero backfill, ~2.5 ms each). The transaction never finished, so two
-- frame_extract leases that expired on 2026-12-14 19:34 were never re-queued and rejected (INPUT_CHANGED) dispatches
-- never moved to waiting_for_input. Replica, 6,000 frames-zero jobs + 250 framing jobs: 15.8 s per run before.
--
--  1. Recovery examines only jobs that can need it: every running job (expired lease, or obsolete while running, as
--     before) and queued jobs that have a rejected dispatch (an outbox row pending/leased with last_error, written by
--     finish_job_outbox(accepted=false) when a claim fails, e.g. INPUT_CHANGED or PERMISSION_CHANGED). At most 50 per
--     kind per run, running first (oldest lease), then the rejected dispatches due soonest; the rest is next run.
--     What each examined job becomes is unchanged (same locks, checks, errors, backoff, outbox rows, counts and
--     {"recovered":n} with n <= p_limit). Patched in place in the eight recovery bodies (md5 pinned): the candidate
--     query of each loop gains "id=any(array(<scope>))"; nothing else in the bodies changes. A queued job whose source
--     changed before it was ever dispatched is no longer found by a full scan; its first dispatch is rejected by the
--     claim (INPUT_CHANGED / PERMISSION_CHANGED, as today) and the next recovery run moves it (waiting_for_input or
--     failed), within the dispatch retry window (5 attempts, 2 s doubling backoff).
--     New partial index eps.outbox_rejected_dispatch (job_id, available_at) where status in(pending,leased) and
--     last_error is not null: empty in normal operation.
--  2. eps.claim_job_outbox(integer) (as patched by m85): the database-only finishing stages of bulk kinds
--     (apply_frames, apply_candidate) are offered in the first group, ahead of bulk extraction (on 2026-12-16 apply_frames
--     waited behind thousands of older extract_frames rows of the frames-zero backfill); and the frames-zero backfill
--     (frame_extract with correlation_id 'frames-zero:%') is no longer taken by the c15 interactive lane. Order inside
--     each group (available_at, id), locking, lease, eligibility, dead-letter rules and m85's portrait_framing priority
--     are unchanged. Patched in place (md5 pinned).
-- Owners and grants of all nine functions are kept and re-checked; no function, role or grant is added, so the worker
-- login's executable set (checked by the worker at start) is unchanged. No table or data change besides the index.
-- Rollback / forward fix: see tracking/handoffs/2026-12-16-c19-worker-queue.md (the pre-m87 bodies are those of the
-- replica at history 137; drop index eps.outbox_rejected_dispatch). After 20261217100000 (m86). A second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m87_target$begin
 if current_user<>'postgres'then raise exception'M87_TARGET_REQUIRED';end if;
 if to_regclass('eps.outbox_rejected_dispatch')is not null then raise exception'M87_ALREADY_APPLIED';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.claim_job_outbox(integer)'::regprocedure)<>'cdcb6db4720d160744be9baa529dfccf'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_job_stages(integer)'::regprocedure)<>'356280b04dced0bedb26e4d0afb44176'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_framing_job_stages(integer)'::regprocedure)<>'4ad54596f4f35734ae7b4e42c28c3d2b'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_appearance_job_stages(integer)'::regprocedure)<>'b13257d65821050187e6cba8b6459084'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_export_job_stages(integer)'::regprocedure)<>'d7b442ff98c919739ae3ceaecf9fe3f1'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_presentation_job_stages(integer)'::regprocedure)<>'4b584c0f37c8c0a9d560f4cba106da26'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_review_job_stages(integer)'::regprocedure)<>'e29ce1f2bfc348625e2054126dfd1e3d'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_candidate_job_stages(integer)'::regprocedure)<>'a1cf2554e38235f93904abb0f9dde913'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_frame_job_stages(integer)'::regprocedure)<>'38a6234cbb0b1c022952d49db96526d3'
 then raise exception'M87_TARGET_CHANGED';end if;
end$m87_target$;

create temp table m87_acl as select oid,proowner,proacl::text acl,prosecdef,proconfig::text config from pg_proc where oid in(
 'eps.claim_job_outbox(integer)'::regprocedure,'eps.recover_job_stages(integer)'::regprocedure,'eps.recover_framing_job_stages(integer)'::regprocedure,
 'eps.recover_appearance_job_stages(integer)'::regprocedure,'eps.recover_export_job_stages(integer)'::regprocedure,
 'eps.recover_presentation_job_stages(integer)'::regprocedure,'eps.recover_review_job_stages(integer)'::regprocedure,
 'eps.recover_candidate_job_stages(integer)'::regprocedure,'eps.recover_frame_job_stages(integer)'::regprocedure);

-- Rejected dispatches by job (empty in normal operation).
create index outbox_rejected_dispatch on eps.outbox_events(job_id,available_at) where status in('pending','leased') and last_error is not null;

-- One exact text replacement inside a function body; the needle must occur exactly once.
create function pg_temp.m87_patch(p_function regprocedure,p_needle text,p_replacement text) returns void language plpgsql as $$
declare def text;begin
 def:=pg_get_functiondef(p_function);
 if(length(def)-length(replace(def,p_needle,'')))/length(p_needle)<>1 then raise exception'M87_SHAPE %',p_function;end if;
 execute replace(def,p_needle,p_replacement);
end$$;
-- The jobs of these kinds that can need recovery: running ones, and queued ones with a rejected dispatch. At most 50,
-- running first (oldest lease), then the rejected dispatches due soonest. Read with the calling owner's policies.
-- Both id sets are array(...) init-plans, computed once whatever the table statistics say (a semi-join planned for an
-- apparently empty jobs table re-scanned the rejected dispatches once per queued job: 7.8 s on a fresh replica).
create function pg_temp.m87_scope(p_kinds text) returns text language sql as $$
 select 'array(select s.id from eps.jobs s left join lateral(select min(o.available_at) next_at from eps.outbox_events o'
  ||' where o.job_id=s.id and o.status in(''pending'',''leased'') and o.last_error is not null) d on true'
  ||' where s.kind in('||p_kinds||') and s.status in(''queued'',''running'') and s.id=any(array(select r.id from eps.jobs r where r.status=''running'''
  ||' union all select o.job_id from eps.outbox_events o where o.status in(''pending'',''leased'') and o.last_error is not null))'
  ||' order by s.lease_expires_at nulls last,d.next_at nulls last,s.id limit 50)'
$$;

-- 1. Recovery: only jobs that can need it (m87 marks the scope in each body). 2. Claim order and the interactive lane.
do $m87_patch$begin
 perform pg_temp.m87_patch('eps.recover_job_stages(integer)'::regprocedure,
  'from eps.jobs pending_job where pending_job.status in(''queued'',''running'') and',
  'from eps.jobs pending_job where pending_job.status in(''queued'',''running'') and /* m87 */ pending_job.id=any('||pg_temp.m87_scope('''specs_extract''')||') and');
 perform pg_temp.m87_patch('eps.recover_framing_job_stages(integer)'::regprocedure,
  'where kind=''portrait_framing'' and status in(''queued'',''running'') order by',
  'where kind=''portrait_framing'' and status in(''queued'',''running'') and /* m87 */ id=any('||pg_temp.m87_scope('''portrait_framing''')||') order by');
 perform pg_temp.m87_patch('eps.recover_appearance_job_stages(integer)'::regprocedure,
  'where kind=''candidate_appearance'' and status in(''queued'',''running'') order by',
  'where kind=''candidate_appearance'' and status in(''queued'',''running'') and /* m87 */ id=any('||pg_temp.m87_scope('''candidate_appearance''')||') order by');
 perform pg_temp.m87_patch('eps.recover_export_job_stages(integer)'::regprocedure,
  'where kind=''presentation_export''and status in(''queued'',''running'')order by',
  'where kind=''presentation_export''and status in(''queued'',''running'') and /* m87 */ id=any('||pg_temp.m87_scope('''presentation_export''')||') order by');
 perform pg_temp.m87_patch('eps.recover_presentation_job_stages(integer)'::regprocedure,
  'where kind=''presentation_render''and status in(''queued'',''running'')order by',
  'where kind=''presentation_render''and status in(''queued'',''running'') and /* m87 */ id=any('||pg_temp.m87_scope('''presentation_render''')||') order by');
 perform pg_temp.m87_patch('eps.recover_review_job_stages(integer)'::regprocedure,
  'where kind in(''ai_suggestion'',''review_fit'')and status in(''queued'',''running'')order by',
  'where kind in(''ai_suggestion'',''review_fit'')and status in(''queued'',''running'') and /* m87 */ id=any('||pg_temp.m87_scope('''ai_suggestion'',''review_fit''')||') order by');
 perform pg_temp.m87_patch('eps.recover_candidate_job_stages(integer)'::regprocedure,
  'where j.kind=''candidate_scan'' and j.status in(''queued'',''running'')',
  'where j.kind=''candidate_scan'' and j.status in(''queued'',''running'') and /* m87 */ j.id=any('||pg_temp.m87_scope('''candidate_scan''')||')');
 perform pg_temp.m87_patch('eps.recover_frame_job_stages(integer)'::regprocedure,
  'where j.kind=''frame_extract'' and j.status in(''queued'',''running'')',
  'where j.kind=''frame_extract'' and j.status in(''queued'',''running'') and /* m87 */ j.id=any('||pg_temp.m87_scope('''frame_extract''')||')');

 perform pg_temp.m87_patch('eps.claim_job_outbox(integer)'::regprocedure,
  'or j.kind=''frame_extract'' and j.input#>>''{configuration,implementation_version}''=''frame-auto.v1''))',
  'or j.kind=''frame_extract'' and (j.input#>>''{configuration,implementation_version}''=''frame-auto.v1'' or j.correlation_id like ''frames-zero:%'')))');
 perform pg_temp.m87_patch('eps.claim_job_outbox(integer)'::regprocedure,
  'order by j.kind in(''candidate_scan'',''frame_extract'',''candidate_appearance''),o.available_at,o.id',
  '/* m87: database-only finishing stages join the first group */ order by j.kind in(''candidate_scan'',''frame_extract'',''candidate_appearance'') and o.stage not in(''apply_frames'',''apply_candidate''),o.available_at,o.id');
end$m87_patch$;

do $m87_check$begin
 if(select count(*)from pg_proc p join pg_temp.m87_acl a on a.oid=p.oid and a.proowner=p.proowner and a.acl=p.proacl::text and a.prosecdef=p.prosecdef
   and a.config is not distinct from p.proconfig::text)<>9 then raise exception'M87_ACL_CHANGED';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.claim_job_outbox(integer)'::regprocedure)<>'3fb30e208ed858f4d8f67b28ab2c8b49'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_job_stages(integer)'::regprocedure)<>'c9c727c67e02c6546848aa3fac7ea06e'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_framing_job_stages(integer)'::regprocedure)<>'f67e081427a4f9a529bee2ff7f4e910c'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_appearance_job_stages(integer)'::regprocedure)<>'22bfc303ce61340a264d8b06bf5b3c76'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_export_job_stages(integer)'::regprocedure)<>'e02a12aab8891f0ce1a71aa378ddcfe9'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_presentation_job_stages(integer)'::regprocedure)<>'dd75e9741ab9dffc820a334956a4a626'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_review_job_stages(integer)'::regprocedure)<>'bfc11808c5c916248d3d1c1471d94f9b'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_candidate_job_stages(integer)'::regprocedure)<>'bfec586278e7610aa717560260ab00e3'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.recover_frame_job_stages(integer)'::regprocedure)<>'1f1fa96b305767f0ffbe21057088658e'
 then raise exception'M87_NOT_APPLIED';end if;
end$m87_check$;
drop table pg_temp.m87_acl;
drop function pg_temp.m87_patch(regprocedure,text,text);
drop function pg_temp.m87_scope(text);

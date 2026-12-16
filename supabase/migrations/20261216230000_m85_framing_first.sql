-- m85 (c19 S4): face detection for pinned project pictures is interactive work, and each pending picture names the
-- job that is detecting its face. Floward NY run 2026-12-16 10:26–11:41 UTC: set_picture crop head_to_chest for 23
-- people, 17 stayed "framing_pending" with job_id null, so the agents had nothing to wait on.
--
--  1. eps.claim_job_outbox(integer): portrait_framing is no longer in m62's bulk group. Detection runs on one picture
--     a person just pinned (or the pinned pictures of a project being opened), so it is offered with breakdowns,
--     renders and exports, ahead of bulk candidate scans, appearance runs and frame backfills (on 2026-12-16 5,657
--     frame_extract dispatches were queued ahead of it). Order inside each group (available_at, id), locking, lease,
--     eligibility, dead-letter rules and the c15 interactive lane are unchanged. Patched in place (md5 pinned).
--  2. public.eps_request_portrait_framing(uuid): every subject gains `job`: for a picture still waiting for detection,
--     the newest queued/running portrait_framing job in this project that holds it ({id, status, created_at}), else
--     null. Counts, queueing and permissions are unchanged. Patched in place (md5 pinned).
--     RELEASE ORDER: the web reader (packages/domain/src/portrait-framing.ts) must accept the optional `job` key before
--     this migration is applied; the reader on the c19 branch does, the reader in production before c19 does not.
-- Additive: two function bodies replaced in place; owners and grants are kept and re-checked. No table, no data change.
-- After 20261215140000 (m80). A second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m85_target$begin
 if current_user<>'postgres'then raise exception'M85_TARGET_REQUIRED';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.claim_job_outbox(integer)'::regprocedure)<>'9e0242e4d8861c66d2c2f94e5d60d730'
  or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='public.eps_request_portrait_framing(uuid)'::regprocedure)<>'cc85b8382765b468dfea34b57f354364'
 then raise exception'M85_TARGET_CHANGED';end if;
end$m85_target$;

create temp table m85_acl as select oid,proowner,proacl::text acl,prosecdef from pg_proc
 where oid in('eps.claim_job_outbox(integer)'::regprocedure,'public.eps_request_portrait_framing(uuid)'::regprocedure);

-- 1. Claim order.
do $m85_claim$declare def text;needle text:='order by j.kind in(''candidate_scan'',''frame_extract'',''candidate_appearance'',''portrait_framing''),o.available_at,o.id';begin
 def:=pg_get_functiondef('eps.claim_job_outbox(integer)'::regprocedure);
 if(length(def)-length(replace(def,needle,'')))/length(needle)<>1 then raise exception'M85_CLAIM_SHAPE';end if;
 execute replace(def,needle,'order by j.kind in(''candidate_scan'',''frame_extract'',''candidate_appearance''),o.available_at,o.id');
end$m85_claim$;

-- 2. The detecting job of each pending picture.
do $m85_request$declare def text;needle text:='jsonb_build_array(jsonb_build_array(s.eyes[1],s.eyes[2]),jsonb_build_array(s.eyes[3],s.eyes[4]))end)order by a)';begin
 def:=pg_get_functiondef('public.eps_request_portrait_framing(uuid)'::regprocedure);
 if(length(def)-length(replace(def,needle,'')))/length(needle)<>1 then raise exception'M85_REQUEST_SHAPE';end if;
 execute replace(def,needle,'jsonb_build_array(jsonb_build_array(s.eyes[1],s.eyes[2]),jsonb_build_array(s.eyes[3],s.eyes[4]))end,
   -- m85: the job detecting this picture''s face, so a caller can wait on it.
   ''job'',(select jsonb_build_object(''id'',j.id,''status'',j.status,''created_at'',j.created_at)from eps.jobs j
    where s.status is null and j.workspace_id=p_workspace_id and j.status in(''queued'',''running'')and j.kind=''portrait_framing''
     and j.input->''media''@>jsonb_build_array(jsonb_build_object(''asset_id'',a::text))order by j.created_at desc,j.id limit 1))order by a)');
end$m85_request$;

do $m85_check$begin
 if(select count(*)from pg_proc p join pg_temp.m85_acl a on a.oid=p.oid and a.proowner=p.proowner and a.acl=p.proacl::text and a.prosecdef=p.prosecdef)<>2
  then raise exception'M85_ACL_CHANGED';end if;
 if(select position('''candidate_appearance''),o.available_at' in prosrc)from pg_proc where oid='eps.claim_job_outbox(integer)'::regprocedure)=0
  or(select position('interactive_only' in prosrc)from pg_proc where oid='eps.claim_job_outbox(integer)'::regprocedure)=0
  or(select position('''portrait_framing''),o.available_at' in prosrc)from pg_proc where oid='eps.claim_job_outbox(integer)'::regprocedure)>0
  or(select position('m85: the job detecting' in prosrc)from pg_proc where oid='public.eps_request_portrait_framing(uuid)'::regprocedure)=0
 then raise exception'M85_NOT_APPLIED';end if;
end$m85_check$;
drop table pg_temp.m85_acl;

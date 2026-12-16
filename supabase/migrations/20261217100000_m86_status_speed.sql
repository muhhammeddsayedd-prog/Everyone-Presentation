-- c19 (agent speed, S3b), m86: project_status view counts light on production. Measured live on 2026-12-16 for a
-- 154-person / 162-assignment project: counts took 6-17 s; get_workspace_summary 3.9 s and list_jobs (queued, one page
-- of 50) 1.9 s, called twice (queued and running). get_workspace_role_counts (m82) took 41 ms.
--
-- What changes:
--   1. public.eps_get_workspace_summary(uuid): same check, same output, same errors. Its counts (project people and
--      unreviewed people, ready series pointers, roles needing clarification, open slots, people per lane) are now read
--      by one inner function, eps.status_summary_counts, owned by m82's eps_status_owner (no BYPASSRLS, SELECT policies
--      plain true). Before, each row was read through the review_scope policies (about 3 ms per row: 162 pool rows,
--      36 roles, 108 slots, 160 assignments = about 2.2 s on the replica, 3.9 s live under load). The body replaced is
--      pinned by md5 (M86_SUMMARY_DRIFT if the live body differs from the one this was written against).
--      Why the result is the same: the summary checks workspaces.read and eps.review_require(workspace,false) first, so
--      the caller may read this workspace; every row read belongs to it. The library rows (eps.candidates) are read only
--      when the caller has cast.read, as before; their policy's other condition (internal viewer or
--      eps.external_candidate_linked) is always true for a person in this pool, because review_require already proved
--      an active membership of this workspace's project. presentation_versions' policy (presentation_scope read) is
--      implied by review_scope. "Reviewed" is eps.cast_is_reviewed's rule written inline (its body is md5-pinned too).
--   2. public.eps_workspace_job_counts(p_workspace_id uuid): the workspace's queued, running and waiting jobs counted by
--      kind and state (queued, retrying, running, stalled, waiting_for_input) in one grouped read, with up to 5 examples
--      as list_jobs' job DTOs (running first, then waiting, then queued; oldest first). The same rows list_jobs would show
--      this caller: the same capability check (workspaces.read, operations.read or cast.read) and, per row, frame_extract
--      jobs only when requested by the caller with cast.read, other kinds only with eps.jobs_can_access(workspace,'read')
--      (evaluated once: it depends on the workspace, not the row). An unreadable workspace answers zero, as list_jobs
--      answers an empty page. retrying = queued with an error (or a recorded last-attempt error after attempt 0);
--      stalled = running past its stage lease. Owner eps_jobs_owner (as eps_list_jobs); the counting is done by
--      eps.status_job_counts (owner eps_status_owner): list_jobs checked each of ~6000 queued rows per page against the
--      jobs policies and frame_user_can_read (1.9 s); the grouped read uses jobs_workspace_status_id (no new index).
-- Grants: eps_status_owner gets SELECT on the columns it reads of eps.presentation_series, eps.presentation_versions,
-- eps.jobs and two more of eps.candidates, policies true for it on those three tables, and execute on cast_fingerprint and
-- cast_canonical. The inner functions are executable only by the owners of their checked wrappers (eps_review_owner,
-- eps_jobs_owner), never by authenticated. statement_timeout 8 s on the new wrapper (the summary keeps its settings).
-- Rollback: create or replace public.eps_get_workspace_summary with the body of
-- 20261207160000_m69d_casting_model.sql (md5 ee67bb53957cd1b261d718c794295c17); drop function
-- public.eps_workspace_job_counts(uuid), eps.status_job_counts(uuid,boolean,uuid), eps.status_summary_counts(uuid,boolean);
-- drop policies status_series_read, status_versions_read, status_jobs_read; revoke the grants below from
-- eps_status_owner. No data changes (additive).
-- Applies after m82 (20261216200000).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='5min';

do $m86_target$begin
 if current_user<>'postgres' then raise exception 'M86_TARGET_REQUIRED';end if;
 if to_regprocedure('public.eps_workspace_job_counts(uuid)') is not null or to_regprocedure('eps.status_summary_counts(uuid,boolean)') is not null then raise exception 'M86_ALREADY_APPLIED';end if;
 if to_regprocedure('eps.status_role_counts(uuid)') is null or not exists(select 1 from pg_roles where rolname='eps_status_owner' and not rolcanlogin and not rolsuper and not rolbypassrls)
 then raise exception 'M86_M82_REQUIRED';end if;
 if to_regprocedure('public.eps_get_workspace_summary(uuid)') is null or to_regprocedure('public.eps_list_jobs(uuid,text,uuid,integer)') is null
   or to_regprocedure('eps.jobs_can_access(uuid,text)') is null or to_regprocedure('eps.jobs_dto(uuid)') is null or to_regprocedure('eps.cast_is_reviewed(eps.candidates)') is null
 then raise exception 'M86_BASE_REQUIRED';end if;
 -- The bodies this was written against (the replica of 2026-12-16, live history 136).
 if (select md5(prosrc) from pg_proc where oid='public.eps_get_workspace_summary(uuid)'::regprocedure)<>'ee67bb53957cd1b261d718c794295c17'
   or (select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_get_workspace_summary(uuid)'::regprocedure)<>'eps_review_owner' then raise exception 'M86_SUMMARY_DRIFT';end if;
 if (select md5(prosrc) from pg_proc where oid='eps.cast_is_reviewed(eps.candidates)'::regprocedure)<>'0a5aa5969cfea60d45b7fe76f13684c4' then raise exception 'M86_REVIEWED_RULE_DRIFT';end if;
 if (select md5(prosrc) from pg_proc where oid='public.eps_list_jobs(uuid,text,uuid,integer)'::regprocedure)<>'0cfba16aa9c05be02d4f72a9ccbb6afc'
   or (select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_list_jobs(uuid,text,uuid,integer)'::regprocedure)<>'eps_jobs_owner' then raise exception 'M86_LIST_JOBS_DRIFT';end if;
 if not exists(select 1 from pg_indexes where schemaname='eps' and tablename='jobs' and indexname='jobs_workspace_status_id') then raise exception 'M86_JOBS_INDEX_REQUIRED';end if;
 if has_schema_privilege('eps_jobs_owner','public','CREATE') or has_schema_privilege('eps_status_owner','eps','CREATE') then raise exception 'M86_SCHEMA_CREATE_PRESENT';end if;
end$m86_target$;

-- The reader role (m82) may now read the summary's series pointers and the workspace's jobs, policies true.
grant select(id,workspace_id,output_type,archived,latest_ready_version_id,latest_ready_version_no) on eps.presentation_series to eps_status_owner;
grant select(id,status,series_id,workspace_id,version_number) on eps.presentation_versions to eps_status_owner;
grant select(id,workspace_id,requested_by,kind,status,attempt,error,last_attempt_error,lease_expires_at,created_at) on eps.jobs to eps_status_owner;
grant select(field_sources,reviewed_facts_fingerprint) on eps.candidates to eps_status_owner;
grant execute on function eps.cast_fingerprint(jsonb,jsonb),eps.cast_canonical(jsonb) to eps_status_owner;
create policy status_series_read on eps.presentation_series for select to eps_status_owner using(true);
create policy status_versions_read on eps.presentation_versions for select to eps_status_owner using(true);
create policy status_jobs_read on eps.jobs for select to eps_status_owner using(true);

-- Inner reads: no access check of their own (the checked wrappers check first); one workspace only.
create function eps.status_summary_counts(p_workspace_id uuid,p_cast boolean) returns jsonb
language sql stable security definer set search_path='' as $$
 with pool as materialized(
  select p.candidate_id from eps.workspace_candidates p where p.workspace_id=p_workspace_id and p.archived_at is null
 ),library as(
  -- eps.cast_is_reviewed(c), inline (the reader may not read whole library rows); only with cast.read.
  select count(c.id) joined,count(*) filter(where not(c.reviewed_facts_fingerprint is not null and c.reviewed_facts_fingerprint=eps.cast_fingerprint(c.facts,c.field_sources))) unreviewed
  from pool p left join eps.candidates c on c.id=p.candidate_id where p_cast
 ),series as(
  select count(*) filter(where s.latest_ready_version_id is not null) ready,
   coalesce(bool_or((s.latest_ready_version_id is null)<>(s.latest_ready_version_no is null)
    or(s.latest_ready_version_id is not null and(v.id is null or v.status<>'ready' or v.series_id<>s.id or v.workspace_id<>p_workspace_id
     or v.version_number is distinct from s.latest_ready_version_no))),false) invalid,
   coalesce(jsonb_agg(jsonb_build_object('series_id',s.id,'output_type',s.output_type,'version_no',s.latest_ready_version_no) order by s.id)
    filter(where s.latest_ready_version_id is not null),'[]'::jsonb) versions
  from eps.presentation_series s left join eps.presentation_versions v on v.id=s.latest_ready_version_id
  where s.workspace_id=p_workspace_id and not s.archived
 ),active_roles as materialized(
  select r.id,r.headcount,r.clarifications from eps.roles r where r.workspace_id=p_workspace_id and r.archived_at is null
 ),active_slots as materialized(
  select s.id from eps.slots s join active_roles r on r.id=s.role_id where s.workspace_id=p_workspace_id and s.archived_at is null
 ),active_assignments as materialized(
  select a.id,a.slot_id,a.shortlist_included,a.final_included from eps.assignments a join active_slots s on s.id=a.slot_id
  where a.workspace_id=p_workspace_id and a.archived_at is null
 )
 select jsonb_build_object(
  'pool_count',(select count(*) from pool),
  'joined_pool_count',case when p_cast then (select joined from library) end,
  'unreviewed_count',case when p_cast then (select unreviewed from library) end,
  'ready_count',(select ready from series),'invalid_pointer',(select invalid from series),'ready_versions',(select versions from series),
  'roles_needing_clarification',(select count(*) from active_roles r where r.headcount is null or exists(
   select 1 from jsonb_array_elements(r.clarifications) marker where marker->'resolved'='false'::jsonb)),
  'open_slot_count',(select count(*) from active_slots s where not exists(select 1 from active_assignments a where a.slot_id=s.id)),
  'shortlist',(select count(*) from active_assignments),
  'selection',(select count(*) from active_assignments where shortlist_included),
  'final',(select count(*) from active_assignments where final_included))
$$;

create function eps.status_job_counts(p_workspace_id uuid,p_read boolean,p_frames_for uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 with active as materialized(
  select j.id,j.kind,j.status,j.created_at,
   case when j.status='queued' and(j.error is not null or j.attempt>0 and j.last_attempt_error is not null) then 'retrying'
    when j.status='running' and j.lease_expires_at<now() then 'stalled' else j.status end state
  from eps.jobs j where j.workspace_id=p_workspace_id and j.status in('queued','running','waiting_for_input')
   and(j.kind<>'frame_extract' and p_read or j.kind='frame_extract' and j.requested_by=p_frames_for)
 ),grouped as(
  select kind,state,count(*) n from active group by kind,state
 ),examples as(
  select id,row_number() over(order by case status when 'running' then 0 when 'waiting_for_input' then 1 else 2 end,created_at,id) n from active
 )
 select jsonb_build_object('total',(select count(*) from active),
  'counts',coalesce((select jsonb_agg(jsonb_build_object('kind',kind,'state',state,'count',n) order by n desc,kind,state) from grouped),'[]'::jsonb),
  'example_ids',coalesce((select jsonb_agg(id order by n) from examples where n<=5),'[]'::jsonb))
$$;

-- The summary: the same check, errors and output; its counts from the inner read.
create or replace function public.eps_get_workspace_summary(p_workspace_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 workspace eps.workspaces;
 counted jsonb;
 result jsonb;
begin
 perform eps.require_capability('workspaces.read');
 perform eps.review_require(p_workspace_id, false);
 select * into workspace from eps.workspaces where id=p_workspace_id and archived_at is null;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND', 'Workspace not found.', 404); end if;

 -- m86: one workspace's rows, read once by eps.status_summary_counts after the check above. Never query protected
 -- library rows in the capability-absent branch.
 counted := eps.status_summary_counts(p_workspace_id, eps.has_capability('cast.read'));
 if counted->'joined_pool_count' <> 'null'::jsonb and counted->'joined_pool_count' <> counted->'pool_count' then
  perform eps.fail('WORKSPACE_SUMMARY_INVALID', 'Canonical participation is inconsistent.', 503);
 end if;
 -- Validate every active pointer before projecting. Audiences remain separate.
 if (counted->>'invalid_pointer')::boolean then perform eps.fail('WORKSPACE_SUMMARY_INVALID', 'Ready version metadata is inconsistent.', 503); end if;
 if (counted->>'ready_count')::bigint > 1000 then perform eps.fail('WORKSPACE_SUMMARY_LIMIT_EXCEEDED', 'Workspace summary series budget exceeded.', 503); end if;

 result := jsonb_build_object(
  'workspace_id', workspace.id, 'row_version', workspace.row_version, 'draft_revision', workspace.draft_revision,
  'roles_needing_clarification', counted->'roles_needing_clarification',
  'project_candidate_count', counted->'pool_count', 'unreviewed_candidate_count', counted->'unreviewed_count',
  'open_slot_count', counted->'open_slot_count',
  'assignment_count', jsonb_build_object('shortlist', counted->'shortlist', 'selection', counted->'selection', 'final', counted->'final'),
  'latest_ready_versions', counted->'ready_versions', 'review_issue_count', null);
 if workspace.row_version > 9007199254740991 or workspace.draft_revision > 9007199254740991
 or octet_length(result::text) > 262144 then
  perform eps.fail('WORKSPACE_SUMMARY_LIMIT_EXCEEDED', 'Workspace summary response budget exceeded.', 503);
 end if;
 return result;
end $$;

-- Job counts: list_jobs' checks, then one grouped read; examples as list_jobs' DTOs.
create function public.eps_workspace_job_counts(p_workspace_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare counted jsonb;
begin
 perform set_config('eps.jobs.mode','user',true);
 if auth.uid() is null then perform eps.fail('AUTH_REQUIRED','Sign in.',401); end if;
 if not(eps.has_capability('workspaces.read') or eps.has_capability('operations.read') or eps.has_capability('cast.read')) then perform eps.fail('CAPABILITY_REQUIRED','Job read capability required.',403); end if;
 if p_workspace_id is null then perform eps.fail('INVALID_REQUEST','Invalid jobs filter.',400); end if;
 counted := eps.status_job_counts(p_workspace_id, eps.jobs_can_access(p_workspace_id,'read'), case when eps.has_capability('cast.read') then auth.uid() end);
 return jsonb_build_object('workspace_id',p_workspace_id,'total',counted->'total','counts',counted->'counts',
  'examples',coalesce((select jsonb_agg(eps.jobs_dto(x.id::uuid) order by x.n) from jsonb_array_elements_text(counted->'example_ids') with ordinality x(id,n)),'[]'::jsonb));
end $$;

-- Owners, grants, time budget (each owner gets CREATE only for the ownership change).
grant create on schema eps to eps_status_owner;
alter function eps.status_summary_counts(uuid,boolean) owner to eps_status_owner;
alter function eps.status_job_counts(uuid,boolean,uuid) owner to eps_status_owner;
revoke create on schema eps from eps_status_owner;
grant create on schema public to eps_jobs_owner;
alter function public.eps_workspace_job_counts(uuid) owner to eps_jobs_owner;
revoke create on schema public from eps_jobs_owner;
revoke all on function eps.status_summary_counts(uuid,boolean) from public,anon,authenticated,service_role;
revoke all on function eps.status_job_counts(uuid,boolean,uuid) from public,anon,authenticated,service_role;
grant execute on function eps.status_summary_counts(uuid,boolean) to eps_review_owner;
grant execute on function eps.status_job_counts(uuid,boolean,uuid) to eps_jobs_owner;
revoke all on function public.eps_workspace_job_counts(uuid) from public,anon,authenticated,service_role;
grant execute on function public.eps_workspace_job_counts(uuid) to authenticated;
alter function public.eps_workspace_job_counts(uuid) set statement_timeout='8s';

do $m86_check$begin
 if (select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_get_workspace_summary(uuid)'::regprocedure)<>'eps_review_owner'
   or not has_function_privilege('authenticated','public.eps_get_workspace_summary(uuid)','EXECUTE') or has_function_privilege('anon','public.eps_get_workspace_summary(uuid)','EXECUTE')
 then raise exception 'M86_SUMMARY_OWNER_OR_GRANTS';end if;
 if exists(select 1 from pg_proc where oid='public.eps_workspace_job_counts(uuid)'::regprocedure
   and (pg_get_userbyid(proowner)<>'eps_jobs_owner' or not prosecdef or not exists(select 1 from unnest(proconfig) c where c='statement_timeout=8s'))) then raise exception 'M86_OWNER_OR_BUDGET';end if;
 if exists(select 1 from pg_proc where oid in('eps.status_summary_counts(uuid,boolean)'::regprocedure,'eps.status_job_counts(uuid,boolean,uuid)'::regprocedure)
   and (pg_get_userbyid(proowner)<>'eps_status_owner' or not prosecdef)) then raise exception 'M86_INNER_OWNER';end if;
 if has_schema_privilege('eps_jobs_owner','public','CREATE') or has_schema_privilege('eps_status_owner','eps','CREATE') then raise exception 'M86_SCHEMA_CREATE_LEFT';end if;
 if has_function_privilege('anon','public.eps_workspace_job_counts(uuid)','EXECUTE') or not has_function_privilege('authenticated','public.eps_workspace_job_counts(uuid)','EXECUTE')
   or has_function_privilege('authenticated','eps.status_summary_counts(uuid,boolean)','EXECUTE') or has_function_privilege('authenticated','eps.status_job_counts(uuid,boolean,uuid)','EXECUTE')
   or has_function_privilege('service_role','eps.status_summary_counts(uuid,boolean)','EXECUTE') or has_function_privilege('service_role','eps.status_job_counts(uuid,boolean,uuid)','EXECUTE')
   or not has_function_privilege('eps_review_owner','eps.status_summary_counts(uuid,boolean)','EXECUTE') or not has_function_privilege('eps_jobs_owner','eps.status_job_counts(uuid,boolean,uuid)','EXECUTE')
 then raise exception 'M86_GRANTS';end if;
end$m86_check$;
notify pgrst,'reload schema';

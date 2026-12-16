-- c19 (agent speed, S3), m82: a light project status. project_status read every role's slots one call at a time (36 calls
-- for Floward NY), up to 2000 assignments page by page and every person's profile for names; with 149-162 people it
-- timed out. These two reads answer the same facts in one statement each.
--
-- What changes:
--   1. public.eps_workspace_role_counts(p_workspace_id uuid): per active role (in casting order) its headcount, open
--      questions from the brief, active slots, open slots (no assignment), hidden slots, and people per lane (pool =
--      every active assignment, picked = shortlist_included, final = final_included, mains = Final Mains). One grouped
--      statement; no per-role call.
--   2. public.eps_workspace_slide_roster(p_workspace_id uuid): per active slot (one slide in template 1.3.0+), in casting
--      order, its role, label, hidden flag and the people on it in slot order: assignment_id, candidate_id,
--      workspace_candidate_id, name, lane, position (Final only), picture state (picture_chosen, picture_state,
--      portrait_source, framed). Names only with cast.read (null otherwise; names_readable says which).
-- Access: the same check as eps_get_workspace_summary, by the same owner: workspaces.read and
-- eps.review_require(workspace, false) (the project is readable to this person and not archived); names only with
-- cast.read. Execute granted to authenticated only; each has its own statement_timeout (8 s).
-- Speed: after that check, the rows of that one workspace are read by eps.status_role_counts / eps.status_slide_roster,
-- owned by the new nologin role eps_status_owner (no BYPASSRLS) whose SELECT policies are plain true, as m29's
-- eps_framing_owner and m73's eps_frame_zero_owner. The review_scope policies cost about 3 ms per row on the replica
-- (the policy re-checks the project and capabilities for every row): 162 people took 52-87 s through a per-slot join
-- and about 1.5 s even when each row is read once. The inner functions are executable by eps_review_owner only (the
-- two checked public wrappers), never by authenticated, and read only the workspace they are given.
-- Rollback: drop function public.eps_workspace_role_counts(uuid), public.eps_workspace_slide_roster(uuid),
-- eps.status_role_counts(uuid), eps.status_slide_roster(uuid,boolean); drop the five status_* policies; revoke eps_status_owner's grants; drop role
-- eps_status_owner. No data changes (additive).
-- Applies after m80 (20261215140000).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='5min';

do $m82_target$begin
 if current_user<>'postgres' then raise exception 'M82_TARGET_REQUIRED';end if;
 if to_regprocedure('public.eps_workspace_role_counts(uuid)') is not null or to_regprocedure('public.eps_workspace_slide_roster(uuid)') is not null then raise exception 'M82_ALREADY_APPLIED';end if;
 if to_regprocedure('eps.review_require(uuid,boolean)') is null or to_regprocedure('public.eps_get_workspace_summary(uuid)') is null then raise exception 'M82_BASE_REQUIRED';end if;
 -- m69d lanes (final_included) and m49 hidden slides.
 if not exists(select 1 from pg_attribute where attrelid='eps.assignments'::regclass and attname='final_included' and not attisdropped)
   or not exists(select 1 from pg_attribute where attrelid='eps.slots'::regclass and attname='hidden' and not attisdropped) then raise exception 'M82_LANES_REQUIRED';end if;
 if not exists(select 1 from pg_roles where rolname='eps_review_owner' and not rolcanlogin and not rolsuper and not rolbypassrls) then raise exception 'M82_OWNER_ROLE';end if;
 if exists(select 1 from pg_roles where rolname='eps_status_owner') then raise exception 'M82_ALREADY_APPLIED';end if;
end$m82_target$;

-- The reader role: SELECT on the five tables, policies true; owns only the two inner functions below.
create role eps_status_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_status_owner to postgres;
grant usage on schema eps to eps_status_owner;
grant select on eps.roles,eps.slots,eps.assignments,eps.workspace_candidates to eps_status_owner;
grant select(id,facts) on eps.candidates to eps_status_owner;
create policy status_roles_read on eps.roles for select to eps_status_owner using(true);
create policy status_slots_read on eps.slots for select to eps_status_owner using(true);
create policy status_assignments_read on eps.assignments for select to eps_status_owner using(true);
create policy status_pool_read on eps.workspace_candidates for select to eps_status_owner using(true);
create policy status_candidates_read on eps.candidates for select to eps_status_owner using(true);

-- Inner reads: no access check of their own (the public wrappers check first); one workspace only.
create function eps.status_role_counts(p_workspace_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 with active_roles as materialized(
  select r.id,r.name,r.headcount,r.sort_order,r.clarifications from eps.roles r where r.workspace_id=p_workspace_id and r.archived_at is null
 ),active_slots as materialized(
  select s.id,s.role_id,s.hidden from eps.slots s join active_roles r on r.id=s.role_id where s.workspace_id=p_workspace_id and s.archived_at is null
 ),active_assignments as materialized(
  select a.id,a.slot_id,a.position,a.shortlist_included,a.final_included from eps.assignments a where a.workspace_id=p_workspace_id and a.archived_at is null
 ),per_slot as(
  select s.role_id,s.id,s.hidden,count(a.id) people,count(a.id) filter(where a.shortlist_included) picked,count(a.id) filter(where a.final_included) final,
   count(a.id) filter(where a.final_included and a.position='main') mains
  from active_slots s left join active_assignments a on a.slot_id=s.id group by s.role_id,s.id,s.hidden
 ),per_role as(
  select role_id,count(*) slots,count(*) filter(where people=0) open_slots,count(*) filter(where hidden) hidden_slots,
   sum(people) people,sum(picked) picked,sum(final) final,sum(mains) mains from per_slot group by role_id
 )
 select jsonb_build_object('workspace_id',p_workspace_id,'roles',coalesce(jsonb_agg(jsonb_build_object(
   'role_id',r.id,'name',r.name,'headcount',r.headcount,
   'open_questions',(select count(*) from jsonb_array_elements(r.clarifications) marker where marker->'resolved' is distinct from 'true'::jsonb),
   'slots',coalesce(p.slots,0),'open_slots',coalesce(p.open_slots,0),'hidden_slots',coalesce(p.hidden_slots,0),
   'people',jsonb_build_object('pool',coalesce(p.people,0),'picked',coalesce(p.picked,0),'final',coalesce(p.final,0)),
   'mains',coalesce(p.mains,0)) order by r.sort_order,r.id),'[]'::jsonb))
 from active_roles r left join per_role p on p.role_id=r.id
$$;

create function eps.status_slide_roster(p_workspace_id uuid,p_names boolean) returns jsonb
language sql stable security definer set search_path='' as $$
 with active_roles as materialized(
  select r.id,r.name,r.sort_order from eps.roles r where r.workspace_id=p_workspace_id and r.archived_at is null
 ),active_slots as materialized(
  select s.id,s.role_id,s.label,s.hidden,s.sort_order from eps.slots s join active_roles r on r.id=s.role_id where s.workspace_id=p_workspace_id and s.archived_at is null
 ),cast_rows as materialized(
  select a.id,a.slot_id,a.sort_order,a.position,a.shortlist_included,a.final_included,a.workspace_candidate_id,
   p.candidate_id,p.portrait_asset_id,p.portrait_source,p.portrait_crop,p.media_selection_state
  from eps.assignments a join active_slots s on s.id=a.slot_id join eps.workspace_candidates p on p.id=a.workspace_candidate_id and p.workspace_id=p_workspace_id
  where a.workspace_id=p_workspace_id and a.archived_at is null
 ),named as(
  select c.id,c.facts->>'name' name from eps.candidates c where p_names and c.id in(select candidate_id from cast_rows)
 ),people as(
  select x.slot_id,jsonb_agg(jsonb_build_object('assignment_id',x.id,'candidate_id',x.candidate_id,'workspace_candidate_id',x.workspace_candidate_id,
   'name',n.name,'lane',case when x.final_included then 'final' when x.shortlist_included then 'picked' else 'pool' end,
   'position',case when x.final_included then x.position end,
   'picture_chosen',x.portrait_asset_id is not null and x.media_selection_state='pinned','picture_state',x.media_selection_state,
   'portrait_source',x.portrait_source,'framed',x.portrait_crop is not null) order by x.sort_order,x.id) list
  from cast_rows x left join named n on n.id=x.candidate_id group by x.slot_id
 )
 select jsonb_build_object('workspace_id',p_workspace_id,'names_readable',p_names,'slides',coalesce(jsonb_agg(jsonb_build_object(
   'role_id',r.id,'role',r.name,'slot_id',s.id,'label',s.label,'hidden',s.hidden,'people',coalesce(p.list,'[]'::jsonb))
   order by r.sort_order,r.id,s.sort_order,s.id),'[]'::jsonb))
 from active_slots s join active_roles r on r.id=s.role_id left join people p on p.slot_id=s.id
$$;

-- Checked public reads (the summary's owner and check), each one call to its inner read.
create function public.eps_workspace_role_counts(p_workspace_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform eps.require_capability('workspaces.read');
 if p_workspace_id is null then perform eps.fail('RESOURCE_NOT_FOUND','Workspace not found.',404);end if;
 perform eps.review_require(p_workspace_id,false);
 return eps.status_role_counts(p_workspace_id);
end $$;

create function public.eps_workspace_slide_roster(p_workspace_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform eps.require_capability('workspaces.read');
 if p_workspace_id is null then perform eps.fail('RESOURCE_NOT_FOUND','Workspace not found.',404);end if;
 perform eps.review_require(p_workspace_id,false);
 -- Never read library rows without cast.read (the same rule as the summary's unreviewed count).
 return eps.status_slide_roster(p_workspace_id,eps.has_capability('cast.read'));
end $$;

-- Owners, grants, time budget (each owner gets CREATE only for the ownership change).
grant create on schema eps to eps_status_owner;
alter function eps.status_role_counts(uuid) owner to eps_status_owner;
alter function eps.status_slide_roster(uuid,boolean) owner to eps_status_owner;
revoke create on schema eps from eps_status_owner;
grant create on schema public to eps_review_owner;
alter function public.eps_workspace_role_counts(uuid) owner to eps_review_owner;
alter function public.eps_workspace_slide_roster(uuid) owner to eps_review_owner;
revoke create on schema public from eps_review_owner;
revoke all on function eps.status_role_counts(uuid) from public,anon,authenticated,service_role;
revoke all on function eps.status_slide_roster(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function eps.status_role_counts(uuid),eps.status_slide_roster(uuid,boolean) to eps_review_owner;
revoke all on function public.eps_workspace_role_counts(uuid) from public,anon,authenticated,service_role;
revoke all on function public.eps_workspace_slide_roster(uuid) from public,anon,authenticated,service_role;
grant execute on function public.eps_workspace_role_counts(uuid) to authenticated;
grant execute on function public.eps_workspace_slide_roster(uuid) to authenticated;
alter function public.eps_workspace_role_counts(uuid) set statement_timeout='8s';
alter function public.eps_workspace_slide_roster(uuid) set statement_timeout='8s';

do $m82_check$begin
 if exists(select 1 from pg_proc where oid in('public.eps_workspace_role_counts(uuid)'::regprocedure,'public.eps_workspace_slide_roster(uuid)'::regprocedure)
   and (pg_get_userbyid(proowner)<>'eps_review_owner' or not prosecdef or not exists(select 1 from unnest(proconfig) c where c='statement_timeout=8s'))) then raise exception 'M82_OWNER_OR_BUDGET';end if;
 if exists(select 1 from pg_proc where oid in('eps.status_role_counts(uuid)'::regprocedure,'eps.status_slide_roster(uuid,boolean)'::regprocedure)
   and (pg_get_userbyid(proowner)<>'eps_status_owner' or not prosecdef)) then raise exception 'M82_INNER_OWNER';end if;
 if has_schema_privilege('eps_review_owner','public','CREATE') or has_schema_privilege('eps_status_owner','eps','CREATE') then raise exception 'M82_SCHEMA_CREATE_LEFT';end if;
 if exists(select 1 from pg_roles where rolname='eps_status_owner' and (rolcanlogin or rolsuper or rolbypassrls or rolinherit)) then raise exception 'M82_STATUS_ROLE';end if;
 if has_function_privilege('anon','public.eps_workspace_role_counts(uuid)','EXECUTE') or has_function_privilege('anon','public.eps_workspace_slide_roster(uuid)','EXECUTE')
   or not has_function_privilege('authenticated','public.eps_workspace_role_counts(uuid)','EXECUTE') or not has_function_privilege('authenticated','public.eps_workspace_slide_roster(uuid)','EXECUTE')
   or has_function_privilege('authenticated','eps.status_role_counts(uuid)','EXECUTE') or has_function_privilege('authenticated','eps.status_slide_roster(uuid,boolean)','EXECUTE')
   or has_function_privilege('service_role','eps.status_slide_roster(uuid,boolean)','EXECUTE') then raise exception 'M82_GRANTS';end if;
end$m82_check$;
notify pgrst,'reload schema';

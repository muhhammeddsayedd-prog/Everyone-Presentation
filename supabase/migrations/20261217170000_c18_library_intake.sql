-- c18 library intake: "Bring in cast" from the Cast Library page adds new people, tapes and photos to the library
-- without a project (owner, 2026-12-16: "add the new cast to our library directly, doesn't need to be a project").
--
-- Every stored file and every scan job belongs to a workspace (media_assets.origin_workspace_id, jobs.workspace_id,
-- the worker's output keys). The library's own files already live in one workspace: the owner's "Mostafa Archive
-- Import" project (phase 3 archive import; the m11 re-scans ran there). That workspace becomes the library home:
--  1. eps.cast_library_home (one row) names it; eps.cast_library_home() / _is(ws) / _allows(ws, principal) read it.
--     _allows = the home workspace, an active internal principal (eps.principal_kind) holding cast.read and
--     cast.upload. No project membership is needed or granted, so the archive project never appears in anyone's list.
--  2. Tape and photo uploads: a reservation without workspace_id goes to the library home
--     (eps_reserve_candidate_upload, eps_reserve_candidate_photo_upload; md5 pinned, one line each). Upload scope
--     (eps.candidate_upload_scope), the scan's write check (eps.candidate_stage_can_write) and the save step's
--     membership check (eps.apply_candidate_scan) accept the home for internal uploaders.
--  3. The save step never adds anyone to the home's project cast and never touches its draft: like a re-scan, the
--     result says membership_outcome not_requested and workspace_candidate_id null (eps.apply_candidate_scan, md5
--     pinned, three exact edits).
--  4. The uploader reads their own library scan job (eps_get_job + an eps.jobs policy), and the upload owner can read
--     and lock the home row and its uploading tapes (two policies).
--  5. A folder hand-over for Claude without a project (eps_create_cast_intake_ticket(null, digest)) is a library
--     ticket; its DTO says workspace_id null, so the script's uploads carry no workspace_id either.
-- Nothing else changes for project uploads: each edit adds an "or <library home>" branch. Owners, ACLs, search_path
-- and SECURITY DEFINER of replaced functions are kept (create or replace keeps them; re-checked at the end).
-- The worker is unchanged: jobs keep a real workspace and the same input schema.
-- Rollback / forward fix: the pre-change bodies are those of history 143 (md5 below); drop the two helper functions'
-- callers' edits, the three policies, then the helpers and eps.cast_library_home. After 20261217160000.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $c18l_guard$
declare pinned record;begin
 if current_user<>'postgres' then raise exception 'C18L_TARGET_REQUIRED';end if;
 if to_regclass('eps.cast_library_home') is not null then raise exception 'C18L_ALREADY_APPLIED';end if;
 if to_regprocedure('public.eps_cast_intake_link_maybe(uuid,uuid[],uuid)') is null or to_regprocedure('eps.principal_kind(uuid)') is null
 then raise exception 'C18L_PREREQUISITES_MISSING';end if;
 for pinned in select * from (values
  ('eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)','9df71def8da4e9f17939a2b68c20f86b'),
  ('eps.candidate_stage_can_write(uuid,uuid)','dfc10f6be73987947d8e59ca6f90d931'),
  ('eps.candidate_upload_scope(uuid)','179f1f516d62369fbf97c7b8be3a3250'),
  ('public.eps_reserve_candidate_upload(jsonb,text)','c65af318d671e48640d92dd8f7f0af6b'),
  ('public.eps_reserve_candidate_photo_upload(jsonb,text)','c9df1e2ce9ba9a07929a144669d2fca4'),
  ('public.eps_create_cast_intake_ticket(uuid,text)','6a6e54645aa3ad2027128655021c0f60'),
  ('public.eps_get_job(uuid)','f542f2ac56a4ee38f04af87ff3d84751')) as p(fn,hash) loop
  if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=pinned.fn::regprocedure) is distinct from pinned.hash then
   raise exception 'C18L_FUNCTION_CHANGED %',pinned.fn;end if;
 end loop;
 if (select count(*) from eps.workspaces w join public.projects p on p.id=w.project_id
     where p.name='Mostafa Archive Import' and w.archived_at is null and p.archived_at is null)<>1 then raise exception 'C18L_LIBRARY_HOME_MISSING';end if;
end $c18l_guard$;

-- 1. The library home.
create table eps.cast_library_home(
 id boolean primary key default true check(id),
 workspace_id uuid not null unique references eps.workspaces(id) on delete restrict,
 created_at timestamptz not null default clock_timestamp());
alter table eps.cast_library_home enable row level security;
revoke all on eps.cast_library_home from public,anon,authenticated,service_role;
insert into eps.cast_library_home(workspace_id)
 select w.id from eps.workspaces w join public.projects p on p.id=w.project_id
 where p.name='Mostafa Archive Import' and w.archived_at is null and p.archived_at is null;

create function eps.cast_library_home() returns uuid language sql stable security definer set search_path='' as $$
 select h.workspace_id from eps.cast_library_home h join eps.workspaces w on w.id=h.workspace_id where w.archived_at is null
$$;
create function eps.cast_library_home_is(p_workspace uuid) returns boolean language sql stable security definer set search_path='' as $$
 select p_workspace is not null and coalesce(p_workspace=eps.cast_library_home(),false)
$$;
create function eps.cast_library_home_allows(p_workspace uuid,p_principal uuid) returns boolean language sql volatile security definer set search_path='' as $$
 select eps.cast_library_home_is(p_workspace) and eps.job_requester_active(p_principal) and eps.principal_kind(p_principal)='internal'
  and not exists(select 1 from unnest(array['cast.read','cast.upload']) required
   where not exists(select 1 from public.app_capability_grants g where g.principal_id=p_principal and g.capability=required and g.active))
$$;
revoke all on function eps.cast_library_home(),eps.cast_library_home_is(uuid),eps.cast_library_home_allows(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function eps.cast_library_home(),eps.cast_library_home_is(uuid),eps.cast_library_home_allows(uuid,uuid)
 to eps_candidate_upload_owner,eps_candidate_stage_owner,eps_candidate_apply_owner,eps_jobs_owner;

-- 2. Scope checks: "or the library home, for an internal uploader".
create or replace function eps.candidate_upload_scope(p_workspace uuid) returns boolean language sql stable security invoker set search_path='' as $$
 select auth.uid() is not null and eps.has_capability('cast.upload') and eps.has_capability('cast.read')
  and (eps.logo_scope(p_workspace,true) or eps.cast_library_home_allows(p_workspace,auth.uid()))
$$;
create or replace function eps.candidate_stage_can_write(p_principal uuid,p_workspace uuid) returns boolean language sql volatile security definer set search_path='' as $$
 select exists(select 1 from eps.workspaces w join public.projects p on p.id=w.project_id
  join public.project_memberships m on m.project_id=p.id and m.principal_id=p_principal
  where w.id=p_workspace and w.archived_at is null and p.archived_at is null and eps.job_requester_active(p_principal) and m.active and m.can_write and (m.expires_at is null or m.expires_at>now())
   and not exists(select 1 from unnest(array['projects.read','workspaces.write','cast.read','cast.upload']) required
    where not exists(select 1 from public.app_capability_grants g where g.principal_id=p_principal and g.capability=required and g.active)))
 -- c18 library intake: the library home, for an active internal uploader (no project membership).
 or eps.cast_library_home_allows(p_workspace,p_principal)
$$;

-- 3. Text edits of the bodies pinned above: each target must occur exactly once.
do $c18l_edit$
declare item record;source text;definition text;begin
 for item in select * from (values
  ('public.eps_reserve_candidate_upload(jsonb,text)',
   $a$ ws:=eps.input_uuid(p_input->>'workspace_id'); mime:=p_input->>'mime_type';$a$,
   $b$ ws:=case when p_input?'workspace_id' then eps.input_uuid(p_input->>'workspace_id') else eps.cast_library_home() end; mime:=p_input->>'mime_type';$b$,null,null),
  ('public.eps_reserve_candidate_photo_upload(jsonb,text)',
   $a$ ws:=eps.input_uuid(p_input->>'workspace_id');person:=eps.input_uuid(p_input->>'candidate_id');$a$,
   $b$ ws:=case when p_input?'workspace_id' then eps.input_uuid(p_input->>'workspace_id') else eps.cast_library_home() end;person:=eps.input_uuid(p_input->>'candidate_id');$b$,null,null),
  ('public.eps_create_cast_intake_ticket(uuid,text)',
   $a$ if p_workspace_id is null or not eps.candidate_upload_scope(p_workspace_id) then$a$,
   $b$ -- c18 library intake: no project = the library home.
 p_workspace_id:=coalesce(p_workspace_id,eps.cast_library_home());
 if p_workspace_id is null or not eps.candidate_upload_scope(p_workspace_id) then$b$,null,null),
  ('public.eps_get_job(uuid)',
   $a$ or kind<>'frame_extract' and eps.jobs_can_access(workspace_id,'read'));$a$,
   $b$ or kind<>'frame_extract' and eps.jobs_can_access(workspace_id,'read')
   or kind='candidate_scan' and requested_by=auth.uid() and eps.cast_library_home_is(workspace_id));$b$,null,null),
  ('eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)',
   $a$  and exists(select 1 from public.project_memberships where project_id=workspace.project_id and principal_id=job.requested_by and active and can_write and (expires_at is null or expires_at>now()))$a$,
   $b$  and (eps.cast_library_home_allows(workspace.id,job.requested_by) or exists(select 1 from public.project_memberships where project_id=workspace.project_id and principal_id=job.requested_by and active and can_write and (expires_at is null or expires_at>now())))$b$,
   $a$ if rescan_id is null then
 select participation.id into pool_id$a$,
   $b$ -- c18 library intake: an upload into the library home joins no project cast and changes no draft.
 if rescan_id is null and not eps.cast_library_home_is(job.workspace_id) then
 select participation.id into pool_id$b$),
  ('eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)',
   $a$'membership_outcome',case when rescan_id is not null then 'not_requested'$a$,
   $b$'membership_outcome',case when rescan_id is not null or eps.cast_library_home_is(job.workspace_id) then 'not_requested'$b$,null,null)
 ) as e(fn,old1,new1,old2,new2) loop
  select replace(prosrc,chr(13),''),replace(pg_get_functiondef(oid),chr(13),'') into source,definition from pg_proc where oid=item.fn::regprocedure;
  if (length(source)-length(replace(source,item.old1,'')))<>length(item.old1) then raise exception 'C18L_EDIT_TARGET % (1)',item.fn;end if;
  definition:=replace(definition,item.old1,item.new1);
  if item.old2 is not null then
   if (length(source)-length(replace(source,item.old2,'')))<>length(item.old2) then raise exception 'C18L_EDIT_TARGET % (2)',item.fn;end if;
   definition:=replace(definition,item.old2,item.new2);
  end if;
  execute definition;
 end loop;
end $c18l_edit$;

-- 4. Reads the library path needs. Permissive policies: they only add the home; project rules are unchanged.
create policy candidate_upload_library_home_read on eps.workspaces for select to eps_candidate_upload_owner
 using(eps.cast_library_home_is(id) and eps.candidate_upload_scope(id));
create policy candidate_upload_library_assets_read on eps.media_assets for select to eps_candidate_upload_owner
 using(purpose='candidate_video' and eps.cast_library_home_is(origin_workspace_id) and eps.candidate_upload_scope(origin_workspace_id));
create policy jobs_library_home_read on eps.jobs for select to eps_jobs_owner
 using(kind='candidate_scan' and requested_by=auth.uid() and eps.has_capability('cast.read') and eps.cast_library_home_is(workspace_id));

-- 5. A library ticket reads as "no project" (the script then sends no workspace_id).
do $c18l_ticket$
declare source text;definition text;target text:=$t$'workspace_id',$t$;begin
 select replace(prosrc,chr(13),''),replace(pg_get_functiondef(oid),chr(13),'') into source,definition from pg_proc p
  where p.proname='cast_intake_ticket_dto' and p.pronamespace='eps'::regnamespace;
 if not found or (length(source)-length(replace(source,target||'t.workspace_id','')))<>length(target||'t.workspace_id') then raise exception 'C18L_TICKET_DTO_CHANGED';end if;
 execute replace(definition,target||'t.workspace_id',target||'case when eps.cast_library_home_is(t.workspace_id) then null else t.workspace_id end');
end $c18l_ticket$;

-- Final checks.
do $c18l_check$begin
 if (select count(*) from eps.cast_library_home)<>1 or eps.cast_library_home() is null then raise exception 'C18L_CHECK home';end if;
 if exists(select 1 from (values
  ('eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)','eps_candidate_apply_owner',true),
  ('eps.candidate_stage_can_write(uuid,uuid)','eps_candidate_stage_owner',true),
  ('eps.candidate_upload_scope(uuid)','eps_candidate_upload_owner',false),
  ('public.eps_reserve_candidate_upload(jsonb,text)','eps_candidate_upload_owner',true),
  ('public.eps_reserve_candidate_photo_upload(jsonb,text)','eps_candidate_upload_owner',true),
  ('public.eps_create_cast_intake_ticket(uuid,text)','eps_candidate_upload_owner',true),
  ('public.eps_get_job(uuid)','eps_jobs_owner',true),
  ('eps.cast_library_home()','postgres',true),('eps.cast_library_home_is(uuid)','postgres',true),('eps.cast_library_home_allows(uuid,uuid)','postgres',true)) as c(fn,owner,definer)
  join pg_proc p on p.oid=c.fn::regprocedure where pg_get_userbyid(p.proowner)<>c.owner or p.prosecdef<>c.definer or p.proconfig is distinct from array['search_path=""'])
 then raise exception 'C18L_CHECK owners';end if;
 if has_function_privilege('anon','public.eps_get_job(uuid)','execute') or has_function_privilege('authenticated','eps.cast_library_home_allows(uuid,uuid)','execute')
  or has_table_privilege('authenticated','eps.cast_library_home','select') then raise exception 'C18L_CHECK grants';end if;
 if (select count(*) from pg_proc where prosrc ~ 'cast_library_home' and pronamespace in('eps'::regnamespace,'public'::regnamespace))<>11 then raise exception 'C18L_CHECK edits %',
  (select count(*) from pg_proc where prosrc ~ 'cast_library_home' and pronamespace in('eps'::regnamespace,'public'::regnamespace));end if;
end $c18l_check$;

-- m69g: invite scopes — folder, workspace, presentation (work package G, 2026-12-08). Additive, forward-only.
--
-- Scopes and how access flows (down only, never up or sideways):
--   folder        = a group folder on the Projects page (eps.project_groups). Covers every project (workspace) filed in
--                   it and all of their presentations. A folder that is archived grants nothing.
--   workspace     = a project and its one casting workspace. This is the existing m47 project invitation and
--                   membership, unchanged (public.project_memberships stays the canonical grant for this scope).
--   presentation  = one presentation series. Covers only that presentation: no project membership, no capability, no
--                   project list, cast library, jobs, settings or other presentations. The person views it (and gives
--                   feedback) through the hardened guest review session (m06/m43), opened for them by
--                   eps_open_shared_presentation instead of by a link token.
--
-- 1. eps.access_grants holds folder and presentation grants (resource type, resource id, person, role, access end).
--    eps.scope_invitations holds their single-use copy-link invitations (same rules as m47: only the sha256 digest of
--    the 256-bit link token is stored; 14-day links; the signed-in confirmed email must match).
-- 2. Folder grants flow down by materialising project memberships with source 'folder' (eps.access_sync_folder_member),
--    so every existing policy and function that reads memberships (and their expiry) honours them unchanged. Triggers
--    keep them in step when a grant changes, a project moves between folders or a folder is archived/restored. A
--    folder-sourced membership is managed only on its folder (FOLDER_ACCESS_MANAGED on direct role/end/revoke edits);
--    a direct project invitation accepted later replaces it, and removing that direct access falls back to the folder.
-- 3. A presentation grant owns one private review link (feedback private, never shown in the guest link list as a
--    shareable token: its raw token never exists). Revoking or ending the grant revokes the link, which ends every open
--    session at once (eps.guest_link_for). Only client-facing (external audience) presentations can be shared this way.
-- 4. eps.can_access(person, resource_type, resource_id, min_role) is the one check that resolves all three scopes; the
--    RPCs below use it and eps_can_access exposes it for the caller to the API layer.
-- 5. Public RPCs (owner eps_access_owner; execute to authenticated, eps_get_scope_invitation also to anon):
--    eps_invite_to_scope, eps_get_scope_invitation, eps_accept_scope_invitation, eps_list_scope_access,
--    eps_revoke_access_grant, eps_revoke_scope_invitation, eps_list_invite_scopes, eps_list_my_shared_presentations,
--    eps_open_shared_presentation, eps_can_access. Writes need an Idempotency-Key and are audit-logged (access_*).
-- 6. Response contract: the members list shows source 'folder' (and the folder it comes from) only to clients declaring
--    X-EPS-Contract 2026-12-cycle14 or later; earlier clients see 'invitation' with every change control off.
-- Requires m47 (invitations), m42 (folders), m45 (review link feedback visibility) and m48. A second run is refused
-- (M69G_ALREADY_APPLIED). Local/replica only until the owner approves the release; renumber at release if needed.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m69g_target$begin
 if current_user<>'postgres'then raise exception'M69G_TARGET_REQUIRED';end if;
 if to_regclass('eps.access_grants')is not null or exists(select 1 from pg_roles where rolname='eps_access_owner')
 then raise exception'M69G_ALREADY_APPLIED';end if;
 if to_regclass('eps.project_invitations')is null or to_regclass('eps.project_groups')is null or to_regclass('eps.project_folders')is null
 or to_regprocedure('eps.cycle12_client()')is null or to_regprocedure('eps.member_can_manage(uuid)')is null
 or not exists(select 1 from information_schema.columns where table_schema='eps'and table_name='review_links'and column_name='feedback_visibility')
 then raise exception'M69G_REQUIRES_M48';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.project_members_dto(uuid)'::regprocedure)<>'aa7ed31f0f11a70984694b96f863d562'
 then raise exception'M69G_TARGET_CHANGED';end if;
end$m69g_target$;

-- 0. Response contract for this package's new keys ------------------------------------------------------------------------
create function eps.access_scopes_client()returns boolean language sql stable parallel safe set search_path=''as $$
 select coalesce((nullif(current_setting('request.headers',true),'')::jsonb)->>'x-eps-contract','')>='2026-12-cycle14'$$;
-- New functions are executable by PUBLIC by default, and PUBLIC includes the worker's login role (m50: an extra
-- function makes the worker refuse to start). Only the callers of eps.project_members_dto, its one user, get it.
revoke all on function eps.access_scopes_client()from public;
grant execute on function eps.access_scopes_client()to eps_member_owner;
do $m69g_client_grants$declare grantee record;begin
 for grantee in select distinct pg_get_userbyid(a.grantee)as name from pg_proc p,aclexplode(p.proacl)a
  where p.oid='eps.project_members_dto(uuid)'::regprocedure and a.privilege_type='EXECUTE'and a.grantee<>0 and a.grantee<>'postgres'::regrole loop
  execute format('grant execute on function eps.access_scopes_client() to %I',grantee.name);
 end loop;
end$m69g_client_grants$;

-- 1. The access owner role --------------------------------------------------------------------------------------------------
create role eps_access_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_access_owner to postgres;
grant authenticated to eps_access_owner with inherit true,set false,admin false;
grant usage on schema eps,public to eps_access_owner;

-- 2. Folder-sourced memberships -------------------------------------------------------------------------------------------
alter table public.project_memberships drop constraint project_memberships_source_check;
alter table public.project_memberships add constraint project_memberships_source_check check(source in('domain','invitation','legacy','creator','folder'));
comment on column public.project_memberships.source is 'm47/m69g: domain | invitation | legacy | creator | folder. folder rows are kept by eps.access_sync_folder_member from an active folder grant; change them on the folder.';

-- 3. Grants and scope invitations ----------------------------------------------------------------------------------------
create table eps.access_grants(
 id uuid primary key default gen_random_uuid(),
 resource_type text not null check(resource_type in('folder','presentation')),
 resource_id uuid not null,
 principal_id uuid not null references auth.users(id)on delete cascade,
 role text not null check(role in('viewer','editor','manager')),
 expires_at timestamptz,
 active boolean not null default true,
 invited_by uuid references auth.users(id)on delete set null,
 invitation_id uuid,
 review_link_id uuid references eps.review_links(id)on delete restrict,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 revoked_at timestamptz,
 revoked_by uuid references auth.users(id)on delete set null,
 row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),
 check(resource_type='presentation'or review_link_id is null),
 check(resource_type<>'presentation'or role='viewer'),
 check(active or revoked_at is not null)
);
create unique index access_grants_one_active on eps.access_grants(resource_type,resource_id,principal_id)where active;
create index access_grants_principal_idx on eps.access_grants(principal_id,resource_type)where active;
create index access_grants_invited_by_idx on eps.access_grants(invited_by)where invited_by is not null;
create index access_grants_revoked_by_idx on eps.access_grants(revoked_by)where revoked_by is not null;
create index access_grants_link_idx on eps.access_grants(review_link_id)where review_link_id is not null;
comment on table eps.access_grants is 'm69g: folder and presentation grants. Workspace (project) grants stay in public.project_memberships. Resolved with eps.can_access.';

create table eps.scope_invitations(
 id uuid primary key default gen_random_uuid(),
 resource_type text not null check(resource_type in('folder','presentation')),
 resource_id uuid not null,
 email text not null check(email=lower(btrim(email))and length(email)between 3 and 254 and email~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
 role text not null check(role in('viewer','editor','manager')),
 access_expires_at timestamptz,
 invited_by uuid not null references auth.users(id)on delete restrict,
 message text check(message is null or(length(message)between 1 and 1000 and message!~'[\x01-\x09\x0b-\x1f\x7f]')),
 token_digest text not null unique check(token_digest~'^[a-f0-9]{64}$'),
 invite_expires_at timestamptz not null default clock_timestamp()+interval'14 days',
 status text not null default'pending'check(status in('pending','accepted','revoked','expired')),
 created_at timestamptz not null default clock_timestamp(),
 accepted_at timestamptz,
 accepted_principal_id uuid references auth.users(id)on delete set null,
 row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),
 updated_at timestamptz not null default clock_timestamp(),
 check((status='accepted')=(accepted_at is not null)),
 check(resource_type<>'presentation'or role='viewer')
);
create unique index scope_invitations_one_pending on eps.scope_invitations(resource_type,resource_id,email)where status='pending';
create index scope_invitations_resource_idx on eps.scope_invitations(resource_type,resource_id,created_at);
create index scope_invitations_invited_by_idx on eps.scope_invitations(invited_by);
create index scope_invitations_accepted_idx on eps.scope_invitations(accepted_principal_id)where accepted_principal_id is not null;
comment on table eps.scope_invitations is 'm69g: copy-link invitations to a folder or a presentation. Only the sha256 digest of the single-use link token is stored.';

do $$ declare target regclass; begin
 foreach target in array array['eps.access_grants'::regclass,'eps.scope_invitations'::regclass] loop
  execute format('alter table %s enable row level security', target);
  execute format('alter table %s force row level security', target);
  execute format('revoke all on %s from public,anon,authenticated,service_role', target);
 end loop;
end $$;

-- 4. Privileges and policies of the access owner ---------------------------------------------------------------------------
grant select,insert,update on eps.access_grants,eps.scope_invitations to eps_access_owner;
create policy access_grants_owner on eps.access_grants for all to eps_access_owner using(true)with check(true);
create policy access_invitations_owner on eps.scope_invitations for all to eps_access_owner using(true)with check(true);

grant select on eps.project_groups,eps.project_folders to eps_access_owner;
create policy access_groups_read on eps.project_groups for select to eps_access_owner using(true);
create policy access_folders_read on eps.project_folders for select to eps_access_owner using(true);
grant select(id,name,archived_at)on public.projects to eps_access_owner;
create policy access_projects_read on public.projects for select to eps_access_owner using(true);
grant select(id,project_id,archived_at)on eps.workspaces to eps_access_owner;
create policy access_workspaces_read on eps.workspaces for select to eps_access_owner using(true);
grant select(id,workspace_id,title,archived,audience_snapshot,latest_ready_version_id,created_at)on eps.presentation_series to eps_access_owner;
create policy access_series_read on eps.presentation_series for select to eps_access_owner using(true);

-- Memberships: read any row (to sync and to show "via folder"), write only folder rows.
grant select,insert(project_id,principal_id,role,can_write,active,expires_at,invited_by,source,updated_at),
 update(role,active,expires_at,invited_by,source,row_version,updated_at)on public.project_memberships to eps_access_owner;
create policy access_memberships_read on public.project_memberships for select to eps_access_owner using(true);
create policy access_memberships_insert on public.project_memberships for insert to eps_access_owner with check(source='folder');
create policy access_memberships_update on public.project_memberships for update to eps_access_owner using(true)with check(source='folder');

-- External folder invitees receive the same building capability set as an external project invitee (m47).
grant select,insert(principal_id,capability,active)on public.app_capability_grants to eps_access_owner;
create policy access_grants_caps_read on public.app_capability_grants for select to eps_access_owner using(true);
create policy access_grants_caps_insert on public.app_capability_grants for insert to eps_access_owner
 with check(active and capability=any(array['projects.read','workspaces.read','workspaces.write','cast.read','cast.upload','cast.write','presentations.generate','review_links.manage']));
grant select,insert on eps.external_principals to eps_access_owner;
create policy access_external_all on eps.external_principals for all to eps_access_owner using(true)with check(true);

-- The private review link of a presentation grant and the sessions it opens.
grant select,insert(series_id,label,token_digest,expires_at,download_enabled,created_by,feedback_visibility),
 update(revoked_at,expires_at,row_version,updated_at)on eps.review_links to eps_access_owner;
create policy access_links_read on eps.review_links for select to eps_access_owner using(true);
create policy access_links_insert on eps.review_links for insert to eps_access_owner with check(feedback_visibility='private');
create policy access_links_update on eps.review_links for update to eps_access_owner
 using(exists(select 1 from eps.access_grants a where a.review_link_id=review_links.id))with check(true);
grant select,insert(review_link_id,session_token_digest,link_token_generation,display_name,expires_at)on eps.guest_sessions to eps_access_owner;
create policy access_sessions_read on eps.guest_sessions for select to eps_access_owner
 using(exists(select 1 from eps.access_grants a where a.review_link_id=guest_sessions.review_link_id));
create policy access_sessions_insert on eps.guest_sessions for insert to eps_access_owner
 with check(exists(select 1 from eps.access_grants a where a.review_link_id=guest_sessions.review_link_id and a.active));
grant select(id,session_ttl_seconds)on eps.review_gateway_config to eps_access_owner;
create policy access_gateway_ttl on eps.review_gateway_config for select to eps_access_owner using(true);

grant select on eps.org_members,eps.org_domain_access to eps_access_owner;
create policy access_org_members_read on eps.org_members for select to eps_access_owner using(true);
create policy access_org_domains_read on eps.org_domain_access for select to eps_access_owner using(true);
grant select,insert on eps.idempotency_records to eps_access_owner;
create policy access_idempotency on eps.idempotency_records for all to eps_access_owner
 using(principal_id=auth.uid()and operation like'access\_%')with check(principal_id=auth.uid()and operation like'access\_%');
grant insert on eps.audit_events to eps_access_owner;
create policy access_audit on eps.audit_events for insert to eps_access_owner with check(principal_id=auth.uid()and action=any(array[
 'access_invitation.create','access_invitation.accept','access_invitation.revoke','access_grant.revoke']));
create policy eps_access_no_storage on storage.objects as restrictive for all to eps_access_owner using(false)with check(false);
create policy eps_access_no_buckets on storage.buckets as restrictive for all to eps_access_owner using(false)with check(false);

grant execute on function eps.fail(text,text,integer,bigint),eps.has_capability(text),eps.require_capability(text),eps.check_input(jsonb,text[]),
 eps.idempotency_begin(text,text,jsonb),eps.finish_mutation(text,text,jsonb,jsonb,uuid),eps.expected_version(jsonb,text),
 eps.member_text(jsonb,integer,text),eps.member_role(jsonb),eps.member_expiry(jsonb),eps.member_digest(jsonb),eps.member_require_key(text),
 eps.member_active(uuid),eps.member_can_manage(uuid),eps.member_name(uuid),eps.member_auth_users(uuid[]),eps.member_confirmed_email(uuid),
 eps.member_principal_by_email(text),eps.email_label(text),eps.email_hint(text),eps.principal_kind(uuid),eps.external_capabilities(),
 eps.guest_access_dto(eps.guest_sessions,eps.review_links),eps.guest_link_live(eps.review_links),eps.presentation_time(timestamptz)
 to eps_access_owner;

-- 5. Resolution ------------------------------------------------------------------------------------------------------------
create function eps.access_role_rank(p_role text)returns integer language sql immutable set search_path=''as $$
 select case p_role when'manager'then 3 when'editor'then 2 when'viewer'then 1 else 0 end$$;

-- The project of a presentation series, while the series, its workspace and its project are all live.
create function eps.access_series_project(p_series uuid)returns uuid language sql stable security definer set search_path=''as $$
 select p.id from eps.presentation_series s join eps.workspaces w on w.id=s.workspace_id and w.archived_at is null
  join public.projects p on p.id=w.project_id and p.archived_at is null where s.id=p_series and not s.archived$$;

-- The one access check. workspace = a project id (its casting workspace). Expired, revoked and archived never count.
create function eps.can_access(p_principal uuid,p_type text,p_id uuid,p_min_role text default'viewer')returns boolean
language sql stable security definer set search_path=''as $$
 select p_principal is not null and p_id is not null and eps.access_role_rank(p_min_role)>0 and case p_type
  when'folder'then exists(select 1 from eps.access_grants a join eps.project_groups g on g.id=a.resource_id and g.archived_at is null
    where a.resource_type='folder'and a.resource_id=p_id and a.principal_id=p_principal and a.active
     and(a.expires_at is null or a.expires_at>now())and eps.access_role_rank(a.role)>=eps.access_role_rank(p_min_role))
  when'workspace'then exists(select 1 from public.project_memberships m join public.projects p on p.id=m.project_id and p.archived_at is null
    where m.project_id=p_id and m.principal_id=p_principal and m.active and(m.expires_at is null or m.expires_at>now())
     and eps.access_role_rank(m.role)>=eps.access_role_rank(p_min_role))
  when'presentation'then eps.access_series_project(p_id)is not null and(
    eps.can_access(p_principal,'workspace',eps.access_series_project(p_id),p_min_role)
    or(p_min_role='viewer'and exists(select 1 from eps.access_grants a join eps.review_links l on l.id=a.review_link_id
     where a.resource_type='presentation'and a.resource_id=p_id and a.principal_id=p_principal and a.active
      and(a.expires_at is null or a.expires_at>now())and l.revoked_at is null and l.expires_at>clock_timestamp())))
  else false end$$;

-- Folder managers: internal staff who can write projects (folders are team-wide, m42), or a manager grant on the folder.
create function eps.folder_can_manage(p_group uuid)returns boolean language sql stable security definer set search_path=''as $$
 select eps.has_capability('projects.read')and exists(select 1 from eps.project_groups g where g.id=p_group and g.archived_at is null)
  and((eps.has_capability('projects.write')and eps.principal_kind(auth.uid())='internal')or eps.can_access(auth.uid(),'folder',p_group,'manager'))$$;
create function eps.folder_visible(p_group uuid)returns boolean language sql stable security definer set search_path=''as $$
 select eps.folder_can_manage(p_group)or(eps.has_capability('projects.read')and eps.can_access(auth.uid(),'folder',p_group,'viewer'))$$;

create function eps.scope_name(p_type text,p_id uuid)returns text language sql stable security definer set search_path=''as $$
 select case p_type when'folder'then(select g.name from eps.project_groups g where g.id=p_id)
  when'presentation'then(select s.title from eps.presentation_series s where s.id=p_id)end$$;

-- 6. Folder flow-down ---------------------------------------------------------------------------------------------------------
-- Makes one person's folder-sourced membership of one project match their best active folder grant (or ends it).
-- Direct, live memberships (domain, invitation, creator, legacy) are never touched; an ended or removed one is replaced.
create function eps.access_sync_folder_member(p_project uuid,p_principal uuid)returns void language plpgsql volatile security definer set search_path=''as $$
declare g eps.access_grants;m public.project_memberships;begin
 select a.* into g from eps.access_grants a
  join eps.project_folders f on f.project_id=p_project and f.group_id=a.resource_id
  join eps.project_groups pg on pg.id=a.resource_id and pg.archived_at is null
  where a.resource_type='folder'and a.principal_id=p_principal and a.active and(a.expires_at is null or a.expires_at>now())
  order by eps.access_role_rank(a.role)desc,a.expires_at desc nulls first limit 1;
 select * into m from public.project_memberships where project_id=p_project and principal_id=p_principal for update;
 perform set_config('eps.access_sync','on',true);
 if g.id is not null then
  if m.project_id is null then
   insert into public.project_memberships(project_id,principal_id,role,can_write,active,expires_at,invited_by,source,updated_at)
    values(p_project,p_principal,g.role,g.role<>'viewer',true,g.expires_at,g.invited_by,'folder',clock_timestamp());
  elsif m.source='folder'or not m.active or(m.expires_at is not null and m.expires_at<=now())then
   update public.project_memberships set role=g.role,active=true,expires_at=g.expires_at,invited_by=g.invited_by,source='folder',
    row_version=row_version+1,updated_at=clock_timestamp()
    where project_id=p_project and principal_id=p_principal and(source is distinct from'folder'or role is distinct from g.role or not active
     or expires_at is distinct from g.expires_at or invited_by is distinct from g.invited_by);
  end if;
 elsif m.project_id is not null and m.source='folder'and m.active then
  update public.project_memberships set active=false,row_version=row_version+1,updated_at=clock_timestamp()
   where project_id=p_project and principal_id=p_principal;
 end if;
 perform set_config('eps.access_sync','',true);
end$$;

-- Every project filed in a folder × everyone who holds (or held) a grant on it, plus every folder row on those projects.
create function eps.access_sync_folder(p_group uuid)returns void language plpgsql volatile security definer set search_path=''as $$
declare item record;begin
 for item in select distinct f.project_id,x.principal_id from eps.project_folders f
  cross join lateral(select a.principal_id from eps.access_grants a where a.resource_type='folder'and a.resource_id=p_group
   union select m.principal_id from public.project_memberships m where m.project_id=f.project_id and m.source='folder'and m.active)x
  where f.group_id=p_group order by 1,2 loop
  perform eps.access_sync_folder_member(item.project_id,item.principal_id);
 end loop;
end$$;

create function eps.access_grants_after()returns trigger language plpgsql volatile security definer set search_path=''as $$
declare item record;begin
 if new.resource_type='folder'then
  for item in select f.project_id from eps.project_folders f where f.group_id=new.resource_id order by 1 loop
   perform eps.access_sync_folder_member(item.project_id,new.principal_id);
  end loop;
 elsif new.resource_type='presentation'and not new.active and new.review_link_id is not null then
  -- Ending a presentation grant revokes its private link: every open session ends at once (eps.guest_link_for).
  update eps.review_links set revoked_at=coalesce(revoked_at,clock_timestamp()),row_version=row_version+1,updated_at=clock_timestamp()
   where id=new.review_link_id and revoked_at is null;
 elsif new.resource_type='presentation'and new.review_link_id is not null and(tg_op='INSERT'or new.expires_at is distinct from old.expires_at)then
  update eps.review_links set expires_at=coalesce(new.expires_at,'infinity'::timestamptz),row_version=row_version+1,updated_at=clock_timestamp()
   where id=new.review_link_id and revoked_at is null and expires_at is distinct from coalesce(new.expires_at,'infinity'::timestamptz);
 end if;
 return null;
end$$;
create trigger access_grants_after after insert or update on eps.access_grants for each row execute function eps.access_grants_after();

-- A project filed into, moved out of or between folders.
create function eps.access_folder_moved()returns trigger language plpgsql volatile security definer set search_path=''as $$
declare item record;begin
 for item in select a.principal_id from eps.access_grants a where a.resource_type='folder'
   and a.resource_id in(select new.group_id union select case when tg_op='UPDATE'then old.group_id end)
  union select m.principal_id from public.project_memberships m where m.project_id=new.project_id and m.source='folder'and m.active
  order by 1 loop
  perform eps.access_sync_folder_member(new.project_id,item.principal_id);
 end loop;
 return null;
end$$;
create trigger access_folder_moved after insert or update of group_id on eps.project_folders for each row execute function eps.access_folder_moved();

-- A folder archived or restored.
create function eps.access_group_archived()returns trigger language plpgsql volatile security definer set search_path=''as $$begin
 perform eps.access_sync_folder(new.id);return null;
end$$;
create trigger access_group_archived after update of archived_at on eps.project_groups for each row
 when(old.archived_at is distinct from new.archived_at)execute function eps.access_group_archived();

-- Folder rows are changed on the folder. A direct grant may replace one (source changes); removing that direct access
-- later falls back to the folder grant.
create function eps.access_folder_membership_guard()returns trigger language plpgsql set search_path=''as $$begin
 if old.source='folder'and new.source='folder'and coalesce(current_setting('eps.access_sync',true),'')<>'on'
  and(new.role is distinct from old.role or new.active is distinct from old.active or new.expires_at is distinct from old.expires_at)then
  raise exception using errcode='P0001',message='FOLDER_ACCESS_MANAGED',detail=jsonb_build_object('message',
   'This person has access through a folder. Change or remove it on the folder.','status',409)::text;
 end if;
 return new;
end$$;
create trigger project_memberships_folder_guard before update on public.project_memberships for each row execute function eps.access_folder_membership_guard();

create function eps.access_direct_membership_ended()returns trigger language plpgsql volatile security definer set search_path=''as $$begin
 perform eps.access_sync_folder_member(new.project_id,new.principal_id);return null;
end$$;
create trigger project_memberships_direct_ended after update of active,expires_at on public.project_memberships for each row
 when(old.source<>'folder'and new.source<>'folder'and(not new.active or(new.expires_at is not null and new.expires_at<=now())))
 execute function eps.access_direct_membership_ended();

-- 7. DTOs ------------------------------------------------------------------------------------------------------------------------
create function eps.scope_ref(p_type text,p_id uuid)returns jsonb language sql stable security definer set search_path=''as $$
 select jsonb_build_object('type',p_type,'id',p_id,'name',coalesce(eps.scope_name(p_type,p_id),''))$$;

create function eps.scope_invitation_status(p_invitation eps.scope_invitations)returns text language sql stable set search_path=''as $$
 select case when p_invitation.status='pending'and p_invitation.invite_expires_at<=now()then'expired'else p_invitation.status end$$;

create function eps.scope_invitation_dto(p_invitation eps.scope_invitations)returns jsonb language sql stable security definer set search_path=''as $$
 select jsonb_build_object('id',p_invitation.id,'scope',eps.scope_ref(p_invitation.resource_type,p_invitation.resource_id),'email',p_invitation.email,
  'label',eps.email_label(p_invitation.email),'role',p_invitation.role,'access_expires_at',p_invitation.access_expires_at,
  'invite_expires_at',p_invitation.invite_expires_at,'status',eps.scope_invitation_status(p_invitation),'message',p_invitation.message,
  'invited_by',jsonb_build_object('id',p_invitation.invited_by,'name',eps.member_name(p_invitation.invited_by)),
  'created_at',p_invitation.created_at,'accepted_at',p_invitation.accepted_at,'row_version',p_invitation.row_version)$$;

create function eps.scope_can_manage(p_type text,p_id uuid)returns boolean language sql stable security definer set search_path=''as $$
 select case p_type when'folder'then eps.folder_can_manage(p_id)
  when'presentation'then coalesce(eps.member_can_manage(eps.access_series_project(p_id)),false)else false end$$;
-- Whether the caller may know this scope exists (otherwise every answer is "not found").
create function eps.scope_visible(p_type text,p_id uuid)returns boolean language sql stable security definer set search_path=''as $$
 select case p_type when'folder'then eps.folder_visible(p_id)
  when'presentation'then eps.access_series_project(p_id)is not null and coalesce(eps.member_active(eps.access_series_project(p_id)),false)else false end$$;

create function eps.scope_access_dto(p_type text,p_id uuid)returns jsonb language sql stable security definer set search_path=''as $$
 with me as(select auth.uid()uid,eps.scope_can_manage(p_type,p_id)manager),
 rows as(select a.*,u.email,u.name from eps.access_grants a
  left join eps.member_auth_users(array(select principal_id from eps.access_grants where resource_type=p_type and resource_id=p_id and active))u on u.id=a.principal_id
  where a.resource_type=p_type and a.resource_id=p_id and a.active)
 select jsonb_build_object('scope',eps.scope_ref(p_type,p_id),'can_manage',me.manager,
  'people',coalesce((select jsonb_agg(jsonb_build_object('grant_id',r.id,'principal_id',r.principal_id,'name',coalesce(r.name,r.email,'Member'),
    'email',case when me.manager or r.principal_id=me.uid then r.email end,'kind',eps.principal_kind(r.principal_id),'role',r.role,'expires_at',r.expires_at,
    'status',case when r.expires_at is not null and r.expires_at<=now()then'expired'else'active'end,
    'invited_by',case when me.manager and r.invited_by is not null then jsonb_build_object('id',r.invited_by,'name',eps.member_name(r.invited_by))end,
    'row_version',r.row_version,'is_self',r.principal_id=me.uid,'can_revoke',(me.manager or coalesce(r.invited_by=me.uid,false))and r.principal_id<>me.uid)
   order by eps.access_role_rank(r.role)desc,lower(coalesce(r.name,r.email,'')),r.principal_id)from rows r),'[]'::jsonb),
  'invitations',coalesce((select jsonb_agg(eps.scope_invitation_dto(i)order by i.created_at desc,i.id)from eps.scope_invitations i
   where i.resource_type=p_type and i.resource_id=p_id and i.status='pending'and(me.manager or i.invited_by=me.uid)),'[]'::jsonb))
 from me$$;

-- The project members list (m47), now aware of folder rows. Cycle 14 clients see source 'folder' and the folder it comes
-- from; earlier clients see 'invitation'. Folder rows are never changed from the project list.
create or replace function eps.project_members_dto(p_project uuid)returns jsonb language sql stable set search_path=''as $$
 with me as(select auth.uid()uid,eps.member_can_manage(p_project)manager,eps.access_scopes_client()v14),
 member_rows as(select m.*,u.email,u.name,u.last_sign_in_at from public.project_memberships m
   left join eps.member_auth_users(array(select principal_id from public.project_memberships where project_id=p_project and active))u on u.id=m.principal_id
   where m.project_id=p_project and m.active),
 folder as(select g.id,g.name from eps.project_folders f join eps.project_groups g on g.id=f.group_id and g.archived_at is null where f.project_id=p_project)
 select jsonb_build_object('project_id',p_project,'can_manage',me.manager,'members',coalesce((select jsonb_agg(jsonb_build_object(
   'principal_id',r.principal_id,'name',coalesce(r.name,case when me.manager then r.email end,'Member'),'email',case when me.manager or r.principal_id=me.uid then r.email end,
   'kind',eps.principal_kind(r.principal_id),'role',r.role,'expires_at',r.expires_at,
   'status',case when r.expires_at is not null and r.expires_at<=now()then'expired'else'active'end,
   'source',case when r.source='folder'and not me.v14 then'invitation'else r.source end,
   'invited_by',case when me.manager and r.invited_by is not null then jsonb_build_object('id',r.invited_by,'name',eps.member_name(r.invited_by))end,
   'last_active_at',case when me.manager then r.last_sign_in_at end,'row_version',r.row_version,'is_self',r.principal_id=me.uid,
   'can_change_role',me.manager and r.principal_id<>me.uid and r.source<>'folder',
   'can_change_expiry',(me.manager or coalesce(r.invited_by=me.uid,false))and r.principal_id<>me.uid and r.source<>'folder',
   'can_revoke',(me.manager or coalesce(r.invited_by=me.uid,false))and r.principal_id<>me.uid and r.source<>'folder')
   ||case when me.v14 and r.source='folder'then jsonb_build_object('via_folder',(select jsonb_build_object('id',f.id,'name',f.name)from folder f))else'{}'::jsonb end
  order by case r.role when'manager'then 0 when'editor'then 1 else 2 end,lower(coalesce(r.name,r.email,'')),r.principal_id)from member_rows r),'[]'::jsonb),
  'invitations',case when me.manager then coalesce((select jsonb_agg(eps.invitation_dto(i)order by i.created_at desc,i.id)from eps.project_invitations i
   where i.project_id=p_project and i.status='pending'),'[]'::jsonb)
   else coalesce((select jsonb_agg(eps.invitation_dto(i)order by i.created_at desc,i.id)from eps.project_invitations i
   where i.project_id=p_project and i.invited_by=me.uid and i.status='pending'),'[]'::jsonb)end)
 from me
$$;
grant select on eps.project_folders,eps.project_groups to eps_member_owner;
create policy member_folders_read on eps.project_folders for select to eps_member_owner using(true);
create policy member_groups_read on eps.project_groups for select to eps_member_owner using(true);

-- 8. Public operations ----------------------------------------------------------------------------------------------------------
create function eps.scope_type(p_type text)returns text language plpgsql immutable set search_path=''as $$begin
 if p_type is null or p_type not in('folder','presentation')then perform eps.fail('INVALID_REQUEST','Scope is folder or presentation (a workspace uses the project invitation).',400);end if;
 return p_type;
end$$;

create function public.eps_invite_to_scope(p_resource_type text,p_resource_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb
language plpgsql security definer set search_path=''as $$
declare v_type text;v_email text;v_role text;v_expiry timestamptz;v_message text;v_digest text;payload jsonb;cached jsonb;existing uuid;item eps.scope_invitations;begin
 perform eps.require_capability('projects.read');
 v_type:=eps.scope_type(p_resource_type);
 perform eps.check_input(p_input,array['email','role','access_expires_at','message','token_digest']);
 if not(p_input?'email'and p_input?'role'and p_input?'token_digest')then perform eps.fail('INVALID_REQUEST','email, role and token_digest are required.',400);end if;
 v_email:=lower(eps.member_text(p_input->'email',254,'Email'));
 if v_email is null or v_email!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'then perform eps.fail('INVALID_REQUEST','Enter a valid email address.',400);end if;
 v_role:=eps.member_role(p_input->'role');v_expiry:=eps.member_expiry(p_input->'access_expires_at');
 v_message:=eps.member_text(p_input->'message',1000,'Message');v_digest:=eps.member_digest(p_input->'token_digest');
 perform eps.member_require_key(p_idempotency_key);
 if p_resource_id is null or not eps.scope_visible(v_type,p_resource_id)then perform eps.fail('RESOURCE_NOT_FOUND','Not found.',404);end if;
 if not eps.scope_can_manage(v_type,p_resource_id)then perform eps.fail('PROJECT_MANAGER_REQUIRED','Only a manager can invite people here.',403);end if;
 if v_type='presentation'then
  if v_role<>'viewer'then perform eps.fail('INVALID_REQUEST','A presentation invite lets someone view and comment on that presentation only. Invite them to the workspace to let them edit.',400);end if;
  if not exists(select 1 from eps.presentation_series s where s.id=p_resource_id and s.audience_snapshot->>'scope'='external')then
   raise exception using errcode='P0001',message='PRESENTATION_NOT_SHAREABLE',detail=jsonb_build_object('message',
    'Only a client-facing presentation can be shared with one person. Invite them to the workspace instead.','status',409)::text;
  end if;
 end if;
 payload:=jsonb_build_object('resource_type',v_type,'resource_id',p_resource_id,'email',v_email,'role',v_role,'access_expires_at',v_expiry,'message',v_message,'token_digest',v_digest);
 cached:=eps.idempotency_begin('access_invitation.create',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 perform pg_advisory_xact_lock(hashtextextended('eps.scope-invite:'||v_type||':'||p_resource_id::text||':'||v_email,0));
 existing:=eps.member_principal_by_email(v_email);
 if existing is not null and eps.can_access(existing,v_type,p_resource_id,v_role)
  and(v_type<>'presentation'or exists(select 1 from eps.access_grants a where a.resource_type='presentation'and a.resource_id=p_resource_id and a.principal_id=existing and a.active
   and(a.expires_at is null or a.expires_at>now())))then
  perform eps.fail('ALREADY_MEMBER','This person already has this access. Change it in People with access.',409);
 end if;
 update eps.scope_invitations set status='revoked',row_version=row_version+1,updated_at=clock_timestamp()
  where resource_type=v_type and resource_id=p_resource_id and email=v_email and status='pending';
 insert into eps.scope_invitations(resource_type,resource_id,email,role,access_expires_at,invited_by,message,token_digest)
  values(v_type,p_resource_id,v_email,v_role,v_expiry,auth.uid(),v_message,v_digest)returning * into item;
 return eps.finish_mutation('access_invitation.create',p_idempotency_key,payload,eps.scope_invitation_dto(item),item.id);
end$$;

-- What the accept page shows to anyone holding the link. A presentation invite names only the presentation (no folder or
-- workspace the invitee cannot open).
create function public.eps_get_scope_invitation(p_token_digest text)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare item eps.scope_invitations;mine text;begin
 if p_token_digest is null or p_token_digest!~'^[a-f0-9]{64}$'then perform eps.fail('INVALID_REQUEST','A link token digest is required.',400);end if;
 select * into item from eps.scope_invitations where token_digest=p_token_digest;
 if not found or eps.scope_name(item.resource_type,item.resource_id)is null
  or item.resource_type='folder'and not exists(select 1 from eps.project_groups g where g.id=item.resource_id and g.archived_at is null)
  or item.resource_type='presentation'and eps.access_series_project(item.resource_id)is null then
  perform eps.fail('INVITATION_NOT_FOUND','This invitation link is not valid. Ask for a new one.',404);end if;
 if auth.uid()is not null then mine:=eps.member_confirmed_email(auth.uid());end if;
 return jsonb_build_object('scope',eps.scope_ref(item.resource_type,item.resource_id),'inviter_name',eps.member_name(item.invited_by),
  'role',item.role,'label',eps.email_label(item.email),'email_hint',eps.email_hint(item.email),'access_expires_at',item.access_expires_at,
  'invite_expires_at',item.invite_expires_at,'status',eps.scope_invitation_status(item),'message',item.message,
  'signed_in',auth.uid()is not null,'email_matches',case when auth.uid()is null then null else mine is not distinct from item.email end);
end$$;

create function public.eps_accept_scope_invitation(p_token_digest text,p_idempotency_key text)returns jsonb language plpgsql security definer set search_path=''as $$
declare item eps.scope_invitations;payload jsonb;cached jsonb;mine text;kind text;added text[];result jsonb;grant_row eps.access_grants;link_id uuid;begin
 if auth.uid()is null or coalesce(auth.jwt()->'is_anonymous','false'::jsonb)<>'false'::jsonb then perform eps.fail('AUTH_REQUIRED','Sign in to accept the invitation.',401);end if;
 if p_token_digest is null or p_token_digest!~'^[a-f0-9]{64}$'then perform eps.fail('INVALID_REQUEST','A link token digest is required.',400);end if;
 perform eps.member_require_key(p_idempotency_key);
 payload:=jsonb_build_object('token_digest',p_token_digest);
 cached:=eps.idempotency_begin('access_invitation.accept',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 select * into item from eps.scope_invitations where token_digest=p_token_digest for update;
 if not found or item.resource_type='folder'and not exists(select 1 from eps.project_groups g where g.id=item.resource_id and g.archived_at is null)
  or item.resource_type='presentation'and eps.access_series_project(item.resource_id)is null then
  perform eps.fail('INVITATION_NOT_FOUND','This invitation link is not valid. Ask for a new one.',404);end if;
 if item.status='accepted'then perform eps.fail('INVITATION_USED','This invitation link was already used. Ask for a new one if you need access.',409);end if;
 if item.status='revoked'then perform eps.fail('INVITATION_REVOKED','This invitation was withdrawn. Ask for a new one.',410);end if;
 if eps.scope_invitation_status(item)='expired'then perform eps.fail('INVITATION_EXPIRED','This invitation link has expired. Ask for a new one.',410);end if;
 mine:=eps.member_confirmed_email(auth.uid());
 if mine is null or mine<>item.email then
  raise exception using errcode='P0001',message='INVITATION_EMAIL_MISMATCH',detail=jsonb_build_object('message','This invitation is for '||eps.email_hint(item.email)||'. Sign in with that address to accept it.',
   'status',403,'email_hint',eps.email_hint(item.email))::text;
 end if;
 kind:=eps.principal_kind(auth.uid());
 if kind='external'then
  if item.resource_type='folder'then
   -- A folder invitee builds in the folder's workspaces, like an external project invitee (m47).
   with ins as(insert into public.app_capability_grants(principal_id,capability,active)select auth.uid(),c,true from unnest(eps.external_capabilities())c
    on conflict(principal_id,capability)do nothing returning capability)select coalesce(array_agg(capability order by capability),'{}')into added from ins;
  else added:='{}';end if;
  -- A presentation-only invitee receives no capability at all.
  insert into eps.external_principals(principal_id,first_invitation_id,capabilities_granted)values(auth.uid(),item.id,added)on conflict(principal_id)do nothing;
 end if;
 -- One active grant per person and scope: an earlier one is ended and replaced.
 update eps.access_grants set active=false,revoked_at=clock_timestamp(),revoked_by=auth.uid(),row_version=row_version+1,updated_at=clock_timestamp()
  where resource_type=item.resource_type and resource_id=item.resource_id and principal_id=auth.uid()and active;
 if item.resource_type='presentation'then
  insert into eps.review_links(series_id,label,token_digest,expires_at,download_enabled,created_by,feedback_visibility)
   values(item.resource_id,left('Shared with '||item.email,160),encode(sha256(convert_to(gen_random_uuid()::text||':'||gen_random_uuid()::text||':'||clock_timestamp()::text,'UTF8')),'hex'),
    coalesce(item.access_expires_at,'infinity'::timestamptz),true,item.invited_by,'private')returning id into link_id;
 end if;
 insert into eps.access_grants(resource_type,resource_id,principal_id,role,expires_at,invited_by,invitation_id,review_link_id)
  values(item.resource_type,item.resource_id,auth.uid(),item.role,item.access_expires_at,item.invited_by,item.id,link_id)returning * into grant_row;
 update eps.scope_invitations set status='accepted',accepted_at=clock_timestamp(),accepted_principal_id=auth.uid(),row_version=row_version+1,updated_at=clock_timestamp()
  where id=item.id returning * into item;
 result:=jsonb_build_object('scope',eps.scope_ref(item.resource_type,item.resource_id),'grant_id',grant_row.id,'role',item.role,
  'expires_at',item.access_expires_at,'kind',kind,'invitation_id',item.id);
 return eps.finish_mutation('access_invitation.accept',p_idempotency_key,payload,result,grant_row.id);
end$$;

create function public.eps_list_scope_access(p_resource_type text,p_resource_id uuid)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare v_type text;begin
 perform eps.require_capability('projects.read');
 v_type:=eps.scope_type(p_resource_type);
 if p_resource_id is null or not eps.scope_visible(v_type,p_resource_id)then perform eps.fail('RESOURCE_NOT_FOUND','Not found.',404);end if;
 return eps.scope_access_dto(v_type,p_resource_id);
end$$;

create function public.eps_revoke_access_grant(p_grant_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql security definer set search_path=''as $$
declare item eps.access_grants;payload jsonb;cached jsonb;expected bigint;begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['row_version']);expected:=eps.expected_version(p_input,'row_version');
 perform eps.member_require_key(p_idempotency_key);
 select * into item from eps.access_grants where id=p_grant_id and active for update;
 if not found or not eps.scope_visible(item.resource_type,item.resource_id)then perform eps.fail('RESOURCE_NOT_FOUND','Not found.',404);end if;
 payload:=jsonb_build_object('id',p_grant_id,'input',p_input);
 cached:=eps.idempotency_begin('access_grant.revoke',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 if item.principal_id=auth.uid()then perform eps.fail('MEMBER_SELF_CHANGE','Ask another manager to change your own access.',403);end if;
 if not(eps.scope_can_manage(item.resource_type,item.resource_id)or item.invited_by=auth.uid())then
  perform eps.fail('MEMBER_REVOKE_FORBIDDEN','Only the person who invited them or a manager can remove access.',403);end if;
 if item.row_version<>expected then perform eps.fail('VERSION_CONFLICT','Access changed since you read it. Refresh and try again.',409,item.row_version);end if;
 update eps.access_grants set active=false,revoked_at=clock_timestamp(),revoked_by=auth.uid(),row_version=row_version+1,updated_at=clock_timestamp()
  where id=p_grant_id;
 return eps.finish_mutation('access_grant.revoke',p_idempotency_key,payload,eps.scope_access_dto(item.resource_type,item.resource_id),p_grant_id);
end$$;

create function public.eps_revoke_scope_invitation(p_invitation_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql security definer set search_path=''as $$
declare item eps.scope_invitations;payload jsonb;cached jsonb;expected bigint;begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['row_version']);expected:=eps.expected_version(p_input,'row_version');
 perform eps.member_require_key(p_idempotency_key);
 select * into item from eps.scope_invitations where id=p_invitation_id for update;
 if not found or not eps.scope_visible(item.resource_type,item.resource_id)then perform eps.fail('RESOURCE_NOT_FOUND','Invitation not found.',404);end if;
 payload:=jsonb_build_object('id',p_invitation_id,'input',p_input);
 cached:=eps.idempotency_begin('access_invitation.revoke',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 if not(eps.scope_can_manage(item.resource_type,item.resource_id)or item.invited_by=auth.uid())then
  perform eps.fail('INVITATION_CHANGE_FORBIDDEN','Only the person who sent the invitation or a manager can change it.',403);end if;
 if item.row_version<>expected then perform eps.fail('VERSION_CONFLICT','The invitation changed since you read it. Refresh and try again.',409,item.row_version);end if;
 if eps.scope_invitation_status(item)<>'pending'then perform eps.fail('INVITATION_USED','This invitation is no longer pending.',409);end if;
 update eps.scope_invitations set status='revoked',row_version=row_version+1,updated_at=clock_timestamp()where id=p_invitation_id returning * into item;
 return eps.finish_mutation('access_invitation.revoke',p_idempotency_key,payload,eps.scope_invitation_dto(item),item.id);
end$$;

-- The scopes the invite form offers from a project: its folder, the workspace and its client-facing presentations.
create function public.eps_list_invite_scopes(p_project_id uuid)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare folder_row record;begin
 perform eps.require_capability('projects.read');
 if p_project_id is null or not eps.member_active(p_project_id)then perform eps.fail('RESOURCE_NOT_FOUND','Project not found.',404);end if;
 select g.id,g.name into folder_row from eps.project_folders f join eps.project_groups g on g.id=f.group_id and g.archived_at is null where f.project_id=p_project_id;
 return jsonb_build_object(
  'folder',case when folder_row.id is not null and eps.folder_visible(folder_row.id)then
   jsonb_build_object('id',folder_row.id,'name',folder_row.name,'can_invite',eps.folder_can_manage(folder_row.id))end,
  'workspace',jsonb_build_object('id',p_project_id,'name',(select p.name from public.projects p where p.id=p_project_id),'can_invite',eps.member_can_manage(p_project_id)),
  'presentations',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'can_invite',eps.member_can_manage(p_project_id))order by s.created_at desc,s.id)
   from eps.presentation_series s join eps.workspaces w on w.id=s.workspace_id and w.archived_at is null
   where w.project_id=p_project_id and not s.archived and s.audience_snapshot->>'scope'='external'),'[]'::jsonb));
end$$;

-- The presentations shared with the caller one by one. Only the presentation is named: never its workspace or folder.
create function public.eps_list_my_shared_presentations()returns jsonb language plpgsql stable security definer set search_path=''as $$begin
 if auth.uid()is null or coalesce(auth.jwt()->'is_anonymous','false'::jsonb)<>'false'::jsonb then perform eps.fail('AUTH_REQUIRED','Sign in to continue.',401);end if;
 return jsonb_build_object('presentations',coalesce((select jsonb_agg(jsonb_build_object('id',a.resource_id,'title',s.title,'expires_at',a.expires_at,
   'inviter_name',case when a.invited_by is null then null else eps.member_name(a.invited_by)end,'has_version',s.latest_ready_version_id is not null)
   order by a.created_at desc,a.id)
  from eps.access_grants a join eps.presentation_series s on s.id=a.resource_id
  where a.resource_type='presentation'and a.principal_id=auth.uid()and a.active and(a.expires_at is null or a.expires_at>now())
   and eps.can_access(auth.uid(),'presentation',a.resource_id,'viewer')),'[]'::jsonb));
end$$;

-- Opens a review session on a presentation shared with the caller. The web server generates the session token and sends
-- only its digest; the answer is the guest access of that one presentation. No grant (or an ended one) = not found.
create function public.eps_open_shared_presentation(p_series_id uuid,p_session_digest text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare item eps.access_grants;link eps.review_links;session eps.guest_sessions;ttl integer;who text;begin
 if auth.uid()is null or coalesce(auth.jwt()->'is_anonymous','false'::jsonb)<>'false'::jsonb then perform eps.fail('AUTH_REQUIRED','Sign in to continue.',401);end if;
 if p_session_digest is null or p_session_digest!~'^[a-f0-9]{64}$'then perform eps.fail('INVALID_REQUEST','A session digest is required.',400);end if;
 select a.* into item from eps.access_grants a where a.resource_type='presentation'and a.resource_id=p_series_id and a.principal_id=auth.uid()
  and a.active and(a.expires_at is null or a.expires_at>now());
 if not found or not eps.can_access(auth.uid(),'presentation',p_series_id,'viewer')then perform eps.fail('RESOURCE_NOT_FOUND','Not found.',404);end if;
 select * into link from eps.review_links where id=item.review_link_id;
 if not found or not eps.guest_link_live(link)then perform eps.fail('RESOURCE_NOT_FOUND','Not found.',404);end if;
 select c.session_ttl_seconds into ttl from eps.review_gateway_config c where c.id;
 who:=left(coalesce(nullif(btrim(eps.member_name(auth.uid())),''),'Guest'),120);
 insert into eps.guest_sessions(review_link_id,session_token_digest,link_token_generation,display_name,expires_at)
  values(link.id,p_session_digest,link.token_generation,who,least(link.expires_at,clock_timestamp()+make_interval(secs=>coalesce(ttl,3600))))returning * into session;
 return eps.guest_access_dto(session,link);
end$$;

create function public.eps_can_access(p_resource_type text,p_resource_id uuid)returns boolean language sql stable security definer set search_path=''as $$
 select auth.uid()is not null and coalesce(auth.jwt()->'is_anonymous','false'::jsonb)='false'::jsonb
  and p_resource_type in('folder','workspace','presentation')and eps.can_access(auth.uid(),p_resource_type,p_resource_id,'viewer')$$;

-- 9. Ownership, execute privileges -------------------------------------------------------------------------------------------
-- ALTER ... OWNER needs the new owner to hold CREATE on the schema; granted only for this block (as m47 does).
grant create on schema eps,public to eps_access_owner;
do $m69g_owner$declare fn regprocedure;begin
 foreach fn in array array[
  'eps.access_role_rank(text)','eps.access_series_project(uuid)','eps.can_access(uuid,text,uuid,text)','eps.folder_can_manage(uuid)','eps.folder_visible(uuid)',
  'eps.scope_name(text,uuid)','eps.access_sync_folder_member(uuid,uuid)','eps.access_sync_folder(uuid)','eps.access_grants_after()','eps.access_folder_moved()',
  'eps.access_group_archived()','eps.access_direct_membership_ended()','eps.scope_ref(text,uuid)','eps.scope_invitation_status(eps.scope_invitations)',
  'eps.scope_invitation_dto(eps.scope_invitations)','eps.scope_can_manage(text,uuid)','eps.scope_visible(text,uuid)','eps.scope_access_dto(text,uuid)','eps.scope_type(text)',
  'public.eps_invite_to_scope(text,uuid,jsonb,text)','public.eps_get_scope_invitation(text)','public.eps_accept_scope_invitation(text,text)',
  'public.eps_list_scope_access(text,uuid)','public.eps_revoke_access_grant(uuid,jsonb,text)','public.eps_revoke_scope_invitation(uuid,jsonb,text)',
  'public.eps_list_invite_scopes(uuid)','public.eps_list_my_shared_presentations()','public.eps_open_shared_presentation(uuid,text)','public.eps_can_access(text,uuid)']::regprocedure[] loop
  execute format('alter function %s owner to eps_access_owner',fn);
  execute format('revoke all on function %s from public,anon,authenticated,service_role',fn);
 end loop;
end$m69g_owner$;
revoke create on schema eps,public from eps_access_owner;
-- The guard reads only its own row. Postgres checks EXECUTE on a trigger function only at CREATE TRIGGER, never when it fires,
-- so no role needs it (and m50 forbids PUBLIC function grants).
revoke all on function eps.access_folder_membership_guard()from public,anon,authenticated,service_role;
grant execute on function eps.access_role_rank(text),eps.can_access(uuid,text,uuid,text),eps.access_series_project(uuid)to eps_member_owner;
grant execute on function public.eps_invite_to_scope(text,uuid,jsonb,text),public.eps_accept_scope_invitation(text,text),public.eps_list_scope_access(text,uuid),
 public.eps_revoke_access_grant(uuid,jsonb,text),public.eps_revoke_scope_invitation(uuid,jsonb,text),public.eps_list_invite_scopes(uuid),
 public.eps_list_my_shared_presentations(),public.eps_open_shared_presentation(uuid,text),public.eps_can_access(text,uuid)to authenticated;
grant execute on function public.eps_get_scope_invitation(text)to anon,authenticated;

-- 10. Readback -----------------------------------------------------------------------------------------------------------------
do $m69g_check$begin
 if to_regclass('eps.access_grants')is null or to_regclass('eps.scope_invitations')is null
 or (select pg_get_userbyid(proowner)from pg_proc where oid='public.eps_open_shared_presentation(uuid,text)'::regprocedure)<>'eps_access_owner'
 or position('via_folder' in(select prosrc from pg_proc where oid='eps.project_members_dto(uuid)'::regprocedure))=0
 or not exists(select 1 from pg_trigger where tgname='project_memberships_folder_guard')
 or has_function_privilege('anon','public.eps_open_shared_presentation(uuid,text)','EXECUTE')
 then raise exception'M69G_READBACK_FAILED';end if;
end$m69g_check$;

-- c25a: private projects (owner decisions 2026-12-17 and 2026-12-24; plan docs/audits/2026-12-24-private-projects-access-plan.md,
-- contract docs/audits/2026-12-24-c25-private-access-spec.md). Additive and forward-only.
--
-- 1. Domain auto-join ends: eps.app_settings.org_domain_auto_project_access is set false and pinned false; every active
--    membership that came only from the domain (source 'domain') ends. Domain sign-up still enrols the person (m36
--    capabilities and client memberships), so they can create their own projects and use the cast library.
-- 2. Admins: eps.org_admins (seeded with the four owner-named addresses). An admin is an active row whose address is a
--    confirmed, active domain member. Each admin holds a hidden membership (source 'admin', role manager) on every
--    project except the cast library home, so every existing access check (project_scope, member_active, RLS) lets
--    them see and manage everything without patching readers. The rows follow sign-in, new projects and ended direct
--    access through triggers. Admin rows never show in People lists or team faces.
-- 3. Owners: eps.project_owners, one owner per project (the creator; backfilled from creator memberships or the
--    earliest create_project audit event). eps_transfer_project_ownership moves it (owner or admin; the target is an
--    active team member; the old owner stays a manager). The owner's access cannot be changed or removed (OWNER_LOCKED).
-- 4. eps.member_can_manage = an active, unexpired manager membership (owner, managers, admins). The m47 branch that let
--    any internal writer manage a project is removed. Removing access and changing its end are for managers only.
-- 5. Inviting: a team address with an existing confirmed account is added at once (delivery 'added', no link) to a
--    project or a folder; a team address without an account gets a pending invitation that is accepted automatically
--    at their first confirmed sign-in. Team access never ends. A guest needs an access end (GUEST_END_REQUIRED) and is a
--    viewer or an editor (GUEST_ROLE_LIMIT). Guest links keep the m47 rules.
-- 6. Notices: eps.user_notifications (the bell) and eps.email_outbox (sent by the web server's mailer, c25c). eps.notify
--    writes both: access added, access removed, ownership moved to you.
-- 7. Response contract 2026-12-cycle25 (eps.c25_client): delivery/member on invite answers; owner, is_owner and
--    can_transfer in the members list.
-- Requires m69g and c23. Ordered after 20261223100000. A second run is refused (C25A_ALREADY_APPLIED).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='120s';

do $c25a_guard$
declare pinned record;begin
 if current_user<>'postgres'then raise exception'C25A_TARGET_REQUIRED';end if;
 if to_regclass('eps.org_admins')is not null or to_regclass('eps.project_owners')is not null or exists(select 1 from pg_roles where rolname in('eps_admin_owner','eps_notice_owner'))
 then raise exception'C25A_ALREADY_APPLIED';end if;
 if to_regclass('eps.access_grants')is null or to_regclass('eps.frame_signin_handoffs')is null or to_regclass('eps.cast_library_home')is null
 then raise exception'C25A_REQUIRES_C23';end if;
 for pinned in select * from(values
  ('eps.member_can_manage(uuid)','acbbfba8760d78eb80e4eab9f4b5f14e'),
  ('eps.project_members_dto(uuid)','a2cb0ba333daf56725df14fbd0cd9e35'),
  ('public.eps_invite_to_project(uuid,jsonb,text)','b1560c5ffa93f95967f3361cd9dd75a1'),
  ('public.eps_update_project_member(uuid,uuid,jsonb,text)','58cc6092fc9cb81878eebbd5dc61595d'),
  ('public.eps_revoke_project_member(uuid,uuid,jsonb,text)','ff7ea7cdc2e2266d4451d19cfd60e046'),
  ('public.eps_invite_to_scope(text,uuid,jsonb,text)','f3428a24931de66f415870a733de77f0'),
  ('public.eps_revoke_access_grant(uuid,jsonb,text)','6b4a435da6e5166b671a78765b38e355'))p(fn,hash)loop
  if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid=pinned.fn::regprocedure)is distinct from pinned.hash then
   raise exception'C25A_PREIMAGE_CHANGED %',pinned.fn;end if;
 end loop;
end$c25a_guard$;

-- 0. Owner roles -----------------------------------------------------------------------------------------------------------
create role eps_admin_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
create role eps_notice_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_admin_owner,eps_notice_owner to postgres;
grant usage on schema eps,public to eps_admin_owner,eps_notice_owner;
-- Owner changes below need CREATE on the schema for the new owner; it is revoked again at the end.
grant create on schema eps,public to eps_admin_owner,eps_notice_owner,eps_member_owner,eps_access_owner;

-- Response contract for this release's new keys.
create function eps.c25_client()returns boolean language sql stable parallel safe set search_path=''as $$
 select coalesce((nullif(current_setting('request.headers',true),'')::jsonb)->>'x-eps-contract','')>='2026-12-cycle25'$$;
revoke all on function eps.c25_client()from public;

-- 1. Domain auto-join ends -----------------------------------------------------------------------------------------------
update eps.app_settings set org_domain_auto_project_access=false,row_version=row_version+1 where org_domain_auto_project_access;
alter table eps.app_settings alter column org_domain_auto_project_access set default false;
alter table eps.app_settings add constraint app_settings_c25_no_auto_project_access check(not org_domain_auto_project_access);
update public.project_memberships set active=false,row_version=row_version+1,updated_at=clock_timestamp()where source='domain'and active;

alter table public.project_memberships drop constraint project_memberships_source_check;
alter table public.project_memberships add constraint project_memberships_source_check
 check(source in('domain','invitation','legacy','creator','folder','admin'));

-- 2. Notices (the bell and the email outbox) -----------------------------------------------------------------------------
create table eps.user_notifications(
 id uuid primary key default gen_random_uuid(),
 principal_id uuid not null references auth.users(id)on delete cascade,
 kind text not null check(kind in('access_added','access_removed','ownership_transferred','access_ending')),
 project_id uuid references public.projects(id)on delete cascade,
 actor_id uuid references auth.users(id)on delete set null,
 detail jsonb not null default'{}'check(jsonb_typeof(detail)='object'),
 dedupe_key text unique,
 created_at timestamptz not null default clock_timestamp(),
 read_at timestamptz);
create index user_notifications_principal_idx on eps.user_notifications(principal_id,created_at desc,id);
create index user_notifications_unread_idx on eps.user_notifications(principal_id)where read_at is null;

create table eps.email_outbox(
 id uuid primary key default gen_random_uuid(),
 to_email text not null check(to_email=lower(btrim(to_email))and length(to_email)between 3 and 254),
 kind text not null check(kind in('access_added','access_removed','ownership_transferred','access_ending')),
 payload jsonb not null default'{}'check(jsonb_typeof(payload)='object'),
 dedupe_key text unique,
 status text not null default'pending'check(status in('pending','sending','sent','failed')),
 attempts integer not null default 0 check(attempts between 0 and 100),
 available_at timestamptz not null default clock_timestamp(),
 lease_until timestamptz,
 created_at timestamptz not null default clock_timestamp(),
 sent_at timestamptz,
 last_error text check(last_error is null or length(last_error)<=500));
create index email_outbox_ready_idx on eps.email_outbox(available_at,created_at)where status in('pending','sending');

alter table eps.user_notifications enable row level security;alter table eps.user_notifications force row level security;
alter table eps.email_outbox enable row level security;alter table eps.email_outbox force row level security;
revoke all on eps.user_notifications,eps.email_outbox from public,anon,authenticated,service_role;
grant select,insert,update on eps.user_notifications to eps_notice_owner;
grant select,insert,update on eps.email_outbox to eps_notice_owner;
create policy notice_owner_all on eps.user_notifications for all to eps_notice_owner using(true)with check(true);
create policy notice_owner_outbox on eps.email_outbox for all to eps_notice_owner using(true)with check(true);
grant select(id,name,archived_at)on public.projects to eps_notice_owner;
create policy notice_projects_read on public.projects for select to eps_notice_owner using(true);
grant execute on function eps.member_confirmed_email(uuid),eps.member_auth_users(uuid[])to eps_notice_owner;

-- The one writer of notices: a bell row for the person and, when they have a confirmed address, an email.
create function eps.notify(p_principal uuid,p_kind text,p_project uuid,p_actor uuid,p_detail jsonb default'{}',p_dedupe text default null)
returns void language plpgsql volatile security definer set search_path=''as $$
declare address text;project_name text;actor_name text;begin
 if p_principal is null or p_principal is not distinct from p_actor then return;end if;
 insert into eps.user_notifications(principal_id,kind,project_id,actor_id,detail,dedupe_key)
  values(p_principal,p_kind,p_project,p_actor,coalesce(p_detail,'{}'),p_dedupe)on conflict(dedupe_key)do nothing;
 if not found then return;end if;
 address:=eps.member_confirmed_email(p_principal);
 if address is null then return;end if;
 select p.name into project_name from public.projects p where p.id=p_project;
 select coalesce(u.name,u.email)into actor_name from eps.member_auth_users(array[p_actor])u;
 insert into eps.email_outbox(to_email,kind,payload,dedupe_key)values(address,p_kind,
  jsonb_strip_nulls(jsonb_build_object('project_id',p_project,'project_name',project_name,'actor_name',actor_name))||coalesce(p_detail,'{}'),
  case when p_dedupe is not null then'mail:'||p_dedupe end)on conflict(dedupe_key)do nothing;
end$$;
alter function eps.notify(uuid,text,uuid,uuid,jsonb,text)owner to eps_notice_owner;
revoke all on function eps.notify(uuid,text,uuid,uuid,jsonb,text)from public,anon,authenticated,service_role;

-- 3. Admins ----------------------------------------------------------------------------------------------------------------
create table eps.org_admins(
 email text primary key check(email=lower(btrim(email))and email~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
 principal_id uuid unique references auth.users(id)on delete set null,
 active boolean not null default true,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp());
alter table eps.org_admins enable row level security;alter table eps.org_admins force row level security;
revoke all on eps.org_admins from public,anon,authenticated,service_role;
insert into eps.org_admins(email)values('mohamed.abdelrahman@everyone.film'),('maryam@everyone.film'),('ammar@everyone.film'),('jihad@everyone.film');
grant select,update(principal_id,updated_at)on eps.org_admins to eps_admin_owner;
create policy admin_owner_read on eps.org_admins for select to eps_admin_owner using(true);
create policy admin_owner_link on eps.org_admins for update to eps_admin_owner using(true)with check(true);
grant select(principal_id,active)on eps.org_members to eps_admin_owner;
create policy admin_owner_members_read on eps.org_members for select to eps_admin_owner using(true);
grant select(id,archived_at)on public.projects to eps_admin_owner;
create policy admin_owner_projects_read on public.projects for select to eps_admin_owner using(true);
grant select(id,project_id)on eps.workspaces to eps_admin_owner;
create policy admin_owner_workspaces_read on eps.workspaces for select to eps_admin_owner using(true);
grant select,insert(project_id,principal_id,role,can_write,active,expires_at,source,updated_at),
 update(role,can_write,active,expires_at,source,row_version,updated_at)on public.project_memberships to eps_admin_owner;
create policy admin_owner_memberships_read on public.project_memberships for select to eps_admin_owner using(true);
create policy admin_owner_memberships_insert on public.project_memberships for insert to eps_admin_owner with check(source='admin'and active);
create policy admin_owner_memberships_update on public.project_memberships for update to eps_admin_owner using(true)with check(source='admin');
grant execute on function eps.cast_library_home()to eps_admin_owner;

create function eps.is_admin(p_principal uuid)returns boolean language sql stable security definer set search_path=''as $$
 select p_principal is not null and exists(select 1 from eps.org_admins a join eps.org_members m on m.principal_id=a.principal_id and m.active
  where a.principal_id=p_principal and a.active)$$;
create function eps.viewer_is_admin()returns boolean language sql stable security definer set search_path=''as $$
 select eps.is_admin(auth.uid())$$;
-- The project the cast library home lives in never gets admin rows (it stays out of every Projects list).
create function eps.library_home_project()returns uuid language sql stable security definer set search_path=''as $$
 select w.project_id from eps.workspaces w where w.id=eps.cast_library_home()$$;

-- Materialise (or end) one person's hidden admin memberships. A direct membership stays as it is while it is active.
create function eps.admin_sync_principal(p_principal uuid)returns void language plpgsql volatile security definer set search_path=''as $$
declare home uuid:=eps.library_home_project();begin
 if p_principal is null then return;end if;
 if eps.is_admin(p_principal)then
  insert into public.project_memberships(project_id,principal_id,role,can_write,active,expires_at,source,updated_at)
   select p.id,p_principal,'manager',true,true,null,'admin',clock_timestamp()from public.projects p
   where p.archived_at is null and p.id is distinct from home
  on conflict(project_id,principal_id)do update set role='manager',can_write=true,active=true,expires_at=null,source='admin',
   row_version=public.project_memberships.row_version+1,updated_at=clock_timestamp()
   where not public.project_memberships.active or(public.project_memberships.expires_at is not null and public.project_memberships.expires_at<=now());
 else
  update public.project_memberships set active=false,row_version=row_version+1,updated_at=clock_timestamp()
   where principal_id=p_principal and source='admin'and active;
 end if;
end$$;

-- Fires twice: at once after the creator's membership row (so the project's first reads see it) and, deferred, after
-- any other project insert. Both are idempotent.
create function eps.admin_join_project()returns trigger language plpgsql volatile security definer set search_path=''as $$
declare a record;project uuid:=case when tg_table_name='projects'then(to_jsonb(new)->>'id')::uuid else(to_jsonb(new)->>'project_id')::uuid end;begin
 if project is not distinct from eps.library_home_project()then return null;end if;
 for a in select x.principal_id from eps.org_admins x join eps.org_members m on m.principal_id=x.principal_id and m.active where x.active order by 1 loop
  insert into public.project_memberships(project_id,principal_id,role,can_write,active,source,updated_at)
   values(project,a.principal_id,'manager',true,true,'admin',clock_timestamp())on conflict(project_id,principal_id)do nothing;
 end loop;
 return null;
end$$;

-- When an admin's direct access ends (removed, expired by an edit, or a folder grant ends), the hidden row comes back.
create function eps.admin_keep_membership()returns trigger language plpgsql volatile security definer set search_path=''as $$
begin
 if new.source<>'admin'and(not new.active or new.expires_at is not null and new.expires_at<=now())and eps.is_admin(new.principal_id)
  and new.project_id is distinct from eps.library_home_project()then
  update public.project_memberships set role='manager',can_write=true,active=true,expires_at=null,source='admin',
   row_version=row_version+1,updated_at=clock_timestamp()where project_id=new.project_id and principal_id=new.principal_id;
 end if;
 return null;
end$$;

-- Links an admin address to its account once confirmed; unlinks when the address changes. Never blocks sign-in.
create function eps.org_admin_link()returns trigger language plpgsql volatile security definer set search_path=''as $$
begin
 begin
  update eps.org_admins set principal_id=null,updated_at=clock_timestamp()
   where principal_id=new.id and(email<>lower(btrim(coalesce(new.email,'')))or new.email_confirmed_at is null or new.deleted_at is not null);
  if new.email_confirmed_at is not null and new.deleted_at is null and coalesce(new.is_anonymous,false)is not true then
   update eps.org_admins set principal_id=new.id,updated_at=clock_timestamp()
    where email=lower(btrim(new.email))and principal_id is distinct from new.id;
  end if;
  perform eps.admin_sync_principal(new.id);
 exception when others then raise warning'EPS_ADMIN_LINK_FAILED %',sqlstate;
 end;
 return new;
end$$;

do $c25a_admin_owner$declare f text;begin
 foreach f in array array['eps.is_admin(uuid)','eps.viewer_is_admin()','eps.library_home_project()','eps.admin_sync_principal(uuid)',
  'eps.admin_join_project()','eps.admin_keep_membership()','eps.org_admin_link()']loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f);
 end loop;
end$c25a_admin_owner$;
alter function eps.is_admin(uuid)owner to eps_admin_owner;grant execute on function eps.is_admin(uuid)to eps_member_owner;alter function eps.viewer_is_admin()owner to eps_member_owner;
alter function eps.library_home_project()owner to eps_admin_owner;alter function eps.admin_sync_principal(uuid)owner to eps_admin_owner;
alter function eps.admin_join_project()owner to eps_admin_owner;alter function eps.admin_keep_membership()owner to eps_admin_owner;
alter function eps.org_admin_link()owner to eps_admin_owner;

create trigger eps_org_zadmin after insert or update of email,email_confirmed_at,deleted_at,banned_until on auth.users
 for each row execute function eps.org_admin_link();
create constraint trigger eps_admin_join after insert on public.projects deferrable initially deferred
 for each row execute function eps.admin_join_project();
create trigger eps_admin_join_creator after insert on public.project_memberships
 for each row when(new.source='creator')execute function eps.admin_join_project();
create trigger eps_admin_keep after update of active,expires_at on public.project_memberships
 for each row when(old.active and(not new.active or new.expires_at is distinct from old.expires_at))execute function eps.admin_keep_membership();

-- Link the seeded addresses that already have confirmed accounts, then materialise.
update eps.org_admins a set principal_id=u.id,updated_at=clock_timestamp()from auth.users u
 where lower(btrim(u.email))=a.email and u.email_confirmed_at is not null and u.deleted_at is null and coalesce(u.is_anonymous,false)is not true;
do $c25a_admin_backfill$declare a record;begin
 for a in select principal_id from eps.org_admins where principal_id is not null order by 1 loop perform eps.admin_sync_principal(a.principal_id);end loop;
end$c25a_admin_backfill$;

-- 4. Owners ----------------------------------------------------------------------------------------------------------------
create table eps.project_owners(
 project_id uuid primary key references public.projects(id)on delete cascade,
 principal_id uuid references auth.users(id)on delete set null,
 row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),
 updated_at timestamptz not null default clock_timestamp());
create index project_owners_principal_idx on eps.project_owners(principal_id)where principal_id is not null;
alter table eps.project_owners enable row level security;alter table eps.project_owners force row level security;
revoke all on eps.project_owners from public,anon,authenticated,service_role;
grant select,insert,update on eps.project_owners to eps_member_owner;
create policy member_owners_all on eps.project_owners for all to eps_member_owner using(true)with check(true);
grant select on eps.project_owners to eps_admin_owner,eps_api_owner,eps_access_owner;
create policy admin_owners_read on eps.project_owners for select to eps_admin_owner using(true);
create policy api_owners_read on eps.project_owners for select to eps_api_owner using(eps.project_scope(project_id,false));
create policy access_owners_read on eps.project_owners for select to eps_access_owner using(true);

insert into eps.project_owners(project_id,principal_id)
 select distinct on(p.id)p.id,coalesce(c.principal_id,a.principal_id)from public.projects p
 left join public.project_memberships c on c.project_id=p.id and c.source='creator'
 left join lateral(select e.principal_id from eps.audit_events e where e.action='create_project'and e.resource_id=p.id and e.principal_id is not null
  order by e.created_at,e.principal_id limit 1)a on true
 order by p.id,c.created_at;

create function eps.project_owner_from_creator()returns trigger language plpgsql volatile security definer set search_path=''as $$
begin
 insert into eps.project_owners(project_id,principal_id)values(new.project_id,new.principal_id)on conflict(project_id)do nothing;
 return null;
end$$;
alter function eps.project_owner_from_creator()owner to eps_member_owner;
revoke all on function eps.project_owner_from_creator()from public,anon,authenticated,service_role;
create trigger eps_project_owner_from_creator after insert on public.project_memberships
 for each row when(new.source='creator')execute function eps.project_owner_from_creator();

create function eps.project_owner(p_project uuid)returns uuid language sql stable security definer set search_path=''as $$
 select o.principal_id from eps.project_owners o where o.project_id=p_project$$;
alter function eps.project_owner(uuid)owner to eps_member_owner;
revoke all on function eps.project_owner(uuid)from public,anon,authenticated,service_role;

-- 5. Who manages a project --------------------------------------------------------------------------------------------------
create or replace function eps.member_can_manage(p_project uuid)returns boolean language sql stable set search_path=''as $$
 select eps.has_capability('projects.read')and exists(select 1 from public.project_memberships m join public.projects p on p.id=m.project_id and p.archived_at is null
  where m.project_id=p_project and m.principal_id=auth.uid()and m.active and(m.expires_at is null or m.expires_at>now())and m.role='manager')
$$;

grant execute on function eps.notify(uuid,text,uuid,uuid,jsonb,text),eps.is_admin(uuid),eps.viewer_is_admin(),eps.c25_client()
 to eps_member_owner,eps_access_owner;
grant execute on function eps.project_owner(uuid)to eps_access_owner,eps_api_owner;
grant execute on function eps.is_admin(uuid),eps.viewer_is_admin(),eps.c25_client()to eps_api_owner;
grant select(principal_id,active)on eps.org_members to eps_member_owner,eps_access_owner;
do $c25a_member_reads$begin
 if not exists(select 1 from pg_policies where schemaname='eps'and tablename='org_members'and'eps_member_owner'=any(roles))then
  create policy c25_member_org_read on eps.org_members for select to eps_member_owner using(true);end if;
 if not exists(select 1 from pg_policies where schemaname='eps'and tablename='org_members'and'eps_access_owner'=any(roles))then
  create policy c25_access_org_read on eps.org_members for select to eps_access_owner using(true);end if;
end$c25a_member_reads$;

-- A confirmed, active team account for an address (null when none).
create function eps.team_account(p_email text)returns uuid language sql stable security definer set search_path=''as $$
 select m.principal_id from eps.org_members m where m.active and m.principal_id=eps.member_principal_by_email(lower(btrim(p_email)))
  and eps.member_confirmed_email(m.principal_id)=lower(btrim(p_email))$$;
alter function eps.team_account(text)owner to eps_member_owner;
revoke all on function eps.team_account(text)from public,anon,authenticated,service_role;
grant execute on function eps.team_account(text)to eps_access_owner;
grant execute on function eps.email_label(text),eps.principal_kind(uuid)to eps_access_owner;

-- One members-list row (the members DTO shape) for one person.
create or replace function eps.project_members_dto(p_project uuid)returns jsonb language sql stable set search_path=''as $$
 with me as(select auth.uid()uid,eps.member_can_manage(p_project)manager,eps.access_scopes_client()v14,eps.c25_client()v25,
   eps.project_owner(p_project)owner_id,eps.viewer_is_admin()admin),
 member_rows as(select m.*,u.email,u.name,u.last_sign_in_at from public.project_memberships m
   left join eps.member_auth_users(array(select principal_id from public.project_memberships where project_id=p_project and active))u on u.id=m.principal_id
   where m.project_id=p_project and m.active and m.source<>'admin'),
 folder as(select g.id,g.name from eps.project_folders f join eps.project_groups g on g.id=f.group_id and g.archived_at is null where f.project_id=p_project)
 select jsonb_build_object('project_id',p_project,'can_manage',me.manager,'members',coalesce((select jsonb_agg(jsonb_build_object(
   'principal_id',r.principal_id,'name',coalesce(r.name,case when me.manager then r.email end,'Member'),'email',case when me.manager or r.principal_id=me.uid then r.email end,
   'kind',eps.principal_kind(r.principal_id),'role',r.role,'expires_at',r.expires_at,
   'status',case when r.expires_at is not null and r.expires_at<=now()then'expired'else'active'end,
   'source',case when r.source='folder'and not me.v14 then'invitation'else r.source end,
   'invited_by',case when me.manager and r.invited_by is not null then jsonb_build_object('id',r.invited_by,'name',eps.member_name(r.invited_by))end,
   'last_active_at',case when me.manager then r.last_sign_in_at end,'row_version',r.row_version,'is_self',r.principal_id=me.uid,
   'can_change_role',me.manager and r.principal_id<>me.uid and r.source<>'folder'and r.principal_id is distinct from me.owner_id,
   'can_change_expiry',me.manager and r.principal_id<>me.uid and r.source<>'folder'and r.principal_id is distinct from me.owner_id
     and eps.principal_kind(r.principal_id)='external',
   'can_revoke',me.manager and r.principal_id<>me.uid and r.source<>'folder'and r.principal_id is distinct from me.owner_id)
   ||case when me.v14 and r.source='folder'then jsonb_build_object('via_folder',(select jsonb_build_object('id',f.id,'name',f.name)from folder f))else'{}'::jsonb end
   ||case when me.v25 then jsonb_build_object('is_owner',r.principal_id is not distinct from me.owner_id,
     'can_transfer',(me.uid is not distinct from me.owner_id or me.admin)and r.principal_id is distinct from me.owner_id
      and(r.expires_at is null or r.expires_at>now())and eps.principal_kind(r.principal_id)='internal')else'{}'::jsonb end
  order by(r.principal_id is not distinct from me.owner_id)desc,case r.role when'manager'then 0 when'editor'then 1 else 2 end,lower(coalesce(r.name,r.email,'')),r.principal_id)
  from member_rows r),'[]'::jsonb),
  'invitations',case when me.manager then coalesce((select jsonb_agg(eps.invitation_dto(i)order by i.created_at desc,i.id)from eps.project_invitations i
   where i.project_id=p_project and i.status='pending'),'[]'::jsonb)
   else coalesce((select jsonb_agg(eps.invitation_dto(i)order by i.created_at desc,i.id)from eps.project_invitations i
   where i.project_id=p_project and i.invited_by=me.uid and i.status='pending'),'[]'::jsonb)end)
  ||case when me.v25 then jsonb_build_object('owner',(select jsonb_build_object('principal_id',o.principal_id,
     'name',case when o.principal_id is null then null else eps.member_name(o.principal_id)end,'row_version',o.row_version)
     from eps.project_owners o where o.project_id=p_project))else'{}'::jsonb end
 from me
$$;

-- Guest rules for a new or changed access: an end is required, manager is not offered.
create function eps.guest_access_check(p_team boolean,p_role text,p_expiry timestamptz,p_expiry_given boolean)returns void
language plpgsql immutable set search_path=''as $$begin
 if p_team then return;end if;
 if p_role='manager'then perform eps.fail('GUEST_ROLE_LIMIT','A guest can be a viewer or an editor.',400);end if;
 if p_expiry_given and p_expiry is null then perform eps.fail('GUEST_END_REQUIRED','Choose when this guest''s access ends.',400);end if;
end$$;
alter function eps.guest_access_check(boolean,text,timestamptz,boolean)owner to eps_member_owner;
revoke all on function eps.guest_access_check(boolean,text,timestamptz,boolean)from public,anon,authenticated,service_role;
grant execute on function eps.guest_access_check(boolean,text,timestamptz,boolean)to eps_access_owner;

-- 6. Inviting to a project ---------------------------------------------------------------------------------------------------
create or replace function public.eps_invite_to_project(p_project_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb
language plpgsql security definer set search_path=''as $$
declare v_email text;v_role text;v_expiry timestamptz;v_message text;v_digest text;payload jsonb;cached jsonb;existing uuid;item eps.project_invitations;
 v_team boolean;account uuid;delivered text:='link';result jsonb;begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['email','role','access_expires_at','message','token_digest']);
 if not(p_input?'email'and p_input?'role'and p_input?'token_digest')then perform eps.fail('INVALID_REQUEST','email, role and token_digest are required.',400);end if;
 v_email:=lower(eps.member_text(p_input->'email',254,'Email'));
 if v_email is null or v_email!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'then perform eps.fail('INVALID_REQUEST','Enter a valid email address.',400);end if;
 v_role:=eps.member_role(p_input->'role');v_expiry:=eps.member_expiry(p_input->'access_expires_at');
 v_message:=eps.member_text(p_input->'message',1000,'Message');v_digest:=eps.member_digest(p_input->'token_digest');
 v_team:=eps.email_label(v_email)='team';
 -- Team access never ends; a guest needs an end and is a viewer or an editor.
 if v_team then v_expiry:=null;else perform eps.guest_access_check(false,v_role,v_expiry,true);end if;
 perform eps.member_require_key(p_idempotency_key);
 if p_project_id is null or not eps.member_active(p_project_id)then perform eps.fail('RESOURCE_NOT_FOUND','Project not found.',404);end if;
 if not eps.member_can_manage(p_project_id)then perform eps.fail('PROJECT_MANAGER_REQUIRED','Only the owner or a manager can invite people.',403);end if;
 payload:=jsonb_build_object('project_id',p_project_id,'email',v_email,'role',v_role,'access_expires_at',v_expiry,'message',v_message,'token_digest',v_digest);
 cached:=eps.idempotency_begin('project_invitation.create',p_idempotency_key,payload);
 if not eps.member_can_manage(p_project_id)then perform eps.fail('PROJECT_MANAGER_REQUIRED','Only the owner or a manager can invite people.',403);end if;
 if cached is not null then return cached;end if;
 perform pg_advisory_xact_lock(hashtextextended('eps.invite:'||p_project_id::text||':'||v_email,0));
 existing:=eps.member_principal_by_email(v_email);
 if existing is not null and exists(select 1 from public.project_memberships m where m.project_id=p_project_id and m.principal_id=existing and m.active
   and m.source<>'admin'and(m.expires_at is null or m.expires_at>now()))then
  perform eps.fail('ALREADY_MEMBER','This person already has access to the project. Change their role or access end in People.',409);
 end if;
 -- A new invite replaces an earlier pending one for the same address (its link stops working).
 update eps.project_invitations set status='revoked',row_version=row_version+1,updated_at=clock_timestamp()
  where project_id=p_project_id and email=v_email and status='pending';
 account:=case when v_team then eps.team_account(v_email)end;
 if account is not null then
  -- A colleague with an account is added at once; the invitation row is the record of who added them.
  insert into public.project_memberships(project_id,principal_id,role,can_write,active,expires_at,invited_by,source,updated_at)
   values(p_project_id,account,case when eps.is_admin(account)then'manager'else v_role end,v_role<>'viewer'or eps.is_admin(account),true,null,auth.uid(),'invitation',clock_timestamp())
   on conflict(project_id,principal_id)do update set role=excluded.role,active=true,expires_at=null,invited_by=excluded.invited_by,
    source='invitation',row_version=public.project_memberships.row_version+1,updated_at=clock_timestamp();
  insert into eps.project_invitations(project_id,email,role,access_expires_at,invited_by,message,token_digest,status,accepted_at,accepted_principal_id)
   values(p_project_id,v_email,v_role,null,auth.uid(),v_message,v_digest,'accepted',clock_timestamp(),account)returning * into item;
  perform eps.notify(account,'access_added',p_project_id,auth.uid(),jsonb_build_object('role',v_role),'access_added:'||item.id);
  delivered:='added';
 else
  insert into eps.project_invitations(project_id,email,role,access_expires_at,invited_by,message,token_digest)
   values(p_project_id,v_email,v_role,v_expiry,auth.uid(),v_message,v_digest)returning * into item;
 end if;
 result:=eps.invitation_dto(item);
 if eps.c25_client()then
  result:=result||jsonb_build_object('delivery',delivered,'member',case when delivered='added'then
   (select x from jsonb_array_elements(eps.project_members_dto(p_project_id)->'members')x where x->>'principal_id'=account::text limit 1)end);
 end if;
 return eps.finish_mutation('project_invitation.create',p_idempotency_key,payload,result,item.id);
end$$;

-- 7. Changing and removing project access (managers only; the owner is locked) ------------------------------------------------
create or replace function public.eps_update_project_member(p_project_id uuid,p_principal_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb
language plpgsql security definer set search_path=''as $$
declare item public.project_memberships;payload jsonb;cached jsonb;expected bigint;next_role text;next_expiry timestamptz;guest boolean;begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['row_version','role','expires_at']);
 expected:=eps.expected_version(p_input,'row_version');
 if not(p_input?'role'or p_input?'expires_at')then perform eps.fail('INVALID_REQUEST','Change the role or the access end.',400);end if;
 if p_input?'role'then next_role:=eps.member_role(p_input->'role');end if;
 if p_input?'expires_at'then next_expiry:=eps.member_expiry(p_input->'expires_at');end if;
 perform eps.member_require_key(p_idempotency_key);
 if p_project_id is null or p_principal_id is null or not eps.member_active(p_project_id)then perform eps.fail('RESOURCE_NOT_FOUND','Project not found.',404);end if;
 payload:=jsonb_build_object('project_id',p_project_id,'principal_id',p_principal_id,'input',p_input);
 cached:=eps.idempotency_begin('project_member.update',p_idempotency_key,payload);
 if cached is not null and eps.member_active(p_project_id)then return cached;end if;
 select * into item from public.project_memberships where project_id=p_project_id and principal_id=p_principal_id and active and source<>'admin'for update;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Member not found.',404);end if;
 if p_principal_id=auth.uid()then perform eps.fail('MEMBER_SELF_CHANGE','Ask another manager to change your own access.',403);end if;
 if not eps.member_can_manage(p_project_id)then perform eps.fail('PROJECT_MANAGER_REQUIRED','Only the owner or a manager can change access.',403);end if;
 if p_principal_id is not distinct from eps.project_owner(p_project_id)then
  perform eps.fail('OWNER_LOCKED','This person owns the project. Transfer ownership first.',409);end if;
 guest:=eps.principal_kind(p_principal_id)='external';
 if not guest and p_input?'expires_at'and next_expiry is not null then perform eps.fail('INVALID_REQUEST','Team access does not end.',400);end if;
 perform eps.guest_access_check(not guest,coalesce(next_role,item.role),case when p_input?'expires_at'then next_expiry else item.expires_at end,
  p_input?'expires_at'or item.expires_at is null);
 if item.row_version<>expected then perform eps.fail('STALE_RESOURCE_VERSION','This member changed. Reload and try again.',409,item.row_version);end if;
 update public.project_memberships set role=case when p_input?'role'then next_role else role end,
  expires_at=case when p_input?'expires_at'then next_expiry else expires_at end,row_version=row_version+1,updated_at=clock_timestamp()
  where project_id=p_project_id and principal_id=p_principal_id;
 return eps.finish_mutation('project_member.update',p_idempotency_key,payload,eps.project_members_dto(p_project_id),p_project_id);
end$$;

create or replace function public.eps_revoke_project_member(p_project_id uuid,p_principal_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb
language plpgsql security definer set search_path=''as $$
declare item public.project_memberships;payload jsonb;cached jsonb;expected bigint;begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['row_version']);expected:=eps.expected_version(p_input,'row_version');
 perform eps.member_require_key(p_idempotency_key);
 if p_project_id is null or p_principal_id is null or not eps.member_active(p_project_id)then perform eps.fail('RESOURCE_NOT_FOUND','Project not found.',404);end if;
 payload:=jsonb_build_object('project_id',p_project_id,'principal_id',p_principal_id,'input',p_input);
 cached:=eps.idempotency_begin('project_member.revoke',p_idempotency_key,payload);
 if cached is not null and eps.member_active(p_project_id)then return cached;end if;
 select * into item from public.project_memberships where project_id=p_project_id and principal_id=p_principal_id and active and source<>'admin'for update;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Member not found.',404);end if;
 if p_principal_id=auth.uid()then perform eps.fail('MEMBER_SELF_CHANGE','Ask another manager to remove your own access.',403);end if;
 if not eps.member_can_manage(p_project_id)then perform eps.fail('MEMBER_REVOKE_FORBIDDEN','Only the owner or a manager can remove access.',403);end if;
 if p_principal_id is not distinct from eps.project_owner(p_project_id)then
  perform eps.fail('OWNER_LOCKED','This person owns the project. Transfer ownership first.',409);end if;
 if item.row_version<>expected then perform eps.fail('STALE_RESOURCE_VERSION','This member changed. Reload and try again.',409,item.row_version);end if;
 update public.project_memberships set active=false,row_version=row_version+1,updated_at=clock_timestamp()where project_id=p_project_id and principal_id=p_principal_id;
 perform eps.notify(p_principal_id,'access_removed',p_project_id,auth.uid(),'{}','access_removed:'||p_project_id||':'||p_principal_id||':'||item.row_version);
 return eps.finish_mutation('project_member.revoke',p_idempotency_key,payload,eps.project_members_dto(p_project_id),p_project_id);
end$$;

-- 8. Transfer ownership ------------------------------------------------------------------------------------------------------
create function public.eps_transfer_project_ownership(p_project_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb
language plpgsql security definer set search_path=''as $$
declare current_owner eps.project_owners;target uuid;expected bigint;payload jsonb;cached jsonb;m public.project_memberships;begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['principal_id','row_version']);
 if jsonb_typeof(p_input->'principal_id')is distinct from'string'then perform eps.fail('INVALID_REQUEST','Name the new owner.',400);end if;
 target:=eps.input_uuid(p_input->>'principal_id');
 if jsonb_typeof(p_input->'row_version')is distinct from'number'or(p_input->>'row_version')!~'^(0|[1-9][0-9]{0,14})$'then
  perform eps.fail('INVALID_REQUEST','Provide the owner row_version you read (0 when the project has no owner).',400);end if;
 expected:=(p_input->>'row_version')::bigint;
 perform eps.member_require_key(p_idempotency_key);
 if p_project_id is null or not eps.member_active(p_project_id)then perform eps.fail('RESOURCE_NOT_FOUND','Project not found.',404);end if;
 payload:=jsonb_build_object('project_id',p_project_id,'input',p_input);
 cached:=eps.idempotency_begin('project_member.transfer_owner',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 select * into current_owner from eps.project_owners where project_id=p_project_id for update;
 if not(current_owner.principal_id is not distinct from auth.uid()and current_owner.project_id is not null or eps.viewer_is_admin())then
  perform eps.fail('OWNER_REQUIRED','Only the owner or an admin can transfer ownership.',403);end if;
 if coalesce(current_owner.row_version,0)<>expected then
  perform eps.fail('STALE_RESOURCE_VERSION','Ownership changed. Reload and try again.',409,coalesce(current_owner.row_version,0));end if;
 select * into m from public.project_memberships where project_id=p_project_id and principal_id=target and active and source<>'admin'
  and(expires_at is null or expires_at>now())for update;
 if not found or target is not distinct from current_owner.principal_id or eps.principal_kind(target)<>'internal'then
  perform eps.fail('OWNER_TARGET_INVALID','Choose a team member who already works on this project.',400);end if;
 update public.project_memberships set role='manager',source=case when source='folder'then'invitation'else source end,expires_at=null,
  row_version=row_version+1,updated_at=clock_timestamp()where project_id=p_project_id and principal_id=target;
 insert into eps.project_owners(project_id,principal_id)values(p_project_id,target)
  on conflict(project_id)do update set principal_id=excluded.principal_id,row_version=eps.project_owners.row_version+1,updated_at=clock_timestamp();
 perform eps.notify(target,'ownership_transferred',p_project_id,auth.uid(),'{}','ownership:'||p_project_id||':'||target||':'||coalesce(current_owner.row_version,0));
 return eps.finish_mutation('project_member.transfer_owner',p_idempotency_key,payload,eps.project_members_dto(p_project_id),p_project_id);
end$$;

create function public.eps_get_my_access()returns jsonb language plpgsql stable security definer set search_path=''as $$begin
 if auth.uid()is null or coalesce(auth.jwt()->'is_anonymous','false'::jsonb)<>'false'::jsonb then perform eps.fail('AUTH_REQUIRED','Sign in to continue.',401);end if;
 return jsonb_build_object('principal_id',auth.uid(),'kind',eps.principal_kind(auth.uid()),'is_admin',eps.viewer_is_admin());
end$$;

-- 9. Pending team invitations are accepted at the colleague's first confirmed sign-in ------------------------------------------
create function eps.team_invites_on_signin()returns trigger language plpgsql volatile security definer set search_path=''as $$
declare item eps.project_invitations;begin
 begin
  if new.email_confirmed_at is null or new.deleted_at is not null or coalesce(new.is_anonymous,false)
   or eps.team_account(new.email)is distinct from new.id then return new;end if;
  for item in select i.* from eps.project_invitations i join public.projects p on p.id=i.project_id and p.archived_at is null
   where i.email=lower(btrim(new.email))and i.status='pending'and i.invite_expires_at>clock_timestamp()order by i.created_at for update of i loop
   insert into public.project_memberships(project_id,principal_id,role,can_write,active,expires_at,invited_by,source,updated_at)
    values(item.project_id,new.id,item.role,item.role<>'viewer',true,null,item.invited_by,'invitation',clock_timestamp())
    on conflict(project_id,principal_id)do update set role=excluded.role,active=true,expires_at=null,invited_by=excluded.invited_by,
     source='invitation',row_version=public.project_memberships.row_version+1,updated_at=clock_timestamp()
    where not public.project_memberships.active or public.project_memberships.source='admin';
   update eps.project_invitations set status='accepted',accepted_at=clock_timestamp(),accepted_principal_id=new.id,row_version=row_version+1,updated_at=clock_timestamp()
    where id=item.id;
   perform eps.notify(new.id,'access_added',item.project_id,item.invited_by,jsonb_build_object('role',item.role),'access_added:'||item.id);
  end loop;
 exception when others then raise warning'EPS_TEAM_INVITES_FAILED %',sqlstate;
 end;
 return new;
end$$;
alter function eps.team_invites_on_signin()owner to eps_member_owner;
revoke all on function eps.team_invites_on_signin()from public,anon,authenticated,service_role;
create trigger eps_org_zinvites after insert or update of email,email_confirmed_at on auth.users
 for each row execute function eps.team_invites_on_signin();

-- 10. Folder and presentation invitations ---------------------------------------------------------------------------------------
alter table eps.access_grants add column origin text not null default'invitation'check(origin in('invitation','owner','merge'));
alter table eps.access_grants add column merged_from_project uuid references public.projects(id)on delete cascade;
alter table eps.access_grants add constraint access_grants_merge_origin check((origin='merge')=(merged_from_project is not null));
create index access_grants_merged_idx on eps.access_grants(merged_from_project)where merged_from_project is not null and active;

create or replace function public.eps_invite_to_scope(p_resource_type text,p_resource_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb
language plpgsql security definer set search_path=''as $$
declare v_type text;v_email text;v_role text;v_expiry timestamptz;v_message text;v_digest text;payload jsonb;cached jsonb;existing uuid;item eps.scope_invitations;
 v_team boolean;account uuid;delivered text:='link';result jsonb;begin
 perform eps.require_capability('projects.read');
 v_type:=eps.scope_type(p_resource_type);
 perform eps.check_input(p_input,array['email','role','access_expires_at','message','token_digest']);
 if not(p_input?'email'and p_input?'role'and p_input?'token_digest')then perform eps.fail('INVALID_REQUEST','email, role and token_digest are required.',400);end if;
 v_email:=lower(eps.member_text(p_input->'email',254,'Email'));
 if v_email is null or v_email!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'then perform eps.fail('INVALID_REQUEST','Enter a valid email address.',400);end if;
 v_role:=eps.member_role(p_input->'role');v_expiry:=eps.member_expiry(p_input->'access_expires_at');
 v_message:=eps.member_text(p_input->'message',1000,'Message');v_digest:=eps.member_digest(p_input->'token_digest');
 v_team:=eps.email_label(v_email)='team';
 if v_team then v_expiry:=null;else perform eps.guest_access_check(false,v_role,v_expiry,true);end if;
 perform eps.member_require_key(p_idempotency_key);
 if p_resource_id is null or not eps.scope_visible(v_type,p_resource_id)then perform eps.fail('RESOURCE_NOT_FOUND','Not found.',404);end if;
 if not eps.scope_can_manage(v_type,p_resource_id)then perform eps.fail('PROJECT_MANAGER_REQUIRED','Only the owner or a manager can invite people here.',403);end if;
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
 if existing is not null and(v_type='folder'and exists(select 1 from eps.access_grants a where a.resource_type='folder'and a.resource_id=p_resource_id
    and a.principal_id=existing and a.active and(a.expires_at is null or a.expires_at>now())and eps.access_role_rank(a.role)>=eps.access_role_rank(v_role))
  or v_type='presentation'and exists(select 1 from eps.access_grants a where a.resource_type='presentation'and a.resource_id=p_resource_id and a.principal_id=existing and a.active
   and(a.expires_at is null or a.expires_at>now())))then
  perform eps.fail('ALREADY_MEMBER','This person already has this access. Change it in People with access.',409);
 end if;
 update eps.scope_invitations set status='revoked',row_version=row_version+1,updated_at=clock_timestamp()
  where resource_type=v_type and resource_id=p_resource_id and email=v_email and status='pending';
 account:=case when v_team and v_type='folder'then eps.team_account(v_email)end;
 if account is not null then
  insert into eps.scope_invitations(resource_type,resource_id,email,role,access_expires_at,invited_by,message,token_digest,status,accepted_at,accepted_principal_id)
   values(v_type,p_resource_id,v_email,v_role,null,auth.uid(),v_message,v_digest,'accepted',clock_timestamp(),account)returning * into item;
  update eps.access_grants set active=false,revoked_at=clock_timestamp(),revoked_by=auth.uid(),row_version=row_version+1,updated_at=clock_timestamp()
   where resource_type='folder'and resource_id=p_resource_id and principal_id=account and active;
  insert into eps.access_grants(resource_type,resource_id,principal_id,role,expires_at,invited_by,invitation_id,origin)
   values('folder',p_resource_id,account,v_role,null,auth.uid(),item.id,'invitation');
  perform eps.notify(account,'access_added',null,auth.uid(),jsonb_build_object('role',v_role,'scope',jsonb_build_object('type','folder','id',p_resource_id,
   'name',eps.scope_name('folder',p_resource_id))),'access_added:'||item.id);
  delivered:='added';
 else
  insert into eps.scope_invitations(resource_type,resource_id,email,role,access_expires_at,invited_by,message,token_digest)
   values(v_type,p_resource_id,v_email,v_role,v_expiry,auth.uid(),v_message,v_digest)returning * into item;
 end if;
 result:=eps.scope_invitation_dto(item);
 if eps.c25_client()then result:=result||jsonb_build_object('delivery',delivered);end if;
 return eps.finish_mutation('access_invitation.create',p_idempotency_key,payload,result,item.id);
end$$;

create or replace function public.eps_revoke_access_grant(p_grant_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb
language plpgsql security definer set search_path=''as $$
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
 if not eps.scope_can_manage(item.resource_type,item.resource_id)then
  perform eps.fail('MEMBER_REVOKE_FORBIDDEN','Only the owner or a manager can remove access.',403);end if;
 if item.row_version<>expected then perform eps.fail('VERSION_CONFLICT','Access changed since you read it. Refresh and try again.',409,item.row_version);end if;
 update eps.access_grants set active=false,revoked_at=clock_timestamp(),revoked_by=auth.uid(),row_version=row_version+1,updated_at=clock_timestamp()
  where id=p_grant_id;
 perform eps.notify(item.principal_id,'access_removed',null,auth.uid(),jsonb_build_object('scope',jsonb_build_object('type',item.resource_type,'id',item.resource_id,
  'name',eps.scope_name(item.resource_type,item.resource_id))),'access_removed:grant:'||p_grant_id);
 return eps.finish_mutation('access_grant.revoke',p_idempotency_key,payload,eps.scope_access_dto(item.resource_type,item.resource_id),p_grant_id);
end$$;

-- A colleague's pending folder invitations are accepted at their first confirmed sign-in, too.
create function eps.team_scope_invites_on_signin()returns trigger language plpgsql volatile security definer set search_path=''as $$
declare item eps.scope_invitations;begin
 begin
  if new.email_confirmed_at is null or new.deleted_at is not null or coalesce(new.is_anonymous,false)
   or eps.team_account(new.email)is distinct from new.id then return new;end if;
  for item in select i.* from eps.scope_invitations i join eps.project_groups g on g.id=i.resource_id and g.archived_at is null
   where i.resource_type='folder'and i.email=lower(btrim(new.email))and i.status='pending'and i.invite_expires_at>clock_timestamp()order by i.created_at for update of i loop
   update eps.access_grants set active=false,revoked_at=clock_timestamp(),row_version=row_version+1,updated_at=clock_timestamp()
    where resource_type='folder'and resource_id=item.resource_id and principal_id=new.id and active;
   insert into eps.access_grants(resource_type,resource_id,principal_id,role,expires_at,invited_by,invitation_id,origin)
    values('folder',item.resource_id,new.id,item.role,null,item.invited_by,item.id,'invitation');
   update eps.scope_invitations set status='accepted',accepted_at=clock_timestamp(),accepted_principal_id=new.id,row_version=row_version+1,updated_at=clock_timestamp()
    where id=item.id;
   perform eps.notify(new.id,'access_added',null,item.invited_by,jsonb_build_object('role',item.role,'scope',jsonb_build_object('type','folder','id',item.resource_id,
    'name',eps.scope_name('folder',item.resource_id))),'access_added:'||item.id);
  end loop;
 exception when others then raise warning'EPS_TEAM_SCOPE_INVITES_FAILED %',sqlstate;
 end;
 return new;
end$$;
alter function eps.team_scope_invites_on_signin()owner to eps_access_owner;
revoke all on function eps.team_scope_invites_on_signin()from public,anon,authenticated,service_role;
create trigger eps_org_zscope_invites after insert or update of email,email_confirmed_at on auth.users
 for each row execute function eps.team_scope_invites_on_signin();

create policy c25_member_audit on eps.audit_events for insert to eps_member_owner
 with check(principal_id=auth.uid()and action='project_member.transfer_owner');

-- 11. Grants for the new public operations ------------------------------------------------------------------------------------
alter function public.eps_transfer_project_ownership(uuid,jsonb,text)owner to eps_member_owner;
alter function public.eps_get_my_access()owner to eps_member_owner;
revoke all on function public.eps_transfer_project_ownership(uuid,jsonb,text),public.eps_get_my_access()from public,anon,service_role;
grant execute on function public.eps_transfer_project_ownership(uuid,jsonb,text),public.eps_get_my_access()to authenticated;
grant execute on function eps.c25_client()to eps_member_owner,eps_access_owner,eps_api_owner;
grant execute on function eps.input_uuid(text)to eps_member_owner;

revoke create on schema eps,public from eps_admin_owner,eps_notice_owner,eps_member_owner,eps_access_owner;

-- 12. Read-back ----------------------------------------------------------------------------------------------------------------
do $c25a_check$
declare f record;begin
 if exists(select 1 from eps.app_settings where org_domain_auto_project_access)then raise exception'C25A_CHECK auto access';end if;
 if exists(select 1 from public.project_memberships where source='domain'and active)then raise exception'C25A_CHECK domain rows';end if;
 if(select count(*)from eps.org_admins)<>4 then raise exception'C25A_CHECK admins';end if;
 if exists(select 1 from public.projects p where not exists(select 1 from eps.project_owners o where o.project_id=p.id))then raise exception'C25A_CHECK owners';end if;
 for f in select p.oid::regprocedure fn from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in('eps','public')and p.oid in('eps.notify(uuid,text,uuid,uuid,jsonb,text)'::regprocedure,'eps.is_admin(uuid)'::regprocedure,
   'eps.viewer_is_admin()'::regprocedure,'eps.admin_sync_principal(uuid)'::regprocedure,'eps.team_account(text)'::regprocedure,
   'eps.project_owner(uuid)'::regprocedure,'eps.c25_client()'::regprocedure,'eps.guest_access_check(boolean,text,timestamp with time zone,boolean)'::regprocedure,
   'eps.team_invites_on_signin()'::regprocedure,'eps.team_scope_invites_on_signin()'::regprocedure,'eps.org_admin_link()'::regprocedure,
   'eps.admin_join_project()'::regprocedure,'eps.admin_keep_membership()'::regprocedure,'eps.project_owner_from_creator()'::regprocedure,
   'eps.library_home_project()'::regprocedure)loop
  if has_function_privilege('public',f.fn,'EXECUTE')or has_function_privilege('authenticated',f.fn,'EXECUTE')or has_function_privilege('anon',f.fn,'EXECUTE')
  then raise exception'C25A_CHECK grant %',f.fn;end if;
 end loop;
 if has_function_privilege('anon','public.eps_transfer_project_ownership(uuid,jsonb,text)','EXECUTE')then raise exception'C25A_CHECK anon';end if;
end$c25a_check$;

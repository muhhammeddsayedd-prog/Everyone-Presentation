-- m36: everyone at the organisation's email domain can sign in and work (owner request 2026-11-29).
-- A person whose CONFIRMED email ends in @everyone.film is enrolled once, the moment Supabase Auth confirms the
-- address (email link or Google). Enrolment grants the owner-chosen capability set (everything except
-- settings.manage) and a writable membership in every project and client; enrolled people also join every project
-- or client created later. Live Auth has mailer_autoconfirm=false, so a confirmed address proves the person owns it.
-- Existing grants/memberships are never changed or reactivated (inserts are ON CONFLICT DO NOTHING); a revoked
-- person stays revoked. When an enrolled person's confirmed email leaves the domain, enrolment ends and only the
-- capabilities enrolment itself granted are deactivated. Enrolment errors never block sign-in (warning only).
-- Requires m30b; ordered after m35 (live history 76). Exact-once seam; a second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m36_target$begin
 if not exists(select 1 from supabase_migrations.schema_migrations where version='20261130130000')
  and not exists(select 1 from information_schema.columns where table_schema='eps' and table_name='candidate_media' and column_name='duplicate_of_media_id')
 then raise exception 'M36_REQUIRES_M30B';end if;
 if to_regclass('eps.org_members') is not null or exists(select 1 from pg_roles where rolname='eps_org_enroll_owner')
 then raise exception 'M36_ALREADY_APPLIED';end if;
 if not exists(select 1 from information_schema.columns where table_schema='auth' and table_name='users' and column_name='email_confirmed_at')
 then raise exception 'M36_AUTH_USERS_SHAPE_UNEXPECTED';end if;
end$m36_target$;

create role eps_org_enroll_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_org_enroll_owner to postgres;
grant usage on schema eps, public, auth to eps_org_enroll_owner;

-- Which domain enrols, and with which capabilities. One row per domain; changed by the owner only.
create table eps.org_domain_access(
 domain text primary key check (domain=lower(btrim(domain)) and domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
 capabilities text[] not null check (cardinality(capabilities)>0 and not ('settings.manage'=any(capabilities))),
 active boolean not null default true,
 created_at timestamptz not null default now());
insert into eps.org_domain_access(domain,capabilities) values('everyone.film',array['projects.read','projects.write','workspaces.read','workspaces.write',
 'cast.read','cast.upload','cast.write','cast.review','presentations.generate','review_links.manage','operations.retry']);

-- Who was enrolled through the domain, and exactly which capabilities enrolment itself added.
create table eps.org_members(
 principal_id uuid primary key references auth.users(id) on delete cascade,
 domain text not null references eps.org_domain_access(domain) on delete restrict,
 capabilities_granted text[] not null default '{}',
 active boolean not null default true,
 enrolled_at timestamptz not null default now(),
 ended_at timestamptz, ended_reason text check (ended_reason is null or ended_reason in ('email_left_domain','revoked')),
 check (active = (ended_at is null)));
create index org_members_active_idx on eps.org_members(principal_id) where active;

alter table eps.org_domain_access enable row level security; alter table eps.org_domain_access force row level security;
alter table eps.org_members enable row level security; alter table eps.org_members force row level security;
revoke all on eps.org_domain_access, eps.org_members from public, anon, authenticated, service_role;
grant select on eps.org_domain_access to eps_org_enroll_owner;
grant select, insert, update (active,ended_at,ended_reason) on eps.org_members to eps_org_enroll_owner;
create policy org_domain_enroll_read on eps.org_domain_access for select to eps_org_enroll_owner using (true);
create policy org_members_enroll_read on eps.org_members for select to eps_org_enroll_owner using (true);
create policy org_members_enroll_insert on eps.org_members for insert to eps_org_enroll_owner with check (true);
create policy org_members_enroll_update on eps.org_members for update to eps_org_enroll_owner using (true) with check (true);
-- A signed-in person may see their own enrolment row (diagnostics); nobody else's.
grant select on eps.org_members to authenticated;
create policy org_members_self on eps.org_members for select to authenticated using (principal_id=(select auth.uid()));

grant select (principal_id,capability,active), insert (principal_id,capability,active), update (active) on public.app_capability_grants to eps_org_enroll_owner;
grant select (project_id,principal_id), insert (project_id,principal_id,can_write,active) on public.project_memberships to eps_org_enroll_owner;
grant select (client_id,principal_id), insert (client_id,principal_id,can_write,active) on public.client_memberships to eps_org_enroll_owner;
grant select (id) on public.projects, public.clients to eps_org_enroll_owner;
create policy org_enroll_grants_read on public.app_capability_grants for select to eps_org_enroll_owner using (true);
create policy org_enroll_grants_insert on public.app_capability_grants for insert to eps_org_enroll_owner with check (active);
create policy org_enroll_grants_update on public.app_capability_grants for update to eps_org_enroll_owner using (true) with check (not active);
create policy org_enroll_pm_read on public.project_memberships for select to eps_org_enroll_owner using (true);
create policy org_enroll_pm_insert on public.project_memberships for insert to eps_org_enroll_owner with check (can_write and active);
create policy org_enroll_cm_read on public.client_memberships for select to eps_org_enroll_owner using (true);
create policy org_enroll_cm_insert on public.client_memberships for insert to eps_org_enroll_owner with check (can_write and active);
create policy org_enroll_projects_read on public.projects for select to eps_org_enroll_owner using (true);
create policy org_enroll_clients_read on public.clients for select to eps_org_enroll_owner using (true);

-- The domain of an address when it is a single well-formed address, else null.
create function eps.org_email_domain(p_email text) returns text language sql immutable set search_path='' as $$
 select case when p_email ~ '^[^@\s]+@[^@\s]+$' then lower(split_part(btrim(p_email),'@',2)) end
$$;

-- Enrol or end enrolment for one Auth user from its current row values. Idempotent.
create function eps.org_sync_member(p_principal uuid,p_email text,p_confirmed timestamptz,p_anonymous boolean,p_deleted timestamptz,p_banned timestamptz)
returns text language plpgsql volatile security definer set search_path='' as $$
declare cfg eps.org_domain_access;member eps.org_members;added text[];begin
 select * into cfg from eps.org_domain_access d where d.domain=eps.org_email_domain(p_email) and d.active;
 select * into member from eps.org_members m where m.principal_id=p_principal;
 if cfg.domain is not null and p_confirmed is not null and p_confirmed<=pg_catalog.clock_timestamp() and p_anonymous is not true and p_deleted is null
    and (p_banned is null or p_banned<=pg_catalog.clock_timestamp()) then
  if member.principal_id is not null then return case when member.active then 'already_member' else 'ended_not_reactivated' end;end if;
  with ins as (insert into public.app_capability_grants(principal_id,capability,active) select p_principal,c,true from unnest(cfg.capabilities) c
   on conflict (principal_id,capability) do nothing returning capability) select coalesce(array_agg(capability order by capability),'{}') into added from ins;
  insert into eps.org_members(principal_id,domain,capabilities_granted) values(p_principal,cfg.domain,added);
  insert into public.project_memberships(project_id,principal_id,can_write,active) select p.id,p_principal,true,true from public.projects p
   on conflict (project_id,principal_id) do nothing;
  insert into public.client_memberships(client_id,principal_id,can_write,active) select c.id,p_principal,true,true from public.clients c
   on conflict (client_id,principal_id) do nothing;
  return 'enrolled';
 end if;
 -- An enrolled person whose address moved off the domain loses what enrolment gave; an unconfirmed address waits.
 if member.active and eps.org_email_domain(p_email) is distinct from member.domain then
  update eps.org_members m set active=false,ended_at=now(),ended_reason='email_left_domain' where m.principal_id=p_principal;
  update public.app_capability_grants g set active=false where g.principal_id=p_principal and g.capability=any(member.capabilities_granted) and g.active;
  return 'ended';
 end if;
 return 'not_eligible';
end$$;

create function eps.org_enroll_auth_user() returns trigger language plpgsql volatile security definer set search_path='' as $$
begin
 begin
  perform eps.org_sync_member(new.id,new.email,new.email_confirmed_at,coalesce(new.is_anonymous,false),new.deleted_at,new.banned_until);
 exception when others then
  -- Never block sign-up/sign-in; the person simply has no access yet and the warning reaches the Auth logs.
  raise warning 'EPS_ORG_ENROLMENT_FAILED %', sqlstate;
 end;
 return new;
end$$;

create function eps.org_members_join_project() returns trigger language plpgsql volatile security definer set search_path='' as $$
begin
 -- Runs at commit (deferred), after eps_create_project has added the creator's own membership.
 insert into public.project_memberships(project_id,principal_id,can_write,active)
  select new.id,m.principal_id,true,true from eps.org_members m where m.active
  on conflict (project_id,principal_id) do nothing;
 return new;
end$$;

create function eps.org_members_join_client() returns trigger language plpgsql volatile security definer set search_path='' as $$
begin
 insert into public.client_memberships(client_id,principal_id,can_write,active)
  select new.id,m.principal_id,true,true from eps.org_members m where m.active
  on conflict (client_id,principal_id) do nothing;
 return new;
end$$;

revoke all on function eps.org_email_domain(text),eps.org_sync_member(uuid,text,timestamptz,boolean,timestamptz,timestamptz),
 eps.org_enroll_auth_user(),eps.org_members_join_project(),eps.org_members_join_client() from public,anon,authenticated,service_role;
grant create on schema eps to eps_org_enroll_owner;
do $m36_owner$declare f text;begin
 foreach f in array array['eps.org_email_domain(text)','eps.org_sync_member(uuid,text,timestamptz,boolean,timestamptz,timestamptz)',
  'eps.org_enroll_auth_user()','eps.org_members_join_project()','eps.org_members_join_client()'] loop
  execute format('alter function %s owner to eps_org_enroll_owner',f);
 end loop;
end$m36_owner$;
revoke create on schema eps from eps_org_enroll_owner;

create trigger eps_org_enroll after insert or update of email,email_confirmed_at,deleted_at,banned_until on auth.users
 for each row execute function eps.org_enroll_auth_user();
create constraint trigger eps_org_members_join after insert on public.projects deferrable initially deferred
 for each row execute function eps.org_members_join_project();
create constraint trigger eps_org_members_join after insert on public.clients deferrable initially deferred
 for each row execute function eps.org_members_join_client();

-- Backfill: everyone already signed up with a confirmed address at the domain (keeps existing grants untouched).
do $m36_backfill$declare u record;begin
 for u in select id,email,email_confirmed_at,coalesce(is_anonymous,false) anon,deleted_at,banned_until from auth.users
  where eps.org_email_domain(email) in (select domain from eps.org_domain_access where active) loop
  perform eps.org_sync_member(u.id,u.email,u.email_confirmed_at,u.anon,u.deleted_at,u.banned_until);
 end loop;
end$m36_backfill$;

do $m36_check$begin
 if (select pg_get_userbyid(proowner) from pg_proc where oid='eps.org_sync_member(uuid,text,timestamptz,boolean,timestamptz,timestamptz)'::regprocedure)<>'eps_org_enroll_owner'
  or not exists(select 1 from pg_trigger where tgname='eps_org_enroll' and tgrelid='auth.users'::regclass)
  or not exists(select 1 from pg_trigger where tgname='eps_org_members_join' and tgrelid='public.projects'::regclass)
  or exists(select 1 from eps.org_domain_access where 'settings.manage'=any(capabilities))
  or has_function_privilege('authenticated','eps.org_sync_member(uuid,text,timestamptz,boolean,timestamptz,timestamptz)','EXECUTE')
  or has_function_privilege('anon','eps.org_sync_member(uuid,text,timestamptz,boolean,timestamptz,timestamptz)','EXECUTE')
 then raise exception 'M36_READBACK_FAILED';end if;
end$m36_check$;

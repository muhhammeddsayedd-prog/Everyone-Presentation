-- m47: project invitations and per-project membership roles with an access end date (cycle 12; owner decisions
-- 2026-12-05). Additive, forward-only.
--
-- 1. public.project_memberships gains role (viewer | editor | manager), expires_at (null = never), invited_by, source
--    (domain | invitation | legacy | creator), row_version and updated_at. Existing rows are backfilled: role = editor
--    when can_write else viewer; source = domain for active @domain enrolments (eps.org_members) else legacy. A trigger
--    keeps can_write = (role <> 'viewer'): an insert takes its role from can_write unless it names manager; an update
--    that changes the role sets can_write, and a legacy update of can_write alone sets the matching role.
-- 2. Expiry everywhere: eps.project_scope and every function or policy that reads project_memberships for an access
--    decision also requires (expires_at is null or expires_at > now()). Reader bodies are needle-patched with exact
--    expected counts. tests/db/cycle12/m47-project-invitations.sql scans pg_proc and pg_policies so a reader without
--    the predicate fails the test (writers that only insert are listed there explicitly).
-- 3. eps.principal_kind(uid): 'internal' for an active domain enrolment; 'external' for a person who joined through an
--    invitation as a non-member of the domain (eps.external_principals); people who held capability grants before
--    m47 and are neither stay 'internal' (legacy staff); everyone else is 'external' (they hold no capability anyway).
-- 4. eps.project_invitations: one row per invite; only the sha256 digest of the 256-bit link token is stored. Links are
--    single use and expire 14 days after creation or resend. Accepting requires the signed-in, confirmed Auth email to
--    equal the invited email. An external invitee receives the external capability set (see EXTERNAL_CAPABILITIES
--    below) once; every project operation still requires an active, unexpired membership.
-- 5. app_settings.org_domain_auto_project_access (default true = m36 behaviour). False stops automatic memberships for
--    new projects and newly enrolled domain members; existing memberships are untouched.
-- 6. Public RPCs (owner eps_member_owner, execute to authenticated; eps_get_invitation also to anon so the accept page
--    can show the invite before sign-in): eps_invite_to_project, eps_get_invitation, eps_accept_invitation,
--    eps_list_project_members, eps_update_project_member, eps_revoke_project_member, eps_revoke_invitation,
--    eps_resend_invitation, eps_get_my_project_access, eps_get_principal_kind. Writes require an Idempotency-Key and are audit-logged
--    (project_invitation.create|accept|revoke|resend, project_member.update|revoke).
-- Requires m36 (domain enrolment) and m41b. A second run is refused (M47_ALREADY_APPLIED). Local/replica only until the
-- owner approves the release.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m47_target$begin
 if current_user<>'postgres'then raise exception'M47_TARGET_REQUIRED';end if;
 if to_regclass('eps.project_invitations')is not null or exists(select 1 from pg_roles where rolname='eps_member_owner')
 or exists(select 1 from information_schema.columns where table_schema='public'and table_name='project_memberships'and column_name='expires_at')
 then raise exception'M47_ALREADY_APPLIED';end if;
 if to_regclass('eps.org_members')is null or to_regprocedure('eps.org_sync_member(uuid,text,timestamptz,boolean,timestamptz,timestamptz)')is null
 then raise exception'M47_REQUIRES_M36';end if;
 if to_regprocedure('eps.editorial_deck_counts_1_4_5(jsonb)')is null or to_regprocedure('public.eps_list_copies(uuid)')is null
 then raise exception'M47_REQUIRES_M41B';end if;
 if to_regprocedure('eps.finish_mutation(text,text,jsonb,jsonb,uuid)')is null or to_regprocedure('eps.idempotency_begin(text,text,jsonb)')is null
 or to_regprocedure('eps.check_input(jsonb,text[])')is null or to_regprocedure('eps.expected_version(jsonb,text)')is null
 or to_regprocedure('eps.settings_dto_cycle7()')is null or to_regprocedure('public.eps_update_settings(jsonb,text)')is null
 or to_regprocedure('public.eps_create_project(jsonb,text)')is null
 then raise exception'M47_PREREQUISITES_MISSING';end if;
 if not exists(select 1 from information_schema.columns where table_schema='auth'and table_name='users'and column_name='last_sign_in_at')
 or not exists(select 1 from information_schema.columns where table_schema='auth'and table_name='users'and column_name='raw_user_meta_data')
 then raise exception'M47_AUTH_USERS_SHAPE_UNEXPECTED';end if;
end$m47_target$;

-- 1. Membership columns, backfill and the role/can_write trigger ---------------------------------------------------
alter table public.project_memberships
 add column role text check(role in('viewer','editor','manager')),
 add column expires_at timestamptz,
 add column invited_by uuid references auth.users(id)on delete set null,
 add column source text not null default'legacy'check(source in('domain','invitation','legacy','creator')),
 add column row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),
 add column updated_at timestamptz;
update public.project_memberships m set role=case when m.can_write then'editor'else'viewer'end,
 source=case when exists(select 1 from eps.org_members o where o.principal_id=m.principal_id and o.active)then'domain'else'legacy'end;
-- A default (not a constraint on can_write) keeps raw loads that bypass triggers working; access always reads can_write.
alter table public.project_memberships alter column role set default'editor',alter column role set not null;
create index project_memberships_invited_by_idx on public.project_memberships(invited_by)where invited_by is not null;
comment on column public.project_memberships.role is 'm47: viewer | editor | manager. can_write is kept equal to (role <> viewer) by a trigger; access decisions read can_write.';
comment on column public.project_memberships.expires_at is 'm47: access end; null = never. Every access decision requires expires_at is null or expires_at > now().';

create function eps.project_membership_role_sync()returns trigger language plpgsql set search_path=''as $$begin
 if tg_op='INSERT'then
  -- Inserts state can_write (legacy writers set only can_write); manager is the one role that must be named.
  if new.role is distinct from'manager'then new.role:=case when new.can_write then'editor'else'viewer'end;end if;
 elsif new.role is distinct from old.role then null;
 elsif new.can_write is distinct from old.can_write then
  -- Legacy writers change only can_write: keep a manager a manager while it stays writable.
  new.role:=case when not new.can_write then'viewer'when old.role='manager'then'manager'else'editor'end;
 end if;
 new.can_write:=new.role<>'viewer';
 return new;
end$$;
revoke all on function eps.project_membership_role_sync()from public,anon,authenticated,service_role;
create trigger project_memberships_role_sync before insert or update on public.project_memberships for each row execute function eps.project_membership_role_sync();

-- 2. Expiry: column grants for the roles that read memberships by column, then reader policies -----------------------
grant select(role,expires_at)on public.project_memberships to eps_specs_stage_owner,eps_specs_apply_owner,eps_candidate_stage_owner,eps_candidate_apply_owner,eps_org_enroll_owner;
alter policy project_memberships_self on public.project_memberships using(principal_id=(select auth.uid())and(expires_at is null or expires_at>now()));
do $m47_policies$declare item record;begin
 for item in select polname from pg_policy where polrelid='public.project_memberships'::regclass and polcmd='r'and pg_get_expr(polqual,polrelid)='true'loop
  execute format('alter policy %I on public.project_memberships using(expires_at is null or expires_at>now())',item.polname);
 end loop;
end$m47_policies$;

-- Writers: creators become managers; domain enrolment records its source and honours the new setting.
alter table eps.app_settings add column org_domain_auto_project_access boolean not null default true;
comment on column eps.app_settings.org_domain_auto_project_access is 'm47: true = confirmed domain members join every project automatically (m36). False stops new automatic project memberships; existing rows stay.';
grant select(org_domain_auto_project_access),update(org_domain_auto_project_access)on eps.app_settings to eps_settings_owner;
grant insert(role,source)on public.project_memberships to eps_project_creator;
grant insert(source)on public.project_memberships to eps_org_enroll_owner;

-- 3. The member owner role, principal kinds and the Auth lookups ------------------------------------------------------
create role eps_member_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_member_owner to postgres;
grant authenticated to eps_member_owner with inherit true,set false,admin false;
grant usage on schema eps,public to eps_member_owner;

create table eps.external_principals(
 principal_id uuid primary key references auth.users(id)on delete cascade,
 first_invitation_id uuid not null,
 capabilities_granted text[]not null default'{}',
 created_at timestamptz not null default clock_timestamp()
);
comment on table eps.external_principals is 'm47: people who joined through a project invitation without a domain enrolment ("Guest"). Never an authorization source by itself; it only classifies the principal as external.';

create table eps.project_invitations(
 id uuid primary key default gen_random_uuid(),
 project_id uuid not null references public.projects(id)on delete restrict,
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
 check((status='accepted')=(accepted_at is not null))
);
create unique index project_invitations_one_pending on eps.project_invitations(project_id,email)where status='pending';
create index project_invitations_project_idx on eps.project_invitations(project_id,created_at);
create index project_invitations_invited_by_idx on eps.project_invitations(invited_by);
create index project_invitations_accepted_idx on eps.project_invitations(accepted_principal_id)where accepted_principal_id is not null;
comment on table eps.project_invitations is 'm47: copy-link project invitations. Only the sha256 digest of the single-use link token is stored; the raw link is shown once.';

do $$ declare target regclass; begin
 foreach target in array array['eps.project_invitations'::regclass,'eps.external_principals'::regclass] loop
  execute format('alter table %s enable row level security', target);
  execute format('alter table %s force row level security', target);
  execute format('revoke all on %s from public,anon,authenticated,service_role', target);
 end loop;
end $$;

grant select,insert,update on eps.project_invitations to eps_member_owner;
grant select,insert on eps.external_principals to eps_member_owner;
grant select on eps.org_members,eps.org_domain_access to eps_member_owner;
grant select,insert,update(role,expires_at,invited_by,source,active,row_version,updated_at)on public.project_memberships to eps_member_owner;
grant select,insert(principal_id,capability,active)on public.app_capability_grants to eps_member_owner;
grant select(id,name,archived_at,client_id)on public.projects to eps_member_owner;
grant select(singleton,org_domain_auto_project_access)on eps.app_settings to eps_member_owner;
grant select,insert on eps.idempotency_records to eps_member_owner;
grant insert on eps.audit_events to eps_member_owner;
grant execute on function eps.fail(text,text,integer,bigint),eps.has_capability(text),eps.require_capability(text),eps.check_input(jsonb,text[]),
 eps.idempotency_begin(text,text,jsonb),eps.finish_mutation(text,text,jsonb,jsonb,uuid),eps.expected_version(jsonb,text)to eps_member_owner;

create policy member_invitations_all on eps.project_invitations for all to eps_member_owner using(true)with check(true);
create policy member_external_all on eps.external_principals for all to eps_member_owner using(true)with check(true);
create policy member_org_members_read on eps.org_members for select to eps_member_owner using(true);
create policy member_org_domains_read on eps.org_domain_access for select to eps_member_owner using(true);
-- The membership manager must see ended (expired) rows to list and extend them. Every access decision it makes filters
-- expiry explicitly; this policy is the one reviewed exception in the expiry scan.
create policy member_memberships_read on public.project_memberships for select to eps_member_owner using(true);
create policy member_memberships_insert on public.project_memberships for insert to eps_member_owner with check(source='invitation'and active);
create policy member_memberships_update on public.project_memberships for update to eps_member_owner using(true)with check(true);
create policy member_grants_read on public.app_capability_grants for select to eps_member_owner using(true);
create policy member_grants_insert on public.app_capability_grants for insert to eps_member_owner
 with check(active and capability=any(array['projects.read','workspaces.read','workspaces.write','cast.read','cast.upload','cast.write','presentations.generate','review_links.manage']));
create policy member_projects_read on public.projects for select to eps_member_owner using(true);
create policy member_settings_read on eps.app_settings for select to eps_member_owner using(singleton);
create policy member_idempotency on eps.idempotency_records for all to eps_member_owner
 using(principal_id=auth.uid()and(operation like'project_invitation.%'or operation like'project_member.%'))
 with check(principal_id=auth.uid()and(operation like'project_invitation.%'or operation like'project_member.%'));
create policy member_audit on eps.audit_events for insert to eps_member_owner with check(principal_id=auth.uid()and action=any(array[
 'project_invitation.create','project_invitation.accept','project_invitation.revoke','project_invitation.resend','project_member.update','project_member.revoke']));
create policy eps_member_no_storage on storage.objects as restrictive for all to eps_member_owner using(false)with check(false);
create policy eps_member_no_buckets on storage.buckets as restrictive for all to eps_member_owner using(false)with check(false);

-- Deliberate, isolated managed-Auth exception (as eps.job_requester_active): postgres-owned lookups that expose only
-- the fields the member screens need, executable by the member owner only.
create function eps.member_auth_users(p_ids uuid[])returns table(id uuid,email text,name text,last_sign_in_at timestamptz)
language sql stable security definer set search_path=''as $$
 select u.id,lower(u.email),nullif(btrim(coalesce(u.raw_user_meta_data->>'full_name',u.raw_user_meta_data->>'name','')),''),u.last_sign_in_at
 from auth.users u where u.id=any(p_ids)
$$;
create function eps.member_confirmed_email(p_principal uuid)returns text language sql stable security definer set search_path=''as $$
 select lower(btrim(u.email))from auth.users u where u.id=p_principal and u.email_confirmed_at is not null and u.email_confirmed_at<=pg_catalog.clock_timestamp()
  and u.is_anonymous is not true and u.deleted_at is null and(u.banned_until is null or u.banned_until<=pg_catalog.clock_timestamp())
$$;
create function eps.member_principal_by_email(p_email text)returns uuid language sql stable security definer set search_path=''as $$
 select u.id from auth.users u where lower(btrim(u.email))=p_email and u.deleted_at is null and u.is_anonymous is not true order by u.created_at limit 1
$$;
revoke all on function eps.member_auth_users(uuid[]),eps.member_confirmed_email(uuid),eps.member_principal_by_email(text)from public,anon,authenticated,service_role;
grant execute on function eps.member_auth_users(uuid[]),eps.member_confirmed_email(uuid),eps.member_principal_by_email(text)to eps_member_owner;

-- 4. Helpers (owner eps_member_owner) ---------------------------------------------------------------------------------
-- EXTERNAL_CAPABILITIES: building capabilities only. Never projects.write (project/client creation and renaming),
-- cast.review (factual confirmation stays with the team), settings.manage, operations.read or operations.retry.
-- cast.read is held because every in-project candidate, upload and generation path checks it; m47b closes the global
-- library for externals (candidate rows outside their invited projects are invisible; library search/facets/filters
-- fail with LIBRARY_UNAVAILABLE).
create function eps.external_capabilities()returns text[]language sql immutable set search_path=''as $$
 select array['projects.read','workspaces.read','workspaces.write','cast.read','cast.upload','cast.write','presentations.generate','review_links.manage']
$$;

create function eps.principal_kind(p_principal uuid)returns text language sql stable security definer set search_path=''as $$
 select case when p_principal is null then'external'
  when exists(select 1 from eps.org_members o where o.principal_id=p_principal and o.active)then'internal'
  when exists(select 1 from eps.external_principals x where x.principal_id=p_principal)then'external'
  when exists(select 1 from public.app_capability_grants g where g.principal_id=p_principal and g.active)then'internal'
  else'external'end
$$;
-- The signed-in caller is internal (or no user is acting: system and guest-gateway contexts keep their behaviour).
create function eps.viewer_is_internal()returns boolean language sql stable security definer set search_path=''as $$
 select auth.uid()is null or eps.principal_kind(auth.uid())='internal'
$$;

create function eps.org_auto_project_access()returns boolean language sql stable security definer set search_path=''as $$
 select coalesce((select s.org_domain_auto_project_access from eps.app_settings s where s.singleton),true)
$$;

create function eps.email_label(p_email text)returns text language sql stable security definer set search_path=''as $$
 select case when exists(select 1 from eps.org_domain_access d where d.active and d.domain=lower(split_part(p_email,'@',2)))then'team'else'guest'end
$$;

create function eps.email_hint(p_email text)returns text language sql immutable set search_path=''as $$
 select left(split_part(p_email,'@',1),1)||'***@'||split_part(p_email,'@',2)
$$;

-- An active, unexpired membership of the caller (any role).
create function eps.member_active(p_project uuid)returns boolean language sql stable set search_path=''as $$
 select exists(select 1 from public.project_memberships m join public.projects p on p.id=m.project_id and p.archived_at is null
  where m.project_id=p_project and m.principal_id=auth.uid()and m.active and(m.expires_at is null or m.expires_at>now()))
  and eps.has_capability('projects.read')
$$;

-- Managers of a project: an active, unexpired manager membership, or internal staff holding projects.write with an
-- active, unexpired writable membership (no project has managers before m47, so the team keeps managing).
create function eps.member_can_manage(p_project uuid)returns boolean language sql stable set search_path=''as $$
 select eps.has_capability('projects.read')and exists(select 1 from public.project_memberships m join public.projects p on p.id=m.project_id and p.archived_at is null
  where m.project_id=p_project and m.principal_id=auth.uid()and m.active and(m.expires_at is null or m.expires_at>now())
   and(m.role='manager'or(m.can_write and eps.has_capability('projects.write')and eps.principal_kind(auth.uid())='internal')))
$$;

create function eps.member_name(p_principal uuid)returns text language sql stable set search_path=''as $$
 select coalesce(u.name,u.email,'Someone')from eps.member_auth_users(array[p_principal])u
$$;

create function eps.invitation_status(p_invitation eps.project_invitations)returns text language sql stable set search_path=''as $$
 select case when p_invitation.status='pending'and p_invitation.invite_expires_at<=now()then'expired'else p_invitation.status end
$$;

create function eps.invitation_dto(p_invitation eps.project_invitations)returns jsonb language sql stable set search_path=''as $$
 select jsonb_build_object('id',p_invitation.id,'project_id',p_invitation.project_id,'email',p_invitation.email,'label',eps.email_label(p_invitation.email),
  'role',p_invitation.role,'access_expires_at',p_invitation.access_expires_at,'invite_expires_at',p_invitation.invite_expires_at,
  'status',eps.invitation_status(p_invitation),'message',p_invitation.message,
  'invited_by',jsonb_build_object('id',p_invitation.invited_by,'name',eps.member_name(p_invitation.invited_by)),
  'created_at',p_invitation.created_at,'accepted_at',p_invitation.accepted_at,'row_version',p_invitation.row_version)
$$;

create function eps.member_text(p_value jsonb,p_max integer,p_label text)returns text language plpgsql immutable set search_path=''as $$
declare value text;begin
 if p_value is null or p_value='null'::jsonb then return null;end if;
 if jsonb_typeof(p_value)<>'string'then perform eps.fail('INVALID_REQUEST',p_label||' must be text.',400);end if;
 value:=btrim(p_value#>>'{}');
 if length(value)>p_max or value~'[\x01-\x09\x0b-\x1f\x7f]'then perform eps.fail('INVALID_REQUEST',p_label||' is too long or has control characters.',400);end if;
 return nullif(value,'');
end$$;

create function eps.member_role(p_value jsonb)returns text language plpgsql immutable set search_path=''as $$begin
 if jsonb_typeof(p_value)is distinct from'string'or p_value#>>'{}'not in('viewer','editor','manager')then
  perform eps.fail('INVALID_REQUEST','Role is viewer, editor or manager.',400);end if;
 return p_value#>>'{}';
end$$;

-- Access end: null = never; otherwise a future instant within five years.
create function eps.member_expiry(p_value jsonb)returns timestamptz language plpgsql stable set search_path=''as $$
declare value timestamptz;begin
 if p_value is null or p_value='null'::jsonb then return null;end if;
 if jsonb_typeof(p_value)<>'string'or length(p_value#>>'{}')>40 then perform eps.fail('INVALID_REQUEST','Access end is an ISO date-time or null for never.',400);end if;
 begin value:=(p_value#>>'{}')::timestamptz;exception when others then perform eps.fail('INVALID_REQUEST','Access end is an ISO date-time or null for never.',400);end;
 if value<=now()or value>now()+interval'5 years'then perform eps.fail('INVALID_REQUEST','Access end must be in the future and within five years.',400);end if;
 return value;
end$$;

create function eps.member_digest(p_value jsonb)returns text language plpgsql immutable set search_path=''as $$begin
 if jsonb_typeof(p_value)is distinct from'string'or p_value#>>'{}'!~'^[a-f0-9]{64}$'then perform eps.fail('INVALID_REQUEST','A link token digest is required.',400);end if;
 return p_value#>>'{}';
end$$;

create function eps.member_require_key(p_key text)returns void language plpgsql immutable set search_path=''as $$begin
 if p_key is null or length(p_key)not between 16 and 200 or p_key~'[[:cntrl:]]'then perform eps.fail('IDEMPOTENCY_KEY_REQUIRED','Provide a bounded stable Idempotency-Key.',400);end if;
end$$;

-- The members list. Managers see emails, inviters and last activity; other members see names, kinds and roles.
create function eps.project_members_dto(p_project uuid)returns jsonb language sql stable set search_path=''as $$
 with me as(select auth.uid()uid,eps.member_can_manage(p_project)manager),
 member_rows as(select m.*,u.email,u.name,u.last_sign_in_at from public.project_memberships m
   left join eps.member_auth_users(array(select principal_id from public.project_memberships where project_id=p_project and active))u on u.id=m.principal_id
   where m.project_id=p_project and m.active)
 select jsonb_build_object('project_id',p_project,'can_manage',me.manager,'members',coalesce((select jsonb_agg(jsonb_build_object(
   'principal_id',r.principal_id,'name',coalesce(r.name,case when me.manager then r.email end,'Member'),'email',case when me.manager or r.principal_id=me.uid then r.email end,
   'kind',eps.principal_kind(r.principal_id),'role',r.role,'expires_at',r.expires_at,
   'status',case when r.expires_at is not null and r.expires_at<=now()then'expired'else'active'end,'source',r.source,
   'invited_by',case when me.manager and r.invited_by is not null then jsonb_build_object('id',r.invited_by,'name',eps.member_name(r.invited_by))end,
   'last_active_at',case when me.manager then r.last_sign_in_at end,'row_version',r.row_version,'is_self',r.principal_id=me.uid,
   'can_change_role',me.manager and r.principal_id<>me.uid,
   'can_change_expiry',(me.manager or coalesce(r.invited_by=me.uid,false))and r.principal_id<>me.uid,
   'can_revoke',(me.manager or coalesce(r.invited_by=me.uid,false))and r.principal_id<>me.uid)
  order by case r.role when'manager'then 0 when'editor'then 1 else 2 end,lower(coalesce(r.name,r.email,'')),r.principal_id)from member_rows r),'[]'::jsonb),
  'invitations',case when me.manager then coalesce((select jsonb_agg(eps.invitation_dto(i)order by i.created_at desc,i.id)from eps.project_invitations i
   where i.project_id=p_project and i.status='pending'),'[]'::jsonb)
   else coalesce((select jsonb_agg(eps.invitation_dto(i)order by i.created_at desc,i.id)from eps.project_invitations i
   where i.project_id=p_project and i.invited_by=me.uid and i.status='pending'),'[]'::jsonb)end)
 from me
$$;

-- 5. Public operations -----------------------------------------------------------------------------------------------
create function public.eps_invite_to_project(p_project_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql security definer set search_path=''as $$
declare v_email text;v_role text;v_expiry timestamptz;v_message text;v_digest text;payload jsonb;cached jsonb;existing uuid;item eps.project_invitations;begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['email','role','access_expires_at','message','token_digest']);
 if not(p_input?'email'and p_input?'role'and p_input?'token_digest')then perform eps.fail('INVALID_REQUEST','email, role and token_digest are required.',400);end if;
 v_email:=lower(eps.member_text(p_input->'email',254,'Email'));
 if v_email is null or v_email!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'then perform eps.fail('INVALID_REQUEST','Enter a valid email address.',400);end if;
 v_role:=eps.member_role(p_input->'role');v_expiry:=eps.member_expiry(p_input->'access_expires_at');
 v_message:=eps.member_text(p_input->'message',1000,'Message');v_digest:=eps.member_digest(p_input->'token_digest');
 perform eps.member_require_key(p_idempotency_key);
 if p_project_id is null or not eps.member_active(p_project_id)then perform eps.fail('RESOURCE_NOT_FOUND','Project not found.',404);end if;
 if not eps.member_can_manage(p_project_id)then perform eps.fail('PROJECT_MANAGER_REQUIRED','Only a project manager can invite people.',403);end if;
 payload:=jsonb_build_object('project_id',p_project_id,'email',v_email,'role',v_role,'access_expires_at',v_expiry,'message',v_message,'token_digest',v_digest);
 cached:=eps.idempotency_begin('project_invitation.create',p_idempotency_key,payload);
 if not eps.member_can_manage(p_project_id)then perform eps.fail('PROJECT_MANAGER_REQUIRED','Only a project manager can invite people.',403);end if;
 if cached is not null then return cached;end if;
 perform pg_advisory_xact_lock(hashtextextended('eps.invite:'||p_project_id::text||':'||v_email,0));
 existing:=eps.member_principal_by_email(v_email);
 if existing is not null and exists(select 1 from public.project_memberships m where m.project_id=p_project_id and m.principal_id=existing and m.active
   and(m.expires_at is null or m.expires_at>now()))then
  perform eps.fail('ALREADY_MEMBER','This person already has access to the project. Change their role or access end in Members.',409);
 end if;
 -- A new invite replaces an earlier pending one for the same address (its link stops working).
 update eps.project_invitations set status='revoked',row_version=row_version+1,updated_at=clock_timestamp()
  where project_id=p_project_id and email=v_email and status='pending';
 insert into eps.project_invitations(project_id,email,role,access_expires_at,invited_by,message,token_digest)
  values(p_project_id,v_email,v_role,v_expiry,auth.uid(),v_message,v_digest)returning * into item;
 return eps.finish_mutation('project_invitation.create',p_idempotency_key,payload,eps.invitation_dto(item),item.id);
end$$;

-- What the accept page shows. Anyone holding the link (signed in or not) may read this minimal view.
create function public.eps_get_invitation(p_token_digest text)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare item eps.project_invitations;project_name text;mine text;begin
 if p_token_digest is null or p_token_digest!~'^[a-f0-9]{64}$'then perform eps.fail('INVALID_REQUEST','A link token digest is required.',400);end if;
 select * into item from eps.project_invitations where token_digest=p_token_digest;
 if not found then perform eps.fail('INVITATION_NOT_FOUND','This invitation link is not valid. Ask for a new one.',404);end if;
 select p.name into project_name from public.projects p where p.id=item.project_id and p.archived_at is null;
 if project_name is null then perform eps.fail('INVITATION_NOT_FOUND','This invitation link is not valid. Ask for a new one.',404);end if;
 if auth.uid()is not null then mine:=eps.member_confirmed_email(auth.uid());end if;
 return jsonb_build_object('project',jsonb_build_object('id',item.project_id,'name',project_name),'inviter_name',eps.member_name(item.invited_by),
  'role',item.role,'label',eps.email_label(item.email),'email_hint',eps.email_hint(item.email),'access_expires_at',item.access_expires_at,
  'invite_expires_at',item.invite_expires_at,'status',eps.invitation_status(item),'message',item.message,
  'signed_in',auth.uid()is not null,'email_matches',case when auth.uid()is null then null else mine is not distinct from item.email end);
end$$;

create function public.eps_accept_invitation(p_token_digest text,p_idempotency_key text)returns jsonb language plpgsql security definer set search_path=''as $$
declare item eps.project_invitations;payload jsonb;cached jsonb;mine text;kind text;added text[];result jsonb;begin
 if auth.uid()is null or coalesce(auth.jwt()->'is_anonymous','false'::jsonb)<>'false'::jsonb then perform eps.fail('AUTH_REQUIRED','Sign in to accept the invitation.',401);end if;
 if p_token_digest is null or p_token_digest!~'^[a-f0-9]{64}$'then perform eps.fail('INVALID_REQUEST','A link token digest is required.',400);end if;
 perform eps.member_require_key(p_idempotency_key);
 payload:=jsonb_build_object('token_digest',p_token_digest);
 cached:=eps.idempotency_begin('project_invitation.accept',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 select * into item from eps.project_invitations where token_digest=p_token_digest for update;
 if not found or not exists(select 1 from public.projects p where p.id=item.project_id and p.archived_at is null)then
  perform eps.fail('INVITATION_NOT_FOUND','This invitation link is not valid. Ask for a new one.',404);end if;
 if item.status='accepted'then perform eps.fail('INVITATION_USED','This invitation link was already used. Ask for a new one if you need access.',409);end if;
 if item.status='revoked'then perform eps.fail('INVITATION_REVOKED','This invitation was withdrawn. Ask for a new one.',410);end if;
 if eps.invitation_status(item)='expired'then perform eps.fail('INVITATION_EXPIRED','This invitation link has expired. Ask for a new one.',410);end if;
 mine:=eps.member_confirmed_email(auth.uid());
 if mine is null or mine<>item.email then
  raise exception using errcode='P0001',message='INVITATION_EMAIL_MISMATCH',detail=jsonb_build_object('message','This invitation is for '||eps.email_hint(item.email)||'. Sign in with that address to accept it.',
   'status',403,'email_hint',eps.email_hint(item.email))::text;
 end if;
 kind:=eps.principal_kind(auth.uid());
 if kind='external'then
  with ins as(insert into public.app_capability_grants(principal_id,capability,active)select auth.uid(),c,true from unnest(eps.external_capabilities())c
   on conflict(principal_id,capability)do nothing returning capability)select coalesce(array_agg(capability order by capability),'{}')into added from ins;
  insert into eps.external_principals(principal_id,first_invitation_id,capabilities_granted)values(auth.uid(),item.id,added)on conflict(principal_id)do nothing;
 end if;
 insert into public.project_memberships(project_id,principal_id,role,can_write,active,expires_at,invited_by,source,updated_at)
  values(item.project_id,auth.uid(),item.role,item.role<>'viewer',true,item.access_expires_at,item.invited_by,'invitation',clock_timestamp())
  on conflict(project_id,principal_id)do update set role=excluded.role,active=true,expires_at=excluded.expires_at,invited_by=excluded.invited_by,
   source='invitation',row_version=project_memberships.row_version+1,updated_at=clock_timestamp();
 update eps.project_invitations set status='accepted',accepted_at=clock_timestamp(),accepted_principal_id=auth.uid(),row_version=row_version+1,updated_at=clock_timestamp()
  where id=item.id returning * into item;
 result:=jsonb_build_object('project_id',item.project_id,'role',item.role,'expires_at',item.access_expires_at,'kind',kind,'invitation_id',item.id);
 return eps.finish_mutation('project_invitation.accept',p_idempotency_key,payload,result,item.id);
end$$;

create function public.eps_list_project_members(p_project_id uuid)returns jsonb language plpgsql stable security definer set search_path=''as $$begin
 perform eps.require_capability('projects.read');
 if p_project_id is null or not eps.member_active(p_project_id)then perform eps.fail('RESOURCE_NOT_FOUND','Project not found.',404);end if;
 return eps.project_members_dto(p_project_id);
end$$;

create function public.eps_update_project_member(p_project_id uuid,p_principal_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql security definer set search_path=''as $$
declare item public.project_memberships;payload jsonb;cached jsonb;expected bigint;manager boolean;next_role text;next_expiry timestamptz;begin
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
 select * into item from public.project_memberships where project_id=p_project_id and principal_id=p_principal_id and active for update;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Member not found.',404);end if;
 if p_principal_id=auth.uid()then perform eps.fail('MEMBER_SELF_CHANGE','Ask another project manager to change your own access.',403);end if;
 manager:=eps.member_can_manage(p_project_id);
 if p_input?'role'and not manager then perform eps.fail('PROJECT_MANAGER_REQUIRED','Only a project manager can change a role.',403);end if;
 if p_input?'expires_at'and not(manager or item.invited_by=auth.uid())then
  perform eps.fail('MEMBER_EXPIRY_FORBIDDEN','Only the person who invited them or a project manager can change when access ends.',403);end if;
 if item.row_version<>expected then perform eps.fail('STALE_RESOURCE_VERSION','This member changed. Reload and try again.',409,item.row_version);end if;
 update public.project_memberships set role=case when p_input?'role'then next_role else role end,
  expires_at=case when p_input?'expires_at'then next_expiry else expires_at end,row_version=row_version+1,updated_at=clock_timestamp()
  where project_id=p_project_id and principal_id=p_principal_id;
 return eps.finish_mutation('project_member.update',p_idempotency_key,payload,eps.project_members_dto(p_project_id),p_project_id);
end$$;

create function public.eps_revoke_project_member(p_project_id uuid,p_principal_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql security definer set search_path=''as $$
declare item public.project_memberships;payload jsonb;cached jsonb;expected bigint;begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['row_version']);expected:=eps.expected_version(p_input,'row_version');
 perform eps.member_require_key(p_idempotency_key);
 if p_project_id is null or p_principal_id is null or not eps.member_active(p_project_id)then perform eps.fail('RESOURCE_NOT_FOUND','Project not found.',404);end if;
 payload:=jsonb_build_object('project_id',p_project_id,'principal_id',p_principal_id,'input',p_input);
 cached:=eps.idempotency_begin('project_member.revoke',p_idempotency_key,payload);
 if cached is not null and eps.member_active(p_project_id)then return cached;end if;
 select * into item from public.project_memberships where project_id=p_project_id and principal_id=p_principal_id and active for update;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Member not found.',404);end if;
 if p_principal_id=auth.uid()then perform eps.fail('MEMBER_SELF_CHANGE','Ask another project manager to remove your own access.',403);end if;
 if not(eps.member_can_manage(p_project_id)or item.invited_by=auth.uid())then
  perform eps.fail('MEMBER_REVOKE_FORBIDDEN','Only the person who invited them or a project manager can remove access.',403);end if;
 if item.row_version<>expected then perform eps.fail('STALE_RESOURCE_VERSION','This member changed. Reload and try again.',409,item.row_version);end if;
 update public.project_memberships set active=false,row_version=row_version+1,updated_at=clock_timestamp()where project_id=p_project_id and principal_id=p_principal_id;
 return eps.finish_mutation('project_member.revoke',p_idempotency_key,payload,eps.project_members_dto(p_project_id),p_project_id);
end$$;

-- An invitation the caller may change: pending (or lapsed) on a project where they are the inviter or a manager.
create function eps.invitation_for_change(p_invitation uuid,p_expected bigint)returns eps.project_invitations language plpgsql set search_path=''as $$
declare item eps.project_invitations;begin
 select * into item from eps.project_invitations where id=p_invitation for update;
 if not found or not eps.member_active(item.project_id)then perform eps.fail('RESOURCE_NOT_FOUND','Invitation not found.',404);end if;
 if not(eps.member_can_manage(item.project_id)or item.invited_by=auth.uid())then
  perform eps.fail('INVITATION_CHANGE_FORBIDDEN','Only the person who sent the invitation or a project manager can change it.',403);end if;
 if item.status not in('pending','expired')then perform eps.fail('INVALID_TRANSITION','This invitation was already used or withdrawn.',409);end if;
 if item.row_version<>p_expected then perform eps.fail('STALE_RESOURCE_VERSION','This invitation changed. Reload and try again.',409,item.row_version);end if;
 return item;
end$$;

create function public.eps_revoke_invitation(p_invitation_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql security definer set search_path=''as $$
declare item eps.project_invitations;payload jsonb;cached jsonb;expected bigint;begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['row_version']);expected:=eps.expected_version(p_input,'row_version');
 perform eps.member_require_key(p_idempotency_key);
 if p_invitation_id is null then perform eps.fail('RESOURCE_NOT_FOUND','Invitation not found.',404);end if;
 payload:=jsonb_build_object('id',p_invitation_id,'input',p_input);
 cached:=eps.idempotency_begin('project_invitation.revoke',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 item:=eps.invitation_for_change(p_invitation_id,expected);
 update eps.project_invitations set status='revoked',row_version=row_version+1,updated_at=clock_timestamp()where id=p_invitation_id returning * into item;
 return eps.finish_mutation('project_invitation.revoke',p_idempotency_key,payload,eps.invitation_dto(item),item.id);
end$$;

-- A new link for the same invitation: the old link stops working and the 14 days start again.
create function public.eps_resend_invitation(p_invitation_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql security definer set search_path=''as $$
declare item eps.project_invitations;payload jsonb;cached jsonb;expected bigint;digest text;begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['row_version','token_digest']);expected:=eps.expected_version(p_input,'row_version');
 digest:=eps.member_digest(p_input->'token_digest');
 perform eps.member_require_key(p_idempotency_key);
 if p_invitation_id is null then perform eps.fail('RESOURCE_NOT_FOUND','Invitation not found.',404);end if;
 payload:=jsonb_build_object('id',p_invitation_id,'input',p_input);
 cached:=eps.idempotency_begin('project_invitation.resend',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 item:=eps.invitation_for_change(p_invitation_id,expected);
 update eps.project_invitations set token_digest=digest,status='pending',invite_expires_at=clock_timestamp()+interval'14 days',
  row_version=row_version+1,updated_at=clock_timestamp()where id=p_invitation_id returning * into item;
 return eps.finish_mutation('project_invitation.resend',p_idempotency_key,payload,eps.invitation_dto(item),item.id);
end$$;

-- The caller's own access to one project: active, expired (with the date and who to ask), revoked or none.
create function public.eps_get_my_project_access(p_project_id uuid)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare item public.project_memberships;project_name text;begin
 if auth.uid()is null then perform eps.fail('AUTH_REQUIRED','Sign in to continue.',401);end if;
 if p_project_id is null then perform eps.fail('INVALID_REQUEST','A project id is required.',400);end if;
 select * into item from public.project_memberships where project_id=p_project_id and principal_id=auth.uid();
 if not found then return jsonb_build_object('project_id',p_project_id,'status','none');end if;
 select p.name into project_name from public.projects p where p.id=p_project_id and p.archived_at is null;
 if project_name is null then return jsonb_build_object('project_id',p_project_id,'status','none');end if;
 return jsonb_build_object('project_id',p_project_id,'project_name',project_name,'role',item.role,'expires_at',item.expires_at,
  'status',case when not item.active then'revoked'when item.expires_at is not null and item.expires_at<=now()then'expired'else'active'end,
  'inviter',case when item.invited_by is not null then jsonb_build_object('id',item.invited_by,'name',eps.member_name(item.invited_by))end);
end$$;

-- The caller's kind (Team or Guest) for navigation. A separate answer so eps_get_capabilities keeps its exact shape.
create function public.eps_get_principal_kind()returns jsonb language plpgsql stable security definer set search_path=''as $$begin
 if auth.uid()is null or coalesce(auth.jwt()->'is_anonymous','false'::jsonb)<>'false'::jsonb then perform eps.fail('AUTH_REQUIRED','Sign in to continue.',401);end if;
 return jsonb_build_object('principal_id',auth.uid(),'principal_kind',eps.principal_kind(auth.uid()));
end$$;

-- 6. Ownership and grants ---------------------------------------------------------------------------------------------
grant create on schema eps,public to eps_member_owner;
do $m47_owner$declare routine regprocedure;begin
 foreach routine in array array['eps.external_capabilities()','eps.principal_kind(uuid)','eps.viewer_is_internal()','eps.org_auto_project_access()',
  'eps.email_label(text)','eps.email_hint(text)','eps.member_active(uuid)','eps.member_can_manage(uuid)','eps.member_name(uuid)',
  'eps.invitation_status(eps.project_invitations)','eps.invitation_dto(eps.project_invitations)','eps.member_text(jsonb,integer,text)','eps.member_role(jsonb)',
  'eps.member_expiry(jsonb)','eps.member_digest(jsonb)','eps.member_require_key(text)','eps.project_members_dto(uuid)','eps.invitation_for_change(uuid,bigint)',
  'public.eps_invite_to_project(uuid,jsonb,text)','public.eps_get_invitation(text)','public.eps_accept_invitation(text,text)',
  'public.eps_list_project_members(uuid)','public.eps_update_project_member(uuid,uuid,jsonb,text)','public.eps_revoke_project_member(uuid,uuid,jsonb,text)',
  'public.eps_revoke_invitation(uuid,jsonb,text)','public.eps_resend_invitation(uuid,jsonb,text)','public.eps_get_my_project_access(uuid)',
  'public.eps_get_principal_kind()']::regprocedure[]loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',routine);
  execute format('alter function %s owner to eps_member_owner',routine);
  if(select n.nspname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.oid=routine)='public'then execute format('grant execute on function %s to authenticated',routine);end if;
 end loop;
end$m47_owner$;
revoke create on schema eps,public from eps_member_owner;
grant execute on function public.eps_get_invitation(text)to anon;
-- Classification is read by every candidate policy (m47b), by the capabilities answer and by domain enrolment.
grant execute on function eps.viewer_is_internal()to public;
grant execute on function eps.org_auto_project_access()to eps_org_enroll_owner;

-- 7. Function patches: expiry in every membership reader; creators manage; domain enrolment honours the setting;
--    settings carry the new field -------------------------------------------------------------------
do $m47_forward$
declare item record;source text;definition text;replacement text;found integer;
begin
 for item in select * from(values
  ('eps.project_scope(uuid,boolean)',1,$n$m.active and (not p_write or m.can_write))$n$,
   $r$m.active and (m.expires_at is null or m.expires_at>now()) and (not p_write or m.can_write))$r$),
  ('eps.appearance_can_write(uuid,uuid)',1,$n$m.principal_id=p_principal and m.active and m.can_write)$n$,
   $r$m.principal_id=p_principal and m.active and m.can_write and (m.expires_at is null or m.expires_at>now()))$r$),
  ('eps.framing_can_write(uuid,uuid)',1,$n$m.principal_id=p_principal and m.active and m.can_write)$n$,
   $r$m.principal_id=p_principal and m.active and m.can_write and (m.expires_at is null or m.expires_at>now()))$r$),
  ('eps.export_stage_can_write(uuid,uuid)',1,$n$m.principal_id=p_principal and m.active and m.can_write)$n$,
   $r$m.principal_id=p_principal and m.active and m.can_write and (m.expires_at is null or m.expires_at>now()))$r$),
  ('eps.export_job_actions(eps.jobs)',1,$n$m.principal_id=principal and m.active and m.can_write)$n$,
   $r$m.principal_id=principal and m.active and m.can_write and (m.expires_at is null or m.expires_at>now()))$r$),
  ('eps.presentation_job_actions(eps.jobs)',1,$n$m.principal_id=principal and m.active and m.can_write)$n$,
   $r$m.principal_id=principal and m.active and m.can_write and (m.expires_at is null or m.expires_at>now()))$r$),
  ('eps.candidate_stage_can_write(uuid,uuid)',1,$n$eps.job_requester_active(p_principal) and m.active and m.can_write$n$,
   $r$eps.job_requester_active(p_principal) and m.active and m.can_write and (m.expires_at is null or m.expires_at>now())$r$),
  ('eps.specs_stage_can_write(uuid,uuid)',1,$n$eps.job_requester_active(p_principal) and m.active and m.can_write$n$,
   $r$eps.job_requester_active(p_principal) and m.active and m.can_write and (m.expires_at is null or m.expires_at>now())$r$),
  ('eps.review_stage_can_write(uuid,uuid,text)',1,$n$m.active and m.can_write and eps.job_requester_active(p_principal)$n$,
   $r$m.active and m.can_write and (m.expires_at is null or m.expires_at>now()) and eps.job_requester_active(p_principal)$r$),
  ('eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)',1,$n$principal_id=job.requested_by and active and can_write)$n$,
   $r$principal_id=job.requested_by and active and can_write and (expires_at is null or expires_at>now()))$r$),
  ('public.eps_create_project(jsonb,text)',1,$n$insert into public.project_memberships(project_id,principal_id,can_write,active) values(new_id,auth.uid(),true,true);$n$,
   $r$insert into public.project_memberships(project_id,principal_id,can_write,active,role,source) values(new_id,auth.uid(),true,true,'manager','creator');$r$),
  ('eps.org_members_join_project()',1,$n$insert into public.project_memberships(project_id,principal_id,can_write,active)
  select new.id,m.principal_id,true,true from eps.org_members m where m.active$n$,
   $r$insert into public.project_memberships(project_id,principal_id,can_write,active,source)
  select new.id,m.principal_id,true,true,'domain' from eps.org_members m where m.active and eps.org_auto_project_access()$r$),
  ('eps.org_sync_member(uuid,text,timestamp with time zone,boolean,timestamp with time zone,timestamp with time zone)',1,
   $n$insert into public.project_memberships(project_id,principal_id,can_write,active) select p.id,p_principal,true,true from public.projects p$n$,
   $r$insert into public.project_memberships(project_id,principal_id,can_write,active,source) select p.id,p_principal,true,true,'domain' from public.projects p where eps.org_auto_project_access()$r$),
  ('eps.settings_dto_cycle7()',1,$n$'default_audience_preset_id',s.default_audience_preset_id,'row_version',s.row_version,$n$,
   $r$'default_audience_preset_id',s.default_audience_preset_id,'org_domain_auto_project_access',s.org_domain_auto_project_access,'row_version',s.row_version,$r$),
  ('public.eps_update_settings(jsonb,text)',1,$n$array['row_version','default_timezone','template_version','default_audience_preset_id']$n$,
   $r$array['row_version','default_timezone','template_version','default_audience_preset_id','org_domain_auto_project_access']$r$),
  ('public.eps_update_settings(jsonb,text)',1,$n$ if item.row_version=9007199254740991 then$n$,
   $r$ if p_input?'org_domain_auto_project_access'and jsonb_typeof(p_input->'org_domain_auto_project_access')is distinct from'boolean'then perform eps.fail('INVALID_REQUEST','Use true or false for automatic project access.',400);end if;
 if item.row_version=9007199254740991 then$r$),
  ('public.eps_update_settings(jsonb,text)',1,$n$default_audience_preset_id=next_audience,row_version=row_version+1$n$,
   $r$default_audience_preset_id=next_audience,org_domain_auto_project_access=case when p_input?'org_domain_auto_project_access'then(p_input->>'org_domain_auto_project_access')::boolean else org_domain_auto_project_access end,row_version=row_version+1$r$)
 )v(signature,expected,needle,patch)loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n')into source,definition from pg_proc where oid=item.signature::regprocedure;
  found:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found<>item.expected or position(item.patch in source)>0 then raise exception'M47_ANCHOR_REQUIRED:%:%',item.signature,found;end if;
  replacement:=replace(source,item.needle,item.patch);execute replace(definition,source,replacement);
 end loop;
end$m47_forward$;

-- Readback: tables, owners, grants, every membership reader carries the expiry predicate, settings default true.
do $m47_readback$begin
 if not(select relrowsecurity and relforcerowsecurity from pg_class where oid='eps.project_invitations'::regclass)
 or not(select relrowsecurity and relforcerowsecurity from pg_class where oid='eps.external_principals'::regclass)
 or(select pg_get_userbyid(proowner)from pg_proc where oid='public.eps_accept_invitation(text,text)'::regprocedure)<>'eps_member_owner'
 or not has_function_privilege('authenticated','public.eps_invite_to_project(uuid,jsonb,text)','EXECUTE')
 or not has_function_privilege('anon','public.eps_get_invitation(text)','EXECUTE')
 or has_function_privilege('anon','public.eps_accept_invitation(text,text)','EXECUTE')
 or has_function_privilege('authenticated','eps.member_auth_users(uuid[])','EXECUTE')
 or has_function_privilege('authenticated','eps.member_confirmed_email(uuid)','EXECUTE')
 or has_table_privilege('authenticated','eps.project_invitations','SELECT')
 or exists(select 1 from pg_proc p where p.prosrc like'%project_memberships%'and p.prosrc not like'%expires_at%'
   and p.oid not in('public.eps_create_project(jsonb,text)'::regprocedure,'eps.org_members_join_project()'::regprocedure,
    'eps.org_sync_member(uuid,text,timestamp with time zone,boolean,timestamp with time zone,timestamp with time zone)'::regprocedure,
    'public.eps_revoke_project_member(uuid,uuid,jsonb,text)'::regprocedure))
 or exists(select 1 from pg_policy where polrelid='public.project_memberships'::regclass and polcmd in('r','*')
   and coalesce(pg_get_expr(polqual,polrelid),'')not like'%expires_at%'and polname<>'member_memberships_read')
 or exists(select 1 from public.project_memberships where role is null or can_write<>(role<>'viewer'))
 or exists(select 1 from eps.app_settings where org_domain_auto_project_access is distinct from true)
 or(select prosrc from pg_proc where oid='public.eps_create_project(jsonb,text)'::regprocedure)not like'%''manager'',''creator''%'
 then raise exception'M47_READBACK_FAILED';end if;
end$m47_readback$;

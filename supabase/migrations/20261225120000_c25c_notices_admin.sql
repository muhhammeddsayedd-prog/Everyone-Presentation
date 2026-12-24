-- c25c: the bell, the mail outbox drain, the admin People page, guest activity and projects created for someone else
-- (owner decisions 2026-12-17 / 2026-12-24; contract docs/audits/2026-12-24-c25-private-access-spec.md). Additive.
--
-- 1. eps_list_my_notifications / eps_mark_notifications_read read the c25a bell rows of the signed-in person.
-- 2. Mailer: login role eps_mailer (no password here; the owner sets it outside source control) may only claim, finish and
--    tick the outbox. Tick queues "your access ends in 3 days" for guests, once per access row and end date.
-- 3. Admin People page: list people (banned/no-login accounts such as the system account are never listed), one person's
--    access and activity, remove a person (their owned projects move first), move a person's projects, the guest audit.
-- 4. eps_note_project_open records a guest opening a project (deduped 10 minutes) for the guest audit.
-- 5. eps_create_project_with_people: a project with its owner and people in one transaction. Creating for someone else
--    is for admins; the caller then keeps only the hidden admin row. The create_project audit row records on_behalf_of.
-- Requires c25b. A second run is refused (C25C_ALREADY_APPLIED).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='120s';

do $c25c_guard$begin
 if current_user<>'postgres'then raise exception'C25C_TARGET_REQUIRED';end if;
 if to_regclass('eps.access_activity')is not null then raise exception'C25C_ALREADY_APPLIED';end if;
 if to_regclass('eps.project_layout_prefs')is null then raise exception'C25C_REQUIRES_C25B';end if;
end$c25c_guard$;
grant create on schema eps,public to eps_notice_owner,eps_member_owner,eps_access_owner;
grant execute on function eps.fail(text,text,integer,bigint),eps.check_input(jsonb,text[]),eps.input_uuid(text),eps.principal_kind(uuid)to eps_notice_owner;
grant execute on function eps.member_name(uuid)to eps_access_owner;

-- Everyone who can sign in (never banned, anonymous or deleted accounts), for admin lists only.
create function eps.people_directory()returns table(id uuid,email text,name text,last_sign_in_at timestamptz)language sql stable security definer set search_path=''as $$
 select u.id,lower(u.email),nullif(btrim(coalesce(u.raw_user_meta_data->>'full_name',u.raw_user_meta_data->>'name','')),''),u.last_sign_in_at
 from auth.users u where u.email is not null and u.deleted_at is null and not coalesce(u.is_anonymous,false)and(u.banned_until is null or u.banned_until<=now())$$;
revoke all on function eps.people_directory()from public,anon,authenticated,service_role;
grant execute on function eps.people_directory()to eps_member_owner;

-- 1. The bell ---------------------------------------------------------------------------------------------------------------
create function eps.notice_signed_in()returns uuid language plpgsql stable security definer set search_path=''as $$begin
 if auth.uid()is null or coalesce(auth.jwt()->'is_anonymous','false'::jsonb)<>'false'::jsonb then perform eps.fail('AUTH_REQUIRED','Sign in to continue.',401);end if;
 return auth.uid();end$$;
create function public.eps_list_my_notifications(p_options jsonb default'{}')returns jsonb language plpgsql stable security definer set search_path=''as $$
declare me uuid:=eps.notice_signed_in();maximum integer:=20;skip integer:=0;unread boolean:=false;rows jsonb;more boolean;begin
 perform eps.check_input(coalesce(p_options,'{}'),array['cursor','limit','unread_only']);
 if p_options?'cursor'and jsonb_typeof(p_options->'cursor')<>'null'then
  if jsonb_typeof(p_options->'cursor')<>'string'or(p_options->>'cursor')!~'^[1-9][0-9]{0,5}$'then perform eps.fail('INVALID_REQUEST','Invalid cursor.',400);end if;
  skip:=(p_options->>'cursor')::integer;end if;
 if p_options?'limit'then
  if jsonb_typeof(p_options->'limit')is distinct from'number'or(p_options->>'limit')!~'^[1-9][0-9]{0,2}$'or(p_options->>'limit')::integer>100 then perform eps.fail('INVALID_REQUEST','Invalid page size.',400);end if;
  maximum:=(p_options->>'limit')::integer;end if;
 if p_options?'unread_only'then
  if jsonb_typeof(p_options->'unread_only')is distinct from'boolean'then perform eps.fail('INVALID_REQUEST','Use true or false.',400);end if;
  unread:=(p_options->>'unread_only')::boolean;end if;
 select coalesce(jsonb_agg(x.item order by x.n),'[]'::jsonb),count(*)>maximum into rows,more from(
  select row_number()over(order by n.created_at desc,n.id)n,jsonb_build_object('id',n.id,'kind',n.kind,'created_at',n.created_at,'read_at',n.read_at,
    'project',case when p.id is not null then jsonb_build_object('id',p.id,'name',p.name)end,
    'actor',case when n.actor_id is not null then jsonb_build_object('name',(select coalesce(u.name,u.email)from eps.member_auth_users(array[n.actor_id])u))end,
    'detail',n.detail)item
  from eps.user_notifications n left join public.projects p on p.id=n.project_id and p.archived_at is null
  where n.principal_id=me and(not unread or n.read_at is null)order by n.created_at desc,n.id offset skip limit maximum+1)x;
 if more then rows:=rows-maximum;end if;
 return jsonb_build_object('data',rows,'unread_count',(select count(*)from eps.user_notifications where principal_id=me and read_at is null),
  'page',jsonb_build_object('next_cursor',case when more then(skip+maximum)::text end));
end$$;
create function public.eps_mark_notifications_read(p_input jsonb)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare me uuid:=eps.notice_signed_in();ids uuid[];begin
 perform eps.check_input(coalesce(p_input,'{}'),array['ids','all']);
 if p_input?'all'then
  if p_input->'all'is distinct from'true'::jsonb or p_input?'ids'then perform eps.fail('INVALID_REQUEST','Send all: true, or ids.',400);end if;
  update eps.user_notifications set read_at=clock_timestamp()where principal_id=me and read_at is null;
 else
  if jsonb_typeof(p_input->'ids')is distinct from'array'or jsonb_array_length(p_input->'ids')not between 1 and 200
   or exists(select 1 from jsonb_array_elements(p_input->'ids')x where jsonb_typeof(x)<>'string')then
   perform eps.fail('INVALID_REQUEST','Send ids (1 to 200), or all: true.',400);end if;
  select array_agg(eps.input_uuid(x))into ids from jsonb_array_elements_text(p_input->'ids')x;
  update eps.user_notifications set read_at=clock_timestamp()where principal_id=me and read_at is null and id=any(ids);
 end if;
 return jsonb_build_object('unread_count',(select count(*)from eps.user_notifications where principal_id=me and read_at is null));
end$$;

-- 2. Mailer -----------------------------------------------------------------------------------------------------------------
do $c25c_role$begin
 if not exists(select 1 from pg_roles where rolname='eps_mailer')then create role eps_mailer login noinherit connection limit 5;end if;
end$c25c_role$;
grant usage on schema public to eps_mailer;

-- Guests whose project access ends within 3 days (eps_member_owner reads memberships).
create function eps.guest_membership_endings()returns table(principal_id uuid,project_id uuid,role text,expires_at timestamptz)
language sql stable security definer set search_path=''as $$
 select m.principal_id,m.project_id,m.role,m.expires_at from public.project_memberships m join public.projects p on p.id=m.project_id and p.archived_at is null
 where m.active and m.source<>'admin'and m.expires_at>now()and m.expires_at<=now()+interval'3 days'and eps.principal_kind(m.principal_id)='external'$$;
-- Guests whose folder or presentation access ends within 3 days (eps_access_owner reads grants).
create function eps.guest_grant_endings()returns table(grant_id uuid,principal_id uuid,scope_type text,scope_id uuid,scope_name text,role text,expires_at timestamptz)
language sql stable security definer set search_path=''as $$
 select a.id,a.principal_id,a.resource_type,a.resource_id,case a.resource_type when'folder'then(select g.name from eps.project_groups g where g.id=a.resource_id)
   else(select s.title from eps.presentation_series s where s.id=a.resource_id)end,a.role,a.expires_at
 from eps.access_grants a where a.active and a.expires_at>now()and a.expires_at<=now()+interval'3 days'and eps.principal_kind(a.principal_id)='external'$$;

create function public.eps_mailer_claim(p_limit integer)returns table(id uuid,to_email text,kind text,payload jsonb,attempts integer)
language sql volatile security definer set search_path=''as $$
 update eps.email_outbox o set status='failed',lease_until=null,last_error=coalesce(o.last_error,'Gave up after repeated attempts.')
  where o.status='sending'and o.lease_until<clock_timestamp()and o.attempts>=8;
 with ready as(select o.id from eps.email_outbox o where(o.status='pending'and o.available_at<=clock_timestamp()or o.status='sending'and o.lease_until<clock_timestamp())
   and o.attempts<8 order by o.available_at,o.created_at limit least(greatest(coalesce(p_limit,10),1),50)for update skip locked)
 update eps.email_outbox o set status='sending',lease_until=clock_timestamp()+interval'5 minutes',attempts=o.attempts+1
 from ready where o.id=ready.id returning o.id,o.to_email,o.kind,o.payload,o.attempts$$;
create function public.eps_mailer_finish(p_id uuid,p_ok boolean,p_error text)returns void language sql volatile security definer set search_path=''as $$
 update eps.email_outbox o set status=case when p_ok then'sent'when o.attempts>=8 then'failed'else'pending'end,
  sent_at=case when p_ok then clock_timestamp()end,lease_until=null,
  available_at=case when p_ok then o.available_at else clock_timestamp()+interval'1 minute'*power(2,least(o.attempts,6))end,
  last_error=case when p_ok then null else left(coalesce(nullif(btrim(p_error),''),'Send failed.'),500)end
 where o.id=p_id and o.status='sending'$$;
create function public.eps_mailer_tick()returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare before bigint;r record;begin
 select count(*)into before from eps.user_notifications where kind='access_ending';
 for r in select * from eps.guest_membership_endings()loop
  perform eps.notify(r.principal_id,'access_ending',r.project_id,null,jsonb_build_object('role',r.role,'expires_at',r.expires_at),
   'ending:project:'||r.project_id||':'||r.principal_id||':'||extract(epoch from r.expires_at)::bigint);
 end loop;
 for r in select * from eps.guest_grant_endings()loop
  perform eps.notify(r.principal_id,'access_ending',null,null,jsonb_build_object('role',r.role,'expires_at',r.expires_at,
    'scope',jsonb_build_object('type',r.scope_type,'id',r.scope_id,'name',r.scope_name),'scope_type',r.scope_type,'scope_name',r.scope_name),
   'ending:grant:'||r.grant_id||':'||extract(epoch from r.expires_at)::bigint);
 end loop;
 return jsonb_build_object('queued',(select count(*)from eps.user_notifications where kind='access_ending')-before);
end$$;

-- 3. Guest activity ---------------------------------------------------------------------------------------------------------
create table eps.access_activity(
 id uuid primary key default gen_random_uuid(),
 principal_id uuid not null references auth.users(id)on delete cascade,
 kind text not null check(kind in('project_open')),
 project_id uuid references public.projects(id)on delete cascade,
 at timestamptz not null default clock_timestamp());
create index access_activity_principal_idx on eps.access_activity(principal_id,at desc);
alter table eps.access_activity enable row level security;alter table eps.access_activity force row level security;
revoke all on eps.access_activity from public,anon,authenticated,service_role;
grant select,insert on eps.access_activity to eps_member_owner;
create policy member_activity_all on eps.access_activity for all to eps_member_owner using(true)with check(true);

create function public.eps_note_project_open(p_project_id uuid)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare me uuid:=auth.uid();begin
 if me is null or coalesce(auth.jwt()->'is_anonymous','false'::jsonb)<>'false'::jsonb then perform eps.fail('AUTH_REQUIRED','Sign in to continue.',401);end if;
 if p_project_id is null or not eps.member_active(p_project_id)then perform eps.fail('RESOURCE_NOT_FOUND','Project not found.',404);end if;
 if eps.principal_kind(me)<>'external'or exists(select 1 from eps.access_activity a where a.principal_id=me and a.project_id=p_project_id
   and a.kind='project_open'and a.at>clock_timestamp()-interval'10 minutes')then return jsonb_build_object('recorded',false);end if;
 insert into eps.access_activity(principal_id,kind,project_id)values(me,'project_open',p_project_id);
 return jsonb_build_object('recorded',true);
end$$;

-- 4. Admin People page ------------------------------------------------------------------------------------------------------
create function eps.require_admin()returns void language plpgsql stable security definer set search_path=''as $$begin
 if auth.uid()is null or coalesce(auth.jwt()->'is_anonymous','false'::jsonb)<>'false'::jsonb then perform eps.fail('AUTH_REQUIRED','Sign in to continue.',401);end if;
 if not eps.viewer_is_admin()then perform eps.fail('ADMIN_REQUIRED','Only an admin can do this.',403);end if;end$$;

-- A person's folder and presentation access (eps_access_owner).
create function eps.person_grants(p_principal uuid)returns jsonb language sql stable security definer set search_path=''as $$
 select coalesce(jsonb_agg(jsonb_build_object('type',a.resource_type,'id',a.resource_id,
   'name',case a.resource_type when'folder'then(select g.name from eps.project_groups g where g.id=a.resource_id)else(select s.title from eps.presentation_series s where s.id=a.resource_id)end,
   'role',a.role,'source',a.origin,'expires_at',a.expires_at,
   'invited_by',case when a.invited_by is not null then jsonb_build_object('id',a.invited_by,'name',eps.member_name(a.invited_by))end,
   'is_owner',a.origin='owner')order by a.created_at),'[]'::jsonb)
 from eps.access_grants a where a.principal_id=p_principal and a.active and(a.expires_at is null or a.expires_at>now())$$;
-- Ends a person's folder and presentation access and their pending scope invitations.
create function eps.person_end_grants(p_principal uuid,p_actor uuid)returns integer language plpgsql volatile security definer set search_path=''as $$
declare n integer;address text:=(select lower(u.email)from eps.member_auth_users(array[p_principal])u);begin
 update eps.access_grants set active=false,revoked_at=clock_timestamp(),revoked_by=p_actor,row_version=row_version+1,updated_at=clock_timestamp()
  where principal_id=p_principal and active;
 get diagnostics n=row_count;
 update eps.scope_invitations set status='revoked',row_version=row_version+1,updated_at=clock_timestamp()where status='pending'and email=address;
 return n;
end$$;

create function eps.person_access(p_principal uuid)returns jsonb language sql stable security definer set search_path=''as $$
 select coalesce((select jsonb_agg(jsonb_build_object('type','project','id',p.id,'name',p.name,'role',m.role,'source',m.source,'expires_at',m.expires_at,
   'invited_by',case when m.invited_by is not null then jsonb_build_object('id',m.invited_by,'name',eps.member_name(m.invited_by))end,
   'is_owner',o.principal_id is not distinct from p_principal)order by p.name,p.id)
  from public.project_memberships m join public.projects p on p.id=m.project_id and p.archived_at is null left join eps.project_owners o on o.project_id=p.id
  where m.principal_id=p_principal and m.active and m.source<>'admin'and(m.expires_at is null or m.expires_at>now())),'[]'::jsonb)||eps.person_grants(p_principal)$$;

create function eps.person_row(p_id uuid,p_email text,p_name text,p_last timestamptz)returns jsonb language sql stable security definer set search_path=''as $$
 select jsonb_build_object('principal_id',p_id,'name',coalesce(p_name,p_email),'email',p_email,'kind',eps.principal_kind(p_id),'is_admin',eps.is_admin(p_id),
  'last_active_at',greatest(p_last,(select max(a.at)from eps.access_activity a where a.principal_id=p_id)),
  'project_count',(select count(*)from public.project_memberships m join public.projects p on p.id=m.project_id and p.archived_at is null
    where m.principal_id=p_id and m.active and m.source<>'admin'and(m.expires_at is null or m.expires_at>now())),
  'owned_count',(select count(*)from eps.project_owners o join public.projects p on p.id=o.project_id and p.archived_at is null where o.principal_id=p_id),
  'guest_ends_at',case when eps.principal_kind(p_id)='external'then(select min((x->>'expires_at')::timestamptz)from jsonb_array_elements(eps.person_access(p_id))x)end)$$;

create function public.eps_admin_list_people(p_options jsonb default'{}')returns jsonb language plpgsql stable security definer set search_path=''as $$
declare q text:='';kind_value text:='all';maximum integer:=50;skip integer:=0;rows jsonb;more boolean;begin
 perform eps.require_admin();
 perform eps.check_input(coalesce(p_options,'{}'),array['q','kind','cursor','limit']);
 if p_options?'q'then
  if jsonb_typeof(p_options->'q')is distinct from'string'or length(p_options->>'q')>200 then perform eps.fail('INVALID_REQUEST','Invalid search.',400);end if;
  q:=btrim(p_options->>'q');end if;
 if p_options?'kind'then kind_value:=p_options->>'kind';
  if jsonb_typeof(p_options->'kind')is distinct from'string'or kind_value not in('all','team','guest')then perform eps.fail('INVALID_REQUEST','Kind is all, team or guest.',400);end if;end if;
 if p_options?'cursor'and jsonb_typeof(p_options->'cursor')<>'null'then
  if jsonb_typeof(p_options->'cursor')<>'string'or(p_options->>'cursor')!~'^[1-9][0-9]{0,5}$'then perform eps.fail('INVALID_REQUEST','Invalid cursor.',400);end if;
  skip:=(p_options->>'cursor')::integer;end if;
 if p_options?'limit'then
  if jsonb_typeof(p_options->'limit')is distinct from'number'or(p_options->>'limit')!~'^[1-9][0-9]{0,2}$'or(p_options->>'limit')::integer>100 then perform eps.fail('INVALID_REQUEST','Invalid page size.',400);end if;
  maximum:=(p_options->>'limit')::integer;end if;
 select coalesce(jsonb_agg(eps.person_row(x.id,x.email,x.name,x.last_sign_in_at)order by x.n),'[]'::jsonb),count(*)>maximum into rows,more from(
  select d.*,row_number()over(order by lower(coalesce(d.name,d.email)),d.id)n from eps.people_directory()d
  where(q=''or(coalesce(d.name,'')||' '||d.email)ilike'%'||replace(replace(replace(q,'\','\\'),'%','\%'),'_','\_')||'%')
   and(kind_value='all'or eps.principal_kind(d.id)=case kind_value when'team'then'internal'else'external'end)
  order by n offset skip limit maximum+1)x;
 if more then rows:=rows-maximum;end if;
 return jsonb_build_object('data',rows,'page',jsonb_build_object('next_cursor',case when more then(skip+maximum)::text end));
end$$;

create function public.eps_admin_get_person(p_principal_id uuid)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare d record;begin
 perform eps.require_admin();
 select * into d from eps.people_directory()x where x.id=p_principal_id;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Person not found.',404);end if;
 return jsonb_build_object('person',eps.person_row(d.id,d.email,d.name,d.last_sign_in_at),'access',eps.person_access(d.id),
  'activity',coalesce((select jsonb_agg(jsonb_build_object('kind',a.kind,'at',a.at,'project',case when p.id is not null then jsonb_build_object('id',p.id,'name',p.name)end,
    'presentation',null)order by a.at desc)from(select * from eps.access_activity where principal_id=d.id order by at desc limit 50)a
   left join public.projects p on p.id=a.project_id),'[]'::jsonb));
end$$;

-- Moves every project a person owns to a team member (added as Manager when not one already).
create function eps.admin_move_owned(p_from uuid,p_to uuid)returns integer language plpgsql volatile security definer set search_path=''as $$
declare item record;moved integer:=0;begin
 for item in select o.* from eps.project_owners o where o.principal_id=p_from order by o.project_id for update loop
  insert into public.project_memberships(project_id,principal_id,role,can_write,active,expires_at,invited_by,source,updated_at)
   values(item.project_id,p_to,'manager',true,true,null,auth.uid(),'invitation',clock_timestamp())
   on conflict(project_id,principal_id)do update set role='manager',active=true,expires_at=null,
    source=case when public.project_memberships.source in('admin','folder','domain')then'invitation'else public.project_memberships.source end,
    row_version=public.project_memberships.row_version+1,updated_at=clock_timestamp();
  update eps.project_owners set principal_id=p_to,row_version=row_version+1,updated_at=clock_timestamp()where project_id=item.project_id;
  perform eps.notify(p_to,'ownership_transferred',item.project_id,auth.uid(),'{}','ownership:'||item.project_id||':'||p_to||':'||item.row_version);
  moved:=moved+1;
 end loop;
 return moved;
end$$;
create function eps.admin_transfer_target(p_target uuid,p_from uuid)returns void language plpgsql stable security definer set search_path=''as $$begin
 if p_target is null or p_target=p_from or eps.principal_kind(p_target)<>'internal'or not exists(select 1 from eps.people_directory()d where d.id=p_target)then
  perform eps.fail('OWNER_TARGET_INVALID','Choose an active team member to take the projects.',400);end if;end$$;

create function public.eps_admin_transfer_projects(p_principal_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare target uuid;payload jsonb;cached jsonb;begin
 perform eps.require_admin();
 perform eps.check_input(p_input,array['to_principal_id']);
 if jsonb_typeof(p_input->'to_principal_id')is distinct from'string'then perform eps.fail('INVALID_REQUEST','Name who takes the projects.',400);end if;
 target:=eps.input_uuid(p_input->>'to_principal_id');
 perform eps.member_require_key(p_idempotency_key);
 if not exists(select 1 from eps.people_directory()d where d.id=p_principal_id)then perform eps.fail('RESOURCE_NOT_FOUND','Person not found.',404);end if;
 perform eps.admin_transfer_target(target,p_principal_id);
 payload:=jsonb_build_object('principal_id',p_principal_id,'input',p_input);
 cached:=eps.idempotency_begin('project_member.admin_transfer',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 return eps.finish_mutation('project_member.admin_transfer',p_idempotency_key,payload,jsonb_build_object('moved',eps.admin_move_owned(p_principal_id,target)),p_principal_id);
end$$;

create function public.eps_admin_remove_person(p_principal_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare target uuid;payload jsonb;cached jsonb;moved integer:=0;ended integer;grants integer;address text;begin
 perform eps.require_admin();
 perform eps.check_input(coalesce(p_input,'{}'),array['transfer_to']);
 if p_input?'transfer_to'and jsonb_typeof(p_input->'transfer_to')<>'null'then
  if jsonb_typeof(p_input->'transfer_to')<>'string'then perform eps.fail('INVALID_REQUEST','Name who takes the projects.',400);end if;
  target:=eps.input_uuid(p_input->>'transfer_to');end if;
 perform eps.member_require_key(p_idempotency_key);
 select d.email into address from eps.people_directory()d where d.id=p_principal_id;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Person not found.',404);end if;
 if p_principal_id=auth.uid()or eps.is_admin(p_principal_id)then perform eps.fail('ADMIN_TARGET_FORBIDDEN','Admins cannot be removed here.',403);end if;
 payload:=jsonb_build_object('principal_id',p_principal_id,'input',coalesce(p_input,'{}'));
 cached:=eps.idempotency_begin('project_member.admin_remove',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 if exists(select 1 from eps.project_owners o where o.principal_id=p_principal_id)then
  if target is null then perform eps.fail('TRANSFER_TARGET_REQUIRED','This person owns projects. Choose who takes them first.',409);end if;
  perform eps.admin_transfer_target(target,p_principal_id);
  moved:=eps.admin_move_owned(p_principal_id,target);
 end if;
 update public.project_memberships set active=false,row_version=row_version+1,updated_at=clock_timestamp()where principal_id=p_principal_id and active;
 get diagnostics ended=row_count;
 update eps.project_invitations set status='revoked',row_version=row_version+1,updated_at=clock_timestamp()where status='pending'and email=address;
 grants:=eps.person_end_grants(p_principal_id,auth.uid());
 return eps.finish_mutation('project_member.admin_remove',p_idempotency_key,payload,
  jsonb_build_object('moved',moved,'ended_projects',ended,'ended_grants',grants),p_principal_id);
end$$;

create function public.eps_admin_list_guests(p_options jsonb default'{}')returns jsonb language plpgsql stable security definer set search_path=''as $$
declare maximum integer:=50;skip integer:=0;rows jsonb;more boolean;begin
 perform eps.require_admin();
 perform eps.check_input(coalesce(p_options,'{}'),array['cursor','limit']);
 if p_options?'cursor'and jsonb_typeof(p_options->'cursor')<>'null'then
  if jsonb_typeof(p_options->'cursor')<>'string'or(p_options->>'cursor')!~'^[1-9][0-9]{0,5}$'then perform eps.fail('INVALID_REQUEST','Invalid cursor.',400);end if;
  skip:=(p_options->>'cursor')::integer;end if;
 if p_options?'limit'then
  if jsonb_typeof(p_options->'limit')is distinct from'number'or(p_options->>'limit')!~'^[1-9][0-9]{0,2}$'or(p_options->>'limit')::integer>100 then perform eps.fail('INVALID_REQUEST','Invalid page size.',400);end if;
  maximum:=(p_options->>'limit')::integer;end if;
 select coalesce(jsonb_agg(jsonb_build_object('principal_id',x.id,'name',coalesce(x.name,x.email),'email',x.email,
   'last_active_at',greatest(x.last_sign_in_at,x.opened),'access',x.access,'last_opened_at',x.opened)order by x.n),'[]'::jsonb),count(*)>maximum into rows,more from(
  select y.*,row_number()over(order by lower(coalesce(y.name,y.email)),y.id)n from(
   select d.*,eps.person_access(d.id)access,(select max(a.at)from eps.access_activity a where a.principal_id=d.id)opened
   from eps.people_directory()d where eps.principal_kind(d.id)='external')y where jsonb_array_length(y.access)>0
  order by n offset skip limit maximum+1)x;
 if more then rows:=rows-maximum;end if;
 return jsonb_build_object('data',rows,'page',jsonb_build_object('next_cursor',case when more then(skip+maximum)::text end));
end$$;

-- 5. Projects created with their people ---------------------------------------------------------------------------------------
alter table eps.audit_events add column on_behalf_of uuid references auth.users(id)on delete set null;
create function eps.audit_on_behalf(p_project uuid,p_owner uuid)returns void language sql volatile security definer set search_path=''as $$
 update eps.audit_events set on_behalf_of=p_owner where id=(select a.id from eps.audit_events a where a.action='create_project'and a.resource_id=p_project
  and a.principal_id=auth.uid()order by a.created_at desc limit 1)$$;
revoke all on function eps.audit_on_behalf(uuid,uuid)from public,anon,authenticated,service_role;
grant execute on function eps.audit_on_behalf(uuid,uuid)to eps_member_owner;
grant execute on function public.eps_create_project(jsonb,text),public.eps_get_project(uuid)to eps_member_owner;
-- The owner row of a project made for someone else (the only creator rows this role writes).
create policy c25c_member_creator_insert on public.project_memberships for insert to eps_member_owner with check(source='creator'and active and role='manager');
create policy c25c_member_audit on eps.audit_events for insert to eps_member_owner
 with check(principal_id=auth.uid()and action in('project_member.create_with_people','project_member.admin_transfer','project_member.admin_remove'));

create function public.eps_create_project_with_people(p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare me uuid:=auth.uid();my_email text;owner_email text;owner_id uuid;payload jsonb;cached jsonb;created jsonb;pid uuid;member jsonb;i integer:=0;
 answer jsonb;people jsonb:='[]'::jsonb;base text;seen text[]:=array[]::text[];address text;begin
 perform eps.require_capability('projects.read');perform eps.require_capability('projects.write');
 perform eps.check_input(p_input,array['name','presentation_type','client_id','owner_email','members']);
 if p_input?'members'and(jsonb_typeof(p_input->'members')is distinct from'array'or jsonb_array_length(p_input->'members')>20)then
  perform eps.fail('INVALID_REQUEST','Send up to 20 people.',400);end if;
 for member in select x from jsonb_array_elements(coalesce(p_input->'members','[]'))x loop
  if jsonb_typeof(member)<>'object'or jsonb_typeof(member->'email')is distinct from'string'then perform eps.fail('INVALID_REQUEST','Each person needs an email.',400);end if;
  perform eps.check_input(member,array['email','role','access_expires_at','token_digest']);
 end loop;
 perform eps.member_require_key(p_idempotency_key);
 my_email:=eps.member_confirmed_email(me);
 if p_input?'owner_email'and jsonb_typeof(p_input->'owner_email')<>'null'then
  if jsonb_typeof(p_input->'owner_email')<>'string'then perform eps.fail('INVALID_REQUEST','The owner email is invalid.',400);end if;
  owner_email:=lower(btrim(p_input->>'owner_email'));
  if owner_email is distinct from my_email and not eps.viewer_is_admin()then
   perform eps.fail('NOT_ALLOWED','Only an admin can create a project for someone else.',403);end if;
  owner_id:=eps.team_account(owner_email);
  if owner_id is null then perform eps.fail('OWNER_NOT_FOUND','No team account uses that email.',404);end if;
 else owner_id:=me;owner_email:=my_email;end if;
 payload:=jsonb_build_object('input',p_input);
 cached:=eps.idempotency_begin('project_member.create_with_people',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 base:='cwp:'||md5(p_idempotency_key);
 created:=public.eps_create_project(jsonb_strip_nulls(jsonb_build_object('name',p_input->'name','presentation_type',p_input->'presentation_type','client_id',p_input->'client_id')),base||':project');
 pid:=eps.input_uuid(created->>'id');
 if owner_id<>me then
  -- Created for someone else: they become owner and creator; the admin caller keeps only the hidden admin row.
  insert into public.project_memberships(project_id,principal_id,role,can_write,active,expires_at,invited_by,source,updated_at)
   values(pid,owner_id,'manager',true,true,null,me,'creator',clock_timestamp())
   on conflict(project_id,principal_id)do update set role='manager',active=true,expires_at=null,source='creator',
    row_version=public.project_memberships.row_version+1,updated_at=clock_timestamp();
  update public.project_memberships set source='admin',row_version=row_version+1,updated_at=clock_timestamp()where project_id=pid and principal_id=me;
  insert into eps.project_owners(project_id,principal_id)values(pid,owner_id)
   on conflict(project_id)do update set principal_id=excluded.principal_id,row_version=eps.project_owners.row_version+1,updated_at=clock_timestamp();
  perform eps.audit_on_behalf(pid,owner_id);
  perform eps.notify(owner_id,'access_added',pid,me,jsonb_build_object('role','manager'),'access_added:created:'||pid);
 end if;
 seen:=array[owner_email];
 for member in select x from jsonb_array_elements(coalesce(p_input->'members','[]'))x loop
  i:=i+1;address:=lower(btrim(member->>'email'));
  if address=any(seen)then continue;end if;
  seen:=seen||address;
  -- Team accounts are added at once and need no link; a guest needs the digest of the link the server layer emails.
  if not member?'token_digest'then
   if eps.team_account(address)is null then perform eps.fail('INVALID_REQUEST','A guest needs an invite link (token_digest).',400);end if;
   member:=member||jsonb_build_object('token_digest',md5(random()::text||clock_timestamp()::text)||md5(gen_random_uuid()::text));
  end if;
  answer:=public.eps_invite_to_project(pid,member||jsonb_build_object('email',address),base||':m'||i);
  people:=people||jsonb_build_array(jsonb_build_object('email',address,
   'delivery',coalesce(answer->>'delivery',case when answer->>'status'='accepted'then'added'else'link'end),'invitation_id',answer->'id'));
 end loop;
 return eps.finish_mutation('project_member.create_with_people',p_idempotency_key,payload,public.eps_get_project(pid)||jsonb_build_object('people',people),pid);
end$$;

-- Owners and grants ---------------------------------------------------------------------------------------------------------
do $c25c_owner$declare f text;r text;begin
 foreach f in array array['public.eps_list_my_notifications(jsonb)','public.eps_mark_notifications_read(jsonb)',
  'public.eps_mailer_claim(integer)','public.eps_mailer_finish(uuid,boolean,text)','public.eps_mailer_tick()']loop
  execute format('alter function %s owner to eps_notice_owner',f);end loop;
 -- The sign-in check reads auth.*, which eps_notice_owner cannot.
 alter function eps.notice_signed_in()owner to eps_member_owner;
 foreach f in array array['eps.guest_membership_endings()','eps.require_admin()','eps.person_access(uuid)','eps.person_row(uuid,text,text,timestamptz)',
  'eps.admin_move_owned(uuid,uuid)','eps.admin_transfer_target(uuid,uuid)','public.eps_note_project_open(uuid)','public.eps_admin_list_people(jsonb)',
  'public.eps_admin_get_person(uuid)','public.eps_admin_transfer_projects(uuid,jsonb,text)','public.eps_admin_remove_person(uuid,jsonb,text)',
  'public.eps_admin_list_guests(jsonb)','public.eps_create_project_with_people(jsonb,text)']loop
  execute format('alter function %s owner to eps_member_owner',f);end loop;
 foreach f in array array['eps.guest_grant_endings()','eps.person_grants(uuid)','eps.person_end_grants(uuid,uuid)']loop
  execute format('alter function %s owner to eps_access_owner',f);end loop;
 foreach f in array array['eps.notice_signed_in()','public.eps_list_my_notifications(jsonb)','public.eps_mark_notifications_read(jsonb)',
  'public.eps_mailer_claim(integer)','public.eps_mailer_finish(uuid,boolean,text)','public.eps_mailer_tick()','eps.guest_membership_endings()',
  'eps.require_admin()','eps.person_access(uuid)','eps.person_row(uuid,text,text,timestamptz)','eps.admin_move_owned(uuid,uuid)',
  'eps.admin_transfer_target(uuid,uuid)','public.eps_note_project_open(uuid)','public.eps_admin_list_people(jsonb)','public.eps_admin_get_person(uuid)',
  'public.eps_admin_transfer_projects(uuid,jsonb,text)','public.eps_admin_remove_person(uuid,jsonb,text)','public.eps_admin_list_guests(jsonb)',
  'public.eps_create_project_with_people(jsonb,text)','eps.guest_grant_endings()','eps.person_grants(uuid)','eps.person_end_grants(uuid,uuid)']loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f);end loop;
 foreach f in array array['public.eps_list_my_notifications(jsonb)','public.eps_mark_notifications_read(jsonb)','public.eps_note_project_open(uuid)',
  'public.eps_admin_list_people(jsonb)','public.eps_admin_get_person(uuid)','public.eps_admin_transfer_projects(uuid,jsonb,text)',
  'public.eps_admin_remove_person(uuid,jsonb,text)','public.eps_admin_list_guests(jsonb)','public.eps_create_project_with_people(jsonb,text)']loop
  execute format('grant execute on function %s to authenticated',f);end loop;
 foreach f in array array['public.eps_mailer_claim(integer)','public.eps_mailer_finish(uuid,boolean,text)','public.eps_mailer_tick()']loop
  execute format('grant execute on function %s to eps_mailer',f);end loop;
end$c25c_owner$;
grant execute on function eps.guest_membership_endings(),eps.guest_grant_endings(),eps.notice_signed_in()to eps_notice_owner;
grant execute on function eps.person_grants(uuid),eps.person_end_grants(uuid,uuid)to eps_member_owner;
grant execute on function eps.is_admin(uuid)to eps_member_owner;
grant select(id,title)on eps.presentation_series to eps_access_owner;

revoke create on schema eps,public from eps_notice_owner,eps_member_owner,eps_access_owner;

-- Read-back -----------------------------------------------------------------------------------------------------------------
do $c25c_check$
declare f record;begin
 for f in select p.oid::regprocedure fn from pg_proc p where p.proname in('people_directory','notice_signed_in','guest_membership_endings','guest_grant_endings',
   'require_admin','person_grants','person_end_grants','person_access','person_row','admin_move_owned','admin_transfer_target','audit_on_behalf')
   and p.pronamespace='eps'::regnamespace loop
  if has_function_privilege('public',f.fn,'EXECUTE')or has_function_privilege('authenticated',f.fn,'EXECUTE')then raise exception'C25C_CHECK grant %',f.fn;end if;
 end loop;
 if has_function_privilege('authenticated','public.eps_mailer_claim(integer)','EXECUTE')or has_function_privilege('anon','public.eps_admin_list_people(jsonb)','EXECUTE')
  or not has_function_privilege('eps_mailer','public.eps_mailer_tick()','EXECUTE')then raise exception'C25C_CHECK mailer';end if;
 if exists(select 1 from pg_roles where rolname='eps_mailer'and(rolsuper or rolcreaterole or rolcreatedb or rolbypassrls))then raise exception'C25C_CHECK role';end if;
end$c25c_check$;

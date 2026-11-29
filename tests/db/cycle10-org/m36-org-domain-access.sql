-- m36: confirmed @everyone.film addresses are enrolled automatically; nothing else is. Synthetic metadata only.
-- Runs as supabase_admin after m36; rolls back.
begin;
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz,add column if not exists email_confirmed_at timestamptz;

-- Synthetic projects/client present before anyone signs up.
insert into public.clients(id,name) values('c3600000-0000-4000-8000-00000000c100','M36 client');
insert into public.projects(id,name,client_id) values('c3600000-0000-4000-8000-00000000c001','M36 project one','c3600000-0000-4000-8000-00000000c100'),
 ('c3600000-0000-4000-8000-00000000c002','M36 project two',null);

create function pg_temp.caps(p uuid) returns text[] language sql as $$
 select coalesce(array_agg(capability order by capability) filter (where active),'{}') from public.app_capability_grants where principal_id=p $$;
create function pg_temp.pm(p uuid) returns bigint language sql as $$
 select count(*) from public.project_memberships where principal_id=p and active and can_write
  and project_id in ('c3600000-0000-4000-8000-00000000c001','c3600000-0000-4000-8000-00000000c002') $$;
create function pg_temp.check(ok boolean,name text) returns void language plpgsql as $$
 begin if ok is not true then raise exception 'M36_CHECK_FAILED %',name;end if;end $$;

-- Sign-ups arrive through Supabase Auth's own role, as on the hosted project.
set local role supabase_auth_admin;
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at) values
 ('c3600000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','staff.one@everyone.film',null),
 ('c3600000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','Staff.Two@Everyone.Film',now()),
 ('c3600000-0000-4000-8000-0000000000b1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','outsider@gmail.com',now()),
 ('c3600000-0000-4000-8000-0000000000b2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','spoof@everyone.film.evil.example',now()),
 ('c3600000-0000-4000-8000-0000000000b3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','sub@mail.everyone.film',now()),
 ('c3600000-0000-4000-8000-0000000000b4','00000000-0000-0000-0000-000000000000','authenticated','authenticated','two@at@everyone.film',now());
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,is_anonymous) values
 ('c3600000-0000-4000-8000-0000000000b5','00000000-0000-0000-0000-000000000000','authenticated','authenticated','anon@everyone.film',now(),true);
reset role;
set constraints all immediate; set constraints all deferred;

select pg_temp.check(pg_temp.caps('c3600000-0000-4000-8000-0000000000a1')='{}' and pg_temp.pm('c3600000-0000-4000-8000-0000000000a1')=0,'unconfirmed_waits');
select pg_temp.check(pg_temp.caps('c3600000-0000-4000-8000-0000000000a2')=array['cast.read','cast.review','cast.upload','cast.write','operations.retry','presentations.generate',
 'projects.read','projects.write','review_links.manage','workspaces.read','workspaces.write'],'confirmed_enrolled_with_owner_set');
select pg_temp.check(not ('settings.manage'=any(pg_temp.caps('c3600000-0000-4000-8000-0000000000a2'))),'no_settings');
select pg_temp.check(pg_temp.pm('c3600000-0000-4000-8000-0000000000a2')=2
 and exists(select 1 from public.client_memberships where principal_id='c3600000-0000-4000-8000-0000000000a2' and client_id='c3600000-0000-4000-8000-00000000c100' and can_write),'all_projects_and_clients');
select pg_temp.check((select bool_and(pg_temp.caps(id)='{}' and pg_temp.pm(id)=0) from auth.users where id::text like 'c3600000-0000-4000-8000-0000000000b%'),'other_domains_spoofs_subdomains_anon_refused');

-- The email link confirms the first address: enrolment happens then.
set local role supabase_auth_admin;
update auth.users set email_confirmed_at=now() where id='c3600000-0000-4000-8000-0000000000a1';
reset role;
select pg_temp.check(cardinality(pg_temp.caps('c3600000-0000-4000-8000-0000000000a1'))=11 and pg_temp.pm('c3600000-0000-4000-8000-0000000000a1')=2,'enrolled_on_confirmation');

-- A person who already had grants keeps them exactly; a revoked grant is not reactivated.
insert into auth.users(id,instance_id,aud,role,email) values('c3600000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','producer@everyone.film');
insert into public.app_capability_grants(principal_id,capability,active) values('c3600000-0000-4000-8000-0000000000a3','settings.manage',true),('c3600000-0000-4000-8000-0000000000a3','cast.review',false);
insert into public.project_memberships(project_id,principal_id,can_write,active) values('c3600000-0000-4000-8000-00000000c001','c3600000-0000-4000-8000-0000000000a3',false,true);
update auth.users set email_confirmed_at=now() where id='c3600000-0000-4000-8000-0000000000a3';
select pg_temp.check('settings.manage'=any(pg_temp.caps('c3600000-0000-4000-8000-0000000000a3'))
 and not ('cast.review'=any(pg_temp.caps('c3600000-0000-4000-8000-0000000000a3')))
 and not (select can_write from public.project_memberships where principal_id='c3600000-0000-4000-8000-0000000000a3' and project_id='c3600000-0000-4000-8000-00000000c001')
 and not exists(select 1 from eps.org_members where principal_id='c3600000-0000-4000-8000-0000000000a3' and 'cast.review'=any(capabilities_granted)),'existing_rows_untouched');

-- Enrolment is idempotent: repeat confirmations add nothing.
update auth.users set email_confirmed_at=now() where id='c3600000-0000-4000-8000-0000000000a2';
select pg_temp.check((select count(*) from public.app_capability_grants where principal_id='c3600000-0000-4000-8000-0000000000a2')=11,'idempotent');

-- As the enrolled person, the app's own checks admit them.
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"c3600000-0000-4000-8000-0000000000a2","role":"authenticated","is_anonymous":false}',true),set_config('request.jwt.claim.sub','c3600000-0000-4000-8000-0000000000a2',true);
select pg_temp.check(eps.project_access('c3600000-0000-4000-8000-00000000c001',true) and not eps.has_capability('settings.manage'),'app_access');
select pg_temp.check((select count(*) from eps.org_members)=1,'sees_only_own_enrolment');
-- A project created by one member reaches every other member, and the creator's own membership still succeeds.
select public.eps_create_project('{"name":"M36 new project","presentation_type":"casting"}','m36-create-project-0001');
reset role;
set constraints all immediate; set constraints all deferred; -- what commit does: the deferred join runs after the creator's own membership
select pg_temp.check((select count(*) from public.project_memberships m join public.projects p on p.id=m.project_id where p.name='M36 new project' and m.can_write
 and m.principal_id in ('c3600000-0000-4000-8000-0000000000a1','c3600000-0000-4000-8000-0000000000a2','c3600000-0000-4000-8000-0000000000a3'))=3
 and not exists(select 1 from public.project_memberships m join public.projects p on p.id=m.project_id where p.name='M36 new project' and m.principal_id='c3600000-0000-4000-8000-0000000000b1'),'new_project_reaches_members');

-- Unprivileged roles cannot call enrolment directly.
select pg_temp.check(not has_function_privilege('authenticated','eps.org_sync_member(uuid,text,timestamptz,boolean,timestamptz,timestamptz)','EXECUTE')
 and not has_function_privilege('anon','eps.org_sync_member(uuid,text,timestamptz,boolean,timestamptz,timestamptz)','EXECUTE')
 and not has_table_privilege('authenticated','eps.org_domain_access','SELECT'),'privileges');

-- Moving the confirmed address off the domain ends enrolment and removes only what enrolment granted.
update auth.users set email='staff.one@gmail.com' where id='c3600000-0000-4000-8000-0000000000a1';
update auth.users set email='producer@gmail.com' where id='c3600000-0000-4000-8000-0000000000a3';
select pg_temp.check(pg_temp.caps('c3600000-0000-4000-8000-0000000000a1')='{}' and pg_temp.caps('c3600000-0000-4000-8000-0000000000a3')=array['settings.manage']
 and (select bool_and(not active and ended_reason='email_left_domain') from eps.org_members where principal_id in ('c3600000-0000-4000-8000-0000000000a1','c3600000-0000-4000-8000-0000000000a3')),'left_domain_ends');
-- Coming back does not silently reactivate an ended enrolment.
update auth.users set email='staff.one@everyone.film' where id='c3600000-0000-4000-8000-0000000000a1';
select pg_temp.check(pg_temp.caps('c3600000-0000-4000-8000-0000000000a1')='{}','ended_not_reactivated');
-- Ended members do not join later projects.
insert into public.projects(id,name) values('c3600000-0000-4000-8000-00000000c003','M36 later project');
set constraints all immediate; set constraints all deferred;
select pg_temp.check(not exists(select 1 from public.project_memberships where project_id='c3600000-0000-4000-8000-00000000c003' and principal_id='c3600000-0000-4000-8000-0000000000a1')
 and exists(select 1 from public.project_memberships where project_id='c3600000-0000-4000-8000-00000000c003' and principal_id='c3600000-0000-4000-8000-0000000000a2'),'ended_skip_later_projects');

select json_build_object('result','passed','file','m36-org-domain-access','checks',json_build_array('unconfirmed_waits','confirmed_enrolled_with_owner_set','no_settings',
 'all_projects_and_clients','other_domains_spoofs_subdomains_anon_refused','enrolled_on_confirmation','existing_rows_untouched','idempotent','app_access',
 'sees_only_own_enrolment','new_project_reaches_members','privileges','left_domain_ends','ended_not_reactivated','ended_skip_later_projects'))::text;
rollback;

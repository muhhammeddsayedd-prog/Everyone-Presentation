-- m53 project teams and view-only person profiles. Team = creator + invited + legacy members (domain enrolments left
-- out), creator first, only projects the caller is an active member of, expired/inactive memberships and archived
-- projects left out, 1..100 ids. Person profiles: self, shared project or both org members; others get PERSON_NOT_FOUND;
-- prefill from sign-in before the first save; contacts included; photo read; capability; no direct access for clients.
-- Synthetic users only. Runs as supabase_admin on the disposable replica after m53; one transaction, rolled back; the
-- last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table m53_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M53_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m53_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.err(p_user uuid,p_sql text) returns text language plpgsql as $$begin perform pg_temp.as_user(p_user,p_sql);return 'none';
 exception when others then execute 'reset role';return sqlerrm;end$$;

-- a1 creator (org member, Google picture), a2 invited guest (own photo), a3 domain-only org member, a4 legacy member,
-- a5 outsider guest (no shared project), a6 expired invitee, a7 member without projects.read.
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email,raw_user_meta_data,raw_app_meta_data) values
 ('c53a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','Creator@Everyone.film',
  '{"full_name":"Synthetic Creator","picture":"https://lh3.googleusercontent.com/a/creator=s96-c"}','{"provider":"google"}'),
 ('c53a0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','guest@example.invalid','{"name":"Synthetic Guest"}','{}'),
 ('c53a0000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','domain@everyone.film','{"name":"Synthetic Domain"}','{}'),
 ('c53a0000-0000-4000-8000-0000000000a4','00000000-0000-0000-0000-000000000000','authenticated','authenticated','legacy.person@example.invalid','{}','{}'),
 ('c53a0000-0000-4000-8000-0000000000a5','00000000-0000-0000-0000-000000000000','authenticated','authenticated','outsider@example.invalid','{"name":"Synthetic Outsider"}','{}'),
 ('c53a0000-0000-4000-8000-0000000000a6','00000000-0000-0000-0000-000000000000','authenticated','authenticated','expired@example.invalid','{"name":"Synthetic Expired"}','{}'),
 ('c53a0000-0000-4000-8000-0000000000a7','00000000-0000-0000-0000-000000000000','authenticated','authenticated','nocap@example.invalid','{"name":"No Capability"}','{}'),
 ('c53a0000-0000-4000-8000-0000000000a8','00000000-0000-0000-0000-000000000000','authenticated','authenticated','colleague@everyone.film','{"name":"Synthetic Colleague"}','{}');
insert into public.app_capability_grants(principal_id,capability) select p::uuid,'projects.read' from unnest(array[
 'c53a0000-0000-4000-8000-0000000000a1','c53a0000-0000-4000-8000-0000000000a2','c53a0000-0000-4000-8000-0000000000a3','c53a0000-0000-4000-8000-0000000000a4',
 'c53a0000-0000-4000-8000-0000000000a5','c53a0000-0000-4000-8000-0000000000a6'])p;
insert into eps.org_members(principal_id,domain,capabilities_granted) values
 ('c53a0000-0000-4000-8000-0000000000a1','everyone.film','{}'),('c53a0000-0000-4000-8000-0000000000a3','everyone.film','{}'),
 ('c53a0000-0000-4000-8000-0000000000a8','everyone.film','{}');
insert into public.projects(id,name) values('c53b0000-0000-4000-8000-0000000000b1','M53 Main'),('c53b0000-0000-4000-8000-0000000000b2','M53 Solo'),
 ('c53b0000-0000-4000-8000-0000000000b3','M53 Outsider'),('c53b0000-0000-4000-8000-0000000000b4','M53 Archived');
update public.projects set archived_at=now() where id='c53b0000-0000-4000-8000-0000000000b4';
insert into public.project_memberships(project_id,principal_id,can_write,active,source,role,expires_at) values
 ('c53b0000-0000-4000-8000-0000000000b1','c53a0000-0000-4000-8000-0000000000a1',true,true,'creator','manager',null),
 ('c53b0000-0000-4000-8000-0000000000b1','c53a0000-0000-4000-8000-0000000000a2',true,true,'invitation','editor',null),
 ('c53b0000-0000-4000-8000-0000000000b1','c53a0000-0000-4000-8000-0000000000a3',true,true,'domain','editor',null),
 ('c53b0000-0000-4000-8000-0000000000b1','c53a0000-0000-4000-8000-0000000000a4',false,true,'legacy','viewer',null),
 ('c53b0000-0000-4000-8000-0000000000b1','c53a0000-0000-4000-8000-0000000000a6',false,true,'invitation','viewer',now()-interval'1 day'),
 ('c53b0000-0000-4000-8000-0000000000b2','c53a0000-0000-4000-8000-0000000000a1',true,true,'creator','manager',null),
 ('c53b0000-0000-4000-8000-0000000000b3','c53a0000-0000-4000-8000-0000000000a5',true,true,'creator','manager',null),
 ('c53b0000-0000-4000-8000-0000000000b4','c53a0000-0000-4000-8000-0000000000a1',true,true,'creator','manager',null),
 ('c53b0000-0000-4000-8000-0000000000b1','c53a0000-0000-4000-8000-0000000000a7',false,true,'invitation','viewer',null);
insert into eps.user_profiles(principal_id,display_name,full_name,job_title,phone,bio,photo_webp,photo_updated_at)
 values('c53a0000-0000-4000-8000-0000000000a2','Guesty','Synthetic Guest Person','Stylist','+20 100 000 0000','Hello','\x52494646000000005745425000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000'::bytea,'2026-12-06 10:00:00+00');
set local session_replication_role=origin;

do $t$declare cr uuid:='c53a0000-0000-4000-8000-0000000000a1';gu uuid:='c53a0000-0000-4000-8000-0000000000a2';dom uuid:='c53a0000-0000-4000-8000-0000000000a3';
 leg uuid:='c53a0000-0000-4000-8000-0000000000a4';outs uuid:='c53a0000-0000-4000-8000-0000000000a5';exp uuid:='c53a0000-0000-4000-8000-0000000000a6';
 nocap uuid:='c53a0000-0000-4000-8000-0000000000a7';
 main text:='c53b0000-0000-4000-8000-0000000000b1';solo text:='c53b0000-0000-4000-8000-0000000000b2';other text:='c53b0000-0000-4000-8000-0000000000b3';arch text:='c53b0000-0000-4000-8000-0000000000b4';
 r jsonb;t jsonb;e text;
begin
 r:=pg_temp.as_user(cr,format($$select public.eps_list_project_teams(array[%L,%L,%L,%L]::uuid[])$$,main,solo,other,arch));
 perform pg_temp.ok('only_member_projects',jsonb_array_length(r)=2 and r @> jsonb_build_array(jsonb_build_object('project_id',main),jsonb_build_object('project_id',solo)),r);
 t:=(select x from jsonb_array_elements(r)x where x->>'project_id'=main);
 perform pg_temp.ok('team_excludes_domain_expired',(t->>'total')::int=4 and not t->'members' @> jsonb_build_array(jsonb_build_object('principal_id',dom))
  and not t->'members' @> jsonb_build_array(jsonb_build_object('principal_id',exp)),t);
 perform pg_temp.ok('creator_first',t->'creator'->>'principal_id'=cr::text and t->'members'->0->>'principal_id'=cr::text and t->'creator'->>'name'='Synthetic Creator',t);
 perform pg_temp.ok('google_photo_version',(t->'creator'->>'has_photo')::boolean and t->'creator'->>'photo_version'='google',t);
 perform pg_temp.ok('own_photo_and_display_name',t->'members' @> jsonb_build_array(jsonb_build_object('principal_id',gu,'name','Guesty','has_photo',true,'photo_version','20261206100000000000')),t);
 perform pg_temp.ok('name_falls_back_to_email',t->'members' @> jsonb_build_array(jsonb_build_object('principal_id',leg,'name','legacy.person','has_photo',false)),t);
 t:=(select x from jsonb_array_elements(r)x where x->>'project_id'=solo);
 perform pg_temp.ok('solo_team',(t->>'total')::int=1 and jsonb_array_length(t->'members')=1,t);
 r:=pg_temp.as_user(outs,format($$select public.eps_list_project_teams(array[%L]::uuid[])$$,main));
 perform pg_temp.ok('outsider_sees_nothing',r='[]'::jsonb,r);
 r:=pg_temp.as_user(exp,format($$select public.eps_list_project_teams(array[%L]::uuid[])$$,main));
 perform pg_temp.ok('expired_member_sees_nothing',r='[]'::jsonb,r);
 e:=pg_temp.err(cr,$$select public.eps_list_project_teams(array[]::uuid[])$$);
 perform pg_temp.ok('empty_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(cr,$$select public.eps_list_project_teams(array(select gen_random_uuid() from generate_series(1,101)))$$);
 perform pg_temp.ok('over_100_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(nocap,format($$select public.eps_list_project_teams(array[%L]::uuid[])$$,main));
 perform pg_temp.ok('capability_required',e='CAPABILITY_REQUIRED',to_jsonb(e));

 r:=pg_temp.as_user(cr,format($$select public.eps_get_person_profile(%L)$$,gu));
 perform pg_temp.ok('shared_project_profile',r->>'display_name'='Guesty' and r->>'full_name'='Synthetic Guest Person' and r->>'job_title'='Stylist'
  and r->>'phone'='+20 100 000 0000' and r->>'email'='guest@example.invalid' and r->>'bio'='Hello' and (r->>'has_photo')::boolean
  and not (r->>'is_self')::boolean and r->'google_picture_url'='null'::jsonb,r);
 r:=pg_temp.as_user(gu,format($$select public.eps_get_person_profile(%L)$$,cr));
 perform pg_temp.ok('prefill_from_sign_in',r->>'display_name'='Synthetic Creator' and r->>'email'='creator@everyone.film' and r->'job_title'='null'::jsonb
  and r->>'google_picture_url'='https://lh3.googleusercontent.com/a/creator=s96-c' and r->>'photo_version'='google',r);
 r:=pg_temp.as_user(gu,format($$select public.eps_get_person_profile(%L)$$,gu));
 perform pg_temp.ok('self_profile',(r->>'is_self')::boolean,r);
 r:=pg_temp.as_user(gu,format($$select public.eps_get_person_profile(%L)$$,dom));
 perform pg_temp.ok('domain_member_visible_through_project',r->>'display_name'='Synthetic Domain',r);
 -- Both org members, no shared project.
 r:=pg_temp.as_user(dom,$$select public.eps_get_person_profile('c53a0000-0000-4000-8000-0000000000a8')$$);
 perform pg_temp.ok('org_members_see_each_other',r->>'display_name'='Synthetic Colleague',r);
 e:=pg_temp.err(gu,$$select public.eps_get_person_profile('c53a0000-0000-4000-8000-0000000000a8')$$);
 perform pg_temp.ok('guest_cannot_browse_org',e='PERSON_NOT_FOUND',to_jsonb(e));
 e:=pg_temp.err(outs,format($$select public.eps_get_person_profile(%L)$$,cr));
 perform pg_temp.ok('outsider_refused',e='PERSON_NOT_FOUND',to_jsonb(e));
 e:=pg_temp.err(cr,format($$select public.eps_get_person_profile(%L)$$,outs));
 perform pg_temp.ok('no_shared_project_refused',e='PERSON_NOT_FOUND',to_jsonb(e));
 e:=pg_temp.err(exp,format($$select public.eps_get_person_profile(%L)$$,gu));
 perform pg_temp.ok('expired_membership_refused',e='PERSON_NOT_FOUND',to_jsonb(e));
 e:=pg_temp.err(cr,format($$select public.eps_get_person_profile(%L)$$,gen_random_uuid()));
 perform pg_temp.ok('unknown_refused',e='PERSON_NOT_FOUND',to_jsonb(e));

 r:=pg_temp.as_user(cr,format($$select public.eps_get_person_profile_photo(%L)$$,gu));
 perform pg_temp.ok('photo_read',r->>'image_base64' is not null and r->>'photo_updated_at' is not null,r);
 r:=pg_temp.as_user(gu,format($$select public.eps_get_person_profile_photo(%L)$$,cr));
 perform pg_temp.ok('no_own_photo_null',r is null,r);
 e:=pg_temp.err(outs,format($$select public.eps_get_person_profile_photo(%L)$$,gu));
 perform pg_temp.ok('photo_outsider_refused',e='PERSON_NOT_FOUND',to_jsonb(e));

 e:=pg_temp.err(cr,$$select to_jsonb(count(*)) from eps.user_profiles$$);
 perform pg_temp.ok('profiles_table_closed',e like 'permission denied%',to_jsonb(e));
 e:=pg_temp.err(cr,$$select to_jsonb(count(*)) from eps.team_auth_users(array[gen_random_uuid()])$$);
 perform pg_temp.ok('auth_lookup_closed',e like 'permission denied%',to_jsonb(e));
 e:=pg_temp.err(cr,$$select to_jsonb(eps.team_can_view(gen_random_uuid()))$$);
 perform pg_temp.ok('gate_closed',e like 'permission denied%',to_jsonb(e));
 perform pg_temp.ok('anon_closed',not has_function_privilege('anon','public.eps_list_project_teams(uuid[])','execute')
  and not has_function_privilege('anon','public.eps_get_person_profile(uuid)','execute') and not has_function_privilege('anon','public.eps_get_person_profile_photo(uuid)','execute'));
 perform pg_temp.ok('owner_role_isolated',(select not rolcanlogin and not rolbypassrls and not rolsuper from pg_roles where rolname='eps_team_view_owner'));
end$t$;

select jsonb_build_object('m53',(select jsonb_object_agg(key,true) from m53_result),'checks',(select count(*) from m53_result))::text;
rollback;

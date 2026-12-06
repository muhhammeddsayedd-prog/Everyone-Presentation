-- m54 project teams find the creator of older projects from the create_project audit event (kept only while still a
-- member); a creator membership wins; domain members who are not the creator stay out. Synthetic users only; rolled back.
\set ON_ERROR_STOP on
begin;
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table m54_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M54_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m54_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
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


set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email,raw_user_meta_data,raw_app_meta_data) values
 ('c54a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','old.creator@everyone.film','{"name":"Old Creator"}','{}'),
 ('c54a0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','colleague@everyone.film','{"name":"Domain Colleague"}','{}'),
 ('c54a0000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','gone@everyone.film','{"name":"Gone Creator"}','{}'),
 ('c54a0000-0000-4000-8000-0000000000a4','00000000-0000-0000-0000-000000000000','authenticated','authenticated','new.creator@everyone.film','{"name":"New Creator"}','{}');
insert into public.app_capability_grants(principal_id,capability) select p::uuid,'projects.read' from unnest(array['c54a0000-0000-4000-8000-0000000000a1','c54a0000-0000-4000-8000-0000000000a2'])p;
insert into eps.org_members(principal_id,domain,capabilities_granted) select p::uuid,'everyone.film','{}' from unnest(array['c54a0000-0000-4000-8000-0000000000a1','c54a0000-0000-4000-8000-0000000000a2','c54a0000-0000-4000-8000-0000000000a3','c54a0000-0000-4000-8000-0000000000a4'])p;
insert into public.projects(id,name) values('c54b0000-0000-4000-8000-0000000000b1','M54 Old'),('c54b0000-0000-4000-8000-0000000000b2','M54 Gone'),('c54b0000-0000-4000-8000-0000000000b3','M54 New');
insert into public.project_memberships(project_id,principal_id,can_write,active,source,role) values
 ('c54b0000-0000-4000-8000-0000000000b1','c54a0000-0000-4000-8000-0000000000a1',true,true,'domain','editor'),
 ('c54b0000-0000-4000-8000-0000000000b1','c54a0000-0000-4000-8000-0000000000a2',true,true,'domain','editor'),
 ('c54b0000-0000-4000-8000-0000000000b2','c54a0000-0000-4000-8000-0000000000a2',true,true,'domain','editor'),
 ('c54b0000-0000-4000-8000-0000000000b3','c54a0000-0000-4000-8000-0000000000a2',true,true,'domain','editor'),
 ('c54b0000-0000-4000-8000-0000000000b3','c54a0000-0000-4000-8000-0000000000a4',true,true,'creator','manager');
insert into eps.audit_events(principal_id,action,resource_id,created_at) values
 ('c54a0000-0000-4000-8000-0000000000a1','create_project','c54b0000-0000-4000-8000-0000000000b1','2026-11-01 10:00:00+00'),
 ('c54a0000-0000-4000-8000-0000000000a2','create_project','c54b0000-0000-4000-8000-0000000000b1','2026-11-02 10:00:00+00'),
 ('c54a0000-0000-4000-8000-0000000000a3','create_project','c54b0000-0000-4000-8000-0000000000b2','2026-11-01 10:00:00+00'),
 ('c54a0000-0000-4000-8000-0000000000a2','create_project','c54b0000-0000-4000-8000-0000000000b3','2026-11-01 10:00:00+00');
set local session_replication_role=origin;

do $t$declare me uuid:='c54a0000-0000-4000-8000-0000000000a2';r jsonb;t jsonb;e text;begin
 r:=pg_temp.as_user(me,$$select public.eps_list_project_teams(array['c54b0000-0000-4000-8000-0000000000b1','c54b0000-0000-4000-8000-0000000000b2','c54b0000-0000-4000-8000-0000000000b3']::uuid[])$$);
 perform pg_temp.ok('three_projects',jsonb_array_length(r)=3,r);
 t:=(select x from jsonb_array_elements(r)x where x->>'project_id'='c54b0000-0000-4000-8000-0000000000b1');
 perform pg_temp.ok('old_project_audit_creator',t->'creator'->>'name'='Old Creator' and (t->>'total')::int=1,t);
 t:=(select x from jsonb_array_elements(r)x where x->>'project_id'='c54b0000-0000-4000-8000-0000000000b2');
 perform pg_temp.ok('departed_creator_left_out',t->'creator'='null'::jsonb and (t->>'total')::int=0,t);
 t:=(select x from jsonb_array_elements(r)x where x->>'project_id'='c54b0000-0000-4000-8000-0000000000b3');
 perform pg_temp.ok('creator_membership_wins',t->'creator'->>'name'='New Creator' and (t->>'total')::int=1,t);
 e:=pg_temp.err(me,$$select to_jsonb(count(*)) from eps.audit_events$$);
 perform pg_temp.ok('audit_still_closed',e like 'permission denied%',to_jsonb(e));
 perform pg_temp.ok('owner_kept',(select pg_get_userbyid(proowner)='eps_team_view_owner' from pg_proc where oid='public.eps_list_project_teams(uuid[])'::regprocedure));
 perform pg_temp.ok('anon_closed',not has_function_privilege('anon','public.eps_list_project_teams(uuid[])','execute'));
end$t$;

select jsonb_build_object('m54',(select jsonb_object_agg(key,true) from m54_result),'checks',(select count(*) from m54_result))::text;
rollback;

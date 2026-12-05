-- m47b external library isolation and the client_access fix. An external (invited guest) sees only candidates in the
-- pools of their invited projects plus their own unpooled uploads, in every owner role (fail closed); library search,
-- facets, filter options, role fits, filter suggestions and adding from the library raise LIBRARY_UNAVAILABLE; expiry
-- removes even linked candidates; internal staff and no-user (system) contexts are unchanged; client names require a
-- client membership or a live project membership. Synthetic users only. Runs as supabase_admin on the disposable replica
-- after m47b; one transaction, rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
-- A cycle 12 client (m48 gives the cycle 12 response shapes only to clients declaring this contract).
select set_config('request.headers','{"x-eps-contract":"2026-12-cycle12"}',true);
set local search_path='';
create temp table m47b_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M47B_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m47b_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_role(p_role text,p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 if p_user is not null then
  perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
  perform set_config('request.jwt.claim.sub',p_user::text,true);
 else perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);end if;
 execute format('set local role %I',p_role);execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language sql as $$select pg_temp.as_role('authenticated',p_user,p_sql)$$;
create function pg_temp.err(p_user uuid,p_sql text) returns text language plpgsql as $$begin perform pg_temp.as_user(p_user,p_sql);return 'none';
 exception when others then execute 'reset role';return sqlerrm;end$$;
-- Labels of the synthetic candidates a role sees for a user (ids are read inside the role; eps_casting_owner reads ids only).
create function pg_temp.visible(p_role text,p_user uuid) returns text[] language plpgsql as $$declare ids jsonb;begin
 ids:=pg_temp.as_role(p_role,p_user,$q$select coalesce(jsonb_agg(id),'[]') from eps.candidates where id::text like 'c4610000-%'$q$);
 return array(select c.casting_id from eps.candidates c where c.id::text in(select jsonb_array_elements_text(ids))order by c.casting_id);
end$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at) values
 ('c46d0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m47b-staff@everyone.film',now()),
 ('c46d0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m47b-guest@example.invalid',now()),
 ('c46d0000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m47b-legacy@example.invalid',now());
insert into eps.org_members(principal_id,domain,capabilities_granted) values('c46d0000-0000-4000-8000-0000000000a1','everyone.film','{}');
insert into eps.external_principals(principal_id,first_invitation_id) values('c46d0000-0000-4000-8000-0000000000a2',gen_random_uuid());
insert into public.app_capability_grants(principal_id,capability) select u,c from
 (values('c46d0000-0000-4000-8000-0000000000a1'::uuid),('c46d0000-0000-4000-8000-0000000000a2'::uuid))v(u),unnest(eps.external_capabilities())c;
insert into public.app_capability_grants(principal_id,capability) values('c46d0000-0000-4000-8000-0000000000a3','projects.read');
insert into public.clients(id,name) values('c46e0000-0000-4000-8000-0000000000e1','M47B Client One'),('c46e0000-0000-4000-8000-0000000000e2','M47B Client Two');
insert into public.projects(id,name,client_id) values('c46f0000-0000-4000-8000-0000000000f1','M47B Guest Project','c46e0000-0000-4000-8000-0000000000e1'),
 ('c46f0000-0000-4000-8000-0000000000f2','M47B Staff Project','c46e0000-0000-4000-8000-0000000000e2');
insert into eps.workspaces(id,project_id) values('c4600000-0000-4000-8000-0000000000d1','c46f0000-0000-4000-8000-0000000000f1'),
 ('c4600000-0000-4000-8000-0000000000d2','c46f0000-0000-4000-8000-0000000000f2');
insert into public.project_memberships(project_id,principal_id,can_write,active,role,source) values
 ('c46f0000-0000-4000-8000-0000000000f1','c46d0000-0000-4000-8000-0000000000a1',true,true,'editor','domain'),
 ('c46f0000-0000-4000-8000-0000000000f2','c46d0000-0000-4000-8000-0000000000a1',true,true,'editor','domain'),
 ('c46f0000-0000-4000-8000-0000000000f1','c46d0000-0000-4000-8000-0000000000a2',true,true,'editor','invitation');
insert into eps.candidates(id,casting_id,facts,source_kind,created_by)
select ('c4610000-0000-4000-8000-00000000000'||n)::uuid,'M47B-'||label,jsonb_build_object('name','Synthetic '||label,'casting_id','M47B-'||label),'manual',
 case when label='OWN'then'c46d0000-0000-4000-8000-0000000000a2'::uuid else'c46d0000-0000-4000-8000-0000000000a1'::uuid end
from(values(1,'LINKED'),(2,'LIBRARY'),(3,'OWN'),(4,'STAFFPOOL'))v(n,label);
insert into eps.workspace_candidates(workspace_id,candidate_id) values
 ('c4600000-0000-4000-8000-0000000000d1','c4610000-0000-4000-8000-000000000001'),('c4600000-0000-4000-8000-0000000000d2','c4610000-0000-4000-8000-000000000004');
set local session_replication_role=origin;

do $t$declare staff uuid:='c46d0000-0000-4000-8000-0000000000a1';guest uuid:='c46d0000-0000-4000-8000-0000000000a2';legacy uuid:='c46d0000-0000-4000-8000-0000000000a3';
 ws uuid:='c4600000-0000-4000-8000-0000000000d1';linked uuid:='c4610000-0000-4000-8000-000000000001';library uuid:='c4610000-0000-4000-8000-000000000002';
 r jsonb;e text;v text[];bad jsonb;role_name text;
begin
 perform pg_temp.ok('kinds',eps.principal_kind(staff)='internal'and eps.principal_kind(guest)='external'and eps.principal_kind(legacy)='internal');

 -- Row visibility in every user-facing owner role.
 foreach role_name in array array['eps_cast_owner','eps_review_owner','eps_profile_owner','eps_appearance_owner','eps_merge_owner','eps_candidate_upload_owner','eps_casting_owner']loop
  v:=pg_temp.visible(role_name,guest);
  perform pg_temp.ok('guest_rows_'||role_name,not('M47B-LIBRARY'=any(v))and not('M47B-STAFFPOOL'=any(v))
   and(role_name='eps_casting_owner'or v@>array['M47B-LINKED']),to_jsonb(v));
 end loop;
 v:=pg_temp.visible('eps_cast_owner',guest);
 perform pg_temp.ok('guest_sees_linked_and_own',v=array['M47B-LINKED','M47B-OWN'],to_jsonb(v));
 v:=pg_temp.visible('eps_cast_owner',staff);
 perform pg_temp.ok('staff_sees_library',v=array['M47B-LIBRARY','M47B-LINKED','M47B-OWN','M47B-STAFFPOOL'],to_jsonb(v));
 v:=pg_temp.visible('eps_review_stage_owner',null);
 perform pg_temp.ok('system_context_unchanged',cardinality(v)=4,to_jsonb(v));

 -- Library operations fail closed for the guest, work for staff.
 e:=pg_temp.err(guest,$$select public.eps_search_candidates('{}')$$);perform pg_temp.ok('search_closed',e='LIBRARY_UNAVAILABLE',to_jsonb(e));
 e:=pg_temp.err(staff,$$select public.eps_search_candidates('{}')$$);perform pg_temp.ok('search_staff_open',e='none',to_jsonb(e));
 e:=pg_temp.err(guest,$$select public.eps_candidate_facets('{}')$$);perform pg_temp.ok('facets_closed',e='LIBRARY_UNAVAILABLE',to_jsonb(e));
 e:=pg_temp.err(guest,$$select public.eps_cast_filter_options()$$);perform pg_temp.ok('filter_options_closed',e='LIBRARY_UNAVAILABLE',to_jsonb(e));
 e:=pg_temp.err(guest,format($$select public.eps_candidate_role_fits(%L,jsonb_build_object('candidate_ids',jsonb_build_array(%L)))$$,gen_random_uuid(),linked));
 perform pg_temp.ok('role_fits_closed',e='LIBRARY_UNAVAILABLE',to_jsonb(e));
 e:=pg_temp.err(guest,format($$select public.eps_suggest_candidate_filters(%L)$$,gen_random_uuid()));perform pg_temp.ok('suggest_filters_closed',e='LIBRARY_UNAVAILABLE',to_jsonb(e));
 e:=pg_temp.err(guest,format($$select public.eps_add_workspace_candidate(%L,jsonb_build_object('candidate_id',%L),'m47b-key-add-000001')$$,ws,library));
 perform pg_temp.ok('add_from_library_closed',e='LIBRARY_UNAVAILABLE',to_jsonb(e));
 e:=pg_temp.err(guest,format($$select public.eps_get_candidate(%L)$$,library));perform pg_temp.ok('get_library_candidate_hidden',e='RESOURCE_NOT_FOUND',to_jsonb(e));
 e:=pg_temp.err(guest,format($$select public.eps_get_candidate_profile(%L)$$,library));perform pg_temp.ok('profile_library_hidden',e='RESOURCE_NOT_FOUND',to_jsonb(e));
 e:=pg_temp.err(guest,format($$select public.eps_get_candidate(%L)$$,linked));perform pg_temp.ok('get_linked_candidate',e='none',to_jsonb(e));

 -- Expiry ends even linked visibility.
 set local session_replication_role=replica;
 update public.project_memberships set expires_at=now()-interval'1 second' where principal_id=guest;
 set local session_replication_role=origin;
 v:=pg_temp.visible('eps_cast_owner',guest);
 perform pg_temp.ok('expired_guest_sees_only_own_upload',v=array['M47B-OWN'],to_jsonb(v));

 -- client_access: a live project membership or a client membership; the "any project" branch is gone.
 r:=pg_temp.as_user(guest,$$select coalesce(jsonb_agg(name order by name),'[]') from public.clients where name like 'M47B%'$$);
 perform pg_temp.ok('expired_guest_no_clients',r='[]'::jsonb,r);
 set local session_replication_role=replica;
 update public.project_memberships set expires_at=null where principal_id=guest;
 set local session_replication_role=origin;
 r:=pg_temp.as_user(guest,$$select coalesce(jsonb_agg(name order by name),'[]') from public.clients where name like 'M47B%'$$);
 perform pg_temp.ok('guest_sees_own_client',r='["M47B Client One"]'::jsonb,r);
 r:=pg_temp.as_user(legacy,$$select coalesce(jsonb_agg(name order by name),'[]') from public.clients where name like 'M47B%'$$);
 perform pg_temp.ok('no_membership_no_clients',r='[]'::jsonb,r);
 r:=pg_temp.as_user(staff,$$select coalesce(jsonb_agg(name order by name),'[]') from public.clients where name like 'M47B%'$$);
 perform pg_temp.ok('staff_project_clients',r='["M47B Client One","M47B Client Two"]'::jsonb,r);

 -- Scan: every candidate read policy outside the member owner carries the isolation predicate.
 select coalesce(jsonb_agg(c.relname||'.'||p.polname),'[]')into bad from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='eps'and p.polcmd in('r','*')and not('eps_member_owner'::regrole=any(p.polroles))
   and(c.relname in('candidates','candidate_media_frames')or(c.relname<>'workspace_candidates'and exists(select 1 from pg_attribute a where a.attrelid=c.oid and a.attname='candidate_id'and not a.attisdropped)))
   and coalesce(pg_get_expr(p.polqual,p.polrelid),'')not like'%viewer_is_internal%';
 perform pg_temp.ok('scan_candidate_policies',bad='[]'::jsonb,bad);
end$t$;

select jsonb_build_object('m47b',jsonb_object_agg(key,value order by key),'checks',count(*)) from m47b_result;
rollback;

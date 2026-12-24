-- c25b private group folders. A group is its creator's only; filing a project into a group needs manager rights on both
-- and merges the project's people into the group; ungrouping/archiving reverts; colour, pin, order and hide are personal;
-- only the owner (or an admin) archives a project for everyone; list filters and sorts. Synthetic users only.
-- Runs as postgres on the disposable replica after c25a and c25b; one transaction, rolled back; last line is one JSON result.
\set ON_ERROR_STOP on
begin;
select set_config('request.headers','{"x-eps-contract":"2026-12-cycle25"}',true);
set local search_path='';
create temp table c25_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C25B_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c25_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.err(p_user uuid,p_sql text) returns text language plpgsql as $$begin perform pg_temp.as_user(p_user,p_sql);return 'none';
 exception when others then execute 'reset role';perform set_config('request.jwt.claims','',true);return sqlerrm;end$$;
create function pg_temp.d(p_text text) returns text language sql as $$select encode(sha256(convert_to(p_text,'UTF8')),'hex')$$;
create function pg_temp.team(p_user uuid) returns void language sql as $$
 insert into eps.org_members(principal_id,domain,capabilities_granted) values(p_user,'everyone.film','{}');
 insert into public.app_capability_grants(principal_id,capability) select p_user,c from unnest(array['projects.read','projects.write',
  'workspaces.read','workspaces.write','cast.read','cast.upload','cast.write','cast.review','presentations.generate','review_links.manage','operations.retry'])c
  on conflict do nothing$$;
create function pg_temp.ids(p jsonb) returns text[] language sql as $$select coalesce(array_agg(x->>'id' order by n),'{}')from jsonb_array_elements(p->'data')with ordinality t(x,n)$$;

-- o and b own folders; c is on o's project; e is on b's project; a is a test admin.
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,raw_user_meta_data) values
 ('c25b0000-0000-4000-8000-0000000000b1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25b-olive@everyone.film',now(),'{"full_name":"Olive Owner"}'),
 ('c25b0000-0000-4000-8000-0000000000b2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25b-bea@everyone.film',now(),'{"full_name":"Bea Builder"}'),
 ('c25b0000-0000-4000-8000-0000000000b3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25b-cleo@everyone.film',now(),'{"full_name":"Cleo Colleague"}'),
 ('c25b0000-0000-4000-8000-0000000000b4','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25b-eli@everyone.film',now(),'{"full_name":"Eli Editor"}'),
 ('c25b0000-0000-4000-8000-0000000000b5','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c25b-admin@everyone.film',now(),'{"full_name":"Ada Admin"}');
select pg_temp.team(x) from unnest(array['c25b0000-0000-4000-8000-0000000000b1','c25b0000-0000-4000-8000-0000000000b2','c25b0000-0000-4000-8000-0000000000b3',
 'c25b0000-0000-4000-8000-0000000000b4','c25b0000-0000-4000-8000-0000000000b5']::uuid[])x;
insert into eps.org_admins(email,principal_id) values('c25b-admin@everyone.film','c25b0000-0000-4000-8000-0000000000b5');
insert into eps.app_settings(singleton) values(true) on conflict do nothing;
set local session_replication_role=origin;

do $t$declare o uuid:='c25b0000-0000-4000-8000-0000000000b1';b uuid:='c25b0000-0000-4000-8000-0000000000b2';c uuid:='c25b0000-0000-4000-8000-0000000000b3';
 e uuid:='c25b0000-0000-4000-8000-0000000000b4';a uuid:='c25b0000-0000-4000-8000-0000000000b5';
 p1 uuid;p2 uuid;p3 uuid;g1 uuid;g2 uuid;r jsonb;x text;v bigint;
begin
 -- Projects: p1 (o, with c as editor), p2 (b, with e as viewer), p3 (o alone).
 p1:=(pg_temp.as_user(o,$$select public.eps_create_project('{"name":"C25B Alpha","presentation_type":"casting"}','c25b-test-key-create-p1')$$)->>'id')::uuid;
 p2:=(pg_temp.as_user(b,$$select public.eps_create_project('{"name":"C25B Bravo","presentation_type":"casting"}','c25b-test-key-create-p2')$$)->>'id')::uuid;
 p3:=(pg_temp.as_user(o,$$select public.eps_create_project('{"name":"C25B Charlie","presentation_type":"casting"}','c25b-test-key-create-p3')$$)->>'id')::uuid;
 perform pg_temp.as_user(o,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','c25b-cleo@everyone.film','role','editor','token_digest',%L),'c25b-test-key-invite-c')$$,p1,pg_temp.d('b1')));
 perform pg_temp.as_user(b,format($$select public.eps_invite_to_project(%L,jsonb_build_object('email','c25b-eli@everyone.film','role','viewer','token_digest',%L),'c25b-test-key-invite-e')$$,p2,pg_temp.d('b2')));

 -- 1. A group is private to its creator (and admins).
 r:=pg_temp.as_user(o,$$select public.eps_create_project_group('{"name":"C25B Group O","color_key":"neutral"}','c25b-test-key-group-o')$$);
 g1:=(r->>'id')::uuid;
 perform pg_temp.ok('group_can_manage',(r->>'can_manage')::boolean,r);
 perform pg_temp.ok('group_owner_grant',exists(select 1 from eps.access_grants where resource_id=g1 and principal_id=o and role='manager'and origin='owner'and active));
 g2:=(pg_temp.as_user(b,$$select public.eps_create_project_group('{"name":"C25B Group B"}','c25b-test-key-group-b')$$)->>'id')::uuid;
 r:=pg_temp.as_user(c,$$select public.eps_list_project_groups('{}')$$);
 perform pg_temp.ok('group_hidden_from_others',not(pg_temp.ids(r)&&array[g1::text,g2::text]),r);
 r:=pg_temp.as_user(o,$$select public.eps_list_project_groups('{}')$$);
 perform pg_temp.ok('group_listed_to_owner',g1::text=any(pg_temp.ids(r))and not g2::text=any(pg_temp.ids(r)),r);
 r:=pg_temp.as_user(a,$$select public.eps_list_project_groups('{}')$$);
 perform pg_temp.ok('admin_lists_groups',pg_temp.ids(r)@>array[g1::text,g2::text],r);
 x:=pg_temp.err(c,format($$select public.eps_list_project_folders(jsonb_build_object('group_id',%L))$$,g1));
 perform pg_temp.ok('group_folder_list_404',x='RESOURCE_NOT_FOUND',to_jsonb(x));

 -- 2. Filing a project into a group needs manager rights on the project and the group.
 x:=pg_temp.err(c,format($$select public.eps_update_project_folder(%L,jsonb_build_object('row_version',0,'group_id',%L),'c25b-test-key-move-c')$$,p1,g1));
 perform pg_temp.ok('editor_cannot_group',x='PROJECT_MANAGER_REQUIRED',to_jsonb(x));
 x:=pg_temp.err(o,format($$select public.eps_update_project_folder(%L,jsonb_build_object('row_version',0,'group_id',%L),'c25b-test-key-move-foreign')$$,p1,g2));
 perform pg_temp.ok('foreign_group_404',x='RESOURCE_NOT_FOUND',to_jsonb(x));
 r:=pg_temp.as_user(o,format($$select public.eps_update_project_folder(%L,jsonb_build_object('row_version',0,'group_id',%L),'c25b-test-key-move-p1')$$,p1,g1));
 perform pg_temp.ok('grouped',r#>>'{folder,group_id}'=g1::text and r#>>'{folder,shared_row_version}'='1',r);
 perform pg_temp.ok('merge_grant',exists(select 1 from eps.access_grants where resource_id=g1 and principal_id=c and role='editor'and origin='merge'and merged_from_project=p1 and active));
 perform pg_temp.ok('owner_not_merged',not exists(select 1 from eps.access_grants where resource_id=g1 and principal_id=o and origin='merge'));
 r:=pg_temp.as_user(c,$$select public.eps_list_project_groups('{}')$$);
 perform pg_temp.ok('merged_sees_group',g1::text=any(pg_temp.ids(r)),r);
 r:=pg_temp.as_user(c,format($$select public.eps_list_project_groups('{}')$$));
 perform pg_temp.ok('merged_not_manager',not exists(select 1 from jsonb_array_elements(r->'data')j where j->>'id'=g1::text and(j->>'can_manage')::boolean),r);

 -- 3. Grouping folders: b's project joins o's group once o makes b a group manager; people merge both ways.
 x:=pg_temp.err(b,format($$select public.eps_update_project_folder(%L,jsonb_build_object('row_version',0,'group_id',%L),'c25b-test-key-move-p2-early')$$,p2,g1));
 perform pg_temp.ok('nonmember_group_404',x='RESOURCE_NOT_FOUND',to_jsonb(x));
 perform pg_temp.as_user(o,format($$select public.eps_invite_to_scope('folder',%L,jsonb_build_object('email','c25b-bea@everyone.film','role','manager','token_digest',%L),'c25b-test-key-scope-b')$$,g1,pg_temp.d('b3')));
 r:=pg_temp.as_user(b,format($$select public.eps_update_project_folder(%L,jsonb_build_object('row_version',0,'group_id',%L),'c25b-test-key-move-p2')$$,p2,g1));
 perform pg_temp.ok('second_grouped',r#>>'{folder,group_id}'=g1::text,r);
 perform pg_temp.ok('union_people',(select count(distinct principal_id)from eps.access_grants where resource_id=g1 and active)=4);
 perform pg_temp.ok('c_sees_p2',exists(select 1 from public.project_memberships where project_id=p2 and principal_id=c and active));
 perform pg_temp.ok('e_sees_p1_as_viewer',exists(select 1 from public.project_memberships where project_id=p1 and principal_id=e and active and role='viewer'));
 r:=pg_temp.as_user(e,format($$select public.eps_list_project_folders(jsonb_build_object('group_id',%L))$$,g1));
 perform pg_temp.ok('e_lists_group',pg_temp.ids(r)@>array[p1::text,p2::text],r);
 perform pg_temp.ok('p3_still_private',not exists(select 1 from public.project_memberships where project_id=p3 and principal_id in(b,c,e)));

 -- 4. Personal layout: colour, pin and hide are the caller's own and need no version.
 r:=pg_temp.as_user(c,format($$select public.eps_update_project_folder(%L,'{"row_version":0,"color_key":"rose","pinned":true}','c25b-test-key-c-colour')$$,p1));
 perform pg_temp.ok('own_colour',r#>>'{folder,color_key}'='rose'and(r#>>'{folder,pinned}')::boolean,r);
 r:=pg_temp.as_user(o,format($$select public.eps_list_project_folders(jsonb_build_object('project_id',%L))$$,p1));
 perform pg_temp.ok('colour_not_shared',r#>>'{data,0,folder,color_key}'is null and not(r#>>'{data,0,folder,pinned}')::boolean,r);
 r:=pg_temp.as_user(e,format($$select public.eps_update_project_folder(%L,'{"row_version":0,"hidden":true}','c25b-test-key-e-hide')$$,p1));
 perform pg_temp.ok('viewer_hides',(r#>>'{folder,hidden}')::boolean,r);
 r:=pg_temp.as_user(e,format($$select public.eps_list_project_folders(jsonb_build_object('group_id',%L))$$,g1));
 perform pg_temp.ok('hidden_left_out',not p1::text=any(pg_temp.ids(r)),r);
 r:=pg_temp.as_user(e,$$select public.eps_list_project_folders('{"filter":"hidden"}')$$);
 perform pg_temp.ok('hidden_view',pg_temp.ids(r)=array[p1::text],r);
 r:=pg_temp.as_user(c,format($$select public.eps_list_project_folders(jsonb_build_object('group_id',%L))$$,g1));
 perform pg_temp.ok('hide_is_personal',p1::text=any(pg_temp.ids(r)),r);
 perform pg_temp.ok('hide_needs_no_version',(select row_version from eps.project_folders where project_id=p1)=1);

 -- 5. Archive for everyone: owner or admin only.
 x:=pg_temp.err(c,format($$select public.eps_update_project_folder(%L,'{"row_version":1,"archived":true}','c25b-test-key-c-archive')$$,p1));
 perform pg_temp.ok('editor_cannot_archive',x='OWNER_REQUIRED',to_jsonb(x));
 x:=pg_temp.err(b,format($$select public.eps_update_project_folder(%L,'{"row_version":1,"archived":true}','c25b-test-key-b-archive')$$,p1));
 perform pg_temp.ok('manager_cannot_archive',x='OWNER_REQUIRED',to_jsonb(x));
 r:=pg_temp.as_user(o,format($$select public.eps_list_project_folders(jsonb_build_object('project_id',%L))$$,p1));
 perform pg_temp.ok('access_block',(r#>>'{data,0,access,is_owner}')::boolean and(r#>>'{data,0,access,can_archive}')::boolean
  and r#>>'{data,0,access,owner,name}'='Olive Owner',r);
 r:=pg_temp.as_user(c,format($$select public.eps_list_project_folders(jsonb_build_object('project_id',%L))$$,p1));
 perform pg_temp.ok('access_block_editor',not(r#>>'{data,0,access,can_archive}')::boolean and not(r#>>'{data,0,access,can_manage}')::boolean
  and r#>>'{data,0,access,role}'='editor',r);
 x:=pg_temp.err(o,format($$select public.eps_update_project_folder(%L,'{"row_version":0,"archived":true}','c25b-test-key-o-stale')$$,p1));
 perform pg_temp.ok('shared_version_checked',x='STALE_RESOURCE_VERSION',to_jsonb(x));

 -- 6. Filters and sorts.
 r:=pg_temp.as_user(o,$$select public.eps_list_project_folders('{"scope":"all","filter":"mine","sort":"name"}')$$);
 perform pg_temp.ok('filter_mine',pg_temp.ids(r)=array[p1::text,p3::text],r);
 r:=pg_temp.as_user(o,$$select public.eps_list_project_folders('{"scope":"all","filter":"shared"}')$$);
 perform pg_temp.ok('filter_shared',pg_temp.ids(r)=array[p2::text],r);
 r:=pg_temp.as_user(c,$$select public.eps_list_project_folders('{"scope":"all","sort":"name"}')$$);
 perform pg_temp.ok('pinned_first',pg_temp.ids(r)=array[p1::text,p2::text],r);
 r:=pg_temp.as_user(a,$$select public.eps_list_project_folders('{"scope":"all","filter":"shared"}')$$);
 perform pg_temp.ok('admin_shared_excludes_hidden_rows',pg_temp.ids(r)='{}',r);
 r:=pg_temp.as_user(a,$$select public.eps_list_project_folders('{"scope":"all"}')$$);
 perform pg_temp.ok('admin_all',pg_temp.ids(r)@>array[p1::text,p2::text,p3::text]
  and not exists(select 1 from jsonb_array_elements(r->'data')j where j->>'id'=eps.library_home_project()::text),r);
 x:=pg_temp.err(o,$$select public.eps_list_project_folders('{"sort":"random"}')$$);
 perform pg_temp.ok('bad_sort',x='INVALID_REQUEST',to_jsonb(x));

 -- 7. Group rename/archive is for its managers; colour is personal.
 v:=(select row_version from eps.project_groups where id=g1);
 x:=pg_temp.err(c,format($$select public.eps_update_project_group(%L,jsonb_build_object('row_version',%s,'name','Renamed'),'c25b-test-key-c-rename')$$,g1,v));
 perform pg_temp.ok('member_cannot_rename',x='GROUP_MANAGER_REQUIRED',to_jsonb(x));
 r:=pg_temp.as_user(c,format($$select public.eps_update_project_group(%L,jsonb_build_object('row_version',%s,'color_key','rose'),'c25b-test-key-c-gcolour')$$,g1,v));
 perform pg_temp.ok('member_own_group_colour',r->>'color_key'='rose'and(r->>'row_version')::bigint=v,r);
 r:=pg_temp.as_user(o,$$select public.eps_list_project_groups('{}')$$);
 perform pg_temp.ok('group_colour_personal',exists(select 1 from jsonb_array_elements(r->'data')j where j->>'id'=g1::text and j->>'color_key'='neutral'),r);

 -- 8. Taking a project out reverts its people; archiving the group reverts everyone.
 v:=(select row_version from eps.project_folders where project_id=p2);
 perform pg_temp.as_user(b,format($$select public.eps_update_project_folder(%L,jsonb_build_object('row_version',%s,'group_id',null),'c25b-test-key-p2-out')$$,p2,v));
 perform pg_temp.ok('unmerge_project',not exists(select 1 from eps.access_grants where resource_id=g1 and principal_id=e and active));
 perform pg_temp.ok('e_off_p1',not exists(select 1 from public.project_memberships where project_id=p1 and principal_id=e and active));
 perform pg_temp.ok('c_off_p2',not exists(select 1 from public.project_memberships where project_id=p2 and principal_id=c and active));
 perform pg_temp.ok('e_keeps_p2',exists(select 1 from public.project_memberships where project_id=p2 and principal_id=e and active));
 v:=(select row_version from eps.project_groups where id=g1);
 r:=pg_temp.as_user(o,format($$select public.eps_update_project_group(%L,jsonb_build_object('row_version',%s,'archived',true),'c25b-test-key-g1-archive')$$,g1,v));
 perform pg_temp.ok('group_archived',(r->>'archived')::boolean,r);
 perform pg_temp.ok('ungroup_unmerges',not exists(select 1 from eps.access_grants where resource_id=g1 and origin='merge'and active));
 perform pg_temp.ok('ungroup_top_level',(select group_id from eps.project_folders where project_id=p1)is null);
 perform pg_temp.ok('c_keeps_p1',exists(select 1 from public.project_memberships where project_id=p1 and principal_id=c and active));
 r:=pg_temp.as_user(o,$$select public.eps_list_project_groups('{"view":"archived"}')$$);
 perform pg_temp.ok('owner_finds_archived',g1::text=any(pg_temp.ids(r)),r);
 r:=pg_temp.as_user(c,$$select public.eps_list_project_groups('{"view":"archived"}')$$);
 perform pg_temp.ok('merged_no_archived',not g1::text=any(pg_temp.ids(r)),r);

 -- 9. Older contracts keep their shape.
 perform set_config('request.headers','{"x-eps-contract":"2026-12-cycle19-s8"}',true);
 r:=pg_temp.as_user(o,format($$select public.eps_list_project_folders(jsonb_build_object('project_id',%L))$$,p1));
 perform pg_temp.ok('old_contract_shape',not(r#>'{data,0}'?'access')and not(r#>'{data,0,folder}'?'hidden'),r);
 perform set_config('request.headers','{"x-eps-contract":"2026-12-cycle25"}',true);

 -- 10. Grants.
 perform pg_temp.ok('helpers_closed',not has_function_privilege('authenticated','eps.access_merge_project(uuid,uuid,uuid)','EXECUTE')
  and not has_function_privilege('authenticated','eps.owner_brief(uuid)','EXECUTE')and not has_table_privilege('authenticated','eps.project_layout_prefs','SELECT'));
end$t$;

select jsonb_build_object('suite','c25b','passed',count(*),'checks',jsonb_object_agg(key,true)) from c25_result;
rollback;

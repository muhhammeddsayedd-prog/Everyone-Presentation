-- m42 project folders: list (papers, search by project/client/presentation title, archived view, groups, order),
-- folder update (colour, pin, archive/restore, move into a group, reorder, stale row_version, idempotent replay,
-- write access), group create/update/reorder/archive, project visibility between users, and no direct table access.
-- Synthetic users only. Runs as supabase_admin on the disposable replica after m42; one transaction, rolled back;
-- the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table m42_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M42_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m42_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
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
create function pg_temp.ids(p_page jsonb) returns text[] language sql as $$select coalesce(array_agg(e->>'name' order by n),'{}') from jsonb_array_elements(p_page->'data') with ordinality x(e,n)$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) values
 ('c42a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m42-producer@example.invalid'),
 ('c42a0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m42-reader@example.invalid'),
 ('c42a0000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m42-outsider@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c42a0000-0000-4000-8000-0000000000a1',c from unnest(array['projects.read','projects.write','workspaces.read','workspaces.write','presentations.generate']) c;
insert into public.app_capability_grants(principal_id,capability) select 'c42a0000-0000-4000-8000-0000000000a2',c from unnest(array['projects.read','workspaces.read']) c;
insert into public.app_capability_grants(principal_id,capability) select 'c42a0000-0000-4000-8000-0000000000a3',c from unnest(array['projects.read','projects.write','workspaces.read']) c;
insert into public.clients(id,name) values('c42a0000-0000-4000-8000-0000000c1001','Northwind Foods');
insert into public.projects(id,name,client_id) values
 ('c42a0000-0000-4000-8000-00000000c001','Alpha Launch','c42a0000-0000-4000-8000-0000000c1001'),
 ('c42a0000-0000-4000-8000-00000000c002','Beta Spot',null),
 ('c42a0000-0000-4000-8000-00000000c003','Gamma Teaser',null),
 ('c42a0000-0000-4000-8000-00000000c004','Hidden Delta',null);
-- Producer and reader see projects 1-3; the outsider sees only 4.
insert into public.project_memberships(project_id,principal_id,can_write) select p,'c42a0000-0000-4000-8000-0000000000a1',true from unnest(array['c42a0000-0000-4000-8000-00000000c001','c42a0000-0000-4000-8000-00000000c002','c42a0000-0000-4000-8000-00000000c003']::uuid[]) p;
insert into public.project_memberships(project_id,principal_id,can_write) select p,'c42a0000-0000-4000-8000-0000000000a2',false from unnest(array['c42a0000-0000-4000-8000-00000000c001','c42a0000-0000-4000-8000-00000000c002','c42a0000-0000-4000-8000-00000000c003']::uuid[]) p;
insert into public.project_memberships(project_id,principal_id,can_write) values('c42a0000-0000-4000-8000-00000000c004','c42a0000-0000-4000-8000-0000000000a3',true);
insert into eps.workspaces(id,project_id,draft_revision) values('c42a0000-0000-4000-8000-00000000d001','c42a0000-0000-4000-8000-00000000c001',1);
insert into eps.app_settings(singleton,template_version) values(true,'1.4.5') on conflict(singleton) do update set template_version='1.4.5',default_audience_preset_id=null;
insert into eps.audience_presets(id,key,label,scope) values('c42a0000-0000-4000-8000-0000000a1c01','m42-client','Client','external');
update eps.app_settings set default_audience_preset_id='c42a0000-0000-4000-8000-0000000a1c01';
set local session_replication_role=origin;

do $t$declare producer uuid:='c42a0000-0000-4000-8000-0000000000a1';reader uuid:='c42a0000-0000-4000-8000-0000000000a2';outsider uuid:='c42a0000-0000-4000-8000-0000000000a3';
 alpha uuid:='c42a0000-0000-4000-8000-00000000c001';beta uuid:='c42a0000-0000-4000-8000-00000000c002';gamma uuid:='c42a0000-0000-4000-8000-00000000c003';
 ws uuid:='c42a0000-0000-4000-8000-00000000d001';r jsonb;again jsonb;e text;s_sel jsonb;s_short jsonb;grp jsonb;grp2 jsonb;item jsonb;
begin
 -- Papers: two series in Alpha's casting workspace, one renamed so search can find it by presentation title.
 s_sel:=pg_temp.as_user(producer,format('select public.eps_create_presentation_series(%L::jsonb,%L)',jsonb_build_object('workspace_id',ws,'output_type','selection'),'m42-series-key-000001'));
 s_short:=pg_temp.as_user(producer,format('select public.eps_create_presentation_series(%L::jsonb,%L)',jsonb_build_object('workspace_id',ws,'output_type','shortlist'),'m42-series-key-000002'));
 update eps.presentation_series set title='Kitchen hero cut' where id=(s_short->>'id')::uuid;

 r:=pg_temp.as_user(producer,'select public.eps_list_project_folders()');
 perform pg_temp.ok('default_order_by_id',pg_temp.ids(r)=array['Alpha Launch','Beta Spot','Gamma Teaser'],to_jsonb(pg_temp.ids(r)));
 item:=r->'data'->0;
 perform pg_temp.ok('folder_defaults',item->'folder'=jsonb_build_object('color_key',null,'pinned',false,'pinned_at',null,'archived',false,'archived_at',null,'group_id',null,'sort_key',null,'row_version',0),item->'folder');
 perform pg_temp.ok('project_dto_kept',item->>'client_name'='Northwind Foods' and item->>'casting_workspace_id'=ws::text and (item->>'can_edit')::boolean,item);
 perform pg_temp.ok('papers',(item->>'presentation_count')::int=2 and jsonb_array_length(item->'presentations')=2 and item->'matched_presentation_ids'='[]'::jsonb,item->'presentations');
 perform pg_temp.ok('empty_folder',(r->'data'->1->>'presentation_count')::int=0 and r->'data'->1->'presentations'='[]'::jsonb);

 -- Search: project name, client, presentation title (escaped wildcards).
 r:=pg_temp.as_user(producer,'select public.eps_list_project_folders(''{"q":"northwind"}'')');
 perform pg_temp.ok('search_client',pg_temp.ids(r)=array['Alpha Launch'],to_jsonb(pg_temp.ids(r)));
 r:=pg_temp.as_user(producer,'select public.eps_list_project_folders(''{"q":"kitchen"}'')');
 perform pg_temp.ok('search_paper',pg_temp.ids(r)=array['Alpha Launch'] and r->'data'->0->'matched_presentation_ids'=jsonb_build_array(s_short->>'id')
  and r->'data'->0->'presentations'->0->>'id'=s_short->>'id',r);
 r:=pg_temp.as_user(producer,'select public.eps_list_project_folders(''{"q":"%"}'')');
 perform pg_temp.ok('search_escapes_wildcards',r->'data'='[]'::jsonb,r);

 -- Paging: an offset cursor over the folder order.
 r:=pg_temp.as_user(producer,'select public.eps_list_project_folders(''{"limit":2}'')');
 perform pg_temp.ok('page_one',pg_temp.ids(r)=array['Alpha Launch','Beta Spot'] and r->'page'->>'next_cursor'='2',r->'page');
 r:=pg_temp.as_user(producer,'select public.eps_list_project_folders(''{"limit":2,"cursor":"2"}'')');
 perform pg_temp.ok('page_two',pg_temp.ids(r)=array['Gamma Teaser'] and r->'page'->'next_cursor'='null'::jsonb,r->'page');

 -- Visibility: the outsider sees only its own project; the reader sees the producer's three.
 r:=pg_temp.as_user(outsider,'select public.eps_list_project_folders()');
 perform pg_temp.ok('outsider_visibility',pg_temp.ids(r)=array['Hidden Delta'],to_jsonb(pg_temp.ids(r)));

 -- Colour and pin, first save from row_version 0; replay; stale; reader cannot write; outsider cannot touch Alpha.
 r:=pg_temp.as_user(producer,format('select public.eps_update_project_folder(%L,''{"row_version":0,"color_key":"violet","pinned":true}'',%L)',gamma,'m42-folder-key-00001'));
 perform pg_temp.ok('colour_pin',r->'folder'->>'color_key'='violet' and (r->'folder'->>'pinned')::boolean and (r->'folder'->>'row_version')::int=1,r->'folder');
 again:=pg_temp.as_user(producer,format('select public.eps_update_project_folder(%L,''{"row_version":0,"color_key":"violet","pinned":true}'',%L)',gamma,'m42-folder-key-00001'));
 perform pg_temp.ok('idempotent_replay',again=r and (select row_version from eps.project_folders where project_id=gamma)=1);
 e:=pg_temp.err(producer,format('select public.eps_update_project_folder(%L,''{"row_version":0,"color_key":"rose"}'',%L)',gamma,'m42-folder-key-00002'));
 perform pg_temp.ok('stale_version',e='STALE_RESOURCE_VERSION',to_jsonb(e));
 e:=pg_temp.err(producer,format('select public.eps_update_project_folder(%L,''{"row_version":1,"color_key":"purple"}'',%L)',gamma,'m42-folder-key-00003'));
 perform pg_temp.ok('palette_only',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(reader,format('select public.eps_update_project_folder(%L,''{"row_version":1,"pinned":false}'',%L)',gamma,'m42-folder-key-00004'));
 perform pg_temp.ok('reader_cannot_write',e='CAPABILITY_REQUIRED',to_jsonb(e));
 e:=pg_temp.err(outsider,format('select public.eps_update_project_folder(%L,''{"row_version":0,"pinned":true}'',%L)',alpha,'m42-folder-key-00005'));
 perform pg_temp.ok('outsider_cannot_write',e='RESOURCE_NOT_FOUND',to_jsonb(e));
 e:=pg_temp.err(producer,format('select public.eps_update_project_folder(%L,''{"row_version":1,"pinned":false}'',null)',gamma));
 perform pg_temp.ok('key_required',e='IDEMPOTENCY_KEY_REQUIRED',to_jsonb(e));
 r:=pg_temp.as_user(reader,'select public.eps_list_project_folders()');
 perform pg_temp.ok('pinned_first_team_wide',pg_temp.ids(r)=array['Gamma Teaser','Alpha Launch','Beta Spot'] and r->'data'->0->'folder'->>'color_key'='violet',to_jsonb(pg_temp.ids(r)));

 -- Reorder: Beta before Alpha renumbers the top level; pinned Gamma stays first.
 r:=pg_temp.as_user(producer,format('select public.eps_update_project_folder(%L,%L::jsonb,%L)',beta,jsonb_build_object('row_version',0,'before_id',alpha),'m42-folder-key-00006'));
 r:=pg_temp.as_user(producer,'select public.eps_list_project_folders()');
 perform pg_temp.ok('reorder_before',pg_temp.ids(r)=array['Gamma Teaser','Beta Spot','Alpha Launch'],to_jsonb(pg_temp.ids(r)));
 perform pg_temp.ok('neighbour_version_kept',(select row_version from eps.project_folders where project_id=alpha)=1 and (select row_version from eps.project_folders where project_id=beta)=1);
 r:=pg_temp.as_user(producer,format('select public.eps_update_project_folder(%L,%L::jsonb,%L)',beta,jsonb_build_object('row_version',1,'after_id',alpha),'m42-folder-key-00007'));
 r:=pg_temp.as_user(producer,'select public.eps_list_project_folders()');
 perform pg_temp.ok('reorder_after',pg_temp.ids(r)=array['Gamma Teaser','Alpha Launch','Beta Spot'],to_jsonb(pg_temp.ids(r)));
 e:=pg_temp.err(producer,format('select public.eps_update_project_folder(%L,%L::jsonb,%L)',beta,jsonb_build_object('row_version',2,'before_id',beta),'m42-folder-key-00008'));
 perform pg_temp.ok('not_next_to_self',e='INVALID_REQUEST',to_jsonb(e));

 -- Groups: create, move a project in, list inside the group, the group's papers, a reader cannot create.
 grp:=pg_temp.as_user(producer,'select public.eps_create_project_group(''{"name":"  Q1 shoots ","color_key":"green"}'',''m42-group-key-000001'')');
 perform pg_temp.ok('group_created',grp->>'name'='Q1 shoots' and grp->>'color_key'='green' and (grp->>'project_count')::int=0 and (grp->>'row_version')::int=1,grp);
 e:=pg_temp.err(reader,'select public.eps_create_project_group(''{"name":"Nope"}'',''m42-group-key-000002'')');
 perform pg_temp.ok('reader_cannot_group',e='CAPABILITY_REQUIRED',to_jsonb(e));
 r:=pg_temp.as_user(producer,format('select public.eps_update_project_folder(%L,%L::jsonb,%L)',alpha,jsonb_build_object('row_version',1,'group_id',grp->>'id'),'m42-folder-key-00009'));
 perform pg_temp.ok('moved_into_group',r->'folder'->>'group_id'=grp->>'id' and r->'folder'->'sort_key'='null'::jsonb,r->'folder');
 r:=pg_temp.as_user(producer,'select public.eps_list_project_folders()');
 perform pg_temp.ok('top_level_without_grouped',pg_temp.ids(r)=array['Gamma Teaser','Beta Spot'],to_jsonb(pg_temp.ids(r)));
 r:=pg_temp.as_user(producer,format('select public.eps_list_project_folders(%L::jsonb)',jsonb_build_object('group_id',grp->>'id')));
 perform pg_temp.ok('inside_group',pg_temp.ids(r)=array['Alpha Launch'],to_jsonb(pg_temp.ids(r)));
 r:=pg_temp.as_user(producer,'select public.eps_list_project_folders(''{"q":"kitchen","scope":"all"}'')');
 perform pg_temp.ok('search_all_scope',pg_temp.ids(r)=array['Alpha Launch'] and r->'data'->0->'folder'->>'group_id'=grp->>'id',r);
 r:=pg_temp.as_user(reader,'select public.eps_list_project_groups()');
 perform pg_temp.ok('group_papers',jsonb_array_length(r->'data')=1 and (r->'data'->0->>'project_count')::int=1 and r->'data'->0->'projects'->0->>'name'='Alpha Launch',r);

 -- Group reorder and rename.
 grp2:=pg_temp.as_user(producer,'select public.eps_create_project_group(''{"name":"Client X"}'',''m42-group-key-000003'')');
 r:=pg_temp.as_user(producer,format('select public.eps_update_project_group(%L,%L::jsonb,%L)',grp2->>'id',jsonb_build_object('row_version',1,'before_id',grp->>'id','name','Client X work'),'m42-group-key-000004'));
 r:=pg_temp.as_user(producer,'select public.eps_list_project_groups()');
 perform pg_temp.ok('group_reorder_rename',r->'data'->0->>'name'='Client X work' and r->'data'->1->>'name'='Q1 shoots',r);
 e:=pg_temp.err(producer,format('select public.eps_update_project_group(%L,%L::jsonb,%L)',grp->>'id',jsonb_build_object('row_version',9,'name','x'),'m42-group-key-000005'));
 perform pg_temp.ok('group_stale',e='STALE_RESOURCE_VERSION',to_jsonb(e));

 -- Archive a group: its projects return to the top level; the group shows in the archived group list.
 r:=pg_temp.as_user(producer,format('select public.eps_update_project_group(%L,%L::jsonb,%L)',grp->>'id',jsonb_build_object('row_version',1,'archived',true),'m42-group-key-000006'));
 perform pg_temp.ok('group_archived',(r->>'archived')::boolean,r);
 r:=pg_temp.as_user(producer,'select public.eps_list_project_folders()');
 perform pg_temp.ok('group_projects_back_top',pg_temp.ids(r)=array['Gamma Teaser','Beta Spot','Alpha Launch'],to_jsonb(pg_temp.ids(r)));
 r:=pg_temp.as_user(producer,'select public.eps_list_project_groups(''{"view":"archived"}'')');
 perform pg_temp.ok('archived_groups_listed',jsonb_array_length(r->'data')=1 and r->'data'->0->>'name'='Q1 shoots',r);
 e:=pg_temp.err(producer,format('select public.eps_list_project_folders(%L::jsonb)',jsonb_build_object('group_id',grp->>'id')));
 perform pg_temp.ok('archived_group_not_listable',e='RESOURCE_NOT_FOUND',to_jsonb(e));

 -- Archive a project (Studio only): out of the active view, in the archived view, canonical row untouched; restore.
 r:=pg_temp.as_user(producer,format('select public.eps_update_project_folder(%L,''{"row_version":2,"archived":true}'',%L)',beta,'m42-folder-key-00010'));
 perform pg_temp.ok('project_archived',(r->'folder'->>'archived')::boolean and (select archived_by from eps.project_folders where project_id=beta)=producer,r->'folder');
 perform pg_temp.ok('canonical_untouched',(select archived_at from public.projects where id=beta) is null);
 r:=pg_temp.as_user(reader,'select public.eps_list_project_folders()');
 perform pg_temp.ok('archived_hidden',not('Beta Spot'=any(pg_temp.ids(r))),to_jsonb(pg_temp.ids(r)));
 r:=pg_temp.as_user(reader,'select public.eps_list_project_folders(''{"view":"archived"}'')');
 perform pg_temp.ok('archived_view',pg_temp.ids(r)=array['Beta Spot'],to_jsonb(pg_temp.ids(r)));
 r:=pg_temp.as_user(producer,format('select public.eps_update_project_folder(%L,''{"row_version":3,"archived":false}'',%L)',beta,'m42-folder-key-00011'));
 perform pg_temp.ok('project_restored',not (r->'folder'->>'archived')::boolean and (select archived_by from eps.project_folders where project_id=beta) is null,r->'folder');

 -- Validation and no direct table access.
 e:=pg_temp.err(producer,'select public.eps_list_project_folders(''{"view":"trash"}'')');
 perform pg_temp.ok('view_validated',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(producer,format('select public.eps_update_project_folder(%L,''{"row_version":3,"sort_key":1}'',%L)',beta,'m42-folder-key-00012'));
 perform pg_temp.ok('unknown_field',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(producer,'select to_jsonb(count(*)) from eps.project_folders');
 perform pg_temp.ok('no_direct_folder_read',e like 'permission denied%',to_jsonb(e));
 e:=pg_temp.err(producer,'select to_jsonb(count(*)) from eps.project_groups');
 perform pg_temp.ok('no_direct_group_read',e like 'permission denied%',to_jsonb(e));
 perform pg_temp.ok('audit_recorded',(select count(*) from eps.audit_events where action in('project_folder.update','project_group.create','project_group.update'))>=10);
end$t$;

select jsonb_build_object('passed',count(*),'checks',jsonb_agg(key order by key)) from m42_result;
rollback;

-- m39 presentation lanes: Shortlist (every active assignment) ⊇ Selection (picked) ⊇ Final (picked Main + Backup).
-- Assignment list per lane, workspace summary counts, series create/list with 'final' and its default title, the
-- review capture per lane, and the user's last lane. Synthetic people only. Runs as supabase_admin on the disposable
-- replica after m39; one transaction, rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table m39_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M39_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m39_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub','c39a0000-0000-4000-8000-0000000000a1','role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub','c39a0000-0000-4000-8000-0000000000a1',true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.err(p_sql text) returns text language plpgsql as $$begin perform pg_temp.as_user(p_sql);return 'none';
 exception when others then execute 'reset role';return sqlerrm;end$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) values('c39a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m39-producer@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c39a0000-0000-4000-8000-0000000000a1',capability
 from unnest(array['projects.read','workspaces.read','workspaces.write','cast.read','cast.write','presentations.generate','review_links.manage']) capability;
insert into public.projects(id,name) values('c39a0000-0000-4000-8000-00000000c001','M39 project');
insert into public.project_memberships(project_id,principal_id,can_write) values('c39a0000-0000-4000-8000-00000000c001','c39a0000-0000-4000-8000-0000000000a1',true);
insert into eps.workspaces(id,project_id,draft_revision) values('c39a0000-0000-4000-8000-00000000d001','c39a0000-0000-4000-8000-00000000c001',1);
insert into eps.app_settings(singleton,template_version) values(true,'1.4.2') on conflict(singleton) do update set template_version='1.4.2',default_audience_preset_id=null;
insert into eps.audience_presets(id,key,label,scope) values('c39a0000-0000-4000-8000-0000000a1c01','m39-client','Client','external');
update eps.app_settings set default_audience_preset_id='c39a0000-0000-4000-8000-0000000a1c01';
insert into eps.roles(id,workspace_id,name,requirements,sort_order) values('c39a0000-0000-4000-8000-0000000e0101','c39a0000-0000-4000-8000-00000000d001','Mother','{}',0);
insert into eps.slots(id,workspace_id,role_id,ordinal,label,sort_order) values('c39a0000-0000-4000-8000-0000000e0201','c39a0000-0000-4000-8000-00000000d001','c39a0000-0000-4000-8000-0000000e0101',1,'Slot 1',0);
insert into eps.candidates(id,facts,casting_id,source_kind,created_by)
select ('c39a0000-0000-4000-8000-0000000000c'||n)::uuid,jsonb_build_object('name','M39 '||n,'casting_id','M39-'||n,'age_or_range',null,'stated_gender',null,'height_measurements',null,'languages','[]'::jsonb,'accents','[]'::jsonb,'skills_experience',null,'city',null,'previous_projects_roles',null,'classification',null),
 'M39-'||n,'manual','c39a0000-0000-4000-8000-0000000000a1' from generate_series(1,5) n;
insert into eps.workspace_candidates(id,workspace_id,candidate_id) select ('c39a0000-0000-4000-8000-0000000000f'||n)::uuid,'c39a0000-0000-4000-8000-00000000d001',('c39a0000-0000-4000-8000-0000000000c'||n)::uuid from generate_series(1,5) n;
-- 1 Main picked, 2 Backup picked, 3 Option picked, 4 Option not picked, 5 Backup not picked.
insert into eps.assignments(id,workspace_id,slot_id,workspace_candidate_id,position,shortlist_included,sort_order) values
 ('c39a0000-0000-4000-8000-000000040001','c39a0000-0000-4000-8000-00000000d001','c39a0000-0000-4000-8000-0000000e0201','c39a0000-0000-4000-8000-0000000000f1','main',true,0),
 ('c39a0000-0000-4000-8000-000000040002','c39a0000-0000-4000-8000-00000000d001','c39a0000-0000-4000-8000-0000000e0201','c39a0000-0000-4000-8000-0000000000f2','backup',true,1),
 ('c39a0000-0000-4000-8000-000000040003','c39a0000-0000-4000-8000-00000000d001','c39a0000-0000-4000-8000-0000000e0201','c39a0000-0000-4000-8000-0000000000f3','option',true,2),
 ('c39a0000-0000-4000-8000-000000040004','c39a0000-0000-4000-8000-00000000d001','c39a0000-0000-4000-8000-0000000e0201','c39a0000-0000-4000-8000-0000000000f4','option',false,3),
 ('c39a0000-0000-4000-8000-000000040005','c39a0000-0000-4000-8000-00000000d001','c39a0000-0000-4000-8000-0000000e0201','c39a0000-0000-4000-8000-0000000000f5','backup',false,4);
set local session_replication_role=origin;

do $t$declare ws uuid:='c39a0000-0000-4000-8000-00000000d001';r jsonb;ids text[];s_short jsonb;s_sel jsonb;s_final jsonb;review jsonb;lane text;begin
 -- Assignment list per lane (and no output = the widest lane).
 r:=pg_temp.as_user(format('select public.eps_list_assignments(%L::uuid,null,null,100)',ws));
 perform pg_temp.ok('list_default_is_shortlist',jsonb_array_length(r->'data')=5,r);
 r:=pg_temp.as_user(format('select public.eps_list_assignments(%L::uuid,%L,null,100)',ws,'shortlist'));
 perform pg_temp.ok('list_shortlist_all',jsonb_array_length(r->'data')=5,r);
 r:=pg_temp.as_user(format('select public.eps_list_assignments(%L::uuid,%L,null,100)',ws,'selection'));
 select array_agg(x->>'id' order by x->>'id') into ids from jsonb_array_elements(r->'data') x;
 perform pg_temp.ok('list_selection_picked',ids=array['c39a0000-0000-4000-8000-000000040001','c39a0000-0000-4000-8000-000000040002','c39a0000-0000-4000-8000-000000040003'],to_jsonb(ids));
 r:=pg_temp.as_user(format('select public.eps_list_assignments(%L::uuid,%L,null,100)',ws,'final'));
 select array_agg(x->>'id' order by x->>'id') into ids from jsonb_array_elements(r->'data') x;
 perform pg_temp.ok('list_final_main_backup',ids=array['c39a0000-0000-4000-8000-000000040001','c39a0000-0000-4000-8000-000000040002'],to_jsonb(ids));
 perform pg_temp.ok('list_rejects_unknown',pg_temp.err(format('select public.eps_list_assignments(%L::uuid,%L,null,100)',ws,'everyone')) like 'VALIDATION_FAILED%',to_jsonb(pg_temp.err(format('select public.eps_list_assignments(%L::uuid,%L,null,100)',ws,'everyone'))));
 -- Paging stays inside its lane.
 r:=pg_temp.as_user(format('select public.eps_list_assignments(%L::uuid,%L,null,1)',ws,'final'));
 perform pg_temp.ok('final_page_1',jsonb_array_length(r->'data')=1 and r#>>'{page,next_cursor}' is not null,r);
 r:=pg_temp.as_user(format('select public.eps_list_assignments(%L::uuid,%L,%L,1)',ws,'final',r#>>'{page,next_cursor}'));
 perform pg_temp.ok('final_page_2_last',jsonb_array_length(r->'data')=1 and r#>>'{page,next_cursor}' is null and r#>>'{data,0,id}'='c39a0000-0000-4000-8000-000000040002',r);

 -- Summary counts.
 r:=pg_temp.as_user(format('select public.eps_get_workspace_summary(%L::uuid)',ws));
 perform pg_temp.ok('summary_counts',r->'assignment_count'='{"shortlist":5,"selection":3,"final":2}'::jsonb,r->'assignment_count');

 -- Series per lane; Final has its own default title and its own scope.
 s_short:=pg_temp.as_user(format('select public.eps_create_presentation_series(%L::jsonb,%L)',jsonb_build_object('workspace_id',ws,'output_type','shortlist'),'m39-series-key-000001'));
 s_sel:=pg_temp.as_user(format('select public.eps_create_presentation_series(%L::jsonb,%L)',jsonb_build_object('workspace_id',ws,'output_type','selection'),'m39-series-key-000002'));
 s_final:=pg_temp.as_user(format('select public.eps_create_presentation_series(%L::jsonb,%L)',jsonb_build_object('workspace_id',ws,'output_type','final'),'m39-series-key-000003'));
 perform pg_temp.ok('final_series_title',s_final->>'title'='Final Cast' and s_final->>'output_type'='final',s_final);
 perform pg_temp.ok('three_series',(select count(distinct id) from eps.presentation_series where workspace_id=ws)=3);
 r:=pg_temp.as_user(format('select public.eps_create_presentation_series(%L::jsonb,%L)',jsonb_build_object('workspace_id',ws,'output_type','final'),'m39-series-key-000004'));
 perform pg_temp.ok('final_find_or_create',r->>'id'=s_final->>'id',r);
 r:=pg_temp.as_user(format('select public.eps_list_presentation_series(%L::jsonb)',jsonb_build_object('workspace_id',ws,'output_type','final')));
 perform pg_temp.ok('list_final_series',jsonb_array_length(r->'data')=1 and r#>>'{data,0,id}'=s_final->>'id',r);
 perform pg_temp.ok('series_rejects_unknown',pg_temp.err(format('select public.eps_create_presentation_series(%L::jsonb,%L)',jsonb_build_object('workspace_id',ws,'output_type','everyone'),'m39-series-key-000005')) like 'VALIDATION_FAILED%');

 -- Review capture per lane: one input per included assignment.
 foreach lane in array array['shortlist','selection','final'] loop
  review:=pg_temp.as_user(format('select public.eps_get_workspace_review(%L::uuid,%L::uuid,null)',ws,(case lane when 'shortlist' then s_short when 'selection' then s_sel else s_final end)->>'id'));
  select array_agg(x->>'assignment_id' order by x->>'assignment_id') into ids from jsonb_array_elements(review->'slides') x where x->>'assignment_id' is not null;
  perform pg_temp.ok('review_'||lane,review->>'output_type'=lane and coalesce(array_length(ids,1),0)=case lane when 'shortlist' then 5 when 'selection' then 3 else 2 end,jsonb_build_object('ids',ids,'output',review->>'output_type'));
 end loop;
 perform pg_temp.ok('review_final_members',ids=array['c39a0000-0000-4000-8000-000000040001','c39a0000-0000-4000-8000-000000040002'],to_jsonb(ids));

 -- The user's last lane.
 r:=pg_temp.as_user(format('select public.eps_update_workspace(%L::uuid,%L::jsonb,%L)',ws,'{"row_version":1,"active_output":"final"}','m39-ws-key-0000000001'));
 perform pg_temp.ok('active_output_final',r->>'active_output'='final',r);
end$t$;

select jsonb_object_agg(key,value) from m39_result;
rollback;

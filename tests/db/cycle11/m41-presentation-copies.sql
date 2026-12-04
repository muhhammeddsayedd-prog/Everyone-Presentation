-- m41 presentation copies: create, regroup (a slot moves out of another copy; an emptied copy is ungrouped), rename,
-- set slots, ungroup, the workspace row_version fence, idempotent replay, permission denial, retired slots dropping out,
-- and the review capture (presentation.copies for 1.4.5 only; 1.4.4 unchanged). Synthetic people only. Runs as
-- supabase_admin on the disposable replica after m41; one transaction, rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table m41_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M41_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m41_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_principal(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.as_user(p_sql text) returns jsonb language plpgsql as $$begin return pg_temp.as_principal('c41a0000-0000-4000-8000-0000000000a1',p_sql);end$$;
create function pg_temp.err_as(p_user uuid,p_sql text) returns text language plpgsql as $$begin perform pg_temp.as_principal(p_user,p_sql);return 'none';
 exception when others then execute 'reset role';return sqlerrm;end$$;
create function pg_temp.err(p_sql text) returns text language plpgsql as $$begin return pg_temp.err_as('c41a0000-0000-4000-8000-0000000000a1',p_sql);end$$;
-- Slot ids of one listed copy, sorted.
create function pg_temp.slots_of(p_list jsonb,p_copy text) returns text[] language sql as $$
 select array(select x from jsonb_array_elements(p_list->'copies') c,jsonb_array_elements_text(c->'slot_ids') x where c->>'id'=p_copy order by x)
$$;
create function pg_temp.copy_ids(p_list jsonb) returns text[] language sql as $$select array(select c->>'id' from jsonb_array_elements(p_list->'copies') c order by c->>'id')$$;

set local session_replication_role=replica;
-- a1 producer (writer, member); a2 outsider (same capabilities, no membership); a3 reader (member, read only).
insert into auth.users(id,instance_id,aud,role,email) values
 ('c41a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m41-producer@example.invalid'),
 ('c41a0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m41-outsider@example.invalid'),
 ('c41a0000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m41-reader@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select u,capability
 from unnest(array['c41a0000-0000-4000-8000-0000000000a1','c41a0000-0000-4000-8000-0000000000a2']::uuid[]) u,
  unnest(array['projects.read','workspaces.read','workspaces.write','cast.read','cast.write','presentations.generate','review_links.manage']) capability;
insert into public.app_capability_grants(principal_id,capability) select 'c41a0000-0000-4000-8000-0000000000a3',capability from unnest(array['projects.read','workspaces.read']) capability;
insert into public.projects(id,name) values('c41a0000-0000-4000-8000-00000000c001','M41 project'),('c41a0000-0000-4000-8000-00000000c002','M41 other project');
insert into public.project_memberships(project_id,principal_id,can_write) values
 ('c41a0000-0000-4000-8000-00000000c001','c41a0000-0000-4000-8000-0000000000a1',true),
 ('c41a0000-0000-4000-8000-00000000c002','c41a0000-0000-4000-8000-0000000000a1',true),
 ('c41a0000-0000-4000-8000-00000000c001','c41a0000-0000-4000-8000-0000000000a3',false);
insert into eps.workspaces(id,project_id,draft_revision) values('c41a0000-0000-4000-8000-00000000d001','c41a0000-0000-4000-8000-00000000c001',1),
 ('c41a0000-0000-4000-8000-00000000d002','c41a0000-0000-4000-8000-00000000c002',1);
insert into eps.app_settings(singleton,template_version) values(true,'1.4.4') on conflict(singleton) do update set template_version='1.4.4',default_audience_preset_id=null;
insert into eps.audience_presets(id,key,label,scope) values('c41a0000-0000-4000-8000-0000000a1c01','m41-client','Client','external');
update eps.app_settings set default_audience_preset_id='c41a0000-0000-4000-8000-0000000a1c01';
insert into eps.roles(id,workspace_id,name,requirements,sort_order) values
 ('c41a0000-0000-4000-8000-0000000e0101','c41a0000-0000-4000-8000-00000000d001','Mother','{}',0),
 ('c41a0000-0000-4000-8000-0000000e0102','c41a0000-0000-4000-8000-00000000d001','Father','{}',1),
 ('c41a0000-0000-4000-8000-0000000e0103','c41a0000-0000-4000-8000-00000000d002','Elsewhere','{}',0);
-- Mother: a1, a2. Father: b1, b2. Another workspace: x1.
insert into eps.slots(id,workspace_id,role_id,ordinal,label,sort_order) values
 ('c41a0000-0000-4000-8000-0000000e0201','c41a0000-0000-4000-8000-00000000d001','c41a0000-0000-4000-8000-0000000e0101',1,'Slot 1',0),
 ('c41a0000-0000-4000-8000-0000000e0202','c41a0000-0000-4000-8000-00000000d001','c41a0000-0000-4000-8000-0000000e0101',2,'Slot 2',1),
 ('c41a0000-0000-4000-8000-0000000e0203','c41a0000-0000-4000-8000-00000000d001','c41a0000-0000-4000-8000-0000000e0102',1,'Slot 1',0),
 ('c41a0000-0000-4000-8000-0000000e0204','c41a0000-0000-4000-8000-00000000d001','c41a0000-0000-4000-8000-0000000e0102',2,'Slot 2',1),
 ('c41a0000-0000-4000-8000-0000000e0209','c41a0000-0000-4000-8000-00000000d002','c41a0000-0000-4000-8000-0000000e0103',1,'Slot 1',0);
set local session_replication_role=origin;

do $t$declare ws uuid:='c41a0000-0000-4000-8000-00000000d001';
 a1 text:='c41a0000-0000-4000-8000-0000000e0201';a2 text:='c41a0000-0000-4000-8000-0000000e0202';
 b1 text:='c41a0000-0000-4000-8000-0000000e0203';b2 text:='c41a0000-0000-4000-8000-0000000e0204';x1 text:='c41a0000-0000-4000-8000-0000000e0209';
 outsider uuid:='c41a0000-0000-4000-8000-0000000000a2';reader uuid:='c41a0000-0000-4000-8000-0000000000a3';
 r jsonb;again jsonb;e text;cx text;cy text;cz text;cw text;rv bigint;draft bigint;series jsonb;review jsonb;s eps.presentation_series;p jsonb;
 create_sql text:='select public.eps_create_copy(%L::uuid,%L::jsonb,%L)';
begin
 select draft_revision into draft from eps.workspaces where id=ws;
 -- Empty list.
 r:=pg_temp.as_user(format('select public.eps_list_copies(%L::uuid)',ws));
 perform pg_temp.ok('list_empty',r=jsonb_build_object('workspace_id',ws,'workspace_row_version',1,'copies','[]'::jsonb),r);

 -- Create: trimmed title, null subtitle, the new workspace revision and the full list.
 r:=pg_temp.as_user(format(create_sql,ws,jsonb_build_object('row_version',1,'slot_ids',jsonb_build_array(a2,a1),'title','  Opening  '),'m41-create-key-0000001'));
 cx:=r->>'copy_id';
 perform pg_temp.ok('create_shape',(select array_agg(k order by k) from jsonb_object_keys(r) k)=array['copies','copy_id','workspace_id','workspace_row_version']
  and (r->>'workspace_row_version')::bigint=2 and jsonb_array_length(r->'copies')=1 and r#>>'{copies,0,id}'=cx
  and (select array_agg(k order by k) from jsonb_object_keys(r->'copies'->0) k)=array['created_at','id','row_version','slot_ids','subtitle','title','updated_at','workspace_id'],r);
 perform pg_temp.ok('create_title_trimmed',r#>>'{copies,0,title}'='Opening' and r#>'{copies,0,subtitle}'='null'::jsonb and (r#>>'{copies,0,row_version}')::int=1,r);
 perform pg_temp.ok('create_slots',pg_temp.slots_of(r,cx)=array[a1,a2],to_jsonb(pg_temp.slots_of(r,cx)));
 perform pg_temp.ok('specs_changed',(select row_version=2 and draft_revision=draft+1 and has_unpublished_changes from eps.workspaces where id=ws));
 -- Idempotent replay: same answer, nothing new; the key with other input is refused.
 again:=pg_temp.as_user(format(create_sql,ws,jsonb_build_object('row_version',1,'slot_ids',jsonb_build_array(a2,a1),'title','  Opening  '),'m41-create-key-0000001'));
 perform pg_temp.ok('replay_same',again=r and (select count(*) from eps.presentation_copies where workspace_id=ws)=1 and (select row_version from eps.workspaces where id=ws)=2,again);
 e:=pg_temp.err(format(create_sql,ws,jsonb_build_object('row_version',1,'slot_ids',jsonb_build_array(a1)),'m41-create-key-0000001'));
 perform pg_temp.ok('replay_other_input',e='IDEMPOTENCY_KEY_REUSED',to_jsonb(e));
 -- The workspace revision fences every write.
 e:=pg_temp.err(format(create_sql,ws,jsonb_build_object('row_version',1,'slot_ids',jsonb_build_array(b1)),'m41-create-key-0000002'));
 perform pg_temp.ok('create_stale',e='STALE_RESOURCE_VERSION',to_jsonb(e));
 -- Input refusals.
 e:=pg_temp.err(format(create_sql,ws,jsonb_build_object('row_version',2,'slot_ids','[]'::jsonb),'m41-create-key-0000003'));
 perform pg_temp.ok('create_empty_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(format(create_sql,ws,jsonb_build_object('row_version',2,'slot_ids',jsonb_build_array(b1,b1)),'m41-create-key-0000004'));
 perform pg_temp.ok('create_repeat_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(format(create_sql,ws,jsonb_build_object('row_version',2,'slot_ids',jsonb_build_array(x1)),'m41-create-key-0000005'));
 perform pg_temp.ok('create_foreign_slot_refused',e='COPY_SLOTS_INVALID',to_jsonb(e));
 e:=pg_temp.err(format(create_sql,ws,jsonb_build_object('row_version',2,'slot_ids',jsonb_build_array(b1),'title',repeat('t',121)),'m41-create-key-0000006'));
 perform pg_temp.ok('create_long_title_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(format(create_sql,ws,jsonb_build_object('row_version',2,'slot_ids',jsonb_build_array(b1),'colour','red'),'m41-create-key-0000007'));
 perform pg_temp.ok('create_unknown_key_refused',e<>'none',to_jsonb(e));
 e:=pg_temp.err(format('select public.eps_create_copy(%L::uuid,%L::jsonb,null)',ws,jsonb_build_object('row_version',2,'slot_ids',jsonb_build_array(b1))));
 perform pg_temp.ok('create_key_required',e='IDEMPOTENCY_KEY_REQUIRED',to_jsonb(e));

 -- Regroup: a2 moves out of X into Y.
 r:=pg_temp.as_user(format(create_sql,ws,jsonb_build_object('row_version',2,'slot_ids',jsonb_build_array(a2,b1)),'m41-create-key-0000008'));
 cy:=r->>'copy_id';
 perform pg_temp.ok('regroup_moves_slot',pg_temp.slots_of(r,cx)=array[a1] and pg_temp.slots_of(r,cy)=array[a2,b1] and r#>'{copies,1,title}'='null'::jsonb
  and (select row_version from eps.presentation_copies where id=cx::uuid)=2 and (r->>'workspace_row_version')::int=3,r);
 -- Z takes a1, the last slot of X: X is ungrouped.
 r:=pg_temp.as_user(format(create_sql,ws,jsonb_build_object('row_version',3,'slot_ids',jsonb_build_array(a1),'title','Third','subtitle','Night'),'m41-create-key-0000009'));
 cz:=r->>'copy_id';
 perform pg_temp.ok('emptied_copy_archived',pg_temp.copy_ids(r)=array(select unnest(array[cy,cz]) order by 1)
  and (select archived_at is not null from eps.presentation_copies where id=cx::uuid)
  and not exists(select 1 from eps.presentation_copy_slots where copy_id=cx::uuid),r);
 perform pg_temp.ok('one_copy_per_slot',(select count(*)=count(distinct slot_id) from eps.presentation_copy_slots where workspace_id=ws));

 -- Rename / subtitle / back to automatic.
 r:=pg_temp.as_user(format('select public.eps_update_copy(%L::uuid,%L::jsonb,%L)',cy,'{"row_version":4,"title":"Second","subtitle":" Day "}','m41-update-key-0000001'));
 perform pg_temp.ok('rename',(select c->>'title'='Second' and c->>'subtitle'='Day' and (c->>'row_version')::int=2 from jsonb_array_elements(r->'copies') c where c->>'id'=cy) and (r->>'workspace_row_version')::int=5,r);
 r:=pg_temp.as_user(format('select public.eps_update_copy(%L::uuid,%L::jsonb,%L)',cy,'{"row_version":5,"title":"   "}','m41-update-key-0000002'));
 perform pg_temp.ok('blank_title_automatic',(select c->'title'='null'::jsonb and c->>'subtitle'='Day' from jsonb_array_elements(r->'copies') c where c->>'id'=cy),r);
 e:=pg_temp.err(format('select public.eps_update_copy(%L::uuid,%L::jsonb,%L)',cy,'{"row_version":6}','m41-update-key-0000003'));
 perform pg_temp.ok('update_needs_change',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(format('select public.eps_update_copy(%L::uuid,%L::jsonb,%L)',cy,'{"row_version":5,"title":"Late"}','m41-update-key-0000004'));
 perform pg_temp.ok('update_stale',e='STALE_RESOURCE_VERSION',to_jsonb(e));
 e:=pg_temp.err(format('select public.eps_update_copy(%L::uuid,%L::jsonb,%L)',cx,'{"row_version":6,"title":"Gone"}','m41-update-key-0000005'));
 perform pg_temp.ok('update_archived_refused',e='RESOURCE_NOT_FOUND',to_jsonb(e));

 -- Set slots: replace Y's slots; Z gives up nothing it does not list.
 r:=pg_temp.as_user(format('select public.eps_set_copy_slots(%L::uuid,%L::jsonb,%L)',cy,jsonb_build_object('row_version',6,'slot_ids',jsonb_build_array(b1,b2)),'m41-slots-key-00000001'));
 perform pg_temp.ok('set_slots_replace',pg_temp.slots_of(r,cy)=array[b1,b2] and pg_temp.slots_of(r,cz)=array[a1] and (r->>'workspace_row_version')::int=7,r);
 -- Z takes b1 and b2 (all of Y): Y is ungrouped.
 r:=pg_temp.as_user(format('select public.eps_set_copy_slots(%L::uuid,%L::jsonb,%L)',cz,jsonb_build_object('row_version',7,'slot_ids',jsonb_build_array(a1,b1,b2)),'m41-slots-key-00000002'));
 perform pg_temp.ok('set_slots_takes_all',pg_temp.copy_ids(r)=array[cz] and pg_temp.slots_of(r,cz)=array[a1,b1,b2]
  and (select archived_at is not null from eps.presentation_copies where id=cy::uuid),r);
 e:=pg_temp.err(format('select public.eps_set_copy_slots(%L::uuid,%L::jsonb,%L)',cz,jsonb_build_object('row_version',8,'slot_ids',jsonb_build_array(x1)),'m41-slots-key-00000003'));
 perform pg_temp.ok('set_slots_foreign_refused',e='COPY_SLOTS_INVALID',to_jsonb(e));
 -- An empty list ungroups.
 r:=pg_temp.as_user(format('select public.eps_set_copy_slots(%L::uuid,%L::jsonb,%L)',cz,jsonb_build_object('row_version',8,'slot_ids','[]'::jsonb),'m41-slots-key-00000004'));
 perform pg_temp.ok('set_slots_empty_ungroups',r->'copies'='[]'::jsonb and (r->>'workspace_row_version')::int=9 and not exists(select 1 from eps.presentation_copy_slots where workspace_id=ws),r);

 -- Ungroup.
 r:=pg_temp.as_user(format(create_sql,ws,jsonb_build_object('row_version',9,'slot_ids',jsonb_build_array(a1,b1)),'m41-create-key-0000010'));
 cw:=r->>'copy_id';
 r:=pg_temp.as_user(format('select public.eps_ungroup_copy(%L::uuid,%L::jsonb,%L)',cw,'{"row_version":10}','m41-ungroup-key-0000001'));
 perform pg_temp.ok('ungroup',r->'copies'='[]'::jsonb and (r->>'workspace_row_version')::int=11 and (select archived_at is not null from eps.presentation_copies where id=cw::uuid),r);
 again:=pg_temp.as_user(format('select public.eps_ungroup_copy(%L::uuid,%L::jsonb,%L)',cw,'{"row_version":10}','m41-ungroup-key-0000001'));
 perform pg_temp.ok('ungroup_replay',again=r,again);
 e:=pg_temp.err(format('select public.eps_ungroup_copy(%L::uuid,%L::jsonb,%L)',cw,'{"row_version":11}','m41-ungroup-key-0000002'));
 perform pg_temp.ok('ungroup_twice_refused',e='RESOURCE_NOT_FOUND',to_jsonb(e));

 -- Permissions: an outsider sees nothing; a reader lists but cannot write; anon executes nothing.
 e:=pg_temp.err_as(outsider,format('select public.eps_list_copies(%L::uuid)',ws));
 perform pg_temp.ok('outsider_list_denied',e='RESOURCE_NOT_FOUND',to_jsonb(e));
 e:=pg_temp.err_as(outsider,format(create_sql,ws,jsonb_build_object('row_version',11,'slot_ids',jsonb_build_array(a1)),'m41-outsider-key-000001'));
 perform pg_temp.ok('outsider_create_denied',e='RESOURCE_NOT_FOUND',to_jsonb(e));
 r:=pg_temp.as_user(format(create_sql,ws,jsonb_build_object('row_version',11,'slot_ids',jsonb_build_array(a1,a2,b1),'title','Retire'),'m41-create-key-0000011'));
 cw:=r->>'copy_id';
 e:=pg_temp.err_as(outsider,format('select public.eps_ungroup_copy(%L::uuid,%L::jsonb,%L)',cw,'{"row_version":12}','m41-outsider-key-000002'));
 perform pg_temp.ok('outsider_ungroup_denied',e='RESOURCE_NOT_FOUND',to_jsonb(e));
 r:=pg_temp.as_principal(reader,format('select public.eps_list_copies(%L::uuid)',ws));
 perform pg_temp.ok('reader_lists',pg_temp.copy_ids(r)=array[cw],r);
 e:=pg_temp.err_as(reader,format('select public.eps_update_copy(%L::uuid,%L::jsonb,%L)',cw,'{"row_version":12,"title":"Mine"}','m41-reader-key-0000001'));
 perform pg_temp.ok('reader_write_denied',e='CAPABILITY_REQUIRED',to_jsonb(e));
 perform pg_temp.ok('anon_no_execute',not has_function_privilege('anon','public.eps_create_copy(uuid,jsonb,text)','EXECUTE')
  and not has_function_privilege('anon','public.eps_list_copies(uuid)','EXECUTE') and not has_table_privilege('authenticated','eps.presentation_copy_slots','SELECT'));

 -- Audit and idempotency rows.
 perform pg_temp.ok('audit_rows',(select count(*) from eps.audit_events where principal_id='c41a0000-0000-4000-8000-0000000000a1' and action like 'copies.%')=11,
  (select jsonb_object_agg(action,n) from (select action,count(*) n from eps.audit_events where principal_id='c41a0000-0000-4000-8000-0000000000a1' and action like 'copies.%' group by action) a));
 perform pg_temp.ok('idempotency_rows',(select count(*) from eps.idempotency_records where principal_id='c41a0000-0000-4000-8000-0000000000a1' and operation like 'copies.%')=11);

 -- Review capture: 1.4.4 carries no copies (shape unchanged); 1.4.5 freezes them sorted, by copy id.
 series:=pg_temp.as_user(format('select public.eps_create_presentation_series(%L::jsonb,%L)',jsonb_build_object('workspace_id',ws,'output_type','shortlist'),'m41-series-key-000001'));
 review:=pg_temp.as_user(format('select public.eps_get_workspace_review(%L::uuid,%L::uuid,null)',ws,series->>'id'));
 perform pg_temp.ok('review_144_no_copies',series->>'template_version'='1.4.4' and (select array_agg(k order by k) from jsonb_object_keys(review->'presentation') k)=array['cover_note','scenes','slides'],review->'presentation');
 select * into s from eps.presentation_series where id=(series->>'id')::uuid;
 p:=eps.review_presentation_1_4(ws,s,'[]'::jsonb);
 perform pg_temp.ok('context_144_keys',(select array_agg(k order by k) from jsonb_object_keys(p) k)=array['cover_note','issues','scenes','slides'],p);
 s.template_version:='1.4.5';
 p:=eps.review_presentation_1_4(ws,s,'[]'::jsonb);
 perform pg_temp.ok('context_145_copies',p->'copies'=jsonb_build_array(jsonb_build_object('copy_id',cw,'title','Retire','subtitle',null,'slot_ids',jsonb_build_array(a1,a2,b1))),p->'copies');

 -- A retired slot drops out of the list and the capture; a copy without an active slot disappears.
 set local session_replication_role=replica;
 update eps.slots set archived_at=clock_timestamp() where id=b1::uuid;
 set local session_replication_role=origin;
 r:=pg_temp.as_user(format('select public.eps_list_copies(%L::uuid)',ws));
 perform pg_temp.ok('retired_slot_drops_out',pg_temp.slots_of(r,cw)=array[a1,a2],r);
 perform pg_temp.ok('retired_slot_drops_out_of_capture',eps.review_presentation_1_4(ws,s,'[]'::jsonb)#>'{copies,0,slot_ids}'=jsonb_build_array(a1,a2));
 set local session_replication_role=replica;
 update eps.roles set archived_at=clock_timestamp() where id='c41a0000-0000-4000-8000-0000000e0101';
 set local session_replication_role=origin;
 r:=pg_temp.as_user(format('select public.eps_list_copies(%L::uuid)',ws));
 perform pg_temp.ok('archived_role_copy_hidden',r->'copies'='[]'::jsonb and eps.review_presentation_1_4(ws,s,'[]'::jsonb)->'copies'='[]'::jsonb,r);
end$t$;

select jsonb_object_agg(key,value) from m41_result;
rollback;

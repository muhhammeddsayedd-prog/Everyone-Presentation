-- m49 hidden slides: hide/show, the slot DTO, the workspace row_version fence, idempotent replay, foreign and retired
-- slots, permission denial, and the review capture (hidden slots print nothing in every lane, the fingerprint changes,
-- copies leave hidden slots out). Synthetic people only. Runs as supabase_admin on the disposable replica after m49;
-- one transaction, rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table m49_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M49_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m49_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_principal(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 perform set_config('request.headers','{"x-eps-contract":"1"}',true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);perform set_config('request.headers','',true);
 return r;
end$$;
create function pg_temp.as_user(p_sql text) returns jsonb language plpgsql as $$begin return pg_temp.as_principal('c49a0000-0000-4000-8000-0000000000a1',p_sql);end$$;
create function pg_temp.err_as(p_user uuid,p_sql text) returns text language plpgsql as $$begin perform pg_temp.as_principal(p_user,p_sql);return 'none';
 exception when others then execute 'reset role';return sqlerrm;end$$;
create function pg_temp.err(p_sql text) returns text language plpgsql as $$begin return pg_temp.err_as('c49a0000-0000-4000-8000-0000000000a1',p_sql);end$$;
-- Slot ids of a review's slides, in deck order.
create function pg_temp.slide_slots(p_review jsonb) returns text[] language sql as $$
 select array(select v->>'slot_id' from jsonb_array_elements(p_review->'slides') with ordinality s(v,o) order by o)
$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) values
 ('c49a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m49-producer@example.invalid'),
 ('c49a0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m49-outsider@example.invalid'),
 ('c49a0000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m49-reader@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select u,capability
 from unnest(array['c49a0000-0000-4000-8000-0000000000a1','c49a0000-0000-4000-8000-0000000000a2']::uuid[]) u,
  unnest(array['projects.read','workspaces.read','workspaces.write','cast.read','cast.write','presentations.generate','review_links.manage']) capability;
insert into public.app_capability_grants(principal_id,capability) select 'c49a0000-0000-4000-8000-0000000000a3',capability from unnest(array['projects.read','workspaces.read']) capability;
insert into public.projects(id,name) values('c49a0000-0000-4000-8000-00000000c001','M49 project'),('c49a0000-0000-4000-8000-00000000c002','M49 other project');
insert into public.project_memberships(project_id,principal_id,can_write) values
 ('c49a0000-0000-4000-8000-00000000c001','c49a0000-0000-4000-8000-0000000000a1',true),
 ('c49a0000-0000-4000-8000-00000000c002','c49a0000-0000-4000-8000-0000000000a1',true),
 ('c49a0000-0000-4000-8000-00000000c001','c49a0000-0000-4000-8000-0000000000a3',false);
insert into eps.workspaces(id,project_id,draft_revision) values('c49a0000-0000-4000-8000-00000000d001','c49a0000-0000-4000-8000-00000000c001',1),
 ('c49a0000-0000-4000-8000-00000000d002','c49a0000-0000-4000-8000-00000000c002',1);
insert into eps.app_settings(singleton,template_version) values(true,'1.4.5') on conflict(singleton) do update set template_version='1.4.5',default_audience_preset_id=null;
insert into eps.audience_presets(id,key,label,scope) values('c49a0000-0000-4000-8000-0000000a1c01','m49-client','Client','external');
update eps.app_settings set default_audience_preset_id='c49a0000-0000-4000-8000-0000000a1c01';
insert into eps.roles(id,workspace_id,name,requirements,sort_order) values
 ('c49a0000-0000-4000-8000-0000000e0101','c49a0000-0000-4000-8000-00000000d001','Mother','{}',0),
 ('c49a0000-0000-4000-8000-0000000e0102','c49a0000-0000-4000-8000-00000000d001','Father','{}',1),
 ('c49a0000-0000-4000-8000-0000000e0103','c49a0000-0000-4000-8000-00000000d002','Elsewhere','{}',0);
-- Mother: a1, a2. Father: b1, b2. Another workspace: x1.
insert into eps.slots(id,workspace_id,role_id,ordinal,label,sort_order) values
 ('c49a0000-0000-4000-8000-0000000e0201','c49a0000-0000-4000-8000-00000000d001','c49a0000-0000-4000-8000-0000000e0101',1,'Slot 1',0),
 ('c49a0000-0000-4000-8000-0000000e0202','c49a0000-0000-4000-8000-00000000d001','c49a0000-0000-4000-8000-0000000e0101',2,'Slot 2',1),
 ('c49a0000-0000-4000-8000-0000000e0203','c49a0000-0000-4000-8000-00000000d001','c49a0000-0000-4000-8000-0000000e0102',1,'Slot 1',0),
 ('c49a0000-0000-4000-8000-0000000e0204','c49a0000-0000-4000-8000-00000000d001','c49a0000-0000-4000-8000-0000000e0102',2,'Slot 2',1),
 ('c49a0000-0000-4000-8000-0000000e0209','c49a0000-0000-4000-8000-00000000d002','c49a0000-0000-4000-8000-0000000e0103',1,'Slot 1',0);
set local session_replication_role=origin;

do $t$declare ws uuid:='c49a0000-0000-4000-8000-00000000d001';
 a1 text:='c49a0000-0000-4000-8000-0000000e0201';a2 text:='c49a0000-0000-4000-8000-0000000e0202';
 b1 text:='c49a0000-0000-4000-8000-0000000e0203';b2 text:='c49a0000-0000-4000-8000-0000000e0204';x1 text:='c49a0000-0000-4000-8000-0000000e0209';
 outsider uuid:='c49a0000-0000-4000-8000-0000000000a2';reader uuid:='c49a0000-0000-4000-8000-0000000000a3';
 r jsonb;again jsonb;e text;rv bigint;draft bigint;series jsonb;final_series jsonb;before jsonb;after jsonb;shown jsonb;copy jsonb;
 hide_sql text:='select public.eps_set_slots_hidden(%L::uuid,%L::jsonb,%L)';
begin
 select draft_revision into draft from eps.workspaces where id=ws;
 series:=pg_temp.as_user(format('select public.eps_create_presentation_series(%L::jsonb,%L)',jsonb_build_object('workspace_id',ws,'output_type','shortlist'),'m49-series-key-000001'));
 final_series:=pg_temp.as_user(format('select public.eps_create_presentation_series(%L::jsonb,%L)',jsonb_build_object('workspace_id',ws,'output_type','final'),'m49-series-key-000002'));
 perform pg_temp.ok('series_145',series->>'template_version'='1.4.5');
 before:=pg_temp.as_user(format('select public.eps_get_workspace_review(%L::uuid,%L::uuid,null)',ws,series->>'id'));
 perform pg_temp.ok('review_before_all_slots',pg_temp.slide_slots(before)=array[a1,a2,b1,b2],to_jsonb(pg_temp.slide_slots(before)));
 select row_version into rv from eps.workspaces where id=ws;

 -- The slot DTO carries hidden=false for a current client.
 perform set_config('request.headers','{"x-eps-contract":"1"}',true);
 r:=jsonb_build_array(eps.specs_slot_dto(a1::uuid),eps.specs_slot_dto(b2::uuid));
 perform set_config('request.headers','',true);
 perform pg_temp.ok('slot_dto_hidden_false',(select bool_and((v->>'hidden')='false') from jsonb_array_elements(r) v));

 -- Validation.
 e:=pg_temp.err(format(hide_sql,ws,jsonb_build_object('row_version',rv,'slot_ids',jsonb_build_array(a1),'hidden',true),null));
 perform pg_temp.ok('key_required',e<>'none',to_jsonb(e));
 e:=pg_temp.err(format(hide_sql,ws,jsonb_build_object('row_version',rv,'slot_ids',jsonb_build_array(a1),'hidden','yes'),'m49-key-bad-0000001'));
 perform pg_temp.ok('hidden_boolean',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(format(hide_sql,ws,jsonb_build_object('row_version',rv,'slot_ids','[]'::jsonb,'hidden',true),'m49-key-bad-0000002'));
 perform pg_temp.ok('slots_required',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(format(hide_sql,ws,jsonb_build_object('row_version',rv,'slot_ids',jsonb_build_array(a1),'hidden',true,'extra',1),'m49-key-bad-0000003'));
 perform pg_temp.ok('unknown_field',e<>'none',to_jsonb(e));
 e:=pg_temp.err(format(hide_sql,ws,jsonb_build_object('row_version',rv,'slot_ids',jsonb_build_array(a1,x1),'hidden',true),'m49-key-bad-0000004'));
 perform pg_temp.ok('foreign_slot',e='RESOURCE_NOT_FOUND',to_jsonb(e));
 e:=pg_temp.err(format(hide_sql,ws,jsonb_build_object('row_version',rv-1+100,'slot_ids',jsonb_build_array(a1),'hidden',true),'m49-key-bad-0000005'));
 perform pg_temp.ok('stale_workspace',e='STALE_RESOURCE_VERSION',to_jsonb(e));
 e:=pg_temp.err_as(outsider,format(hide_sql,ws,jsonb_build_object('row_version',rv,'slot_ids',jsonb_build_array(a1),'hidden',true),'m49-key-bad-0000006'));
 perform pg_temp.ok('outsider_denied',e='RESOURCE_NOT_FOUND',to_jsonb(e));
 e:=pg_temp.err_as(reader,format(hide_sql,ws,jsonb_build_object('row_version',rv,'slot_ids',jsonb_build_array(a1),'hidden',true),'m49-key-bad-0000007'));
 perform pg_temp.ok('reader_denied',e<>'none',to_jsonb(e));
 perform pg_temp.ok('nothing_hidden_yet',not exists(select 1 from eps.slots where workspace_id=ws and hidden));

 -- Hide a2 and b1: the answer, the new workspace revision, slot revisions, unpublished changes.
 r:=pg_temp.as_user(format(hide_sql,ws,jsonb_build_object('row_version',rv,'slot_ids',jsonb_build_array(b1,a2),'hidden',true),'m49-hide-key-0000001'));
 perform pg_temp.ok('hide_shape',(select array_agg(k order by k) from jsonb_object_keys(r) k)=array['hidden','slots','workspace_id','workspace_row_version']
  and (r->>'workspace_row_version')::bigint=rv+1 and (r->>'hidden')::boolean and jsonb_array_length(r->'slots')=2
  and (select bool_and((v->>'hidden')::boolean and (v->>'row_version')::bigint=2) from jsonb_array_elements(r->'slots') v),r-'slots');
 perform pg_temp.ok('hide_stored',(select array_agg(id::text order by id) from eps.slots where workspace_id=ws and hidden)=array[a2,b1]);
 perform pg_temp.ok('hide_draft_revision',(select draft_revision from eps.workspaces where id=ws)>draft);
 -- Replay returns the same answer and changes nothing.
 again:=pg_temp.as_user(format(hide_sql,ws,jsonb_build_object('row_version',rv,'slot_ids',jsonb_build_array(b1,a2),'hidden',true),'m49-hide-key-0000001'));
 perform pg_temp.ok('replay_same',again=r and (select row_version from eps.workspaces where id=ws)=rv+1);
 -- Same key, other body: refused.
 e:=pg_temp.err(format(hide_sql,ws,jsonb_build_object('row_version',rv,'slot_ids',jsonb_build_array(a1),'hidden',true),'m49-hide-key-0000001'));
 perform pg_temp.ok('key_reuse_refused',e<>'none',to_jsonb(e));

 -- Review: hidden slots print nothing, in every lane, and the fingerprint changes.
 after:=pg_temp.as_user(format('select public.eps_get_workspace_review(%L::uuid,%L::uuid,null)',ws,series->>'id'));
 perform pg_temp.ok('review_skips_hidden',pg_temp.slide_slots(after)=array[a1,b2],to_jsonb(pg_temp.slide_slots(after)));
 perform pg_temp.ok('fingerprint_changes',after->>'input_fingerprint'<>before->>'input_fingerprint');
 perform pg_temp.ok('no_issue_for_hidden',not exists(select 1 from jsonb_array_elements(after->'issues') v where v->>'entity_id' in(a2,b1)),after->'issues');
 r:=pg_temp.as_user(format('select public.eps_get_workspace_review(%L::uuid,%L::uuid,null)',ws,final_series->>'id'));
 perform pg_temp.ok('final_lane_skips_hidden',pg_temp.slide_slots(r)=array[a1,b2],to_jsonb(pg_temp.slide_slots(r)));

 -- Hiding an already hidden slot with a shown one only changes the shown one.
 select row_version into rv from eps.workspaces where id=ws;
 r:=pg_temp.as_user(format(hide_sql,ws,jsonb_build_object('row_version',rv,'slot_ids',jsonb_build_array(a2,b2),'hidden',true),'m49-hide-key-0000002'));
 perform pg_temp.ok('hide_mixed_only_changes_shown',(select row_version from eps.slots where id=a2::uuid)=2 and (select row_version from eps.slots where id=b2::uuid)=2);
 -- A role with every slot hidden prints nothing.
 r:=pg_temp.as_user(format('select public.eps_get_workspace_review(%L::uuid,%L::uuid,null)',ws,series->>'id'));
 perform pg_temp.ok('hidden_role_prints_nothing',pg_temp.slide_slots(r)=array[a1],to_jsonb(pg_temp.slide_slots(r)));

 -- Copies: a copy lists only its shown slots in the capture.
 select row_version into rv from eps.workspaces where id=ws;
 copy:=pg_temp.as_user(format('select public.eps_create_copy(%L::uuid,%L::jsonb,%L)',ws,jsonb_build_object('row_version',rv,'slot_ids',jsonb_build_array(a1,a2)),'m49-copy-key-0000001'));
 r:=pg_temp.as_user(format('select public.eps_get_workspace_review(%L::uuid,%L::uuid,null)',ws,series->>'id'));
 perform pg_temp.ok('copy_capture_skips_hidden',r#>'{presentation,copies,0,slot_ids}'=jsonb_build_array(a1),r#>'{presentation,copies}');

 -- Show them all again: the deck is back to four slides.
 select row_version into rv from eps.workspaces where id=ws;
 shown:=pg_temp.as_user(format(hide_sql,ws,jsonb_build_object('row_version',rv,'slot_ids',jsonb_build_array(a2,b1,b2),'hidden',false),'m49-show-key-0000001'));
 perform pg_temp.ok('show_shape',not (shown->>'hidden')::boolean and (select bool_and(not (v->>'hidden')::boolean) from jsonb_array_elements(shown->'slots') v),shown-'slots');
 r:=pg_temp.as_user(format('select public.eps_get_workspace_review(%L::uuid,%L::uuid,null)',ws,series->>'id'));
 perform pg_temp.ok('show_restores',pg_temp.slide_slots(r)=array[a1,a2,b1,b2] and r#>'{presentation,copies,0,slot_ids}'=jsonb_build_array(a1,a2),to_jsonb(pg_temp.slide_slots(r)));

 -- A retired slot cannot be hidden.
 set local session_replication_role=replica;
 update eps.slots set archived_at=clock_timestamp() where id=b2::uuid;
 set local session_replication_role=origin;
 select row_version into rv from eps.workspaces where id=ws;
 e:=pg_temp.err(format(hide_sql,ws,jsonb_build_object('row_version',rv,'slot_ids',jsonb_build_array(b2),'hidden',true),'m49-hide-key-0000003'));
 perform pg_temp.ok('retired_slot_refused',e='RESOURCE_NOT_FOUND',to_jsonb(e));
end$t$;

-- A previous client (no x-eps-contract header) does not see the new key.
do $p$declare r jsonb;begin
 perform set_config('request.headers','{"x-other":"1"}',true);
 r:=eps.specs_slot_dto('c49a0000-0000-4000-8000-0000000e0201');
 perform set_config('request.headers','',true);
 perform pg_temp.ok('previous_client_no_hidden',not (r ? 'hidden') and not (r ? 'presentation_note'));
 perform set_config('request.headers','{"x-eps-contract":"1"}',true);
 perform pg_temp.ok('current_client_hidden',eps.specs_slot_dto('c49a0000-0000-4000-8000-0000000e0201') ? 'hidden');
end$p$;

select jsonb_object_agg(key,value) from m49_result;
rollback;

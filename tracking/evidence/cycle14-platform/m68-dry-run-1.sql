begin; set local lock_timeout='3s'; set local statement_timeout='60s';
set local role postgres;
select set_config('m68.apply0', clock_timestamp()::text, true);
-- m68: project lifecycle for Claude and clearer client refusals (cycle 14, Breadfast test 2026-12-07). Additive.
--
-- Why. The Breadfast run left 11 "Breadfast" projects. Nine were already archived on the Projects page (the m42 Studio
-- archive in eps.project_folders), yet find_project still listed all of them, because it read eps_list_projects,
-- which knows only public.projects.archived_at. Claude also had no way to archive a project or to mark a run as a
-- test. Setting the client name or logo failed with CAPABILITY_REQUIRED "Canonical client write permission is
-- required." although the real cause was that the project has no client record linked (10 of the 11 projects).
--
-- Archive choice (owner decision 2026-12-07: archive only). eps_api_owner may update only name/row_version/updated_at
-- on the shared central public.projects, so Studio does not set public.projects.archived_at. The archive stays the
-- m42 Studio archive (eps.project_folders.archived_at, restorable, already on the Projects page). Nothing here
-- deletes or changes a public.projects or public.clients row.
--
-- 1. eps.project_labels: Studio labels per project (only 'test' for now). removed_at = label taken off; rows are
--    never deleted. Read with project visibility; written with projects.write and write access to the project.
-- 2. public.eps_set_project_label(project_id, {label, on}, key): projects.write + write access to the project.
--    Idempotency-Key required; audit project_label.update. Returns the project's folder item (with labels).
-- 3. eps.project_folder_dto gains labels (text[] of active labels). Body replaced in place (md5 pinned).
-- 4. public.eps_list_project_folders accepts label ('test': only labelled projects) and project_id (that one
--    project's folder, archived or not, ignoring view/scope/group). Body replaced in place (md5 pinned).
-- 5. public.eps_update_project refusals say what is wrong (body replaced in place, md5 pinned; rules unchanged):
--      CLIENT_NOT_LINKED (409)        client_name/client_logo_asset_id on a project with no client record
--      CLIENT_WRITE_NOT_GRANTED (403) the client exists but the caller has no writable client membership
--      STALE_CLIENT_VERSION (409)     expected_client_row_version is not the client's row_version (current one given)
--      CLIENT_LOGO_NOT_READY (422)    client_logo_asset_id is not a finished client_logo upload
-- Owners and grants of replaced functions are kept and re-checked. Requires m42 and m47. A second run is refused.
set local search_path='';

do $m68_target$begin
 if current_user<>'postgres'then raise exception'M68_TARGET_REQUIRED';end if;
 if to_regclass('eps.project_folders')is null or to_regprocedure('public.eps_list_project_folders(jsonb)')is null then raise exception'M68_REQUIRES_M42';end if;
 if to_regprocedure('public.eps_list_project_members(uuid)')is null then raise exception'M68_REQUIRES_M47';end if;
 if to_regclass('eps.project_labels')is not null or to_regprocedure('public.eps_set_project_label(uuid,jsonb,text)')is not null then raise exception'M68_ALREADY_APPLIED';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='public.eps_update_project(uuid,jsonb,text)'::regprocedure)<>'09a50787ac6021a842fa068f0f6eba31'
 or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.project_folder_dto(uuid,text)'::regprocedure)<>'902a76eff391f413f7f57008cb63aeec'
 or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='public.eps_list_project_folders(jsonb)'::regprocedure)<>'abb86320e42a1446cd1971611cfbe2cd'
 then raise exception'M68_TARGET_CHANGED';end if;
end$m68_target$;

create temp table m68_acl as select oid,proowner,proacl::text acl from pg_proc where oid in('public.eps_update_project(uuid,jsonb,text)'::regprocedure,
 'eps.project_folder_dto(uuid,text)'::regprocedure,'public.eps_list_project_folders(jsonb)'::regprocedure);

-- 1. Labels -----------------------------------------------------------------------------------------------------------
create table eps.project_labels(
 project_id uuid not null references public.projects(id)on delete cascade,
 label text not null check(label in('test')),
 removed_at timestamptz,
 set_by uuid references auth.users(id)on delete set null,
 row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 primary key(project_id,label)
);
comment on table eps.project_labels is 'm68: Studio labels of a canonical project (test). removed_at = taken off; never deleted. Never changes public.projects.';
create index project_labels_active_idx on eps.project_labels(label,project_id)where removed_at is null;
alter table eps.project_labels enable row level security;alter table eps.project_labels force row level security;
revoke all on eps.project_labels from public,anon,authenticated,service_role;
grant select,insert(project_id,label,removed_at,set_by),update(removed_at,set_by,row_version,updated_at)on eps.project_labels to eps_api_owner;
create policy project_labels_read on eps.project_labels for select to eps_api_owner using(eps.project_scope(project_id,false));
create policy project_labels_insert on eps.project_labels for insert to eps_api_owner with check(eps.project_access(project_id,true)and set_by=auth.uid());
create policy project_labels_update on eps.project_labels for update to eps_api_owner using(eps.project_access(project_id,true))with check(eps.project_access(project_id,true)and set_by=auth.uid());

-- 3. Folder item with labels (the m42 body plus one key) ----------------------------------------------------------------
create or replace function eps.project_folder_dto(p_project uuid,p_q text default'')returns jsonb language sql stable security invoker set search_path=''as $$
 select eps.project_dto(p.id)||jsonb_build_object(
  'folder',jsonb_build_object('color_key',f.color_key,'pinned',f.pinned_at is not null,'pinned_at',f.pinned_at,
   'archived',f.archived_at is not null,'archived_at',f.archived_at,'group_id',case when g.archived_at is null then f.group_id end,
   'sort_key',f.sort_key,'row_version',coalesce(f.row_version,0)),
  'workspace_updated_at',w.updated_at,
  'presentations',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'output_type',s.output_type,
     'latest_ready_version_id',s.latest_ready_version_id,'latest_ready_version_no',s.latest_ready_version_no,'updated_at',s.updated_at)order by s.hit desc,s.updated_at desc,s.id)
   from(select s.id,s.title,s.output_type,s.latest_ready_version_id,s.latest_ready_version_no,s.updated_at,(p_q<>''and s.title ilike eps.folder_like(p_q))hit
    from eps.presentation_series s where s.workspace_id=w.id and not s.archived
    order by(p_q<>''and s.title ilike eps.folder_like(p_q))desc,s.updated_at desc,s.id limit 6)s),'[]'::jsonb),
  'presentation_count',(select count(*)from eps.presentation_series s where s.workspace_id=w.id and not s.archived),
  'matched_presentation_ids',case when p_q=''then'[]'::jsonb else coalesce((select jsonb_agg(s.id order by s.updated_at desc,s.id)
   from eps.presentation_series s where s.workspace_id=w.id and not s.archived and s.title ilike eps.folder_like(p_q)),'[]'::jsonb)end,
  'labels',coalesce((select jsonb_agg(l.label order by l.label)from eps.project_labels l where l.project_id=p.id and l.removed_at is null),'[]'::jsonb))
 from public.projects p left join eps.project_folders f on f.project_id=p.id left join eps.project_groups g on g.id=f.group_id
 left join eps.workspaces w on w.project_id=p.id and w.archived_at is null
 where p.id=p_project and p.archived_at is null
$$;

-- 4. List with label and project_id ------------------------------------------------------------------------------------
create or replace function public.eps_list_project_folders(p_options jsonb default'{}')returns jsonb language plpgsql stable security definer set search_path=''as $$
declare q text:='';view_value text:='active';scope_value text:='group';grp uuid;maximum integer:=25;skip integer:=0;ids uuid[];items jsonb;wanted_label text;one_project uuid;begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_options,array['q','view','group_id','scope','cursor','limit','label','project_id']);
 if p_options?'q'then
  if jsonb_typeof(p_options->'q')is distinct from'string'or length(p_options->>'q')>500 then perform eps.fail('INVALID_REQUEST','Invalid search.',400);end if;
  q:=btrim(p_options->>'q');end if;
 if p_options?'view'then view_value:=p_options->>'view';
  if jsonb_typeof(p_options->'view')is distinct from'string'or view_value not in('active','archived')then perform eps.fail('INVALID_REQUEST','View is active or archived.',400);end if;end if;
 if p_options?'scope'then scope_value:=p_options->>'scope';
  if jsonb_typeof(p_options->'scope')is distinct from'string'or scope_value not in('group','all')then perform eps.fail('INVALID_REQUEST','Scope is group or all.',400);end if;end if;
 if p_options?'label'and jsonb_typeof(p_options->'label')<>'null'then
  if jsonb_typeof(p_options->'label')is distinct from'string'or(p_options->>'label')not in('test')then perform eps.fail('INVALID_REQUEST','The only project label is test.',400);end if;
  wanted_label:=p_options->>'label';end if;
 if p_options?'project_id'and jsonb_typeof(p_options->'project_id')<>'null'then
  if jsonb_typeof(p_options->'project_id')<>'string'then perform eps.fail('INVALID_REQUEST','The project identifier is invalid.',400);end if;
  one_project:=eps.input_uuid(p_options->>'project_id');end if;
 if p_options?'group_id'and jsonb_typeof(p_options->'group_id')<>'null'then
  if jsonb_typeof(p_options->'group_id')<>'string'then perform eps.fail('INVALID_REQUEST','The group identifier is invalid.',400);end if;
  grp:=eps.input_uuid(p_options->>'group_id');
  if not exists(select 1 from eps.project_groups g where g.id=grp and g.archived_at is null)then perform eps.fail('RESOURCE_NOT_FOUND','Group not found.',404);end if;end if;
 if p_options?'cursor'and jsonb_typeof(p_options->'cursor')<>'null'then
  if jsonb_typeof(p_options->'cursor')<>'string'or(p_options->>'cursor')!~'^[1-9][0-9]{0,5}$'then perform eps.fail('INVALID_REQUEST','Invalid cursor.',400);end if;
  skip:=(p_options->>'cursor')::integer;end if;
 if p_options?'limit'then
  if jsonb_typeof(p_options->'limit')is distinct from'number'or(p_options->>'limit')!~'^[1-9][0-9]{0,2}$'or(p_options->>'limit')::integer>100 then perform eps.fail('INVALID_REQUEST','Invalid page size.',400);end if;
  maximum:=(p_options->>'limit')::integer;end if;
 select coalesce(array_agg(x.id order by x.n),array[]::uuid[])into ids from(
  select p.id,row_number()over(order by(f.pinned_at is null),f.sort_key nulls last,p.id)n
  from public.projects p left join public.clients c on c.id=p.client_id left join eps.project_folders f on f.project_id=p.id
  left join eps.project_groups g on g.id=f.group_id left join eps.workspaces w on w.project_id=p.id and w.archived_at is null
  where p.archived_at is null
   and(one_project is not null and p.id=one_project or one_project is null
    and(case when view_value='active'then f.archived_at is null else f.archived_at is not null end)
    and(scope_value='all'or view_value='archived'or(case when g.archived_at is null then f.group_id end)is not distinct from grp))
   and(wanted_label is null or exists(select 1 from eps.project_labels l where l.project_id=p.id and l.label=wanted_label and l.removed_at is null))
   and(q=''or(p.name||' '||coalesce(c.name,''))ilike eps.folder_like(q)
    or exists(select 1 from eps.presentation_series s where s.workspace_id=w.id and not s.archived and s.title ilike eps.folder_like(q)))
  order by 2 offset skip limit maximum+1)x;
 select coalesce(jsonb_agg(eps.project_folder_dto(i.id,q)order by i.n),'[]'::jsonb)into items from unnest(ids[1:maximum])with ordinality i(id,n);
 return jsonb_build_object('data',items,'page',jsonb_build_object('next_cursor',case when cardinality(ids)>maximum then(skip+maximum)::text end));
end$$;

-- 2. Set or remove a label -----------------------------------------------------------------------------------------------
create function public.eps_set_project_label(p_project_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare payload jsonb;cached jsonb;wanted text;turn_on boolean;stamp timestamptz:=clock_timestamp();begin
 perform eps.require_capability('projects.write');
 perform eps.check_input(p_input,array['label','on']);
 if jsonb_typeof(p_input->'label')is distinct from'string'or(p_input->>'label')not in('test')then perform eps.fail('INVALID_REQUEST','The only project label is test.',400);end if;
 if jsonb_typeof(p_input->'on')is distinct from'boolean'then perform eps.fail('INVALID_REQUEST','Say on: true to add the label or false to take it off.',400);end if;
 wanted:=p_input->>'label';turn_on:=(p_input->>'on')::boolean;
 perform eps.folder_key(p_idempotency_key);
 if p_project_id is null or not exists(select 1 from public.projects p where p.id=p_project_id and p.archived_at is null and eps.project_access(p.id,true))then
  perform eps.fail('RESOURCE_NOT_FOUND','Editable project not found.',404);end if;
 payload:=jsonb_build_object('id',p_project_id,'input',p_input);
 cached:=eps.idempotency_begin('project_label.update',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 if turn_on then
  insert into eps.project_labels as l(project_id,label,removed_at,set_by)values(p_project_id,wanted,null,auth.uid())
  on conflict(project_id,label)do update set removed_at=null,set_by=auth.uid(),row_version=l.row_version+1,updated_at=stamp where l.removed_at is not null;
 else
  update eps.project_labels set removed_at=stamp,set_by=auth.uid(),row_version=row_version+1,updated_at=stamp
   where project_id=p_project_id and label=wanted and removed_at is null;
 end if;
 return eps.finish_mutation('project_label.update',p_idempotency_key,payload,eps.project_folder_dto(p_project_id,''),p_project_id);
end$$;

-- 5. Client refusals that name the cause (the m01 body; only the refusals changed) ---------------------------------------
create or replace function public.eps_update_project(p_project_id uuid,p_input jsonb,p_idempotency_key text default null) returns jsonb language plpgsql security definer set search_path = '' as $$ declare p public.projects; c public.clients; result jsonb; payload jsonb; client_changed boolean; logo uuid; begin
  perform eps.require_capability('projects.write'); perform eps.check_input(p_input,array['row_version','name','client_name','client_logo_asset_id','expected_client_row_version']);
  select * into p from public.projects where id=p_project_id and eps.project_access(id,true);
  if not found then perform eps.fail('RESOURCE_NOT_FOUND','Editable project not found.',404); end if;
  -- m68: say which part is missing instead of a generic permission refusal.
  if (p_input?'client_name' or p_input?'client_logo_asset_id') and p.client_id is null then perform eps.fail('CLIENT_NOT_LINKED','This project has no client record linked.',409); end if;
  if (p_input?'client_name' or p_input?'client_logo_asset_id') and not eps.client_access(p.client_id,true) then perform eps.fail('CLIENT_WRITE_NOT_GRANTED','You cannot edit this client record.',403); end if;
  payload:=jsonb_build_object('id',p_project_id,'input',p_input); result:=eps.idempotency_begin('update_project',p_idempotency_key,payload); if result is not null then return result; end if;
  select * into p from public.projects where id=p_project_id and eps.project_access(id,true) for update;
  if not found then perform eps.fail('RESOURCE_NOT_FOUND','Editable project not found.',404); end if;
  if eps.expected_version(p_input)<>p.row_version then perform eps.fail('STALE_RESOURCE_VERSION','Reload the project before saving.',409,p.row_version); end if;
  client_changed:=p_input?'client_name' or p_input?'client_logo_asset_id';
  if client_changed then
    if p.client_id is null then perform eps.fail('CLIENT_NOT_LINKED','This project has no client record linked.',409); end if;
    if not eps.client_access(p.client_id,true) then perform eps.fail('CLIENT_WRITE_NOT_GRANTED','You cannot edit this client record.',403); end if;
    select * into c from public.clients where id=p.client_id for update;
    if not found then perform eps.fail('RESOURCE_NOT_FOUND','Client not found.',404); end if;
    if eps.expected_version(p_input,'expected_client_row_version')<>c.row_version then perform eps.fail('STALE_CLIENT_VERSION','Reload the client before saving.',409,c.row_version); end if;
    if p_input?'client_logo_asset_id' then
      if p_input->'client_logo_asset_id'='null'::jsonb then logo:=null; else logo:=eps.input_uuid(eps.input_text(p_input,'client_logo_asset_id',200)); end if;
      if logo is not null and not exists(select 1 from eps.media_assets a where a.id=logo and a.status='ready' and a.purpose='client_logo') then perform eps.fail('CLIENT_LOGO_NOT_READY','The logo is not a finished client logo upload.',422); end if;
      perform eps.require_ready_logo(logo);
    else logo:=c.logo_asset_id; end if;
    update public.clients set name=case when p_input?'client_name' then eps.input_text(p_input,'client_name') else c.name end,logo_asset_id=logo,row_version=row_version+1,updated_at=now() where id=c.id;
  end if;
  update public.projects set name=case when p_input?'name' then eps.input_text(p_input,'name') else p.name end,row_version=row_version+1,updated_at=now() where id=p.id;
  result:=eps.project_dto(p.id); return eps.finish_mutation('update_project',p_idempotency_key,payload,result,p.id);
end $$;

-- Ownership, grants and checks ------------------------------------------------------------------------------------------
do $m68_owner$begin
 grant create on schema public to eps_api_owner;
 alter function public.eps_set_project_label(uuid,jsonb,text) owner to eps_api_owner;
 revoke all on function public.eps_set_project_label(uuid,jsonb,text) from public,anon,authenticated,service_role;
 grant execute on function public.eps_set_project_label(uuid,jsonb,text) to authenticated;
 revoke create on schema public from eps_api_owner;
end$m68_owner$;

do $m68_check$begin
 if(select count(*)from pg_proc p join pg_temp.m68_acl a on a.oid=p.oid and a.proowner=p.proowner and a.acl=p.proacl::text)<>3 then raise exception'M68_ACL_CHANGED';end if;
 if(select position('CLIENT_NOT_LINKED' in prosrc)from pg_proc where oid='public.eps_update_project(uuid,jsonb,text)'::regprocedure)=0
 or(select position('project_labels' in prosrc)from pg_proc where oid='eps.project_folder_dto(uuid,text)'::regprocedure)=0
 or(select position('wanted_label' in prosrc)from pg_proc where oid='public.eps_list_project_folders(jsonb)'::regprocedure)=0
 then raise exception'M68_NOT_APPLIED';end if;
 if pg_get_userbyid((select proowner from pg_proc where oid='public.eps_set_project_label(uuid,jsonb,text)'::regprocedure))<>'eps_api_owner'
 or has_function_privilege('anon','public.eps_set_project_label(uuid,jsonb,text)','execute')
 or not has_function_privilege('authenticated','public.eps_set_project_label(uuid,jsonb,text)','execute')
 then raise exception'M68_GRANTS_UNEXPECTED';end if;
end$m68_check$;
drop table pg_temp.m68_acl;

select set_config('m68.applied', (clock_timestamp()-current_setting('m68.apply0')::timestamptz)::text, true);
reset role;

create temp table m68_out(step text, ok boolean, info text) on commit drop;
grant all on m68_out to public;
create function pg_temp.who() returns uuid language sql as $$
 select m.principal_id from public.project_memberships m where m.project_id='8b2852b8-2561-433c-9034-c3d1cfef1103' and m.active and m.can_write
  and exists(select 1 from public.app_capability_grants g where g.principal_id=m.principal_id and g.capability='projects.write' and g.active)
  and exists(select 1 from public.project_memberships m2 where m2.principal_id=m.principal_id and m2.project_id='0e53cead-c6cf-4ca7-86c9-0a24ad8c5b39' and m2.active and m2.can_write)
 order by m.principal_id limit 1 $$;
select set_config('m68.who', pg_temp.who()::text, true);
select set_config('m68.t0', clock_timestamp()::text, true);
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub',current_setting('m68.who'),'role','authenticated','is_anonymous',false)::text, true), set_config('request.jwt.claim.sub', current_setting('m68.who'), true);
do $t$ declare r jsonb; v bigint; t0 timestamptz; begin
 -- 1. client name on a project with no client record
 select row_version into v from public.projects where id='8b2852b8-2561-433c-9034-c3d1cfef1103';
 begin perform public.eps_update_project('8b2852b8-2561-433c-9034-c3d1cfef1103', jsonb_build_object('row_version',v,'client_name','Breadfast'), 'm68-dry-client-0000001');
  insert into pg_temp.m68_out values('client_not_linked', false, 'no error');
 exception when others then insert into pg_temp.m68_out values('client_not_linked', sqlerrm='CLIENT_NOT_LINKED', sqlerrm); end;
 -- 2. label on
 t0:=clock_timestamp();
 r:=public.eps_set_project_label('8b2852b8-2561-433c-9034-c3d1cfef1103','{"label":"test","on":true}','m68-dry-label-on-000001');
 insert into pg_temp.m68_out values('label_on', r->'labels'='["test"]'::jsonb, (r->'labels')::text||' '||(clock_timestamp()-t0)::text);
 r:=public.eps_set_project_label('8b2852b8-2561-433c-9034-c3d1cfef1103','{"label":"test","on":true}','m68-dry-label-on-000001');
 insert into pg_temp.m68_out values('label_replay', r->'labels'='["test"]'::jsonb, (r->'labels')::text);
 r:=public.eps_set_project_label('0e53cead-c6cf-4ca7-86c9-0a24ad8c5b39','{"label":"test","on":true}','m68-dry-label-on-000002');
 -- 3. list by label (active view, all scope): the archived folder 0e53 is not in the active view
 t0:=clock_timestamp();
 r:=public.eps_list_project_folders('{"label":"test","scope":"all","limit":25}');
 insert into pg_temp.m68_out values('list_label_active', jsonb_array_length(r->'data')=1 and r->'data'->0->>'id'='8b2852b8-2561-433c-9034-c3d1cfef1103', jsonb_array_length(r->'data')::text||' '||(clock_timestamp()-t0)::text);
 r:=public.eps_list_project_folders('{"label":"test","view":"archived","limit":25}');
 insert into pg_temp.m68_out values('list_label_archived', jsonb_array_length(r->'data')=1 and r->'data'->0->>'id'='0e53cead-c6cf-4ca7-86c9-0a24ad8c5b39', jsonb_array_length(r->'data')::text);
 -- 4. one project's folder regardless of view
 r:=public.eps_list_project_folders('{"project_id":"0e53cead-c6cf-4ca7-86c9-0a24ad8c5b39"}');
 insert into pg_temp.m68_out values('project_id_archived', jsonb_array_length(r->'data')=1 and (r->'data'->0->'folder'->>'archived')::boolean, (r->'data'->0->'folder')::text);
 -- 5. q search breadfast, active, all
 t0:=clock_timestamp();
 r:=public.eps_list_project_folders('{"q":"breadfast","scope":"all","limit":25}');
 insert into pg_temp.m68_out values('q_active', true, jsonb_array_length(r->'data')::text||' active breadfast '||(clock_timestamp()-t0)::text);
 -- 6. label off
 r:=public.eps_set_project_label('8b2852b8-2561-433c-9034-c3d1cfef1103','{"label":"test","on":false}','m68-dry-label-off-00001');
 insert into pg_temp.m68_out values('label_off', r->'labels'='[]'::jsonb, (r->'labels')::text);
 -- 7. bad label
 begin perform public.eps_set_project_label('8b2852b8-2561-433c-9034-c3d1cfef1103','{"label":"demo","on":true}','m68-dry-label-bad-00001'); insert into pg_temp.m68_out values('bad_label', false, 'no error');
 exception when others then insert into pg_temp.m68_out values('bad_label', sqlerrm='INVALID_REQUEST', sqlerrm); end;
 -- 8. stale project version still reported
 begin perform public.eps_update_project('8b2852b8-2561-433c-9034-c3d1cfef1103', jsonb_build_object('row_version',v+100,'name','x'), 'm68-dry-stale-000000001'); insert into pg_temp.m68_out values('stale', false, 'no error');
 exception when others then insert into pg_temp.m68_out values('stale', sqlerrm='STALE_RESOURCE_VERSION', sqlerrm); end;
end $t$;
reset role;
select current_setting('m68.applied') apply_time, string_agg(format('%s %s %s', case when ok then 'PASS' else 'FAIL' end, step, info), E'\n') result, current_setting('m68.who') is not null has_user, (clock_timestamp()-current_setting('m68.t0')::timestamptz)::text total from pg_temp.m68_out;
rollback;

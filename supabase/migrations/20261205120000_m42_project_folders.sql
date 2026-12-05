-- m42: project folders on the Projects page (cycle 11; owner decision 2026-12-05). Additive, forward-only.
--
-- The Projects page shows every project as a folder whose papers are its saved presentations. Team-wide (not per
-- user) the owner can colour a folder, pin it, archive it (restorable; never a delete), move it into a group folder
-- and drag it into a new position. None of this is a fact about the project: the canonical public.projects and
-- public.clients rows are NOT altered. Studio keeps its own display rows beside them.
--
-- 1. eps.project_groups: team-wide group folders (name, colour, order, archived_at).
--    eps.project_folders: one optional row per project (colour, pinned_at, archived_at, group_id, sort_key). A
--    project without a row has the defaults (no colour, not pinned, not archived, top level, unsorted).
-- 2. Public RPCs, owned by eps_api_owner like eps_list_projects / eps_update_project, execute to authenticated:
--    eps_list_project_folders(options)   projects.read; the same project visibility as eps_list_projects. Each item is
--                                         the project DTO plus folder, presentations (up to 6 non-archived series of
--                                         the casting workspace, search matches first), presentation_count and
--                                         matched_presentation_ids. q matches project, client or presentation title.
--    eps_update_project_folder(id,input)  projects.write and write access to the project. colour, pinned, archived,
--                                         group_id, before_id/after_id (reorder inside the folder's place).
--    eps_list_project_groups(options)     projects.read.
--    eps_create_project_group(input)      projects.write.
--    eps_update_project_group(id,input)   projects.write. rename, colour, reorder, archive (its visible projects move
--                                         back to the top level; projects in an archived group read as top level).
--    Writes need an Idempotency-Key, fence row_version (0 before a folder's first save), and record idempotency and
--    audit (project_folder.update, project_group.create, project_group.update).
-- 3. eps_api_owner may read eps.presentation_series of the workspaces it can already read (paper titles).
-- Paging is an offset cursor over the folder order (pinned first, then saved order, then id).
-- Requires m41. A second run is refused (M42_ALREADY_APPLIED). Local/replica only until the owner approves the release.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m42_target$begin
 if current_user<>'postgres'then raise exception'M42_TARGET_REQUIRED';end if;
 if to_regclass('eps.presentation_copies')is null or to_regprocedure('public.eps_list_copies(uuid)')is null then raise exception'M42_REQUIRES_M41';end if;
 if to_regclass('eps.project_folders')is not null or to_regclass('eps.project_groups')is not null
 or to_regprocedure('public.eps_list_project_folders(jsonb)')is not null then raise exception'M42_ALREADY_APPLIED';end if;
end$m42_target$;

create function eps.folder_color_ok(p_key text)returns boolean language sql immutable security invoker set search_path=''as $$
 select p_key in('neutral','green','mint','sky','violet','rose','amber','ink')
$$;

create table eps.project_groups(
 id uuid primary key default gen_random_uuid(),
 name text not null check(length(btrim(name))between 1 and 120 and name!~'[[:cntrl:]]'),
 color_key text not null default'neutral'check(eps.folder_color_ok(color_key)),
 sort_key bigint check(sort_key between 0 and 9007199254740991),
 archived_at timestamptz,
 archived_by uuid references auth.users(id)on delete set null,
 created_by uuid references auth.users(id)on delete set null,
 row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp()
);
comment on table eps.project_groups is 'm42: team-wide group folders on the Projects page. Display organisation only; never an authorization source.';

create table eps.project_folders(
 project_id uuid primary key references public.projects(id)on delete cascade,
 color_key text check(color_key is null or eps.folder_color_ok(color_key)),
 pinned_at timestamptz,
 archived_at timestamptz,
 archived_by uuid references auth.users(id)on delete set null,
 group_id uuid references eps.project_groups(id)on delete set null,
 sort_key bigint check(sort_key between 0 and 9007199254740991),
 row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),
 updated_at timestamptz not null default clock_timestamp()
);
comment on table eps.project_folders is 'm42: team-wide Projects page display of a canonical project (colour, pin, Studio archive, group, order). Never changes public.projects.';
create index project_folders_group_idx on eps.project_folders(group_id)where group_id is not null;

alter table eps.project_groups enable row level security;alter table eps.project_groups force row level security;
alter table eps.project_folders enable row level security;alter table eps.project_folders force row level security;
revoke all on eps.project_groups,eps.project_folders from public,anon,authenticated,service_role;
grant select,insert,update(name,color_key,sort_key,archived_at,archived_by,row_version,updated_at)on eps.project_groups to eps_api_owner;
grant select,insert,update(color_key,pinned_at,archived_at,archived_by,group_id,sort_key,row_version,updated_at)on eps.project_folders to eps_api_owner;
create policy project_groups_read on eps.project_groups for select to eps_api_owner using(eps.has_capability('projects.read'));
create policy project_groups_insert on eps.project_groups for insert to eps_api_owner with check(eps.has_capability('projects.write')and created_by=auth.uid());
create policy project_groups_update on eps.project_groups for update to eps_api_owner using(eps.has_capability('projects.write'))with check(eps.has_capability('projects.write'));
create policy project_folders_read on eps.project_folders for select to eps_api_owner using(eps.project_scope(project_id,false));
-- Reordering renumbers the neighbours too, so a team member with projects.write who can see a project may set its
-- position; every other folder change is fenced to write access on the project inside eps_update_project_folder.
create policy project_folders_insert on eps.project_folders for insert to eps_api_owner with check(eps.project_scope(project_id,false)and eps.has_capability('projects.write'));
create policy project_folders_update on eps.project_folders for update to eps_api_owner using(eps.project_scope(project_id,false)and eps.has_capability('projects.write'))
 with check(eps.project_scope(project_id,false)and eps.has_capability('projects.write'));
-- Paper titles: series of the casting workspaces eps_api_owner can already read (workspaces_read applies inside).
grant select on eps.presentation_series to eps_api_owner;
create policy m42_folder_series_read on eps.presentation_series for select to eps_api_owner using(exists(select 1 from eps.workspaces w where w.id=workspace_id));

create function eps.folder_like(p_q text)returns text language sql immutable security invoker set search_path=''as $$
 select'%'||replace(replace(replace(p_q,'\','\\'),'%','\%'),'_','\_')||'%'
$$;

create function eps.project_folder_dto(p_project uuid,p_q text default'')returns jsonb language sql stable security invoker set search_path=''as $$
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
   from eps.presentation_series s where s.workspace_id=w.id and not s.archived and s.title ilike eps.folder_like(p_q)),'[]'::jsonb)end)
 from public.projects p left join eps.project_folders f on f.project_id=p.id left join eps.project_groups g on g.id=f.group_id
 left join eps.workspaces w on w.project_id=p.id and w.archived_at is null
 where p.id=p_project and p.archived_at is null
$$;

create function eps.project_group_dto(p_group uuid)returns jsonb language sql stable security invoker set search_path=''as $$
 select jsonb_build_object('id',g.id,'name',g.name,'color_key',g.color_key,'sort_key',g.sort_key,'archived',g.archived_at is not null,
  'archived_at',g.archived_at,'row_version',g.row_version,'updated_at',g.updated_at,
  'project_count',(select count(*)from eps.project_folders f join public.projects p on p.id=f.project_id where f.group_id=g.id and f.archived_at is null and p.archived_at is null),
  'projects',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'name',x.name)order by x.ord)from(
    select p.id,p.name,row_number()over(order by(f.pinned_at is null),f.sort_key nulls last,p.id)ord from eps.project_folders f join public.projects p on p.id=f.project_id
    where f.group_id=g.id and f.archived_at is null and p.archived_at is null order by 3 limit 6)x),'[]'::jsonb))
 from eps.project_groups g where g.id=p_group
$$;

create function eps.folder_key(p_key text)returns void language plpgsql immutable security invoker set search_path=''as $$begin
 if p_key is null or length(p_key)not between 16 and 200 or p_key~'[[:cntrl:]]'then perform eps.fail('IDEMPOTENCY_KEY_REQUIRED','Provide a bounded stable Idempotency-Key.',400);end if;
end$$;

create function eps.folder_version(p_input jsonb)returns bigint language plpgsql immutable security invoker set search_path=''as $$begin
 if jsonb_typeof(p_input->'row_version')is distinct from'number'or(p_input->>'row_version')!~'^(0|[1-9][0-9]{0,14})$'then
  perform eps.fail('INVALID_REQUEST','Provide the row_version you read (0 before the first save).',400);end if;
 return(p_input->>'row_version')::bigint;
end$$;

create function eps.folder_place(p_input jsonb,p_self uuid)returns uuid language plpgsql immutable security invoker set search_path=''as $$
declare anchor uuid;begin
 if p_input?'before_id'and p_input?'after_id'then perform eps.fail('INVALID_REQUEST','Give before_id or after_id, not both.',400);end if;
 if not(p_input?'before_id'or p_input?'after_id')then return null;end if;
 if jsonb_typeof(coalesce(p_input->'before_id',p_input->'after_id'))is distinct from'string'then perform eps.fail('INVALID_REQUEST','Name the folder to move next to.',400);end if;
 anchor:=eps.input_uuid(coalesce(p_input->>'before_id',p_input->>'after_id'));
 if anchor=p_self then perform eps.fail('INVALID_REQUEST','A folder cannot move next to itself.',400);end if;
 return anchor;
end$$;

create function public.eps_list_project_folders(p_options jsonb default'{}')returns jsonb language plpgsql stable security definer set search_path=''as $$
declare q text:='';view_value text:='active';scope_value text:='group';grp uuid;maximum integer:=25;skip integer:=0;ids uuid[];items jsonb;begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_options,array['q','view','group_id','scope','cursor','limit']);
 if p_options?'q'then
  if jsonb_typeof(p_options->'q')is distinct from'string'or length(p_options->>'q')>500 then perform eps.fail('INVALID_REQUEST','Invalid search.',400);end if;
  q:=btrim(p_options->>'q');end if;
 if p_options?'view'then view_value:=p_options->>'view';
  if jsonb_typeof(p_options->'view')is distinct from'string'or view_value not in('active','archived')then perform eps.fail('INVALID_REQUEST','View is active or archived.',400);end if;end if;
 if p_options?'scope'then scope_value:=p_options->>'scope';
  if jsonb_typeof(p_options->'scope')is distinct from'string'or scope_value not in('group','all')then perform eps.fail('INVALID_REQUEST','Scope is group or all.',400);end if;end if;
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
   and(case when view_value='active'then f.archived_at is null else f.archived_at is not null end)
   and(scope_value='all'or view_value='archived'or(case when g.archived_at is null then f.group_id end)is not distinct from grp)
   and(q=''or(p.name||' '||coalesce(c.name,''))ilike eps.folder_like(q)
    or exists(select 1 from eps.presentation_series s where s.workspace_id=w.id and not s.archived and s.title ilike eps.folder_like(q)))
  order by 2 offset skip limit maximum+1)x;
 select coalesce(jsonb_agg(eps.project_folder_dto(i.id,q)order by i.n),'[]'::jsonb)into items from unnest(ids[1:maximum])with ordinality i(id,n);
 return jsonb_build_object('data',items,'page',jsonb_build_object('next_cursor',case when cardinality(ids)>maximum then(skip+maximum)::text end));
end$$;

create function public.eps_update_project_folder(p_project_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare item eps.project_folders;payload jsonb;cached jsonb;expected bigint;current_version bigint;stamp timestamptz:=clock_timestamp();
 next_color text;next_pinned timestamptz;next_archived timestamptz;next_archived_by uuid;next_group uuid;next_sort bigint;anchor uuid;anchor_group uuid;ordered uuid[];at integer;
begin
 perform eps.require_capability('projects.write');
 perform eps.check_input(p_input,array['row_version','color_key','pinned','archived','group_id','before_id','after_id']);
 expected:=eps.folder_version(p_input);
 if(select count(*)from jsonb_object_keys(p_input))<2 then perform eps.fail('INVALID_REQUEST','Say what changed.',400);end if;
 if p_input?'color_key'and not(jsonb_typeof(p_input->'color_key')='null'or jsonb_typeof(p_input->'color_key')='string'and eps.folder_color_ok(p_input->>'color_key'))then
  perform eps.fail('INVALID_REQUEST','Choose a colour from the folder palette.',400);end if;
 if p_input?'pinned'and jsonb_typeof(p_input->'pinned')is distinct from'boolean'or p_input?'archived'and jsonb_typeof(p_input->'archived')is distinct from'boolean'then
  perform eps.fail('INVALID_REQUEST','Use true or false.',400);end if;
 if p_input?'group_id'and jsonb_typeof(p_input->'group_id')not in('null','string')then perform eps.fail('INVALID_REQUEST','The group identifier is invalid.',400);end if;
 anchor:=eps.folder_place(p_input,p_project_id);
 perform eps.folder_key(p_idempotency_key);
 if not exists(select 1 from public.projects p where p.id=p_project_id and p.archived_at is null and eps.project_access(p.id,true))then
  perform eps.fail('RESOURCE_NOT_FOUND','Editable project not found.',404);end if;
 payload:=jsonb_build_object('id',p_project_id,'input',p_input);
 cached:=eps.idempotency_begin('project_folder.update',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 -- Reorders of one place serialize, so two moves never interleave their renumbering.
 perform pg_advisory_xact_lock(hashtextextended('eps.project_folders.order',0));
 select * into item from eps.project_folders where project_id=p_project_id for update;
 current_version:=coalesce(item.row_version,0);
 if expected<>current_version then perform eps.fail('STALE_RESOURCE_VERSION','This folder changed. Reload and try again.',409,current_version);end if;
 if current_version=9007199254740991 then perform eps.fail('INVALID_TRANSITION','This folder reached its revision limit.',409);end if;
 next_color:=case when p_input?'color_key'then p_input->>'color_key'else item.color_key end;
 next_pinned:=case when not p_input?'pinned'then item.pinned_at when(p_input->>'pinned')::boolean then coalesce(item.pinned_at,stamp)end;
 next_archived:=case when not p_input?'archived'then item.archived_at when(p_input->>'archived')::boolean then coalesce(item.archived_at,stamp)end;
 next_archived_by:=case when next_archived is null then null when item.archived_at is not null then item.archived_by else auth.uid()end;
 next_group:=case when p_input?'group_id'then case when jsonb_typeof(p_input->'group_id')='null'then null else eps.input_uuid(p_input->>'group_id')end
  else(select f.group_id from eps.project_folders f join eps.project_groups g on g.id=f.group_id where f.project_id=p_project_id and g.archived_at is null)end;
 if next_group is not null and not exists(select 1 from eps.project_groups g where g.id=next_group and g.archived_at is null)then
  perform eps.fail('RESOURCE_NOT_FOUND','Group not found.',404);end if;
 -- Moving into another place without a position puts the folder at the end there.
 next_sort:=case when next_group is distinct from item.group_id then null else item.sort_key end;
 insert into eps.project_folders(project_id,color_key,pinned_at,archived_at,archived_by,group_id,sort_key,row_version,updated_at)
 values(p_project_id,next_color,next_pinned,next_archived,next_archived_by,next_group,next_sort,1,stamp)
 on conflict(project_id)do update set color_key=excluded.color_key,pinned_at=excluded.pinned_at,archived_at=excluded.archived_at,
  archived_by=excluded.archived_by,group_id=excluded.group_id,sort_key=excluded.sort_key,row_version=eps.project_folders.row_version+1,updated_at=stamp;
 if anchor is not null then
  select f.group_id into anchor_group from public.projects p left join eps.project_folders f on f.project_id=p.id left join eps.project_groups g on g.id=f.group_id and g.archived_at is null
   where p.id=anchor and p.archived_at is null and(f.archived_at is null)and(f.group_id is null or g.id is not null);
  if not found or anchor_group is distinct from next_group or next_archived is not null then
   perform eps.fail('INVALID_REQUEST','Move a folder next to an active folder in the same place.',400);end if;
  -- Renumber the visible folders of this place in their shown order with the moved folder at its new position.
  select coalesce(array_agg(x.id order by x.n),array[]::uuid[])into ordered from(
   select p.id,row_number()over(order by(f.pinned_at is null),f.sort_key nulls last,p.id)n from public.projects p left join eps.project_folders f on f.project_id=p.id
   left join eps.project_groups g on g.id=f.group_id
   where p.archived_at is null and f.archived_at is null and(case when g.archived_at is null then f.group_id end)is not distinct from next_group and p.id<>p_project_id)x;
  at:=array_position(ordered,anchor)+case when p_input?'after_id'then 1 else 0 end;
  ordered:=ordered[1:at-1]||p_project_id||ordered[at:];
  insert into eps.project_folders(project_id,sort_key,row_version,updated_at)
  select o.id,o.n*1024,1,stamp from unnest(ordered)with ordinality o(id,n)
  on conflict(project_id)do update set sort_key=excluded.sort_key,updated_at=case when eps.project_folders.project_id=p_project_id then stamp else eps.project_folders.updated_at end
  where eps.project_folders.sort_key is distinct from excluded.sort_key;
 end if;
 return eps.finish_mutation('project_folder.update',p_idempotency_key,payload,eps.project_folder_dto(p_project_id,''),p_project_id);
end$$;

create function public.eps_list_project_groups(p_options jsonb default'{}')returns jsonb language plpgsql stable security definer set search_path=''as $$
declare view_value text:='active';begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_options,array['view']);
 if p_options?'view'then view_value:=p_options->>'view';
  if jsonb_typeof(p_options->'view')is distinct from'string'or view_value not in('active','archived')then perform eps.fail('INVALID_REQUEST','View is active or archived.',400);end if;end if;
 return jsonb_build_object('data',coalesce((select jsonb_agg(eps.project_group_dto(x.id)order by x.n)from(
   select g.id,row_number()over(order by g.sort_key nulls last,g.name,g.id)n from eps.project_groups g
   where case when view_value='active'then g.archived_at is null else g.archived_at is not null end order by 2 limit 200)x),'[]'::jsonb),
  'page',jsonb_build_object('next_cursor',null));
end$$;

create function public.eps_create_project_group(p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare cached jsonb;created eps.project_groups;stamp timestamptz:=clock_timestamp();begin
 perform eps.require_capability('projects.write');
 perform eps.check_input(p_input,array['name','color_key']);
 if jsonb_typeof(p_input->'name')is distinct from'string'or length(btrim(p_input->>'name'))not between 1 and 120 or(p_input->>'name')~'[[:cntrl:]]'then
  perform eps.fail('INVALID_REQUEST','Name the group (1 to 120 characters).',400);end if;
 if p_input?'color_key'and not(jsonb_typeof(p_input->'color_key')='string'and eps.folder_color_ok(p_input->>'color_key'))then
  perform eps.fail('INVALID_REQUEST','Choose a colour from the folder palette.',400);end if;
 perform eps.folder_key(p_idempotency_key);
 cached:=eps.idempotency_begin('project_group.create',p_idempotency_key,p_input);
 if cached is not null then return cached;end if;
 perform pg_advisory_xact_lock(hashtextextended('eps.project_groups.order',0));
 insert into eps.project_groups(name,color_key,sort_key,created_by,created_at,updated_at)
 values(btrim(p_input->>'name'),coalesce(p_input->>'color_key','neutral'),
  coalesce((select max(g.sort_key)from eps.project_groups g where g.archived_at is null),0)+1024,auth.uid(),stamp,stamp)returning * into created;
 return eps.finish_mutation('project_group.create',p_idempotency_key,p_input,eps.project_group_dto(created.id),created.id);
end$$;

create function public.eps_update_project_group(p_group_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare item eps.project_groups;payload jsonb;cached jsonb;expected bigint;stamp timestamptz:=clock_timestamp();anchor uuid;ordered uuid[];at integer;archiving boolean;begin
 perform eps.require_capability('projects.write');
 perform eps.check_input(p_input,array['row_version','name','color_key','archived','before_id','after_id']);
 if jsonb_typeof(p_input->'row_version')is distinct from'number'then perform eps.fail('INVALID_REQUEST','A positive integer row version is required.',400);end if;
 expected:=eps.expected_version(p_input);
 if(select count(*)from jsonb_object_keys(p_input))<2 then perform eps.fail('INVALID_REQUEST','Say what changed.',400);end if;
 if p_input?'name'and(jsonb_typeof(p_input->'name')is distinct from'string'or length(btrim(p_input->>'name'))not between 1 and 120 or(p_input->>'name')~'[[:cntrl:]]')then
  perform eps.fail('INVALID_REQUEST','Name the group (1 to 120 characters).',400);end if;
 if p_input?'color_key'and not(jsonb_typeof(p_input->'color_key')='string'and eps.folder_color_ok(p_input->>'color_key'))then
  perform eps.fail('INVALID_REQUEST','Choose a colour from the folder palette.',400);end if;
 if p_input?'archived'and jsonb_typeof(p_input->'archived')is distinct from'boolean'then perform eps.fail('INVALID_REQUEST','Use true or false.',400);end if;
 anchor:=eps.folder_place(p_input,p_group_id);
 perform eps.folder_key(p_idempotency_key);
 payload:=jsonb_build_object('id',p_group_id,'input',p_input);
 cached:=eps.idempotency_begin('project_group.update',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 perform pg_advisory_xact_lock(hashtextextended('eps.project_groups.order',0));
 select * into item from eps.project_groups where id=p_group_id for update;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Group not found.',404);end if;
 if expected<>item.row_version then perform eps.fail('STALE_RESOURCE_VERSION','This group changed. Reload and try again.',409,item.row_version);end if;
 if item.row_version=9007199254740991 then perform eps.fail('INVALID_TRANSITION','This group reached its revision limit.',409);end if;
 archiving:=p_input?'archived'and(p_input->>'archived')::boolean and item.archived_at is null;
 update eps.project_groups set name=case when p_input?'name'then btrim(p_input->>'name')else name end,
  color_key=coalesce(p_input->>'color_key',color_key),
  archived_at=case when not p_input?'archived'then archived_at when(p_input->>'archived')::boolean then coalesce(archived_at,stamp)end,
  archived_by=case when not p_input?'archived'then archived_by when(p_input->>'archived')::boolean then coalesce(archived_by,auth.uid())end,
  row_version=row_version+1,updated_at=stamp where id=p_group_id returning * into item;
 -- Archiving a group moves the projects this user can see back to the top level (the rest read as top level).
 if archiving then update eps.project_folders set group_id=null,sort_key=null,updated_at=stamp where group_id=p_group_id;end if;
 if anchor is not null then
  if item.archived_at is not null or not exists(select 1 from eps.project_groups g where g.id=anchor and g.archived_at is null)then
   perform eps.fail('INVALID_REQUEST','Move a group next to another active group.',400);end if;
  select coalesce(array_agg(x.id order by x.n),array[]::uuid[])into ordered from(
   select g.id,row_number()over(order by g.sort_key nulls last,g.name,g.id)n from eps.project_groups g where g.archived_at is null and g.id<>p_group_id)x;
  at:=array_position(ordered,anchor)+case when p_input?'after_id'then 1 else 0 end;
  ordered:=ordered[1:at-1]||p_group_id||ordered[at:];
  update eps.project_groups g set sort_key=o.n*1024 from unnest(ordered)with ordinality o(id,n)where g.id=o.id and g.sort_key is distinct from o.n*1024;
 end if;
 return eps.finish_mutation('project_group.update',p_idempotency_key,payload,eps.project_group_dto(p_group_id),p_group_id);
end$$;

do $m42_owner$declare routine regprocedure;begin
 grant create on schema eps,public to eps_api_owner;
 foreach routine in array array['eps.folder_color_ok(text)','eps.folder_like(text)','eps.project_folder_dto(uuid,text)','eps.project_group_dto(uuid)',
  'eps.folder_key(text)','eps.folder_version(jsonb)','eps.folder_place(jsonb,uuid)',
  'public.eps_list_project_folders(jsonb)','public.eps_update_project_folder(uuid,jsonb,text)','public.eps_list_project_groups(jsonb)',
  'public.eps_create_project_group(jsonb,text)','public.eps_update_project_group(uuid,jsonb,text)']::regprocedure[]loop
  execute format('alter function %s owner to eps_api_owner',routine);
  execute format('revoke all on function %s from public,anon,authenticated,service_role',routine);
  if(select n.nspname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.oid=routine)='public'then execute format('grant execute on function %s to authenticated',routine);end if;
 end loop;
 revoke create on schema eps,public from eps_api_owner;
end$m42_owner$;

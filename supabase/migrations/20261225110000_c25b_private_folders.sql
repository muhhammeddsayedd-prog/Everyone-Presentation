-- c25b: private group folders and a personal Projects page (owner decisions 2026-12-17 / 2026-12-24; contract
-- docs/audits/2026-12-24-c25-private-access-spec.md). Additive and forward-only.
--
-- 1. Group folders are private: listed only to admins and to people with a grant on the group (eps.folder_visible).
--    Creating a group gives its creator a manager grant (origin 'owner'). Only managers of the group (and admins)
--    rename, archive (= ungroup) or invite to it (eps.folder_can_manage; the m69g "any internal writer" branch is gone).
-- 2. Grouping merges people: filing a project into a group needs manager rights on the project and on the group; every
--    direct member of that project then gets a grant on the group with their own role and end (origin 'merge',
--    merged_from_project), so the group's people are the union and each of them sees every project in it (the m69g
--    flow-down materialises the memberships). Taking the project out ends its merge grants; archiving the group ends all
--    of them. A person who already had a grant keeps it unchanged.
-- 3. Colour, pin, order and "hide for me" are personal (eps.project_layout_prefs, eps.group_layout_prefs). Archiving a
--    project for everyone is for its owner or an admin only (OWNER_REQUIRED). The shared folder row keeps archive and
--    group placement; its row_version is checked only when one of those changes.
-- 4. eps_list_project_folders gains filter (all | mine | shared | hidden) and sort (manual | last_edited | created |
--    name | client); pinned first in every sort; the cast library home project is never listed.
-- 5. Response contract 2026-12-cycle25: folder.hidden, folder.shared_row_version and access{...} on each project folder;
--    can_manage on each group.
-- Requires c25a. A second run is refused (C25B_ALREADY_APPLIED).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='120s';

do $c25b_guard$
declare pinned record;begin
 if current_user<>'postgres'then raise exception'C25B_TARGET_REQUIRED';end if;
 if to_regclass('eps.project_layout_prefs')is not null then raise exception'C25B_ALREADY_APPLIED';end if;
 if to_regclass('eps.project_owners')is null or to_regprocedure('eps.c25_client()')is null then raise exception'C25B_REQUIRES_C25A';end if;
 for pinned in select * from(values
  ('eps.folder_can_manage(uuid)','1e13bba6a3a95ff4a02479d9f7b5388a'),
  ('public.eps_list_project_groups(jsonb)','1a918ba2e1993b97409f87062a4dbbf3'),
  ('eps.project_group_dto(uuid)','2e9050f3a2a59e32fb432654bccf538b'),
  ('public.eps_create_project_group(jsonb,text)','1e158d29285bb82df486e505ca56bb2c'),
  ('public.eps_update_project_group(uuid,jsonb,text)','ed638528c6d6c9cc3a617bf4aa63e18c'),
  ('public.eps_update_project_folder(uuid,jsonb,text)','399c35b8e10f910bc9286a7de8e7e9fc'),
  ('public.eps_list_project_folders(jsonb)','1adb4b10ce16aac0b067fc971175d116'),
  ('eps.project_folder_dto(uuid,text)','45b6f7c5ccf893e0d329bbb089616bfd'))p(fn,hash)loop
  if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid=pinned.fn::regprocedure)is distinct from pinned.hash then
   raise exception'C25B_PREIMAGE_CHANGED %',pinned.fn;end if;
 end loop;
end$c25b_guard$;
grant create on schema eps to eps_access_owner,eps_member_owner;

-- 1. Personal layout -------------------------------------------------------------------------------------------------------
create table eps.project_layout_prefs(
 principal_id uuid not null references auth.users(id)on delete cascade,
 project_id uuid not null references public.projects(id)on delete cascade,
 color_key text check(color_key is null or eps.folder_color_ok(color_key)),
 pinned_at timestamptz,
 hidden_at timestamptz,
 sort_key bigint check(sort_key between 0 and 9007199254740991),
 updated_at timestamptz not null default clock_timestamp(),
 primary key(principal_id,project_id));
create table eps.group_layout_prefs(
 principal_id uuid not null references auth.users(id)on delete cascade,
 group_id uuid not null references eps.project_groups(id)on delete cascade,
 color_key text check(color_key is null or eps.folder_color_ok(color_key)),
 sort_key bigint check(sort_key between 0 and 9007199254740991),
 updated_at timestamptz not null default clock_timestamp(),
 primary key(principal_id,group_id));
alter table eps.project_layout_prefs enable row level security;alter table eps.project_layout_prefs force row level security;
alter table eps.group_layout_prefs enable row level security;alter table eps.group_layout_prefs force row level security;
revoke all on eps.project_layout_prefs,eps.group_layout_prefs from public,anon,authenticated,service_role;
grant select,insert,update on eps.project_layout_prefs,eps.group_layout_prefs to eps_api_owner;
create policy layout_self on eps.project_layout_prefs for all to eps_api_owner using(principal_id=(select auth.uid()))with check(principal_id=(select auth.uid()));
create policy group_layout_self on eps.group_layout_prefs for all to eps_api_owner using(principal_id=(select auth.uid()))with check(principal_id=(select auth.uid()));

-- 2. Who sees and manages a group ------------------------------------------------------------------------------------------
create or replace function eps.folder_can_manage(p_group uuid)returns boolean language sql stable security definer set search_path=''as $$
 select eps.has_capability('projects.read')and exists(select 1 from eps.project_groups g where g.id=p_group and g.archived_at is null)
  and(eps.viewer_is_admin()or eps.can_access(auth.uid(),'folder',p_group,'manager'))$$;
-- Archived groups have no live grants (m69g); their own people still find them in Archived to restore them.
create function eps.group_listed(p_group uuid,p_archived boolean)returns boolean language sql stable security definer set search_path=''as $$
 select eps.has_capability('projects.read')and case when not p_archived then eps.folder_visible(p_group)
  else eps.viewer_is_admin()or exists(select 1 from eps.access_grants a where a.resource_type='folder'and a.resource_id=p_group and a.principal_id=auth.uid()
   and a.active and a.origin in('owner','invitation')and(a.expires_at is null or a.expires_at>now()))end$$;
create function eps.group_can_restore(p_group uuid)returns boolean language sql stable security definer set search_path=''as $$
 select eps.has_capability('projects.read')and(eps.viewer_is_admin()or exists(select 1 from eps.access_grants a where a.resource_type='folder'
  and a.resource_id=p_group and a.principal_id=auth.uid()and a.active and a.role='manager'and a.origin in('owner','invitation')
  and(a.expires_at is null or a.expires_at>now())))$$;

-- Grant helpers (the only writers of owner and merge grants).
create function eps.access_group_created(p_group uuid,p_principal uuid)returns void language sql volatile security definer set search_path=''as $$
 insert into eps.access_grants(resource_type,resource_id,principal_id,role,expires_at,invited_by,origin)
 values('folder',p_group,p_principal,'manager',null,p_principal,'owner')$$;
create function eps.access_merge_project(p_project uuid,p_group uuid,p_actor uuid)returns void language plpgsql volatile security definer set search_path=''as $$
declare m record;begin
 for m in select x.principal_id,x.role,x.expires_at from public.project_memberships x where x.project_id=p_project and x.active
   and(x.expires_at is null or x.expires_at>now())and x.source in('creator','invitation','legacy')order by 1 loop
  if not exists(select 1 from eps.access_grants a where a.resource_type='folder'and a.resource_id=p_group and a.principal_id=m.principal_id and a.active)then
   insert into eps.access_grants(resource_type,resource_id,principal_id,role,expires_at,invited_by,origin,merged_from_project)
    values('folder',p_group,m.principal_id,m.role,m.expires_at,p_actor,'merge',p_project);
  end if;
 end loop;
end$$;
create function eps.access_unmerge_project(p_project uuid,p_group uuid,p_actor uuid)returns void language sql volatile security definer set search_path=''as $$
 update eps.access_grants set active=false,revoked_at=clock_timestamp(),revoked_by=p_actor,row_version=row_version+1,updated_at=clock_timestamp()
 where resource_type='folder'and resource_id=p_group and merged_from_project=p_project and active$$;
create function eps.access_unmerge_group(p_group uuid,p_actor uuid)returns void language sql volatile security definer set search_path=''as $$
 update eps.access_grants set active=false,revoked_at=clock_timestamp(),revoked_by=p_actor,row_version=row_version+1,updated_at=clock_timestamp()
 where resource_type='folder'and resource_id=p_group and origin='merge'and active$$;

-- The owner of a project and their name, for project folders (shown to its members).
create function eps.owner_brief(p_project uuid)returns jsonb language sql stable security definer set search_path=''as $$
 select case when o.principal_id is null then null else jsonb_build_object('principal_id',o.principal_id,'name',eps.member_name(o.principal_id))end
 from eps.project_owners o where o.project_id=p_project$$;

do $c25b_owner$declare f text;begin
 foreach f in array array['eps.group_listed(uuid,boolean)','eps.group_can_restore(uuid)','eps.access_group_created(uuid,uuid)',
  'eps.access_merge_project(uuid,uuid,uuid)','eps.access_unmerge_project(uuid,uuid,uuid)','eps.access_unmerge_group(uuid,uuid)']loop
  execute format('alter function %s owner to eps_access_owner',f);
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f);
  execute format('grant execute on function %s to eps_api_owner',f);
 end loop;
end$c25b_owner$;
alter function eps.owner_brief(uuid)owner to eps_member_owner;
revoke all on function eps.owner_brief(uuid)from public,anon,authenticated,service_role;
grant execute on function eps.owner_brief(uuid),eps.member_can_manage(uuid),eps.folder_visible(uuid),eps.folder_can_manage(uuid),
 eps.library_home_project()to eps_api_owner;

-- 3. Groups ---------------------------------------------------------------------------------------------------------------
create or replace function eps.project_group_dto(p_group uuid)returns jsonb language sql stable set search_path=''as $$
 select jsonb_build_object('id',g.id,'name',g.name,'color_key',coalesce(pr.color_key,g.color_key),'sort_key',coalesce(pr.sort_key,g.sort_key),
  'archived',g.archived_at is not null,'archived_at',g.archived_at,'row_version',g.row_version,'updated_at',g.updated_at,
  'project_count',(select count(*)from eps.project_folders f join public.projects p on p.id=f.project_id where f.group_id=g.id and f.archived_at is null and p.archived_at is null),
  'projects',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'name',x.name)order by x.ord)from(
    select p.id,p.name,row_number()over(order by(lp.pinned_at is null),lp.sort_key nulls last,p.id)ord from eps.project_folders f join public.projects p on p.id=f.project_id
    left join eps.project_layout_prefs lp on lp.project_id=p.id and lp.principal_id=auth.uid()
    where f.group_id=g.id and f.archived_at is null and p.archived_at is null order by 3 limit 6)x),'[]'::jsonb))
  ||case when eps.c25_client()then jsonb_build_object('can_manage',case when g.archived_at is null then eps.folder_can_manage(g.id)else eps.group_can_restore(g.id)end)
   else'{}'::jsonb end
 from eps.project_groups g left join eps.group_layout_prefs pr on pr.group_id=g.id and pr.principal_id=auth.uid()where g.id=p_group
$$;

create or replace function public.eps_list_project_groups(p_options jsonb default'{}')returns jsonb language plpgsql stable security definer set search_path=''as $$
declare view_value text:='active';begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_options,array['view']);
 if p_options?'view'then view_value:=p_options->>'view';
  if jsonb_typeof(p_options->'view')is distinct from'string'or view_value not in('active','archived')then perform eps.fail('INVALID_REQUEST','View is active or archived.',400);end if;end if;
 return jsonb_build_object('data',coalesce((select jsonb_agg(eps.project_group_dto(x.id)order by x.n)from(
   select g.id,row_number()over(order by coalesce(pr.sort_key,g.sort_key)nulls last,g.name,g.id)n from eps.project_groups g
   left join eps.group_layout_prefs pr on pr.group_id=g.id and pr.principal_id=auth.uid()
   where case when view_value='active'then g.archived_at is null else g.archived_at is not null end and eps.group_listed(g.id,view_value='archived')
   order by 2 limit 200)x),'[]'::jsonb),
  'page',jsonb_build_object('next_cursor',null));
end$$;

create or replace function public.eps_create_project_group(p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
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
 insert into eps.project_groups(name,color_key,sort_key,created_by,created_at,updated_at)
 values(btrim(p_input->>'name'),coalesce(p_input->>'color_key','neutral'),null,auth.uid(),stamp,stamp)returning * into created;
 perform eps.access_group_created(created.id,auth.uid());
 return eps.finish_mutation('project_group.create',p_idempotency_key,p_input,eps.project_group_dto(created.id),created.id);
end$$;

create or replace function public.eps_update_project_group(p_group_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare item eps.project_groups;payload jsonb;cached jsonb;expected bigint;stamp timestamptz:=clock_timestamp();anchor uuid;ordered uuid[];at integer;
 archiving boolean;shared boolean;begin
 perform eps.require_capability('projects.read');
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
 shared:=p_input?'name'or p_input?'archived';
 payload:=jsonb_build_object('id',p_group_id,'input',p_input);
 cached:=eps.idempotency_begin('project_group.update',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 select * into item from eps.project_groups where id=p_group_id for update;
 if not found or not eps.group_listed(p_group_id,item.archived_at is not null)then perform eps.fail('RESOURCE_NOT_FOUND','Group not found.',404);end if;
 if shared then
  if not(case when item.archived_at is null then eps.folder_can_manage(p_group_id)else eps.group_can_restore(p_group_id)end)then
   perform eps.fail('GROUP_MANAGER_REQUIRED','Only a manager of this group can rename, archive or restore it.',403);end if;
  if expected<>item.row_version then perform eps.fail('STALE_RESOURCE_VERSION','This group changed. Reload and try again.',409,item.row_version);end if;
  if item.row_version=9007199254740991 then perform eps.fail('INVALID_TRANSITION','This group reached its revision limit.',409);end if;
  archiving:=p_input?'archived'and(p_input->>'archived')::boolean and item.archived_at is null;
  update eps.project_groups set name=case when p_input?'name'then btrim(p_input->>'name')else name end,
   archived_at=case when not p_input?'archived'then archived_at when(p_input->>'archived')::boolean then coalesce(archived_at,stamp)end,
   archived_by=case when not p_input?'archived'then archived_by when(p_input->>'archived')::boolean then coalesce(archived_by,auth.uid())end,
   row_version=row_version+1,updated_at=stamp where id=p_group_id returning * into item;
  -- Ungrouping: its projects return to the top level and the merged people go back to their own projects only.
  if archiving then
   update eps.project_folders set group_id=null,sort_key=null,updated_at=stamp where group_id=p_group_id;
   perform eps.access_unmerge_group(p_group_id,auth.uid());
  end if;
 end if;
 -- Colour and order are the caller's own.
 if p_input?'color_key'then
  insert into eps.group_layout_prefs(principal_id,group_id,color_key,updated_at)values(auth.uid(),p_group_id,p_input->>'color_key',stamp)
   on conflict(principal_id,group_id)do update set color_key=excluded.color_key,updated_at=stamp;
 end if;
 if anchor is not null then
  if item.archived_at is not null or not exists(select 1 from eps.project_groups g where g.id=anchor and g.archived_at is null)or not eps.group_listed(anchor,false)then
   perform eps.fail('INVALID_REQUEST','Move a group next to another active group.',400);end if;
  select coalesce(array_agg(x.id order by x.n),array[]::uuid[])into ordered from(
   select g.id,row_number()over(order by coalesce(pr.sort_key,g.sort_key)nulls last,g.name,g.id)n from eps.project_groups g
   left join eps.group_layout_prefs pr on pr.group_id=g.id and pr.principal_id=auth.uid()
   where g.archived_at is null and g.id<>p_group_id and eps.group_listed(g.id,false))x;
  at:=array_position(ordered,anchor)+case when p_input?'after_id'then 1 else 0 end;
  ordered:=ordered[1:at-1]||p_group_id||ordered[at:];
  insert into eps.group_layout_prefs(principal_id,group_id,sort_key,updated_at)select auth.uid(),o.id,o.n*1024,stamp from unnest(ordered)with ordinality o(id,n)
   on conflict(principal_id,group_id)do update set sort_key=excluded.sort_key,updated_at=stamp where eps.group_layout_prefs.sort_key is distinct from excluded.sort_key;
 end if;
 return eps.finish_mutation('project_group.update',p_idempotency_key,payload,eps.project_group_dto(p_group_id),p_group_id);
end$$;

-- 4. Project folders --------------------------------------------------------------------------------------------------------
create or replace function eps.project_folder_dto(p_project uuid,p_q text default'')returns jsonb language sql stable set search_path=''as $$
 select eps.project_dto(p.id)||jsonb_build_object(
  'folder',jsonb_build_object('color_key',lp.color_key,'pinned',lp.pinned_at is not null,'pinned_at',lp.pinned_at,
   'archived',f.archived_at is not null,'archived_at',f.archived_at,'group_id',case when g.archived_at is null then f.group_id end,
   'sort_key',lp.sort_key,'row_version',coalesce(f.row_version,0))
   ||case when eps.c25_client()then jsonb_build_object('hidden',lp.hidden_at is not null,'shared_row_version',coalesce(f.row_version,0))else'{}'::jsonb end,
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
  ||case when eps.c25_client()then jsonb_build_object('access',jsonb_build_object(
    'role',m.role,'source',m.source,'is_owner',eps.project_owner(p.id)is not distinct from auth.uid(),'owner',eps.owner_brief(p.id),
    'can_manage',eps.member_can_manage(p.id),'can_archive',eps.project_owner(p.id)is not distinct from auth.uid()or eps.viewer_is_admin()))else'{}'::jsonb end
 from public.projects p left join eps.project_folders f on f.project_id=p.id left join eps.project_groups g on g.id=f.group_id
 left join eps.workspaces w on w.project_id=p.id and w.archived_at is null
 left join eps.project_layout_prefs lp on lp.project_id=p.id and lp.principal_id=auth.uid()
 left join public.project_memberships m on m.project_id=p.id and m.principal_id=auth.uid()
 where p.id=p_project and p.archived_at is null
$$;

create or replace function public.eps_list_project_folders(p_options jsonb default'{}')returns jsonb language plpgsql stable security definer set search_path=''as $$
declare q text:='';view_value text:='active';scope_value text:='group';grp uuid;maximum integer:=25;skip integer:=0;ids uuid[];items jsonb;wanted_label text;one_project uuid;
 filter_value text:='all';sort_value text:='manual';home uuid:=eps.library_home_project();me uuid:=auth.uid();begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_options,array['q','view','group_id','scope','cursor','limit','label','project_id','filter','sort']);
 if p_options?'q'then
  if jsonb_typeof(p_options->'q')is distinct from'string'or length(p_options->>'q')>500 then perform eps.fail('INVALID_REQUEST','Invalid search.',400);end if;
  q:=btrim(p_options->>'q');end if;
 if p_options?'view'then view_value:=p_options->>'view';
  if jsonb_typeof(p_options->'view')is distinct from'string'or view_value not in('active','archived')then perform eps.fail('INVALID_REQUEST','View is active or archived.',400);end if;end if;
 if p_options?'scope'then scope_value:=p_options->>'scope';
  if jsonb_typeof(p_options->'scope')is distinct from'string'or scope_value not in('group','all')then perform eps.fail('INVALID_REQUEST','Scope is group or all.',400);end if;end if;
 if p_options?'filter'then filter_value:=p_options->>'filter';
  if jsonb_typeof(p_options->'filter')is distinct from'string'or filter_value not in('all','mine','shared','hidden')then perform eps.fail('INVALID_REQUEST','Filter is all, mine, shared or hidden.',400);end if;end if;
 if p_options?'sort'then sort_value:=p_options->>'sort';
  if jsonb_typeof(p_options->'sort')is distinct from'string'or sort_value not in('manual','last_edited','created','name','client')then
   perform eps.fail('INVALID_REQUEST','Sort is manual, last_edited, created, name or client.',400);end if;end if;
 if p_options?'label'and jsonb_typeof(p_options->'label')<>'null'then
  if jsonb_typeof(p_options->'label')is distinct from'string'or(p_options->>'label')not in('test')then perform eps.fail('INVALID_REQUEST','The only project label is test.',400);end if;
  wanted_label:=p_options->>'label';end if;
 if p_options?'project_id'and jsonb_typeof(p_options->'project_id')<>'null'then
  if jsonb_typeof(p_options->'project_id')<>'string'then perform eps.fail('INVALID_REQUEST','The project identifier is invalid.',400);end if;
  one_project:=eps.input_uuid(p_options->>'project_id');end if;
 if p_options?'group_id'and jsonb_typeof(p_options->'group_id')<>'null'then
  if jsonb_typeof(p_options->'group_id')<>'string'then perform eps.fail('INVALID_REQUEST','The group identifier is invalid.',400);end if;
  grp:=eps.input_uuid(p_options->>'group_id');
  if not exists(select 1 from eps.project_groups g where g.id=grp and g.archived_at is null)or not eps.group_listed(grp,false)then
   perform eps.fail('RESOURCE_NOT_FOUND','Group not found.',404);end if;end if;
 if p_options?'cursor'and jsonb_typeof(p_options->'cursor')<>'null'then
  if jsonb_typeof(p_options->'cursor')<>'string'or(p_options->>'cursor')!~'^[1-9][0-9]{0,5}$'then perform eps.fail('INVALID_REQUEST','Invalid cursor.',400);end if;
  skip:=(p_options->>'cursor')::integer;end if;
 if p_options?'limit'then
  if jsonb_typeof(p_options->'limit')is distinct from'number'or(p_options->>'limit')!~'^[1-9][0-9]{0,2}$'or(p_options->>'limit')::integer>100 then perform eps.fail('INVALID_REQUEST','Invalid page size.',400);end if;
  maximum:=(p_options->>'limit')::integer;end if;
 select coalesce(array_agg(x.id order by x.n),array[]::uuid[])into ids from(
  select p.id,row_number()over(order by(lp.pinned_at is null),
    case when sort_value='last_edited'then greatest(p.updated_at,p.created_at,w.updated_at)end desc nulls last,
    case when sort_value='created'then p.created_at end desc nulls last,
    case when sort_value='name'then lower(p.name)end,
    case when sort_value='client'then lower(c.name)end nulls last,
    case when sort_value='client'then lower(p.name)end,
    lp.sort_key nulls last,p.id)n
  from public.projects p left join public.clients c on c.id=p.client_id left join eps.project_folders f on f.project_id=p.id
  left join eps.project_groups g on g.id=f.group_id left join eps.workspaces w on w.project_id=p.id and w.archived_at is null
  left join eps.project_layout_prefs lp on lp.project_id=p.id and lp.principal_id=me
  left join public.project_memberships m on m.project_id=p.id and m.principal_id=me
  left join eps.project_owners o on o.project_id=p.id
  where p.archived_at is null and p.id is distinct from home
   and(one_project is not null and p.id=one_project or one_project is null
    and(case when view_value='active'then f.archived_at is null else f.archived_at is not null end)
    and(scope_value='all'or view_value='archived'or filter_value='hidden'or(case when g.archived_at is null then f.group_id end)is not distinct from grp)
    and(view_value='archived'or case filter_value when'hidden'then lp.hidden_at is not null else lp.hidden_at is null end)
    and(filter_value<>'mine'or o.principal_id=me)
    and(filter_value<>'shared'or o.principal_id is distinct from me and m.source is distinct from'admin'))
   and(wanted_label is null or exists(select 1 from eps.project_labels l where l.project_id=p.id and l.label=wanted_label and l.removed_at is null))
   and(q=''or(p.name||' '||coalesce(c.name,''))ilike eps.folder_like(q)
    or exists(select 1 from eps.presentation_series s where s.workspace_id=w.id and not s.archived and s.title ilike eps.folder_like(q)))
  order by 2 offset skip limit maximum+1)x;
 select coalesce(jsonb_agg(eps.project_folder_dto(i.id,q)order by i.n),'[]'::jsonb)into items from unnest(ids[1:maximum])with ordinality i(id,n);
 return jsonb_build_object('data',items,'page',jsonb_build_object('next_cursor',case when cardinality(ids)>maximum then(skip+maximum)::text end));
end$$;

create or replace function public.eps_update_project_folder(p_project_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql security definer set search_path=''as $$
declare item eps.project_folders;payload jsonb;cached jsonb;expected bigint;current_version bigint;stamp timestamptz:=clock_timestamp();
 next_archived timestamptz;next_archived_by uuid;next_group uuid;old_group uuid;next_sort bigint;anchor uuid;anchor_group uuid;ordered uuid[];at integer;
 shared boolean;me uuid:=auth.uid();begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['row_version','color_key','pinned','hidden','archived','group_id','before_id','after_id']);
 expected:=eps.folder_version(p_input);
 if(select count(*)from jsonb_object_keys(p_input))<2 then perform eps.fail('INVALID_REQUEST','Say what changed.',400);end if;
 if p_input?'color_key'and not(jsonb_typeof(p_input->'color_key')='null'or jsonb_typeof(p_input->'color_key')='string'and eps.folder_color_ok(p_input->>'color_key'))then
  perform eps.fail('INVALID_REQUEST','Choose a colour from the folder palette.',400);end if;
 if p_input?'pinned'and jsonb_typeof(p_input->'pinned')is distinct from'boolean'or p_input?'archived'and jsonb_typeof(p_input->'archived')is distinct from'boolean'
  or p_input?'hidden'and jsonb_typeof(p_input->'hidden')is distinct from'boolean'then perform eps.fail('INVALID_REQUEST','Use true or false.',400);end if;
 if p_input?'group_id'and jsonb_typeof(p_input->'group_id')not in('null','string')then perform eps.fail('INVALID_REQUEST','The group identifier is invalid.',400);end if;
 anchor:=eps.folder_place(p_input,p_project_id);
 perform eps.folder_key(p_idempotency_key);
 shared:=p_input?'archived'or p_input?'group_id';
 if not exists(select 1 from public.projects p where p.id=p_project_id and p.archived_at is null and eps.project_access(p.id,false))then
  perform eps.fail('RESOURCE_NOT_FOUND','Project not found.',404);end if;
 payload:=jsonb_build_object('id',p_project_id,'input',p_input);
 cached:=eps.idempotency_begin('project_folder.update',p_idempotency_key,payload);
 if cached is not null then return cached;end if;
 if shared then
  -- Shared placement and archive serialize, so two moves never interleave.
  perform pg_advisory_xact_lock(hashtextextended('eps.project_folders.order',0));
  perform eps.require_capability('projects.write');
  select * into item from eps.project_folders where project_id=p_project_id for update;
  current_version:=coalesce(item.row_version,0);
  if expected<>current_version then perform eps.fail('STALE_RESOURCE_VERSION','This folder changed. Reload and try again.',409,current_version);end if;
  if current_version=9007199254740991 then perform eps.fail('INVALID_TRANSITION','This folder reached its revision limit.',409);end if;
  if p_input?'archived'and not(eps.project_owner(p_project_id)is not distinct from me or eps.viewer_is_admin())then
   perform eps.fail('OWNER_REQUIRED','Only the owner can archive or restore this project for everyone. Hide it for yourself instead.',403);end if;
  next_archived:=case when not p_input?'archived'then item.archived_at when(p_input->>'archived')::boolean then coalesce(item.archived_at,stamp)end;
  next_archived_by:=case when next_archived is null then null when item.archived_at is not null then item.archived_by else me end;
  old_group:=(select f.group_id from eps.project_folders f join eps.project_groups g on g.id=f.group_id where f.project_id=p_project_id and g.archived_at is null);
  next_group:=case when p_input?'group_id'then case when jsonb_typeof(p_input->'group_id')='null'then null else eps.input_uuid(p_input->>'group_id')end else old_group end;
  if next_group is distinct from old_group then
   if not eps.member_can_manage(p_project_id)then
    perform eps.fail('PROJECT_MANAGER_REQUIRED','Only the owner or a manager of this project can move it in or out of a group.',403);end if;
   if next_group is not null and(not exists(select 1 from eps.project_groups g where g.id=next_group and g.archived_at is null)or not eps.group_listed(next_group,false))then
    perform eps.fail('RESOURCE_NOT_FOUND','Group not found.',404);end if;
   if next_group is not null and not eps.folder_can_manage(next_group)then
    perform eps.fail('GROUP_MANAGER_REQUIRED','Only a manager of that group can add projects to it.',403);end if;
  end if;
  next_sort:=case when next_group is distinct from item.group_id then null else item.sort_key end;
  insert into eps.project_folders(project_id,color_key,pinned_at,archived_at,archived_by,group_id,sort_key,row_version,updated_at)
  values(p_project_id,null,null,next_archived,next_archived_by,next_group,next_sort,1,stamp)
  on conflict(project_id)do update set archived_at=excluded.archived_at,archived_by=excluded.archived_by,group_id=excluded.group_id,sort_key=excluded.sort_key,
   row_version=eps.project_folders.row_version+1,updated_at=stamp;
  if next_group is distinct from old_group then
   if old_group is not null then perform eps.access_unmerge_project(p_project_id,old_group,me);end if;
   if next_group is not null then perform eps.access_merge_project(p_project_id,next_group,me);end if;
  end if;
 else
  next_group:=(select f.group_id from eps.project_folders f join eps.project_groups g on g.id=f.group_id where f.project_id=p_project_id and g.archived_at is null);
  next_archived:=(select f.archived_at from eps.project_folders f where f.project_id=p_project_id);
 end if;
 -- Colour, pin and hide are the caller's own.
 if p_input?'color_key'or p_input?'pinned'or p_input?'hidden'then
  insert into eps.project_layout_prefs(principal_id,project_id,color_key,pinned_at,hidden_at,updated_at)
  values(me,p_project_id,case when p_input?'color_key'then p_input->>'color_key'end,
   case when p_input?'pinned'and(p_input->>'pinned')::boolean then stamp end,case when p_input?'hidden'and(p_input->>'hidden')::boolean then stamp end,stamp)
  on conflict(principal_id,project_id)do update set
   color_key=case when p_input?'color_key'then excluded.color_key else eps.project_layout_prefs.color_key end,
   pinned_at=case when not p_input?'pinned'then eps.project_layout_prefs.pinned_at when(p_input->>'pinned')::boolean then coalesce(eps.project_layout_prefs.pinned_at,stamp)end,
   hidden_at=case when not p_input?'hidden'then eps.project_layout_prefs.hidden_at when(p_input->>'hidden')::boolean then coalesce(eps.project_layout_prefs.hidden_at,stamp)end,
   updated_at=stamp;
 end if;
 if anchor is not null then
  select f.group_id into anchor_group from public.projects p left join eps.project_folders f on f.project_id=p.id left join eps.project_groups g on g.id=f.group_id and g.archived_at is null
   where p.id=anchor and p.archived_at is null and(f.archived_at is null)and(f.group_id is null or g.id is not null);
  if not found or anchor_group is distinct from next_group or next_archived is not null then
   perform eps.fail('INVALID_REQUEST','Move a folder next to an active folder in the same place.',400);end if;
  -- Renumber the caller's own order of the folders they see in this place, with the moved folder at its new position.
  select coalesce(array_agg(x.id order by x.n),array[]::uuid[])into ordered from(
   select p.id,row_number()over(order by(lp.pinned_at is null),lp.sort_key nulls last,p.id)n from public.projects p left join eps.project_folders f on f.project_id=p.id
   left join eps.project_groups g on g.id=f.group_id left join eps.project_layout_prefs lp on lp.project_id=p.id and lp.principal_id=me
   where p.archived_at is null and f.archived_at is null and(case when g.archived_at is null then f.group_id end)is not distinct from next_group and p.id<>p_project_id)x;
  at:=array_position(ordered,anchor)+case when p_input?'after_id'then 1 else 0 end;
  ordered:=ordered[1:at-1]||p_project_id||ordered[at:];
  insert into eps.project_layout_prefs(principal_id,project_id,sort_key,updated_at)
  select me,o.id,o.n*1024,stamp from unnest(ordered)with ordinality o(id,n)
  on conflict(principal_id,project_id)do update set sort_key=excluded.sort_key,updated_at=stamp
  where eps.project_layout_prefs.sort_key is distinct from excluded.sort_key;
 end if;
 return eps.finish_mutation('project_folder.update',p_idempotency_key,payload,eps.project_folder_dto(p_project_id,''),p_project_id);
end$$;

revoke create on schema eps from eps_access_owner,eps_member_owner;

-- 5. Read-back -------------------------------------------------------------------------------------------------------------
do $c25b_check$
declare f record;begin
 for f in select p.oid::regprocedure fn from pg_proc p where p.oid in('eps.group_listed(uuid,boolean)'::regprocedure,'eps.group_can_restore(uuid)'::regprocedure,
   'eps.access_group_created(uuid,uuid)'::regprocedure,'eps.access_merge_project(uuid,uuid,uuid)'::regprocedure,'eps.access_unmerge_project(uuid,uuid,uuid)'::regprocedure,
   'eps.access_unmerge_group(uuid,uuid)'::regprocedure,'eps.owner_brief(uuid)'::regprocedure)loop
  if has_function_privilege('public',f.fn,'EXECUTE')or has_function_privilege('authenticated',f.fn,'EXECUTE')then raise exception'C25B_CHECK grant %',f.fn;end if;
 end loop;
 if has_table_privilege('authenticated','eps.project_layout_prefs','SELECT')then raise exception'C25B_CHECK prefs';end if;
end$c25b_check$;

-- m41: presentation Copies (cycle 11 slide editor; owner decision 2026-12-04). Additive, forward-only.
--
-- A Copy is a named group of slot slides in a workspace's presentation. The deck prints a Copy title slide (title and
-- subtitle) before the group. Copies are workspace-wide (the Shortlist, Selection and Final lanes share them) and a
-- slot belongs to at most one active copy. title null means the automatic name "Copy N" (numbered by the deck).
--
-- 1. eps.presentation_copies (one row per copy, archived_at = ungrouped) and eps.presentation_copy_slots (copy <-> slot
--    links). Archiving a copy deletes its links, so unique(slot_id) is exactly "a slot is in at most one active copy".
--    A slot that is retired later (or whose role is archived) keeps its link row but drops out of every read and
--    snapshot; a copy without any active slot is never listed or captured.
-- 2. Public RPCs (owner eps_specs_owner, execute to authenticated, permission like the scene RPCs: workspaces.write on
--    the workspace's project for writes, workspaces.read for the list): eps_list_copies, eps_create_copy,
--    eps_update_copy, eps_set_copy_slots, eps_ungroup_copy. Every write requires an Idempotency-Key, fences the
--    WORKSPACE row_version (STALE_RESOURCE_VERSION), records idempotency + audit (copies.*) and calls eps.specs_changed
--    (row_version, draft_revision, has_unpublished_changes). Every write answers with the full active copy list.
-- 3. Review capture: eps.review_presentation_1_4 adds presentation.copies ONLY when the series template version is
--    '1.4.5' ({copy_id,title,subtitle,slot_ids sorted}, ordered by copy id). 1.4.4 and every earlier review, snapshot
--    and fingerprint stay byte-identical. 1.4.5 itself is registered and admitted by m41b; m41 only branches on the
--    version text and does not need 1.4.5 to exist.
-- Requires m37 (template 1.4.4). The snapshot body is patched with an exact-once needle against the pinned post-m37
-- body (CRLF->LF normalised); any other body is refused. A second run is refused (M41_ALREADY_APPLIED).
-- Local/replica only until the owner approves the release.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m41_target$begin
 if to_regclass('eps.presentation_copies')is not null or to_regclass('eps.presentation_copy_slots')is not null
 or to_regprocedure('public.eps_list_copies(uuid)')is not null then raise exception'M41_ALREADY_APPLIED';end if;
 if current_user<>'postgres'then raise exception'M41_TARGET_REQUIRED';end if;
 if not exists(select 1 from pg_constraint where conname='presentation_series_output_type_check'and pg_get_constraintdef(oid)like'%final%')
 then raise exception'M41_REQUIRES_M39';end if;
 if to_regprocedure('eps.editorial_deck_counts_1_4_4(jsonb)')is null then raise exception'M41_REQUIRES_M37';end if;
 if to_regprocedure('eps.specs_scope(uuid,boolean)')is null or to_regprocedure('eps.specs_lock_workspace(uuid)')is null
 or to_regprocedure('eps.specs_changed(uuid)')is null or to_regprocedure('eps.idempotency_begin(text,text,jsonb)')is null
 or to_regprocedure('eps.finish_mutation(text,text,jsonb,jsonb,uuid)')is null or to_regprocedure('eps.scene_uuid_list(jsonb,integer)')is null
 or to_regprocedure('eps.scene_require_key(text)')is null or to_regprocedure('eps.specs_check_body(jsonb,text[])')is null
 or to_regprocedure('eps.expected_version(jsonb,text)')is null or to_regprocedure('eps.review_scope(uuid,boolean)')is null
 or not exists(select 1 from pg_roles where rolname='eps_specs_owner')or not exists(select 1 from pg_roles where rolname='eps_review_owner')
 or not exists(select 1 from pg_roles where rolname='eps_review_stage_owner')
 then raise exception'M41_PREREQUISITES_MISSING';end if;
 if encode(sha256(convert_to(replace((select prosrc from pg_proc where oid='eps.review_presentation_1_4(uuid,eps.presentation_series,jsonb)'::regprocedure),E'\r\n',E'\n'),'UTF8')),'hex')
  <>'470f087d0119ca367112ac16871dc85e1eaebf98370023e97815526a4dc14ade'then raise exception'M41_SNAPSHOT_PREIMAGE_REQUIRED';end if;
end$m41_target$;

-- 1. Tables ---------------------------------------------------------------------------------------------------------
create table eps.presentation_copies(
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references eps.workspaces(id)on delete restrict,
 title text check(title is null or(title=btrim(title)and length(title)between 1 and 120 and title!~'[\x01-\x1f\x7f]')),
 subtitle text check(subtitle is null or(subtitle=btrim(subtitle)and length(subtitle)between 1 and 240 and subtitle!~'[\x01-\x1f\x7f]')),
 row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),
 created_by uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 archived_at timestamptz,
 unique(workspace_id,id)
);
create index presentation_copies_workspace_idx on eps.presentation_copies(workspace_id,id)where archived_at is null;
comment on table eps.presentation_copies is 'm41: a named group of slot slides printed after a Copy title slide (template 1.4.5+). Workspace-wide; title null = automatic "Copy N". archived_at = ungrouped.';

create table eps.presentation_copy_slots(
 copy_id uuid not null,
 slot_id uuid not null,
 workspace_id uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 primary key(copy_id,slot_id),
 -- Links of an archived copy are deleted, so this is "a slot is in at most one active copy".
 constraint presentation_copy_slots_one_copy unique(slot_id),
 foreign key(workspace_id,copy_id)references eps.presentation_copies(workspace_id,id)on delete cascade,
 foreign key(workspace_id,slot_id)references eps.slots(workspace_id,id)on delete restrict
);
create index presentation_copy_slots_workspace_idx on eps.presentation_copy_slots(workspace_id);
comment on table eps.presentation_copy_slots is 'm41: slots of an active copy. A retired slot (or archived role) keeps its row but drops out of every read and snapshot.';

-- Links only ever join an active copy (archiving deletes them in the same transaction).
create function eps.presentation_copy_slot_guard()returns trigger language plpgsql set search_path=''as $$begin
 if not exists(select 1 from eps.presentation_copies c where c.id=new.copy_id and c.workspace_id=new.workspace_id and c.archived_at is null)then
  raise exception using errcode='P0001',message='INVALID_REQUEST',detail='{"message":"Slots join an active copy only.","status":400}';
 end if;
 return new;
end$$;
create trigger presentation_copy_slots_guard before insert on eps.presentation_copy_slots for each row execute function eps.presentation_copy_slot_guard();
revoke all on function eps.presentation_copy_slot_guard()from public,anon,authenticated,service_role;

do $$ declare target regclass; begin
 foreach target in array array['eps.presentation_copies'::regclass,'eps.presentation_copy_slots'::regclass] loop
  execute format('alter table %s enable row level security', target);
  execute format('alter table %s force row level security', target);
  execute format('revoke all on %s from public,anon,authenticated,service_role', target);
 end loop;
end $$;

grant select,insert on eps.presentation_copies to eps_specs_owner;
grant update(title,subtitle,row_version,updated_at,archived_at)on eps.presentation_copies to eps_specs_owner;
grant select,insert,delete on eps.presentation_copy_slots to eps_specs_owner;
grant select on eps.presentation_copies,eps.presentation_copy_slots to eps_review_owner,eps_review_stage_owner;
create policy presentation_copies_read on eps.presentation_copies for select to eps_specs_owner using(eps.specs_scope(workspace_id,false)or eps.specs_scope(workspace_id,true));
create policy presentation_copies_insert on eps.presentation_copies for insert to eps_specs_owner with check(eps.specs_scope(workspace_id,true));
create policy presentation_copies_update on eps.presentation_copies for update to eps_specs_owner using(eps.specs_scope(workspace_id,true))with check(eps.specs_scope(workspace_id,true));
create policy presentation_copies_review_read on eps.presentation_copies for select to eps_review_owner using(eps.review_scope(workspace_id));
create policy presentation_copies_review_stage_read on eps.presentation_copies for select to eps_review_stage_owner using(true);
create policy presentation_copy_slots_read on eps.presentation_copy_slots for select to eps_specs_owner using(eps.specs_scope(workspace_id,false)or eps.specs_scope(workspace_id,true));
create policy presentation_copy_slots_insert on eps.presentation_copy_slots for insert to eps_specs_owner with check(eps.specs_scope(workspace_id,true));
create policy presentation_copy_slots_delete on eps.presentation_copy_slots for delete to eps_specs_owner using(eps.specs_scope(workspace_id,true));
create policy presentation_copy_slots_review_read on eps.presentation_copy_slots for select to eps_review_owner using(eps.review_scope(workspace_id));
create policy presentation_copy_slots_review_stage_read on eps.presentation_copy_slots for select to eps_review_stage_owner using(true);

-- Idempotency and audit rows of the copy operations (same shape as the scene policies).
create policy copies_idempotency on eps.idempotency_records for all to eps_specs_owner
 using(principal_id=auth.uid()and operation like'copies.%')with check(principal_id=auth.uid()and operation like'copies.%');
create policy copies_audit on eps.audit_events for insert to eps_specs_owner
 with check(principal_id=auth.uid()and action=any(array['copies.create_copy','copies.update_copy','copies.set_copy_slots','copies.ungroup_copy']));

-- 2. Helpers --------------------------------------------------------------------------------------------------------
-- Title/subtitle input: absent or null -> null; text is trimmed, blank -> null; one line, bounded.
create function eps.copy_text(p_value jsonb,p_max integer)returns text language plpgsql immutable set search_path=''as $$
declare value text;begin
 if p_value is null or p_value='null'::jsonb then return null;end if;
 if jsonb_typeof(p_value)<>'string'then perform eps.fail('INVALID_REQUEST','A copy title or subtitle is text or null.',400);end if;
 value:=regexp_replace(p_value#>>'{}','^[[:space:]]+|[[:space:]]+$','','g');
 if length(value)>p_max or value~'[\x01-\x1f\x7f]'then perform eps.fail('INVALID_REQUEST','A copy title is at most 120 and a subtitle at most 240 characters on one line.',400);end if;
 return nullif(value,'');
end$$;

-- Active slots (of active roles) of one copy, sorted.
create function eps.copy_active_slots(p_copy uuid)returns uuid[] language sql stable set search_path=''as $$
 select coalesce(array_agg(l.slot_id order by l.slot_id),array[]::uuid[])from eps.presentation_copy_slots l
  join eps.slots s on s.id=l.slot_id and s.workspace_id=l.workspace_id and s.archived_at is null
  join eps.roles r on r.id=s.role_id and r.workspace_id=s.workspace_id and r.archived_at is null
 where l.copy_id=p_copy
$$;

-- Every write answers with this: the workspace's row_version and its active copies (with at least one active slot).
create function eps.copies_list_dto(p_workspace uuid)returns jsonb language sql stable set search_path=''as $$
 select jsonb_build_object('workspace_id',w.id,'workspace_row_version',w.row_version,'copies',coalesce((
  select jsonb_agg(jsonb_build_object('id',c.id,'workspace_id',c.workspace_id,'title',c.title,'subtitle',c.subtitle,'slot_ids',to_jsonb(x.slot_ids),
    'row_version',c.row_version,'created_at',c.created_at,'updated_at',c.updated_at)order by c.created_at,c.id)
  from eps.presentation_copies c cross join lateral(select eps.copy_active_slots(c.id)slot_ids)x
  where c.workspace_id=w.id and c.archived_at is null and cardinality(x.slot_ids)>0),'[]'::jsonb))
 from eps.workspaces w where w.id=p_workspace
$$;

-- What a 1.4.5 review/snapshot freezes as presentation.copies (security invoker: the review owners read it).
create function eps.presentation_copies_context(p_workspace uuid)returns jsonb language sql stable security invoker set search_path=''as $$
 select coalesce(jsonb_agg(jsonb_build_object('copy_id',c.id,'title',c.title,'subtitle',c.subtitle,'slot_ids',to_jsonb(x.slot_ids))order by c.id),'[]'::jsonb)
 from eps.presentation_copies c cross join lateral(select coalesce(array_agg(l.slot_id order by l.slot_id),array[]::uuid[])slot_ids from eps.presentation_copy_slots l
   join eps.slots s on s.id=l.slot_id and s.workspace_id=l.workspace_id and s.archived_at is null
   join eps.roles r on r.id=s.role_id and r.workspace_id=s.workspace_id and r.archived_at is null
  where l.copy_id=c.id)x
 where c.workspace_id=p_workspace and c.archived_at is null and cardinality(x.slot_ids)>0
$$;

-- Workspace of a copy the caller may write (active or not; callers recheck after the workspace lock).
create function eps.copy_write_scope(p_copy uuid)returns uuid language plpgsql stable set search_path=''as $$
declare workspace uuid;begin
 perform eps.require_capability('workspaces.write');
 select c.workspace_id into workspace from eps.presentation_copies c where c.id=p_copy and eps.specs_scope(c.workspace_id,true);
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Writable copy not found.',404);end if;
 return workspace;
end$$;

-- After the workspace lock: the fenced workspace revision.
create function eps.copy_check_workspace(p_workspace uuid,p_input jsonb)returns void language plpgsql stable set search_path=''as $$
declare current_version bigint;begin
 select row_version into current_version from eps.workspaces where id=p_workspace;
 if eps.expected_version(p_input)<>current_version then perform eps.fail('STALE_RESOURCE_VERSION','Workspace changed.',409,current_version);end if;
end$$;

-- After the workspace lock: every slot is an active slot of an active role of this workspace.
create function eps.copy_check_slots(p_workspace uuid,p_ids uuid[])returns void language plpgsql stable set search_path=''as $$begin
 if(select count(*)from eps.slots s join eps.roles r on r.id=s.role_id and r.workspace_id=s.workspace_id and r.archived_at is null
   where s.id=any(p_ids)and s.workspace_id=p_workspace and s.archived_at is null)<>cardinality(p_ids)then
  perform eps.fail('COPY_SLOTS_INVALID','Every slot must be an active slot of this workspace.',409);
 end if;
end$$;

-- Takes slots out of every other copy; a copy left without an active slot is archived (ungrouped) with its links.
create function eps.copy_take_slots(p_workspace uuid,p_ids uuid[],p_keep uuid)returns void language plpgsql volatile set search_path=''as $$
declare touched uuid[];stamp timestamptz:=clock_timestamp();begin
 select coalesce(array_agg(distinct l.copy_id),array[]::uuid[])into touched from eps.presentation_copy_slots l
  where l.workspace_id=p_workspace and l.slot_id=any(p_ids)and l.copy_id is distinct from p_keep;
 if cardinality(touched)=0 then return;end if;
 delete from eps.presentation_copy_slots l where l.workspace_id=p_workspace and l.slot_id=any(p_ids)and l.copy_id=any(touched);
 update eps.presentation_copies c set row_version=c.row_version+1,updated_at=stamp,
  archived_at=case when cardinality(eps.copy_active_slots(c.id))=0 then stamp end
  where c.id=any(touched)and c.workspace_id=p_workspace and c.archived_at is null;
 delete from eps.presentation_copy_slots l where l.copy_id=any(touched)
  and exists(select 1 from eps.presentation_copies c where c.id=l.copy_id and c.archived_at is not null);
end$$;

-- 3. Public operations ------------------------------------------------------------------------------------------------
create function public.eps_list_copies(p_workspace_id uuid)returns jsonb language plpgsql stable security definer set search_path=''as $$begin
 perform eps.require_capability('workspaces.read');
 if p_workspace_id is null or not eps.specs_scope(p_workspace_id,false)then perform eps.fail('RESOURCE_NOT_FOUND','Workspace not found.',404);end if;
 return eps.copies_list_dto(p_workspace_id);
end$$;

create function public.eps_create_copy(p_workspace_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql security definer set search_path=''as $$
declare payload jsonb;result jsonb;ids uuid[];title text;subtitle text;new_copy uuid;begin
 perform eps.require_capability('workspaces.write');perform eps.specs_check_body(p_input,array['row_version','slot_ids','title','subtitle']);
 if not(p_input?'row_version'and p_input?'slot_ids')then perform eps.fail('INVALID_REQUEST','row_version and slot_ids are required.',400);end if;
 perform eps.expected_version(p_input);
 ids:=eps.scene_uuid_list(p_input->'slot_ids',200);
 if cardinality(ids)=0 then perform eps.fail('INVALID_REQUEST','A copy needs at least one slot.',400);end if;
 title:=eps.copy_text(p_input->'title',120);subtitle:=eps.copy_text(p_input->'subtitle',240);
 perform eps.scene_require_key(p_idempotency_key);
 if p_workspace_id is null or not eps.specs_scope(p_workspace_id,true)then perform eps.fail('RESOURCE_NOT_FOUND','Writable workspace not found.',404);end if;
 payload:=jsonb_build_object('workspace_id',p_workspace_id,'input',p_input);result:=eps.idempotency_begin('copies.create_copy',p_idempotency_key,payload);
 perform eps.specs_lock_workspace(p_workspace_id);if result is not null then return result;end if;
 perform eps.copy_check_workspace(p_workspace_id,p_input);
 perform eps.copy_check_slots(p_workspace_id,ids);
 perform eps.copy_take_slots(p_workspace_id,ids,null);
 insert into eps.presentation_copies(workspace_id,title,subtitle,created_by)values(p_workspace_id,title,subtitle,auth.uid())returning id into new_copy;
 insert into eps.presentation_copy_slots(copy_id,slot_id,workspace_id)select new_copy,x,p_workspace_id from unnest(ids)x;
 perform eps.specs_changed(p_workspace_id);
 return eps.finish_mutation('copies.create_copy',p_idempotency_key,payload,eps.copies_list_dto(p_workspace_id)||jsonb_build_object('copy_id',new_copy),new_copy);
end$$;

create function public.eps_update_copy(p_copy_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql security definer set search_path=''as $$
declare workspace uuid;payload jsonb;result jsonb;title text;subtitle text;begin
 perform eps.require_capability('workspaces.write');perform eps.specs_check_body(p_input,array['row_version','title','subtitle']);
 perform eps.expected_version(p_input);
 if not(p_input?'title'or p_input?'subtitle')then perform eps.fail('INVALID_REQUEST','Change the title or the subtitle.',400);end if;
 title:=eps.copy_text(p_input->'title',120);subtitle:=eps.copy_text(p_input->'subtitle',240);
 perform eps.scene_require_key(p_idempotency_key);
 if p_copy_id is null then perform eps.fail('RESOURCE_NOT_FOUND','Writable copy not found.',404);end if;
 workspace:=eps.copy_write_scope(p_copy_id);
 payload:=jsonb_build_object('id',p_copy_id,'input',p_input);result:=eps.idempotency_begin('copies.update_copy',p_idempotency_key,payload);
 perform eps.specs_lock_workspace(workspace);if result is not null then return result;end if;
 perform eps.copy_check_workspace(workspace,p_input);
 perform 1 from eps.presentation_copies where id=p_copy_id and archived_at is null for update;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Active copy not found.',404);end if;
 update eps.presentation_copies c set title=case when p_input?'title'then eps.copy_text(p_input->'title',120)else c.title end,
  subtitle=case when p_input?'subtitle'then eps.copy_text(p_input->'subtitle',240)else c.subtitle end,
  row_version=c.row_version+1,updated_at=clock_timestamp()where c.id=p_copy_id;
 perform eps.specs_changed(workspace);
 return eps.finish_mutation('copies.update_copy',p_idempotency_key,payload,eps.copies_list_dto(workspace),p_copy_id);
end$$;

create function public.eps_set_copy_slots(p_copy_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql security definer set search_path=''as $$
declare workspace uuid;payload jsonb;result jsonb;ids uuid[];stamp timestamptz:=clock_timestamp();begin
 perform eps.require_capability('workspaces.write');perform eps.specs_check_body(p_input,array['row_version','slot_ids']);
 if not(p_input?'row_version'and p_input?'slot_ids')then perform eps.fail('INVALID_REQUEST','row_version and slot_ids are required.',400);end if;
 perform eps.expected_version(p_input);
 ids:=eps.scene_uuid_list(p_input->'slot_ids',200);
 perform eps.scene_require_key(p_idempotency_key);
 if p_copy_id is null then perform eps.fail('RESOURCE_NOT_FOUND','Writable copy not found.',404);end if;
 workspace:=eps.copy_write_scope(p_copy_id);
 payload:=jsonb_build_object('id',p_copy_id,'input',p_input);result:=eps.idempotency_begin('copies.set_copy_slots',p_idempotency_key,payload);
 perform eps.specs_lock_workspace(workspace);if result is not null then return result;end if;
 perform eps.copy_check_workspace(workspace,p_input);
 perform 1 from eps.presentation_copies where id=p_copy_id and archived_at is null for update;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Active copy not found.',404);end if;
 if cardinality(ids)=0 then
  -- An empty list ungroups the copy.
  delete from eps.presentation_copy_slots where copy_id=p_copy_id;
  update eps.presentation_copies set archived_at=stamp,row_version=row_version+1,updated_at=stamp where id=p_copy_id;
 else
  perform eps.copy_check_slots(workspace,ids);
  perform eps.copy_take_slots(workspace,ids,p_copy_id);
  delete from eps.presentation_copy_slots where copy_id=p_copy_id and not(slot_id=any(ids));
  insert into eps.presentation_copy_slots(copy_id,slot_id,workspace_id)select p_copy_id,x,workspace from unnest(ids)x
   where not exists(select 1 from eps.presentation_copy_slots l where l.copy_id=p_copy_id and l.slot_id=x);
  update eps.presentation_copies set row_version=row_version+1,updated_at=stamp where id=p_copy_id;
 end if;
 perform eps.specs_changed(workspace);
 return eps.finish_mutation('copies.set_copy_slots',p_idempotency_key,payload,eps.copies_list_dto(workspace),p_copy_id);
end$$;

create function public.eps_ungroup_copy(p_copy_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql security definer set search_path=''as $$
declare workspace uuid;payload jsonb;result jsonb;stamp timestamptz:=clock_timestamp();begin
 perform eps.require_capability('workspaces.write');perform eps.specs_check_body(p_input,array['row_version']);
 perform eps.expected_version(p_input);
 perform eps.scene_require_key(p_idempotency_key);
 if p_copy_id is null then perform eps.fail('RESOURCE_NOT_FOUND','Writable copy not found.',404);end if;
 workspace:=eps.copy_write_scope(p_copy_id);
 payload:=jsonb_build_object('id',p_copy_id,'input',p_input);result:=eps.idempotency_begin('copies.ungroup_copy',p_idempotency_key,payload);
 perform eps.specs_lock_workspace(workspace);if result is not null then return result;end if;
 perform eps.copy_check_workspace(workspace,p_input);
 perform 1 from eps.presentation_copies where id=p_copy_id and archived_at is null for update;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Active copy not found.',404);end if;
 delete from eps.presentation_copy_slots where copy_id=p_copy_id;
 update eps.presentation_copies set archived_at=stamp,row_version=row_version+1,updated_at=stamp where id=p_copy_id;
 perform eps.specs_changed(workspace);
 return eps.finish_mutation('copies.ungroup_copy',p_idempotency_key,payload,eps.copies_list_dto(workspace),p_copy_id);
end$$;

-- 4. Ownership and grants -------------------------------------------------------------------------------------------
grant create on schema eps,public to eps_specs_owner;
do $m41_owner$declare routine regprocedure;begin
 foreach routine in array array['eps.copy_text(jsonb,integer)','eps.copy_active_slots(uuid)','eps.copies_list_dto(uuid)','eps.copy_write_scope(uuid)',
  'eps.copy_check_workspace(uuid,jsonb)','eps.copy_check_slots(uuid,uuid[])','eps.copy_take_slots(uuid,uuid[],uuid)',
  'public.eps_list_copies(uuid)','public.eps_create_copy(uuid,jsonb,text)','public.eps_update_copy(uuid,jsonb,text)',
  'public.eps_set_copy_slots(uuid,jsonb,text)','public.eps_ungroup_copy(uuid,jsonb,text)']::regprocedure[]loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',routine);
  execute format('alter function %s owner to eps_specs_owner',routine);
  if(select n.nspname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.oid=routine)='public'then execute format('grant execute on function %s to authenticated',routine);end if;
 end loop;
end$m41_owner$;
revoke create on schema eps,public from eps_specs_owner;
-- The snapshot helper runs as the review capture's caller (app review path and the worker's review stage).
revoke all on function eps.presentation_copies_context(uuid)from public,anon,authenticated,service_role;
grant execute on function eps.presentation_copies_context(uuid)to eps_review_owner,eps_review_stage_owner;

-- 5. Review capture: presentation.copies for template 1.4.5 only ------------------------------------------------------
do $m41_forward$
declare item record;source text;definition text;replacement text;found integer;
begin
 for item in select * from(values
  ('eps.review_presentation_1_4(uuid,eps.presentation_series,jsonb)',1,
   $n$return jsonb_build_object('cover_note',p_series.cover_note,'scenes',scenes,'slides',contexts,'issues',issues);$n$,
   $r$return jsonb_build_object('cover_note',p_series.cover_note,'scenes',scenes,'slides',contexts,'issues',issues)
  -- m41: template 1.4.5 also freezes the workspace's copies (earlier templates never carry the key).
  ||case when p_series.template_version='1.4.5'then jsonb_build_object('copies',eps.presentation_copies_context(p_workspace))else'{}'::jsonb end;$r$)
 )v(signature,expected,needle,patch)loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n')into source,definition from pg_proc where oid=item.signature::regprocedure;
  found:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found<>item.expected or position(item.patch in source)>0 then raise exception'M41_ANCHOR_REQUIRED:%:%',item.signature,found;end if;
  replacement:=replace(source,item.needle,item.patch);execute replace(definition,source,replacement);
 end loop;
end$m41_forward$;

-- Readback: tables with RLS forced, owners, grants, the patched snapshot body.
do $m41_readback$begin
 if not(select relrowsecurity and relforcerowsecurity from pg_class where oid='eps.presentation_copies'::regclass)
 or not(select relrowsecurity and relforcerowsecurity from pg_class where oid='eps.presentation_copy_slots'::regclass)
 or(select pg_get_userbyid(proowner)from pg_proc where oid='public.eps_create_copy(uuid,jsonb,text)'::regprocedure)<>'eps_specs_owner'
 or not has_function_privilege('authenticated','public.eps_list_copies(uuid)','EXECUTE')
 or not has_function_privilege('authenticated','public.eps_ungroup_copy(uuid,jsonb,text)','EXECUTE')
 or has_function_privilege('anon','public.eps_create_copy(uuid,jsonb,text)','EXECUTE')
 or has_function_privilege('authenticated','eps.copy_take_slots(uuid,uuid[],uuid)','EXECUTE')
 or has_function_privilege('public','eps.presentation_copies_context(uuid)','EXECUTE')
 or not has_function_privilege('eps_review_stage_owner','eps.presentation_copies_context(uuid)','EXECUTE')
 or has_table_privilege('authenticated','eps.presentation_copies','SELECT')
 or(select pg_get_userbyid(proowner)from pg_proc where oid='eps.review_presentation_1_4(uuid,eps.presentation_series,jsonb)'::regprocedure)<>'postgres'
 or(select prosrc from pg_proc where oid='eps.review_presentation_1_4(uuid,eps.presentation_series,jsonb)'::regprocedure)
   not like'%when p_series.template_version=''1.4.5''then jsonb_build_object(''copies'',eps.presentation_copies_context(p_workspace))%'
 then raise exception'M41_READBACK_FAILED';end if;
end$m41_readback$;

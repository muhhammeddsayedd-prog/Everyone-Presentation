-- m69d (package D, casting model; owner decisions 2026-12-07). One migration, one release.
-- Lanes keep their stored ids, so links, saved series and old scripts keep pointing at the same people:
--   stored 'shortlist' = everyone cast        -> shown as "Selection" (neutral id: pool)
--   stored 'selection' = picked (shortlist_included) -> shown as "Shortlist" (neutral id: picked)
--   stored 'final'     = final_included (new column; implies shortlist_included) -> "Final"
-- 1. final_included is set wherever today's Final shows the person (picked and Main or Backup), so every Final is the
--    same the day after release. Main/Backup on rows outside Final are kept (hidden) for when they are pushed to Final.
-- 2. A slot may have any number of Mains (owner: no limit per slide or per role). The one-Main index, the automatic
--    move to Backup and the "at most one Main" checks are removed. Main/Backup are set only in Final.
-- 3. Selection/Shortlist snapshots print everyone as an Option; the "no Main" warning shows only in Final.
-- 4. Live series still carrying the old default title get the new one (saved versions keep what they captured).
-- 5. Once per slide is already enforced by assignments_active_candidate_slot (unchanged).
-- Additive, guarded; a second run is refused. Function bodies are the live m68 bodies with the edits listed in
-- tools/build-m69d-casting-model.py (each anchor matched an exact number of times).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='120s';

do $m69d_target$begin
 if current_user<>'postgres'then raise exception'M69D_TARGET_REQUIRED';end if;
 if to_regprocedure('public.eps_cast_slot_bulk(jsonb,text)')is null then raise exception'M69D_REQUIRES_M66';end if;
 if exists(select 1 from information_schema.columns where table_schema='eps'and table_name='assignments'and column_name='final_included')then raise exception'M69D_ALREADY_APPLIED';end if;
 if to_regclass('eps.assignments_one_main')is null then raise exception'M69D_ONE_MAIN_INDEX_MISSING';end if;
end$m69d_target$;

-- 1. Final as its own flag, filled from today's computed Final (archived rows too, so an undo brings them back as they were).
alter table eps.assignments add column final_included boolean not null default false;
update eps.assignments set final_included=true where shortlist_included and position in('main','backup');
alter table eps.assignments add constraint assignments_final_implies_picked check(not final_included or shortlist_included);
comment on column eps.assignments.final_included is 'Since m69d: in the Final lane. Implies shortlist_included. Main/Backup are shown and set only here.';
comment on column eps.assignments.shortlist_included is 'Since m39: picked (shown as the "Shortlist" lane since m69d; stored output id selection). Every active assignment is the "Selection" lane (stored output id shortlist).';

-- 2. Any number of Mains.
drop index eps.assignments_one_main;

-- DTOs carry final_included.
CREATE OR REPLACE FUNCTION eps.casting_assignment_dto(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('id',a.id,'workspace_id',a.workspace_id,'slot_id',a.slot_id,'workspace_candidate_id',a.workspace_candidate_id,'position',a.position,'shortlist_included',a.shortlist_included,'final_included',a.final_included,'presentation_notes',a.presentation_notes,'internal_notes',a.internal_notes,'slide_wording',a.slide_wording,'sort_order',a.sort_order,'row_version',a.row_version,'archived',a.archived_at is not null)from eps.assignments a where a.id=p_id
$function$;
CREATE OR REPLACE FUNCTION eps.casting_bulk_dto(p eps.assignments)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('id',p.id,'workspace_id',p.workspace_id,'slot_id',p.slot_id,'workspace_candidate_id',p.workspace_candidate_id,'position',p.position,'shortlist_included',p.shortlist_included,'final_included',p.final_included,'presentation_notes',p.presentation_notes,'internal_notes',p.internal_notes,'slide_wording',p.slide_wording,'sort_order',p.sort_order,'row_version',p.row_version,'archived',p.archived_at is not null)
$function$;

-- Casting writes.
CREATE OR REPLACE FUNCTION public.eps_create_assignment(p_workspace_id uuid, p_input jsonb, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare slot_id uuid;pool_id uuid;expected bigint;cached jsonb;payload jsonb;item eps.assignments;sv bigint;rank bigint;result jsonb;role_filters jsonb;role_name text;fit jsonb;overridden boolean:=false;begin
 perform eps.require_capability('workspaces.write');perform eps.casting_body(p_input,array['slot_id','workspace_candidate_id','expected_slot_row_version','shortlist_included','presentation_notes','override_requirements']);
 slot_id:=eps.casting_uuid(p_input->'slot_id');pool_id:=eps.casting_uuid(p_input->'workspace_candidate_id');expected:=eps.casting_version(p_input->'expected_slot_row_version');
 if p_input?'shortlist_included'and jsonb_typeof(p_input->'shortlist_included')<>'boolean'then perform eps.fail('VALIDATION_FAILED','Shortlist must be boolean.',400);end if;
 if p_input?'override_requirements'and jsonb_typeof(p_input->'override_requirements')<>'boolean'then perform eps.fail('VALIDATION_FAILED','override_requirements must be boolean.',400);end if;
 if p_input?'presentation_notes'then perform eps.casting_text(p_input->'presentation_notes');end if;
 payload:=jsonb_build_object('id',p_workspace_id,'input',p_input);cached:=eps.casting_replay('create_assignment',p_idempotency_key,payload);
 perform eps.casting_lock_workspaces(array[p_workspace_id]);perform eps.casting_lock_slot(slot_id,p_workspace_id);
 perform 1 from eps.workspace_candidates where id=pool_id and workspace_id=p_workspace_id for update;
 if not eps.casting_pool_active(pool_id,p_workspace_id)then perform eps.fail('RESOURCE_NOT_FOUND','Active project candidate not found.',404);end if;
 if cached is not null then return cached;end if;
 select row_version into sv from eps.slots where id=slot_id;if expected<>sv then perform eps.fail('STALE_RESOURCE_VERSION','Slot changed.',409,sv);end if;
 select * into item from eps.assignments a where a.slot_id=slot_id and a.workspace_candidate_id=pool_id and a.archived_at is null;
 -- m69d: a person is on a slide once; adding them again is reported (an idempotent replay above still returns the first answer).
 if found then perform eps.fail('ALREADY_ON_SLIDE','This person is already on this slide.',409);end if;
 -- m38: the slot's role cast filters decide who fits; a confirmed override is recorded with the change.
 select r.cast_filters,r.name into role_filters,role_name from eps.slots s join eps.roles r on r.id=s.role_id where s.id=slot_id;
 if role_filters is not null and role_filters<>'{}'::jsonb then
  fit:=eps.role_cast_fit((select f.vals from eps.candidate_fit_values f join eps.workspace_candidates p on p.candidate_id=f.candidate_id where p.id=pool_id),role_filters);
  if not (fit->>'fits')::boolean then
   if not coalesce((p_input->>'override_requirements')::boolean,false) then
    perform eps.fail('ROLE_REQUIREMENTS_NOT_MET',format('This person does not fit the %s requirements: %s.',coalesce(nullif(role_name,''),'role'),eps.role_fit_text(fit)),409);
   end if;
   overridden:=true;
  end if;
 end if;
 perform eps.casting_advance(sv);select coalesce(max(a.sort_order)+1,0)into rank from eps.assignments a where a.slot_id=slot_id and a.archived_at is null;
 if rank>9007199254740991 then perform eps.fail('ASSIGNMENT_STATE_INVALID','Assignment order budget exhausted.',409);end if;
 insert into eps.assignments(workspace_id,slot_id,workspace_candidate_id,shortlist_included,presentation_notes,sort_order)values(p_workspace_id,slot_id,pool_id,coalesce((p_input->>'shortlist_included')::boolean,false),case when p_input?'presentation_notes'then eps.casting_text(p_input->'presentation_notes')end,rank)returning * into item;
 update eps.slots set row_version=row_version+1,updated_at=clock_timestamp()where id=slot_id;perform eps.casting_changed(p_workspace_id);result:=eps.casting_assignment_dto(item.id);
 perform eps.casting_record_change(p_workspace_id,'create_assignment',item.id,jsonb_build_object('schema_version','1.0','before','[]'::jsonb,'after',jsonb_build_array(result),'details',
  jsonb_build_object('slot_id',slot_id)||case when overridden then jsonb_build_object('requirements_override',true,'role_fit',fit) else '{}'::jsonb end));
 return eps.casting_remember('create_assignment',p_idempotency_key,payload,result);
end$function$;
CREATE OR REPLACE FUNCTION public.eps_update_assignment(p_assignment_id uuid, p_input jsonb, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare item eps.assignments;expected bigint;cached jsonb;payload jsonb;before_value jsonb;result jsonb;wording jsonb;new_position text;sv bigint;new_picked boolean;new_final boolean;begin
 perform eps.require_capability('workspaces.write');perform eps.casting_body(p_input,array['row_version','position','shortlist_included','final_included','presentation_notes','internal_notes','slide_wording','ai_suggestion_id','expected_series_id','expected_input_fingerprint']);expected:=eps.casting_version(p_input->'row_version');
 if p_input?'position'and(jsonb_typeof(p_input->'position')<>'string'or p_input->>'position'not in('option','main','backup'))then perform eps.fail('VALIDATION_FAILED','Position must be Option, Main or Backup.',400);end if;
 if p_input?'final_included'and jsonb_typeof(p_input->'final_included')<>'boolean'then perform eps.fail('VALIDATION_FAILED','Final must be boolean.',400);end if;
 if(p_input->'final_included')='true'::jsonb and(p_input->'shortlist_included')='false'::jsonb then perform eps.fail('VALIDATION_FAILED','A person in Final is always in the Shortlist.',400);end if;
 if p_input?'shortlist_included'and jsonb_typeof(p_input->'shortlist_included')<>'boolean'then perform eps.fail('VALIDATION_FAILED','Shortlist must be boolean.',400);end if;
 if p_input?'presentation_notes'then perform eps.casting_text(p_input->'presentation_notes');end if;if p_input?'internal_notes'then perform eps.casting_text(p_input->'internal_notes');end if;
 if p_input?'slide_wording'then perform eps.casting_wording(p_input->'slide_wording');end if;
 select * into item from eps.assignments where id=p_assignment_id;if not found then perform eps.fail('RESOURCE_NOT_FOUND','Assignment not found.',404);end if;
 payload:=jsonb_build_object('id',p_assignment_id,'input',p_input);cached:=eps.casting_replay('update_assignment',p_idempotency_key,payload);
 perform eps.casting_lock_workspaces(array[item.workspace_id]);perform eps.casting_lock_slot(item.slot_id,item.workspace_id);
 perform 1 from eps.workspace_candidates where id=item.workspace_candidate_id for update;select * into item from eps.assignments where id=p_assignment_id for update;
 if item.archived_at is not null or not eps.casting_pool_active(item.workspace_candidate_id,item.workspace_id)then perform eps.fail('RESOURCE_NOT_FOUND','Active assignment not found.',404);end if;
 if p_input?|array['ai_suggestion_id','expected_series_id','expected_input_fingerprint']then perform eps.require_capability('cast.read');end if;
 if cached is not null then
  if cached->>'workspace_candidate_id'is distinct from item.workspace_candidate_id::text then perform eps.fail('STALE_RESOURCE_VERSION','Assignment participation changed after the original response.',409,item.row_version);end if;return cached;
 end if;if item.row_version<>expected then perform eps.fail('STALE_RESOURCE_VERSION','Assignment changed.',409,item.row_version);end if;
 if p_input?|array['ai_suggestion_id','expected_series_id','expected_input_fingerprint']then perform eps.assert_assignment_ai_apply(item.id,p_input);end if;
 before_value:=eps.casting_assignment_dto(item.id);wording:=case when p_input?'slide_wording'then jsonb_strip_nulls(item.slide_wording||eps.casting_wording(p_input->'slide_wording'))else item.slide_wording end;new_position:=coalesce(p_input->>'position',item.position);
 -- m69d: Final is its own flag and implies the Shortlist; leaving the Shortlist leaves Final too.
 new_final:=case when p_input?'final_included'then(p_input->>'final_included')::boolean else item.final_included end;
 new_picked:=case when p_input?'shortlist_included'then(p_input->>'shortlist_included')::boolean else item.shortlist_included end;
 if p_input?'shortlist_included'and not new_picked then new_final:=false;end if;if new_final then new_picked:=true;end if;
 -- Main and Backup exist only in Final. A kept Main/Backup returns with the person; otherwise Main when the slot has none.
 if p_input?'position'and p_input->>'position'<>item.position and not new_final then perform eps.fail('FINAL_REQUIRED','Main and Backup are set in Final. Push this person to Final first.',409);end if;
 if new_final and not item.final_included and not p_input?'position'and item.position='option'then
  new_position:=case when exists(select 1 from eps.assignments a where a.slot_id=item.slot_id and a.archived_at is null and a.final_included and a.position='main'and a.id<>item.id)then'backup'else'main'end;
 end if;
 if new_final and new_position='option'then perform eps.fail('VALIDATION_FAILED','Final holds Main and Backup only.',400);end if;
 if octet_length(eps.cast_canonical(wording))>786432 then perform eps.fail('VALIDATION_FAILED','Combined wording exceeds its bounded stored-state budget.',400);end if;
 result:=before_value||jsonb_build_object('position',new_position,'shortlist_included',new_picked,'final_included',new_final,'presentation_notes',case when p_input?'presentation_notes'then eps.casting_text(p_input->'presentation_notes')else item.presentation_notes end,'internal_notes',case when p_input?'internal_notes'then eps.casting_text(p_input->'internal_notes')else item.internal_notes end,'slide_wording',wording);
 if result=before_value then return eps.casting_remember('update_assignment',p_idempotency_key,payload,before_value);end if;perform eps.casting_advance(item.row_version);
 if new_position<>item.position or new_final<>item.final_included then select row_version into sv from eps.slots where id=item.slot_id;perform eps.casting_advance(sv);update eps.slots set row_version=row_version+1,updated_at=clock_timestamp()where id=item.slot_id;end if;
 update eps.assignments set position=new_position,shortlist_included=new_picked,final_included=new_final,presentation_notes=result->>'presentation_notes',internal_notes=result->>'internal_notes',slide_wording=wording,row_version=row_version+1,updated_at=clock_timestamp()where id=item.id;
 perform eps.casting_changed(item.workspace_id);result:=eps.casting_assignment_dto(item.id);
 perform eps.casting_record_change(item.workspace_id,'update_assignment',item.id,jsonb_build_object('schema_version','1.0','before',jsonb_build_array(before_value),'after',jsonb_build_array(result),'details','{}'::jsonb));return eps.casting_remember('update_assignment',p_idempotency_key,payload,result);
end$function$;
CREATE OR REPLACE FUNCTION public.eps_set_slot_main(p_slot_id uuid, p_input jsonb, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare workspace_id uuid;target uuid;expected bigint;sv bigint;affected uuid[];before_rows jsonb;after_rows jsonb;cached jsonb;payload jsonb;event_id uuid;undo jsonb;result jsonb;begin
 perform eps.require_capability('workspaces.write');perform eps.casting_body(p_input,array['assignment_id','expected_slot_row_version','replacement_behavior']);expected:=eps.casting_version(p_input->'expected_slot_row_version');
 if not(p_input?'assignment_id')or coalesce(p_input->>'replacement_behavior','')not in('move_previous_to_backup','keep_other_mains')then perform eps.fail('VALIDATION_FAILED','Explicit Main and replacement behavior are required.',400);end if;
 if p_input->'assignment_id'<>'null'::jsonb then target:=eps.casting_uuid(p_input->'assignment_id');end if;
 select s.workspace_id into workspace_id from eps.slots s where s.id=p_slot_id;if workspace_id is null then perform eps.fail('RESOURCE_NOT_FOUND','Slot not found.',404);end if;
 payload:=jsonb_build_object('id',p_slot_id,'input',p_input);cached:=eps.casting_replay('set_main',p_idempotency_key,payload);
 perform eps.casting_lock_workspaces(array[workspace_id]);perform eps.casting_lock_slot(p_slot_id,workspace_id);
 perform 1 from eps.workspace_candidates p where p.id in(select a.workspace_candidate_id from eps.assignments a where a.slot_id=p_slot_id and a.archived_at is null)order by p.id for update;
 perform 1 from eps.assignments a where a.slot_id=p_slot_id and a.archived_at is null order by a.id for update;
 if target is not null and not exists(select 1 from eps.assignments a where a.id=target and a.slot_id=p_slot_id and a.archived_at is null and eps.casting_pool_active(a.workspace_candidate_id,workspace_id))then perform eps.fail('RESOURCE_NOT_FOUND','Active slot assignment not found.',404);end if;
 if cached is not null then
  if exists(select 1 from jsonb_array_elements(cached->'affected_assignments')v left join eps.assignments a on a.id=(v->>'id')::uuid where a.id is null or a.workspace_candidate_id::text is distinct from v->>'workspace_candidate_id')then perform eps.fail('STALE_RESOURCE_VERSION','Assignment participation changed after the original response.',409);end if;return cached;
 end if;select row_version into sv from eps.slots where id=p_slot_id;if sv<>expected then perform eps.fail('STALE_RESOURCE_VERSION','Slot changed.',409,sv);end if;
 -- m69d: a slot may have any number of Mains (owner decision 2026-12-07); nobody is moved to Backup automatically.
 -- A person becomes Main only in Final; a null Main makes every Main of the slot a Backup.
 if target is not null and not(select final_included from eps.assignments where id=target)then perform eps.fail('FINAL_REQUIRED','Main and Backup are set in Final. Push this person to Final first.',409);end if;
 if target is not null then select array_agg(id)into affected from eps.assignments where id=target and position<>'main';
 else select array_agg(id order by id)into affected from eps.assignments where slot_id=p_slot_id and archived_at is null and position='main';end if;
 if affected is null then result:=jsonb_build_object('slot',eps.casting_slot_dto(p_slot_id),'affected_assignments','[]'::jsonb,'undo',null);return eps.casting_remember('set_main',p_idempotency_key,payload,result);end if;
 select jsonb_agg(eps.casting_assignment_dto(id)order by id)into before_rows from unnest(affected)id;
 perform eps.casting_advance(sv);perform eps.casting_advance(row_version)from eps.assignments where id=any(affected);
 update eps.assignments set position=case when target is null then'backup'else'main'end,row_version=row_version+1,updated_at=clock_timestamp()where id=any(affected);
 update eps.slots set row_version=row_version+1,updated_at=clock_timestamp()where id=p_slot_id;perform eps.casting_changed(workspace_id);
 select jsonb_agg(eps.casting_assignment_dto(id)order by id)into after_rows from unnest(affected)id;
 event_id:=eps.casting_record_change(workspace_id,'set_main',p_slot_id,jsonb_build_object('schema_version','1.0','before',before_rows,'after',after_rows,'details',jsonb_build_object('slot_id',p_slot_id,'slot_before_row_version',sv,'slot_after_row_version',sv+1)));
 undo:=jsonb_build_object('undo_event_id',event_id,'slot_id',p_slot_id,'expected_slot_row_version',sv+1,'restore_assignment_positions',(select jsonb_agg(jsonb_build_object('assignment_id',v->'id','position',v->'position')order by v->>'id')from jsonb_array_elements(before_rows)v));
 result:=jsonb_build_object('slot',eps.casting_slot_dto(p_slot_id),'affected_assignments',after_rows,'undo',undo);return eps.casting_remember('set_main',p_idempotency_key,payload,result);
end$function$;
CREATE OR REPLACE FUNCTION public.eps_undo_slot_main(p_slot_id uuid, p_input jsonb, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare workspace_id uuid;event_id uuid;expected bigint;sv bigint;event eps.assignment_change_events;requested jsonb;inverse jsonb;before_rows jsonb;after_rows jsonb;cached jsonb;payload jsonb;new_event uuid;item record;ids uuid[];result jsonb;begin
 perform eps.require_capability('workspaces.write');perform eps.casting_body(p_input,array['undo_event_id','slot_id','expected_slot_row_version','restore_assignment_positions']);event_id:=eps.casting_uuid(p_input->'undo_event_id');expected:=eps.casting_version(p_input->'expected_slot_row_version');
 if eps.casting_uuid(p_input->'slot_id')<>p_slot_id or jsonb_typeof(p_input->'restore_assignment_positions')is distinct from'array'then perform eps.fail('MAIN_UNDO_INVALID','Undo does not match this slot.',409);end if;
 if jsonb_array_length(p_input->'restore_assignment_positions')not between 1 and 500 then perform eps.fail('MAIN_UNDO_INVALID','Invalid Main inverse.',409);end if;
 for item in select value from jsonb_array_elements(p_input->'restore_assignment_positions')loop perform eps.casting_body(item.value,array['assignment_id','position']);perform eps.casting_uuid(item.value->'assignment_id');if item.value->>'position'not in('option','main','backup')or jsonb_typeof(item.value->'position')is distinct from'string'then perform eps.fail('MAIN_UNDO_INVALID','Invalid Main inverse.',409);end if;end loop;
 select s.workspace_id into workspace_id from eps.slots s where s.id=p_slot_id;if workspace_id is null then perform eps.fail('RESOURCE_NOT_FOUND','Slot not found.',404);end if;
 payload:=jsonb_build_object('id',p_slot_id,'input',p_input);cached:=eps.casting_replay('undo_main',p_idempotency_key,payload);perform eps.casting_lock_workspaces(array[workspace_id]);perform eps.casting_lock_slot(p_slot_id,workspace_id);
 select * into event from eps.assignment_change_events e where e.id=event_id and e.workspace_id=workspace_id and e.operation='set_main'and e.payload->'details'->>'slot_id'=p_slot_id::text;
 if not found then perform eps.fail('MAIN_UNDO_INVALID','The Main change record was not found.',409);end if;
 select jsonb_agg(jsonb_build_object('assignment_id',v->'id','position',v->'position')order by v->>'id'),array_agg((v->>'id')::uuid order by v->>'id')into inverse,ids from jsonb_array_elements(event.payload->'before')v;
 select jsonb_agg(v order by v->>'assignment_id')into requested from jsonb_array_elements(p_input->'restore_assignment_positions')v;
 if requested is distinct from inverse or expected<>(event.payload->'details'->>'slot_after_row_version')::bigint then perform eps.fail('MAIN_UNDO_INVALID','Undo must equal the recorded inverse.',409);end if;
 perform 1 from eps.workspace_candidates p where p.id in(select a.workspace_candidate_id from eps.assignments a where a.id=any(ids))order by p.id for update;
 perform 1 from eps.assignments where id=any(ids)order by id for update;
 if exists(select 1 from unnest(ids)x(id) left join eps.assignments a on a.id=x.id where a.id is null or a.archived_at is not null or a.slot_id<>p_slot_id or not eps.casting_pool_active(a.workspace_candidate_id,workspace_id))then perform eps.fail('MAIN_UNDO_INVALID','Undo references inactive assignments.',409);end if;
 if cached is not null then
  if exists(select 1 from jsonb_array_elements(cached->'affected_assignments')v left join eps.assignments a on a.id=(v->>'id')::uuid where a.id is null or a.workspace_candidate_id::text is distinct from v->>'workspace_candidate_id')then perform eps.fail('STALE_RESOURCE_VERSION','Assignment participation changed after the original response.',409);end if;return cached;
 end if;
 if exists(select 1 from eps.assignment_change_consumptions c where c.event_id=event_id)then perform eps.fail('MAIN_UNDO_ALREADY_USED','This Main change has already been undone.',409);end if;
 select row_version into sv from eps.slots where id=p_slot_id;if sv<>expected then perform eps.fail('STALE_RESOURCE_VERSION','Slot changed.',409,sv);end if;
 if exists(select 1 from jsonb_array_elements(event.payload->'after')v left join eps.assignments a on a.id=(v->>'id')::uuid where a.id is null or a.row_version<>(v->>'row_version')::bigint or a.position<>v->>'position')then perform eps.fail('MAIN_UNDO_INVALID','An affected assignment changed after Main was set.',409);end if;
 select jsonb_agg(eps.casting_assignment_dto(id)order by id)into before_rows from unnest(ids)id;perform eps.casting_advance(sv);perform eps.casting_advance(row_version)from eps.assignments where id=any(ids);
 -- m69d: no one-Main index any more; the two passes are kept for a stable event order.
 update eps.assignments a set position=v->>'position',row_version=a.row_version+1,updated_at=clock_timestamp()from jsonb_array_elements(event.payload->'before')v where a.id=(v->>'id')::uuid and v->>'position'<>'main';
 update eps.assignments a set position='main',row_version=a.row_version+1,updated_at=clock_timestamp()from jsonb_array_elements(event.payload->'before')v where a.id=(v->>'id')::uuid and v->>'position'='main';
 update eps.slots set row_version=row_version+1,updated_at=clock_timestamp()where id=p_slot_id;perform eps.casting_changed(workspace_id);
 select jsonb_agg(eps.casting_assignment_dto(id)order by id)into after_rows from unnest(ids)id;
 new_event:=eps.casting_record_change(workspace_id,'undo_main',p_slot_id,jsonb_build_object('schema_version','1.0','before',before_rows,'after',after_rows,'details',jsonb_build_object('slot_id',p_slot_id,'slot_before_row_version',sv,'slot_after_row_version',sv+1,'undo_of_event_id',event_id)));
 insert into eps.assignment_change_consumptions(event_id,consumed_by_event_id)values(event_id,new_event);result:=jsonb_build_object('slot',eps.casting_slot_dto(p_slot_id),'affected_assignments',after_rows,'undo',null);return eps.casting_remember('undo_main',p_idempotency_key,payload,result);
end$function$;
CREATE OR REPLACE FUNCTION public.eps_cast_slot_bulk(p_input jsonb, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare
 ws uuid;slot uuid;given_role uuid;role uuid;expected bigint;sv bigint;do_replace boolean:=false;default_lane text;people jsonb;cnt integer;i integer;j integer;p jsonb;
 cand uuid[]:='{}';pool uuid[]:='{}';pos text[]:='{}';lane text[]:='{}';sorto bigint[]:='{}';has_sort boolean[]:='{}';pnote text[]:='{}';has_pn boolean[]:='{}';
 inote text[]:='{}';has_in boolean[]:='{}';ovr boolean[]:='{}';rv bigint[]:='{}';added boolean[]:='{}';ex uuid[]:='{}';
 removes uuid[]:='{}';remove_set uuid[]:='{}';cached jsonb;payload jsonb;main_at integer;any_sort boolean:=false;wants_main boolean:=false;
 filters jsonb;rname text;fit jsonb;unfit jsonb:='[]';reasons text[]:='{}';overrides jsonb:='[]';result jsonb;add_result jsonb;
 cur eps.assignments;upd eps.assignments;at_k integer;tpos text;tincl boolean;tfinal boolean;tsort bigint;next_sort bigint;new_id uuid;pn text;inn text;
 before_rows jsonb:='[]';after_rows jsonb:='[]';outcomes jsonb:='[]';outcome text;demoted uuid[]:='{}';removed uuid[]:='{}';structural boolean:=false;changed boolean:=false;
begin
 perform eps.require_capability('workspaces.write');
 -- Shape first: nothing is read or locked for a request that cannot be valid.
 if p_input is null or jsonb_typeof(p_input)<>'object'or octet_length(p_input::text)>1048576 then perform eps.casting_bulk_fail('VALIDATION_FAILED','Send one JSON object of at most 1 MB.');end if;
 if exists(select 1 from jsonb_object_keys(p_input)k where k<>all(array['workspace_id','slot_id','role_id','expected_slot_row_version','replace','lane','people','remove_assignment_ids']))
 then perform eps.casting_bulk_fail('VALIDATION_FAILED','Use only: workspace_id, slot_id, role_id, expected_slot_row_version, replace, lane, people, remove_assignment_ids.');end if;
 ws:=eps.casting_bulk_uuid(p_input->'workspace_id','workspace_id');
 if p_input?'slot_id'then slot:=eps.casting_bulk_uuid(p_input->'slot_id','slot_id');end if;
 if p_input?'role_id'then given_role:=eps.casting_bulk_uuid(p_input->'role_id','role_id');end if;
 if slot is null and given_role is null then perform eps.casting_bulk_fail('VALIDATION_FAILED','Give slot_id or role_id.');end if;
 if p_input?'expected_slot_row_version'then expected:=eps.casting_version(p_input->'expected_slot_row_version');end if;
 if p_input?'replace'then if jsonb_typeof(p_input->'replace')<>'boolean'then perform eps.casting_bulk_fail('VALIDATION_FAILED','replace must be true or false.');end if;do_replace:=(p_input->>'replace')::boolean;end if;
 if p_input?'lane'then if p_input->>'lane'is null or p_input->>'lane'not in('pool','picked','final','shortlist','selection')or jsonb_typeof(p_input->'lane')<>'string'
  then perform eps.casting_bulk_fail('VALIDATION_FAILED','lane is pool (the Selection lane), picked (the Shortlist lane) or final.');end if;
  -- m69d: neutral lane ids. The old ids keep their old meaning: shortlist = everyone (pool), selection = picked.
  default_lane:=case p_input->>'lane'when'pool'then'shortlist'when'picked'then'selection'else p_input->>'lane'end;end if;
 people:=coalesce(p_input->'people','[]'::jsonb);
 if jsonb_typeof(people)<>'array'or jsonb_array_length(people)>50 then perform eps.casting_bulk_fail('VALIDATION_FAILED','people must be a list of at most 50 people.');end if;
 cnt:=jsonb_array_length(people);
 if p_input?'remove_assignment_ids'then
  if jsonb_typeof(p_input->'remove_assignment_ids')<>'array'or jsonb_array_length(p_input->'remove_assignment_ids')>200 then perform eps.casting_bulk_fail('VALIDATION_FAILED','remove_assignment_ids must be a list of at most 200 ids.');end if;
  select coalesce(array_agg(eps.casting_bulk_uuid(v,format('remove_assignment_ids[%s]',o-1))order by o),'{}')into removes from jsonb_array_elements(p_input->'remove_assignment_ids')with ordinality x(v,o);
  if cardinality(removes)<>(select count(distinct x)from unnest(removes)x)then perform eps.casting_bulk_fail('VALIDATION_FAILED','remove_assignment_ids lists the same id twice.');end if;
 end if;
 if cnt=0 and cardinality(removes)=0 and not do_replace then perform eps.casting_bulk_fail('VALIDATION_FAILED','Send at least one person (or remove_assignment_ids, or replace=true to empty the slot).');end if;
 for i in 1..cnt loop
  p:=people->(i-1);
  if jsonb_typeof(p)is distinct from'object'or exists(select 1 from jsonb_object_keys(p)k where k<>all(array['candidate_id','workspace_candidate_id','position','lane','sort_order','presentation_notes','internal_notes','override_requirements','row_version']))
  then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s] must be an object with only: candidate_id or workspace_candidate_id, position, lane, sort_order, presentation_notes, internal_notes, override_requirements, row_version.',i-1));end if;
  if(p?'candidate_id')=(p?'workspace_candidate_id')then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s] needs exactly one of candidate_id or workspace_candidate_id.',i-1));end if;
  cand[i]:=case when p?'candidate_id'then eps.casting_bulk_uuid(p->'candidate_id',format('people[%s].candidate_id',i-1))end;
  pool[i]:=case when p?'workspace_candidate_id'then eps.casting_bulk_uuid(p->'workspace_candidate_id',format('people[%s].workspace_candidate_id',i-1))end;
  if p?'position'and(jsonb_typeof(p->'position')<>'string'or p->>'position'not in('option','main','backup'))then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s].position is option, main or backup.',i-1));end if;
  pos[i]:=p->>'position';
  if p?'lane'and(jsonb_typeof(p->'lane')<>'string'or p->>'lane'not in('pool','picked','final','shortlist','selection'))then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s].lane is pool, picked or final.',i-1));end if;
  lane[i]:=coalesce(case p->>'lane'when'pool'then'shortlist'when'picked'then'selection'else p->>'lane'end,default_lane);
  -- m69d: Main and Backup exist only in Final, so they put the person in Final; the everyone lane cannot hold them.
  if lane[i]='shortlist'and pos[i]in('main','backup')then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s]: Main and Backup are only in Final. Use lane final.',i-1));end if;
  -- Final holds only Main and Backup.
  if lane[i]='final'and pos[i]='option'then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s]: Final holds only Main and Backup. Use lane picked to keep them out of Final, or position main or backup.',i-1));end if;
  has_sort[i]:=p?'sort_order';
  if has_sort[i]then
   if jsonb_typeof(p->'sort_order')<>'number'or(p->>'sort_order')!~'^(0|[1-9][0-9]{0,15})$'or(p->>'sort_order')::numeric>9007199254740991
   then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s].sort_order must be a whole number from 0.',i-1));end if;
   sorto[i]:=(p->>'sort_order')::bigint;any_sort:=true;
  end if;
  has_pn[i]:=p?'presentation_notes';if has_pn[i]then pnote[i]:=eps.casting_bulk_note(p->'presentation_notes',format('people[%s].presentation_notes',i-1));end if;
  has_in[i]:=p?'internal_notes';if has_in[i]then inote[i]:=eps.casting_bulk_note(p->'internal_notes',format('people[%s].internal_notes',i-1));end if;
  if p?'override_requirements'and jsonb_typeof(p->'override_requirements')<>'boolean'then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s].override_requirements must be true or false.',i-1));end if;
  ovr[i]:=coalesce((p->>'override_requirements')::boolean,false);
  rv[i]:=case when p?'row_version'then eps.casting_version(p->'row_version')end;
  added[i]:=false;
  -- m69d: any number of Mains per slot (owner decision 2026-12-07).
  if pos[i]='main'then wants_main:=true;end if;
 end loop;

 payload:=jsonb_build_object('input',p_input);cached:=eps.casting_replay('cast_slot',p_idempotency_key,payload);
 if cached is not null then perform eps.casting_lock_workspaces(array[ws]);return cached;end if;

 -- The people, read before any lock (rechecked under the locks below).
 if not eps.casting_scope(ws,true)then perform eps.fail('RESOURCE_NOT_FOUND','Writable workspace not found.',404);end if;
 for i in 1..cnt loop
  if pool[i]is not null then
   cand[i]:=(select w.candidate_id from eps.workspace_candidates w where w.id=pool[i]and w.workspace_id=ws and w.archived_at is null);
   if cand[i]is null then perform eps.casting_bulk_fail('RESOURCE_NOT_FOUND',format('people[%s]: that person is not in this presentation. Send their candidate_id to add them.',i-1),404);end if;
  else
   pool[i]:=(select w.id from eps.workspace_candidates w where w.workspace_id=ws and w.candidate_id=cand[i]and w.archived_at is null);
  end if;
  for j in 1..i-1 loop
   if cand[j]=cand[i]then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s] and people[%s] are the same person; list each person once.',j-1,i-1));end if;
  end loop;
 end loop;

 -- The slot: given (and in the given role), or chosen in the role.
 if slot is not null then
  select s.role_id into role from eps.slots s join eps.roles r on r.id=s.role_id where s.id=slot and s.workspace_id=ws and s.archived_at is null and r.archived_at is null;
  if role is null then perform eps.casting_bulk_fail('RESOURCE_NOT_FOUND','That slot is not an active slot of this presentation.',404);end if;
  if given_role is not null and given_role<>role then perform eps.casting_bulk_fail('VALIDATION_FAILED','That slot belongs to another role.');end if;
 else
  if not exists(select 1 from eps.roles r where r.id=given_role and r.workspace_id=ws and r.archived_at is null)then perform eps.casting_bulk_fail('RESOURCE_NOT_FOUND','That role is not an active role of this presentation.',404);end if;
  role:=given_role;
  select s.id into slot from eps.slots s where s.role_id=role and s.workspace_id=ws and s.archived_at is null
   order by(select count(*)from eps.assignments a where a.slot_id=s.id and a.archived_at is null and a.workspace_candidate_id=any(pool))desc,
    case when wants_main then not exists(select 1 from eps.assignments a where a.slot_id=s.id and a.archived_at is null and a.position='main')end desc nulls last,
    not exists(select 1 from eps.assignments a where a.slot_id=s.id and a.archived_at is null)desc,
    not exists(select 1 from eps.assignments a where a.slot_id=s.id and a.archived_at is null and a.position='main')desc,
    s.sort_order,s.id limit 1;
  if slot is null then perform eps.casting_bulk_fail('VALIDATION_FAILED','This role has no open slot. Raise its headcount with adjust_roles first.');end if;
 end if;

 -- Role requirements (m38 rule) for every new assignment, all named at once; nothing is written yet.
 select r.cast_filters,r.name into filters,rname from eps.roles r where r.id=role;
 if filters is not null and filters<>'{}'::jsonb then for i in 1..cnt loop
  if pool[i]is not null and exists(select 1 from eps.assignments a where a.slot_id=slot and a.workspace_candidate_id=pool[i]and a.archived_at is null)then continue;end if;
  fit:=eps.role_cast_fit((select f.vals from eps.candidate_fit_values f where f.candidate_id=cand[i]),filters);
  if(fit->>'fits')::boolean then continue;end if;
  if ovr[i]then overrides:=overrides||jsonb_build_array(jsonb_build_object('index',i-1,'candidate_id',cand[i],'role_fit',fit));continue;end if;
  unfit:=unfit||to_jsonb(i-1);reasons:=reasons||format('people[%s]: %s',i-1,eps.role_fit_text(fit));
 end loop;end if;
 if jsonb_array_length(unfit)>0 then
  perform eps.casting_bulk_fail('ROLE_REQUIREMENTS_NOT_MET',format('%s of %s people do not fit the %s requirements, so nothing was changed. %s. Send override_requirements: true on those people to place them anyway.',
   jsonb_array_length(unfit),cnt,coalesce(nullif(rname,''),'role'),left(array_to_string(reasons,'; '),1500)),409,jsonb_build_object('people',unfit));
 end if;

 -- People not yet in the presentation join it (the existing membership operation, same checks and records).
 for i in 1..cnt loop
  if pool[i]is null then
   add_result:=public.eps_add_workspace_candidate(ws,jsonb_build_object('candidate_id',cand[i],'slot_id',slot)||case when ovr[i]then'{"override_requirements":true}'::jsonb else'{}'::jsonb end,
    'castslot-'||md5(p_idempotency_key)||'-'||(i-1));
   pool[i]:=(add_result->>'id')::uuid;added[i]:=true;
   if pool[i]is null then perform eps.fail('ASSIGNMENT_STATE_INVALID','A person could not be added to the presentation.',409);end if;
  end if;
 end loop;

 -- Locks, in the single-row order: workspace, role and slot, project people, the slot's assignments.
 perform eps.casting_lock_workspaces(array[ws]);perform eps.casting_lock_slot(slot,ws);
 perform 1 from eps.workspace_candidates w where w.id=any(pool)order by w.id for update;
 for i in 1..cnt loop
  if not eps.casting_pool_active(pool[i],ws)then perform eps.casting_bulk_fail('RESOURCE_NOT_FOUND',format('people[%s]: that person is no longer in this presentation.',i-1),404);end if;
 end loop;
 -- The slot's active assignments are locked and read once; the listed people's current places come from that read.
 for cur in select * from eps.assignments a where a.slot_id=slot and a.archived_at is null order by a.id for update loop
  at_k:=array_position(pool,cur.workspace_candidate_id);
  if at_k is not null then ex[at_k]:=cur.id;
   if rv[at_k]is not null and rv[at_k]<>cur.row_version then perform eps.fail('STALE_RESOURCE_VERSION',format('people[%s]: their casting choice changed.',at_k-1),409,cur.row_version);end if;
  end if;
 end loop;
 select row_version into sv from eps.slots where id=slot;
 if expected is not null and expected<>sv then perform eps.fail('STALE_RESOURCE_VERSION','Slot changed.',409,sv);end if;
 if exists(select 1 from unnest(removes)x where not exists(select 1 from eps.assignments a where a.id=x and a.slot_id=slot and a.archived_at is null))then
  perform eps.casting_bulk_fail('RESOURCE_NOT_FOUND','remove_assignment_ids names a casting choice that is not active in this slot.',404);end if;
 if exists(select 1 from unnest(removes)x where x=any(ex))then perform eps.casting_bulk_fail('VALIDATION_FAILED','A person is both listed and removed; do one or the other.');end if;
 select coalesce(array_agg(a.id order by a.id),'{}')into remove_set from eps.assignments a where a.slot_id=slot and a.archived_at is null
  and(a.id=any(removes)or do_replace and not(a.workspace_candidate_id=any(pool)));

 -- 1. Removals.
 for cur in select * from eps.assignments a where a.id=any(remove_set)order by a.id loop
  perform eps.casting_advance(cur.row_version);before_rows:=before_rows||jsonb_build_array(eps.casting_bulk_dto(cur));
  update eps.assignments set archived_at=clock_timestamp(),row_version=row_version+1,updated_at=clock_timestamp()where id=cur.id returning * into upd;
  after_rows:=after_rows||jsonb_build_array(eps.casting_bulk_dto(upd));removed:=removed||cur.id;structural:=true;
 end loop;
 -- 2. m69d: a new Main no longer moves anyone to Backup; demoted_assignment_ids stays empty.
 select coalesce(max(a.sort_order)+1,0)into next_sort from eps.assignments a where a.slot_id=slot and a.archived_at is null;
 -- 3. The listed people, in order (main_at stays null, so the second pass is empty).
 for j in 0..1 loop
  for i in 1..cnt loop
   if(j=1)<>coalesce(i=main_at,false)then continue;end if;
   if ex[i]is not null then select * into cur from eps.assignments a where a.id=ex[i];else cur:=null;end if;
   -- m69d: Final is its own flag. Main/Backup put a person in Final; Final implies the Shortlist (picked).
   tfinal:=case when pos[i]in('main','backup')then true when lane[i]is not null then lane[i]='final'when ex[i]is not null then cur.final_included else false end;
   tincl:=case when tfinal then true when lane[i]is not null then lane[i]<>'shortlist'when ex[i]is not null then cur.shortlist_included else false end;
   -- Entering Final keeps a remembered Main/Backup, else Main when the slot has none (and none is being named), else Backup.
   tpos:=coalesce(pos[i],case when tfinal and(ex[i]is null or not cur.final_included)and(ex[i]is null or cur.position='option')then
     case when wants_main or exists(select 1 from eps.assignments a where a.slot_id=slot and a.archived_at is null and a.final_included and a.position='main'and a.id is distinct from ex[i])then'backup'else'main'end
    when ex[i]is null then'option'else cur.position end);
   if tfinal and tpos='option'then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s]: Final holds only Main and Backup.',i-1));end if;
   tsort:=case when has_sort[i]then sorto[i]when do_replace and not any_sort then i-1 when ex[i]is not null then cur.sort_order else null end;
   pn:=case when has_pn[i]then pnote[i]when ex[i]is not null then cur.presentation_notes end;
   inn:=case when has_in[i]then inote[i]when ex[i]is not null then cur.internal_notes end;
   if ex[i]is null then
    if tsort is null then tsort:=next_sort;next_sort:=next_sort+1;end if;
    if tsort>9007199254740991 then perform eps.fail('ASSIGNMENT_STATE_INVALID','Assignment order budget exhausted.',409);end if;
    insert into eps.assignments(workspace_id,slot_id,workspace_candidate_id,position,shortlist_included,final_included,presentation_notes,internal_notes,sort_order)
     values(ws,slot,pool[i],tpos,tincl,tfinal,pn,inn,tsort)returning * into upd;
    ex[i]:=upd.id;after_rows:=after_rows||jsonb_build_array(eps.casting_bulk_dto(upd));outcome:='created';structural:=true;
   elsif tpos is distinct from cur.position or tincl is distinct from cur.shortlist_included or tfinal is distinct from cur.final_included or tsort is distinct from cur.sort_order
    or pn is distinct from cur.presentation_notes or inn is distinct from cur.internal_notes then
    perform eps.casting_advance(cur.row_version);before_rows:=before_rows||jsonb_build_array(eps.casting_bulk_dto(cur));
    if tpos is distinct from cur.position or tfinal is distinct from cur.final_included or tsort is distinct from cur.sort_order then structural:=true;end if;
    update eps.assignments set position=tpos,shortlist_included=tincl,final_included=tfinal,sort_order=tsort,presentation_notes=pn,internal_notes=inn,row_version=row_version+1,updated_at=clock_timestamp()where id=cur.id returning * into upd;
    after_rows:=after_rows||jsonb_build_array(eps.casting_bulk_dto(upd));outcome:='updated';
   else outcome:='unchanged';end if;
   outcomes:=outcomes||jsonb_build_array(jsonb_build_object('index',i-1,'candidate_id',cand[i],'workspace_candidate_id',pool[i],'assignment_id',ex[i],'outcome',outcome,'added_to_presentation',added[i]));
  end loop;
 end loop;

 changed:=jsonb_array_length(after_rows)>0;
 if structural then perform eps.casting_advance(sv);update eps.slots set row_version=row_version+1,updated_at=clock_timestamp()where id=slot;end if;
 if changed then
  perform eps.casting_changed(ws);
  perform eps.casting_record_bulk(ws,'cast_slot',slot,before_rows,after_rows,jsonb_build_object('slot_id',slot,'replace',do_replace,'removed',to_jsonb(removed),'demoted',to_jsonb(demoted))
   ||case when jsonb_array_length(overrides)>0 then jsonb_build_object('requirements_override',overrides)else'{}'::jsonb end);
 end if;
 select jsonb_agg(o order by(o->>'index')::integer)into outcomes from jsonb_array_elements(outcomes)o;
 result:=jsonb_build_object('slot',eps.casting_slot_dto(slot),'changed',changed,'people',coalesce(outcomes,'[]'::jsonb),'removed_assignment_ids',to_jsonb(removed),'demoted_assignment_ids',to_jsonb(demoted),
  'assignments',(select coalesce(jsonb_agg(eps.casting_bulk_dto(a)order by a.sort_order,a.id),'[]'::jsonb)from eps.assignments a where a.slot_id=slot and a.archived_at is null));
 return eps.casting_remember('cast_slot',p_idempotency_key,payload,result);
end$function$;

-- 3. Lane membership, counts and snapshots.
CREATE OR REPLACE FUNCTION public.eps_list_assignments(p_workspace_id uuid, p_output_type text DEFAULT NULL::text, p_cursor text DEFAULT NULL::text, p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare output_type text:=coalesce(p_output_type,'shortlist');draft bigint;cursor_value jsonb;cursor_tuple record;items jsonb;next_cursor text;last_value jsonb;begin
 perform eps.require_capability('workspaces.read');
 if output_type not in('selection','shortlist','final')or p_limit is null or p_limit not between 1 and 100 then perform eps.fail('VALIDATION_FAILED','Invalid output or page size.',400);end if;
 if not eps.casting_scope(p_workspace_id,false)then perform eps.fail('RESOURCE_NOT_FOUND','Workspace not found.',404);end if;
 select draft_revision into draft from eps.workspaces where id=p_workspace_id;
 if p_cursor is not null then
  if length(p_cursor)>4000 then perform eps.fail('VALIDATION_FAILED','Invalid assignment cursor.',400);end if;
  begin cursor_value:=convert_from(decode(p_cursor,'base64'),'UTF8')::jsonb;exception when others then perform eps.fail('VALIDATION_FAILED','Invalid assignment cursor.',400);end;
  perform eps.casting_body(cursor_value,array['workspace_id','output_type','draft_revision','role_order','role_id','slot_order','slot_id','assignment_order','assignment_id']);
  if (select count(*)from jsonb_object_keys(cursor_value))<>9 or eps.casting_uuid(cursor_value->'workspace_id')<>p_workspace_id or cursor_value->>'output_type'is distinct from output_type then perform eps.fail('VALIDATION_FAILED','Cursor belongs to a different list.',400);end if;
  if eps.casting_version(cursor_value->'draft_revision')<>draft then perform eps.fail('STALE_RESOURCE_VERSION','Casting order changed; restart the list.',409,draft);end if;
  if exists(select 1 from unnest(array['role_order','slot_order','assignment_order'])k where jsonb_typeof(cursor_value->k)is distinct from'number'or(cursor_value->>k)!~'^(0|[1-9][0-9]{0,15})$'or(cursor_value->>k)::numeric>9007199254740991)then perform eps.fail('VALIDATION_FAILED','Invalid assignment order cursor.',400);end if;
  perform eps.casting_uuid(cursor_value->'role_id');perform eps.casting_uuid(cursor_value->'slot_id');perform eps.casting_uuid(cursor_value->'assignment_id');
 end if;
 with chosen as(
  select a.id,r.sort_order role_order,r.id role_id,s.sort_order slot_order,s.id slot_id,a.sort_order assignment_order,eps.casting_assignment_dto(a.id)dto
  from eps.assignments a join eps.slots s on s.id=a.slot_id join eps.roles r on r.id=s.role_id
  where a.workspace_id=p_workspace_id and a.archived_at is null and s.archived_at is null and r.archived_at is null and(output_type='shortlist'or output_type='selection'and a.shortlist_included or output_type='final'and a.final_included)
   and(cursor_value is null or(r.sort_order,r.id,s.sort_order,s.id,a.sort_order,a.id)>((cursor_value->>'role_order')::bigint,(cursor_value->>'role_id')::uuid,(cursor_value->>'slot_order')::bigint,(cursor_value->>'slot_id')::uuid,(cursor_value->>'assignment_order')::bigint,(cursor_value->>'assignment_id')::uuid))
  order by r.sort_order,r.id,s.sort_order,s.id,a.sort_order,a.id limit p_limit+1
 ),numbered as(select *,row_number()over(order by role_order,role_id,slot_order,slot_id,assignment_order,id)rn from chosen)
 select coalesce(jsonb_agg(dto order by rn)filter(where rn<=p_limit),'[]'::jsonb),max(jsonb_build_object('workspace_id',p_workspace_id,'output_type',output_type,'draft_revision',draft,'role_order',role_order,'role_id',role_id,'slot_order',slot_order,'slot_id',slot_id,'assignment_order',assignment_order,'assignment_id',id)::text)filter(where rn=p_limit)::jsonb
 into items,last_value from numbered;
 if jsonb_array_length(items)=p_limit and exists(select 1 from eps.assignments a join eps.slots s on s.id=a.slot_id join eps.roles r on r.id=s.role_id where a.workspace_id=p_workspace_id and a.archived_at is null and s.archived_at is null and r.archived_at is null and(output_type='shortlist'or output_type='selection'and a.shortlist_included or output_type='final'and a.final_included)and(r.sort_order,r.id,s.sort_order,s.id,a.sort_order,a.id)>((last_value->>'role_order')::bigint,(last_value->>'role_id')::uuid,(last_value->>'slot_order')::bigint,(last_value->>'slot_id')::uuid,(last_value->>'assignment_order')::bigint,(last_value->>'assignment_id')::uuid))then next_cursor:=replace(encode(convert_to(last_value::text,'UTF8'),'base64'),E'\n','');end if;
 return jsonb_build_object('data',items,'page',jsonb_build_object('next_cursor',next_cursor));
end$function$;
CREATE OR REPLACE FUNCTION public.eps_get_workspace_summary(p_workspace_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 workspace eps.workspaces;
 pool_count bigint;
 joined_pool_count bigint;
 unreviewed_count bigint := null;
 ready_count bigint;
 invalid_pointer boolean;
 ready_versions jsonb;
 result jsonb;
begin
 perform eps.require_capability('workspaces.read');
 perform eps.review_require(p_workspace_id, false);
 select * into workspace from eps.workspaces where id=p_workspace_id and archived_at is null;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND', 'Workspace not found.', 404); end if;

 select count(*) into pool_count from eps.workspace_candidates
 where workspace_id=p_workspace_id and archived_at is null;
 -- Never query protected library rows in the capability-absent branch.
 if eps.has_capability('cast.read') then
  select count(c.id), count(*) filter(where not eps.cast_is_reviewed(c))
  into joined_pool_count, unreviewed_count
  from eps.workspace_candidates p left join eps.candidates c on c.id=p.candidate_id
  where p.workspace_id=p_workspace_id and p.archived_at is null;
  if joined_pool_count <> pool_count then
   perform eps.fail('WORKSPACE_SUMMARY_INVALID', 'Canonical participation is inconsistent.', 503);
  end if;
 end if;

 -- Validate every active pointer before projecting. Audiences remain separate.
 select count(*) filter(where s.latest_ready_version_id is not null),
  coalesce(bool_or((s.latest_ready_version_id is null) <> (s.latest_ready_version_no is null)
   or (s.latest_ready_version_id is not null and (v.id is null or v.status <> 'ready'
    or v.series_id <> s.id or v.workspace_id <> p_workspace_id
    or v.version_number is distinct from s.latest_ready_version_no))), false)
 into ready_count, invalid_pointer
 from eps.presentation_series s left join eps.presentation_versions v on v.id=s.latest_ready_version_id
 where s.workspace_id=p_workspace_id and not s.archived;
 if invalid_pointer then perform eps.fail('WORKSPACE_SUMMARY_INVALID', 'Ready version metadata is inconsistent.', 503); end if;
 if ready_count > 1000 then perform eps.fail('WORKSPACE_SUMMARY_LIMIT_EXCEEDED', 'Workspace summary series budget exceeded.', 503); end if;
 select coalesce(jsonb_agg(jsonb_build_object('series_id', s.id, 'output_type', s.output_type,
  'version_no', s.latest_ready_version_no) order by s.id), '[]'::jsonb)
 into ready_versions from eps.presentation_series s
 where s.workspace_id=p_workspace_id and not s.archived and s.latest_ready_version_id is not null;

 with active_roles as materialized (
  select r.id, r.headcount, r.clarifications from eps.roles r
  where r.workspace_id=p_workspace_id and r.archived_at is null
 ), active_slots as materialized (
  select s.id from eps.slots s join active_roles r on r.id=s.role_id
  where s.workspace_id=p_workspace_id and s.archived_at is null
 ), active_assignments as materialized (
  select a.id, a.slot_id, a.shortlist_included, a.final_included from eps.assignments a
  join active_slots s on s.id=a.slot_id
  where a.workspace_id=p_workspace_id and a.archived_at is null
 )
 select jsonb_build_object(
  'workspace_id', workspace.id, 'row_version', workspace.row_version, 'draft_revision', workspace.draft_revision,
  'roles_needing_clarification', (select count(*) from active_roles r where r.headcount is null or exists(
   select 1 from jsonb_array_elements(r.clarifications) marker where marker->'resolved'='false'::jsonb)),
  'project_candidate_count', pool_count, 'unreviewed_candidate_count', unreviewed_count,
  'open_slot_count', (select count(*) from active_slots s where not exists(select 1 from active_assignments a where a.slot_id=s.id)),
  'assignment_count', jsonb_build_object('shortlist', (select count(*) from active_assignments),
   'selection', (select count(*) from active_assignments where shortlist_included),
   'final', (select count(*) from active_assignments where final_included)),
  'latest_ready_versions', ready_versions, 'review_issue_count', null)
 into result;
 if workspace.row_version > 9007199254740991 or workspace.draft_revision > 9007199254740991
 or octet_length(result::text) > 262144 then
  perform eps.fail('WORKSPACE_SUMMARY_LIMIT_EXCEEDED', 'Workspace summary response budget exceeded.', 503);
 end if;
 return result;
end$function$;
CREATE OR REPLACE FUNCTION eps.review_snapshot_data(p_workspace uuid, p_series_id uuid, p_output text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
-- m65: one set-based pass (same output as the m07..m61 row-by-row body). Every row is still read under the invoker's
-- RLS and the STABLE snapshot; each candidate's fingerprint and slide facts are computed once.
declare workspace eps.workspaces;series eps.presentation_series;project public.projects;client public.clients;logo eps.media_assets;
 cover jsonb;slides jsonb;issues jsonb:='[]';inputs jsonb;candidate_count integer;pending_count integer;fingerprint text;unreviewed uuid[];presentation jsonb;blank_fields jsonb;
 role_inputs jsonb;slot_inputs jsonb;categorized boolean;slot_issues jsonb;failure text;
begin
 select * into workspace from eps.workspaces where id=p_workspace;
 select * into series from eps.presentation_series where id=p_series_id and workspace_id=p_workspace and not archived;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Selected presentation series not found.',404);end if;
 if p_output is not null and p_output<>series.output_type then perform eps.fail('INVALID_RELATIONSHIP','Series output does not match review.',422);end if;
 if not exists(select 1 from eps.presentation_templates where key=series.template_key and version=series.template_version and content_sha256=series.template_content_sha256 and font_key=series.font_key and registered)then perform eps.fail('TEMPLATE_UNAVAILABLE','The exact series template is unavailable.',503);end if;
 select * into project from public.projects where id=workspace.project_id;
 if project.client_id is not null then select * into client from public.clients where id=project.client_id;if not found then perform eps.fail('RESOURCE_NOT_FOUND','Shared client is unavailable.',404);end if;end if;
 if workspace.logo_asset_id is not null then select * into logo from eps.media_assets where id=workspace.logo_asset_id;
  if not found or logo.status<>'ready'then issues:=issues||jsonb_build_array(eps.review_issue('LOGO_UNAVAILABLE','blocking',workspace.logo_asset_id,null,'The selected logo is unavailable.','Choose an available logo or remove it.'));end if;end if;
 if workspace.agency_logo_asset_id is not null and series.template_version in('1.4.2','1.4.3','1.4.4','1.4.5')and not exists(select 1 from eps.media_assets a where a.id=workspace.agency_logo_asset_id and a.status='ready')then
  issues:=issues||jsonb_build_array(eps.review_issue('LOGO_UNAVAILABLE','blocking',workspace.agency_logo_asset_id,null,'The selected agency logo is unavailable.','Choose an available agency logo or remove it.'));end if;
 cover:=jsonb_build_object('project_name',project.name,'client_name',client.name,'title',series.title,'output_type',series.output_type,'logo_asset_id',workspace.logo_asset_id,'logo_placement',workspace.logo_placement)
  ||case when workspace.agency_logo_asset_id is not null and series.template_version in('1.4.2','1.4.3','1.4.4','1.4.5')and not eps.previous_client()then jsonb_build_object('agency_logo_asset_id',workspace.agency_logo_asset_id)else'{}'::jsonb end;
 blank_fields:=eps.review_fields('{}',null,null);
 categorized:=series.template_version in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3','1.4.4','1.4.5');
 with r as materialized(
  select r.id,r.name,r.headcount,r.category,r.requirements,r.clarifications,r.sort_order,row_number()over(order by r.sort_order,r.id)rk
  from eps.roles r where r.workspace_id=p_workspace and r.archived_at is null
 ),s as materialized(
  select s.id,s.role_id,s.label,s.provisional,s.sort_order,r.name role_name,r.category,r.requirements,row_number()over(order by r.rk,s.sort_order,s.id)sk
  from eps.slots s join r on r.id=s.role_id where s.workspace_id=p_workspace and s.archived_at is null and not s.hidden
 ),a as materialized(
  -- m69d: Main/Backup print only in Final; the other lanes show everyone as an Option.
  select a.id,a.workspace_candidate_id,case when series.output_type='final'then a.position else'option'end position,a.shortlist_included,a.sort_order,a.row_version,a.presentation_notes,a.slide_wording,s.sk,
   row_number()over(partition by s.sk order by a.sort_order,a.id)ak
  from eps.assignments a join s on s.id=a.slot_id
  where a.workspace_id=p_workspace and a.archived_at is null and(series.output_type='shortlist'or series.output_type='selection'and a.shortlist_included or series.output_type='final'and a.final_included)
 ),pa as materialized(
  -- Each assignment's project candidate, read by id (one RLS check per assignment, as before).
  select a.*,row_number()over(order by a.sk,a.ak)gk,p.id pool_id,p.candidate_id,p.availability,p.selected_candidate_media_id,p.selected_frame_asset_ids,p.row_version pool_row_version,
   p.fresh_material_required,p.media_confirmed
  from a left join lateral(select p.* from eps.workspace_candidates p where p.id=a.workspace_candidate_id and p.workspace_id=p_workspace and p.archived_at is null)p on true
 ),c as materialized(
  -- Each shared profile once: its facts fingerprint and slide facts are computed a single time.
  select c.id,c.row_version,c.archived_at,c.merged_into_candidate_id,c.facts,c.field_sources,c.reviewed_facts_fingerprint,
   eps.cast_fingerprint(c.facts,c.field_sources)facts_fingerprint,eps.profile_slide_facts(c.id,c.facts)-'age_or_range' slide_facts
  from(select distinct candidate_id from pa where candidate_id is not null)k join lateral(select c.* from eps.candidates c where c.id=k.candidate_id)c on true
 ),m as materialized(
  select m.id,m.candidate_id,m.source_asset_id,case when m.original_transcript is not null then encode(sha256(convert_to(m.original_transcript,'UTF8')),'hex')else null end transcript_sha256
  from(select distinct selected_candidate_media_id media_id,candidate_id from pa where selected_candidate_media_id is not null)k
   join lateral(select m.* from eps.candidate_media m where m.id=k.media_id and m.candidate_id=k.candidate_id)m on true
 ),v as materialized(
  select v.id,v.status,v.sha256 from(select distinct source_asset_id from m)k join lateral(select v.* from eps.media_assets v where v.id=k.source_asset_id)v on true
 ),f as materialized(
  -- Frames per (project candidate, introduction), in selection order; a frame is usable only if it is a ready frame of that video.
  select k.pool_id,e.ord,e.frame_id,x.id asset_id,x.source_asset_id,x.source_timestamp_ms,x.width,x.height,x.sha256
  from(select distinct pool_id,candidate_id,selected_candidate_media_id,selected_frame_asset_ids from pa where pool_id is not null)k
   left join m on m.id=k.selected_candidate_media_id and m.candidate_id=k.candidate_id
   cross join lateral unnest(k.selected_frame_asset_ids)with ordinality e(frame_id,ord)
   left join lateral(select x.* from eps.media_assets x where x.id=e.frame_id and x.status='ready'and x.purpose='candidate_frame'and x.source_asset_id=m.source_asset_id and x.sha256 is not null
    and x.width>0 and x.height>0 and x.source_timestamp_ms>=0 and exists(select 1 from eps.candidate_media_frames link where link.candidate_media_id=m.id and link.asset_id=x.id))x on true
 ),fa as materialized(
  select f.pool_id,
   coalesce(jsonb_agg(jsonb_build_object('asset_id',f.asset_id,'source_asset_id',f.source_asset_id,'timestamp_ms',f.source_timestamp_ms,'width',f.width,'height',f.height,'sha256',f.sha256)order by f.ord)filter(where f.asset_id is not null),'[]'::jsonb)frames,
   jsonb_agg(case when f.asset_id is null then jsonb_build_object('asset_id',f.frame_id,'available',false)
    else jsonb_build_object('asset_id',f.asset_id,'sha256',f.sha256,'timestamp_ms',f.source_timestamp_ms,'width',f.width,'height',f.height)end order by f.ord)frame_input,
   coalesce(jsonb_agg(eps.review_issue('FRAME_UNAVAILABLE','blocking',f.frame_id,null,'A selected source frame is unavailable.','Choose an available frame or clear the selection.')order by f.ord)filter(where f.asset_id is null),'[]'::jsonb)frame_issues
  from f group by f.pool_id
 ),d as materialized(
  select pa.*,c.id cid,c.row_version candidate_row_version,c.archived_at candidate_archived_at,c.merged_into_candidate_id,c.facts_fingerprint,
   c.reviewed_facts_fingerprint is not null and c.reviewed_facts_fingerprint=c.facts_fingerprint reviewed,
   eps.review_fields(c.slide_facts,pa.availability,pa.presentation_notes)source_fields,
   m.id media_id,m.source_asset_id media_source_id,m.transcript_sha256,v.id video_id,v.status video_status,v.sha256 video_sha256,
   coalesce(fa.frames,'[]'::jsonb)frames,coalesce(fa.frame_input,'[]'::jsonb)frame_input,coalesce(fa.frame_issues,'[]'::jsonb)frame_issues
  from pa left join c on c.id=pa.candidate_id left join m on m.id=pa.selected_candidate_media_id and m.candidate_id=pa.candidate_id left join v on v.id=m.source_asset_id
   left join fa on fa.pool_id=pa.pool_id
 ),i as materialized(
  select d.*,s.id slot_id,s.role_id,s.role_name,s.label slot_label,s.requirements,s.provisional,s.category,d.source_fields||jsonb_strip_nulls(d.slide_wording-'age_or_range')fields
  from d join s on s.sk=d.sk
 ),items as materialized(
  select i.sk,i.ak,i.gk,i.cid,i.reviewed,i.position,
   jsonb_build_object('kind','candidate','role_id',i.role_id,'role_name',i.role_name,'slot_id',i.slot_id,'slot_label',i.slot_label,'assignment_id',i.id,'workspace_candidate_id',i.pool_id,'candidate_id',i.cid,
    'candidate_media_id',i.media_id,'assignment_row_version',i.row_version,'workspace_candidate_row_version',i.pool_row_version,'candidate_row_version',i.candidate_row_version,'position',i.position,
    'review_status',case when i.reviewed then'reviewed'else'unreviewed'end,'fields',i.fields,'source_fields',i.source_fields,'frames',i.frames,'video_asset_id',case when i.video_status='ready'then i.video_id else null end,
    'requirements',i.requirements,'provisional',i.provisional)||case when categorized then jsonb_build_object('role_category',i.category)else'{}'::jsonb end slide,
   jsonb_build_object('assignment_id',i.id,'slot_id',i.slot_id,'pool_id',i.pool_id,'position',i.position,'shortlist_included',i.shortlist_included,'sort_order',i.sort_order,'fields',i.fields,'source_fields',i.source_fields,
    'facts_fingerprint',i.facts_fingerprint,'reviewed',i.reviewed,'candidate_archived',i.candidate_archived_at is not null,'merged_into',i.merged_into_candidate_id,'media_id',i.media_id,'media_source_id',i.media_source_id,
    'video_sha256',i.video_sha256,'video_status',i.video_status,'transcript_sha256',i.transcript_sha256,'frames',i.frame_input,'fresh_material_required',i.fresh_material_required,'media_confirmed',i.media_confirmed) input,
   case when i.reviewed then'[]'::jsonb else jsonb_build_array(eps.review_issue('UNREVIEWED_PROFILE','warning',i.cid,null,'Supplied profile facts are unreviewed.','Review the supplied facts if needed.'))end
   ||case when i.candidate_archived_at is not null or i.merged_into_candidate_id is not null then jsonb_build_array(eps.review_issue('PROFILE_ARCHIVED','warning',i.cid,null,'This assignment uses a retained archived profile.','Inspect the current project choice.'))else'[]'::jsonb end
   ||case when i.selected_candidate_media_id is not null and i.media_id is null then jsonb_build_array(eps.review_issue('MEDIA_UNAVAILABLE','blocking',i.pool_id,null,'Selected introduction no longer matches this profile.','Choose an available introduction.'))
     when i.media_id is not null and(i.video_id is null or i.video_status<>'ready')then jsonb_build_array(eps.review_issue('MEDIA_UNAVAILABLE','blocking',i.pool_id,null,'Selected original video is unavailable.','Choose an available introduction.'))else'[]'::jsonb end
   ||i.frame_issues
   ||case when jsonb_array_length(i.frames)<3 then jsonb_build_array(eps.review_issue('FEWER_FRAMES','warning',i.id,null,'Fewer than three source frames are selected.','Continue with the available frames or select more.'))else'[]'::jsonb end
   ||case when i.media_id is null then jsonb_build_array(eps.review_issue('NO_INTRODUCTION','warning',i.id,null,'No introduction is selected.','Continue without a video or select one.'))else'[]'::jsonb end
   ||coalesce((select jsonb_agg(eps.review_issue('MISSING_FIELD','warning',i.id,e.key,'This field is not provided.','Keep Not provided or enter supplied information.')order by e.ord)
     from jsonb_each_text(i.fields)with ordinality e(key,value,ord)where e.value='Not provided'),'[]'::jsonb) item_issues
  from i
 ),slot_state as materialized(
  select s.sk,s.id,s.role_id,s.role_name,s.label,s.requirements,s.provisional,s.category,count(items.sk)assigned,coalesce(bool_or(items.position='main'),false)has_main
  from s left join items on items.sk=s.sk group by s.sk,s.id,s.role_id,s.role_name,s.label,s.requirements,s.provisional,s.category
 )
 select
  (select coalesce(jsonb_agg(x.slide order by x.sk,x.ak),'[]'::jsonb)from(
    select items.sk,items.ak,items.slide from items
    union all
    select ss.sk,0,jsonb_build_object('kind','pending','role_id',ss.role_id,'role_name',ss.role_name,'slot_id',ss.id,'slot_label',ss.label,'assignment_id',null,'workspace_candidate_id',null,'candidate_id',null,'candidate_media_id',null,
     'assignment_row_version',null,'workspace_candidate_row_version',null,'candidate_row_version',null,'position',null,'review_status',null,'fields',blank_fields,'source_fields',blank_fields,'frames','[]'::jsonb,'video_asset_id',null,
     'requirements',ss.requirements,'provisional',ss.provisional)||case when categorized then jsonb_build_object('role_category',ss.category)else'{}'::jsonb end
    from slot_state ss where ss.assigned=0)x),
  (select coalesce(jsonb_agg(x.issue order by x.sk,x.phase,x.ak,x.ord),'[]'::jsonb)from(
    select ss.sk,0 phase,0::bigint ak,0::bigint ord,eps.review_issue('ROLE_NEEDS_CLARIFICATION','warning',ss.role_id,'headcount','This role has an unconfirmed headcount.','Confirm the supplied headcount when available.')issue from slot_state ss where ss.provisional
    union all
    select items.sk,1,items.ak,e.ord,e.issue from items cross join lateral jsonb_array_elements(items.item_issues)with ordinality e(issue,ord)
    union all
    select ss.sk,2,0,0,case when ss.assigned=0 then eps.review_issue('OPEN_SLOT','warning',ss.id,null,'This output slot is Pending.','Continue with Pending or add an assignment.')
     else eps.review_issue('NO_MAIN','warning',ss.id,null,'This output slot has no Main choice.','A Main is optional.')end from slot_state ss where ss.assigned=0 or series.output_type='final'and not ss.has_main)x),
  (select coalesce(jsonb_agg(items.input order by items.gk),'[]'::jsonb)from items),
  (select count(*)from items),
  (select count(*)from slot_state where assigned=0),
  (select coalesce(array_agg(k.cid order by k.first_seen),'{}'::uuid[])from(select items.cid,min(items.gk)first_seen from items where not items.reviewed group by items.cid)k),
  (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'headcount',r.headcount,'category',r.category,'requirements',r.requirements,'clarifications',r.clarifications,'sort_order',r.sort_order)order by r.sort_order,r.id),'[]'::jsonb)from r),
  (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'role_id',s.role_id,'label',s.label,'provisional',s.provisional,'sort_order',s.sort_order)order by s.sk),'[]'::jsonb)from s),
  (select case when pa.pool_id is null then'An assigned project candidate is unavailable.'else'An assigned shared profile is unavailable.'end
    from pa left join c on c.id=pa.candidate_id where pa.pool_id is null or c.id is null order by pa.gk limit 1)
 into slides,slot_issues,inputs,candidate_count,pending_count,unreviewed,role_inputs,slot_inputs,failure;
 if failure is not null then perform eps.fail('ASSIGNMENT_STATE_INVALID',failure,409);end if;
 issues:=issues||slot_issues;
 if jsonb_array_length(slides)=0 then pending_count:=1;slides:=jsonb_build_array(jsonb_build_object('kind','pending','role_id',null,'role_name','Requirements pending','slot_id',null,'slot_label','Pending','assignment_id',null,'workspace_candidate_id',null,'candidate_id',null,'candidate_media_id',null,'assignment_row_version',null,'workspace_candidate_row_version',null,'candidate_row_version',null,'position',null,'review_status',null,'fields',blank_fields,'source_fields',blank_fields,'frames','[]'::jsonb,'video_asset_id',null,'requirements',jsonb_build_object('age_range',null,'gender_requirement',null,'appearance_performance',null,'languages','[]'::jsonb,'accents','[]'::jsonb,'skills','[]'::jsonb,'scene_references','[]'::jsonb,'shoot_dates','[]'::jsonb,'location',null,'availability_requirements',null,'other_instructions',null),'provisional',true)
  ||case when categorized then jsonb_build_object('role_category',null)else'{}'::jsonb end);issues:=issues||jsonb_build_array(eps.review_issue('NO_REQUIREMENTS','warning',null,null,'Workspace requirements are Pending.','Continue with Pending or enter supplied roles.'));end if;
 if candidate_count+pending_count+1>1000 or octet_length(slides::text)>8388608 then perform eps.fail('REVIEW_TOO_LARGE','The exact review exceeds the technical snapshot budget.',503);end if;
 if series.template_version in('1.4.0','1.4.1','1.4.2','1.4.3','1.4.4','1.4.5')then
  presentation:=eps.review_presentation_1_4(p_workspace,series,slides);issues:=issues||(presentation->'issues');presentation:=presentation-'issues';
 elsif series.template_version in('1.1.0','1.2.0','1.3.0')then issues:=issues||eps.review_legacy_portrait_issues(p_workspace,slides);
 end if;
 fingerprint:=encode(sha256(convert_to(case when presentation is null then'{}'::jsonb else jsonb_build_object('presentation',presentation)end||jsonb_build_object('schema_version','eps.review-input.pg-jsonb.v1','series_id',series.id,'audience_snapshot',series.audience_snapshot,'template',eps.review_template_dto(series),'cover',cover,'logo',case when workspace.logo_asset_id is null then null else jsonb_build_object('id',workspace.logo_asset_id,'sha256',logo.sha256,'width',logo.width,'height',logo.height,'status',logo.status)end,'roles',role_inputs,'slots',slot_inputs,'assignments',inputs,'general_requirements',(select normalized_instructions from eps.specs where workspace_id=p_workspace))::text,'UTF8')),'hex');
 return jsonb_build_object('workspace_id',p_workspace,'series_id',series.id,'input_fingerprint',fingerprint,'draft_revision',workspace.draft_revision,'output_type',series.output_type,'candidate_slide_count',candidate_count,'pending_slide_count',pending_count,'issues',issues,'can_generate',not exists(select 1 from jsonb_array_elements(issues)v where v->>'severity'='blocking'),'unreviewed_candidate_ids',to_jsonb(unreviewed),'template',eps.review_template_dto(series),'cover',cover,'slides',slides)||case when presentation is null then'{}'::jsonb else jsonb_build_object('presentation',presentation)end;
end$function$;
CREATE OR REPLACE FUNCTION public.eps_create_presentation_series(p_input jsonb, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare workspace uuid;preset eps.audience_presets;template eps.presentation_templates;item eps.presentation_series;cached jsonb;snapshot jsonb;scope_hash text;begin
 perform eps.review_body(p_input,array['workspace_id','output_type','audience_preset_id','title'],array['workspace_id','output_type']);
 workspace:=eps.casting_uuid(p_input->'workspace_id');perform eps.review_require(workspace,true);
 if jsonb_typeof(p_input->'output_type')is distinct from'string'or p_input->>'output_type'not in('selection','shortlist','final')or p_input?'title'and(jsonb_typeof(p_input->'title')is distinct from'string'or length(btrim(p_input->>'title'))not between 1 and 500)then perform eps.fail('VALIDATION_FAILED','Invalid series context.',400);end if;
 cached:=eps.review_replay('create_series',p_idempotency_key,p_input);perform eps.review_require(workspace,true);if cached is not null then return cached;end if;
 perform 1 from eps.workspaces where id=workspace for update;perform eps.review_require(workspace,true);
 if p_input?'audience_preset_id'then select * into preset from eps.audience_presets where id=eps.casting_uuid(p_input->'audience_preset_id') and not archived;
 else
  select p.* into preset from eps.app_settings s join eps.audience_presets p on p.id=s.default_audience_preset_id and not p.archived where s.singleton;
  if not found then perform eps.fail('AUDIENCE_DEFAULT_REQUIRED','Choose the default review audience in Settings, or choose a review context in Share.',409);end if;
 end if;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Audience preset not found.',404);end if;
 select * into template from eps.presentation_templates where key='everyone-casting'and version=(select template_version from eps.app_settings where singleton)and registered;
 if not found then perform eps.fail('TEMPLATE_UNAVAILABLE','Registered presentation template unavailable.',503);end if;
 snapshot:=jsonb_build_object('id',preset.id,'key',preset.key,'label',preset.label,'scope',preset.scope,'settings',preset.settings,'archived',false,'row_version',preset.row_version);
 scope_hash:=encode(sha256(convert_to(jsonb_build_object('audience',snapshot,'template_key',template.key,'template_version',template.version,'template_sha256',template.content_sha256,'font_key',template.font_key)::text,'UTF8')),'hex');
 select * into item from eps.presentation_series where workspace_id=workspace and output_type=p_input->>'output_type'and scope_fingerprint=scope_hash and not archived;
 if not found then insert into eps.presentation_series(workspace_id,output_type,audience_preset_id,audience_snapshot,scope_fingerprint,title,template_key,template_version,template_content_sha256,font_key)
  values(workspace,p_input->>'output_type',preset.id,snapshot,scope_hash,coalesce(nullif(btrim(p_input->>'title'),''),case p_input->>'output_type'when'selection'then'Cast Shortlist'when'final'then'Final Cast'else'Cast Selection'end),template.key,template.version,template.content_sha256,template.font_key)returning * into item;end if;
 return eps.review_remember('create_series',p_idempotency_key,p_input,eps.review_series_dto(item),item.id);
end$function$;

-- Retirement undo and duplicate merge no longer guard a single Main; a merge keeps Final.
CREATE OR REPLACE FUNCTION eps.casting_retirement_state(p_workspace uuid, p_resource uuid, p_event uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare event eps.assignment_change_events;details jsonb;before_rows jsonb;after_rows jsonb;family uuid[];assignment_ids uuid[];slots uuid[];slot_state jsonb;item jsonb;state eps.slots;role_state eps.roles;pool eps.workspace_candidates;assignment eps.assignments;reason text;expected bigint;main_count integer;shortlist_count integer;begin
 perform eps.require_capability('workspaces.write');if not eps.casting_scope(p_workspace,true)then perform eps.fail('RESOURCE_NOT_FOUND','Writable retirement scope not found.',404);end if;
 select * into event from eps.assignment_change_events where workspace_id=p_workspace and operation in('retire_slots','archive_role','remove_workspace_candidate')and payload#>>'{details,resource_id}'=p_resource::text and(p_event is null or id=p_event)order by created_at desc,id desc limit 1;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Retirement effect not found.',404);end if;
 details:=event.payload->'details';
 select array_agg(id order by created_at,id)into family from eps.assignment_change_events where workspace_id=p_workspace and operation=event.operation and payload->'details'=details;
 select coalesce(jsonb_agg(v.value order by e.created_at,e.id,v.ordinal),'[]')into before_rows from eps.assignment_change_events e cross join lateral jsonb_array_elements(e.payload->'before')with ordinality v(value,ordinal)where e.id=any(family);
 select coalesce(jsonb_agg(v.value order by e.created_at,e.id,v.ordinal),'[]')into after_rows from eps.assignment_change_events e cross join lateral jsonb_array_elements(e.payload->'after')with ordinality v(value,ordinal)where e.id=any(family);
 select coalesce(array_agg((v->>'id')::uuid order by v->>'id'),'{}'),count(*)filter(where v->>'position'='main'),count(*)filter(where v->'shortlist_included'='true')into assignment_ids,main_count,shortlist_count from jsonb_array_elements(before_rows)v;
 select coalesce(array_agg(value::uuid order by value),'{}')into slots from jsonb_array_elements_text(details->'selected_slot_ids');
 if cardinality(assignment_ids)>1000 or cardinality(slots)>1000 or cardinality(family)>20 then reason:='RETIREMENT_TOO_LARGE';
 elsif exists(select 1 from eps.assignment_change_consumptions where event_id=any(family))then reason:='ALREADY_UNDONE';
 elsif cardinality(assignment_ids)<>(select count(distinct v)from unnest(assignment_ids)v)or jsonb_array_length(before_rows)<>jsonb_array_length(after_rows)then reason:='RETIREMENT_CHANGED';end if;
 if reason is null then
  for item in select value from jsonb_array_elements(after_rows)loop
   select * into assignment from eps.assignments where id=(item->>'id')::uuid and workspace_id=p_workspace;
   if not found or eps.casting_assignment_dto(assignment.id)<>item or assignment.archived_at is null then reason:='RETIREMENT_CHANGED';exit;end if;
   
   if exists(select 1 from eps.assignments a where a.slot_id=assignment.slot_id and a.workspace_candidate_id=assignment.workspace_candidate_id and a.archived_at is null and a.id<>assignment.id)then reason:='RETIREMENT_CHANGED';exit;end if;
  end loop;
 end if;
 if reason is null then
  if event.operation='remove_workspace_candidate'then
   select * into pool from eps.workspace_candidates where id=p_resource and workspace_id=p_workspace;
   if not found or pool.archived_at is null or pool.row_version<>(details->>'pool_row_version_before')::bigint+1
    or exists(select 1 from eps.workspace_candidates p where p.workspace_id=p_workspace and p.candidate_id=pool.candidate_id and p.archived_at is null and p.id<>pool.id)
    or not exists(select 1 from eps.candidates c where c.id=pool.candidate_id and c.archived_at is null and c.merged_into_candidate_id is null)then reason:='RETIREMENT_CHANGED';end if;
  else
   select * into role_state from eps.roles where id=p_resource and workspace_id=p_workspace;
   if not found or role_state.row_version<>(details#>>'{role_before,row_version}')::bigint+1 or(role_state.archived_at is not null)<>(event.operation='archive_role')then reason:='RETIREMENT_CHANGED';end if;
  end if;
 end if;
 if reason is null then
  for slot_state in select value from jsonb_array_elements(details->'slot_states_before')loop
   select * into state from eps.slots where id=(slot_state->>'slot_id')::uuid and workspace_id=p_workspace;
   expected:=(slot_state->>'row_version')::bigint+case when event.operation='remove_workspace_candidate'or state.id=any(slots)or event.operation='retire_slots'and(slot_state->>'provisional')::boolean then 1 else 0 end;
   if not found or state.row_version<>expected or(state.archived_at is not null)<>(event.operation in('retire_slots','archive_role')and state.id=any(slots))then reason:='RETIREMENT_CHANGED';exit;end if;
  end loop;
 end if;
 return jsonb_build_object('effect',jsonb_build_object('workspace_id',p_workspace,'resource_id',p_resource,'operation',event.operation,'undo_event_id',event.id,'expected_workspace_row_version',(select row_version from eps.workspaces where id=p_workspace),'assignment_ids',to_jsonb(assignment_ids),'slot_ids',to_jsonb(slots),'main_count',main_count,'shortlist_count',shortlist_count,'can_undo',reason is null,'unavailable_reason',reason),'details',details,'before',before_rows,'after',after_rows,'family_event_ids',to_jsonb(family));
end$function$;
CREATE OR REPLACE FUNCTION eps.casting_merge_assignments(p_source uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare source_pool eps.workspace_candidates;target_pool eps.workspace_candidates;source_assignment eps.assignments;target_assignment eps.assignments;
 workspace_ids uuid[];workspace uuid;slot_ids uuid[];affected uuid[]:='{}';collapsed uuid[]:='{}';retained uuid[]:='{}';
 before_rows jsonb;after_rows jsonb;position_value text;scope_recorded boolean;begin
 perform eps.require_capability('cast.read');perform eps.require_capability('cast.write');
 if p_source is null or p_target is null or p_source=p_target then perform eps.fail('INVALID_REQUEST','Choose different candidate identities.',400);end if;
 workspace_ids:=eps.casting_duplicate_workspace_ids(p_source);
 if cardinality(workspace_ids)>0 then perform eps.casting_lock_workspaces(workspace_ids);end if;
 perform eps.require_capability('cast.read');perform eps.require_capability('cast.write');
 -- Caller already locked both profile identities in deterministic order and
 -- verified expected versions. No source facts/media/support rows are changed here.
 for workspace in select v from unnest(workspace_ids)v order by v loop
  scope_recorded:=false;
  if not eps.casting_scope(workspace,true)then perform eps.fail('RESOURCE_NOT_FOUND','Writable affected project not found.',404);end if;
  perform 1 from eps.workspace_candidates where workspace_id=workspace and candidate_id in(p_source,p_target)order by id for update;
  select coalesce(array_agg(distinct a.slot_id order by a.slot_id),'{}')into slot_ids from eps.assignments a join eps.workspace_candidates w on w.id=a.workspace_candidate_id
   where a.workspace_id=workspace and w.workspace_id=workspace and w.candidate_id=p_source and a.archived_at is null;
  perform 1 from eps.slots where workspace_id=workspace and id=any(slot_ids)order by id for update;
  perform eps.casting_advance(row_version)from eps.slots where workspace_id=workspace and id=any(slot_ids);
  perform 1 from eps.assignments where workspace_id=workspace and slot_id=any(slot_ids)and archived_at is null order by slot_id,id for update;
  for source_pool in select * from eps.workspace_candidates where workspace_id=workspace and candidate_id=p_source order by id loop
   if source_pool.archived_at is not null and exists(select 1 from eps.assignments where workspace_candidate_id=source_pool.id and archived_at is null)
   then perform eps.fail('INVALID_TRANSITION','An archived project candidate has active assignments.',409);end if;
   select * into target_pool from eps.workspace_candidates where workspace_id=workspace and candidate_id=p_target and archived_at is null;
   for source_assignment in select * from eps.assignments where workspace_id=workspace and workspace_candidate_id=source_pool.id and archived_at is null order by slot_id,id loop
    before_rows:=jsonb_build_array(eps.casting_assignment_dto(source_assignment.id));target_assignment:=null;
    perform eps.casting_advance(source_assignment.row_version);
    if target_pool.id is not null then
     select * into target_assignment from eps.assignments where workspace_id=workspace and workspace_candidate_id=target_pool.id and slot_id=source_assignment.slot_id and archived_at is null;
    end if;
    if target_assignment.id is not null then
     perform eps.casting_advance(target_assignment.row_version);
     before_rows:=before_rows||jsonb_build_array(eps.casting_assignment_dto(target_assignment.id));
     position_value:=case when source_assignment.position='main'or target_assignment.position='main'then'main'
      when source_assignment.position='backup'or target_assignment.position='backup'then'backup'else'option'end;
     update eps.assignments set archived_at=clock_timestamp(),row_version=row_version+1,updated_at=clock_timestamp()where id=source_assignment.id;
     update eps.assignments set position=position_value,shortlist_included=shortlist_included or source_assignment.shortlist_included,final_included=final_included or source_assignment.final_included,row_version=row_version+1,updated_at=clock_timestamp()where id=target_assignment.id;
     after_rows:=jsonb_build_array(eps.casting_assignment_dto(source_assignment.id),eps.casting_assignment_dto(target_assignment.id));
     collapsed:=array_append(collapsed,source_assignment.id);retained:=array_append(retained,target_assignment.id);affected:=array_append(affected,target_assignment.id);
    else
     update eps.assignments set workspace_candidate_id=coalesce(target_pool.id,source_pool.id),row_version=row_version+1,updated_at=clock_timestamp()where id=source_assignment.id;
     after_rows:=jsonb_build_array(eps.casting_assignment_dto(source_assignment.id));
    end if;
    affected:=array_append(affected,source_assignment.id);
    perform eps.casting_record_change(workspace,'link_duplicate',p_source,jsonb_build_object('schema_version','1.0','before',before_rows,'after',after_rows,
     'details',jsonb_build_object('source_candidate_id',p_source,'target_candidate_id',p_target,'source_pool_id',source_pool.id,'target_pool_id',coalesce(target_pool.id,source_pool.id),'slot_id',source_assignment.slot_id,'collapsed',target_assignment.id is not null,
      'display_note_policy','retain_existing_target_note_and_wording')));
    scope_recorded:=true;
   end loop;
  end loop;
  update eps.slots set row_version=row_version+1,updated_at=clock_timestamp()where workspace_id=workspace and id=any(slot_ids);
  if not scope_recorded then
   perform eps.casting_record_change(workspace,'link_duplicate',p_source,jsonb_build_object('schema_version','1.0','before','[]'::jsonb,'after','[]'::jsonb,
    'details',jsonb_build_object('source_candidate_id',p_source,'target_candidate_id',p_target,'scope_only',true)));
  end if;
 end loop;
 return jsonb_build_object('affected_assignment_ids',to_jsonb(affected),'collapsed_assignment_ids',to_jsonb(collapsed),'retained_assignment_ids',to_jsonb(retained));
end $function$;

-- 4. Live series with the old default title follow the lane's new name. Saved versions keep their captured titles.
update eps.presentation_series set title=case output_type when'shortlist'then'Cast Selection'else'Cast Shortlist'end,row_version=row_version+1
 where output_type in('shortlist','selection')and title=case output_type when'shortlist'then'Cast Shortlist'else'Cast Selection'end;

do $m69d_readback$declare live_final bigint;computed bigint;begin
 select count(*)filter(where final_included),count(*)filter(where shortlist_included and position in('main','backup'))into live_final,computed from eps.assignments;
 if live_final<>computed then raise exception'M69D_FINAL_BACKFILL_MISMATCH:%:%',live_final,computed;end if;
 if to_regclass('eps.assignments_one_main')is not null
 or(select prosrc from pg_proc where oid='eps.review_snapshot_data(uuid,uuid,text)'::regprocedure)not like'%a.final_included%'
 or(select prosrc from pg_proc where oid='public.eps_list_assignments(uuid,text,text,integer)'::regprocedure)like'%a.position in(''main'',''backup'')%'
 or(select prosrc from pg_proc where oid='public.eps_cast_slot_bulk(jsonb,text)'::regprocedure)like'%at most one Main%'
 or(select prosrc from pg_proc where oid='public.eps_set_slot_main(uuid,jsonb,text)'::regprocedure)not like'%FINAL_REQUIRED%'
 then raise exception'M69D_READBACK_FAILED';end if;
end$m69d_readback$;

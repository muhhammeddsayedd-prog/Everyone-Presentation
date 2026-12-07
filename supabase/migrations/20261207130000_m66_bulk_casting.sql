-- m66 (cycle 14): bulk casting. A Claude run of a 130-person project ("Breadfast", 2026-12-07) needed ~470 single
-- casting writes: every journey move re-listed assignments and project people, then called create_assignment,
-- update_assignment and set_slot_main one by one (6-12 operations per person). Two new operations do the same work in
-- one transaction each:
--
--  1. public.eps_cast_slot_bulk(p_input, p_idempotency_key): a whole slot (or a role, whose slot is chosen as the
--     journey chose it: the people's existing slot, then a slot without a Main when a Main is asked, then an empty slot,
--     then a slot without a Main, then the first slot) with up to 50 people. It adds people who are not yet in the
--     presentation (through public.eps_add_workspace_candidate, unchanged), creates or updates their assignments
--     (position, lane, order, presentation and internal notes), keeps one active assignment per person per slot and at
--     most one Main (a new Main moves the previous Main to Backup, as set_slot_main move_previous_to_backup does), can
--     remove listed assignments or (replace=true) every active assignment of the slot that is not listed, and records
--     the change once. Role requirements are checked for every new assignment (m38 rule) before anything is written;
--     people who do not fit are named together, and override_requirements=true per person places them anyway.
--  2. public.eps_set_notes_bulk(p_input, p_idempotency_key): presentation and internal notes for up to 200 assignments.
--
-- Both succeed or fail as a whole, take the same capability, scope and lock path as the single-row casting functions
-- (workspaces.write; workspace, then role and slot, then project people, then assignments), honour an optional
-- expected revision (slot row_version, per-assignment row_version) and are idempotent through casting_replay /
-- casting_remember: the same key and body returns the first result, the same key with another body is refused
-- (IDEMPOTENCY_KEY_REUSED). Lanes follow m39 (Shortlist = active, Selection = shortlist_included, Final = picked Main or
-- Backup).
--
-- Additive only: new functions, owned by eps_casting_owner like the other casting functions (EXECUTE for
-- authenticated on the two public functions only), plus two permissive policies that let that owner keep its
-- idempotency records and audit rows for the two new operations (as m04's casting_retirement_* policies do for
-- undo_retirement). No existing function body is replaced; the casting helpers this relies on are pinned by md5.
-- A second run is refused. After m62.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m66_target$declare item record;begin
 if current_user<>'postgres'then raise exception'M66_TARGET_REQUIRED';end if;
 if to_regprocedure('public.eps_cast_slot_bulk(jsonb,text)')is not null or to_regprocedure('public.eps_set_notes_bulk(jsonb,text)')is not null
  or exists(select 1 from pg_policy where polname in('casting_bulk_idempotency','casting_bulk_audit'))then raise exception'M66_ALREADY_APPLIED';end if;
 if to_regprocedure('eps.claim_job_outbox(integer)')is null
  or(select position('candidate_appearance' in prosrc)from pg_proc where oid='eps.claim_job_outbox(integer)'::regprocedure)=0 then raise exception'M66_REQUIRES_M62';end if;
 if to_regprocedure('public.eps_add_workspace_candidate(uuid,jsonb,text)')is null or to_regprocedure('eps.role_cast_fit(jsonb,jsonb)')is null
  or to_regprocedure('eps.role_fit_text(jsonb)')is null then raise exception'M66_REQUIRES_M38';end if;
 for item in select * from(values
  ('eps.casting_lock_workspaces(uuid[])','11de36cc334259cb768a8e1401d55a50'),
  ('eps.casting_lock_slot(uuid,uuid)','d458c63d803e1c6f82c9a2b03cde1c52'),
  ('eps.casting_replay(text,text,jsonb)','057be489505357ae2f046aba3bac9b34'),
  ('eps.casting_remember(text,text,jsonb,jsonb)','335a0f8fb9e625de20a945f42a11ab70'),
  ('eps.casting_changed(uuid)','0f54b2d0872335823584ddebaa2a6556'),
  ('eps.casting_assignment_dto(uuid)','f6828936ec3d123a46d25b819bec17a3'),
  ('eps.casting_pool_active(uuid,uuid)','09912c10dbd78c314db5dd0c643e4c4b'),
  ('eps.casting_record_change(uuid,text,uuid,jsonb)','2767952d4e71b17ca27fa9c1a1382df3'))v(signature,expected)loop
  if to_regprocedure(item.signature)is null
   or(select md5(replace(prosrc,chr(13),''))from pg_proc where oid=item.signature::regprocedure)<>item.expected
   or(select pg_get_userbyid(proowner)from pg_proc where oid=item.signature::regprocedure)<>'eps_casting_owner'
  then raise exception'M66_TARGET_CHANGED:%',item.signature;end if;
 end loop;
end$m66_target$;

-- 1. Policies: the casting owner may keep its own idempotency records and audit rows for the two new operations.
create policy casting_bulk_idempotency on eps.idempotency_records for all to eps_casting_owner
 using(principal_id=auth.uid()and operation in('casting.cast_slot','casting.set_notes'))
 with check(principal_id=auth.uid()and operation in('casting.cast_slot','casting.set_notes'));
create policy casting_bulk_audit on eps.audit_events for insert to eps_casting_owner
 with check(principal_id=auth.uid()and action in('casting.cast_slot','casting.set_notes'));

-- 2. Helpers -------------------------------------------------------------------------------------------------------
-- A refusal whose message names the field, for the person and Claude (the codes are the existing ones).
create function eps.casting_bulk_fail(p_code text,p_message text,p_status integer default 400,p_details jsonb default '{}'::jsonb)returns void
language plpgsql security invoker set search_path=''as $$begin
 raise exception using errcode='P0001',message=p_code,detail=(jsonb_build_object('message',p_message,'status',p_status)||coalesce(p_details,'{}'::jsonb))::text;
end$$;
-- Any well-formed id (library ids from the archive import are not all version 4).
create function eps.casting_bulk_uuid(p_value jsonb,p_path text)returns uuid language plpgsql immutable security invoker set search_path=''as $$begin
 if jsonb_typeof(p_value)is distinct from'string'or(p_value#>>'{}')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('%s must be an id.',p_path));end if;
 return(p_value#>>'{}')::uuid;
end$$;
-- Notes: text or null (blank clears), the shared control-character rule, at most 64 KB each.
create function eps.casting_bulk_note(p_value jsonb,p_path text)returns text language plpgsql immutable security invoker set search_path=''as $$begin
 if p_value is null or jsonb_typeof(p_value)not in('string','null')then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('%s must be text or null.',p_path));end if;
 if octet_length(coalesce(p_value#>>'{}',''))>65536 then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('%s is longer than 64 KB.',p_path));end if;
 return eps.casting_text(p_value);
end$$;
-- The assignment DTO of eps.casting_assignment_dto (pinned above), built from a row already read: every extra read of
-- eps.assignments costs two scope checks under row security, which dominated a 50-person slot.
create function eps.casting_bulk_dto(p eps.assignments)returns jsonb language sql immutable security invoker set search_path=''as $$
 select jsonb_build_object('id',p.id,'workspace_id',p.workspace_id,'slot_id',p.slot_id,'workspace_candidate_id',p.workspace_candidate_id,'position',p.position,'shortlist_included',p.shortlist_included,'presentation_notes',p.presentation_notes,'internal_notes',p.internal_notes,'slide_wording',p.slide_wording,'sort_order',p.sort_order,'row_version',p.row_version,'archived',p.archived_at is not null)
$$;
-- Change records of at most 100 rows each (the m04 row budget) and about 3.5 MB of before+after rows each, so a batch
-- with long notes never reaches the 4 MB payload check; the same audit headers as casting_record_change.
create function eps.casting_record_bulk(p_workspace uuid,p_operation text,p_resource uuid,p_before jsonb,p_after jsonb,p_details jsonb)returns void
language plpgsql volatile security invoker set search_path=''as $$
declare headers jsonb:='{}';request_id text;client_type text;audit_id uuid;event_id uuid;i integer;total integer;rows_in integer:=0;bytes bigint:=0;row_bytes bigint;
 starts integer[]:=array[0];part integer;first_row integer;last_row integer;begin
 if p_operation not in('cast_slot','set_notes')or jsonb_typeof(p_before)is distinct from'array'or jsonb_typeof(p_after)is distinct from'array'
  or jsonb_typeof(p_details)is distinct from'object'then perform eps.fail('ASSIGNMENT_STATE_INVALID','Invalid private change payload.',409);end if;
 if not eps.casting_scope(p_workspace,true)then perform eps.fail('RESOURCE_NOT_FOUND','Writable workspace not found.',404);end if;
 begin headers:=coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;exception when invalid_text_representation then headers:='{}';end;
 if jsonb_typeof(headers)is distinct from'object'then headers:='{}';end if;
 request_id:=headers->>'x-eps-request-id';if request_id is not null and request_id!~'^[A-Za-z0-9._:-]{1,128}$'then request_id:=null;end if;
 client_type:=headers->>'x-eps-client-type';if client_type is null or client_type not in('browser','api','mcp')then client_type:='api';end if;
 total:=greatest(jsonb_array_length(p_before),jsonb_array_length(p_after),1);
 -- Chunk boundaries first, so every record can say which part of how many it is.
 for i in 0..total-1 loop
  row_bytes:=coalesce(octet_length((p_before->i)::text),0)+coalesce(octet_length((p_after->i)::text),0);
  if rows_in>0 and(rows_in>=100 or bytes+row_bytes>3500000)then starts:=starts||i;rows_in:=0;bytes:=0;end if;
  rows_in:=rows_in+1;bytes:=bytes+row_bytes;
 end loop;
 for part in 1..cardinality(starts)loop
  first_row:=starts[part];last_row:=coalesce(starts[part+1],total);
  audit_id:=gen_random_uuid();event_id:=gen_random_uuid();
  insert into eps.audit_events(id,principal_id,action,resource_id,request_id,client_type)values(audit_id,auth.uid(),'casting.'||p_operation,p_resource,request_id,client_type);
  insert into eps.assignment_change_events(id,audit_event_id,workspace_id,operation,payload)values(event_id,audit_id,p_workspace,p_operation,jsonb_build_object('schema_version','1.0',
   'before',(select coalesce(jsonb_agg(v order by o),'[]'::jsonb)from jsonb_array_elements(p_before)with ordinality x(v,o)where o>first_row and o<=last_row),
   'after',(select coalesce(jsonb_agg(v order by o),'[]'::jsonb)from jsonb_array_elements(p_after)with ordinality x(v,o)where o>first_row and o<=last_row),
   'details',p_details||jsonb_build_object('part',part,'parts',cardinality(starts))));
 end loop;
end$$;

-- 3. A whole slot in one transaction ---------------------------------------------------------------------------------
create function public.eps_cast_slot_bulk(p_input jsonb,p_idempotency_key text default null)returns jsonb
language plpgsql volatile security definer set search_path=''as $$
#variable_conflict use_variable
declare
 ws uuid;slot uuid;given_role uuid;role uuid;expected bigint;sv bigint;do_replace boolean:=false;default_lane text;people jsonb;cnt integer;i integer;j integer;p jsonb;
 cand uuid[]:='{}';pool uuid[]:='{}';pos text[]:='{}';lane text[]:='{}';sorto bigint[]:='{}';has_sort boolean[]:='{}';pnote text[]:='{}';has_pn boolean[]:='{}';
 inote text[]:='{}';has_in boolean[]:='{}';ovr boolean[]:='{}';rv bigint[]:='{}';added boolean[]:='{}';ex uuid[]:='{}';
 removes uuid[]:='{}';remove_set uuid[]:='{}';cached jsonb;payload jsonb;main_at integer;any_sort boolean:=false;wants_main boolean:=false;
 filters jsonb;rname text;fit jsonb;unfit jsonb:='[]';reasons text[]:='{}';overrides jsonb:='[]';result jsonb;add_result jsonb;
 cur eps.assignments;upd eps.assignments;at_k integer;tpos text;tincl boolean;tsort bigint;next_sort bigint;new_id uuid;pn text;inn text;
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
 if p_input?'lane'then if p_input->>'lane'is null or p_input->>'lane'not in('shortlist','selection','final')or jsonb_typeof(p_input->'lane')<>'string'
  then perform eps.casting_bulk_fail('VALIDATION_FAILED','lane is shortlist, selection or final.');end if;default_lane:=p_input->>'lane';end if;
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
  if p?'lane'and(jsonb_typeof(p->'lane')<>'string'or p->>'lane'not in('shortlist','selection','final'))then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s].lane is shortlist, selection or final.',i-1));end if;
  lane[i]:=coalesce(p->>'lane',default_lane);
  -- Final holds only the picked Main and Backup of each slot: an Option there would silently stay out of Final.
  if lane[i]='final'and pos[i]='option'then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s]: Final holds only Main and Backup. Use lane selection for an Option, or position main or backup.',i-1));end if;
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
  if pos[i]='main'then
   if main_at is not null then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('A slot has at most one Main: people[%s] and people[%s] are both main. Make one of them backup or option.',main_at-1,i-1));end if;
   main_at:=i;wants_main:=true;
  end if;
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
 -- 2. A new Main moves the slot's unlisted Main to Backup (a listed one is handled with the listed people).
 if wants_main then
  for cur in select * from eps.assignments a where a.slot_id=slot and a.archived_at is null and a.position='main'and a.workspace_candidate_id<>all(pool)loop
   perform eps.casting_advance(cur.row_version);before_rows:=before_rows||jsonb_build_array(eps.casting_bulk_dto(cur));
   update eps.assignments set position='backup',row_version=row_version+1,updated_at=clock_timestamp()where id=cur.id returning * into upd;
   after_rows:=after_rows||jsonb_build_array(eps.casting_bulk_dto(upd));demoted:=demoted||cur.id;structural:=true;
  end loop;
 end if;
 select coalesce(max(a.sort_order)+1,0)into next_sort from eps.assignments a where a.slot_id=slot and a.archived_at is null;
 -- 3. The listed people: non-Main targets first, the Main last, so the one-Main index is never crossed.
 for j in 0..1 loop
  for i in 1..cnt loop
   if(j=1)<>coalesce(i=main_at,false)then continue;end if;
   if ex[i]is not null then select * into cur from eps.assignments a where a.id=ex[i];else cur:=null;end if;
   tpos:=coalesce(pos[i],case when ex[i]is null then case when lane[i]='final'then'backup'else'option'end
    when lane[i]='final'and cur.position='option'then'backup'when wants_main and cur.position='main'then'backup'else cur.position end);
   tincl:=case when lane[i]is not null then lane[i]<>'shortlist'when ex[i]is not null then cur.shortlist_included else false end;
   tsort:=case when has_sort[i]then sorto[i]when do_replace and not any_sort then i-1 when ex[i]is not null then cur.sort_order else null end;
   pn:=case when has_pn[i]then pnote[i]when ex[i]is not null then cur.presentation_notes end;
   inn:=case when has_in[i]then inote[i]when ex[i]is not null then cur.internal_notes end;
   if ex[i]is null then
    if tsort is null then tsort:=next_sort;next_sort:=next_sort+1;end if;
    if tsort>9007199254740991 then perform eps.fail('ASSIGNMENT_STATE_INVALID','Assignment order budget exhausted.',409);end if;
    insert into eps.assignments(workspace_id,slot_id,workspace_candidate_id,position,shortlist_included,presentation_notes,internal_notes,sort_order)
     values(ws,slot,pool[i],tpos,tincl,pn,inn,tsort)returning * into upd;
    ex[i]:=upd.id;after_rows:=after_rows||jsonb_build_array(eps.casting_bulk_dto(upd));outcome:='created';structural:=true;
   elsif tpos is distinct from cur.position or tincl is distinct from cur.shortlist_included or tsort is distinct from cur.sort_order
    or pn is distinct from cur.presentation_notes or inn is distinct from cur.internal_notes then
    perform eps.casting_advance(cur.row_version);before_rows:=before_rows||jsonb_build_array(eps.casting_bulk_dto(cur));
    if tpos is distinct from cur.position or tsort is distinct from cur.sort_order then structural:=true;end if;
    update eps.assignments set position=tpos,shortlist_included=tincl,sort_order=tsort,presentation_notes=pn,internal_notes=inn,row_version=row_version+1,updated_at=clock_timestamp()where id=cur.id returning * into upd;
    after_rows:=after_rows||jsonb_build_array(eps.casting_bulk_dto(upd));outcome:='updated';
   else outcome:='unchanged';end if;
   outcomes:=outcomes||jsonb_build_array(jsonb_build_object('index',i-1,'candidate_id',cand[i],'workspace_candidate_id',pool[i],'assignment_id',ex[i],'outcome',outcome,'added_to_presentation',added[i]));
  end loop;
 end loop;
 if(select count(*)from eps.assignments a where a.slot_id=slot and a.archived_at is null and a.position='main')>1 then perform eps.fail('ASSIGNMENT_STATE_INVALID','A slot has at most one Main.',409);end if;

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
end$$;

-- 4. Notes for many assignments in one transaction ------------------------------------------------------------------
create function public.eps_set_notes_bulk(p_input jsonb,p_idempotency_key text default null)returns jsonb
language plpgsql volatile security definer set search_path=''as $$
#variable_conflict use_variable
declare ws uuid;notes jsonb;cnt integer;i integer;p jsonb;ids uuid[]:='{}';active_slots uuid[];cached jsonb;payload jsonb;cur eps.assignments;upd eps.assignments;pn text;inn text;dtos jsonb:='{}';
 before_rows jsonb:='[]';after_rows jsonb:='[]';result jsonb;begin
 perform eps.require_capability('workspaces.write');
 if p_input is null or jsonb_typeof(p_input)<>'object'or octet_length(p_input::text)>1048576 then perform eps.casting_bulk_fail('VALIDATION_FAILED','Send one JSON object of at most 1 MB.');end if;
 if exists(select 1 from jsonb_object_keys(p_input)k where k<>all(array['workspace_id','notes']))then perform eps.casting_bulk_fail('VALIDATION_FAILED','Use only: workspace_id, notes.');end if;
 ws:=eps.casting_bulk_uuid(p_input->'workspace_id','workspace_id');notes:=p_input->'notes';
 if jsonb_typeof(notes)is distinct from'array'or jsonb_array_length(notes)not between 1 and 200 then perform eps.casting_bulk_fail('VALIDATION_FAILED','notes must be a list of 1 to 200 entries.');end if;
 cnt:=jsonb_array_length(notes);
 for i in 1..cnt loop
  p:=notes->(i-1);
  if jsonb_typeof(p)is distinct from'object'or exists(select 1 from jsonb_object_keys(p)k where k<>all(array['assignment_id','row_version','presentation_notes','internal_notes']))
  then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('notes[%s] must be an object with only: assignment_id, row_version, presentation_notes, internal_notes.',i-1));end if;
  ids[i]:=eps.casting_bulk_uuid(p->'assignment_id',format('notes[%s].assignment_id',i-1));
  if not(p?'presentation_notes'or p?'internal_notes')then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('notes[%s] needs presentation_notes or internal_notes (null clears).',i-1));end if;
  if p?'presentation_notes'then perform eps.casting_bulk_note(p->'presentation_notes',format('notes[%s].presentation_notes',i-1));end if;
  if p?'internal_notes'then perform eps.casting_bulk_note(p->'internal_notes',format('notes[%s].internal_notes',i-1));end if;
  if p?'row_version'then perform eps.casting_version(p->'row_version');end if;
  if ids[i]=any(ids[1:i-1])then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('notes[%s] repeats an assignment; list each one once.',i-1));end if;
 end loop;
 payload:=jsonb_build_object('input',p_input);cached:=eps.casting_replay('set_notes',p_idempotency_key,payload);
 perform eps.casting_lock_workspaces(array[ws]);
 if cached is not null then return cached;end if;
 -- Roles and slots, then project people, then the assignments (single-row lock order).
 perform 1 from eps.roles r where r.id in(select s.role_id from eps.slots s join eps.assignments a on a.slot_id=s.id where a.id=any(ids))and r.workspace_id=ws order by r.id for update;
 perform 1 from eps.slots s where s.id in(select a.slot_id from eps.assignments a where a.id=any(ids))and s.workspace_id=ws order by s.id for update;
 perform 1 from eps.workspace_candidates w where w.id in(select a.workspace_candidate_id from eps.assignments a where a.id=any(ids))and w.workspace_id=ws order by w.id for update;
 perform 1 from eps.assignments a where a.id=any(ids)order by a.id for update;
 select coalesce(array_agg(s.id),'{}')into active_slots from eps.slots s join eps.roles r on r.id=s.role_id
  where s.id in(select a.slot_id from eps.assignments a where a.id=any(ids))and s.workspace_id=ws and s.archived_at is null and r.archived_at is null;
 for i in 1..cnt loop
  p:=notes->(i-1);
  select * into cur from eps.assignments a where a.id=ids[i];
  if not found or cur.workspace_id<>ws or cur.archived_at is not null or not eps.casting_pool_active(cur.workspace_candidate_id,ws)
   or not(cur.slot_id=any(active_slots))
  then perform eps.casting_bulk_fail('RESOURCE_NOT_FOUND',format('notes[%s]: that casting choice is not active in this presentation.',i-1),404);end if;
  if p?'row_version'and(p->>'row_version')::bigint<>cur.row_version then perform eps.fail('STALE_RESOURCE_VERSION',format('notes[%s]: that casting choice changed.',i-1),409,cur.row_version);end if;
  pn:=case when p?'presentation_notes'then eps.casting_text(p->'presentation_notes')else cur.presentation_notes end;
  inn:=case when p?'internal_notes'then eps.casting_text(p->'internal_notes')else cur.internal_notes end;
  if pn is distinct from cur.presentation_notes or inn is distinct from cur.internal_notes then
   perform eps.casting_advance(cur.row_version);before_rows:=before_rows||jsonb_build_array(eps.casting_bulk_dto(cur));
   update eps.assignments set presentation_notes=pn,internal_notes=inn,row_version=row_version+1,updated_at=clock_timestamp()where id=cur.id returning * into upd;
   after_rows:=after_rows||jsonb_build_array(eps.casting_bulk_dto(upd));cur:=upd;
  end if;
  dtos:=dtos||jsonb_build_object(cur.id::text,eps.casting_bulk_dto(cur));
 end loop;
 if jsonb_array_length(after_rows)>0 then
  perform eps.casting_changed(ws);perform eps.casting_record_bulk(ws,'set_notes',ws,before_rows,after_rows,jsonb_build_object('count',jsonb_array_length(after_rows)));
 end if;
 result:=jsonb_build_object('workspace_id',ws,'changed_count',jsonb_array_length(after_rows),
  'assignments',(select coalesce(jsonb_agg(dtos->(x.id::text)order by x.o),'[]'::jsonb)from unnest(ids)with ordinality x(id,o)));
 return eps.casting_remember('set_notes',p_idempotency_key,payload,result);
end$$;

-- 5. Ownership and grants: like the other casting functions (private helpers never gain authenticated EXECUTE).
grant create on schema eps,public to eps_casting_owner;
do $m66_owner$declare signature text;begin
 foreach signature in array array['eps.casting_bulk_fail(text,text,integer,jsonb)','eps.casting_bulk_uuid(jsonb,text)','eps.casting_bulk_note(jsonb,text)','eps.casting_bulk_dto(eps.assignments)',
  'eps.casting_record_bulk(uuid,text,uuid,jsonb,jsonb,jsonb)']loop
  execute format('alter function %s owner to eps_casting_owner',signature);execute format('revoke all on function %s from public,anon,authenticated,service_role',signature);
 end loop;
 foreach signature in array array['public.eps_cast_slot_bulk(jsonb,text)','public.eps_set_notes_bulk(jsonb,text)']loop
  execute format('alter function %s owner to eps_casting_owner',signature);execute format('revoke all on function %s from public,anon,authenticated,service_role',signature);
  execute format('grant execute on function %s to authenticated',signature);
 end loop;
end$m66_owner$;
revoke create on schema eps,public from eps_casting_owner;

do $m66_check$begin
 if(select count(*)from pg_proc where oid in('public.eps_cast_slot_bulk(jsonb,text)'::regprocedure,'public.eps_set_notes_bulk(jsonb,text)'::regprocedure)
   and pg_get_userbyid(proowner)='eps_casting_owner'and prosecdef and proacl::text='{eps_casting_owner=X/eps_casting_owner,authenticated=X/eps_casting_owner}')<>2
  then raise exception'M66_ACL_CHANGED';end if;
 if(select count(*)from pg_policy where polname in('casting_bulk_idempotency','casting_bulk_audit'))<>2 then raise exception'M66_NOT_APPLIED';end if;
 -- The row-built DTO equals the pinned casting_assignment_dto on existing rows.
 if exists(select 1 from(select * from eps.assignments order by updated_at desc limit 200)a where eps.casting_bulk_dto(a)is distinct from eps.casting_assignment_dto(a.id))then raise exception'M66_DTO_DIFFERS';end if;
end$m66_check$;

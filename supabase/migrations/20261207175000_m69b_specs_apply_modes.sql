-- m69b (package B, PR 2; owner 2026-12-07): a second cast breakdown can add roles, or replace them with the cast removed.
-- POST /workspaces/{id}/specs and MCP submit_specs take an optional apply_mode:
--   'replace'     (default, unchanged) only an untouched machine import is replaced; anything else is refused (INPUT_CHANGED).
--   'add'         every role, slot and person stays; the new roles follow the current ones. General instructions and
--                 open questions from the new file are added after the current ones.
--   'replace_all' every active assignment in the workspace is archived (people stay in the project), then every role
--                 and slot is archived and the file's roles are created. Nothing is deleted.
-- The job input carries apply_mode only when it is not 'replace', so existing jobs and their input hashes are unchanged.
-- Function bodies are patched from the live definitions at apply time; each anchor must match exactly once, so a body
-- that changed since 2026-12-07 stops the migration instead of being overwritten. A second run is refused.
set local search_path=''; set local lock_timeout='5s'; set local statement_timeout='60s';

do $m69b_target$begin
 if current_user<>'postgres' then raise exception 'M69B_TARGET_REQUIRED'; end if;
 if to_regprocedure('public.eps_submit_specs(uuid,jsonb,text)') is null or to_regprocedure('eps.m02_enqueue_specs_job(uuid,jsonb,text)') is null
  or to_regprocedure('eps.specs_stage_apply(eps.jobs)') is null then raise exception 'M69B_TARGET_CHANGED'; end if;
 if pg_get_functiondef('public.eps_submit_specs(uuid,jsonb,text)'::regprocedure) like '%apply_mode%'
  or pg_get_functiondef('eps.specs_stage_apply(eps.jobs)'::regprocedure) like '%apply_mode%' then raise exception 'M69B_ALREADY_APPLIED'; end if;
end$m69b_target$;

create function pg_temp.m69b_patch(p_fn regprocedure, p_edits text[]) returns void language plpgsql as $patch$
declare body text:=pg_get_functiondef(p_fn); i int; hits int;
begin
 if coalesce(array_length(p_edits,1),0)=0 or array_length(p_edits,1)%2<>0 then raise exception 'M69B_EDITS_INVALID'; end if;
 for i in 1..array_length(p_edits,1)/2 loop
  hits:=(length(body)-length(replace(body,p_edits[2*i-1],'')))/length(p_edits[2*i-1]);
  if hits<>1 then raise exception 'M69B_ANCHOR_CHANGED: % edit % matched % times',p_fn,i,hits; end if;
  body:=replace(body,p_edits[2*i-1],p_edits[2*i]);
 end loop;
 execute body;
end$patch$;

-- 1. Submit: accept and check apply_mode, keep it apart in the "same source" shortcut, freeze it into the job input.
select pg_temp.m69b_patch('public.eps_submit_specs(uuid,jsonb,text)'::regprocedure, array[
 $a$perform eps.check_input(p_input,array['source_asset_id','source_text','row_version']);$a$,
 $b$perform eps.check_input(p_input,array['source_asset_id','source_text','row_version','apply_mode']);
 if p_input?'apply_mode' and (jsonb_typeof(p_input->'apply_mode') is distinct from 'string' or p_input->>'apply_mode' not in ('replace','add','replace_all'))
 then perform eps.fail('INVALID_REQUEST','apply_mode is replace, add or replace_all.',400); end if;$b$,
 $a$and current_job.input->'configuration'=configuration then$a$,
 $b$and current_job.input->'configuration'=configuration
   and coalesce(current_job.input->>'apply_mode','replace')=coalesce(p_input->>'apply_mode','replace') then$b$,
 $a$if submitted_asset is not null then frozen:=frozen||jsonb_build_object('source_asset_id',submitted_asset); end if;$a$,
 $b$if submitted_asset is not null then frozen:=frozen||jsonb_build_object('source_asset_id',submitted_asset); end if;
 if coalesce(p_input->>'apply_mode','replace')<>'replace' then frozen:=frozen||jsonb_build_object('apply_mode',p_input->>'apply_mode'); end if;$b$]);

-- 2. Enqueue: the frozen specs input may carry apply_mode ('add' or 'replace_all'; 'replace' is never stored).
select pg_temp.m69b_patch('eps.m02_enqueue_specs_job(uuid,jsonb,text)'::regprocedure, array[
 $a$'workspace_row_version','configuration','source_asset_id']);$a$,
 $b$'workspace_row_version','configuration','source_asset_id','apply_mode']);
  if p_input?'apply_mode' and p_input->'apply_mode' is distinct from '"add"'::jsonb and p_input->'apply_mode' is distinct from '"replace_all"'::jsonb
  then perform eps.fail('INVALID_REQUEST','Invalid specs apply mode.',400); end if;$b$]);

-- 3. Apply: 'add' keeps everything and appends; 'replace_all' archives the cast, then the roles; 'replace' as before.
select pg_temp.m69b_patch('eps.specs_stage_apply(eps.jobs)'::regprocedure, array[
 $a$role_map jsonb:='{}';$a$,
 $b$apply_mode text:=coalesce(p_job.input->>'apply_mode','replace'); sort_offset bigint:=0; kept_role_count bigint:=0; kept_slot_count bigint:=0;
 merged_instructions text; role_map jsonb:='{}';$b$,
 $a$ or eps.specs_machine_baseline(spec)),'INPUT_CHANGED');$a$,
 $b$ or eps.specs_machine_baseline(spec) or apply_mode in ('add','replace_all')),'INPUT_CHANGED');$b$,
 $a$(o.status<>'proposed' or o.row_version<>1)),'INPUT_CHANGED');$a$,
 $b$(o.status<>'proposed' or o.row_version<>1) and apply_mode='replace'),'INPUT_CHANGED');$b$,
 $a$if old_role_count>0 or old_slot_count>0 then
  perform eps.specs_stage_assert(eps.specs_machine_baseline(spec),'INPUT_CHANGED'); archive_time:=clock_timestamp();$a$,
 $b$if apply_mode='add' then
  -- Nothing is archived; the new roles follow the current ones.
  kept_role_count:=old_role_count; kept_slot_count:=old_slot_count;
  select coalesce(max(sort_order)+1,0) into sort_offset from eps.roles where workspace_id=p_job.workspace_id and archived_at is null;
 elsif old_role_count>0 or old_slot_count>0 then
  perform eps.specs_stage_assert(apply_mode='replace_all' or eps.specs_machine_baseline(spec),'INPUT_CHANGED'); archive_time:=clock_timestamp();
  if apply_mode='replace_all' then
   -- The person asked to replace the roles with the cast removed: take everyone off their roles first (kept, archived).
   perform 1 from eps.assignments where workspace_id=p_job.workspace_id and archived_at is null order by id for update;
   update eps.assignments set archived_at=archive_time,row_version=row_version+1,updated_at=archive_time where workspace_id=p_job.workspace_id and archived_at is null;
   perform eps.specs_stage_assert(not eps.casting_has_active_assignments(p_job.workspace_id),'STAGE_STATE_INVALID');
  end if;$b$,
 $a$jsonb_array_elements(old_roles)) and (archived_at is distinct from archive_time or row_version<>2$a$,
 $b$jsonb_array_elements(old_roles)) and (archived_at is distinct from archive_time or (apply_mode='replace' and row_version<>2)$b$,
 $a$jsonb_array_elements(old_slots)) and (archived_at is distinct from archive_time or row_version<>2$a$,
 $b$jsonb_array_elements(old_slots)) and (archived_at is distinct from archive_time or (apply_mode='replace' and row_version<>2)$b$,
 $a$role_value,role_index,p_job.id)$a$,
 $b$role_value,role_index+sort_offset,p_job.id)$b$,
 $a$and source_role=role_value and source_job_id=p_job.id and sort_order=role_index and$a$,
 $b$and source_role=role_value and source_job_id=p_job.id and sort_order=role_index+sort_offset and$b$,
 $a$update eps.specs set normalized_instructions=extraction->>'general_instructions',clarifications=working_clarifications_value,$a$,
 $b$-- 'add': the earlier instructions and open questions stay, the new file's follow them.
 merged_instructions:=case when apply_mode<>'add' then extraction->>'general_instructions'
  when nullif(btrim(coalesce(spec.normalized_instructions,'')),'') is null then extraction->>'general_instructions'
  when nullif(btrim(coalesce(extraction->>'general_instructions','')),'') is null or spec.normalized_instructions=extraction->>'general_instructions' then spec.normalized_instructions
  else spec.normalized_instructions||E'\n\n'||(extraction->>'general_instructions') end;
 if apply_mode='add' then working_clarifications_value:=spec.clarifications||working_clarifications_value; end if;
 update eps.specs set normalized_instructions=merged_instructions,clarifications=working_clarifications_value,$b$,
 $a$current_spec.normalized_instructions is not distinct from extraction->>'general_instructions'$a$,
 $b$current_spec.normalized_instructions is not distinct from merged_instructions$b$,
 $a$and archived_at is null)=role_index$a$,
 $b$and archived_at is null)=kept_role_count+role_index$b$,
 $a$and archived_at is null)=slot_count,'STAGE_STATE_INVALID');$a$,
 $b$and archived_at is null)=kept_slot_count+slot_count,'STAGE_STATE_INVALID');$b$,
 $a$return jsonb_build_object('specs_id',spec.id,'workspace_id',p_job.workspace_id,'role_count',role_index,$a$,
 $b$return jsonb_build_object('specs_id',spec.id,'workspace_id',p_job.workspace_id,'apply_mode',apply_mode,'role_count',role_index,$b$]);

-- 4. 'replace_all' may archive edited or hand-made roles and slots, and the cast. eps_specs_apply_owner is used only by
--    eps.specs_stage_apply, which does this only for a job submitted with apply_mode 'replace_all'; the existing
--    generated-only archive policies still cover 'replace'. Archive only: no delete, and nothing is un-archived.
grant select(id,workspace_id,archived_at,row_version,updated_at),update(archived_at,row_version,updated_at) on eps.assignments to eps_specs_apply_owner;
-- The assignments_slide_wording_check constraint calls this pure function on every update, as for the other cast writers.
grant execute on function eps.cast_canonical(jsonb) to eps_specs_apply_owner;
create policy specs_apply_replace_all_assignment_read on eps.assignments for select to eps_specs_apply_owner using(true);
create policy specs_apply_replace_all_assignment_archive on eps.assignments for update to eps_specs_apply_owner using(archived_at is null) with check(archived_at is not null);
create policy specs_apply_replace_all_role_archive on eps.roles for update to eps_specs_apply_owner using(archived_at is null) with check(archived_at is not null);
create policy specs_apply_replace_all_slot_archive on eps.slots for update to eps_specs_apply_owner using(archived_at is null) with check(archived_at is not null);

do $m69b_check$begin
 if pg_get_functiondef('public.eps_submit_specs(uuid,jsonb,text)'::regprocedure) not like '%apply_mode%'
  or pg_get_functiondef('eps.m02_enqueue_specs_job(uuid,jsonb,text)'::regprocedure) not like '%apply_mode%'
  or pg_get_functiondef('eps.specs_stage_apply(eps.jobs)'::regprocedure) not like '%sort_offset%' then raise exception 'M69B_NOT_APPLIED'; end if;
end$m69b_check$;

-- m49: hidden slides (cycle 11 slide editor; owner decision 2026-12-06). Additive, forward-only.
--
-- A slide is a slot. A hidden slot stays in the workspace and in the editor (greyed, marked Hidden) but is left out of
-- every review and generated version, in every lane (Shortlist, Selection and Final share the flag). Saved versions are
-- immutable and keep what they captured. Showing the slot again brings it back in the next version.
--
-- 1. eps.slots.hidden boolean not null default false (existing slots stay shown).
-- 2. public.eps_set_slots_hidden(workspace, {row_version, slot_ids, hidden}, key): owner eps_specs_owner, execute to
--    authenticated, workspaces.write on the workspace. Requires an Idempotency-Key, fences the WORKSPACE row_version
--    (STALE_RESOURCE_VERSION), records idempotency + audit (slides.set_hidden) and calls eps.specs_changed. Answers with
--    the workspace's new row_version and the changed slots.
-- 3. The slot DTO carries hidden (stripped for previous clients, like presentation_note).
-- 4. Review capture: eps.review_snapshot_data skips hidden slots (slides, issues and the input fingerprint, so a
--    measured fit goes stale) and eps.presentation_copies_context leaves hidden slots out of copies (a copy whose slots
--    are all hidden prints no title page). No template change: 1.4.5 composes from the snapshot.
-- Requires m48. Function bodies are patched with exact-count needles against pinned post-m48 bodies (CRLF->LF
-- normalised); any other body is refused. A second run is refused (M49_ALREADY_APPLIED).
-- Local/replica only until the owner approves the release.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m49_target$
declare item record;begin
 if exists(select 1 from pg_attribute where attrelid='eps.slots'::regclass and attname='hidden'and not attisdropped)
 or to_regprocedure('public.eps_set_slots_hidden(uuid,jsonb,text)')is not null then raise exception'M49_ALREADY_APPLIED';end if;
 if current_user<>'postgres'then raise exception'M49_TARGET_REQUIRED';end if;
 if to_regprocedure('public.eps_list_copies(uuid)')is null then raise exception'M49_REQUIRES_M41';end if;
 if to_regclass('eps.project_invitations')is null then raise exception'M49_REQUIRES_M48';end if;
 if to_regprocedure('eps.specs_lock_workspace(uuid)')is null or to_regprocedure('eps.specs_changed(uuid)')is null
 or to_regprocedure('eps.idempotency_begin(text,text,jsonb)')is null or to_regprocedure('eps.finish_mutation(text,text,jsonb,jsonb,uuid)')is null
 or to_regprocedure('eps.scene_uuid_list(jsonb,integer)')is null or to_regprocedure('eps.scene_require_key(text)')is null
 or to_regprocedure('eps.specs_check_body(jsonb,text[])')is null or to_regprocedure('eps.expected_version(jsonb,text)')is null
 or to_regprocedure('eps.copy_check_workspace(uuid,jsonb)')is null
 or not exists(select 1 from pg_roles where rolname='eps_specs_owner')
 then raise exception'M49_PREREQUISITES_MISSING';end if;
 for item in select * from(values
  ('eps.specs_slot_dto(uuid)','c5663d72602af44f479c0de63af18f378fd6811b6ddcd62086a60540e5e6065c'),
  ('eps.specs_slot_dto_cycle7(uuid)','e59b8fc4c96317aa635d4e5a9b33fee384b62b247db8e6885986f53ccea2e66f'),
  ('eps.review_snapshot_data(uuid,uuid,text)','585c89101ec3160986b905f73414c1f0e9887be6f1b6ba6ebe26f6e5a6f5803b'),
  ('eps.presentation_copies_context(uuid)','911429b63f2e1365f37503214cec107870055dc75d3e8df937987571e326f308')
 )v(signature,digest)loop
  if encode(sha256(convert_to(replace((select prosrc from pg_proc where oid=item.signature::regprocedure),E'\r\n',E'\n'),'UTF8')),'hex')<>item.digest
  then raise exception'M49_PREIMAGE_REQUIRED:%',item.signature;end if;
 end loop;
end$m49_target$;

-- 1. Column ----------------------------------------------------------------------------------------------------------
alter table eps.slots add column hidden boolean not null default false;
comment on column eps.slots.hidden is 'm49: hidden slide. Stays in the editor; left out of every review and generated version (all lanes).';
grant update(hidden)on eps.slots to eps_specs_owner;

create policy slides_idempotency on eps.idempotency_records for all to eps_specs_owner
 using(principal_id=auth.uid()and operation='slides.set_hidden')with check(principal_id=auth.uid()and operation='slides.set_hidden');
create policy slides_audit on eps.audit_events for insert to eps_specs_owner
 with check(principal_id=auth.uid()and action='slides.set_hidden');

-- 2. Public operation ------------------------------------------------------------------------------------------------
create function public.eps_set_slots_hidden(p_workspace_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql security definer set search_path=''as $$
declare payload jsonb;result jsonb;ids uuid[];want boolean;changed bigint;answer jsonb;begin
 perform eps.require_capability('workspaces.write');perform eps.specs_check_body(p_input,array['row_version','slot_ids','hidden']);
 if not(p_input?'row_version'and p_input?'slot_ids'and p_input?'hidden')then perform eps.fail('INVALID_REQUEST','row_version, slot_ids and hidden are required.',400);end if;
 perform eps.expected_version(p_input);
 if jsonb_typeof(p_input->'hidden')<>'boolean'then perform eps.fail('INVALID_REQUEST','hidden is true or false.',400);end if;
 want:=(p_input->>'hidden')::boolean;
 ids:=eps.scene_uuid_list(p_input->'slot_ids',200);
 if cardinality(ids)=0 then perform eps.fail('INVALID_REQUEST','Choose at least one slide.',400);end if;
 perform eps.scene_require_key(p_idempotency_key);
 if p_workspace_id is null or not eps.specs_scope(p_workspace_id,true)then perform eps.fail('RESOURCE_NOT_FOUND','Writable workspace not found.',404);end if;
 payload:=jsonb_build_object('workspace_id',p_workspace_id,'input',p_input);result:=eps.idempotency_begin('slides.set_hidden',p_idempotency_key,payload);
 perform eps.specs_lock_workspace(p_workspace_id);if result is not null then return result;end if;
 perform eps.copy_check_workspace(p_workspace_id,p_input);
 if(select count(*)from eps.slots s join eps.roles r on r.id=s.role_id and r.workspace_id=s.workspace_id and r.archived_at is null
   where s.id=any(ids)and s.workspace_id=p_workspace_id and s.archived_at is null)<>cardinality(ids)then
  perform eps.fail('RESOURCE_NOT_FOUND','Every slide must be an active slot of this workspace.',404);
 end if;
 -- Only slots whose flag changes get a new row_version.
 update eps.slots s set hidden=want,row_version=s.row_version+1,updated_at=clock_timestamp()
  where s.id=any(ids)and s.workspace_id=p_workspace_id and s.archived_at is null and s.hidden is distinct from want;
 get diagnostics changed=row_count;
 perform eps.specs_changed(p_workspace_id);
 select jsonb_build_object('workspace_id',w.id,'workspace_row_version',w.row_version,'hidden',want,
  'slots',coalesce((select jsonb_agg(eps.specs_slot_dto(x)order by x)from unnest(ids)x),'[]'::jsonb))into answer
  from eps.workspaces w where w.id=p_workspace_id;
 return eps.finish_mutation('slides.set_hidden',p_idempotency_key,payload,answer,p_workspace_id);
end$$;

grant create on schema public to eps_specs_owner;
alter function public.eps_set_slots_hidden(uuid,jsonb,text)owner to eps_specs_owner;
revoke create on schema public from eps_specs_owner;
revoke all on function public.eps_set_slots_hidden(uuid,jsonb,text)from public,anon,authenticated,service_role;
grant execute on function public.eps_set_slots_hidden(uuid,jsonb,text)to authenticated;

-- 3 + 4. Function patches ----------------------------------------------------------------------------------------------
do $m49_forward$
declare item record;source text;definition text;replacement text;found integer;
begin
 for item in select * from(values
  -- The slot DTO carries hidden.
  ('eps.specs_slot_dto_cycle7(uuid)',1,
   $n$'presentation_note',presentation_note,$n$,
   $r$'presentation_note',presentation_note,'hidden',hidden,$r$),
  ('eps.specs_slot_dto(uuid)',1,
   $n$full_value-'{presentation_note}'::text[]$n$,
   $r$full_value-'{presentation_note,hidden}'::text[]$r$),
  -- Review capture: hidden slots print nothing and raise no issue.
  ('eps.review_snapshot_data(uuid,uuid,text)',1,
   $n$for slot_item in select * from eps.slots where role_id=role_item.id and workspace_id=p_workspace and archived_at is null order by sort_order,id loop$n$,
   $r$for slot_item in select * from eps.slots where role_id=role_item.id and workspace_id=p_workspace and archived_at is null and not hidden order by sort_order,id loop$r$),
  -- The fingerprint's slot list (fallback path; the reuse path only holds shown slots already).
  ('eps.review_snapshot_data(uuid,uuid,text)',1,
   $n$from eps.slots s join eps.roles r on r.id=s.role_id where s.workspace_id=p_workspace and s.archived_at is null and r.archived_at is null;$n$,
   $r$from eps.slots s join eps.roles r on r.id=s.role_id where s.workspace_id=p_workspace and s.archived_at is null and not s.hidden and r.archived_at is null;$r$),
  -- Copies list only their shown slots; a copy with none prints no title page.
  ('eps.presentation_copies_context(uuid)',1,
   $n$join eps.slots s on s.id=l.slot_id and s.workspace_id=l.workspace_id and s.archived_at is null$n$,
   $r$join eps.slots s on s.id=l.slot_id and s.workspace_id=l.workspace_id and s.archived_at is null and not s.hidden$r$)
 )v(signature,expected,needle,patch)loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n')into source,definition from pg_proc where oid=item.signature::regprocedure;
  found:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found<>item.expected or position(item.patch in source)>0 then raise exception'M49_ANCHOR_REQUIRED:%:%',item.signature,found;end if;
  replacement:=replace(source,item.needle,item.patch);execute replace(definition,source,replacement);
 end loop;
end$m49_forward$;

-- Readback --------------------------------------------------------------------------------------------------------------
do $m49_readback$begin
 if(select pg_get_userbyid(proowner)from pg_proc where oid='public.eps_set_slots_hidden(uuid,jsonb,text)'::regprocedure)<>'eps_specs_owner'
 or not has_function_privilege('authenticated','public.eps_set_slots_hidden(uuid,jsonb,text)','EXECUTE')
 or has_function_privilege('anon','public.eps_set_slots_hidden(uuid,jsonb,text)','EXECUTE')
 or not has_column_privilege('eps_specs_owner','eps.slots','hidden','UPDATE')
 or not has_column_privilege('eps_review_owner','eps.slots','hidden','SELECT')
 or not has_column_privilege('eps_review_stage_owner','eps.slots','hidden','SELECT')
 or(select prosrc from pg_proc where oid='eps.review_snapshot_data(uuid,uuid,text)'::regprocedure)not like'%archived_at is null and not hidden order by sort_order,id loop%'
 or(select prosrc from pg_proc where oid='eps.presentation_copies_context(uuid)'::regprocedure)not like'%and not s.hidden%'
 or(select prosrc from pg_proc where oid='eps.specs_slot_dto_cycle7(uuid)'::regprocedure)not like'%''hidden'',hidden%'
 or(select pg_get_userbyid(proowner)from pg_proc where oid='eps.review_snapshot_data(uuid,uuid,text)'::regprocedure)<>'eps_review_owner'
 or(select pg_get_userbyid(proowner)from pg_proc where oid='eps.specs_slot_dto(uuid)'::regprocedure)<>'eps_specs_owner'
 then raise exception'M49_READBACK_FAILED';end if;
end$m49_readback$;

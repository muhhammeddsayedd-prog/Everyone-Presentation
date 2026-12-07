"""Build m69d (package D casting model) from the live function bodies dumped in fn/.

Every edit is an exact substring replacement that must match a stated number of times, so a drifted body fails here,
not in the database. Output: the full migration SQL on stdout path argv[1].
"""
import pathlib, sys

# argv[2]: folder of live pg_get_functiondef dumps (one <name>.sql per function), taken read-only before m69d.
FN = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else pathlib.Path(__file__).parent / 'fn'


def body(name: str) -> str:
    return (FN / f'{name}.sql').read_text(encoding='utf-8').replace('\r\n', '\n').rstrip('\n')


def edit(src: str, old: str, new: str, count: int = 1) -> str:
    found = src.count(old)
    if found != count:
        raise SystemExit(f'anchor matched {found}x (expected {count}): {old[:90]!r}')
    return src.replace(old, new)


def fn_block(src: str) -> str:
    # pg_get_functiondef has no trailing semicolon.
    return src + ';\n'


# ---------- DTOs: expose final_included ----------
dto = edit(body('eps.casting_assignment_dto'), "'shortlist_included',a.shortlist_included,", "'shortlist_included',a.shortlist_included,'final_included',a.final_included,")
bulk_dto = edit(body('eps.casting_bulk_dto'), "'shortlist_included',p.shortlist_included,", "'shortlist_included',p.shortlist_included,'final_included',p.final_included,")

# ---------- update_assignment: final_included, Main/Backup only in Final, no Main operation guard ----------
upd = body('eps_update_assignment')
upd = edit(upd, "declare item eps.assignments;expected bigint;cached jsonb;payload jsonb;before_value jsonb;result jsonb;wording jsonb;new_position text;sv bigint;begin",
           "declare item eps.assignments;expected bigint;cached jsonb;payload jsonb;before_value jsonb;result jsonb;wording jsonb;new_position text;sv bigint;new_picked boolean;new_final boolean;begin")
upd = edit(upd, "array['row_version','position','shortlist_included','presentation_notes',",
           "array['row_version','position','shortlist_included','final_included','presentation_notes',")
upd = edit(upd, "p_input->>'position'not in('option','backup'))then perform eps.fail('VALIDATION_FAILED','Position must be Option or Backup.',400);end if;",
           "p_input->>'position'not in('option','main','backup'))then perform eps.fail('VALIDATION_FAILED','Position must be Option, Main or Backup.',400);end if;\n"
           " if p_input?'final_included'and jsonb_typeof(p_input->'final_included')<>'boolean'then perform eps.fail('VALIDATION_FAILED','Final must be boolean.',400);end if;\n"
           " if(p_input->'final_included')='true'::jsonb and(p_input->'shortlist_included')='false'::jsonb then perform eps.fail('VALIDATION_FAILED','A person in Final is always in the Shortlist.',400);end if;")
upd = edit(upd, " if p_input?'position'and item.position='main'then perform eps.fail('MAIN_OPERATION_REQUIRED','Change Main through the slot Main operation.',409);end if;\n", "")
upd = edit(upd, "new_position:=coalesce(p_input->>'position',item.position);",
           "new_position:=coalesce(p_input->>'position',item.position);\n"
           " -- m69d: Final is its own flag and implies the Shortlist; leaving the Shortlist leaves Final too.\n"
           " new_final:=case when p_input?'final_included'then(p_input->>'final_included')::boolean else item.final_included end;\n"
           " new_picked:=case when p_input?'shortlist_included'then(p_input->>'shortlist_included')::boolean else item.shortlist_included end;\n"
           " if p_input?'shortlist_included'and not new_picked then new_final:=false;end if;if new_final then new_picked:=true;end if;\n"
           " -- Main and Backup exist only in Final. A kept Main/Backup returns with the person; otherwise Main when the slot has none.\n"
           " if p_input?'position'and p_input->>'position'<>item.position and not new_final then perform eps.fail('FINAL_REQUIRED','Main and Backup are set in Final. Push this person to Final first.',409);end if;\n"
           " if new_final and not item.final_included and not p_input?'position'and item.position='option'then\n"
           "  new_position:=case when exists(select 1 from eps.assignments a where a.slot_id=item.slot_id and a.archived_at is null and a.final_included and a.position='main'and a.id<>item.id)then'backup'else'main'end;\n"
           " end if;\n"
           " if new_final and new_position='option'then perform eps.fail('VALIDATION_FAILED','Final holds Main and Backup only.',400);end if;")
upd = edit(upd, "'shortlist_included',case when p_input?'shortlist_included'then(p_input->>'shortlist_included')::boolean else item.shortlist_included end,",
           "'shortlist_included',new_picked,'final_included',new_final,")
upd = edit(upd, "if new_position<>item.position then select row_version",
           "if new_position<>item.position or new_final<>item.final_included then select row_version")
upd = edit(upd, "shortlist_included=(result->>'shortlist_included')::boolean,",
           "shortlist_included=new_picked,final_included=new_final,")

# ---------- create_assignment: once per slide is reported, not silently returned ----------
ca = body('eps_create_assignment')
ca = edit(ca, " if found then return eps.casting_remember('create_assignment',p_idempotency_key,payload,eps.casting_assignment_dto(item.id));end if;",
          " -- m69d: a person is on a slide once; adding them again is reported (an idempotent replay above still returns the first answer).\n"
          " if found then perform eps.fail('ALREADY_ON_SLIDE','This person is already on this slide.',409);end if;")

# ---------- set_slot_main: any number of Mains, no demotion; only people in Final ----------
sm = body('eps_set_slot_main')
sm = edit(sm, "declare workspace_id uuid;target uuid;expected bigint;sv bigint;old_main uuid;affected uuid[];",
          "declare workspace_id uuid;target uuid;expected bigint;sv bigint;affected uuid[];")
sm = edit(sm, "or p_input->>'replacement_behavior'is distinct from'move_previous_to_backup'then",
          "or coalesce(p_input->>'replacement_behavior','')not in('move_previous_to_backup','keep_other_mains')then")
sm = edit(sm,
          " select id into old_main from eps.assignments where slot_id=p_slot_id and archived_at is null and position='main';\n"
          " if old_main is not distinct from target then result:=jsonb_build_object('slot',eps.casting_slot_dto(p_slot_id),'affected_assignments','[]'::jsonb,'undo',null);return eps.casting_remember('set_main',p_idempotency_key,payload,result);end if;\n"
          " select array_agg(id order by id)into affected from unnest(array[old_main,target])id where id is not null;\n",
          " -- m69d: a slot may have any number of Mains (owner decision 2026-12-07); nobody is moved to Backup automatically.\n"
          " -- A person becomes Main only in Final; a null Main makes every Main of the slot a Backup.\n"
          " if target is not null and not(select final_included from eps.assignments where id=target)then perform eps.fail('FINAL_REQUIRED','Main and Backup are set in Final. Push this person to Final first.',409);end if;\n"
          " if target is not null then select array_agg(id)into affected from eps.assignments where id=target and position<>'main';\n"
          " else select array_agg(id order by id)into affected from eps.assignments where slot_id=p_slot_id and archived_at is null and position='main';end if;\n"
          " if affected is null then result:=jsonb_build_object('slot',eps.casting_slot_dto(p_slot_id),'affected_assignments','[]'::jsonb,'undo',null);return eps.casting_remember('set_main',p_idempotency_key,payload,result);end if;\n")
sm = edit(sm,
          " -- Demote before promote; the partial unique index is immediate and authoritative.\n"
          " update eps.assignments set position='backup',row_version=row_version+1,updated_at=clock_timestamp()where id=old_main;\n"
          " update eps.assignments set position='main',row_version=row_version+1,updated_at=clock_timestamp()where id=target;\n",
          " update eps.assignments set position=case when target is null then'backup'else'main'end,row_version=row_version+1,updated_at=clock_timestamp()where id=any(affected);\n")

# ---------- undo_slot_main: a cleared Main can touch more than two rows ----------
um = body('eps_undo_slot_main')
um = edit(um, "jsonb_array_length(p_input->'restore_assignment_positions')not between 1 and 2 then",
          "jsonb_array_length(p_input->'restore_assignment_positions')not between 1 and 500 then")
um = edit(um, " -- Restore non-Main first so even the inverse cannot violate immediate uniqueness.\n", " -- m69d: no one-Main index any more; the two passes are kept for a stable event order.\n")

# ---------- cast_slot_bulk: neutral lane ids, several Mains, final_included ----------
cb = body('eps_cast_slot_bulk')
cb = edit(cb, "if p_input->>'lane'is null or p_input->>'lane'not in('shortlist','selection','final')or jsonb_typeof(p_input->'lane')<>'string'\n  then perform eps.casting_bulk_fail('VALIDATION_FAILED','lane is shortlist, selection or final.');end if;default_lane:=p_input->>'lane';end if;",
          "if p_input->>'lane'is null or p_input->>'lane'not in('pool','picked','final','shortlist','selection')or jsonb_typeof(p_input->'lane')<>'string'\n"
          "  then perform eps.casting_bulk_fail('VALIDATION_FAILED','lane is pool (the Selection lane), picked (the Shortlist lane) or final.');end if;\n"
          "  -- m69d: neutral lane ids. The old ids keep their old meaning: shortlist = everyone (pool), selection = picked.\n"
          "  default_lane:=case p_input->>'lane'when'pool'then'shortlist'when'picked'then'selection'else p_input->>'lane'end;end if;")
cb = edit(cb, "if p?'lane'and(jsonb_typeof(p->'lane')<>'string'or p->>'lane'not in('shortlist','selection','final'))then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s].lane is shortlist, selection or final.',i-1));end if;\n  lane[i]:=coalesce(p->>'lane',default_lane);",
          "if p?'lane'and(jsonb_typeof(p->'lane')<>'string'or p->>'lane'not in('pool','picked','final','shortlist','selection'))then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s].lane is pool, picked or final.',i-1));end if;\n"
          "  lane[i]:=coalesce(case p->>'lane'when'pool'then'shortlist'when'picked'then'selection'else p->>'lane'end,default_lane);\n"
          "  -- m69d: Main and Backup exist only in Final, so they put the person in Final; the everyone lane cannot hold them.\n"
          "  if lane[i]='shortlist'and pos[i]in('main','backup')then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s]: Main and Backup are only in Final. Use lane final.',i-1));end if;")
cb = edit(cb, "-- Final holds only the picked Main and Backup of each slot: an Option there would silently stay out of Final.\n  if lane[i]='final'and pos[i]='option'then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s]: Final holds only Main and Backup. Use lane selection for an Option, or position main or backup.',i-1));end if;",
          "-- Final holds only Main and Backup.\n  if lane[i]='final'and pos[i]='option'then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s]: Final holds only Main and Backup. Use lane picked to keep them out of Final, or position main or backup.',i-1));end if;")
cb = edit(cb, "  if pos[i]='main'then\n   if main_at is not null then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('A slot has at most one Main: people[%s] and people[%s] are both main. Make one of them backup or option.',main_at-1,i-1));end if;\n   main_at:=i;wants_main:=true;\n  end if;",
          "  -- m69d: any number of Mains per slot (owner decision 2026-12-07).\n  if pos[i]='main'then wants_main:=true;end if;")
cb = edit(cb, " -- 2. A new Main moves the slot's unlisted Main to Backup (a listed one is handled with the listed people).\n if wants_main then\n  for cur in select * from eps.assignments a where a.slot_id=slot and a.archived_at is null and a.position='main'and a.workspace_candidate_id<>all(pool)loop\n   perform eps.casting_advance(cur.row_version);before_rows:=before_rows||jsonb_build_array(eps.casting_bulk_dto(cur));\n   update eps.assignments set position='backup',row_version=row_version+1,updated_at=clock_timestamp()where id=cur.id returning * into upd;\n   after_rows:=after_rows||jsonb_build_array(eps.casting_bulk_dto(upd));demoted:=demoted||cur.id;structural:=true;\n  end loop;\n end if;\n",
          " -- 2. m69d: a new Main no longer moves anyone to Backup; demoted_assignment_ids stays empty.\n")
cb = edit(cb, " -- 3. The listed people: non-Main targets first, the Main last, so the one-Main index is never crossed.\n",
          " -- 3. The listed people, in order (main_at stays null, so the second pass is empty).\n")
cb = edit(cb, "   tpos:=coalesce(pos[i],case when ex[i]is null then case when lane[i]='final'then'backup'else'option'end\n    when lane[i]='final'and cur.position='option'then'backup'when wants_main and cur.position='main'then'backup'else cur.position end);\n   tincl:=case when lane[i]is not null then lane[i]<>'shortlist'when ex[i]is not null then cur.shortlist_included else false end;",
          "   -- m69d: Final is its own flag. Main/Backup put a person in Final; Final implies the Shortlist (picked).\n"
          "   tfinal:=case when pos[i]in('main','backup')then true when lane[i]is not null then lane[i]='final'when ex[i]is not null then cur.final_included else false end;\n"
          "   tincl:=case when tfinal then true when lane[i]is not null then lane[i]<>'shortlist'when ex[i]is not null then cur.shortlist_included else false end;\n"
          "   -- Entering Final keeps a remembered Main/Backup, else Main when the slot has none (and none is being named), else Backup.\n"
          "   tpos:=coalesce(pos[i],case when tfinal and(ex[i]is null or not cur.final_included)and(ex[i]is null or cur.position='option')then\n"
          "     case when wants_main or exists(select 1 from eps.assignments a where a.slot_id=slot and a.archived_at is null and a.final_included and a.position='main'and a.id is distinct from ex[i])then'backup'else'main'end\n"
          "    when ex[i]is null then'option'else cur.position end);\n"
          "   if tfinal and tpos='option'then perform eps.casting_bulk_fail('VALIDATION_FAILED',format('people[%s]: Final holds only Main and Backup.',i-1));end if;")
cb = edit(cb, "insert into eps.assignments(workspace_id,slot_id,workspace_candidate_id,position,shortlist_included,presentation_notes,internal_notes,sort_order)\n     values(ws,slot,pool[i],tpos,tincl,pn,inn,tsort)",
          "insert into eps.assignments(workspace_id,slot_id,workspace_candidate_id,position,shortlist_included,final_included,presentation_notes,internal_notes,sort_order)\n     values(ws,slot,pool[i],tpos,tincl,tfinal,pn,inn,tsort)")
cb = edit(cb, "elsif tpos is distinct from cur.position or tincl is distinct from cur.shortlist_included or tsort",
          "elsif tpos is distinct from cur.position or tincl is distinct from cur.shortlist_included or tfinal is distinct from cur.final_included or tsort")
cb = edit(cb, "if tpos is distinct from cur.position or tsort is distinct from cur.sort_order then structural:=true;end if;",
          "if tpos is distinct from cur.position or tfinal is distinct from cur.final_included or tsort is distinct from cur.sort_order then structural:=true;end if;")
cb = edit(cb, "update eps.assignments set position=tpos,shortlist_included=tincl,sort_order=tsort,",
          "update eps.assignments set position=tpos,shortlist_included=tincl,final_included=tfinal,sort_order=tsort,")
cb = edit(cb, " if(select count(*)from eps.assignments a where a.slot_id=slot and a.archived_at is null and a.position='main')>1 then perform eps.fail('ASSIGNMENT_STATE_INVALID','A slot has at most one Main.',409);end if;\n", "")
# tfinal needs a declaration next to tincl.
decl_anchor = 'tincl boolean'
if cb.count(decl_anchor) != 1:
    raise SystemExit('tincl declaration not found exactly once: ' + str(cb.count(decl_anchor)))
cb = cb.replace(decl_anchor, 'tincl boolean;tfinal boolean', 1)

# ---------- list / summary / snapshot / series ----------
la = body('eps_list_assignments')
la = edit(la, "(output_type='shortlist'or a.shortlist_included and(output_type='selection'or a.position in('main','backup')))",
          "(output_type='shortlist'or output_type='selection'and a.shortlist_included or output_type='final'and a.final_included)", 2)

su = body('eps_get_workspace_summary')
su = edit(su, "select a.id, a.slot_id, a.shortlist_included, a.position from eps.assignments a",
          "select a.id, a.slot_id, a.shortlist_included, a.final_included from eps.assignments a")
su = edit(su, "'final', (select count(*) from active_assignments where shortlist_included and position in('main','backup'))),",
          "'final', (select count(*) from active_assignments where final_included)),")

rs = body('eps.review_snapshot_data')
rs = edit(rs, "  select a.id,a.workspace_candidate_id,a.position,a.shortlist_included,",
          "  -- m69d: Main/Backup print only in Final; the other lanes show everyone as an Option.\n"
          "  select a.id,a.workspace_candidate_id,case when series.output_type='final'then a.position else'option'end position,a.shortlist_included,")
rs = edit(rs, "(series.output_type='shortlist'or a.shortlist_included and(series.output_type='selection'or a.position in('main','backup')))",
          "(series.output_type='shortlist'or series.output_type='selection'and a.shortlist_included or series.output_type='final'and a.final_included)")
rs = edit(rs, "from slot_state ss where ss.assigned=0 or not ss.has_main)x),",
          "from slot_state ss where ss.assigned=0 or series.output_type='final'and not ss.has_main)x),")

cs = body('eps_create_presentation_series')
cs = edit(cs, "case p_input->>'output_type'when'selection'then'Cast Selection'when'final'then'Final Cast'else'Cast Shortlist'end",
          "case p_input->>'output_type'when'selection'then'Cast Shortlist'when'final'then'Final Cast'else'Cast Selection'end")

rt = body('eps.casting_retirement_state')
rt = edit(rt, "if assignment.position='main'and exists(select 1 from eps.assignments a where a.slot_id=assignment.slot_id and a.archived_at is null and a.position='main'and a.id<>assignment.id)then reason:='MAIN_CHANGED';exit;end if;", "")

mg = body('eps.casting_merge_assignments')
mg = edit(mg, "     -- Archive source Main first; the partial unique index never sees two Mains.\n", "")
mg = edit(mg, "shortlist_included=shortlist_included or source_assignment.shortlist_included,",
          "shortlist_included=shortlist_included or source_assignment.shortlist_included,final_included=final_included or source_assignment.final_included,")

HEADER = r"""-- m69d (package D, casting model; owner decisions 2026-12-07). One migration, one release.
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

"""

FOOTER = r"""
-- 4. Live series with the old default title follow the lane's new name. Saved versions keep their captured titles.
update eps.presentation_series set title=case output_type when'shortlist'then'Cast Selection'else'Cast Shortlist'end,row_version=row_version+1,updated_at=clock_timestamp()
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
"""

has_updated_at = 'updated_at' in (FN / 'eps_create_presentation_series.sql').read_text(encoding='utf-8')

parts = [HEADER, '-- DTOs carry final_included.\n', fn_block(dto), fn_block(bulk_dto),
         '\n-- Casting writes.\n', fn_block(ca), fn_block(upd), fn_block(sm), fn_block(um), fn_block(cb),
         '\n-- 3. Lane membership, counts and snapshots.\n', fn_block(la), fn_block(su), fn_block(rs), fn_block(cs),
         '\n-- Retirement undo and duplicate merge no longer guard a single Main; a merge keeps Final.\n', fn_block(rt), fn_block(mg), FOOTER]
out = ''.join(parts)
if not has_updated_at:
    out = out.replace(",updated_at=clock_timestamp()\n where output_type in", "\n where output_type in")
pathlib.Path(sys.argv[1]).write_text(out, encoding='utf-8', newline='\n')
print('ok', len(out))

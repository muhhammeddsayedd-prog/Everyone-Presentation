import type { Assignment } from '../../../../packages/domain/src/casting-types';
import type { Slot } from '../../../../packages/domain/src/specs-types';
import { api, type Workspace } from '../api';
import type { Command, Send, Undo } from './commands';
import { laneAddsPicked } from '../workspace/lanes';

/** Casting changes made on the slides, as commands over the existing endpoints (no new API). Every step reads the
 * record's current row version first, so an undo or a move works even when the slide has not refreshed yet. */
const encode = encodeURIComponent;
type Position = 'main' | 'option' | 'backup';
export interface CastingContext { workspaceId: string; output: 'selection' | 'shortlist' | 'final' }
interface SetMainResult { slot: Slot; affected_assignments: Assignment[]; undo: { undo_event_id: string; slot_id: string; expected_slot_row_version: number } | null }

/** Every page of a list (the API allows at most 100 rows per page). */
export async function listAll<T>(path: string): Promise<T[]> {
  const rows: T[] = []; let cursor: string | null = null;
  do {
    const separator = path.includes('?') ? '&' : '?';
    const result: { data: T[]; page?: { next_cursor: string | null } } = await api<T[]>(`${path}${separator}limit=100${cursor ? `&cursor=${encode(cursor)}` : ''}`);
    rows.push(...result.data); cursor = result.page?.next_cursor ?? null;
  } while (cursor);
  return rows;
}
export async function freshSlot(roleId: string, slotId: string): Promise<Slot> {
  const slot = (await listAll<Slot>(`/api/v1/roles/${encode(roleId)}/slots`)).find(row => row.id === slotId);
  if (!slot) throw new Error('This slot is no longer in the workspace.'); return slot;
}
export async function freshAssignment(workspaceId: string, id: string): Promise<Assignment | null> {
  return (await listAll<Assignment>(`/api/v1/workspaces/${encode(workspaceId)}/assignments`)).find(row => row.id === id) ?? null;
}
async function freshWorkspace(workspaceId: string) { return (await api<Workspace>(`/api/v1/workspaces/${encode(workspaceId)}`)).data; }

/** Main or Backup for a person in Final (m69d: only Final has them, any number of Mains, nobody is moved to Backup).
 * Main goes through the slot's Main operation (it returns an undo); Backup is a plain patch. */
async function place(send: Send, _context: CastingContext, roleId: string, assignment: Assignment, position: Position, key: string) {
  if (position === 'main') {
    if (assignment.position === 'main') return null;
    const slot = await freshSlot(roleId, assignment.slot_id);
    return (await send<SetMainResult>(`${key}:main`, `/api/v1/slots/${encode(slot.id)}/main`, 'PUT', { assignment_id: assignment.id, expected_slot_row_version: slot.row_version, replacement_behavior: 'keep_other_mains' })).undo;
  }
  if (assignment.position !== position) await send<Assignment>(`${key}:position`, `/api/v1/assignments/${encode(assignment.id)}`, 'PATCH', { row_version: assignment.row_version, position });
  return null;
}
/** Puts a person in Final (or takes them out). Entering Final keeps a remembered Main/Backup, else Main when the slot has
 * none, else Backup; a position given here wins. Final implies the Shortlist. */
async function patchFinal(send: Send, context: CastingContext, id: string, included: boolean, key: string, position?: 'main' | 'backup') {
  const row = await freshAssignment(context.workspaceId, id); if (!row) throw new Error('This person is no longer on the slide.');
  return send<Assignment>(key, `/api/v1/assignments/${encode(row.id)}`, 'PATCH', { row_version: row.row_version, final_included: included, ...(included && position ? { position } : {}) });
}

async function create(send: Send, context: CastingContext, roleId: string, slotId: string, poolId: string, key: string, shortlist: boolean, override = false) {
  const slot = await freshSlot(roleId, slotId);
  // m38: a person who does not fit the slot's role is placed only when the producer confirmed (override_requirements).
  return send<Assignment>(`${key}:create`, `/api/v1/workspaces/${encode(context.workspaceId)}/assignments`, 'POST', { slot_id: slotId, workspace_candidate_id: poolId, expected_slot_row_version: slot.row_version, shortlist_included: shortlist, ...(override ? { override_requirements: true } : {}) });
}
async function removeById(send: Send, context: CastingContext, id: string, key: string) {
  const row = await freshAssignment(context.workspaceId, id); if (!row) return;
  await send(`${key}:remove`, `/api/v1/assignments/${encode(id)}/remove`, 'POST', { row_version: row.row_version });
}
/** Recreates a removed assignment as it was: same slot, lanes, Main/Backup, notes and slide wording. */
async function restore(send: Send, context: CastingContext, roleId: string, was: Assignment, key: string) {
  // Undo puts back exactly what was there before, so it does not re-check the role requirements.
  const row = await create(send, context, roleId, was.slot_id, was.workspace_candidate_id, key, was.shortlist_included, true);
  const extras: Record<string, unknown> = {};
  if (was.presentation_notes) extras.presentation_notes = was.presentation_notes;
  if (was.internal_notes) extras.internal_notes = was.internal_notes;
  if (was.slide_wording && Object.keys(was.slide_wording).length) extras.slide_wording = was.slide_wording;
  let current = row;
  if (Object.keys(extras).length) current = await send<Assignment>(`${key}:extras`, `/api/v1/assignments/${encode(row.id)}`, 'PATCH', { row_version: row.row_version, ...extras });
  if (was.final_included) current = await patchFinal(send, context, current.id, true, `${key}:final`, was.position === 'option' ? undefined : was.position);
  return current;
}

export function addPerson(context: CastingContext, roleId: string, slotId: string, poolId: string, position: Position, name: string, slotLabel: string, override = false): Command {
  return { label: `Add ${name}`, done: `${name} added to ${slotLabel} as ${position === 'main' ? 'Main' : position === 'option' ? 'Option' : 'Backup'}${override ? ' (does not fit the requirements)' : ''}.`, run: async send => {
    // Added in the Shortlist or Final, the person is picked straight away so they show in that lane; in Final they get
    // the chosen Main/Backup (Option there means: let the slot decide).
    const row = await create(send, context, roleId, slotId, poolId, 'add', laneAddsPicked(context.output), override);
    if (context.output === 'final') await patchFinal(send, context, row.id, true, 'add:final', position === 'option' ? undefined : position);
    return { label: `Remove ${name} again`, run: async inner => { await removeById(inner, context, row.id, 'undo-add'); } };
  } };
}

export function removePerson(context: CastingContext, roleId: string, was: Assignment, name: string, slotLabel: string): Command {
  return { label: `Remove ${name}`, done: `${name} removed from ${slotLabel} · still in the project.`, run: async send => {
    await removeById(send, context, was.id, 'remove');
    return { label: `Restore ${name}`, run: async inner => { await restore(inner, context, roleId, was, 'undo-remove'); } };
  } };
}

/** Main or Backup, in Final only. A slot may have several Mains; making someone Main never moves anyone else. */
export function setPosition(context: CastingContext, roleId: string, was: Assignment, position: 'main' | 'backup', name: string): Command {
  const word = position === 'main' ? 'Main' : 'Backup';
  return { label: `Make ${name} ${word}`, done: `${name} is now ${word}.`, run: async send => {
    const row = (await freshAssignment(context.workspaceId, was.id)) ?? was;
    const undo = await place(send, context, roleId, row, position, 'position');
    if (undo) return { label: 'Undo Main change', run: async inner => { await inner(`undo-main:${undo.undo_event_id}`, `/api/v1/slots/${encode(undo.slot_id)}/main/undo`, 'POST', undo); } };
    return { run: async inner => { const now = await freshAssignment(context.workspaceId, was.id); if (now) await place(inner, context, roleId, now, was.position, 'undo-position'); } };
  } };
}

export function setShortlist(context: CastingContext, was: Assignment, included: boolean, name: string): Command {
  const toggle = (value: boolean, key: string) => async (send: Send) => {
    const row = await freshAssignment(context.workspaceId, was.id); if (!row) throw new Error('This person is no longer on the slide.');
    await send(key, `/api/v1/assignments/${encode(row.id)}`, 'PATCH', { row_version: row.row_version, shortlist_included: value });
  };
  // `shortlist_included` is the historical name of the pick: the Shortlist lane since m69d. Leaving the Shortlist
  // also leaves Final (the server does it); the undo puts Final back too.
  const final = was.final_included && !included;
  return { label: included ? `Add ${name} to the Shortlist` : `Remove ${name} from the Shortlist`,
    done: included ? `${name} is on the Shortlist.` : `${name} is off the Shortlist${final ? ' and out of Final' : ''}. They stay in the Selection.`,
    run: async send => {
      await toggle(included, 'shortlist')(send);
      return { run: async inner => { await toggle(!included, 'undo-shortlist')(inner); if (final) await patchFinal(inner, context, was.id, true, 'undo-final', was.position === 'option' ? undefined : was.position); } };
    } };
}

/** Puts a person in Final or takes them out (they stay on the Shortlist). */
export function setFinal(context: CastingContext, was: Assignment, included: boolean, name: string, position?: 'main' | 'backup'): Command {
  return { label: included ? `Push ${name} to Final` : `Remove ${name} from Final`, done: included ? `${name} is in Final.` : `${name} is out of Final. They stay on the Shortlist.`,
    run: async send => {
      await patchFinal(send, context, was.id, included, included ? 'final' : 'unfinal', position);
      return { run: async inner => { await patchFinal(inner, context, was.id, !included, 'undo-final', !included && was.position !== 'option' ? was.position : undefined); } };
    } };
}

/** The star moves a person one lane up from the lane being viewed (owner 2026-12-07): in the Selection lane it adds
 * them to the Shortlist, in the Shortlist lane it pushes them to Final. A filled star takes them back down. Final has no star. */
type StarRow = Pick<Assignment, 'shortlist_included' | 'final_included'>;
export const hasStar = (lane: CastingContext['output']) => lane !== 'final';
export function starred(lane: CastingContext['output'], row: StarRow): boolean { return lane === 'shortlist' ? row.shortlist_included : row.final_included; }
export function starLabel(lane: CastingContext['output'], row: StarRow): string {
  if (lane === 'shortlist') return row.shortlist_included ? 'On the Shortlist · click to remove' : 'Add to Shortlist';
  return row.final_included ? 'In Final · click to remove' : 'Push to Final';
}
export function star(context: CastingContext, was: Assignment, name: string): Command | null {
  if (context.output === 'final') return null;
  return context.output === 'shortlist' ? setShortlist(context, was, !was.shortlist_included, name) : setFinal(context, was, !was.final_included, name);
}
/** The star on several selected people: everyone not yet starred moves one lane up, in one step to undo. */
export function starMany(context: CastingContext, rows: readonly { assignment: Assignment; name: string }[]): Command | null {
  if (context.output === 'final') return null;
  const steps = rows.filter(row => !starred(context.output, row.assignment)).map(row => star(context, row.assignment, row.name)).filter((step): step is Command => !!step);
  if (!steps.length) return null;
  const where = context.output === 'shortlist' ? 'the Shortlist' : 'Final';
  return { label: `${context.output === 'shortlist' ? 'Add' : 'Push'} ${steps.length} ${steps.length === 1 ? 'person' : 'people'} to ${where}`, done: `${steps.length} moved to ${where}.`, run: async send => {
    const undos: Undo[] = [];
    for (const step of steps) { const undo = await step.run(send); if (undo) undos.push(undo); }
    return { run: async inner => { for (const undo of undos.reverse()) await undo.run(inner); } };
  } };
}

/** Shortlist or Final: brings someone already on the slot into the lane — picks them for the Shortlist and, for Final,
 * pushes them to Final (with a Main/Backup when given). One step to undo. */
export function bringIntoLane(context: CastingContext, _roleId: string, was: Assignment, position: 'main' | 'backup' | null, name: string, lane: 'selection' | 'final' = position ? 'final' : 'selection'): Command {
  const pick = !was.shortlist_included ? setShortlist(context, was, true, name) : null;
  const final = lane === 'final' && !was.final_included ? setFinal(context, was, true, name, position ?? undefined) : null;
  return { label: lane === 'final' ? `Push ${name} to Final` : `Add ${name} to the Shortlist`, done: lane === 'final' ? `${name} is in Final.` : `${name} is on the Shortlist.`,
    run: async send => {
      const undos: Undo[] = [];
      if (pick) { const undo = await pick.run(send); if (undo) undos.push(undo); }
      if (final) { const undo = await final.run(send); if (undo) undos.push(undo); }
      return { run: async inner => { for (const undo of undos.reverse()) await undo.run(inner); } };
    } };
}

/** New order of one slot's people (all assignment ids of the slot, in display order). */
export function reorderSlot(context: CastingContext, slotId: string, before: string[], after: string[]): Command {
  const write = (ids: string[], key: string) => async (send: Send) => {
    const workspace = await freshWorkspace(context.workspaceId);
    await send(key, `/api/v1/workspaces/${encode(context.workspaceId)}/order`, 'PUT', { row_version: workspace.row_version, assignment_ids_by_slot: { [slotId]: ids } });
  };
  return { label: 'Order on the slide', done: 'Order saved.', run: async send => { await write(after, 'order')(send); return { run: write(before, 'undo-order') }; } };
}

/** Moves a person to another slot: added there first (same lanes and Main/Backup), then removed here. If the second step fails, both states are reported and Retry finishes it. */
export function movePerson(context: CastingContext, from: { roleId: string; assignment: Assignment; slotLabel: string }, to: { roleId: string; slotId: string; slotLabel: string; keepHere?: boolean; override?: boolean }, name: string): Command {
  const copy = Boolean(to.keepHere);
  return { label: copy ? `Also add ${name} to ${to.slotLabel}` : `Move ${name} to ${to.slotLabel}`, done: copy ? `${name} is also on ${to.slotLabel}.` : `${name} moved to ${to.slotLabel}.`, run: async send => {
    const added = await create(send, context, to.roleId, to.slotId, from.assignment.workspace_candidate_id, 'move', from.assignment.shortlist_included, Boolean(to.override));
    if (from.assignment.final_included) await patchFinal(send, context, added.id, true, 'move:final', from.assignment.position === 'option' ? undefined : from.assignment.position);
    if (!copy) {
      try { await removeById(send, context, from.assignment.id, 'move'); }
      catch (reason) { throw new Error(`${name} was added to ${to.slotLabel} but is still on ${from.slotLabel}. Retry to finish the move. ${reason instanceof Error ? reason.message : ''}`.trim(), { cause: reason }); }
    }
    return { label: copy ? `Remove ${name} from ${to.slotLabel}` : `Move ${name} back`, run: async inner => {
      if (!copy) await restore(inner, context, from.roleId, from.assignment, 'undo-move');
      await removeById(inner, context, added.id, 'undo-move-target');
    } } satisfies Undo;
  } };
}

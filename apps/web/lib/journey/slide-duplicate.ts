import { DomainError } from '@eps/domain';
import type { Role as RoleRow, Slot as SlotRow } from '../../../../packages/domain/src/specs-types';
import type { SlideWording } from '../../../../packages/domain/src/casting-types';
import { planSlotInsert } from '../../components/slide-editor/slide-insert';
import { invalid, listAll, mapLimit, type JourneyContext, type NextAction } from './context';
import { castSlotOnce } from './cast-bulk';
import { stepKey } from './writes-common';

/**
 * Package M (item 13): a new slide next to an existing one. The new slide is a new slot of the same role (the role's
 * headcount goes up by one and the slot takes the next label), placed just before or after the source slide, in the
 * source's copy when it has one. Chosen cast of the source slide are carried over: they keep their picture (it belongs to
 * the person in this project) and their slide wording and notes, and start in the Selection (not picked, not in Final).
 *
 * The steps are existing operations (resize_role_slots, reorder_workspace, set_copy_slots, cast_slot_bulk,
 * update_assignment), each with its own key derived from the caller's idempotency_key. When a step after the new slot
 * fails, the new slot is removed again (with its carried cast) so a failure never leaves a half-made slide behind.
 * Undo is the slide deletion: organise_slides delete_slot_ids with the new slot, or the editor's Undo.
 */

interface SourceAssignment {
  id: string; slot_id: string; workspace_candidate_id: string; sort_order?: number; presentation_notes?: string | null;
  slide_wording?: SlideWording | null; row_version: number; archived?: boolean;
}
interface CopyRow { id: string; slot_ids: string[] }
export interface DuplicateResult {
  summary: string; status: 'applied'; applied: string[];
  slide: { slot_id: string; role_id: string; label: string; position: 'before' | 'after'; source_slot_id: string };
  carried: { from_assignment_id: string; assignment_id: string; workspace_candidate_id: string }[];
  next_actions: NextAction[];
}

const hasWording = (wording: SlideWording | null | undefined) => Boolean(wording && Object.values(wording).some(value => typeof value === 'string' && value.trim()));

export function parseDuplicate(body: Record<string, unknown>) {
  const others = ['hide_slot_ids', 'show_slot_ids', 'role_order', 'delete_slot_ids', 'restore_role_ids', 'delete_empty_roles', 'confirm_token'].filter(field => body[field] !== undefined);
  if (others.length) invalid(`Add a slide on its own: send duplicate_slot_id without ${others.join(', ')}.`);
  const slotId = body.duplicate_slot_id;
  if (typeof slotId !== 'string' || !slotId) invalid('duplicate_slot_id must be the id of the slide to add next to.');
  const position = body.duplicate_position ?? 'after';
  if (position !== 'before' && position !== 'after') invalid('duplicate_position is before or after.');
  const carry = body.carry_assignment_ids ?? [];
  if (!Array.isArray(carry) || !carry.every(item => typeof item === 'string') || carry.length > 50) invalid('carry_assignment_ids must be a list of at most 50 casting choice ids of that slide.');
  if (new Set(carry).size !== carry.length) invalid('Each carried casting choice may appear once.');
  return { slotId, position: position as 'before' | 'after', carry: carry as string[] };
}

export async function duplicateSlide(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, key: string): Promise<DuplicateResult> {
  const input = parseDuplicate(body);
  await ctx.require?.(['list_roles', 'list_slots', 'list_assignments', 'resize_role_slots', 'get_workspace', 'reorder_workspace', 'list_copies', 'set_copy_slots', 'cast_slot_bulk', 'update_assignment']);

  // The source slide, its role and the role's active slides as they are now.
  const roles = (await listAll<RoleRow>(ctx.call, 'list_roles', { workspace_id: workspaceId })).filter(role => !role.archived);
  const slotsByRole = await mapLimit(roles, 2, role => listAll<SlotRow>(ctx.call, 'list_slots', { role_id: role.id }));
  const at = slotsByRole.findIndex(list => list.some(slot => slot.id === input.slotId && !slot.archived));
  if (at < 0) invalid(`Slot ${input.slotId} is not an active slide of this workspace.`);
  const role = roles[at]; const before = slotsByRole[at].filter(slot => !slot.archived);

  // The cast to carry: only casting choices on the source slide.
  const onSource = input.carry.length
    ? (await listAll<SourceAssignment>(ctx.call, 'list_assignments', { workspace_id: workspaceId, output_type: 'shortlist' }, 5000)).filter(row => row.slot_id === input.slotId && !row.archived)
    : [];
  const unknown = input.carry.filter(id => !onSource.some(row => row.id === id));
  if (unknown.length) invalid(`These casting choices are not on that slide: ${unknown.join(', ')}.`);
  const carried = input.carry.map(id => onSource.find(row => row.id === id)!).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

  // 1. One more slot for the role: the headcount goes up by one and the new slot takes the next label (at the end).
  const grown = (await ctx.call<RoleRow>('resize_role_slots', { role_id: role.id, idempotency_key: stepKey(key, 'dup', 'grow'),
    body: { row_version: role.row_version, desired_count: before.length + 1 } })).data;
  if (grown && typeof grown.row_version === 'number' && grown.row_version === role.row_version) {
    // The same key already added this slide earlier (its answer is replayed); which slot it made cannot be told apart now.
    throw new DomainError('DUPLICATE_ALREADY_APPLIED', 'This slide was already added by an earlier attempt with the same key. Reload the slides to see it.', 409);
  }
  const after = (await listAll<SlotRow>(ctx.call, 'list_slots', { role_id: role.id })).filter(slot => !slot.archived);
  const fresh = after.filter(slot => !before.some(old => old.id === slot.id));
  if (fresh.length !== 1) throw new DomainError('SPECS_STATE_INVALID', 'The role changed while the slide was being added. Reload and try again.', 409);
  const created = fresh[0]; const done: string[] = [`added ${created.label}`];

  try {
    // 2. Next to the source slide.
    const order = planSlotInsert(before, input.slotId, created.id, input.position);
    const current = after.slice().sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id)).map(slot => slot.id);
    if (order.join() !== current.join()) {
      const workspace = (await ctx.call<{ row_version: number }>('get_workspace', { workspace_id: workspaceId })).data;
      await ctx.call('reorder_workspace', { workspace_id: workspaceId, idempotency_key: stepKey(key, 'dup', 'place'), body: { row_version: workspace.row_version, slot_ids_by_role: { [role.id]: order } } });
    }
    // 3. In the source's copy, so it prints with it.
    const copies = (await ctx.call<{ copies?: CopyRow[] }>('list_copies', { workspace_id: workspaceId })).data?.copies ?? [];
    const copy = copies.find(item => item.slot_ids.includes(input.slotId));
    if (copy) {
      const workspace = (await ctx.call<{ row_version: number }>('get_workspace', { workspace_id: workspaceId })).data;
      await ctx.call('set_copy_slots', { copy_id: copy.id, idempotency_key: stepKey(key, 'dup', 'copy'), body: { row_version: workspace.row_version, slot_ids: [...copy.slot_ids, created.id] } });
      done.push('in the same copy');
    }
    // 4. The carried cast, in one transaction, in the Selection, with their notes; then their slide wording.
    const out: DuplicateResult['carried'] = [];
    if (carried.length) {
      const people = carried.map((row, index) => ({ workspace_candidate_id: row.workspace_candidate_id, sort_order: index, ...(row.presentation_notes ? { presentation_notes: row.presentation_notes } : {}) }));
      const cast = (flag: number[]) => castSlotOnce(ctx, workspaceId, { slot_id: created.id, lane: 'pool',
        people: people.map((person, index) => flag.includes(index) ? { ...person, override_requirements: true } : person) }, stepKey(key, 'dup', 'cast', flag.join('.')));
      let outcome = await cast([]);
      // They were already cast in this role, so a requirement the role gained since is not a reason to leave them out.
      if (!outcome.ok) outcome = await cast(outcome.unfit);
      if (!outcome.ok) throw new DomainError('ROLE_REQUIREMENTS_NOT_MET', outcome.reason, 409);
      const result = outcome.result;
      for (const [index, row] of carried.entries()) {
        const made = result.people.find(person => person.index === index);
        const assignment = made ? result.assignments.find(item => item.id === made.assignment_id) : undefined;
        if (!made || !assignment) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'A carried person did not come back from the casting step.', 503);
        out.push({ from_assignment_id: row.id, assignment_id: made.assignment_id, workspace_candidate_id: row.workspace_candidate_id });
        if (hasWording(row.slide_wording)) {
          await ctx.call('update_assignment', { assignment_id: made.assignment_id, idempotency_key: stepKey(key, 'dup', 'wording', index),
            body: { row_version: assignment.row_version, slide_wording: row.slide_wording } });
        }
      }
      done.push(`carried ${carried.length} ${carried.length === 1 ? 'person' : 'people'} over`);
    }
    return {
      summary: `Done: ${done.join(', ')}. ${role.name || 'The role'} now has ${after.length} slides.`, status: 'applied', applied: done,
      slide: { slot_id: created.id, role_id: role.id, label: created.label, position: input.position, source_slot_id: input.slotId }, carried: out,
      next_actions: [{ tool: 'organise_slides', arguments: { workspace_id: workspaceId, body: { delete_slot_ids: [created.id] } },
        why: 'Undo: deletes the new slide and the cast carried onto it (preview first, then confirm; new idempotency_key). People stay in the library.' }],
    };
  } catch (error) {
    // Take the half-made slide out again (its carried cast go with it); then report the original failure.
    try {
      const role2 = (await listAll<RoleRow>(ctx.call, 'list_roles', { workspace_id: workspaceId })).find(row => row.id === role.id && !row.archived);
      const now = role2 ? (await listAll<SlotRow>(ctx.call, 'list_slots', { role_id: role.id })).filter(slot => !slot.archived) : [];
      if (role2 && now.some(slot => slot.id === created.id)) {
        await ctx.call('resize_role_slots', { role_id: role.id, idempotency_key: stepKey(key, 'dup', 'rollback'),
          body: { row_version: role2.row_version, desired_count: now.length - 1, retire_slot_ids: [created.id] } });
      }
    } catch {
      throw new DomainError('DUPLICATE_INCOMPLETE', `The slide ${created.label} was added but could not be finished, and could not be removed again. Delete it from the slides if it is not wanted.`, 409,
        { slot_id: created.id, cause: error instanceof Error ? error.message : String(error) });
    }
    throw error;
  }
}

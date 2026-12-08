import type { Slot } from '../../../../packages/domain/src/specs-types';
import { buildResizeRequest } from '../role-slots-form';
import { listAll } from './casting-ops';
import type { Command } from './commands';
import { freshRole } from './copy-ops';
import { insertWords, type InsertPosition } from './slide-insert';

/** Package M (item 13): "add a slide above / below" as one slide-editor change. The server adds the slot (the role's
 * headcount + 1, next label), places it, puts it in the source's copy and carries the chosen cast over (organise_slides,
 * the same step Claude uses). One Undo takes the new slide out again with the cast carried onto it: the role's
 * headcount goes back down and the people stay in the project and the cast library. */
const encode = encodeURIComponent;
interface Added { slide: { slot_id: string; role_id: string; label: string }; carried: { assignment_id: string }[] }

export function addSlide(workspaceId: string, request: { roleName: string; sourceSlotId: string; sourceLabel: string; position: InsertPosition; carryAssignmentIds: string[] },
  onAdded?: (slotId: string) => void): Command {
  const words = insertWords(request.roleName, request.sourceLabel, request.position, request.carryAssignmentIds.length);
  return { label: words.label, done: words.done, run: async send => {
    const added = await send<Added>('slide-add', `/api/v1/workspaces/${encode(workspaceId)}/slide-changes`, 'POST',
      { duplicate_slot_id: request.sourceSlotId, duplicate_position: request.position, carry_assignment_ids: request.carryAssignmentIds });
    onAdded?.(added.slide.slot_id);
    return { label: 'Remove the new slide', run: async inner => {
      const role = await freshRole(workspaceId, added.slide.role_id); if (!role) throw new Error('The role of the new slide is no longer in the workspace.');
      const slots = (await listAll<Slot>(`/api/v1/roles/${encode(role.id)}/slots`)).filter(slot => !slot.archived);
      if (!slots.some(slot => slot.id === added.slide.slot_id)) return; // already gone
      const body = buildResizeRequest(role, String(slots.length - 1), [added.slide.slot_id], slots, true);
      await inner('undo-slide-add', `/api/v1/roles/${encode(role.id)}/slots/resize`, 'POST', body);
    } };
  } };
}

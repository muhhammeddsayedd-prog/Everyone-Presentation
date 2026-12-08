import type { Slot } from '../../../../packages/domain/src/specs-types.ts';

/* Package M (item 13): pure planning for "add a slide above / below" (no requests; tested without a browser). The
 * server journey (lib/journey/slide-duplicate.ts) and the slide editor share it. */

export type InsertPosition = 'before' | 'after';

/** The role's slot order with the new slot just before or after the source slot. `slots` are the role's slots before the
 * new one existed (archived ones are ignored). */
export function planSlotInsert(slots: readonly Pick<Slot, 'id' | 'sort_order' | 'archived'>[], sourceId: string, newId: string, position: InsertPosition): string[] {
  const ids = slots.filter(slot => !slot.archived && slot.id !== newId).sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id)).map(slot => slot.id);
  const at = ids.indexOf(sourceId); if (at < 0) throw new Error('The slide to add next to is no longer in its role.');
  ids.splice(position === 'before' ? at : at + 1, 0, newId);
  return ids;
}

/** The cast on a slide, in slide order, as the carry-over popup lists them: one row per library person. */
export interface CarryPerson { assignmentId: string; candidateId: string; name: string | null }
export function castOnSlide(slotId: string,
  assignments: readonly { id: string; slot_id: string; workspace_candidate_id: string; sort_order?: number; archived?: boolean }[],
  pool: readonly { id: string; candidate_id: string }[], names: ReadonlyMap<string, string | null> = new Map()): CarryPerson[] {
  const library = new Map(pool.map(row => [row.id, row.candidate_id]));
  const seen = new Set<string>(); const out: CarryPerson[] = [];
  for (const row of [...assignments].filter(item => item.slot_id === slotId && !item.archived).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))) {
    const candidateId = library.get(row.workspace_candidate_id); if (!candidateId || seen.has(candidateId)) continue;
    seen.add(candidateId); out.push({ assignmentId: row.id, candidateId, name: names.get(candidateId) ?? null });
  }
  return out;
}

/** The toast and history words for an added slide. */
export function insertWords(roleName: string, sourceLabel: string, position: InsertPosition, carried: number) {
  const where = `${position === 'before' ? 'above' : 'below'} ${sourceLabel}`;
  const label = carried ? `Add a ${roleName || 'role'} slide ${where} with ${carried} ${carried === 1 ? 'person' : 'people'}` : `Add a ${roleName || 'role'} slide ${where}`;
  const done = carried ? `New slide added ${where} with ${carried} ${carried === 1 ? 'person' : 'people'} in the Selection.` : `New empty slide added ${where}.`;
  return { label, done };
}

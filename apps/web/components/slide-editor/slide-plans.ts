import type { Role, Slot } from '../../../../packages/domain/src/specs-types.ts';
import type { StagePage } from '../workspace/stage-pages.ts';

/* Pure planning for the slide strip and the All slides gallery (no requests; tested without a browser). */

/** Slot ids a page shows (a slot page and its "Role (2)" continuations share one). */
export function slotIdsOf(page: StagePage): string[] {
  if (page.kind !== 'detail' && page.kind !== 'pending') return [];
  return [...new Set((page.slides ?? [page.slide]).map(slide => slide?.slot_id).filter((id): id is string => typeof id === 'string'))];
}
export const isSlidePage = (page: StagePage) => slotIdsOf(page).length > 0;

/** A run of the strip: one page, or a copy (its title page plus its slides, which the deck keeps together). */
export type RailBlock = { kind: 'page'; page: StagePage } | { kind: 'copy'; copyId: string; head: StagePage; members: StagePage[] };
export function railBlocks(pages: readonly StagePage[]): RailBlock[] {
  const blocks: RailBlock[] = [];
  for (const page of pages) {
    const copyId = page.copyId;
    if (page.kind === 'copy' && copyId) { blocks.push({ kind: 'copy', copyId, head: page, members: [] }); continue; }
    const last = blocks.at(-1);
    if (copyId && last?.kind === 'copy' && last.copyId === copyId) last.members.push(page); else blocks.push({ kind: 'page', page });
  }
  return blocks;
}

/** How a slide moves one place: a slot among its role's slots, or (a role's only slide, or its first/last slide at the
 * edge) the whole role among the roles. `null` when it cannot move that way, with the reason. */
export type SlideMove = { kind: 'slot'; roleId: string; ids: string[]; after: string[]; label: string } | { kind: 'role'; ids: string[]; after: string[]; label: string };
export function planMove(roles: readonly Role[], slots: readonly Slot[], slotId: string, direction: -1 | 1): SlideMove | { kind: 'none'; reason: string } {
  const slot = slots.find(row => row.id === slotId && !row.archived); if (!slot) return { kind: 'none', reason: 'This slide is no longer in the workspace.' };
  const order = roles.filter(role => !role.archived).sort((a, b) => a.sort_order - b.sort_order); const role = order.find(row => row.id === slot.role_id);
  if (!role) return { kind: 'none', reason: 'This slide is no longer in the workspace.' };
  const mine = slots.filter(row => row.role_id === role.id && !row.archived).sort((a, b) => a.sort_order - b.sort_order).map(row => row.id);
  const at = mine.indexOf(slotId); const target = at + direction;
  if (target >= 0 && target < mine.length) {
    const after = [...mine]; [after[at], after[target]] = [after[target], after[at]];
    return { kind: 'slot', roleId: role.id, ids: mine, after, label: direction < 0 ? 'Move up' : 'Move down' };
  }
  const ids = order.map(row => row.id); const r = ids.indexOf(role.id); const swap = r + direction;
  if (swap < 0 || swap >= ids.length) return { kind: 'none', reason: direction < 0 ? 'This is the first slide.' : 'This is the last slide.' };
  const after = [...ids]; [after[r], after[swap]] = [after[swap], after[r]];
  return { kind: 'role', ids, after, label: mine.length > 1 ? `Move ${role.name || 'the role'} ${direction < 0 ? 'up' : 'down'} (all ${mine.length} slides)` : direction < 0 ? 'Move up' : 'Move down' };
}
/** What deleting the chosen slides archives: their slots (the role keeps its other slides), or the whole role when every
 * slide of the role is chosen. Slides of several roles are deleted one role at a time. */
export type DeletePlan = { kind: 'slots'; role: Role; slotIds: string[]; remaining: number } | { kind: 'role'; role: Role } | { kind: 'none'; reason: string };
export function planDelete(roles: readonly Role[], slots: readonly Slot[], slotIds: readonly string[]): DeletePlan {
  const chosen = slots.filter(row => slotIds.includes(row.id) && !row.archived);
  if (!chosen.length) return { kind: 'none', reason: 'Choose cast slides to delete. The cover and the closing page always print.' };
  const roleIds = [...new Set(chosen.map(row => row.role_id))];
  if (roleIds.length > 1) return { kind: 'none', reason: 'These slides belong to different roles. Delete one role’s slides at a time.' };
  const role = roles.find(row => row.id === roleIds[0] && !row.archived); if (!role) return { kind: 'none', reason: 'This role is no longer in the workspace.' };
  const all = slots.filter(row => row.role_id === role.id && !row.archived);
  if (chosen.length >= all.length) return { kind: 'role', role };
  return { kind: 'slots', role, slotIds: chosen.map(row => row.id).sort(), remaining: all.length - chosen.length };
}

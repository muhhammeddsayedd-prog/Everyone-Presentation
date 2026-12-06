import type { CopyCreated, CopyList, PresentationCopy } from '../../../../packages/domain/src/copies-types';
import type { Role } from '../../../../packages/domain/src/specs-types';
import { api, type Workspace } from '../api';
import { listAll } from './casting-ops';
import type { Command, Send, Undo } from './commands';
import type { SlideMove } from './slide-plans';
export { isSlidePage, planDelete, planMove, slotIdsOf, type DeletePlan, type SlideMove } from './slide-plans';

/** Slide and copy changes from the strip and the All slides gallery, as commands (one write at a time, each with Undo).
 * Copies use the m41 endpoints; moving a slide reuses the workspace order endpoint. Every write reads the workspace's
 * current row version first, so an undo works even before the slides refresh. */
const encode = encodeURIComponent;
async function workspaceVersion(workspaceId: string) { return (await api<Workspace>(`/api/v1/workspaces/${encode(workspaceId)}`)).data.row_version; }
export async function freshCopies(workspaceId: string): Promise<PresentationCopy[]> { return (await api<CopyList>(`/api/v1/workspaces/${encode(workspaceId)}/copies`)).data.copies; }

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

/** Puts the copies back exactly as `before` (titles, subtitles, slots): copies made since are ungrouped, changed copies
 * get their slots and names back, and copies that were ungrouped are made again (with a new id). */
async function restoreCopies(send: Send, workspaceId: string, before: readonly PresentationCopy[], key: string) {
  const now = await freshCopies(workspaceId); const was = new Map(before.map(copy => [copy.id, copy]));
  let step = 0; const version = () => workspaceVersion(workspaceId);
  for (const copy of now) if (!was.has(copy.id)) await send(`${key}:ungroup:${step++}`, `/api/v1/copies/${encode(copy.id)}/ungroup`, 'POST', { row_version: await version() });
  for (const copy of before) {
    const current = now.find(row => row.id === copy.id);
    if (!current) { await send(`${key}:remake:${step++}`, `/api/v1/workspaces/${encode(workspaceId)}/copies`, 'POST', { row_version: await version(), slot_ids: copy.slot_ids, title: copy.title, subtitle: copy.subtitle }); continue; }
    if (!sameSet(current.slot_ids, copy.slot_ids)) await send(`${key}:slots:${step++}`, `/api/v1/copies/${encode(copy.id)}/slots`, 'PUT', { row_version: await version(), slot_ids: copy.slot_ids });
    if (current.title !== copy.title || current.subtitle !== copy.subtitle) await send(`${key}:names:${step++}`, `/api/v1/copies/${encode(copy.id)}`, 'PATCH', { row_version: await version(), title: copy.title, subtitle: copy.subtitle });
  }
}
const undoTo = (workspaceId: string, before: PresentationCopy[], label?: string): Undo => ({ label, run: async send => { await restoreCopies(send, workspaceId, before, 'undo-copies'); } });

/** Groups slides into a new copy. Slides already in another copy leave it (a copy left empty is ungrouped). */
export function groupIntoCopy(workspaceId: string, slotIds: string[], count: number, onCreated?: (copyId: string) => void): Command {
  return { label: `Group ${plural(count, 'slide')} into a copy`, done: `${plural(count, 'slide')} grouped. The copy title slide is first; click it to name the copy.`, run: async send => {
    const before = await freshCopies(workspaceId);
    const created = await send<CopyCreated>('copy-create', `/api/v1/workspaces/${encode(workspaceId)}/copies`, 'POST', { row_version: await workspaceVersion(workspaceId), slot_ids: slotIds });
    onCreated?.(created.copy_id);
    return undoTo(workspaceId, before, 'Ungroup again');
  } };
}
/** Title and subtitle of a copy (null title = the automatic "Copy N"). */
export function renameCopy(workspaceId: string, copy: PresentationCopy, next: { title: string | null; subtitle: string | null }, shown: string): Command {
  const write = (value: { title: string | null; subtitle: string | null }, key: string) => async (send: Send) => {
    await send(key, `/api/v1/copies/${encode(copy.id)}`, 'PATCH', { row_version: await workspaceVersion(workspaceId), ...value });
  };
  const what = next.title !== copy.title && next.subtitle !== copy.subtitle ? 'title and subtitle' : next.title !== copy.title ? 'title' : 'subtitle';
  return { label: `Rename ${shown}`, done: `Copy ${what} saved.`, run: async send => {
    await write(next, 'copy-rename')(send); return { run: write({ title: copy.title, subtitle: copy.subtitle }, 'undo-copy-rename') };
  } };
}
/** Takes slides out of whatever copy holds them; a copy left without slides is ungrouped. */
export function removeFromCopies(workspaceId: string, slotIds: string[], count: number): Command {
  return { label: `Take ${plural(count, 'slide')} out of the copy`, done: `${plural(count, 'slide')} taken out of the copy.`, run: async send => {
    const before = await freshCopies(workspaceId); const leaving = new Set(slotIds); let step = 0;
    for (const copy of before) {
      if (!copy.slot_ids.some(id => leaving.has(id))) continue;
      const rest = copy.slot_ids.filter(id => !leaving.has(id)); const version = await workspaceVersion(workspaceId);
      if (rest.length) await send(`copy-leave:${step++}`, `/api/v1/copies/${encode(copy.id)}/slots`, 'PUT', { row_version: version, slot_ids: rest });
      else await send(`copy-leave:${step++}`, `/api/v1/copies/${encode(copy.id)}/ungroup`, 'POST', { row_version: version });
    }
    return undoTo(workspaceId, before);
  } };
}
/** Adds slides to an existing copy (they leave any other copy). */
export function addToCopy(workspaceId: string, copy: PresentationCopy, slotIds: string[], shown: string): Command {
  return { label: `Add ${plural(slotIds.length, 'slide')} to ${shown}`, done: `${plural(slotIds.length, 'slide')} added to ${shown}.`, run: async send => {
    const before = await freshCopies(workspaceId); const current = before.find(row => row.id === copy.id); if (!current) throw new Error(`${shown} is no longer in the workspace.`);
    await send('copy-add', `/api/v1/copies/${encode(copy.id)}/slots`, 'PUT', { row_version: await workspaceVersion(workspaceId), slot_ids: [...new Set([...current.slot_ids, ...slotIds])] });
    return undoTo(workspaceId, before);
  } };
}
/** Ungroups a copy: its title slide goes, its slides stay where the deck puts them. */
export function ungroupCopy(workspaceId: string, copy: PresentationCopy, shown: string): Command {
  return { label: `Ungroup ${shown}`, done: `${shown} ungrouped. Its slides stay in the deck.`, run: async send => {
    const before = await freshCopies(workspaceId);
    await send('copy-ungroup', `/api/v1/copies/${encode(copy.id)}/ungroup`, 'POST', { row_version: await workspaceVersion(workspaceId) });
    return undoTo(workspaceId, before, `Group ${shown} again`);
  } };
}

/** Hides (or shows) slides: hidden slides stay in the editor but every generated PDF leaves them out, in every lane.
 * `previouslyHidden` are the chosen slots already hidden, so Undo puts back exactly the slots this change flipped. */
export function setSlidesHidden(workspaceId: string, slotIds: string[], hidden: boolean, previouslyHidden: readonly string[], count: number): Command {
  const write = (ids: string[], value: boolean, key: string) => async (send: Send) => {
    await send(key, `/api/v1/workspaces/${encode(workspaceId)}/slides/hidden`, 'POST', { row_version: await workspaceVersion(workspaceId), slot_ids: ids, hidden: value });
  };
  const was = new Set(previouslyHidden); const flipped = slotIds.filter(id => was.has(id) !== hidden);
  const what = count === 1 ? 'Slide' : plural(count, 'slide');
  return { label: `${hidden ? 'Hide' : 'Show'} ${count === 1 ? 'slide' : plural(count, 'slide')}`,
    done: hidden ? `${what} hidden. ${count === 1 ? 'It stays' : 'They stay'} here but ${count === 1 ? 'is' : 'are'} left out of the PDF.` : `${what} shown again. ${count === 1 ? 'It is' : 'They are'} back in the PDF.`,
    run: async send => {
      await write(slotIds, hidden, 'slides-hidden')(send);
      return flipped.length ? { label: hidden ? 'Show again' : 'Hide again', run: write(flipped, !hidden, 'undo-slides-hidden') } : undefined;
    } };
}

export function moveSlide(workspaceId: string, move: Exclude<SlideMove, { kind: 'none' }>, name: string, direction: -1 | 1): Command {
  const write = (ids: string[], key: string) => async (send: Send) => {
    const body = move.kind === 'slot' ? { slot_ids_by_role: { [move.roleId]: ids } } : { role_ids: ids };
    await send(key, `/api/v1/workspaces/${encode(workspaceId)}/order`, 'PUT', { row_version: await workspaceVersion(workspaceId), ...body });
  };
  return { label: `Move ${name} ${direction < 0 ? 'up' : 'down'}`, done: `${name} moved ${direction < 0 ? 'up' : 'down'}.`, run: async send => {
    await write(move.after, 'slide-move')(send); return { run: write(move.ids, 'undo-slide-move') };
  } };
}

export async function freshRole(workspaceId: string, roleId: string) {
  return (await listAll<Role>(`/api/v1/workspaces/${encode(workspaceId)}/roles`)).find(row => row.id === roleId && !row.archived) ?? null;
}

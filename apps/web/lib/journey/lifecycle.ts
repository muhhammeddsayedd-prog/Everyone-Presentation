import { DomainError } from '@eps/domain';
import { invalid, type JourneyContext, type NextAction } from './context';
import { requireKey, stepKey } from './writes-common';

/* Project lifecycle for Claude (cycle 14, m68). Archive is the Projects page's Studio archive (m42, eps.project_folders):
 * restorable, and it never changes or deletes the shared central project (owner decision 2026-12-07). The 'test' label
 * is a Studio label (m68, eps.project_labels). */

interface FolderItem { id: string; name: string; client_name: string | null; can_edit: boolean;
  folder: { archived: boolean; row_version: number }; labels?: string[] }

/** One project's folder, archived or not (m68 list option project_id). Null when the project is not visible. */
export async function projectFolder(ctx: JourneyContext, projectId: string): Promise<FolderItem | null> {
  const rows = (await ctx.call<FolderItem[]>('list_project_folders', { project_id: projectId, limit: 1 })).data;
  return rows.find(row => row.id === projectId) ?? null;
}

function editable(item: FolderItem | null, projectId: string, doing: string): FolderItem {
  if (!item) throw new DomainError('RESOURCE_NOT_FOUND', 'No project with that id is visible to you. Check the id with find_project (archived: true lists archived ones).', 404, { project_id: projectId });
  if (!item.can_edit) throw new DomainError('CAPABILITY_REQUIRED', `Nothing was changed: you can see "${item.name}" but cannot change it, so you cannot ${doing}.`, 403,
    { capability: 'projects.write', project_id: projectId });
  return item;
}

const shown = (item: FolderItem) => ({ id: item.id, name: item.name, client: item.client_name ?? 'Not provided', archived: item.folder.archived, labels: item.labels ?? [] });

/** Archive a project (it leaves Projects and find_project for everyone, ready to restore) or restore it. */
export async function archiveProject(ctx: JourneyContext, projectId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  for (const name of Object.keys(body)) if (name !== 'restore') invalid('archive_project takes only restore (true to bring an archived project back).');
  if (body.restore !== undefined && typeof body.restore !== 'boolean') invalid('restore is true or false.');
  const restore = body.restore === true;
  await ctx.require?.(['list_project_folders', 'update_project_folder']);
  const item = editable(await projectFolder(ctx, projectId), projectId, restore ? 'restore it' : 'archive it');
  const next_actions: NextAction[] = [];
  if (item.folder.archived === !restore) {
    return { summary: `"${item.name}" is already ${restore ? 'in Projects' : 'archived'}. Nothing was changed.`, status: 'unchanged', project: shown(item), next_actions };
  }
  const saved = (await ctx.call<FolderItem>('update_project_folder', { project_id: projectId, idempotency_key: stepKey(key, 'folder', restore ? 'restore' : 'archive'),
    body: { row_version: item.folder.row_version, archived: !restore } })).data;
  if (!restore) next_actions.push({ tool: 'archive_project', arguments: { project_id: projectId, body: { restore: true } }, why: 'Bring it back (send a new idempotency_key).' });
  return { summary: restore ? `"${saved.name}" is back in Projects.`
    : `"${saved.name}" is archived: it left Projects and find_project for everyone. Its casting and presentations are kept; restore it any time.`,
  status: restore ? 'restored' : 'archived', project: shown(saved), next_actions };
}

/** Add or take off the 'test' label (a trial or rehearsal project). find_project can list only labelled projects. */
export async function labelProject(ctx: JourneyContext, projectId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  for (const name of Object.keys(body)) if (name !== 'label' && name !== 'on') invalid('label_project takes label (test) and on (false to take the label off).');
  const label = body.label ?? 'test';
  if (label !== 'test') invalid('The only project label is test.');
  if (body.on !== undefined && typeof body.on !== 'boolean') invalid('on is true or false.');
  const on = body.on !== false;
  await ctx.require?.(['list_project_folders', 'set_project_label']);
  const item = editable(await projectFolder(ctx, projectId), projectId, on ? 'label it' : 'take its label off');
  const next_actions: NextAction[] = [];
  if ((item.labels ?? []).includes(label) === on) {
    return { summary: `"${item.name}" ${on ? 'is already' : 'is not'} labelled test. Nothing was changed.`, status: 'unchanged', project: shown(item), next_actions };
  }
  const saved = (await ctx.call<FolderItem>('set_project_label', { project_id: projectId, idempotency_key: stepKey(key, 'label', label, on ? 'on' : 'off'), body: { label, on } })).data;
  if (on && !saved.folder.archived) next_actions.push({ tool: 'archive_project', arguments: { project_id: projectId }, why: 'Archive the test project when it is no longer needed (send a new idempotency_key).' });
  return { summary: on ? `"${saved.name}" is labelled test.` : `"${saved.name}" is no longer labelled test.`, status: on ? 'labelled' : 'unlabelled', project: shown(saved), next_actions };
}

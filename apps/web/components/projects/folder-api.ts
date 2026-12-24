import type { FolderColor, FolderView, ProjectFolderItem, ProjectFolderPatch, ProjectGroup as DomainProjectGroup, ProjectGroupCreate, ProjectGroupPatch, ProjectLabelChange } from '@eps/domain';
import { api, ApiError, mutation, type Envelope, type Project } from '../api';
import type { FolderFilter, FolderSort } from '../access/access-api';

/* The Projects page's folder reads and writes (m42: GET /project-folders, PATCH /projects/{id}/folder,
   /project-groups). Before m42 is live the server answers FEATURE_NOT_IMPLEMENTED; the page then reads the plain
   project list (folders without papers or saved display) and turns the folder actions off. */

/** c25 adds the caller's own access (`access`), "hide for me" (`folder.hidden`) and group `can_manage`; absent before c25. */
export type FolderItem = ProjectFolderItem;
export type ProjectGroup = DomainProjectGroup;
export type FolderPatch = ProjectFolderPatch;
export type { FolderColor };
/** The version a folder write sends: the shared folder row's (c25) or the folder's own (before c25). */
export const folderVersion = (item: FolderItem) => item.folder.shared_row_version ?? item.folder.row_version;

export const FOLDER_PALETTE: readonly { key: FolderColor; name: string }[] = [
  { key: 'neutral', name: 'Grey' }, { key: 'green', name: 'Everyone green' }, { key: 'mint', name: 'Mint' }, { key: 'sky', name: 'Sky' },
  { key: 'violet', name: 'Violet' }, { key: 'rose', name: 'Rose' }, { key: 'amber', name: 'Amber' }, { key: 'ink', name: 'Ink' },
];

export function isFolderUnavailable(reason: unknown): boolean {
  // FEATURE_NOT_IMPLEMENTED: m42 is not applied. A 404 that is not "Group not found": a server without the route.
  return reason instanceof ApiError && (reason.code === 'FEATURE_NOT_IMPLEMENTED'
    || reason.status === 404 && (reason.code !== 'RESOURCE_NOT_FOUND' || /operation/iu.test(reason.message)));
}

/** A plain project as a folder with the default display (the fallback before m42). */
export function fallbackFolder(project: Project): FolderItem {
  return { ...project, presentation_type: project.presentation_type as FolderItem['presentation_type'],
    folder: { color_key: null, pinned: false, pinned_at: null, archived: false, archived_at: null, group_id: null, sort_key: null, row_version: 0 },
    workspace_updated_at: null, presentations: [], presentation_count: 0, matched_presentation_ids: [], labels: [] };
}

/** `filter` and `sort` are c25 (sent only to a server that has them). */
export interface FolderQuery { q?: string; view?: FolderView; groupId?: string | null; scope?: 'group' | 'all'; cursor?: string | null; limit?: number; filter?: FolderFilter; sort?: FolderSort }
export function folderQueryString({ q, view, groupId, scope, cursor, limit = 25, filter, sort }: FolderQuery): string {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (view && view !== 'active') params.set('view', view);
  if (groupId) params.set('group_id', groupId);
  if (scope && scope !== 'group') params.set('scope', scope);
  if (filter) params.set('filter', filter);
  if (sort) params.set('sort', sort);
  if (cursor) params.set('cursor', cursor);
  params.set('limit', String(limit));
  return params.toString();
}

export function listFolders(query: FolderQuery, signal?: AbortSignal): Promise<Envelope<FolderItem[]>> {
  return api<FolderItem[]>(`/api/v1/project-folders?${folderQueryString(query)}`, { signal });
}
/** Before m42: the plain list, shaped as folders. Archived and grouped views are empty there. */
export async function listFoldersFallback(query: FolderQuery, signal?: AbortSignal): Promise<Envelope<FolderItem[]>> {
  if (query.view === 'archived' || query.groupId) return { request_id: '', data: [], page: { next_cursor: null } };
  const params = new URLSearchParams({ q: query.q ?? '', limit: String(query.limit ?? 25) }); if (query.cursor) params.set('cursor', query.cursor);
  const page = await api<Project[]>(`/api/v1/projects?${params}`, { signal });
  return { ...page, data: page.data.map(fallbackFolder) };
}
export async function updateFolder(projectId: string, patch: FolderPatch): Promise<FolderItem> {
  return (await api<FolderItem>(`/api/v1/projects/${encodeURIComponent(projectId)}/folder`, mutation('PATCH', patch))).data;
}
/** m68: add or take off the Studio 'test' label. */
export async function setProjectLabel(projectId: string, change: ProjectLabelChange): Promise<FolderItem> {
  return (await api<FolderItem>(`/api/v1/projects/${encodeURIComponent(projectId)}/labels`, mutation('POST', change))).data;
}
export const isTestProject = (item: Pick<FolderItem, 'labels'>) => (item.labels ?? []).includes('test');
export async function listGroups(view: FolderView = 'active', signal?: AbortSignal): Promise<ProjectGroup[]> {
  return (await api<ProjectGroup[]>(`/api/v1/project-groups${view === 'archived' ? '?view=archived' : ''}`, { signal })).data;
}
export async function createGroup(input: ProjectGroupCreate): Promise<ProjectGroup> {
  return (await api<ProjectGroup>('/api/v1/project-groups', mutation('POST', input))).data;
}
export async function updateGroup(groupId: string, patch: ProjectGroupPatch): Promise<ProjectGroup> {
  return (await api<ProjectGroup>(`/api/v1/project-groups/${encodeURIComponent(groupId)}`, mutation('PATCH', patch))).data;
}

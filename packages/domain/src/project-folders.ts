import { DomainError, type Actor, type ListOptions, type MutationContext, type Page, type Project } from './types.ts';

/* Project folders (cycle 11, m42; owner decision 2026-12-05). The Projects page shows every project as a folder whose
   papers are its saved presentations: colour, pin, Studio archive (restorable, never a delete), group folders and order.
   The canonical project and client records are never changed by these operations.
   c25 (c25b): colour, pin, order and "hide for me" are personal; archive and group placement are shared (archive for the
   owner or an admin only). Lists take filter (all | mine | shared | hidden) and sort. */

export const FOLDER_COLORS = ['neutral', 'green', 'mint', 'sky', 'violet', 'rose', 'amber', 'ink'] as const;
export type FolderColor = typeof FOLDER_COLORS[number];
export const FOLDER_PAPER_LIMIT = 6;

export interface ProjectFolderState {
  /** null = the default look (neutral; the last opened project shows green). */
  color_key: FolderColor | null;
  pinned: boolean; pinned_at: string | null;
  archived: boolean; archived_at: string | null;
  /** null = top level (also when the folder's group was archived). */
  group_id: string | null;
  sort_key: number | null;
  /** The shared folder row's version (archive and group placement); 0 before the folder's first save. c25: colour,
   * pin, order and hidden are personal and do not move it. */
  row_version: number;
  /** c25: hidden for me ("Hide for me"); hidden folders are listed only with filter=hidden. */
  hidden?: boolean;
  /** c25: the shared folder row's version (same value as row_version), sent with archived or group_id changes. */
  shared_row_version?: number;
}
/** c25: the caller's own access to a project folder. */
export interface ProjectFolderAccess {
  /** null when the caller has no membership row (never for a listed project). */
  role: 'viewer' | 'editor' | 'manager' | null;
  /** How the caller holds it: creator, invitation, folder, admin (an admin's hidden access), legacy ... */
  source: string | null;
  is_owner: boolean;
  owner: { principal_id: string; name: string | null } | null;
  /** Owner, manager or admin: invite, change roles, move in or out of a group. */
  can_manage: boolean;
  /** Owner or admin: archive or restore for everyone (others hide it for themselves). */
  can_archive: boolean;
}
/** A paper: one saved presentation series of the project's casting workspace. */
export interface FolderPresentation {
  id: string; title: string; output_type: 'selection' | 'shortlist' | 'final';
  latest_ready_version_id: string | null; latest_ready_version_no: number | null; updated_at: string;
}
export interface ProjectFolderItem extends Project {
  folder: ProjectFolderState;
  workspace_updated_at: string | null;
  /** Up to six, search matches first, then newest. */
  presentations: FolderPresentation[];
  presentation_count: number;
  /** Series whose title matches the search (empty without a search). */
  matched_presentation_ids: string[];
  /** m68: Studio labels of the project (only 'test' today). Empty before m68 is live. */
  labels: ProjectLabel[];
  /** c25: the caller's own access (absent before c25b is live). */
  access?: ProjectFolderAccess;
}
/** m68: Studio project labels. 'test' marks a trial or rehearsal project; it never changes the central project. */
export const PROJECT_LABELS = ['test'] as const;
export type ProjectLabel = typeof PROJECT_LABELS[number];
export const isProjectLabel = (value: unknown): value is ProjectLabel => PROJECT_LABELS.includes(value as ProjectLabel);
export interface ProjectLabelChange { label: ProjectLabel; on: boolean }
export interface ProjectGroup {
  id: string; name: string; color_key: FolderColor; sort_key: number | null;
  archived: boolean; archived_at: string | null; row_version: number; updated_at: string;
  project_count: number;
  /** Up to six project names in folder order: the group folder's papers. */
  projects: { id: string; name: string }[];
  /** c25: the caller may rename, archive (ungroup), restore or invite to this group (absent before c25b is live). */
  can_manage?: boolean;
}
export type FolderView = 'active' | 'archived';
/** c25: all (default: not hidden) | mine (I own) | shared (not mine, not admin-only) | hidden (hidden for me). */
export const FOLDER_FILTERS = ['all', 'mine', 'shared', 'hidden'] as const;
export type FolderFilter = typeof FOLDER_FILTERS[number];
/** c25: manual (default: my own order) | last_edited | created | name | client. Pinned first in every sort. */
export const FOLDER_SORTS = ['manual', 'last_edited', 'created', 'name', 'client'] as const;
export type FolderSort = typeof FOLDER_SORTS[number];
export interface ProjectFolderListOptions extends Pick<ListOptions, 'q' | 'cursor' | 'limit'> {
  view?: FolderView;
  /** Omitted or null = top level. */
  group_id?: string | null;
  /** 'all' searches every place (top level and every group). */
  scope?: 'group' | 'all';
  /** m68: only projects with this label. */
  label?: ProjectLabel;
  /** m68: that one project's folder, archived or not (view, scope and group are ignored). */
  project_id?: string;
  /** c25: whose projects. */
  filter?: FolderFilter;
  /** c25: the order. */
  sort?: FolderSort;
}
/** row_version is always sent (the shared folder row's); c25 checks it only when archived or group_id is sent. color_key,
 * pinned, hidden and before_id/after_id are the caller's own. */
export interface ProjectFolderPatch {
  row_version: number;
  color_key?: FolderColor | null;
  pinned?: boolean;
  /** c25: hide for me (true) or show again (false). */
  hidden?: boolean;
  archived?: boolean;
  group_id?: string | null;
  before_id?: string;
  after_id?: string;
}
export interface ProjectGroupCreate { name: string; color_key?: FolderColor }
export interface ProjectGroupPatch { row_version: number; name?: string; color_key?: FolderColor; archived?: boolean; before_id?: string; after_id?: string }

export interface ProjectFolderOperations {
  listProjectFolders(actor: Actor, options?: ProjectFolderListOptions): Promise<{ data: ProjectFolderItem[]; page: Page }>;
  updateProjectFolder(actor: Actor, projectId: string, input: ProjectFolderPatch, context?: MutationContext): Promise<ProjectFolderItem>;
  listProjectGroups(actor: Actor, view?: FolderView): Promise<{ data: ProjectGroup[]; page: Page }>;
  createProjectGroup(actor: Actor, input: ProjectGroupCreate, context?: MutationContext): Promise<ProjectGroup>;
  updateProjectGroup(actor: Actor, groupId: string, input: ProjectGroupPatch, context?: MutationContext): Promise<ProjectGroup>;
  /** m68: add or take off a Studio label ('test'). Optional: compositions before m68 answer FEATURE_NOT_IMPLEMENTED. */
  setProjectLabel?(actor: Actor, projectId: string, input: ProjectLabelChange, context?: MutationContext): Promise<ProjectFolderItem>;
}

function invalid(message = 'Folder changes do not match the operation contract.'): never { throw new DomainError('INVALID_REQUEST', message, 400); }
function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200;
export const isFolderColor = (value: unknown): value is FolderColor => FOLDER_COLORS.includes(value as FolderColor);
function keysOnly(value: Record<string, unknown>, keys: string[]) { if (Object.keys(value).some(key => !keys.includes(key))) invalid(); }
function place(value: Record<string, unknown>, self: string | undefined): Pick<ProjectFolderPatch, 'before_id' | 'after_id'> {
  if (Object.hasOwn(value, 'before_id') && Object.hasOwn(value, 'after_id')) invalid('Give before_id or after_id, not both.');
  for (const key of ['before_id', 'after_id'] as const) if (Object.hasOwn(value, key)) {
    if (!isId(value[key])) invalid('Name the folder to move next to.');
    if (self !== undefined && value[key] === self) invalid('A folder cannot move next to itself.');
    return { [key]: value[key] as string };
  }
  return {};
}
function groupName(value: unknown): string {
  if (typeof value !== 'string') invalid('Name the group (1 to 120 characters).');
  const name = value.trim();
  // eslint-disable-next-line no-control-regex
  if (name.length < 1 || name.length > 120 || /[\u0000-\u001f\u007f]/u.test(value)) invalid('Name the group (1 to 120 characters).');
  return name;
}

export function parseProjectFolderPatch(value: unknown, projectId?: string): ProjectFolderPatch {
  if (!plain(value)) invalid();
  keysOnly(value, ['row_version', 'color_key', 'pinned', 'hidden', 'archived', 'group_id', 'before_id', 'after_id']);
  if (!Number.isSafeInteger(value.row_version) || (value.row_version as number) < 0) invalid('Provide the folder row_version you read (0 before the first save).');
  if (Object.keys(value).length < 2) invalid('Say what changed.');
  const patch: ProjectFolderPatch = { row_version: value.row_version as number };
  if (Object.hasOwn(value, 'color_key')) { if (value.color_key !== null && !isFolderColor(value.color_key)) invalid('Choose a colour from the folder palette.'); patch.color_key = value.color_key as FolderColor | null; }
  for (const key of ['pinned', 'hidden', 'archived'] as const) if (Object.hasOwn(value, key)) { if (typeof value[key] !== 'boolean') invalid('Use true or false.'); patch[key] = value[key] as boolean; }
  if (Object.hasOwn(value, 'group_id')) { if (value.group_id !== null && !isId(value.group_id)) invalid('The group identifier is invalid.'); patch.group_id = value.group_id as string | null; }
  return { ...patch, ...place(value, projectId) };
}

export function parseProjectLabelChange(value: unknown): ProjectLabelChange {
  if (!plain(value)) invalid();
  keysOnly(value, ['label', 'on']);
  if (!isProjectLabel(value.label)) invalid('The only project label is test.');
  if (typeof value.on !== 'boolean') invalid('Say on: true to add the label or false to take it off.');
  return { label: value.label, on: value.on };
}

export function parseProjectGroupCreate(value: unknown): ProjectGroupCreate {
  if (!plain(value)) invalid();
  keysOnly(value, ['name', 'color_key']);
  const create: ProjectGroupCreate = { name: groupName(value.name) };
  if (Object.hasOwn(value, 'color_key')) { if (!isFolderColor(value.color_key)) invalid('Choose a colour from the folder palette.'); create.color_key = value.color_key; }
  return create;
}

export function parseProjectGroupPatch(value: unknown, groupId?: string): ProjectGroupPatch {
  if (!plain(value)) invalid();
  keysOnly(value, ['row_version', 'name', 'color_key', 'archived', 'before_id', 'after_id']);
  if (!Number.isSafeInteger(value.row_version) || (value.row_version as number) < 1) invalid('Provide the group row_version you read.');
  if (Object.keys(value).length < 2) invalid('Say what changed.');
  const patch: ProjectGroupPatch = { row_version: value.row_version as number };
  if (Object.hasOwn(value, 'name')) patch.name = groupName(value.name);
  if (Object.hasOwn(value, 'color_key')) { if (!isFolderColor(value.color_key)) invalid('Choose a colour from the folder palette.'); patch.color_key = value.color_key; }
  if (Object.hasOwn(value, 'archived')) { if (typeof value.archived !== 'boolean') invalid('Use true or false.'); patch.archived = value.archived; }
  return { ...patch, ...place(value, groupId) };
}

/** Query string of GET /project-folders. Unknown parameters are refused. */
export function parseProjectFolderQuery(params: URLSearchParams): ProjectFolderListOptions {
  const allowed = ['q', 'view', 'group_id', 'scope', 'cursor', 'limit', 'label', 'project_id', 'filter', 'sort'];
  for (const key of params.keys()) if (!allowed.includes(key) || params.getAll(key).length > 1) invalid('Unexpected or repeated query parameter.');
  const options: ProjectFolderListOptions = {};
  const q = params.get('q'); if (q !== null) { if (q.length > 500) invalid('Invalid search.'); options.q = q; }
  const view = params.get('view'); if (view !== null) { if (view !== 'active' && view !== 'archived') invalid('View is active or archived.'); options.view = view; }
  const scope = params.get('scope'); if (scope !== null) { if (scope !== 'group' && scope !== 'all') invalid('Scope is group or all.'); options.scope = scope; }
  const group = params.get('group_id'); if (group !== null && group !== '') { if (!isId(group)) invalid('The group identifier is invalid.'); options.group_id = group; }
  const cursor = params.get('cursor'); if (cursor !== null && cursor !== '') { if (!/^[1-9][0-9]{0,5}$/u.test(cursor)) invalid('Invalid cursor.'); options.cursor = cursor; }
  const limit = params.get('limit'); if (limit !== null) { if (!/^[1-9][0-9]{0,2}$/u.test(limit) || Number(limit) > 100) invalid('Invalid page size.'); options.limit = Number(limit); }
  const label = params.get('label'); if (label !== null && label !== '') { if (!isProjectLabel(label)) invalid('The only project label is test.'); options.label = label; }
  const project = params.get('project_id'); if (project !== null && project !== '') { if (!isId(project)) invalid('The project identifier is invalid.'); options.project_id = project; }
  const filter = params.get('filter'); if (filter !== null && filter !== '') { if (!FOLDER_FILTERS.includes(filter as FolderFilter)) invalid('Filter is all, mine, shared or hidden.'); options.filter = filter as FolderFilter; }
  const sort = params.get('sort'); if (sort !== null && sort !== '') { if (!FOLDER_SORTS.includes(sort as FolderSort)) invalid('Sort is manual, last_edited, created, name or client.'); options.sort = sort as FolderSort; }
  return options;
}
export function parseFolderView(params: URLSearchParams): FolderView {
  for (const key of params.keys()) if (key !== 'view' || params.getAll(key).length > 1) invalid('Unexpected or repeated query parameter.');
  const view = params.get('view') ?? 'active';
  if (view !== 'active' && view !== 'archived') invalid('View is active or archived.');
  return view;
}

/* Strict projections of central responses. */
function bad(): never { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Project folders did not match their published contract.', 503); }
function exact(value: unknown, keys: string[]): Record<string, unknown> {
  if (!plain(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) bad();
  return value as Record<string, unknown>;
}
const stamp = (value: unknown): string => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : bad();
const maybeStamp = (value: unknown): string | null => value === null ? null : stamp(value);
const count = (value: unknown): number => Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : bad();
const maybeCount = (value: unknown): number | null => value === null ? null : count(value);
const idOut = (value: unknown): string => isId(value) ? value : bad();
const flag = (value: unknown): boolean => typeof value === 'boolean' ? value : bad();

/** True when a folder change touches the shared folder row (archive or group placement): its row_version is checked
 * and moves on. Colour, pin, hide and order are personal (c25) and leave it as it is. */
export function isSharedFolderChange(patch: Pick<ProjectFolderPatch, 'archived' | 'group_id'>): boolean {
  return patch.archived !== undefined || patch.group_id !== undefined;
}
/** True when a group change touches the shared group row (name or archive). Colour and order are personal (c25). */
export function isSharedGroupChange(patch: Pick<ProjectGroupPatch, 'name' | 'archived'>): boolean {
  return patch.name !== undefined || patch.archived !== undefined;
}
const FOLDER_STATE_KEYS = ['color_key', 'pinned', 'pinned_at', 'archived', 'archived_at', 'group_id', 'sort_key', 'row_version'];
export function projectFolderStateDto(value: unknown): ProjectFolderState {
  // c25 adds hidden and shared_row_version (both or neither).
  const c25 = plain(value) && (Object.hasOwn(value, 'hidden') || Object.hasOwn(value, 'shared_row_version'));
  const row = exact(value, c25 ? [...FOLDER_STATE_KEYS, 'hidden', 'shared_row_version'] : FOLDER_STATE_KEYS);
  if (row.color_key !== null && !isFolderColor(row.color_key)) bad();
  const state: ProjectFolderState = { color_key: row.color_key as FolderColor | null, pinned: flag(row.pinned), pinned_at: maybeStamp(row.pinned_at),
    archived: flag(row.archived), archived_at: maybeStamp(row.archived_at), group_id: row.group_id === null ? null : idOut(row.group_id),
    sort_key: maybeCount(row.sort_key), row_version: count(row.row_version),
    ...(c25 ? { hidden: flag(row.hidden), shared_row_version: count(row.shared_row_version) } : {}) };
  if (state.pinned !== (state.pinned_at !== null) || state.archived !== (state.archived_at !== null)) bad();
  return state;
}
const ACCESS_ROLES = ['viewer', 'editor', 'manager'];
/** c25: the caller's own access on a project folder. */
export function projectFolderAccessDto(value: unknown): ProjectFolderAccess {
  const row = exact(value, ['role', 'source', 'is_owner', 'owner', 'can_manage', 'can_archive']);
  if (row.role !== null && !ACCESS_ROLES.includes(row.role as string)) bad();
  if (row.source !== null && (typeof row.source !== 'string' || !/^[a-z_]{1,40}$/u.test(row.source))) bad();
  let owner: ProjectFolderAccess['owner'] = null;
  if (row.owner !== null) {
    const o = exact(row.owner, ['principal_id', 'name']);
    if (o.name !== null && typeof o.name !== 'string') bad();
    owner = { principal_id: idOut(o.principal_id), name: o.name as string | null };
  }
  return { role: row.role as ProjectFolderAccess['role'], source: row.source as string | null, is_owner: flag(row.is_owner), owner,
    can_manage: flag(row.can_manage), can_archive: flag(row.can_archive) };
}
export function folderPresentationDto(value: unknown): FolderPresentation {
  const row = exact(value, ['id', 'title', 'output_type', 'latest_ready_version_id', 'latest_ready_version_no', 'updated_at']);
  if (typeof row.title !== 'string' || !['selection', 'shortlist', 'final'].includes(row.output_type as string)) bad();
  const ready = row.latest_ready_version_id === null ? null : idOut(row.latest_ready_version_id);
  const number = row.latest_ready_version_no === null ? null : count(row.latest_ready_version_no);
  if ((ready === null) !== (number === null)) bad();
  return { id: idOut(row.id), title: row.title as string, output_type: row.output_type as FolderPresentation['output_type'],
    latest_ready_version_id: ready, latest_ready_version_no: number, updated_at: stamp(row.updated_at) };
}
/** `project` validates the canonical project part (central passes its strict projectDto). */
export function projectFolderItemDto(value: unknown, project: (value: unknown) => Project): ProjectFolderItem {
  if (!plain(value)) bad();
  const { folder, workspace_updated_at, presentations, presentation_count, matched_presentation_ids, labels, access, ...rest } = value as Record<string, unknown>;
  // m68 adds labels; before it is live the key is absent (no labels).
  if (labels !== undefined && (!Array.isArray(labels) || labels.length > PROJECT_LABELS.length || !labels.every(isProjectLabel))) bad();
  for (const key of ['folder', 'workspace_updated_at', 'presentations', 'presentation_count', 'matched_presentation_ids']) if (!Object.hasOwn(value, key)) bad();
  if (!Array.isArray(presentations) || presentations.length > FOLDER_PAPER_LIMIT || !Array.isArray(matched_presentation_ids)) bad();
  const papers = (presentations as unknown[]).map(folderPresentationDto);
  const total = count(presentation_count); if (total < papers.length) bad();
  return { ...project(rest), folder: projectFolderStateDto(folder), workspace_updated_at: maybeStamp(workspace_updated_at), presentations: papers,
    presentation_count: total, matched_presentation_ids: (matched_presentation_ids as unknown[]).map(idOut), labels: [...((labels as ProjectLabel[] | undefined) ?? [])],
    // c25b adds the caller's own access.
    ...(Object.hasOwn(value, 'access') ? { access: projectFolderAccessDto(access) } : {}) };
}
const GROUP_KEYS = ['id', 'name', 'color_key', 'sort_key', 'archived', 'archived_at', 'row_version', 'updated_at', 'project_count', 'projects'];
export function projectGroupDto(value: unknown): ProjectGroup {
  // c25b adds can_manage.
  const c25 = plain(value) && Object.hasOwn(value, 'can_manage');
  const row = exact(value, c25 ? [...GROUP_KEYS, 'can_manage'] : GROUP_KEYS);
  if (typeof row.name !== 'string' || !row.name || !isFolderColor(row.color_key) || !Array.isArray(row.projects) || row.projects.length > FOLDER_PAPER_LIMIT) bad();
  const version = count(row.row_version); if (version < 1) bad();
  const group: ProjectGroup = { id: idOut(row.id), name: row.name as string, color_key: row.color_key as FolderColor, sort_key: maybeCount(row.sort_key),
    archived: flag(row.archived), archived_at: maybeStamp(row.archived_at), row_version: version, updated_at: stamp(row.updated_at),
    project_count: count(row.project_count),
    projects: (row.projects as unknown[]).map(item => { const p = exact(item, ['id', 'name']); if (typeof p.name !== 'string') bad(); return { id: idOut(p.id), name: p.name as string }; }),
    ...(c25 ? { can_manage: flag(row.can_manage) } : {}) };
  if (group.archived !== (group.archived_at !== null) || group.project_count < group.projects.length) bad();
  return group;
}

/* Client-side search highlighting (pure; the server already chose which folders match). */
export type FolderSearchState = 'none' | 'match' | 'dim';
export interface FolderSearchResult { state: FolderSearchState; papers: ReadonlySet<string>; /** The name or client matched, not only a paper. */ byName: boolean }
const NONE: FolderSearchResult = Object.freeze({ state: 'none', papers: new Set<string>(), byName: false }) as FolderSearchResult;
export function folderSearchTerm(input: string): string { return input.trim().toLocaleLowerCase(); }
/**
 * Decides how one folder looks while a search runs. `matches` is the server's match set (project id → matched paper
 * ids) for the current term, or null while no search is active. Paper titles are also checked locally, so a folder's
 * papers light up the moment its server match arrives.
 */
export function folderSearchState(project: Pick<ProjectFolderItem, 'id' | 'name' | 'client_name' | 'presentations'>, term: string,
  matches: ReadonlyMap<string, readonly string[]> | null): FolderSearchResult {
  const needle = folderSearchTerm(term);
  if (!needle || !matches) return NONE;
  const server = matches.get(project.id);
  if (!server) return { state: 'dim', papers: new Set(), byName: false };
  const papers = new Set(server);
  for (const paper of project.presentations) if (paper.title.toLocaleLowerCase().includes(needle)) papers.add(paper.id);
  const byName = `${project.name} ${project.client_name ?? ''}`.toLocaleLowerCase().includes(needle);
  return { state: 'match', papers, byName };
}
export function groupSearchState(group: Pick<ProjectGroup, 'id' | 'name' | 'projects'>, term: string, matchedGroupIds: ReadonlySet<string> | null): FolderSearchState {
  const needle = folderSearchTerm(term);
  if (!needle || !matchedGroupIds) return 'none';
  return matchedGroupIds.has(group.id) || group.name.toLocaleLowerCase().includes(needle) ? 'match' : 'dim';
}

/* Fixture (development) rules: the same as central SQL for the parts the synthetic adapter keeps. */
export const EMPTY_FOLDER: ProjectFolderState = Object.freeze({ color_key: null, pinned: false, pinned_at: null, archived: false, archived_at: null, group_id: null, sort_key: null, row_version: 0 }) as ProjectFolderState;
export function applyProjectFolderPatch(current: ProjectFolderState, patch: ProjectFolderPatch, at: string): ProjectFolderState {
  if (patch.row_version !== current.row_version) throw new DomainError('STALE_RESOURCE_VERSION', 'This folder changed. Reload and try again.', 409, { current_row_version: current.row_version });
  const pinned_at = patch.pinned === undefined ? current.pinned_at : patch.pinned ? current.pinned_at ?? at : null;
  const archived_at = patch.archived === undefined ? current.archived_at : patch.archived ? current.archived_at ?? at : null;
  const group_id = patch.group_id === undefined ? current.group_id : patch.group_id;
  return { color_key: patch.color_key === undefined ? current.color_key : patch.color_key, pinned: pinned_at !== null, pinned_at,
    archived: archived_at !== null, archived_at, group_id, sort_key: group_id !== current.group_id ? null : current.sort_key, row_version: current.row_version + 1,
    ...(patch.hidden !== undefined ? { hidden: patch.hidden } : current.hidden !== undefined ? { hidden: current.hidden } : {}) };
}
/** Folder order: pinned first, then saved order (unsorted last), then id. */
export function compareFolders(a: { id: string; folder: Pick<ProjectFolderState, 'pinned' | 'sort_key'> }, b: { id: string; folder: Pick<ProjectFolderState, 'pinned' | 'sort_key'> }): number {
  if (a.folder.pinned !== b.folder.pinned) return a.folder.pinned ? -1 : 1;
  if (a.folder.sort_key !== b.folder.sort_key) return a.folder.sort_key === null ? 1 : b.folder.sort_key === null ? -1 : a.folder.sort_key - b.folder.sort_key;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
/** Renumbers `ordered` (ids of one place, shown order, without the moved id) with `moved` placed next to `anchor`. */
export function reorderedKeys(ordered: readonly string[], moved: string, anchor: string, after: boolean): Map<string, number> {
  const list = ordered.filter(id => id !== moved);
  const at = list.indexOf(anchor);
  if (at < 0) invalid('Move a folder next to an active folder in the same place.');
  list.splice(at + (after ? 1 : 0), 0, moved);
  return new Map(list.map((id, index) => [id, (index + 1) * 1024]));
}

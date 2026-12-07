import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { applyProjectFolderPatch, compareFolders, DomainError, EMPTY_FOLDER, folderSearchTerm, parseProjectFolderPatch, parseProjectGroupCreate,
  parseProjectGroupPatch, parseProjectLabelChange, reorderedKeys, type Actor, type FolderView, type MutationContext, type Project, type ProjectFolderItem,
  type ProjectFolderOperations, type ProjectFolderState, type ProjectGroup, type ProjectLabel } from '@eps/domain';

type StoredGroup = Omit<ProjectGroup, 'project_count' | 'projects'>;
type FixtureFile = { folders: Record<string, ProjectFolderState>; groups: Record<string, StoredGroup>; replies: Record<string, { input: string; reply: unknown }>;
  /** m68: Studio labels per project. */
  labels?: Record<string, ProjectLabel[]> };
const REPLY_LIMIT = 200;
const key = (context?: MutationContext) => {
  const value = context?.idempotencyKey;
  if (typeof value !== 'string' || value.length < 16 || value.length > 200) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide a stable Idempotency-Key between 16 and 200 characters.', 400);
  return value;
};
export interface FolderFixtureSource { projects(actor: Actor): Promise<Project[]>; canWrite(actor: Actor): Promise<boolean> }

/** Development (synthetic records) only: folder and group state in one JSON file beside the fixture store. Projects
 * come from the fixture studio; the synthetic adapter has no saved presentations, so folders have no papers here. */
export function createFixtureProjectFolders(dataDir: string, source: FolderFixtureSource, now: () => Date = () => new Date()): ProjectFolderOperations {
  const projects = (actor: Actor) => source.projects(actor);
  const writer = async (actor: Actor) => { if (!await source.canWrite(actor)) throw new DomainError('CAPABILITY_REQUIRED', 'This action is not permitted.', 403); };
  const file = path.join(dataDir, 'project-folders.json');
  let queue: Promise<unknown> = Promise.resolve();
  async function load(): Promise<FixtureFile> {
    try { const value = JSON.parse(await readFile(file, 'utf8')) as FixtureFile; return { folders: value.folders ?? {}, groups: value.groups ?? {}, replies: value.replies ?? {}, labels: value.labels ?? {} }; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { folders: {}, groups: {}, replies: {}, labels: {} }; throw error; }
  }
  async function save(value: FixtureFile) {
    const keys = Object.keys(value.replies); for (const old of keys.slice(0, Math.max(0, keys.length - REPLY_LIMIT))) delete value.replies[old];
    await mkdir(dataDir, { recursive: true });
    const temporary = `${file}.${randomBytes(8).toString('hex')}.tmp`;
    await writeFile(temporary, JSON.stringify(value), 'utf8'); await rename(temporary, file);
  }
  function serial<T>(work: () => Promise<T>): Promise<T> { const next = queue.then(work, work); queue = next.catch(() => undefined); return next; }
  async function replayed<T>(actor: Actor, operation: string, input: unknown, context: MutationContext | undefined, work: (state: FixtureFile) => Promise<T> | T): Promise<T> {
    const idempotency = key(context);
    return serial(async () => {
      const state = await load(); const replyKey = `${actor.principal_id}:${operation}:${idempotency}`; const body = JSON.stringify(input);
      const replay = state.replies[replyKey];
      if (replay) { if (replay.input !== body) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'This key was used with different input.', 409); return replay.reply as T; }
      const reply = await work(state);
      state.replies[replyKey] = { input: body, reply }; await save(state);
      return reply;
    });
  }
  const effectiveGroup = (state: FixtureFile, folder: ProjectFolderState) => folder.group_id && state.groups[folder.group_id] && !state.groups[folder.group_id].archived ? folder.group_id : null;
  const item = (state: FixtureFile, project: Project): ProjectFolderItem => {
    const folder = state.folders[project.id] ?? EMPTY_FOLDER;
    return { ...project, folder: { ...folder, group_id: effectiveGroup(state, folder) }, workspace_updated_at: null, presentations: [], presentation_count: 0, matched_presentation_ids: [],
      labels: [...(state.labels?.[project.id] ?? [])] };
  };
  const groupDto = (state: FixtureFile, all: ProjectFolderItem[], group: StoredGroup): ProjectGroup => {
    const inside = all.filter(project => !project.folder.archived && project.folder.group_id === group.id).sort(compareFolders);
    return { ...group, project_count: inside.length, projects: inside.slice(0, 6).map(project => ({ id: project.id, name: project.name })) };
  };
  return {
    async listProjectFolders(actor, options = {}) {
      const state = await load(); const term = folderSearchTerm(options.q ?? ''); const view = options.view ?? 'active';
      if (options.group_id && (!state.groups[options.group_id] || state.groups[options.group_id].archived)) throw new DomainError('RESOURCE_NOT_FOUND', 'Group not found.', 404);
      const rows = (await projects(actor)).map(project => item(state, project))
        .filter(row => options.project_id ? row.id === options.project_id : row.folder.archived === (view === 'archived')
          && (options.scope === 'all' || view === 'archived' || row.folder.group_id === (options.group_id ?? null)))
        .filter(row => !options.label || row.labels.includes(options.label))
        .filter(row => !term || `${row.name} ${row.client_name ?? ''}`.toLocaleLowerCase().includes(term))
        .sort(compareFolders);
      const skip = Number(options.cursor ?? 0); const limit = options.limit ?? 25;
      return { data: rows.slice(skip, skip + limit), page: { next_cursor: rows.length > skip + limit ? String(skip + limit) : null } };
    },
    async updateProjectFolder(actor, projectId, input, context) {
      await writer(actor);
      const patch = parseProjectFolderPatch(input, projectId);
      return replayed(actor, 'folder', { projectId, patch }, context, async state => {
        const visible = await projects(actor); const project = visible.find(row => row.id === projectId);
        if (!project?.can_edit) throw new DomainError('RESOURCE_NOT_FOUND', 'Editable project not found.', 404);
        if (patch.group_id && (!state.groups[patch.group_id] || state.groups[patch.group_id].archived)) throw new DomainError('RESOURCE_NOT_FOUND', 'Group not found.', 404);
        const at = now().toISOString();
        const current = { ...(state.folders[projectId] ?? EMPTY_FOLDER) }; current.group_id = effectiveGroup(state, current);
        const next = applyProjectFolderPatch(current, patch, at);
        state.folders[projectId] = next;
        const anchor = patch.before_id ?? patch.after_id;
        if (anchor) {
          const place = visible.map(row => item(state, row)).filter(row => !row.folder.archived && row.folder.group_id === next.group_id);
          if (next.archived || !place.some(row => row.id === anchor)) throw new DomainError('INVALID_REQUEST', 'Move a folder next to an active folder in the same place.', 400);
          const keys = reorderedKeys(place.filter(row => row.id !== projectId).sort(compareFolders).map(row => row.id), projectId, anchor, Boolean(patch.after_id));
          for (const [id, sortKey] of keys) state.folders[id] = { ...(state.folders[id] ?? { ...EMPTY_FOLDER, row_version: 1 }), sort_key: sortKey };
        }
        return item(state, project);
      });
    },
    async listProjectGroups(actor, view: FolderView = 'active') {
      const state = await load(); const all = (await projects(actor)).map(project => item(state, project));
      const groups = Object.values(state.groups).filter(group => group.archived === (view === 'archived'))
        .sort((a, b) => (a.sort_key ?? Number.MAX_SAFE_INTEGER) - (b.sort_key ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
      return { data: groups.map(group => groupDto(state, all, group)), page: { next_cursor: null } };
    },
    async createProjectGroup(actor, input, context) {
      await writer(actor);
      const create = parseProjectGroupCreate(input);
      return replayed(actor, 'group.create', create, context, async state => {
        const at = now().toISOString(); const top = Math.max(0, ...Object.values(state.groups).filter(group => !group.archived).map(group => group.sort_key ?? 0));
        const group: StoredGroup = { id: randomUUID(), name: create.name, color_key: create.color_key ?? 'neutral', sort_key: top + 1024, archived: false, archived_at: null, row_version: 1, updated_at: at };
        state.groups[group.id] = group;
        return groupDto(state, (await projects(actor)).map(project => item(state, project)), group);
      });
    },
    async updateProjectGroup(actor, groupId, input, context) {
      await writer(actor);
      const patch = parseProjectGroupPatch(input, groupId);
      return replayed(actor, 'group.update', { groupId, patch }, context, async state => {
        const group = state.groups[groupId];
        if (!group) throw new DomainError('RESOURCE_NOT_FOUND', 'Group not found.', 404);
        if (group.row_version !== patch.row_version) throw new DomainError('STALE_RESOURCE_VERSION', 'This group changed. Reload and try again.', 409, { current_row_version: group.row_version });
        const at = now().toISOString(); const archiving = patch.archived === true && !group.archived;
        const next: StoredGroup = { ...group, name: patch.name ?? group.name, color_key: patch.color_key ?? group.color_key,
          archived: patch.archived ?? group.archived, archived_at: patch.archived === undefined ? group.archived_at : patch.archived ? group.archived_at ?? at : null,
          row_version: group.row_version + 1, updated_at: at };
        state.groups[groupId] = next;
        if (archiving) for (const [id, folder] of Object.entries(state.folders)) if (folder.group_id === groupId) state.folders[id] = { ...folder, group_id: null, sort_key: null };
        const anchor = patch.before_id ?? patch.after_id;
        if (anchor) {
          const active = Object.values(state.groups).filter(row => !row.archived && row.id !== groupId)
            .sort((a, b) => (a.sort_key ?? Number.MAX_SAFE_INTEGER) - (b.sort_key ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name));
          if (next.archived || !active.some(row => row.id === anchor)) throw new DomainError('INVALID_REQUEST', 'Move a group next to another active group.', 400);
          for (const [id, sortKey] of reorderedKeys(active.map(row => row.id), groupId, anchor, Boolean(patch.after_id))) state.groups[id] = { ...state.groups[id], sort_key: sortKey };
        }
        return groupDto(state, (await projects(actor)).map(project => item(state, project)), state.groups[groupId]);
      });
    },
    async setProjectLabel(actor, projectId, input, context) {
      await writer(actor);
      const change = parseProjectLabelChange(input);
      return replayed(actor, 'label', { projectId, change }, context, async state => {
        const project = (await projects(actor)).find(row => row.id === projectId);
        if (!project?.can_edit) throw new DomainError('RESOURCE_NOT_FOUND', 'Editable project not found.', 404);
        const labels = new Set(state.labels?.[projectId] ?? []);
        if (change.on) labels.add(change.label); else labels.delete(change.label);
        state.labels = { ...(state.labels ?? {}), [projectId]: [...labels].sort() };
        return item(state, project);
      });
    },
  };
}

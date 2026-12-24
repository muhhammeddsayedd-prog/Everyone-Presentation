import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor, type MutationContext } from '../../domain/src/types.ts';
import { isSharedFolderChange, isSharedGroupChange, parseProjectFolderPatch, parseProjectGroupCreate, parseProjectGroupPatch, parseProjectLabelChange,
  projectFolderItemDto, projectGroupDto, type ProjectFolderListOptions, type ProjectFolderOperations } from '../../domain/src/project-folders.ts';
import { verifyCentralUser } from './client.ts';
import { listDto, projectDto } from './dto.ts';
import { centralRpcError } from './errors.ts';

const invalid = (): never => { throw new DomainError('INVALID_REQUEST', 'Provide bounded resource identifiers.', 400); };
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200;
const folderItem = (value: unknown) => projectFolderItemDto(value, projectDto);

/** Verified-user RPCs for project folders (m42, owner eps_api_owner). Central SQL applies the same project visibility
 * as eps_list_projects; writes need projects.write (folder changes also write access to the project), an
 * Idempotency-Key and the row_version read (0 before a folder's first save). Before m42 is applied the RPCs are
 * missing and every call answers FEATURE_NOT_IMPLEMENTED, so the page falls back to the plain project list. */
export async function createCentralProjectFolders(client: SupabaseClient): Promise<ProjectFolderOperations> {
  const identity = await verifyCentralUser(client);
  function checkActor(actor: Actor) {
    if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'The folder actor does not match the verified session.', 403);
  }
  async function rpc(actor: Actor, name: string, args: Record<string, unknown>, context?: MutationContext): Promise<unknown> {
    checkActor(actor);
    try {
      let request = client.rpc(name, args);
      if (context?.requestId && /^[A-Za-z0-9._:-]{1,128}$/u.test(context.requestId)) request = request.setHeader('X-EPS-Request-ID', context.requestId);
      if (context?.clientType) {
        if (!['browser', 'api', 'mcp'].includes(context.clientType)) invalid();
        request = request.setHeader('X-EPS-Client-Type', context.clientType);
      }
      const { data, error } = await request;
      if (error) {
        if (error.code === 'PGRST202') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Project folders are not available yet. Projects are unchanged.', 503);
        throw centralRpcError(error);
      }
      return data as unknown;
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Project folders are temporarily unavailable.', 503, {}, true);
    }
  }
  function key(actor: Actor, resource: string | null, context: MutationContext | undefined): string {
    checkActor(actor);
    if (resource !== null && !isId(resource)) invalid();
    const value = context?.idempotencyKey;
    if (typeof value !== 'string' || value.trim().length < 16 || value.length > 200) {
      throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide a stable Idempotency-Key between 16 and 200 characters.', 400);
    }
    return value;
  }
  function options(input: ProjectFolderListOptions = {}): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (input.q !== undefined) out.q = input.q;
    if (input.view !== undefined) out.view = input.view;
    if (input.scope !== undefined) out.scope = input.scope;
    if (input.group_id) out.group_id = input.group_id;
    if (input.cursor) out.cursor = input.cursor;
    if (input.limit !== undefined) out.limit = input.limit;
    if (input.label) out.label = input.label;
    if (input.project_id) out.project_id = input.project_id;
    // c25b: whose projects and their order.
    if (input.filter) out.filter = input.filter;
    if (input.sort) out.sort = input.sort;
    return out;
  }
  return {
    async listProjectFolders(actor, input) {
      return listDto(await rpc(actor, 'eps_list_project_folders', { p_options: options(input) }), folderItem);
    },
    async updateProjectFolder(actor, projectId, input, context) {
      const idempotency = key(actor, projectId, context);
      const patch = parseProjectFolderPatch(input, projectId);
      const saved = folderItem(await rpc(actor, 'eps_update_project_folder', { p_project_id: projectId, p_input: patch, p_idempotency_key: idempotency }, context));
      // c25b: only archive and group placement move the shared row_version; colour, pin, hide and order are personal.
      // Before c25b every change moved it (a response without shared_row_version).
      const moves = isSharedFolderChange(patch) || saved.folder.shared_row_version === undefined;
      if (saved.id !== projectId || moves && saved.folder.row_version !== patch.row_version + 1) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The folder change was not acknowledged.', 503);
      return saved;
    },
    async listProjectGroups(actor, view = 'active') {
      return listDto(await rpc(actor, 'eps_list_project_groups', { p_options: { view } }), projectGroupDto);
    },
    async createProjectGroup(actor, input, context) {
      const idempotency = key(actor, null, context);
      return projectGroupDto(await rpc(actor, 'eps_create_project_group', { p_input: parseProjectGroupCreate(input), p_idempotency_key: idempotency }, context));
    },
    async updateProjectGroup(actor, groupId, input, context) {
      const idempotency = key(actor, groupId, context);
      const patch = parseProjectGroupPatch(input, groupId);
      const saved = projectGroupDto(await rpc(actor, 'eps_update_project_group', { p_group_id: groupId, p_input: patch, p_idempotency_key: idempotency }, context));
      // c25b: only name and archive move the group's row_version; colour and order are personal. Before c25b (a response
      // without can_manage) every change moved it.
      const moves = isSharedGroupChange(patch) || saved.can_manage === undefined;
      if (saved.id !== groupId || moves && saved.row_version !== patch.row_version + 1) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The group change was not acknowledged.', 503);
      return saved;
    },
    // m68: before it is live the RPC is missing (PGRST202) and this answers FEATURE_NOT_IMPLEMENTED.
    async setProjectLabel(actor, projectId, input, context) {
      const idempotency = key(actor, projectId, context);
      const change = parseProjectLabelChange(input);
      const saved = folderItem(await rpc(actor, 'eps_set_project_label', { p_project_id: projectId, p_input: change, p_idempotency_key: idempotency }, context));
      if (saved.id !== projectId || saved.labels.includes(change.label) !== change.on) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The label change was not acknowledged.', 503);
      return saved;
    },
  };
}

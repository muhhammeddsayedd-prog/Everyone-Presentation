import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor, type MutationContext } from '../../domain/src/types.ts';
import { copyListDto, parseCopyCreate, parseCopyPatch, parseCopySlotsSet, parseCopyUngroup, parseSlidesHiddenSet, slidesHiddenDto, type CopyOperations } from '../../domain/src/copies.ts';
import type { CopyCreated, CopyList } from '../../domain/src/copies-types.ts';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';

const copyErrors = new Map<string, { status: number; message: string }>([
  ['COPY_SLOTS_INVALID', { status: 409, message: 'A slot was removed or is not in this workspace. Reload the presentation and try again.' }],
]);
const invalid = (): never => { throw new DomainError('INVALID_REQUEST', 'Provide bounded resource identifiers.', 400); };
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200;

/** Verified-user RPCs for presentation copies (m41, owner eps_specs_owner). Every write requires an Idempotency-Key,
 * is fenced by the WORKSPACE row_version and answers with the full active copy list; central SQL rechecks scope,
 * slots and revisions in one transaction and marks the workspace draft as changed. */
export async function createCentralCopies(client: SupabaseClient): Promise<CopyOperations> {
  const identity = await verifyCentralUser(client);
  function checkActor(actor: Actor) {
    if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'The copy actor does not match the verified session.', 403);
  }
  async function rpc(actor: Actor, name: string, args: Record<string, unknown>, context?: MutationContext, feature = 'Copies are'): Promise<unknown> {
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
        if (error.code === 'PGRST202') throw new DomainError('FEATURE_NOT_IMPLEMENTED', `${feature} not available yet. Slides and casting are unchanged.`, 503);
        const known = error.code === 'P0001' ? copyErrors.get(error.message) : undefined;
        if (known) throw new DomainError(error.message, known.message, known.status);
        throw centralRpcError(error);
      }
      return data as unknown;
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Central copies are temporarily unavailable.', 503, {}, true);
    }
  }
  function key(actor: Actor, resource: string, context: MutationContext | undefined): string {
    checkActor(actor);
    if (!isId(resource)) invalid();
    const value = context?.idempotencyKey;
    if (typeof value !== 'string' || value.trim().length < 16 || value.length > 200) {
      throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide a stable Idempotency-Key between 16 and 200 characters.', 400);
    }
    return value;
  }
  /** The answer must belong to the workspace of the copy and acknowledge a newer workspace revision. */
  function acknowledged(list: CopyList, expected: number): CopyList {
    if (list.workspace_row_version <= expected) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Copies did not acknowledge the requested revision.', 503);
    return list;
  }
  return {
    async listCopies(actor, workspaceId) {
      checkActor(actor); if (!isId(workspaceId)) invalid();
      return copyListDto(await rpc(actor, 'eps_list_copies', { p_workspace_id: workspaceId }), workspaceId);
    },
    async createCopy(actor, workspaceId, input, context): Promise<CopyCreated> {
      const body = parseCopyCreate(input); const idempotencyKey = key(actor, workspaceId, context);
      const result = copyListDto(await rpc(actor, 'eps_create_copy', { p_workspace_id: workspaceId, p_input: body, p_idempotency_key: idempotencyKey }, context), workspaceId, true);
      acknowledged(result, body.row_version);
      return result;
    },
    async updateCopy(actor, copyId, patch, context) {
      const body = parseCopyPatch(patch); const idempotencyKey = key(actor, copyId, context);
      return acknowledged(copyListDto(await rpc(actor, 'eps_update_copy', { p_copy_id: copyId, p_input: body, p_idempotency_key: idempotencyKey }, context)), body.row_version);
    },
    async setCopySlots(actor, copyId, input, context) {
      const body = parseCopySlotsSet(input); const idempotencyKey = key(actor, copyId, context);
      return acknowledged(copyListDto(await rpc(actor, 'eps_set_copy_slots', { p_copy_id: copyId, p_input: body, p_idempotency_key: idempotencyKey }, context)), body.row_version);
    },
    async ungroupCopy(actor, copyId, input, context) {
      const body = parseCopyUngroup(input); const idempotencyKey = key(actor, copyId, context);
      return acknowledged(copyListDto(await rpc(actor, 'eps_ungroup_copy', { p_copy_id: copyId, p_input: body, p_idempotency_key: idempotencyKey }, context)), body.row_version);
    },
    async setSlidesHidden(actor, workspaceId, input, context) {
      const body = parseSlidesHiddenSet(input); const idempotencyKey = key(actor, workspaceId, context);
      const result = slidesHiddenDto(await rpc(actor, 'eps_set_slots_hidden', { p_workspace_id: workspaceId, p_input: body, p_idempotency_key: idempotencyKey }, context, 'Hiding slides is'), workspaceId, body);
      if (result.workspace_row_version <= body.row_version) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Hiding slides did not acknowledge the requested revision.', 503);
      return result;
    },
  };
}

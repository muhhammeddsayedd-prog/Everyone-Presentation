import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor, type MutationContext } from '../../domain/src/types.ts';
import { parseProjectAvailabilitySet, projectAvailabilityListDto, projectAvailabilityResultDto, type ProjectAvailabilityOperations } from '../../domain/src/project-availability.ts';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';

const invalid = (): never => { throw new DomainError('INVALID_REQUEST', 'Provide bounded resource identifiers.', 400); };
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200;

/** Verified-user RPCs for project availability (package K, migration wp_k, owner eps_review_owner). Writes require an
 * Idempotency-Key; central SQL rechecks the project, the people and write access in one transaction, and writes the
 * status onto the project's client links. */
export async function createCentralProjectAvailability(client: SupabaseClient): Promise<ProjectAvailabilityOperations> {
  const identity = await verifyCentralUser(client);
  function checkActor(actor: Actor) {
    if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'The availability actor does not match the verified session.', 403);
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
        if (error.code === 'PGRST202') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Availability is not available yet. Casting is unchanged.', 503);
        throw centralRpcError(error);
      }
      return data as unknown;
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Central availability is temporarily unavailable.', 503, {}, true);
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
  return {
    async listProjectAvailability(actor, workspaceId) {
      checkActor(actor); if (!isId(workspaceId)) invalid();
      return projectAvailabilityListDto(await rpc(actor, 'eps_list_project_availability', { p_workspace_id: workspaceId }), workspaceId);
    },
    async setProjectAvailability(actor, workspaceId, input, context) {
      const body = parseProjectAvailabilitySet(input); const idempotencyKey = key(actor, workspaceId, context);
      return projectAvailabilityResultDto(await rpc(actor, 'eps_set_project_availability', { p_workspace_id: workspaceId, p_input: body, p_idempotency_key: idempotencyKey }, context), workspaceId, body);
    },
  };
}

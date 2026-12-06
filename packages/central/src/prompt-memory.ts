import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor, type MutationContext } from '../../domain/src/types.ts';
import { parseCastingMutationContext } from '../../domain/src/casting.ts';
import { parsePromptMemoryPatch, promptMemoryDto, type PromptMemory, type PromptMemoryOperations } from '../../domain/src/prompt-memory.ts';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';

/** The acting user's own prompt memory (m52). Central SQL scopes every read and write to auth.uid(). */
export async function createCentralPromptMemory(client: SupabaseClient): Promise<PromptMemoryOperations> {
  const identity = await verifyCentralUser(client);
  function actorRequired(actor: Actor) { if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'Prompt suggestions belong to the verified session user.', 403); }
  async function rpc(actor: Actor, name: string, input: Record<string, unknown>, context?: MutationContext): Promise<PromptMemory> {
    actorRequired(actor);
    try {
      let query = client.rpc(name, input);
      if (context?.requestId) query = query.setHeader('X-EPS-Request-ID', context.requestId);
      if (context?.clientType) query = query.setHeader('X-EPS-Client-Type', context.clientType);
      const { data, error } = await query;
      if (error) throw centralRpcError(error);
      return promptMemoryDto(data);
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Prompt suggestions are temporarily unavailable.', 503, {}, true);
    }
  }
  return {
    getPromptMemory: actor => rpc(actor, 'eps_get_prompt_memory', {}),
    async updatePromptMemory(actor, input, context) {
      actorRequired(actor);
      const patch = parsePromptMemoryPatch(input);
      if (typeof context?.idempotencyKey !== 'string' || context.idempotencyKey.length < 16 || context.idempotencyKey.length > 200) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide a stable Idempotency-Key between 16 and 200 characters.', 400);
      const trace = parseCastingMutationContext(context);
      const saved = await rpc(actor, 'eps_update_prompt_memory', { p_input: patch, p_idempotency_key: trace.idempotencyKey }, trace);
      if (saved.row_version !== patch.row_version + 1) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Prompt suggestions did not acknowledge the requested revision.', 503);
      return saved;
    },
  };
}

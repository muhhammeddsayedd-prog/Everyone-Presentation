import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor, type MutationContext } from '../../domain/src/types.ts';
import { parseCastingMutationContext } from '../../domain/src/casting.ts';
import { displayPreferencesDto, parseDisplayPreferencesPatch, type DisplayPreferencesOperations } from '../../domain/src/user-preferences.ts';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';

/** The acting user's own display preferences (m57). Central SQL scopes every read and write to auth.uid(). */
export async function createCentralDisplayPreferences(client: SupabaseClient): Promise<DisplayPreferencesOperations> {
  const identity = await verifyCentralUser(client);
  function actorRequired(actor: Actor) { if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'Display preferences belong to the verified session user.', 403); }
  async function call(actor: Actor, name: string, input: Record<string, unknown>, context?: MutationContext): Promise<unknown> {
    actorRequired(actor);
    try {
      let query = client.rpc(name, input);
      if (context?.requestId) query = query.setHeader('X-EPS-Request-ID', context.requestId);
      if (context?.clientType) query = query.setHeader('X-EPS-Client-Type', context.clientType);
      const { data, error } = await query;
      if (error) throw centralRpcError(error);
      return data;
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Your display preferences are temporarily unavailable.', 503, {}, true);
    }
  }
  return {
    getDisplayPreferences: async actor => displayPreferencesDto(await call(actor, 'eps_get_my_display_preferences', {})),
    async updateDisplayPreferences(actor, input, context) {
      actorRequired(actor);
      const patch = parseDisplayPreferencesPatch(input);
      if (typeof context?.idempotencyKey !== 'string' || context.idempotencyKey.length < 16 || context.idempotencyKey.length > 200) {
        throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide a stable Idempotency-Key between 16 and 200 characters.', 400);
      }
      const trace = parseCastingMutationContext(context);
      const saved = displayPreferencesDto(await call(actor, 'eps_update_my_display_preferences', { p_input: patch, p_idempotency_key: trace.idempotencyKey }, trace));
      if (saved.row_version !== patch.row_version + 1) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Your display preferences did not acknowledge the requested revision.', 503);
      return saved;
    },
  };
}

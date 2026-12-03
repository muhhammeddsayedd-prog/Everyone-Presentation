import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor, type MutationContext } from '../../domain/src/types.ts';
import { parseCastingMutationContext } from '../../domain/src/casting.ts';
import { onboardingDto, parseOnboardingPatch, type Onboarding, type OnboardingOperations } from '../../domain/src/onboarding.ts';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';

/** The acting user's own guide progress (m40). Central SQL scopes every read and write to auth.uid(). */
export async function createCentralOnboarding(client: SupabaseClient): Promise<OnboardingOperations> {
  const identity = await verifyCentralUser(client);
  function actorRequired(actor: Actor) { if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'Guide progress belongs to the verified session user.', 403); }
  async function rpc(actor: Actor, name: string, input: Record<string, unknown>, context?: MutationContext): Promise<Onboarding> {
    actorRequired(actor);
    try {
      let query = client.rpc(name, input);
      if (context?.requestId) query = query.setHeader('X-EPS-Request-ID', context.requestId);
      if (context?.clientType) query = query.setHeader('X-EPS-Client-Type', context.clientType);
      const { data, error } = await query;
      if (error) throw centralRpcError(error);
      return onboardingDto(data);
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Guide progress is temporarily unavailable.', 503, {}, true);
    }
  }
  return {
    getOnboarding: actor => rpc(actor, 'eps_get_onboarding', {}),
    async updateOnboarding(actor, input, context) {
      actorRequired(actor);
      const patch = parseOnboardingPatch(input);
      if (typeof context?.idempotencyKey !== 'string' || context.idempotencyKey.length < 16 || context.idempotencyKey.length > 200) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide a stable Idempotency-Key between 16 and 200 characters.', 400);
      const trace = parseCastingMutationContext(context);
      const saved = await rpc(actor, 'eps_update_onboarding', { p_input: patch, p_idempotency_key: trace.idempotencyKey }, trace);
      if (saved.row_version !== patch.row_version + 1) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Guide progress did not acknowledge the requested revision.', 503);
      return saved;
    },
  };
}

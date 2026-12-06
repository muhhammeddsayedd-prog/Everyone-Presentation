import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor, type MutationContext } from '../../domain/src/types.ts';
import { parseCastingMutationContext } from '../../domain/src/casting.ts';
import { PROFILE_PHOTO_MAX_STORED_BYTES, parseUserProfilePatch, userProfileDto, type UserProfile, type UserProfileOperations } from '../../domain/src/user-profile.ts';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';

const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::\d{2})?)$/u;

/** The acting user's own profile (m51). Central SQL scopes every read and write to auth.uid(). */
export async function createCentralUserProfile(client: SupabaseClient): Promise<UserProfileOperations> {
  const identity = await verifyCentralUser(client);
  function actorRequired(actor: Actor) { if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'A profile belongs to the verified session user.', 403); }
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
      throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Your profile is temporarily unavailable.', 503, {}, true);
    }
  }
  function keyRequired(context?: MutationContext) {
    if (typeof context?.idempotencyKey !== 'string' || context.idempotencyKey.length < 16 || context.idempotencyKey.length > 200) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide a stable Idempotency-Key between 16 and 200 characters.', 400);
    return parseCastingMutationContext(context);
  }
  function acknowledged(saved: UserProfile, expected: number) {
    if (saved.row_version !== expected + 1) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Your profile did not acknowledge the requested revision.', 503);
    return saved;
  }
  return {
    getUserProfile: async actor => userProfileDto(await call(actor, 'eps_get_my_profile', {})),
    async updateUserProfile(actor, input, context) {
      actorRequired(actor);
      const patch = parseUserProfilePatch(input); const trace = keyRequired(context);
      return acknowledged(userProfileDto(await call(actor, 'eps_update_my_profile', { p_input: patch, p_idempotency_key: trace.idempotencyKey }, trace)), patch.row_version);
    },
    async setUserProfilePhoto(actor, input, context) {
      actorRequired(actor);
      const trace = keyRequired(context);
      if (!(input.image instanceof Uint8Array) || !input.image.length || input.image.length > PROFILE_PHOTO_MAX_STORED_BYTES) throw new DomainError('VALIDATION_FAILED', 'The processed profile photo is too large.', 400);
      const image = Buffer.from(input.image);
      const saved = userProfileDto(await call(actor, 'eps_set_my_profile_photo', { p_input: { row_version: input.row_version, image_sha256: createHash('sha256').update(image).digest('hex') },
        p_image_base64: image.toString('base64'), p_idempotency_key: trace.idempotencyKey }, trace));
      return acknowledged(saved, input.row_version);
    },
    async getUserProfilePhoto(actor) {
      const data = await call(actor, 'eps_get_my_profile_photo', {});
      if (data === null) return null;
      const row = data as Record<string, unknown>;
      if (!row || typeof row !== 'object' || typeof row.image_base64 !== 'string' || typeof row.photo_updated_at !== 'string' || !STAMP.test(row.photo_updated_at)) {
        throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The profile photo did not match its published contract.', 503);
      }
      // Postgres base64 output wraps lines; Buffer ignores the line breaks.
      const bytes = Uint8Array.from(Buffer.from(row.image_base64, 'base64'));
      if (!bytes.length || bytes.length > PROFILE_PHOTO_MAX_STORED_BYTES) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The profile photo did not match its published contract.', 503);
      return { bytes, photo_updated_at: row.photo_updated_at };
    },
  };
}

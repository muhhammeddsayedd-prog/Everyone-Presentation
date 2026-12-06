import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor } from '../../domain/src/types.ts';
import { PROFILE_PHOTO_MAX_STORED_BYTES } from '../../domain/src/user-profile.ts';
import { isPersonId, personProfileDto, projectTeamsDto, type ProjectTeamOperations } from '../../domain/src/project-teams.ts';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';

const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::\d{2})?)$/u;

/** Project teams and other people's profiles, view only (m53). Central SQL decides who may see whom. */
export async function createCentralProjectTeams(client: SupabaseClient): Promise<ProjectTeamOperations> {
  const identity = await verifyCentralUser(client);
  function actorRequired(actor: Actor) { if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'Teams are read as the verified session user.', 403); }
  async function call(actor: Actor, name: string, input: Record<string, unknown>): Promise<unknown> {
    actorRequired(actor);
    try {
      const { data, error } = await client.rpc(name, input);
      if (error) {
        if (error.code === 'PGRST202') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Project teams are not available yet.', 503);
        if (error.code === 'P0001' && error.message === 'PERSON_NOT_FOUND') throw new DomainError('PERSON_NOT_FOUND', 'This profile is not available.', 404);
        if (error.code === 'P0001' && error.message === 'INVALID_REQUEST') throw new DomainError('INVALID_REQUEST', 'Ask for the teams of 1 to 100 projects.', 400);
        throw centralRpcError(error);
      }
      return data;
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Project teams are temporarily unavailable.', 503, {}, true);
    }
  }
  function personId(value: string) { if (!isPersonId(value)) throw new DomainError('PERSON_NOT_FOUND', 'This profile is not available.', 404); return value; }
  return {
    async listProjectTeams(actor, projectIds) {
      return projectTeamsDto(await call(actor, 'eps_list_project_teams', { p_project_ids: [...projectIds] }), projectIds);
    },
    async getPersonProfile(actor, principalId) {
      return personProfileDto(await call(actor, 'eps_get_person_profile', { p_principal_id: personId(principalId) }), principalId);
    },
    async getPersonProfilePhoto(actor, principalId) {
      const data = await call(actor, 'eps_get_person_profile_photo', { p_principal_id: personId(principalId) });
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

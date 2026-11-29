import { DomainError, PROFILE_FIELDS, PROFILE_GROUPS, PROFILE_REGISTRY_VERSION, PROFILE_RULES, PROFILE_SIZE_SYSTEMS, PROFILE_SOURCES, type Actor, type MutationContext } from '@eps/domain';
import type { ProfileOperations } from './profile';
import { json, readJson } from './http';
import { validateContract } from './validation';

/** HTTP mapping for the m26 candidate profile; the same shared service backs UI, HTTP and MCP. Dispatch before the
 * generic /candidates routes so /candidates/{id}/profile is never treated as an unknown candidate path. */
export function isProfileRoute(s: string[]) {
  return s[0] === 'candidates' && s.length === 3 && s[2] === 'profile' || s[0] === 'candidate-profile-fields' && s.length === 1;
}
/** The field registry as published (appearance-backed fields carry their resolved closed values). */
export function profileFieldRegistry() {
  return { version: PROFILE_REGISTRY_VERSION, rules: [...PROFILE_RULES], sources: PROFILE_SOURCES.map(source => ({ ...source })), groups: PROFILE_GROUPS.map(group => ({ ...group })),
    size_systems: structuredClone(PROFILE_SIZE_SYSTEMS), fields: PROFILE_FIELDS.map(field => structuredClone(field)) };
}
export async function handleProfileRequest(request: Request, s: string[], actor: Actor, service: ProfileOperations, context: MutationContext & { requestId: string }) {
  if (!isProfileRoute(s) || s.some(part => !part || part.length > 200)) throw new DomainError('INVALID_REQUEST', 'Provide bounded resource identifiers.', 400);
  if (new URL(request.url).search) throw new DomainError('INVALID_REQUEST', 'This operation does not accept query parameters.', 400);
  const method = request.method;
  if (s[0] === 'candidate-profile-fields' && method === 'GET') return json(profileFieldRegistry(), context.requestId);
  if (s[0] === 'candidates' && method === 'GET') return json(await service.getCandidateProfile(actor, s[1]), context.requestId);
  if (s[0] === 'candidates' && method === 'PATCH') {
    const body = validateContract<unknown>('ProfileUpdate', await readJson(request));
    return json(await service.updateCandidateProfile(actor, s[1], body, context), context.requestId);
  }
  throw new DomainError('RESOURCE_NOT_FOUND', 'This profile operation is unavailable.', 404);
}

import { DomainError, type InvitationLookup, type MemberOperations } from '@eps/domain';
import { createCentralAccessScopes, createCentralInvitationLookup, createCentralMembers, createCentralScopeInvitationLookup, openSharedPresentation,
  readHasNoCapability } from '@eps/central';
import { lookupAnyInvitation, type AccessHandlers } from './access-http';
import { getCentralClient } from './central-client';
import { readRuntimeConfig } from './config';

/** Request-scoped acting-user adapter for project members and invitations (m47). Memberships live only in the central
 * business database, so the synthetic development adapter has none (same as casting and copies). */
export async function getMembersService(): Promise<MemberOperations> {
  const config = readRuntimeConfig();
  if (config.adapterMode !== 'supabase') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Project invitations require the central business connection.', 503);
  return createCentralMembers(await getCentralClient(), { applicationOrigin: config.baseUrl });
}
/** The accept page reads an invitation before sign-in, so this one does not require a verified user. */
export async function getInvitationLookup(): Promise<InvitationLookup> {
  if (readRuntimeConfig().adapterMode !== 'supabase') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Project invitations require the central business connection.', 503);
  const client = await getCentralClient(false);
  const project = createCentralInvitationLookup(client); const scope = createCentralScopeInvitationLookup(client);
  // One link format: the accept page previews a project, folder or presentation invitation alike (m69g).
  return { lookupInvitation: token => lookupAnyInvitation(token, project, scope) as ReturnType<InvitationLookup['lookupInvitation']> };
}

/** Folder and presentation invitations, shared presentations and the invite form's scopes (work package G, m69g). */
export async function getAccessHandlers(): Promise<AccessHandlers> {
  const config = readRuntimeConfig();
  if (config.adapterMode !== 'supabase') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Invitations require the central business connection.', 503);
  const client = await getCentralClient();
  return { scopes: await createCentralAccessScopes(client, { applicationOrigin: config.baseUrl }), members: await getMembersService(),
    openSharedPresentation: (actor, seriesId) => openSharedPresentation(client, actor, seriesId), origin: config.baseUrl };
}

/** True when the signed-in caller holds no capability at all (a presentation-only guest). */
export async function callerHasNoCapability(): Promise<boolean> {
  if (readRuntimeConfig().adapterMode !== 'supabase') return false;
  return readHasNoCapability(await getCentralClient());
}

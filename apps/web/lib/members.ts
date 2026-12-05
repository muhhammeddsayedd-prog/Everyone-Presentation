import { DomainError, type InvitationLookup, type MemberOperations } from '@eps/domain';
import { createCentralInvitationLookup, createCentralMembers } from '@eps/central';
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
  return createCentralInvitationLookup(await getCentralClient(false));
}

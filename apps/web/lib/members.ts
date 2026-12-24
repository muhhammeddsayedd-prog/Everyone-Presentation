import { DomainError, type Actor, type InvitationLookup, type MemberOperations, type PrivateAccessOperations } from '@eps/domain';
import { createCentralAccessScopes, createCentralInvitationLookup, createCentralMembers, createCentralPrivateAccess, createCentralScopeInvitationLookup,
  openSharedPresentation, readHasNoCapability } from '@eps/central';
import { lookupAnyInvitation, type AccessHandlers } from './access-http';
import { getCentralClient } from './central-client';
import { readRuntimeConfig } from './config';
import { withMemberMail, withPrivateAccessMail, withScopeMail, type InviteMailContext } from './invite-mail';
import { kickMailOutbox, sendInviteEmail } from './mail';
import { getStudio } from './studio';

/** c25: invite emails and the notice outbox (apps/web/lib/mail). The project name is read as the acting person. */
const mailContext: InviteMailContext = {
  mailer: { sendInviteEmail, kickMailOutbox },
  projectName: async (actor: Actor, projectId: string) => (await (await getStudio()).getProject(actor, projectId)).name,
};

/** Request-scoped acting-user adapter for project members and invitations (m47). Memberships live only in the central
 * business database, so the synthetic development adapter has none (same as casting and copies). */
export async function getMembersService(): Promise<MemberOperations> {
  const config = readRuntimeConfig();
  if (config.adapterMode !== 'supabase') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Project invitations require the central business connection.', 503);
  return withMemberMail(await createCentralMembers(await getCentralClient(), { applicationOrigin: config.baseUrl }), mailContext);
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
  return { scopes: withScopeMail(await createCentralAccessScopes(client, { applicationOrigin: config.baseUrl }), mailContext), members: await getMembersService(),
    openSharedPresentation: (actor, seriesId) => openSharedPresentation(client, actor, seriesId), origin: config.baseUrl };
}

/** c25 private projects: my access, ownership transfer, the bell, guest activity, the admin People page and creating a
 * project with its owner and people. Only in the central composition (memberships live only there). */
export async function getPrivateAccessService(): Promise<PrivateAccessOperations> {
  const config = readRuntimeConfig();
  if (config.adapterMode !== 'supabase') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Private project access requires the central business connection.', 503);
  const client = await getCentralClient();
  const members = await createCentralMembers(client, { applicationOrigin: config.baseUrl });
  return withPrivateAccessMail(await createCentralPrivateAccess(client, { applicationOrigin: config.baseUrl }), { ...mailContext,
    ownerName: async (actor, projectId) => (await members.listProjectMembers(actor, projectId)).owner?.name ?? null });
}

/** True when the signed-in caller holds no capability at all (a presentation-only guest). */
export async function callerHasNoCapability(): Promise<boolean> {
  if (readRuntimeConfig().adapterMode !== 'supabase') return false;
  return readHasNoCapability(await getCentralClient());
}

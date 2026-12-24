import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor, type MutationContext } from '../../domain/src/types.ts';
import { invitationAcceptedDto, invitationDto, invitationPreviewDto, inviteAnswerDto, isMemberId, myProjectAccessDto, parseInviteCreate, parseInviteToken,
  parseMemberPatch, parseMemberVersion, principalKindDto, projectMembersDto, withDefaultAccessEnd, type InvitationLookup, type MemberOperations } from '../../domain/src/members.ts';
import { inviteScopesDto, parseGrantScopeType, parseScopeId, parseScopeInviteCreate, scopeAccessDto, scopeInvitationAcceptedDto, scopeInvitationDto,
  scopeInvitationPreviewDto, scopeInviteAnswerDto, sharedPresentationsDto, type AccessScopeOperations, type ScopeInvitationLookup } from '../../domain/src/access-scopes.ts';
import { guestAccessDto } from '../../domain/src/guest.ts';
import type { GuestAccess } from '../../domain/src/guest-types.ts';
import { newReviewToken, reviewTokenDigest } from './review-credentials.ts';
import type { PrincipalKind } from '../../domain/src/members-types.ts';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';

/* Project members and invitations (m47, owner eps_member_owner). The raw invite token is generated here (32 random
   bytes, base64url), returned once inside the invite URL and never stored or logged; central SQL keeps only its sha256
   digest. Central SQL rechecks the manager/inviter rules, email match, single use and expiry in one transaction. */

/** Codes raised by the m47 RPCs, with their HTTP status. The SQL message (plain, user-facing) is shown when present. */
const MEMBER_ERRORS = new Map<string, { status: number; message: string }>([
  ['PROJECT_MANAGER_REQUIRED', { status: 403, message: 'Only a project manager can do this.' }],
  ['ALREADY_MEMBER', { status: 409, message: 'This person already has access to the project.' }],
  ['INVITATION_NOT_FOUND', { status: 404, message: 'This invitation link is not valid. Ask for a new one.' }],
  ['INVITATION_USED', { status: 409, message: 'This invitation link was already used.' }],
  ['INVITATION_REVOKED', { status: 410, message: 'This invitation was withdrawn. Ask for a new one.' }],
  ['INVITATION_EXPIRED', { status: 410, message: 'This invitation link has expired. Ask for a new one.' }],
  ['INVITATION_EMAIL_MISMATCH', { status: 403, message: 'This invitation is for a different email address.' }],
  ['INVITATION_CHANGE_FORBIDDEN', { status: 403, message: 'Only the person who sent the invitation or a project manager can change it.' }],
  ['MEMBER_SELF_CHANGE', { status: 403, message: 'Ask another project manager to change your own access.' }],
  ['MEMBER_EXPIRY_FORBIDDEN', { status: 403, message: 'Only the person who invited them or a project manager can change when access ends.' }],
  ['MEMBER_REVOKE_FORBIDDEN', { status: 403, message: 'Only the person who invited them or a project manager can remove access.' }],
  // Invite scopes (m69g).
  ['FOLDER_ACCESS_MANAGED', { status: 409, message: 'This person has access through a folder. Change or remove it on the folder.' }],
  ['PRESENTATION_NOT_SHAREABLE', { status: 409, message: 'Only a client-facing presentation can be shared with one person. Invite them to the workspace instead.' }],
  // Private projects (c25).
  ['OWNER_LOCKED', { status: 409, message: 'This person owns the project. Transfer ownership first.' }],
  ['OWNER_REQUIRED', { status: 403, message: 'Only the owner or an admin can do this.' }],
  ['OWNER_TARGET_INVALID', { status: 400, message: 'Choose a team member who already works on this project.' }],
  ['GUEST_END_REQUIRED', { status: 400, message: 'Choose when this guest\'s access ends.' }],
  ['GUEST_ROLE_LIMIT', { status: 400, message: 'A guest can be a viewer or an editor.' }],
  ['GROUP_MANAGER_REQUIRED', { status: 403, message: 'Only a manager of this group can do this.' }],
  ['ADMIN_REQUIRED', { status: 403, message: 'Only a Studio admin can do this.' }],
  ['ADMIN_TARGET_FORBIDDEN', { status: 403, message: 'This cannot be done to yourself or to another admin.' }],
  ['TRANSFER_TARGET_REQUIRED', { status: 409, message: 'This person owns projects. Choose who receives them first.' }],
  ['OWNER_NOT_FOUND', { status: 404, message: 'No Studio account has that owner email. Ask them to sign in to the Studio once first.' }],
  ['NOT_ALLOWED', { status: 403, message: 'Only an admin can create a project for someone else.' }],
]);

export function newInviteToken(): string { return randomBytes(32).toString('base64url'); }
export function inviteTokenDigest(token: string): string { return createHash('sha256').update(parseInviteToken(token), 'utf8').digest('hex'); }
export function inviteUrl(origin: string, token: string): string { return `${new URL(origin).origin}/invite/${parseInviteToken(token)}`; }

function memberError(error: { code?: string; message?: string; details?: unknown }): DomainError {
  const known = error.code === 'P0001' && typeof error.message === 'string' ? MEMBER_ERRORS.get(error.message) : undefined;
  if (!known) return centralRpcError(error);
  let message = known.message; let hint: string | undefined;
  try {
    const detail = typeof error.details === 'string' ? JSON.parse(error.details) as Record<string, unknown> : null;
    if (typeof detail?.message === 'string' && detail.message.length <= 300) message = detail.message;
    if (typeof detail?.email_hint === 'string' && detail.email_hint.length <= 260) hint = detail.email_hint;
  } catch { /* Never surface raw SQL details. */ }
  return new DomainError(error.message!, message, known.status, hint ? { email_hint: hint } : {});
}

/** One member/access RPC with the member error mapping (m47, m69g, c25). `missing` is the answer before its migration is live. */
export async function callMemberRpc(client: SupabaseClient, name: string, args: Record<string, unknown>, context?: MutationContext,
  missing = 'Project invitations are not available yet.'): Promise<unknown> { return call(client, name, args, context, missing); }
/** c25: the access end sent for an invite: as given (null = never, team only), else a guest default of 30 days. The raw
 * token is new on every call, so a replay with the same key never matches anyway (pre-existing m47 behaviour). */
export async function withDefaultedEnd<T>(input: { access_expires_at?: string | null }, send: (end: string | null) => Promise<T>): Promise<T> {
  return send(input.access_expires_at !== undefined ? input.access_expires_at : withDefaultAccessEnd({}).access_expires_at);
}

async function call(client: SupabaseClient, name: string, args: Record<string, unknown>, context?: MutationContext, missing = 'Project invitations are not available yet.'): Promise<unknown> {
  try {
    let request = client.rpc(name, args);
    if (context?.requestId && /^[A-Za-z0-9._:-]{1,128}$/u.test(context.requestId)) request = request.setHeader('X-EPS-Request-ID', context.requestId);
    if (context?.clientType && ['browser', 'api', 'mcp'].includes(context.clientType)) request = request.setHeader('X-EPS-Client-Type', context.clientType);
    const { data, error } = await request;
    if (error) {
      if (error.code === 'PGRST202') throw new DomainError('FEATURE_NOT_IMPLEMENTED', missing, 503);
      throw memberError(error);
    }
    return data as unknown;
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Project members are temporarily unavailable.', 503, {}, true);
  }
}

/** Invitation preview for the accept page; works with or without a signed-in session. */
export function createCentralInvitationLookup(client: SupabaseClient): InvitationLookup {
  return {
    async lookupInvitation(token) { return invitationPreviewDto(await call(client, 'eps_get_invitation', { p_token_digest: inviteTokenDigest(token) })); },
  };
}

/** The signed-in user's kind (Team or Guest). Before m47 every signed-in user is treated as Team (internal). */
export async function readPrincipalKind(client: SupabaseClient): Promise<PrincipalKind> {
  try { return principalKindDto(await call(client, 'eps_get_principal_kind', {})).principal_kind; }
  catch (error) { if (error instanceof DomainError && error.code === 'FEATURE_NOT_IMPLEMENTED') return 'internal'; throw error; }
}

export async function createCentralMembers(client: SupabaseClient, options: { applicationOrigin: string; newToken?: () => string }): Promise<MemberOperations> {
  const identity = await verifyCentralUser(client);
  const token = options.newToken ?? newInviteToken;
  function checkActor(actor: Actor) {
    if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'The member actor does not match the verified session.', 403);
  }
  function ids(...values: string[]) { if (values.some(value => !isMemberId(value))) throw new DomainError('INVALID_REQUEST', 'Provide valid resource identifiers.', 400); }
  function key(context: MutationContext | undefined): string {
    const value = context?.idempotencyKey;
    if (typeof value !== 'string' || value.trim().length < 16 || value.length > 200) {
      throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide a stable Idempotency-Key between 16 and 200 characters.', 400);
    }
    return value;
  }
  return {
    async inviteToProject(actor, projectId, input, context) {
      checkActor(actor); ids(projectId);
      const body = parseInviteCreate(input); const idempotencyKey = key(context); const raw = token();
      // c25: a colleague with an account is added at once (no link); the digest is still sent (the RPC records it on the
      // accepted invitation row) but the link is never returned. A guest without an end gets 30 days.
      const data = await withDefaultedEnd(body, end => call(client, 'eps_invite_to_project', { p_project_id: projectId,
        p_input: { ...body, access_expires_at: end, token_digest: inviteTokenDigest(raw) }, p_idempotency_key: idempotencyKey }, context));
      const { invitation, delivery, member } = inviteAnswerDto(data);
      if (invitation.project_id !== projectId || invitation.email !== body.email) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The invitation did not match the request.', 503);
      return { invitation, delivery, invite_url: delivery === 'added' ? null : inviteUrl(options.applicationOrigin, raw), ...(delivery === 'added' ? { member } : {}) };
    },
    async listProjectMembers(actor, projectId) {
      checkActor(actor); ids(projectId);
      return projectMembersDto(await call(client, 'eps_list_project_members', { p_project_id: projectId }), projectId);
    },
    async updateProjectMember(actor, projectId, principalId, patch, context) {
      checkActor(actor); ids(projectId, principalId);
      const body = parseMemberPatch(patch);
      return projectMembersDto(await call(client, 'eps_update_project_member', { p_project_id: projectId, p_principal_id: principalId, p_input: body, p_idempotency_key: key(context) }, context), projectId);
    },
    async revokeProjectMember(actor, projectId, principalId, input, context) {
      checkActor(actor); ids(projectId, principalId);
      const body = parseMemberVersion(input);
      return projectMembersDto(await call(client, 'eps_revoke_project_member', { p_project_id: projectId, p_principal_id: principalId, p_input: body, p_idempotency_key: key(context) }, context), projectId);
    },
    async revokeInvitation(actor, invitationId, input, context) {
      checkActor(actor); ids(invitationId);
      const body = parseMemberVersion(input);
      return invitationDto(await call(client, 'eps_revoke_invitation', { p_invitation_id: invitationId, p_input: body, p_idempotency_key: key(context) }, context));
    },
    async resendInvitation(actor, invitationId, input, context) {
      checkActor(actor); ids(invitationId);
      const body = parseMemberVersion(input); const idempotencyKey = key(context); const raw = token();
      const invitation = invitationDto(await call(client, 'eps_resend_invitation', { p_invitation_id: invitationId, p_input: { ...body, token_digest: inviteTokenDigest(raw) }, p_idempotency_key: idempotencyKey }, context));
      if (invitation.id !== invitationId) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The invitation did not match the request.', 503);
      return { invitation, invite_url: inviteUrl(options.applicationOrigin, raw) };
    },
    async acceptInvitation(actor, raw, context) {
      checkActor(actor);
      return invitationAcceptedDto(await call(client, 'eps_accept_invitation', { p_token_digest: inviteTokenDigest(raw), p_idempotency_key: key(context) }, context));
    },
    async getMyProjectAccess(actor, projectId) {
      checkActor(actor); ids(projectId);
      return myProjectAccessDto(await call(client, 'eps_get_my_project_access', { p_project_id: projectId }), projectId);
    },
  };
}

/* Invite scopes (work package G, m69g, owner eps_access_owner): folder and presentation grants. A workspace scope is the
   project invitation above. Unknown, foreign and malformed ids all answer "not found". */

/** Folder or presentation invitation preview for the accept page; works with or without a signed-in session. */
export function createCentralScopeInvitationLookup(client: SupabaseClient): ScopeInvitationLookup {
  return {
    async lookupScopeInvitation(token) { return scopeInvitationPreviewDto(await call(client, 'eps_get_scope_invitation', { p_token_digest: inviteTokenDigest(token) })); },
  };
}

export async function createCentralAccessScopes(client: SupabaseClient, options: { applicationOrigin: string; newToken?: () => string }): Promise<AccessScopeOperations> {
  const identity = await verifyCentralUser(client);
  const token = options.newToken ?? newInviteToken;
  function checkActor(actor: Actor) {
    if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'The member actor does not match the verified session.', 403);
  }
  function key(context: MutationContext | undefined): string {
    const value = context?.idempotencyKey;
    if (typeof value !== 'string' || value.trim().length < 16 || value.length > 200) {
      throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide a stable Idempotency-Key between 16 and 200 characters.', 400);
    }
    return value;
  }
  return {
    async inviteToScope(actor, type, id, input, context) {
      checkActor(actor); const scope = parseGrantScopeType(type); const resource = parseScopeId(id);
      const body = parseScopeInviteCreate(scope, input); const idempotencyKey = key(context); const raw = token();
      // c25: a colleague with an account gets folder access at once (delivery 'added', no link). A guest without an end gets 30 days.
      const { invitation, delivery } = scopeInviteAnswerDto(await withDefaultedEnd(body, end => call(client, 'eps_invite_to_scope', { p_resource_type: scope, p_resource_id: resource,
        p_input: { ...body, access_expires_at: end, token_digest: inviteTokenDigest(raw) }, p_idempotency_key: idempotencyKey }, context)));
      if (invitation.scope.type !== scope || invitation.scope.id !== resource || invitation.email !== body.email) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The invitation did not match the request.', 503);
      return { invitation, delivery, invite_url: delivery === 'added' ? null : inviteUrl(options.applicationOrigin, raw) };
    },
    async listScopeAccess(actor, type, id) {
      checkActor(actor); const scope = parseGrantScopeType(type); const resource = parseScopeId(id);
      return scopeAccessDto(await call(client, 'eps_list_scope_access', { p_resource_type: scope, p_resource_id: resource }), scope, resource);
    },
    async revokeAccessGrant(actor, grantId, input, context) {
      checkActor(actor); const id = parseScopeId(grantId);
      return scopeAccessDto(await call(client, 'eps_revoke_access_grant', { p_grant_id: id, p_input: parseMemberVersion(input), p_idempotency_key: key(context) }, context));
    },
    async revokeScopeInvitation(actor, invitationId, input, context) {
      checkActor(actor); const id = parseScopeId(invitationId);
      const invitation = scopeInvitationDto(await call(client, 'eps_revoke_scope_invitation', { p_invitation_id: id, p_input: parseMemberVersion(input), p_idempotency_key: key(context) }, context));
      if (invitation.id !== id) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The invitation did not match the request.', 503);
      return invitation;
    },
    async acceptScopeInvitation(actor, raw, context) {
      checkActor(actor);
      return scopeInvitationAcceptedDto(await call(client, 'eps_accept_scope_invitation', { p_token_digest: inviteTokenDigest(raw), p_idempotency_key: key(context) }, context));
    },
    async listInviteScopes(actor, projectId) {
      checkActor(actor); const id = parseScopeId(projectId);
      return inviteScopesDto(await call(client, 'eps_list_invite_scopes', { p_project_id: id }), id);
    },
    async listSharedPresentations(actor) {
      checkActor(actor);
      return sharedPresentationsDto(await call(client, 'eps_list_my_shared_presentations', {}));
    },
  };
}

/** Opens a review session on a presentation shared with the signed-in caller (m69g). The session token is generated
 * here and returned once; central SQL stores only its digest and answers with that one presentation's guest access. */
export async function openSharedPresentation(client: SupabaseClient, actor: Actor, seriesId: string): Promise<GuestAccess> {
  const identity = await verifyCentralUser(client);
  if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'The member actor does not match the verified session.', 403);
  const id = parseScopeId(seriesId); const session = newReviewToken();
  const access = guestAccessDto(await call(client, 'eps_open_shared_presentation', { p_series_id: id, p_session_digest: reviewTokenDigest(session) }), session);
  if (access.series_id !== id) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The review session did not match the request.', 503);
  return access;
}

/** Whether the caller holds no capability at all (a presentation-only guest, or nobody yet). Such callers get "not found"
 * for every refusal, so a refusal never confirms that something exists. */
export async function readHasNoCapability(client: SupabaseClient): Promise<boolean> {
  try {
    const { data, error } = await client.rpc('eps_get_capabilities');
    if (error) return false;
    const list = (data as { capabilities?: unknown } | null)?.capabilities;
    return Array.isArray(list) && list.length === 0;
  } catch { return false; }
}

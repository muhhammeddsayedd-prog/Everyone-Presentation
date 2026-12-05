import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor, type MutationContext } from '../../domain/src/types.ts';
import { invitationAcceptedDto, invitationDto, invitationPreviewDto, isMemberId, myProjectAccessDto, parseInviteCreate, parseInviteToken, parseMemberPatch,
  parseMemberVersion, principalKindDto, projectMembersDto, type InvitationLookup, type MemberOperations } from '../../domain/src/members.ts';
import type { PrincipalKind } from '../../domain/src/members-types.ts';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';

/* Project members and invitations (m46, owner eps_member_owner). The raw invite token is generated here (32 random
   bytes, base64url), returned once inside the invite URL and never stored or logged; central SQL keeps only its sha256
   digest. Central SQL rechecks the manager/inviter rules, email match, single use and expiry in one transaction. */

/** Codes raised by the m46 RPCs, with their HTTP status. The SQL message (plain, user-facing) is shown when present. */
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

async function call(client: SupabaseClient, name: string, args: Record<string, unknown>, context?: MutationContext): Promise<unknown> {
  try {
    let request = client.rpc(name, args);
    if (context?.requestId && /^[A-Za-z0-9._:-]{1,128}$/u.test(context.requestId)) request = request.setHeader('X-EPS-Request-ID', context.requestId);
    if (context?.clientType && ['browser', 'api', 'mcp'].includes(context.clientType)) request = request.setHeader('X-EPS-Client-Type', context.clientType);
    const { data, error } = await request;
    if (error) {
      if (error.code === 'PGRST202') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Project invitations are not available yet.', 503);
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

/** The signed-in user's kind (Team or Guest). Before m46 every signed-in user is treated as Team (internal). */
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
      const data = await call(client, 'eps_invite_to_project', { p_project_id: projectId, p_input: { ...body, token_digest: inviteTokenDigest(raw) }, p_idempotency_key: idempotencyKey }, context);
      const invitation = invitationDto(data);
      if (invitation.project_id !== projectId || invitation.email !== body.email) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The invitation did not match the request.', 503);
      return { invitation, invite_url: inviteUrl(options.applicationOrigin, raw) };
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

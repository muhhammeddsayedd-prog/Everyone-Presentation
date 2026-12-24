import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor, type MutationContext } from '../../domain/src/types.ts';
import { isMemberId, projectMembersDto } from '../../domain/src/members.ts';
import { adminGuestsPageDto, adminPeoplePageDto, adminPersonDetailDto, adminRemoveDto, membersWithDefaultEnds, movedDto, myAccessDto, notificationPageDto,
  parseAdminRemove, parseAdminTransfer, parseMarkNotificationsRead, parseOwnershipTransfer, parsePrivateAccessId,
  parseProjectCreateWithPeople, projectOpenDto, projectPeopleRowsDto, unreadCountDto, type AdminPeopleOptions, type NotificationListOptions,
  type PrivateAccessOperations } from '../../domain/src/private-access.ts';
import { verifyCentralUser } from './client.ts';
import { projectDto } from './dto.ts';
import { callMemberRpc, inviteTokenDigest, inviteUrl, newInviteToken } from './members.ts';

/* Private projects (c25a/c25c, owners eps_member_owner / eps_admin_owner / eps_notice_owner). Every call runs as the
   verified signed-in person; central SQL decides owner, admin and guest rules. A project created with people gets one
   raw invite token per person here (32 random bytes, base64url): only its sha256 digest reaches the database, the link
   is built here and returned once. Before c25c is applied its RPCs are missing and answer FEATURE_NOT_IMPLEMENTED. */

const MISSING = 'Private project access is not available yet. Nothing was changed.';

function key(context: MutationContext | undefined): string {
  const value = context?.idempotencyKey;
  if (typeof value !== 'string' || value.trim().length < 16 || value.length > 200) {
    throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide a stable Idempotency-Key between 16 and 200 characters.', 400);
  }
  return value;
}
function mismatch(): never { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The central response did not match the request. No result was applied.', 503); }
function listOptions(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
}

export async function createCentralPrivateAccess(client: SupabaseClient, options: { applicationOrigin: string; newToken?: () => string }): Promise<PrivateAccessOperations> {
  const identity = await verifyCentralUser(client);
  const token = options.newToken ?? newInviteToken;
  function checkActor(actor: Actor) {
    if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'The actor does not match the verified session.', 403);
  }
  const rpc = (name: string, args: Record<string, unknown>, context?: MutationContext) => callMemberRpc(client, name, args, context, MISSING);
  return {
    async getMyAccess(actor) {
      checkActor(actor);
      const access = myAccessDto(await rpc('eps_get_my_access', {}));
      if (access.principal_id !== identity.principal_id) mismatch();
      return access;
    },
    async transferProjectOwnership(actor, projectId, input, context) {
      checkActor(actor); const id = parsePrivateAccessId(projectId); const body = parseOwnershipTransfer(input);
      return projectMembersDto(await rpc('eps_transfer_project_ownership', { p_project_id: id, p_input: body, p_idempotency_key: key(context) }, context));
    },
    async listMyNotifications(actor, input: NotificationListOptions = {}) {
      checkActor(actor);
      return notificationPageDto(await rpc('eps_list_my_notifications', { p_options: listOptions({ cursor: input.cursor, limit: input.limit, unread_only: input.unread_only }) }));
    },
    async markNotificationsRead(actor, input, context) {
      checkActor(actor);
      return unreadCountDto(await rpc('eps_mark_notifications_read', { p_input: parseMarkNotificationsRead(input) }, context));
    },
    async noteProjectOpen(actor, projectId, context) {
      checkActor(actor);
      return projectOpenDto(await rpc('eps_note_project_open', { p_project_id: parsePrivateAccessId(projectId) }, context));
    },
    async adminListPeople(actor, input: AdminPeopleOptions = {}) {
      checkActor(actor);
      return adminPeoplePageDto(await rpc('eps_admin_list_people', { p_options: listOptions({ q: input.q, kind: input.kind, cursor: input.cursor, limit: input.limit }) }));
    },
    async adminGetPerson(actor, principalId) {
      checkActor(actor); const id = parsePrivateAccessId(principalId);
      return adminPersonDetailDto(await rpc('eps_admin_get_person', { p_principal_id: id }), id);
    },
    async adminRemovePerson(actor, principalId, input, context) {
      checkActor(actor); const id = parsePrivateAccessId(principalId); const body = parseAdminRemove(input);
      return adminRemoveDto(await rpc('eps_admin_remove_person', { p_principal_id: id, p_input: body, p_idempotency_key: key(context) }, context));
    },
    async adminTransferProjects(actor, principalId, input, context) {
      checkActor(actor); const id = parsePrivateAccessId(principalId); const body = parseAdminTransfer(input);
      return movedDto(await rpc('eps_admin_transfer_projects', { p_principal_id: id, p_input: body, p_idempotency_key: key(context) }, context));
    },
    async adminListGuests(actor, input = {}) {
      checkActor(actor);
      return adminGuestsPageDto(await rpc('eps_admin_list_guests', { p_options: listOptions({ cursor: input.cursor, limit: input.limit }) }));
    },
    async createProjectWithPeople(actor, input, context) {
      checkActor(actor);
      const body = parseProjectCreateWithPeople(input); const idempotencyKey = key(context);
      // One raw token per person: the database uses its digest only for someone who needs a link (a guest, or a colleague
      // without an account yet); a colleague with an account is added at once and gets no link.
      const tokens = new Map((body.members ?? []).map(member => [member.email, token()]));
      const members = membersWithDefaultEnds(body.members ?? []).map(member => ({ ...member, token_digest: inviteTokenDigest(tokens.get(member.email)!) }));
      const { members: _members, ...create } = body; void _members;
      const data = await rpc('eps_create_project_with_people', { p_input: { ...create, ...(body.members ? { members } : {}) }, p_idempotency_key: idempotencyKey }, context);
      if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.hasOwn(data, 'people')) mismatch();
      const { people, ...rest } = data as Record<string, unknown>;
      const project = projectDto(rest);
      if (project.name !== body.name || (project.presentation_type !== undefined && project.presentation_type !== body.presentation_type)
        || project.client_id !== (body.client_id ?? null) || !isMemberId(project.id)) mismatch();
      const rows = projectPeopleRowsDto(people);
      // The database skips a member who repeats the owner's address (the caller's own, when no owner_email is given), so
      // the rows are the people sent, less at most that one.
      if (rows.length > tokens.size || rows.length < tokens.size - 1 || rows.some(row => !tokens.has(row.email))
        || new Set(rows.map(row => row.email)).size !== rows.length) mismatch();
      return { ...project, people: rows.map(row => ({ ...row, invite_url: row.delivery === 'link' ? inviteUrl(options.applicationOrigin, tokens.get(row.email)!) : null })) };
    },
  };
}

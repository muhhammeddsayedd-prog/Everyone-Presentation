import { DomainError, parseAcceptInput, parseInviteCreate, parseInviteToken, parseMemberPatch, parseMemberVersion, type Actor, type InvitationLookup,
  type MemberOperations, type MutationContext } from '@eps/domain';
import { failure, json, readJson } from './http';

/* Project members and invitations (m46) under /api/v1. The same handler serves the signed-in HTTP route and MCP.
     POST   /projects/{project_id}/invitations              invite_to_project (201; the invite_url is shown once)
     GET    /projects/{project_id}/members                  list_project_members
     PATCH  /projects/{project_id}/members/{principal_id}   update_project_member (role / expires_at + row_version)
     DELETE /projects/{project_id}/members/{principal_id}   revoke_project_member (row_version)
     GET    /projects/{project_id}/access                   get_my_project_access (the caller's own access)
     POST   /invitations/{invitation_id}/revoke             revoke_project_invitation
     POST   /invitations/{invitation_id}/resend             resend_project_invite (a new invite_url, shown once)
     POST   /invitations/accept                             accept_project_invitation ({token} or X-Invite-Token)
     GET    /invitations/lookup                             the accept page's preview; token only in X-Invite-Token
   Invite tokens never travel in a URL query: lookup and accept read them from a header or the JSON body. */
export function isMembersRoute(s: string[]): boolean {
  return s[0] === 'projects' && (s.length === 3 && ['invitations', 'members', 'access'].includes(s[2]) || s.length === 4 && s[2] === 'members')
    || s[0] === 'invitations' && (s.length === 2 && s[1] === 'accept' || s.length === 3 && ['revoke', 'resend'].includes(s[2]));
}
export function isInvitationLookupRoute(s: string[]): boolean { return s.length === 2 && s[0] === 'invitations' && s[1] === 'lookup'; }

const noStore = (response: Response) => { response.headers.set('Referrer-Policy', 'no-referrer'); return response; };
function noQuery(request: Request) {
  if (new URL(request.url).search) throw new DomainError('INVALID_REQUEST', 'Member operations do not accept query parameters.', 400);
}

export async function handleInvitationLookup(request: Request, s: string[], lookup: InvitationLookup, requestId: string) {
  try {
    if (!isInvitationLookupRoute(s)) throw new DomainError('RESOURCE_NOT_FOUND', 'This invitation operation is unavailable.', 404);
    if (request.method !== 'GET') throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET to read an invitation.', 405);
    noQuery(request);
    return noStore(json(await lookup.lookupInvitation(parseInviteToken(request.headers.get('x-invite-token'))), requestId));
  } catch (error) { return noStore(failure(error, requestId)); }
}

export async function handleMembersRequest(request: Request, s: string[], actor: Actor, members: MemberOperations, context: MutationContext & { requestId: string }) {
  try {
    if (!isMembersRoute(s)) throw new DomainError('RESOURCE_NOT_FOUND', 'This member operation is unavailable.', 404);
    if (s.some(part => !part || part.length > 200)) throw new DomainError('INVALID_REQUEST', 'Use bounded resource identifiers.', 400);
    noQuery(request);
    const method = request.method;
    if (s[0] === 'invitations') {
      if (s[1] === 'accept') {
        if (method !== 'POST') throw new DomainError('METHOD_NOT_ALLOWED', 'Use POST to accept an invitation.', 405);
        const header = request.headers.get('x-invite-token');
        const token = header ? parseInviteToken(header) : parseAcceptInput(await readJson(request)).token;
        return noStore(json(await members.acceptInvitation(actor, token, context), context.requestId));
      }
      if (method !== 'POST') throw new DomainError('METHOD_NOT_ALLOWED', 'Use POST for this invitation operation.', 405);
      const input = parseMemberVersion(await readJson(request));
      if (s[2] === 'revoke') return json(await members.revokeInvitation(actor, s[1], input, context), context.requestId);
      return noStore(json(await members.resendInvitation(actor, s[1], input, context), context.requestId));
    }
    const projectId = s[1];
    if (s[2] === 'invitations') {
      if (method !== 'POST') throw new DomainError('METHOD_NOT_ALLOWED', 'Use POST to invite someone.', 405);
      return noStore(json(await members.inviteToProject(actor, projectId, parseInviteCreate(await readJson(request)), context), context.requestId, 201));
    }
    if (s[2] === 'access') {
      if (method !== 'GET') throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET to read your access.', 405);
      return json(await members.getMyProjectAccess(actor, projectId), context.requestId);
    }
    if (s.length === 3) {
      if (method !== 'GET') throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET to list members.', 405);
      return json(await members.listProjectMembers(actor, projectId), context.requestId);
    }
    if (method === 'PATCH') return json(await members.updateProjectMember(actor, projectId, s[3], parseMemberPatch(await readJson(request)), context), context.requestId);
    if (method === 'DELETE') return json(await members.revokeProjectMember(actor, projectId, s[3], parseMemberVersion(await readJson(request)), context), context.requestId);
    throw new DomainError('METHOD_NOT_ALLOWED', 'Use PATCH or DELETE for a member.', 405);
  } catch (error) { return failure(error, context.requestId); }
}

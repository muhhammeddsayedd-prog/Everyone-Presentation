import { DomainError, parseAcceptInput, parseGrantVersion, parseInviteToken, parseScopeId, parseScopeInviteCreate, scopeTypeFromSegment, type AccessScopeOperations,
  type Actor, type GuestAccess, type InvitationLookup, type MemberOperations, type MutationContext, type ScopeInvitationLookup } from '@eps/domain';
import { failure, json, readJson } from './http';
import { guestSessionCookieName } from './guest-http';

/* Invite scopes (work package G, m69g) under /api/v1. One handler serves the signed-in HTTP route and MCP.
     POST /folders/{group_id}/invitations                 invite_to_folder (201; the invite_url is shown once)
     GET  /folders/{group_id}/access                      list_folder_access
     POST /presentation-series/{series_id}/invitations    invite_to_presentation (view and comment on that presentation only)
     GET  /presentation-series/{series_id}/access         list_presentation_access
     POST /access-grants/{grant_id}/revoke                revoke_access_grant (row_version; takes effect at once)
     POST /scope-invitations/{invitation_id}/revoke       revoke_scope_invitation (row_version)
     GET  /projects/{project_id}/invite-scopes            the scopes the invite form offers (folder, workspace, presentations)
     GET  /shared-presentations                           the presentations shared with the caller one by one
     POST /shared-presentations/{series_id}/open          opens a review session on one of them
     POST /invitations/accept                             accepts a project, folder or presentation invitation (one link format)
   A workspace invitation is the project invitation (/projects/{id}/invitations). Invite tokens never travel in a URL. */
export function isAccessScopeRoute(s: string[]): boolean {
  return (s[0] === 'folders' || s[0] === 'presentation-series') && s.length === 3 && ['invitations', 'access'].includes(s[2])
    || s[0] === 'access-grants' && s.length === 3 && s[2] === 'revoke'
    || s[0] === 'scope-invitations' && s.length === 3 && s[2] === 'revoke'
    || s[0] === 'projects' && s.length === 3 && s[2] === 'invite-scopes'
    || s[0] === 'shared-presentations' && (s.length === 1 || s.length === 3 && s[2] === 'open')
    || s[0] === 'invitations' && s.length === 2 && s[1] === 'accept';
}

const noReferrer = (response: Response) => { response.headers.set('Referrer-Policy', 'no-referrer'); response.headers.set('Cache-Control', 'no-store'); return response; };
function noQuery(request: Request) {
  if (new URL(request.url).search) throw new DomainError('INVALID_REQUEST', 'Access operations do not accept query parameters.', 400);
}
function method(request: Request, expected: 'GET' | 'POST', label: string) {
  if (request.method !== expected) throw new DomainError('METHOD_NOT_ALLOWED', `Use ${expected} to ${label}.`, 405);
}
const notInvitation = (error: unknown) => error instanceof DomainError && error.code === 'INVITATION_NOT_FOUND';

/** A browser opening a shared presentation gets the review session as an HttpOnly cookie (as a review link would). */
function sessionCookie(access: GuestAccess, origin: string) {
  return `${guestSessionCookieName(access.guest_session_id)}=${access.access_token}; Path=/api/v1/review; HttpOnly; SameSite=Strict; Expires=${new Date(access.expires_at).toUTCString()}${origin.startsWith('https:') ? '; Secure' : ''}`;
}

export interface AccessHandlers {
  scopes: AccessScopeOperations;
  members: MemberOperations;
  openSharedPresentation(actor: Actor, seriesId: string): Promise<GuestAccess>;
  origin: string;
}

export async function handleAccessScopeRequest(request: Request, s: string[], actor: Actor, handlers: AccessHandlers, context: MutationContext & { requestId: string }) {
  try {
    if (!isAccessScopeRoute(s)) throw new DomainError('RESOURCE_NOT_FOUND', 'This access operation is unavailable.', 404);
    if (s.some(part => !part || part.length > 200)) throw new DomainError('RESOURCE_NOT_FOUND', 'Not found.', 404);
    noQuery(request);
    const { scopes } = handlers;
    if (s[0] === 'invitations') {
      // One link format for every scope: a token that is not a project invitation is tried as a folder or presentation one.
      method(request, 'POST', 'accept an invitation');
      const header = request.headers.get('x-invite-token');
      const token = header ? parseInviteToken(header) : parseAcceptInput(await readJson(request)).token;
      try { return noReferrer(json(await handlers.members.acceptInvitation(actor, token, context), context.requestId)); }
      catch (error) { if (!notInvitation(error)) throw error; }
      return noReferrer(json(await scopes.acceptScopeInvitation(actor, token, context), context.requestId));
    }
    const type = scopeTypeFromSegment(s[0]);
    if (type) {
      const id = parseScopeId(s[1]);
      if (s[2] === 'invitations') {
        method(request, 'POST', 'invite someone');
        return noReferrer(json(await scopes.inviteToScope(actor, type, id, parseScopeInviteCreate(type, await readJson(request)), context), context.requestId, 201));
      }
      method(request, 'GET', 'list who has access');
      return json(await scopes.listScopeAccess(actor, type, id), context.requestId);
    }
    if (s[0] === 'access-grants') { method(request, 'POST', 'remove access'); return json(await scopes.revokeAccessGrant(actor, parseScopeId(s[1]), parseGrantVersion(await readJson(request)), context), context.requestId); }
    if (s[0] === 'scope-invitations') { method(request, 'POST', 'withdraw an invitation'); return json(await scopes.revokeScopeInvitation(actor, parseScopeId(s[1]), parseGrantVersion(await readJson(request)), context), context.requestId); }
    if (s[0] === 'projects') { method(request, 'GET', 'read the invite scopes'); return json(await scopes.listInviteScopes(actor, parseScopeId(s[1])), context.requestId); }
    if (s.length === 1) { method(request, 'GET', 'list shared presentations'); return json(await scopes.listSharedPresentations(actor), context.requestId); }
    method(request, 'POST', 'open a shared presentation');
    const access = await handlers.openSharedPresentation(actor, parseScopeId(s[1]));
    // Browsers get the session as a cookie only; API and MCP callers get the session token to send as X-Review-Session.
    const browser = request.headers.get('x-eps-review-browser') === '1';
    const { access_token: token, ...safe } = access;
    const response = noReferrer(json(browser ? safe : { ...safe, access_token: token }, context.requestId));
    if (browser) response.headers.append('Set-Cookie', sessionCookie(access, handlers.origin));
    return response;
  } catch (error) { return failure(error, context.requestId); }
}

/** The accept page's preview for any invitation link: a project one first, then a folder or presentation one. */
export async function lookupAnyInvitation(token: string, project: InvitationLookup, scope: ScopeInvitationLookup | null) {
  try { return await project.lookupInvitation(token); }
  catch (error) { if (!scope || !notInvitation(error)) throw error; }
  return scope.lookupScopeInvitation(token);
}

/** A person with no capability at all (a presentation-only guest) learns nothing from a refusal: every 403 is answered as
 * "not found", exactly like an id that does not exist. Everyone else keeps the precise refusal. */
export async function concealRefusal(error: unknown, hasNoCapability: () => Promise<boolean>): Promise<unknown> {
  if (!(error instanceof DomainError) || error.status !== 403) return error;
  let conceal: boolean;
  try { conceal = await hasNoCapability(); } catch { conceal = false; }
  return conceal ? new DomainError('RESOURCE_NOT_FOUND', 'Not found.', 404) : error;
}

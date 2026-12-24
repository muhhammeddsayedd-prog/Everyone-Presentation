import { DomainError, parseAdminGuestsQuery, parseAdminPeopleQuery, parseAdminRemove, parseAdminTransfer, parseMarkNotificationsRead, parseNotificationQuery,
  parseOwnershipTransfer, parsePrivateAccessId, parseProjectCreateWithPeople, type Actor, type MutationContext, type PrivateAccessOperations } from '@eps/domain';
import { failure, json, NO_STORE, readJson } from './http';

/* Private projects (c25) under /api/v1. The same handler serves the signed-in HTTP route and MCP.
     GET  /me/access                               get_my_access                 kind (team/guest) and whether I am an admin
     POST /projects/{project_id}/owner             transfer_project_ownership    {principal_id, row_version}; Idempotency-Key
     POST /projects/{project_id}/opened            note_project_open             a guest opened the project (deduplicated 10 min)
     GET  /notifications                           list_my_notifications         ?cursor&limit&unread_only
     POST /notifications/read                      mark_notifications_read       {ids} or {all: true}
     GET  /admin/people                            admin_list_people             ?q&kind&cursor&limit (admins only)
     GET  /admin/people/{principal_id}             admin_get_person
     POST /admin/people/{principal_id}/remove      admin_remove_person           {transfer_to?}; Idempotency-Key
     POST /admin/people/{principal_id}/transfer-projects  admin_transfer_projects  {to_principal_id}; Idempotency-Key
     GET  /admin/guests                            admin_list_guests             ?cursor&limit
   POST /projects with owner_email or members is create_project routed to createProjectWithPeople (handleProjectCreateWithPeople). */
export function isPrivateAccessRoute(s: string[]): boolean {
  return s.length === 2 && s[0] === 'me' && s[1] === 'access'
    || s.length === 3 && s[0] === 'projects' && (s[2] === 'owner' || s[2] === 'opened')
    || s[0] === 'notifications' && (s.length === 1 || s.length === 2 && s[1] === 'read')
    || s[0] === 'admin' && (s.length === 2 && (s[1] === 'people' || s[1] === 'guests')
      || s.length === 3 && s[1] === 'people'
      || s.length === 4 && s[1] === 'people' && (s[3] === 'remove' || s[3] === 'transfer-projects'));
}

const private_ = (response: Response) => { response.headers.set('Cache-Control', 'no-store'); response.headers.set('Referrer-Policy', 'no-referrer'); return response; };
function method(request: Request, expected: 'GET' | 'POST', label: string) {
  if (request.method !== expected) throw new DomainError('METHOD_NOT_ALLOWED', `Use ${expected} to ${label}.`, 405);
}
function noQuery(request: Request) {
  if (new URL(request.url).search) throw new DomainError('INVALID_REQUEST', 'This operation does not accept query parameters.', 400);
}
const paged = (requestId: string, page: object) => Response.json({ request_id: requestId, ...page }, { headers: NO_STORE });

export async function handlePrivateAccessRequest(request: Request, s: string[], actor: Actor, access: PrivateAccessOperations, context: MutationContext & { requestId: string }) {
  try {
    if (!isPrivateAccessRoute(s)) throw new DomainError('RESOURCE_NOT_FOUND', 'This operation is unavailable.', 404);
    if (s.some(part => !part || part.length > 200)) throw new DomainError('RESOURCE_NOT_FOUND', 'Not found.', 404);
    const params = new URL(request.url).searchParams;
    if (s[0] === 'me') { method(request, 'GET', 'read your access'); noQuery(request); return private_(json(await access.getMyAccess(actor), context.requestId)); }
    if (s[0] === 'projects') {
      method(request, 'POST', s[2] === 'owner' ? 'transfer ownership' : 'note that you opened the project'); noQuery(request);
      const projectId = parsePrivateAccessId(s[1]);
      if (s[2] === 'owner') return json(await access.transferProjectOwnership(actor, projectId, parseOwnershipTransfer(await readJson(request)), context), context.requestId);
      return private_(json(await access.noteProjectOpen(actor, projectId, context), context.requestId));
    }
    if (s[0] === 'notifications') {
      if (s.length === 1) { method(request, 'GET', 'list your notifications'); return private_(paged(context.requestId, await access.listMyNotifications(actor, parseNotificationQuery(params)))); }
      method(request, 'POST', 'mark notifications read'); noQuery(request);
      return private_(json(await access.markNotificationsRead(actor, parseMarkNotificationsRead(await readJson(request)), context), context.requestId));
    }
    // Admin People page (central SQL refuses non-admins with ADMIN_REQUIRED).
    if (s[1] === 'guests') { method(request, 'GET', 'list guests'); return private_(paged(context.requestId, await access.adminListGuests(actor, parseAdminGuestsQuery(params)))); }
    if (s.length === 2) { method(request, 'GET', 'list people'); return private_(paged(context.requestId, await access.adminListPeople(actor, parseAdminPeopleQuery(params)))); }
    const principalId = parsePrivateAccessId(s[2]);
    if (s.length === 3) { method(request, 'GET', 'read a person'); noQuery(request); return private_(json(await access.adminGetPerson(actor, principalId), context.requestId)); }
    method(request, 'POST', s[3] === 'remove' ? 'remove a person' : 'move their projects'); noQuery(request);
    if (s[3] === 'remove') return private_(json(await access.adminRemovePerson(actor, principalId, parseAdminRemove(await readJson(request)), context), context.requestId));
    return private_(json(await access.adminTransferProjects(actor, principalId, parseAdminTransfer(await readJson(request)), context), context.requestId));
  } catch (error) { return failure(error, context.requestId); }
}

/** POST /projects with owner_email or members (c25c): the project, its owner and its people in one transaction. The
 * answer is the project plus people (invite_url shown once for a link; email_sent says whether its email went out). */
export async function handleProjectCreateWithPeople(body: unknown, actor: Actor, access: PrivateAccessOperations | undefined, context: MutationContext & { requestId: string }) {
  try {
    const input = parseProjectCreateWithPeople(body);
    if (!access) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Creating a project for someone else is not available in this server composition. Nothing was created.', 503);
    return private_(json(await access.createProjectWithPeople(actor, input, context), context.requestId, 201));
  } catch (error) { return failure(error, context.requestId); }
}

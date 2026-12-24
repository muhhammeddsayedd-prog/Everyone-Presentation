import assert from 'node:assert/strict';
import test from 'node:test';
import { DomainError, inviteScopesDto, parseScopeInviteCreate, projectMembersDto, scopeAccessDto, scopeInvitationDto, scopeInvitationPreviewDto, scopeTypeFromSegment,
  sharedPresentationsDto, type AccessScopeOperations, type Actor, type GuestAccess, type MemberOperations, type MutationContext, type ScopeAccess,
  type ScopeInvitation } from '@eps/domain';
import { concealRefusal, handleAccessScopeRequest, isAccessScopeRoute, lookupAnyInvitation } from '../../apps/web/lib/access-http';
import { isMembersRoute } from '../../apps/web/lib/members-http';

// Synthetic ids and in-memory stand-ins for the central access service (m69g).
const actor: Actor = { principal_id: 'c6900000-0000-4000-8000-0000000000a1' };
const folder = 'c6900000-0000-4000-8000-0000000000f1';
const series = 'c6900000-0000-4000-8000-0000000000e1';
const project = 'c6900000-0000-4000-8000-0000000000b1';
const grant = 'c6900000-0000-4000-8000-0000000000d1';
const invitationId = 'c6900000-0000-4000-8000-0000000000c1';
const stamp = '2026-12-08T10:00:00.000000+00:00';
const token = 'B'.repeat(43);
const scopeInvitation = (type: 'folder' | 'presentation' = 'folder', status: ScopeInvitation['status'] = 'pending'): ScopeInvitation => ({ id: invitationId,
  scope: { type, id: type === 'folder' ? folder : series, name: 'Synthetic' }, email: 'guest@example.invalid', label: 'guest', role: type === 'folder' ? 'editor' : 'viewer',
  access_expires_at: null, invite_expires_at: stamp, status, message: null, invited_by: { id: actor.principal_id, name: 'Synthetic Manager' }, created_at: stamp, accepted_at: null, row_version: 1 });
const access = (type: 'folder' | 'presentation' = 'folder'): ScopeAccess => ({ scope: { type, id: type === 'folder' ? folder : series, name: 'Synthetic' }, can_manage: true,
  invitations: [scopeInvitation(type)], people: [{ grant_id: grant, principal_id: 'c6900000-0000-4000-8000-0000000000a2', name: 'Synthetic Guest', email: 'guest@example.invalid',
    kind: 'external', role: 'viewer', expires_at: null, status: 'active', invited_by: null, row_version: 1, is_self: false, can_revoke: true }] });
const session: GuestAccess = { access_token: 'S'.repeat(43), expires_at: stamp, series_id: series, version_id: null, download_enabled: false, display_name: null,
  guest_session_id: 'c6900000-0000-4000-8000-0000000000aa' };

function handlers(projectAccept: 'ok' | 'not-project' = 'not-project') {
  const calls: [string, ...unknown[]][] = [];
  const keyed = (context?: MutationContext) => { if (!context?.idempotencyKey) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Synthetic', 400); return context.clientType; };
  const scopes: AccessScopeOperations = {
    async inviteToScope(_a, type, id, input, context) { calls.push(['invite', type, id, input, keyed(context)]); return { invitation: scopeInvitation(type), invite_url: `http://127.0.0.1:3000/invite/${token}`, delivery: 'link' as const }; },
    async listScopeAccess(_a, type, id) { calls.push(['list', type, id]); return access(type); },
    async revokeAccessGrant(_a, id, input, context) { calls.push(['revoke_grant', id, input, keyed(context)]); return access(); },
    async revokeScopeInvitation(_a, id, input, context) { calls.push(['revoke_invitation', id, input, keyed(context)]); return scopeInvitation('folder', 'revoked'); },
    async acceptScopeInvitation(_a, raw, context) { calls.push(['accept_scope', raw, keyed(context)]);
      return { scope: { type: 'presentation', id: series, name: 'Synthetic' }, grant_id: grant, role: 'viewer', expires_at: null, kind: 'external', invitation_id: invitationId }; },
    async listInviteScopes(_a, id) { calls.push(['scopes', id]); return { folder: null, workspace: { id, name: 'Synthetic', can_invite: true }, presentations: [] }; },
    async listSharedPresentations() { calls.push(['shared']); return { presentations: [{ id: series, title: 'Synthetic', expires_at: null, inviter_name: null, has_version: true }] }; },
  };
  const members = { async acceptInvitation(_a: Actor, raw: string) {
    calls.push(['accept_project', raw]);
    if (projectAccept === 'not-project') throw new DomainError('INVITATION_NOT_FOUND', 'Synthetic', 404);
    return { project_id: project, role: 'editor', expires_at: null, kind: 'external', invitation_id: invitationId };
  } } as unknown as MemberOperations;
  return { handlers: { scopes, members, openSharedPresentation: async (_a: Actor, id: string) => { calls.push(['open', id]); return session; }, origin: 'https://studio.example.invalid' }, calls };
}
const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => new Request(`http://127.0.0.1/api/v1/${path}`, { method,
  headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const context = { requestId: 'synthetic-request', idempotencyKey: 'synthetic-access-key-0000001', clientType: 'browser' as const };
const call = (h: ReturnType<typeof handlers>['handlers'], method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
  handleAccessScopeRequest(send(method, path, body, headers), path.split('/'), actor, h, context);

test('scope routes are recognised and do not collide with project member routes', () => {
  for (const path of [`folders/${folder}/invitations`, `folders/${folder}/access`, `presentation-series/${series}/invitations`, `presentation-series/${series}/access`,
    `access-grants/${grant}/revoke`, `scope-invitations/${invitationId}/revoke`, `projects/${project}/invite-scopes`, 'shared-presentations', `shared-presentations/${series}/open`,
    'invitations/accept']) assert.equal(isAccessScopeRoute(path.split('/')), true, path);
  for (const path of [`folders/${folder}`, `projects/${project}/members`, `projects/${project}/invitations`, `invitations/${invitationId}/revoke`, 'invitations/lookup',
    `shared-presentations/${series}`]) assert.equal(isAccessScopeRoute(path.split('/')), false, path);
  // The new project sub-route is not a members route, so dispatch order cannot shadow it.
  assert.equal(isMembersRoute(['projects', project, 'invite-scopes']), false);
  assert.equal(scopeTypeFromSegment('folders'), 'folder'); assert.equal(scopeTypeFromSegment('presentation-series'), 'presentation'); assert.equal(scopeTypeFromSegment('projects'), null);
});

test('folder and presentation operations map to the shared operations', async () => {
  const { handlers: h, calls } = handlers();
  const invited = await call(h, 'POST', `folders/${folder}/invitations`, { email: ' Guest@Example.invalid ', role: 'editor', access_expires_at: null });
  assert.equal(invited.status, 201); assert.equal(invited.headers.get('Referrer-Policy'), 'no-referrer'); assert.equal(invited.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(calls.at(-1)?.slice(0, 3), ['invite', 'folder', folder]);
  assert.equal((calls.at(-1)?.[3] as { email: string }).email, 'guest@example.invalid');
  assert.equal((await call(h, 'GET', `presentation-series/${series}/access`)).status, 200);
  assert.deepEqual(calls.at(-1), ['list', 'presentation', series]);
  assert.equal((await call(h, 'POST', `access-grants/${grant}/revoke`, { row_version: 1 })).status, 200);
  assert.equal((await call(h, 'POST', `scope-invitations/${invitationId}/revoke`, { row_version: 1 })).status, 200);
  assert.equal((await call(h, 'GET', `projects/${project}/invite-scopes`)).status, 200);
  assert.equal((await call(h, 'GET', 'shared-presentations')).status, 200);
  assert.deepEqual(calls.map(row => row[0]), ['invite', 'list', 'revoke_grant', 'revoke_invitation', 'scopes', 'shared']);
});

test('a presentation invite is view-and-comment only', async () => {
  const { handlers: h, calls } = handlers();
  const refused = await call(h, 'POST', `presentation-series/${series}/invitations`, { email: 'guest@example.invalid', role: 'editor', access_expires_at: null });
  assert.equal(refused.status, 400); assert.equal((await refused.json()).error.code, 'VALIDATION_FAILED'); assert.equal(calls.length, 0);
  assert.equal((await call(h, 'POST', `presentation-series/${series}/invitations`, { email: 'guest@example.invalid', role: 'viewer', access_expires_at: null })).status, 201);
  assert.throws(() => parseScopeInviteCreate('presentation', { email: 'a@example.invalid', role: 'manager', access_expires_at: null }), /view and comment/);
  assert.equal(parseScopeInviteCreate('folder', { email: 'a@example.invalid', role: 'manager', access_expires_at: null }).role, 'manager');
});

test('wrong methods, query strings, malformed ids and missing keys are refused before any call', async () => {
  const { handlers: h, calls } = handlers();
  assert.equal((await call(h, 'GET', `folders/${folder}/invitations`)).status, 405);
  assert.equal((await call(h, 'POST', `folders/${folder}/access`, {})).status, 405);
  assert.equal((await handleAccessScopeRequest(send('GET', `folders/${folder}/access?x=1`), ['folders', folder, 'access'], actor, h, context)).status, 400);
  const malformed = await call(h, 'GET', 'folders/not-an-id/access');
  assert.equal(malformed.status, 404); assert.equal((await malformed.json()).error.code, 'RESOURCE_NOT_FOUND');
  assert.equal(calls.length, 0);
  const unkeyed = await handleAccessScopeRequest(send('POST', `access-grants/${grant}/revoke`, { row_version: 1 }), ['access-grants', grant, 'revoke'], actor, h, { ...context, idempotencyKey: undefined });
  assert.equal(unkeyed.status, 400); assert.equal((await unkeyed.json()).error.code, 'IDEMPOTENCY_KEY_REQUIRED');
});

test('one accept route serves project invitations first, then folder and presentation ones', async () => {
  const project = handlers('ok');
  const asProject = await call(project.handlers, 'POST', 'invitations/accept', { token });
  assert.equal(asProject.status, 200); assert.ok('project_id' in (await asProject.json()).data);
  assert.deepEqual(project.calls.map(row => row[0]), ['accept_project']);
  const scoped = handlers('not-project');
  const asScope = await call(scoped.handlers, 'POST', 'invitations/accept', undefined, { 'X-Invite-Token': token });
  assert.equal(asScope.status, 200); assert.equal((await asScope.json()).data.scope.type, 'presentation');
  assert.equal(asScope.headers.get('Referrer-Policy'), 'no-referrer');
  assert.deepEqual(scoped.calls.map(row => row[0]), ['accept_project', 'accept_scope']);
  // Any other project failure (expired, wrong email) is final: it is not retried as a scope invitation.
  const final = handlers('ok');
  final.handlers.members = { async acceptInvitation() { throw new DomainError('INVITATION_EMAIL_MISMATCH', 'Synthetic', 403); } } as unknown as MemberOperations;
  assert.equal((await call(final.handlers, 'POST', 'invitations/accept', { token })).status, 403);
  assert.equal(final.calls.length, 0);
});

test('opening a shared presentation gives browsers a cookie and API callers the token', async () => {
  const { handlers: h } = handlers();
  const browser = await call(h, 'POST', `shared-presentations/${series}/open`, undefined, { 'X-EPS-Review-Browser': '1' });
  assert.equal(browser.status, 200);
  const body = await browser.json(); assert.equal(body.data.access_token, undefined); assert.equal(body.data.series_id, series);
  const cookie = browser.headers.get('Set-Cookie') ?? '';
  assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/); assert.match(cookie, /Secure/); assert.match(cookie, /Path=\/api\/v1\/review/);
  assert.ok(cookie.includes(session.access_token));
  const api = await call(h, 'POST', `shared-presentations/${series}/open`);
  assert.equal((await api.json()).data.access_token, session.access_token); assert.equal(api.headers.get('Set-Cookie'), null);
});

test('the accept page previews any invitation; only "not a project invitation" falls through', async () => {
  const preview = { project: { id: project, name: 'P' } };
  const scoped = { scope: { type: 'folder', id: folder, name: 'F' } };
  const missing = async () => { throw new DomainError('INVITATION_NOT_FOUND', 'Synthetic', 404); };
  assert.deepEqual(await lookupAnyInvitation(token, { lookupInvitation: async () => preview } as never, { lookupScopeInvitation: async () => scoped } as never), preview);
  assert.deepEqual(await lookupAnyInvitation(token, { lookupInvitation: missing } as never, { lookupScopeInvitation: async () => scoped } as never), scoped);
  await assert.rejects(lookupAnyInvitation(token, { lookupInvitation: missing } as never, null), /Synthetic/);
  await assert.rejects(lookupAnyInvitation(token, { lookupInvitation: async () => { throw new DomainError('INVITATION_EXPIRED', 'Expired', 410); } } as never,
    { lookupScopeInvitation: async () => scoped } as never), /Expired/);
});

test('a person with no capability gets "not found" for every refusal; others keep the precise one', async () => {
  const refused = new DomainError('ACCESS_DENIED', 'Only managers can do that.', 403);
  const hidden = await concealRefusal(refused, async () => true);
  assert.ok(hidden instanceof DomainError); assert.equal(hidden.status, 404); assert.equal(hidden.code, 'RESOURCE_NOT_FOUND');
  assert.equal(await concealRefusal(refused, async () => false), refused);
  assert.equal(await concealRefusal(refused, async () => { throw new Error('lookup failed'); }), refused);
  const other = new DomainError('VALIDATION_FAILED', 'x', 400);
  assert.equal(await concealRefusal(other, async () => true), other);
});

test('scope DTOs are strict: extra keys, wrong scope or bad shapes are rejected', () => {
  assert.equal(scopeInvitationDto(scopeInvitation()).scope.type, 'folder');
  assert.throws(() => scopeInvitationDto({ ...scopeInvitation(), token_digest: 'x' }), /contract/);
  assert.throws(() => scopeInvitationDto({ ...scopeInvitation(), scope: { type: 'workspace', id: project, name: 'P' } }), /contract/);
  assert.equal(scopeAccessDto(access('presentation'), 'presentation', series).people.length, 1);
  assert.throws(() => scopeAccessDto(access('folder'), 'presentation', series), /contract/);
  assert.throws(() => scopeAccessDto({ ...access(), people: [{ ...access().people[0], secret: 1 }] }), /contract/);
  assert.throws(() => inviteScopesDto({ folder: null, workspace: { id: folder, name: 'x', can_invite: true }, presentations: [] }, project), /contract/);
  assert.throws(() => sharedPresentationsDto({ presentations: [{ id: series, title: 't' }] }), /contract/);
  assert.equal(sharedPresentationsDto({ presentations: [] }).presentations.length, 0);
  assert.throws(() => scopeInvitationPreviewDto({ scope: { type: 'folder', id: folder } }), /contract/);
});

test('project members accept folder-sourced rows only in the documented shape', () => {
  const row = { principal_id: 'c6900000-0000-4000-8000-0000000000a2', name: 'Synthetic Guest', email: null, kind: 'external', role: 'editor', expires_at: null, status: 'active',
    source: 'folder', invited_by: null, last_active_at: null, row_version: 1, is_self: false, can_change_role: false, can_change_expiry: false, can_revoke: false };
  const list = (member: object) => ({ project_id: project, can_manage: true, invitations: [], members: [member] });
  assert.deepEqual(projectMembersDto(list({ ...row, via_folder: { id: folder, name: 'Clients' } }), project).members[0].via_folder, { id: folder, name: 'Clients' });
  assert.equal(projectMembersDto(list(row), project).members[0].source, 'folder');
  assert.throws(() => projectMembersDto(list({ ...row, via_folder: { id: folder } }), project), /contract/);
  assert.throws(() => projectMembersDto(list({ ...row, source: 'team' }), project), /contract/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { DomainError, invitationDto, parseAccessEnd, parseInviteCreate, parseInviteToken, projectMembersDto, type Actor, type InvitationLink, type InvitationLookup,
  type MemberOperations, type MutationContext, type ProjectInvitation, type ProjectMembers } from '@eps/domain';
import { inviteTokenDigest, inviteUrl, newInviteToken } from '../../packages/central/src/members.ts';
import { handleInvitationLookup, handleMembersRequest, isInvitationLookupRoute, isMembersRoute } from '../../apps/web/lib/members-http';
import { implementedMcpTools, invokeMcpTool, type McpServices } from '../../apps/web/lib/mcp';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';
import { allowedNext } from '../../apps/web/lib/auth-next';

// Synthetic ids and an in-memory stand-in for the central member service (m47).
const actor: Actor = { principal_id: 'c4600000-0000-4000-8000-0000000000a1' };
const project = 'c4600000-0000-4000-8000-0000000000b1';
const member = 'c4600000-0000-4000-8000-0000000000a2';
const invitationId = 'c4600000-0000-4000-8000-0000000000c1';
const stamp = '2026-12-05T15:02:37.241764+00:00';
const token = 'A'.repeat(43);
const invitation = (status: ProjectInvitation['status'] = 'pending'): ProjectInvitation => ({ id: invitationId, project_id: project, email: 'guest@example.invalid', label: 'guest', role: 'editor',
  access_expires_at: null, invite_expires_at: stamp, status, message: null, invited_by: { id: actor.principal_id, name: 'Synthetic Manager' }, created_at: stamp, accepted_at: null, row_version: 1 });
const members = (): ProjectMembers => ({ project_id: project, can_manage: true, invitations: [invitation()], members: [{ principal_id: member, name: 'Synthetic Guest', email: 'guest@example.invalid',
  kind: 'external', role: 'editor', expires_at: null, status: 'active', source: 'invitation', invited_by: { id: actor.principal_id, name: 'Synthetic Manager' }, last_active_at: null,
  row_version: 2, is_self: false, can_change_role: true, can_change_expiry: true, can_revoke: true }] });
const link = (): InvitationLink => ({ invitation: invitation(), invite_url: `http://127.0.0.1:3000/invite/${token}` });

function service() {
  const calls: [string, ...unknown[]][] = [];
  const keyed = (context?: MutationContext) => { if (!context?.idempotencyKey) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Synthetic', 400); return context.clientType; };
  const ops: MemberOperations = {
    async inviteToProject(_a, id, input, context) { calls.push(['invite', id, input, keyed(context)]); return { ...link(), delivery: 'link' as const }; },
    async listProjectMembers(_a, id) { calls.push(['list', id]); return members(); },
    async updateProjectMember(_a, id, principal, patch, context) { calls.push(['update', id, principal, patch, keyed(context)]); return members(); },
    async revokeProjectMember(_a, id, principal, input, context) { calls.push(['revoke', id, principal, input, keyed(context)]); return members(); },
    async revokeInvitation(_a, id, input, context) { calls.push(['revoke_invitation', id, input, keyed(context)]); return invitation('revoked'); },
    async resendInvitation(_a, id, input, context) { calls.push(['resend', id, input, keyed(context)]); return link(); },
    async acceptInvitation(_a, raw, context) { calls.push(['accept', raw, keyed(context)]); return { project_id: project, role: 'editor', expires_at: null, kind: 'external', invitation_id: invitationId }; },
    async getMyProjectAccess(_a, id) { calls.push(['access', id]); return { project_id: id, status: 'expired', project_name: 'Synthetic', role: 'editor', expires_at: stamp, inviter: { id: actor.principal_id, name: 'Synthetic Manager' } }; },
  };
  return { ops, calls };
}
const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => new Request(`http://127.0.0.1/api/v1/${path}`, { method,
  headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const context = { requestId: 'synthetic-request', idempotencyKey: 'synthetic-members-key-000001', clientType: 'browser' as const };

test('member routes are recognised and map to the shared operations', async () => {
  for (const s of [['projects', project, 'invitations'], ['projects', project, 'members'], ['projects', project, 'access'], ['projects', project, 'members', member],
    ['invitations', 'accept'], ['invitations', invitationId, 'revoke'], ['invitations', invitationId, 'resend']]) assert.equal(isMembersRoute(s), true, s.join('/'));
  for (const s of [['projects', project], ['projects', project, 'copies'], ['invitations', 'lookup'], ['invitations', invitationId]]) assert.equal(isMembersRoute(s), false, s.join('/'));
  assert.equal(isInvitationLookupRoute(['invitations', 'lookup']), true);
  const { ops, calls } = service();
  const invited = await handleMembersRequest(send('POST', `projects/${project}/invitations`, { email: ' Guest@Example.invalid ', role: 'editor', access_expires_at: null, message: ' Hi ' }),
    ['projects', project, 'invitations'], actor, ops, context);
  assert.equal(invited.status, 201); assert.equal((await invited.json()).data.invite_url, `http://127.0.0.1:3000/invite/${token}`);
  assert.equal(invited.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal((await handleMembersRequest(send('GET', `projects/${project}/members`), ['projects', project, 'members'], actor, ops, context)).status, 200);
  assert.equal((await handleMembersRequest(send('PATCH', `projects/${project}/members/${member}`, { row_version: 2, role: 'viewer' }), ['projects', project, 'members', member], actor, ops, context)).status, 200);
  assert.equal((await handleMembersRequest(send('DELETE', `projects/${project}/members/${member}`, { row_version: 3 }), ['projects', project, 'members', member], actor, ops, context)).status, 200);
  assert.equal((await handleMembersRequest(send('GET', `projects/${project}/access`), ['projects', project, 'access'], actor, ops, context)).status, 200);
  assert.equal((await handleMembersRequest(send('POST', `invitations/${invitationId}/revoke`, { row_version: 1 }), ['invitations', invitationId, 'revoke'], actor, ops, context)).status, 200);
  assert.equal((await handleMembersRequest(send('POST', `invitations/${invitationId}/resend`, { row_version: 1 }), ['invitations', invitationId, 'resend'], actor, ops, context)).status, 200);
  assert.equal((await handleMembersRequest(send('POST', 'invitations/accept', { token }), ['invitations', 'accept'], actor, ops, context)).status, 200);
  assert.equal((await handleMembersRequest(send('POST', 'invitations/accept', {}, { 'X-Invite-Token': token }), ['invitations', 'accept'], actor, ops, context)).status, 200);
  assert.deepEqual(calls.map(call => call[0]), ['invite', 'list', 'update', 'revoke', 'access', 'revoke_invitation', 'resend', 'accept', 'accept']);
  assert.deepEqual(calls[0], ['invite', project, { email: 'guest@example.invalid', role: 'editor', access_expires_at: null, message: 'Hi' }, 'browser']);
  // Refusals: unknown fields, a query string (tokens never travel in URLs), wrong methods, malformed tokens.
  const bad = await handleMembersRequest(send('PATCH', `projects/${project}/members/${member}`, { row_version: 2, colour: 'red' }), ['projects', project, 'members', member], actor, ops, context);
  assert.equal(bad.status, 400);
  assert.equal((await handleMembersRequest(send('POST', `invitations/accept?token=${token}`, { token }), ['invitations', 'accept'], actor, ops, context)).status, 400);
  assert.equal((await handleMembersRequest(send('PUT', `projects/${project}/members`), ['projects', project, 'members'], actor, ops, context)).status, 405);
  assert.equal((await handleMembersRequest(send('POST', 'invitations/accept', { token: 'short' }), ['invitations', 'accept'], actor, ops, context)).status, 404);
  assert.equal((await handleMembersRequest(send('PATCH', `projects/${project}/members/${member}`, { row_version: 2 }), ['projects', project, 'members', member], actor, ops, context)).status, 400);
});

test('the invitation preview reads the token from a header only', async () => {
  const seen: string[] = [];
  const lookup: InvitationLookup = { async lookupInvitation(raw) { seen.push(raw); return { project: { id: project, name: 'Synthetic' }, inviter_name: 'Synthetic Manager', role: 'viewer', label: 'guest',
    email_hint: 'g***@example.invalid', access_expires_at: null, invite_expires_at: stamp, status: 'pending', message: null, signed_in: false, email_matches: null }; } };
  const ok = await handleInvitationLookup(send('GET', 'invitations/lookup', undefined, { 'X-Invite-Token': token }), ['invitations', 'lookup'], lookup, 'r1');
  assert.equal(ok.status, 200); assert.deepEqual(seen, [token]);
  assert.equal((await handleInvitationLookup(send('GET', `invitations/lookup?token=${token}`, undefined, { 'X-Invite-Token': token }), ['invitations', 'lookup'], lookup, 'r2')).status, 400);
  assert.equal((await handleInvitationLookup(send('GET', 'invitations/lookup'), ['invitations', 'lookup'], lookup, 'r3')).status, 404);
  assert.equal((await handleInvitationLookup(send('POST', 'invitations/lookup', {}), ['invitations', 'lookup'], lookup, 'r4')).status, 405);
});

test('invite tokens: 256-bit base64url, only the sha256 digest leaves the server, links are same-origin', () => {
  const raw = newInviteToken();
  assert.match(raw, /^[A-Za-z0-9_-]{43}$/u); assert.notEqual(raw, newInviteToken());
  assert.match(inviteTokenDigest(raw), /^[a-f0-9]{64}$/u);
  assert.equal(inviteUrl('https://studio.example.invalid/some/path', raw), `https://studio.example.invalid/invite/${raw}`);
  assert.throws(() => parseInviteToken('../../etc'), (error: DomainError) => error.code === 'INVITATION_NOT_FOUND');
  assert.equal(allowedNext('/invite'), '/invite'); assert.equal(allowedNext('https://evil.example'), null); assert.equal(allowedNext('//evil.example'), null);
});

test('member parsers and DTOs are strict', () => {
  assert.throws(() => parseInviteCreate({ email: 'nope', role: 'editor', access_expires_at: null }));
  assert.throws(() => parseInviteCreate({ email: 'a@b.invalid', role: 'owner', access_expires_at: null }));
  // c25: the access end is optional (the server layer fills a guest's 30-day default; team access never ends).
  assert.equal(parseInviteCreate({ email: 'a@b.invalid', role: 'editor' }).access_expires_at, undefined);
  assert.throws(() => parseAccessEnd('2020-01-01T00:00:00Z'));
  assert.equal(parseAccessEnd(null), null);
  assert.ok(parseAccessEnd(new Date(Date.now() + 86_400_000).toISOString()));
  assert.deepEqual(invitationDto(invitation()), invitation());
  assert.throws(() => invitationDto({ ...invitation(), token_digest: 'x' }), (error: DomainError) => error.code === 'CENTRAL_RESPONSE_INVALID');
  assert.deepEqual(projectMembersDto(members(), project), members());
  assert.throws(() => projectMembersDto(members(), member), (error: DomainError) => error.code === 'CENTRAL_RESPONSE_INVALID');
});

test('member MCP tools: advertised and routed through the same handler', async () => {
  const names = implementedMcpTools(true, true, true, true, true).map(tool => tool.name);
  for (const name of ['invite_to_project', 'list_project_members', 'update_project_member', 'revoke_project_member', 'revoke_project_invitation', 'resend_project_invite',
    'accept_project_invitation', 'get_my_project_access']) assert.ok(names.includes(name), name);
  const { ops, calls } = service();
  const services = { studio: syntheticMcpStudio(actor.principal_id), members: ops } as unknown as McpServices;
  const results = [
    await invokeMcpTool('invite_to_project', { project_id: project, idempotency_key: 'synthetic-mcp-members-001', body: { email: 'guest@example.invalid', role: 'viewer', access_expires_at: null } }, actor, services),
    await invokeMcpTool('list_project_members', { project_id: project }, actor, services),
    await invokeMcpTool('update_project_member', { project_id: project, principal_id: member, idempotency_key: 'synthetic-mcp-members-002', body: { row_version: 2, expires_at: null } }, actor, services),
    await invokeMcpTool('revoke_project_member', { project_id: project, principal_id: member, idempotency_key: 'synthetic-mcp-members-003', body: { row_version: 3 } }, actor, services),
    await invokeMcpTool('revoke_project_invitation', { invitation_id: invitationId, idempotency_key: 'synthetic-mcp-members-004', body: { row_version: 1 } }, actor, services),
    await invokeMcpTool('resend_project_invite', { invitation_id: invitationId, idempotency_key: 'synthetic-mcp-members-005', body: { row_version: 1 } }, actor, services),
    await invokeMcpTool('accept_project_invitation', { idempotency_key: 'synthetic-mcp-members-006', body: { token } }, actor, services),
    await invokeMcpTool('get_my_project_access', { project_id: project }, actor, services),
  ];
  for (const result of results) assert.equal(result.isError, undefined, JSON.stringify(result.structuredContent));
  assert.deepEqual(calls.map(call => call[0]), ['invite', 'list', 'update', 'revoke', 'revoke_invitation', 'resend', 'accept', 'access']);
  assert.ok(calls.filter(call => !['list', 'access'].includes(call[0])).every(call => call[call.length - 1] === 'mcp'));
  const unavailable = await invokeMcpTool('list_project_members', { project_id: project }, actor, { studio: services.studio } as unknown as McpServices);
  assert.equal(unavailable.isError, true);
});

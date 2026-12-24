import assert from 'node:assert/strict';
import test from 'node:test';
import { DomainError, adminGuestsPageDto, adminPersonDetailDto, adminRemoveDto, defaultGuestEnd, hasProjectPeople, inviteAnswerDto, myAccessDto,
  notificationPageDto, parseMarkNotificationsRead, parseNotificationQuery, parseProjectCreateWithPeople, parseProjectFolderPatch, parseProjectFolderQuery,
  projectFolderItemDto, projectGroupDto, projectMembersDto, projectPeopleRowsDto, type Actor, type InviteResult, type MemberOperations, type PrivateAccessOperations,
  type ProjectInvitation, type ProjectWithPeople } from '@eps/domain';
import { handlePrivateAccessRequest, handleProjectCreateWithPeople, isPrivateAccessRoute } from '../../apps/web/lib/private-access-http';
import { withMemberMail, withPrivateAccessMail, type InviteEmail } from '../../apps/web/lib/invite-mail';
import { projectPeopleBody } from '../../apps/web/lib/journey/writes-setup';
import { implementedMcpTools, invokeMcpTool, type McpServices } from '../../apps/web/lib/mcp';
import { centralRpcError } from '../../packages/central/src/errors.ts';
import { projectDto } from '../../packages/central/src/dto.ts';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

// Synthetic ids, addresses and names only (c25 private projects).
const actor: Actor = { principal_id: 'c2500000-0000-4000-8000-0000000000a1' };
const person = 'c2500000-0000-4000-8000-0000000000a2';
const other = 'c2500000-0000-4000-8000-0000000000a3';
const project = 'c2500000-0000-4000-8000-0000000000b1';
const notice = 'c2500000-0000-4000-8000-0000000000d1';
const invitationId = 'c2500000-0000-4000-8000-0000000000c1';
const stamp = '2026-12-24T10:00:00.000000+00:00';
const code = (expected: string) => (error: unknown) => error instanceof DomainError && error.code === expected;
const context = { requestId: 'synthetic-request', idempotencyKey: 'synthetic-c25-key-000000001', clientType: 'browser' as const };
const send = (method: string, path: string, body?: unknown) => new Request(`http://127.0.0.1/api/v1/${path}`, { method,
  headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

const accessRow = { type: 'project', id: project, name: 'Synthetic Project', role: 'viewer', source: 'invitation', expires_at: stamp, invited_by: { id: actor.principal_id, name: null }, is_owner: false };
const personRow = { principal_id: person, name: 'Synthetic Guest', email: 'guest@example.invalid', kind: 'external', is_admin: false, last_active_at: null,
  project_count: 1, owned_count: 0, guest_ends_at: stamp };
const notificationPage = () => ({ data: [
  { id: notice, kind: 'access_ending', created_at: stamp, read_at: null, project: null, actor: null,
    detail: { role: 'viewer', expires_at: stamp, scope: { type: 'folder', id: other, name: null }, scope_type: 'folder', scope_name: null } },
  { id: other, kind: 'ownership_transferred', created_at: stamp, read_at: stamp, project: { id: project, name: 'Synthetic Project' }, actor: { name: 'Synthetic Admin' }, detail: {} }],
  unread_count: 1, page: { next_cursor: null } });
const projectRow = { id: project, name: 'Synthetic Project', client_id: null, client_name: null, client_logo_asset_id: null, row_version: 1, client_row_version: null,
  casting_workspace_id: null, can_edit: true, presentation_type: 'casting' as const };

function ops() {
  const calls: [string, ...unknown[]][] = [];
  const access: PrivateAccessOperations = {
    async getMyAccess() { calls.push(['me']); return { principal_id: actor.principal_id, kind: 'internal', is_admin: true }; },
    async transferProjectOwnership(_a, id, input, c) { calls.push(['transfer', id, input, c?.idempotencyKey]); return { project_id: id, can_manage: true, members: [], invitations: [],
      owner: { principal_id: person, name: 'Synthetic Colleague', row_version: 2 } }; },
    async listMyNotifications(_a, options) { calls.push(['notifications', options]); return notificationPageDto(notificationPage()); },
    async markNotificationsRead(_a, input) { calls.push(['read', input]); return { unread_count: 0 }; },
    async noteProjectOpen(_a, id) { calls.push(['opened', id]); return { recorded: true }; },
    async adminListPeople(_a, options) { calls.push(['people', options]); return { data: [personRow as never], page: { next_cursor: null } }; },
    async adminGetPerson(_a, id) { calls.push(['person', id]); return adminPersonDetailDto({ person: personRow, access: [accessRow], activity: [{ kind: 'project_open', at: stamp, project: null, presentation: null }] }); },
    async adminRemovePerson(_a, id, input, c) { calls.push(['remove', id, input, c?.idempotencyKey]); return { moved: 1, ended_projects: 2, ended_grants: 0 }; },
    async adminTransferProjects(_a, id, input, c) { calls.push(['move', id, input, c?.idempotencyKey]); return { moved: 3 }; },
    async adminListGuests(_a, options) { calls.push(['guests', options]); return adminGuestsPageDto({ data: [{ principal_id: person, name: 'Synthetic Guest', email: 'guest@example.invalid',
      last_active_at: null, access: [accessRow], last_opened_at: null }], page: { next_cursor: '50' } }); },
    async createProjectWithPeople(_a, input, c) { calls.push(['create', input, c?.idempotencyKey]); return { ...projectRow, name: input.name, people: [
      { email: 'colleague@example.invalid', delivery: 'added', invitation_id: invitationId, invite_url: null },
      { email: 'guest@example.invalid', delivery: 'link', invitation_id: other, invite_url: 'http://127.0.0.1:3000/invite/' + 'B'.repeat(43) }] } satisfies ProjectWithPeople; },
  };
  return { access, calls };
}

test('c25 routes are recognised; nothing else is', () => {
  for (const s of [['me', 'access'], ['projects', project, 'owner'], ['projects', project, 'opened'], ['notifications'], ['notifications', 'read'], ['admin', 'people'],
    ['admin', 'people', person], ['admin', 'people', person, 'remove'], ['admin', 'people', person, 'transfer-projects'], ['admin', 'guests']]) assert.equal(isPrivateAccessRoute(s), true, s.join('/'));
  for (const s of [['me'], ['projects', project], ['projects', project, 'members'], ['notifications', 'x'], ['admin'], ['admin', 'guests', person], ['admin', 'people', person, 'delete']])
    assert.equal(isPrivateAccessRoute(s), false, s.join('/'));
});

test('c25 HTTP handler: methods, queries, ids, keys and envelopes', async () => {
  const { access, calls } = ops();
  const call = (method: string, path: string, body?: unknown) => handlePrivateAccessRequest(send(method, path, body), path.split('?')[0].split('/'), actor, access, context);
  const me = await call('GET', 'me/access');
  assert.equal(me.status, 200); assert.deepEqual((await me.json()).data, { principal_id: actor.principal_id, kind: 'internal', is_admin: true });
  assert.equal(me.headers.get('Cache-Control'), 'no-store'); assert.equal(me.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal((await call('POST', 'me/access')).status, 405);
  assert.equal((await handlePrivateAccessRequest(send('GET', 'me/access?x=1'), ['me', 'access'], actor, access, context)).status, 400);
  assert.equal((await call('POST', 'projects/not-an-id/owner', { principal_id: person, row_version: 1 })).status, 404);
  assert.equal((await call('POST', `projects/${project}/owner`, { principal_id: person })).status, 400);
  assert.equal((await call('POST', `projects/${project}/owner`, { principal_id: person, row_version: 1 })).status, 200);
  assert.equal((await call('POST', `projects/${project}/opened`)).status, 200);
  const list = await handlePrivateAccessRequest(send('GET', 'notifications?limit=5&unread_only=true'), ['notifications'], actor, access, context);
  const page = await list.json();
  assert.equal(page.unread_count, 1); assert.equal(page.data.length, 2); assert.deepEqual(page.page, { next_cursor: null }); assert.equal(page.request_id, 'synthetic-request');
  assert.equal((await handlePrivateAccessRequest(send('GET', 'notifications?unread_only=yes'), ['notifications'], actor, access, context)).status, 400);
  assert.equal((await call('POST', 'notifications/read', { all: true })).status, 200);
  assert.equal((await call('POST', 'notifications/read', { all: true, ids: [notice] })).status, 400);
  assert.equal((await handlePrivateAccessRequest(send('GET', 'admin/people?kind=guest&q=syn'), ['admin', 'people'], actor, access, context)).status, 200);
  assert.equal((await handlePrivateAccessRequest(send('GET', 'admin/people?kind=robots'), ['admin', 'people'], actor, access, context)).status, 400);
  assert.equal((await call('GET', `admin/people/${person}`)).status, 200);
  const removed = await call('POST', `admin/people/${person}/remove`, { transfer_to: other });
  assert.deepEqual((await removed.json()).data, { moved: 1, ended_projects: 2, ended_grants: 0 });
  assert.equal((await call('POST', `admin/people/${person}/remove`, { transfer_to: 'nobody' })).status, 400);
  assert.equal((await call('POST', `admin/people/${person}/transfer-projects`, { to_principal_id: other })).status, 200);
  assert.equal((await call('GET', `admin/people/${person}/transfer-projects`)).status, 405);
  assert.equal((await call('GET', 'admin/guests')).status, 200);
  assert.deepEqual(calls.map(row => row[0]), ['me', 'transfer', 'opened', 'notifications', 'read', 'people', 'person', 'remove', 'move', 'guests']);
  assert.deepEqual(calls[3][1], { limit: 5, unread_only: true });
  assert.deepEqual(calls[5][1], { q: 'syn', kind: 'guest' });
  assert.equal(calls[7][3], context.idempotencyKey);
  const created = await handleProjectCreateWithPeople({ name: 'Synthetic Project', presentation_type: 'casting', members: [{ email: 'guest@example.invalid', role: 'viewer' }] }, actor, access, context);
  assert.equal(created.status, 201); assert.equal((await created.json()).data.people.length, 2);
  assert.equal((await handleProjectCreateWithPeople({ name: 'X', presentation_type: 'casting', members: [] }, actor, undefined, context)).status, 503);
});

test('project create with people: parser, owner repeat dropped, duplicates and bad members refused', () => {
  assert.equal(hasProjectPeople({ name: 'X', members: [] }), true); assert.equal(hasProjectPeople({ name: 'X', owner_email: 'a@example.invalid' }), true);
  assert.equal(hasProjectPeople({ name: 'X', presentation_type: 'casting' }), false); assert.equal(hasProjectPeople(null), false);
  const parsed = parseProjectCreateWithPeople({ name: 'Synthetic', presentation_type: 'casting', owner_email: ' Owner@Example.invalid ',
    members: [{ email: 'owner@example.invalid', role: 'editor' }, { email: 'Guest@Example.invalid', role: 'viewer', access_expires_at: '2027-01-10T10:00:00.000Z' }] });
  assert.equal(parsed.owner_email, 'owner@example.invalid');
  assert.deepEqual(parsed.members?.map(m => m.email), ['guest@example.invalid']);
  for (const bad of [{ name: 'X', presentation_type: 'casting', members: [{ email: 'a@example.invalid', role: 'viewer' }, { email: 'A@example.invalid', role: 'editor' }] },
    { name: 'X', presentation_type: 'casting', members: Array.from({ length: 21 }, (_, i) => ({ email: `p${i}@example.invalid`, role: 'viewer' })) },
    { name: 'X', presentation_type: 'casting', members: [{ email: 'a@example.invalid', role: 'owner' }] },
    { name: 'X', presentation_type: 'casting', members: [{ email: 'a@example.invalid', role: 'viewer', token_digest: 'x' }] },
    { name: 'X', presentation_type: 'casting', members: [{ email: 'a@example.invalid', role: 'viewer', access_expires_at: null }] },
    { name: 'X', presentation_type: 'casting', extra: true }]) assert.throws(() => parseProjectCreateWithPeople(bad), code('VALIDATION_FAILED'), JSON.stringify(bad).slice(0, 80));
});

test('c25 DTOs accept the as-built answers and refuse other shapes', () => {
  assert.equal(notificationPageDto(notificationPage()).data.length, 2);
  assert.throws(() => notificationPageDto({ ...notificationPage(), data: [{ ...notificationPage().data[1], kind: 'party' }] }), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => notificationPageDto({ data: [], page: { next_cursor: null } }), code('CENTRAL_RESPONSE_INVALID'));
  assert.deepEqual(adminRemoveDto({ moved: 0, ended_projects: 3, ended_grants: 1 }), { moved: 0, ended_projects: 3, ended_grants: 1 });
  assert.throws(() => adminRemoveDto({ principal_id: person, removed: true, moved: 0 }), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => adminPersonDetailDto({ person: personRow, access: [accessRow], activity: [] }, other), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => adminPersonDetailDto({ person: { ...personRow, password: 'x' }, access: [], activity: [] }), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => myAccessDto({ principal_id: person, kind: 'robot', is_admin: false }), code('CENTRAL_RESPONSE_INVALID'));
  assert.deepEqual(projectPeopleRowsDto([{ email: 'a@example.invalid', delivery: 'added', invitation_id: invitationId }]).length, 1);
  assert.throws(() => projectPeopleRowsDto([{ email: 'a@example.invalid', delivery: 'emailed', invitation_id: invitationId }]), code('CENTRAL_RESPONSE_INVALID'));
  // Members list: owner and per-member flags; an orphaned owner row is no owner.
  const base = { project_id: project, can_manage: true, members: [], invitations: [] };
  assert.deepEqual(projectMembersDto({ ...base, owner: { principal_id: person, name: null, row_version: 1 } }).owner, { principal_id: person, name: null, row_version: 1 });
  assert.equal(projectMembersDto({ ...base, owner: { principal_id: null, name: null, row_version: 1 } }).owner, null);
  assert.throws(() => projectMembersDto({ ...base, owner: { principal_id: person, name: null } }), code('CENTRAL_RESPONSE_INVALID'));
  // Invite answers: delivery added needs an accepted invitation; link carries no member; member needs c25.
  const invitation = (status: ProjectInvitation['status']) => ({ id: invitationId, project_id: project, email: 'colleague@example.invalid', label: 'team', role: 'editor', access_expires_at: null,
    invite_expires_at: stamp, status, message: null, invited_by: { id: actor.principal_id, name: 'Synthetic Manager' }, created_at: stamp, accepted_at: status === 'accepted' ? stamp : null, row_version: 1 });
  assert.equal(inviteAnswerDto({ ...invitation('accepted'), delivery: 'added', member: null }).delivery, 'added');
  assert.equal(inviteAnswerDto(invitation('pending')).delivery, 'link');
  assert.throws(() => inviteAnswerDto({ ...invitation('pending'), delivery: 'added' }), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => inviteAnswerDto({ ...invitation('pending'), member: null }), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => inviteAnswerDto({ ...invitation('pending'), delivery: 'sms' }), code('CENTRAL_RESPONSE_INVALID'));
});

test('folders: filter, sort and hidden; folder access and group can_manage', () => {
  assert.deepEqual(parseProjectFolderQuery(new URLSearchParams('filter=hidden&sort=last_edited')), { filter: 'hidden', sort: 'last_edited' });
  assert.throws(() => parseProjectFolderQuery(new URLSearchParams('filter=everything')), code('INVALID_REQUEST'));
  assert.throws(() => parseProjectFolderQuery(new URLSearchParams('sort=size')), code('INVALID_REQUEST'));
  assert.equal(parseProjectFolderPatch({ row_version: 1, hidden: true }).hidden, true);
  assert.throws(() => parseProjectFolderPatch({ row_version: 1, hidden: 'yes' }), code('INVALID_REQUEST'));
  const folder = { color_key: null, pinned: false, pinned_at: null, archived: false, archived_at: null, group_id: null, sort_key: null, row_version: 0 };
  const item = { id: project, name: 'Synthetic Project', client_id: null, client_name: null, client_logo_asset_id: null, row_version: 1, client_row_version: null, casting_workspace_id: null,
    can_edit: true, presentation_type: 'casting', folder: { ...folder, hidden: true, shared_row_version: 4 }, workspace_updated_at: null, presentations: [], presentation_count: 0,
    matched_presentation_ids: [], labels: [], access: { role: 'manager', source: 'creator', is_owner: true, owner: { principal_id: actor.principal_id, name: 'Synthetic Owner' }, can_manage: true, can_archive: true } };
  const parsed = projectFolderItemDto(item, projectDto);
  assert.equal(parsed.folder.hidden, true); assert.equal(parsed.folder.shared_row_version, 4); assert.equal(parsed.access?.can_archive, true);
  assert.throws(() => projectFolderItemDto({ ...item, folder: { ...folder, hidden: true } }, projectDto), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => projectFolderItemDto({ ...item, access: { ...item.access, role: 'owner' } }, projectDto), code('CENTRAL_RESPONSE_INVALID'));
  const group = { id: other, name: 'Synthetic Group', color_key: 'sky', sort_key: null, archived: false, archived_at: null, row_version: 1, updated_at: stamp, project_count: 0, projects: [] };
  assert.equal(projectGroupDto({ ...group, can_manage: false }).can_manage, false);
  assert.equal(projectGroupDto(group).can_manage, undefined);
});

test('c25 refusals keep the database message (PROJECT_MANAGER_REQUIRED, GROUP_MANAGER_REQUIRED, OWNER_REQUIRED)', () => {
  for (const [name, status] of [['PROJECT_MANAGER_REQUIRED', 403], ['GROUP_MANAGER_REQUIRED', 403], ['OWNER_REQUIRED', 403], ['OWNER_TARGET_INVALID', 400]] as const) {
    const error = centralRpcError({ code: 'P0001', message: name, details: JSON.stringify({ message: 'Synthetic refusal text.', status }) });
    assert.equal(error.code, name); assert.equal(error.status, status); assert.equal(error.message, 'Synthetic refusal text.');
    assert.equal(centralRpcError({ code: 'P0001', message: name, details: 'not json' }).status, status);
  }
});

test('mark read and notification query parsers', () => {
  assert.deepEqual(parseMarkNotificationsRead({ ids: [notice, notice] }), { ids: [notice] });
  for (const bad of [{}, { ids: [] }, { all: false }, { ids: ['x'] }, { ids: Array.from({ length: 201 }, () => notice) }, { all: true, ids: [notice] }])
    assert.throws(() => parseMarkNotificationsRead(bad), code('VALIDATION_FAILED'));
  assert.deepEqual(parseNotificationQuery(new URLSearchParams('cursor=20')), { cursor: '20' });
  assert.throws(() => parseNotificationQuery(new URLSearchParams('limit=500')), code('VALIDATION_FAILED'));
  assert.throws(() => parseNotificationQuery(new URLSearchParams('page=2')), code('VALIDATION_FAILED'));
});

test('invite mail: a link is emailed (email_sent), an added colleague only kicks the outbox', async () => {
  const sent: InviteEmail[] = []; let kicks = 0; let answer = true;
  const mailer = { async sendInviteEmail(input: InviteEmail) { sent.push(input); return { sent: answer }; }, kickMailOutbox() { kicks += 1; } };
  const pending = { id: invitationId, project_id: project, email: 'guest@example.invalid', label: 'guest', role: 'viewer', access_expires_at: stamp, invite_expires_at: stamp, status: 'pending',
    message: 'Hello', invited_by: { id: actor.principal_id, name: 'Synthetic Manager' }, created_at: stamp, accepted_at: null, row_version: 1 } as ProjectInvitation;
  let result: InviteResult = { invitation: pending, invite_url: 'http://127.0.0.1:3000/invite/' + 'C'.repeat(43), delivery: 'link' };
  const members = { async inviteToProject() { return result; } } as unknown as MemberOperations;
  const mailed = withMemberMail(members, { mailer, async projectName() { return 'Synthetic Project'; } });
  const link = await mailed.inviteToProject(actor, project, { email: 'guest@example.invalid', role: 'viewer' }, context);
  assert.equal(link.email_sent, true);
  assert.deepEqual(sent[0], { to: 'guest@example.invalid', inviterName: 'Synthetic Manager', scopeType: 'project', scopeName: 'Synthetic Project', role: 'viewer',
    accessEndsAt: stamp, inviteUrl: result.invite_url, message: 'Hello' });
  answer = false;
  assert.equal((await mailed.inviteToProject(actor, project, { email: 'guest@example.invalid', role: 'viewer' }, context)).email_sent, false);
  result = { invitation: { ...pending, status: 'accepted' }, invite_url: null, delivery: 'added', member: null };
  const added = await mailed.inviteToProject(actor, project, { email: 'colleague@example.invalid', role: 'editor' }, context);
  assert.equal(added.email_sent, undefined); assert.equal(sent.length, 2); assert.equal(kicks, 1);
  // A project created with people: one email per link row, the owner as inviter, the asked end or the 30-day default.
  const { access } = ops(); answer = true;
  const withMail = withPrivateAccessMail(access, { mailer, async projectName() { return 'unused'; }, async ownerName() { return 'Synthetic Owner'; } });
  const created = await withMail.createProjectWithPeople(actor, { name: 'Synthetic Project', presentation_type: 'casting',
    members: [{ email: 'colleague@example.invalid', role: 'editor' }, { email: 'guest@example.invalid', role: 'viewer' }] }, context);
  assert.deepEqual(created.people.map(row => row.email_sent), [undefined, true]);
  assert.equal(sent.length, 3); assert.equal(sent[2].inviterName, 'Synthetic Owner'); assert.equal(sent[2].accessEndsAt, defaultGuestEnd());
  assert.equal(kicks, 2);
  await withMail.adminRemovePerson(actor, person, {}, context); await withMail.transferProjectOwnership(actor, project, { principal_id: person, row_version: 1 }, context);
  assert.equal(kicks, 4);
});

test('start_presentation people: owner and members are checked and guest days become an end', () => {
  const now = Date.parse('2026-12-24T10:37:00.000Z');
  assert.deepEqual(projectPeopleBody({ owner_email: ' Owner@Example.invalid ', members: [{ email: 'G@example.invalid', role: 'viewer', access_days: 2 }] }, now),
    { owner_email: 'owner@example.invalid', members: [{ email: 'g@example.invalid', role: 'viewer', access_expires_at: '2026-12-26T10:00:00.000Z' }] });
  assert.deepEqual(projectPeopleBody({}, now), {});
  for (const bad of [{ owner_email: 3 }, { members: [{ email: 'a@example.invalid' }] }, { members: [{ email: 'a@example.invalid', role: 'viewer', access_days: 0 }] },
    { members: [{ email: 'a@example.invalid', role: 'viewer', access_days: 3, access_expires_at: stamp }] }, { members: [{ email: 'a@example.invalid', role: 'viewer', who: 1 }] },
    { members: Array.from({ length: 21 }, (_, i) => ({ email: `p${i}@example.invalid`, role: 'viewer' })) }])
    assert.throws(() => projectPeopleBody(bad as Record<string, unknown>, now), JSON.stringify(bad).slice(0, 80));
});

test('c25 MCP tools: listed, routed to the shared handler and their answers match the published schemas', async () => {
  const names = implementedMcpTools(true, true, true, true, true).map(tool => tool.name);
  const added = ['get_my_access', 'transfer_project_ownership', 'note_project_open', 'list_my_notifications', 'mark_notifications_read', 'admin_list_people', 'admin_get_person',
    'admin_remove_person', 'admin_transfer_projects', 'admin_list_guests'];
  for (const name of added) assert.ok(names.includes(name), name);
  const start = implementedMcpTools(true, true, true, true, true).find(tool => tool.name === 'start_presentation')!;
  const startInput = JSON.stringify(start.inputSchema);
  assert.ok(startInput.includes('owner_email') && startInput.includes('"maxItems":20'));
  const folders = implementedMcpTools(true, true, true, true, true).find(tool => tool.name === 'list_project_folders')!;
  assert.ok(['filter', 'sort'].every(key => Object.hasOwn((folders.inputSchema as { properties: object }).properties, key)));
  const { access, calls } = ops();
  const services = { studio: syntheticMcpStudio(actor.principal_id), privateAccess: access } as unknown as McpServices;
  const key = (n: number) => `synthetic-mcp-c25-key-${String(n).padStart(4, '0')}`;
  const results = [
    await invokeMcpTool('get_my_access', {}, actor, services),
    await invokeMcpTool('transfer_project_ownership', { project_id: project, idempotency_key: key(1), body: { principal_id: person, row_version: 1 } }, actor, services),
    await invokeMcpTool('note_project_open', { project_id: project }, actor, services),
    await invokeMcpTool('list_my_notifications', { limit: 10, unread_only: true }, actor, services),
    await invokeMcpTool('mark_notifications_read', { body: { ids: [notice] } }, actor, services),
    await invokeMcpTool('admin_list_people', { kind: 'team' }, actor, services),
    await invokeMcpTool('admin_get_person', { principal_id: person }, actor, services),
    await invokeMcpTool('admin_remove_person', { principal_id: person, idempotency_key: key(2), body: {} }, actor, services),
    await invokeMcpTool('admin_transfer_projects', { principal_id: person, idempotency_key: key(3), body: { to_principal_id: other } }, actor, services),
    await invokeMcpTool('admin_list_guests', {}, actor, services),
    await invokeMcpTool('create_project', { idempotency_key: key(4), body: { name: 'Synthetic Project', presentation_type: 'casting', members: [{ email: 'guest@example.invalid', role: 'viewer' }] } }, actor, services),
  ];
  for (const result of results) assert.equal(result.isError, undefined, JSON.stringify(result.structuredContent).slice(0, 600));
  assert.deepEqual(calls.map(row => row[0]), ['me', 'transfer', 'opened', 'notifications', 'read', 'people', 'person', 'remove', 'move', 'guests', 'create']);
  assert.deepEqual(calls[3][1], { limit: 10, unread_only: true });
  assert.equal((results[3].structuredContent as { unread_count: number }).unread_count, 1);
  const refused = await invokeMcpTool('mark_notifications_read', { body: { all: true, extra: 1 } }, actor, services);
  assert.equal(refused.isError, true);
  const unavailable = await invokeMcpTool('get_my_access', {}, actor, { studio: services.studio } as unknown as McpServices);
  assert.equal(unavailable.isError, true);
  assert.equal((unavailable.structuredContent as { error: { code: string } }).error.code, 'FEATURE_NOT_IMPLEMENTED');
});

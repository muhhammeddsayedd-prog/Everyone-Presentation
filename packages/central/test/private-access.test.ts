import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { DomainError } from '../../domain/src/types.ts';
import { defaultGuestEnd } from '../../domain/src/members.ts';
import { createBearerUserClient } from '../src/client.ts';
import { createCentralPrivateAccess } from '../src/private-access.ts';

// Synthetic user, ids, addresses and transport only (c25 private projects).
const principal = 'c2500000-0000-4000-8000-0000000000a1';
const actor = { principal_id: principal };
const other = 'c2500000-0000-4000-8000-0000000000a2';
const project = 'c2500000-0000-4000-8000-0000000000b1';
const token = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: principal, role: 'authenticated' })).toString('base64url')}.synthetic`;
const code = (expected: string) => (error: unknown) => error instanceof DomainError && error.code === expected;
const key = { idempotencyKey: 'synthetic-c25-central-0001', requestId: 'synthetic-request', clientType: 'browser' as const };
const projectRow = { id: project, name: 'Synthetic Project', client_id: null, client_name: null, client_logo_asset_id: null, row_version: 1, client_row_version: null,
  casting_workspace_id: null, can_edit: true, presentation_type: 'casting' };

function fixture(reply: (name: string, args: Record<string, unknown>) => { data?: unknown; error?: unknown; status?: number }) {
  const calls: { name: string; args: Record<string, unknown>; contract: string | null }[] = [];
  const fetcher: typeof fetch = async (supplied, init) => {
    const url = new URL(typeof supplied === 'string' ? supplied : supplied instanceof URL ? supplied.href : supplied.url);
    if (url.pathname === '/auth/v1/user') return Response.json({ id: principal, role: 'authenticated', is_anonymous: false });
    const name = url.pathname.split('/').at(-1)!; const args = JSON.parse(String(init?.body));
    calls.push({ name, args, contract: new Headers(init?.headers).get('X-EPS-Contract') });
    const { data, error, status } = reply(name, args);
    return error ? Response.json(error, { status: status ?? 400 }) : Response.json(data);
  };
  return { client: createBearerUserClient({ url: 'https://synthetic-c25.example.invalid', publishableKey: 'sb_publishable_synthetic-c25', accessToken: token }, { fetch: fetcher }), calls };
}
let n = 0;
const tokens = () => `${'T'.repeat(42)}${n++ % 10}`;

test('create with people: one token per member, only digests sent, default guest end, links built here', async () => {
  const { client, calls } = fixture((_name, args) => {
    const members = ((args.p_input as { members?: { email: string }[] }).members ?? []);
    // The database skips the caller's own address; colleagues with an account are added at once.
    return { data: { ...projectRow, people: members.filter(m => m.email !== 'me@example.invalid').map((m, i) => ({ email: m.email, delivery: m.email.startsWith('colleague') ? 'added' : 'link',
      invitation_id: `c2500000-0000-4000-8000-00000000c00${i}` })) } };
  });
  const access = await createCentralPrivateAccess(client, { applicationOrigin: 'http://127.0.0.1:3000', newToken: tokens });
  const result = await access.createProjectWithPeople(actor, { name: 'Synthetic Project', presentation_type: 'casting',
    members: [{ email: 'colleague@example.invalid', role: 'editor' }, { email: 'guest@example.invalid', role: 'viewer' }, { email: 'me@example.invalid', role: 'manager' }] }, key);
  assert.equal(calls[0].name, 'eps_create_project_with_people'); assert.equal(calls[0].contract, '2026-12-cycle25');
  const sent = (calls[0].args.p_input as { members: Record<string, unknown>[] }).members;
  assert.equal(calls[0].args.p_idempotency_key, key.idempotencyKey);
  assert.ok(sent.every(m => typeof m.token_digest === 'string' && /^[0-9a-f]{64}$/u.test(m.token_digest as string) && m.access_expires_at === defaultGuestEnd()));
  assert.ok(!JSON.stringify(calls[0].args).includes('T'.repeat(42)), 'raw tokens never reach the database');
  assert.deepEqual(result.people.map(row => [row.email, row.delivery, row.invite_url === null]), [['colleague@example.invalid', 'added', true], ['guest@example.invalid', 'link', false]]);
  const url = result.people[1].invite_url!; const raw = url.split('/invite/')[1];
  assert.equal(createHash('sha256').update(raw).digest('hex'), sent[1].token_digest);
  assert.equal(result.id, project);
});

test('create with people: rows that were not asked for, or a different project, are refused', async () => {
  for (const data of [{ ...projectRow, people: [{ email: 'stranger@example.invalid', delivery: 'link', invitation_id: null }] },
    { ...projectRow, name: 'Another', people: [] }, projectRow]) {
    const { client } = fixture(() => ({ data }));
    const access = await createCentralPrivateAccess(client, { applicationOrigin: 'http://127.0.0.1:3000', newToken: tokens });
    await assert.rejects(access.createProjectWithPeople(actor, { name: 'Synthetic Project', presentation_type: 'casting', members: [{ email: 'guest@example.invalid', role: 'viewer' }] }, key),
      code('CENTRAL_RESPONSE_INVALID'));
  }
});

test('admin remove and transfer: arguments, as-built answers, refusals with the database message', async () => {
  const { client, calls } = fixture(name => name === 'eps_admin_remove_person' ? { data: { moved: 2, ended_projects: 4, ended_grants: 1 } }
    : name === 'eps_admin_transfer_projects' ? { error: { code: 'P0001', message: 'OWNER_TARGET_INVALID', details: JSON.stringify({ message: 'Choose an active team member to take the projects.', status: 400 }) } }
    : { error: { code: 'PGRST202', message: 'Could not find the function' }, status: 404 });
  const access = await createCentralPrivateAccess(client, { applicationOrigin: 'http://127.0.0.1:3000' });
  assert.deepEqual(await access.adminRemovePerson(actor, other, { transfer_to: principal }, key), { moved: 2, ended_projects: 4, ended_grants: 1 });
  assert.deepEqual(calls[0].args, { p_principal_id: other, p_input: { transfer_to: principal }, p_idempotency_key: key.idempotencyKey });
  await assert.rejects(access.adminTransferProjects(actor, other, { to_principal_id: other }, key),
    (error: unknown) => error instanceof DomainError && error.code === 'OWNER_TARGET_INVALID' && error.status === 400 && error.message.startsWith('Choose an active team member'));
  await assert.rejects(access.adminRemovePerson(actor, other, {}, {}), code('IDEMPOTENCY_KEY_REQUIRED'));
  await assert.rejects(access.getMyAccess(actor), code('FEATURE_NOT_IMPLEMENTED'));
  await assert.rejects(access.getMyAccess({ principal_id: other }), code('ACCESS_DENIED'));
});

test('notifications, open note and my access: RPC arguments and strict answers', async () => {
  const { client, calls } = fixture(name => ({ data: name === 'eps_list_my_notifications' ? { data: [], unread_count: 0, page: { next_cursor: null } }
    : name === 'eps_mark_notifications_read' ? { unread_count: 0 } : name === 'eps_note_project_open' ? { recorded: false }
    : { principal_id: principal, kind: 'external', is_admin: false } }));
  const access = await createCentralPrivateAccess(client, { applicationOrigin: 'http://127.0.0.1:3000' });
  assert.equal((await access.listMyNotifications(actor, { limit: 5, unread_only: true })).unread_count, 0);
  assert.deepEqual(await access.markNotificationsRead(actor, { all: true }), { unread_count: 0 });
  assert.deepEqual(await access.noteProjectOpen(actor, project), { recorded: false });
  assert.equal((await access.getMyAccess(actor)).kind, 'external');
  assert.deepEqual(calls.map(call => [call.name, call.args]), [['eps_list_my_notifications', { p_options: { limit: 5, unread_only: true } }],
    ['eps_mark_notifications_read', { p_input: { all: true } }], ['eps_note_project_open', { p_project_id: project }], ['eps_get_my_access', {}]]);
});

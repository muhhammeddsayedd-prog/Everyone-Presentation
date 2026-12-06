import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyDisplayPreferencesPatch, DEFAULT_DISPLAY_PREFERENCES, displayPreferencesDto, DomainError, parseDisplayPreferencesPatch, THEMES,
  type Actor, type DisplayPreferencesOperations } from '@eps/domain';
import { createFixtureDisplayPreferences } from '../../apps/web/lib/user-preferences';
import { handleDisplayPreferencesRequest, isDisplayPreferencesRoute } from '../../apps/web/lib/user-preferences-http';
import { implementedMcpTools, invokeMcpTool, type McpServices } from '../../apps/web/lib/mcp';
import { sessionPreferences } from '../../apps/web/lib/session-data';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

// Synthetic users only. Display preferences are the signed-in user's own record (m57).
const actor: Actor = { principal_id: 'c1300000-0000-4000-8000-0000000000b1' };
const other: Actor = { principal_id: 'c1300000-0000-4000-8000-0000000000b2' };
const now = new Date('2026-12-06T12:00:00Z');
const key = (n: number) => `synthetic-pref-key-${String(n).padStart(6, '0')}`;
const invalid = (code: string) => (error: DomainError) => error instanceof DomainError && error.code === code;

async function store(t: test.TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), 'eps-user-preferences-')); t.after(() => rm(dir, { recursive: true, force: true }));
  return { preferences: createFixtureDisplayPreferences(dir, () => now), dir };
}

test('the patch parser accepts exactly row_version and a known theme', () => {
  assert.deepEqual([...THEMES], ['dark', 'light']);
  assert.deepEqual(parseDisplayPreferencesPatch({ row_version: 0, theme: 'light' }), { row_version: 0, theme: 'light' });
  assert.deepEqual(parseDisplayPreferencesPatch({ theme: 'dark', row_version: 7 }), { row_version: 7, theme: 'dark' });
  for (const bad of [null, [], 'light', {}, { theme: 'light' }, { row_version: 0 }, { row_version: 0, theme: 'light', extra: 1 },
    { row_version: 0, theme: 'blue' }, { row_version: 0, theme: 'Light' }, { row_version: 0, theme: null }, { row_version: -1, theme: 'dark' },
    { row_version: 1.5, theme: 'dark' }, { row_version: '0', theme: 'dark' }, { row_version: Number.MAX_SAFE_INTEGER + 1, theme: 'dark' }]) {
    assert.throws(() => parseDisplayPreferencesPatch(bad), invalid('INVALID_REQUEST'), JSON.stringify(bad));
  }
});

test('the DTO is strict: three keys, known theme, never-saved has no timestamp', () => {
  assert.deepEqual(displayPreferencesDto({ theme: 'dark', row_version: 0, updated_at: null }), DEFAULT_DISPLAY_PREFERENCES);
  assert.deepEqual(displayPreferencesDto({ theme: 'light', row_version: 2, updated_at: '2026-12-06T12:00:00.123456+00:00' }),
    { theme: 'light', row_version: 2, updated_at: '2026-12-06T12:00:00.123456+00:00' });
  for (const bad of [null, { theme: 'dark', row_version: 0 }, { theme: 'dark', row_version: 0, updated_at: null, extra: true }, { theme: 'blue', row_version: 1, updated_at: now.toISOString() },
    { theme: 'dark', row_version: -1, updated_at: null }, { theme: 'dark', row_version: 1, updated_at: 'yesterday' }, { theme: 'dark', row_version: 1, updated_at: null },
    { theme: 'dark', row_version: 0, updated_at: now.toISOString() }]) {
    assert.throws(() => displayPreferencesDto(bad), invalid('CENTRAL_RESPONSE_INVALID'), JSON.stringify(bad));
  }
  assert.throws(() => applyDisplayPreferencesPatch(DEFAULT_DISPLAY_PREFERENCES, { row_version: 1, theme: 'light' }, now.toISOString()),
    (error: DomainError) => error.code === 'STALE_RESOURCE_VERSION' && error.status === 409 && error.details.current_row_version === 0);
});

test('fixture: dark by default, first save 0 -> 1, stale refused, replay by key, key reuse refused, users separate', async t => {
  const { preferences, dir } = await store(t);
  assert.deepEqual(await preferences.getDisplayPreferences(actor), { theme: 'dark', row_version: 0, updated_at: null });
  const first = await preferences.updateDisplayPreferences(actor, { row_version: 0, theme: 'light' }, { idempotencyKey: key(1) });
  assert.deepEqual(first, { theme: 'light', row_version: 1, updated_at: now.toISOString() });
  assert.deepEqual(await preferences.getDisplayPreferences(actor), first);
  // Same key and input replays the first answer; different input with that key is refused.
  assert.deepEqual(await preferences.updateDisplayPreferences(actor, { row_version: 0, theme: 'light' }, { idempotencyKey: key(1) }), first);
  await assert.rejects(preferences.updateDisplayPreferences(actor, { row_version: 0, theme: 'dark' }, { idempotencyKey: key(1) }),
    (error: DomainError) => error.code === 'IDEMPOTENCY_KEY_REUSED' && error.status === 409);
  await assert.rejects(preferences.updateDisplayPreferences(actor, { row_version: 0, theme: 'dark' }, { idempotencyKey: key(2) }),
    (error: DomainError) => error.code === 'STALE_RESOURCE_VERSION' && error.status === 409 && error.details.current_row_version === 1);
  const second = await preferences.updateDisplayPreferences(actor, { row_version: 1, theme: 'dark' }, { idempotencyKey: key(3) });
  assert.equal(second.row_version, 2); assert.equal(second.theme, 'dark');
  await assert.rejects(preferences.updateDisplayPreferences(actor, { row_version: 2, theme: 'light' }), invalid('IDEMPOTENCY_KEY_REQUIRED'));
  await assert.rejects(preferences.updateDisplayPreferences(actor, { row_version: 2, theme: 'light' }, { idempotencyKey: 'short' }), invalid('IDEMPOTENCY_KEY_REQUIRED'));
  assert.deepEqual(await preferences.getDisplayPreferences(other), DEFAULT_DISPLAY_PREFERENCES);
  // The same key is scoped per user.
  assert.equal((await preferences.updateDisplayPreferences(other, { row_version: 0, theme: 'light' }, { idempotencyKey: key(1) })).row_version, 1);
  const file = JSON.parse(await readFile(path.join(dir, 'display-preferences.json'), 'utf8'));
  assert.deepEqual(Object.keys(file.users).sort(), [actor.principal_id, other.principal_id].sort());
});

test('HTTP: GET and PATCH /me/preferences, strict body, Idempotency-Key, method and query checks', async t => {
  const { preferences } = await store(t);
  const call = (method: string, url: string, body?: unknown, idempotencyKey?: string, contentType = 'application/json') => handleDisplayPreferencesRequest(
    new Request(`http://127.0.0.1/api/v1${url}`, { method, headers: { 'content-type': contentType }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) }),
    url.split('?')[0].split('/').filter(Boolean), actor, preferences, { requestId: 'synthetic-pref-http', clientType: 'browser', idempotencyKey });
  assert.ok(isDisplayPreferencesRoute(['me', 'preferences']));
  assert.ok(!isDisplayPreferencesRoute(['me', 'preferences', 'theme'])); assert.ok(!isDisplayPreferencesRoute(['me', 'profile']));
  const read = await call('GET', '/me/preferences');
  assert.equal(read.status, 200);
  assert.deepEqual(await read.json(), { request_id: 'synthetic-pref-http', data: { theme: 'dark', row_version: 0, updated_at: null } });
  const saved = await call('PATCH', '/me/preferences', { row_version: 0, theme: 'light' }, key(10));
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).data, { theme: 'light', row_version: 1, updated_at: now.toISOString() });
  const noKey = await call('PATCH', '/me/preferences', { row_version: 1, theme: 'dark' });
  assert.equal(noKey.status, 400); assert.equal((await noKey.json()).error.code, 'IDEMPOTENCY_KEY_REQUIRED');
  for (const body of [{ row_version: 1, theme: 'blue' }, { row_version: 1, theme: 'dark', extra: true }, { theme: 'dark' }]) {
    const bad = await call('PATCH', '/me/preferences', body, key(11));
    assert.equal(bad.status, 400, JSON.stringify(body)); assert.equal((await bad.json()).error.code, 'INVALID_REQUEST');
  }
  assert.equal((await call('PATCH', '/me/preferences', '{not json', key(12))).status, 400);
  assert.equal((await call('PATCH', '/me/preferences', { row_version: 1, theme: 'dark' }, key(13), 'text/plain')).status, 400);
  assert.equal((await call('PATCH', '/me/preferences', JSON.stringify({ row_version: 1, theme: 'dark', pad: 'x'.repeat(17 * 1024) }), key(14))).status, 400);
  const stale = await call('PATCH', '/me/preferences', { row_version: 0, theme: 'dark' }, key(15));
  assert.equal(stale.status, 409); assert.equal((await stale.json()).error.code, 'STALE_RESOURCE_VERSION');
  assert.equal((await call('GET', '/me/preferences?theme=light')).status, 400);
  assert.equal((await call('PATCH', '/me/preferences?x=1', { row_version: 1, theme: 'dark' }, key(16))).status, 400);
  assert.equal((await call('DELETE', '/me/preferences')).status, 405);
  assert.equal((await call('PUT', '/me/preferences', { row_version: 1, theme: 'dark' }, key(17))).status, 405);
});

test('MCP: get_my_preferences and update_my_preferences use the same operations as the signed-in user', async t => {
  const names = implementedMcpTools().map(tool => tool.name);
  for (const name of ['get_my_preferences', 'update_my_preferences']) assert.ok(names.includes(name), name);
  const services = { studio: syntheticMcpStudio(actor.principal_id), preferences: (await store(t)).preferences } as unknown as McpServices;
  const read = await invokeMcpTool('get_my_preferences', {}, actor, services);
  assert.equal(read.isError, undefined, JSON.stringify(read.structuredContent));
  assert.deepEqual((read.structuredContent as { data: unknown }).data, { theme: 'dark', row_version: 0, updated_at: null });
  const update = await invokeMcpTool('update_my_preferences', { body: { row_version: 0, theme: 'light' }, idempotency_key: key(20) }, actor, services);
  assert.equal(update.isError, undefined, JSON.stringify(update.structuredContent));
  assert.deepEqual((update.structuredContent as { data: unknown }).data, { theme: 'light', row_version: 1, updated_at: now.toISOString() });
  const replay = await invokeMcpTool('update_my_preferences', { body: { row_version: 0, theme: 'light' }, idempotency_key: key(20) }, actor, services);
  assert.deepEqual(replay.structuredContent, { ...(update.structuredContent as object), request_id: (replay.structuredContent as { request_id: string }).request_id });
  // The tool input is validated against the published schema: no actor, no unknown theme, key required.
  assert.equal((await invokeMcpTool('update_my_preferences', { body: { row_version: 1, theme: 'blue' }, idempotency_key: key(21) }, actor, services)).isError, true);
  assert.equal((await invokeMcpTool('update_my_preferences', { body: { row_version: 1, theme: 'dark' } }, actor, services)).isError, true);
  assert.equal((await invokeMcpTool('get_my_preferences', { principal_id: other.principal_id }, actor, services)).isError, true);
  const missing = await invokeMcpTool('get_my_preferences', {}, actor, { studio: services.studio } as unknown as McpServices);
  assert.equal(missing.isError, true);
});

test('/api/session carries the saved theme, or null when preferences are unavailable', async t => {
  const { preferences } = await store(t);
  assert.deepEqual(await sessionPreferences(actor.principal_id, async () => preferences), { theme: 'dark', row_version: 0 });
  await preferences.updateDisplayPreferences(actor, { row_version: 0, theme: 'light' }, { idempotencyKey: key(30) });
  assert.deepEqual(await sessionPreferences(actor.principal_id, async () => preferences), { theme: 'light', row_version: 1 });
  const failing = { getDisplayPreferences: async () => { throw new DomainError('DEPENDENCY_UNAVAILABLE', 'down', 503); } } as unknown as DisplayPreferencesOperations;
  assert.equal(await sessionPreferences(actor.principal_id, async () => failing), null);
  assert.equal(await sessionPreferences(actor.principal_id, async () => { throw new Error('no central client'); }), null);
});

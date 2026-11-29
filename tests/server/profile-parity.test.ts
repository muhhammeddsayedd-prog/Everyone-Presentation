import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProfileFixture } from '../../packages/domain/src/profile-fixture.ts';
import { PROFILE_FIELD_KEYS } from '../../packages/domain/src/profile.ts';
import { invokeMcpTool, implementedMcpTools } from '../../apps/web/lib/mcp.ts';
import { handleProfileRequest, isProfileRoute } from '../../apps/web/lib/profile-http.ts';
import { isAppearanceRoute } from '../../apps/web/lib/appearance-http.ts';

// local_fixture service only: synthetic people, no provider, no database. The same service object backs HTTP and MCP.
const actor = { principal_id: 'c10f0000-0000-4000-8000-0000000000aa' };
const layla = 'a4f00000-0000-4000-8000-000000000001';
const studio = { async getCapabilities() { return { principal_id: actor.principal_id, capabilities: ['cast.read', 'cast.write'] }; } };
const services = (profile = createProfileFixture()) => ({ studio, specs: {}, jobs: {}, candidates: {}, profile }) as never;
type Profile = { row_version: number; fields: { key: string; effective: { source: string; value: unknown } | null; entries: unknown[] }[] };
const field = (profile: Profile, key: string) => profile.fields.find(item => item.key === key)!;

test('the three profile tools are advertised and routed before generic candidate routes', () => {
  const names = implementedMcpTools().map(tool => tool.name);
  for (const name of ['get_candidate_profile', 'update_candidate_profile', 'list_candidate_profile_fields']) assert.ok(names.includes(name), name);
  assert.equal(isProfileRoute(['candidates', layla, 'profile']), true);
  assert.equal(isProfileRoute(['candidate-profile-fields']), true);
  assert.equal(isProfileRoute(['candidates', layla, 'photos']), false);
  assert.equal(isAppearanceRoute(['candidates', layla, 'profile']), false);
});
test('MCP read → edit → clear: staff wins, Not provided hides, clear restores the parsed text; outputs validate against the catalog', async () => {
  const shared = services();
  const read = await invokeMcpTool('get_candidate_profile', { candidate_id: layla }, actor, shared);
  assert.equal(read.isError, undefined, JSON.stringify(read.structuredContent));
  const before = (read.structuredContent as { data: Profile }).data;
  assert.equal(before.fields.length, PROFILE_FIELD_KEYS.length);
  assert.deepEqual(field(before, 'height_cm').effective, { source: 'facts_parse', value: 168, raw: '168', as_of: null, evidence: { kind: 'facts', text: 'Height: 168; weight: 55. Units not stated.' }, set_by: null, set_at: '2026-11-09T10:00:00.000Z' });
  const edited = await invokeMcpTool('update_candidate_profile', { candidate_id: layla, idempotency_key: 'profile-mcp-edit-000001', body: { row_version: 1, changes: [
    { key: 'height_cm', action: 'set', value: 170, raw: '170 cm' }, { key: 'weight_kg', action: 'not_provided' },
    { key: 'top_size', action: 'set', value: { system: 'letter', value: 'M' } }, { key: 'hair_length', action: 'set', value: 'short' }] } }, actor, shared);
  assert.equal(edited.isError, undefined, JSON.stringify(edited.structuredContent));
  const after = (edited.structuredContent as { data: Profile }).data;
  assert.equal(after.row_version, 2);
  assert.equal(field(after, 'height_cm').effective!.source, 'staff'); assert.equal(field(after, 'height_cm').effective!.value, 170);
  assert.equal(field(after, 'weight_kg').effective!.value, null);
  assert.equal(field(after, 'hair_length').effective!.value, 'short'); assert.equal(field(after, 'hair_length').entries.length, 2, 'archive entry kept beside the staff correction');
  const replay = await invokeMcpTool('update_candidate_profile', { candidate_id: layla, idempotency_key: 'profile-mcp-edit-000001', body: { row_version: 1, changes: [
    { key: 'height_cm', action: 'set', value: 170, raw: '170 cm' }, { key: 'weight_kg', action: 'not_provided' },
    { key: 'top_size', action: 'set', value: { system: 'letter', value: 'M' } }, { key: 'hair_length', action: 'set', value: 'short' }] } }, actor, shared);
  assert.equal((replay.structuredContent as { data: Profile }).data.row_version, 2);
  const stale = await invokeMcpTool('update_candidate_profile', { candidate_id: layla, idempotency_key: 'profile-mcp-edit-000002', body: { row_version: 1, changes: [{ key: 'height_cm', action: 'clear' }] } }, actor, shared);
  assert.equal(stale.isError, true); assert.match(JSON.stringify(stale.structuredContent), /STALE_RESOURCE_VERSION/u);
  const cleared = await invokeMcpTool('update_candidate_profile', { candidate_id: layla, idempotency_key: 'profile-mcp-edit-000003', body: { row_version: 2, changes: [{ key: 'height_cm', action: 'clear' }] } }, actor, shared);
  assert.equal(field((cleared.structuredContent as { data: Profile }).data, 'height_cm').effective!.source, 'facts_parse');
});
test('the published schema refuses bad bodies before the service; values are checked against the registry', async () => {
  const shared = services();
  for (const body of [
    { row_version: 1, changes: [{ key: 'height_cm', action: 'set' }] },
    { row_version: 1, changes: [{ key: 'not_a_field', action: 'clear' }] },
    { row_version: 1, changes: [{ key: 'height_cm', action: 'delete' }] },
    { row_version: 1, changes: [] },
  ]) {
    const result = await invokeMcpTool('update_candidate_profile', { candidate_id: layla, idempotency_key: 'profile-mcp-bad-0000001', body }, actor, shared);
    assert.equal(result.isError, true, JSON.stringify(body));
  }
  const range = await invokeMcpTool('update_candidate_profile', { candidate_id: layla, idempotency_key: 'profile-mcp-bad-0000002', body: { row_version: 1, changes: [{ key: 'height_cm', action: 'set', value: 400 }] } }, actor, shared);
  assert.equal(range.isError, true); assert.match(JSON.stringify(range.structuredContent), /VALIDATION_FAILED/u);
  const size = await invokeMcpTool('update_candidate_profile', { candidate_id: layla, idempotency_key: 'profile-mcp-bad-0000003', body: { row_version: 1, changes: [{ key: 'shoe_size', action: 'set', value: { system: 'letter', value: 'M' } }] } }, actor, shared);
  assert.equal(size.isError, true);
});
test('HTTP shares the service; the registry lists units and the single client-visible field', async () => {
  const shared = createProfileFixture();
  const fields = await handleProfileRequest(new Request('http://127.0.0.1/api/v1/candidate-profile-fields'), ['candidate-profile-fields'], actor, shared, { requestId: 'r1' });
  const registry = (await fields.json() as { data: { version: string; fields: { key: string; unit?: string; visibility: string }[] } }).data;
  assert.equal(registry.version, 'candidate-profile-fields.v1');
  assert.equal(registry.fields.find(item => item.key === 'height_cm')!.unit, 'cm');
  assert.equal(registry.fields.find(item => item.key === 'weight_kg')!.unit, 'kg');
  assert.deepEqual(registry.fields.filter(item => item.visibility === 'client').map(item => item.key), ['height_cm']);
  const patched = await handleProfileRequest(new Request(`http://127.0.0.1/api/v1/candidates/${layla}/profile`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ row_version: 1, changes: [{ key: 'shoe_size', action: 'set', value: { system: 'eu', value: 42 } }] }) }), ['candidates', layla, 'profile'], actor, shared,
    { requestId: 'r2', idempotencyKey: 'profile-http-edit-00001' });
  assert.equal(patched.status, 200);
  const viaMcp = await invokeMcpTool('get_candidate_profile', { candidate_id: layla }, actor, services(shared));
  assert.deepEqual(field((viaMcp.structuredContent as { data: Profile }).data, 'shoe_size').effective!.value, { system: 'eu', value: 42 });
  const listed = await invokeMcpTool('list_candidate_profile_fields', {}, actor, services(shared));
  assert.equal(listed.isError, undefined, JSON.stringify(listed.structuredContent));
});

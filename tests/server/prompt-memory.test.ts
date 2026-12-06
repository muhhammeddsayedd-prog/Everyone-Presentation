import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyPromptMemoryPatch, EMPTY_PROMPT_MEMORY, parsePromptMemoryPatch, promptMemoryDto, type Actor } from '@eps/domain';
import { handlePromptMemoryRequest, isPromptMemoryRoute } from '../../apps/web/lib/home-http';
import { createFixturePromptMemory } from '../../apps/web/lib/prompt-memory';
import { implementedMcpTools, invokeMcpTool, type McpServices } from '../../apps/web/lib/mcp';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

// Cycle 13 (m52): the user's own Claude prompt memory. Synthetic records and users only.
const actor: Actor = { principal_id: 'c1300000-0000-4000-8000-0000000000a1' };
const other: Actor = { principal_id: 'c1300000-0000-4000-8000-0000000000a2' };
const now = new Date('2026-12-06T10:00:00Z');
const P1 = 'c1300000-0000-4000-8000-000000000001';

test('prompt memory patches accept only their documented shapes', () => {
  assert.deepEqual(parsePromptMemoryPatch({ row_version: 0, clear: true }), { row_version: 0, clear: true });
  assert.deepEqual(parsePromptMemoryPatch({ row_version: 2, remember: [{ kind: 'project', label: 'Harbour', ref: { project_id: P1 } }, { kind: 'role', label: 'Mother', ref: {} }] }),
    { row_version: 2, remember: [{ kind: 'project', label: 'Harbour', ref: { project_id: P1 } }, { kind: 'role', label: 'Mother' }] }, 'an empty reference is dropped');
  for (const bad of [
    { row_version: 0 }, { row_version: 0, clear: true, remember: [{ kind: 'role', label: 'R' }] }, { row_version: 0, clear: false }, { row_version: -1, clear: true },
    { row_version: 0, remember: [] }, { row_version: 0, remember: Array.from({ length: 13 }, () => ({ kind: 'role', label: 'R' })) },
    { row_version: 0, remember: [{ kind: 'text', label: 'R' }] }, { row_version: 0, remember: [{ kind: 'role', label: '   ' }] },
    { row_version: 0, remember: [{ kind: 'role', label: 'x'.repeat(201) }] }, { row_version: 0, remember: [{ kind: 'role', label: 'a\nb' }] },
    { row_version: 0, remember: [{ kind: 'role', label: 'R', ref: { secret: P1 } }] }, { row_version: 0, remember: [{ kind: 'role', label: 'R', ref: { role_id: 'nope' } }] },
    { row_version: 0, remember: [{ kind: 'role', label: 'R', extra: 1 }] }, { row_version: 0, clear: true, extra: 1 },
  ]) assert.throws(() => parsePromptMemoryPatch(bad), { code: 'INVALID_REQUEST' }, JSON.stringify(bad));
});

test('remembering puts values first, counts the same value once, keeps 5 per kind; clear empties', () => {
  let memory = applyPromptMemoryPatch(EMPTY_PROMPT_MEMORY, { row_version: 0, remember: [{ kind: 'person', label: 'A' }, { kind: 'person', label: 'B' }] }, '2026-12-06T10:00:00.000Z');
  assert.deepEqual(memory.entries.person?.map(item => item.label), ['A', 'B']);
  memory = applyPromptMemoryPatch(memory, { row_version: 1, remember: [{ kind: 'person', label: 'B' }, { kind: 'person', label: 'C' }, { kind: 'person', label: 'D' }, { kind: 'person', label: 'E' }, { kind: 'person', label: 'F' }] }, '2026-12-06T10:01:00.000Z');
  assert.deepEqual(memory.entries.person?.map(item => item.label), ['B', 'C', 'D', 'E', 'F']);
  memory = applyPromptMemoryPatch(memory, { row_version: 2, remember: [{ kind: 'project', label: 'Harbour', ref: { project_id: P1 } }, { kind: 'project', label: 'Harbour' }] }, '2026-12-06T10:02:00.000Z');
  assert.equal(memory.entries.project?.length, 2, 'a different reference is a different value');
  assert.deepEqual(promptMemoryDto(JSON.parse(JSON.stringify(memory))), memory);
  assert.throws(() => applyPromptMemoryPatch(memory, { row_version: 1, clear: true }, '2026-12-06T10:03:00.000Z'), { code: 'STALE_RESOURCE_VERSION' });
  const cleared = applyPromptMemoryPatch(memory, { row_version: 3, clear: true }, '2026-12-06T10:03:00.000Z');
  assert.deepEqual(cleared, { entries: {}, row_version: 4, updated_at: '2026-12-06T10:03:00.000Z' });
  assert.throws(() => promptMemoryDto({ entries: { text: [] }, row_version: 1, updated_at: '2026-12-06T10:00:00Z' }), { code: 'CENTRAL_RESPONSE_INVALID' });
  assert.throws(() => promptMemoryDto({ entries: {}, row_version: 1, updated_at: null }), { code: 'CENTRAL_RESPONSE_INVALID' });
});

test('fixture prompt memory over HTTP: default, idempotent replay, key reuse and stale refused, per user; clear drops old replies', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'eps-prompt-memory-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createFixturePromptMemory(dir, () => now);
  assert.equal(isPromptMemoryRoute(['me', 'prompt-memory']), true); assert.equal(isPromptMemoryRoute(['me', 'onboarding']), false);
  const context = { requestId: 'synthetic-request', idempotencyKey: 'synthetic-prompt-memory-0001', clientType: 'browser' as const };
  const url = 'http://127.0.0.1/api/v1/me/prompt-memory';
  const read = await handlePromptMemoryRequest(new Request(url), ['me', 'prompt-memory'], actor, store, context);
  assert.deepEqual((await read.json()).data, { entries: {}, row_version: 0, updated_at: null });
  const patch = (body: unknown, key = context.idempotencyKey, who = actor) => handlePromptMemoryRequest(new Request(url, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    ['me', 'prompt-memory'], who, store, { ...context, idempotencyKey: key });
  const first = await patch({ row_version: 0, remember: [{ kind: 'project', label: 'Synthetic Harbour', ref: { project_id: P1 } }] });
  assert.equal(first.status, 200); const saved = (await first.json()).data;
  assert.deepEqual(saved.entries.project, [{ label: 'Synthetic Harbour', ref: { project_id: P1 }, used_at: now.toISOString() }]);
  assert.deepEqual((await (await patch({ row_version: 0, remember: [{ kind: 'project', label: 'Synthetic Harbour', ref: { project_id: P1 } }] })).json()).data, saved);
  assert.equal((await (await patch({ row_version: 0, remember: [{ kind: 'role', label: 'Other' }] })).json()).error.code, 'IDEMPOTENCY_KEY_REUSED');
  const stale = await patch({ row_version: 0, remember: [{ kind: 'role', label: 'Other' }] }, 'synthetic-prompt-memory-0002');
  assert.equal(stale.status, 409); assert.equal((await stale.json()).error.code, 'STALE_RESOURCE_VERSION');
  assert.equal((await (await patch({ row_version: 1, clear: true }, '')).json()).error.code, 'IDEMPOTENCY_KEY_REQUIRED');
  assert.equal((await patch({ row_version: 0, remember: [{ kind: 'role', label: 'Twin' }] }, context.idempotencyKey, other)).status, 200, 'another user is independent');
  assert.equal((await store.getPromptMemory(actor)).entries.role, undefined);
  assert.equal((await patch({ row_version: 1, remember: [{ kind: 'text', label: 'x' }] }, 'synthetic-prompt-memory-0003')).status, 400);
  assert.equal((await handlePromptMemoryRequest(new Request(`${url}?x=1`), ['me', 'prompt-memory'], actor, store, context)).status, 400);
  assert.equal((await handlePromptMemoryRequest(new Request(url, { method: 'DELETE' }), ['me', 'prompt-memory'], actor, store, context)).status, 405);
  const cleared = await patch({ row_version: 1, clear: true }, 'synthetic-prompt-memory-0004');
  assert.deepEqual((await cleared.json()).data, { entries: {}, row_version: 2, updated_at: now.toISOString() });
  const file = JSON.parse(await readFile(path.join(dir, 'prompt-memory.json'), 'utf8')) as { replies: Record<string, { reply: unknown }> };
  assert.equal(Object.entries(file.replies).filter(([key, value]) => key.startsWith(actor.principal_id) && JSON.stringify(value).includes('Synthetic Harbour')).length, 0, 'clear drops the replies that carried the values');
  assert.ok(Object.keys(file.replies).some(key => key.startsWith(other.principal_id)), 'other users keep theirs');
});

test('MCP advertises prompt memory and runs it through the same handler', async t => {
  const names = implementedMcpTools(true, true, true, true, true).map(tool => tool.name);
  for (const name of ['get_prompt_memory', 'update_prompt_memory']) assert.ok(names.includes(name), name);
  const dir = await mkdtemp(path.join(tmpdir(), 'eps-prompt-memory-mcp-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const services = { studio: syntheticMcpStudio(actor.principal_id), promptMemory: createFixturePromptMemory(dir, () => now) } as unknown as McpServices;
  const update = await invokeMcpTool('update_prompt_memory', { body: { row_version: 0, remember: [{ kind: 'role', label: 'Young mother' }] }, idempotency_key: 'synthetic-mcp-prompt-0001' }, actor, services);
  assert.equal(update.isError, undefined, JSON.stringify(update.structuredContent));
  const read = await invokeMcpTool('get_prompt_memory', {}, actor, services);
  assert.equal((read.structuredContent as { data: { entries: { role: { label: string }[] } } }).data.entries.role[0].label, 'Young mother');
  const missing = await invokeMcpTool('get_prompt_memory', {}, actor, { studio: services.studio } as unknown as McpServices);
  assert.equal(missing.isError, true);
});

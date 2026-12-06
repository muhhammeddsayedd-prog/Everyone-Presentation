import assert from 'node:assert/strict';
import test from 'node:test';
import { DomainError, type Actor, type CopyList, type CopyOperations, type MutationContext } from '@eps/domain';
import { handleCopiesRequest, isCopiesRoute } from '../../apps/web/lib/copies-http';
import { implementedMcpTools, invokeMcpTool, type McpServices } from '../../apps/web/lib/mcp';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

// Synthetic ids and an in-memory stand-in for the central copy service.
const actor: Actor = { principal_id: 'c4100000-0000-4000-8000-0000000000a1' };
const ws = 'c4100000-0000-4000-8000-00000000d001';
const slot = 'c4100000-0000-4000-8000-0000000e0201';
const copyId = 'c4100000-0000-4000-8000-0000000c0001';
const stamp = '2026-12-04T15:02:37.241764+00:00';
const list = (version: number, copies = true): CopyList => ({ workspace_id: ws, workspace_row_version: version,
  copies: copies ? [{ id: copyId, workspace_id: ws, title: null, subtitle: null, slot_ids: [slot], row_version: 1, created_at: stamp, updated_at: stamp }] : [] });

function service() {
  const calls: [string, string, unknown, string | undefined][] = [];
  const record = (name: string, id: string, input: unknown, context?: MutationContext) => {
    if (!context?.idempotencyKey && name !== 'list') throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Synthetic', 400);
    calls.push([name, id, input, context?.clientType]);
  };
  const copies: CopyOperations = {
    async listCopies(_actor, id) { record('list', id, null); return list(1, false); },
    async createCopy(_actor, id, input, context) { record('create', id, input, context); return { ...list(input.row_version + 1), copy_id: copyId }; },
    async updateCopy(_actor, id, input, context) { record('update', id, input, context); return list(input.row_version + 1); },
    async setCopySlots(_actor, id, input, context) { record('slots', id, input, context); return list(input.row_version + 1); },
    async ungroupCopy(_actor, id, input, context) { record('ungroup', id, input, context); return list(input.row_version + 1, false); },
    async setSlidesHidden(_actor, id, input, context) {
      record('hidden', id, input, context);
      return { workspace_id: ws, workspace_row_version: input.row_version + 1, hidden: input.hidden,
        slots: input.slot_ids.map(slotId => ({ id: slotId, role_id: ws, label: 'Slot 1', sort_order: 0, row_version: 2, archived: false, hidden: input.hidden })) };
    },
  };
  return { copies, calls };
}
const send = (method: string, path: string, body?: unknown) => new Request(`http://127.0.0.1/api/v1/${path}`, { method,
  ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) });

test('copy HTTP routes map to the shared operations with the workspace row_version and Idempotency-Key', async () => {
  assert.equal(isCopiesRoute(['workspaces', ws, 'copies']), true);
  assert.equal(isCopiesRoute(['copies', copyId]), true);
  assert.equal(isCopiesRoute(['copies', copyId, 'slots']), true);
  assert.equal(isCopiesRoute(['copies', copyId, 'ungroup']), true);
  assert.equal(isCopiesRoute(['copies', copyId, 'archive']), false);
  assert.equal(isCopiesRoute(['workspaces', ws, 'scenes']), false);
  const { copies, calls } = service();
  const context = { requestId: 'synthetic-request', idempotencyKey: 'synthetic-copies-key-000001', clientType: 'browser' as const };
  const listed = await handleCopiesRequest(send('GET', `workspaces/${ws}/copies`), ['workspaces', ws, 'copies'], actor, copies, context);
  assert.equal(listed.status, 200); assert.deepEqual((await listed.json()).data, list(1, false));
  const created = await handleCopiesRequest(send('POST', `workspaces/${ws}/copies`, { row_version: 1, slot_ids: [slot], title: '  ' }), ['workspaces', ws, 'copies'], actor, copies, context);
  assert.equal(created.status, 201); assert.equal((await created.json()).data.copy_id, copyId);
  assert.equal((await handleCopiesRequest(send('PATCH', `copies/${copyId}`, { row_version: 2, subtitle: 'Night' }), ['copies', copyId], actor, copies, context)).status, 200);
  assert.equal((await handleCopiesRequest(send('PUT', `copies/${copyId}/slots`, { row_version: 3, slot_ids: [] }), ['copies', copyId, 'slots'], actor, copies, context)).status, 200);
  assert.equal((await handleCopiesRequest(send('POST', `copies/${copyId}/ungroup`, { row_version: 4 }), ['copies', copyId, 'ungroup'], actor, copies, context)).status, 200);
  assert.deepEqual(calls, [
    ['list', ws, null, undefined],
    ['create', ws, { row_version: 1, slot_ids: [slot], title: null }, 'browser'],
    ['update', copyId, { row_version: 2, subtitle: 'Night' }, 'browser'],
    ['slots', copyId, { row_version: 3, slot_ids: [] }, 'browser'],
    ['ungroup', copyId, { row_version: 4 }, 'browser'],
  ]);
  // Refusals: unknown keys, query parameters, unsupported methods.
  const bad = await handleCopiesRequest(send('PATCH', `copies/${copyId}`, { row_version: 2, colour: 'red' }), ['copies', copyId], actor, copies, context);
  assert.equal(bad.status, 400); assert.equal((await bad.json()).error.code, 'VALIDATION_FAILED');
  assert.equal((await handleCopiesRequest(send('GET', `workspaces/${ws}/copies?all=1`), ['workspaces', ws, 'copies'], actor, copies, context)).status, 400);
  assert.equal((await handleCopiesRequest(send('DELETE', `copies/${copyId}`), ['copies', copyId], actor, copies, context)).status, 405);
});

test('copy MCP tools: advertised and routed through the same handler', async () => {
  const names = implementedMcpTools(true, true, true, true, true).map(tool => tool.name);
  for (const name of ['list_copies', 'create_copy', 'update_copy', 'set_copy_slots', 'ungroup_copy']) assert.ok(names.includes(name), name);
  const { copies, calls } = service();
  const services = { studio: syntheticMcpStudio(actor.principal_id), copies } as unknown as McpServices;
  const listed = await invokeMcpTool('list_copies', { workspace_id: ws }, actor, services);
  assert.equal(listed.isError, undefined, JSON.stringify(listed.structuredContent));
  const created = await invokeMcpTool('create_copy', { workspace_id: ws, idempotency_key: 'synthetic-mcp-copies-0001', body: { row_version: 1, slot_ids: [slot], title: 'Opening' } }, actor, services);
  assert.equal(created.isError, undefined, JSON.stringify(created.structuredContent));
  const slots = await invokeMcpTool('set_copy_slots', { copy_id: copyId, idempotency_key: 'synthetic-mcp-copies-0002', body: { row_version: 2, slot_ids: [slot] } }, actor, services);
  assert.equal(slots.isError, undefined, JSON.stringify(slots.structuredContent));
  const ungroup = await invokeMcpTool('ungroup_copy', { copy_id: copyId, idempotency_key: 'synthetic-mcp-copies-0003', body: { row_version: 3 } }, actor, services);
  assert.equal(ungroup.isError, undefined, JSON.stringify(ungroup.structuredContent));
  assert.deepEqual(calls.map(call => [call[0], call[3]]), [['list', undefined], ['create', 'mcp'], ['slots', 'mcp'], ['ungroup', 'mcp']]);
  const missingKey = await invokeMcpTool('update_copy', { copy_id: copyId, body: { row_version: 2, title: 'x' } }, actor, services);
  assert.equal(missingKey.isError, true);
  const unavailable = await invokeMcpTool('list_copies', { workspace_id: ws }, actor, { studio: services.studio } as unknown as McpServices);
  assert.equal(unavailable.isError, true);
});

test('hidden slides: POST /workspaces/{id}/slides/hidden and the set_slides_hidden MCP tool share the copy service', async () => {
  assert.equal(isCopiesRoute(['workspaces', ws, 'slides', 'hidden']), true);
  assert.equal(isCopiesRoute(['workspaces', ws, 'slides']), false);
  assert.equal(isCopiesRoute(['workspaces', ws, 'slides', 'shown']), false);
  const { copies, calls } = service();
  const context = { requestId: 'synthetic-request', idempotencyKey: 'synthetic-hidden-key-000001', clientType: 'browser' as const };
  const path = ['workspaces', ws, 'slides', 'hidden'];
  const hidden = await handleCopiesRequest(send('POST', `workspaces/${ws}/slides/hidden`, { row_version: 4, slot_ids: [slot], hidden: true }), path, actor, copies, context);
  assert.equal(hidden.status, 200); const body = (await hidden.json()).data;
  assert.equal(body.hidden, true); assert.equal(body.workspace_row_version, 5); assert.equal(body.slots[0].hidden, true);
  // Refusals: hidden must be a boolean, slot ids are required and unique, only POST.
  for (const bad of [{ row_version: 4, slot_ids: [slot], hidden: 'yes' }, { row_version: 4, slot_ids: [], hidden: true }, { row_version: 4, slot_ids: [slot, slot], hidden: true }, { row_version: 4, slot_ids: [slot] }]) {
    const answer = await handleCopiesRequest(send('POST', `workspaces/${ws}/slides/hidden`, bad), path, actor, copies, context);
    assert.equal(answer.status, 400, JSON.stringify(bad));
  }
  assert.equal((await handleCopiesRequest(send('GET', `workspaces/${ws}/slides/hidden`), path, actor, copies, context)).status, 405);
  const names = implementedMcpTools(true, true, true, true, true).map(tool => tool.name);
  assert.ok(names.includes('set_slides_hidden'));
  const services = { studio: syntheticMcpStudio(actor.principal_id), copies } as unknown as McpServices;
  const shown = await invokeMcpTool('set_slides_hidden', { workspace_id: ws, idempotency_key: 'synthetic-mcp-hidden-0001', body: { row_version: 5, slot_ids: [slot], hidden: false } }, actor, services);
  assert.equal(shown.isError, undefined, JSON.stringify(shown.structuredContent));
  const missingKey = await invokeMcpTool('set_slides_hidden', { workspace_id: ws, body: { row_version: 5, slot_ids: [slot], hidden: false } }, actor, services);
  assert.equal(missingKey.isError, true);
  assert.deepEqual(calls.map(call => [call[0], call[3]]), [['hidden', 'browser'], ['hidden', 'mcp']]);
});

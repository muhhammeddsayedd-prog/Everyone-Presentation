import assert from 'node:assert/strict';
import test from 'node:test';
import { DomainError, type Actor, type MutationContext, type ProjectAvailabilityOperations } from '@eps/domain';
import { handleProjectAvailabilityRequest, isProjectAvailabilityRoute } from '../../apps/web/lib/project-availability-http';
import { implementedMcpTools, invokeMcpTool, type McpServices } from '../../apps/web/lib/mcp';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

// Synthetic ids and an in-memory stand-in for the central availability service (package K).
const actor: Actor = { principal_id: 'c6b00000-0000-4000-8000-0000000000a1' };
const ws = 'c6b00000-0000-4000-8000-00000000d001';
const f1 = 'c6b00000-0000-4000-8000-0000000000f1';
const saved = { workspace_candidate_id: f1, status: 'checking' as const, note: null, available_from: null, available_until: '2027-01-20', changed_by_name: 'Dana Producer', changed_at: '2026-12-08T10:00:00.000Z', row_version: 1 };

function service() {
  const calls: [string, string, unknown, string | undefined][] = [];
  const availability: ProjectAvailabilityOperations = {
    async listProjectAvailability(_actor, id) { calls.push(['list', id, null, undefined]); return { workspace_id: id, items: [saved] }; },
    async setProjectAvailability(_actor, id, input, context?: MutationContext) {
      if (!context?.idempotencyKey) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Synthetic', 400);
      calls.push(['set', id, input, context.clientType]);
      return { workspace_id: id, status: input.status, people: input.workspace_candidate_ids.map(person => ({ workspace_candidate_id: person, availability: input.status ? { ...saved, workspace_candidate_id: person, status: input.status } : null })) };
    },
  };
  return { availability, calls };
}
const send = (method: string, path: string, body?: unknown) => new Request(`http://127.0.0.1/api/v1/${path}`, { method,
  ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) });

test('availability HTTP: GET lists, POST sets through the shared service; strict body, no query, other methods refused', async () => {
  assert.equal(isProjectAvailabilityRoute(['workspaces', ws, 'availability']), true);
  assert.equal(isProjectAvailabilityRoute(['workspaces', ws, 'availability', 'x']), false);
  assert.equal(isProjectAvailabilityRoute(['workspaces', ws, 'copies']), false);
  const { availability, calls } = service(); const s = ['workspaces', ws, 'availability'];
  const context = { requestId: 'synthetic-request', idempotencyKey: 'synthetic-availability-0001', clientType: 'browser' as const };
  const listed = await handleProjectAvailabilityRequest(send('GET', `workspaces/${ws}/availability`), s, actor, availability, context);
  assert.equal(listed.status, 200); assert.equal((await listed.json()).data.items[0].status, 'checking');
  const set = await handleProjectAvailabilityRequest(send('POST', `workspaces/${ws}/availability`, { workspace_candidate_ids: [f1], status: 'available', note: ' Call first ' }), s, actor, availability, context);
  assert.equal(set.status, 200); assert.equal((await set.json()).data.people[0].availability.status, 'available');
  assert.deepEqual(calls, [['list', ws, null, undefined], ['set', ws, { workspace_candidate_ids: [f1], status: 'available', note: 'Call first' }, 'browser']]);
  const bad = await handleProjectAvailabilityRequest(send('POST', `workspaces/${ws}/availability`, { workspace_candidate_ids: [f1], status: 'maybe' }), s, actor, availability, context);
  assert.equal(bad.status, 400); assert.equal((await bad.json()).error.code, 'VALIDATION_FAILED');
  assert.equal((await handleProjectAvailabilityRequest(send('GET', `workspaces/${ws}/availability?all=1`), s, actor, availability, context)).status, 400);
  assert.equal((await handleProjectAvailabilityRequest(send('DELETE', `workspaces/${ws}/availability`), s, actor, availability, context)).status, 405);
});

test('availability MCP tools: advertised and routed through the same handler (Claude has the UI action)', async () => {
  const names = implementedMcpTools(true, true, true, true, true).map(tool => tool.name);
  for (const name of ['list_project_availability', 'set_project_availability']) assert.ok(names.includes(name), name);
  const { availability, calls } = service();
  const services = { studio: syntheticMcpStudio(actor.principal_id), availability } as unknown as McpServices;
  const listed = await invokeMcpTool('list_project_availability', { workspace_id: ws }, actor, services);
  assert.equal(listed.isError, undefined, JSON.stringify(listed.structuredContent));
  const set = await invokeMcpTool('set_project_availability', { workspace_id: ws, idempotency_key: 'synthetic-mcp-availability-01',
    body: { workspace_candidate_ids: [f1], status: 'not_available', available_from: '2027-01-12', available_until: '2027-01-20' } }, actor, services);
  assert.equal(set.isError, undefined, JSON.stringify(set.structuredContent));
  const cleared = await invokeMcpTool('set_project_availability', { workspace_id: ws, idempotency_key: 'synthetic-mcp-availability-02', body: { workspace_candidate_ids: [f1], status: null } }, actor, services);
  assert.equal(cleared.isError, undefined, JSON.stringify(cleared.structuredContent));
  assert.deepEqual(calls.map(call => [call[0], call[3]]), [['list', undefined], ['set', 'mcp'], ['set', 'mcp']]);
  const badDate = await invokeMcpTool('set_project_availability', { workspace_id: ws, idempotency_key: 'synthetic-mcp-availability-03', body: { workspace_candidate_ids: [f1], status: 'available', available_from: '12/01/2027' } }, actor, services);
  assert.equal(badDate.isError, true);
  const missingKey = await invokeMcpTool('set_project_availability', { workspace_id: ws, body: { workspace_candidate_ids: [f1], status: 'available' } }, actor, services);
  assert.equal(missingKey.isError, true);
  const unavailable = await invokeMcpTool('list_project_availability', { workspace_id: ws }, actor, { studio: services.studio } as unknown as McpServices);
  assert.equal(unavailable.isError, true);
});

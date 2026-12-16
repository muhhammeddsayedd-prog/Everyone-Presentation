import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { claudeConnectionDto, DomainError, NOT_CONNECTED, type Actor } from '@eps/domain';
import { createFixtureClaudeConnection } from '../../apps/web/lib/claude-connection';
import { handleClaudeConnectionRequest, isClaudeConnectionRoute } from '../../apps/web/lib/claude-connection-http';
import { implementedMcpTools, invokeMcpTool, type McpServices } from '../../apps/web/lib/mcp';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

// Synthetic users only. The Claude connection is read from the signed-in user's own connector sessions (m81).
const actor: Actor = { principal_id: 'c1800000-0000-4000-8000-0000000000c1' };
const other: Actor = { principal_id: 'c1800000-0000-4000-8000-0000000000c2' };
const contract = (error: DomainError) => error instanceof DomainError && error.code === 'CENTRAL_RESPONSE_INVALID';

async function store(t: test.TestContext, users?: Record<string, unknown>) {
  const dir = await mkdtemp(path.join(tmpdir(), 'eps-claude-connection-')); t.after(() => rm(dir, { recursive: true, force: true }));
  if (users) await writeFile(path.join(dir, 'claude-connection.json'), JSON.stringify({ users }), 'utf8');
  return createFixtureClaudeConnection(dir);
}

test('the DTO is strict: connected agrees with a bounded session count', () => {
  assert.deepEqual(claudeConnectionDto({ connected: false, sessions: 0 }), NOT_CONNECTED);
  assert.deepEqual(claudeConnectionDto({ sessions: 3, connected: true }), { connected: true, sessions: 3 });
  assert.deepEqual(claudeConnectionDto({ connected: true, sessions: 99 }), { connected: true, sessions: 99 });
  for (const bad of [null, [], {}, { connected: true }, { sessions: 1 }, { connected: true, sessions: 0 }, { connected: false, sessions: 1 },
    { connected: 'yes', sessions: 1 }, { connected: true, sessions: 1.5 }, { connected: true, sessions: 100 }, { connected: true, sessions: -1 },
    { connected: true, sessions: 1, since: null }]) {
    assert.throws(() => claudeConnectionDto(bad), contract, JSON.stringify(bad));
  }
});

test('the development store reads each user on their own, not connected by default', async t => {
  const connection = await store(t, { [actor.principal_id]: { connected: true, sessions: 1 } });
  assert.deepEqual(await connection.getClaudeConnection(actor), { connected: true, sessions: 1 });
  assert.deepEqual(await connection.getClaudeConnection(other), NOT_CONNECTED);
  assert.deepEqual(await (await store(t)).getClaudeConnection(actor), NOT_CONNECTED);
});

test('HTTP: GET /me/claude-connection only, without query parameters', async t => {
  const connection = await store(t, { [actor.principal_id]: { connected: true, sessions: 2 } });
  assert.ok(isClaudeConnectionRoute(['me', 'claude-connection']));
  for (const segments of [['me'], ['me', 'claude'], ['me', 'claude-connection', 'x'], ['claude-connection']]) assert.equal(isClaudeConnectionRoute(segments), false);
  const context = { requestId: '00000000-0000-4000-8000-000000000181' };
  const ok = await handleClaudeConnectionRequest(new Request('http://studio.test/api/v1/me/claude-connection'), ['me', 'claude-connection'], actor, connection, context);
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json() as { data: unknown }).data, { connected: true, sessions: 2 });
  const post = await handleClaudeConnectionRequest(new Request('http://studio.test/api/v1/me/claude-connection', { method: 'POST' }), ['me', 'claude-connection'], actor, connection, context);
  assert.equal(post.status, 405);
  const query = await handleClaudeConnectionRequest(new Request('http://studio.test/api/v1/me/claude-connection?user=x'), ['me', 'claude-connection'], actor, connection, context);
  assert.equal(query.status, 400);
});

test('MCP: get_my_claude_connection uses the same operation as the signed-in user and takes no input', async t => {
  assert.ok(implementedMcpTools().some(tool => tool.name === 'get_my_claude_connection'));
  const services = { studio: syntheticMcpStudio(actor.principal_id), claudeConnection: await store(t, { [actor.principal_id]: { connected: true, sessions: 1 } }) } as unknown as McpServices;
  const read = await invokeMcpTool('get_my_claude_connection', {}, actor, services);
  assert.equal(read.isError, undefined, JSON.stringify(read.structuredContent));
  assert.deepEqual((read.structuredContent as { data: unknown }).data, { connected: true, sessions: 1 });
  const smuggled = await invokeMcpTool('get_my_claude_connection', { principal_id: other.principal_id }, actor, services);
  assert.equal(smuggled.isError, true);
});

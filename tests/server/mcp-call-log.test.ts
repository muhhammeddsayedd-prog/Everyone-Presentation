import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { DomainError, callScopeIds, parseToolCallReportQuery, sanitizeAgentLabel, toolCallReportDto, type Actor, type ToolCallReport } from '@eps/domain';
import { recordMcpCall } from '../../packages/central/src/call-log.ts';
import { createBearerUserClient } from '../../packages/central/src/client.ts';
import { createCentralCallLog } from '../../packages/central/src/call-log.ts';
import { createStudioMcpServer, observeMcpToolCall, mcpResultCode, type McpServices, type McpToolCall } from '../../apps/web/lib/mcp.ts';
import { mcpCallLogEntry } from '../../apps/web/lib/mcp-http.ts';
import { handleCallLogRequest, isCallLogRoute } from '../../apps/web/lib/call-log-http.ts';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

// Synthetic ids only (c19 S8).
const WS = 'c1980000-0000-4000-8000-00000000d001';
const PROJECT = 'c1980000-0000-4000-8000-00000000c001';
const actor: Actor = { principal_id: 'synthetic-producer' };
const stats = (extra: Record<string, unknown>): never => ({ ...extra, calls: 3, failures: 1, failures_by_code: { DATABASE_BUSY: 1 }, p50_ms: 210, p95_ms: 460,
  total_ms: 900, first_call_at: '2026-12-16T09:00:00.000000Z', last_call_at: '2026-12-16T09:05:00.000000Z' }) as never;
const REPORT: ToolCallReport = { workspace_id: WS, from: '2026-12-16T08:00:00.000000Z', to: '2026-12-16T10:00:00.000000Z', retention_days: 30,
  totals: stats({}), by_tool: [stats({ tool: 'find_people' })], by_agent: [stats({ agent: 'matcher' })], by_agent_tool: [stats({ agent: 'matcher', tool: 'find_people' })] };

async function connected(onToolCall: (event: McpToolCall) => void | Promise<void>, report: () => Promise<ToolCallReport> = async () => structuredClone(REPORT)) {
  const services = { studio: syntheticMcpStudio(actor.principal_id), candidates: {}, specs: {}, jobs: {},
    callLog: { toolCallReport: async (_who: Actor, workspaceId: string) => { assert.equal(workspaceId, WS); return report(); } } } as unknown as McpServices;
  const server = createStudioMcpServer(actor, services, { onToolCall });
  const client = new Client({ name: 'c19-call-log', version: '1.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair(); await server.connect(a); await client.connect(b);
  return { client, close: async () => { await client.close(); await server.close(); } };
}

test('call log: one record per call with timing, result code and the workspace id, never the arguments', async () => {
  const events: McpToolCall[] = [];
  const { client, close } = await connected(event => { events.push(event); });
  try {
    const result = await client.callTool({ name: 'tool_call_report', arguments: { workspace_id: WS, from: '2026-12-16T08:00:00Z' } });
    assert.equal(result.isError, undefined);
    assert.equal((result.structuredContent as { data: ToolCallReport }).data.by_tool[0].tool, 'find_people');
    assert.equal(events.length, 1);
    const [event] = events;
    assert.deepEqual(Object.keys(event).sort(), ['agent', 'duration_ms', 'operation', 'project_id', 'result_code', 'started_at', 'tool', 'workspace_id']);
    assert.equal(event.tool, 'tool_call_report'); assert.equal(event.result_code, 'ok'); assert.equal(event.workspace_id, WS);
    assert.equal(event.operation, null); assert.equal(event.agent, null); assert.equal(event.project_id, null);
    assert.ok(Number.isInteger(event.duration_ms) && event.duration_ms >= 0);
    assert.ok(Math.abs(Date.parse(event.started_at) - Date.now()) < 10_000);
    assert.ok(!JSON.stringify(event).includes('2026-12-16T08:00:00Z'), 'argument values are never recorded');
  } finally { await close(); }
});

test('call log: a refused call records its public error code; read_operation records the operation and inner ids', async () => {
  const events: McpToolCall[] = [];
  const { client, close } = await connected(event => { events.push(event); });
  try {
    const refused = await client.callTool({ name: 'tool_call_report', arguments: { workspace_id: WS, extra: 1 } });
    assert.equal(refused.isError, true);
    const meta = await client.callTool({ name: 'read_operation', arguments: { name: 'tool_call_report', arguments: { workspace_id: WS, project_id: PROJECT } } });
    assert.equal(events.length, 2);
    assert.equal(events[0].result_code, 'VALIDATION_FAILED');
    assert.equal(events[1].tool, 'read_operation'); assert.equal(events[1].operation, 'tool_call_report');
    assert.equal(events[1].workspace_id, WS);
    assert.equal(events[1].result_code, meta.isError ? (meta.structuredContent as { error: { code: string } }).error.code : 'ok');
  } finally { await close(); }
});

test('call log: a throwing, rejecting or never-settling log write never fails or delays the tool call', async () => {
  for (const sink of [
    () => { throw new Error('insert failed'); },
    () => Promise.reject(new DomainError('DEPENDENCY_UNAVAILABLE', 'insert failed', 503)),
    () => new Promise<void>(() => { /* never settles */ }),
    () => new Promise<void>(resolve => { setTimeout(resolve, 5_000).unref(); }),
  ]) {
    const unhandled: unknown[] = []; const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    const { client, close } = await connected(sink);
    try {
      const started = performance.now();
      const result = await client.callTool({ name: 'tool_call_report', arguments: { workspace_id: WS } });
      const elapsed = performance.now() - started;
      assert.equal(result.isError, undefined);
      assert.equal((result.structuredContent as { data: ToolCallReport }).data.workspace_id, WS);
      assert.ok(elapsed < 1_000, `the call took ${Math.round(elapsed)} ms`);
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(unhandled, []);
    } finally { await close(); process.off('unhandledRejection', onUnhandled); }
  }
});

test('call log: the tool result is the same with and without a sink', async () => {
  const plain = await connected(() => undefined);
  const failing = await connected(() => { throw new Error('x'); });
  try {
    const a = await plain.client.callTool({ name: 'tool_call_report', arguments: { workspace_id: WS } });
    const b = await failing.client.callTool({ name: 'tool_call_report', arguments: { workspace_id: WS } });
    const strip = (value: unknown) => JSON.parse(JSON.stringify(value).replace(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gu, 'request-id'));
    assert.deepEqual(strip(a), strip(b));
  } finally { await plain.close(); await failing.close(); }
});

test('call log: observeMcpToolCall shapes the record and swallows sink failures', () => {
  const seen: McpToolCall[] = [];
  const expected: McpToolCall = { tool: 'run_operation', operation: 'cast_slots_bulk', started_at: '2026-12-16T09:00:00.000Z', duration_ms: 13,
    result_code: 'STALE_RESOURCE_VERSION', workspace_id: WS, project_id: null, agent: 'builder' };
  observeMcpToolCall({ onToolCall: event => { seen.push(event); } }, { name: 'run_operation', arguments: { name: 'cast_slots_bulk', arguments: { workspace_id: WS.toUpperCase() } },
    _meta: { 'eps/agent': ' Builder ' } }, Date.parse('2026-12-16T09:00:00Z'), 12.6, 'STALE_RESOURCE_VERSION');
  assert.deepEqual(seen, [expected]);
  observeMcpToolCall({ onToolCall: event => { seen.push(event); } }, { name: 'find_operations', arguments: { name: 'list_roles' } }, Date.now(), 1, 'ok');
  assert.equal(seen[1].operation, null, 'find_operations does not run an operation');
  assert.doesNotThrow(() => observeMcpToolCall({ onToolCall: () => { throw new Error('x'); } }, { name: 'find_project' }, Date.now(), 1, 'ok'));
  assert.doesNotThrow(() => observeMcpToolCall({}, { name: 'find_project' }, Date.now(), 1, 'ok'));
  assert.equal(mcpResultCode(undefined), 'INTERNAL_ERROR');
  assert.equal(mcpResultCode({ content: [], isError: true, structuredContent: { error: { code: 'lower' } } }), 'UNKNOWN');
});

test('agent label: [a-z0-9_-]{1,32} after trim and lower case, otherwise dropped whole', () => {
  assert.equal(sanitizeAgentLabel('matcher'), 'matcher');
  assert.equal(sanitizeAgentLabel('  QA-2 '), 'qa-2');
  assert.equal(sanitizeAgentLabel('lead_1'), 'lead_1');
  for (const bad of ['', 'matcher one', 'a'.repeat(33), 'Bearer eyJhbGciOi.x.y', 'm@tcher', 'ماتشر', null, 7, undefined]) assert.equal(sanitizeAgentLabel(bad), null, String(bad));
  assert.deepEqual(callScopeIds({ workspace_id: 'not-a-uuid', project_id: PROJECT }), { workspace_id: null, project_id: PROJECT, operation: null });
});

test('call record: session and client are hashed, the X-EPS-Agent header wins over _meta', () => {
  const event: McpToolCall = { tool: 'find_people', operation: null, started_at: '2026-12-16T09:00:00.000Z', duration_ms: 211, result_code: 'ok',
    workspace_id: WS, project_id: null, agent: 'from-meta' };
  const identity = { sessionId: 'c1980000-0000-4000-8000-0000000000e1', clientId: 'c1980000-0000-4000-8000-0000000000e2' };
  const entry = mcpCallLogEntry(event, identity, 'Matcher');
  assert.equal(entry.session_hash, createHash('sha256').update(identity.sessionId).digest('hex').slice(0, 32));
  assert.equal(entry.client_hash, createHash('sha256').update(identity.clientId).digest('hex').slice(0, 16));
  assert.equal(entry.agent, 'matcher');
  assert.ok(!JSON.stringify(entry).includes(identity.sessionId) && !JSON.stringify(entry).includes(identity.clientId));
  assert.equal(mcpCallLogEntry(event, identity, 'not valid!').agent, 'from-meta');
  const local = mcpCallLogEntry(event, null, null);
  assert.equal(local.session_hash, null); assert.equal(local.client_hash, null);
});

test('recordMcpCall: a failing or throwing RPC returns false and never throws; a bad record is not sent', async () => {
  const entry = mcpCallLogEntry({ tool: 'find_people', operation: null, started_at: new Date().toISOString(), duration_ms: 5, result_code: 'ok',
    workspace_id: WS, project_id: null, agent: null }, null, null);
  const sent: unknown[] = [];
  assert.equal(await recordMcpCall({ rpc: (async (name: string, args: unknown) => { sent.push([name, args]); return { data: null, error: null }; }) as never }, entry), true);
  assert.deepEqual(sent, [['eps_log_mcp_call', { p_entry: entry }]] as unknown[]);
  assert.equal(await recordMcpCall({ rpc: (async () => ({ data: null, error: { code: '42501', message: 'denied' } })) as never }, entry), false);
  assert.equal(await recordMcpCall({ rpc: (() => { throw new Error('network'); }) as never }, entry), false);
  assert.equal(await recordMcpCall({ rpc: (async () => { throw new Error('network'); }) as never }, entry), false);
  sent.length = 0;
  assert.equal(await recordMcpCall({ rpc: (async (name: string, args: unknown) => { sent.push([name, args]); return { data: null, error: null }; }) as never },
    { ...entry, tool: 'Bad Tool' }), false);
  assert.deepEqual(sent, []);
});

test('tool_call_report: query parsing, strict answer check, HTTP route', async () => {
  assert.deepEqual(parseToolCallReportQuery({}), {});
  assert.deepEqual(parseToolCallReportQuery({ from: '2026-12-16T08:00:00Z', to: '2026-12-16T10:00:00Z' }), { from: '2026-12-16T08:00:00Z', to: '2026-12-16T10:00:00Z' });
  for (const bad of [{ from: 'yesterday' }, { from: '2026-12-16T10:00:00Z', to: '2026-12-16T08:00:00Z' }, { from: '2026-10-01T00:00:00Z', to: '2026-12-16T00:00:00Z' }, { agent: 'x' }]) {
    assert.throws(() => parseToolCallReportQuery(bad), DomainError, JSON.stringify(bad));
  }
  assert.deepEqual(toolCallReportDto(structuredClone(REPORT), WS.toUpperCase()), REPORT);
  const broken = [{ ...REPORT, workspace_id: PROJECT }, { ...REPORT, extra: 1 }, { ...REPORT, totals: { ...REPORT.totals, failures: 9 } },
    { ...REPORT, by_tool: [{ ...REPORT.by_tool[0], failures_by_code: { ok: 1 } }] }, { ...REPORT, by_agent: [{ ...REPORT.by_agent[0], session_hash: 'x' }] }];
  for (const value of broken) assert.throws(() => toolCallReportDto(value, WS), (error: unknown) => error instanceof DomainError && error.code === 'CENTRAL_RESPONSE_INVALID');
  assert.equal(isCallLogRoute(['workspaces', WS, 'tool-calls']), true);
  assert.equal(isCallLogRoute(['workspaces', WS, 'availability']), false);
  const queries: unknown[] = [];
  const service = { toolCallReport: async (_who: Actor, id: string, query: unknown) => { queries.push([id, query]); return REPORT; } };
  const ok = await handleCallLogRequest(new Request(`http://127.0.0.1/api/v1/workspaces/${WS}/tool-calls?from=2026-12-16T08:00:00Z`), ['workspaces', WS, 'tool-calls'], actor, service, { requestId: 'r1' });
  assert.equal(ok.status, 200);
  assert.deepEqual(queries, [[WS, { from: '2026-12-16T08:00:00Z' }]]);
  const post = await handleCallLogRequest(new Request(`http://127.0.0.1/api/v1/workspaces/${WS}/tool-calls`, { method: 'POST' }), ['workspaces', WS, 'tool-calls'], actor, service, { requestId: 'r2' });
  assert.equal(post.status, 405);
});

test('central tool_call_report: verified actor, uuid workspace, RPC arguments, missing migration', async () => {
  const principal = 'c1980000-0000-4000-8000-0000000000a1';
  const token = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: principal, role: 'authenticated' })).toString('base64url')}.synthetic`;
  const calls: { name: string; args: unknown }[] = []; let reply: () => Response = () => Response.json(REPORT);
  const fetcher: typeof fetch = async (supplied, init) => {
    const url = new URL(typeof supplied === 'string' ? supplied : supplied instanceof URL ? supplied.href : supplied.url);
    if (url.pathname === '/auth/v1/user') return Response.json({ id: principal, role: 'authenticated', is_anonymous: false });
    calls.push({ name: url.pathname.split('/').at(-1)!, args: JSON.parse(String(init?.body)) });
    return reply();
  };
  const client = createBearerUserClient({ url: 'https://synthetic-call-log.example.invalid', publishableKey: 'sb_publishable_synthetic-call-log', accessToken: token }, { fetch: fetcher });
  const service = await createCentralCallLog(client);
  const who = { principal_id: principal };
  assert.deepEqual(await service.toolCallReport(who, WS, { from: '2026-12-16T08:00:00Z' }), REPORT);
  assert.deepEqual(calls, [{ name: 'eps_mcp_call_report', args: { p_workspace_id: WS, p_from: '2026-12-16T08:00:00Z', p_to: null } }]);
  await assert.rejects(service.toolCallReport({ principal_id: 'someone-else' }, WS, {}), (error: unknown) => error instanceof DomainError && error.code === 'ACCESS_DENIED');
  await assert.rejects(service.toolCallReport(who, 'not-a-uuid', {}), (error: unknown) => error instanceof DomainError && error.code === 'RESOURCE_NOT_FOUND');
  reply = () => Response.json({ code: 'PGRST202', message: 'missing' }, { status: 404 });
  await assert.rejects(service.toolCallReport(who, WS, {}), (error: unknown) => error instanceof DomainError && error.code === 'FEATURE_NOT_IMPLEMENTED');
});

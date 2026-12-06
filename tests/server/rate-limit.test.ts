import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../../apps/web/lib/rate-limit.ts';
import { createMcpHttpHandler } from '../../apps/web/lib/mcp-http.ts';
import type { McpServices } from '../../apps/web/lib/mcp.ts';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

test('per-account limits reset each minute, keep accounts apart and bound their table', () => {
  let clock = 0;
  const limit = createRateLimiter({ perMinute: 3, label: 'test', maxKeys: 2, now: () => clock });
  for (let i = 0; i < 3; i++) limit('alice');
  assert.throws(() => limit('alice'), { code: 'RATE_LIMITED', status: 429 });
  limit('bob');
  assert.throws(() => limit('carol'), { code: 'RATE_LIMITED' }, 'a full table refuses new accounts until windows expire');
  clock += 60_000;
  limit('alice'); limit('carol');
});

test('the MCP transport answers 429 with Retry-After once an account passes its limit', async () => {
  const actor = { principal_id: '70000000-0000-4000-8000-000000000001' };
  const services = { studio: syntheticMcpStudio(actor.principal_id) } as unknown as McpServices;
  const handle = createMcpHttpHandler({ config: { mode: 'local', baseUrl: 'http://127.0.0.1:3000' }, runtime: { adapterMode: 'supabase', environment: 'test', baseUrl: 'http://127.0.0.1:3000' },
    localContext: async () => ({ actor, services }), oauthContext: async () => services, rateLimit: createRateLimiter({ perMinute: 1, label: 'Claude connector' }) });
  const call = () => handle(new Request('http://127.0.0.1:3000/mcp', { method: 'POST', headers: { host: '127.0.0.1:3000', authorization: 'Bearer synthetic',
    'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) }));
  assert.notEqual((await call()).status, 429);
  const limited = await call();
  assert.equal(limited.status, 429); assert.equal(limited.headers.get('retry-after'), '60');
  assert.equal(((await limited.json()) as { error: { code: string } }).error.code, 'RATE_LIMITED');
});

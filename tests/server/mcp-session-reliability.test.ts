// c19 (S5): the MCP session check remembers a successful check for 60 s per token, retries once after a timeout or a
// transient database failure, and never weakens refusal. Synthetic identities only; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cachedMcpSessionCheck, createMcpCentralSessionCheck } from '../../apps/web/lib/mcp-central-session.ts';
import type { McpSessionCheck, McpSessionCheckInput, McpSessionState } from '../../apps/web/lib/mcp-auth.ts';

const resource = 'http://127.0.0.1:3000/mcp';
const central = { url: 'https://central.synthetic.invalid', publishableKey: 'sb_publishable_synthetic_c19_public_key' };
const principal = '10000000-0000-4000-8000-000000000001', session = '20000000-0000-4000-8000-000000000001', client = '30000000-0000-4000-8000-000000000001';
const input = (token = 'header.payload-one.signature'): McpSessionCheckInput => ({ accessToken: token, principalId: principal, sessionId: session, clientId: client, resourceUrl: resource });
const active: McpSessionState = Object.freeze({ active: true, principalId: principal, sessionId: session, clientId: client, capabilities: Object.freeze(['projects.read']) });
const inactive: McpSessionState = Object.freeze({ active: false, principalId: null, sessionId: null, clientId: null, capabilities: Object.freeze([]) });

function counting(answer: (call: number) => Promise<McpSessionState> | McpSessionState) {
  let calls = 0;
  const check: McpSessionCheck = async () => answer(++calls);
  return { check, calls: () => calls };
}

test('a successful check is reused for 60 s per token, then checked again', async () => {
  let now = 1_000_000; const inner = counting(() => active);
  const check = cachedMcpSessionCheck(inner.check, { now: () => now });
  assert.equal(await check(input()), active); assert.equal(await check(input()), active);
  assert.equal(inner.calls(), 1, 'second call within 60 s is a cache hit');
  now += 59_999; await check(input()); assert.equal(inner.calls(), 1);
  now += 1; await check(input()); assert.equal(inner.calls(), 2, 'expired after exactly 60 s');
  // Another token (or the same token for another identity) is never served from this entry.
  await check(input('header.payload-two.signature')); assert.equal(inner.calls(), 3);
  await check({ ...input(), sessionId: '20000000-0000-4000-8000-000000000002' }); assert.equal(inner.calls(), 4);
});

test('an inactive, mismatched or failed check is never remembered (revocation and refusal are immediate)', async () => {
  const revoked = counting(() => inactive); const check = cachedMcpSessionCheck(revoked.check);
  assert.equal((await check(input())).active, false); assert.equal((await check(input())).active, false); assert.equal(revoked.calls(), 2);
  const other = counting(() => ({ ...active, principalId: '10000000-0000-4000-8000-000000000009' }));
  const mismatched = cachedMcpSessionCheck(other.check);
  await mismatched(input()); await mismatched(input()); assert.equal(other.calls(), 2);
  const failing = counting(call => { if (call === 1) throw new Error('unavailable'); return active; });
  const flaky = cachedMcpSessionCheck(failing.check);
  await assert.rejects(flaky(input()), /unavailable/u);
  assert.equal(await flaky(input()), active); assert.equal(failing.calls(), 2, 'the failure was not cached');
});

test('concurrent checks of one token share one database call; the cache stays bounded', async () => {
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  const inner = counting(async () => { await gate; return active; });
  const check = cachedMcpSessionCheck(inner.check);
  const all = Promise.all(Array.from({ length: 50 }, () => check(input())));
  release(); assert.equal((await all).length, 50); assert.equal(inner.calls(), 1);
  const many = counting(() => active); const bounded = cachedMcpSessionCheck(many.check, { maxEntries: 3 });
  for (const n of [1, 2, 3, 4]) await bounded(input(`header.payload-${n}.signature`));
  await bounded(input('header.payload-4.signature')); assert.equal(many.calls(), 4, 'newest entry kept');
  await bounded(input('header.payload-1.signature')); assert.equal(many.calls(), 5, 'oldest entry evicted at the bound');
  assert.throws(() => cachedMcpSessionCheck(many.check, { ttlMs: 600_000 }), /bounds/u);
});

// The central check over a controlled fetch: each attempt answers from the scripted list.
type Step = 'hang' | 'network' | { status: number; body: unknown };
function central_(steps: Step[]) {
  const seen: number[] = []; const pauses: number[] = [];
  const fetcher: typeof fetch = async (request, init) => {
    const url = new URL(request instanceof Request ? request.url : String(request));
    assert.equal(url.pathname, '/rest/v1/rpc/eps_validate_own_oauth_session');
    const step = steps[seen.length] ?? steps[steps.length - 1]; seen.push(Date.now());
    if (step === 'network') throw new TypeError('fetch failed');
    if (step === 'hang') return new Promise<Response>((_, reject) => {
      const signal = init?.signal ?? (request instanceof Request ? request.signal : undefined);
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    return Response.json(step.body, { status: step.status });
  };
  const check = createMcpCentralSessionCheck(central, resource, { fetch: fetcher, attemptMs: 50, sleep: async ms => { pauses.push(ms); } });
  return { check, attempts: () => seen.length, pauses };
}
const ok = { active: true, principal_id: principal, session_id: session, client_id: client, capabilities: ['projects.read'] };

test('a timed-out check is retried once after a pause, and succeeds', async () => {
  const c = central_(['hang', { status: 200, body: ok }]);
  const state = await c.check(input());
  assert.equal(state.active, true); assert.equal(c.attempts(), 2); assert.deepEqual(c.pauses, [300]);
});

test('transient database failures are retried once; two in a row answer unavailable (503)', async () => {
  for (const first of ['network', { status: 503, body: { code: 'PGRST003', message: 'Timed out acquiring connection' } }, { status: 500, body: { code: '57014', message: 'canceling statement' } }] as Step[]) {
    const c = central_([first, { status: 200, body: ok }]);
    assert.equal((await c.check(input())).active, true); assert.equal(c.attempts(), 2);
  }
  const down = central_(['hang', 'hang']);
  await assert.rejects(down.check(input()), (error: { code: string; status: number }) => error.code === 'MCP_SESSION_VALIDATION_UNAVAILABLE' && error.status === 503);
  assert.equal(down.attempts(), 2, 'one retry only');
});

test('answers from the database are never retried: inactive is refused at once, a refused call is unavailable at once', async () => {
  const revoked = central_([{ status: 200, body: { active: false, principal_id: null, session_id: null, client_id: null, capabilities: [] } }]);
  assert.equal((await revoked.check(input())).active, false); assert.equal(revoked.attempts(), 1);
  const missing = central_([{ status: 404, body: { code: 'PGRST202', message: 'synthetic' } }]);
  await assert.rejects(missing.check(input()), /unavailable/u); assert.equal(missing.attempts(), 1);
  const forbidden = central_([{ status: 401, body: { code: 'PGRST301', message: 'synthetic' } }]);
  await assert.rejects(forbidden.check(input()), /unavailable/u); assert.equal(forbidden.attempts(), 1);
  const malformed = central_([{ status: 200, body: { ...ok, private: 'synthetic-private-record' } }]);
  await assert.rejects(malformed.check(input()), /unavailable/u); assert.equal(malformed.attempts(), 1);
});

test('cached + central together: 4 sessions x 50 parallel calls make 4 database checks and no unavailable answer', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; await new Promise(resolve => setTimeout(resolve, 5)); return Response.json(ok); };
  const check = cachedMcpSessionCheck(createMcpCentralSessionCheck(central, resource, { fetch: fetcher }));
  const results = await Promise.allSettled(Array.from({ length: 200 }, (_, n) => check(input(`header.payload-agent${n % 4}.signature`))));
  assert.equal(results.filter(row => row.status === 'rejected').length, 0); assert.equal(calls, 4);
});

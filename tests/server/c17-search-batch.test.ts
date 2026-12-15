// c17 (B2/B3, m79): a list of names in one call. HTTP route, shared parser, central adapter, MCP input/output and find_people names.
// Synthetic ids and names only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CANDIDATE_BATCH_MAX, DomainError, parseCandidateBatchSearch } from '@eps/domain';
import { handleCandidatesRequest } from '../../apps/web/lib/candidates-http.ts';
import type { CandidatesOperations as CentralCandidates } from '../../apps/web/lib/candidates-http.ts';
import { createBearerUserClient } from '../../packages/central/src/client.ts';
import { createCentralCandidates } from '../../packages/central/src/candidates.ts';
import { validateOperationInput } from '../../apps/web/lib/mcp.ts';
import { validateMcpSuccess } from '../../apps/web/lib/mcp-output-validation.ts';
import type { JourneyContext, OperationCall } from '../../apps/web/lib/journey/context.ts';
import { findPeopleByNames } from '../../apps/web/lib/journey/people.ts';
import { assertOperationInput } from './journey-contract.ts';

const W = 'c17b0000-0000-4000-8000-0000000000a1'; const ROLE = 'c17b0000-0000-4000-8000-0000000000b1';
const P1 = 'c17b1000-0000-4000-8000-000000000001'; const P2 = 'c17b1000-0000-4000-8000-000000000002'; const P3 = 'c17b1000-0000-4000-8000-000000000003';
const actor = { principal_id: 'c1700000-0000-4000-8000-000000000001' };
const context = { requestId: 'c17-batch-test', clientType: 'api' as const };
const code = (expected: string, status?: number) => (error: unknown) => error instanceof DomainError && error.code === expected && (status === undefined || error.status === status);
const request = (path: string, method = 'GET', body?: unknown) => new Request('http://127.0.0.1/api/v1/' + path,
  { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

const match = (confidence: 'matched' | 'check' | 'not_found', tier = 0, score = 1) => ({ tier, score, reason: tier === 0 ? 'exact' : 'spelling', duplicate_group: null, confidence });
const option = (id: string, confidence: 'matched' | 'check' | 'not_found', extra: Record<string, unknown> = {}) => ({ candidate_id: id, name: 'Zorvan Kelthis', name_ar: null,
  gender: 'Male', age_band: '25-34', tape_count: 2, thumbnail_asset_id: null, portrait_photo: null, portrait_frame_asset_id: null, match: match(confidence), other_profiles: [], ...extra });
const blocks = [
  { ref: 'r1', name: 'Zorvan Kelthis', confidence: 'matched', options: [option(P1, 'matched')], excluded: [option(P3, 'check', { excluded_by: ['gender'] })], hints_ignored: [] },
  { ref: null, name: 'Taveno', confidence: 'check', options: [option(P2, 'check'), option(P3, 'check')], excluded: [], hints_ignored: ['age'] },
  { ref: null, name: 'Nobody Here', confidence: 'not_found', options: [], excluded: [], hints_ignored: [] },
];
const names = [{ ref: 'r1', name: 'Zorvan Kelthis', gender: 'male' }, { name: 'Taveno', age: 'about thirty' }, 'Nobody Here'];

test('the shared parser takes strings or {name, hints}, and answers 413 above 100 names', () => {
  assert.deepEqual(parseCandidateBatchSearch({ names: [' Zorvan ', { ref: 7, name: 'Taveno', age: 30, gender: 'female', casting_id: 'X-1' }], max_options: 2 }),
    { names: ['Zorvan', { ref: 7, name: 'Taveno', age: 30, gender: 'female', casting_id: 'X-1' }], max_options: 2 });
  assert.throws(() => parseCandidateBatchSearch({ names: Array.from({ length: CANDIDATE_BATCH_MAX + 1 }, (_, i) => `Name ${i}`) }), code('PAYLOAD_TOO_LARGE', 413));
  assert.equal(parseCandidateBatchSearch({ names: Array.from({ length: CANDIDATE_BATCH_MAX }, (_, i) => `Name ${i}`) }).names.length, 100);
  for (const bad of [{ names: [] }, { names: ['   '] }, { names: ['a'], max_options: 4 }, { names: ['a'], max_options: 0 }, { names: [{ name: 'a', phone: '1' }] },
    { names: ['a'], role_id: ROLE }, { names: [{ name: 'a', role_id: ROLE }] }, { names: ['a'], q: 'a' }, { names: 'a' }])
    assert.throws(() => parseCandidateBatchSearch(bad), DomainError, JSON.stringify(bad));
});

test('POST /candidates/search-batch: 413 before the service, the schema check, then the shared operation; GET ?names= is the same search', async () => {
  const calls: unknown[][] = [];
  const service = { searchCandidatesBatch: async (...args: unknown[]) => { calls.push(args); return { data: blocks }; },
    searchCandidates: async () => { throw new Error('the list search must not run the single search'); } } as unknown as CentralCandidates;
  const path = ['candidates', 'search-batch'];
  const many = Array.from({ length: 101 }, (_, i) => `Name ${i}`);
  await assert.rejects(handleCandidatesRequest(request(path.join('/'), 'POST', { names: many }), path, actor, service, context), code('PAYLOAD_TOO_LARGE', 413));
  for (const body of [{ names: [] }, { names: ['a'], principal_id: 'x' }, { names: ['a'], max_options: 9 }])
    await assert.rejects(handleCandidatesRequest(request(path.join('/'), 'POST', body), path, actor, service, context), DomainError);
  await assert.rejects(handleCandidatesRequest(request(path.join('/') + '?names=x', 'POST', { names: ['a'] }), path, actor, service, context), DomainError);
  assert.equal(calls.length, 0);
  const response = await handleCandidatesRequest(request(path.join('/'), 'POST', { names, workspace_id: W, max_options: 2 }), path, actor, service, context);
  assert.equal(response.status, 200); assert.match(response.headers.get('cache-control')!, /no-store/u);
  assert.deepEqual(calls[0], [actor, { names, workspace_id: W, max_options: 2 }]);
  const body = await response.json(); assert.equal(body.request_id, 'c17-batch-test'); assert.equal(body.data.length, 3);
  // GET with the list as JSON (how MCP search_candidates names travels), and nothing else may be combined with it.
  const query = `candidates?names=${encodeURIComponent(JSON.stringify(names))}&workspace_id=${W}&role_id=${ROLE}&max_options=3`;
  assert.equal((await handleCandidatesRequest(request(query), ['candidates'], actor, service, context)).status, 200);
  assert.deepEqual(calls[1], [actor, { names, workspace_id: W, role_id: ROLE, max_options: 3 }]);
  for (const bad of [`candidates?names=${encodeURIComponent('["a"]')}&q=a`, 'candidates?names=not-json', `candidates?names=${encodeURIComponent('["a"]')}&max_options=x`,
    `candidates?names=${encodeURIComponent(JSON.stringify(many))}`])
    await assert.rejects(handleCandidatesRequest(request(bad), ['candidates'], actor, service, context), DomainError, bad);
  assert.equal(calls.length, 2);
});

test('the central adapter sends one RPC and checks every block against the names given', async () => {
  const sent: Record<string, unknown>[] = []; let answer: unknown = { data: blocks };
  const principal = actor.principal_id;
  const token = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: principal, role: 'authenticated' })).toString('base64url')}.synthetic`;
  const fetcher: typeof fetch = async (supplied, init) => {
    const url = new URL(typeof supplied === 'string' ? supplied : supplied instanceof URL ? supplied.href : supplied.url);
    if (url.pathname === '/auth/v1/user') return Response.json({ id: principal, role: 'authenticated', is_anonymous: false });
    sent.push({ name: url.pathname.split('/').at(-1), ...JSON.parse(String(init?.body)) });
    return Response.json(answer);
  };
  const client = createBearerUserClient({ url: 'https://synthetic-cast.example.invalid', publishableKey: 'sb_publishable_synthetic-cast', accessToken: token }, { fetch: fetcher });
  const service = await createCentralCandidates(client);
  const result = await service.searchCandidatesBatch(actor, { names, workspace_id: W, role_id: ROLE, max_options: 2 });
  assert.equal(result.data.length, 3); assert.deepEqual(result.data.map(block => block.confidence), ['matched', 'check', 'not_found']);
  assert.deepEqual(sent[0], { name: 'eps_search_candidates_batch', p_names: names, p_options: { workspace_id: W, role_id: ROLE, max_options: 2 } });
  const broken = [
    { data: blocks.slice(0, 2) }, // a block missing
    { data: [{ ...blocks[0], name: 'Someone Else' }, blocks[1], blocks[2]] }, // not the name given
    { data: [{ ...blocks[0], confidence: 'check' }, blocks[1], blocks[2]] }, // block confidence is not the first option's
    { data: [{ ...blocks[0], options: [{ ...option(P1, 'matched'), phone: 'x' }] }, blocks[1], blocks[2]] }, // a field that must never cross
    { data: [{ ...blocks[0], excluded: [option(P3, 'check')] }, blocks[1], blocks[2]] }, // excluded without excluded_by
    { data: [blocks[0], { ...blocks[1], options: [option(P2, 'check'), option(P3, 'check'), option(P1, 'check')] }, blocks[2]] }, // more than max_options
  ];
  for (const value of broken) { answer = value; await assert.rejects(service.searchCandidatesBatch(actor, { names, max_options: 2 }), code('CENTRAL_RESPONSE_INVALID')); }
});

test('MCP: search_candidates and find_people take names (no new tool), and their published outputs accept the list answer', () => {
  for (const tool of ['search_candidates', 'find_people']) {
    const base = tool === 'find_people' ? { workspace_id: W } : {};
    assert.equal(validateOperationInput(tool, { ...base, names, max_options: 2 }).ok, true, tool);
    assert.equal(validateOperationInput(tool, { ...base, names: Array.from({ length: 101 }, () => 'a') }).ok, false, tool);
    assert.equal(validateOperationInput(tool, { ...base, names: [{ name: 'a', phone: '1' }] }).ok, false, tool);
    assert.equal(validateOperationInput(tool, { ...base, names: ['a'], max_options: 4 }).ok, false, tool);
  }
  assert.equal(validateOperationInput('search_candidates_batch', { body: { names } }).known, false, 'no new MCP tool');
  validateMcpSuccess('search_candidates', { request_id: 'x', data: blocks });
  validateMcpSuccess('search_candidates', { request_id: 'x', data: [], page: { next_cursor: null } });
  assert.throws(() => validateMcpSuccess('search_candidates', { request_id: 'x', data: [{ ...blocks[0], confidence: 'maybe' }] }), code('OPERATION_RESPONSE_INVALID'));
  validateMcpSuccess('find_people', { request_id: 'x', data: { summary: 's', next_actions: [], people: [], names: blocks } });
});

test('find_people names: one search_candidates call, one block per name, and contact_sheet for the names to check', async () => {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const call: OperationCall = async (name, input = {}) => { calls.push({ name, input }); assertOperationInput(name, input); return { data: blocks } as never; };
  const ctx = { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() } } as unknown as JourneyContext;
  const found = await findPeopleByNames(ctx, { workspace_id: W, names, role_id: ROLE, max_options: 2 });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { name: 'search_candidates', input: { names, workspace_id: W, role_id: ROLE, max_options: 2 } });
  assert.deepEqual(found.names, blocks); assert.deepEqual(found.people, []);
  assert.match(found.summary, /^3 names: 1 matched \(safe to cast\), 1 to check with a person, 1 not found \(leave those empty\)\. Hints ruled people out for 1 name/u);
  assert.deepEqual(found.next_actions, [{ tool: 'contact_sheet', arguments: { workspace_id: W, candidate_ids: [P2, P3] },
    why: 'Compare the faces of the names to check before casting them (or show the options to a person).' }]);
});

test('GET /workspaces/{id}/people?names= reaches find_people names; q and other filters cannot be mixed in', async () => {
  const { handleJourneyRequest } = await import('../../apps/web/lib/journey-http.ts');
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const call: OperationCall = async (name, input = {}) => { calls.push({ name, input }); return { data: blocks } as never; };
  const ctx = { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() } } as unknown as JourneyContext;
  const path = ['workspaces', W, 'people']; const list = encodeURIComponent(JSON.stringify(names));
  const response = await handleJourneyRequest(request(`workspaces/${W}/people?names=${list}&max_options=2`), path, ctx, 'c17-route');
  assert.equal(response.status, 200);
  const body = await response.json(); assert.equal(body.data.names.length, 3);
  assert.deepEqual(calls[0].input, { names, workspace_id: W, max_options: 2 });
  for (const bad of [`?names=${list}&q=Zorvan`, `?names=${list}&gender=female`, '?names=not-json']) {
    const refused = await handleJourneyRequest(request(`workspaces/${W}/people${bad}`), path, ctx, 'c17-route');
    assert.equal(refused.status, 400, bad);
  }
  assert.equal(calls.length, 1);
});

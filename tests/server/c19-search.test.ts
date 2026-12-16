// c19: search speed (S2: per-account search limit, DATABASE_BUSY, find_people detail "brief") and other spellings of a
// name (S7: add_name_alias). Synthetic ids and names only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DomainError, parseNameAliasCreate } from '@eps/domain';
import { centralRpcError, retryAfterSeconds } from '../../packages/central/src/errors.ts';
import { createSearchGate, SEARCH_SLOTS } from '../../packages/central/src/search-gate.ts';
import { createBearerUserClient } from '../../packages/central/src/client.ts';
import { createCentralCandidates } from '../../packages/central/src/candidates.ts';
import { failure } from '../../apps/web/lib/http.ts';
import { handleCandidatesRequest } from '../../apps/web/lib/candidates-http.ts';
import type { CandidatesOperations as CentralCandidates } from '../../apps/web/lib/candidates-http.ts';
import { implementedMcpTools, validateOperationInput } from '../../apps/web/lib/mcp.ts';
import { validateMcpSuccess } from '../../apps/web/lib/mcp-output-validation.ts';
import type { JourneyContext, OperationCall } from '../../apps/web/lib/journey/context.ts';
import { findPeopleBrief, findPeopleByNames, parseDetail } from '../../apps/web/lib/journey/people.ts';
import { assertOperationInput } from './journey-contract.ts';

const W = 'c19c0000-0000-4000-8000-0000000000a1';
const P1 = 'c19c1000-0000-4000-8000-000000000001'; const P2 = 'c19c1000-0000-4000-8000-000000000002'; const P3 = 'c19c1000-0000-4000-8000-000000000003';
const A1 = 'c19c2000-0000-4000-8000-000000000001';
const actor = { principal_id: 'c19c0000-0000-4000-8000-000000000001' };
const context = { requestId: 'c19-test', clientType: 'api' as const, idempotencyKey: 'c19-alias-key-000000001' };
const code = (expected: string, status?: number) => (error: unknown) => error instanceof DomainError && error.code === expected && (status === undefined || error.status === status);
const request = (path: string, method = 'GET', body?: unknown) => new Request('http://127.0.0.1/api/v1/' + path,
  { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const busy = () => new DomainError('SEARCH_BUSY', 'busy', 429, {}, true);

// S2: the search gate -----------------------------------------------------------------------------------------------------
test('search gate: at most 6 searches of one account at once; the rest wait their turn; other accounts are not held up', async () => {
  const gate = createSearchGate();
  let running = 0; let most = 0; const release: (() => void)[] = [];
  const slow = () => new Promise<string>(resolve => { running += 1; most = Math.max(most, running); release.push(() => { running -= 1; resolve('ok'); }); });
  const calls = Array.from({ length: 8 }, () => gate('account-a', slow));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(running, SEARCH_SLOTS);
  assert.equal(await gate('account-b', async () => 'other'), 'other');
  while (release.length) { release.shift()!(); await new Promise(resolve => setImmediate(resolve)); }
  assert.deepEqual(await Promise.all(calls), Array(8).fill('ok'));
  assert.equal(most, SEARCH_SLOTS);
});

test('search gate: SEARCH_BUSY from the database is retried after 150-400 ms; past 2.5 s it answers RATE_LIMITED with Retry-After 2-5 s', async () => {
  let clock = 0; const pauses: number[] = [];
  const gate = createSearchGate({ now: () => clock, sleep: async ms => { pauses.push(ms); clock += ms; }, random: () => 0.5 });
  let tries = 0;
  assert.equal(await gate('account-a', async () => { tries += 1; if (tries < 3) throw busy(); return 'done'; }), 'done');
  assert.equal(tries, 3); assert.ok(pauses.every(ms => ms >= 150 && ms <= 400), JSON.stringify(pauses));
  clock = 0;
  const refused = await gate('account-a', async () => { throw busy(); }).catch(error => error);
  assert.ok(code('RATE_LIMITED', 429)(refused)); assert.equal(refused.retryable, true);
  assert.equal(refused.details.reason_code, 'SEARCH_CONCURRENCY'); assert.equal(refused.details.limit, 6);
  assert.ok(refused.details.retry_after_seconds >= 2 && refused.details.retry_after_seconds <= 5);
  assert.ok(clock <= 2500);
  // Any other error passes straight through, untouched.
  await assert.rejects(gate('account-a', async () => { throw new DomainError('VALIDATION_FAILED', 'x', 400); }), code('VALIDATION_FAILED'));
});

test('search gate: a call waiting longer than 2.5 s for a free place answers RATE_LIMITED', async () => {
  const gate = createSearchGate({ slots: 1, maxWaitMs: 20 });
  let finish!: () => void;
  const first = gate('account-a', () => new Promise<void>(resolve => { finish = resolve; }));
  await assert.rejects(gate('account-a', async () => 'never'), code('RATE_LIMITED', 429));
  finish(); await first;
  assert.equal(await gate('account-a', async () => 'free again'), 'free again');
});

// S2: DATABASE_BUSY -----------------------------------------------------------------------------------------------------
test('a statement time-out (57014) is a retryable DATABASE_BUSY with a 2-5 s wait, also sent as Retry-After', async () => {
  for (const random of [0, 0.3, 0.6, 0.99]) { const wait = retryAfterSeconds(() => random); assert.ok(wait >= 2 && wait <= 5, String(wait)); }
  assert.deepEqual([0, 0.25, 0.5, 0.75, 0.999].map(random => retryAfterSeconds(() => random)), [2, 3, 4, 5, 5]);
  const error = centralRpcError({ code: '57014', message: 'canceling statement due to statement timeout' });
  assert.ok(code('DATABASE_BUSY', 503)(error)); assert.equal(error.retryable, true);
  assert.equal(error.details?.database_code, '57014');
  const wait = error.details?.retry_after_seconds as number; assert.ok(wait >= 2 && wait <= 5);
  assert.doesNotMatch(error.message, /canceling statement/u);
  const response = failure(error, 'c19-busy');
  assert.equal(response.status, 503); assert.equal(response.headers.get('retry-after'), String(wait));
  const body = await response.json(); assert.equal(body.error.code, 'DATABASE_BUSY'); assert.equal(body.error.retryable, true);
  // No wait in the details: no Retry-After header.
  assert.equal(failure(new DomainError('VALIDATION_FAILED', 'x', 400), 'c19').headers.get('retry-after'), null);
});

// S2: find_people detail "brief" ---------------------------------------------------------------------------------------
const row = (id: string, extra: Record<string, unknown> = {}) => ({ id, facts: { name: 'Orvessa Talquin', stated_gender: 'Female', age_or_range: '25-34', city: 'Riyadh', languages: ['Arabic'] },
  name_ar: null, archived: false, merged_into_candidate_id: null, review_status: 'reviewed', tape_count: 2, portrait_frame_asset_id: 'c19c3000-0000-4000-8000-000000000001',
  portrait_photo: null, age_kind: 'range', age_span: [25, 34], membership: null, processing: null, row_version: 1, created_at: '2026-12-16T00:00:00Z', updated_at: '2026-12-16T00:00:00Z',
  match: { tier: 0, score: 1, reason: 'exact', duplicate_group: null, confidence: 'matched' }, other_profiles: [{ id: P2, name: 'Orvessa Talquin' }], ...extra });

test('parseDetail: brief or full; anything else is refused', () => {
  assert.equal(parseDetail(undefined), undefined); assert.equal(parseDetail(''), undefined);
  assert.equal(parseDetail('brief'), 'brief'); assert.equal(parseDetail('full'), 'full');
  assert.throws(() => parseDetail('short'), DomainError);
});

test('find_people detail brief: only the fields needed to pick a person, and a short next action', async () => {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const call: OperationCall = async (name, input = {}) => { calls.push({ name, input }); assertOperationInput(name, input);
    return { data: [row(P1)], page: { next_cursor: 'c19-next' } } as never; };
  const ctx = { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() } } as unknown as JourneyContext;
  const found = await findPeopleBrief(ctx, { workspace_id: W, q: 'Orvessa', detail: 'brief' });
  assert.equal(calls.length, 1);
  assert.equal(found.people.length, 1);
  const person = found.people[0] as unknown as Record<string, unknown>;
  assert.deepEqual(Object.keys(person).sort(), ['age', 'candidate_id', 'city', 'gender', 'has_picture', 'match', 'name', 'other_profiles', 'reviewed', 'tapes']);
  assert.deepEqual(person.match, { confidence: 'matched', reason: 'exact' });
  assert.equal(person.has_picture, true); assert.equal(person.tapes, 2); assert.equal(person.reviewed, true);
  assert.deepEqual(person.other_profiles, [{ candidate_id: P2, name: 'Orvessa Talquin' }]);
  assert.deepEqual(found.next_actions.map(action => action.tool), ['find_people']);
  assert.equal((found.next_actions[0].arguments as Record<string, unknown>).cursor, 'c19-next');
  validateMcpSuccess('find_people', { request_id: 'x', data: found });
});

const brief = (id: string, confidence: 'matched' | 'check' | 'not_found', extra: Record<string, unknown> = {}) => ({ candidate_id: id, name: 'Orvessa Talquin', name_ar: null,
  gender: 'Female', age_band: 'Age 25-34', tape_count: 1, thumbnail_asset_id: null, portrait_photo: null, portrait_frame_asset_id: null,
  match: { tier: 0, score: 1, reason: 'alias', duplicate_group: null, confidence }, other_profiles: [], city: 'Jeddah', reviewed: false, ...extra });
const blocks = [
  { ref: 'r1', name: 'Zhalvenko Prastir', confidence: 'matched', options: [brief(P1, 'matched')], excluded: [brief(P3, 'check', { excluded_by: ['gender'] })], hints_ignored: [] },
  { ref: null, name: 'Nobody Here', confidence: 'not_found', options: [], excluded: [], hints_ignored: [] },
];

test('find_people names with detail brief: brief people per name; empty excluded and hints_ignored are left out', async () => {
  const call: OperationCall = async (name, input = {}) => { assertOperationInput(name, input); return { data: blocks } as never; };
  const ctx = { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() } } as unknown as JourneyContext;
  const found = await findPeopleByNames(ctx, { workspace_id: W, names: ['Zhalvenko Prastir', 'Nobody Here'], detail: 'brief' });
  const [first, second] = found.names as unknown as Record<string, unknown>[];
  assert.deepEqual((first.options as Record<string, unknown>[])[0], { candidate_id: P1, name: 'Orvessa Talquin', match: { confidence: 'matched', reason: 'alias' },
    gender: 'Female', age: 'Age 25-34', city: 'Jeddah', tapes: 1, reviewed: false, has_picture: false });
  assert.deepEqual((first.excluded as Record<string, unknown>[])[0].excluded_by, ['gender']);
  assert.equal('hints_ignored' in first, false); assert.equal('excluded' in second, false);
  validateMcpSuccess('find_people', { request_id: 'x', data: found });
  // Before m 20261216190000 the cards have no city or reviewed: brief says Not provided and leaves reviewed out.
  const older = blocks.map(block => ({ ...block, options: block.options.map(({ city: _city, reviewed: _reviewed, ...rest }) => rest) }));
  const ctxOld = { call: (async () => ({ data: older })) as unknown as OperationCall, images: {} } as unknown as JourneyContext;
  const old = (await findPeopleByNames(ctxOld, { workspace_id: W, names: ['Zhalvenko Prastir', 'Nobody Here'], detail: 'brief' })).names as unknown as Record<string, unknown>[];
  const person = (old[0].options as Record<string, unknown>[])[0];
  assert.equal(person.city, 'Not provided'); assert.equal('reviewed' in person, false);
  // Full (default) answers the blocks unchanged.
  assert.deepEqual((await findPeopleByNames(ctx, { workspace_id: W, names: ['Zhalvenko Prastir', 'Nobody Here'] })).names, blocks);
});

test('MCP find_people takes detail; GET /workspaces/{id}/people?detail=brief reaches the brief answer', async () => {
  assert.equal(validateOperationInput('find_people', { workspace_id: W, q: 'Orvessa', detail: 'brief' }).ok, true);
  assert.equal(validateOperationInput('find_people', { workspace_id: W, names: ['a'], detail: 'brief' }).ok, true);
  assert.equal(validateOperationInput('find_people', { workspace_id: W, q: 'Orvessa', detail: 'short' }).ok, false);
  const { handleJourneyRequest } = await import('../../apps/web/lib/journey-http.ts');
  const call: OperationCall = async () => ({ data: [row(P1)], page: { next_cursor: null } }) as never;
  const ctx = { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() } } as unknown as JourneyContext;
  const response = await handleJourneyRequest(request(`workspaces/${W}/people?q=Orvessa&detail=brief`), ['workspaces', W, 'people'], ctx, 'c19-route');
  assert.equal(response.status, 200);
  const body = await response.json(); assert.equal('languages' in body.data.people[0], false); assert.equal(body.data.people[0].city, 'Riyadh');
  assert.equal((await handleJourneyRequest(request(`workspaces/${W}/people?q=Orvessa&detail=tiny`), ['workspaces', W, 'people'], ctx, 'c19-route')).status, 400);
});

// S7: add_name_alias ---------------------------------------------------------------------------------------------------
const stored = { id: A1, alias: 'Zhalvenko Prastir', source: 'deck', note: 'Client deck', created_at: '2026-12-16T00:00:00Z' };
const added = { candidate_id: P1, outcome: 'added', alias: stored, aliases: [stored] };

test('parseNameAliasCreate: spaces collapsed; one to eight words with a letter; deck, staff or import; short note', () => {
  assert.deepEqual(parseNameAliasCreate({ alias: '  Zhalvenko   Prastir ', source: 'deck', note: ' Client deck ' }), { alias: 'Zhalvenko Prastir', source: 'deck', note: 'Client deck' });
  assert.deepEqual(parseNameAliasCreate({ alias: 'برنويك مالثورب', source: 'staff' }), { alias: 'برنويك مالثورب', source: 'staff' });
  assert.deepEqual(parseNameAliasCreate({ alias: 'Orvessa', source: 'import', note: null }), { alias: 'Orvessa', source: 'import', note: null });
  for (const bad of [{ alias: '', source: 'deck' }, { alias: '12345', source: 'deck' }, { alias: 'a b c d e f g h i', source: 'deck' }, { alias: 'x'.repeat(201), source: 'deck' },
    { alias: 'Valid', source: 'guess' }, { alias: 'Valid' }, { alias: 'Valid', source: 'deck', phone: '1' }, { alias: 'Valid', source: 'deck', note: 'n'.repeat(201) },
    { alias: 5, source: 'deck' }, { alias: 'Va\u0007lid', source: 'deck' }])
    assert.throws(() => parseNameAliasCreate(bad), DomainError, JSON.stringify(bad));
});

test('POST /candidates/{id}/name-aliases: schema check, then the shared operation; 201 when stored, 200 otherwise', async () => {
  const calls: unknown[][] = []; let answer: unknown = added;
  const service = { addNameAlias: async (...args: unknown[]) => { calls.push(args); return answer; } } as unknown as CentralCandidates;
  const path = ['candidates', P1, 'name-aliases'];
  for (const bad of [{ alias: 'Valid' }, { alias: 'Valid', source: 'deck', created_by: actor.principal_id }, { alias: 'Valid', source: 'nope' }])
    await assert.rejects(handleCandidatesRequest(request(path.join('/'), 'POST', bad), path, actor, service, context), DomainError, JSON.stringify(bad));
  assert.equal(calls.length, 0);
  const response = await handleCandidatesRequest(request(path.join('/'), 'POST', { alias: 'Zhalvenko Prastir', source: 'deck', note: 'Client deck' }), path, actor, service, context);
  assert.equal(response.status, 201); assert.deepEqual((await response.json()).data, added);
  assert.deepEqual(calls[0], [actor, P1, { alias: 'Zhalvenko Prastir', source: 'deck', note: 'Client deck' }, context]);
  answer = { ...added, outcome: 'already_listed', alias: null };
  assert.equal((await handleCandidatesRequest(request(path.join('/'), 'POST', { alias: 'zhalvenko prastir', source: 'staff' }), path, actor, service, context)).status, 200);
});

test('the central adapter sends eps_add_name_alias with the key and checks the answer', async () => {
  const sent: Record<string, unknown>[] = []; let answer: unknown = added; let status = 200;
  const principal = actor.principal_id;
  const token = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: principal, role: 'authenticated' })).toString('base64url')}.synthetic`;
  const fetcher: typeof fetch = async (supplied, init) => {
    const url = new URL(typeof supplied === 'string' ? supplied : supplied instanceof URL ? supplied.href : supplied.url);
    if (url.pathname === '/auth/v1/user') return Response.json({ id: principal, role: 'authenticated', is_anonymous: false });
    sent.push({ name: url.pathname.split('/').at(-1), ...JSON.parse(String(init?.body)) });
    return Response.json(answer, { status });
  };
  const client = createBearerUserClient({ url: 'https://synthetic-cast.example.invalid', publishableKey: 'sb_publishable_synthetic-cast', accessToken: token }, { fetch: fetcher });
  const service = await createCentralCandidates(client);
  assert.deepEqual(await service.addNameAlias(actor, P1, { alias: ' Zhalvenko  Prastir ', source: 'deck', note: 'Client deck' }, context), added);
  assert.deepEqual(sent[0], { name: 'eps_add_name_alias', p_candidate_id: P1, p_input: { alias: 'Zhalvenko Prastir', source: 'deck', note: 'Client deck' }, p_idempotency_key: context.idempotencyKey });
  await assert.rejects(service.addNameAlias(actor, P1, { alias: 'Valid', source: 'deck' }, { ...context, idempotencyKey: 'short' }), DomainError);
  await assert.rejects(service.addNameAlias(actor, 'not-an-id', { alias: 'Valid', source: 'deck' }, context), DomainError);
  for (const value of [{ ...added, candidate_id: P2 }, { ...added, outcome: 'maybe' }, { ...added, alias: null }, { ...added, outcome: 'already_listed' },
    { ...added, aliases: [{ ...stored, source: 'rumour' }] }, { ...added, extra: 1 }]) {
    answer = value; await assert.rejects(service.addNameAlias(actor, P1, { alias: 'Valid', source: 'deck' }, context), code('CENTRAL_RESPONSE_INVALID'), JSON.stringify(value));
  }
  // A profile linked into another one: 409 from the database, kept.
  answer = { code: 'P0001', message: 'INVALID_TRANSITION', details: null, hint: null }; status = 400;
  await assert.rejects(service.addNameAlias(actor, P1, { alias: 'Valid', source: 'deck' }, context), (error: unknown) => error instanceof DomainError && error.status === 409);
});

test('MCP add_name_alias: listed with cast.write, idempotent, and the same body schema as the API', () => {
  const tool = implementedMcpTools(true, true, true, true, true).find(row => row.name === 'add_name_alias');
  assert.ok(tool, 'add_name_alias is listed');
  assert.equal(tool!.annotations!.readOnlyHint, false); assert.equal(tool!.annotations!.idempotentHint, true); assert.equal(tool!.annotations!.destructiveHint, false);
  assert.equal(validateOperationInput('add_name_alias', { candidate_id: P1, idempotency_key: 'c19-alias-key-000000001', body: { alias: 'Zhalvenko Prastir', source: 'deck' } }).ok, true);
  assert.equal(validateOperationInput('add_name_alias', { candidate_id: P1, body: { alias: 'Zhalvenko Prastir', source: 'deck' } }).ok, false);
  assert.equal(validateOperationInput('add_name_alias', { candidate_id: P1, idempotency_key: 'c19-alias-key-000000001', body: { alias: 'x', source: 'rumour' } }).ok, false);
  validateMcpSuccess('add_name_alias', { request_id: 'x', data: added });
  assert.throws(() => validateMcpSuccess('add_name_alias', { request_id: 'x', data: { ...added, outcome: 'maybe' } }), code('OPERATION_RESPONSE_INVALID'));
});

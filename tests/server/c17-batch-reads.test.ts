// c17 (C1/C5, m80): many profiles and their videos in a few calls. HTTP routes, central adapter, MCP input and the client
// batcher (one call per 100 people, shared answers, cleared by any change). Synthetic ids only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DomainError } from '@eps/domain';
import { handleCandidatesRequest, isCandidatesRoute } from '../../apps/web/lib/candidates-http.ts';
import type { CandidatesOperations as CentralCandidates } from '../../apps/web/lib/candidates-http.ts';
import { validateOperationInput } from '../../apps/web/lib/mcp.ts';
import { validateMcpSuccess } from '../../apps/web/lib/mcp-output-validation.ts';
import { createBearerUserClient } from '../../packages/central/src/client.ts';
import { createCentralCandidates } from '../../packages/central/src/candidates.ts';

const id = (n: number) => `c17c1000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const actor = { principal_id: 'c1700000-0000-4000-8000-000000000001' };
const context = { requestId: 'c17-reads-test', clientType: 'api' as const };
const request = (path: string, method = 'GET', body?: unknown) => new Request('http://127.0.0.1/api/v1/' + path,
  { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const code = (expected: string) => (error: unknown) => error instanceof DomainError && error.code === expected;
const facts = { name: 'Velmora Quist', casting_id: null, age_or_range: null, stated_gender: null, height_measurements: null, languages: [], accents: [], skills_experience: null, city: null, previous_projects_roles: null, classification: null };
const row = (n: number) => ({ id: id(n), facts, review_status: 'unreviewed', reviewed_at: null, reviewed_by: null, search_match: null, possible_duplicate: false,
  merged_into_candidate_id: null, archived: false, row_version: 1, created_at: '2026-12-15T00:00:00.000Z', updated_at: '2026-12-15T00:00:00.000Z',
  name_ar: null, talent_type: null, tape_count: 0, portrait_photo: null, portrait_frame_asset_id: null, processing: false, membership: null });

test('GET /candidates?ids= and GET /candidate-media?candidate_ids=: alone, 1-100 ids, the shared reads', async () => {
  const calls: unknown[][] = [];
  const service = { getCandidates: async (...args: unknown[]) => { calls.push(['profiles', ...args]); return { data: [row(1)], missing: [id(2)] }; },
    getCandidatesMedia: async (...args: unknown[]) => { calls.push(['media', ...args]); return { data: [{ candidate_id: id(1), media: [] }], missing: [] }; },
    searchCandidates: async () => { throw new Error('ids must not run the search'); } } as unknown as CentralCandidates;
  const response = await handleCandidatesRequest(request(`candidates?ids=${id(1)},${id(2)}`), ['candidates'], actor, service, context);
  const body = await response.json();
  assert.deepEqual(calls[0], ['profiles', actor, [id(1), id(2)]]);
  assert.deepEqual(body.page, { next_cursor: null }); assert.deepEqual(body.missing, [id(2)]); assert.match(response.headers.get('cache-control')!, /no-store/u);
  validateMcpSuccess('search_candidates', body);
  assert.equal(isCandidatesRoute(['candidate-media']), true);
  const media = await (await handleCandidatesRequest(request(`candidate-media?candidate_ids=${id(1)}`), ['candidate-media'], actor, service, context)).json();
  assert.deepEqual(calls[1], ['media', actor, [id(1)]]); assert.equal(media.data[0].candidate_id, id(1));
  const many = Array.from({ length: 101 }, (_, n) => id(n + 1)).join(',');
  for (const [path, segments] of [[`candidates?ids=${id(1)}&q=x`, ['candidates']], [`candidates?ids=${many}`, ['candidates']], ['candidates?ids=', ['candidates']],
    [`candidate-media?candidate_ids=${id(1)}&limit=5`, ['candidate-media']], ['candidate-media', ['candidate-media']]] as const)
    await assert.rejects(handleCandidatesRequest(request(path), [...segments], actor, service, context), DomainError, path);
  assert.equal(calls.length, 2);
  // MCP search_candidates takes ids (1-100), alone.
  assert.equal(validateOperationInput('search_candidates', { ids: [id(1), id(2)] }).ok, true);
  assert.equal(validateOperationInput('search_candidates', { ids: Array.from({ length: 101 }, (_, n) => id(n)) }).ok, false);
});

test('the central reads send one RPC and check every id comes back once, as a row or as missing', async () => {
  const principal = actor.principal_id; const sent: Record<string, unknown>[] = []; let answer: unknown = null;
  const token = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: principal, role: 'authenticated' })).toString('base64url')}.synthetic`;
  const fetcher: typeof fetch = async (supplied, init) => {
    const url = new URL(typeof supplied === 'string' ? supplied : supplied instanceof URL ? supplied.href : supplied.url);
    if (url.pathname === '/auth/v1/user') return Response.json({ id: principal, role: 'authenticated', is_anonymous: false });
    sent.push({ name: url.pathname.split('/').at(-1), ...JSON.parse(String(init?.body)) });
    if (answer === 'missing-function') return Response.json({ code: 'PGRST202', message: 'Could not find the function', details: null, hint: null }, { status: 404 });
    return Response.json(answer);
  };
  const service = await createCentralCandidates(createBearerUserClient({ url: 'https://synthetic-cast.example.invalid', publishableKey: 'sb_publishable_synthetic-cast', accessToken: token }, { fetch: fetcher }));
  answer = { data: [row(1)], missing: [id(2)] };
  assert.deepEqual(await service.getCandidates(actor, [id(1), id(2), id(1)]).then(result => result.missing), [id(2)]);
  assert.deepEqual(sent[0], { name: 'eps_get_candidates', p_ids: [id(1), id(2)] });
  answer = { data: [{ candidate_id: id(1), media: [] }], missing: [] };
  assert.deepEqual(await service.getCandidatesMedia(actor, [id(1)]), { data: [{ candidate_id: id(1), media: [] }], missing: [] });
  for (const bad of [{ data: [row(1)], missing: [] }, { data: [row(1), row(1)], missing: [id(2)] }, { data: [row(3)], missing: [id(2)] }, { data: [{ ...row(1), id: 7 }], missing: [id(2)] }]) {
    answer = bad; await assert.rejects(service.getCandidates(actor, [id(1), id(2)]), code('CENTRAL_RESPONSE_INVALID'));
  }
  // c20: a row this server cannot read leaves out that person only (missing), never the others; the row is not passed on.
  answer = { data: [{ ...row(1), phone: 'x' }, row(3)], missing: [id(2)] };
  const read = await service.getCandidates(actor, [id(1), id(2), id(3)]);
  assert.deepEqual(read.data.map(item => item.id), [id(3)]); assert.deepEqual(read.missing, [id(2), id(1)]);
  // The same for video lists: one tape that cannot be read leaves out that person's list only.
  answer = { data: [{ candidate_id: id(1), media: [{ id: 'not-a-tape' }] }, { candidate_id: id(3), media: [] }], missing: [] };
  assert.deepEqual(await service.getCandidatesMedia(actor, [id(1), id(3)]), { data: [{ candidate_id: id(3), media: [] }], missing: [id(1)] });
  // A broken answer shape still fails the call.
  answer = { data: [{ candidate_id: 5, media: [] }], missing: [] };
  await assert.rejects(service.getCandidatesMedia(actor, [id(1)]), code('CENTRAL_RESPONSE_INVALID'));
  await assert.rejects(service.getCandidates(actor, []), DomainError);
  await assert.rejects(service.getCandidates(actor, Array.from({ length: 101 }, (_, n) => id(n))), DomainError);
  // A database without m80 (function not found): 501, so the browser reads one by one instead of failing.
  answer = 'missing-function';
  for (const read of [() => service.getCandidates(actor, [id(1)]), () => service.getCandidatesMedia(actor, [id(1)])]) {
    await assert.rejects(read(), (error: unknown) => error instanceof DomainError && error.status === 501 && error.code === 'FEATURE_NOT_IMPLEMENTED');
  }
});

test('the client batcher: one call per 100 people asked for together, shared answers for 30 s, cleared by any change', async () => {
  const seen: string[] = []; const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://127.0.0.1'); seen.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search ? '?' : ''}`);
    if (url.pathname === '/api/v1/candidates') {
      const ids = url.searchParams.get('ids')!.split(',');
      return Response.json({ request_id: 'r', data: ids.filter(value => value !== id(999)).map(value => ({ ...row(1), id: value })), page: { next_cursor: null }, missing: ids.filter(value => value === id(999)) });
    }
    if (url.pathname === '/api/v1/candidate-media') return Response.json({ request_id: 'r', data: url.searchParams.get('candidate_ids')!.split(',').map(value => ({ candidate_id: value, media: [] })), missing: [] });
    return Response.json({ request_id: 'r', data: {} });
  }) as typeof fetch;
  try {
    const { loadCandidate, readCandidates, readCandidatesMedia } = await import('../../apps/web/components/candidate-batch.ts');
    const { api } = await import('../../apps/web/components/api.ts');
    const ids = Array.from({ length: 142 }, (_, n) => id(n + 1));
    // A list read and single reads made in the same moment share the calls: 142 people = 2 calls.
    const [many, one] = await Promise.all([readCandidates(ids), loadCandidate(id(5)), loadCandidate(id(141))]);
    assert.equal(Object.keys(many.found).length, 142); assert.deepEqual(many.missing, []); assert.equal(one.id, id(5));
    assert.deepEqual(seen, ['GET /api/v1/candidates?', 'GET /api/v1/candidates?']);
    // Kept: asking again makes no call; fresh asks the server again.
    await readCandidates(ids.slice(0, 10)); assert.equal(seen.length, 2);
    await readCandidates(ids.slice(0, 10), { fresh: true }); assert.equal(seen.length, 3);
    // A person that does not exist is missing (404 for a single read).
    assert.deepEqual((await readCandidates([id(1), id(999)])).missing, [id(999)]);
    await assert.rejects(loadCandidate(id(999)), (error: unknown) => (error as { status?: number }).status === 404);
    // Any change clears what was kept.
    const before = seen.length;
    await api('/api/v1/candidates/x/reviewed', { method: 'POST', body: '{}' });
    await loadCandidate(id(1)); assert.equal(seen.length, before + 2);
    // Videos: 25 people per call (each list carries every tape and frame), 128 people = 6 calls.
    const media = await readCandidatesMedia(ids.slice(0, 128));
    assert.equal(Object.keys(media.found).length, 128); assert.equal(seen.filter(line => line.startsWith('GET /api/v1/candidate-media')).length, 6);
    // A caller that gives up stops waiting; the others still get the answer.
    const controller = new AbortController(); const gave = loadCandidate(id(400), { signal: controller.signal }); const kept = loadCandidate(id(400));
    controller.abort(); await assert.rejects(gave); assert.equal((await kept).id, id(400));
  } finally { globalThis.fetch = original; }
});

test('the client batcher falls back to one-by-one reads for odd ids and for a server without the batch routes', async () => {
  const seen: string[] = []; const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://127.0.0.1'); seen.push(url.pathname + (url.search ? '?' : ''));
    if (url.pathname === '/api/v1/candidates' || url.pathname === '/api/v1/candidate-media') return Response.json({ error: { code: url.pathname.endsWith('media') ? 'FEATURE_NOT_IMPLEMENTED' : 'RESOURCE_NOT_FOUND', message: 'No such operation.' } }, { status: url.pathname.endsWith('media') ? 501 : 404 });
    const one = /^\/api\/v1\/candidates\/([^/]+)$/u.exec(url.pathname);
    if (one) return Response.json({ request_id: 'r', data: { ...row(1), id: decodeURIComponent(one[1]) } });
    return Response.json({ request_id: 'r', data: [], page: { next_cursor: null } });
  }) as typeof fetch;
  try {
    const { readCandidates, loadCandidateMedia } = await import('../../apps/web/components/candidate-batch.ts');
    const read = await readCandidates(['cast-1', id(701), id(702)]);
    assert.deepEqual(Object.keys(read.found).sort(), ['cast-1', id(701), id(702)].sort());
    assert.equal(seen.filter(path => path === '/api/v1/candidates?').length, 1);
    assert.equal(seen.filter(path => /^\/api\/v1\/candidates\/[^/?]+$/u.test(path)).length, 3);
    assert.deepEqual(await loadCandidateMedia(id(703)), []);
  } finally { globalThis.fetch = original; }
});

test('a server that answers ?ids= with a plain Library page (no missing list) is read one by one, not taken as "not found"', async () => {
  const seen: string[] = []; const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://127.0.0.1'); seen.push(url.pathname + (url.search ? '?' : ''));
    if (url.pathname === '/api/v1/candidates') return Response.json({ request_id: 'r', data: [{ ...row(1), id: id(1) }], page: { next_cursor: null } });
    const one = /^\/api\/v1\/candidates\/([^/]+)$/u.exec(url.pathname);
    if (one) return Response.json({ request_id: 'r', data: { ...row(1), id: decodeURIComponent(one[1]) } });
    return Response.json({ request_id: 'r', data: [] });
  }) as typeof fetch;
  try {
    const { readCandidates } = await import('../../apps/web/components/candidate-batch.ts');
    const read = await readCandidates([id(801), id(802)], { fresh: true });
    assert.deepEqual(Object.keys(read.found).sort(), [id(801), id(802)]); assert.deepEqual(read.missing, []);
    assert.equal(seen.filter(path => /^\/api\/v1\/candidates\/[^/?]+$/u.test(path)).length, 2);
  } finally { globalThis.fetch = original; }
});

// c18 Bring in cast: POST /cast-intake/check reaches the shared check with the JSON body, refuses a query string and a
// non-JSON body, and answers no-store. Synthetic ids only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DomainError } from '@eps/domain';
import { handleCandidatesRequest, isCandidatesRoute } from '../../apps/web/lib/candidates-http.ts';
import type { CandidatesOperations } from '../../apps/web/lib/candidates-http.ts';

const actor = { principal_id: 'c18a0000-0000-4000-8000-0000000000aa' };
const context = { requestId: 'c18-intake-test', clientType: 'api' as const };
const path = ['cast-intake', 'check'];
const request = (url: string, body: unknown, type = 'application/json') => new Request(`http://127.0.0.1/api/v1/${url}`,
  { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(body) });

test('POST /cast-intake/check: the route exists, passes the body to the shared check and answers no-store', async () => {
  assert.equal(isCandidatesRoute(path), true);
  assert.equal(isCandidatesRoute(['cast-intake']), false);
  const calls: unknown[][] = [];
  const service = { checkCastIntake: async (...args: unknown[]) => { calls.push(args); return { people: [], library: {}, skipped: [], categories: [], counts: { files: 1 } }; } } as unknown as CandidatesOperations;
  const body = { files: [{ path: 'Batch/Female/Synthetic Person.mp4', size: 10, sha256: 'a'.repeat(64) }] };
  const response = await handleCandidatesRequest(request('cast-intake/check', body), path, actor, service, context);
  assert.equal(response.status, 200); assert.match(response.headers.get('cache-control')!, /no-store/u);
  assert.deepEqual(calls[0], [actor, body]);
  const json = await response.json(); assert.equal(json.request_id, 'c18-intake-test'); assert.equal(json.data.counts.files, 1);

  await assert.rejects(handleCandidatesRequest(request('cast-intake/check?x=1', body), path, actor, service, context), DomainError);
  await assert.rejects(handleCandidatesRequest(request('cast-intake/check', body, 'text/plain'), path, actor, service, context), DomainError);
  assert.equal(calls.length, 1);
});

test('c18 start, batch status and photo upload routes reach the shared operations with the mutation context', async () => {
  const calls: [string, unknown[]][] = [];
  const record = (name: string) => async (...args: unknown[]) => { calls.push([name, args]); return { ok: name }; };
  const service = { startCastIntake: record('start'), castIntakeStatus: record('status'), reservePhotoUpload: record('reserve'), getPhotoUpload: record('get'),
    completePhotoUpload: record('complete'), cancelPhotoUpload: record('cancel') } as unknown as CandidatesOperations;
  const B = 'c18a0000-0000-4000-8000-00000000ba01'; const U = 'c18a0000-0000-4000-8000-0000000000u1'.replace('u1', '01');
  const call = (method: string, url: string, body?: unknown) => handleCandidatesRequest(new Request(`http://127.0.0.1/api/v1/${url}`,
    { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), url.split('?')[0]!.split('/'), actor, service, context);
  const start = { workspace_id: B, batch_id: B, people: [] };
  assert.equal((await call('POST', 'cast-intake/start', start)).status, 200);
  assert.deepEqual(calls.at(-1), ['start', [actor, start, context]]);
  assert.equal((await call('GET', `cast-intake/${B}`)).status, 200); assert.deepEqual(calls.at(-1), ['status', [actor, B]]);
  assert.equal((await call('POST', 'candidate-photo-uploads', { a: 1 })).status, 201); assert.deepEqual(calls.at(-1), ['reserve', [actor, { a: 1 }, context]]);
  assert.equal((await call('GET', `candidate-photo-uploads/${U}`)).status, 200); assert.deepEqual(calls.at(-1), ['get', [actor, U]]);
  assert.equal((await call('POST', `candidate-photo-uploads/${U}/complete`)).status, 200); assert.deepEqual(calls.at(-1), ['complete', [actor, U, context]]);
  assert.equal((await call('POST', `candidate-photo-uploads/${U}/cancel`)).status, 200); assert.deepEqual(calls.at(-1), ['cancel', [actor, U, context]]);
  for (const path of [['candidate-photo-uploads', U, 'delete'], ['candidate-photo-uploads', U, 'complete', 'x'], ['cast-intake', B, 'x']]) assert.equal(isCandidatesRoute(path), false, path.join('/'));
  await assert.rejects(call('GET', `cast-intake/${B}?x=1`), DomainError);
  await assert.rejects(call('POST', 'candidate-photo-uploads?x=1', {}), DomainError);
});

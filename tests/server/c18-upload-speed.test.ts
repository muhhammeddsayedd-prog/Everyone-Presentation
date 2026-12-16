// c18 upload speed: photo completion never reads the photo back (the database reads Storage's records), photos are
// reserved and completed many per call with per-item results, the caller's leftovers are removed, library photos get
// browser-made fingerprints, and the sheet groups repeated problems. Synthetic ids only; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DomainError } from '@eps/domain';
import { handleCandidatesRequest, isCandidatesRoute } from '../../apps/web/lib/candidates-http.ts';
import type { CandidatesOperations } from '../../apps/web/lib/candidates-http.ts';
import { md5Hex } from '../../apps/web/lib/cast-intake/md5.ts';
import { createBearerUserClient } from '../../packages/central/src/client.ts';
import { createCentralCastIntake } from '../../packages/central/src/cast-intake.ts';

const id = (n: number) => `c18f0000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const actor = { principal_id: 'c18f0000-0000-4000-8000-000000000001' };
const origin = 'https://synthetic-photos.example.invalid';
const code = (expected: string) => (error: unknown) => error instanceof DomainError && error.code === expected;
const KEY = 'cast-intake:photo-reserve:0123456789abcdef0123';

function session(n: number, status = 'open') {
  const object = (asset: number, size: number, side: number) => ({ asset_id: id(asset), object_key: `intake/${id(asset)}.jpg`, size_bytes: size, sha256: 'a'.repeat(64), width: side, height: side });
  return { upload_id: id(n), candidate_id: id(900), workspace_id: id(800), batch_id: null, status, expires_at: '2026-12-17T20:00:00.000Z',
    photo_id: status === 'completed' ? id(n + 500) : null, source_key: 'Synthetic/IMG_0001.jpg', bucket: 'eps-candidate-photos',
    original: object(n + 100, 200000, 1200), thumb: object(n + 200, 20000, 300) };
}

/** A user-scoped client whose network is this function: auth, RPCs (by name) and Storage. */
async function service(rpc: (name: string, body: Record<string, unknown>) => unknown, storage: (url: URL, init?: RequestInit) => Response = () => Response.json({}, { status: 404 })) {
  const calls: { name: string; body: Record<string, unknown> }[] = []; const stored: { method: string; path: string; body: unknown }[] = [];
  const token = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: actor.principal_id, role: 'authenticated' })).toString('base64url')}.synthetic`;
  const fetcher: typeof fetch = async (supplied, init) => {
    const url = new URL(typeof supplied === 'string' ? supplied : supplied instanceof URL ? supplied.href : supplied.url);
    if (url.pathname === '/auth/v1/user') return Response.json({ id: actor.principal_id, role: 'authenticated', is_anonymous: false });
    if (url.pathname.startsWith('/storage/')) { stored.push({ method: init?.method ?? 'GET', path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : null }); return storage(url, init); }
    const name = url.pathname.split('/').at(-1)!; const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    calls.push({ name, body });
    const answer = rpc(name, body);
    if (answer instanceof Response) return answer;
    return Response.json(answer);
  };
  const intake = await createCentralCastIntake(createBearerUserClient({ url: origin, publishableKey: 'sb_publishable_synthetic', accessToken: token }, { fetch: fetcher }), origin);
  return { intake, calls, stored };
}
const refusal = (codeName: string) => Response.json({ code: 'P0001', message: codeName, details: JSON.stringify({ message: codeName, status: 409 }), hint: null }, { status: 400 });
const signer = (url: URL) => url.pathname.startsWith('/storage/v1/object/upload/sign/')
  ? Response.json({ url: `${url.pathname.replace('/storage/v1', '')}?token=synthetic` }) : Response.json({}, { status: 404 });

test('completing a photo reads only the database (no Storage read): the database compares Storage\'s records', async () => {
  const { intake, calls, stored } = await service(name => name === 'eps_get_candidate_photo_upload' ? session(1) : session(1, 'completed'));
  const done = await intake.completePhotoUpload(actor, id(1), { idempotencyKey: KEY });
  assert.equal(done.status, 'completed');
  assert.deepEqual(calls.map(call => call.name), ['eps_get_candidate_photo_upload', 'eps_complete_candidate_photo_upload']);
  assert.deepEqual(calls[1]!.body.p_input, { sha256: 'a'.repeat(64), thumb_sha256: 'a'.repeat(64), size_bytes: 200000, thumb_size_bytes: 20000 });
  assert.equal(stored.length, 0, 'the photo is never downloaded again');
  // A database that has not seen the objects says so; the code reaches the caller as itself.
  const missing = await service(name => name === 'eps_get_candidate_photo_upload' ? session(1) : refusal('UPLOAD_INCOMPLETE'));
  await assert.rejects(missing.intake.completePhotoUpload(actor, id(1), { idempotencyKey: KEY }), code('UPLOAD_INCOMPLETE'));
});

test('many photos per call: per-item results in order, one failure never stops the others', async () => {
  let n = 0;
  const { intake, calls } = await service(name => {
    if (name !== 'eps_reserve_candidate_photo_upload') throw new Error(name);
    n++; return n === 2 ? refusal('PHOTO_ALREADY_THERE') : session(n);
  }, signer);
  const item = (k: number) => ({ idempotency_key: `${KEY}-${k}`, candidate_id: id(900), filename: `Synthetic/IMG_${k}.jpg`, size_bytes: 200000, sha256: 'a'.repeat(64),
    md5: 'b'.repeat(32), width: 1200, height: 1200, thumb_size_bytes: 20000, thumb_sha256: 'a'.repeat(64), thumb_width: 300, thumb_height: 300 });
  const result = await intake.reservePhotoUploads(actor, { items: [item(1), item(2), item(3)] });
  assert.equal(result.data.length, 3);
  assert.equal(result.data[0]!.ok, true); assert.equal(result.data[2]!.ok, true);
  assert.deepEqual(result.data[1], { ok: false, error: { code: 'PHOTO_ALREADY_THERE', message: 'This profile already has this photo.', status: 409, retryable: false } });
  const first = result.data[0] as { ok: true; data: { original: { upload_url: string } } };
  assert.match(first.data.original.upload_url, /^https:\/\/synthetic-photos\.example\.invalid\/storage\/v1\/object\/upload\/sign\/eps-candidate-photos\/intake\//u);
  // Each item kept its own key; the key never travels inside the photo details.
  const keys = calls.map(call => call.body.p_idempotency_key).sort();
  assert.deepEqual(keys, [`${KEY}-1`, `${KEY}-2`, `${KEY}-3`]);
  assert.ok(calls.every(call => !('idempotency_key' in (call.body.p_input as object))));
  assert.equal((calls.find(call => call.body.p_idempotency_key === `${KEY}-1`)!.body.p_input as { md5: string }).md5, 'b'.repeat(32));
  // The whole call is refused for a bad shape (no item is sent).
  const before = calls.length;
  for (const bad of [{}, { items: [] }, { items: Array.from({ length: 101 }, (_, k) => item(k)) }, { items: [{ ...item(1), idempotency_key: 'short' }] }, { items: [item(1)], extra: 1 }])
    await assert.rejects(intake.reservePhotoUploads(actor, bad), code('INVALID_REQUEST'));
  assert.equal(calls.length, before);
});

test('completing many: each item read then completed; a closed one is reported, not thrown', async () => {
  const { intake } = await service((name, body) => {
    if (name === 'eps_get_candidate_photo_upload') return body.p_upload_id === id(2) ? session(2, 'cancelled') : session(Number(String(body.p_upload_id).slice(-3)));
    return session(Number(String(body.p_upload_id).slice(-3)), 'completed');
  });
  const result = await intake.completePhotoUploads(actor, { items: [{ upload_id: id(1), idempotency_key: `${KEY}-1` }, { upload_id: id(2), idempotency_key: `${KEY}-2` }] });
  assert.equal(result.data[0]!.ok, true);
  assert.deepEqual(result.data[1], { ok: false, error: { code: 'UPLOAD_NOT_OPEN', message: 'This photo upload is closed. Reserve it again.', status: 409, retryable: false } });
  await assert.rejects(intake.completePhotoUploads(actor, { items: [{ upload_id: id(1), idempotency_key: `${KEY}-1`, note: 'x' }] }), code('INVALID_REQUEST'));
});

test('leftovers: the caller\'s own expired reservations lose their files (as the caller), then are forgotten', async () => {
  const leftovers = [{ upload_id: id(7), object_keys: [`intake/${id(107)}.jpg`, `intake/${id(207)}.jpg`] }];
  const { intake, calls, stored } = await service(name => name === 'eps_list_cast_photo_leftovers' ? leftovers : { forgotten: 1 },
    url => url.pathname === '/storage/v1/object/eps-candidate-photos' ? Response.json([{ name: `intake/${id(107)}.jpg` }, { name: `intake/${id(207)}.jpg` }]) : Response.json({}, { status: 404 }));
  assert.deepEqual(await intake.cleanPhotoLeftovers(actor), { removed_files: 2, forgotten: 1 });
  assert.deepEqual(stored.map(s => [s.method, s.path, s.body]), [['DELETE', '/storage/v1/object/eps-candidate-photos', { prefixes: leftovers[0]!.object_keys }]]);
  assert.deepEqual(calls.map(c => [c.name, c.body]), [['eps_list_cast_photo_leftovers', {}], ['eps_forget_cast_photo_leftovers', { p_upload_ids: [id(7)] }]]);
  // Nothing to clean: no Storage call. A Storage failure: nothing is forgotten.
  const none = await service(() => []);
  assert.deepEqual(await none.intake.cleanPhotoLeftovers(actor), { removed_files: 0, forgotten: 0 }); assert.equal(none.stored.length, 0);
  const failing = await service(name => name === 'eps_list_cast_photo_leftovers' ? leftovers : { forgotten: 1 }, () => Response.json({ message: 'down' }, { status: 500 }));
  await assert.rejects(failing.intake.cleanPhotoLeftovers(actor), code('DEPENDENCY_UNAVAILABLE'));
  assert.ok(!failing.calls.some(c => c.name === 'eps_forget_cast_photo_leftovers'));
  // A key that is not an intake object is a contract error (never deleted).
  const odd = await service(() => [{ upload_id: id(7), object_keys: ['archive/x.jpg'] }]);
  await assert.rejects(odd.intake.cleanPhotoLeftovers(actor), code('CENTRAL_RESPONSE_INVALID')); assert.equal(odd.stored.length, 0);
});

test('library photo fingerprints: targets for up to 200 people, hashes stored only where none exists', async () => {
  const target = { candidate_id: id(900), photo_id: id(10), asset_id: id(11), thumb_asset_id: id(12) };
  const { intake, calls } = await service(name => name === 'eps_cast_photo_fingerprint_targets' ? [target] : { updated: 1 });
  assert.deepEqual(await intake.photoFingerprintTargets(actor, { candidate_ids: [id(900).toUpperCase()] }), [target]);
  assert.deepEqual(calls[0], { name: 'eps_cast_photo_fingerprint_targets', body: { p_candidate_ids: [id(900)] } });
  assert.deepEqual(await intake.setPhotoFingerprints(actor, { items: [{ asset_id: id(11), perceptual_hash: '00ff00ff00ff00ff' }] }), { updated: 1 });
  for (const bad of [{}, { candidate_ids: [] }, { candidate_ids: ['x'] }, { candidate_ids: Array.from({ length: 201 }, (_, k) => id(k)) }])
    await assert.rejects(intake.photoFingerprintTargets(actor, bad), code('INVALID_REQUEST'));
  for (const bad of [{ items: [] }, { items: [{ asset_id: id(11), perceptual_hash: 'XYZ' }] }, { items: [{ asset_id: id(11), perceptual_hash: '00ff00ff00ff00ff', other: 1 }] }])
    await assert.rejects(intake.setPhotoFingerprints(actor, bad), code('INVALID_REQUEST'));
});

test('HTTP: batch routes answer with the per-item list; leftovers and fingerprints have their own routes', async () => {
  const seen: unknown[][] = [];
  const service = {
    reservePhotoUploads: async (...args: unknown[]) => { seen.push(['reserve', args[1]]); return { data: [{ ok: true, data: session(1) }] }; },
    completePhotoUploads: async (...args: unknown[]) => { seen.push(['complete', args[1]]); return { data: [{ ok: false, error: { code: 'UPLOAD_NOT_OPEN', message: 'closed', status: 409, retryable: false } }] }; },
    cleanPhotoLeftovers: async () => { seen.push(['clean']); return { removed_files: 2, forgotten: 1 }; },
    photoFingerprintTargets: async (...args: unknown[]) => { seen.push(['targets', args[1]]); return []; },
    setPhotoFingerprints: async (...args: unknown[]) => { seen.push(['set', args[1]]); return { updated: 0 }; },
    castIntakeStatus: async (...args: unknown[]) => { seen.push(['status', args[1]]); return { batch_id: id(3), tapes: [], photos: [] }; },
  } as unknown as CandidatesOperations;
  const context = { requestId: 'c18-speed', clientType: 'browser' as const };
  const post = (path: string, body?: unknown) => new Request(`http://127.0.0.1/api/v1/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const call = async (path: string, body?: unknown, method = 'POST') => (await handleCandidatesRequest(method === 'POST' ? post(path, body) : new Request(`http://127.0.0.1/api/v1/${path}`), path.split('/'), actor, service, context)).json();
  assert.deepEqual((await call('candidate-photo-uploads/batch', { items: [] })).data, [{ ok: true, data: session(1) }]);
  assert.equal((await call('candidate-photo-uploads/complete-batch', { items: [] })).data[0].error.code, 'UPLOAD_NOT_OPEN');
  assert.deepEqual((await call('cast-intake/clean-leftovers')).data, { removed_files: 2, forgotten: 1 });
  assert.deepEqual((await call('cast-intake/fingerprint-targets', { candidate_ids: [id(1)] })).data, []);
  assert.deepEqual((await call('cast-intake/photo-fingerprints', { items: [] })).data, { updated: 0 });
  assert.equal((await call(`cast-intake/${id(3)}`, undefined, 'GET')).data.batch_id, id(3));
  assert.deepEqual(seen.map(row => row[0]), ['reserve', 'complete', 'clean', 'targets', 'set', 'status']);
  for (const segments of [['candidate-photo-uploads', 'batch'], ['candidate-photo-uploads', 'complete-batch'], ['cast-intake', 'clean-leftovers'], ['cast-intake', 'fingerprint-targets'], ['cast-intake', 'photo-fingerprints']])
    assert.equal(isCandidatesRoute(segments), true);
  // The new names are never read as a batch id.
  await assert.rejects(handleCandidatesRequest(new Request('http://127.0.0.1/api/v1/cast-intake/clean-leftovers'), ['cast-intake', 'clean-leftovers'], actor, service, context), DomainError);
});

test('md5 of a prepared JPEG matches Node\'s', () => {
  for (const size of [0, 1, 63, 64, 65, 100_000]) {
    const bytes = new Uint8Array(size).map((_, i) => (i * 13 + 5) & 255);
    assert.equal(md5Hex(bytes), createHash('md5').update(bytes).digest('hex'), String(size));
  }
});

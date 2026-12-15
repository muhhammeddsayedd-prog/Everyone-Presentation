import assert from 'node:assert/strict';
import test from 'node:test';
import { handleMediaSignRequest, isMediaSignRoute } from '../../apps/web/lib/media-http.ts';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const actor = { principal_id: id(999) };
const post = (body: unknown, query = '') => new Request(`http://127.0.0.1/api/v1/media/sign${query}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const signer = (seen: { frames: string[][]; photos: string[][] }) => ({
  frames: async (_actor: unknown, ids: readonly string[]) => { seen.frames.push([...ids]); return { data: ids.filter(x => x !== id(7)).map(asset_id => ({ asset_id, url: `https://s.example/f/${asset_id}?token=t`, expires_at: '2026-12-16T00:00:00.000Z' })), missing: ids.filter(x => x === id(7)) }; },
  photos: async (_actor: unknown, ids: readonly string[]) => { seen.photos.push([...ids]); return { data: ids.map(asset_id => ({ asset_id, url: `https://s.example/p/${asset_id}?token=t`, expires_at: '2026-12-16T00:00:00.000Z' })), missing: [] }; },
});

test('POST /media/sign: 1-100 frame/photo ids, one call per kind, unknown ids under missing', async () => {
  assert.equal(isMediaSignRoute(['media', 'sign']), true); assert.equal(isMediaSignRoute(['media', id(1)]), false);
  const seen = { frames: [] as string[][], photos: [] as string[][] };
  const response = await handleMediaSignRequest(post({ frames: [id(1), id(1), id(7)], photos: [id(2)] }), actor, signer(seen), 'req');
  const body = await response.json() as { data: { kind: string; asset_id: string }[]; missing: { kind: string; asset_id: string }[] };
  assert.deepEqual(seen.frames, [[id(1), id(7)]]); assert.deepEqual(seen.photos, [[id(2)]]);
  assert.deepEqual(body.data.map(row => `${row.kind}:${row.asset_id}`), [`frame:${id(1)}`, `photo:${id(2)}`]);
  assert.deepEqual(body.missing, [{ kind: 'frame', asset_id: id(7) }]);
  assert.match(response.headers.get('Cache-Control') ?? '', /no-store/u);
  const none = { frames: [] as string[][], photos: [] as string[][] };
  await handleMediaSignRequest(post({ photos: [id(3)] }), actor, signer(none), 'req'); assert.deepEqual(none.frames, []);
  for (const bad of [{}, { frames: [] }, { frames: ['x'] }, { frames: [id(1)], other: [] }, { frames: Array.from({ length: 60 }, (_, n) => id(n)), photos: Array.from({ length: 41 }, (_, n) => id(100 + n)) }, [id(1)], null]) {
    await assert.rejects(handleMediaSignRequest(post(bad), actor, signer(none), 'req'), (error: unknown) => (error as { status?: number }).status === 400);
  }
  await assert.rejects(handleMediaSignRequest(post({ frames: [id(1)] }, '?x=1'), actor, signer(none), 'req'), (error: unknown) => (error as { status?: number }).status === 400);
  await assert.rejects(handleMediaSignRequest(new Request('http://127.0.0.1/api/v1/media/sign'), actor, signer(none), 'req'), (error: unknown) => (error as { status?: number }).status === 405);
});

test('the browser signer: pictures asked for together are signed in one call, kept, and fall back to the app URL', async () => {
  const calls: { frames?: string[]; photos?: string[] }[] = []; const original = globalThis.fetch; let mode: 'ok' | 'missing-route' = 'ok';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), '/api/v1/media/sign'); const body = JSON.parse(String(init?.body)) as { frames: string[]; photos: string[] }; calls.push(body);
    if (mode === 'missing-route') return Response.json({ error: { code: 'RESOURCE_NOT_FOUND' } }, { status: 404 });
    const until = new Date(Date.now() + 6 * 3600_000).toISOString();
    return Response.json({ request_id: 'r', data: [...body.frames.map(x => ({ kind: 'frame', asset_id: x, url: `https://s.example/f/${x}?token=t`, expires_at: until })),
      ...body.photos.filter(x => x !== id(9)).map(x => ({ kind: 'photo', asset_id: x, url: `https://s.example/p/${x}?token=t`, expires_at: until }))],
      missing: body.photos.filter(x => x === id(9)).map(x => ({ kind: 'photo', asset_id: x })) });
  }) as typeof fetch;
  try {
    const { signedUrl, signable, resetSignedImages } = await import('../../apps/web/components/SignedImg.tsx');
    resetSignedImages();
    assert.deepEqual(signable(`/api/v1/media/${id(1)}/content`), { kind: 'frame', id: id(1) });
    assert.deepEqual(signable(`/api/v1/candidate-photos/${id(2)}/content`), { kind: 'photo', id: id(2) });
    assert.equal(signable('/brand/logo.png'), null); assert.equal(await signedUrl('blob:x'), null);
    const urls = await Promise.all([signedUrl(`/api/v1/media/${id(1)}/content`), signedUrl(`/api/v1/media/${id(1)}/content`), signedUrl(`/api/v1/candidate-photos/${id(2)}/content`), signedUrl(`/api/v1/candidate-photos/${id(9)}/content`)]);
    assert.deepEqual(urls, [`https://s.example/f/${id(1)}?token=t`, `https://s.example/f/${id(1)}?token=t`, `https://s.example/p/${id(2)}?token=t`, null]);
    assert.equal(calls.length, 1); assert.deepEqual(calls[0], { frames: [id(1)], photos: [id(2), id(9)] });
    // Kept: no new call.
    assert.equal(await signedUrl(`/api/v1/media/${id(1)}/content`), `https://s.example/f/${id(1)}?token=t`); assert.equal(calls.length, 1);
    // 150 pictures at once: 2 calls of at most 100.
    await Promise.all(Array.from({ length: 150 }, (_, n) => signedUrl(`/api/v1/media/${id(1000 + n)}/content`)));
    assert.equal(calls.length, 3); assert.equal(calls[1].frames!.length + calls[1].photos!.length, 100);
    // A server without the route: app URLs from then on, no more calls.
    resetSignedImages(); mode = 'missing-route'; const before = calls.length;
    assert.equal(await signedUrl(`/api/v1/media/${id(5)}/content`), null); assert.equal(await signedUrl(`/api/v1/media/${id(6)}/content`), null);
    assert.equal(calls.length, before + 1);
  } finally { globalThis.fetch = original; }
});

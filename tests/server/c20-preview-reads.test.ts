// c20: the slide preview of a large project. Group reads that fail are split and asked again (one unreadable person no
// longer leaves 99 others out), and stage pictures load from signed Storage links with the app route as fallback.
// Synthetic ids only.
import test from 'node:test';
import assert from 'node:assert/strict';

const id = (n: number) => `c20c2000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const failure = (status: number) => Response.json({ error: { code: status === 401 ? 'AUTH_REQUIRED' : 'DEPENDENCY_UNAVAILABLE', message: 'Synthetic failure.' } }, { status });

test('a failed group is split and asked again: only the unreadable person is missing', async () => {
  const bad = id(57); const groups: number[] = []; let singles = 0; const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://127.0.0.1');
    if (url.pathname === '/api/v1/candidate-media') {
      const ids = url.searchParams.get('candidate_ids')!.split(','); groups.push(ids.length);
      if (ids.includes(bad)) return failure(503);
      return Response.json({ request_id: 'r', data: ids.map(value => ({ candidate_id: value, media: [] })), missing: [] });
    }
    const one = /^\/api\/v1\/candidates\/([^/]+)\/media$/u.exec(url.pathname);
    if (one) { singles++; return decodeURIComponent(one[1]) === bad ? failure(503) : Response.json({ request_id: 'r', data: [], page: { next_cursor: null } }); }
    return Response.json({ request_id: 'r', data: [] });
  }) as typeof fetch;
  try {
    const { readCandidatesMedia } = await import('../../apps/web/components/candidate-batch.ts');
    const ids = Array.from({ length: 100 }, (_, n) => id(n + 1));
    const read = await readCandidatesMedia(ids, { fresh: true });
    assert.equal(Object.keys(read.found).length, 99); assert.deepEqual(read.missing, [bad]);
    // 4 groups of 25; the one holding the bad person splits 13 + 12, its failing half 7 + 6, and that 7 is read one by one.
    assert.deepEqual(groups, [25, 25, 25, 25, 13, 12, 7, 6]); assert.equal(singles, 7);
  } finally { globalThis.fetch = original; }
});

test('a group that fails because the person is signed out is not split', async () => {
  let calls = 0; const original = globalThis.fetch;
  globalThis.fetch = (async () => { calls++; return failure(401); }) as typeof fetch;
  try {
    const { readCandidates } = await import('../../apps/web/components/candidate-batch.ts');
    const read = await readCandidates(Array.from({ length: 60 }, (_, n) => id(300 + n)), { fresh: true });
    assert.equal(read.missing.length, 60); assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});

test('stage pictures load from signed links; a refused or broken link falls back to the app route', async () => {
  const seen: string[] = []; const original = globalThis.fetch;
  const frame = id(901); const photo = id(902); const logo = id(903);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://127.0.0.1'); seen.push(`${init?.method ?? 'GET'} ${url.host === '127.0.0.1' ? url.pathname : url.href}`);
    if (url.pathname === '/api/v1/media/sign') {
      const body = JSON.parse(String(init?.body)) as { frames: string[]; photos: string[] };
      assert.deepEqual(body, { frames: [frame, logo].filter(value => body.frames.includes(value)), photos: [photo].filter(value => body.photos.includes(value)) });
      const until = new Date(Date.now() + 6 * 3600_000).toISOString();
      return Response.json({ request_id: 'r', data: [{ kind: 'frame', asset_id: frame, url: `https://storage.example.invalid/f/${frame}`, expires_at: until },
        { kind: 'photo', asset_id: photo, url: `https://storage.example.invalid/p/${photo}`, expires_at: until }], missing: [{ kind: 'frame', asset_id: logo }] });
    }
    if (url.host === 'storage.example.invalid') return url.pathname.includes(photo) ? new Response('gone', { status: 400 }) : new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'image/jpeg' } });
    return new Response(new Uint8Array([2]), { headers: { 'Content-Type': 'image/jpeg' } });
  }) as typeof fetch;
  try {
    const { resetSignedImages } = await import('../../apps/web/components/SignedImg.tsx'); resetSignedImages();
    const { workspaceMediaFetch } = await import('../../apps/web/components/workspace/useStageDeck.ts');
    const fetcher = workspaceMediaFetch(new Set([photo]));
    const signal = new AbortController().signal;
    const responses = await Promise.all([fetcher(frame, signal), fetcher(photo, signal), fetcher(logo, signal)]);
    assert.ok(responses.every(response => response.ok));
    // One signing call for the three; the frame from Storage; the photo link failed, so its app route; the logo was not signed.
    assert.equal(seen.filter(line => line === 'POST /api/v1/media/sign').length, 1);
    assert.ok(seen.includes(`GET https://storage.example.invalid/f/${frame}`));
    assert.ok(seen.includes(`GET /api/v1/candidate-photos/${photo}/content`));
    assert.ok(seen.includes(`GET /api/v1/media/${logo}/content`));
    assert.ok(!seen.includes(`GET /api/v1/media/${frame}/content`));
  } finally { globalThis.fetch = original; }
});

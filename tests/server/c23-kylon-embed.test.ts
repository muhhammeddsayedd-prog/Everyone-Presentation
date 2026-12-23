import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DomainError } from '@eps/domain';
import type { CentralFrameSignin, FrameSigninRedeem } from '@eps/central';
import { EMBED_DISABLED, frameAncestorsDirective, parseExactOrigin, readEmbedConfig } from '../../apps/web/lib/embed-config.ts';
import { headersForPath, NEVER_FRAMED_SOURCES, securityHeaderRules } from '../../apps/web/lib/security-headers.ts';
import { challengeOf, exchangePkceCode, frameAuthorizeUrl, handoffKeyOf, isChallenge, newPkcePair, open, parseHandoffKeys, seal } from '../../apps/web/lib/frame-handoff.ts';
import { assertStudioPageRequest, FRAME_LINK_COOKIE, handleFrameCallback, handleFrameProbe, handleFrameRedeem, handleFrameStart, linkCookie, type FrameSigninDeps } from '../../apps/web/lib/frame-signin-http.ts';
import { embeddedSessionAllowed } from '../../apps/web/lib/embedded-request.ts';

/* c23: Studio inside Kylon — framing headers, settings, the sign-in hand-over and its HTTP rules (synthetic only). */
const KYLON_TOP = 'https://app.kylon.io';
const WINDOW_DRAFT = 'https://everyone-presentation-window-vercel-window-faa81dbb.preview.kylon.app';
const WINDOW_LIVE = 'https://everyone-presentation-window.kylon.app';
const ON = { EPS_EMBED_ENABLED: 'true', EPS_FRAME_ANCESTORS: `${KYLON_TOP} ${WINDOW_DRAFT} ${WINDOW_LIVE}`, EPS_KYLON_WINDOW_ORIGINS: `${WINDOW_DRAFT} ${WINDOW_LIVE}` };
const HOSTED = { VERCEL: '1', NODE_ENV: 'production' };

test('embed settings: off unless switched on; exact https origins only', () => {
  assert.equal(readEmbedConfig({}), EMBED_DISABLED);
  assert.equal(readEmbedConfig({ EPS_EMBED_ENABLED: 'false', EPS_FRAME_ANCESTORS: '*' }).enabled, false);
  const on = readEmbedConfig({ ...HOSTED, ...ON });
  assert.deepEqual(on.frameAncestors, [KYLON_TOP, WINDOW_DRAFT, WINDOW_LIVE]);
  assert.deepEqual(on.windowOrigins, [WINDOW_DRAFT, WINDOW_LIVE]);
  const refused = (env: Record<string, string>, pattern: RegExp) => assert.throws(() => readEmbedConfig({ ...HOSTED, ...env }), pattern);
  refused({ EPS_EMBED_ENABLED: 'yes' }, /EMBED_CONFIGURATION_INVALID/u);
  refused({ EPS_EMBED_ENABLED: 'true' }, /at least one origin/u);
  refused({ EPS_EMBED_ENABLED: 'true', EPS_FRAME_ANCESTORS: 'https://*.kylon.app' }, /wildcards/u);
  refused({ EPS_EMBED_ENABLED: 'true', EPS_FRAME_ANCESTORS: `${KYLON_TOP}/` }, /bare origin/u);
  refused({ EPS_EMBED_ENABLED: 'true', EPS_FRAME_ANCESTORS: `${KYLON_TOP}/apps` }, /bare origin/u);
  refused({ EPS_EMBED_ENABLED: 'true', EPS_FRAME_ANCESTORS: 'http://app.kylon.io' }, /use https/u);
  refused({ EPS_EMBED_ENABLED: 'true', EPS_FRAME_ANCESTORS: 'http://kylon.test' }, /use https/u); // hosted: never http
  refused({ EPS_EMBED_ENABLED: 'true', EPS_FRAME_ANCESTORS: `${KYLON_TOP} ${KYLON_TOP}` }, /twice/u);
  refused({ EPS_EMBED_ENABLED: 'true', EPS_FRAME_ANCESTORS: 'https://a.example https://b.example https://c.example https://d.example https://e.example https://f.example https://g.example' }, /more than 6/u);
  refused({ ...ON, EPS_KYLON_WINDOW_ORIGINS: 'https://other.kylon.app' }, /not in EPS_FRAME_ANCESTORS/u);
  refused({ EPS_EMBED_ENABLED: 'true', EPS_FRAME_ANCESTORS: "'self'" }, /not an origin/u);
  // Local test pages only: http on loopback or .test, never in a hosted build.
  assert.deepEqual(readEmbedConfig({ EPS_EMBED_ENABLED: 'true', EPS_FRAME_ANCESTORS: 'http://top.kylon.test:4100 http://127.0.0.1:4101' }).frameAncestors, ['http://top.kylon.test:4100', 'http://127.0.0.1:4101']);
  assert.throws(() => parseExactOrigin('http://evil.example', true), /use https/u);
  assert.throws(() => parseExactOrigin('https://user:pass@app.kylon.io', false), /bare origin|credentials/u);
});

test('framing headers: Kylon may show Studio pages; sensitive addresses never framed; API not embeddable', () => {
  const on = securityHeaderRules(readEmbedConfig({ ...HOSTED, ...ON }));
  const off = securityHeaderRules(EMBED_DISABLED);
  for (const path of ['/', '/home', '/projects/abc/casting/def/slides', '/library', '/settings']) {
    const headers = headersForPath(path, on);
    assert.equal(headers['content-security-policy'], `frame-ancestors ${KYLON_TOP} ${WINDOW_DRAFT} ${WINDOW_LIVE}`, path);
    assert.equal(headers['x-frame-options'], undefined, path);
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal(headers['referrer-policy'], 'no-referrer');
    // Off: as before, no site at all.
    assert.equal(headersForPath(path, off)['content-security-policy'], "frame-ancestors 'none'");
    assert.equal(headersForPath(path, off)['x-frame-options'], 'DENY');
  }
  for (const path of ['/oauth/consent', '/invite', '/invite/tok', '/r/token', '/m/grant/versions/v/media/a', '/download/x', '/auth/frame', '/auth/frame/done',
    '/api/session', '/api/auth/frame/redeem', '/api/v1/projects', '/mcp', '/mcp/x', '/.well-known/oauth-protected-resource', '/dev/library-filters']) {
    for (const rules of [on, off]) {
      const headers = headersForPath(path, rules);
      assert.equal(headers['content-security-policy'], "frame-ancestors 'none'", path);
      assert.equal(headers['x-frame-options'], 'DENY', path);
    }
  }
  assert.equal(headersForPath('/api/v1/candidates/x/media', on)['cross-origin-resource-policy'], 'same-origin');
  assert.equal(headersForPath('/home', on)['cross-origin-resource-policy'], undefined);
  assert.ok(!JSON.stringify(on).includes('*.kylon'), 'never a wildcard');
  assert.ok(NEVER_FRAMED_SOURCES.includes('/oauth/:path*'));
  assert.equal(frameAncestorsDirective(EMBED_DISABLED), "frame-ancestors 'none'");
});

const KEY_A = { id: 'k1', key: randomBytes(32) }; const KEY_B = { id: 'k2', key: randomBytes(32) };
const b64 = (bytes: Buffer) => bytes.toString('base64url');

test('hand-over secrets: challenge, row key, sealed boxes bound to purpose/key/origin, key rotation', () => {
  const verifier = b64(randomBytes(32)); const challenge = challengeOf(verifier);
  assert.equal(challenge, createHash('sha256').update(verifier).digest('base64url'));
  assert.ok(isChallenge(challenge));
  assert.match(handoffKeyOf(challenge), /^[a-f0-9]{64}$/u);
  assert.throws(() => challengeOf('short'), DomainError);
  assert.throws(() => challengeOf(`${verifier.slice(0, 42)}B`), DomainError); // non-canonical padding bits
  const pair = newPkcePair();
  assert.equal(pair.verifier.length, 64); assert.equal(pair.challenge, createHash('sha256').update(pair.verifier).digest('base64url'));

  const key = handoffKeyOf(challenge); const origin = 'https://studio.example';
  const box = seal([KEY_A], 'secret-code', key, 'code', origin);
  assert.match(box, /^v1\.k1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/u);
  assert.ok(!box.includes('secret-code'));
  assert.equal(open([KEY_A], box, key, 'code', origin), 'secret-code');
  assert.throws(() => open([KEY_A], box, key, 'pkce', origin));
  assert.throws(() => open([KEY_A], box, handoffKeyOf(challengeOf(b64(randomBytes(32)))), 'code', origin));
  assert.throws(() => open([KEY_A], box, key, 'code', 'https://other.example'));
  assert.throws(() => open([KEY_B], box, key, 'code', origin), /KEY_UNKNOWN/u);
  const tampered = box.split('.'); tampered[3] = b64(Buffer.from(tampered[3], 'base64url').map(byte => byte ^ 1) as Buffer);
  assert.throws(() => open([KEY_A], tampered.join('.'), key, 'code', origin));
  // Rotation: the first key seals, every listed key opens.
  assert.equal(open([KEY_B, KEY_A], box, key, 'code', origin), 'secret-code');
  assert.match(seal([KEY_B, KEY_A], 'x', key, 'code', origin), /^v1\.k2\./u);
  const keys = parseHandoffKeys(`k2:${b64(KEY_B.key)}, k1:${b64(KEY_A.key)}`)!;
  assert.deepEqual(keys.map(entry => entry.id), ['k2', 'k1']);
  assert.equal(parseHandoffKeys(undefined), null);
  assert.throws(() => parseHandoffKeys('k1:short'), /EMBED_CONFIGURATION_INVALID/u);
  assert.throws(() => parseHandoffKeys(`k1:${b64(KEY_A.key)},k1:${b64(KEY_B.key)}`), /repeats/u);

  const authorize = new URL(frameAuthorizeUrl('https://central.example', origin, pair.challenge));
  assert.equal(authorize.pathname, '/auth/v1/authorize');
  assert.equal(authorize.searchParams.get('provider'), 'google');
  assert.equal(authorize.searchParams.get('redirect_to'), `${origin}/api/auth/callback`);
  assert.equal(authorize.searchParams.get('code_challenge'), pair.challenge);
  assert.equal(authorize.searchParams.get('code_challenge_method'), 's256');
});

test('code exchange: documented PKCE grant; failures never leak the provider body', async () => {
  let seen: { url: string; init: RequestInit } | null = null;
  const ok: typeof fetch = async (url, init) => { seen = { url: String(url), init: init! }; return Response.json({ access_token: 'a'.repeat(40), refresh_token: 'r'.repeat(12), user: {} }); };
  assert.deepEqual(await exchangePkceCode({ centralUrl: 'https://central.example', publishableKey: 'pk', code: 'c', verifier: 'v', fetch: ok }), { access_token: 'a'.repeat(40), refresh_token: 'r'.repeat(12) });
  assert.equal(seen!.url, 'https://central.example/auth/v1/token?grant_type=pkce');
  assert.equal((seen!.init.headers as Record<string, string>).apikey, 'pk');
  assert.deepEqual(JSON.parse(String(seen!.init.body)), { auth_code: 'c', code_verifier: 'v' });
  assert.equal(seen!.init.redirect, 'error');
  const failing = (status: number, body: unknown = { error: 'private provider detail' }): typeof fetch => async () => Response.json(body, { status });
  await assert.rejects(exchangePkceCode({ centralUrl: 'https://c.example', publishableKey: 'pk', code: 'c', verifier: 'v', fetch: failing(400) }),
    (error: DomainError) => error.code === 'FRAME_SIGNIN_FAILED' && error.status === 422 && !error.message.includes('private'));
  await assert.rejects(exchangePkceCode({ centralUrl: 'https://c.example', publishableKey: 'pk', code: 'c', verifier: 'v', fetch: failing(502) }), (error: DomainError) => error.code === 'DEPENDENCY_UNAVAILABLE');
  await assert.rejects(exchangePkceCode({ centralUrl: 'https://c.example', publishableKey: 'pk', code: 'c', verifier: 'v', fetch: failing(200, { access_token: '' }) }), (error: DomainError) => error.code === 'FRAME_SIGNIN_FAILED');
  await assert.rejects(exchangePkceCode({ centralUrl: 'https://c.example', publishableKey: 'pk', code: 'c', verifier: 'v', fetch: async () => { throw new Error('network'); } }), (error: DomainError) => error.code === 'DEPENDENCY_UNAVAILABLE');
});

test('window session rule: only Studio’s own page, or the window loading a Studio page', () => {
  const h = (values: Record<string, string>) => new Headers(values);
  assert.equal(embeddedSessionAllowed(h({ 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' })), true);
  assert.equal(embeddedSessionAllowed(h({ 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' })), true);
  assert.equal(embeddedSessionAllowed(h({ 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })), true);
  // Another app inside Kylon reading Studio data with the window's cookies: refused.
  assert.equal(embeddedSessionAllowed(h({ 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' })), false);
  assert.equal(embeddedSessionAllowed(h({ 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' })), false);
  assert.equal(embeddedSessionAllowed(h({ 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' })), false);
  assert.equal(embeddedSessionAllowed(h({})), false);
});

/* ---- HTTP handlers with an in-memory hand-over store that follows the migration's rules ---- */
const BASE = 'https://studio.example';
type Row = { state: 'pending' | 'ready' | 'failed' | 'consumed'; pkce: string; code: string | null; failure: 'cancelled' | 'provider_error' | null; expires: number };
function memoryStore(now: () => number) {
  const rows = new Map<string, Row>();
  const store: CentralFrameSignin = {
    async start(key, pkceBox) {
      if (rows.has(key)) throw new DomainError('FRAME_SIGNIN_CONFLICT', 'conflict', 409);
      rows.set(key, { state: 'pending', pkce: pkceBox, code: null, failure: null, expires: now() + 600_000 });
      return { state: 'pending', expires_at: new Date(now() + 600_000).toISOString() };
    },
    async deposit(key, outcome) {
      const row = rows.get(key);
      if (!row) throw new DomainError('FRAME_SIGNIN_UNKNOWN', 'unknown', 404);
      if (row.expires <= now()) throw new DomainError('FRAME_SIGNIN_EXPIRED', 'expired', 410);
      if (row.state !== 'pending') throw new DomainError('FRAME_SIGNIN_CONFLICT', 'conflict', 409);
      if ('codeBox' in outcome) { row.state = 'ready'; row.code = outcome.codeBox; } else { row.state = 'failed'; row.failure = outcome.failure; }
      row.expires = now() + 120_000;
      return { state: row.state as 'ready' | 'failed' };
    },
    async redeem(key): Promise<FrameSigninRedeem> {
      const row = rows.get(key);
      if (!row) return { state: 'unknown' };
      if (row.state === 'consumed') return { state: 'consumed' };
      if (row.expires <= now()) return { state: 'expired' };
      if (row.state === 'pending') return { state: 'pending', expires_at: new Date(row.expires).toISOString() };
      if (row.state === 'failed') return { state: 'failed', failure: row.failure! };
      const taken = { state: 'ready' as const, pkce_box: row.pkce, code_box: row.code! };
      row.state = 'consumed'; row.pkce = ''; row.code = null; // taken exactly once
      return taken;
    },
  };
  return { store, rows };
}
function harness(overrides: Partial<FrameSigninDeps['config']> = {}) {
  let clock = Date.parse('2026-12-23T10:00:00Z');
  const memory = memoryStore(() => clock);
  const exchanged: { code: string; verifier: string }[] = []; const established: unknown[] = []; const limited: string[] = [];
  const deps: FrameSigninDeps = {
    config: { enabled: true, baseUrl: BASE, centralUrl: 'https://central.example', publishableKey: 'pk', keys: [KEY_A], ...overrides },
    store: memory.store,
    limit(bucket) { limited.push(bucket); },
    async exchange(code, verifier) { exchanged.push({ code, verifier }); return { access_token: 'access', refresh_token: 'refresh' }; },
    async establish(tokens) { established.push(tokens); return { cookieBytes: 1234 }; },
  };
  return { deps, memory, exchanged, established, limited, advance: (ms: number) => { clock += ms; } };
}
const page = (path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) => new Request(`${BASE}${path}`, {
  method: init.method ?? 'POST', body: init.body === undefined ? undefined : JSON.stringify(init.body),
  headers: { host: 'studio.example', origin: BASE, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', ...init.headers },
});
const callback = (query: string, cookie: string | null) => new Request(`${BASE}/api/auth/callback?${query}`, { headers: cookie ? { cookie: `other=1; ${FRAME_LINK_COOKIE}=${cookie}` } : {} });
const window1 = () => { const verifier = b64(randomBytes(32)); return { verifier, challenge: challengeOf(verifier) }; };

test('window sign-in: start → Google → callback → redeem once; the pop-up never gets a session', async () => {
  const h = harness(); const w = window1();
  const started = await handleFrameStart(page('/api/auth/frame/start', { body: { challenge: w.challenge } }), h.deps);
  assert.equal(started.status, 200);
  const startBody = await started.json() as { data: { url: string } };
  const authorize = new URL(startBody.data.url);
  assert.equal(authorize.searchParams.get('redirect_to'), `${BASE}/api/auth/callback`);
  const link = started.headers.get('set-cookie')!;
  assert.match(link, new RegExp(`^${FRAME_LINK_COOKIE}=${w.challenge}; Path=/api/auth; HttpOnly; SameSite=Lax; Secure; Max-Age=600$`, 'u'));
  assert.equal(h.limited.at(-1), 'start');
  const row = h.memory.rows.get(handoffKeyOf(w.challenge))!;
  assert.equal(row.state, 'pending'); assert.ok(row.pkce.startsWith('v1.k1.'));

  // Before Google answers: pending.
  const waiting = await handleFrameRedeem(page('/api/auth/frame/redeem', { body: { verifier: w.verifier } }), h.deps);
  assert.equal(waiting.status, 202);
  assert.deepEqual((await waiting.json() as { data: unknown }).data, { status: 'pending', retry_after_ms: 1500 });

  const back = (await handleFrameCallback(callback('code=google-one-time-code', w.challenge), h.deps))!;
  assert.equal(back.status, 303);
  assert.equal(back.headers.get('location'), `${BASE}/auth/frame/done?outcome=ready`);
  assert.match(back.headers.get('set-cookie')!, new RegExp(`^${FRAME_LINK_COOKIE}=; .*Max-Age=0$`, 'u'));
  assert.ok(!back.headers.get('set-cookie')!.includes('auth-token'), 'the pop-up gets no session');
  assert.equal(row.state, 'ready'); assert.ok(!row.code!.includes('google-one-time-code'), 'the code is stored sealed');

  const done = await handleFrameRedeem(page('/api/auth/frame/redeem', { body: { verifier: w.verifier } }), h.deps);
  assert.equal(done.status, 200);
  assert.deepEqual((await done.json() as { data: unknown }).data, { status: 'signed_in', cookie_bytes: 1234 });
  assert.equal(h.exchanged.length, 1); assert.equal(h.exchanged[0].code, 'google-one-time-code');
  assert.equal(h.exchanged[0].verifier.length, 64, 'the server’s own PKCE verifier, never the window’s');
  assert.deepEqual(h.established, [{ access_token: 'access', refresh_token: 'refresh' }]);

  const again = await handleFrameRedeem(page('/api/auth/frame/redeem', { body: { verifier: w.verifier } }), h.deps);
  assert.equal(again.status, 409); assert.equal((await again.json() as { error: { code: string } }).error.code, 'FRAME_SIGNIN_USED');
  assert.equal(h.exchanged.length, 1);
});

test('window sign-in: parallel redeems take the result once', async () => {
  const h = harness(); const w = window1();
  await handleFrameStart(page('/api/auth/frame/start', { body: { challenge: w.challenge } }), h.deps);
  await handleFrameCallback(callback('code=abc', w.challenge), h.deps);
  const answers = await Promise.all(Array.from({ length: 5 }, () => handleFrameRedeem(page('/api/auth/frame/redeem', { body: { verifier: w.verifier } }), h.deps)));
  assert.deepEqual(answers.map(answer => answer.status).sort(), [200, 409, 409, 409, 409]);
  assert.equal(h.established.length, 1);
});

test('window sign-in: wrong verifier, cancel, provider error, expiry, unreadable boxes', async () => {
  const h = harness(); const w = window1();
  await handleFrameStart(page('/api/auth/frame/start', { body: { challenge: w.challenge } }), h.deps);
  await handleFrameCallback(callback('code=abc', w.challenge), h.deps);
  // Someone with only the challenge (or a guess) cannot take it.
  const other = await handleFrameRedeem(page('/api/auth/frame/redeem', { body: { verifier: window1().verifier } }), h.deps);
  assert.equal(other.status, 404);
  const asChallenge = await handleFrameRedeem(page('/api/auth/frame/redeem', { body: { verifier: w.challenge } }), h.deps);
  assert.equal(asChallenge.status, 404);
  for (const body of [{}, { verifier: 'x' }, { verifier: w.verifier, extra: 1 }, []]) {
    assert.equal((await handleFrameRedeem(page('/api/auth/frame/redeem', { body }), h.deps)).status, 400);
  }

  const cancelled = window1();
  await handleFrameStart(page('/api/auth/frame/start', { body: { challenge: cancelled.challenge } }), h.deps);
  const back = (await handleFrameCallback(callback('error=access_denied&error_description=private', cancelled.challenge), h.deps))!;
  assert.equal(back.headers.get('location'), `${BASE}/auth/frame/done?outcome=failed`);
  const cancelAnswer = await handleFrameRedeem(page('/api/auth/frame/redeem', { body: { verifier: cancelled.verifier } }), h.deps);
  assert.equal(cancelAnswer.status, 422);
  assert.deepEqual((await cancelAnswer.json() as { error: { code: string; details?: unknown } }).error.code, 'FRAME_SIGNIN_FAILED');

  const providerError = window1();
  await handleFrameStart(page('/api/auth/frame/start', { body: { challenge: providerError.challenge } }), h.deps);
  await handleFrameCallback(callback('error=server_error', providerError.challenge), h.deps);
  assert.equal(h.memory.rows.get(handoffKeyOf(providerError.challenge))!.failure, 'provider_error');
  // A strange code is never stored.
  const strange = window1();
  await handleFrameStart(page('/api/auth/frame/start', { body: { challenge: strange.challenge } }), h.deps);
  await handleFrameCallback(callback(`code=${encodeURIComponent('a b<script>')}`, strange.challenge), h.deps);
  assert.equal(h.memory.rows.get(handoffKeyOf(strange.challenge))!.state, 'failed');

  const slow = window1();
  await handleFrameStart(page('/api/auth/frame/start', { body: { challenge: slow.challenge } }), h.deps);
  h.advance(601_000);
  const late = (await handleFrameCallback(callback('code=abc', slow.challenge), h.deps))!;
  assert.equal(late.headers.get('location'), `${BASE}/auth/frame/done?outcome=failed`);
  assert.equal((await handleFrameRedeem(page('/api/auth/frame/redeem', { body: { verifier: slow.verifier } }), h.deps)).status, 410);

  // A box sealed with a key this server no longer has: refused, nothing exchanged.
  const rotated = window1(); const h2 = harness({ keys: [KEY_B] });
  await handleFrameStart(page('/api/auth/frame/start', { body: { challenge: rotated.challenge } }), harness().deps); // other server
  h2.memory.rows.set(handoffKeyOf(rotated.challenge), { state: 'ready', pkce: seal([KEY_A], 'v', handoffKeyOf(rotated.challenge), 'pkce', BASE), code: seal([KEY_A], 'c', handoffKeyOf(rotated.challenge), 'code', BASE), failure: null, expires: Date.parse('2026-12-23T10:01:00Z') });
  const unreadable = await handleFrameRedeem(page('/api/auth/frame/redeem', { body: { verifier: rotated.verifier } }), h2.deps);
  assert.equal(unreadable.status, 422); assert.equal(h2.exchanged.length, 0);
  // Boxes swapped between purposes are refused too.
  const swapped = window1(); const key = handoffKeyOf(swapped.challenge);
  h2.memory.rows.set(key, { state: 'ready', pkce: seal([KEY_B], 'c', key, 'code', BASE), code: seal([KEY_B], 'v', key, 'pkce', BASE), failure: null, expires: Date.parse('2026-12-23T10:01:00Z') });
  assert.equal((await handleFrameRedeem(page('/api/auth/frame/redeem', { body: { verifier: swapped.verifier } }), h2.deps)).status, 422);
});

test('window sign-in: only Studio’s own pages may start, redeem or probe', async () => {
  const h = harness(); const w = window1();
  const attempts: Request[] = [
    page('/api/auth/frame/start', { body: { challenge: w.challenge }, headers: { origin: 'https://evil.example' } }),
    page('/api/auth/frame/start', { body: { challenge: w.challenge }, headers: { origin: 'null' } }),
    page('/api/auth/frame/start', { body: { challenge: w.challenge }, headers: { 'sec-fetch-site': 'cross-site' } }),
    page('/api/auth/frame/start', { body: { challenge: w.challenge }, headers: { 'sec-fetch-site': 'same-site' } }),
    page('/api/auth/frame/start', { body: { challenge: w.challenge }, headers: { host: 'evil.example' } }),
    new Request(`${BASE}/api/auth/frame/start`, { method: 'POST', body: JSON.stringify({ challenge: w.challenge }), headers: { host: 'studio.example', 'sec-fetch-site': 'same-origin' } }),
  ];
  for (const request of attempts) assert.equal((await handleFrameStart(request, h.deps)).status, 403);
  assert.equal(h.memory.rows.size, 0);
  assert.equal((await handleFrameRedeem(page('/api/auth/frame/redeem', { body: { verifier: w.verifier }, headers: { 'sec-fetch-site': 'cross-site' } }), h.deps)).status, 403);
  // GET without Origin from Studio's page is fine; with another Origin it is not.
  assert.doesNotThrow(() => assertStudioPageRequest(new Request(`${BASE}/api/auth/frame/probe`, { headers: { host: 'studio.example', 'sec-fetch-site': 'same-origin' } }), BASE));
  assert.throws(() => assertStudioPageRequest(new Request(`${BASE}/api/auth/frame/probe`, { headers: { host: 'studio.example', origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' } }), BASE), DomainError);
  // A challenge started twice is refused (each sign-in has its own).
  assert.equal((await handleFrameStart(page('/api/auth/frame/start', { body: { challenge: w.challenge } }), h.deps)).status, 200);
  assert.equal((await handleFrameStart(page('/api/auth/frame/start', { body: { challenge: w.challenge } }), h.deps)).status, 409);
  for (const body of [{ challenge: 'x' }, { challenge: w.challenge, next: '/x' }, { verifier: w.verifier }]) {
    assert.equal((await handleFrameStart(page('/api/auth/frame/start', { body }), h.deps)).status, 400);
  }
});

test('window sign-in: switched off or not set up; normal sign-in callbacks are not touched', async () => {
  const w = window1();
  const off = harness({ enabled: false });
  const offAnswer = await handleFrameStart(page('/api/auth/frame/start', { body: { challenge: w.challenge } }), off.deps);
  assert.equal(offAnswer.status, 404); assert.equal((await offAnswer.json() as { error: { code: string } }).error.code, 'EMBED_NOT_ENABLED');
  const unset = harness({ keys: null });
  const unsetAnswer = await handleFrameRedeem(page('/api/auth/frame/redeem', { body: { verifier: w.verifier } }), unset.deps);
  assert.equal(unsetAnswer.status, 503); assert.equal((await unsetAnswer.json() as { error: { code: string } }).error.code, 'EMBED_NOT_CONFIGURED');
  assert.equal(handleFrameProbe(page('/api/auth/frame/probe'), off.deps).status, 404);
  // No link cookie: the normal callback runs.
  assert.equal(await handleFrameCallback(callback('code=abc', null), harness().deps), null);
  // A cleared link cookie whose Max-Age was dropped on the way (empty value) is no link: the normal callback runs.
  assert.equal(await handleFrameCallback(callback('code=abc', ''), harness().deps), null);
  assert.equal(await handleFrameCallback(new Request(`${BASE}/api/auth/callback?code=abc`, { headers: { cookie: `${FRAME_LINK_COOKIE}=` } }), harness().deps), null);
  // A link cookie while switched off: the pop-up is told it failed, the code is not used, the cookie is cleared.
  const answer = (await handleFrameCallback(callback('code=abc', w.challenge), off.deps))!;
  assert.equal(answer.headers.get('location'), `${BASE}/auth/frame/done?outcome=failed`);
  assert.match(answer.headers.get('set-cookie')!, /Max-Age=0/u);
  // A forged link cookie that is no challenge.
  const forged = (await handleFrameCallback(callback('code=abc', 'not-a-challenge'), harness().deps))!;
  assert.equal(forged.headers.get('location'), `${BASE}/auth/frame/done?outcome=failed`);
  assert.equal(linkCookie(null, false), `${FRAME_LINK_COOKIE}=; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=0`);
});

test('cookie check: a two-minute partitioned test cookie', async () => {
  const h = harness();
  const set = handleFrameProbe(page('/api/auth/frame/probe'), h.deps);
  assert.equal(set.headers.get('set-cookie'), 'eps-frame-probe=1; Path=/api/auth/frame/probe; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=120');
  const read = (cookie: string | null) => handleFrameProbe(new Request(`${BASE}/api/auth/frame/probe`, { headers: { host: 'studio.example', 'sec-fetch-site': 'same-origin', ...(cookie ? { cookie } : {}) } }), h.deps);
  assert.deepEqual((await read('eps-frame-probe=1').json() as { data: unknown }).data, { partitioned_cookies: true });
  assert.deepEqual((await read(null).json() as { data: unknown }).data, { partitioned_cookies: false });
});

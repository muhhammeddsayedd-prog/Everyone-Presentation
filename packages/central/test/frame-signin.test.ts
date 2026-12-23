import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DomainError } from '@eps/domain';
import { createAnonCentralClient, createCentralFrameSignin, createRequestServerClient, EMBEDDED_SESSION_COOKIE, isEmbeddedSessionCookie, sessionCookieOptions } from '../src/index.ts';

/* c23 (Studio inside Kylon): the window's own session cookies and the hand-over functions' client. Synthetic only. */
const principal = '10000000-0000-4000-8000-000000000001';
const config = { url: 'https://synthetic-supabase.example.invalid', publishableKey: 'sb_publishable_synthetic-test-public-key' };
const token = `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ sub: principal, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.synthetic-test-signature`;
const user = { id: principal, aud: 'authenticated', role: 'authenticated', email: 'synthetic@example.invalid', created_at: '2026-10-28T00:00:00Z', app_metadata: {}, user_metadata: {}, identities: [], is_anonymous: false };
const authFetch: typeof fetch = async input => {
  const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
  if (path === '/auth/v1/user') return Response.json(user);
  throw new Error(`Unexpected synthetic request ${path}`);
};
type Written = { name: string; value: string; options: Record<string, unknown> };
function jar(existing: { name: string; value: string }[] = []) {
  const written: Written[] = [];
  return { written, cookies: { getAll: () => existing, setAll: (cookies: Written[]) => { written.push(...cookies); } } };
}

test('cookie profiles: the normal tab is unchanged; the window gets its own partitioned cookies', () => {
  assert.deepEqual(sessionCookieOptions('standard', true), { path: '/', httpOnly: true, sameSite: 'lax', secure: true });
  assert.deepEqual(sessionCookieOptions('embedded', false), { name: EMBEDDED_SESSION_COOKIE, path: '/', httpOnly: true, sameSite: 'none', secure: true, partitioned: true });
  assert.equal(isEmbeddedSessionCookie('eps-frame-auth-token'), true);
  assert.equal(isEmbeddedSessionCookie('eps-frame-auth-token.0'), true);
  assert.equal(isEmbeddedSessionCookie('sb-synthetic-auth-token'), false);
  assert.equal(isEmbeddedSessionCookie('eps-frame-auth-tokenX'), false);
});

test('window session: setSession writes only eps-frame-auth-token cookies, SameSite=None; Secure; Partitioned', async () => {
  const window = jar();
  const client = createRequestServerClient({ ...config, cookieProfile: 'embedded', secureCookies: false, cookies: window.cookies }, { fetch: authFetch });
  const { error } = await client.auth.setSession({ access_token: token, refresh_token: 'synthetic-refresh' });
  assert.equal(error, null);
  assert.ok(window.written.length > 0);
  for (const cookie of window.written) {
    assert.ok(isEmbeddedSessionCookie(cookie.name), cookie.name);
    assert.equal(cookie.options.sameSite, 'none'); assert.equal(cookie.options.secure, true);
    assert.equal(cookie.options.partitioned, true); assert.equal(cookie.options.httpOnly, true);
  }
  // Sign-out deletes with the same attributes (a delete without Partitioned would not reach the cookie).
  const signedIn = window.written.filter(cookie => cookie.value).map(cookie => ({ name: cookie.name, value: cookie.value }));
  const out = jar(signedIn);
  const again = createRequestServerClient({ ...config, cookieProfile: 'embedded', secureCookies: false, cookies: out.cookies }, { fetch: async (input, init) => {
    const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
    if (path === '/auth/v1/logout') return new Response(null, { status: 204 });
    return authFetch(input, init);
  } });
  await again.auth.signOut({ scope: 'local' });
  const removed = out.written.filter(cookie => !cookie.value);
  assert.ok(removed.length > 0);
  for (const cookie of removed) { assert.ok(isEmbeddedSessionCookie(cookie.name)); assert.equal(cookie.options.partitioned, true); assert.equal(cookie.options.sameSite, 'none'); }
});

test('hand-over client: anon calls, strict inputs, refusals mapped, anything else unavailable', async () => {
  const calls: { name: string; body: Record<string, unknown>; auth: string | null }[] = [];
  let answer: (name: string) => Response = () => Response.json({ state: 'pending', expires_at: '2026-12-23T10:10:00Z' });
  const client = createAnonCentralClient(config, { fetch: async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const name = url.pathname.split('/').at(-1)!;
    calls.push({ name, body: JSON.parse(String(init?.body ?? '{}')), auth: new Headers(init?.headers).get('authorization') });
    return answer(name);
  } });
  const signin = createCentralFrameSignin(client);
  const key = 'a'.repeat(64); const box = `v1.k1.${'A'.repeat(16)}.${'B'.repeat(30)}.${'C'.repeat(22)}`;
  assert.deepEqual(await signin.start(key, box), { expires_at: '2026-12-23T10:10:00Z' });
  assert.deepEqual({ name: calls[0].name, body: calls[0].body }, { name: 'eps_frame_signin_start', body: { p_handoff_key: key, p_pkce_box: box } });
  assert.ok(calls[0].auth === null || calls[0].auth === `Bearer ${config.publishableKey}`, 'acts as nobody (anon)');
  await assert.rejects(signin.start('A'.repeat(64), box), (error: DomainError) => error.code === 'INVALID_REQUEST');
  await assert.rejects(signin.start(key, 'plain-text-code'), (error: DomainError) => error.code === 'INVALID_REQUEST');
  assert.equal(calls.length, 1, 'refused inputs never reach the database');

  answer = () => Response.json({ state: 'failed' });
  assert.deepEqual(await signin.deposit(key, { failure: 'cancelled' }), { state: 'failed' });
  assert.deepEqual(calls.at(-1)!.body, { p_handoff_key: key, p_code_box: null, p_failure: 'cancelled' });

  for (const [code, status] of [['FRAME_SIGNIN_BUSY', 429], ['FRAME_SIGNIN_CONFLICT', 409], ['FRAME_SIGNIN_UNKNOWN', 404], ['FRAME_SIGNIN_EXPIRED', 410]] as const) {
    answer = () => Response.json({ code: 'P0001', message: code, details: null, hint: null }, { status: 400 });
    await assert.rejects(signin.deposit(key, { codeBox: box }), (error: DomainError) => error.code === code && error.status === status);
  }
  answer = () => Response.json({ code: '42501', message: 'permission denied for table frame_signin_handoffs' }, { status: 403 });
  await assert.rejects(signin.redeem(key), (error: DomainError) => error.code === 'DEPENDENCY_UNAVAILABLE' && !error.message.includes('permission'));

  answer = () => Response.json({ state: 'ready', pkce_box: box, code_box: box });
  assert.deepEqual(await signin.redeem(key), { state: 'ready', pkce_box: box, code_box: box });
  answer = () => Response.json({ state: 'ready', pkce_box: 'tampered', code_box: box });
  await assert.rejects(signin.redeem(key), (error: DomainError) => error.code === 'DEPENDENCY_UNAVAILABLE');
  for (const state of ['consumed', 'expired', 'unknown'] as const) {
    answer = () => Response.json({ state });
    assert.deepEqual(await signin.redeem(key), { state });
  }
  answer = () => Response.json({ state: 'surprise' });
  await assert.rejects(signin.redeem(key), (error: DomainError) => error.code === 'DEPENDENCY_UNAVAILABLE');
});

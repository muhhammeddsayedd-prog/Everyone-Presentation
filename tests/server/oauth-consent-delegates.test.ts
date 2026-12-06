import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createOAuthConsentCoordinator } from '../../apps/web/lib/oauth-consent-coordinator.ts';
import { readConsentDelegates } from '../../apps/web/lib/oauth-consent-config.ts';

const own = 'https://everyone-presentation-pilot.vercel.app/mcp';
const ownClient = 'b5c75c25-bda1-41a4-a0bd-d4d139e26931';
const slides = 'https://everyone-presentation-slides.vercel.app/mcp';
const staging = 'https://everyone-presentation-staging.vercel.app/mcp';
const a = '11111111-1111-4111-8111-111111111111', b = '22222222-2222-4222-8222-222222222222';
const authorizationId = 'abcdefghijklmnopqrstuvwxyz234567';
const requestId = '40000000-0000-4000-8000-000000000001';

test('consent delegates parse clientId@https://host/mcp pairs and refuse anything else', () => {
  assert.deepEqual(readConsentDelegates(undefined, own, [ownClient]), []);
  assert.deepEqual(readConsentDelegates(' ', own, [ownClient]), []);
  assert.deepEqual(readConsentDelegates(`${a}@${slides}, ${b}@${staging}`, own, [ownClient]),
    [{ clientId: a, resource: slides }, { clientId: b, resource: staging }]);
  for (const bad of [`${a}@http://x.example/mcp`, `${a}@https://x.example/`, `${a}@https://x.example/mcp?q=1`, `nope@${slides}`,
    `${a}@${slides},${a}@${staging}`, `${a}@${slides},${b}@${slides}`, `${a}@${own}`, `${ownClient}@${slides}`, `${a}@${slides}@x`]) {
    assert.throws(() => readConsentDelegates(bad, own, [ownClient]), (error: { code?: string }) => error.code === 'MCP_AUTH_CONFIGURATION_REQUIRED', bad);
  }
});

function client(acceptedResource: string | null, calls: string[], transportFailure = false) {
  return { rpc(_name: string, args: { p_resource: string }) { return { abortSignal() {
    calls.push(args.p_resource);
    if (transportFailure) throw new Error('network');
    return Promise.resolve(args.p_resource === acceptedResource
      ? { data: { claim_id: null, state: 'consent_ready', binding: null }, error: null, status: 200 }
      : { data: null, error: { code: '22023', message: 'OAUTH_CONSENT_AUTHORIZATION_UNAVAILABLE' }, status: 400 });
  } }; } } as unknown as SupabaseClient;
}

test('consent tries this host first, then each delegated resource, and uses the one the database accepts', async () => {
  const calls: string[] = [];
  const coordinator = createOAuthConsentCoordinator(client(staging, calls), [own, slides, staging]);
  assert.equal((await coordinator.claim({ authorizationId, action: 'details', requestId }) as { state: string }).state, 'consent_ready');
  assert.deepEqual(calls, [own, slides, staging]);
});

test('consent stops at the first accepted resource and fails closed when none is accepted', async () => {
  const calls: string[] = [];
  await createOAuthConsentCoordinator(client(own, calls), [own, slides]).claim({ authorizationId, action: 'details', requestId });
  assert.deepEqual(calls, [own]);
  const refused: string[] = [];
  // Every resource answered "not consentable" on the first read: almost always a connector without the Client ID.
  await assert.rejects(createOAuthConsentCoordinator(client(null, refused), [own, slides]).claim({ authorizationId, action: 'details', requestId }),
    (error: { code?: string }) => error.code === 'OAUTH_AUTHORIZATION_NOT_CONSENTABLE');
  assert.deepEqual(refused, [own, slides]);
  // Not on approve/finish, and not for any other database answer: those stay the generic, retryable error.
  await assert.rejects(createOAuthConsentCoordinator(client(null, []), [own]).claim({ authorizationId, action: 'approve', requestId }),
    (error: { code?: string }) => error.code === 'OAUTH_AUTHORIZATION_UNAVAILABLE');
  const other = { rpc() { return { abortSignal() { return Promise.resolve({ data: null, error: { code: '28000', message: 'OAUTH_CONSENT_BROWSER_SESSION_REQUIRED' }, status: 401 }); } }; } } as unknown as SupabaseClient;
  await assert.rejects(createOAuthConsentCoordinator(other, [own, slides]).claim({ authorizationId, action: 'details', requestId }),
    (error: { code?: string }) => error.code === 'OAUTH_AUTHORIZATION_UNAVAILABLE');
});

test('a transport failure never moves on to another resource', async () => {
  const calls: string[] = [];
  await assert.rejects(createOAuthConsentCoordinator(client(slides, calls, true), [own, slides]).claim({ authorizationId, action: 'details', requestId }));
  assert.deepEqual(calls, [own]);
});

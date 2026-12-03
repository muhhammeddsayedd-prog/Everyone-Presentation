import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DomainError } from '../../domain/src/types.ts';
import { createBearerUserClient } from '../src/client.ts';
import { createCentralOnboarding } from '../src/onboarding.ts';

// Synthetic user and transport only.
const principal = 'c1200000-0000-4000-8000-0000000000a1';
const actor = { principal_id: principal };
const token = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: principal, role: 'authenticated' })).toString('base64url')}.synthetic`;
const code = (expected: string) => (error: unknown) => error instanceof DomainError && error.code === expected;
const fresh = { is_new: true, welcome_completed_at: null, checklist_dismissed_at: null, tours: {}, dismissed_tips: [], row_version: 0, updated_at: null };
const saved = { is_new: false, welcome_completed_at: '2026-12-03T09:03:56.974038+00:00', checklist_dismissed_at: null, tours: {}, dismissed_tips: [], row_version: 1, updated_at: '2026-12-03T09:03:56.974038+00:00' };

function fixture(reply: () => unknown) {
  const calls: { name: string; args: unknown; requestId: string | null; clientType: string | null }[] = [];
  const fetcher: typeof fetch = async (supplied, init) => {
    const url = new URL(typeof supplied === 'string' ? supplied : supplied instanceof URL ? supplied.href : supplied.url);
    if (url.pathname === '/auth/v1/user') return Response.json({ id: principal, role: 'authenticated', is_anonymous: false });
    const headers = new Headers(init?.headers);
    calls.push({ name: url.pathname.split('/').at(-1)!, args: JSON.parse(String(init?.body)), requestId: headers.get('X-EPS-Request-ID'), clientType: headers.get('X-EPS-Client-Type') });
    return Response.json(reply());
  };
  return { client: createBearerUserClient({ url: 'https://synthetic-onboarding.example.invalid', publishableKey: 'sb_publishable_synthetic-onboarding', accessToken: token }, { fetch: fetcher }), calls };
}

test('guide progress central facade: acting user only, stable idempotency, acknowledged revision', async () => {
  let reply: unknown = fresh;
  const { client, calls } = fixture(() => reply);
  const service = await createCentralOnboarding(client);
  assert.deepEqual(await service.getOnboarding(actor), fresh);
  reply = saved;
  assert.deepEqual(await service.updateOnboarding(actor, { row_version: 0, welcome_completed: true }, { idempotencyKey: 'synthetic-onboarding-key-0001', requestId: 'synthetic-request-1', clientType: 'mcp' }), saved);
  assert.deepEqual(calls, [
    { name: 'eps_get_onboarding', args: {}, requestId: null, clientType: null },
    { name: 'eps_update_onboarding', args: { p_input: { row_version: 0, welcome_completed: true }, p_idempotency_key: 'synthetic-onboarding-key-0001' }, requestId: 'synthetic-request-1', clientType: 'mcp' },
  ]);
  await assert.rejects(service.getOnboarding({ principal_id: 'someone-else' }), code('ACCESS_DENIED'));
  await assert.rejects(service.updateOnboarding(actor, { row_version: 0, welcome_completed: true }, {}), code('IDEMPOTENCY_KEY_REQUIRED'));
  await assert.rejects(service.updateOnboarding(actor, { row_version: 0 } as never, { idempotencyKey: 'synthetic-onboarding-key-0002' }), code('INVALID_REQUEST'));
  reply = { ...saved, row_version: 5 };
  await assert.rejects(service.updateOnboarding(actor, { row_version: 1, checklist_dismissed: true }, { idempotencyKey: 'synthetic-onboarding-key-0003' }), code('CENTRAL_RESPONSE_INVALID'));
  reply = { ...saved, provider_detail: 'must-not-leak' };
  await assert.rejects(service.getOnboarding(actor), code('CENTRAL_RESPONSE_INVALID'));
});

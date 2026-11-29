import assert from 'node:assert/strict';
import test from 'node:test';
import { DomainError, PROFILE_FIELD_KEYS } from '@eps/domain';
import { createBearerUserClient } from '../src/client.ts';
import { createCentralProfile } from '../src/profile.ts';

// Synthetic RPC responses over a fake transport; no network, database or provider.
const principal = '10000000-0000-4000-8000-000000000001', candidate = '20000000-0000-4000-8000-000000000001';
const staff = (value: unknown) => ({ source: 'staff', value, raw: null, as_of: null, evidence: null, set_by: principal, set_at: '2026-11-27T10:00:00.000+00:00' });
const parsed = { source: 'facts_parse', value: 173, raw: '173', as_of: null, evidence: { kind: 'facts', text: 'Height: 173' }, set_by: null, set_at: '2026-11-01T00:00:00+00:00' };
function profile(overrides: Record<string, unknown[]> = {}, version = 1) {
  return { candidate_id: candidate, row_version: version, registry_version: 'candidate-profile-fields.v1', fields: PROFILE_FIELD_KEYS.map(key => {
    const entries = overrides[key] ?? []; return { key, effective: entries[0] ?? null, entries };
  }) };
}
async function harness(responses: Record<string, unknown>) {
  const calls: { path: string; body: unknown }[] = [];
  const client = createBearerUserClient({ url: 'https://synthetic-profile.example.invalid', publishableKey: 'sb_publishable_synthetic', accessToken: 'synthetic-acting-token' }, { fetch: async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname === '/auth/v1/user') return Response.json({ id: principal, role: 'authenticated', aud: 'authenticated', is_anonymous: false });
    calls.push({ path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : null });
    return Response.json(responses[url.pathname.split('/').pop()!]);
  } });
  return { api: await createCentralProfile(client), calls };
}
const acting = { principal_id: principal } as never;
const code = (value: string) => (error: unknown) => error instanceof DomainError && error.code === value;

test('read and edit go through the caller\'s own RPCs with exact shapes', async () => {
  const h = await harness({ eps_get_candidate_profile: { data: profile({ height_cm: [parsed] }) },
    eps_update_candidate_profile: { data: profile({ height_cm: [staff(180), parsed], weight_kg: [staff(null)] }, 2), changed: true } });
  assert.equal((await h.api.getCandidateProfile(acting, candidate)).fields.find(field => field.key === 'height_cm')!.effective!.value, 173);
  const updated = await h.api.updateCandidateProfile(acting, candidate, { row_version: 1, changes: [{ key: 'height_cm', action: 'set', value: 180 }, { key: 'weight_kg', action: 'not_provided' }] },
    { idempotencyKey: 'profile-update-key-0001' });
  assert.equal(updated.row_version, 2);
  assert.deepEqual(h.calls[1].body, { p_candidate_id: candidate, p_input: { row_version: 1, changes: [{ key: 'height_cm', action: 'set', value: 180 }, { key: 'weight_kg', action: 'not_provided' }] },
    p_idempotency_key: 'profile-update-key-0001' });
});
test('invalid inputs are refused before any call; foreign actors and contract drift are refused', async () => {
  const h = await harness({ eps_get_candidate_profile: { data: profile({ height_cm: [{ ...parsed, value: 999 }] }) } });
  await assert.rejects(h.api.getCandidateProfile(acting, candidate), code('CENTRAL_RESPONSE_INVALID'));
  await assert.rejects(h.api.updateCandidateProfile(acting, candidate, { row_version: 1, changes: [{ key: 'height_cm', action: 'set', value: 999 }] }, { idempotencyKey: 'profile-update-key-0002' }), code('VALIDATION_FAILED'));
  await assert.rejects(h.api.updateCandidateProfile(acting, candidate, { row_version: 1, changes: [{ key: 'height_cm', action: 'clear' }] }), code('INVALID_REQUEST'));
  await assert.rejects(h.api.getCandidateProfile({ principal_id: candidate } as never, candidate), code('ACCESS_DENIED'));
  await assert.rejects(h.api.getCandidateProfile(acting, 'not-a-uuid'), code('INVALID_REQUEST'));
  assert.equal(h.calls.length, 1, 'only the first read reached the database');
  const drift = await harness({ eps_get_candidate_profile: { data: { ...profile(), fields: profile().fields.slice(1) } } });
  await assert.rejects(drift.api.getCandidateProfile(acting, candidate), code('CENTRAL_RESPONSE_INVALID'));
  const archiveNull = await harness({ eps_get_candidate_profile: { data: profile({ hair_length: [{ ...parsed, source: 'archive', value: null, evidence: { kind: 'archive', source_project: null, source_id: null } }] }) } });
  await assert.rejects(archiveNull.api.getCandidateProfile(acting, candidate), code('CENTRAL_RESPONSE_INVALID'), 'only staff may store Not provided');
});

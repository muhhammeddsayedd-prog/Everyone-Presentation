import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DomainError } from '../../domain/src/types.ts';
import { availabilityDates, availabilitySummary, isCalendarDate, parseProjectAvailabilitySet, projectAvailabilityListDto, projectAvailabilityResultDto,
  sharedAvailability } from '../../domain/src/project-availability.ts';
import { createBearerUserClient } from '../src/client.ts';
import { createCentralProjectAvailability } from '../src/project-availability.ts';

// Synthetic user, ids and transport only.
const principal = 'c6b00000-0000-4000-8000-0000000000a1';
const actor = { principal_id: principal };
const token = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: principal, role: 'authenticated' })).toString('base64url')}.synthetic`;
const code = (expected: string) => (error: unknown) => error instanceof DomainError && error.code === expected;
const ws = 'c6b00000-0000-4000-8000-00000000d001';
const f1 = 'c6b00000-0000-4000-8000-0000000000f1'; const f2 = 'c6b00000-0000-4000-8000-0000000000f2';
const item = (id: string, status = 'not_available', extra: Record<string, unknown> = {}) => ({ workspace_candidate_id: id, status, note: 'Asked for double fee',
  available_from: '2027-01-12', available_until: '2027-01-20', changed_by_name: 'Dana Producer', changed_at: '2026-12-08T10:00:00.000000Z', row_version: 1, ...extra });

function fixture(reply: () => { data?: unknown; error?: unknown; status?: number }) {
  const calls: { name: string; args: unknown; requestId: string | null; clientType: string | null }[] = [];
  const fetcher: typeof fetch = async (supplied, init) => {
    const url = new URL(typeof supplied === 'string' ? supplied : supplied instanceof URL ? supplied.href : supplied.url);
    if (url.pathname === '/auth/v1/user') return Response.json({ id: principal, role: 'authenticated', is_anonymous: false });
    const headers = new Headers(init?.headers);
    calls.push({ name: url.pathname.split('/').at(-1)!, args: JSON.parse(String(init?.body)), requestId: headers.get('X-EPS-Request-ID'), clientType: headers.get('X-EPS-Client-Type') });
    const { data, error, status } = reply();
    return error ? Response.json(error, { status: status ?? 400 }) : Response.json(data);
  };
  return { client: createBearerUserClient({ url: 'https://synthetic-availability.example.invalid', publishableKey: 'sb_publishable_synthetic-availability', accessToken: token }, { fetch: fetcher }), calls };
}

test('availability parser: 1–200 distinct people, status or null, absent fields kept, dates real and ordered', () => {
  assert.deepEqual(parseProjectAvailabilitySet({ workspace_candidate_ids: [f1], status: 'available' }), { workspace_candidate_ids: [f1], status: 'available' });
  assert.deepEqual(parseProjectAvailabilitySet({ workspace_candidate_ids: [f1, f2], status: null }), { workspace_candidate_ids: [f1, f2], status: null });
  assert.deepEqual(parseProjectAvailabilitySet({ workspace_candidate_ids: [f1], status: 'checking', note: '  Call the agent  ', available_from: '2027-01-12', available_until: null }),
    { workspace_candidate_ids: [f1], status: 'checking', note: 'Call the agent', available_from: '2027-01-12', available_until: null });
  assert.deepEqual(parseProjectAvailabilitySet({ workspace_candidate_ids: [f1], status: 'checking', note: '   ' }).note, null);
  for (const bad of [{ workspace_candidate_ids: [], status: 'available' }, { workspace_candidate_ids: [f1, f1], status: 'available' }, { workspace_candidate_ids: ['x'], status: 'available' },
    { workspace_candidate_ids: [f1], status: 'maybe' }, { workspace_candidate_ids: [f1] }, { workspace_candidate_ids: [f1], status: 'available', who: 'x' },
    { workspace_candidate_ids: [f1], status: 'available', available_from: '2027-02-30' }, { workspace_candidate_ids: [f1], status: 'available', available_from: '12/01/2027' },
    { workspace_candidate_ids: [f1], status: 'available', available_from: '2027-02-01', available_until: '2027-01-01' },
    { workspace_candidate_ids: [f1], status: 'available', note: 'x'.repeat(1001) }, { workspace_candidate_ids: Array.from({ length: 201 }, (_, n) => `c6b00000-0000-4000-8000-${String(n).padStart(12, '0')}`), status: 'available' }])
    assert.throws(() => parseProjectAvailabilitySet(bad), code('VALIDATION_FAILED'), JSON.stringify(bad).slice(0, 80));
  assert.equal(isCalendarDate('2028-02-29'), true); assert.equal(isCalendarDate('2027-02-29'), false);
});

test('availability answers are checked strictly against the request', () => {
  assert.equal(projectAvailabilityListDto({ workspace_id: ws, items: [item(f1)] }, ws).items[0].changed_by_name, 'Dana Producer');
  assert.throws(() => projectAvailabilityListDto({ workspace_id: ws, items: [item(f1), item(f1)] }, ws), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => projectAvailabilityListDto({ workspace_id: ws, items: [item(f1, 'maybe')] }, ws), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => projectAvailabilityListDto({ workspace_id: ws, items: [{ ...item(f1), extra: 1 }] }, ws), code('CENTRAL_RESPONSE_INVALID'));
  const input = parseProjectAvailabilitySet({ workspace_candidate_ids: [f1, f2], status: 'not_available' });
  const answer = { workspace_id: ws, status: 'not_available', people: [{ workspace_candidate_id: f1, availability: item(f1) }, { workspace_candidate_id: f2, availability: item(f2) }] };
  assert.equal(projectAvailabilityResultDto(answer, ws, input).people.length, 2);
  // A missing person, a different status, or a cleared row for a set: all contract breaks.
  assert.throws(() => projectAvailabilityResultDto({ ...answer, people: answer.people.slice(0, 1) }, ws, input), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => projectAvailabilityResultDto({ ...answer, people: [answer.people[0], { workspace_candidate_id: f2, availability: item(f2, 'available') }] }, ws, input), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => projectAvailabilityResultDto({ ...answer, people: [answer.people[0], { workspace_candidate_id: f2, availability: null }] }, ws, input), code('CENTRAL_RESPONSE_INVALID'));
  const cleared = parseProjectAvailabilitySet({ workspace_candidate_ids: [f1], status: null });
  assert.equal(projectAvailabilityResultDto({ workspace_id: ws, status: null, people: [{ workspace_candidate_id: f1, availability: null }] }, ws, cleared).people[0].availability, null);
});

test('availability wording matches what central SQL writes on client links', () => {
  assert.equal(availabilityDates('2027-01-12', '2027-01-20'), '12 Jan 2027 – 20 Jan 2027');
  assert.equal(availabilityDates('2027-01-12', '2027-01-12'), 'On 12 Jan 2027');
  assert.equal(availabilityDates('2027-01-12', null), 'From 12 Jan 2027');
  assert.equal(availabilityDates(null, '2027-01-20'), 'Until 20 Jan 2027');
  assert.equal(availabilityDates(null, null), null);
  assert.equal(availabilitySummary({ status: 'checking', available_from: null, available_until: null }), 'Checking');
  assert.equal(sharedAvailability([item(f1) as never, item(f2) as never]), 'not_available');
  assert.equal(sharedAvailability([item(f1) as never, null]), 'mixed');
  assert.equal(sharedAvailability([null, undefined]), null);
});

test('central availability: verified actor, Idempotency-Key, trace headers, strict answer, missing RPC = not available yet', async () => {
  let next: { data?: unknown; error?: unknown; status?: number } = { data: { workspace_id: ws, items: [item(f1)] } };
  const { client, calls } = fixture(() => next);
  const service = await createCentralProjectAvailability(client);
  const listed = await service.listProjectAvailability(actor, ws);
  assert.equal(listed.items.length, 1); assert.deepEqual(calls.at(-1), { name: 'eps_list_project_availability', args: { p_workspace_id: ws }, requestId: null, clientType: null });

  next = { data: { workspace_id: ws, status: 'available', people: [{ workspace_candidate_id: f1, availability: item(f1, 'available') }] } };
  const trace = { idempotencyKey: 'wpk-key-central-0001', requestId: 'req-wpk-1', clientType: 'mcp' as const };
  const result = await service.setProjectAvailability(actor, ws, { workspace_candidate_ids: [f1], status: 'available' }, trace);
  assert.equal(result.people[0].availability?.status, 'available');
  assert.deepEqual(calls.at(-1), { name: 'eps_set_project_availability', args: { p_workspace_id: ws, p_input: { workspace_candidate_ids: [f1], status: 'available' }, p_idempotency_key: 'wpk-key-central-0001' }, requestId: 'req-wpk-1', clientType: 'mcp' });
  await assert.rejects(service.setProjectAvailability(actor, ws, { workspace_candidate_ids: [f1], status: 'available' }, {}), code('IDEMPOTENCY_KEY_REQUIRED'));
  await assert.rejects(service.listProjectAvailability({ principal_id: 'c6b00000-0000-4000-8000-0000000000ff' }, ws), code('ACCESS_DENIED'));
  next = { data: { workspace_id: ws, status: 'checking', people: [{ workspace_candidate_id: f1, availability: item(f1, 'available') }] } };
  await assert.rejects(service.setProjectAvailability(actor, ws, { workspace_candidate_ids: [f1], status: 'checking' }, trace), code('CENTRAL_RESPONSE_INVALID'));
  next = { error: { code: 'PGRST202', message: 'Could not find the function' }, status: 404 };
  await assert.rejects(service.listProjectAvailability(actor, ws), (error: unknown) => error instanceof DomainError && error.code === 'FEATURE_NOT_IMPLEMENTED' && /Availability is not available yet/u.test(error.message));
});

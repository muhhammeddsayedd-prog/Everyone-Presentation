import test from 'node:test';
import assert from 'node:assert/strict';
import { DomainError } from '@eps/domain';
import { parseCandidateSearch } from '../../packages/domain/src/candidates.ts';
import { assertOperationInput } from './journey-contract.ts';
import type { JourneyContext, OperationCall } from '../../apps/web/lib/journey/context.ts';
import { ageInWords, findPeople, findPeopleQuery } from '../../apps/web/lib/journey/people.ts';
import { jobRetries, waitForJob } from '../../apps/web/lib/journey/jobs.ts';
import { handleJourneyRequest } from '../../apps/web/lib/journey-http.ts';

const W = 'workspace-1';
type Handler = (input: Record<string, unknown>) => unknown;
function fake(handlers: Record<string, Handler>) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const call: OperationCall = async (name, input = {}) => {
    calls.push({ name, input });
    assertOperationInput(name, input);
    const handler = handlers[name];
    if (!handler) throw new DomainError('CAPABILITY_REQUIRED', `not permitted: ${name}`, 403);
    const value = handler(input) as { data?: unknown; page?: unknown };
    return (value && typeof value === 'object' && 'data' in value ? value : { data: value, page: { next_cursor: null } }) as never;
  };
  const ctx: JourneyContext = { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() } };
  return { ctx, calls };
}
const row = (id: string, age: string | null, kind: string, span: [number, number] | null, minor = false) => ({ id, review_status: 'reviewed', tape_count: 1,
  facts: { name: `Person ${id}`, age_or_range: age, stated_gender: null, city: null, languages: [] }, age_kind: kind, age_span: span, possible_minor: minor });

// ---- Brief reading: "Attempt 3" was three stages each claimed once, not three tries ---------------------------------
const job = (extra: Record<string, unknown>) => ({ id: 'j1', workspace_id: W, kind: 'specs_extract', status: 'succeeded', stage: 'apply_specs', attempt: 3,
  progress_completed: null, progress_total: null, resource_id: 'spec', error: null, row_version: 9, ...extra });

test('jobRetries counts retries, not stage claims (live Breadfast brief: attempt 3, every stage tried once)', () => {
  assert.deepEqual(jobRetries({ kind: 'specs_extract', stage: 'apply_specs', attempt: 3, status: 'succeeded' }), { retries: 0, step: { number: 3, of: 3 } });
  assert.deepEqual(jobRetries({ kind: 'specs_extract', stage: 'extract_specs', attempt: 2, status: 'running' }).retries, 0);
  // The next stage is queued but not claimed yet.
  assert.equal(jobRetries({ kind: 'specs_extract', stage: 'extract_specs', attempt: 1, status: 'queued' }).retries, 0);
  // Live shapes with real retries: extract_specs tried 3 times (attempt 4, failed); prepare_document tried 3 times (attempt 5).
  assert.equal(jobRetries({ kind: 'specs_extract', stage: 'extract_specs', attempt: 4, status: 'failed' }).retries, 2);
  assert.equal(jobRetries({ kind: 'specs_extract', stage: 'apply_specs', attempt: 5, status: 'succeeded' }).retries, 2);
  assert.equal(jobRetries({ kind: 'candidate_scan', stage: 'apply_candidate', attempt: 5, status: 'succeeded' }).retries, 0);
  assert.equal(jobRetries({ kind: 'presentation_render', stage: 'publish_presentation', attempt: 4, status: 'succeeded' }).retries, 0);
  assert.equal(jobRetries({ kind: 'portrait_framing', stage: 'detect_subjects', attempt: 2, status: 'running' }).retries, 1);
  assert.deepEqual(jobRetries({ kind: 'unknown_kind', stage: null, attempt: 1, status: 'running' }), { retries: 0, step: null });
});

test('jobRetries reads stage_attempts when present and handles queued stages after an earlier retry', () => {
  const E = { code: 'DEPENDENCY_UNAVAILABLE', message: 'x', retryable: true };
  // With stage_attempts: every claim after a stage's first.
  assert.equal(jobRetries({ kind: 'specs_extract', stage: 'apply_specs', attempt: 3, status: 'succeeded', stage_attempts: { prepare_document: 1, extract_specs: 1, apply_specs: 1 } }).retries, 0);
  assert.equal(jobRetries({ kind: 'specs_extract', stage: 'apply_specs', attempt: 5, status: 'succeeded', stage_attempts: { prepare_document: 3, extract_specs: 1, apply_specs: 1 } }).retries, 2);
  // Next stage queued (not claimed) after prepare_document was retried once.
  assert.equal(jobRetries({ kind: 'specs_extract', stage: 'extract_specs', attempt: 2, status: 'queued', stage_attempts: { prepare_document: 2 } }).retries, 1);
  // extract_specs claimed once, failed, queued for its retry: one claim so far, no retry yet.
  assert.equal(jobRetries({ kind: 'specs_extract', stage: 'extract_specs', attempt: 2, status: 'queued', error: E, stage_attempts: { prepare_document: 1, extract_specs: 1 } }).retries, 0);
  assert.equal(jobRetries({ kind: 'specs_extract', stage: 'extract_specs', attempt: 4, status: 'failed', stage_attempts: { prepare_document: 1, extract_specs: 3 } }).retries, 2);
  // A malformed stage_attempts falls back to the attempt rule.
  assert.equal(jobRetries({ kind: 'specs_extract', stage: 'apply_specs', attempt: 3, status: 'succeeded', stage_attempts: { apply_specs: -1 } as Record<string, number> }).retries, 0);
  // Without stage_attempts: the same two queued cases from attempt alone.
  assert.equal(jobRetries({ kind: 'specs_extract', stage: 'extract_specs', attempt: 2, status: 'queued' }).retries, 1);
  assert.equal(jobRetries({ kind: 'specs_extract', stage: 'extract_specs', attempt: 2, status: 'queued', error: E }).retries, 0);
  assert.equal(jobRetries({ kind: 'specs_extract', stage: 'extract_specs', attempt: 3, status: 'queued', error: E }).retries, 1);
  assert.equal(jobRetries({ kind: 'specs_extract', stage: 'apply_specs', attempt: 3, status: 'queued' }).retries, 1);
  assert.equal(jobRetries({ kind: 'specs_extract', stage: 'apply_specs', attempt: 2, status: 'queued' }).retries, 0);
});

test('wait_for_job does not call a clean three-stage brief reading "Attempt 3"', async () => {
  const { ctx } = fake({ get_job: () => job({}), list_roles: () => [{ id: 'r1', name: 'Mother', archived: false, clarifications: [] }] });
  const done = await waitForJob(ctx, { job_id: 'j1', wait_seconds: 0 });
  assert.doesNotMatch(done.summary, /Attempt|Retried|again/u);
  assert.equal(done.job.retries, 0); assert.deepEqual(done.job.step, { number: 3, of: 3 }); assert.equal('attempt' in done.job, false);
  const running = await waitForJob(fake({ get_job: () => job({ status: 'running', stage: 'extract_specs', attempt: 2 }) }).ctx, { job_id: 'j1', wait_seconds: 0 });
  assert.equal(running.summary, 'Reading the brief: still running (extract specs).');
});

test('wait_for_job reports real retries with the previous error code', async () => {
  const retried = await waitForJob(fake({ get_job: () => job({ status: 'running', stage: 'extract_specs', attempt: 3,
    last_attempt_error: { code: 'DEPENDENCY_UNAVAILABLE', attempt: 2, at: '2026-12-07T10:00:00.000Z' } }) }).ctx, { job_id: 'j1', wait_seconds: 0 });
  assert.match(retried.summary, /Retried 1 time \(the previous try ended with DEPENDENCY_UNAVAILABLE\)\./u);
  // Waiting for its retry: the stage was claimed once and failed; it is queued again.
  const waiting = await waitForJob(fake({ get_job: () => job({ status: 'queued', stage: 'extract_specs', attempt: 2,
    error: { code: 'PROVIDER_RATE_LIMITED', message: 'x', retryable: true } }) }).ctx, { job_id: 'j1', wait_seconds: 0 });
  assert.match(waiting.summary, /Trying again \(the previous try ended with PROVIDER_RATE_LIMITED\)\./u);
  const failed = await waitForJob(fake({ get_job: () => job({ status: 'failed', stage: 'extract_specs', attempt: 4,
    error: { code: 'RETRY_EXHAUSTED', message: 'The bounded stage attempt budget is exhausted', retryable: false } }) }).ctx, { job_id: 'j1', wait_seconds: 0 });
  assert.match(failed.summary, /Retried 2 times\./u);
});

// ---- Library ages ----------------------------------------------------------------------------------------------------
test('ageInWords says how reliable an age is', () => {
  assert.equal(ageInWords({ age_kind: 'exact', age_span: [34, 34] }), '34 (exact)');
  assert.equal(ageInWords({ age_kind: 'range', age_span: [25, 34] }), '25–34 (range)');
  assert.equal(ageInWords({ age_kind: 'range', age_span: [65, 110] }), '65+ (range)');
  assert.equal(ageInWords({ age_kind: 'playing_age', age_span: [13, 24] }), '13–24 (playing age only)');
  assert.equal(ageInWords({ age_kind: 'unknown', age_span: null }), 'Not provided');
  assert.equal(ageInWords({}), 'Not provided');
});

test('findPeopleQuery passes age_or_range, exact_age_only and fits_role and always asks for age reliability', () => {
  assert.deepEqual(findPeopleQuery({ workspace_id: W }), { workspace_id: W, limit: 12, age_reliability: true });
  assert.deepEqual(findPeopleQuery({ workspace_id: W, role_id: 'r1', fits_role: false, age_or_range: ' 25-35 ', exact_age_only: true, limit: 99 }),
    { workspace_id: W, limit: 25, age_reliability: true, age_or_range: '25-35', exact_age_only: true, role_id: 'r1', show_all: true });
  assert.equal('exact_age_only' in findPeopleQuery({ workspace_id: W, exact_age_only: false }), false);
  assert.throws(() => findPeopleQuery({ workspace_id: W, age_or_range: '  ' }), { code: 'VALIDATION_FAILED' });
  // Every mapped query is a valid search_candidates input and a valid domain search.
  const query = findPeopleQuery({ workspace_id: W, age_or_range: '30', exact_age_only: true });
  assertOperationInput('search_candidates', query);
  assert.deepEqual(parseCandidateSearch({ ...query, workspace_id: '00000000-0000-4000-8000-000000000001' }).exact_age_only, true);
  assert.throws(() => parseCandidateSearch({ exact_age_only: 'yes' }));
});

test('find_people shows age reliability and possible minors in plain words', async () => {
  const { ctx, calls } = fake({ search_candidates: () => [row('a', '34', 'exact', [34, 34]), row('b', 'Age 25-34', 'range', [25, 34]),
    row('c', 'Teen 13-17, Age 18-24', 'range', [13, 24], true), row('d', null, 'unknown', null)] });
  const found = await findPeople(ctx, { workspace_id: W, age_or_range: '20-35' });
  assert.equal(calls[0].name, 'search_candidates'); assert.equal(calls[0].input.age_or_range, '20-35'); assert.equal(calls[0].input.age_reliability, true);
  const [a, b, c, d] = found.people as Record<string, unknown>[];
  assert.equal(a.age, '34 (exact)'); assert.equal(a.age_kind, 'exact'); assert.equal('age_as_given' in a, false); assert.equal('possible_minor' in a, false);
  assert.equal(b.age, '25–34 (range)'); assert.equal(b.age_as_given, 'Age 25-34');
  assert.equal(c.age, '13–24 (range)'); assert.equal(c.possible_minor, true);
  assert.equal(d.age, 'Not provided'); assert.equal(d.age_kind, 'unknown');
  assert.match(found.summary, /Ages: 1 exact, 3 only a range or unknown \(add exact_age_only to see only exact ages\)\./u);
  assert.match(found.summary, /1 is a possible minor \(their age may be under 18\): check the age and guardian consent before casting\./u);
  const exact = await findPeople(fake({ search_candidates: () => [row('a', '34', 'exact', [34, 34])] }).ctx, { workspace_id: W, exact_age_only: true });
  assert.match(exact.summary, /^1 person found with an exact age\. Ages: 1 exact, 0 only a range or unknown\.$/u);
});

test('journey route find_people takes age_or_range and exact_age_only', async () => {
  const { ctx, calls } = fake({ search_candidates: () => [] });
  const ok = await handleJourneyRequest(new Request(`http://x/api/v1/workspaces/${W}/people?age_or_range=30&exact_age_only=true`), ['workspaces', W, 'people'], ctx, 'r');
  assert.equal(ok.status, 200); assert.equal(calls[0].input.exact_age_only, true); assert.equal(calls[0].input.age_or_range, '30');
  const bad = await handleJourneyRequest(new Request(`http://x/api/v1/workspaces/${W}/people?exact_age_only=yes`), ['workspaces', W, 'people'], ctx, 'r');
  assert.equal(bad.status, 400);
});

// ---- Central parser: the age keys arrive together, only when asked -----------------------------------------------------
test('central search parser accepts the m67 age keys only whole and requires them when asked', async () => {
  const { createBearerUserClient } = await import('../../packages/central/src/client.ts');
  const { createCentralCandidates } = await import('../../packages/central/src/candidates.ts');
  const principal = '10000000-0000-4000-8000-000000000001';
  const base = { id: '20000000-0000-4000-8000-000000000001', facts: { name: null, casting_id: null, age_or_range: 'Age 25-34', stated_gender: null, height_measurements: null,
    languages: [], accents: [], skills_experience: null, city: null, previous_projects_roles: null, classification: null }, review_status: 'unreviewed', reviewed_at: null, reviewed_by: null,
    search_match: null, possible_duplicate: false, merged_into_candidate_id: null, archived: false, row_version: 1, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z',
    name_ar: null, talent_type: null, tape_count: 0, portrait_photo: null, portrait_frame_asset_id: null, processing: false, membership: null };
  let rows: Record<string, unknown>[] = []; let sent: Record<string, unknown> = {};
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname === '/auth/v1/user') return Response.json({ id: principal, role: 'authenticated', aud: 'authenticated', is_anonymous: false });
    sent = (JSON.parse(String(init?.body)) as { p_search: Record<string, unknown> }).p_search;
    return Response.json({ data: rows, page: { next_cursor: null } });
  };
  const sdk = createBearerUserClient({ url: 'https://synthetic-m67.example.invalid', publishableKey: 'sb_publishable_synthetic', accessToken: 'synthetic-user-token' }, { fetch: fetcher });
  const service = await createCentralCandidates(sdk);
  const actor = { principal_id: principal };
  rows = [{ ...base, age_kind: 'range', age_span: [25, 34], possible_minor: false }];
  const asked = await service.searchCandidates(actor, { age_reliability: true });
  assert.equal(sent.age_reliability, true); assert.equal(asked.data[0].age_kind, 'range'); assert.deepEqual(asked.data[0].age_span, [25, 34]);
  rows = [{ ...base }];
  assert.equal((await service.searchCandidates(actor, {})).data[0].age_kind, undefined);
  await assert.rejects(service.searchCandidates(actor, { age_reliability: true }));
  // A bad span (future date of birth, aged past 130, youngest above oldest, wrong shape) is downgraded to unknown for that
  // row only; the rest of the page is kept.
  const good = { ...base, id: '20000000-0000-4000-8000-000000000002', age_kind: 'exact', age_span: [34, 34], possible_minor: false };
  for (const odd of [{ age_kind: 'exact', age_span: [-1, -1], possible_minor: true }, { age_kind: 'range', age_span: [100, 140], possible_minor: false },
    { age_kind: 'range', age_span: [40, 30], possible_minor: false }, { age_kind: 'range', age_span: null, possible_minor: false },
    { age_kind: 'playing_age', age_span: [12.5, 20], possible_minor: true }, { age_kind: 'unknown', age_span: [1, 2], possible_minor: true }]) {
    rows = [{ ...base, ...odd }, good];
    const page = await service.searchCandidates(actor, { age_reliability: true });
    assert.equal(page.data.length, 2, JSON.stringify(odd));
    assert.deepEqual([page.data[0].age_kind, page.data[0].age_span, page.data[0].possible_minor], ['unknown', null, false], JSON.stringify(odd));
    assert.deepEqual(page.data[1].age_span, [34, 34]);
    // exact_age_only does not fail the page over such a row either.
    assert.equal((await service.searchCandidates(actor, { exact_age_only: true })).data.length, 2);
  }
  // A broken shape is still a contract failure.
  for (const broken of [{ age_kind: 'range' }, { age_kind: 'guess', age_span: null, possible_minor: false }, { age_kind: 'range', age_span: [25, 34], possible_minor: 'no' }]) {
    rows = [{ ...base, ...broken }];
    await assert.rejects(service.searchCandidates(actor, {}), JSON.stringify(broken));
  }
});

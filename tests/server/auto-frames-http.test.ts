import test from 'node:test';
import assert from 'node:assert/strict';
import { DomainError } from '@eps/domain';
import { handleCandidatesRequest, isCandidatesRoute, type CandidatesOperations } from '../../apps/web/lib/candidates-http.ts';
import { parseAutoFramesResult } from '../../packages/central/src/auto-frames.ts';
import { autoFramesPercent } from '../../apps/web/components/auto-frames/useAutoFrames.ts';
import { validateContract } from '../../apps/web/lib/validation.ts';
import type { AutoFramesItem } from '../../packages/domain/src/auto-frames.ts';

/* Package J: POST /api/v1/candidates/{id}/auto-frames, its central answer, and the auto job outcome. */
const actor = { principal_id: 'verified-current-user' };
const context = { requestId: 'auto-frames-http-test', clientType: 'browser' as const };
const person = '7f3f0000-0000-4000-8000-000000000001'; const tape = '7f5f0000-0000-4000-8000-000000000001'; const job = '7f6f0000-0000-4000-8000-000000000009';
const request = (path: string, method = 'POST') => new Request('http://127.0.0.1/api/v1/' + path, { method });
const item = (patch: Record<string, unknown> = {}) => ({ candidate_media_id: tape, status: 'queued', created: true, job_id: job, progress_completed: 0, progress_total: null, ...patch }) as AutoFramesItem;

test('the route passes the verified actor and person, with no body, and answers 200', async () => {
  const calls: unknown[][] = []; const service = { requestAutoFrames: async (...args: unknown[]) => { calls.push(args); return { candidate_id: person, items: [item()] }; } } as unknown as CandidatesOperations;
  const path = ['candidates', person, 'auto-frames'];
  assert.equal(isCandidatesRoute(path), true);
  const response = await handleCandidatesRequest(request(path.join('/')), path, actor, service, context);
  assert.equal(response.status, 200); assert.deepEqual(calls, [[actor, person, context]]);
  const body = await response.json() as { data: unknown };
  assert.deepEqual(body.data, { candidate_id: person, items: [item()] });
  await assert.rejects(handleCandidatesRequest(request(path.join('/') + '?principal_id=other'), path, actor, service, context), DomainError);
  await assert.rejects(handleCandidatesRequest(request(path.join('/'), 'GET'), path, actor, service, context), DomainError);
  assert.equal(calls.length, 1);
});

test('the central answer is checked: shape, statuses, job id only with a status, never a started job without its id', () => {
  assert.deepEqual(parseAutoFramesResult({ candidate_id: person, items: [item(), item({ status: 'running', created: false, job_id: null, progress_completed: 1, progress_total: 4 })] }, person).items.length, 2);
  for (const bad of [
    { candidate_id: person, items: [item({ status: 'done' })] },
    { candidate_id: person, items: [item({ job_id: null })] },
    { candidate_id: person, items: [item({ progress_completed: 5, progress_total: 4 })] },
    { candidate_id: person, items: [{ ...item(), url: 'https://example.invalid' }] },
    { candidate_id: 'someone-else', items: [] },
    { candidate_id: person, items: Array.from({ length: 6 }, () => item({ created: false, job_id: null })) },
  ]) assert.throws(() => parseAutoFramesResult(bad, person), { code: 'CENTRAL_RESPONSE_INVALID' });
});

test('the published response contract accepts the answer and frames carry the auto flag', () => {
  const answer = { request_id: 'r', data: { candidate_id: person, items: [item(), item({ status: 'not_started', created: false, job_id: null })] } };
  assert.doesNotThrow(() => validateContract('AutoFramesResult', answer.data));
  assert.throws(() => validateContract('AutoFramesResult', { ...answer.data, items: [item({ status: 'done' })] }));
  assert.doesNotThrow(() => validateContract('Frame', { asset_id: job, source_asset_id: tape, timestamp_ms: 1000, width: 853, height: 480, quality_flags: [], auto: true }));
  assert.doesNotThrow(() => validateContract('FrameExtractionOutcome', { requested_count: 32, extracted_count: 9, unavailable_timestamps_ms: [], warnings: [], auto: true }));
});

test('progress for the status line averages the tapes that can be measured', () => {
  assert.equal(autoFramesPercent([item(), item({ status: 'running', progress_completed: 1, progress_total: 4 })]), 25);
  assert.equal(autoFramesPercent([item()]), null);
  assert.equal(autoFramesPercent([item({ status: 'succeeded', progress_completed: 4, progress_total: 4 })]), null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { DomainError } from '@eps/domain';
import { createCentralStudio, createBearerUserClient } from '../src/index.ts';

// c19 (m86): eps_workspace_job_counts through the central studio: one actor-scoped call, examples checked by the job
// contract, and a database without m86 answers FEATURE_NOT_IMPLEMENTED (project_status then falls back to list_jobs).
const id = (n: number) => `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`;
const job = (n: number, extra: Record<string, unknown> = {}) => ({ id: id(n), workspace_id: id(1), kind: 'frame_extract', status: 'queued', stage: 'extract_frames', attempt: 0,
  progress_completed: 0, progress_total: null, batch_id: null, input_asset_id: null, resource_id: id(n + 100), error: null, created_at: '2026-12-16T10:00:00Z',
  updated_at: '2026-12-16T10:00:00Z', row_version: 1, ...extra });
const counts = () => ({ workspace_id: id(1), total: 6001, counts: [{ kind: 'frame_extract', state: 'queued', count: 6000 }, { kind: 'candidate_scan', state: 'running', count: 1 }],
  examples: [job(10, { kind: 'candidate_scan', status: 'running', stage: 'extract_candidate' }), job(11)] });

async function fixture() {
  let result: unknown = counts(), status = 200;
  const requests: { path: string; input: unknown }[] = [];
  const actor = { principal_id: id(9) };
  const client = createBearerUserClient({ url: 'https://jobcounts.synthetic.invalid', publishableKey: 'sb_publishable_synthetic_counts', accessToken: 'synthetic-counts-user' }, {
    fetch: async (input, init) => {
      const request = new Request(input, init), path = new URL(request.url).pathname;
      if (path === '/auth/v1/user') return Response.json({ id: actor.principal_id, role: 'authenticated', aud: 'authenticated', is_anonymous: false });
      requests.push({ path, input: await request.json() });
      return Response.json(result, { status });
    },
  });
  return { actor, studio: await createCentralStudio(client), requests, response(value: unknown, code = 200) { result = value; status = code; } };
}

test('job counts: one call to eps_workspace_job_counts, parsed, examples as job DTOs', async () => {
  const h = await fixture();
  assert.deepEqual(await h.studio.getWorkspaceJobCounts(h.actor, id(1)), counts());
  assert.deepEqual(h.requests, [{ path: '/rest/v1/rpc/eps_workspace_job_counts', input: { p_workspace_id: id(1) } }]);
});

test('job counts: another workspace, sums that do not add up and malformed examples are refused', async () => {
  const h = await fixture();
  for (const value of [{ ...counts(), workspace_id: id(2) }, { ...counts(), total: 1 }, { ...counts(), examples: [{ ...job(12), kind: 'unknown_kind' }] },
    { ...counts(), examples: [{ ...job(12), secret: 'x' }] }]) {
    h.response(value);
    await assert.rejects(() => h.studio.getWorkspaceJobCounts(h.actor, id(1)), (error: unknown) => error instanceof DomainError && error.code === 'CENTRAL_RESPONSE_INVALID');
  }
});

test('job counts: a database without m86 answers FEATURE_NOT_IMPLEMENTED (501), not a retryable outage', async () => {
  const h = await fixture();
  h.response({ code: 'PGRST202', message: 'Could not find the function public.eps_workspace_job_counts(p_workspace_id) in the schema cache' }, 404);
  await assert.rejects(() => h.studio.getWorkspaceJobCounts(h.actor, id(1)), (error: unknown) => error instanceof DomainError && error.code === 'FEATURE_NOT_IMPLEMENTED'
    && error.status === 501 && /20261217100000 \(m86\)/u.test(error.message));
});

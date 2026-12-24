import test from 'node:test';
import assert from 'node:assert/strict';
import { DomainError } from '@eps/domain';
import { handlePackageRequest, packagePresentation } from '../../apps/web/lib/package-http.ts';
import { QUEUE_PATIENCE_MS, ServiceWaitError, waitForJob } from '../../apps/web/components/slide-editor/DownloadDialog.tsx';
import type { ExportAttemptUpdate, PresentationOperations } from '../../packages/domain/src/presentation-types.ts';
import type { ReviewOperations } from '../../packages/domain/src/review-types.ts';

/** c15 downloads audit: PowerPoint/Keynote readiness, follow-the-render rounds, browser export attempts, queue patience. */
const series = '11111111-1111-4111-8111-111111111111', workspace = '22222222-2222-4222-8222-222222222222', version = '33333333-3333-4333-8333-333333333333';
const attemptId = '44444444-4444-4444-8444-444444444444';
const actor = { principal_id: 'p-1' }; const metadata = { idempotencyKey: 'download-pptx-0000000001', requestId: 'r-1', clientType: 'browser' as const };
const measured = { status: 'measured', input_fingerprint: 'f'.repeat(64), overflows: [] as unknown[], measured_at: null, error_code: null };

function deps(options: { status?: string; issues?: { code: string; severity: string; message: string; entity_id: string | null }[]; attempts?: 'ok' | 'down' | 'none'; generateError?: Error } = {}) {
  const calls: string[] = []; const updates: ExportAttemptUpdate[] = []; let stageMs: Record<string, number> = {};
  const review = { async getPresentationSeries() { calls.push('series'); return { id: series, workspace_id: workspace }; },
    async getWorkspaceReview() { calls.push('review'); return { input_fingerprint: 'f'.repeat(64), draft_revision: 7, issues: options.issues ?? [], fit: measured }; },
    async requestWorkspaceReviewFit() { calls.push('fit'); return { job_id: 'fit-job' }; } } as unknown as ReviewOperations;
  const row = () => ({ id: attemptId, series_id: series, stage: 'started', status: 'running', started_at: '2026-12-10T10:00:00Z', stage_ms: { ...stageMs } });
  const attempts = options.attempts === 'none' ? {} : {
    async startExportAttempt(_a: unknown, id: string, input: { format: string; client_type?: string }) { if (options.attempts === 'down') throw new Error('down'); calls.push(`start:${id}:${input.format}:${input.client_type}`); return row(); },
    async updateExportAttempt(_a: unknown, id: string, input: ExportAttemptUpdate) { if (options.attempts === 'down') throw new Error('down'); assert.equal(id, attemptId); updates.push(input); if (input.stage_ms) stageMs = { ...stageMs, ...input.stage_ms }; return row(); },
  };
  const presentation = { ...attempts,
    async generateVersion() { if (options.generateError) throw options.generateError; calls.push('generate'); return { job_id: 'render-job', resource_id: version }; },
    async getVersion() { calls.push('version'); return { id: version, series_id: series, version_no: 3, status: options.status ?? 'ready', failure_code: options.status === 'failed' ? 'PDF_INVALID' : null, generation_job_id: 'render-job',
      created_at: '2026-12-05T10:00:00Z', render_context: { cover: { project_name: 'Summer Campaign', output_type: 'selection' } } }; },
    async downloadVersionPdf() { calls.push('signed'); return { version_id: version, download_url: 'https://storage.example/x?token=t', expires_at: '2026-12-05T10:01:30Z', filename: 'x.pdf', size_bytes: 1234, sha256: 'a'.repeat(64) }; },
  } as unknown as PresentationOperations;
  return { calls, updates, deps: { review, presentation, workspaceRowVersion: async () => 12 } };
}
const post = (body: unknown) => new Request(`https://studio.example/api/v1/presentation-series/${series}/packages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const route = ['presentation-series', series, 'packages'];
async function call(body: unknown, d: ReturnType<typeof deps>) {
  const response = await handlePackageRequest(post(body), route, actor, d.deps, metadata);
  return (await response.json() as { data: Record<string, unknown> & { download: Record<string, unknown> | null } }).data;
}

test('PowerPoint and Keynote are ready while the PDF still renders; the PDF waits for its render; a failed version stays failed', async () => {
  for (const status of ['queued', 'rendering'] as const) {
    for (const format of ['pptx', 'keynote'] as const) {
      const result = await packagePresentation(actor, series, { format }, deps({ status }).deps, metadata);
      assert.equal(result.state, 'ready', `${format} ${status}`); assert.equal(result.version_id, version); assert.equal(result.job_id, 'render-job');
      assert.equal(result.download?.content_url, `/api/v1/versions/${version}/pptx/content${format === 'keynote' ? '?variant=keynote' : ''}`);
      assert.equal(result.download?.download_url, undefined, 'no Storage link: the deck is built in the app');
    }
    const pdf = await packagePresentation(actor, series, { format: 'pdf' }, deps({ status }).deps, metadata);
    assert.equal(pdf.state, 'rendering'); assert.equal(pdf.download, null);
  }
  const failed = await packagePresentation(actor, series, { format: 'pptx' }, deps({ status: 'failed' }).deps, metadata);
  assert.equal(failed.state, 'failed'); assert.equal(failed.blocking[0].code, 'PDF_INVALID');
});

test('a ready PDF answer carries the Storage link with its hash and size, so the browser can download it directly and check it', async () => {
  const result = await packagePresentation(actor, series, { format: 'pdf' }, deps().deps, metadata);
  assert.equal(result.state, 'ready'); assert.equal(result.download?.download_url, 'https://storage.example/x?token=t');
  assert.equal(result.download?.sha256, 'a'.repeat(64)); assert.equal(result.download?.size_bytes, 1234);
});

test('follow_version_id: a later round only reads that version (no second review or generation); bad ids are refused', async () => {
  const d = deps({ status: 'rendering' });
  const result = await packagePresentation(actor, series, { format: 'pdf', follow_version_id: version }, d.deps, metadata);
  assert.equal(result.state, 'rendering'); assert.deepEqual(d.calls, ['version']);
  for (const body of [{ format: 'pdf', follow_version_id: 'nope' }, { format: 'pdf', attempt_id: 7 }, { format: 'pdf', other: true }]) {
    await assert.rejects(packagePresentation(actor, series, body, deps().deps, metadata), { code: 'VALIDATION_FAILED' });
  }
});

test('the Download dialog route records one export attempt per download across its rounds', async () => {
  const first = deps({ status: 'rendering' });
  const round1 = await call({ format: 'pdf' }, first);
  assert.equal(round1.state, 'rendering'); assert.equal(round1.attempt_id, attemptId);
  assert.ok(first.calls.includes(`start:${series}:pdf:browser`), 'started as a browser attempt');
  assert.equal(first.updates.at(-1)?.stage, 'rendering'); assert.equal(first.updates.at(-1)?.status, 'running'); assert.equal(first.updates.at(-1)?.version_id, version);
  assert.equal(first.updates.at(-1)?.stage_ms?.rounds, 1); assert.ok('review_ms' in (first.updates.at(-1)?.stage_ms ?? {}));
  // Round 2 sends the attempt and the version back: no new attempt, the record follows to ready, rounds add up.
  const second = deps({ status: 'ready' });
  const round2 = await call({ format: 'pdf', attempt_id: attemptId, follow_version_id: version }, second);
  assert.equal(round2.state, 'ready'); assert.equal(round2.attempt_id, attemptId);
  assert.equal(second.calls.some(entry => entry.startsWith('start:')), false); assert.equal(second.calls.includes('review'), false);
  assert.deepEqual({ stage: second.updates.at(-1)?.stage, status: second.updates.at(-1)?.status }, { stage: 'finished', status: 'ready' });
  // Blocked: the reason is recorded.
  const blocked = deps({ issues: [{ code: 'MEDIA_UNAVAILABLE', severity: 'blocking', message: 'A video is missing.', entity_id: null }] });
  assert.equal((await call({ format: 'pptx' }, blocked)).state, 'blocked');
  assert.deepEqual({ status: blocked.updates.at(-1)?.status, code: blocked.updates.at(-1)?.error_code, detail: blocked.updates.at(-1)?.error_detail }, { status: 'blocked', code: 'MEDIA_UNAVAILABLE', detail: 'A video is missing.' });
});

test('a thrown error is recorded as failed and still answered as before; a recording outage never stops a download', async () => {
  const busy = deps({ generateError: new DomainError('DEPENDENCY_UNAVAILABLE', 'Central presentation processing is unavailable (database code 57014).', 503, { database_code: '57014' }, true) });
  await assert.rejects(call({ format: 'pdf' }, busy), { code: 'DEPENDENCY_UNAVAILABLE' });
  assert.equal(busy.updates.at(-1)?.status, 'failed'); assert.equal(busy.updates.at(-1)?.error_code, 'DEPENDENCY_UNAVAILABLE');
  const odd = deps({ generateError: new Error('secret internal text') });
  await assert.rejects(call({ format: 'pdf' }, odd));
  assert.equal(odd.updates.at(-1)?.error_code, 'EXPORT_FAILED'); assert.equal(odd.updates.at(-1)?.error_detail, 'An unexpected error stopped the export.');
  const down = await call({ format: 'pptx' }, deps({ attempts: 'down', status: 'rendering' }));
  assert.equal(down.state, 'ready'); assert.equal(down.attempt_id, null);
  const none = await call({ format: 'pptx' }, deps({ attempts: 'none' }));
  assert.equal(none.state, 'ready'); assert.equal(none.attempt_id, null);
});

test('queue patience: 3 minutes for a job nobody claimed; a claimed job (attempt > 0) is never reported as a stopped service', async () => {
  assert.equal(QUEUE_PATIENCE_MS, 180_000);
  const clock = { now: 0 }; const sleep = async (ms: number) => { clock.now += ms; };
  const labels: string[] = [];
  await assert.rejects(waitForJob('j', new AbortController().signal, label => labels.push(label), { read: async () => ({ id: 'j', status: 'queued', attempt: 0 }), sleep, now: () => clock.now }),
    (error: unknown) => error instanceof ServiceWaitError);
  assert.ok(clock.now >= 180_000 && clock.now < 182_000, `gave up after ${clock.now} ms`); assert.ok(labels.includes('Waiting for the rendering service to start…'));
  // Waiting between steps (queued again, attempt 1) is a running render: it is followed to the end.
  clock.now = 0; let reads = 0;
  const job = await waitForJob('j', new AbortController().signal, () => undefined, { read: async () => (++reads > 150 ? { id: 'j', status: 'succeeded', attempt: 1 } : { id: 'j', status: 'queued', attempt: 1 }), sleep, now: () => clock.now });
  assert.equal(job.status, 'succeeded'); assert.ok(clock.now > QUEUE_PATIENCE_MS);
});

// c22: a layout check whose slides changed while it measured ends at waiting_for_input; the dialog used to wait ~13 minutes on it.
test('waitForJob ends on waiting_for_input instead of polling a job that will not move again', async () => {
  let reads = 0;
  const job = await waitForJob('j', new AbortController().signal, () => undefined, { read: async () => (++reads > 2 ? { id: 'j', status: 'waiting_for_input', attempt: 1, error_code: 'INPUT_CHANGED' } : { id: 'j', status: 'running', attempt: 1 }), sleep: async () => undefined });
  assert.equal(job.status, 'waiting_for_input'); assert.equal(reads, 3);
});

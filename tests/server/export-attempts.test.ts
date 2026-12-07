// Cycle 14 (Breadfast): every export call leaves a record, render rounds do not review again, PPTX reads one version.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DomainError, type ExportAttempt, type ExportAttemptUpdate, type PresentationOperations, type PresentationVersion } from '@eps/domain';
import type { JourneyContext, OperationCall, PackageState } from '../../apps/web/lib/journey/context.ts';
import { checkExport, exportPresentation, recentExportAttempts } from '../../apps/web/lib/journey/export.ts';
import { packagePresentation } from '../../apps/web/lib/package-http.ts';
import { PPTX_IMAGE_READS, versionPptx } from '../../apps/web/lib/presentation-pptx.ts';
import { requestDeadlineMs } from '../../packages/central/src/client.ts';
import type { ReviewOperations } from '../../packages/domain/src/review-types.ts';

const KEY = 'export-key-0123456789'; const W = 'workspace-1';
const series = { id: 's1', workspace_id: W, output_type: 'shortlist', archived: false, audience_snapshot: { scope: 'external' }, template_version: '1.4.5', latest_ready_version_id: null };

/** In-memory attempt store with the RPCs' merge rules (stage_ms merged, finished when the status is not running). */
function attempts(options: { failStart?: boolean } = {}) {
  const rows = new Map<string, ExportAttempt>(); const updates: ExportAttemptUpdate[] = [];
  return { rows, updates, ports: {
    start: async (seriesId: string, input: { format: string }) => {
      if (options.failStart) throw new DomainError('DEPENDENCY_UNAVAILABLE', 'down', 503);
      const row: ExportAttempt = { id: `a${rows.size + 1}`, workspace_id: W, series_id: seriesId, lane: 'shortlist', format: input.format, stage: 'started', status: 'running',
        started_at: '2026-12-07T10:00:00Z', finished_at: null, duration_ms: null, stage_ms: {}, error: null, version_id: null, job_id: null, request_id: null, client_type: 'mcp', actor_id: 'u1' };
      rows.set(row.id, row); return row;
    },
    update: async (id: string, input: ExportAttemptUpdate) => {
      updates.push(input); const row = rows.get(id)!;
      const next: ExportAttempt = { ...row, ...(input.stage ? { stage: input.stage } : {}), ...(input.status ? { status: input.status } : {}), stage_ms: { ...row.stage_ms, ...(input.stage_ms ?? {}) },
        ...(input.version_id !== undefined ? { version_id: input.version_id } : {}), ...(input.job_id !== undefined ? { job_id: input.job_id } : {}),
        ...(input.error_code !== undefined ? { error: input.error_code ? { code: input.error_code, detail: input.error_detail ?? null } : null } : {}) };
      if (next.status !== 'running') next.duration_ms = 1500;
      rows.set(id, next); return next;
    },
    list: async () => [...rows.values()].reverse(),
  } };
}
function context(packageLane: JourneyContext['packageLane'], store: ReturnType<typeof attempts>, handlers: Record<string, (input: Record<string, unknown>) => unknown> = {}) {
  let clock = 0;
  const call: OperationCall = async (name, input = {}) => {
    const all: Record<string, (input: Record<string, unknown>) => unknown> = { list_presentation_series: () => [series], get_workspace: () => ({ draft_revision: 4 }),
      get_job: () => ({ status: 'succeeded', error: null }), ...handlers };
    if (!all[name]) throw new Error(`unexpected ${name}`);
    return { data: all[name](input), page: { next_cursor: null } } as never;
  };
  const ctx: JourneyContext = { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() }, appOrigin: 'https://studio.example',
    packageLane, exportAttempts: store.ports, sleep: async ms => { clock += ms; }, now: () => clock };
  return ctx;
}

test('export records its attempt: stages, per-stage milliseconds, the version; render rounds only follow the version', async () => {
  const store = attempts(); const calls: { key: string; follow?: string }[] = [];
  const states: PackageState[] = [
    { state: 'rendering', series_id: 's1', version_id: 'v7', version_no: 7, job_id: 'render-1', download: null, blocking: [], timings: { review_ms: 3200, generate_ms: 9100, version_ms: 40 } },
    { state: 'ready', series_id: 's1', version_id: 'v7', version_no: 7, job_id: 'render-1', download: { filename: 'x.pdf' }, blocking: [], timings: { version_ms: 35, sign_ms: 20 } }];
  const ctx = context(async (_s, _f, key, options) => { calls.push({ key, follow: options?.followVersionId }); return states.shift()!; }, store);
  const done = await exportPresentation(ctx, W, { lane: 'shortlist', format: 'pdf' }, KEY);
  assert.equal(done.status, 'ready'); assert.equal(done.attempt_id, 'a1');
  assert.deepEqual(calls.map(row => row.follow), [undefined, 'v7'], 'the second round reads the version it started; no second review or generation');
  const row = store.rows.get('a1')!;
  assert.equal(row.status, 'ready'); assert.equal(row.stage, 'finished'); assert.equal(row.version_id, 'v7');
  assert.equal(row.stage_ms.review_ms, 3200); assert.equal(row.stage_ms.generate_ms, 9100); assert.equal(row.stage_ms.version_ms, 75); assert.equal(row.stage_ms.sign_ms, 20);
  assert.equal(typeof row.stage_ms.wait_render_ms, 'number'); assert.equal(typeof row.stage_ms.total_ms, 'number');
  assert.deepEqual(store.updates.map(update => update.stage).filter(Boolean), ['reviewing', 'rendering', 'rendering', 'finished']);
});

test('a database timeout during packaging still leaves a failed attempt with the stage and the database code', async () => {
  const store = attempts();
  const ctx = context(async () => { throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Central presentation processing is unavailable (database code 57014).', 503, { database_code: '57014' }, true); }, store);
  await assert.rejects(exportPresentation(ctx, W, { lane: 'shortlist' }, KEY), (error: DomainError) => {
    assert.equal(error.code, 'DEPENDENCY_UNAVAILABLE'); assert.equal((error.details as Record<string, unknown>).reason_code, 'DATABASE_BUSY');
    assert.equal((error.details as Record<string, unknown>).attempt_id, 'a1'); assert.match(error.message, /check_export shows it/u); return true;
  });
  const row = store.rows.get('a1')!;
  assert.equal(row.status, 'failed'); assert.equal(row.stage, 'reviewing'); assert.equal(row.error?.code, 'DEPENDENCY_UNAVAILABLE'); assert.match(row.error?.detail ?? '', /database_code=57014/u);
  const words = await recentExportAttempts(ctx, W);
  assert.match(words[0].summary, /^Selection PDF failed after 2 s at reviewing: DEPENDENCY_UNAVAILABLE/u);
});

test('blocked and failed exports are recorded with their reason; a recording outage never stops the export', async () => {
  const store = attempts();
  const blocked = context(async () => ({ state: 'blocked', series_id: 's1', version_id: null, version_no: null, job_id: null, download: null,
    blocking: [{ code: 'MEDIA_UNAVAILABLE', message: 'A video is missing.', entity_id: null }] }), store);
  const refused = await exportPresentation(blocked, W, { lane: 'shortlist' }, KEY);
  assert.equal(refused.status, 'blocked'); assert.equal(store.rows.get('a1')!.status, 'blocked'); assert.equal(store.rows.get('a1')!.error?.code, 'MEDIA_UNAVAILABLE');
  const failed = context(async () => ({ state: 'rendering', series_id: 's1', version_id: 'v8', version_no: 8, job_id: 'job-8', download: null, blocking: [] }), store,
    { get_job: () => ({ status: 'failed', error: { code: 'RENDER_TIMEOUT', message: 'The render took too long' } }) });
  const stopped = await exportPresentation(failed, W, { lane: 'shortlist' }, KEY);
  assert.equal(stopped.status, 'failed'); const row = store.rows.get('a2')!;
  assert.equal(row.error?.code, 'RENDER_TIMEOUT'); assert.equal(row.stage, 'rendering'); assert.equal(row.job_id, 'job-8');
  const down = attempts({ failStart: true });
  const quiet = context(async () => ({ state: 'ready', series_id: 's1', version_id: 'v1', version_no: 1, job_id: null, download: { filename: 'x.pdf' }, blocking: [] }), down);
  const ok = await exportPresentation(quiet, W, { lane: 'shortlist' }, KEY);
  assert.equal(ok.status, 'ready'); assert.equal(ok.attempt_id, null); assert.equal(down.updates.length, 0);
});

test('an unexpected error is recorded with a generic detail, never its own text', async () => {
  const store = attempts();
  const ctx = context(async () => { throw new Error('connect ECONNREFUSED 10.0.0.7:5432 password=synthetic-secret'); }, store);
  await assert.rejects(exportPresentation(ctx, W, { lane: 'shortlist' }, KEY), /ECONNREFUSED/u);
  const row = store.rows.get('a1')!;
  assert.equal(row.error?.code, 'EXPORT_FAILED'); assert.equal(row.error?.detail, 'An unexpected error stopped the export.');
  assert.doesNotMatch(JSON.stringify(store.updates), /ECONNREFUSED|synthetic-secret/u);
});

test('check_export says what the last try ran into when a lane was never exported, and lists recent attempts', async () => {
  const store = attempts();
  const ctx = context(async () => { throw new DomainError('DEPENDENCY_UNAVAILABLE', 'timed out', 503, { database_code: '57014' }); }, store);
  await assert.rejects(exportPresentation(ctx, W, { lane: 'shortlist' }, KEY));
  await assert.rejects(checkExport(ctx, { workspace_id: W, lane: 'shortlist' }), (error: DomainError) => {
    assert.equal(error.code, 'VALIDATION_FAILED'); assert.match(error.message, /has not been exported yet\. Last try: Selection PDF failed/u); return true;
  });
});

test('packaging a version it is following reads only that version; the ready PDF link reuses it', async () => {
  const seen: string[] = []; let clock = 0;
  const version = { id: 'v7', series_id: 's1', version_no: 7, status: 'ready', failure_code: null, generation_job_id: 'job-7', created_at: '2026-12-07T10:00:00Z',
    render_context: { cover: { project_name: 'Breadfast', output_type: 'shortlist' } } };
  const review = { async getPresentationSeries() { seen.push('series'); return { id: 's1', workspace_id: W }; }, async getWorkspaceReview() { seen.push('review'); throw new Error('no review'); } } as unknown as ReviewOperations;
  const presentation = { async getVersion() { seen.push('version'); clock += 30; return version; },
    async downloadVersionPdf(_a: unknown, id: string, known?: unknown) { seen.push(`sign:${id}:${known === version}`); return { download_url: 'https://storage.example/x', expires_at: 'later' }; } } as unknown as PresentationOperations;
  const result = await packagePresentation({ principal_id: 'u1' }, 's1', { format: 'pdf' }, { review, presentation, workspaceRowVersion: async () => 1 },
    { idempotencyKey: 'download-pdf-0000000001', requestId: 'r', clientType: 'mcp' }, { followVersionId: 'v7', now: () => clock });
  assert.equal(result.state, 'ready'); assert.equal(result.job_id, 'job-7'); assert.deepEqual(seen, ['version', 'sign:v7:true']);
  assert.equal(result.timings?.version_ms, 30);
});

test('PowerPoint reads the version once and its images a few at a time', async () => {
  // A minimal stand-in: the template lookup fails after the single version read, which is what this checks first.
  let versionReads = 0;
  const service = { async getVersion() { versionReads += 1; return { id: 'v1', status: 'ready', render_context: { template: { key: 'none', version: '0', content_sha256: 'x' } } }; } } as unknown as PresentationOperations;
  await assert.rejects(versionPptx({ principal_id: 'u1' }, 'v1', service, 'https://studio.example'), { code: 'PPTX_TEMPLATE_UNSUPPORTED' });
  assert.equal(versionReads, 1); assert.ok(PPTX_IMAGE_READS >= 2 && PPTX_IMAGE_READS <= 8);
});

test('export calls get the longer database budget on the client too; everything else keeps 15 s', () => {
  assert.equal(requestDeadlineMs('https://x.supabase.co/rest/v1/rpc/eps_generate_version'), 55_000);
  assert.equal(requestDeadlineMs(new URL('https://x.supabase.co/rest/v1/rpc/eps_get_workspace_review')), 30_000);
  assert.equal(requestDeadlineMs('https://x.supabase.co/rest/v1/rpc/eps_get_version'), 15_000);
  assert.equal(requestDeadlineMs('not a url'), 15_000);
});

// Types used only to keep the fake honest.
export type _Unused = PresentationVersion;

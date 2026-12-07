import test from 'node:test';
import assert from 'node:assert/strict';
import { packagePresentation } from '../../apps/web/lib/package-http.ts';
import { attachmentHeader, downloadFilename, downloadSlug } from '../../packages/domain/src/download-filename.ts';
import { maybeStillRunning } from '../../apps/web/components/slide-editor/DownloadDialog.tsx';
import { ApiError } from '../../apps/web/components/api.ts';
import type { PresentationOperations } from '../../packages/domain/src/presentation-types.ts';
import type { ReviewOperations } from '../../packages/domain/src/review-types.ts';

const series = '11111111-1111-4111-8111-111111111111', workspace = '22222222-2222-4222-8222-222222222222', version = '33333333-3333-4333-8333-333333333333';
const actor = { principal_id: 'p-1' }; const metadata = { idempotencyKey: 'download-pdf-0000000001', requestId: 'r-1', clientType: 'browser' as const };
type Fit = { status: 'unmeasured' | 'measured' | 'failed'; input_fingerprint: string | null; overflows: unknown[] };
function deps(options: { fit: Fit; issues?: { code: string; severity: string; message: string; entity_id: string | null }[]; status?: string }) {
  const calls: string[] = [];
  const review = { async getPresentationSeries() { return { id: series, workspace_id: workspace }; },
    async getWorkspaceReview() { return { input_fingerprint: 'f'.repeat(64), draft_revision: 7, issues: options.issues ?? [], fit: { measured_at: null, error_code: null, ...options.fit } }; },
    async requestWorkspaceReviewFit(_a: unknown, _w: unknown, input: { expected_input_fingerprint: string }, context: { idempotencyKey: string }) { calls.push(`fit:${input.expected_input_fingerprint.slice(0, 4)}:${context.idempotencyKey.endsWith(':fit')}`); return { job_id: 'fit-job' }; } } as unknown as ReviewOperations;
  const presentation = { async generateVersion(_a: unknown, id: string, input: Record<string, unknown>, _c: unknown, options?: { reuseCheckedReview?: boolean }) {
    // m65: the packaging step has just reviewed, so it always asks for the early reuse.
    assert.equal(options?.reuseCheckedReview, true);
    calls.push(`generate:${id}:${input.expected_workspace_row_version}:${input.expected_draft_revision}`); return { job_id: 'render-job', resource_id: version }; },
    async getVersion() { return { id: version, version_no: 3, status: options.status ?? 'ready', failure_code: null, created_at: '2026-12-05T10:00:00Z', render_context: { cover: { project_name: 'Summer Campaign', output_type: 'selection' } } }; },
    async downloadVersionPdf() { calls.push('signed'); return { download_url: 'https://storage.example/x', expires_at: '2026-12-05T10:01:30Z' }; } } as unknown as PresentationOperations;
  return { calls, deps: { review, presentation, workspaceRowVersion: async () => 12 } };
}
const measured: Fit = { status: 'measured', input_fingerprint: 'f'.repeat(64), overflows: [] };

test('download anytime: an unmeasured layout is measured first, then the version is packaged and handed out', async () => {
  const first = deps({ fit: { status: 'unmeasured', input_fingerprint: null, overflows: [] } });
  const measuring = await packagePresentation(actor, series, { format: 'pdf' }, first.deps, metadata);
  assert.equal(measuring.state, 'measuring'); assert.equal(measuring.job_id, 'fit-job'); assert.deepEqual(first.calls, ['fit:ffff:true']);
  const second = deps({ fit: measured });
  const ready = await packagePresentation(actor, series, { format: 'pdf' }, second.deps, metadata);
  assert.equal(ready.state, 'ready'); assert.deepEqual(second.calls, [`generate:${series}:12:7`, 'signed']);
  assert.equal(ready.download?.filename, 'everyone-summer-campaign-selection-2026-12-05.pdf'); assert.equal(ready.download?.download_url, 'https://storage.example/x');
  const keynote = await packagePresentation(actor, series, { format: 'keynote' }, deps({ fit: measured }).deps, metadata);
  assert.equal(keynote.download?.content_url, `/api/v1/versions/${version}/pptx/content?variant=keynote`); assert.equal(keynote.download?.filename, 'everyone-summer-campaign-selection-2026-12-05-keynote.pptx');
  assert.equal(keynote.download?.download_url, undefined);
});

test('blocking problems stop the download with their reasons; rendering waits on the job', async () => {
  const overflow = deps({ fit: { ...measured, overflows: [{}, {}] }, issues: [{ code: 'MEDIA_UNAVAILABLE', severity: 'blocking', message: 'A video is missing.', entity_id: null }, { code: 'UNREVIEWED_PROFILE', severity: 'warning', message: 'x', entity_id: null }] });
  const blocked = await packagePresentation(actor, series, { format: 'pptx' }, overflow.deps, metadata);
  assert.equal(blocked.state, 'blocked'); assert.deepEqual(blocked.blocking.map(item => item.code), ['LAYOUT_OVERFLOW', 'MEDIA_UNAVAILABLE']); assert.match(blocked.blocking[0].message, /2 texts do not fit/u);
  assert.deepEqual(overflow.calls, [], 'nothing is generated while something blocks');
  const rendering = await packagePresentation(actor, series, { format: 'pdf' }, deps({ fit: measured, status: 'rendering' }).deps, metadata);
  assert.equal(rendering.state, 'rendering'); assert.equal(rendering.job_id, 'render-job'); assert.equal(rendering.download, null);
  await assert.rejects(packagePresentation(actor, series, { format: 'docx' }, deps({ fit: measured }).deps, metadata));
});

test('filenames: project, lane and day; Arabic is transliterated; the header carries the original name too', () => {
  assert.equal(downloadFilename('Summer Campaign!', 'final', '2026-12-05T10:00:00Z', 'pdf'), 'everyone-summer-campaign-final-cast-2026-12-05.pdf');
  assert.equal(downloadSlug('حملة الصيف'), 'hmla-alsyf');
  assert.equal(downloadSlug('???'), 'project');
  assert.equal(downloadFilename('Été Café', 'shortlist', '2026-01-02T00:00:00Z', 'pptx'), 'everyone-ete-cafe-shortlist-2026-01-02.pptx');
  assert.equal(attachmentHeader('a b.pdf', 'حملة.pdf'), `attachment; filename="a_b.pdf"; filename*=UTF-8''${encodeURIComponent('حملة.pdf')}`);
});

test('only real uncertainty offers "may still be running"; definite failures are reported as failures', () => {
  assert.equal(maybeStillRunning(new TypeError('Failed to fetch')), true);
  assert.equal(maybeStillRunning(new ApiError(504, 'GATEWAY_TIMEOUT', 'timeout')), true);
  for (const code of ['TEMPLATE_UNAVAILABLE', 'PRESENTATION_PROCESSING_UNAVAILABLE', 'ASSET_UNAVAILABLE', 'PDF_BUDGET_EXCEEDED', 'SNAPSHOT_INVALID']) assert.equal(maybeStillRunning(new ApiError(503, code, 'x')), false, code);
  assert.equal(maybeStillRunning(new ApiError(409, 'INPUT_CHANGED', 'x')), false);
});

test('a failed layout measurement is measured again instead of blocking downloads for good', async () => {
  const failed = deps({ fit: { status: 'failed', input_fingerprint: 'f'.repeat(64), overflows: [] } });
  const result = await packagePresentation(actor, series, { format: 'pdf' }, failed.deps, metadata);
  assert.equal(result.state, 'measuring'); assert.deepEqual(failed.calls, ['fit:ffff:true']);
});

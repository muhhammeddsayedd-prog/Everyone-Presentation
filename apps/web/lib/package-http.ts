import { DomainError, type Actor, type MutationContext } from '@eps/domain';
import type { ExportAttemptStage, ExportAttemptStatus, ExportAttemptUpdate, PresentationOperations } from '../../../packages/domain/src/presentation-types';
import type { ReviewOperations } from '../../../packages/domain/src/review-types';
import { downloadFilename, type DownloadFormat } from '../../../packages/domain/src/download-filename';
import { parseCastingMutationContext } from '../../../packages/domain/src/casting';
import { json, readJson } from './http';
import { guestRecord } from '../../../packages/domain/src/guest';
import type { WorkspaceReview } from '../../../packages/domain/src/review-types';
import { checkTitle, fitFieldLabel } from '../components/presentation/checks';

/** Download anytime (cycle 12): one call packages the lane's current draft in the chosen format. It measures the layout
 * when needed, refuses with the reason when something on the slides blocks a file, and otherwise asks for a version of
 * exactly this draft. Generation reuses a version whose content (review fingerprint) is already captured, so asking
 * again never renders twice. Callers repeat the call after each returned job finishes until the state is `ready`. */
export function isPackageRoute(s: string[]): boolean { return s[0] === 'presentation-series' && s.length === 3 && s[2] === 'packages'; }
export interface PackageDeps { review: ReviewOperations; presentation: PresentationOperations; workspaceRowVersion: (actor: Actor, workspaceId: string) => Promise<number> }
export interface PackageStatus {
  state: 'measuring' | 'rendering' | 'ready' | 'blocked' | 'failed'; format: DownloadFormat; series_id: string;
  version_id: string | null; version_no: number | null; job_id: string | null;
  /** Ready: the file's in-app content route (signed-in session) and, for PDF, a short-lived direct Storage link. */
  download: { content_url: string; filename: string; download_url?: string; expires_at?: string; sha256?: string; size_bytes?: number } | null;
  /** Blocked: what on the slides stops a file (overflowing text, a missing picture or video). */
  blocking: { code: string; message: string; entity_id: string | null }[];
  /** Milliseconds per step of this call (review_ms, fit_ms, generate_ms, version_ms, sign_ms), for the export attempt record. */
  timings?: Record<string, number>;
  /** c15 (HTTP route only): this download's export attempt record, to send back on later rounds. */
  attempt_id?: string | null;
  /** c22 check_only: true when nothing blocks and the layout is measured for exactly this draft (the next download goes
   * straight to the file). Only set on check_only answers. */
  checked?: boolean;
}
export interface PackageOptions {
  /** A version this export already started: read its state only (no new review or generation while it renders). */
  followVersionId?: string;
  /** c22: review and measure only; never generate a version (the Download dialog asks this when it opens). */
  checkOnly?: boolean;
  now?: () => number;
}
const FORMATS: DownloadFormat[] = ['pdf', 'pptx', 'keynote'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
/** The request: `format`; c15 adds two optional ids the Download dialog sends back on later rounds of the same download:
 * `follow_version_id` (the version this download is rendering: read its state only, nothing is reviewed or generated again)
 * and `attempt_id` (its export attempt record). */
function parse(value: unknown): { format: DownloadFormat; follow_version_id?: string; attempt_id?: string; check_only?: boolean } {
  let row: Record<string, unknown>;
  try { row = guestRecord(value, ['format', 'follow_version_id', 'attempt_id', 'check_only'], ['format']); } catch { throw new DomainError('VALIDATION_FAILED', 'Choose PDF, PowerPoint or Keynote.', 400); }
  if (!FORMATS.includes(row.format as DownloadFormat)) throw new DomainError('VALIDATION_FAILED', 'Choose PDF, PowerPoint or Keynote.', 400);
  for (const key of ['follow_version_id', 'attempt_id']) if (row[key] !== undefined && (typeof row[key] !== 'string' || !UUID.test(row[key] as string))) throw new DomainError('VALIDATION_FAILED', `${key} must be an id from an earlier answer.`, 400);
  if (row.check_only !== undefined && typeof row.check_only !== 'boolean') throw new DomainError('VALIDATION_FAILED', 'check_only must be true or false.', 400);
  return { format: row.format as DownloadFormat, ...(row.check_only ? { check_only: true } : {}), ...(row.follow_version_id ? { follow_version_id: row.follow_version_id as string } : {}), ...(row.attempt_id ? { attempt_id: row.attempt_id as string } : {}) };
}
const contentUrl = (versionId: string, format: DownloadFormat) => `/api/v1/versions/${encodeURIComponent(versionId)}/${format === 'pdf' ? 'pdf' : 'pptx'}/content${format === 'keynote' ? '?variant=keynote' : ''}`;

export async function packagePresentation(actor: Actor, seriesId: string, value: unknown, deps: PackageDeps, metadata: MutationContext & { idempotencyKey: string },
  options: PackageOptions = {}): Promise<PackageStatus> {
  const { format, follow_version_id, check_only } = parse(value); const checkOnly = options.checkOnly ?? check_only ?? false; const context = { ...parseCastingMutationContext(metadata), idempotencyKey: metadata.idempotencyKey };
  const now = options.now ?? Date.now; const timings: Record<string, number> = {};
  const timed = async <T,>(name: string, work: () => Promise<T>): Promise<T> => {
    const started = now(); try { return await work(); } finally { timings[name] = (timings[name] ?? 0) + Math.max(0, Math.round(now() - started)); }
  };
  const follow = options.followVersionId ?? follow_version_id;
  if (follow && !checkOnly) {
    // The render this export started is still the answer: read its state, nothing is reviewed or captured again.
    const version = await timed('version_ms', () => deps.presentation.getVersion(actor, follow));
    if (version.series_id === seriesId) return { ...await versionState(actor, seriesId, version, version.generation_job_id, format, deps, timed), timings };
  }
  const series = await timed('series_ms', () => deps.review.getPresentationSeries(actor, seriesId));
  const review = await timed('review_ms', () => deps.review.getWorkspaceReview(actor, series.workspace_id, { series_id: series.id }));
  const base = { format, series_id: series.id, version_id: null, version_no: null, job_id: null, download: null, blocking: [], timings } satisfies Partial<PackageStatus>;
  // Things that stop a file: text that overflows its box, a picture or video that is missing. Layout measuring is ours to run.
  const blocking = review.issues.filter(issue => issue.severity === 'blocking' && !['FIT_MEASUREMENT_REQUIRED', 'FIT_MEASUREMENT_FAILED', 'LAYOUT_OVERFLOW'].includes(issue.code))
    .map(issue => ({ code: issue.code, message: issue.message, entity_id: issue.entity_id }));
  const fitCurrent = review.fit.status === 'measured' && review.fit.input_fingerprint === review.input_fingerprint;
  if (fitCurrent && review.fit.overflows.length) blocking.unshift(...overflowItems(review));
  if (blocking.length) return { ...base, state: 'blocked', blocking };
  if (!fitCurrent) {
    // Unmeasured, measured for older content, or a measurement that failed: measure (again). A failed job reports itself.
    // c22: one measurement per content: the key is the content's fingerprint (plus the last failed measurement, and a
    // 10-minute window so a lost job is asked again), so the check when the Download dialog opens, the download click and
    // a Claude export of the same slides share one layout job instead of queueing one each.
    const fitKey = `download-fit:${review.input_fingerprint}:${review.fit.measured_at ?? 'none'}:${Math.floor(now() / 600_000)}`;
    const fit = await timed('fit_ms', () => deps.review.requestWorkspaceReviewFit(actor, series.workspace_id, { series_id: series.id, expected_input_fingerprint: review.input_fingerprint }, { ...context, idempotencyKey: fitKey }));
    return { ...base, state: 'measuring', job_id: fit.job_id };
  }
  if (checkOnly) return { ...base, state: 'measuring', checked: true };
  const rowVersion = await timed('workspace_ms', () => deps.workspaceRowVersion(actor, series.workspace_id));
  const accepted = await timed('generate_ms', () => deps.presentation.generateVersion(actor, series.id, { expected_workspace_row_version: rowVersion,
    expected_draft_revision: review.draft_revision, expected_input_fingerprint: review.input_fingerprint }, context,
    // This step reviewed just above, so the database may hand back a version of exactly this content without a second review.
    { reuseCheckedReview: true }));
  const version = await timed('version_ms', () => deps.presentation.getVersion(actor, accepted.resource_id));
  return { ...await versionState(actor, series.id, version, accepted.job_id, format, deps, timed), timings };
}
/** c22: the texts that do not fit, one line each: which page, which text, by about how much. The first line is the summary
 * (the toast shows it); at most OVERFLOW_LINES pages and texts follow, then how many more. */
const OVERFLOW_LINES = 12;
export function overflowItems(review: WorkspaceReview): PackageStatus['blocking'] {
  const seen = new Map<string, { slide_index: number; field: string; overflow_px: number }>();
  for (const row of review.fit.overflows) {
    const field = typeof row.field === 'string' && row.field ? row.field : 'layout';
    const index = Number.isSafeInteger(row.slide_index) && row.slide_index >= 0 ? row.slide_index : -1; const px = Number.isFinite(row.overflow_px) ? row.overflow_px : 0;
    const key = `${index}:${field}`; const known = seen.get(key);
    if (!known || px > known.overflow_px) seen.set(key, { slide_index: index, field, overflow_px: px });
  }
  const rows = [...seen.values()].sort((a, b) => a.slide_index - b.slide_index || a.field.localeCompare(b.field));
  const total = rows.length;
  const summary = { code: 'LAYOUT_OVERFLOW', entity_id: null,
    message: `${total} ${total === 1 ? 'text does' : 'texts do'} not fit on the slides. Shorten ${total === 1 ? 'it' : 'them'} to download.` };
  const lines = rows.slice(0, OVERFLOW_LINES).map(row => {
    const slide = row.slide_index > 0 ? review.slides[row.slide_index - 1] : undefined;
    const page = row.slide_index === 0 ? 'Cover' : slide ? `${slide.role_name ? `${slide.role_name} · ` : ''}${checkTitle(review, null, row.slide_index)}` : row.slide_index > 0 ? `Page ${row.slide_index + 1}` : 'A page';
    const what = row.field === 'layout' ? 'the page content is too big for the page' : `${fitFieldLabel(row.field)} is too long`;
    return { code: 'LAYOUT_OVERFLOW', entity_id: slide?.assignment_id ?? null, message: `${page}: ${what} (about ${Math.max(1, Math.round(row.overflow_px))} px over).` };
  });
  if (total > OVERFLOW_LINES) lines.push({ code: 'LAYOUT_OVERFLOW', entity_id: null, message: `${total - OVERFLOW_LINES} more ${total - OVERFLOW_LINES === 1 ? 'text' : 'texts'} — see the marks on the slides.` });
  return [summary, ...lines];
}
type Timed = <T>(name: string, work: () => Promise<T>) => Promise<T>;
type Version = Awaited<ReturnType<PresentationOperations['getVersion']>>;
/** Ready, rendering or failed, from the version itself; a ready PDF also gets its short-lived direct link (the version
 * already read is passed on, so it is not read a second time).
 *
 * c15: PowerPoint and Keynote are built from the version's frozen data (slides, render context, pinned pictures), all saved
 * when the version was generated; they never use the PDF. So they are ready as soon as the version exists, while the PDF
 * render (still needed for guests and the PDF download) goes on in the background. A failed version is still failed. */
async function versionState(actor: Actor, seriesId: string, version: Version, jobId: string | null, format: DownloadFormat, deps: PackageDeps, timed: Timed): Promise<PackageStatus> {
  const base = { format, series_id: seriesId, version_id: version.id, version_no: version.version_no, job_id: jobId, download: null, blocking: [] } satisfies Partial<PackageStatus>;
  if (version.status === 'failed') return { ...base, state: 'failed',
    blocking: [{ code: version.failure_code ?? 'PRESENTATION_FAILED', entity_id: null, message: 'The presentation could not be rendered. Try again; if it fails again, check the warnings on the slides.' }] };
  const editable = format !== 'pdf' && (version.status === 'queued' || version.status === 'rendering');
  if (version.status !== 'ready' && !editable) return { ...base, state: 'rendering' };
  const filename = downloadFilename(version.render_context.cover.project_name, version.render_context.cover.output_type, version.created_at, format);
  const direct = format === 'pdf' ? await timed('sign_ms', () => deps.presentation.downloadVersionPdf(actor, version.id, version)) : null;
  return { ...base, state: 'ready', download: { content_url: contentUrl(version.id, format), filename,
    ...(direct ? { download_url: direct.download_url, expires_at: direct.expires_at, ...(direct.sha256 ? { sha256: direct.sha256 } : {}), ...(direct.size_bytes ? { size_bytes: direct.size_bytes } : {}) } : {}) } };
}
/** The HTTP route (the in-app Download dialog). c15: every download is recorded as an export attempt, like MCP exports
 * (m65 `eps.export_attempts`, client_type browser): the first round starts it and answers its `attempt_id`, later rounds of
 * the same download send it back and the record follows them (stage, status, version, job, and per-step milliseconds
 * summed over the rounds). Recording never stops a download. */
export async function handlePackageRequest(request: Request, s: string[], actor: Actor, deps: PackageDeps, metadata: MutationContext & { requestId: string }): Promise<Response> {
  if (!isPackageRoute(s) || request.method !== 'POST' || new URL(request.url).search) throw new DomainError('RESOURCE_NOT_FOUND', 'This presentation operation is unavailable.', 404);
  if (typeof metadata.idempotencyKey !== 'string' || metadata.idempotencyKey.length < 16 || metadata.idempotencyKey.length > 200) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide an Idempotency-Key between 16 and 200 characters.', 400);
  const body = await readJson(request); const input = parse(body);
  // A check when the dialog opens is not a download: no export attempt is recorded and no version is made.
  if (input.check_only) return json(await packagePresentation(actor, s[1], body, deps, { ...metadata, idempotencyKey: metadata.idempotencyKey }, { checkOnly: true }), metadata.requestId);
  const recorder = await BrowserExportRecorder.open(actor, s[1], input, deps.presentation);
  try {
    const status = await packagePresentation(actor, s[1], body, deps, { ...metadata, idempotencyKey: metadata.idempotencyKey });
    await recorder.finish(status);
    return json({ ...status, attempt_id: recorder.id }, metadata.requestId);
  } catch (error) { await recorder.failed(error); throw error; }
}
const PACKAGE_STAGE: Record<PackageStatus['state'], { stage: ExportAttemptStage; status: ExportAttemptStatus }> = {
  measuring: { stage: 'measuring', status: 'running' }, rendering: { stage: 'rendering', status: 'running' }, ready: { stage: 'finished', status: 'ready' },
  blocked: { stage: 'reviewing', status: 'blocked' }, failed: { stage: 'rendering', status: 'failed' },
};
class BrowserExportRecorder {
  private constructor(private readonly actor: Actor, private readonly ops: PresentationOperations, readonly id: string | null, private stageMs: Record<string, number>) {}
  static async open(actor: Actor, seriesId: string, input: ReturnType<typeof parse>, ops: PresentationOperations): Promise<BrowserExportRecorder> {
    if (!ops.startExportAttempt || !ops.updateExportAttempt) return new BrowserExportRecorder(actor, ops, null, {});
    const row = input.attempt_id
      ? await ops.updateExportAttempt(actor, input.attempt_id, { stage: input.follow_version_id ? 'rendering' : 'reviewing', status: 'running' }).catch(() => null)
      : await ops.startExportAttempt(actor, seriesId, { format: input.format, client_type: 'browser' }).catch(() => null);
    return new BrowserExportRecorder(actor, ops, row?.id ?? null, { ...(row?.stage_ms ?? {}) });
  }
  private async update(input: ExportAttemptUpdate) { if (this.id) await this.ops.updateExportAttempt!(this.actor, this.id, input).catch(() => undefined); }
  async finish(status: PackageStatus) {
    for (const [name, ms] of Object.entries(status.timings ?? {})) if (/^[a-z_]{1,40}$/u.test(name) && Number.isFinite(ms)) this.stageMs[name] = (this.stageMs[name] ?? 0) + Math.round(ms);
    const next = PACKAGE_STAGE[status.state]; const problem = status.state === 'blocked' || status.state === 'failed';
    await this.update({ ...next, stage_ms: { ...this.stageMs, rounds: (this.stageMs.rounds ?? 0) + 1 }, version_id: status.version_id, job_id: status.job_id,
      ...(problem ? { error_code: status.blocking[0]?.code && /^[A-Z0-9_]{1,64}$/u.test(status.blocking[0].code) ? status.blocking[0].code : status.state === 'failed' ? 'PRESENTATION_FAILED' : 'EXPORT_BLOCKED',
        error_detail: status.blocking.map(item => item.message).join(' ').slice(0, 1000) || null } : {}) });
  }
  async failed(error: unknown) {
    const code = error instanceof DomainError && /^[A-Z0-9_]{1,64}$/u.test(error.code) ? error.code : 'EXPORT_FAILED';
    // An unexpected error's own text may hold internal details; project readers see attempt records, so only a generic line.
    await this.update({ status: 'failed', error_code: code, error_detail: error instanceof DomainError ? error.message.slice(0, 1000) : 'An unexpected error stopped the export.' });
  }
}

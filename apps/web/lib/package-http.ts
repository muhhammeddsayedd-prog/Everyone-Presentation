import { DomainError, type Actor, type MutationContext } from '@eps/domain';
import type { PresentationOperations } from '../../../packages/domain/src/presentation-types';
import type { ReviewOperations } from '../../../packages/domain/src/review-types';
import { downloadFilename, type DownloadFormat } from '../../../packages/domain/src/download-filename';
import { parseCastingMutationContext } from '../../../packages/domain/src/casting';
import { json, readJson } from './http';
import { guestRecord } from '../../../packages/domain/src/guest';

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
  download: { content_url: string; filename: string; download_url?: string; expires_at?: string } | null;
  /** Blocked: what on the slides stops a file (overflowing text, a missing picture or video). */
  blocking: { code: string; message: string; entity_id: string | null }[];
}
const FORMATS: DownloadFormat[] = ['pdf', 'pptx', 'keynote'];
function parse(value: unknown): { format: DownloadFormat } {
  let row: Record<string, unknown>;
  try { row = guestRecord(value, ['format']); } catch { throw new DomainError('VALIDATION_FAILED', 'Choose PDF, PowerPoint or Keynote.', 400); }
  if (!FORMATS.includes(row.format as DownloadFormat)) throw new DomainError('VALIDATION_FAILED', 'Choose PDF, PowerPoint or Keynote.', 400);
  return { format: row.format as DownloadFormat };
}
const contentUrl = (versionId: string, format: DownloadFormat) => `/api/v1/versions/${encodeURIComponent(versionId)}/${format === 'pdf' ? 'pdf' : 'pptx'}/content${format === 'keynote' ? '?variant=keynote' : ''}`;

export async function packagePresentation(actor: Actor, seriesId: string, value: unknown, deps: PackageDeps, metadata: MutationContext & { idempotencyKey: string }): Promise<PackageStatus> {
  const { format } = parse(value); const context = { ...parseCastingMutationContext(metadata), idempotencyKey: metadata.idempotencyKey };
  const series = await deps.review.getPresentationSeries(actor, seriesId);
  const review = await deps.review.getWorkspaceReview(actor, series.workspace_id, { series_id: series.id });
  const base = { format, series_id: series.id, version_id: null, version_no: null, job_id: null, download: null, blocking: [] } satisfies Partial<PackageStatus>;
  // Things that stop a file: text that overflows its box, a picture or video that is missing. Layout measuring is ours to run.
  const blocking = review.issues.filter(issue => issue.severity === 'blocking' && !['FIT_MEASUREMENT_REQUIRED', 'FIT_MEASUREMENT_FAILED', 'LAYOUT_OVERFLOW'].includes(issue.code))
    .map(issue => ({ code: issue.code, message: issue.message, entity_id: issue.entity_id }));
  const fitCurrent = review.fit.status === 'measured' && review.fit.input_fingerprint === review.input_fingerprint;
  if (fitCurrent && review.fit.overflows.length) blocking.unshift(...[{ code: 'LAYOUT_OVERFLOW', entity_id: null,
    message: `${review.fit.overflows.length} ${review.fit.overflows.length === 1 ? 'text does' : 'texts do'} not fit on the slides. Shorten ${review.fit.overflows.length === 1 ? 'it' : 'them'} to download.` }]);
  if (blocking.length) return { ...base, state: 'blocked', blocking };
  if (!fitCurrent) {
    if (review.fit.status === 'failed' && review.fit.input_fingerprint === review.input_fingerprint) return { ...base, state: 'failed', blocking: [{ code: 'FIT_MEASUREMENT_FAILED', entity_id: null, message: 'The layout could not be measured. Try again in a moment.' }] };
    const fit = await deps.review.requestWorkspaceReviewFit(actor, series.workspace_id, { series_id: series.id, expected_input_fingerprint: review.input_fingerprint }, { ...context, idempotencyKey: `${context.idempotencyKey.slice(0, 190)}:fit` });
    return { ...base, state: 'measuring', job_id: fit.job_id };
  }
  const accepted = await deps.presentation.generateVersion(actor, series.id, { expected_workspace_row_version: await deps.workspaceRowVersion(actor, series.workspace_id),
    expected_draft_revision: review.draft_revision, expected_input_fingerprint: review.input_fingerprint }, context);
  const version = await deps.presentation.getVersion(actor, accepted.resource_id);
  if (version.status === 'failed') return { ...base, state: 'failed', version_id: version.id, version_no: version.version_no, job_id: accepted.job_id,
    blocking: [{ code: version.failure_code ?? 'PRESENTATION_FAILED', entity_id: null, message: 'The presentation could not be rendered. Try again; if it fails again, check the warnings on the slides.' }] };
  if (version.status !== 'ready') return { ...base, state: 'rendering', version_id: version.id, version_no: version.version_no, job_id: accepted.job_id };
  const filename = downloadFilename(version.render_context.cover.project_name, version.render_context.cover.output_type, version.created_at, format);
  const direct = format === 'pdf' ? await deps.presentation.downloadVersionPdf(actor, version.id) : null;
  return { ...base, state: 'ready', version_id: version.id, version_no: version.version_no, job_id: accepted.job_id,
    download: { content_url: contentUrl(version.id, format), filename, ...(direct ? { download_url: direct.download_url, expires_at: direct.expires_at } : {}) } };
}
export async function handlePackageRequest(request: Request, s: string[], actor: Actor, deps: PackageDeps, metadata: MutationContext & { requestId: string }): Promise<Response> {
  if (!isPackageRoute(s) || request.method !== 'POST' || new URL(request.url).search) throw new DomainError('RESOURCE_NOT_FOUND', 'This presentation operation is unavailable.', 404);
  if (typeof metadata.idempotencyKey !== 'string' || metadata.idempotencyKey.length < 16 || metadata.idempotencyKey.length > 200) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide an Idempotency-Key between 16 and 200 characters.', 400);
  return json(await packagePresentation(actor, s[1], await readJson(request), deps, { ...metadata, idempotencyKey: metadata.idempotencyKey }), metadata.requestId);
}

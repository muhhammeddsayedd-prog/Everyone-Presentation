import { DomainError, type ExportAttempt, type ExportAttemptStage, type ExportAttemptUpdate, type PresentationSeries } from '@eps/domain';
import { laneSeries } from '../../components/workspace/lanes';
import { contactSheet as drawSheet } from './images';
import { invalid, isLane, LANE_NAME, laneId, listAll, mapLimit, optional, parseLane, type ExportFormat, type JourneyContext, type Lane, type LaneCounts, type NextAction } from './context';
import { requireKey, stepKey } from './writes-common';

const FORMATS: ExportFormat[] = ['pdf', 'pptx', 'keynote'];
const LABEL: Record<ExportFormat, string> = { pdf: 'PDF', pptx: 'PowerPoint', keynote: 'Keynote' };
interface Job { status: string; error: { code?: string; message: string } | null }

/** The link a person clicks: a Studio page that sends a signed-in user to the file (and asks others to sign in).
 * It carries no secret; only someone who may open the presentation can download it. */
export function downloadLink(origin: string | undefined, versionId: string, format: ExportFormat): string {
  return `${origin ?? ''}/download/${encodeURIComponent(versionId)}?format=${format}`;
}

async function seriesFor(ctx: JourneyContext, workspaceId: string, lane: Lane, key: string): Promise<PresentationSeries> {
  const series = await listAll<PresentationSeries>(ctx.call, 'list_presentation_series', { workspace_id: workspaceId });
  return laneSeries(series, lane) ?? (await ctx.call<PresentationSeries>('create_presentation_series', { idempotency_key: stepKey(key, 'series', lane),
    body: { workspace_id: workspaceId, output_type: lane } })).data;
}

/** Records one export call (m65): started before anything is packaged, updated as it goes and when it ends, each in its
 * own short call, so an export that times out in the database still leaves its record. A recording problem never stops
 * the export itself. */
export class ExportRecorder {
  readonly stageMs: Record<string, number> = {};
  private constructor(private readonly ctx: JourneyContext, readonly id: string | null, private readonly started: number) {}
  static async start(ctx: JourneyContext, seriesId: string, format: ExportFormat): Promise<ExportRecorder> {
    const now = ctx.now ?? Date.now; const started = now();
    const row = ctx.exportAttempts ? await ctx.exportAttempts.start(seriesId, { format, client_type: 'mcp' }).catch(() => null) : null;
    return new ExportRecorder(ctx, row?.id ?? null, started);
  }
  add(timings: Record<string, number> | undefined) {
    for (const [name, ms] of Object.entries(timings ?? {})) if (/^[a-z_]{1,40}$/u.test(name) && Number.isFinite(ms)) this.stageMs[name] = (this.stageMs[name] ?? 0) + Math.round(ms);
  }
  async update(input: ExportAttemptUpdate) {
    if (!this.id || !this.ctx.exportAttempts) return;
    const total = Math.max(0, Math.round((this.ctx.now ?? Date.now)() - this.started));
    await this.ctx.exportAttempts.update(this.id, { ...input, stage_ms: { ...this.stageMs, total_ms: total } }).catch(() => undefined);
  }
}

/** The words for an export that stopped on an error, and the record of why. */
function failure(error: unknown): { code: string; detail: string } {
  if (error instanceof DomainError) {
    const details = (error.details ?? {}) as Record<string, unknown>;
    const extra = ['database_code', 'reason_code', 'operation'].flatMap(key => typeof details[key] === 'string' ? [`${key}=${details[key] as string}`] : []);
    return { code: /^[A-Z0-9_]{1,64}$/u.test(error.code) ? error.code : 'EXPORT_FAILED', detail: [error.message, ...extra].join(' ').slice(0, 1000) };
  }
  // An unexpected error's own text can hold internal details; every project reader sees attempt records, so only a
  // generic line is kept. The error itself is rethrown and handled (and logged) by the server's error projection as before.
  return { code: 'EXPORT_FAILED', detail: 'An unexpected error stopped the export.' };
}

/** Download a lane at any time as PDF, PowerPoint or Keynote: measures and renders when needed (content already rendered is
 * reused), then answers a download link. Waits up to about 140 s in all (cycle 15; was 45 s), so most exports finish in this
 * one call; if the file is not ready yet, call again with the same key.
 * Every call is recorded as an export attempt (check_export lists them). */
export async function exportPresentation(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const started = (ctx.now ?? Date.now)();
  const key = requireKey(idempotencyKey);
  if (!ctx.packageLane) invalid('Exports are not available in this server composition.');
  // Cycle 15 (owner): no lane means the most advanced lane that has people (Final, then Shortlist, then Selection).
  const lane: Lane = body.lane === undefined ? await fullestLane(ctx, workspaceId) : parseLane(body.lane);
  const format = (body.format ?? 'pdf') as ExportFormat;
  if (!FORMATS.includes(format)) invalid('format is pdf, pptx or keynote.');
  const series = await seriesFor(ctx, workspaceId, lane, key);
  const recorder = await ExportRecorder.start(ctx, series.id, format);
  try {
    const result = await packageRounds(ctx, workspaceId, series, lane, format, key, recorder, started + EXPORT_BUDGET_MS);
    const status = result.status === 'ready' ? 'ready' : result.status === 'pending' ? 'pending' : result.status === 'blocked' ? 'blocked' : 'failed';
    await recorder.update({ stage: result.status === 'ready' ? 'finished' : result.stage, status, version_id: result.version_id ?? null, job_id: result.job_id ?? null,
      ...(status === 'blocked' || status === 'failed' ? { error_code: result.error_code, error_detail: result.summary.slice(0, 1000) } : {}) });
    const { stage: _stage, error_code: _code, ...reply } = result;
    return { ...reply, attempt_id: recorder.id };
  } catch (error) {
    const reason = failure(error);
    await recorder.update({ status: 'failed', error_code: reason.code, error_detail: reason.detail });
    if (error instanceof DomainError && (error.details as Record<string, unknown> | undefined)?.database_code === '57014') {
      throw new DomainError('DEPENDENCY_UNAVAILABLE', `The ${LANE_NAME[lane]} export took too long in the database and was stopped; nothing was saved. This attempt is recorded (check_export shows it). Wait a minute, then call export again with the same arguments.`,
        503, { reason_code: 'DATABASE_BUSY', database_code: '57014', attempt_id: recorder.id }, true);
    }
    throw error;
  }
}

/** Cycle 15 (A6): the whole export call, from its start. The MCP route allows 180 s (the connector about 240 s). */
export const EXPORT_BUDGET_MS = 140_000;
/** The most advanced lane with people in it: Final, then the Shortlist (picked), then the Selection (everyone). */
async function fullestLane(ctx: JourneyContext, workspaceId: string): Promise<Lane> {
  const count = (await optional(ctx.call<{ assignment_count: LaneCounts }>('get_workspace_summary', { workspace_id: workspaceId }).then(result => result.data.assignment_count))) ?? null;
  if (!count) return 'selection';
  return (count.final ?? 0) > 0 ? 'final' : count.selection > 0 ? 'selection' : 'shortlist';
}

async function packageRounds(ctx: JourneyContext, workspaceId: string, series: PresentationSeries, lane: Lane, format: ExportFormat, key: string, recorder: ExportRecorder, deadline: number) {
  // The packaging steps are keyed by the draft too: the same key after an edit packages the edited presentation
  // instead of replaying the earlier (older) file.
  const draft = await optional(ctx.call<{ draft_revision: number }>('get_workspace', { workspace_id: workspaceId }).then(result => result.data.draft_revision));
  const sleep = ctx.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms))); const now = ctx.now ?? Date.now;
  // A render this call started: later rounds only read its state (no second review or capture while it renders).
  let follow: string | undefined;
  for (let round = 0; round < 6; round++) {
    await recorder.update({ stage: follow ? 'rendering' : 'reviewing' });
    const status = await ctx.packageLane!(series.id, format, stepKey(key, 'package', format, ...(draft === null ? [] : [`draft-${draft}`]), round), follow ? { followVersionId: follow } : undefined);
    recorder.add(status.timings);
    if (status.state === 'ready' && status.version_id) {
      const url = downloadLink(ctx.appOrigin, status.version_id, format);
      return { summary: `The ${LANE_NAME[lane]} ${LABEL[format]} is ready${status.version_no ? ` (version ${status.version_no})` : ''}. Give the person this link: ${url}`,
        status: 'ready', stage: 'finished' as const, error_code: null, format, lane: laneId(lane), series_id: series.id, version_id: status.version_id, version_no: status.version_no, filename: status.download?.filename ?? null,
        download_url: url, link_note: 'Opens the file for anyone signed in to Studio who may see this presentation.', blocking: [], job_id: null,
        next_actions: [{ tool: 'check_export', arguments: { version_id: status.version_id }, why: 'Check what the client will see in this file.' }] satisfies NextAction[] };
    }
    if (status.state === 'blocked' || status.state === 'failed') {
      return { summary: `The ${LANE_NAME[lane]} cannot be exported yet: ${status.blocking.map(row => row.message).join(' ') || 'rendering failed'}.`, status: status.state,
        stage: (status.state === 'failed' ? 'rendering' : 'reviewing') as ExportAttemptStage, error_code: status.blocking[0]?.code ?? (status.state === 'failed' ? 'PRESENTATION_FAILED' : 'EXPORT_BLOCKED'),
        format, lane: laneId(lane), series_id: series.id, version_id: status.version_id, version_no: status.version_no, download_url: null, blocking: status.blocking, job_id: status.job_id,
        next_actions: [] as NextAction[] };
    }
    // measuring or rendering: follow the job, then package again (a finished fit or render is reused).
    if (!status.job_id) break;
    const stage: ExportAttemptStage = status.state === 'measuring' ? 'measuring' : 'rendering';
    if (status.state === 'rendering' && status.version_id) follow = status.version_id; else follow = undefined;
    await recorder.update({ stage, version_id: status.version_id, job_id: status.job_id });
    const waitStarted = now();
    let job = (await ctx.call<Job>('get_job', { job_id: status.job_id })).data;
    const ended = (value: string) => ['succeeded', 'failed', 'cancelled', 'waiting_for_input'].includes(value);
    while (!ended(job.status) && now() < deadline) { await sleep(Math.min(1000, Math.max(0, deadline - now()))); job = (await ctx.call<Job>('get_job', { job_id: status.job_id })).data; }
    recorder.add({ [status.state === 'measuring' ? 'wait_measure_ms' : 'wait_render_ms']: now() - waitStarted });
    // c22: the slides changed while the layout was measured (INPUT_CHANGED): measure what is there now.
    if (status.state === 'measuring' && (job.status === 'waiting_for_input' || job.error?.code === 'INPUT_CHANGED')) { follow = undefined; continue; }
    if (job.status === 'failed' || job.status === 'cancelled' || job.status === 'waiting_for_input') {
      return { summary: `Export stopped: ${job.error?.message ?? `the ${status.state === 'measuring' ? 'layout check' : 'render'} ${job.status}`}.`, status: 'failed', stage, error_code: job.error?.code ?? `JOB_${job.status.toUpperCase()}`,
        format, lane: laneId(lane), series_id: series.id, version_id: status.version_id, version_no: status.version_no, download_url: null, blocking: [], job_id: status.job_id, next_actions: [] as NextAction[] };
    }
    if (now() >= deadline) {
      return { summary: `The ${LANE_NAME[lane]} ${LABEL[format]} is still being ${status.state === 'measuring' ? 'measured' : 'rendered'}.`, status: 'pending', stage, error_code: null, format, lane: laneId(lane), series_id: series.id,
        version_id: status.version_id, version_no: status.version_no, download_url: null, blocking: [], job_id: status.job_id,
        next_actions: [{ tool: 'wait_for_job', arguments: { job_id: status.job_id }, why: 'Wait for it, then call export again with the same arguments and idempotency_key.' }] satisfies NextAction[] };
    }
    // A finished render: the next round reads the version. A finished measurement: the next round reviews again.
    if (job.status !== 'succeeded') follow = undefined;
  }
  invalid('The export did not settle. Wait a minute, then call export again with a new idempotency_key.');
}

/** Recent export attempts of a project's presentation, newest first, in words: for project_status and check_export.
 * Returns [] when attempt records are not available. */
export async function recentExportAttempts(ctx: JourneyContext, workspaceId: string, options: { series_id?: string; limit?: number } = {}) {
  if (!ctx.exportAttempts) return [];
  const rows = await ctx.exportAttempts.list(workspaceId, { limit: options.limit ?? 5, ...(options.series_id ? { series_id: options.series_id } : {}) }).catch(() => [] as ExportAttempt[]);
  return rows.map(row => ({ id: row.id, lane: isLane(row.lane) ? laneId(row.lane) : row.lane, format: row.format, status: row.status, stage: row.stage, started_at: row.started_at, duration_ms: row.duration_ms,
    stage_ms: row.stage_ms, error: row.error, version_id: row.version_id, job_id: row.job_id, summary: attemptWords(row) }));
}
function attemptWords(row: ExportAttempt): string {
  const when = row.duration_ms === null ? '' : ` after ${Math.max(1, Math.round(row.duration_ms / 1000))} s`;
  const what = `${isLane(row.lane) ? LANE_NAME[row.lane] : row.lane} ${row.format.toUpperCase()}`;
  switch (row.status) {
    case 'ready': return `${what} exported${when}.`;
    case 'pending': return `${what} was still rendering when the call ended${when}.`;
    case 'blocked': return `${what} was blocked${when}: ${row.error?.detail ?? 'something on the slides stops a file'}`;
    case 'failed': return `${what} failed${when} at ${row.stage}: ${row.error?.code ?? 'error'}${row.error?.detail ? ` (${row.error.detail})` : ''}`;
    case 'abandoned': return `${what} stopped without an answer at ${row.stage} (the call was cut off).`;
    default: return `${what} is in progress (${row.stage}).`;
  }
}

interface VersionSlide { order: number; kind: string; role_label: string | null; slot_label: string | null; position: string | null; candidate_id: string | null;
  fields: Record<string, string | null> | null; frame_asset_ids: string[]; video_asset_id: string | null }
interface Version { id: string; series_id: string; version_no: number; status: string; input_fingerprint: string; template_version: string; created_at: string; slides: VersionSlide[] }
interface Review { input_fingerprint: string; issues: { code: string; severity: string; message: string; entity_id: string | null }[]; fit: { status: string; overflows: unknown[] } }

/** What the client will see in a saved export: slide by slide, whether the draft has changed since, and the slides' pictures as one image. */
export async function checkExport(ctx: JourneyContext, input: { version_id?: string; workspace_id?: string; lane?: string; pictures?: boolean }) {
  let versionId = input.version_id;
  let series: PresentationSeries | null = null;
  if (!versionId) {
    if (!input.workspace_id) invalid('Give version_id, or workspace_id with a lane.');
    const lane: Lane = input.lane === undefined ? 'selection' : parseLane(input.lane);
    series = laneSeries(await listAll<PresentationSeries>(ctx.call, 'list_presentation_series', { workspace_id: input.workspace_id }), lane);
    if (!series?.latest_ready_version_id) {
      // Not exported yet: say what the last tries ran into, when there were any.
      const tried = series ? await recentExportAttempts(ctx, input.workspace_id, { series_id: series.id, limit: 1 }) : [];
      invalid(`The ${LANE_NAME[lane]} has not been exported yet.${tried[0] ? ` Last try: ${tried[0].summary}` : ''} Use export first.`);
    }
    versionId = series.latest_ready_version_id;
  }
  const version = (await ctx.call<Version>('get_version', { version_id: versionId })).data;
  const seriesRow = series ?? (await ctx.call<PresentationSeries>('get_presentation_series', { series_id: version.series_id })).data;
  const workspaceId = input.workspace_id ?? seriesRow.workspace_id;
  const versionLane: Lane = isLane(seriesRow.output_type) ? seriesRow.output_type : 'selection';
  const [review, attempts] = await Promise.all([optional(ctx.call<Review>('get_workspace_review', { workspace_id: workspaceId, series_id: version.series_id }).then(result => result.data)),
    recentExportAttempts(ctx, workspaceId, { series_id: version.series_id, limit: 5 })]);
  const slides = [...version.slides].sort((a, b) => a.order - b.order).map(slide => ({ order: slide.order, kind: slide.kind, role: slide.role_label, slot: slide.slot_label,
    position: slide.position, candidate_id: slide.candidate_id, person: slide.fields?.name_or_id ?? null,
    fields: slide.fields ? Object.fromEntries(Object.entries(slide.fields).filter(([, value]) => value !== null && value !== '')) : null,
    has_picture: slide.frame_asset_ids.length > 0, has_video: Boolean(slide.video_asset_id) }));
  const people = slides.filter(slide => slide.candidate_id);
  const missingPictures = people.filter(slide => !slide.has_picture).map(slide => slide.person ?? 'Not provided');
  let image = null; let legend: { number: number; title: string }[] = [];
  if (input.pictures !== false) {
    const withPictures = version.slides.filter(slide => slide.frame_asset_ids.length).sort((a, b) => a.order - b.order).slice(0, 16);
    if (withPictures.length) {
      const bytes = await mapLimit(withPictures, 4, async slide => {
        try { return await ctx.images.media(slide.frame_asset_ids[0]); } catch { try { return await ctx.images.photo(slide.frame_asset_ids[0]); } catch { return null; } }
      });
      legend = withPictures.map((slide, index) => ({ number: index + 1, title: `${slide.fields?.name_or_id ?? 'Not provided'} (${slide.role_label ?? 'role'})` }));
      image = { ...(await drawSheet(withPictures.map((_slide, index) => ({ label: index + 1, bytes: bytes[index] })))), caption: `Version ${version.version_no}: slide pictures` };
    }
  }
  const upToDate = review ? review.input_fingerprint === version.input_fingerprint : null;
  const blocking = review?.issues.filter(issue => issue.severity === 'blocking') ?? [];
  const notes = [`Version ${version.version_no} (${version.status}), ${slides.length} slides, ${people.length} people, template ${version.template_version}.`];
  if (upToDate === false) notes.push('The presentation has changed since this export; export again to include the changes.');
  if (missingPictures.length) notes.push(`No picture: ${missingPictures.join(', ')}.`);
  if (blocking.length) notes.push(`${blocking.length} issue(s) would block a new export.`);
  const lastProblem = attempts.find(row => row.status === 'failed' || row.status === 'abandoned' || row.status === 'blocked');
  if (lastProblem && attempts[0]?.id === lastProblem.id) notes.push(`Latest export try: ${lastProblem.summary}`);
  return { summary: notes.join(' '), version: { id: version.id, version_no: version.version_no, status: version.status, created_at: version.created_at, template_version: version.template_version },
    up_to_date: upToDate, slides, missing_pictures: missingPictures, current_issues: blocking.map(issue => ({ code: issue.code, message: issue.message })), legend, image, attempts,
    next_actions: (upToDate === false ? [{ tool: 'export', arguments: { workspace_id: workspaceId, body: { lane: laneId(versionLane), format: 'pdf' } },
      why: 'Export the current presentation (send a new idempotency_key).' }] : []) satisfies NextAction[] };
}

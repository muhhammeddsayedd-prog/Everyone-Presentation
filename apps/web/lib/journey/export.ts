import type { PresentationSeries } from '@eps/domain';
import { laneSeries } from '../../components/workspace/lanes';
import { contactSheet as drawSheet } from './images';
import { invalid, isLane, listAll, mapLimit, optional, type ExportFormat, type JourneyContext, type Lane, type NextAction } from './context';
import { requireKey, stepKey } from './writes-common';

const FORMATS: ExportFormat[] = ['pdf', 'pptx', 'keynote'];
const LABEL: Record<ExportFormat, string> = { pdf: 'PDF', pptx: 'PowerPoint', keynote: 'Keynote' };
interface Job { status: string; error: { message: string } | null }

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

/** Download a lane at any time as PDF, PowerPoint or Keynote: measures and renders when needed (content already rendered is
 * reused), then answers a download link. Waits up to about 45 s; if the file is not ready yet, call again with the same key. */
export async function exportPresentation(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  if (!ctx.packageLane) invalid('Exports are not available in this server composition.');
  const lane: Lane = body.lane === undefined ? 'selection' : isLane(body.lane) ? body.lane : invalid('lane is shortlist, selection or final.');
  const format = (body.format ?? 'pdf') as ExportFormat;
  if (!FORMATS.includes(format)) invalid('format is pdf, pptx or keynote.');
  const series = await seriesFor(ctx, workspaceId, lane, key);
  // The packaging steps are keyed by the draft too: the same key after an edit packages the edited presentation
  // instead of replaying the earlier (older) file.
  const draft = await optional(ctx.call<{ draft_revision: number }>('get_workspace', { workspace_id: workspaceId }).then(result => result.data.draft_revision));
  const sleep = ctx.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms))); const now = ctx.now ?? Date.now;
  const deadline = now() + 45_000;
  for (let round = 0; round < 6; round++) {
    const status = await ctx.packageLane(series.id, format, stepKey(key, 'package', format, ...(draft === null ? [] : [`draft-${draft}`]), round));
    if (status.state === 'ready' && status.version_id) {
      const url = downloadLink(ctx.appOrigin, status.version_id, format);
      return { summary: `The ${lane} ${LABEL[format]} is ready${status.version_no ? ` (version ${status.version_no})` : ''}. Give the person this link: ${url}`,
        status: 'ready', format, lane, series_id: series.id, version_id: status.version_id, version_no: status.version_no, filename: status.download?.filename ?? null,
        download_url: url, link_note: 'Opens the file for anyone signed in to Studio who may see this presentation.', blocking: [], job_id: null,
        next_actions: [{ tool: 'check_export', arguments: { version_id: status.version_id }, why: 'Check what the client will see in this file.' }] satisfies NextAction[] };
    }
    if (status.state === 'blocked' || status.state === 'failed') {
      return { summary: `The ${lane} cannot be exported yet: ${status.blocking.map(row => row.message).join(' ') || 'rendering failed'}.`, status: status.state, format, lane,
        series_id: series.id, version_id: status.version_id, version_no: status.version_no, download_url: null, blocking: status.blocking, job_id: status.job_id,
        next_actions: [] as NextAction[] };
    }
    // measuring or rendering: follow the job, then package again (a finished fit or render is reused).
    if (!status.job_id) break;
    let job = (await ctx.call<Job>('get_job', { job_id: status.job_id })).data;
    const ended = (value: string) => ['succeeded', 'failed', 'cancelled', 'waiting_for_input'].includes(value);
    while (!ended(job.status) && now() < deadline) { await sleep(2000); job = (await ctx.call<Job>('get_job', { job_id: status.job_id })).data; }
    if (job.status === 'failed' || job.status === 'cancelled' || job.status === 'waiting_for_input') {
      return { summary: `Export stopped: ${job.error?.message ?? `the ${status.state === 'measuring' ? 'layout check' : 'render'} ${job.status}`}.`, status: 'failed', format, lane, series_id: series.id,
        version_id: status.version_id, version_no: status.version_no, download_url: null, blocking: [], job_id: status.job_id, next_actions: [] as NextAction[] };
    }
    if (now() >= deadline) {
      return { summary: `The ${lane} ${LABEL[format]} is still being ${status.state === 'measuring' ? 'measured' : 'rendered'}.`, status: 'pending', format, lane, series_id: series.id,
        version_id: status.version_id, version_no: status.version_no, download_url: null, blocking: [], job_id: status.job_id,
        next_actions: [{ tool: 'wait_for_job', arguments: { job_id: status.job_id }, why: 'Wait for it, then call export again with the same arguments and idempotency_key.' }] satisfies NextAction[] };
    }
  }
  invalid('The export did not settle. Wait a minute, then call export again with a new idempotency_key.');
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
    const lane: Lane = input.lane === undefined ? 'selection' : isLane(input.lane) ? input.lane : invalid('lane is shortlist, selection or final.');
    series = laneSeries(await listAll<PresentationSeries>(ctx.call, 'list_presentation_series', { workspace_id: input.workspace_id }), lane);
    versionId = series?.latest_ready_version_id ?? invalid(`The ${lane} has not been exported yet. Use export first.`);
  }
  const version = (await ctx.call<Version>('get_version', { version_id: versionId })).data;
  const seriesRow = series ?? (await ctx.call<PresentationSeries>('get_presentation_series', { series_id: version.series_id })).data;
  const workspaceId = input.workspace_id ?? seriesRow.workspace_id;
  const versionLane: Lane = isLane(seriesRow.output_type) ? seriesRow.output_type : 'selection';
  const review = await optional(ctx.call<Review>('get_workspace_review', { workspace_id: workspaceId, series_id: version.series_id }).then(result => result.data));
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
  return { summary: notes.join(' '), version: { id: version.id, version_no: version.version_no, status: version.status, created_at: version.created_at, template_version: version.template_version },
    up_to_date: upToDate, slides, missing_pictures: missingPictures, current_issues: blocking.map(issue => ({ code: issue.code, message: issue.message })), legend, image,
    next_actions: (upToDate === false ? [{ tool: 'export', arguments: { workspace_id: workspaceId, body: { lane: versionLane, format: 'pdf' } },
      why: 'Export the current presentation (send a new idempotency_key).' }] : []) satisfies NextAction[] };
}

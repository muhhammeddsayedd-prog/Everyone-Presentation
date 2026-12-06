import { createHash } from 'node:crypto';
import { invalid, type JourneyContext, type NextAction, type UploadTarget } from './context';
import { requireKey, stepKey } from './writes-common';

/** What can come in, through which existing upload purpose, how large, and in which formats (the upload's own
 * checks still verify size, hash, magic bytes and decoding after transfer). */
const KINDS = {
  breakdown: { purpose: 'specs', maxBytes: 20 * 1048576, types: ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain'], process: true },
  logo: { purpose: 'client_logo', maxBytes: 5 * 1048576, types: ['image/png', 'image/jpeg', 'image/webp'], process: false },
  agency_logo: { purpose: 'client_logo', maxBytes: 5 * 1048576, types: ['image/png', 'image/jpeg', 'image/webp'], process: false },
  video: { purpose: 'candidate_video', maxBytes: 100 * 1048576, types: ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska'], process: true },
  supporting_file: { purpose: 'candidate_support', maxBytes: 20 * 1048576, types: ['image/png', 'image/jpeg', 'image/webp', 'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain'], process: false },
} as const;
type Kind = keyof typeof KINDS;
const TYPE_LABEL: Record<Kind, string> = { breakdown: 'PDF, Word or text', logo: 'PNG, JPEG or WebP', agency_logo: 'PNG, JPEG or WebP', video: 'MP4, MOV, WebM or MKV', supporting_file: 'image, PDF, Word or text' };

/** Bring a file in from a shared link (Google Drive "anyone with the link", Dropbox, public https), or, without a link,
 * get the Studio page where the person can drop it. Breakdowns are then read into roles; tapes are scanned into a person. */
export async function bringInFile(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  const kind = (Object.keys(KINDS) as Kind[]).includes(body.kind as Kind) ? body.kind as Kind : invalid('kind is breakdown, logo, agency_logo, video or supporting_file.');
  const spec = KINDS[kind];
  if (kind === 'supporting_file' && typeof body.candidate_id !== 'string') invalid('A supporting file belongs to a person: give candidate_id.');
  const workspace = (await ctx.call<{ id: string; project_id: string; row_version: number; active_output: string }>('get_workspace', { workspace_id: workspaceId })).data;
  if (typeof body.link !== 'string' || !body.link.trim()) {
    const origin = ctx.appOrigin ?? '';
    const page = kind === 'breakdown' ? `${origin}/projects/${workspace.project_id}/start` : `${origin}/projects/${workspace.project_id}/casting/${workspace.id}/${workspace.active_output}`;
    const where = kind === 'breakdown' ? 'the breakdown step' : kind === 'video' || kind === 'supporting_file' ? 'Upload in the People tray (or the person\'s profile for supporting files)' : 'the logo card in Project settings';
    return { summary: `Ask the person to open ${page} and use ${where}. Or share the file as a Google Drive or Dropbox link and call bring_in_file again with link.`,
      status: 'upload_page', kind, upload_page: page, asset_id: null, job_id: null, next_actions: [] as NextAction[] };
  }
  if (!ctx.files) invalid('Importing from links is not available in this server composition.');
  const file = await ctx.files.fetch(body.link, spec.maxBytes);
  if (!(spec.types as readonly string[]).includes(file.mimeType)) invalid(`That is a ${file.mimeType} file; ${kind.replace('_', ' ')} accepts ${TYPE_LABEL[kind]}.`);
  const sha256 = createHash('sha256').update(file.bytes).digest('hex');
  const session = (await ctx.call<UploadTarget>('create_upload_session', { idempotency_key: stepKey(key, 'session', sha256), body: { purpose: spec.purpose, workspace_id: workspaceId,
    ...(typeof body.candidate_id === 'string' ? { candidate_id: body.candidate_id } : {}), filename: file.filename, mime_type: file.mimeType, size_bytes: file.bytes.byteLength, sha256 } })).data;
  if (session.protocol === 'tus') await ctx.files.tus(session, file.bytes);
  else await ctx.files.put(session, file.bytes, file.mimeType);
  const completed = (await ctx.call<{ asset: { id: string }; processing_job_id: string | null }>('complete_upload', { upload_id: session.id, idempotency_key: stepKey(key, 'complete', session.id),
    body: { actual_size_bytes: file.bytes.byteLength, sha256, start_processing: spec.process } })).data;
  const assetId = completed.asset.id;
  const next_actions: NextAction[] = [];
  if (kind === 'logo' || kind === 'agency_logo') {
    const fresh = (await ctx.call<{ row_version: number }>('get_workspace', { workspace_id: workspaceId })).data;
    await ctx.call('update_workspace', { workspace_id: workspaceId, idempotency_key: stepKey(key, 'logo', assetId),
      body: { row_version: fresh.row_version, [kind === 'logo' ? 'logo_asset_id' : 'agency_logo_asset_id']: assetId } });
  }
  if (completed.processing_job_id) next_actions.push({ tool: 'wait_for_job', arguments: { job_id: completed.processing_job_id },
    why: kind === 'breakdown' ? 'The brief is being read into roles.' : 'The tape is being scanned: transcript, facts and frames.' });
  const done = { breakdown: 'is being read into roles', logo: 'is now the client logo', agency_logo: 'is now the agency logo', video: 'is being scanned', supporting_file: 'is attached to the person' }[kind];
  return { summary: `"${file.filename}" (${(file.bytes.byteLength / 1048576).toFixed(1)} MB from ${file.sourceHost}) ${done}.`, status: 'imported', kind, upload_page: null,
    asset_id: assetId, job_id: completed.processing_job_id ?? null, filename: file.filename, next_actions };
}

import { createHash } from 'node:crypto';
import { DomainError } from '@eps/domain';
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
const NOUN: Record<Kind, string> = { breakdown: 'breakdown', logo: 'logo', agency_logo: 'agency logo', video: 'tape', supporting_file: 'file' };

interface WorkspaceRef { id: string; project_id: string; active_output: string }
/** The Studio page where the person can drop the file themselves, and where on it. */
export function uploadPlace(origin: string, workspace: WorkspaceRef, kind: Kind | null) {
  const page = kind === 'breakdown' ? `${origin}/projects/${workspace.project_id}/start` : `${origin}/projects/${workspace.project_id}/casting/${workspace.id}/${workspace.active_output}`;
  const where = kind === 'breakdown' ? 'the breakdown step' : kind === 'video' || kind === 'supporting_file' ? 'Upload in the People tray (or the person\'s profile for supporting files)'
    : kind === 'logo' || kind === 'agency_logo' ? 'the logo card in Project settings' : 'the upload in the People tray, the breakdown step or the logo card in Project settings';
  return { page, where };
}

/** Codes that are about the caller's access or the request itself, not about the file: they keep their own text. */
const NOT_ABOUT_THE_FILE = new Set(['CAPABILITY_REQUIRED', 'AUTH_REQUIRED', 'ACCESS_DENIED', 'IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_KEY_REUSED', 'DEPENDENCY_UNAVAILABLE']);
/** Cycle 14: every file refusal carries the upload page and a sentence for the person. */
export function fileRefusal(error: unknown, place: { page: string; where: string }, kind: Kind | null): unknown {
  if (!(error instanceof DomainError) || NOT_ABOUT_THE_FILE.has(error.code) || typeof error.details?.upload_page === 'string') return error;
  const what = kind ? `the ${NOUN[kind]}` : 'the file';
  const reason = error.message.replace(/\s+$/u, '').replace(/\.$/u, '');
  const say = `I couldn't bring ${what} in (${reason}). Please upload it yourself here: ${place.page} (${place.where}), or share a Google Drive or Dropbox link that anyone with the link can open.`;
  return new DomainError(error.code, `${error.message.replace(/\s+$/u, '')} Tell the person: "${say}"`, error.status, { ...(error.details ?? {}), upload_page: place.page, say }, error.retryable);
}

/** Bring a file in from a shared link (Google Drive "anyone with the link", Dropbox, public https), or, without a link,
 * get the Studio page where the person can drop it. Breakdowns are then read into roles; tapes are scanned into a person. */
export async function bringInFile(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  const workspace = (await ctx.call<WorkspaceRef & { row_version: number }>('get_workspace', { workspace_id: workspaceId })).data;
  const known = (Object.keys(KINDS) as Kind[]).includes(body.kind as Kind) ? body.kind as Kind : null;
  const place = uploadPlace(ctx.appOrigin ?? '', workspace, known);
  // Everything up to the finished upload is about the file: a refusal there points the person at the upload page.
  let kind: Kind; let file: Awaited<ReturnType<NonNullable<JourneyContext['files']>['fetch']>>; let completed: { asset: { id: string }; processing_job_id: string | null }; let sha256: string;
  try {
    kind = known ?? invalid('kind is breakdown, logo, agency_logo, video or supporting_file.');
    if (kind === 'supporting_file' && typeof body.candidate_id !== 'string') invalid('A supporting file belongs to a person: give candidate_id.');
    if (typeof body.link !== 'string' || !body.link.trim()) {
      return { summary: `Ask the person to open ${place.page} and use ${place.where}. Or share the file as a Google Drive or Dropbox link and call bring_in_file again with link.`,
        status: 'upload_page', kind, upload_page: place.page, asset_id: null, job_id: null, next_actions: [] as NextAction[] };
    }
    const spec = KINDS[kind];
    if (!ctx.files) invalid('Importing from links is not available in this server composition.');
    file = await ctx.files.fetch(body.link, spec.maxBytes);
    if (!(spec.types as readonly string[]).includes(file.mimeType)) invalid(`That is a ${file.mimeType} file; ${kind.replace('_', ' ')} accepts ${TYPE_LABEL[kind]}.`);
    sha256 = createHash('sha256').update(file.bytes).digest('hex');
    const session = (await ctx.call<UploadTarget>('create_upload_session', { idempotency_key: stepKey(key, 'session', sha256), body: { purpose: spec.purpose, workspace_id: workspaceId,
      ...(typeof body.candidate_id === 'string' ? { candidate_id: body.candidate_id } : {}), filename: file.filename, mime_type: file.mimeType, size_bytes: file.bytes.byteLength, sha256 } })).data;
    if (session.protocol === 'tus') await ctx.files.tus(session, file.bytes);
    else await ctx.files.put(session, file.bytes, file.mimeType);
    completed = (await ctx.call<{ asset: { id: string }; processing_job_id: string | null }>('complete_upload', { upload_id: session.id, idempotency_key: stepKey(key, 'complete', session.id),
      body: { actual_size_bytes: file.bytes.byteLength, sha256, start_processing: spec.process } })).data;
  } catch (error) { throw fileRefusal(error, place, known); }
  const assetId = completed.asset.id;
  const next_actions: NextAction[] = [];
  if (kind === 'logo' || kind === 'agency_logo') {
    const fresh = (await ctx.call<{ row_version: number }>('get_workspace', { workspace_id: workspaceId })).data;
    await ctx.call('update_workspace', { workspace_id: workspaceId, idempotency_key: stepKey(key, 'logo', assetId),
      body: { row_version: fresh.row_version, [kind === 'logo' ? 'logo_asset_id' : 'agency_logo_asset_id']: assetId } });
  }
  if (completed.processing_job_id) next_actions.push({ tool: 'wait_for_job', arguments: { job_id: completed.processing_job_id },
    why: kind === 'breakdown' ? 'The brief is being read into roles.' : 'The tape is being scanned: transcript, facts and frames.' });
  const done = { breakdown: 'is being read into roles', logo: "is now the logo on this presentation's slides", agency_logo: "is now the agency logo on this presentation's slides", video: 'is being scanned', supporting_file: 'is attached to the person' }[kind];
  return { summary: `"${file.filename}" (${(file.bytes.byteLength / 1048576).toFixed(1)} MB from ${file.sourceHost}) ${done}.`, status: 'imported', kind, upload_page: null,
    asset_id: assetId, job_id: completed.processing_job_id ?? null, filename: file.filename, next_actions };
}

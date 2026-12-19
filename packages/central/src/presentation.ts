import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor } from '@eps/domain';
import { downloadFilename } from '../../domain/src/download-filename.ts';
import type { ExportAttempt, PresentationOperations, PresentationVersion } from '../../domain/src/presentation-types.ts';
import { parseGenerateVersion, parseVersionListOptions } from '../../domain/src/presentation.ts';
import { parseCastingMutationContext } from '../../domain/src/casting.ts';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';
import { reviewJobDto } from './review-dto.ts';
import { presentationRecord, presentationResponseInvalid, presentationVersionDto } from './presentation-dto.ts';
import { createPresentationStorage, presentationAssetRead } from './presentation-storage.ts';
import { versionTranscript } from './presentation-transcript.ts';
/** m65 export attempt rows; any other shape is a contract break. */
export function exportAttemptDto(value: unknown): ExportAttempt {
  const row = value as Record<string, unknown> | null;
  if (!row || typeof row !== 'object' || typeof row.id !== 'string' || typeof row.series_id !== 'string' || typeof row.stage !== 'string' || typeof row.status !== 'string'
    || typeof row.started_at !== 'string' || !row.stage_ms || typeof row.stage_ms !== 'object') return presentationResponseInvalid();
  return row as unknown as ExportAttempt;
}
/** c15 (m72): built decks, private, one folder per version. Names are an HMAC the server alone can compute, so a member
 * who can write in the folder still cannot place a file the server will ever read. */
export const EXPORT_CACHE_BUCKET = 'eps-export-cache';
const EXPORT_CACHE_MAX_BYTES = 134217728; const PPTX_CACHE_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
export function exportCachePath(versionId: string, name: string): string | null {
  return UUID_PATTERN.test(versionId) && /^[a-z0-9][a-z0-9.-]{0,40}-[A-Za-z0-9_-]{43}$/u.test(name) ? `${versionId}/${name}.pptx` : null;
}
async function withTimeout<T>(work: PromiseLike<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([Promise.resolve(work), new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), ms); })]); } finally { clearTimeout(timer); }
}
export interface CentralPresentationOptions { storageOrigin: string; now?: () => number; downloadTimeoutMs?: number }
function identifier(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 200 || /[\\/\p{C}?#%]/u.test(value)) throw new DomainError('INVALID_REQUEST', 'Provide a bounded presentation identifier.', 400);
  return value;
}
const errors: Record<string, { status: number; message: string }> = {
  INPUT_CHANGED: { status: 409, message: 'Presentation inputs changed. Refresh and measure the current review before generating.' },
  FIT_MEASUREMENT_REQUIRED: { status: 409, message: 'Measure the current registered layout before generating.' },
  LAYOUT_OVERFLOW: { status: 422, message: 'Resolve the reported layout overflow before generating.' },
  TEMPLATE_UNAVAILABLE: { status: 503, message: 'The captured presentation template is unavailable.' },
  TEMPLATE_UPGRADE_REQUIRED: { status: 409, message: 'Create or select the current registered template series, refresh its review and measure it before generating.' },
  MEDIA_REFERENCE_INVALID: { status: 422, message: 'A selected presentation asset is unavailable or invalid.' },
  VERSION_NOT_READY: { status: 409, message: 'This fixed version is not ready to download.' },
  PRESENTATION_STATE_INVALID: { status: 409, message: 'The presentation state changed. Reload its saved status.' },
  PRESENTATION_LIMIT_EXCEEDED: { status: 422, message: 'This presentation exceeds the supported processing budget.' },
  SNAPSHOT_INVALID: { status: 503, message: 'The captured presentation snapshot is invalid or exceeds its supported contract.' },
  ASSET_UNAVAILABLE: { status: 503, message: 'A selected or retained presentation asset is unavailable.' },
  LAYOUT_NOT_READY: { status: 409, message: 'Measure and resolve the current presentation layout before generating.' },
  PRESENTATION_PROCESSING_UNAVAILABLE: { status: 503, message: 'Presentation rendering is not enabled.' },
  PDF_BUDGET_EXCEEDED: { status: 503, message: 'The captured presentation exceeds the technical metadata budget.' },
};
/** Verified-user facade only. Canonical transactions capture inputs and own
 * version allocation, idempotency, current permissions and ready publication. */
export async function createCentralPresentations(client: SupabaseClient, options: CentralPresentationOptions): Promise<PresentationOperations> {
  const storage = createPresentationStorage({ ...options, client });
  const identity = await verifyCentralUser(client);
  function acting(actor: Actor) { if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'The presentation actor does not match the verified session.', 403); }
  async function rpc(actor: Actor, name: string, args: Record<string, unknown>, trace?: ReturnType<typeof parseCastingMutationContext>): Promise<unknown> {
    acting(actor);
    try {
      let call = client.rpc(name, args);
      if (trace?.requestId) call = call.setHeader('X-EPS-Request-ID', trace.requestId);
      if (trace?.clientType) call = call.setHeader('X-EPS-Client-Type', trace.clientType);
      const result = await call;
      if (result.error) {
        const known = result.error.code === 'P0001' && Object.hasOwn(errors, result.error.message) ? errors[result.error.message] : null;
        if (known) throw new DomainError(result.error.message, known.message, known.status);
        const projected = centralRpcError(result.error);
        const code = result.error.code;
        if (projected.code === 'DEPENDENCY_UNAVAILABLE' && typeof code === 'string' && /^(?:[A-Z0-9]{5}|PGRST[0-9]{3})$/u.test(code)) {
          throw new DomainError('DEPENDENCY_UNAVAILABLE', `Central presentation processing is unavailable (database code ${code}).`, 503, { database_code: code }, true);
        }
        throw projected;
      }
      return result.data;
    } catch (error) { if (error instanceof DomainError) throw error; throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Central presentation processing is temporarily unavailable.', 503, {}, true); }
  }
  async function getVersion(actor: Actor, versionId: string) {
    acting(actor); const id = identifier(versionId); const version = presentationVersionDto(await rpc(actor, 'eps_get_version', { p_version_id: id }));
    if (version.id !== id) presentationResponseInvalid(); return version;
  }
  async function asset(actor: Actor, versionId: string, assetId: string, purpose: 'pdf' | 'video' | 'frame' | 'logo') {
    const id = identifier(assetId); const result = presentationAssetRead(await rpc(actor, 'eps_get_version_asset', { p_version_id: versionId, p_asset_id: id, p_purpose: purpose }));
    const expected = { pdf: 'presentation_pdf', video: 'candidate_video', frame: 'candidate_frame', logo: 'client_logo' }[purpose];
    // Template 1.4.0 portraits may be archive photos; they are read as fixed-version images like frames.
    if (result.asset.id !== id || result.asset.purpose !== expected && !(purpose === 'frame' && result.asset.purpose === 'candidate_photo')) presentationResponseInvalid(); return result;
  }
  async function pdfAsset(actor: Actor, versionId: string, known?: PresentationVersion) {
    const version = known && known.id === versionId ? known : await getVersion(actor, versionId);
    if (version.status !== 'ready' || !version.pdf_asset_id) throw new DomainError('VERSION_NOT_READY', 'This fixed version is not ready to download.', 409);
    return { version, source: await asset(actor, version.id, version.pdf_asset_id, 'pdf'), filename: downloadFilename(version.render_context.cover.project_name, version.render_context.cover.output_type, version.created_at, 'pdf') };
  }
  return {
    getVersion,
    async listVersions(actor, seriesId, value = {}) {
      acting(actor); const id = identifier(seriesId); const input = parseVersionListOptions(value);
      const result = presentationRecord(await rpc(actor, 'eps_list_versions', { p_series_id: id, p_options: input }), ['data', 'page']);
      const page = presentationRecord(result.page, ['next_cursor']);
      if (!Array.isArray(result.data) || result.data.length > input.limit! || !(page.next_cursor === null || typeof page.next_cursor === 'string' && page.next_cursor.length > 0 && page.next_cursor.length <= 4000)) presentationResponseInvalid();
      const data = result.data.map(presentationVersionDto);
      if (new Set(data.map(row => row.id)).size !== data.length || data.some(row => row.series_id !== id)) presentationResponseInvalid();
      return { data, page: { next_cursor: page.next_cursor as string | null } };
    },
    async generateVersion(actor, seriesId, value, metadata, options) {
      // The public input never carries reuse_checked_review (parseGenerateVersion refuses it); only a caller that has just
      // reviewed adds it through options (m65 opt-in early reuse).
      acting(actor); const id = identifier(seriesId); const input = { ...parseGenerateVersion(value), ...(options?.reuseCheckedReview === true ? { reuse_checked_review: true } : {}) };
      if (typeof metadata?.idempotencyKey !== 'string' || metadata.idempotencyKey.length < 16 || metadata.idempotencyKey.length > 200) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide a stable Idempotency-Key between 16 and 200 characters.', 400);
      const trace = parseCastingMutationContext(metadata);
      const response = await rpc(actor, 'eps_generate_version', { p_series_id: id, p_input: input, p_idempotency_key: trace.idempotencyKey }, trace);
      try { return reviewJobDto(response); } catch { return presentationResponseInvalid(); }
    },
    async downloadVersionPdf(actor, versionId, known) {
      acting(actor); const { version, source, filename } = await pdfAsset(actor, versionId, known); const access = await storage.sign(source, filename);
      return { version_id: version.id, download_url: access.url, expires_at: access.expires_at, filename, size_bytes: source.asset.size_bytes, ...(source.asset.sha256 ? { sha256: source.asset.sha256 } : {}) };
    },
    async playVersionMedia(actor, versionId, assetId) {
      const version = await getVersion(actor, versionId); const id = identifier(assetId);
      if (!version.slides.some(slide => slide.video_asset_id === id)) throw new DomainError('RESOURCE_NOT_FOUND', 'This original video does not belong to the fixed version.', 404);
      const source = await asset(actor, version.id, id, 'video'); const transcript = versionTranscript(source.transcript, version.id, id); const access = await storage.sign(source);
      return { asset_id: id, ...access, mime_type: source.asset.mime_type, source_version_id: version.id, transcript };
    },
    async getVersionMediaContent(actor, versionId, assetId, known) {
      // An export reads every image of one version: it passes the version it already read instead of reading it per image.
      acting(actor); const version = known && known.id === versionId ? known : await getVersion(actor, versionId); const id = identifier(assetId);
      const portrait = (version.render_context.presentation?.slides ?? []).some(slide => slide.portrait?.asset_id === id);
      const purpose = portrait || version.slides.some(slide => slide.frame_asset_ids.includes(id)) ? 'frame' : version.slides.some(slide => slide.logo_asset_id === id) || version.render_context.cover.agency_logo_asset_id === id ? 'logo' : null;
      if (!purpose) {
        if (version.slides.some(slide => slide.video_asset_id === id)) throw new DomainError('USE_PLAYBACK', 'Use fixed-version playback for this original video.', 409);
        throw new DomainError('RESOURCE_NOT_FOUND', 'This image does not belong to the fixed version.', 404);
      }
      return storage.read(await asset(actor, version.id, id, purpose));
    },
    async getVersionPdfContent(actor, versionId) {
      const { source, filename } = await pdfAsset(actor, versionId); return { ...await storage.read(source), filename };
    },
    async startExportAttempt(actor, seriesId, input) {
      return exportAttemptDto(await rpc(actor, 'eps_start_export_attempt', { p_series_id: identifier(seriesId), p_input: input }));
    },
    async updateExportAttempt(actor, attemptId, input) {
      const body = { ...input, ...(input.error_detail ? { error_detail: input.error_detail.slice(0, 1000) } : {}) };
      return exportAttemptDto(await rpc(actor, 'eps_update_export_attempt', { p_attempt_id: identifier(attemptId), p_input: body }));
    },
    async listExportAttempts(actor, workspaceId, options = {}) {
      const result = presentationRecord(await rpc(actor, 'eps_list_export_attempts', { p_workspace_id: identifier(workspaceId), p_options: options }), ['data']);
      if (!Array.isArray(result.data)) presentationResponseInvalid();
      return (result.data as unknown[]).map(exportAttemptDto);
    },
    async readExportCache(actor, versionId, name) {
      acting(actor); const path = exportCachePath(versionId, name); if (!path) return null;
      try {
        const result = await withTimeout(client.storage.from(EXPORT_CACHE_BUCKET).download(path, {}, { cache: 'no-store' }), options.downloadTimeoutMs ?? 30000);
        if (!result || result.error || !result.data) return null;
        const bytes = new Uint8Array(await result.data.arrayBuffer());
        // A deck is a zip; anything else (or an oversized object) is ignored and rebuilt.
        return bytes.byteLength > 4 && bytes.byteLength <= EXPORT_CACHE_MAX_BYTES && bytes[0] === 0x50 && bytes[1] === 0x4b ? bytes : null;
      } catch { return null; }
    },
    async writeExportCache(actor, versionId, name, bytes) {
      acting(actor); const path = exportCachePath(versionId, name); if (!path || !bytes.byteLength || bytes.byteLength > EXPORT_CACHE_MAX_BYTES) return false;
      try {
        const result = await withTimeout(client.storage.from(EXPORT_CACHE_BUCKET).upload(path, bytes, { contentType: PPTX_CACHE_MIME, upsert: false, cacheControl: '0' }), 60000);
        return Boolean(result && !result.error);
      } catch { return false; }
    },
  };
}

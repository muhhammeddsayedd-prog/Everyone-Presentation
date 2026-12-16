// c18 Bring in cast: the start call, then every new tape and photo, a few at a time. Each step's idempotency key comes
// from the batch id and the file's path, so running the same folder again repeats nothing that finished.
import type { UploadCompletion, UploadSession } from '@eps/domain';
import type { CastIntakeStartRow } from '../../../../packages/domain/src/cast-intake';
import { api, ApiError } from '../../components/api';
import { transferTus } from '../resumable-transfer';
import { preparePhoto, sha256Hex, FULL_HASH_LIMIT } from './fingerprint';
import type { IntakePlan, UploadItem } from './plan';
import { fileKey } from './plan';

export type ItemState = 'waiting' | 'working' | 'done' | 'already' | 'failed' | 'blocked';
export interface ItemStatus { path: string; ref: string; kind: UploadItem['kind']; state: ItemState; message?: string; sent?: number; jobId?: string }

const VIDEO_TYPES: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska' };
export function tapeMime(path: string): string | null { return VIDEO_TYPES[path.split('.').at(-1)?.toLowerCase() ?? ''] ?? null; }
/** The stored filename: the file's own name, without folders or control characters, at most 255 characters. */
export function storedName(path: string): string {
  const name = (path.split('/').at(-1) ?? 'file').replace(/[\p{C}\\]/gu, '').trim() || 'file';
  if (name.length <= 255) return name;
  const dot = name.lastIndexOf('.'); const ext = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : '';
  return name.slice(0, 255 - ext.length) + ext;
}

export interface RunOptions {
  /** null: library only (no project); workspace_id is then left out of every call. */
  batchId: string; workspaceId: string | null; storageOrigin: string;
  files: ReadonlyMap<string, File>;
  /** Whole-file sha256 already made while checking (tapes up to 64 MiB, every photo). */
  digests: ReadonlyMap<string, string>;
  /** Each photo's perceptual hash made while checking; stored with the photo so later checks find it. */
  photoHashes?: ReadonlyMap<string, string>;
  onStatus: (status: ItemStatus) => void;
  onStarted?: (rows: CastIntakeStartRow[]) => void;
  /** A tape's scan job (the bell follows it). */
  onTapeQueued?: (jobId: string, fileName: string) => void;
  signal?: AbortSignal;
  tapesAtOnce?: number; photosAtOnce?: number;
}

/** The project the files go through, or nothing in the library. */
function where(options: Pick<RunOptions, 'workspaceId'>): { workspace_id?: string } { return options.workspaceId ? { workspace_id: options.workspaceId } : {}; }

function message(error: unknown): string { return error instanceof Error ? error.message : 'This file could not be sent.'; }

async function sendTape(item: UploadItem, candidateId: string, options: RunOptions): Promise<Partial<ItemStatus>> {
  const file = options.files.get(item.path); const mime = tapeMime(item.path);
  if (!file) return { state: 'blocked', message: 'The file is no longer available. Drop the folder again to continue.' };
  if (!mime) return { state: 'blocked', message: 'This video type cannot be uploaded.' };
  const sha256 = options.digests.get(item.path) ?? (file.size <= 256 * 1024 * 1024 ? await sha256Hex(file) : undefined);
  options.signal?.throwIfAborted();
  const reserveKey = await fileKey(options.batchId, `${item.path}\u0000${sha256 ?? file.size}`, 'tape-reserve');
  const session = (await api<UploadSession>('/api/v1/uploads', { method: 'POST', signal: options.signal, headers: { 'Idempotency-Key': reserveKey },
    body: JSON.stringify({ purpose: 'candidate_video', ...where(options), candidate_id: candidateId, batch_id: options.batchId,
      filename: storedName(item.path), mime_type: mime, size_bytes: file.size, ...(sha256 ? { sha256 } : {}) }) })).data;
  if (session.status === 'open') {
    await transferTus({ session, expectedStorageOrigin: options.storageOrigin, file, signal: options.signal,
      onCheckpoint: progress => options.onStatus({ ...item, state: 'working', sent: progress.offset }) });
  } else if (session.status !== 'completed') return { state: 'failed', message: 'This upload was cancelled or expired. Drop the folder again.' };
  options.signal?.throwIfAborted();
  const completed = (await api<UploadCompletion>(`/api/v1/uploads/${session.id}/complete`, { method: 'POST', signal: options.signal,
    headers: { 'Idempotency-Key': await fileKey(options.batchId, `${item.path}\u0000${session.id}`, 'tape-complete') },
    body: JSON.stringify({ ...(sha256 ? { sha256 } : {}), actual_size_bytes: file.size, start_processing: true }) })).data;
  if (completed.processing_job_id) options.onTapeQueued?.(completed.processing_job_id, storedName(item.path));
  return { state: 'done', sent: file.size, ...(completed.processing_job_id ? { jobId: completed.processing_job_id } : {}) };
}

interface PhotoSession { upload_id: string; status: string; original: { upload_url: string | null }; thumb: { upload_url: string | null }; upload_headers: Record<string, string> }

async function put(url: string, body: Blob, headers: Record<string, string>, signal?: AbortSignal): Promise<void> {
  const response = await fetch(url, { method: 'PUT', body, headers, signal, credentials: 'omit' });
  // A resumed upload finds the object already stored; completion checks its bytes.
  if (!response.ok && response.status !== 409) throw new Error(`Photo storage refused the file (${response.status}).`);
}

async function sendPhoto(item: UploadItem, candidateId: string, options: RunOptions): Promise<Partial<ItemStatus>> {
  const file = options.files.get(item.path);
  if (!file) return { state: 'blocked', message: 'The file is no longer available. Drop the folder again to continue.' };
  let prepared;
  try { prepared = await preparePhoto(file); } catch { return { state: 'blocked', message: 'This browser cannot read this picture (HEIC and some formats). Convert it to JPEG first.' }; }
  options.signal?.throwIfAborted();
  const sourceKey = item.path.length <= 500 ? item.path : item.path.slice(-500);
  let session: PhotoSession;
  try {
    session = (await api<PhotoSession>('/api/v1/candidate-photo-uploads', { method: 'POST', signal: options.signal,
      headers: { 'Idempotency-Key': await fileKey(options.batchId, `${item.path}\u0000${prepared.original.sha256}`, 'photo-reserve') },
      body: JSON.stringify({ ...where(options), candidate_id: candidateId, batch_id: options.batchId, filename: sourceKey,
        size_bytes: prepared.original.blob.size, sha256: prepared.original.sha256, width: prepared.original.width, height: prepared.original.height,
        thumb_size_bytes: prepared.thumb.blob.size, thumb_sha256: prepared.thumb.sha256, thumb_width: prepared.thumb.width, thumb_height: prepared.thumb.height,
        ...(options.photoHashes?.get(item.path) ? { perceptual_hash: options.photoHashes.get(item.path) } : {}) }) })).data;
  } catch (error) {
    if (error instanceof ApiError && error.code === 'PHOTO_ALREADY_THERE') return { state: 'already', message: 'Already on this profile.' };
    throw error;
  }
  if (session.status === 'open') {
    if (!session.original.upload_url || !session.thumb.upload_url) throw new Error('The photo upload has no storage link. Try again.');
    await Promise.all([put(session.original.upload_url, prepared.original.blob, session.upload_headers, options.signal),
      put(session.thumb.upload_url, prepared.thumb.blob, session.upload_headers, options.signal)]);
  } else if (session.status !== 'completed') return { state: 'failed', message: 'This photo upload was cancelled or expired. Drop the folder again.' };
  options.signal?.throwIfAborted();
  if (session.status !== 'completed') await api(`/api/v1/candidate-photo-uploads/${session.upload_id}/complete`, { method: 'POST', signal: options.signal,
    headers: { 'Idempotency-Key': await fileKey(options.batchId, `${item.path}\u0000${session.upload_id}`, 'photo-complete') }, body: '{}' });
  return { state: 'done', sent: file.size };
}

/** Start, then upload. Resolves when every file has finished or failed (a failure never stops the others). */
export async function runIntake(plan: IntakePlan, options: RunOptions): Promise<{ rows: CastIntakeStartRow[]; statuses: ItemStatus[] }> {
  const statuses = new Map<string, ItemStatus>(plan.uploads.map(item => [item.path, { ...item, state: 'waiting' }]));
  const set = (path: string, patch: Partial<ItemStatus>) => { const next = { ...statuses.get(path)!, ...patch }; statuses.set(path, next); options.onStatus(next); };
  for (const status of statuses.values()) options.onStatus(status);
  let rows: CastIntakeStartRow[] = [];
  if (plan.people.length) {
    rows = (await api<{ batch_id: string; people: CastIntakeStartRow[] }>('/api/v1/cast-intake/start', { method: 'POST', signal: options.signal,
      body: JSON.stringify({ ...where(options), batch_id: options.batchId, people: plan.people }) })).data.people;
    options.onStarted?.(rows);
  }
  const ids = new Map(rows.map(row => [row.ref, row.candidate_id]));
  const failedRows = new Map(rows.filter(row => !row.candidate_id).map(row => [row.ref, row.error?.message ?? 'This person could not be created.']));
  async function lane(kind: UploadItem['kind'], width: number) {
    const queue = plan.uploads.filter(item => item.kind === kind); let next = 0;
    await Promise.all(Array.from({ length: Math.min(width, queue.length) }, async () => {
      while (next < queue.length) {
        if (options.signal?.aborted) return;
        const item = queue[next++]!; const candidateId = ids.get(item.ref);
        if (!candidateId) { set(item.path, { state: 'blocked', message: failedRows.get(item.ref) ?? 'This person was not created.' }); continue; }
        set(item.path, { state: 'working', message: undefined });
        try { set(item.path, await (kind === 'tape' ? sendTape(item, candidateId, options) : sendPhoto(item, candidateId, options))); }
        catch (error) {
          if (options.signal?.aborted) { set(item.path, { state: 'waiting', message: 'Paused.' }); return; }
          set(item.path, { state: 'failed', message: message(error) });
        }
      }
    }));
  }
  // Tapes are larger and use resumable transfer; photos are small and many.
  await Promise.all([lane('tape', options.tapesAtOnce ?? 3), lane('photo', options.photosAtOnce ?? 6)]);
  return { rows, statuses: [...statuses.values()] };
}

/** Bytes still to send for a plan (for the progress bar). */
export function planBytes(plan: IntakePlan, files: ReadonlyMap<string, File>): number {
  return plan.uploads.reduce((total, item) => total + (files.get(item.path)?.size ?? 0), 0);
}
export { FULL_HASH_LIMIT };

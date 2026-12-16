// c18 Bring in cast: the start call, then every new tape and photo, a few at a time. Each step's idempotency key comes
// from the batch id and the file's path, so running the same folder again repeats nothing that finished.
import type { UploadCompletion, UploadSession } from '@eps/domain';
import type { CastIntakeStartRow } from '../../../../packages/domain/src/cast-intake';
import { api } from '../../components/api';
import { transferTus } from '../resumable-transfer';
import { sha256Hex, FULL_HASH_LIMIT } from './fingerprint';
import { preparePhotoOffPage } from './photo-pool';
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
  /** A resumed run: files already sent or already there are not sent again. */
  previous?: ReadonlyMap<string, ItemStatus>;
}

/** The project the files go through, or nothing in the library. */
function where(options: Pick<RunOptions, 'workspaceId'>): { workspace_id?: string } { return options.workspaceId ? { workspace_id: options.workspaceId } : {}; }

function message(error: unknown): string { return error instanceof Error ? error.message : 'This file could not be sent.'; }

/** A reservation that expired or was cancelled is reserved once more under a key derived from it, so a folder dropped
 * again days later continues instead of meeting the same closed reservation every time. */
const CLOSED = new Set(['expired', 'cancelled']);

async function sendTape(item: UploadItem, candidateId: string, options: RunOptions): Promise<Partial<ItemStatus>> {
  const file = options.files.get(item.path); const mime = tapeMime(item.path);
  if (!file) return { state: 'blocked', message: 'The file is no longer available. Drop the folder again to continue.' };
  if (!mime) return { state: 'blocked', message: 'This video type cannot be uploaded.' };
  const sha256 = options.digests.get(item.path) ?? (file.size <= 256 * 1024 * 1024 ? await sha256Hex(file) : undefined);
  options.signal?.throwIfAborted();
  const body = JSON.stringify({ purpose: 'candidate_video', ...where(options), candidate_id: candidateId, batch_id: options.batchId,
    filename: storedName(item.path), mime_type: mime, size_bytes: file.size, ...(sha256 ? { sha256 } : {}) });
  const reserve = async (key: string) => (await api<UploadSession>('/api/v1/uploads', { method: 'POST', signal: options.signal, headers: { 'Idempotency-Key': key }, body })).data;
  let session = await reserve(await fileKey(options.batchId, `${item.path}\u0000${sha256 ?? file.size}`, 'tape-reserve'));
  if (CLOSED.has(session.status)) session = await reserve(await fileKey(options.batchId, `${item.path}\u0000${session.id}`, 'tape-reserve-again'));
  if (session.status === 'open') {
    await transferTus({ session, expectedStorageOrigin: options.storageOrigin, file, signal: options.signal,
      onCheckpoint: progress => options.onStatus({ ...item, state: 'working', sent: progress.offset }) });
  } else if (session.status !== 'completed') return { state: 'failed', message: 'This upload was closed. Drop the folder again to send it.' };
  options.signal?.throwIfAborted();
  const completed = (await api<UploadCompletion>(`/api/v1/uploads/${session.id}/complete`, { method: 'POST', signal: options.signal,
    headers: { 'Idempotency-Key': await fileKey(options.batchId, `${item.path}\u0000${session.id}`, 'tape-complete') },
    body: JSON.stringify({ ...(sha256 ? { sha256 } : {}), actual_size_bytes: file.size, start_processing: true }) })).data;
  if (completed.processing_job_id) options.onTapeQueued?.(completed.processing_job_id, storedName(item.path));
  return { state: 'done', sent: file.size, ...(completed.processing_job_id ? { jobId: completed.processing_job_id } : {}) };
}

interface PhotoSession { upload_id: string; status: string; original: { upload_url: string | null }; thumb: { upload_url: string | null }; upload_headers: Record<string, string> }
interface BatchError { code: string; message: string; status: number; retryable: boolean }
type BatchResult<T> = { ok: true; data: T } | { ok: false; error: BatchError };

/** Photos per reserve / complete call, and photo groups in flight per run. */
export const PHOTO_GROUP = 20; const PHOTO_GROUPS_AT_ONCE = 3; const PUTS_AT_ONCE = 12;

/** A small counting gate shared by one run's photo transfers. */
function gate(width: number) {
  let free = width; const waiting: (() => void)[] = [];
  return async <T,>(work: () => Promise<T>): Promise<T> => {
    if (free > 0) free--; else await new Promise<void>(resolve => waiting.push(resolve));
    try { return await work(); } finally { const next = waiting.shift(); if (next) next(); else free++; }
  };
}

async function put(url: string, body: Blob, headers: Record<string, string>, signal?: AbortSignal): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { method: 'PUT', body, headers, signal, credentials: 'omit' });
      // A resumed upload finds the object already stored; completion checks its size and checksum.
      if (response.ok || response.status === 409) return;
      if (response.status < 500 || attempt >= 2) throw new Error(`Photo storage refused the file (${response.status}).`);
    } catch (error) { if (signal?.aborted || attempt >= 2 || error instanceof Error && error.message.startsWith('Photo storage refused')) throw error; }
    await new Promise(resolve => setTimeout(resolve, 600 * (attempt + 1)));
  }
}

async function batchCall<T>(path: string, items: Record<string, unknown>[], signal?: AbortSignal): Promise<BatchResult<T>[]> {
  return (await api<BatchResult<T>[]>(path, { method: 'POST', signal, body: JSON.stringify({ items }) })).data;
}

/** One group of photos: prepare, reserve in one call, send both JPEGs of each, complete in one call. */
async function sendPhotoGroup(group: { item: UploadItem; candidateId: string }[], options: RunOptions, set: (path: string, patch: Partial<ItemStatus>) => void, transfer: ReturnType<typeof gate>) {
  const ready: { item: UploadItem; candidateId: string; prepared: Awaited<ReturnType<typeof preparePhotoOffPage>> }[] = [];
  await Promise.all(group.map(async entry => {
    const file = options.files.get(entry.item.path);
    if (!file) { set(entry.item.path, { state: 'blocked', message: 'The file is no longer available. Drop the folder again to continue.' }); return; }
    try { ready.push({ ...entry, prepared: await preparePhotoOffPage(file) }); }
    catch { set(entry.item.path, { state: 'blocked', message: 'This browser cannot read this picture (HEIC and some formats). Convert it to JPEG first.' }); }
  }));
  options.signal?.throwIfAborted();
  if (!ready.length) return;
  const body = (entry: typeof ready[number]) => ({ ...where(options), candidate_id: entry.candidateId, batch_id: options.batchId,
    filename: entry.item.path.length <= 500 ? entry.item.path : entry.item.path.slice(-500),
    size_bytes: entry.prepared.original.blob.size, sha256: entry.prepared.original.sha256, md5: entry.prepared.original.md5,
    width: entry.prepared.original.width, height: entry.prepared.original.height,
    thumb_size_bytes: entry.prepared.thumb.blob.size, thumb_sha256: entry.prepared.thumb.sha256, thumb_md5: entry.prepared.thumb.md5,
    thumb_width: entry.prepared.thumb.width, thumb_height: entry.prepared.thumb.height,
    ...(options.photoHashes?.get(entry.item.path) ? { perceptual_hash: options.photoHashes.get(entry.item.path) } : {}) });
  const keyFor = (entry: typeof ready[number], extra = '') => fileKey(options.batchId, `${entry.item.path}\u0000${entry.prepared.original.sha256}${extra}`, extra ? 'photo-reserve-again' : 'photo-reserve');
  let results = await batchCall<PhotoSession>('/api/v1/candidate-photo-uploads/batch', await Promise.all(ready.map(async entry => ({ idempotency_key: await keyFor(entry), ...body(entry) }))), options.signal);
  // Closed reservations (expired, cancelled): reserve once more.
  const closed = ready.map((entry, n) => ({ entry, n, result: results[n]! })).filter(row => row.result.ok && CLOSED.has(row.result.data.status));
  if (closed.length) {
    const again = await batchCall<PhotoSession>('/api/v1/candidate-photo-uploads/batch', await Promise.all(closed.map(async row =>
      ({ idempotency_key: await keyFor(row.entry, `\u0000${(row.result as { data: PhotoSession }).data.upload_id}`), ...body(row.entry) }))), options.signal);
    results = results.slice(); closed.forEach((row, i) => { results[row.n] = again[i]!; });
  }
  const toComplete: { entry: typeof ready[number]; session: PhotoSession }[] = [];
  await Promise.all(ready.map(async (entry, n) => {
    const result = results[n]!;
    if (!result.ok) {
      if (result.error.code === 'PHOTO_ALREADY_THERE') set(entry.item.path, { state: 'already', message: 'Already on this profile.' });
      else set(entry.item.path, { state: 'failed', message: result.error.message });
      return;
    }
    const session = result.data;
    if (session.status === 'completed') { set(entry.item.path, { state: 'done', sent: entry.prepared.original.blob.size }); return; }
    if (session.status !== 'open' || !session.original.upload_url || !session.thumb.upload_url) { set(entry.item.path, { state: 'failed', message: 'This photo upload was closed. Drop the folder again to send it.' }); return; }
    try {
      await transfer(() => Promise.all([put(session.original.upload_url!, entry.prepared.original.blob, session.upload_headers, options.signal),
        put(session.thumb.upload_url!, entry.prepared.thumb.blob, session.upload_headers, options.signal)]));
      toComplete.push({ entry, session });
    } catch (error) { if (options.signal?.aborted) throw error; set(entry.item.path, { state: 'failed', message: message(error) }); }
  }));
  options.signal?.throwIfAborted();
  if (!toComplete.length) return;
  const done = await batchCall<PhotoSession>('/api/v1/candidate-photo-uploads/complete-batch', await Promise.all(toComplete.map(async row => ({ upload_id: row.session.upload_id,
    idempotency_key: await fileKey(options.batchId, `${row.entry.item.path}\u0000${row.session.upload_id}`, 'photo-complete') }))), options.signal);
  toComplete.forEach((row, n) => {
    const result = done[n]!;
    set(row.entry.item.path, result.ok ? { state: 'done', sent: row.entry.prepared.original.blob.size } : { state: 'failed', message: result.error.message });
  });
}

/** Start, then upload. Resolves when every file has finished or failed (a failure never stops the others). */
export async function runIntake(plan: IntakePlan, options: RunOptions): Promise<{ rows: CastIntakeStartRow[]; statuses: ItemStatus[] }> {
  const finished = (status?: ItemStatus) => status?.state === 'done' || status?.state === 'already';
  const statuses = new Map<string, ItemStatus>(plan.uploads.map(item => [item.path, finished(options.previous?.get(item.path)) ? options.previous!.get(item.path)! : { ...item, state: 'waiting' }]));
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
  /** Files still to do (a resumed run skips what finished), with their person; people not created are reported. */
  function due(kind: UploadItem['kind']) {
    const out: { item: UploadItem; candidateId: string }[] = [];
    for (const item of plan.uploads.filter(u => u.kind === kind)) {
      const state = statuses.get(item.path)?.state;
      if (state === 'done' || state === 'already') continue;
      const candidateId = ids.get(item.ref);
      if (!candidateId) { set(item.path, { state: 'blocked', message: failedRows.get(item.ref) ?? 'This person was not created.' }); continue; }
      out.push({ item, candidateId });
    }
    return out;
  }
  async function tapes(width: number) {
    const queue = due('tape'); let next = 0;
    await Promise.all(Array.from({ length: Math.min(width, queue.length) }, async () => {
      while (next < queue.length) {
        if (options.signal?.aborted) return;
        const { item, candidateId } = queue[next++]!;
        set(item.path, { state: 'working', message: undefined });
        try { set(item.path, await sendTape(item, candidateId, options)); }
        catch (error) {
          if (options.signal?.aborted) { set(item.path, { state: 'waiting', message: 'Paused.' }); return; }
          set(item.path, { state: 'failed', message: message(error) });
        }
      }
    }));
  }
  async function photos(groupSize: number, groupsAtOnce: number) {
    const queue = due('photo'); const transfer = gate(options.photosAtOnce ?? PUTS_AT_ONCE);
    const groups: typeof queue[] = [];
    for (let n = 0; n < queue.length; n += groupSize) groups.push(queue.slice(n, n + groupSize));
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(groupsAtOnce, groups.length) }, async () => {
      while (next < groups.length) {
        if (options.signal?.aborted) return;
        const group = groups[next++]!;
        for (const { item } of group) set(item.path, { state: 'working', message: undefined });
        try { await sendPhotoGroup(group, options, set, transfer); }
        catch (error) {
          const paused = options.signal?.aborted;
          for (const { item } of group) if (statuses.get(item.path)?.state === 'working') set(item.path, paused ? { state: 'waiting', message: 'Paused.' } : { state: 'failed', message: message(error) });
          if (paused) return;
        }
      }
    }));
  }
  // Tapes use resumable transfer; photos travel in groups (one reserve and one complete call per group).
  await Promise.all([tapes(options.tapesAtOnce ?? 4), photos(PHOTO_GROUP, PHOTO_GROUPS_AT_ONCE)]);
  return { rows, statuses: [...statuses.values()] };
}

/** Bytes still to send for a plan (for the progress bar). */
export function planBytes(plan: IntakePlan, files: ReadonlyMap<string, File>): number {
  return plan.uploads.reduce((total, item) => total + (files.get(item.path)?.size ?? 0), 0);
}
export { FULL_HASH_LIMIT };

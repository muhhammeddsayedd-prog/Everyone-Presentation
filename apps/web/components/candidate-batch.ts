import type { Candidate, CandidateMedia, LibraryCandidate } from '@eps/domain';
import { api, ApiError, writeListeners } from './api';
import { readCandidateMedia } from './candidate-pages';

/** c17 (C1 + C5): profile and video reads for many people in a few calls.
 * Every caller still asks for one person (loadCandidate) or a list (readCandidates); the ids asked for in the same moment
 * are sent together, up to 100 profiles or 25 video lists per call (GET /candidates?ids=, GET /candidate-media?candidate_ids=). Answers are kept
 * for 30 s and shared by every panel; any change sent through `api` clears them, so a read after a save is fresh. */
type Kind = 'profile' | 'media';
/** c20: a video list carries every tape and frame, far heavier than a profile row, so it travels 25 people per call
 * (100 media rows in one database statement ran past its 8 s budget on large projects). */
const BATCH: Record<Kind, number> = { profile: 100, media: 25 };
const KEEP_MS = 30_000;
type Value<K extends Kind> = K extends 'profile' ? Candidate : CandidateMedia[];
interface Entry<T> { settledAt: number | null; value: Promise<T> }
interface Waiting<T> { resolve: (value: T) => void; reject: (reason: unknown) => void }
const cache = { profile: new Map<string, Entry<Candidate>>(), media: new Map<string, Entry<CandidateMedia[]>>() };
const queue = { profile: new Map<string, Waiting<Candidate>>(), media: new Map<string, Waiting<CandidateMedia[]>>() };
const timer: Record<Kind, ReturnType<typeof setTimeout> | null> = { profile: null, media: null };
writeListeners.add(() => { cache.profile.clear(); cache.media.clear(); });

const notFound = () => new ApiError(404, 'RESOURCE_NOT_FOUND', 'Library profile not found.');
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function waitFor<T>(promise: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

function request<K extends Kind>(kind: K, id: string, fresh: boolean): Promise<Value<K>> {
  const store = cache[kind] as unknown as Map<string, Entry<Value<K>>>;
  const hit = store.get(id);
  if (hit && (hit.settledAt === null || !fresh && Date.now() - hit.settledAt < KEEP_MS)) return hit.value;
  const entry: Entry<Value<K>> = { settledAt: null, value: new Promise<Value<K>>((resolve, reject) => {
    (queue[kind] as unknown as Map<string, Waiting<Value<K>>>).set(id, { resolve, reject });
  }) };
  entry.value.then(() => { entry.settledAt = Date.now(); }, () => { if (store.get(id) === entry) store.delete(id); });
  store.set(id, entry);
  timer[kind] ??= setTimeout(() => void flush(kind), 0);
  return entry.value;
}

/** One person at a time (eight at once), as before c17: for an id the batch routes cannot take, or a server without them. */
async function singly(kind: Kind, part: [string, Waiting<unknown>][]) {
  for (let n = 0; n < part.length; n += 8) await Promise.all(part.slice(n, n + 8).map(async ([id, wait]) => {
    try {
      const path = `/api/v1/candidates/${encodeURIComponent(id)}`;
      wait.resolve(kind === 'profile' ? (await api<Candidate>(path, { signal: AbortSignal.timeout(30000) })).data : (await readCandidateMedia(id, { signal: AbortSignal.timeout(30000) })).data);
    } catch (reason) { wait.reject(reason); }
  }));
}

/** Only a server with the batch routes lists `missing`; an older one may answer `?ids=` as a plain Library page, which
 * must not be read as "these people do not exist". */
const batchAnswer = (page: unknown) => Array.isArray((page as { missing?: unknown }).missing) && Array.isArray((page as { data?: unknown }).data);

async function flush(kind: Kind) {
  timer[kind] = null;
  const all = [...queue[kind]] as [string, Waiting<unknown>][]; queue[kind].clear();
  const odd = all.filter(([id]) => !ID.test(id)); const waiting = all.filter(([id]) => ID.test(id));
  if (odd.length) void singly(kind, odd);
  const size = BATCH[kind];
  await Promise.all(Array.from({ length: Math.ceil(waiting.length / size) }, (_, n) => group(kind, waiting.slice(n * size, n * size + size))));
}

/** c20: one call for a group. A group that fails (time-out, a server error, one row the server cannot read) is split in
 * half and each half asked again; below SPLIT_FLOOR people they are read one by one (GET /candidates/{id}). So one slow
 * or unreadable person no longer leaves the whole group out: only that person ends up missing. */
const SPLIT_FLOOR = 12;
async function group(kind: Kind, part: [string, Waiting<unknown>][]): Promise<void> {
  const ids = part.map(([id]) => id).join(',');
  try {
    const found = new Map<string, unknown>();
    if (kind === 'profile') {
      const page = await api<LibraryCandidate[]>(`/api/v1/candidates?ids=${ids}`, { signal: AbortSignal.timeout(20000) });
      if (!batchAnswer(page)) { await singly(kind, part); return; }
      for (const row of page.data) found.set(row.id, row);
    } else {
      const page = await api<{ candidate_id: string; media: CandidateMedia[] }[]>(`/api/v1/candidate-media?candidate_ids=${ids}`, { signal: AbortSignal.timeout(20000) });
      if (!batchAnswer(page)) { await singly(kind, part); return; }
      for (const row of page.data) found.set(row.candidate_id, row.media);
    }
    for (const [id, wait] of part) { if (found.has(id)) wait.resolve(structuredClone(found.get(id))); else wait.reject(notFound()); }
  } catch (reason) {
    // A server without the batch routes (older deployment) answers 400/404/405, and one whose database lacks m80 answers
    // 501: read these people one by one instead.
    if (reason instanceof ApiError && [400, 404, 405, 501].includes(reason.status)) await singly(kind, part);
    // Signed out or not allowed: asking again in smaller groups cannot help.
    else if (reason instanceof ApiError && [401, 403].includes(reason.status)) for (const [, wait] of part) wait.reject(reason);
    else if (part.length > SPLIT_FLOOR) { const half = Math.ceil(part.length / 2); await Promise.all([group(kind, part.slice(0, half)), group(kind, part.slice(half))]); }
    else await singly(kind, part);
  }
}

export interface BatchOptions { signal?: AbortSignal | null; fresh?: boolean }
/** One profile; reads made in the same moment travel together. Rejects with a 404 ApiError when it does not exist. */
export function loadCandidate(id: string, options: BatchOptions = {}): Promise<Candidate> {
  return waitFor(request('profile', id, options.fresh === true), options.signal).then(value => structuredClone(value));
}
/** One profile's videos (as GET /candidates/{id}/media lists them). */
export function loadCandidateMedia(id: string, options: BatchOptions = {}): Promise<CandidateMedia[]> {
  return waitFor(request('media', id, options.fresh === true), options.signal).then(value => structuredClone(value));
}
async function readMany<T>(ids: readonly string[], load: (id: string, options: BatchOptions) => Promise<T>, options: BatchOptions) {
  const unique = [...new Set(ids)]; const found: Record<string, T> = {}; const missing: string[] = [];
  const values = await Promise.allSettled(unique.map(id => load(id, options)));
  options.signal?.throwIfAborted();
  values.forEach((value, n) => { if (value.status === 'fulfilled') found[unique[n]] = value.value; else missing.push(unique[n]); });
  return { found, missing };
}
/** Many profiles (100 per call). `missing` lists the ones that could not be read. */
export function readCandidates(ids: readonly string[], options: BatchOptions = {}) { return readMany(ids, loadCandidate, options); }
/** Many profiles' videos (25 per call). */
export function readCandidatesMedia(ids: readonly string[], options: BatchOptions = {}) { return readMany(ids, loadCandidateMedia, options); }

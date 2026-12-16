// c18 upload speed: a few photo workers shared by every intake run. When workers are unavailable (old browsers, tests),
// the same functions run on the page instead.
import { photoHash, preparePhoto, type PreparedJpeg } from './fingerprint';

type Prepared = { original: PreparedJpeg; thumb: PreparedJpeg };
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };
interface Slot { worker: Worker; busy: number }

const SIZE = typeof navigator !== 'undefined' ? Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 1)) : 2;
let slots: Slot[] | null = null; let broken = false; let nextId = 1;
const pending = new Map<number, Pending>();

function pool(): Slot[] | null {
  if (broken || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
  if (slots) return slots;
  try {
    slots = Array.from({ length: SIZE }, () => {
      const worker = new Worker(new URL('./photo-worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; value?: unknown; message?: string }>) => {
        const job = pending.get(event.data.id); if (!job) return;
        pending.delete(event.data.id);
        if (event.data.ok) job.resolve(event.data.value); else job.reject(new Error(event.data.message ?? 'This photo could not be prepared.'));
      };
      worker.onerror = () => { broken = true; for (const [id, job] of pending) { pending.delete(id); job.reject(new Error('worker')); } };
      return { worker, busy: 0 };
    });
    return slots;
  } catch { broken = true; return null; }
}

async function run<T>(kind: 'prepare' | 'hash', file: Blob, fallback: () => Promise<T>): Promise<T> {
  const all = pool();
  if (!all) return fallback();
  const slot = all.reduce((best, item) => item.busy < best.busy ? item : best, all[0]!);
  const id = nextId++; slot.busy++;
  try {
    return await new Promise<T>((resolve, reject) => { pending.set(id, { resolve: resolve as (value: unknown) => void, reject }); slot.worker.postMessage({ id, kind, file }); });
  } catch (error) {
    // A worker that cannot start (bundling, policy) falls back to the page for this and every later photo.
    if (error instanceof Error && error.message === 'worker') return fallback();
    throw error;
  } finally { slot.busy--; }
}

/** The two JPEGs a photo uploads as (see preparePhoto), made off the main thread when possible. */
export function preparePhotoOffPage(file: Blob): Promise<Prepared> { return run('prepare', file, () => preparePhoto(file)); }
/** A picture's perceptual hash (see photoHash), made off the main thread when possible. */
export function photoHashOffPage(file: Blob): Promise<string | null> { return run('hash', file, () => photoHash(file)); }

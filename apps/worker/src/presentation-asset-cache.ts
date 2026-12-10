/** c15: verified presentation asset bytes kept in this worker process between the stages of one render.
 *
 * A render reads every picture in prepare, again in render and again in validate (three separate leases), and validate
 * downloads the PDF and manifest that render has just uploaded. Every read through PresentationStageAssets is verified
 * against the frozen size and SHA-256 before it is returned, and every write is read back and compared before it
 * completes, so bytes are cached by (asset id, SHA-256) only after that check: a hit is the same verified content, never
 * a different file. Storage objects of a version are never replaced (no update policy), so a hit cannot go stale.
 * Bounded by bytes and age; a stage in another process simply reads from Storage as before. */
export interface PresentationAssetCacheOptions { maxBytes?: number; ttlMs?: number; now?: () => number }
export class PresentationAssetCache {
  private readonly entries = new Map<string, { bytes: Uint8Array; at: number }>(); private size = 0;
  readonly maxBytes: number; readonly ttlMs: number; private readonly now: () => number;
  hits = 0; misses = 0;
  constructor(options: PresentationAssetCacheOptions = {}) {
    this.maxBytes = options.maxBytes ?? 192 * 1024 * 1024; this.ttlMs = options.ttlMs ?? 15 * 60_000; this.now = options.now ?? Date.now;
  }
  static key(assetId: string, sha256: string) { return `${assetId}:${sha256}`; }
  get(key: string): Uint8Array | undefined {
    const entry = this.entries.get(key);
    if (!entry || this.now() - entry.at > this.ttlMs) { if (entry) this.drop(key); this.misses += 1; return undefined; }
    // Least recently used goes first: a hit moves to the end.
    this.entries.delete(key); this.entries.set(key, entry); this.hits += 1; return entry.bytes;
  }
  set(key: string, bytes: Uint8Array) {
    if (bytes.byteLength > this.maxBytes) return; this.drop(key);
    this.entries.set(key, { bytes, at: this.now() }); this.size += bytes.byteLength;
    for (const old of this.entries.keys()) { if (this.size <= this.maxBytes) break; this.drop(old); }
  }
  get bytes() { return this.size; }
  clear() { this.entries.clear(); this.size = 0; }
  private drop(key: string) { const entry = this.entries.get(key); if (entry) { this.entries.delete(key); this.size -= entry.bytes.byteLength; } }
}
/** One cache for the whole worker process (both lanes). */
export const presentationAssetCache = new PresentationAssetCache();

/** Pictures read at once for one stage. */
export const PRESENTATION_IMAGE_READS = 6;
/** Run `work` over `items`, at most `limit` at a time; results keep the items' order. The first failure stops new work. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length); let next = 0; let failed = false;
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (!failed && next < items.length) { const index = next++; try { results[index] = await work(items[index], index); } catch (error) { failed = true; throw error; } }
  }));
  return results;
}

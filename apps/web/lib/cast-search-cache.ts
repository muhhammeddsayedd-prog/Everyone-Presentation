/** Package F: recent cast searches answer at once. Only finished first pages are kept (an in-flight request stays
 * cancellable: a new keystroke still aborts it), for a short time and a bounded number of searches. Callers clear it
 * when something they show may have changed (an add, a reload). Keys are full request URLs, so a workspace, role,
 * filter or cursor change is a different entry. */
export interface SearchCache<T> {
  get(key: string): T | undefined;
  set(key: string, value: T): void;
  clear(): void;
  readonly size: number;
}

export function createSearchCache<T>(limit = 40, ttlMs = 30_000, now: () => number = Date.now): SearchCache<T> {
  const entries = new Map<string, { value: T; at: number }>();
  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (now() - entry.at > ttlMs) { entries.delete(key); return undefined; }
      // Most recently used last.
      entries.delete(key); entries.set(key, entry);
      return entry.value;
    },
    set(key, value) {
      entries.delete(key); entries.set(key, { value, at: now() });
      while (entries.size > limit) entries.delete(entries.keys().next().value!);
    },
    clear() { entries.clear(); },
    get size() { return entries.size; },
  };
}

/** Reads `key` through the cache: a fresh entry resolves at once, otherwise `load` runs and its result is kept. */
export async function cachedRead<T>(cache: SearchCache<T>, key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const value = await load();
  cache.set(key, value);
  return value;
}

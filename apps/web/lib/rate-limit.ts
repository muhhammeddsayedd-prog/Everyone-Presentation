import { createHash } from 'node:crypto';
import { DomainError } from '@eps/domain';

/**
 * Per-account request limits for the signed-in API and MCP: fixed one-minute windows, per server instance.
 * They stop runaway loops (an agent retrying in a tight loop), not normal use: limits are well above what the
 * web app or a person talking to Claude produce. Accounts are kept only as hashes; the table is bounded.
 */
export interface RateLimiter { (principalId: string): void }
export function createRateLimiter(options: { perMinute: number; label: string; maxKeys?: number; now?: () => number }): RateLimiter {
  const buckets = new Map<string, { start: number; count: number }>();
  const maxKeys = options.maxKeys ?? 5000; const now = options.now ?? Date.now;
  const limited = () => new DomainError('RATE_LIMITED', `Too many ${options.label} requests. Wait a minute and try again.`, 429, { retry_after_seconds: 60 }, true);
  return principalId => {
    const timestamp = now();
    if (buckets.size >= maxKeys) for (const [key, value] of buckets) if (timestamp - value.start >= 60_000) buckets.delete(key);
    const key = createHash('sha256').update(principalId).digest('hex').slice(0, 32);
    let bucket = buckets.get(key);
    if (!bucket || timestamp - bucket.start >= 60_000) {
      if (!bucket && buckets.size >= maxKeys) throw limited();
      bucket = { start: timestamp, count: 0 }; buckets.set(key, bucket);
    }
    if (++bucket.count > options.perMinute) throw limited();
  };
}

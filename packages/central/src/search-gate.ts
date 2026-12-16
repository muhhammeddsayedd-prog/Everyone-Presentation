import { createHash } from 'node:crypto';
import { DomainError } from '@eps/domain';
import { retryAfterSeconds } from './errors.ts';

/**
 * c19 (S2): at most 6 Cast Library searches per account at once.
 *
 * The limit itself lives in the database (eps.cast_search_slot, m 20261216190000): each search holds one of the
 * account's 6 transaction advisory locks until it ends, so the limit holds across every serverless instance, and a slot
 * is freed even when a call times out or an instance dies. A seventh search is refused at once with SEARCH_BUSY.
 *
 * This gate is the queue in front of it, per server instance:
 *   1. an instance never sends more than 6 searches of one account at once: extra calls wait their turn (first come,
 *      first served) instead of being refused by the database;
 *   2. a call the database still refuses (the other slots are busy on other instances) waits 150-400 ms and tries
 *      again;
 *   3. a call that has not started within maxWaitMs (2.5 s) is answered RATE_LIMITED with retry_after_seconds (2-5 s).
 * Waiting holds no database connection. Accounts are kept as hashes; idle accounts are dropped.
 */
export interface SearchGateOptions { slots?: number; maxWaitMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void>; random?: () => number }
export type SearchGate = <T>(principalId: string, call: () => Promise<T>) => Promise<T>;

export const SEARCH_SLOTS = 6;

export function searchRateLimited(retryAfter: number = retryAfterSeconds()): DomainError {
  return new DomainError('RATE_LIMITED', `This account already has ${SEARCH_SLOTS} searches running. Wait ${retryAfter} seconds and search again; send fewer searches at once (a list of names goes in one call).`,
    429, { retry_after_seconds: retryAfter, reason_code: 'SEARCH_CONCURRENCY', limit: SEARCH_SLOTS }, true);
}

export function createSearchGate(options: SearchGateOptions = {}): SearchGate {
  const slots = options.slots ?? SEARCH_SLOTS; const maxWaitMs = options.maxWaitMs ?? 2500;
  const now = options.now ?? Date.now; const random = options.random ?? Math.random;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const accounts = new Map<string, { active: number; waiting: { grant(): void }[] }>();

  function acquire(key: string, deadline: number): Promise<boolean> {
    let state = accounts.get(key);
    if (!state) { state = { active: 0, waiting: [] }; accounts.set(key, state); }
    if (state.active < slots) { state.active += 1; return Promise.resolve(true); }
    const current = state;
    return new Promise<boolean>(resolve => {
      const waiter = { grant: () => { clearTimeout(timer); resolve(true); } };
      const timer = setTimeout(() => {
        const at = current.waiting.indexOf(waiter);
        if (at >= 0) current.waiting.splice(at, 1);
        resolve(false);
      }, Math.max(0, deadline - now()));
      current.waiting.push(waiter);
    });
  }
  function release(key: string) {
    const state = accounts.get(key);
    if (!state) return;
    const next = state.waiting.shift();
    // The slot passes straight to the next waiting call (active stays the same).
    if (next) { next.grant(); return; }
    state.active -= 1;
    if (state.active <= 0) accounts.delete(key);
  }

  return async <T>(principalId: string, call: () => Promise<T>): Promise<T> => {
    const deadline = now() + maxWaitMs;
    const key = createHash('sha256').update(principalId).digest('hex').slice(0, 32);
    if (!await acquire(key, deadline)) throw searchRateLimited(retryAfterSeconds(random));
    try {
      for (;;) {
        try { return await call(); } catch (error) {
          if (!(error instanceof DomainError && error.code === 'SEARCH_BUSY')) throw error;
          const pause = 150 + Math.floor(random() * 250);
          if (now() + pause > deadline) throw searchRateLimited(retryAfterSeconds(random));
          await sleep(pause);
        }
      }
    } finally { release(key); }
  };
}

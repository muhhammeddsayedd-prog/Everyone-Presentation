import { DomainError } from '@eps/domain';

/**
 * Journey operations compose the existing operations only, through the same dispatcher the MCP server and the
 * HTTP API use (input validation, handlers, output contracts, capability gate). They hold no business rules
 * of their own beyond choosing, ordering and summarising those calls.
 */
export interface OperationResult<T> { data: T; page?: { next_cursor: string | null } }
export type OperationCall = <T = Record<string, unknown>>(name: string, input?: Record<string, unknown>) => Promise<OperationResult<T>>;
export interface ImagePorts {
  /** Archive photo (or its thumbnail) bytes. */
  photo(assetId: string): Promise<Uint8Array>;
  /** Extracted frame (or other image media) bytes. */
  media(assetId: string): Promise<Uint8Array>;
}
export interface JourneyContext { call: OperationCall; images: ImagePorts; sleep?(ms: number): Promise<void>; now?(): number }
export interface NextAction { tool: string; arguments: Record<string, unknown>; why: string }

/** Reads every page of a list operation, up to `maxRows`. */
export async function listAll<T>(call: OperationCall, name: string, input: Record<string, unknown>, maxRows = 500): Promise<T[]> {
  const rows: T[] = []; let cursor: string | null = null;
  for (let guard = 0; guard < 50; guard++) {
    const result: OperationResult<T[]> = await call<T[]>(name, { ...input, limit: 100, ...(cursor ? { cursor } : {}) });
    rows.push(...result.data);
    cursor = result.page?.next_cursor ?? null;
    if (!cursor || rows.length >= maxRows) break;
  }
  return rows.slice(0, maxRows);
}

/** Runs async work with bounded concurrency, keeping input order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; results[index] = await work(items[index], index); }
  }));
  return results;
}

/** An optional part of a composed read: a capability or availability gap leaves it out instead of failing the whole read. */
export async function optional<T>(work: Promise<T>): Promise<T | null> {
  try { return await work; }
  catch (error) {
    if (error instanceof DomainError && (error.status === 403 || error.status === 404 || error.code === 'FEATURE_NOT_IMPLEMENTED')) return null;
    throw error;
  }
}

export function invalid(message: string): never { throw new DomainError('VALIDATION_FAILED', message, 400); }
export const LANES = ['shortlist', 'selection', 'final'] as const;
export type Lane = (typeof LANES)[number];
export const isLane = (value: unknown): value is Lane => typeof value === 'string' && (LANES as readonly string[]).includes(value);
export const personName = (facts: { name?: string | null } | null | undefined) => facts?.name?.trim() || 'Not provided';

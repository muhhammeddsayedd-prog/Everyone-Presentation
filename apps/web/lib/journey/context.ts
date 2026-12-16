import { DomainError, laneOutput, OUTPUT_TO_LANE, type ExportAttempt, type ExportAttemptStart, type ExportAttemptUpdate } from '@eps/domain';
import type { IntakePorts } from './cast-intake';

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
export type ExportFormat = 'pdf' | 'pptx' | 'keynote';
export interface PackageState { state: 'measuring' | 'rendering' | 'ready' | 'blocked' | 'failed'; series_id: string; version_id: string | null; version_no: number | null;
  job_id: string | null; download: { filename: string } | null; blocking: { code: string; message: string; entity_id: string | null }[]; timings?: Record<string, number> }
/** m65: each export call's record (stage reached, milliseconds per stage, error), written outside the generation transaction. */
export interface ExportAttemptPorts {
  start(seriesId: string, input: ExportAttemptStart): Promise<ExportAttempt>;
  update(attemptId: string, input: ExportAttemptUpdate): Promise<ExportAttempt>;
  list(workspaceId: string, options?: { series_id?: string; limit?: number }): Promise<ExportAttempt[]>;
}
export interface JourneyContext { call: OperationCall; images: ImagePorts; sleep?(ms: number): Promise<void>; now?(): number;
  /** Checks, before any step runs, that the acting person may run every listed operation: a composed write refuses up
   * front with CAPABILITY_REQUIRED (naming each missing capability) instead of failing halfway through. */
  require?(operations: readonly string[]): Promise<void>;
  /** The Download dialog's packaging step (lib/package-http.ts packagePresentation), shared, not copied. */
  packageLane?(seriesId: string, format: ExportFormat, idempotencyKey: string, options?: { followVersionId?: string }): Promise<PackageState>;
  /** Export attempt records (optional: without them an export still runs, it is just not recorded). */
  exportAttempts?: ExportAttemptPorts;
  /** Absolute app origin, for links a person clicks (download pages). */
  appOrigin?: string;
  /** Moving file bytes: fetch a shared link safely, then send the bytes to an upload session's storage target. */
  files?: FilePorts;
  /** c18 Bring in cast: folder hand-over tickets and the shared check, start and photo operations, as this person. */
  intake?: IntakePorts }
export interface UploadTarget { id: string; asset_id: string; protocol: string; upload_url: string | null; upload_headers: Record<string, string>; [key: string]: unknown }
export interface FilePorts {
  fetch(link: string, maxBytes: number): Promise<{ bytes: Uint8Array; mimeType: string; filename: string; sourceHost: string }>;
  put(session: UploadTarget, bytes: Uint8Array, mimeType: string): Promise<void>;
  tus(session: UploadTarget, bytes: Uint8Array): Promise<void>;
}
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

/** Reads a list operation that returns everything at once and takes no paging arguments (its schema has no
 * `limit`/`cursor`, e.g. list_candidate_photos): sending them would fail schema validation. */
export async function listUnpaged<T>(call: OperationCall, name: string, input: Record<string, unknown>, maxRows = 500): Promise<T[]> {
  const result = await call<T[]>(name, input);
  return (Array.isArray(result.data) ? result.data : []).slice(0, maxRows);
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
/** c19 (S7.4): the absolute Studio link a person opens: the presentation (in the lane it was last left on) when there is one,
 * else the project page. Built from APP_BASE_URL's origin (ctx.appOrigin), so each environment links to itself; null when
 * the origin is unknown (never a relative link). */
export function studioUrl(origin: string | undefined, projectId: string, workspace?: { id: string; active_output?: string | null } | null): string | null {
  if (!origin || !/^https?:\/\/[^/]+$/u.test(origin)) return null;
  const project = `${origin}/projects/${encodeURIComponent(projectId)}`;
  if (!workspace) return project;
  const lane = isLane(workspace.active_output) ? workspace.active_output : 'shortlist';
  return `${project}/casting/${encodeURIComponent(workspace.id)}/${lane}`;
}
/** Stored lane ids (series output_type), widest first. They never reach people or Claude: see laneId / LANE_NAME. */
export const LANES = ['shortlist', 'selection', 'final'] as const;
export type Lane = (typeof LANES)[number];
export const isLane = (value: unknown): value is Lane => typeof value === 'string' && (LANES as readonly string[]).includes(value);
/** A lane from Claude: pool (everyone, the Selection lane), picked (the Shortlist) or final; the stored ids keep their old meaning. */
export function parseLane(value: unknown, path = 'lane'): Lane {
  return laneOutput(value) ?? invalid(`${path} is pool (everyone, the Selection lane), picked (the Shortlist) or final.`);
}
/** The neutral id Claude sees for a stored lane. */
export const laneId = (lane: Lane) => OUTPUT_TO_LANE[lane];
/** What people call each lane since m69d (owner decision 2026-12-07): Selection → Shortlist → Final. */
export const LANE_NAME: Record<Lane, string> = { shortlist: 'Selection', selection: 'Shortlist', final: 'Final' };
export type LaneCounts = { shortlist: number; selection: number; final: number | null };
/** Lane counts keyed by neutral id, plus one line in words. */
export const laneCounts = (count: LaneCounts) => ({ pool: count.shortlist, picked: count.selection, final: count.final ?? 0 });
export const laneLine = (count: LaneCounts) => `Selection ${count.shortlist}, Shortlist ${count.selection}, Final ${count.final ?? 0}.`;
export const personName = (facts: { name?: string | null } | null | undefined) => facts?.name?.trim() || 'Not provided';

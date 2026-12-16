/** Portrait framing (template 1.4.3): where the face is in each pinned project portrait, so every presentation
 * picture can be framed to one face size and eye line. Geometry is technical cropping data, never identity. */

export type PortraitSubjectStatus = 'found' | 'none' | 'pending';
/** [x, y, width, height] in thousandths (0..1000) of the picture's width/height. */
export type PortraitFace = [number, number, number, number];
/** Two eye points [[x, y], [x, y]] in thousandths (0..1000) of the picture's width/height. */
export type PortraitEyes = [[number, number], [number, number]];
export interface PortraitSubject {
  asset_id: string; status: PortraitSubjectStatus;
  /** Pixel size of the picture (1..4096). */
  width: number; height: number;
  /** Present only when status is found. */
  face: PortraitFace | null;
  /** Null unless status is found; may be null even then. */
  eyes: PortraitEyes | null;
  /** c19 (m85): for a picture still waiting for detection, the queued/running job detecting its face (wait on it with
   * get_job), else null. Absent when the database predates m85. */
  job?: PortraitSubjectJob | null;
}
export interface PortraitSubjectJob { id: string; status: 'queued' | 'running'; created_at: string }
export interface PortraitFramingResult {
  enabled: boolean; detector_version: string | null;
  portraits: number; framed: number; no_face: number; pending: number; queued_jobs: number;
  subjects: PortraitSubject[];
}
export const PORTRAIT_FRAMING_MAX_SUBJECTS = 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const DETECTOR = /^portrait-subject\.v[1-9][0-9]{0,3}$/u;
const STATUSES: readonly string[] = ['found', 'none', 'pending'];

class PortraitFramingShapeError extends Error {}
const bad = (): never => { throw new PortraitFramingShapeError('Portrait framing result does not match its contract.'); };
function exact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad();
  const record = value as Record<string, unknown>; const own = Object.keys(record);
  if (own.length !== keys.length || keys.some(key => !Object.hasOwn(record, key))) bad();
  return record;
}
function integer(value: unknown, minimum: number, maximum: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum) bad();
  return value as number;
}
function point(value: unknown): [number, number] {
  if (!Array.isArray(value) || value.length !== 2) bad();
  const [x, y] = value as unknown[]; return [integer(x, 0, 1000), integer(y, 0, 1000)];
}
function eyes(value: unknown): PortraitEyes {
  if (!Array.isArray(value) || value.length !== 2) bad();
  return [point((value as unknown[])[0]), point((value as unknown[])[1])];
}
function face(value: unknown): PortraitFace {
  if (!Array.isArray(value) || value.length !== 4) bad();
  const [x, y, w, h] = value as unknown[];
  return [integer(x, 0, 1000), integer(y, 0, 1000), integer(w, 1, 1000), integer(h, 1, 1000)];
}
function subjectJob(value: unknown): PortraitSubjectJob {
  const row = exact(value, ['id', 'status', 'created_at']);
  if (typeof row.id !== 'string' || !UUID.test(row.id) || row.status !== 'queued' && row.status !== 'running'
    || typeof row.created_at !== 'string' || row.created_at.length > 40 || !Number.isFinite(Date.parse(row.created_at))) bad();
  return { id: row.id as string, status: row.status as PortraitSubjectJob['status'], created_at: row.created_at as string };
}
function subject(value: unknown): PortraitSubject {
  const withJob = Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value as object, 'job');
  const row = exact(value, ['asset_id', 'status', 'width', 'height', 'face', 'eyes', ...(withJob ? ['job'] : [])]);
  if (typeof row.asset_id !== 'string' || !UUID.test(row.asset_id) || typeof row.status !== 'string' || !STATUSES.includes(row.status)) bad();
  const status = row.status as PortraitSubjectStatus; const found = status === 'found';
  // A found face always has its box; eyes are optional. Nothing else carries geometry.
  if (found ? row.face === null : row.face !== null || row.eyes !== null) bad();
  // Only a picture still waiting for detection can name a detecting job.
  if (withJob && row.job !== null && status !== 'pending') bad();
  return { asset_id: row.asset_id as string, status, width: integer(row.width, 1, 4096), height: integer(row.height, 1, 4096),
    face: row.face === null ? null : face(row.face), eyes: row.eyes === null ? null : eyes(row.eyes),
    ...(withJob ? { job: row.job === null ? null : subjectJob(row.job) } : {}) };
}

/** Strict reader of the portrait framing result (the `data` object). Throws on any extra/missing key, out-of-range
 * value, inconsistent count or duplicate picture; callers map that to their own response-invalid error. */
export function readPortraitFraming(value: unknown): PortraitFramingResult {
  const row = exact(value, ['enabled', 'detector_version', 'portraits', 'framed', 'no_face', 'pending', 'queued_jobs', 'subjects']);
  if (typeof row.enabled !== 'boolean' || !(row.detector_version === null || typeof row.detector_version === 'string' && DETECTOR.test(row.detector_version))) bad();
  if (!Array.isArray(row.subjects) || row.subjects.length > PORTRAIT_FRAMING_MAX_SUBJECTS) bad();
  const subjects = (row.subjects as unknown[]).map(subject);
  const max = PORTRAIT_FRAMING_MAX_SUBJECTS;
  const result: PortraitFramingResult = { enabled: row.enabled as boolean, detector_version: row.detector_version as string | null,
    portraits: integer(row.portraits, 0, max), framed: integer(row.framed, 0, max), no_face: integer(row.no_face, 0, max),
    pending: integer(row.pending, 0, max), queued_jobs: integer(row.queued_jobs, 0, max), subjects };
  const count = (status: PortraitSubjectStatus) => subjects.filter(item => item.status === status).length;
  if (new Set(subjects.map(item => item.asset_id)).size !== subjects.length || subjects.length > result.portraits
    || result.framed !== count('found') || result.no_face !== count('none') || result.pending !== count('pending')
    || !result.enabled && result.queued_jobs !== 0) bad();
  return result;
}
export function isPortraitFramingShapeError(error: unknown): boolean { return error instanceof PortraitFramingShapeError; }

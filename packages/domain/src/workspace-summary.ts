import { DomainError, type Actor } from './types.ts';
import { isCastingOutput } from './casting-types.ts';

/** Finite response budget; overflow fails rather than silently dropping series. */
export const WORKSPACE_SUMMARY_SERIES_LIMIT = 1000;
export interface WorkspaceSummary {
  workspace_id: string;
  row_version: number;
  draft_revision: number;
  roles_needing_clarification: number;
  project_candidate_count: number;
  /** Unknown without cast.read; zero means an authorized count found none. */
  unreviewed_candidate_count: number | null;
  open_slot_count: number;
  /** Lane sizes. `final` is null when the database predates m39 (counts translated from the old two-output shape). */
  assignment_count: { shortlist: number; selection: number; final: number | null };
  latest_ready_versions: { series_id: string; output_type: 'selection' | 'shortlist' | 'final'; version_no: number }[];
  /** Review issues require a specific series/output/audience; unavailable here. */
  review_issue_count: null;
}
export interface WorkspaceSummaryOperations {
  getWorkspaceSummary(actor: Actor, workspaceId: string): Promise<WorkspaceSummary>;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
export function workspaceSummaryId(value: unknown): string {
  if (typeof value !== 'string' || !uuid.test(value)) throw new DomainError('VALIDATION_FAILED', 'Provide a canonical workspace UUID.', 400);
  return value;
}
function invalid(): never { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The workspace summary did not match its scoped contract.', 503); }
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== keys.length || keys.some(key => !Object.hasOwn(row, key))) invalid();
  return row;
}
function integer(value: unknown, minimum = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) invalid();
  return value;
}
function identifier(value: unknown): string {
  if (typeof value !== 'string' || !uuid.test(value)) invalid();
  return value;
}
/** Shared validation for the database/SDK boundary; no personal data is exposed. */
export function parseWorkspaceSummary(value: unknown, expectedWorkspaceId?: string): WorkspaceSummary {
  const row = object(value, ['workspace_id', 'row_version', 'draft_revision', 'roles_needing_clarification',
    'project_candidate_count', 'unreviewed_candidate_count', 'open_slot_count', 'assignment_count', 'latest_ready_versions', 'review_issue_count']);
  const workspaceId = identifier(row.workspace_id);
  if (expectedWorkspaceId !== undefined && workspaceId !== expectedWorkspaceId || row.review_issue_count !== null) invalid();
  const lanes = row.assignment_count && typeof row.assignment_count === 'object' && Object.hasOwn(row.assignment_count, 'final');
  const assignments = object(row.assignment_count, lanes ? ['shortlist', 'selection', 'final'] : ['selection', 'shortlist']);
  // Before m39 'selection' counted every active assignment and 'shortlist' the flagged ones.
  const shortlist = integer(lanes ? assignments.shortlist : assignments.selection), selection = integer(lanes ? assignments.selection : assignments.shortlist);
  const final = lanes ? integer(assignments.final) : null;
  const candidateCount = integer(row.project_candidate_count);
  const unreviewed = row.unreviewed_candidate_count === null ? null : integer(row.unreviewed_candidate_count);
  if (selection > shortlist || final !== null && final > selection || unreviewed !== null && unreviewed > candidateCount) invalid();
  if (!Array.isArray(row.latest_ready_versions) || row.latest_ready_versions.length > WORKSPACE_SUMMARY_SERIES_LIMIT) invalid();
  let previous = '';
  const latest = row.latest_ready_versions.map((value): WorkspaceSummary['latest_ready_versions'][number] => {
    const ready = object(value, ['series_id', 'output_type', 'version_no']);
    const id = identifier(ready.series_id);
    if (id <= previous || !isCastingOutput(ready.output_type)) invalid();
    previous = id;
    return { series_id: id, output_type: ready.output_type, version_no: integer(ready.version_no, 1) };
  });
  return { workspace_id: workspaceId, row_version: integer(row.row_version, 1), draft_revision: integer(row.draft_revision),
    roles_needing_clarification: integer(row.roles_needing_clarification), project_candidate_count: candidateCount,
    unreviewed_candidate_count: unreviewed, open_slot_count: integer(row.open_slot_count),
    assignment_count: { shortlist, selection, final }, latest_ready_versions: latest, review_issue_count: null };
}

/** c19 (m82): per active role, in casting order, its slots and people per lane, from one grouped read. */
export interface WorkspaceRoleCount {
  role_id: string; name: string; headcount: number | null; open_questions: number;
  slots: number; open_slots: number; hidden_slots: number;
  /** Assignments per lane: pool = everyone cast (the Selection lane), picked = the Shortlist, final = Final. */
  people: { pool: number; picked: number; final: number };
  mains: number;
}
export interface WorkspaceRoleCounts { workspace_id: string; roles: WorkspaceRoleCount[] }
export type SlideRosterLane = 'pool' | 'picked' | 'final';
export interface SlideRosterPerson {
  assignment_id: string; candidate_id: string; workspace_candidate_id: string;
  /** Null without cast.read (names_readable false) or when the profile has no name. */
  name: string | null; lane: SlideRosterLane; position: 'main' | 'backup' | 'option' | null;
  picture_chosen: boolean; picture_state: 'unset' | 'pinned' | 'intentionally_empty'; portrait_source: 'frame' | 'photo' | null; framed: boolean;
}
export interface SlideRosterSlide { role_id: string; role: string; slot_id: string; label: string; hidden: boolean; people: SlideRosterPerson[] }
/** c19 (m82): every active slide (slot) in casting order with the people on it, from one read. */
export interface WorkspaceSlideRoster { workspace_id: string; names_readable: boolean; slides: SlideRosterSlide[] }
export interface WorkspaceStatusOperations {
  getWorkspaceRoleCounts(actor: Actor, workspaceId: string): Promise<WorkspaceRoleCounts>;
  getWorkspaceSlideRoster(actor: Actor, workspaceId: string): Promise<WorkspaceSlideRoster>;
}
function statusInvalid(): never { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The project status read did not match its scoped contract.', 503); }
function statusObject(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) statusInvalid();
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== keys.length || keys.some(key => !Object.hasOwn(row, key))) statusInvalid();
  return row;
}
const count = (value: unknown) => { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) statusInvalid(); return value; };
const statusId = (value: unknown) => { if (typeof value !== 'string' || !uuid.test(value)) statusInvalid(); return value; };
const text = (value: unknown) => { if (typeof value !== 'string' || value.length > 2000) statusInvalid(); return value; };
const flag = (value: unknown) => { if (typeof value !== 'boolean') statusInvalid(); return value; };
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T => { if (!allowed.includes(value as T)) statusInvalid(); return value as T; };
/** The database/SDK boundary of eps_workspace_role_counts. */
export function parseWorkspaceRoleCounts(value: unknown, expectedWorkspaceId?: string): WorkspaceRoleCounts {
  const body = statusObject(value, ['workspace_id', 'roles']);
  const workspaceId = statusId(body.workspace_id);
  if (expectedWorkspaceId !== undefined && workspaceId !== expectedWorkspaceId || !Array.isArray(body.roles)) statusInvalid();
  return { workspace_id: workspaceId, roles: body.roles.map(item => {
    const row = statusObject(item, ['role_id', 'name', 'headcount', 'open_questions', 'slots', 'open_slots', 'hidden_slots', 'people', 'mains']);
    const people = statusObject(row.people, ['pool', 'picked', 'final']);
    const parsed = { role_id: statusId(row.role_id), name: text(row.name), headcount: row.headcount === null ? null : count(row.headcount), open_questions: count(row.open_questions),
      slots: count(row.slots), open_slots: count(row.open_slots), hidden_slots: count(row.hidden_slots),
      people: { pool: count(people.pool), picked: count(people.picked), final: count(people.final) }, mains: count(row.mains) };
    if (parsed.open_slots > parsed.slots || parsed.hidden_slots > parsed.slots || parsed.people.picked > parsed.people.pool || parsed.people.final > parsed.people.picked || parsed.mains > parsed.people.final) statusInvalid();
    return parsed;
  }) };
}
/** The database/SDK boundary of eps_workspace_slide_roster. */
export function parseWorkspaceSlideRoster(value: unknown, expectedWorkspaceId?: string): WorkspaceSlideRoster {
  const body = statusObject(value, ['workspace_id', 'names_readable', 'slides']);
  const workspaceId = statusId(body.workspace_id); const namesReadable = flag(body.names_readable);
  if (expectedWorkspaceId !== undefined && workspaceId !== expectedWorkspaceId || !Array.isArray(body.slides)) statusInvalid();
  return { workspace_id: workspaceId, names_readable: namesReadable, slides: body.slides.map(item => {
    const slide = statusObject(item, ['role_id', 'role', 'slot_id', 'label', 'hidden', 'people']);
    if (!Array.isArray(slide.people)) statusInvalid();
    return { role_id: statusId(slide.role_id), role: text(slide.role), slot_id: statusId(slide.slot_id), label: text(slide.label), hidden: flag(slide.hidden),
      people: slide.people.map(entry => {
        const person = statusObject(entry, ['assignment_id', 'candidate_id', 'workspace_candidate_id', 'name', 'lane', 'position', 'picture_chosen', 'picture_state', 'portrait_source', 'framed']);
        const lane = oneOf(person.lane, ['pool', 'picked', 'final'] as const);
        const position = person.position === null ? null : oneOf(person.position, ['main', 'backup', 'option'] as const);
        if ((lane === 'final') !== (position !== null) || person.name !== null && !namesReadable) statusInvalid();
        return { assignment_id: statusId(person.assignment_id), candidate_id: statusId(person.candidate_id), workspace_candidate_id: statusId(person.workspace_candidate_id),
          name: person.name === null ? null : text(person.name), lane, position, picture_chosen: flag(person.picture_chosen),
          picture_state: oneOf(person.picture_state, ['unset', 'pinned', 'intentionally_empty'] as const),
          portrait_source: person.portrait_source === null ? null : oneOf(person.portrait_source, ['frame', 'photo'] as const), framed: flag(person.framed) };
      }) };
  }) };
}

/** c19 (m86): a workspace's active jobs counted by kind and state, with up to 5 examples (list_jobs' job DTOs). */
export const JOB_COUNT_STATES = ['queued', 'retrying', 'running', 'stalled', 'waiting_for_input'] as const;
export type JobCountState = typeof JOB_COUNT_STATES[number];
export interface WorkspaceJobCount { kind: string; state: JobCountState; count: number }
export interface WorkspaceJobCounts<Job = object> {
  workspace_id: string;
  /** Every queued, running and waiting job of the workspace this person may read (what list_jobs would page through). */
  total: number;
  /** Per kind and state, largest first. retrying = queued again after an error; stalled = running past its stage lease. */
  counts: WorkspaceJobCount[];
  /** Up to 5: running first, then waiting for input, then the oldest queued. */
  examples: Job[];
}
export interface WorkspaceJobCountOperations {
  getWorkspaceJobCounts(actor: Actor, workspaceId: string): Promise<WorkspaceJobCounts>;
}
/** The database/SDK boundary of eps_workspace_job_counts; each example is checked by parseJob (the job DTO contract). */
export function parseWorkspaceJobCounts<Job>(value: unknown, expectedWorkspaceId: string | undefined, parseJob: (value: unknown) => Job): WorkspaceJobCounts<Job> {
  const body = statusObject(value, ['workspace_id', 'total', 'counts', 'examples']);
  const workspaceId = statusId(body.workspace_id); const total = count(body.total);
  if (expectedWorkspaceId !== undefined && workspaceId !== expectedWorkspaceId || !Array.isArray(body.counts) || !Array.isArray(body.examples) || body.examples.length > 5) statusInvalid();
  const counts = body.counts.map(item => {
    const row = statusObject(item, ['kind', 'state', 'count']);
    if (typeof row.kind !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/u.test(row.kind)) statusInvalid();
    const parsed = { kind: row.kind, state: oneOf(row.state, JOB_COUNT_STATES), count: count(row.count) };
    if (parsed.count < 1) statusInvalid();
    return parsed;
  });
  if (counts.reduce((sum, row) => sum + row.count, 0) !== total || new Set(counts.map(row => `${row.kind}/${row.state}`)).size !== counts.length
    || body.examples.length > total) statusInvalid();
  return { workspace_id: workspaceId, total, counts, examples: body.examples.map(parseJob) };
}

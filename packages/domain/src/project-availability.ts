import { DomainError, type Actor, type MutationContext } from './types.ts';

/* Project availability (package K, item 19; migration wp_k). Per project, not in the shared library: the same person can
   be free for one shoot and not another. Parsers and the strict answer check are shared by the HTTP route, MCP and the
   central adapter; central SQL (eps_set_project_availability) applies the same rules again. Browser code imports this
   file directly (never the @eps/domain index, which pulls in node-only storage). */

export const AVAILABILITY_STATUSES = ['available', 'not_available', 'checking'] as const;
export type ProjectAvailabilityStatus = typeof AVAILABILITY_STATUSES[number];
export const AVAILABILITY_PEOPLE_LIMIT = 200;
export const AVAILABILITY_NOTE_LIMIT = 1000;

/** One project person's availability. `note` is internal (never on client links); the dates are shown to clients. */
export interface ProjectAvailability {
  workspace_candidate_id: string; status: ProjectAvailabilityStatus; note: string | null;
  available_from: string | null; available_until: string | null; changed_by_name: string; changed_at: string; row_version: number;
}
export interface ProjectAvailabilityList { workspace_id: string; items: ProjectAvailability[] }
/** Set (or clear, with status null) the availability of one or several project people. An absent note or date keeps the
 * saved value; null clears it. */
export interface ProjectAvailabilitySet {
  workspace_candidate_ids: string[]; status: ProjectAvailabilityStatus | null;
  note?: string | null; available_from?: string | null; available_until?: string | null;
}
export interface ProjectAvailabilityResult {
  workspace_id: string; status: ProjectAvailabilityStatus | null;
  people: { workspace_candidate_id: string; availability: ProjectAvailability | null }[];
}
export interface ProjectAvailabilityOperations {
  listProjectAvailability(actor: Actor, workspaceId: string): Promise<ProjectAvailabilityList>;
  setProjectAvailability(actor: Actor, workspaceId: string, input: ProjectAvailabilitySet, context?: MutationContext): Promise<ProjectAvailabilityResult>;
}

export const AVAILABILITY_LABEL: Record<ProjectAvailabilityStatus, string> = { available: 'Available', not_available: 'Not available', checking: 'Checking' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::\d{2})?)$/u;

function invalid(message = 'Request does not match the availability contract.'): never { throw new DomainError('VALIDATION_FAILED', message, 400); }
function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
/** A calendar date YYYY-MM-DD that exists (no 2027-02-30). */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number); const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}
function dateIn(value: unknown, key: string): string | null {
  if (value === null) return null; if (!isCalendarDate(value)) invalid(`${key} is a date (YYYY-MM-DD) or null.`); return value;
}

export function parseProjectAvailabilitySet(value: unknown): ProjectAvailabilitySet {
  const allowed = ['workspace_candidate_ids', 'status', 'note', 'available_from', 'available_until'];
  if (!plain(value) || Object.keys(value).some(key => !allowed.includes(key))) invalid();
  const row = value as Record<string, unknown>;
  if (!Object.hasOwn(row, 'workspace_candidate_ids') || !Object.hasOwn(row, 'status')) invalid('workspace_candidate_ids and status are required.');
  const ids = row.workspace_candidate_ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > AVAILABILITY_PEOPLE_LIMIT || ids.some(id => typeof id !== 'string' || !UUID.test(id)) || new Set(ids).size !== ids.length)
    invalid(`Choose 1 to ${AVAILABILITY_PEOPLE_LIMIT} different people.`);
  if (row.status !== null && !AVAILABILITY_STATUSES.includes(row.status as ProjectAvailabilityStatus)) invalid('Choose Available, Not available or Checking (or null to clear).');
  const result: ProjectAvailabilitySet = { workspace_candidate_ids: [...ids as string[]], status: row.status as ProjectAvailabilityStatus | null };
  if (Object.hasOwn(row, 'note')) {
    if (row.note !== null && (typeof row.note !== 'string' || row.note.length > AVAILABILITY_NOTE_LIMIT)) invalid(`Keep the note under ${AVAILABILITY_NOTE_LIMIT} characters.`);
    result.note = typeof row.note === 'string' ? row.note.trim() || null : null;
  }
  if (Object.hasOwn(row, 'available_from')) result.available_from = dateIn(row.available_from, 'available_from');
  if (Object.hasOwn(row, 'available_until')) result.available_until = dateIn(row.available_until, 'available_until');
  if (result.available_from && result.available_until && result.available_from > result.available_until) invalid('The first date must be on or before the last date.');
  return result;
}

// Strict projection of the central answer: anything else is a contract break, never passed through.
function bad(): never { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Availability did not match its published contract.', 503); }
function exact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!plain(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) bad();
  return value as Record<string, unknown>;
}
function uuid(value: unknown): string { if (typeof value !== 'string' || !UUID.test(value)) bad(); return value as string; }
function textOrNull(value: unknown, limit: number): string | null {
  if (value === null) return null; if (typeof value !== 'string' || !value.length || value.length > limit) bad(); return value as string;
}
function dateOut(value: unknown): string | null { if (value === null) return null; if (!isCalendarDate(value)) bad(); return value as string; }

export function projectAvailabilityDto(value: unknown): ProjectAvailability {
  const row = exact(value, ['workspace_candidate_id', 'status', 'note', 'available_from', 'available_until', 'changed_by_name', 'changed_at', 'row_version']);
  if (!AVAILABILITY_STATUSES.includes(row.status as ProjectAvailabilityStatus)) bad();
  if (typeof row.changed_at !== 'string' || !STAMP.test(row.changed_at)) bad();
  if (!Number.isSafeInteger(row.row_version) || (row.row_version as number) < 1) bad();
  const from = dateOut(row.available_from); const until = dateOut(row.available_until);
  return { workspace_candidate_id: uuid(row.workspace_candidate_id), status: row.status as ProjectAvailabilityStatus, note: textOrNull(row.note, AVAILABILITY_NOTE_LIMIT),
    available_from: from, available_until: until, changed_by_name: textOrNull(row.changed_by_name, 200) ?? bad(), changed_at: row.changed_at as string, row_version: row.row_version as number };
}
export function projectAvailabilityListDto(value: unknown, workspaceId: string): ProjectAvailabilityList {
  const row = exact(value, ['workspace_id', 'items']);
  if (uuid(row.workspace_id) !== workspaceId || !Array.isArray(row.items)) bad();
  const items = (row.items as unknown[]).map(projectAvailabilityDto);
  if (new Set(items.map(item => item.workspace_candidate_id)).size !== items.length) bad();
  return { workspace_id: workspaceId, items };
}
export function projectAvailabilityResultDto(value: unknown, workspaceId: string, input: ProjectAvailabilitySet): ProjectAvailabilityResult {
  const row = exact(value, ['workspace_id', 'status', 'people']);
  if (uuid(row.workspace_id) !== workspaceId || row.status !== input.status || !Array.isArray(row.people) || row.people.length !== input.workspace_candidate_ids.length) bad();
  const people = (row.people as unknown[]).map(item => {
    const person = exact(item, ['workspace_candidate_id', 'availability']);
    const availability = person.availability === null ? null : projectAvailabilityDto(person.availability);
    const id = uuid(person.workspace_candidate_id);
    if ((input.status === null) !== (availability === null) || (availability && (availability.workspace_candidate_id !== id || availability.status !== input.status))) bad();
    return { workspace_candidate_id: id, availability };
  });
  const ids = new Set(people.map(person => person.workspace_candidate_id));
  if (ids.size !== people.length || input.workspace_candidate_ids.some(id => !ids.has(id))) bad();
  return { workspace_id: workspaceId, status: input.status, people };
}

/* ---------- Shared wording (cast cards, the availability popover, client links) ---------- */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "12 Jan 2027" from YYYY-MM-DD, independent of the browser's time zone. */
export function formatAvailabilityDate(value: string): string {
  const [y, m, d] = value.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`;
}
/** The date range in words, as client links show it (central SQL writes the same text): "12 Jan 2027 – 20 Jan 2027". */
export function availabilityDates(from: string | null, until: string | null): string | null {
  if (from && until) return from === until ? `On ${formatAvailabilityDate(from)}` : `${formatAvailabilityDate(from)} – ${formatAvailabilityDate(until)}`;
  if (from) return `From ${formatAvailabilityDate(from)}`;
  if (until) return `Until ${formatAvailabilityDate(until)}`;
  return null;
}
/** "Not available · 12 Jan 2027 – 20 Jan 2027" — what a cast card's dot says. */
export function availabilitySummary(item: Pick<ProjectAvailability, 'status' | 'available_from' | 'available_until'>): string {
  const dates = availabilityDates(item.available_from, item.available_until);
  return dates ? `${AVAILABILITY_LABEL[item.status]} · ${dates}` : AVAILABILITY_LABEL[item.status];
}
/** "Changed by Mona, 3 Dec 2026, 14:05" in the viewer's own time. */
export function availabilityChanged(item: Pick<ProjectAvailability, 'changed_by_name' | 'changed_at'>, locale?: string): string {
  const when = new Date(item.changed_at);
  const stamp = Number.isNaN(when.getTime()) ? item.changed_at : when.toLocaleString(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `Changed by ${item.changed_by_name}, ${stamp}`;
}
/** The status shared by every chosen person, or 'mixed' / null (none set). */
export function sharedAvailability(items: readonly (ProjectAvailability | null | undefined)[]): ProjectAvailabilityStatus | 'mixed' | null {
  const values = new Set(items.map(item => item?.status ?? null));
  if (values.size !== 1) return 'mixed';
  return [...values][0];
}

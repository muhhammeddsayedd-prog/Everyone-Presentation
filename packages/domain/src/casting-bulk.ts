import { DomainError } from './types.ts';
import type { Slot } from './specs-types.ts';
import { laneOutput, type Assignment, type AssignmentPosition, type CastingOutput } from './casting-types.ts';

/**
 * Bulk casting (cycle 14, m66): a whole slot, or notes for many casting choices, in one transaction.
 * The database is authoritative for every rule (Main/Backup only in Final, one active choice per person per slot, role
 * requirements, revisions, idempotency); these parsers only bound and normalise the request shape.
 */
export const CAST_SLOT_MAX_PEOPLE = 50;
export const NOTES_BULK_MAX = 200;
/** Serialized request budget for the two bulk operations (each note stays within 64 KB). */
export const castingBulkMaximumBytes = 1_048_576;

export interface CastSlotPerson {
  candidate_id?: string; workspace_candidate_id?: string; position?: AssignmentPosition; lane?: CastingOutput; sort_order?: number;
  presentation_notes?: string | null; internal_notes?: string | null; override_requirements?: boolean; row_version?: number;
}
export interface CastSlotBulk {
  slot_id?: string; role_id?: string; expected_slot_row_version?: number; replace?: boolean; lane?: CastingOutput;
  people: CastSlotPerson[]; remove_assignment_ids?: string[];
}
export interface CastSlotOutcome {
  index: number; candidate_id: string; workspace_candidate_id: string; assignment_id: string;
  outcome: 'created' | 'updated' | 'unchanged'; added_to_presentation: boolean;
}
export interface CastSlotBulkResult {
  slot: Slot; changed: boolean; people: CastSlotOutcome[]; removed_assignment_ids: string[]; demoted_assignment_ids: string[]; assignments: Assignment[];
}
export interface AssignmentNote { assignment_id: string; row_version?: number; presentation_notes?: string | null; internal_notes?: string | null }
export interface AssignmentNotesBulk { notes: AssignmentNote[] }
export interface AssignmentNotesBulkResult { workspace_id: string; changed_count: number; assignments: Assignment[] }

function invalid(message = 'Request does not match the casting operation contract.'): never { throw new DomainError('VALIDATION_FAILED', message, 400); }
function object(value: unknown, path: string, allowed: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![null, Object.prototype].includes(Object.getPrototypeOf(value))) invalid(`${path} must be an object.`);
  const unknown = Object.keys(value as object).filter(key => !allowed.includes(key));
  if (unknown.length) invalid(`${path} has unknown field(s): ${unknown.slice(0, 5).map(key => JSON.stringify(key.slice(0, 40))).join(', ')}. Use only: ${allowed.join(', ')}.`);
  return value as Record<string, unknown>;
}
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200 && value.trim() === value;
function id(value: unknown, path: string): string { if (!isId(value)) invalid(`${path} must be an id.`); return value; }
function note(value: unknown, path: string): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || new TextEncoder().encode(value).byteLength > 65536) invalid(`${path} must be text (at most 64 KB) or null.`);
  return value;
}
function revision(value: unknown, path: string): number { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) invalid(`${path} must be a whole number from 1.`); return value; }
function bounded<T>(value: T): T { if (new TextEncoder().encode(JSON.stringify(value)).byteLength > castingBulkMaximumBytes) invalid('The request is larger than 1 MB.'); return value; }
const PERSON_FIELDS = ['candidate_id', 'workspace_candidate_id', 'position', 'lane', 'sort_order', 'presentation_notes', 'internal_notes', 'override_requirements', 'row_version'] as const;

export function parseCastSlotBulk(value: unknown): CastSlotBulk {
  const input = object(value, 'body', ['slot_id', 'role_id', 'expected_slot_row_version', 'replace', 'lane', 'people', 'remove_assignment_ids']);
  const result: CastSlotBulk = { people: [] };
  if (input.slot_id !== undefined) result.slot_id = id(input.slot_id, 'slot_id');
  if (input.role_id !== undefined) result.role_id = id(input.role_id, 'role_id');
  if (!result.slot_id && !result.role_id) invalid('Give slot_id or role_id.');
  if (input.expected_slot_row_version !== undefined) result.expected_slot_row_version = revision(input.expected_slot_row_version, 'expected_slot_row_version');
  if (input.replace !== undefined) { if (typeof input.replace !== 'boolean') invalid('replace must be true or false.'); result.replace = input.replace; }
  // Neutral lane ids (pool = everyone/Selection, picked = Shortlist, final); the stored ids keep their old meaning.
  if (input.lane !== undefined) { const lane = laneOutput(input.lane); if (!lane) invalid('lane is pool (Selection), picked (Shortlist) or final.'); result.lane = lane; }
  const people = input.people ?? [];
  if (!Array.isArray(people) || people.length > CAST_SLOT_MAX_PEOPLE) invalid(`people must be a list of at most ${CAST_SLOT_MAX_PEOPLE} people.`);
  result.people = people.map((entry, index) => {
    const path = `people[${index}]`; const row = object(entry, path, PERSON_FIELDS);
    if ((row.candidate_id === undefined) === (row.workspace_candidate_id === undefined)) invalid(`${path} needs exactly one of candidate_id or workspace_candidate_id.`);
    const person: CastSlotPerson = row.candidate_id !== undefined ? { candidate_id: id(row.candidate_id, `${path}.candidate_id`) } : { workspace_candidate_id: id(row.workspace_candidate_id, `${path}.workspace_candidate_id`) };
    if (row.position !== undefined) { if (!['option', 'main', 'backup'].includes(row.position as string)) invalid(`${path}.position is option, main or backup.`); person.position = row.position as AssignmentPosition; }
    if (row.lane !== undefined) { const lane = laneOutput(row.lane); if (!lane) invalid(`${path}.lane is pool, picked or final.`); person.lane = lane; }
    if (row.sort_order !== undefined) { if (typeof row.sort_order !== 'number' || !Number.isSafeInteger(row.sort_order) || row.sort_order < 0) invalid(`${path}.sort_order must be a whole number from 0.`); person.sort_order = row.sort_order; }
    for (const key of ['presentation_notes', 'internal_notes'] as const) if (Object.hasOwn(row, key)) person[key] = note(row[key], `${path}.${key}`);
    if (row.override_requirements !== undefined) { if (typeof row.override_requirements !== 'boolean') invalid(`${path}.override_requirements must be true or false.`); person.override_requirements = row.override_requirements; }
    if (row.row_version !== undefined) person.row_version = revision(row.row_version, `${path}.row_version`);
    return person;
  });
  if (Array.isArray(input.remove_assignment_ids) || input.remove_assignment_ids !== undefined) {
    if (!Array.isArray(input.remove_assignment_ids) || input.remove_assignment_ids.length > 200) invalid('remove_assignment_ids must be a list of at most 200 ids.');
    result.remove_assignment_ids = input.remove_assignment_ids.map((item, index) => id(item, `remove_assignment_ids[${index}]`));
  }
  if (!result.people.length && !result.remove_assignment_ids?.length && result.replace !== true) invalid('Send at least one person (or remove_assignment_ids, or replace=true to empty the slot).');
  // m69d: any number of Mains per slot; Main/Backup put the person in Final, so the everyone lane cannot hold them.
  const lost = result.people.findIndex(person => (person.lane ?? result.lane) === 'shortlist' && (person.position === 'main' || person.position === 'backup'));
  if (lost >= 0) invalid(`people[${lost}]: Main and Backup are only in Final. Use lane final.`);
  return bounded(result);
}

/** Cycle 15: many slots in one call (public.eps_cast_slots_bulk). Each group is one cast_slot_bulk with its own key. */
export const CAST_SLOTS_MAX_GROUPS = 30;
export interface CastSlotsBulkGroup { body: CastSlotBulk; idempotency_key: string }
export interface CastSlotsBulk { groups: CastSlotsBulkGroup[]; stop_on_error?: boolean }
export interface CastSlotsBulkGroupError { code: string; message: string; status: number; details: Record<string, unknown> }
export interface CastSlotsBulkGroupResult { index: number; status: 'ok' | 'error' | 'skipped'; result?: CastSlotBulkResult; error?: CastSlotsBulkGroupError }
export interface CastSlotsBulkResult { workspace_id: string; groups: CastSlotsBulkGroupResult[] }

export function parseCastSlotsBulk(value: unknown): CastSlotsBulk {
  const input = object(value, 'body', ['groups', 'stop_on_error']);
  if (!Array.isArray(input.groups) || input.groups.length < 1 || input.groups.length > CAST_SLOTS_MAX_GROUPS) invalid(`groups must list 1 to ${CAST_SLOTS_MAX_GROUPS} slots.`);
  const groups = input.groups.map((entry, index) => {
    const row = object(entry, `groups[${index}]`, ['body', 'idempotency_key']);
    if (typeof row.idempotency_key !== 'string' || row.idempotency_key.length < 16 || row.idempotency_key.length > 200) invalid(`groups[${index}].idempotency_key must be 16 to 200 characters.`);
    return { body: parseCastSlotBulk(row.body), idempotency_key: row.idempotency_key };
  });
  const result: CastSlotsBulk = { groups };
  if (input.stop_on_error !== undefined) { if (typeof input.stop_on_error !== 'boolean') invalid('stop_on_error must be true or false.'); result.stop_on_error = input.stop_on_error; }
  if (new TextEncoder().encode(JSON.stringify(result)).byteLength > 4 * castingBulkMaximumBytes) invalid('The request is larger than 4 MB.');
  return result;
}

export function parseAssignmentNotesBulk(value: unknown): AssignmentNotesBulk {
  const input = object(value, 'body', ['notes']);
  if (!Array.isArray(input.notes) || input.notes.length < 1 || input.notes.length > NOTES_BULK_MAX) invalid(`notes must be a list of 1 to ${NOTES_BULK_MAX} entries.`);
  const notes = input.notes.map((entry, index) => {
    const path = `notes[${index}]`; const row = object(entry, path, ['assignment_id', 'row_version', 'presentation_notes', 'internal_notes']);
    const item: AssignmentNote = { assignment_id: id(row.assignment_id, `${path}.assignment_id`) };
    if (row.row_version !== undefined) item.row_version = revision(row.row_version, `${path}.row_version`);
    for (const key of ['presentation_notes', 'internal_notes'] as const) if (Object.hasOwn(row, key)) item[key] = note(row[key], `${path}.${key}`);
    if (!Object.hasOwn(item, 'presentation_notes') && !Object.hasOwn(item, 'internal_notes')) invalid(`${path} needs presentation_notes or internal_notes (null clears).`);
    return item;
  });
  if (new Set(notes.map(item => item.assignment_id)).size !== notes.length) invalid('notes lists the same assignment twice; list each one once.');
  return bounded({ notes });
}

import { DomainError, type Actor, type MutationContext } from './types.ts';
import { COPY_SLOT_LIMIT, COPY_SUBTITLE_LIMIT, COPY_TITLE_LIMIT, type CopyCreate, type CopyCreated, type CopyList, type CopyPatch,
  type CopySlotsSet, type CopyUngroup, type PresentationCopy, type SlidesHiddenResult, type SlidesHiddenSet } from './copies-types.ts';
import type { Slot } from './specs-types.ts';

/* Copies (cycle 11, m41): parsers, the strict DTO validator and the operations contract shared by the HTTP route, MCP
   and the central adapter. Central SQL (eps_create_copy and friends) applies the same rules again: titles are trimmed
   and a blank title means the automatic "Copy N"; every write is fenced by the WORKSPACE row_version. */

export interface CopyOperations {
  listCopies(actor: Actor, workspaceId: string): Promise<CopyList>;
  createCopy(actor: Actor, workspaceId: string, input: CopyCreate, context?: MutationContext): Promise<CopyCreated>;
  updateCopy(actor: Actor, copyId: string, patch: CopyPatch, context?: MutationContext): Promise<CopyList>;
  setCopySlots(actor: Actor, copyId: string, input: CopySlotsSet, context?: MutationContext): Promise<CopyList>;
  ungroupCopy(actor: Actor, copyId: string, input: CopyUngroup, context?: MutationContext): Promise<CopyList>;
  /** Hide or show slides (m49). */
  setSlidesHidden(actor: Actor, workspaceId: string, input: SlidesHiddenSet, context?: MutationContext): Promise<SlidesHiddenResult>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::\d{2})?)$/u;
const MAX_VERSION = 9007199254740991;

function invalid(message = 'Request does not match the copy operation contract.'): never { throw new DomainError('VALIDATION_FAILED', message, 400); }
function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function object(value: unknown, allowed: readonly string[], required: readonly string[]): Record<string, unknown> {
  if (!plain(value) || Object.keys(value).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(value, key))) invalid();
  return value as Record<string, unknown>;
}
function revision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) invalid('Provide the workspace row_version you read.');
  return value as number;
}
const characters = (value: string) => [...value].length;
function controlFree(value: string) {
  for (const char of value) { const cp = char.codePointAt(0)!; if (cp < 32 || cp === 127 || cp >= 0xd800 && cp <= 0xdfff) return false; }
  return true;
}
/** Title/subtitle: null or text; trimmed; blank becomes null (title null = automatic "Copy N"). One line, bounded. */
export function parseCopyText(value: unknown, maximum: number): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') invalid('A copy title or subtitle is text or null.');
  const text = (value as string).trim();
  if (characters(text) > maximum || !controlFree(text)) invalid(`Keep the copy ${maximum === COPY_TITLE_LIMIT ? 'title' : 'subtitle'} to ${maximum} characters on one line.`);
  return text || null;
}
/** Slot ids: distinct identifiers, at most COPY_SLOT_LIMIT; `allowEmpty` only for "set slots" (an empty list ungroups). */
export function parseCopySlotIds(value: unknown, allowEmpty: boolean): string[] {
  if (!Array.isArray(value) || value.length > COPY_SLOT_LIMIT || !allowEmpty && value.length === 0) invalid(allowEmpty ? `Send at most ${COPY_SLOT_LIMIT} slots.` : `A copy needs 1 to ${COPY_SLOT_LIMIT} slots.`);
  if (value.some(item => typeof item !== 'string' || !UUID.test(item))) invalid('Slots are identified by their ids.');
  if (new Set(value).size !== value.length) invalid('Each slot is listed once.');
  return [...value as string[]];
}

export function parseCopyCreate(value: unknown): CopyCreate {
  const row = object(value, ['row_version', 'slot_ids', 'title', 'subtitle'], ['row_version', 'slot_ids']);
  const result: CopyCreate = { row_version: revision(row.row_version), slot_ids: parseCopySlotIds(row.slot_ids, false) };
  if (Object.hasOwn(row, 'title')) result.title = parseCopyText(row.title, COPY_TITLE_LIMIT);
  if (Object.hasOwn(row, 'subtitle')) result.subtitle = parseCopyText(row.subtitle, COPY_SUBTITLE_LIMIT);
  return result;
}
export function parseCopyPatch(value: unknown): CopyPatch {
  const row = object(value, ['row_version', 'title', 'subtitle'], ['row_version']);
  const result: CopyPatch = { row_version: revision(row.row_version) };
  if (!Object.hasOwn(row, 'title') && !Object.hasOwn(row, 'subtitle')) invalid('Change the title or the subtitle.');
  if (Object.hasOwn(row, 'title')) result.title = parseCopyText(row.title, COPY_TITLE_LIMIT);
  if (Object.hasOwn(row, 'subtitle')) result.subtitle = parseCopyText(row.subtitle, COPY_SUBTITLE_LIMIT);
  return result;
}
export function parseCopySlotsSet(value: unknown): CopySlotsSet {
  const row = object(value, ['row_version', 'slot_ids'], ['row_version', 'slot_ids']);
  return { row_version: revision(row.row_version), slot_ids: parseCopySlotIds(row.slot_ids, true) };
}
export function parseCopyUngroup(value: unknown): CopyUngroup {
  const row = object(value, ['row_version'], ['row_version']);
  return { row_version: revision(row.row_version) };
}
export function parseSlidesHiddenSet(value: unknown): SlidesHiddenSet {
  const row = object(value, ['row_version', 'slot_ids', 'hidden'], ['row_version', 'slot_ids', 'hidden']);
  if (typeof row.hidden !== 'boolean') invalid('hidden is true or false.');
  return { row_version: revision(row.row_version), slot_ids: parseCopySlotIds(row.slot_ids, false), hidden: row.hidden as boolean };
}

// Strict projection of the central answer: anything else is a contract break, never passed through.
function bad(): never { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Copies did not match their published contract.', 503); }
function exact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!plain(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) bad();
  return value as Record<string, unknown>;
}
function uuid(value: unknown): string { if (typeof value !== 'string' || !UUID.test(value)) bad(); return value as string; }
function stamp(value: unknown): string { if (typeof value !== 'string' || !STAMP.test(value) || !Number.isFinite(Date.parse(value))) bad(); return value as string; }
function words(value: unknown, maximum: number): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !value.trim() || characters(value) > maximum || !controlFree(value)) bad();
  return value as string;
}
function slotIds(value: unknown, minimum: number): string[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > 10000) bad();
  const ids = (value as unknown[]).map(uuid); if (new Set(ids).size !== ids.length) bad();
  return ids;
}
function version(value: unknown): number { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_VERSION) bad(); return value as number; }

export function presentationCopyDto(value: unknown, workspaceId?: string): PresentationCopy {
  const row = exact(value, ['id', 'workspace_id', 'title', 'subtitle', 'slot_ids', 'row_version', 'created_at', 'updated_at']);
  const result: PresentationCopy = { id: uuid(row.id), workspace_id: uuid(row.workspace_id), title: words(row.title, COPY_TITLE_LIMIT),
    subtitle: words(row.subtitle, COPY_SUBTITLE_LIMIT), slot_ids: slotIds(row.slot_ids, 1), row_version: version(row.row_version),
    created_at: stamp(row.created_at), updated_at: stamp(row.updated_at) };
  if (workspaceId !== undefined && result.workspace_id !== workspaceId) bad();
  return result;
}
/** CopyList; with `withCopyId` the CopyCreated answer (whose `copy_id` must be one of the listed copies). */
export function copyListDto(value: unknown, workspaceId?: string): CopyList;
export function copyListDto(value: unknown, workspaceId: string | undefined, withCopyId: true): CopyCreated;
export function copyListDto(value: unknown, workspaceId?: string, withCopyId = false): CopyList | CopyCreated {
  const row = exact(value, ['workspace_id', 'workspace_row_version', 'copies', ...(withCopyId ? ['copy_id'] : [])]);
  const workspace = uuid(row.workspace_id);
  if (workspaceId !== undefined && workspace !== workspaceId) bad();
  if (!Array.isArray(row.copies) || row.copies.length > 10000) bad();
  const copies = (row.copies as unknown[]).map(item => presentationCopyDto(item, workspace));
  const seenCopies = new Set<string>(); const seenSlots = new Set<string>();
  for (const copy of copies) {
    if (seenCopies.has(copy.id)) bad(); seenCopies.add(copy.id);
    for (const slot of copy.slot_ids) { if (seenSlots.has(slot)) bad(); seenSlots.add(slot); }
  }
  const list: CopyList = { workspace_id: workspace, workspace_row_version: version(row.workspace_row_version), copies };
  if (!withCopyId) return list;
  const copyId = uuid(row.copy_id); if (!seenCopies.has(copyId)) bad();
  return { ...list, copy_id: copyId };
}

function hiddenSlotDto(value: unknown, hidden: boolean): Slot {
  const hasNote = plain(value) && Object.hasOwn(value, 'presentation_note');
  const row = exact(value, ['id', 'role_id', 'label', 'sort_order', 'row_version', 'archived', 'hidden', ...(hasNote ? ['presentation_note'] : [])]);
  if (typeof row.label !== 'string' || typeof row.sort_order !== 'number' || !Number.isSafeInteger(row.sort_order) || row.sort_order < 0
    || row.archived !== false || row.hidden !== hidden || hasNote && row.presentation_note !== null && typeof row.presentation_note !== 'string') bad();
  return { id: uuid(row.id), role_id: uuid(row.role_id), label: row.label as string, sort_order: row.sort_order as number, row_version: version(row.row_version),
    archived: false, hidden, ...(hasNote ? { presentation_note: row.presentation_note as string | null } : {}) };
}
/** The answer of a hide/show: the workspace's new revision and exactly the requested slots, each now in the requested state. */
export function slidesHiddenDto(value: unknown, workspaceId: string, input: SlidesHiddenSet): SlidesHiddenResult {
  const row = exact(value, ['workspace_id', 'workspace_row_version', 'hidden', 'slots']);
  if (uuid(row.workspace_id) !== workspaceId || row.hidden !== input.hidden || !Array.isArray(row.slots) || row.slots.length !== input.slot_ids.length) bad();
  const slots = (row.slots as unknown[]).map(item => hiddenSlotDto(item, input.hidden));
  const ids = new Set(slots.map(slot => slot.id));
  if (ids.size !== slots.length || input.slot_ids.some(id => !ids.has(id))) bad();
  return { workspace_id: workspaceId, workspace_row_version: version(row.workspace_row_version), hidden: input.hidden, slots };
}

import { DomainError, type Actor, type MutationContext } from './types.ts';

/* Prompt memory (cycle 13, m52): the values the signed-in user last used to fill Claude prompt blanks, so the prompt
   popup can suggest them on any device. Up to 5 per kind, newest first. A value is a label (what goes into the prompt)
   and an optional reference (ids used only to load the right roles and people later; never copied into a prompt).
   Own record only; suggestions never fill anything by themselves and never grant anything. */

export const PROMPT_MEMORY_KINDS = ['project', 'role', 'person', 'number', 'link'] as const;
export type PromptMemoryKind = typeof PROMPT_MEMORY_KINDS[number];
export const PROMPT_MEMORY_REF_KEYS = ['project_id', 'workspace_id', 'role_id', 'candidate_id', 'link_id'] as const;
export type PromptMemoryRef = Partial<Record<typeof PROMPT_MEMORY_REF_KEYS[number], string>>;
export const PROMPT_MEMORY_PER_KIND = 5;
export const PROMPT_MEMORY_LABEL_LIMIT = 200;
export const PROMPT_MEMORY_REMEMBER_LIMIT = 12;

export interface PromptMemoryEntry { label: string; ref: PromptMemoryRef | null; used_at: string }
export interface PromptMemory {
  entries: Partial<Record<PromptMemoryKind, PromptMemoryEntry[]>>;
  /** 0 before the first save. */
  row_version: number;
  updated_at: string | null;
}
export interface PromptMemoryValue { kind: PromptMemoryKind; label: string; ref?: PromptMemoryRef | null }
/** Either remember values (moved to the front of their kind) or clear everything. */
export type PromptMemoryPatch = { row_version: number; remember: PromptMemoryValue[] } | { row_version: number; clear: true };
export interface PromptMemoryOperations {
  getPromptMemory(actor: Actor): Promise<PromptMemory>;
  updatePromptMemory(actor: Actor, input: PromptMemoryPatch, context?: MutationContext): Promise<PromptMemory>;
}

export const EMPTY_PROMPT_MEMORY: PromptMemory = Object.freeze({ entries: {}, row_version: 0, updated_at: null }) as PromptMemory;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/u;

function invalid(message = 'Prompt memory changes do not match the operation contract.'): never { throw new DomainError('INVALID_REQUEST', message, 400); }
function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function isKind(value: unknown): value is PromptMemoryKind { return PROMPT_MEMORY_KINDS.includes(value as PromptMemoryKind); }
function isLabel(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 1 && [...value.trim()].length <= PROMPT_MEMORY_LABEL_LIMIT && !CONTROL.test(value);
}
function isRef(value: unknown): value is PromptMemoryRef {
  return plain(value) && Object.entries(value).every(([key, id]) => (PROMPT_MEMORY_REF_KEYS as readonly string[]).includes(key) && typeof id === 'string' && UUID.test(id));
}
/** An empty reference object is stored as null. */
function refOf(value: unknown): PromptMemoryRef | null { return value && isRef(value) && Object.keys(value).length ? { ...value } : null; }

export function parsePromptMemoryPatch(value: unknown): PromptMemoryPatch {
  if (!plain(value) || Object.keys(value).some(key => !['row_version', 'remember', 'clear'].includes(key))) invalid();
  if (!Number.isSafeInteger(value.row_version) || (value.row_version as number) < 0) invalid('Provide the prompt memory row_version you read (0 before the first save).');
  const row_version = value.row_version as number;
  if (Object.hasOwn(value, 'remember') === Object.hasOwn(value, 'clear')) invalid('Send either remember or clear.');
  if (Object.hasOwn(value, 'clear')) { if (value.clear !== true) invalid('Clear is sent as true.'); return { row_version, clear: true }; }
  const list = value.remember;
  if (!Array.isArray(list) || list.length < 1 || list.length > PROMPT_MEMORY_REMEMBER_LIMIT) invalid(`Remember 1 to ${PROMPT_MEMORY_REMEMBER_LIMIT} values.`);
  const remember = list.map(item => {
    if (!plain(item) || Object.keys(item).some(key => !['kind', 'label', 'ref'].includes(key)) || !isKind(item.kind) || !isLabel(item.label)) invalid('Each value needs a known kind and a short label.');
    if (item.ref !== undefined && item.ref !== null && !isRef(item.ref)) invalid('A reference holds known ids only.');
    const ref = refOf(item.ref);
    return { kind: item.kind, label: item.label, ...(ref ? { ref } : {}) } as PromptMemoryValue;
  });
  return { row_version, remember };
}

function bad(): never { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Prompt memory did not match its published contract.', 503); }
function stamp(value: unknown): string { if (typeof value !== 'string' || !STAMP.test(value) || !Number.isFinite(Date.parse(value))) bad(); return value; }
/** Strict projection of the stored record (central RPC or fixture file). */
export function promptMemoryDto(value: unknown): PromptMemory {
  if (!plain(value) || Object.keys(value).length !== 3 || !['entries', 'row_version', 'updated_at'].every(key => Object.hasOwn(value, key))) bad();
  if (!Number.isSafeInteger(value.row_version) || (value.row_version as number) < 0) bad();
  if (!plain(value.entries)) bad();
  const entries: PromptMemory['entries'] = {};
  for (const [kind, list] of Object.entries(value.entries)) {
    if (!isKind(kind) || !Array.isArray(list) || list.length > PROMPT_MEMORY_PER_KIND) bad();
    entries[kind] = list.map(item => {
      if (!plain(item) || Object.keys(item).length !== 3 || !isLabel(item.label) || (item.ref !== null && !isRef(item.ref))) bad();
      return { label: item.label as string, ref: item.ref === null ? null : { ...(item.ref as PromptMemoryRef) }, used_at: stamp(item.used_at) };
    });
  }
  const updated_at = value.updated_at === null ? null : stamp(value.updated_at);
  if ((value.row_version === 0) !== (updated_at === null)) bad();
  return { entries, row_version: value.row_version as number, updated_at };
}

const sameRef = (a: PromptMemoryRef | null, b: PromptMemoryRef | null) => JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b ?? {}).sort());
/** Applies a parsed patch (fixture store and tests; central SQL mirrors these rules). */
export function applyPromptMemoryPatch(current: PromptMemory, patch: PromptMemoryPatch, at: string): PromptMemory {
  if (patch.row_version !== current.row_version) throw new DomainError('STALE_RESOURCE_VERSION', 'Your prompt suggestions changed in another tab. Reload and try again.', 409, { current_row_version: current.row_version });
  if ('clear' in patch) return { entries: {}, row_version: current.row_version + 1, updated_at: at };
  const entries: PromptMemory['entries'] = Object.fromEntries(Object.entries(current.entries).map(([kind, list]) => [kind, [...(list ?? [])]]));
  // The first value of the list ends newest.
  for (const value of [...patch.remember].reverse()) {
    const label = value.label.trim(); const ref = value.ref ?? null;
    const rest = (entries[value.kind] ?? []).filter(item => !(item.label === label && sameRef(item.ref, ref)));
    entries[value.kind] = [{ label, ref, used_at: at }, ...rest].slice(0, PROMPT_MEMORY_PER_KIND);
  }
  return { entries, row_version: current.row_version + 1, updated_at: at };
}

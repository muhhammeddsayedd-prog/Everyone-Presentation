import { DomainError, type Actor, type MutationContext } from './types.ts';

/* The signed-in user's own display preferences (cycle 13, m57): today only the colour theme behind the sun/moon toggle.
   Before the first save they read as the default (dark, row_version 0). Read and changed only by that user through the
   UI, the API or MCP. Display only: they never grant anything. */

export const THEMES = ['dark', 'light'] as const;
export type Theme = (typeof THEMES)[number];
export interface DisplayPreferences {
  theme: Theme;
  /** 0 before the first save. */
  row_version: number;
  updated_at: string | null;
}
export interface DisplayPreferencesPatch { row_version: number; theme: Theme }
export const DEFAULT_DISPLAY_PREFERENCES: Readonly<DisplayPreferences> = Object.freeze({ theme: 'dark', row_version: 0, updated_at: null });
export interface DisplayPreferencesOperations {
  getDisplayPreferences(actor: Actor): Promise<DisplayPreferences>;
  updateDisplayPreferences(actor: Actor, input: DisplayPreferencesPatch, context?: MutationContext): Promise<DisplayPreferences>;
}

const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::\d{2})?)$/u;
function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
export function isTheme(value: unknown): value is Theme { return typeof value === 'string' && (THEMES as readonly string[]).includes(value); }

/** Strict: exactly row_version and theme. */
export function parseDisplayPreferencesPatch(value: unknown): DisplayPreferencesPatch {
  const invalid = (message: string): never => { throw new DomainError('INVALID_REQUEST', message, 400); };
  if (!plain(value) || Object.keys(value).length !== 2 || !Object.hasOwn(value, 'row_version') || !Object.hasOwn(value, 'theme')) invalid('Send row_version and theme.');
  const row = value as Record<string, unknown>;
  if (!Number.isSafeInteger(row.row_version) || (row.row_version as number) < 0) invalid('Provide the row_version you read (0 before the first save).');
  if (!isTheme(row.theme)) invalid('Choose the dark or light theme.');
  return { row_version: row.row_version as number, theme: row.theme as Theme };
}

const DTO_KEYS = ['theme', 'row_version', 'updated_at'];
/** Strict projection of the stored record (central RPC or fixture file). */
export function displayPreferencesDto(value: unknown): DisplayPreferences {
  const bad = (): never => { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The display preferences did not match their published contract.', 503); };
  if (!plain(value) || Object.keys(value).length !== DTO_KEYS.length || DTO_KEYS.some(key => !Object.hasOwn(value, key))) bad();
  const row = value as Record<string, unknown>;
  if (!isTheme(row.theme) || !Number.isSafeInteger(row.row_version) || (row.row_version as number) < 0) bad();
  const at = row.updated_at;
  if (at !== null && (typeof at !== 'string' || !STAMP.test(at) || !Number.isFinite(Date.parse(at)))) bad();
  // Never saved <=> no timestamp.
  if ((row.row_version === 0) !== (at === null)) bad();
  return { theme: row.theme as Theme, row_version: row.row_version as number, updated_at: at as string | null };
}

/** Applies a parsed patch (fixture store and tests; central SQL mirrors these rules). */
export function applyDisplayPreferencesPatch(current: DisplayPreferences, patch: DisplayPreferencesPatch, at: string): DisplayPreferences {
  if (patch.row_version !== current.row_version) {
    throw new DomainError('STALE_RESOURCE_VERSION', 'Your display preferences changed in another tab. Reload and try again.', 409, { current_row_version: current.row_version });
  }
  return { theme: patch.theme, row_version: current.row_version + 1, updated_at: at };
}

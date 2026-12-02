/**
 * Role cast filters (cycle 11, owner decision 2026-12-02): structured role requirements that decide which cast fit a
 * role. Chosen only from dropdowns, checkboxes and ranges; never free text. OR within a field, AND across fields; a
 * person whose profile lacks a filtered value does not fit. The database (m38, eps.role_cast_fit) is the authority;
 * this module is the shared contract, validation and the slide wording derived from the filters.
 */
import { profileField, type ProfileOption } from './profile.ts';
import type { RoleRequirements } from './specs-types.ts';
import { DomainError } from './types.ts';

export const ROLE_CAST_FILTERS_VERSION = 'role-cast-filters.v1';
export type RoleCastFilterGroup = 'identity' | 'languages' | 'skills' | 'body' | 'willingness';
export type RoleCastFilterKind = 'enum' | 'value' | 'range' | 'flag';
export interface RoleCastFilterField {
  key: string; group: RoleCastFilterGroup; label: string; kind: RoleCastFilterKind;
  /** enum: the closed options. value: options come from stored library values (GET /cast-filter-options). */
  options?: readonly ProfileOption[]; min?: number; max?: number; unit?: string;
}
export interface RoleCastFilterRange { min: number | null; max: number | null }
export type RoleCastFilters = Partial<Record<string, string[] | RoleCastFilterRange | true>>;
export interface RoleFit { fits: boolean; failed: string[]; unknown: string[] }

function options(profileKey: string): readonly ProfileOption[] {
  const values = profileField(profileKey)?.values;
  if (!values?.length) throw new Error(`Profile field ${profileKey} has no options.`);
  return values;
}
const SKILL_CATEGORIES = profileField('skills')?.item?.find(part => part.key === 'category')?.values ?? [];

export const ROLE_CAST_FILTER_GROUPS: readonly { key: RoleCastFilterGroup; label: string }[] = Object.freeze([
  { key: 'identity', label: 'Identity' }, { key: 'languages', label: 'Languages' }, { key: 'skills', label: 'Skills' },
  { key: 'body', label: 'Body & look' }, { key: 'willingness', label: 'Willingness' },
]);
export const ROLE_CAST_FILTER_FIELDS: readonly RoleCastFilterField[] = Object.freeze([
  { key: 'gender', group: 'identity', label: 'Gender', kind: 'enum', options: [{ key: 'female', label: 'Female' }, { key: 'male', label: 'Male' }] },
  { key: 'age', group: 'identity', label: 'Age', kind: 'range', min: 0, max: 110, unit: 'years' },
  { key: 'playing_age', group: 'identity', label: 'Playing age', kind: 'enum', options: options('playing_age') },
  { key: 'nationality', group: 'identity', label: 'Nationality', kind: 'value' },
  { key: 'lookalike', group: 'identity', label: 'Lookalike', kind: 'value' },
  { key: 'languages', group: 'languages', label: 'Languages', kind: 'value' },
  { key: 'dialects', group: 'languages', label: 'Dialects', kind: 'enum', options: options('dialects') },
  { key: 'accents', group: 'languages', label: 'Accents', kind: 'value' },
  { key: 'skill_categories', group: 'skills', label: 'Skills', kind: 'enum', options: SKILL_CATEGORIES },
  { key: 'driving', group: 'skills', label: 'Driving', kind: 'enum', options: options('driving') },
  { key: 'singing', group: 'skills', label: 'Sings', kind: 'flag' },
  { key: 'voice_over', group: 'skills', label: 'Does voice-over', kind: 'flag' },
  { key: 'height_cm', group: 'body', label: 'Height', kind: 'range', min: 40, max: 230, unit: 'cm' },
  { key: 'build', group: 'body', label: 'Build', kind: 'enum', options: options('build') },
  { key: 'hair_length', group: 'body', label: 'Hair length', kind: 'enum', options: options('hair_length') },
  { key: 'hair_colour', group: 'body', label: 'Hair colour', kind: 'enum', options: options('hair_colour') },
  { key: 'hair_texture', group: 'body', label: 'Hair texture', kind: 'enum', options: options('hair_texture') },
  { key: 'skin_tone', group: 'body', label: 'Visible skin tone', kind: 'enum', options: options('skin_tone') },
  { key: 'will_cut_hair', group: 'willingness', label: 'Will cut or change hair', kind: 'flag' },
  { key: 'will_shave', group: 'willingness', label: 'Will shave or change facial hair', kind: 'flag' },
  { key: 'will_travel', group: 'willingness', label: 'Will travel for a shoot', kind: 'flag' },
  { key: 'water_scenes', group: 'willingness', label: 'Comfortable with water scenes', kind: 'flag' },
  { key: 'stunt_scenes', group: 'willingness', label: 'Comfortable with stunt scenes', kind: 'flag' },
  { key: 'hijab_on_camera', group: 'willingness', label: 'Hijab on camera', kind: 'enum', options: options('hijab_on_camera') },
].map(field => Object.freeze(field)) as RoleCastFilterField[]);
export const ROLE_CAST_FILTER_KEYS = Object.freeze(ROLE_CAST_FILTER_FIELDS.map(field => field.key));
const BY_KEY = new Map(ROLE_CAST_FILTER_FIELDS.map(field => [field.key, field]));
export function roleCastFilterField(key: string): RoleCastFilterField | undefined { return BY_KEY.get(key); }

const MAX_VALUES = 50; const MAX_VALUE_LENGTH = 200;
const invalid = (message: string): never => { throw new DomainError('VALIDATION_FAILED', message, 400); };

/** Strict parse; returns the canonical form (empty choices and open ranges removed, field order fixed). */
export function parseRoleCastFilters(value: unknown): RoleCastFilters {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('Cast filters must be an object.');
  const input = value as Record<string, unknown>;
  for (const key of Object.keys(input)) if (!BY_KEY.has(key)) invalid(`Unknown cast filter: ${key}.`);
  const result: RoleCastFilters = {};
  for (const field of ROLE_CAST_FILTER_FIELDS) {
    if (!Object.hasOwn(input, field.key)) continue;
    const raw = input[field.key];
    if (field.kind === 'flag') {
      if (raw !== true) invalid(`${field.label} is a yes-only filter.`);
      result[field.key] = true;
    } else if (field.kind === 'range') {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(key => key !== 'min' && key !== 'max')) invalid(`${field.label} needs a minimum and/or maximum.`);
      const range = raw as Record<string, unknown>;
      const bound = (item: unknown): number | null => {
        if (item === undefined || item === null) return null;
        if (typeof item !== 'number' || !Number.isInteger(item) || item < (field.min ?? 0) || item > (field.max ?? 1000)) return invalid(`${field.label} must be whole numbers from ${field.min} to ${field.max}.`);
        return item;
      };
      const min = bound(range.min); const max = bound(range.max);
      if (min !== null && max !== null && min > max) invalid(`${field.label} minimum is above its maximum.`);
      if (min !== null || max !== null) result[field.key] = { min, max };
    } else {
      if (!Array.isArray(raw) || raw.length > MAX_VALUES) invalid(`${field.label} must be a list of choices.`);
      const chosen: string[] = [];
      for (const item of raw as unknown[]) {
        if (typeof item !== 'string' || !item.trim() || item.length > MAX_VALUE_LENGTH) invalid(`${field.label} has an invalid choice.`);
        const choice = field.kind === 'enum' ? item as string : (item as string).trim().replace(/\s+/gu, ' ');
        if (field.kind === 'enum' && !field.options?.some(option => option.key === choice)) invalid(`${field.label} has an unknown choice.`);
        if (!chosen.some(existing => existing.toLowerCase() === choice.toLowerCase())) chosen.push(choice);
      }
      if (field.kind === 'enum') chosen.sort((a, b) => field.options!.findIndex(o => o.key === a) - field.options!.findIndex(o => o.key === b));
      if (chosen.length) result[field.key] = chosen;
    }
  }
  return result;
}
export function hasRoleCastFilters(filters: RoleCastFilters | null | undefined): boolean { return Boolean(filters && Object.keys(filters).length); }

function optionLabel(field: RoleCastFilterField, key: string): string { return field.options?.find(option => option.key === key)?.label ?? key; }
function rangeText(range: RoleCastFilterRange, unit = ''): string {
  const suffix = unit && unit !== 'years' ? ` ${unit}` : '';
  if (range.min !== null && range.max !== null) return range.min === range.max ? `${range.min}${suffix}` : `${range.min}–${range.max}${suffix}`;
  if (range.min !== null) return `${range.min}+${suffix}`;
  return `Up to ${range.max}${suffix}`;
}
function list(filters: RoleCastFilters, key: string): string[] { const value = filters[key]; return Array.isArray(value) ? value : []; }

/**
 * Slide wording for the five requirement lines the filters own (the database derives the same text in
 * eps.role_filters_wording). Unset filters give empty wording, so the Pending list keeps showing only given requirements.
 */
export function roleFilterWording(filters: RoleCastFilters): Pick<RoleRequirements, 'age_range' | 'gender_requirement' | 'languages' | 'accents' | 'skills'> {
  const field = (key: string) => BY_KEY.get(key)!;
  const gender = list(filters, 'gender').map(key => optionLabel(field('gender'), key));
  const age = filters.age as RoleCastFilterRange | undefined;
  const playing = list(filters, 'playing_age').map(key => optionLabel(field('playing_age'), key));
  const ageParts = [age ? rangeText(age) : null, playing.length ? `Playing age ${playing.join(', ')}` : null].filter((part): part is string => Boolean(part));
  const skills = [...list(filters, 'skill_categories').map(key => optionLabel(field('skill_categories'), key)),
    ...list(filters, 'driving').map(key => optionLabel(field('driving'), key)),
    ...(filters.singing === true ? ['Sings'] : []), ...(filters.voice_over === true ? ['Voice-over'] : [])];
  return {
    age_range: ageParts.length ? ageParts.join(' · ') : null,
    gender_requirement: gender.length ? gender.join(' or ') : null,
    languages: [...list(filters, 'languages'), ...list(filters, 'dialects').map(key => optionLabel(field('dialects'), key))],
    accents: list(filters, 'accents'),
    skills,
  };
}
/** The requirement keys whose wording the filters own; they are read-only once a role has filters. */
export const ROLE_FILTER_OWNED_REQUIREMENTS = Object.freeze(['age_range', 'gender_requirement', 'languages', 'accents', 'skills'] as const);

/** Short chip text for one filter, e.g. "Female", "30–39", "Arabic, English". */
export function roleFilterSummary(filters: RoleCastFilters): { key: string; label: string; text: string }[] {
  return ROLE_CAST_FILTER_FIELDS.flatMap(field => {
    const value = filters[field.key];
    if (value === undefined) return [];
    const text = value === true ? 'Yes' : Array.isArray(value) ? value.map(item => optionLabel(field, item)).join(', ') : rangeText(value, field.unit);
    return [{ key: field.key, label: field.label, text }];
  });
}
/** "Age not provided · Gender" style reason for a person who does not fit. */
export function roleFitReason(fit: RoleFit): string {
  const label = (key: string) => BY_KEY.get(key)?.label ?? key;
  return [...fit.unknown.map(key => `${label(key)} not provided`), ...fit.failed.map(key => `${label(key)} doesn't match`)].join(' · ');
}
export function parseRoleFit(value: unknown): RoleFit {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('Invalid role fit.');
  const row = value as Record<string, unknown>;
  const keys = (item: unknown) => Array.isArray(item) && item.every(key => typeof key === 'string' && BY_KEY.has(key)) ? [...item as string[]] : invalid('Invalid role fit.');
  if (typeof row.fits !== 'boolean' || Object.keys(row).length !== 3) invalid('Invalid role fit.');
  return { fits: row.fits as boolean, failed: keys(row.failed), unknown: keys(row.unknown) };
}

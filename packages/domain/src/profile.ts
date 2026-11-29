import { PROFILE_FIELDS_SOURCE } from './profile-fields.ts';
import { APPEARANCE_TAXONOMY } from './appearance.ts';
import { DomainError } from './types.ts';

/** Cycle 10 structured candidate profile (contracts/candidate-profile-fields.json). The eleven presentation facts are
 * separate and unchanged; this layer keeps every value with its source, evidence and as-of date. */
export type ProfileFieldType = 'number' | 'text' | 'enum' | 'multi_enum' | 'boolean3' | 'date' | 'size' | 'list';
export type ProfileSource = 'staff' | 'video' | 'slate' | 'appearance' | 'archive' | 'facts_parse';
export type ProfileUnit = 'cm' | 'kg' | 'years';
export interface ProfileOption { key: string; label: string }
export interface ProfileItemDefinition { key: string; type: 'text' | 'number' | 'enum'; required?: boolean; max_length?: number; min?: number; max?: number; decimals?: number; values?: ProfileOption[] }
export interface ProfileFieldDefinition {
  key: string; group: string; label: string; type: ProfileFieldType; visibility: 'client' | 'internal'; sources: ProfileSource[]; filter: 'facet' | 'range' | 'none';
  unit?: ProfileUnit; min?: number; max?: number; decimals?: number; max_length?: number; as_of_required?: boolean;
  values?: ProfileOption[]; appearance_attribute?: string; archive_aliases?: Record<string, string>;
  systems?: string[]; default_system?: string; item?: ProfileItemDefinition[]; max_items?: number; facet_item_key?: string;
}
export interface SizeSystem { label: string; kind: 'list' | 'number' | 'pattern'; values?: string[]; min?: number; max?: number; step?: number; pattern?: string; example?: string }
interface Registry {
  version: string; rules: string[]; sources: { key: ProfileSource; label: string; rank: number }[];
  units: Record<ProfileUnit, { label: string; alternatives?: string[] }>; groups: { key: string; label: string; internal_note?: string }[];
  size_systems: Record<string, SizeSystem>; fields: ProfileFieldDefinition[];
}
const RAW = PROFILE_FIELDS_SOURCE as unknown as Registry;
/** Appearance-backed fields take their closed vocabulary from the A4 taxonomy (without "unknown"). */
function resolved(field: ProfileFieldDefinition): ProfileFieldDefinition {
  if (!field.appearance_attribute) return Object.freeze({ ...field });
  const attribute = APPEARANCE_TAXONOMY.attributes[field.appearance_attribute];
  if (!attribute) throw new Error(`Unknown appearance attribute ${field.appearance_attribute}`);
  return Object.freeze({ ...field, values: attribute.values.map(value => ({ key: value.key, label: value.label })) });
}
export const PROFILE_REGISTRY_VERSION = RAW.version;
export const PROFILE_RULES = Object.freeze([...RAW.rules]);
export const PROFILE_GROUPS = Object.freeze(RAW.groups.map(group => Object.freeze({ ...group })));
export const PROFILE_SOURCES = Object.freeze(RAW.sources.map(source => Object.freeze({ ...source })));
export const PROFILE_SIZE_SYSTEMS = Object.freeze(RAW.size_systems) as Readonly<Record<string, SizeSystem>>;
export const PROFILE_FIELDS = Object.freeze(RAW.fields.map(resolved)) as readonly ProfileFieldDefinition[];
export const PROFILE_FIELD_KEYS = Object.freeze(PROFILE_FIELDS.map(field => field.key)) as readonly string[];
const BY_KEY = new Map(PROFILE_FIELDS.map(field => [field.key, field]));
const RANK = new Map(PROFILE_SOURCES.map(source => [source.key, source.rank]));
export function profileField(key: string): ProfileFieldDefinition | undefined { return BY_KEY.get(key); }
export function profileSourceRank(source: ProfileSource): number { return RANK.get(source) ?? 99; }
/** Keys a client-facing projection (slides, PDF, guest) may ever read. v1: height only. */
export const CLIENT_VISIBLE_PROFILE_KEYS = Object.freeze(PROFILE_FIELDS.filter(field => field.visibility === 'client').map(field => field.key)) as readonly string[];

// ---- Values -----------------------------------------------------------------------------------------------------
export type SizeValue = { system: string; value: string | number };
export type ProfileListItem = Record<string, string | number>;
export type ProfileValue = number | string | boolean | string[] | SizeValue | ProfileListItem[];
export type ProfileEvidence =
  | { kind: 'transcript'; candidate_media_id: string; segment_index: number; quote: string }
  | { kind: 'frame'; asset_id: string; text: string }
  | { kind: 'archive'; source_project: string | null; source_id: string | null }
  | { kind: 'observation'; observation_id: string }
  | { kind: 'facts'; text: string };
export interface ProfileEntry {
  source: ProfileSource; value: ProfileValue | null; raw: string | null; as_of: string | null; evidence: ProfileEvidence | null;
  set_by: string | null; set_at: string;
}
export interface ProfileFieldState { key: string; effective: ProfileEntry | null; entries: ProfileEntry[] }
export interface CandidateProfile { candidate_id: string; row_version: number; registry_version: string; fields: ProfileFieldState[] }
export type ProfileChange =
  | { key: string; action: 'set'; value: ProfileValue; raw?: string | null; as_of?: string | null }
  | { key: string; action: 'not_provided' }
  | { key: string; action: 'clear' };
export interface ProfileUpdate { row_version: number; changes: ProfileChange[] }

const invalid = (message: string, details: Record<string, unknown> = {}): never => { throw new DomainError('VALIDATION_FAILED', message, 422, details); };
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
function cleanText(value: unknown, max: number, key: string): string {
  if (typeof value !== 'string') invalid(`${key} must be text.`, { key });
  const text = (value as string).replace(/\s+/gu, ' ').trim();
  const unsafe = [...text].some(character => { const point = character.codePointAt(0)!; return point < 0x20 || point === 0x7f || point >= 0xd800 && point <= 0xdfff; });
  if (!text || text.length > max || unsafe) invalid(`${key} must be 1-${max} characters of plain text.`, { key });
  return text;
}
function checkNumber(value: unknown, min: number, max: number, decimals: number, key: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) invalid(`${key} must be a number from ${min} to ${max}.`, { key, min, max });
  const factor = 10 ** decimals; const rounded = Math.round((value as number) * factor) / factor;
  if (Math.abs(rounded - (value as number)) > 1e-9) invalid(`${key} allows ${decimals} decimal place(s).`, { key, decimals });
  return rounded;
}
export function isProfileDate(value: unknown): value is string {
  if (typeof value !== 'string') return false; const match = DATE.exec(value); if (!match) return false;
  const date = new Date(`${value}T00:00:00Z`); return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value && Number(match[1]) >= 1900;
}
function checkDate(value: unknown, key: string, today = new Date()): string {
  if (!isProfileDate(value)) invalid(`${key} must be a calendar date (YYYY-MM-DD).`, { key });
  if ((value as string) > today.toISOString().slice(0, 10)) invalid(`${key} cannot be in the future.`, { key });
  return value as string;
}
function optionKeys(options: ProfileOption[] | undefined) { return (options ?? []).map(option => option.key); }
export function sizeSystemAccepts(systemKey: string, value: unknown): string | number | null {
  const system = PROFILE_SIZE_SYSTEMS[systemKey]; if (!system) return null;
  if (system.kind === 'list') return typeof value === 'string' && system.values!.includes(value) ? value : null;
  if (system.kind === 'pattern') return typeof value === 'string' && new RegExp(system.pattern!, 'u').test(value) ? value : null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < system.min! || value > system.max!) return null;
  const steps = (value - system.min!) / system.step!; return Math.abs(steps - Math.round(steps)) < 1e-9 ? value : null;
}

/** Validates and normalises one value for a field (registry order for multi values; trimmed text). Throws VALIDATION_FAILED. */
export function validateProfileValue(key: string, value: unknown, today = new Date()): ProfileValue {
  const field = profileField(key); if (!field) return invalid('Unknown profile field.', { key });
  switch (field.type) {
    case 'number': return checkNumber(value, field.min!, field.max!, field.decimals ?? 0, key);
    case 'text': return cleanText(value, field.max_length ?? 500, key);
    case 'date': return checkDate(value, key, today);
    case 'boolean3': if (typeof value !== 'boolean') invalid(`${key} must be yes (true) or no (false).`, { key }); return value as boolean;
    case 'enum': if (typeof value !== 'string' || !optionKeys(field.values).includes(value)) invalid(`${key} must be one of the listed values.`, { key, allowed: optionKeys(field.values) }); return value as string;
    case 'multi_enum': {
      const allowed = optionKeys(field.values);
      if (!Array.isArray(value) || !value.length || value.length > allowed.length || value.some(item => typeof item !== 'string' || !allowed.includes(item)) || new Set(value).size !== value.length)
        invalid(`${key} must be one or more distinct listed values.`, { key, allowed });
      return allowed.filter(option => (value as string[]).includes(option));
    }
    case 'size': {
      if (!object(value) || Object.keys(value).length !== 2 || typeof value.system !== 'string' || !field.systems!.includes(value.system)) invalid(`${key} needs a size system and a value.`, { key, systems: field.systems });
      const size = value as SizeValue; const accepted = sizeSystemAccepts(size.system, size.value);
      if (accepted === null) invalid(`${key} is not a valid ${PROFILE_SIZE_SYSTEMS[size.system].label} size.`, { key, system: size.system });
      return { system: size.system, value: accepted as string | number };
    }
    case 'list': {
      if (!Array.isArray(value) || !value.length || value.length > (field.max_items ?? 50)) invalid(`${key} must list 1-${field.max_items ?? 50} entries.`, { key });
      return (value as unknown[]).map((item, index) => {
        if (!object(item)) invalid(`${key} entry ${index + 1} must be an object.`, { key, index });
        const entry = item as Record<string, unknown>; const known = new Set(field.item!.map(part => part.key));
        if (Object.keys(entry).some(name => !known.has(name))) invalid(`${key} entry ${index + 1} has an unknown property.`, { key, index });
        const result: ProfileListItem = {};
        for (const part of field.item!) {
          const raw = entry[part.key];
          if (raw === undefined || raw === null || raw === '') { if (part.required) invalid(`${key} entry ${index + 1} needs ${part.key}.`, { key, index, part: part.key }); continue; }
          if (part.type === 'text') result[part.key] = cleanText(raw, part.max_length ?? 200, `${key}.${part.key}`);
          else if (part.type === 'number') result[part.key] = checkNumber(raw, part.min!, part.max!, part.decimals ?? 0, `${key}.${part.key}`);
          else { if (typeof raw !== 'string' || !optionKeys(part.values).includes(raw)) invalid(`${key}.${part.key} must be one of the listed values.`, { key, index }); result[part.key] = raw as string; }
        }
        return result;
      });
    }
  }
}

/** Parses the public update body: at most one change per field, staff-entry semantics only. */
export function parseProfileUpdate(value: unknown, today = new Date()): ProfileUpdate {
  if (!object(value) || Object.keys(value).some(key => !['row_version', 'changes'].includes(key))) return invalid('Send row_version and changes only.');
  const input = value as Record<string, unknown>;
  if (!Number.isSafeInteger(input.row_version) || Number(input.row_version) < 1) invalid('row_version must be a positive integer.');
  if (!Array.isArray(input.changes) || !input.changes.length || input.changes.length > 100) invalid('changes must list 1-100 field changes.');
  const seen = new Set<string>();
  const changes = (input.changes as unknown[]).map((raw): ProfileChange => {
    if (!object(raw) || typeof raw.key !== 'string' || !profileField(raw.key)) return invalid('Each change needs a known field key.', { key: object(raw) ? raw.key : null });
    const key = raw.key; if (seen.has(key)) invalid('Change each field at most once per request.', { key }); seen.add(key);
    const field = profileField(key)!;
    if (!field.sources.includes('staff')) invalid('This field cannot be edited.', { key });
    if (raw.action === 'clear' || raw.action === 'not_provided') {
      if (Object.keys(raw).length !== 2) invalid(`${raw.action} takes only key and action.`, { key });
      return { key, action: raw.action };
    }
    if (raw.action !== 'set') return invalid('action must be set, not_provided or clear.', { key });
    const allowed = ['key', 'action', 'value', 'raw', 'as_of']; if (Object.keys(raw).some(name => !allowed.includes(name))) invalid('Unknown change property.', { key });
    const result: ProfileChange = { key, action: 'set', value: validateProfileValue(key, raw.value, today) };
    if (raw.raw !== undefined && raw.raw !== null) result.raw = cleanText(raw.raw, 1000, `${key}.raw`);
    if (raw.as_of !== undefined && raw.as_of !== null) result.as_of = checkDate(raw.as_of, `${key}.as_of`, today);
    if (field.as_of_required && !result.as_of) invalid(`${key} needs the date it was true (as_of).`, { key });
    return result;
  });
  return { row_version: Number(input.row_version), changes };
}

/** Winning entry: lowest source rank, then the newest as-of date, then the newest write. A staff "Not provided"
 * (value null) wins and hides every lower source. */
export function effectiveProfileEntry(entries: readonly ProfileEntry[]): ProfileEntry | null {
  let best: ProfileEntry | null = null;
  for (const entry of entries) {
    if (entry.value === null && entry.source !== 'staff') continue;
    if (!best) { best = entry; continue; }
    const rank = profileSourceRank(entry.source) - profileSourceRank(best.source);
    const asOf = (entry.as_of ?? '').localeCompare(best.as_of ?? '');
    if (rank < 0 || rank === 0 && (asOf > 0 || asOf === 0 && entry.set_at > best.set_at)) best = entry;
  }
  return best;
}

// ---- Units ------------------------------------------------------------------------------------------------------
export type LengthUnit = 'cm' | 'mm' | 'm' | 'in' | 'ft_in';
const round1 = (value: number) => Math.round(value * 10) / 10;
export function lengthToCm(value: number, unit: Exclude<LengthUnit, 'ft_in'>): number {
  return round1(unit === 'cm' ? value : unit === 'mm' ? value / 10 : unit === 'm' ? value * 100 : value * 2.54);
}
export function feetInchesToCm(feet: number, inches = 0): number { return round1(feet * 30.48 + inches * 2.54); }
export function poundsToKg(pounds: number): number { return round1(pounds * 0.45359237); }
export function cmToFeetInches(cm: number): { feet: number; inches: number } {
  const total = Math.round(cm / 2.54); return { feet: Math.floor(total / 12), inches: total % 12 };
}
export function kgToPounds(kg: number): number { return Math.round(kg / 0.45359237); }
const trimNumber = (value: number) => Number.isInteger(value) ? String(value) : String(round1(value));
/** Display text for a value: "178 cm", "72 kg", "25 years", "18 months", "EU 42", "M", labels for listed values. */
export function formatProfileValue(key: string, value: ProfileValue | null): string {
  const field = profileField(key); if (!field || value === null) return 'Not provided';
  const label = (options: ProfileOption[] | undefined, option: string) => options?.find(item => item.key === option)?.label ?? option;
  switch (field.type) {
    case 'number': {
      const number = value as number;
      if (field.unit === 'years') return number < 2 ? `${Math.round(number * 12)} months` : `${trimNumber(number)} years`;
      return field.unit ? `${trimNumber(number)} ${field.unit}` : trimNumber(number);
    }
    case 'boolean3': return value ? 'Yes' : 'No';
    case 'enum': return label(field.values, value as string);
    case 'multi_enum': return (value as string[]).map(option => label(field.values, option)).join(', ');
    case 'size': {
      const size = value as SizeValue;
      if (size.system === 'letter' || size.system === 'waist_length' || size.system === 'kids_age') return String(size.value);
      if (size.system === 'kids_height') return `${size.value} cm (kids)`;
      return `${PROFILE_SIZE_SYSTEMS[size.system]?.label ?? size.system} ${size.value}`;
    }
    case 'list': return (value as ProfileListItem[]).map(item => field.item!.map(part => {
      const part_value = item[part.key]; if (part_value === undefined) return null;
      return part.type === 'enum' ? label(part.values, String(part_value)) : String(part_value);
    }).filter(Boolean).join(' · ')).join('; ');
    default: return String(value);
  }
}

// ---- Legacy "Height / measurements" text ------------------------------------------------------------------------
export type LegacyMeasurementKey = 'height_cm' | 'weight_kg' | 'chest_cm' | 'waist_cm' | 'hips_cm';
export type LegacyMeasurements = Partial<Record<LegacyMeasurementKey, { value: number; raw: string }>>;
const ARABIC_DIGITS = /[٠-٩۰-۹]/gu;
function westernDigits(text: string) {
  return text.replace(ARABIC_DIGITS, digit => String((digit.codePointAt(0)! - (digit >= '۰' ? 0x06f0 : 0x0660)))).replace(/[٫،]/gu, match => match === '٫' ? '.' : ',');
}
const NUMBER = String.raw`([0-9]{1,3}(?:[.,][0-9]{1,2})?)`;
const toNumber = (text: string) => Number(text.replace(',', '.'));
const FEET = /([0-9]) ?(?:'|′|ft|feet|foot) ?([0-9]{1,2})?(?: ?(?:"|″|''|inch(?:es)?|in))?(?![A-Za-z0-9])/iu;
const LENGTH_UNIT = String.raw`(centimet(?:er|re)s?|cm|millimet(?:er|re)s?|mm|met(?:er|re)s?|m|inch(?:es)?|in(?! +[A-Za-z])|")`;
function unitOf(text: string | undefined): 'cm' | 'mm' | 'm' | 'in' | null {
  if (!text) return null; const unit = text.toLowerCase();
  if (unit.startsWith('cm') || unit.startsWith('centi')) return 'cm'; if (unit.startsWith('mm') || unit.startsWith('milli')) return 'mm';
  if (unit === 'm' || unit.startsWith('met')) return 'm'; return 'in';
}
function height(text: string): { value: number; raw: string } | null {
  const labelled = new RegExp(String.raw`(?:(?<![A-Za-z])height(?![A-Za-z])|tall|طول|الطول)\s*(?:[-:=]|is(?![A-Za-z]))?\s*`, 'iu');
  const label = labelled.exec(text);
  const tryAt = (fragment: string, requireUnitOrBare: boolean): { value: number; raw: string } | null => {
    const feet = FEET.exec(fragment);
    if (feet && feet.index === 0) { const cm = feetInchesToCm(Number(feet[1]), Number(feet[2] ?? 0)); return cm >= 40 && cm <= 230 ? { value: cm, raw: feet[0].trim() } : null; }
    const match = new RegExp(String.raw`^${NUMBER}\s*(?:${LENGTH_UNIT})?(?![A-Za-z0-9])`, 'iu').exec(fragment);
    if (!match) return null;
    const number = toNumber(match[1]); const unit = unitOf(match[2]);
    if (requireUnitOrBare && !unit && !/^\s*[0-9]{1,3}(?:[.,][0-9]{1,2})?\s*\.?\s*$/u.test(fragment) && !/^[0-9]{1,3}(?:[.,][0-9]{1,2})?\s*[,;/]/u.test(fragment)) return null;
    let cm: number;
    if (unit) cm = lengthToCm(number, unit);
    else if (number >= 40 && number <= 230) cm = round1(number); // owner rule: a unitless height is centimetres
    else if (number >= 1 && number <= 2.3 && /[.,]/u.test(match[1])) cm = lengthToCm(number, 'm'); // "1.73"
    else return null;
    return cm >= 40 && cm <= 230 ? { value: cm, raw: match[0].trim() } : null;
  };
  if (label) { const found = tryAt(text.slice(label.index + label[0].length), false); if (found) return found; }
  return tryAt(text.trimStart(), true);
}
function labelledAmount(text: string, labels: string, units: string): { number: number; unit: string | null; raw: string } | null {
  const match = new RegExp(String.raw`(?:${labels})\s*(?:[-:=]|is(?![A-Za-z]))?\s*${NUMBER}\s*(${units})?(?![A-Za-z0-9])`, 'iu').exec(text);
  return match ? { number: toNumber(match[1]), unit: match[2]?.toLowerCase() ?? null, raw: match[0].trim() } : null;
}
function weight(text: string): { value: number; raw: string } | null {
  const units = String.raw`kgs?|kilo(?:gram)?s?|kilos|lbs?|pounds?|كجم|كغ|كيلو`;
  const found = labelledAmount(text, String.raw`(?<![A-Za-z])weight(?![A-Za-z])|weighs|وزن|الوزن`, units)
    ?? (() => { const match = new RegExp(String.raw`(?<![0-9.,])${NUMBER}\s*(${units})(?![A-Za-z])`, 'iu').exec(text); return match ? { number: toNumber(match[1]), unit: match[2].toLowerCase(), raw: match[0].trim() } : null; })();
  if (!found) return null;
  const kg = found.unit && /^(lb|pound)/u.test(found.unit) ? poundsToKg(found.number) : round1(found.number); // owner rule: unitless weight is kilograms
  return kg >= 2 && kg <= 250 ? { value: kg, raw: found.raw } : null;
}
/** Chest/waist/hips: centimetres or stated inches. A unitless value below the adult centimetre range is ambiguous
 * (often inches) and is left unparsed rather than guessed. */
function circumference(text: string, labels: string, minimumUnitless: number): { value: number; raw: string } | null {
  const found = labelledAmount(text, labels, String.raw`cm|centimet(?:er|re)s?|inch(?:es)?|in|"`); if (!found) return null;
  let cm: number;
  if (found.unit === null) { if (found.number < minimumUnitless) return null; cm = round1(found.number); }
  else cm = found.unit.startsWith('c') ? round1(found.number) : lengthToCm(found.number, 'in');
  return cm >= 30 && cm <= 200 ? { value: cm, raw: found.raw } : null;
}
/** Deterministic reading of the legacy free-text "Height / measurements" (e.g. "Height: 173; weight: 77", "180 cm, 75 kg",
 * "5'11"", "Chest 90, height 182 cm"). Only values it can identify; nothing is estimated. */
export function parseLegacyMeasurements(text: string | null | undefined): LegacyMeasurements {
  if (typeof text !== 'string') return {};
  const source = westernDigits(text).replace(/\s+/gu, ' ').trim(); if (!source || /^(?:not provided|pending)$/iu.test(source)) return {};
  const result: LegacyMeasurements = {};
  const entries: [LegacyMeasurementKey, { value: number; raw: string } | null][] = [
    ['height_cm', height(source)], ['weight_kg', weight(source)],
    ['chest_cm', circumference(source, String.raw`(?<![A-Za-z])(?:chest|bust)(?![A-Za-z])|الصدر|صدر`, 60)],
    ['waist_cm', circumference(source, String.raw`(?<![A-Za-z])waist(?![A-Za-z])|الخصر|خصر`, 50)],
    ['hips_cm', circumference(source, String.raw`(?<![A-Za-z])hips?(?![A-Za-z])|الورك|ورك`, 60)],
  ];
  for (const [key, value] of entries) if (value) result[key] = value;
  // A bare leading number that is really the weight ("77 kg") must not also be read as the height.
  if (result.height_cm && result.weight_kg && result.height_cm.raw === result.weight_kg.raw) delete result.height_cm;
  return result;
}
/** The height text a client-facing slide shows: the profile height ("178 cm") when known, else null. */
export function slideHeightText(heightCm: number | null | undefined): string | null {
  return typeof heightCm === 'number' && Number.isFinite(heightCm) && heightCm >= 40 && heightCm <= 230 ? `${trimNumber(round1(heightCm))} cm` : null;
}

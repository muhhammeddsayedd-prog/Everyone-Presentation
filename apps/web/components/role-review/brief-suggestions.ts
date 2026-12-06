import type { RoleRequirements } from '@eps/domain';
import type { RoleCastFilterRange, RoleCastFilters } from '../../../../packages/domain/src/role-cast-filters';

/**
 * One-tap requirement suggestions from the brief wording (owner decision 2026-12-06: suggested, never applied on their
 * own). Only exact, unambiguous wording becomes a suggestion: one explicit number range for age, one stated gender,
 * languages and accents that the Cast Library already holds. Anything vaguer ("late 30s", "any gender") stays wording.
 */
export interface BriefSuggestion { key: string; label: string; text: string; value: string[] | RoleCastFilterRange }
type Brief = Pick<RoleRequirements, 'age_range' | 'gender_requirement' | 'languages' | 'accents' | 'skills'>;
type Options = Partial<Record<'languages' | 'accents', readonly { value: string }[]>>;

const ARABIC_DIGITS = /[٠-٩]/gu;
const westernDigits = (text: string) => text.replace(ARABIC_DIGITS, digit => String(digit.charCodeAt(0) - 0x0660));
const MALE = new Set(['male', 'males', 'man', 'men', 'boy', 'boys', 'gentleman', 'gentlemen', 'ذكر', 'رجل', 'رجال', 'شاب', 'ولد']);
const FEMALE = new Set(['female', 'females', 'woman', 'women', 'girl', 'girls', 'lady', 'ladies', 'أنثى', 'انثى', 'امرأة', 'سيدة', 'فتاة', 'بنت']);
const ANY = /\b(any|either|all|both)\b|أي/iu;

/** "40-50", "40 to 50", "Age 40–50 years" → 40–50; "25+" → 25 and over. Exactly one stated range, ages 0–110. */
export function ageFromBrief(text: string | null): RoleCastFilterRange | null {
  if (!text?.trim()) return null;
  const plain = westernDigits(text);
  const numbers = plain.match(/\d+/gu) ?? [];
  const range = plain.match(/(\d{1,3})\s*(?:-|–|—|to|until|إلى|الى)\s*(\d{1,3})/iu);
  if (range && numbers.length === 2) {
    const min = Number(range[1]); const max = Number(range[2]);
    return min <= max && max <= 110 ? { min, max } : null;
  }
  const plus = plain.match(/(\d{1,3})\s*\+/u);
  if (plus && numbers.length === 1 && Number(plus[1]) <= 110) return { min: Number(plus[1]), max: null };
  return null;
}

/** One stated gender; wording that names both or "any" gives no suggestion. */
export function genderFromBrief(text: string | null): string | null {
  if (!text?.trim() || ANY.test(text)) return null;
  const words = text.toLocaleLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  const male = words.some(word => MALE.has(word)); const female = words.some(word => FEMALE.has(word));
  return male === female ? null : male ? 'male' : 'female';
}

function libraryMatches(values: readonly string[], options: readonly { value: string }[] | undefined): string[] {
  if (!options?.length) return [];
  const found: string[] = [];
  for (const value of values) {
    const match = options.find(option => option.value.trim().toLocaleLowerCase() === value.trim().toLocaleLowerCase());
    if (match && !found.some(item => item.toLocaleLowerCase() === match.value.toLocaleLowerCase())) found.push(value.trim());
  }
  return found;
}

/** Suggestions for requirements not set yet. */
export function briefSuggestions(brief: Brief | null, filters: RoleCastFilters, options: Options = {}): BriefSuggestion[] {
  if (!brief) return [];
  const result: BriefSuggestion[] = [];
  const age = filters.age === undefined ? ageFromBrief(brief.age_range) : null;
  if (age) result.push({ key: 'age', label: 'Age', text: age.max === null ? `${age.min}+` : `${age.min}–${age.max}`, value: age });
  const gender = filters.gender === undefined ? genderFromBrief(brief.gender_requirement) : null;
  if (gender) result.push({ key: 'gender', label: 'Gender', text: gender === 'male' ? 'Male' : 'Female', value: [gender] });
  for (const key of ['languages', 'accents'] as const) {
    if (filters[key] !== undefined) continue;
    const values = libraryMatches(brief[key] ?? [], options[key]);
    if (values.length) result.push({ key, label: key === 'languages' ? 'Languages' : 'Accents', text: values.join(', '), value: values });
  }
  return result;
}

/** Brief wording that did not become a suggestion, so it is still shown as wording to act on. */
export function unmatchedBrief(brief: Brief | null, suggestions: readonly BriefSuggestion[], filters: RoleCastFilters): string[] {
  if (!brief) return [];
  const suggested = new Set(suggestions.map(item => item.key));
  const lines: string[] = [];
  if (brief.age_range?.trim() && !suggested.has('age') && filters.age === undefined && filters.playing_age === undefined) lines.push(brief.age_range.trim());
  if (brief.gender_requirement?.trim() && !suggested.has('gender') && filters.gender === undefined) lines.push(brief.gender_requirement.trim());
  const listed = (key: 'languages' | 'accents') => {
    if (filters[key] !== undefined) return [];
    const taken = suggestions.find(item => item.key === key)?.value as string[] | undefined;
    return (brief[key] ?? []).filter(value => value.trim() && !taken?.some(item => item.toLocaleLowerCase() === value.trim().toLocaleLowerCase()));
  };
  const rest = [...listed('languages'), ...listed('accents')];
  if (rest.length) lines.push(rest.join(', '));
  const skills = filters.skill_categories === undefined ? (brief.skills ?? []).filter(value => value.trim()) : [];
  if (skills.length) lines.push(skills.join(', '));
  return lines;
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { ageFromBrief, briefSuggestions, genderFromBrief, unmatchedBrief } from '../../apps/web/components/role-review/brief-suggestions.ts';

const brief = (patch: Partial<{ age_range: string | null; gender_requirement: string | null; languages: string[]; accents: string[]; skills: string[] }> = {}) =>
  ({ age_range: null, gender_requirement: null, languages: [], accents: [], skills: [], ...patch });

test('age: one explicit range or an open "and over" becomes a suggestion; vague wording does not', () => {
  assert.deepEqual(ageFromBrief('40-50'), { min: 40, max: 50 });
  assert.deepEqual(ageFromBrief('Age 25 to 35 years'), { min: 25, max: 35 });
  assert.deepEqual(ageFromBrief('٣٠–٤٠'), { min: 30, max: 40 });
  assert.deepEqual(ageFromBrief('60+'), { min: 60, max: null });
  for (const vague of ['Late 30s', 'Mid 20s to 40s', '20-30 or 40-50', '50-40', '30-200', '', null]) assert.equal(ageFromBrief(vague), null, String(vague));
});

test('gender: one stated gender only; both or "any" gives nothing', () => {
  assert.equal(genderFromBrief('Male'), 'male');
  assert.equal(genderFromBrief('A young woman'), 'female');
  assert.equal(genderFromBrief('رجل'), 'male');
  for (const vague of ['Male or female', 'Any gender', 'Not stated', null]) assert.equal(genderFromBrief(vague), null, String(vague));
});

test('suggestions skip requirements already set and only offer languages the Cast Library holds', () => {
  const options = { languages: [{ value: 'arabic' }, { value: 'English' }], accents: [{ value: 'Egyptian' }] };
  const all = briefSuggestions(brief({ age_range: '40-50', gender_requirement: 'Male', languages: ['Arabic', 'Klingon'], accents: ['Egyptian'] }), {}, options);
  assert.deepEqual(all.map(item => [item.key, item.text]), [['age', '40–50'], ['gender', 'Male'], ['languages', 'Arabic'], ['accents', 'Egyptian']]);
  const some = briefSuggestions(brief({ age_range: '40-50', gender_requirement: 'Male' }), { age: { min: 30, max: 35 } }, options);
  assert.deepEqual(some.map(item => item.key), ['gender']);
  assert.deepEqual(briefSuggestions(null, {}, options), []);
});

test('wording that did not become a suggestion stays visible as wording', () => {
  const read = brief({ age_range: 'Late 30s', gender_requirement: 'Male', languages: ['Arabic', 'Klingon'], skills: ['Horse riding'] });
  const suggestions = briefSuggestions(read, {}, { languages: [{ value: 'Arabic' }] });
  assert.deepEqual(unmatchedBrief(read, suggestions, {}), ['Late 30s', 'Klingon', 'Horse riding']);
  assert.deepEqual(unmatchedBrief(read, suggestions, { age: { min: 35, max: 39 }, skill_categories: ['sports'] }), ['Klingon']);
});

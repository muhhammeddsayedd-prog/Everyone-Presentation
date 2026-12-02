import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseRoleCastFilters, roleFilterWording, roleFilterSummary, roleFitReason, parseRoleFit, hasRoleCastFilters,
  ROLE_CAST_FILTER_FIELDS, ROLE_CAST_FILTERS_VERSION } from '../../packages/domain/src/role-cast-filters.ts';
import { parseRolePatch } from '../../packages/domain/src/specs.ts';
import { parseCandidateSearch, parseWorkspaceCandidateCreate } from '../../packages/domain/src/candidates.ts';
import { parseAssignmentCreate } from '../../packages/domain/src/casting.ts';

test('the checked-in contract mirrors the domain filter fields (database registry is built from it)', () => {
  const contract = JSON.parse(readFileSync(new URL('../../contracts/role-cast-filters.json', import.meta.url), 'utf8'));
  assert.equal(contract.version, ROLE_CAST_FILTERS_VERSION);
  assert.deepEqual(contract.fields.map((field: { key: string; kind: string }) => [field.key, field.kind]), ROLE_CAST_FILTER_FIELDS.map(field => [field.key, field.kind]));
  const migration = readFileSync(new URL('../../supabase/migrations/20261202120000_m38_role_cast_filters.sql', import.meta.url), 'utf8');
  assert.ok(migration.includes(JSON.stringify(contract).replaceAll("'", "''")), 'm38 embeds the current contract');
});

test('filters parse to a canonical form: closed options, stored values, ranges, yes-only flags; never free text keys', () => {
  assert.deepEqual(parseRoleCastFilters({ languages: [' Arabic ', 'arabic', 'English'], gender: ['male', 'female'], age: { min: 30, max: null }, singing: true, accents: [] }),
    { gender: ['female', 'male'], age: { min: 30, max: null }, languages: ['Arabic', 'English'], singing: true });
  for (const bad of [{ religion: ['x'] }, { gender: ['other'] }, { age: { min: 40, max: 30 } }, { age: { min: 3.5 } }, { singing: false }, { languages: 'Arabic' }, { height_cm: { min: 10 } }])
    assert.throws(() => parseRoleCastFilters(bad), (error: { code?: string }) => error.code === 'VALIDATION_FAILED', JSON.stringify(bad));
  assert.equal(hasRoleCastFilters({}), false);
  assert.deepEqual(parseRolePatch({ row_version: 2, cast_filters: { gender: ['female'] } }), { row_version: 2, cast_filters: { gender: ['female'] } });
});

test('slide wording for the owned requirement lines matches the database derivation', () => {
  const wording = roleFilterWording(parseRoleCastFilters({ gender: ['female'], age: { min: 30, max: 39 }, playing_age: ['age_25_34'], languages: ['Arabic'],
    dialects: ['gulf'], skill_categories: ['dance'], singing: true }));
  // Same expectations as tests/db/cycle11/m38-role-cast-filters.sql (wording_derived).
  assert.deepEqual(wording, { age_range: '30–39 · Playing age 25–34', gender_requirement: 'Female', languages: ['Arabic', 'Gulf'], accents: [], skills: ['Dance', 'Sings'] });
  assert.deepEqual(roleFilterWording({}), { age_range: null, gender_requirement: null, languages: [], accents: [], skills: [] });
  assert.equal(roleFilterWording({ age: { min: 18, max: null } }).age_range, '18+');
  assert.equal(roleFilterWording({ age: { min: null, max: 12 } }).age_range, 'Up to 12');
  assert.deepEqual(roleFilterSummary({ height_cm: { min: 170, max: 185 }, gender: ['male'] }), [
    { key: 'gender', label: 'Gender', text: 'Male' }, { key: 'height_cm', label: 'Height', text: '170–185 cm' }]);
});

test('fit results parse strictly and read as plain reasons', () => {
  const fit = parseRoleFit({ fits: false, failed: ['gender'], unknown: ['age'] });
  assert.equal(roleFitReason(fit), "Age not provided · Gender doesn't match");
  assert.throws(() => parseRoleFit({ fits: true, failed: ['religion'], unknown: [] }));
});

test('search, add-to-project and assignment inputs carry the m38 fields', () => {
  assert.deepEqual(parseCandidateSearch({ workspace_id: 'w', role_id: 'r', show_all: true }), { workspace_id: 'w', role_id: 'r', show_all: true });
  assert.throws(() => parseCandidateSearch({ role_id: 'r' }), (error: { code?: string }) => error.code === 'VALIDATION_FAILED');
  assert.deepEqual(parseWorkspaceCandidateCreate({ candidate_id: 'c', slot_id: 's', override_requirements: true }), { candidate_id: 'c', slot_id: 's', override_requirements: true });
  assert.equal(parseAssignmentCreate({ slot_id: 's', workspace_candidate_id: 'p', expected_slot_row_version: 1, override_requirements: true }).override_requirements, true);
});

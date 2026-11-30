import assert from 'node:assert/strict';
import test from 'node:test';
import { fitLabel, requirementFit } from '../../apps/web/components/slide-editor/cast-people.ts';

// Synthetic facts and requirements only.
const requirements = (patch: Record<string, unknown> = {}) => ({ age_range: null, gender_requirement: null, appearance_performance: null, languages: [], accents: [], skills: [], scene_references: [], shoot_dates: [], location: null, availability_requirements: null, other_instructions: null, ...patch });
const facts = (patch: Record<string, unknown> = {}) => ({ name: 'A', casting_id: null, age_or_range: null, stated_gender: null, height_measurements: null, languages: [], accents: [], skills_experience: null, city: null, previous_projects_roles: null, classification: null, ...patch });

test('counts only the requirements the brief gives', () => {
  assert.deepEqual(requirementFit(requirements(), facts({ age_or_range: '40' })), { met: 0, total: 0, unknown: 0, missed: [] });
  assert.equal(fitLabel(requirementFit(requirements(), facts())), null);
});

test('gender, age range and languages are matched against provided facts', () => {
  const role = requirements({ gender_requirement: 'Male', age_range: '35-45', languages: ['Arabic'] });
  assert.deepEqual(requirementFit(role, facts({ stated_gender: 'male', age_or_range: '41', languages: ['Arabic', 'English'] })), { met: 3, total: 3, unknown: 0, missed: [] });
  const miss = requirementFit(role, facts({ stated_gender: 'Female', age_or_range: '27', languages: ['French'] }));
  assert.equal(miss.met, 0); assert.deepEqual(miss.missed, ['gender', 'age', 'language']);
  assert.equal(fitLabel(requirementFit(role, facts({ stated_gender: 'male', age_or_range: '30–36' }))), 'Fits 2 of 3 · 1 unknown');
});

test('a missing fact is unknown, never a match or a miss; "female" never counts as male', () => {
  const role = requirements({ gender_requirement: 'Female', age_range: '30–40' });
  assert.deepEqual(requirementFit(role, facts()), { met: 0, total: 2, unknown: 2, missed: [] });
  assert.equal(requirementFit(requirements({ gender_requirement: 'Male' }), facts({ stated_gender: 'female' })).met, 0);
  assert.equal(requirementFit(requirements({ gender_requirement: 'Any gender' }), facts({ stated_gender: 'female' })).total, 0);
});

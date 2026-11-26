import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CLIENT_VISIBLE_PROFILE_KEYS, PROFILE_FIELDS, PROFILE_FIELD_KEYS, PROFILE_GROUPS, PROFILE_SIZE_SYSTEMS, effectiveProfileEntry, feetInchesToCm, formatProfileValue,
  parseLegacyMeasurements, parseProfileUpdate, poundsToKg, profileField, slideHeightText, validateProfileValue, type ProfileEntry } from '../../packages/domain/src/profile.ts';
import { PROFILE_FIELDS_SOURCE } from '../../packages/domain/src/profile-fields.ts';
import { DomainError } from '../../packages/domain/src/types.ts';

const TODAY = new Date('2026-11-26T12:00:00Z');
const fails = (fn: () => unknown, code = 'VALIDATION_FAILED') => assert.throws(fn, (error: unknown) => error instanceof DomainError && error.code === code);

test('generated mirror equals the registry contract', () => {
  const contract = JSON.parse(readFileSync(new URL('../../contracts/candidate-profile-fields.json', import.meta.url), 'utf8'));
  assert.deepEqual(PROFILE_FIELDS_SOURCE, contract);
});
test('registry is well formed: unique keys, known groups, units or systems, staff-editable', () => {
  assert.equal(new Set(PROFILE_FIELD_KEYS).size, PROFILE_FIELD_KEYS.length);
  const groups = new Set(PROFILE_GROUPS.map(group => group.key));
  for (const field of PROFILE_FIELDS) {
    assert.ok(groups.has(field.group), field.key);
    assert.ok(field.sources.includes('staff'), `${field.key} must be editable by staff`);
    if (['enum', 'multi_enum'].includes(field.type)) assert.ok(field.values?.length, `${field.key} values`);
    if (field.type === 'size') for (const system of field.systems!) assert.ok(PROFILE_SIZE_SYSTEMS[system], `${field.key} ${system}`);
    if (field.type === 'number') assert.ok(field.min !== undefined && field.max !== undefined, field.key);
    if (field.key.endsWith('_cm')) assert.equal(field.unit, 'cm', field.key);
    if (field.key.endsWith('_kg')) assert.equal(field.unit, 'kg', field.key);
    if (field.group === 'willingness') assert.equal(field.visibility, 'internal', field.key);
  }
});
test('only height is client-visible (owner decision 2026-11-26)', () => {
  assert.deepEqual([...CLIENT_VISIBLE_PROFILE_KEYS], ['height_cm']);
});
test('measurements, sizes and age can never come from appearance observations', () => {
  for (const field of PROFILE_FIELDS.filter(item => ['body', 'sizes'].includes(item.group) || ['age_years', 'date_of_birth', 'nationality', 'dialects'].includes(item.key)))
    assert.ok(!field.sources.includes('appearance'), field.key);
});
test('appearance-backed fields use the A4 vocabulary without unknown', () => {
  assert.deepEqual(profileField('hair_length')!.values!.map(value => value.key), ['bald_or_shaved', 'short', 'shoulder_length', 'long']);
  assert.ok(!profileField('skin_tone')!.values!.some(value => value.key === 'unknown'));
});

test('validates and normalises values per type', () => {
  assert.equal(validateProfileValue('height_cm', 178.5), 178.5);
  fails(() => validateProfileValue('height_cm', 178.55));
  fails(() => validateProfileValue('height_cm', 300));
  fails(() => validateProfileValue('weight_kg', '72'));
  assert.equal(validateProfileValue('occupation', '  Pharmacist  '), 'Pharmacist');
  fails(() => validateProfileValue('occupation', ''));
  assert.deepEqual(validateProfileValue('driving', ['motorbike_licence', 'car_licence']), ['car_licence', 'motorbike_licence']);
  fails(() => validateProfileValue('driving', ['car_licence', 'car_licence']));
  fails(() => validateProfileValue('driving', []));
  assert.equal(validateProfileValue('will_travel', false), false);
  fails(() => validateProfileValue('will_travel', 'yes'));
  assert.equal(validateProfileValue('date_of_birth', '2001-02-28', TODAY), '2001-02-28');
  fails(() => validateProfileValue('date_of_birth', '2001-02-30', TODAY));
  fails(() => validateProfileValue('date_of_birth', '2027-01-01', TODAY));
  fails(() => validateProfileValue('unknown_field', 1));
});
test('sizes need a system the field allows and a value valid in it', () => {
  assert.deepEqual(validateProfileValue('shoe_size', { system: 'eu', value: 42.5 }), { system: 'eu', value: 42.5 });
  fails(() => validateProfileValue('shoe_size', { system: 'eu', value: 42.3 }));
  fails(() => validateProfileValue('shoe_size', { system: 'letter', value: 'M' }));
  assert.deepEqual(validateProfileValue('top_size', { system: 'letter', value: 'XL' }), { system: 'letter', value: 'XL' });
  fails(() => validateProfileValue('top_size', { system: 'letter', value: 'XXXXL' }));
  assert.deepEqual(validateProfileValue('trousers_size', { system: 'waist_length', value: 'W32/L34' }), { system: 'waist_length', value: 'W32/L34' });
  fails(() => validateProfileValue('trousers_size', { system: 'waist_length', value: '32x34' }));
  assert.deepEqual(validateProfileValue('kids_size', { system: 'kids_age', value: '6-7Y' }), { system: 'kids_age', value: '6-7Y' });
  fails(() => validateProfileValue('top_size', { system: 'letter', value: 'M', extra: 1 }));
});
test('lists validate every item and reject unknown properties', () => {
  assert.deepEqual(validateProfileValue('skills', [{ name: ' Swimming ', category: 'water', level: 'advanced' }]), [{ name: 'Swimming', category: 'water', level: 'advanced' }]);
  fails(() => validateProfileValue('skills', [{ name: 'Swimming' }]));
  fails(() => validateProfileValue('skills', [{ name: 'Swimming', category: 'water', colour: 'blue' }]));
  assert.deepEqual(validateProfileValue('projects', [{ title: 'Floward TVC', year: 2025, kind: 'tvc' }]), [{ title: 'Floward TVC', year: 2025, kind: 'tvc' }]);
  fails(() => validateProfileValue('projects', [{ title: 'X', year: 2025.5 }]));
});

test('update body: one change per field, set/not_provided/clear, as-of required for age', () => {
  const update = parseProfileUpdate({ row_version: 3, changes: [
    { key: 'height_cm', action: 'set', value: 178, raw: "5'10\"" }, { key: 'weight_kg', action: 'not_provided' }, { key: 'hair_length', action: 'clear' },
  ] }, TODAY);
  assert.equal(update.row_version, 3); assert.equal(update.changes.length, 3);
  assert.deepEqual(update.changes[0], { key: 'height_cm', action: 'set', value: 178, raw: "5'10\"" });
  fails(() => parseProfileUpdate({ row_version: 3, changes: [{ key: 'height_cm', action: 'set', value: 178 }, { key: 'height_cm', action: 'clear' }] }, TODAY));
  fails(() => parseProfileUpdate({ row_version: 3, changes: [{ key: 'age_years', action: 'set', value: 25 }] }, TODAY));
  assert.equal(parseProfileUpdate({ row_version: 3, changes: [{ key: 'age_years', action: 'set', value: 25, as_of: '2026-11-01' }] }, TODAY).changes.length, 1);
  fails(() => parseProfileUpdate({ row_version: 0, changes: [{ key: 'height_cm', action: 'clear' }] }, TODAY));
  fails(() => parseProfileUpdate({ row_version: 1, changes: [] }, TODAY));
  fails(() => parseProfileUpdate({ row_version: 1, changes: [{ key: 'height_cm', action: 'clear', value: 1 }] }, TODAY));
  fails(() => parseProfileUpdate({ row_version: 1, changes: [{ key: 'height_cm', action: 'delete' }] }, TODAY));
  fails(() => parseProfileUpdate({ row_version: 1, changes: [], extra: true }, TODAY));
});

const entry = (source: ProfileEntry['source'], value: ProfileEntry['value'], as_of: string | null = null, set_at = '2026-11-01T00:00:00Z'): ProfileEntry =>
  ({ source, value, raw: null, as_of, evidence: null, set_by: null, set_at });
test('effective value: staff > stated (newest as-of) > confirmed appearance > archive > parsed text', () => {
  assert.equal(effectiveProfileEntry([]), null);
  assert.equal(effectiveProfileEntry([entry('archive', 'long'), entry('appearance', 'short')])!.value, 'short');
  assert.equal(effectiveProfileEntry([entry('facts_parse', 173), entry('video', 175, '2025-01-01')])!.value, 175);
  assert.equal(effectiveProfileEntry([entry('video', 175, '2025-01-01'), entry('slate', 176, '2026-03-01')])!.value, 176);
  assert.equal(effectiveProfileEntry([entry('video', 175, '2026-03-01'), entry('staff', 180)])!.value, 180);
  const hidden = effectiveProfileEntry([entry('video', 175), entry('staff', null)])!;
  assert.equal(hidden.source, 'staff'); assert.equal(hidden.value, null);
});

test('unit conversion and display', () => {
  assert.equal(feetInchesToCm(5, 11), 180.3); assert.equal(poundsToKg(160), 72.6);
  assert.equal(formatProfileValue('height_cm', 178), '178 cm');
  assert.equal(formatProfileValue('weight_kg', 72.5), '72.5 kg');
  assert.equal(formatProfileValue('age_years', 25), '25 years');
  assert.equal(formatProfileValue('age_years', 1.5), '18 months');
  assert.equal(formatProfileValue('shoe_size', { system: 'eu', value: 42 }), 'EU 42');
  assert.equal(formatProfileValue('top_size', { system: 'letter', value: 'M' }), 'M');
  assert.equal(formatProfileValue('kids_size', { system: 'kids_height', value: 128 }), '128 cm (kids)');
  assert.equal(formatProfileValue('driving', ['car_licence', 'manual']), 'Car licence, Drives manual');
  assert.equal(formatProfileValue('will_travel', true), 'Yes');
  assert.equal(formatProfileValue('height_cm', null), 'Not provided');
  assert.equal(slideHeightText(178), '178 cm'); assert.equal(slideHeightText(null), null); assert.equal(slideHeightText(500), null);
});

test('legacy text: the 1.4.1 composition examples and owner unit rule', () => {
  assert.deepEqual(parseLegacyMeasurements('Height: 173; weight: 77. Units not stated.'), {
    height_cm: { value: 173, raw: '173' }, weight_kg: { value: 77, raw: 'weight: 77' } });
  assert.equal(parseLegacyMeasurements('180 cm').height_cm?.value, 180);
  assert.equal(parseLegacyMeasurements('Chest 90, height 182 cm').height_cm?.value, 182);
  assert.equal(parseLegacyMeasurements('Chest 90, height 182 cm').chest_cm?.value, 90);
  assert.equal(parseLegacyMeasurements('1.73m').height_cm?.value, 173);
  assert.equal(parseLegacyMeasurements('5\'11"').height_cm?.value, 180.3);
  const both = parseLegacyMeasurements('180 cm, 75 kg');
  assert.equal(both.height_cm?.value, 180); assert.equal(both.weight_kg?.value, 75);
  assert.equal(parseLegacyMeasurements('173').height_cm?.value, 173);
  assert.equal(parseLegacyMeasurements('1.73').height_cm?.value, 173);
  for (const text of ['weight 70 kg', '77 kg', 'Height: unknown', 'Height / Measurements', '', 'Not provided'])
    assert.equal(parseLegacyMeasurements(text).height_cm, undefined, text);
  assert.equal(parseLegacyMeasurements('weight 70 kg').weight_kg?.value, 70);
  assert.equal(parseLegacyMeasurements('Weight 160 lbs').weight_kg?.value, 72.6);
  // "in" followed by a word is not inches (same guard as the 1.4.1 caption); a number inside prose is not guessed.
  assert.equal(parseLegacyMeasurements('173 in the archive').height_cm, undefined);
  assert.equal(parseLegacyMeasurements('Height 173 in the archive').height_cm?.value, 173);
});
test('legacy text: ambiguous unitless circumferences are not guessed; Arabic labels and digits', () => {
  assert.equal(parseLegacyMeasurements('Chest 36, waist 30').chest_cm, undefined);
  assert.equal(parseLegacyMeasurements('Chest 36, waist 30').waist_cm, undefined);
  assert.equal(parseLegacyMeasurements('Chest 36 in, waist 30"').chest_cm?.value, 91.4);
  assert.equal(parseLegacyMeasurements('waist 76 cm, hips 98').hips_cm?.value, 98);
  const arabic = parseLegacyMeasurements('الطول ١٧٥ الوزن ٧٠');
  assert.equal(arabic.height_cm?.value, 175); assert.equal(arabic.weight_kg?.value, 70);
});
test('legacy text: shared corpus (the SQL mirror eps.profile_parse_measurements is checked against the same file)', () => {
  const corpus = JSON.parse(readFileSync(new URL('../fixtures/profile/legacy-measurements.json', import.meta.url), 'utf8')) as { cases: { text: string; expected: unknown }[] };
  assert.ok(corpus.cases.length >= 30);
  for (const item of corpus.cases) assert.deepEqual(parseLegacyMeasurements(item.text), item.expected, item.text);
});
test('the migration embeds the registry contract unchanged', () => {
  const migration = readFileSync(new URL('../../supabase/migrations/20261127120000_m26_candidate_profile.sql', import.meta.url), 'utf8');
  const match = /create function eps\.profile_field_registry\(\) returns jsonb language sql immutable set search_path='' as \$\$select '([\s\S]*?)'::jsonb\$\$;/u.exec(migration);
  assert.ok(match);
  assert.deepEqual(JSON.parse(match[1].replace(/''/gu, "'")), JSON.parse(readFileSync(new URL('../../contracts/candidate-profile-fields.json', import.meta.url), 'utf8')));
});
test('the migration lookup block (profile_field, profile_source_rank, profile_size_system) equals the registry', () => {
  const migration = readFileSync(new URL('../../supabase/migrations/20261127120000_m26_candidate_profile.sql', import.meta.url), 'utf8');
  const block = /-- <generated:profile-lookups>[\s\S]*?-- <\/generated:profile-lookups>/u.exec(migration)?.[0] ?? '';
  const branches = (fn: string) => {
    const body = new RegExp(String.raw`create function eps\.${fn}\([^)]*\)[^\n]*\n([\s\S]*?)\n end;end\$\$;`, 'u').exec(block)?.[1] ?? '';
    return Object.fromEntries([...body.matchAll(/^ when '([^']+)' then (.+)$/gmu)].map(([, key, value]) => [key, value.endsWith('::jsonb') ? JSON.parse(value.slice(1, -8).replace(/''/gu, "'")) : Number(value)]));
  };
  const contract = JSON.parse(readFileSync(new URL('../../contracts/candidate-profile-fields.json', import.meta.url), 'utf8'));
  assert.deepEqual(branches('profile_field'), Object.fromEntries(contract.fields.map((field: { key: string }) => [field.key, field])));
  assert.deepEqual(branches('profile_source_rank'), Object.fromEntries(contract.sources.map((source: { key: string; rank: number }) => [source.key, source.rank])));
  assert.deepEqual(branches('profile_size_system'), contract.size_systems);
});

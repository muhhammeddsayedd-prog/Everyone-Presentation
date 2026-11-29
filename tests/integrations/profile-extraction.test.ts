import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CANDIDATE_PROFILE_PROVIDER_SCHEMA, PROFILE_VIDEO_KEYS, extractCandidateProfile, validateProfileExtraction } from '../../packages/integrations/src/openai-profile.ts';
import { IntegrationError } from '../../packages/integrations/src/errors.ts';

// Synthetic transcript and a fake transport only: no provider, network or real person.
const source = { source_asset_id: 'synthetic-source-1', segments: [
  { index: 0, start_ms: 0, end_ms: 120000, text: 'Hi, I am 178 centimetres tall and I weigh about 160 pounds. My shoe size is 43.' },
  { index: 1, start_ms: 118000, end_ms: 200000, text: 'I speak Najdi Arabic and fluent English. I swim and I have a car licence. Yes, I can travel.' },
] };
const input = { ...source, input_hash: 'a'.repeat(64) };
const configuration = { apiKey: 'synthetic-key', model: 'synthetic-model' };
const value = (key: string, value_json: unknown, raw: string, segment_index: number, quote: string) => ({ key, value_json: JSON.stringify(value_json), raw, segment_index, quote });
const good = { schema_version: '1.0', source_asset_id: 'synthetic-source-1', uncertainties: [{ key: 'age_years', reason: 'Not stated.' }], values: [
  value('height_cm', 178, '178 centimetres', 0, 'I am 178 centimetres tall'),
  value('weight_kg', 72.6, '160 pounds', 0, 'I weigh about 160 pounds'),
  value('shoe_size', { system: 'eu', value: 43 }, '43', 0, 'My shoe size is 43'),
  value('dialects', ['najdi'], 'Najdi', 1, 'I speak Najdi Arabic'),
  value('language_levels', [{ language: 'English', level: 'fluent' }], 'fluent English', 1, 'fluent English'),
  value('skills', [{ name: 'Swimming', category: 'water' }], 'I swim', 1, 'I swim'),
  value('driving', ['car_licence'], 'a car licence', 1, 'I have a car licence'),
  value('will_travel', true, 'I can travel', 1, 'Yes, I can travel'),
] };
const response = (payload: unknown) => ({ id: 'resp_synthetic', model: 'synthetic-model', status: 'completed', usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
  output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: JSON.stringify(payload) }] }] });
const code = (value: string) => (error: unknown) => error instanceof IntegrationError && error.code === value;

test('only registry fields that allow the video source are requested; never appearance-only fields', () => {
  assert.ok(PROFILE_VIDEO_KEYS.includes('height_cm') && PROFILE_VIDEO_KEYS.includes('dialects') && PROFILE_VIDEO_KEYS.includes('will_travel'));
  for (const key of ['hair_length', 'skin_tone', 'build', 'eye_colour', 'playing_age', 'guardian_consent', 'distinguishing_marks']) assert.equal(PROFILE_VIDEO_KEYS.includes(key), false, key);
  assert.deepEqual(CANDIDATE_PROFILE_PROVIDER_SCHEMA.properties.values.items.properties.key.enum, [...PROFILE_VIDEO_KEYS]);
});
test('stated values come back normalised with their quote and original wording', async () => {
  let request: unknown;
  const out = await extractCandidateProfile(input, configuration, undefined, async sent => { request = sent; return response(good); });
  assert.equal(out.result.values.length, 8);
  assert.deepEqual(out.result.values.find(item => item.key === 'weight_kg'), { key: 'weight_kg', value: 72.6, raw: '160 pounds', segment_index: 0, quote: 'I weigh about 160 pounds' });
  assert.deepEqual(out.result.values.find(item => item.key === 'shoe_size')!.value, { system: 'eu', value: 43 });
  assert.equal(out.metadata.prompt_version, 'candidate_profile_v1'); assert.equal(out.metadata.input_sha256, 'a'.repeat(64));
  assert.equal((request as { store: boolean; tools: unknown[] }).store, false); assert.deepEqual((request as { tools: unknown[] }).tools, []);
});
test('values not backed by the transcript, or invalid for their field, are refused', () => {
  const withValue = (item: unknown) => ({ ...good, values: [item] });
  assert.throws(() => validateProfileExtraction(withValue(value('height_cm', 190, '190', 0, 'I am 190 tall')), source), code('AI_EVIDENCE_INVALID'));
  assert.throws(() => validateProfileExtraction(withValue(value('height_cm', 178, '180 centimetres', 0, 'I am 178 centimetres tall')), source), code('AI_EVIDENCE_INVALID'));
  assert.throws(() => validateProfileExtraction(withValue(value('height_cm', 400, '178 centimetres', 0, 'I am 178 centimetres tall')), source), code('AI_RESULT_INVALID'));
  assert.throws(() => validateProfileExtraction(withValue(value('shoe_size', { system: 'letter', value: 'M' }, '43', 0, 'My shoe size is 43')), source), code('AI_RESULT_INVALID'));
  assert.throws(() => validateProfileExtraction(withValue(value('skin_tone', 'light', '178', 0, 'I am 178')), source), code('AI_RESULT_INVALID'));
  assert.throws(() => validateProfileExtraction({ ...good, values: [good.values[0], good.values[0]] }, source), code('AI_RESULT_INVALID'));
  assert.throws(() => validateProfileExtraction({ ...good, source_asset_id: 'other' }, source), code('AI_SOURCE_MISMATCH'));
  assert.throws(() => validateProfileExtraction({ ...good, extra: 1 }, source), code('AI_RESULT_INVALID'));
});
test('refusals and incomplete responses surface as provider errors', async () => {
  await assert.rejects(extractCandidateProfile(input, configuration, undefined, async () => ({ ...response(good), output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'refusal', refusal: 'no' }] }] })), code('AI_REFUSAL'));
  await assert.rejects(extractCandidateProfile(input, configuration, undefined, async () => ({ ...response(good), status: 'incomplete' })), code('AI_RESPONSE_NOT_COMPLETE'));
  await assert.rejects(extractCandidateProfile({ ...input, segments: [] }, configuration, undefined, async () => response(good)), code('CANDIDATE_SOURCE_INVALID'));
});

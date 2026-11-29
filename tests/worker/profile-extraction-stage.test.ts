import assert from 'node:assert/strict';
import { test } from 'node:test';
import { candidateProfileExtraction, candidateProfileVersion } from '../../apps/worker/src/candidate-stage-executor.ts';
import { IntegrationError } from '../../packages/integrations/src/errors.ts';

// Synthetic transcript; the provider call is replaced. The profile read never blocks a scan.
const original = { source_asset_id: 'synthetic-source', segments: [{ index: 0, start_ms: 0, end_ms: 1000, text: 'I am 180 cm.' }], input_hash: 'b'.repeat(64) };
const configuration = { apiKey: 'synthetic', model: 'synthetic-model' };

test('frozen profile version: absent or 1.0 only', () => {
  assert.equal(candidateProfileVersion(undefined), null); assert.equal(candidateProfileVersion(null), null); assert.equal(candidateProfileVersion('1.0'), '1.0');
  assert.throws(() => candidateProfileVersion('2.0'), (error: unknown) => error instanceof IntegrationError);
});
test('available, not provided and unavailable results; only unexpected errors propagate', async () => {
  const available = await candidateProfileExtraction(original, configuration, undefined, async () => ({
    result: { schema_version: '1.0', source_asset_id: 'synthetic-source', values: [{ key: 'height_cm', value: 180, raw: '180 cm', segment_index: 0, quote: 'I am 180 cm' }], uncertainties: [] },
    metadata: { provider: 'openai', sdk_version: '7.45.1', requested_model: 'synthetic-model', resolved_model: 'synthetic-model', request_id: null, response_id: 'r', prompt_version: 'candidate_profile_v1', input_sha256: 'b'.repeat(64), usage: null } }));
  assert.equal(available.status, 'available'); assert.equal((available.result as { values: unknown[] }).values.length, 1);
  assert.deepEqual(await candidateProfileExtraction(null, configuration), { status: 'not_provided', result: null, metadata: null, failure_code: null });
  const failed = await candidateProfileExtraction(original, configuration, undefined, async () => { throw new IntegrationError('OPENAI_RATE_LIMITED', 'Synthetic.', true); });
  assert.deepEqual(failed, { status: 'unavailable', result: null, metadata: null, failure_code: 'OPENAI_RATE_LIMITED' });
  await assert.rejects(candidateProfileExtraction(original, configuration, undefined, async () => { throw new TypeError('bug'); }), TypeError);
  await assert.rejects(candidateProfileExtraction(original, configuration, undefined, async () => { throw new IntegrationError('PROCESSING_CANCELLED', 'Cancelled.'); }));
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rereadProfiles, type QueueItem } from '../../tools/cycle10/reread-profiles.mts';
import { IntegrationError } from '../../packages/integrations/src/errors.ts';

// Fake database and provider only: synthetic transcripts, no network, no credentials.
const item = (n: number): QueueItem => ({ candidate_media_id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, candidate_id: 'c', source_asset_id: `s${n}`,
  segments: [{ index: 0, start_ms: 0, end_ms: 1000, text: 'I am 180 cm tall.' }] });
function fakeDb(count: number) {
  const items = Array.from({ length: count }, (_, i) => item(i + 1)); const recorded: { id: string; outcome: Record<string, unknown> }[] = [];
  return { recorded, db: {
    async queue(limit: number, after: string | null) { return items.filter(entry => after === null || entry.candidate_media_id > after).slice(0, limit); },
    async record(id: string, outcome: Record<string, unknown>) { recorded.push({ id, outcome }); return { status: outcome.status === 'available' ? 'applied' : 'unavailable', values: outcome.status === 'available' ? 1 : 0 }; },
  } };
}
const extract = (async (input: { source_asset_id: string; input_hash: string }) => ({ result: { schema_version: '1.0', source_asset_id: input.source_asset_id, values: [{ key: 'height_cm', value: 180, raw: '180 cm', segment_index: 0, quote: 'I am 180 cm' }], uncertainties: [] },
  metadata: { provider: 'openai', sdk_version: '7.45.1', requested_model: 'm', resolved_model: 'm-snapshot', request_id: null, response_id: 'r', prompt_version: 'candidate_profile_v1', input_sha256: input.input_hash,
    usage: { input_tokens: 2000, output_tokens: 400, total_tokens: 2400 } } })) as never;
const prices = { inputUsdPerMtok: 1, outputUsdPerMtok: 10 };

test('dry run counts and estimates; never calls the provider or writes', async () => {
  const fake = fakeDb(120); let called = false;
  const summary = await rereadProfiles({ db: fake.db, execute: false, ...prices, extract: (async () => { called = true; throw new Error('no'); }) as never });
  assert.equal(summary.pending, 120); assert.ok(summary.estimated_usd > 0); assert.equal(called, false); assert.equal(fake.recorded.length, 0);
});
test('execute needs a spend limit, prices and model configuration', async () => {
  const fake = fakeDb(1);
  await assert.rejects(rereadProfiles({ db: fake.db, execute: true, ...prices, model: 'm', apiKey: 'k' }), /max-usd/u);
  await assert.rejects(rereadProfiles({ db: fake.db, execute: true, maxUsd: 1, model: 'm', apiKey: 'k' }), /price/u);
  await assert.rejects(rereadProfiles({ db: fake.db, execute: true, maxUsd: 1, ...prices }), /OPENAI/u);
});
test('execute records each outcome, stops at the limit and at max-usd', async () => {
  const fake = fakeDb(10);
  const limited = await rereadProfiles({ db: fake.db, execute: true, maxUsd: 100, limit: 3, ...prices, model: 'm', apiKey: 'k', extract });
  assert.equal(limited.attempted, 3); assert.equal(limited.applied, 3); assert.equal(fake.recorded.length, 3);
  assert.deepEqual(fake.recorded[0].outcome.metadata, { model: 'm-snapshot', prompt_version: 'candidate_profile_v1', input_tokens: 2000, output_tokens: 400 });
  const capped = await rereadProfiles({ db: fakeDb(10).db, execute: true, maxUsd: 0.013, ...prices, model: 'm', apiKey: 'k', extract });
  assert.equal(capped.stopped, 'max_usd'); assert.ok(capped.spent_usd <= 0.013); assert.ok(capped.attempted >= 1 && capped.attempted < 10);
});
test('a provider failure is recorded as unavailable; a programming error stops the run', async () => {
  const fake = fakeDb(2);
  const summary = await rereadProfiles({ db: fake.db, execute: true, maxUsd: 1, ...prices, model: 'm', apiKey: 'k', extract: (async () => { throw new IntegrationError('AI_REFUSAL', 'no'); }) as never });
  assert.equal(summary.unavailable, 2); assert.equal(fake.recorded[0].outcome.failure_code, 'AI_REFUSAL');
  await assert.rejects(rereadProfiles({ db: fakeDb(1).db, execute: true, maxUsd: 1, ...prices, model: 'm', apiKey: 'k', extract: (async () => { throw new TypeError('bug'); }) as never }), TypeError);
});

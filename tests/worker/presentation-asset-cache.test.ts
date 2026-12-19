import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { JobEvent, JsonObject, StageLease } from '../../packages/jobs/src/types.ts';
import { presentationCanonicalHash, manifestFromSnapshot } from '../../packages/domain/src/presentation.ts';
import { executePresentationStage } from '../../apps/worker/src/presentation-stage-executor.ts';
import { mapLimit, PresentationAssetCache, PRESENTATION_IMAGE_READS } from '../../apps/worker/src/presentation-asset-cache.ts';
import type { PresentationArtifact, PresentationStageAssets } from '../../apps/worker/src/presentation-assets.ts';
import { nativePresentation } from './presentation-native-fixture.ts';

/** c15 downloads audit: the worker reads each picture once per render (not once per stage), several at a time, and the
 * validate stage reuses the PDF and manifest the render stage has just uploaded and read back. */
const id = (n: number) => `a5150000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stages = ['prepare_presentation', 'render_presentation', 'validate_presentation', 'publish_presentation'];
async function fixture(order: number[], logo: boolean, latencyMs = 0) {
  const { snapshot, images } = nativePresentation(order, logo);
  const small = { schema_version: '1.0', workspace_id: snapshot.workspace_id, series_id: snapshot.series_id, version_id: snapshot.version_id,
    snapshot_sha256: await presentationCanonicalHash(snapshot), manifest_sha256: await presentationCanonicalHash(manifestFromSnapshot(snapshot)), inventory_sha256: await presentationCanonicalHash(snapshot.asset_inventory), configuration: snapshot.render_configuration };
  const input = { ...small, input_hash: await presentationCanonicalHash(small) }; const outputs: Record<string, JsonObject | null> = { prepared: null, rendered: null, validated: null };
  const events: JobEvent[] = []; const files = new Map<string, Uint8Array>(); let writes = 0; const reads: string[] = []; let inFlight = 0; let peak = 0;
  const assets: PresentationStageAssets = {
    async read(_scope, asset) {
      reads.push('asset_kind' in asset ? `image:${asset.asset_id}` : `output:${asset.asset_id}`); inFlight += 1; peak = Math.max(peak, inFlight);
      try { if (latencyMs) await new Promise(resolve => setTimeout(resolve, latencyMs)); const bytes = 'asset_kind' in asset ? images.get(asset.asset_id) : files.get(asset.asset_id); assert.ok(bytes); return bytes; } finally { inFlight -= 1; }
    },
    async write(_scope, value): Promise<PresentationArtifact> { const asset_id = id(950 + writes++); files.set(asset_id, new Uint8Array(value.bytes)); assert.equal(createHash('sha256').update(value.bytes).digest('hex'), value.sha256); return { asset_id, sha256: value.sha256, size_bytes: value.bytes.length, mime_type: value.purpose === 'presentation_pdf' ? 'application/pdf' : 'application/json' }; },
  };
  const lease = (index: number): StageLease => ({ job_id: id(900), attempt_id: id(910 + index), stage: stages[index], lease_token: 'b'.repeat(64), lease_expires_at: new Date(Date.now() + 90000).toISOString(), already_completed: false, input: structuredClone(input) as JsonObject });
  const gateway = (current: StageLease) => ({
    async getInput() { return { ...structuredClone(input), job_id: current.job_id, attempt_id: current.attempt_id, stage: current.stage, snapshot: structuredClone(snapshot), ...structuredClone(outputs) }; },
    async recordEvent(event: JobEvent) { events.push(event); return { event_id: event.event_id, applied: true, duplicate: false, stale: false, job_status: event.stage === 'publish_presentation' ? 'succeeded' as const : 'running' as const }; },
  });
  async function run(cache: PresentationAssetCache | null) {
    for (let n = 0; n < 4; n++) { const current = lease(n); await executePresentationStage(current, gateway(current), { assets, assetCache: cache }); assert.equal(events.at(-1)?.event_type, 'succeeded', stages[n]); if (n < 3) outputs[['prepared', 'rendered', 'validated'][n]] = events.at(-1)!.result!; }
  }
  return { snapshot, images, reads, run, peak: () => peak };
}

test('one render: each picture is read once for all stages; validate reads nothing back; without the cache it is three reads per picture', { timeout: 180000 }, async () => {
  const cached = await fixture([0], true); const cache = new PresentationAssetCache();
  await cached.run(cache);
  const pictures = cached.snapshot.asset_inventory.filter(asset => asset.asset_kind !== 'candidate_video').length; assert.ok(pictures >= 1);
  assert.equal(cached.reads.filter(entry => entry.startsWith('image:')).length, pictures, 'once per picture');
  assert.equal(cached.reads.filter(entry => entry.startsWith('output:')).length, 0, 'PDF and manifest come from the verified write');
  assert.ok(cache.hits >= pictures * 2 + 2);
  const plain = await fixture([0], true); await plain.run(null);
  assert.equal(plain.reads.filter(entry => entry.startsWith('image:')).length, pictures * 3); assert.equal(plain.reads.filter(entry => entry.startsWith('output:')).length, 2);
});

test('a stage reads its pictures several at a time', { timeout: 180000 }, async () => {
  const f = await fixture([2, 1, 0, 3], true, 40); const pictures = f.snapshot.asset_inventory.filter(asset => asset.asset_kind !== 'candidate_video').length;
  assert.ok(pictures >= 3, `fixture has ${pictures} pictures`);
  await f.run(null);
  assert.equal(f.peak(), Math.min(PRESENTATION_IMAGE_READS, pictures), `peak concurrency ${f.peak()}`);
});

test('the process cache: keyed by id and SHA-256, least recently used first out, bounded by bytes and age', () => {
  let clock = 0; const cache = new PresentationAssetCache({ maxBytes: 10, ttlMs: 1000, now: () => clock });
  const a = new Uint8Array(4), b = new Uint8Array(4), c = new Uint8Array(4);
  cache.set('a', a); cache.set('b', b); assert.equal(cache.get('a'), a); cache.set('c', c);
  assert.equal(cache.get('b'), undefined, 'b was least recently used'); assert.equal(cache.get('a'), a); assert.equal(cache.get('c'), c); assert.equal(cache.bytes, 8);
  cache.set('huge', new Uint8Array(11)); assert.equal(cache.get('huge'), undefined, 'larger than the bound: not kept');
  clock = 1001; assert.equal(cache.get('a'), undefined, 'expired'); assert.equal(cache.bytes, 4);
  assert.equal(PresentationAssetCache.key('id', 'f'.repeat(64)), `id:${'f'.repeat(64)}`);
});

test('mapLimit keeps order, bounds concurrency and stops starting work after a failure', async () => {
  let inFlight = 0; let peak = 0;
  const out = await mapLimit([5, 1, 4, 2, 3, 0, 6], 3, async (value) => { inFlight++; peak = Math.max(peak, inFlight); await new Promise(resolve => setTimeout(resolve, value * 3)); inFlight--; return value * 10; });
  assert.deepEqual(out, [50, 10, 40, 20, 30, 0, 60]); assert.equal(peak, 3);
  const started: number[] = [];
  await assert.rejects(mapLimit([0, 1, 2, 3, 4, 5], 2, async value => { started.push(value); await new Promise(resolve => setTimeout(resolve, 5)); if (value === 1) throw new Error('boom'); return value; }), /boom/u);
  await new Promise(resolve => setTimeout(resolve, 30)); assert.ok(started.length < 6, `started ${started.join(',')}`);
});

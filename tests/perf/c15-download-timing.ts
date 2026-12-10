/** c15 downloads audit: local timing harness (synthetic data, mocked Storage latency). NOT a live measurement.
 *
 *   git show b94dc86d:apps/web/lib/presentation-pptx.ts > apps/web/lib/presentation-pptx.before.ts   (the pre-c15 builder)
 *   node --import tsx --import ./tools/test-css-hooks.mjs tests/perf/c15-download-timing.ts [people=24] [rtt_ms=40]
 *   rm apps/web/lib/presentation-pptx.before.ts
 *
 * 1. PowerPoint build of a 1.4.6 version with `people` portraits at 2400×3200 (phone-photo size). Each image read waits
 *    rtt_ms per Storage/database round trip: before = 3 (version asset RPC, Storage info, download), after = 2 (no info).
 *    Before: 6 reads at a time, full-size pictures, no cache. After: 8 at a time, pictures at 2× drawn size, deck cache.
 * 2. Worker picture reads for one render (prepare, render, validate) with rtt_ms per read: before = serial, three times;
 *    after = 6 at a time, once (process cache), and validate's PDF/manifest re-download skipped.
 */
import { performance } from 'node:perf_hooks';
import sharp from 'sharp';
import type { Actor } from '@eps/domain';
import type { PresentationOperations, PresentationVersion } from '../../packages/domain/src/presentation-types.ts';
import { versionPptx } from '../../apps/web/lib/presentation-pptx.ts';
import { mapLimit, PresentationAssetCache, PRESENTATION_IMAGE_READS } from '../../apps/worker/src/presentation-asset-cache.ts';
import { presentationVersionFixture } from '../fixtures/presentation.ts';
import { fixedGridTemplate, referenceReview } from '../fixtures/reference-review.ts';
import { referenceSnapshot } from '../fixtures/reference-snapshot.ts';

const people = Number(process.argv[2] ?? 24); const rtt = Number(process.argv[3] ?? 40);
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const actor = { principal_id: 'timing' } as unknown as Actor;

async function versionWith(count: number) {
  const slots = Array.from({ length: Math.ceil(count / 12) }, (_, s) => Array.from({ length: Math.min(12, count - s * 12) }, (_, n) => ({ position: (n === 0 ? 'main' : 'option') as 'main' | 'option', portrait: 'frame' as const, name: `Synthetic Person ${s * 12 + n + 1}` })));
  const review = referenceReview([{ name: 'Lead', slots }], { template: fixedGridTemplate, logo: true });
  const { snapshot, images } = referenceSnapshot(review, 2);
  const large = new Map(images); let n = 0;
  for (const asset of snapshot.asset_inventory) if (asset.mime_type === 'image/jpeg' && images.has(asset.asset_id)) {
    // Photo-like detail (mild noise), so the JPEGs are about the size of real phone portraits (1-2 MB).
    n += 1; const noise = await sharp({ create: { width: 2400, height: 3200, channels: 3, background: '#000', noise: { type: 'gaussian', mean: 120 + n % 60, sigma: 18 } } }).png().toBuffer();
    large.set(asset.asset_id, new Uint8Array(await sharp(noise).blur(1.2).jpeg({ quality: 90 }).toBuffer()));
  }
  const version = { ...presentationVersionFixture(snapshot), status: 'ready' as const } as PresentationVersion;
  return { version, images: large, mimes: new Map(snapshot.asset_inventory.map(asset => [asset.asset_id, asset.mime_type])) };
}
function service(version: PresentationVersion, images: Map<string, Uint8Array>, mimes: Map<string, string>, trips: number, cache?: Map<string, Uint8Array>) {
  return { getVersion: async () => { await wait(rtt); return version; },
    getVersionMediaContent: async (_a: unknown, _v: string, asset: string) => { await wait(rtt * trips); return { bytes: images.get(asset)!, mimeType: mimes.get(asset)! }; },
    ...(cache ? { readExportCache: async (_a: unknown, v: string, name: string) => { await wait(rtt * 2); return cache.get(`${v}/${name}`) ?? null; },
      writeExportCache: async (_a: unknown, v: string, name: string, bytes: Uint8Array) => { await wait(rtt * 2); cache.set(`${v}/${name}`, bytes); return true; } } : {}),
  } as unknown as PresentationOperations;
}
async function timed<T>(work: () => Promise<T>) { const start = performance.now(); const value = await work(); return { ms: Math.round(performance.now() - start), value }; }

async function main() {
  const { version, images, mimes } = await versionWith(people);
  const pictures = [...images.values()].reduce((sum, bytes) => sum + bytes.byteLength, 0);
  console.log(`PowerPoint, template 1.4.6, ${people} people, ${images.size} pictures (${(pictures / 1e6).toFixed(1)} MB originals), ${rtt} ms per round trip`);
  try {
    const old = await import('../../apps/web/lib/presentation-pptx.before.ts' as string) as { versionPptx: (...args: unknown[]) => Promise<{ bytes: Uint8Array }> };
    const before = await timed(() => old.versionPptx(actor, version.id, service(version, images, mimes, 3), 'https://studio.example.invalid', 'pptx'));
    console.log(`  before  build ${before.ms} ms, file ${(before.value.bytes.byteLength / 1e6).toFixed(1)} MB (every download, Keynote too)`);
  } catch { console.log('  before  (skipped: apps/web/lib/presentation-pptx.before.ts not present)'); }
  const cache = new Map<string, Uint8Array>(); const tasks: Promise<unknown>[] = [];
  const first = await timed(() => versionPptx(actor, version.id, service(version, images, mimes, 2, cache), 'https://studio.example.invalid', 'pptx', { cacheKey: Buffer.alloc(32, 3), defer: task => { tasks.push(task()); } }));
  await Promise.all(tasks);
  const second = await timed(() => versionPptx(actor, version.id, service(version, images, mimes, 2, cache), 'https://studio.example.invalid', 'keynote', { cacheKey: Buffer.alloc(32, 3) }));
  console.log(`  after   first build ${first.ms} ms, file ${(first.value.bytes.byteLength / 1e6).toFixed(1)} MB; Keynote/again from cache ${second.ms} ms (cached=${second.value.cached})`);

  // 2. Worker picture reads for one render.
  const sizes = [...images.values()]; const read = async (bytes: Uint8Array) => { await wait(rtt); return bytes; };
  const serial = await timed(async () => { for (let stage = 0; stage < 3; stage++) for (const bytes of sizes) await read(bytes); for (let k = 0; k < 2; k++) await wait(rtt); });
  const workerCache = new PresentationAssetCache();
  const parallel = await timed(async () => {
    for (let stage = 0; stage < 3; stage++) await mapLimit(sizes, PRESENTATION_IMAGE_READS, async (bytes, index) => { const key = PresentationAssetCache.key(String(index), 'x'); const hit = workerCache.get(key); if (hit) return hit; const value = await read(bytes); workerCache.set(key, value); return value; });
  });
  console.log(`Worker picture reads for one render (${sizes.length} pictures, ${rtt} ms each; PDF+manifest validate reads included before):`);
  console.log(`  before  serial, per stage: ${serial.ms} ms`);
  console.log(`  after   ${PRESENTATION_IMAGE_READS} at a time, once per process: ${parallel.ms} ms`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });

import assert from 'node:assert/strict';
import test from 'node:test';
import { FrameSaver, type FrameSaveRow, type FrameSaveState } from '../../apps/web/components/slide-editor/frame-autosave.ts';
import { imageStyle, imageTransform, stepZoom } from '../../apps/web/components/slide-editor/frame-geometry.ts';

// Package C (items 12, 23, 24): framing shows at once, saves by itself in the background, and the zoom buttons step 5%.
// Synthetic rows and timers only; no network.

class Conflict extends Error { status = 409; }
function harness(options: { pinned?: boolean; fail?: (call: number) => unknown; reread?: FrameSaveRow | null } = {}) {
  const timers: { run: () => void; ms: number }[] = []; const calls: Record<string, unknown>[] = []; const states: FrameSaveState[] = [];
  let version = 4; let release: (() => void) | null = null; let hold = false;
  const saver = new FrameSaver({ rowVersion: 4, assetId: 'asset-a', source: 'frame', pinned: options.pinned ?? true, crop: null }, {
    patch: async body => {
      calls.push(body); const failure = options.fail?.(calls.length); if (failure) throw failure;
      if (hold) await new Promise<void>(done => { release = done; });
      version += 1; return { row_version: version, portrait_asset_id: 'asset-a', portrait_source: 'frame', portrait_crop: body.portrait_crop as never };
    },
    reread: async () => options.reread === undefined ? { row_version: 9, portrait_asset_id: 'asset-a', portrait_source: 'frame' } : options.reread,
    isConflict: reason => reason instanceof Conflict, describe: reason => String(reason),
    onState: state => states.push(state),
    setTimer: (run, ms) => { const timer = { run, ms }; timers.push(timer); return timer; },
    clearTimer: timer => { const at = timers.indexOf(timer as never); if (at >= 0) timers.splice(at, 1); },
  });
  return { saver, calls, states, timers, fire: () => timers.splice(0).forEach(timer => timer.run()), holdNext: () => { hold = true; }, release: () => { hold = false; release?.(); } };
}
const crop = (x: number, zoom = 1.5) => ({ focal_x: x, focal_y: 0.4, zoom });
const settle = () => new Promise(done => setImmediate(done));

test('changes are debounced (~400 ms) into one write of the latest framing', async () => {
  const h = harness();
  h.saver.change(crop(0.1)); h.saver.change(crop(0.2)); h.saver.change(crop(0.3));
  assert.equal(h.timers.length, 1); assert.equal(h.timers[0].ms, 400); assert.equal(h.calls.length, 0);
  h.fire(); await settle();
  assert.deepEqual(h.calls, [{ row_version: 4, portrait_crop: crop(0.3) }]);
  assert.deepEqual(h.states, ['saving', 'saved']);
});

test('the next write uses the row version from the last answer (no re-read of the cast list)', async () => {
  const h = harness();
  h.saver.change(crop(0.1)); h.fire(); await settle();
  h.saver.change(crop(0.2)); h.fire(); await settle();
  assert.deepEqual(h.calls.map(call => call.row_version), [4, 5]);
});

test('one write at a time: edits made during a write are saved right after it, latest wins', async () => {
  const h = harness(); h.holdNext();
  h.saver.change(crop(0.1)); h.fire(); await settle();
  h.saver.change(crop(0.2)); h.saver.change(crop(0.3)); h.fire(); await settle();
  assert.equal(h.calls.length, 1);
  h.release(); assert.equal(await h.saver.flush(), true);
  assert.deepEqual(h.calls.map(call => (call.portrait_crop as { focal_x: number }).focal_x), [0.1, 0.3]);
  assert.equal(h.saver.dirty, false);
});

test('closing flushes a pending change at once; nothing changed means nothing is written', async () => {
  const idle = harness(); assert.equal(await idle.saver.flush(), true); assert.equal(idle.calls.length, 0); assert.equal(idle.saver.changed, false);
  const h = harness(); h.saver.change(crop(0.2));
  assert.equal(await h.saver.flush(), true); assert.equal(h.timers.length, 0); assert.equal(h.calls.length, 1); assert.equal(h.saver.changed, true);
});

test('returning to the opened framing before the debounce writes nothing', async () => {
  const h = harness(); h.saver.change(crop(0.2)); h.saver.change(null);
  assert.equal(h.timers.length, 0); assert.equal(await h.saver.flush(), true); assert.equal(h.calls.length, 0);
});

test('an unpinned picture is pinned with its first save; later saves only send the crop', async () => {
  const h = harness({ pinned: false });
  h.saver.change(crop(0.2)); await h.saver.flush(); h.saver.change(crop(0.3)); await h.saver.flush();
  assert.deepEqual(h.calls[0], { row_version: 4, portrait_asset_id: 'asset-a', portrait_source: 'frame', media_selection_state: 'pinned', portrait_crop: crop(0.2) });
  assert.deepEqual(h.calls[1], { row_version: 5, portrait_crop: crop(0.3) });
});

test('a stale row version re-reads the row once and retries with its version', async () => {
  const h = harness({ fail: call => call === 1 ? new Conflict('stale') : null });
  h.saver.change(crop(0.2)); assert.equal(await h.saver.flush(), true);
  assert.deepEqual(h.calls.map(call => call.row_version), [4, 9]);
});

test('a picture replaced elsewhere is never given this crop; the failure is reported and can be retried', async () => {
  const h = harness({ fail: call => call === 1 ? new Conflict('stale') : null, reread: { row_version: 9, portrait_asset_id: 'asset-b', portrait_source: 'photo' } });
  h.saver.change(crop(0.2)); assert.equal(await h.saver.flush(), false);
  assert.equal(h.calls.length, 1); assert.equal(h.states.at(-1), 'error'); assert.equal(h.saver.dirty, true);
});

test('a failed write keeps the change for Retry', async () => {
  let down = true; const h = harness({ fail: () => down ? new Error('offline') : null });
  h.saver.change(crop(0.2)); assert.equal(await h.saver.flush(), false); assert.equal(h.states.at(-1), 'error');
  down = false; assert.equal(await h.saver.retry(), true); assert.equal(h.states.at(-1), 'saved');
  assert.deepEqual(h.calls.at(-1)?.portrait_crop, crop(0.2));
});

test('the transform draws the picture exactly where the layout styles did', () => {
  const pct = (value: string) => Number(value.replace('%', '')) / 100;
  for (const natural of [[1280, 720], [720, 1280], [1000, 1000]] as const) for (const aspect of [0.8, 1, 1.4]) for (const zoom of [1, 1.6, 3.2]) for (const focal of [[0, 0], [0.3, 0.7], [1, 1]] as const) {
    const before = imageStyle(natural, aspect, focal, zoom); const after = imageTransform(natural, aspect, focal, zoom);
    const match = /translate\((-?[\d.]+)%, (-?[\d.]+)%\) scale\(([\d.]+)\)/u.exec(after.transform)!;
    const width = pct(after.width); const height = pct(after.height); const scale = Number(match[3]);
    const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-4, `${a} ≠ ${b} (${natural} ${aspect} ${zoom} ${focal})`);
    close(width * scale, pct(before.width)); close(height * scale, pct(before.height));
    close(Number(match[1]) / 100 * width, pct(before.left)); close(Number(match[2]) / 100 * height, pct(before.top));
  }
});

test('zoom steps are 5% and snap onto the limits', () => {
  assert.ok(Math.abs(stepZoom(2, 1) - 2.1) < 1e-9); assert.ok(Math.abs(stepZoom(2.1, -1) - 2) < 1e-9);
  assert.equal(stepZoom(1, -1), 1); assert.equal(stepZoom(1.04, -1), 1); assert.equal(stepZoom(3.9, 1), 4); assert.equal(stepZoom(4, 1), 4);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { clock, dragFocal, frameAt, imageStyle, parseSecond, resolveFrame, slotOfPhoto, toCrop, zoomAround } from '../../apps/web/components/slide-editor/frame-geometry.ts';
import { cropRect } from '../../packages/templates/versions/1.4.4/framing.ts';
import { portraitCrop, slotGrid } from '../../packages/templates/versions/1.4.4/layouts.ts';

// Framing on the slide (owner 2026-12-03): the editor must crop exactly as the 1.4.4 deck does. Synthetic geometry only.
const natural = [1280, 720] as const;
const subject = { face: [430, 180, 140, 300] as const, eyes: [[470, 290], [530, 290]] as const };
const close = (actual: number, expected: number, epsilon = 1e-6) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} ≠ ${expected}`);

test('auto framing in a measured grid cell matches the deck for every grid size', () => {
  for (const count of [1, 4, 7, 13, 18]) {
    const cell = slotGrid(count).cells[0].portrait; const stageWidth = 960; const k = stageWidth / 1920;
    const photo = { x: cell[0] * k, y: cell[1] * k, w: cell[2] * k, h: cell[3] * k };
    const editor = resolveFrame(natural, null, subject, slotOfPhoto(photo, stageWidth));
    const deck = portraitCrop({ source: null, alt: '', natural, subject }, cell);
    assert.equal(editor.mode, 'auto'); close(editor.zoom, deck.zoom); close(editor.focal[0], deck.focal[0]); close(editor.focal[1], deck.focal[1]);
  }
});

test('a crop by hand wins; without a face the template default focus is used', () => {
  const slot = { width: 464, height: 499 };
  assert.deepEqual(resolveFrame(natural, { focal_x: 0.2, focal_y: 0.7, zoom: 2 }, subject, slot), { focal: [0.2, 0.7], zoom: 2, limits: [], mode: 'manual' });
  assert.deepEqual(resolveFrame(natural, null, null, slot), { focal: [0.5, 0.4], zoom: 1, limits: [], mode: 'default' });
  assert.equal(resolveFrame(natural, { focal_x: 0.5, focal_y: 0.5, zoom: 9 }, null, slot).zoom, 4);
});

test('the drawn picture is the template crop rectangle', () => {
  const aspect = 464 / 499; const crop = cropRect(natural, aspect, [0.3, 0.6], 2); const style = imageStyle(natural, aspect, [0.3, 0.6], 2);
  close(parseFloat(style.left), -crop.x / crop.w * 100, 1e-3); close(parseFloat(style.width), natural[0] / crop.w * 100, 1e-3);
});

test('dragging follows the pointer and stops at the picture edges', () => {
  const aspect = 464 / 499; const frame = { w: 232, h: 249.5 };
  const [x] = dragFocal(natural, aspect, [0.5, 0.5], 1, -50, 0, frame); assert.ok(x > 0.5, 'dragging left shows more of the right side');
  assert.deepEqual(dragFocal(natural, aspect, [0.5, 0.5], 1, -1e6, 1e6, frame).map(value => Math.round(value * 1000) / 1000), [1, 0.5]);
  // At zoom 1 a wide picture has no spare height: up–down stays centred.
  assert.equal(dragFocal(natural, aspect, [0.5, 0.5], 1, 0, 80, frame)[1], 0.5);
});

test('zooming keeps the point under the pointer and never goes past the whole picture', () => {
  const aspect = 464 / 499; const before = cropRect(natural, aspect, [0.4, 0.4], 1.5);
  const next = zoomAround(natural, aspect, [0.4, 0.4], 1.5, 2.5, [0.25, 0.75]); const after = cropRect(natural, aspect, next.focal, next.zoom);
  close(before.x + 0.25 * before.w, after.x + 0.25 * after.w, 1e-6); close(before.y + 0.75 * before.h, after.y + 0.75 * after.h, 1e-6);
  assert.equal(zoomAround(natural, aspect, [0.4, 0.4], 1.5, 0.2).zoom, 1);
  assert.equal(zoomAround(natural, aspect, [0.4, 0.4], 1.5, 12).zoom, 4);
  assert.deepEqual(toCrop([1.2, -0.3], 3.14159), { focal_x: 1, focal_y: 0, zoom: 3.14 });
});

test('video times read and print for people', () => {
  assert.equal(clock(12_400), '00:12.4'); assert.equal(clock(65_250), '01:05.3'); assert.equal(clock(0), '00:00.0');
  assert.equal(parseSecond('12.4'), 12_400); assert.equal(parseSecond('1:05.25'), 65_250); assert.equal(parseSecond(' 3 '), 3_000);
  for (const bad of ['', 'abc', '1:75', '12.3456', '-1', '1800']) assert.equal(parseSecond(bad), null, bad);
});

test('the taken frame is found by its moment in the same video only', () => {
  const frame = (asset: string, source: string, ms: number) => ({ asset_id: asset, source_asset_id: source, timestamp_ms: ms, width: 1280, height: 720, quality_flags: [] });
  const frames = [frame('a', 'v1', 12_000), frame('b', 'v1', 12_440), frame('c', 'v2', 12_400)];
  assert.equal(frameAt(frames, 'v1', 12_400)?.asset_id, 'b');
  assert.equal(frameAt(frames, 'v1', 12_400, 20), null);
  assert.equal(frameAt(frames, 'v3', 12_400), null);
});

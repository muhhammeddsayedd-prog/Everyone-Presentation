import assert from 'node:assert/strict';
import test from 'node:test';
import { cropFromSubject, cropRectOf, FRAMING_PRESETS, framingFromSubject, isFramingPreset, PORTRAIT_SLOT_ASPECT, PORTRAIT_SLOT_HEIGHT } from '../../packages/domain/src/framing-presets.ts';
import { parsePortraitCrop } from '../../packages/domain/src/candidates.ts';
import { autoFraming, cropRect, FRAMING } from '../../packages/templates/versions/1.4.5/framing.ts';

// Cycle 14 shared preset contract (framing ↔ picture agents). Synthetic geometry only.
const near = (actual: number, expected: number, tolerance: number, label: string) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} not within ${tolerance} of ${expected}`);
const SUBJECTS = [
  { natural: [1080, 1920], face: [416, 112, 90, 195], eyes: [[437, 183], [475, 182]] },
  { natural: [1280, 720], face: [430, 180, 140, 300], eyes: [[470, 290], [530, 290]] },
  { natural: [1920, 1080], face: [450, 120, 60, 110], eyes: null },
  { natural: [800, 480], face: [460, 90, 70, 130], eyes: [[480, 140], [510, 141]] },
  { natural: [3000, 4000], face: [20, 30, 120, 90], eyes: [[50, 60], [100, 60]] },
] as const;

test('presets are the agreed contract; head_and_shoulders is the template automatic framing', () => {
  assert.deepEqual({ ...FRAMING_PRESETS.head_to_chest }, { face_height: 0.26, eye_line: 0.30, max_upscale: 3 });
  assert.deepEqual({ ...FRAMING_PRESETS.head_and_shoulders }, { face_height: FRAMING.faceHeight, eye_line: FRAMING.eyeLine, max_upscale: FRAMING.maxUpscale });
  assert.ok(Object.isFrozen(FRAMING_PRESETS) && Object.isFrozen(FRAMING_PRESETS.head_to_chest));
  assert.ok(isFramingPreset('head_to_chest') && isFramingPreset('head_and_shoulders') && !isFramingPreset('auto') && !isFramingPreset('toString'));
  near(PORTRAIT_SLOT_ASPECT, 464 / 499, 1e-12, 'slot aspect'); assert.equal(PORTRAIT_SLOT_HEIGHT, 499);
});

test('head_and_shoulders gives exactly what template 1.4.5 autoFraming gives (when the zoom is within 1–4)', () => {
  for (const subject of SUBJECTS) {
    const deck = autoFraming(subject.natural, PORTRAIT_SLOT_ASPECT, PORTRAIT_SLOT_HEIGHT, { face: subject.face, eyes: subject.eyes });
    if (deck.zoom > 4) continue;
    const ours = framingFromSubject(FRAMING_PRESETS.head_and_shoulders, subject.face, subject.eyes, subject.natural[0], subject.natural[1]);
    assert.deepEqual(ours.crop, { focal_x: deck.focal[0], focal_y: deck.focal[1], zoom: deck.zoom }, JSON.stringify(subject));
    assert.deepEqual(ours.limits, deck.limits);
  }
});

test('head_to_chest puts the face at 26% of the frame height and the eye line 30% from the top', () => {
  const subject = { natural: [1080, 1920], face: [440, 200, 90, 100], eyes: [[460, 240], [500, 240]] } as const; const [W, H] = subject.natural;
  const crop = cropFromSubject(FRAMING_PRESETS.head_to_chest, subject.face, subject.eyes, W, H);
  const rect = cropRect(subject.natural, PORTRAIT_SLOT_ASPECT, [crop.focal_x, crop.focal_y], crop.zoom);
  near(subject.face[3] / 1000 * H / rect.h, 0.26, 0.001, 'face share');
  const eyeY = (subject.eyes[0][1] + subject.eyes[1][1]) / 2000 * H;
  near((eyeY - rect.y) / rect.h, 0.30, 0.001, 'eye line');
  const eyeX = (subject.eyes[0][0] + subject.eyes[1][0]) / 2000 * W;
  near((eyeX - rect.x) / rect.w, 0.5, 0.001, 'eyes centred');
  // Head to chest shows more than head and shoulders: a wider crop, so a smaller zoom.
  const shoulders = cropFromSubject(FRAMING_PRESETS.head_and_shoulders, subject.face, subject.eyes, W, H);
  assert.ok(crop.zoom < shoulders.zoom, `${crop.zoom} < ${shoulders.zoom}`);
  assert.deepEqual(framingFromSubject(FRAMING_PRESETS.head_to_chest, subject.face, subject.eyes, W, H).limits, []);
});

test('every result is a valid stored portrait_crop, whatever the face', () => {
  const faces = [[0, 0, 1, 1], [999, 999, 1, 1], [0, 0, 1000, 1000], [500, 500, 500, 500], [10, 900, 5, 3]] as const;
  for (const name of ['head_to_chest', 'head_and_shoulders'] as const) for (const natural of [[1, 1], [64, 4096], [4096, 64], [800, 480]] as const)
    for (const face of faces) for (const eyes of [null, [[0, 0], [1000, 1000]]] as const) {
      const crop = cropFromSubject(FRAMING_PRESETS[name], face, eyes, natural[0], natural[1]);
      assert.deepEqual(parsePortraitCrop(crop), crop);
      assert.ok(crop.zoom >= 1 && crop.zoom <= 4 && crop.focal_x >= 0 && crop.focal_x <= 1 && crop.focal_y >= 0 && crop.focal_y <= 1);
    }
});

test('limits are named honestly: a tiny face in a small picture, a close face, a face at the edge', () => {
  const p = FRAMING_PRESETS.head_to_chest;
  assert.ok(framingFromSubject(p, [480, 300, 20, 30], null, 640, 360).limits.includes('low_resolution'));
  assert.ok(framingFromSubject(p, [100, 50, 800, 900], null, 1000, 1000).limits.includes('close'));
  assert.ok(framingFromSubject(p, [0, 0, 60, 60], [[10, 20], [40, 20]], 3000, 4000).limits.includes('edge'));
  // A tiny face in a huge picture stops at 4× instead of producing a crop the database refuses.
  const tiny = framingFromSubject(p, [500, 500, 5, 5], null, 4000, 4000);
  assert.equal(tiny.crop.zoom, 4);
});

test('bad input is refused, never guessed', () => {
  assert.throws(() => cropFromSubject(FRAMING_PRESETS.head_to_chest, [0, 0, 10, 10], null, 0, 100), /FRAMING_INPUT_INVALID/u);
  assert.throws(() => cropFromSubject(FRAMING_PRESETS.head_to_chest, [0, 0, Number.NaN, 10], null, 100, 100), /FRAMING_INPUT_INVALID/u);
  assert.throws(() => cropFromSubject(FRAMING_PRESETS.head_to_chest, [0, 0, 10, 10], null, 100, 100, 0), /FRAMING_INPUT_INVALID/u);
});

test('cropRectOf is the template cropRect (contact sheets draw the slide crop)', () => {
  for (const natural of [[1080, 1920], [1280, 720], [800, 480]] as const) for (const crop of [{ focal_x: 0.5, focal_y: 0.4, zoom: 1 }, { focal_x: 0.2, focal_y: 0.9, zoom: 2.5 }, { focal_x: 1, focal_y: 0, zoom: 4 }]) {
    const ours = cropRectOf(natural, PORTRAIT_SLOT_ASPECT, crop); const theirs = cropRect(natural, PORTRAIT_SLOT_ASPECT, [crop.focal_x, crop.focal_y], crop.zoom);
    for (const key of ['x', 'y', 'w', 'h'] as const) near(ours[key], theirs[key], 1e-9, key);
  }
  const fallback = cropRectOf([1280, 720], 0.8, null); const deck = cropRect([1280, 720], 0.8, [0.5, 0.4], 1);
  for (const key of ['x', 'y', 'w', 'h'] as const) near(fallback[key], deck[key], 1e-9, key);
});

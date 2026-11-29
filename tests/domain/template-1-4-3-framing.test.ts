import assert from 'node:assert/strict';
import test from 'node:test';
import { autoFraming, coverSize, cropRect, FRAMING, type Subject } from '../../packages/templates/versions/1.4.3/framing.ts';
import { composeCastingDeck } from '../../packages/templates/versions/1.4.3/compose-casting.ts';
import { renderPageMarkup } from '../../packages/templates/versions/1.4.3/html.ts';
import type { Deck, ImageElement } from '../../packages/templates/versions/1.4.3/deck.ts';
import { parsePresentationContext } from '../../packages/domain/src/presentation-context.ts';
import { manifestFromSnapshot, parsePresentationManifest, parseRenderSnapshot, reviewFromRenderSnapshot } from '../../packages/domain/src/presentation.ts';
import type { PresentationPortrait, WorkspaceReview } from '../../packages/domain/src/review-types.ts';
import { agencyTemplate, framedTemplate, referenceReview, refId } from '../fixtures/reference-review.ts';
import { referenceSnapshot } from '../fixtures/reference-snapshot.ts';

// Template 1.4.3 = 1.4.2 with every portrait framed to the same face size and eye line. Synthetic data only.
const SLOT_ASPECT = 464 / 499; const SLOT_HEIGHT = 499;
const FACE: Subject = { face: [416, 112, 90, 195], eyes: [[437, 183], [475, 182]] };
const near = (actual: number, expected: number, tolerance: number, label: string) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} not within ${tolerance} of ${expected}`);

test('cropRect at zoom 1 is the plain cover crop placed like object-position; zoom 2 halves it; it never leaves the image', () => {
  for (const [natural, aspect] of [[[1080, 1920], SLOT_ASPECT], [[800, 480], SLOT_ASPECT], [[1200, 1600], 16 / 9]] as const) {
    const [W, H] = natural; const cover = coverSize(natural, aspect);
    assert.ok(Math.abs(cover.w / cover.h - aspect) < 1e-9 && cover.w <= W + 1e-9 && cover.h <= H + 1e-9 && (Math.abs(cover.w - W) < 1e-9 || Math.abs(cover.h - H) < 1e-9));
    for (const focal of [[0.5, 0.4], [0.2, 0.7]] as const) {
      const crop = cropRect(natural, aspect, focal, 1);
      near(crop.w, cover.w, 1e-9, 'width'); near(crop.h, cover.h, 1e-9, 'height');
      near(crop.x, (W - cover.w) * focal[0], 1e-9, 'left'); near(crop.y, (H - cover.h) * focal[1], 1e-9, 'top');
      const zoomed = cropRect(natural, aspect, focal, 2);
      near(zoomed.w, cover.w / 2, 1e-9, 'zoom width'); near(zoomed.h, cover.h / 2, 1e-9, 'zoom height');
    }
    for (const fx of [0, 1]) for (const fy of [0, 1]) for (const zoom of [1, 1.7, 4]) {
      const crop = cropRect(natural, aspect, [fx, fy], zoom);
      assert.ok(crop.x >= -1e-9 && crop.y >= -1e-9 && crop.x + crop.w <= W + 1e-9 && crop.y + crop.h <= H + 1e-9, `crop leaves the image at ${fx},${fy} zoom ${zoom}`);
    }
  }
  assert.throws(() => cropRect([0, 100], 1), /FRAMING_INPUT_INVALID/u);
});

test('autoFraming meets the house standard (face 0.34, eye line 0.32) and names the limits it cannot meet', () => {
  const natural = [800, 480] as const; const result = autoFraming(natural, SLOT_ASPECT, SLOT_HEIGHT, FACE);
  assert.deepEqual(result.limits, []); assert.ok(result.zoom > 1);
  const crop = cropRect(natural, SLOT_ASPECT, result.focal, result.zoom);
  const faceHeight = FACE.face[3] / 1000 * natural[1]; const eyeY = (FACE.eyes![0][1] + FACE.eyes![1][1]) / 2000 * natural[1];
  near(faceHeight / crop.h, FRAMING.faceHeight, 0.01, 'face height share');
  near((eyeY - crop.y) / crop.h, FRAMING.eyeLine, 0.01, 'eye line');
  // The person fills the picture: the crop cannot zoom out further than the whole frame.
  const close = autoFraming(natural, SLOT_ASPECT, SLOT_HEIGHT, { face: [0, 0, 1000, 1000], eyes: null });
  assert.ok(close.limits.includes('close')); assert.equal(close.zoom, 1);
  // Eyes at the very top: the crop cannot move above the picture.
  const edge = autoFraming(natural, SLOT_ASPECT, SLOT_HEIGHT, { face: [450, 0, 100, 200], eyes: [[470, 0], [530, 0]] });
  assert.ok(edge.limits.includes('edge'));
});

/** Three single-person roles with pinned frame portraits; `framing` patches each person's snapshot portrait. */
function framedReview(framing: Partial<PresentationPortrait>[]): WorkspaceReview {
  const review = referenceReview(framing.map((_item, n) => ({ name: `Role ${n + 1}`, slots: [[{ position: 'main' as const, portrait: 'frame' as const, name: `Synthetic Person ${n + 1}` }]] })), { template: framedTemplate });
  review.presentation!.slides.forEach((slide, n) => { slide.portrait = { ...slide.portrait!, ...framing[n] }; });
  return review;
}
const portraitElement = (deck: Deck, person: number) => {
  for (const page of deck.pages) for (const element of page.elements) if (element.kind === 'image' && element.role === 'frame' && element.alt === `Synthetic Person ${person}, presentation picture`) return { page: page.index, element: element as ImageElement };
  throw new Error(`portrait of person ${person} not drawn`);
};

test('a 1.4.3 deck draws auto portraits with the house framing, manual ones with their zoom, pending ones at the snapshot focus', () => {
  const review = framedReview([
    { width: 800, height: 480, framing: 'auto', subject: { face: [...FACE.face], eyes: [[...FACE.eyes![0]], [...FACE.eyes![1]]] } },
    { framing: 'manual', zoom: 1500, focal: [300, 200] },
    { framing: 'pending', focal: [500, 400] },
  ]);
  const deck = composeCastingDeck(review);
  const auto = portraitElement(deck, 1).element; const expected = autoFraming([800, 480], auto.box[2] / auto.box[3], auto.box[3], FACE);
  assert.ok(auto.zoom !== undefined && auto.zoom > 1); assert.deepEqual(auto.focal, expected.focal); assert.equal(auto.zoom, expected.zoom); assert.deepEqual(auto.natural, [800, 480]);
  const manual = portraitElement(deck, 2).element; assert.equal(manual.zoom, 1.5); assert.deepEqual(manual.focal, [0.3, 0.2]);
  const pending = portraitElement(deck, 3).element; assert.equal(pending.zoom, undefined); assert.deepEqual(pending.focal, [0.5, 0.4]);

  // HTML draws a zoomed crop as the exact source rectangle; an unzoomed one keeps object-fit/object-position.
  const { page } = portraitElement(deck, 1); const id = refId(5001);
  const html = renderPageMarkup(deck, page, { imageSources: { [id]: 'data:image/jpeg;base64,AAAA' } });
  const match = /<img src="data:image\/jpeg;base64,AAAA" alt="Synthetic Person 1, presentation picture" style="position:absolute;left:(-?[\d.]+)%;top:(-?[\d.]+)%;width:([\d.]+)%;height:([\d.]+)%">/u.exec(html);
  assert.ok(match, 'zoomed portrait drawn as a positioned source rectangle');
  const crop = cropRect([800, 480], auto.box[2] / auto.box[3], auto.focal!, auto.zoom);
  near(Number(match[1]), -crop.x / crop.w * 100, 0.01, 'left'); near(Number(match[2]), -crop.y / crop.h * 100, 0.01, 'top');
  near(Number(match[3]), 800 / crop.w * 100, 0.01, 'width'); near(Number(match[4]), 480 / crop.h * 100, 0.01, 'height');
  const pendingPage = portraitElement(deck, 3).page; const pendingHtml = renderPageMarkup(deck, pendingPage, { imageSources: { [refId(5003)]: 'data:image/jpeg;base64,AAAA' } });
  assert.match(pendingHtml, /alt="Synthetic Person 3, presentation picture" style="object-fit:cover;object-position:50% 40[\d.]*%"/u);
});

const fail = (): never => { throw new Error('PRESENTATION_CONTEXT_INVALID'); };
const portrait = (extra: Record<string, unknown> = {}) => ({ asset_id: refId(5001), source: 'frame', width: 1080, height: 1920, sha256: 'a'.repeat(64), focal: [500, 400], ...extra });
const context = (item: Record<string, unknown>) => ({ cover_note: null, scenes: [], slides: [{ role_note: null, slot_note: null, picture_state: 'pinned', portrait: item }] });
const parse = (item: Record<string, unknown>, version: string) => parsePresentationContext(context(item), 1, fail, version);

test('the presentation context accepts 1.4.3 portrait framing in each mode and nowhere else', () => {
  const subject = { face: [416, 112, 90, 195], eyes: [[437, 183], [475, 182]] };
  for (const item of [portrait({ framing: 'manual', zoom: 1500 }), portrait({ framing: 'manual', zoom: 1000 }), portrait({ framing: 'auto', subject }), portrait({ framing: 'auto', subject: { face: [0, 0, 1000, 1000], eyes: null } }),
    portrait({ framing: 'pending' }), portrait({ framing: 'no_face' })]) assert.deepEqual(parse(item, '1.4.3').slides[0].portrait, item);
  // 1.4.3 portraits always say how they are framed; zoom only with manual, subject only with auto.
  for (const item of [portrait(), portrait({ framing: 'centre' }), portrait({ framing: 'manual' }), portrait({ framing: 'auto' }), portrait({ framing: 'auto', subject, zoom: 1500 }),
    portrait({ framing: 'pending', zoom: 1500 }), portrait({ framing: 'no_face', subject }), portrait({ framing: 'manual', zoom: 1500, subject }), portrait({ framing: 'pending', subject }),
    portrait({ framing: 'manual', zoom: 999 }), portrait({ framing: 'manual', zoom: 4001 }), portrait({ framing: 'manual', zoom: 1.5 }),
    portrait({ framing: 'auto', subject: { face: [0, 0, 0, 100], eyes: null } }), portrait({ framing: 'auto', subject: { face: [0, 0, 100, 0], eyes: null } }),
    portrait({ framing: 'auto', subject: { face: [0, 0, 100, 1001], eyes: null } }), portrait({ framing: 'auto', subject: { face: [0, 0, 100], eyes: null } }),
    portrait({ framing: 'auto', subject: { face: [0, 0, 100, 100], eyes: [[1, 2]] } }), portrait({ framing: 'auto', subject: { face: [0, 0, 100, 100], eyes: [[1, 2], [3, 2000]] } }),
    portrait({ framing: 'auto', subject: { face: [0, 0, 100, 100] } }), portrait({ framing: 'auto', subject: { face: [0, 0, 100, 100], eyes: null, extra: 1 } })])
    assert.throws(() => parse(item, '1.4.3'), /PRESENTATION_CONTEXT_INVALID/u, JSON.stringify(item));
  // Earlier templates keep rejecting every framing key.
  assert.doesNotThrow(() => parse(portrait(), '1.4.2'));
  for (const extra of [{ framing: 'pending' }, { framing: 'manual', zoom: 1500 }, { framing: 'auto', subject }, { zoom: 1500 }, { subject }])
    for (const version of ['1.4.0', '1.4.1', '1.4.2']) assert.throws(() => parse(portrait(extra), version), /PRESENTATION_CONTEXT_INVALID/u);
});

test('a frozen 1.4.3 snapshot keeps its portrait framing through the snapshot, manifest and render review', () => {
  const review = framedReview([
    { framing: 'auto', subject: { face: [400, 250, 200, 120], eyes: [[450, 300], [550, 300]] } },
    { framing: 'manual', zoom: 1500 },
    { framing: 'no_face' },
  ]);
  const { snapshot } = referenceSnapshot(review, 2);
  const parsed = parseRenderSnapshot(snapshot);
  assert.deepEqual(reviewFromRenderSnapshot(parsed).presentation!.slides.map(slide => slide.portrait!.framing), ['auto', 'manual', 'no_face']);
  assert.equal(reviewFromRenderSnapshot(parsed).presentation!.slides[1].portrait!.zoom, 1500);
  assert.doesNotThrow(() => parsePresentationManifest(structuredClone(manifestFromSnapshot(parsed))));
  // Without framing the 1.4.3 snapshot is refused; with framing under an earlier template it is refused too.
  const bare = structuredClone(snapshot); delete bare.presentation!.slides[2].portrait!.framing;
  assert.throws(() => parseRenderSnapshot(bare));
  const earlier = structuredClone(review); earlier.template = agencyTemplate;
  assert.throws(() => parseRenderSnapshot(referenceSnapshot(earlier, 2).snapshot));
  earlier.presentation!.slides.forEach(slide => { const { asset_id, source, width, height, sha256, focal } = slide.portrait!; slide.portrait = { asset_id, source, width, height, sha256, focal }; });
  assert.doesNotThrow(() => parseRenderSnapshot(referenceSnapshot(earlier, 2).snapshot));
});

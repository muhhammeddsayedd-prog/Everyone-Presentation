import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTargets, plusCell, type RawHit } from '../../apps/web/components/slide-editor/hit-map.ts';
import { referenceReview } from '../fixtures/reference-review.ts';

// Synthetic page measurements (stage pixels) for a slot slide with two people; synthetic review only.
const review = referenceReview([{ name: 'Mother', slots: [[{ position: 'main', name: 'A' }, { position: 'option', name: 'B' }]] }]);
const hits: RawHit[] = [
  { kind: 'text', field: 'presentation.subtitle', source: null, rect: { x: 10, y: 40, w: 200, h: 30 }, text: 'Mother.' },
  { kind: 'label', field: null, source: null, rect: { x: 300, y: 150, w: 230, h: 22 }, text: 'Main' },
  { kind: 'label', field: null, source: null, rect: { x: 540, y: 150, w: 230, h: 22 }, text: 'Option' },
  { kind: 'media', field: 'frame', source: 1, rect: { x: 300, y: 180, w: 230, h: 250 } },
  { kind: 'media', field: 'placeholder', source: 2, rect: { x: 540, y: 180, w: 230, h: 250 } },
  { kind: 'text', field: 'presentation.caption_name', source: 1, rect: { x: 300, y: 440, w: 230, h: 22 }, text: 'A' },
  { kind: 'text', field: 'presentation.caption_details', source: 1, rect: { x: 300, y: 462, w: 230, h: 18 }, text: '30 | 170 cm' },
  { kind: 'text', field: 'presentation.caption_name', source: 2, rect: { x: 540, y: 440, w: 230, h: 22 }, text: 'B' },
  { kind: 'media', field: 'logo', source: null, rect: { x: 900, y: 20, w: 50, h: 20 }, text: 'Client logo' },
];

test('groups each picture with its caption lines and the label drawn above it', () => {
  const targets = buildTargets(hits, review.slides);
  assert.equal(targets.people.length, 2);
  const [first, second] = targets.people;
  assert.equal(first.source, 1); assert.equal(first.slide.fields.name_or_id, 'A');
  assert.deepEqual(first.card, { x: 300, y: 150, w: 230, h: 330 });
  assert.deepEqual(first.label, { x: 300, y: 150, w: 230, h: 22 });
  assert.equal(second.details, null, 'a missing caption line stays missing');
  assert.deepEqual(targets.fields.map(field => field.field), ['presentation.subtitle']);
  assert.equal(targets.logos.length, 1);
  assert.deepEqual(targets.clientLogo, { x: 900, y: 20, w: 50, h: 20 });
  assert.equal(targets.agencyLogo, null, 'no agency logo drawn, so none is pointed at');
});

test('the agency and client logos are told apart by their alt text', () => {
  const targets = buildTargets([
    { kind: 'media', field: 'logo', source: null, rect: { x: 40, y: 900, w: 200, h: 100 }, text: 'Agency logo' },
    { kind: 'media', field: 'logo', source: null, rect: { x: 1500, y: 900, w: 200, h: 100 }, text: 'Client logo' }], review.slides);
  assert.equal(targets.agencyLogo?.x, 40); assert.equal(targets.clientLogo?.x, 1500); assert.equal(targets.logos.length, 2);
});

test('a picture whose source is not on the review is ignored, never invented', () => {
  const targets = buildTargets([...hits, { kind: 'media', field: 'frame', source: 99, rect: { x: 0, y: 0, w: 10, h: 10 } }], review.slides);
  assert.equal(targets.people.length, 2);
});

test('the "+" card goes after the last card when it fits, otherwise nowhere', () => {
  const targets = buildTargets(hits, review.slides);
  assert.equal(plusCell(targets.people, 850), null, 'less than a third of a card left on an 850 px stage');
  const narrow = plusCell(targets.people, 1000)!; assert.ok(narrow.w < 230 && narrow.w >= 230 / 3, 'a narrower + card in the remaining room');
  assert.deepEqual(plusCell(targets.people, 1400), { x: 540 + 230 + 6 * 1400 / 1920, y: 150, w: 230, h: 330 });
  assert.equal(plusCell([], 1400), null);
});

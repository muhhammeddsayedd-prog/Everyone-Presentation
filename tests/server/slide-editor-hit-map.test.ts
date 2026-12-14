import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTargets, gridGeometryOf, nextCellPlan, type PersonTarget, type RawHit } from '../../apps/web/components/slide-editor/hit-map.ts';
import { GRID_PAGE_CAPACITY, slotGrid } from '../../packages/templates/versions/1.4.4/layouts.ts';
import { GRID_PAGE_CAPACITY as FIXED_CAPACITY, slotGrid as fixedGrid } from '../../packages/templates/versions/1.4.6/layouts.ts';
import { GRID_PAGE_CAPACITY as FINAL_LABELS_CAPACITY, slotGrid as finalLabelsGrid } from '../../packages/templates/versions/1.4.7/layouts.ts';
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

test('a silhouette drawn for a person marks them as having no picture', () => {
  const targets = buildTargets(hits, review.slides);
  assert.deepEqual(targets.people.map(person => person.placeholder), [false, true]);
});

// Owner sketch 2026-12-03: the "+" sits where the next person goes and previews the template's own count + 1 grid.
const STAGE = { width: 1280, height: 720 }; const K = STAGE.width / 1920;
const drawn = (count: number): PersonTarget[] => slotGrid(count).cells.map((cell, n) => {
  const [x, y, w, h] = cell.portrait.map(value => value * K);
  return { source: n + 1, slide: review.slides[0], card: { x, y, w, h }, photo: { x, y, w, h }, name: null, details: null, label: null };
});
test('Add person plan: the ghost is exactly the next grid cell and every card moves to its count + 1 place', () => {
  for (let count = 1; count < GRID_PAGE_CAPACITY; count += 1) {
    const plan = nextCellPlan(drawn(count), STAGE)!; const next = slotGrid(count + 1);
    const [x, y, w, h] = next.cells[count].portrait.map(value => value * K);
    assert.deepEqual(plan.ghost, { x, y, w, h }, `ghost for ${count}`);
    assert.equal(plan.moves.length, count);
    plan.moves.forEach((move, n) => assert.equal(move.w, next.cells[n].portrait[2] * K, `same size for everyone at ${count}`));
    assert.ok(plan.circle.x > 0 && plan.circle.x < STAGE.width && plan.circle.y > 0 && plan.circle.y < STAGE.height, `circle inside the slide at ${count}`);
    assert.equal(plan.newRow, count === 6 || count === 12, `new row only when a row is full (${count})`);
  }
});
test('Add person plan: same row → circle on the right edge of the last picture; full row → under the cast zone', () => {
  const three = drawn(3); const plan = nextCellPlan(three, STAGE)!; const last = three[2].photo!;
  assert.deepEqual(plan.circle, { x: last.x + last.w, y: last.y + last.h / 2 });
  const six = nextCellPlan(drawn(6), STAGE)!;
  assert.ok(six.circle.y > 1022 * K, 'below the cast zone, above the page edge');
  assert.equal(six.circle.x, six.ghost!.x + six.ghost!.w / 2, 'under where the new row starts its next card');
});
test('Add person plan: a full page (18) or a non-grid template has no reflow preview; no people, no plan', () => {
  const full = nextCellPlan(drawn(18), STAGE)!; assert.equal(full.ghost, null); assert.equal(full.full, true);
  const older = nextCellPlan(drawn(2), STAGE, false)!; assert.equal(older.ghost, null); assert.equal(older.full, false);
  assert.equal(nextCellPlan([], STAGE), null);
});

test('1.4.6 (work package E): the "+" previews the fixed-gap grid, twelve a page, a second row from the fifth person', () => {
  assert.equal(gridGeometryOf('1.4.6'), '1.4.6'); assert.equal(gridGeometryOf('1.4.5'), '1.4.4'); assert.equal(gridGeometryOf('1.4.3'), false);
  const drawnFixed = (count: number): PersonTarget[] => fixedGrid(count).cells.map((cell, n) => {
    const [x, y, w, h] = cell.portrait.map(value => value * K);
    return { source: n + 1, slide: review.slides[0], card: { x, y, w, h }, photo: { x, y, w, h }, name: null, details: null, label: null };
  });
  for (let count = 1; count < FIXED_CAPACITY; count += 1) {
    const plan = nextCellPlan(drawnFixed(count), STAGE, '1.4.6')!; const [x, y, w, h] = fixedGrid(count + 1).cells[count].portrait.map(value => value * K);
    assert.deepEqual(plan.ghost, { x, y, w, h }, `ghost for ${count}`); assert.equal(plan.newRow, count === 4, `new row (${count})`);
  }
  const full = nextCellPlan(drawnFixed(12), STAGE, '1.4.6')!; assert.equal(full.ghost, null); assert.equal(full.full, true);
});

test('1.4.7 (owner 2026-12-10): the "+" previews the lane grid, larger unlabelled cards outside Final, labelled cards in Final', () => {
  for (const lane of ['shortlist', 'selection', null, undefined]) assert.equal(gridGeometryOf('1.4.7', lane), '1.4.7', String(lane));
  assert.equal(gridGeometryOf('1.4.7', 'final'), '1.4.7-final'); assert.equal(gridGeometryOf('1.4.6', 'final'), '1.4.6');
  for (const labels of [false, true]) {
    const geometry = labels ? '1.4.7-final' : '1.4.7';
    const drawnGrid = (count: number): PersonTarget[] => finalLabelsGrid(count, { labels }).cells.map((cell, n) => {
      const [x, y, w, h] = cell.portrait.map(value => value * K);
      return { source: n + 1, slide: review.slides[0], card: { x, y, w, h }, photo: { x, y, w, h }, name: null, details: null, label: null };
    });
    for (let count = 1; count < FINAL_LABELS_CAPACITY; count += 1) {
      const plan = nextCellPlan(drawnGrid(count), STAGE, geometry)!; const next = finalLabelsGrid(count + 1, { labels });
      const [x, y, w, h] = next.cells[count].portrait.map(value => value * K);
      assert.deepEqual(plan.ghost, { x, y, w, h }, `ghost for ${count} (labels ${labels})`); assert.equal(plan.newRow, count === 4, `new row (${count})`);
      assert.deepEqual(plan.moves, next.cells.slice(0, count).map(cell => { const [mx, my, mw, mh] = cell.portrait.map(value => value * K); return { x: mx, y: my, w: mw, h: mh }; }));
    }
    const full = nextCellPlan(drawnGrid(12), STAGE, geometry)!; assert.equal(full.ghost, null); assert.equal(full.full, true);
  }
  // Without labels the previewed card is the larger one.
  assert.ok(nextCellPlan([], STAGE, '1.4.7') === null);
  assert.ok(finalLabelsGrid(2, { labels: false }).cells[1].portrait[3] > finalLabelsGrid(2, { labels: true }).cells[1].portrait[3]);
});

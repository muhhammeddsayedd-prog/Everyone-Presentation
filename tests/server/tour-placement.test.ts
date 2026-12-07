import assert from 'node:assert/strict';
import test from 'node:test';
import { EDGE, GAP, NARROW, insideView, placeTourCard, type Box, type Size } from '../../apps/web/components/onboarding/tour-placement.ts';
import { TOURS } from '../../apps/web/components/onboarding/tours.ts';

// Package A, item 1: a tutorial card is always whole inside the window, 16px from every edge.
const VIEWS: Size[] = [360, 768, 1280, 1920].flatMap(width => [700, 900, 1200].map(height => ({ width, height })));
// The card as CSS sizes it: 340px (400px centred), never wider than the window less 32px; its height depends on the text.
const cardFor = (view: Size, centred: boolean, height: number): Size => ({ width: view.width < NARROW ? view.width - 2 * EDGE : Math.min(centred ? 400 : 340, view.width - 2 * EDGE), height: Math.min(height, view.height - 2 * EDGE) });

/** Landmarks across the window: small buttons in every corner, full-height strips (slide strip, people panel), the
 * slide canvas, wide bars, and boxes larger than the window. */
function landmarks(view: Size): Box[] {
  const boxes: Box[] = [];
  for (const width of [32, 160, view.width * .5, view.width - 40, view.width + 200])
    for (const height of [32, 120, view.height * .6, view.height - 60, view.height + 300])
      for (const fx of [0, .25, .5, .75, 1]) for (const fy of [0, .25, .5, .75, 1])
        boxes.push({ left: (view.width - width) * fx, top: (view.height - height) * fy, width, height });
  return boxes;
}

test('the card stays whole inside the window for every landmark, at 360, 768, 1280 and 1920px wide', () => {
  let checked = 0;
  for (const view of VIEWS) for (const cardHeight of [180, 260, 420]) for (const target of [null, ...landmarks(view)]) {
    const card = cardFor(view, target === null, cardHeight);
    const place = placeTourCard(target, card, view);
    const box = { top: place.top, left: place.left, width: card.width, height: card.height };
    assert.ok(insideView(box, view, EDGE), `${view.width}×${view.height} ${JSON.stringify(target)} → ${JSON.stringify(place)} (${card.width}×${card.height})`);
    checked++;
  }
  assert.ok(checked > 5000);
});

test('a card that fits beside its landmark never covers it', () => {
  const view = { width: 1280, height: 800 }; const card = { width: 340, height: 220 };
  // The slide strip: full height on the left. It used to push the card above the window top.
  const strip = { left: 16, top: 120, width: 230, height: 660 };
  const place = placeTourCard(strip, card, view);
  assert.equal(place.side, 'right'); assert.equal(place.left, strip.left + strip.width + GAP);
  // A top-bar button: the card goes below it.
  const button = { left: 1100, top: 12, width: 120, height: 40 };
  const below = placeTourCard(button, card, view);
  assert.equal(below.side, 'below'); assert.equal(below.top, button.top + button.height + GAP);
  // A button at the bottom edge: the card flips above.
  assert.equal(placeTourCard({ left: 600, top: 740, width: 80, height: 40 }, card, view).side, 'above');
});

test('a missing landmark centres the card; on a phone the card is a sheet away from the landmark', () => {
  const view = { width: 1280, height: 800 }; const card = { width: 400, height: 240 };
  assert.deepEqual(placeTourCard(null, card, view), { left: 440, top: 280, side: 'centre' });
  const phone = { width: 360, height: 700 }; const sheet = { width: 328, height: 260 };
  assert.equal(placeTourCard({ left: 0, top: 500, width: 360, height: 120 }, sheet, phone).side, 'sheet-top');
  assert.equal(placeTourCard({ left: 0, top: 60, width: 360, height: 120 }, sheet, phone).side, 'sheet-bottom');
  assert.equal(placeTourCard({ left: 0, top: 60, width: 360, height: 120 }, sheet, phone).top, 700 - 260 - EDGE);
});

test('every tutorial step has copy and either a landmark selector or a centred card', () => {
  const steps = Object.values(TOURS).flatMap(tour => tour.steps);
  assert.ok(steps.length > 0);
  for (const step of steps) {
    assert.ok(step.title && step.body, `a step without copy: ${JSON.stringify(step)}`);
    if (step.target !== undefined) assert.ok(step.target.trim().length > 0, `an empty landmark selector on "${step.title}"`);
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { computeFloating, parsePlacement } from '../../apps/web/components/ui/floating-position.ts';

// Package H: collision-aware placement used by Floating (menus, popovers, tour cards) and the breakpoint tokens.
const viewport = { width: 390, height: 844 };
const button = (left: number, top: number, width = 40, height = 40) => ({ left, top, width, height });

test('a floating element sits on its preferred side when it fits', () => {
  const placed = computeFloating(button(20, 100), { width: 200, height: 160 }, viewport, { placement: 'bottom-start', offset: 6, padding: 8 });
  assert.deepEqual([placed.side, placed.left, placed.top], ['bottom', 20, 146]);
});

test('it flips to the opposite side when the preferred side has less room', () => {
  const placed = computeFloating(button(20, 780), { width: 200, height: 300 }, viewport, { placement: 'bottom-start' });
  assert.equal(placed.side, 'top');
  assert.ok(placed.top >= 8 && placed.top + 300 <= 780, 'placed above the anchor');
});

test('it shifts along the edge to stay inside the window', () => {
  // A menu aligned to the start of a button at the right edge would leave the window.
  const placed = computeFloating(button(350, 100), { width: 240, height: 120 }, viewport, { placement: 'bottom-start', padding: 8 });
  assert.equal(placed.left, 390 - 8 - 240);
  const left = computeFloating(button(0, 100), { width: 240, height: 120 }, viewport, { placement: 'bottom-end', padding: 8 });
  assert.equal(left.left, 8);
});

test('when neither side has room it caps the height so the content scrolls inside the window', () => {
  const placed = computeFloating(button(20, 400), { width: 200, height: 2000 }, viewport, { placement: 'bottom-start', offset: 6, padding: 8 });
  assert.equal(placed.side, 'bottom');
  assert.equal(placed.maxHeight, 844 - 440 - 6 - 8);
  assert.ok(placed.top + placed.maxHeight <= 844 - 8);
});

test('a floating element wider than the window is capped to the window minus padding', () => {
  const placed = computeFloating(button(100, 100), { width: 600, height: 100 }, viewport, { placement: 'bottom' });
  assert.equal(placed.maxWidth, 390 - 16);
  assert.equal(placed.left, 8);
});

test('side placements flip left/right and centre vertically', () => {
  const placed = computeFloating(button(360, 400, 20, 20), { width: 120, height: 60 }, viewport, { placement: 'right' });
  assert.equal(placed.side, 'left');
  assert.equal(placed.top, 400 + 10 - 30);
});

test('right-to-left swaps start/end and left/right', () => {
  assert.deepEqual(parsePlacement('bottom-start', 'rtl'), { side: 'bottom', align: 'end' });
  assert.deepEqual(parsePlacement('right', 'rtl'), { side: 'left', align: 'center' });
  const placed = computeFloating(button(300, 100, 80, 40), { width: 150, height: 100 }, viewport, { placement: 'bottom-start', dir: 'rtl' });
  assert.equal(placed.left, 300 + 80 - 150, 'start aligns to the right edge of the anchor');
});

test('breakpoint tokens: phone < 600 ≤ tablet < 1024 ≤ laptop < 1440 ≤ desktop', async () => {
  const { breakpointFor, BREAKPOINTS, MEDIA } = await import('../../apps/web/components/ui/breakpoints.ts');
  assert.deepEqual([360, 599, 600, 1023, 1024, 1439, 1440, 2560].map(breakpointFor), ['phone', 'phone', 'tablet', 'tablet', 'laptop', 'laptop', 'desktop', 'desktop']);
  assert.deepEqual(BREAKPOINTS, { tablet: 600, laptop: 1024, desktop: 1440 });
  assert.equal(MEDIA.phone, '(width < 600px)');
});

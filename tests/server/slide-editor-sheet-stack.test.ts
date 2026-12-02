import assert from 'node:assert/strict';
import test from 'node:test';
import { createSheetStack, SHEET_STEP_PX, sheetDepth, sheetExtraWidth } from '../../apps/web/components/slide-editor/sheet-stack.ts';

test('sheets open in front, raise to the front and close without reordering the rest', () => {
  const stack = createSheetStack(); let changes = 0; const stop = stack.subscribe(() => { changes += 1; });
  stack.register('people'); stack.register('profile'); stack.register('manual');
  assert.deepEqual(stack.snapshot(), ['people', 'profile', 'manual']);
  assert.equal(sheetDepth(stack.snapshot(), 'manual'), 0);
  assert.equal(sheetDepth(stack.snapshot(), 'people'), 2);
  stack.raise('people');
  assert.deepEqual(stack.snapshot(), ['profile', 'manual', 'people']);
  stack.raise('people'); // already in front: no change, no notification
  assert.equal(changes, 4);
  stack.unregister('manual');
  assert.deepEqual(stack.snapshot(), ['profile', 'people']);
  stack.register('people'); // registering twice keeps one entry
  assert.deepEqual(stack.snapshot(), ['profile', 'people']);
  stack.raise('missing');
  assert.equal(changes, 5);
  stop(); stack.unregister('people'); assert.equal(changes, 5);
});

test('each sheet behind is one step wider; an unknown sheet counts as in front', () => {
  assert.equal(sheetExtraWidth(0), 0);
  assert.equal(sheetExtraWidth(2), 2 * SHEET_STEP_PX);
  assert.equal(sheetExtraWidth(-1), 0);
  assert.equal(sheetDepth(['a'], 'b'), 0);
});

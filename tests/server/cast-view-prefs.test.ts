import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_COLUMNS, DEFAULT_DENSITY, DENSITIES, GRID_CHOICES, parseGridColumns, parseListDensity } from '../../apps/web/components/library/cast-view-prefs.ts';

test('grid columns: auto or 2–8, saved as text; anything else falls back to auto', () => {
  assert.equal(parseGridColumns('auto'), 'auto');
  for (const value of [2, 3, 4, 5, 6, 7, 8]) { assert.equal(parseGridColumns(String(value)), value); assert.equal(parseGridColumns(value), value); }
  for (const junk of [null, undefined, '', '1', '9', '3.5', 3.5, 0, -2, 'AUTO', ' 3', '{"x":1}', {}]) assert.equal(parseGridColumns(junk), DEFAULT_COLUMNS);
  assert.deepEqual(GRID_CHOICES, ['auto', 2, 3, 4, 5, 6, 7, 8]);
});

test('list density: 1–5; anything else falls back to the default row (2)', () => {
  for (const value of [1, 2, 3, 4, 5]) { assert.equal(parseListDensity(String(value)), value); assert.equal(parseListDensity(value), value); }
  for (const junk of [null, undefined, '', '0', '6', '2.5', 2.5, 'cozy', [], {}]) assert.equal(parseListDensity(junk), DEFAULT_DENSITY);
  assert.equal(DEFAULT_DENSITY, 2);
  assert.deepEqual(DENSITIES.map(item => item.value), [1, 2, 3, 4, 5]);
});

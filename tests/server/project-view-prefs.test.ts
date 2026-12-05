import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_PROJECT_COLUMNS, DEFAULT_PROJECT_DENSITY, PROJECT_COLUMN_CHOICES, PROJECT_DENSITIES, parseProjectColumns, parseProjectDensity,
  parseProjectLayout } from '../../apps/web/components/projects/project-view-prefs.ts';

test('projects layout: grid or list; anything else is grid', () => {
  assert.equal(parseProjectLayout('list'), 'list');
  assert.equal(parseProjectLayout('grid'), 'grid');
  for (const junk of [null, undefined, '', 'LIST', 'table', 1, {}]) assert.equal(parseProjectLayout(junk), 'grid');
});

test('projects card size: auto or 2–6 folders across; anything else falls back to auto', () => {
  assert.equal(parseProjectColumns('auto'), 'auto');
  for (const value of [2, 3, 4, 5, 6]) { assert.equal(parseProjectColumns(String(value)), value); assert.equal(parseProjectColumns(value), value); }
  for (const junk of [null, undefined, '', '1', '7', '8', '2.5', 2.5, 0, 'Auto', ' 3', {}]) assert.equal(parseProjectColumns(junk), DEFAULT_PROJECT_COLUMNS);
  assert.deepEqual(PROJECT_COLUMN_CHOICES, ['auto', 2, 3, 4, 5, 6]);
});

test('projects row height: 1–4 (Compact, Cozy, Detailed, Large); anything else is Cozy', () => {
  for (const value of [1, 2, 3, 4]) { assert.equal(parseProjectDensity(String(value)), value); assert.equal(parseProjectDensity(value), value); }
  for (const junk of [null, undefined, '', '0', '5', '1.5', 'cozy', [], {}]) assert.equal(parseProjectDensity(junk), DEFAULT_PROJECT_DENSITY);
  assert.equal(DEFAULT_PROJECT_DENSITY, 2);
  assert.deepEqual(PROJECT_DENSITIES.map(item => item.name), ['Compact', 'Cozy', 'Detailed', 'Large']);
});

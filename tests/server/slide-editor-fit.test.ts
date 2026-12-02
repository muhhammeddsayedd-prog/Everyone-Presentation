import assert from 'node:assert/strict';
import test from 'node:test';
import { fitView, partitionByFit, rolesFitKey, type FitMap } from '../../apps/web/components/slide-editor/cast-people.ts';

// Synthetic ids only. Fits come from the server (m38 eps.role_cast_fit); the client only shows and filters them.
const fits: FitMap = {
  a: { r1: { fits: true, failed: [], unknown: [] } },
  b: { r1: { fits: false, failed: ['gender'], unknown: ['age'] } },
};
const filtered = { id: 'r1', cast_filters: { gender: ['female'], age: { min: 30, max: 39 } } };

test('a role without requirements fits everyone and hides no one', () => {
  assert.deepEqual(fitView(fits, 'b', { id: 'r1', cast_filters: {} }), { fits: null, reason: '' });
  assert.deepEqual(fitView(fits, 'b', null), { fits: null, reason: '' });
});

test('people who do not fit get a plain reason and are hidden; unknown fits stay listed while loading', () => {
  assert.deepEqual(fitView(fits, 'a', filtered), { fits: true, reason: '' });
  assert.deepEqual(fitView(fits, 'b', filtered), { fits: false, reason: "Age not provided · Gender doesn't match" });
  assert.deepEqual(fitView(fits, 'c', filtered), { fits: null, reason: '' });
  const { shown, hidden } = partitionByFit(['a', 'b', 'c'], id => fitView(fits, id, filtered));
  assert.deepEqual(shown, ['a', 'c']); assert.deepEqual(hidden, ['b']);
});

test('fits are re-read when any role requirement changes', () => {
  const before = rolesFitKey([{ id: 'r1', cast_filters: {} } as never]);
  const after = rolesFitKey([{ id: 'r1', cast_filters: { gender: ['male'] } } as never]);
  assert.notEqual(before, after);
});

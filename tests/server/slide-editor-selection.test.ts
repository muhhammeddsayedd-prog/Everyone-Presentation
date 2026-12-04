import assert from 'node:assert/strict';
import test from 'node:test';
import { EMPTY_SELECTION, extendSlide, pickSlide, pruneSelection, selectAll } from '../../apps/web/components/slide-editor/slide-selection.ts';
import { planDelete, planMove, railBlocks, slotIdsOf } from '../../apps/web/components/slide-editor/slide-plans.ts';
import type { StagePage } from '../../apps/web/components/workspace/stage-pages.ts';
import type { Role, Slot } from '../../packages/domain/src/specs-types.ts';

const order = ['cover', 'a', 'b', 'c', 'd', 'closing'];

test('click picks one slide; Ctrl toggles; Shift selects the range from the anchor', () => {
  let s = pickSlide(EMPTY_SELECTION, order, 'b');
  assert.deepEqual(s, { keys: ['b'], anchor: 'b' });
  s = pickSlide(s, order, 'd', { toggle: true });
  assert.deepEqual(s.keys, ['b', 'd']); assert.equal(s.anchor, 'd');
  s = pickSlide(s, order, 'b', { toggle: true });
  assert.deepEqual(s.keys, ['d']);
  s = pickSlide({ keys: ['b'], anchor: 'b' }, order, 'd', { range: true });
  assert.deepEqual(s, { keys: ['b', 'c', 'd'], anchor: 'b' });
  // A second Shift click replaces the range from the same anchor (like a file list).
  s = pickSlide(s, order, 'a', { range: true });
  assert.deepEqual(s.keys, ['a', 'b']);
  // Ctrl+Shift adds the range to what is chosen.
  s = pickSlide({ keys: ['a'], anchor: 'c' }, order, 'd', { range: true, toggle: true });
  assert.deepEqual(s.keys, ['a', 'c', 'd']);
  // Unknown keys change nothing.
  assert.equal(pickSlide(s, order, 'zz'), s);
});

test('select all, Shift+Arrow and pruning deleted slides', () => {
  assert.deepEqual(selectAll(order, key => key !== 'cover' && key !== 'closing').keys, ['a', 'b', 'c', 'd']);
  let r = extendSlide({ keys: ['b'], anchor: 'b' }, order, 'b', 1);
  assert.deepEqual(r.selection.keys, ['b', 'c']); assert.equal(r.focus, 'c');
  r = extendSlide(r.selection, order, 'c', 1); assert.deepEqual(r.selection.keys, ['b', 'c', 'd']);
  r = extendSlide(r.selection, order, 'd', -1); assert.deepEqual(r.selection.keys, ['b', 'c']);
  const kept = { keys: ['b', 'c'], anchor: 'b' };
  assert.equal(pruneSelection(kept, order), kept);
  assert.deepEqual(pruneSelection({ keys: ['b', 'x'], anchor: 'x' }, order), { keys: ['b'], anchor: 'b' });
});

const page = (index: number, key: string, kind: StagePage['kind'], slot: string | null, copyId?: string): StagePage => ({
  index, key, label: key, kind, slide: slot ? { slot_id: slot, role_id: 'r' } as unknown as StagePage['slide'] : null, ...(copyId ? { copyId } : {}) });

test('the strip groups a copy title page with the slides that follow it', () => {
  const pages = [page(0, 'cover', 'cover', null), page(1, 'p:s1', 'pending', 's1'), page(2, 'c:k', 'copy', 's2', 'k'), page(3, 'p:s2', 'pending', 's2', 'k'),
    page(4, 'p:s3', 'detail', 's3', 'k'), page(5, 'p:s4', 'detail', 's4'), page(6, 'closing', 'closing', null)];
  const blocks = railBlocks(pages);
  assert.deepEqual(blocks.map(block => block.kind === 'copy' ? `copy:${block.members.map(item => item.key).join(',')}` : block.page.key), ['cover', 'p:s1', 'copy:p:s2,p:s3', 'p:s4', 'closing']);
  assert.deepEqual(slotIdsOf(pages[3]), ['s2']);
  assert.deepEqual(slotIdsOf(pages[2]), [], 'a copy title page is not a cast slide');
});

const role = (id: string, sort: number, name = id): Role => ({ id, sort_order: sort, name, archived: false, row_version: 1, headcount: null } as unknown as Role);
const slot = (id: string, roleId: string, sort: number): Slot => ({ id, role_id: roleId, sort_order: sort, archived: false } as unknown as Slot);
const roles = [role('r1', 0, 'Father'), role('r2', 1, 'Kids'), role('r3', 2, 'Mother')];
const slots = [slot('f', 'r1', 0), slot('k1', 'r2', 0), slot('k2', 'r2', 1), slot('m', 'r3', 0)];

test('moving a slide: within its role, else its whole role', () => {
  const within = planMove(roles, slots, 'k2', -1);
  assert.equal(within.kind, 'slot'); assert.deepEqual(within.kind === 'slot' && within.after, ['k2', 'k1']);
  const role1 = planMove(roles, slots, 'f', 1);
  assert.equal(role1.kind, 'role'); assert.deepEqual(role1.kind === 'role' && role1.after, ['r2', 'r1', 'r3']);
  const edge = planMove(roles, slots, 'k2', 1);
  assert.equal(edge.kind, 'role'); assert.match(edge.kind === 'role' ? edge.label : '', /Kids down \(all 2 slides\)/u);
  assert.equal(planMove(roles, slots, 'f', -1).kind, 'none');
  assert.equal(planMove(roles, slots, 'm', 1).kind, 'none');
});

test('deleting: some slides of a role retire slots, all of them archive the role, several roles are refused', () => {
  const some = planDelete(roles, slots, ['k1']);
  assert.equal(some.kind, 'slots'); assert.equal(some.kind === 'slots' && some.remaining, 1);
  assert.equal(planDelete(roles, slots, ['k1', 'k2']).kind, 'role');
  assert.equal(planDelete(roles, slots, ['f']).kind, 'role');
  assert.equal(planDelete(roles, slots, ['f', 'k1']).kind, 'none');
  assert.equal(planDelete(roles, slots, []).kind, 'none');
});

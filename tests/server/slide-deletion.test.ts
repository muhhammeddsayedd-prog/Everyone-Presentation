import assert from 'node:assert/strict';
import test from 'node:test';
import { planSlideDeletion, type SlideDeletion } from '../../apps/web/components/slide-editor/slide-plans.ts';
import type { Role, Slot } from '../../packages/domain/src/specs-types.ts';

// Work package E, item 20: delete one slide, several slides (any roles) or a copy's slides. Synthetic data only.
const role = (id: string, sort: number, name = id): Role => ({ id, sort_order: sort, name, archived: false, row_version: 1, headcount: null } as unknown as Role);
const slot = (id: string, roleId: string, sort: number, archived = false): Slot => ({ id, role_id: roleId, sort_order: sort, archived } as unknown as Slot);
const cast = (slotId: string, person: string, archived = false) => ({ slot_id: slotId, workspace_candidate_id: person, archived });
const roles = [role('r1', 0, 'Father'), role('r2', 1, 'Kids'), role('r3', 2, 'Mother')];
const slots = [slot('f', 'r1', 0), slot('k1', 'r2', 0), slot('k2', 'r2', 1), slot('k3', 'r2', 2), slot('m', 'r3', 0), slot('gone', 'r3', 1, true)];
const assignments = [cast('f', 'p1'), cast('k1', 'p2'), cast('k1', 'p3'), cast('k2', 'p2'), cast('k3', 'p4'), cast('m', 'p5'), cast('k2', 'p9', true)];
const plan = (ids: string[], removeEmptyRoles = true) => planSlideDeletion(roles, slots, assignments, ids, removeEmptyRoles) as SlideDeletion;

test('some slides of a role: one slot removal, counts of slides and active casting choices', () => {
  const result = plan(['k1', 'k2']);
  assert.deepEqual(result.steps.map(step => [step.kind, step.role.id, step.retire]), [['slots', 'r2', ['k1', 'k2']]]);
  assert.equal(result.slides, 2); assert.equal(result.choices, 3, 'k1 has two, k2 one active (the archived one is not counted)');
  assert.equal(result.people, 2); assert.deepEqual(result.emptied, []);
});

test('slides of several roles are one removal per role, in role order', () => {
  const result = plan(['m', 'k3', 'f']);
  assert.deepEqual(result.steps.map(step => [step.kind, step.role.id]), [['role', 'r1'], ['slots', 'r2'], ['role', 'r3']]);
  assert.deepEqual(result.emptied.map(item => item.name), ['Father', 'Mother']);
  assert.equal(result.slides, 3); assert.equal(result.choices, 3);
});

test('a role that loses its last slide: delete the role too, or keep the role with its first slide', () => {
  const removed = plan(['k1', 'k2', 'k3'], true);
  assert.deepEqual(removed.steps.map(step => [step.kind, step.retire]), [['role', ['k1', 'k2', 'k3']]]);
  assert.equal(removed.slides, 3);
  const kept = plan(['k1', 'k2', 'k3'], false);
  assert.deepEqual(kept.steps.map(step => [step.kind, step.retire]), [['slots', ['k2', 'k3']]], 'the first slide stays');
  assert.equal(kept.slides, 2); assert.equal(kept.kept, 1); assert.equal(kept.choices, 2);
  // A one-slide role kept: nothing to remove for it.
  const single = plan(['f'], false); assert.deepEqual(single.steps, []); assert.equal(single.slides, 0);
});

test('nothing deletable: the cover, the closing page or archived slots', () => {
  assert.equal((planSlideDeletion(roles, slots, assignments, [], true) as { kind: string }).kind, 'none');
  assert.equal((planSlideDeletion(roles, slots, assignments, ['gone'], true) as { kind: string }).kind, 'none');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addedRows, applyResults, buildMoves, chunks, defaultSlot, elsewhere, initialRows, openCount, readyRows, resetTargets, rowView, selectAllRows, setOverride,
  setRowSlot, setTarget, summary, toggleSelected, undoMoves, withAdded, type CastingPicture, type Fits, type RolePick,
} from '../../apps/web/components/add-to-role/plan.ts';
import { addToRoleLabel, castTargets } from '../../apps/web/components/add-to-role/targets.ts';
import { EMPTY_SHEETS, addMinimized, groupUnits, openSheet, dockUnits, type SheetState } from '../../apps/web/components/slide-editor/sheets/sheet-store.ts';

// Package I (Add to role): the popup's batching rules. Package D's casting rules stay in the database.
const slot = (id: string, roleId: string, label: string, sortOrder = 0) => ({ id, roleId, label, sortOrder, hidden: false });
const mother: RolePick = { id: 'r-mother', name: 'Mother', sortOrder: 0, filtered: true, filterSummary: 'Female · 35–45', slots: [slot('m1', 'r-mother', 'Mother 1'), slot('m2', 'r-mother', 'Mother 2', 1)] };
const waiter: RolePick = { id: 'r-waiter', name: 'Waiter', sortOrder: 1, filtered: false, filterSummary: null, slots: [slot('w1', 'r-waiter', 'Waiter')] };
function picture(on: Record<string, string[]> = {}): CastingPicture {
  const onSlots = new Map(Object.entries(on).map(([key, value]) => [key, new Set(value)]));
  const filled = new Map<string, number>(); for (const ids of Object.values(on)) for (const id of ids) filled.set(id, (filled.get(id) ?? 0) + 1);
  return { roles: [mother, waiter], onSlots, filled };
}
const people = (n: number) => Array.from({ length: n }, (_, i) => ({ candidateId: `c${i}`, name: `Person ${i}` }));
const NO_FITS: Fits = {};

test('each person once; "Set all to" a role gives each person their own default slide of it', () => {
  const pic = picture({ c1: ['m1'] });
  const rows = setTarget(initialRows([...people(3), { candidateId: 'c0', name: 'again' }]), pic, { roleId: mother.id });
  assert.equal(rows.length, 3, 'a person handed twice is one row');
  // Empty slides first; c1 is on Mother 1 already, so c1 goes to Mother 2 (and so does everyone: Mother 1 has someone).
  assert.deepEqual(rows.map(row => row.slotId), ['m2', 'm2', 'm2']);
  assert.equal(defaultSlot(picture({ c0: ['m1', 'm2'] }), mother, 'c0'), null, 'on every slide of the role: no default');
  assert.equal(openCount(pic, mother), 1);
});

test('ticked rows take a role together (5 to Mother, 5 to Waiter); the rest keep theirs', () => {
  const pic = picture();
  let rows = setTarget(initialRows(people(10)), pic, { roleId: mother.id });
  for (const id of ['c5', 'c6', 'c7', 'c8', 'c9']) rows = toggleSelected(rows, id);
  rows = setTarget(rows, pic, { roleId: waiter.id });
  assert.deepEqual(rows.map(row => row.slotId), [...Array(5).fill('m1'), ...Array(5).fill('w1')]);
  assert.equal(summary(rows, pic, NO_FITS).text, '5 to Mother, 5 to Waiter');
  rows = selectAllRows(rows, false); assert.ok(rows.every(row => !row.selected));
  rows = setRowSlot(rows, 'c0', 'm2'); assert.equal(rows[0].slotId, 'm2', 'one row changed on its own');
});

test('someone already on the slide cannot be added to it again; other slides are allowed and shown', () => {
  const pic = picture({ c0: ['m1'] });
  const rows = setRowSlot(setRowSlot(initialRows(people(2)), 'c0', 'm1'), 'c1', 'm1');
  assert.equal(rowView(rows[0], pic, NO_FITS).state, 'on_slide');
  assert.equal(rowView(rows[1], pic, NO_FITS).state, 'ready');
  const elsewhereRow = setRowSlot(rows, 'c0', 'w1')[0];
  assert.equal(rowView(elsewhereRow, pic, NO_FITS).state, 'ready');
  assert.equal(rowView(elsewhereRow, pic, NO_FITS).elsewhere, 'Mother · Mother 1');
  assert.equal(elsewhere(pic, 'c0', 'm1'), null, 'the target slide itself is not "elsewhere"');
  assert.deepEqual(buildMoves(rows, pic, NO_FITS, 'pool', 'auto').moves.map(move => move.candidate_id), ['c1'], 'only the person not yet on it is sent');
  assert.match(summary(rows, pic, NO_FITS).text, /1 to Mother · 1 already on that slide/u);
});

test('a person who does not fit needs the override tick, which is sent with them', () => {
  const pic = picture(); const fits: Fits = { c0: { [mother.id]: { fits: false, reason: 'age 22 is outside 35–45' } }, c1: { [mother.id]: { fits: true, reason: '' } } };
  let rows = setTarget(initialRows(people(2)), pic, { roleId: mother.id });
  assert.equal(rowView(rows[0], pic, fits).state, 'unfit'); assert.match(rowView(rows[0], pic, fits).note!, /age 22/u);
  assert.equal(summary(rows, pic, fits).text, '1 to Mother · 1 needs override');
  assert.deepEqual(readyRows(rows, pic, fits).map(row => row.candidateId), ['c1']);
  rows = setOverride(rows, 'c0', true);
  const { moves } = buildMoves(rows, pic, fits, 'pool', 'auto');
  assert.deepEqual(moves, [{ candidate_id: 'c0', slot_id: 'm1', role_id: mother.id, override_requirements: true }, { candidate_id: 'c1', slot_id: 'm1', role_id: mother.id }]);
  assert.equal(setRowSlot(rows, 'c0', 'm2')[0].override, false, 'a new target asks again');
});

test('lane: Selection sends no lane, Shortlist sends picked, Final sends final with Main/Backup or lets the slide decide', () => {
  const pic = picture(); const rows = setTarget(initialRows(people(1)), pic, { roleId: waiter.id });
  assert.deepEqual(buildMoves(rows, pic, NO_FITS, 'pool', 'main').moves[0], { candidate_id: 'c0', slot_id: 'w1', role_id: waiter.id });
  assert.equal(buildMoves(rows, pic, NO_FITS, 'picked', 'auto').moves[0].lane, 'picked');
  assert.deepEqual(buildMoves(rows, pic, NO_FITS, 'final', 'auto').moves[0], { candidate_id: 'c0', slot_id: 'w1', role_id: waiter.id, lane: 'final' });
  assert.equal(buildMoves(rows, pic, NO_FITS, 'final', 'backup').moves[0].position, 'backup');
});

test('results land on each row: added rows are done, failed rows stay for a retry, a refused fit asks for the tick again', () => {
  const pic = picture();
  let rows = setTarget(initialRows(people(4)), pic, { roleId: mother.id }); rows = setOverride(rows, 'c2', true);
  const { candidates } = buildMoves(rows, pic, NO_FITS, 'pool', 'auto');
  rows = applyResults(rows, [{ candidates, results: [
    { move: 0, status: 'placed', assignment_id: 'a0', slot_id: 'm1' }, { move: 1, status: 'failed', reason: 'Slot changed.' },
    { move: 2, status: 'needs_confirmation', reason: 'Does not fit.' }, { move: 3, status: 'already_on_slide', slot_id: 'm1' }] }]);
  assert.deepEqual(rows.map(row => row.result?.status), ['added', 'failed', 'needs_override', 'already_on_slide']);
  assert.equal(rows[2].override, false);
  assert.deepEqual(rows.map(row => rowView(row, pic, NO_FITS).state), ['added', 'failed', 'failed', 'on_slide']);
  // The retry sends only the failed ones (the added person is done; the one already there is not sent again).
  const after = withAdded(pic, addedRows(rows));
  assert.deepEqual(buildMoves(rows, after, NO_FITS, 'pool', 'auto').candidates, ['c1', 'c2']);
  assert.equal(setTarget(rows, after, { roleId: waiter.id }, false)[0].slotId, 'm1', 'an added row keeps its place');
  // A request that failed as a whole marks its people failed with its message.
  const whole = applyResults(initialRows(people(2)), [{ candidates: ['c0', 'c1'], error: 'Network down' }]);
  assert.deepEqual(whole.map(row => row.result), [{ status: 'failed', message: 'Network down' }, { status: 'failed', message: 'Network down' }]);
});

test('one undo for the batch removes exactly what it added; a new project clears every target', () => {
  const added = [{ assignmentId: 'a1' }, { assignmentId: 'a2' }];
  assert.deepEqual(undoMoves(added), [{ remove: true, assignment_id: 'a1' }, { remove: true, assignment_id: 'a2' }]);
  assert.deepEqual(chunks(Array.from({ length: 65 }, (_, i) => i)).map(part => part.length), [30, 30, 5], 'at most 30 moves per request');
  const rows = resetTargets(setTarget(initialRows(people(2)), picture(), { roleId: waiter.id }));
  assert.ok(rows.every(row => row.slotId === null && row.result === null));
  assert.equal(summary(rows, picture(), NO_FITS).text, '2 without a role');
});

test('only cast profiles go into the popup; other panels are counted, not touched', () => {
  let state: SheetState = EMPTY_SHEETS;
  const ws = { id: 'w1', href: '/projects/p/casting/w1/shortlist', project: 'Floward' };
  state = addMinimized(state, { kind: 'profile', id: 'c1', label: 'Mona' });
  state = addMinimized(state, { kind: 'profile', id: 'c2', label: 'Omar' });
  state = addMinimized(state, { kind: 'brief', workspace: ws });
  state = openSheet(state, { kind: 'people', workspace: ws });
  const before = JSON.stringify(state);
  state = groupUnits(state, dockUnits(state).map(unit => unit.id));
  const group = dockUnits(state)[0]; assert.equal(group.kind, 'group');
  const mixed = castTargets(state, group.keys);
  assert.deepEqual(mixed.people.map(person => [person.candidateId, person.name]), [['c1', 'Mona'], ['c2', 'Omar']]);
  assert.equal(mixed.skipped, 1); assert.equal(addToRoleLabel(mixed), 'Add 2 to role');
  assert.equal(addToRoleLabel(castTargets(state, ['profile:c1'])), 'Add to role');
  assert.deepEqual(castTargets(state, ['brief@w1', `people@w1`]), { people: [], skipped: 2 }, 'no cast profile: no button');
  assert.notEqual(JSON.stringify(state), before); assert.ok(state.entries['brief@w1'].group, 'reading the targets leaves the group as it is');
});

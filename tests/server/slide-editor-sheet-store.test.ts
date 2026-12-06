import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EMPTY_SHEETS, addMinimized, arrangeDock, closeSheets, createSheetStore, dockUnits, groupLabel, groupMates, groupUnitId, groupUnits, hydrateSheets, minimizeSheets, moveDockUnit,
  openSheet, raiseSheet, renameGroup, reopenMinimized, restoreSheets, serializeSheets, sheetKey, ungroup, unitKeys, type SheetState,
  mergeSheets, parkWorkspaces, pruneWorkspace, scopeWorkspace, withWorkspace, workspaceOf,
} from '../../apps/web/components/slide-editor/sheets/sheet-store.ts';

const open = (state: SheetState, ...requests: Parameters<typeof openSheet>[1][]) => requests.reduce(openSheet, state);
const A = { kind: 'profile' as const, id: 'cand-a', label: 'Adam' };
const B = { kind: 'profile' as const, id: 'cand-b', label: 'Bassel' };

test('keys: one per workspace panel, one per record otherwise', () => {
  assert.equal(sheetKey({ kind: 'people' }), 'people');
  assert.equal(sheetKey({ kind: 'people', id: 'ignored' }), 'people');
  assert.equal(sheetKey(A), 'profile:cand-a');
  assert.equal(sheetKey({ kind: 'role', id: 'r1' }), 'role:r1');
});

test('several panels open at once; the newest is in front; asking again raises instead of duplicating', () => {
  let state = open(EMPTY_SHEETS, { kind: 'people' }, A, B);
  assert.deepEqual(state.stack, ['people', 'profile:cand-a', 'profile:cand-b']);
  state = openSheet(state, A);
  assert.deepEqual(state.stack, ['people', 'profile:cand-b', 'profile:cand-a']);
  assert.equal(Object.keys(state.entries).length, 3);
  assert.equal(raiseSheet(state, 'profile:cand-a'), state, 'raising the front panel changes nothing');
  assert.equal(raiseSheet(state, 'missing'), state);
});

test('minimize moves a panel to the dock; opening it again restores the same panel in front', () => {
  let state = open(EMPTY_SHEETS, { kind: 'people' }, A);
  state = minimizeSheets(state, ['profile:cand-a']);
  assert.deepEqual(state.stack, ['people']); assert.deepEqual(state.dock, ['profile:cand-a']);
  assert.equal(state.entries['profile:cand-a'].minimized, true);
  // A new profile opens normally; the dock is untouched.
  state = openSheet(state, B);
  assert.deepEqual(state.stack, ['people', 'profile:cand-b']); assert.deepEqual(state.dock, ['profile:cand-a']);
  // Cast A again: no duplicate, it comes back out of the dock to the front.
  state = openSheet(state, A);
  assert.deepEqual(state.dock, []); assert.deepEqual(state.stack, ['people', 'profile:cand-b', 'profile:cand-a']);
  assert.equal(Object.keys(state.entries).length, 3);
  assert.equal(minimizeSheets(state, ['missing']), state);
});

test('restore brings several back in the given order; close removes from wherever they are', () => {
  let state = open(EMPTY_SHEETS, { kind: 'people' }, A, B, { kind: 'brief' });
  state = minimizeSheets(state, ['people', 'profile:cand-a', 'profile:cand-b']);
  assert.deepEqual(state.dock, ['people', 'profile:cand-a', 'profile:cand-b']);
  state = restoreSheets(state, ['profile:cand-b', 'people']);
  assert.deepEqual(state.stack, ['brief', 'profile:cand-b', 'people']); assert.deepEqual(state.dock, ['profile:cand-a']);
  state = closeSheets(state, ['profile:cand-a', 'brief']);
  assert.deepEqual(state.stack, ['profile:cand-b', 'people']); assert.deepEqual(state.dock, []);
  assert.equal(closeSheets(state, ['missing']), state);
});

test('dock places can be arranged by moving and by a new order', () => {
  let state = open(EMPTY_SHEETS, { kind: 'people' }, { kind: 'brief' }, { kind: 'project' });
  state = minimizeSheets(state, ['people', 'brief', 'project']);
  state = moveDockUnit(state, 'people', 1);
  assert.deepEqual(state.dock, ['brief', 'people', 'project']);
  assert.equal(moveDockUnit(state, 'brief', -1), state, 'the first place cannot move earlier');
  state = arrangeDock(state, ['project', 'brief']);
  assert.deepEqual(state.dock, ['project', 'brief', 'people']);
});

test('grouping folds places into one named stack that opens, moves and closes together', () => {
  let state = open(EMPTY_SHEETS, { kind: 'people' }, A, { kind: 'brief' }, B);
  state = minimizeSheets(state, ['people', 'profile:cand-a', 'brief', 'profile:cand-b']);
  state = groupUnits(state, ['profile:cand-a', 'profile:cand-b']);
  assert.equal(state.groups.length, 1); const [group] = state.groups;
  assert.equal(groupLabel(group), 'Group 1');
  assert.deepEqual(state.dock, ['people', 'profile:cand-a', 'profile:cand-b', 'brief'], 'members sit where the first one was');
  const units = dockUnits(state);
  assert.deepEqual(units.map(unit => unit.id), ['people', groupUnitId(group.id), 'brief']);
  assert.deepEqual(unitKeys(state, [groupUnitId(group.id)]), ['profile:cand-a', 'profile:cand-b']);
  // Moving the group moves both.
  state = moveDockUnit(state, groupUnitId(group.id), 1);
  assert.deepEqual(state.dock, ['people', 'brief', 'profile:cand-a', 'profile:cand-b']);
  state = renameGroup(state, group.id, '  Mothers  ');
  assert.equal(groupLabel(state.groups[0]), 'Mothers');
  state = renameGroup(state, group.id, '   ');
  assert.equal(groupLabel(state.groups[0]), 'Group 1', 'an empty name falls back to the number');
  // Restored together; membership stays so they can be minimized together again.
  state = restoreSheets(state, unitKeys(state, [groupUnitId(group.id)]));
  assert.deepEqual(groupMates(state, 'profile:cand-a'), ['profile:cand-a', 'profile:cand-b']);
  state = minimizeSheets(state, groupMates(state, 'profile:cand-b'));
  assert.deepEqual(dockUnits(state).map(unit => unit.id), ['people', 'brief', groupUnitId(group.id)]);
  // Closing a member leaves one: the group dissolves.
  state = closeSheets(state, ['profile:cand-a']);
  assert.deepEqual(state.groups, []); assert.equal(state.entries['profile:cand-b'].group, null);
});

test('groups merge, number on, and ungroup', () => {
  let state = open(EMPTY_SHEETS, { kind: 'people' }, A, { kind: 'brief' }, B);
  state = minimizeSheets(state, ['people', 'profile:cand-a', 'brief', 'profile:cand-b']);
  state = groupUnits(state, ['people', 'brief']);
  const first = state.groups[0];
  state = groupUnits(state, [groupUnitId(first.id), 'profile:cand-a']);
  assert.equal(state.groups.length, 1); assert.equal(groupLabel(state.groups[0]), 'Group 2');
  assert.deepEqual(unitKeys(state, [groupUnitId(state.groups[0].id)]).sort(), ['brief', 'people', 'profile:cand-a']);
  assert.equal(groupUnits(state, ['profile:cand-b']), state, 'one panel is not a group');
  state = ungroup(state, state.groups[0].id);
  assert.deepEqual(state.groups, []); assert.equal(dockUnits(state).length, 4);
});

test('saved panels come back; missing records, bad data and stray groups are dropped', () => {
  let state = open(EMPTY_SHEETS, { kind: 'people' }, A, B, { kind: 'role', id: 'r1' }, { kind: 'role', id: 'gone' });
  state = minimizeSheets(state, ['profile:cand-a', 'profile:cand-b', 'role:gone']);
  state = groupUnits(state, ['profile:cand-a', 'profile:cand-b']);
  const saved = JSON.parse(JSON.stringify(serializeSheets(state, 'list')));
  const back = hydrateSheets(saved, entry => entry.key !== 'role:gone');
  assert.equal(back.view, 'list');
  assert.deepEqual(back.state.stack, ['people', 'role:r1']);
  assert.deepEqual(back.state.dock, ['profile:cand-a', 'profile:cand-b']);
  assert.equal(back.state.groups.length, 1); assert.equal(back.state.nextGroup, 2);
  assert.equal(back.state.entries['profile:cand-a'].label, 'Adam');
  // Garbage in: nothing out.
  for (const bad of [null, 'text', { v: 2 }, { v: 1, entries: 'x' }]) assert.deepEqual(hydrateSheets(bad).state.stack, []);
  const odd = hydrateSheets({ v: 1, entries: [{ kind: 'nope' }, { kind: 'role' }, { kind: 'brief', minimized: false, group: 'g9' }], stack: [], dock: [], groups: [], nextGroup: 1 });
  assert.deepEqual(odd.state.stack, ['brief']); assert.equal(odd.state.entries.brief.group, null);
});

test('undo of a close brings the panels back minimized, in their group', () => {
  let state = open(EMPTY_SHEETS, A, B, { kind: 'brief' });
  state = minimizeSheets(state, ['profile:cand-a', 'profile:cand-b', 'brief']);
  state = groupUnits(state, ['profile:cand-a', 'profile:cand-b']);
  const before = state; const keys = unitKeys(state, [groupUnitId(state.groups[0].id)]);
  state = closeSheets(state, keys);
  assert.deepEqual(state.dock, ['brief']); assert.deepEqual(state.groups, []);
  state = reopenMinimized(state, keys.map(key => before.entries[key]), before.groups);
  assert.deepEqual(state.dock, ['brief', 'profile:cand-a', 'profile:cand-b']);
  assert.equal(state.groups.length, 1); assert.equal(dockUnits(state).length, 2);
  assert.equal(reopenMinimized(state, [before.entries['brief']], []), state, 'already there: no change');
});

test('the store notifies only on a real change', () => {
  const store = createSheetStore(); let changes = 0; const stop = store.subscribe(() => { changes += 1; });
  store.set(state => openSheet(state, A)); store.set(state => raiseSheet(state, 'profile:cand-a'));
  assert.equal(changes, 1); stop(); store.set(state => openSheet(state, B)); assert.equal(changes, 1);
  assert.deepEqual(store.get().stack, ['profile:cand-a', 'profile:cand-b']);
});

test('addMinimized puts a panel straight into the dock, never twice; an open one is minimized', () => {
  let state = addMinimized(EMPTY_SHEETS, A);
  assert.deepEqual(state.dock, ['profile:cand-a']); assert.deepEqual(state.stack, []);
  assert.equal(state.entries['profile:cand-a'].minimized, true); assert.equal(state.entries['profile:cand-a'].label, 'Adam');
  assert.equal(addMinimized(state, A), state, 'already in the dock: nothing changes');
  state = addMinimized(state, B);
  assert.deepEqual(state.dock, ['profile:cand-a', 'profile:cand-b']);
  state = openSheet(state, A);
  assert.deepEqual(state.stack, ['profile:cand-a']); assert.deepEqual(state.dock, ['profile:cand-b']);
  state = addMinimized(state, A);
  assert.deepEqual(state.stack, []); assert.deepEqual(state.dock, ['profile:cand-b', 'profile:cand-a']);
  assert.equal(Object.keys(state.entries).length, 2);
});

// ── App-wide panels (owner 2026-12-06) ───────────────────────────────────────────────────────────────────────────────
const W1 = { id: 'ws1', href: '/projects/p1/casting/ws1/shortlist', project: 'Pepsi Ramadan' };
const W2 = { id: 'ws2', href: '/projects/p2/casting/ws2/selection', project: 'Vodafone' };

test('keys: project panels are one per workspace; a profile is the same panel everywhere', () => {
  assert.equal(sheetKey({ kind: 'brief', workspace: W1 }), 'brief@ws1');
  assert.equal(sheetKey({ kind: 'role', id: 'r1', workspace: W2 }), 'role:r1@ws2');
  assert.equal(sheetKey({ kind: 'profile', id: 'cand-a', workspace: W1 }), 'profile:cand-a');
  let state = open(EMPTY_SHEETS, { ...A, workspace: W1 }, A, { kind: 'brief', workspace: W1 }, { kind: 'brief', workspace: W2 });
  assert.deepEqual(state.stack, ['profile:cand-a', 'brief@ws1', 'brief@ws2']);
  assert.equal(state.entries['profile:cand-a'].workspace, null, 'a profile never belongs to a workspace');
  assert.equal(workspaceOf(state.entries['brief@ws2']), 'ws2');
  // Opening again from a newer address keeps the panel and updates where it opens.
  state = openSheet(state, { kind: 'brief', workspace: { ...W1, href: '/projects/p1/casting/ws1/final' } });
  assert.equal(state.entries['brief@ws1'].workspace?.href, '/projects/p1/casting/ws1/final');
  assert.equal(state.stack.at(-1), 'brief@ws1');
});

test('leaving a workspace parks its open panels; profiles and the active workspace stay open', () => {
  let state = open(EMPTY_SHEETS, { kind: 'brief', workspace: W1 }, A, { kind: 'people', workspace: W2 }, { kind: 'role', id: 'r1', workspace: W1 });
  state = parkWorkspaces(state, new Set(['ws2']));
  assert.deepEqual(state.stack, ['profile:cand-a', 'people@ws2']);
  assert.deepEqual(state.dock, ['brief@ws1', 'role:r1@ws1']);
  assert.equal(parkWorkspaces(state, new Set(['ws2'])), state, 'nothing more to park');
  state = parkWorkspaces(state, new Set());
  assert.deepEqual(state.stack, ['profile:cand-a']);
});

test('scopeWorkspace and pruneWorkspace touch only their own workspace', () => {
  let state = open(EMPTY_SHEETS, { kind: 'role', id: 'r1', workspace: W1 }, { kind: 'role', id: 'r1', workspace: W2 }, A);
  state = pruneWorkspace(state, 'ws1', entry => entry.kind !== 'role');
  assert.deepEqual(state.stack, ['role:r1@ws2', 'profile:cand-a'], 'the other workspace keeps its role with the same id');
  const renamed = scopeWorkspace(state, { ...W2, project: 'Vodafone 2027' });
  assert.equal(renamed.entries['role:r1@ws2'].workspace?.project, 'Vodafone 2027');
  assert.equal(scopeWorkspace(renamed, { ...W2, project: 'Vodafone 2027' }), renamed);
});

test('a v2 save keeps each panel workspace; an old per-workspace save is folded in once', () => {
  let state = open(EMPTY_SHEETS, { kind: 'brief', workspace: W1 }, A);
  state = minimizeSheets(state, ['profile:cand-a']);
  const saved = JSON.parse(JSON.stringify(serializeSheets(state, 'grid')));
  assert.equal(saved.v, 2);
  const back = hydrateSheets(saved).state;
  assert.deepEqual(back.stack, ['brief@ws1']); assert.deepEqual(back.entries['brief@ws1'].workspace, W1);
  assert.equal(hydrateSheets({ ...saved, entries: [{ kind: 'brief', workspace: { id: 'x', href: 'https://evil.example' } }] }).state.stack[0], 'brief', 'only in-app addresses are kept');

  // The old Cast Library or workspace arrangement (v1): unscoped keys, its own group numbers.
  let old = open(EMPTY_SHEETS, { kind: 'people' }, A, B, { kind: 'role', id: 'r9' });
  old = minimizeSheets(old, ['profile:cand-a', 'profile:cand-b', 'role:r9']);
  old = groupUnits(old, ['profile:cand-b', 'role:r9']);
  const v1 = hydrateSheets({ ...serializeSheets(old, 'grid'), v: 1 }).state;
  const scoped = withWorkspace(v1, W1);
  assert.deepEqual(Object.keys(scoped.entries).sort(), ['people@ws1', 'profile:cand-a', 'profile:cand-b', 'role:r9@ws1']);
  const merged = mergeSheets(state, scoped);
  assert.deepEqual(merged.stack, ['brief@ws1', 'people@ws1'], 'the panel already here wins; new open ones join the front');
  assert.deepEqual(merged.dock, ['profile:cand-a', 'profile:cand-b', 'role:r9@ws1']);
  assert.equal(merged.groups.length, 1); assert.equal(merged.groups[0].id, `g${state.nextGroup}`);
  assert.equal(merged.entries['role:r9@ws1'].group, merged.groups[0].id);
  assert.equal(mergeSheets(merged, scoped), merged, 'folding in twice changes nothing');
});

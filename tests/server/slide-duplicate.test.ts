import assert from 'node:assert/strict';
import { slotsBulkFrom } from './slots-bulk-fake.ts';
import test from 'node:test';
import { DomainError } from '@eps/domain';
import { assertOperationInput } from './journey-contract.ts';
import type { JourneyContext, OperationCall } from '../../apps/web/lib/journey/context.ts';
import { organiseSlides } from '../../apps/web/lib/journey/writes-casting.ts';
import { castOnSlide, insertWords, planSlotInsert } from '../../apps/web/components/slide-editor/slide-insert.ts';

// Package M (item 13): add a slide above or below, with or without carrying cast over. Synthetic data only.
const KEY = 'journey-key-dup-0123456789'; const W = 'workspace-1';
type Handler = (input: Record<string, unknown>) => unknown;
function fake(handlers: Record<string, Handler>) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const call: OperationCall = async (name, input = {}) => {
    calls.push({ name, input });
    assertOperationInput(name, input);
    const handler = handlers[name] ?? (name === 'cast_slots_bulk' && handlers.cast_slot_bulk ? slotsBulkFrom(handlers.cast_slot_bulk as never, single => calls.push({ name: 'cast_slot_bulk', input: single })) : undefined); if (!handler) throw new Error(`unexpected operation ${name}`);
    const value = handler(input) as { data?: unknown };
    return (value && typeof value === 'object' && 'data' in value ? value : { data: value, page: { next_cursor: null } }) as never;
  };
  const ctx: JourneyContext = { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() } };
  return { ctx, calls, names: () => calls.map(row => row.name), writes: () => calls.filter(row => row.input.idempotency_key) };
}

/** Kids has three slides k1..k3; Father one. The resize adds `k-new` at the end of Kids (next label "Kids 4"). */
function workspace(options: { copy?: string[]; failCast?: boolean; replay?: boolean } = {}) {
  let kids = [{ id: 'k1', label: 'Kids 1' }, { id: 'k2', label: 'Kids 2' }, { id: 'k3', label: 'Kids 3' }].map((slot, n) => ({ ...slot, role_id: 'r2', sort_order: n, row_version: 1, archived: false }));
  let kidsVersion = 5;
  const roles = () => [{ id: 'r1', name: 'Father', sort_order: 0, archived: false, row_version: 3, headcount: 1 }, { id: 'r2', name: 'Kids', sort_order: 1, archived: false, row_version: kidsVersion, headcount: kids.filter(slot => !slot.archived).length }];
  const handlers: Record<string, Handler> = {
    list_roles: () => roles(),
    list_slots: input => input.role_id === 'r1' ? [{ id: 'f', role_id: 'r1', label: 'Father 1', sort_order: 0, row_version: 1, archived: false }] : kids.filter(slot => !slot.archived),
    list_assignments: () => [
      { id: 'a1', slot_id: 'k2', workspace_candidate_id: 'p1', sort_order: 1, presentation_notes: 'Strong read', slide_wording: { name_or_id: 'Lina A.' }, row_version: 4, shortlist_included: true, final_included: true, position: 'main' },
      { id: 'a2', slot_id: 'k2', workspace_candidate_id: 'p2', sort_order: 0, presentation_notes: null, slide_wording: {}, row_version: 2, shortlist_included: false, final_included: false, position: 'option' },
      { id: 'a3', slot_id: 'k1', workspace_candidate_id: 'p3', sort_order: 0, presentation_notes: null, slide_wording: {}, row_version: 1, shortlist_included: false, final_included: false, position: 'option' }],
    resize_role_slots: input => {
      const body = input.body as { desired_count: number; retire_slot_ids?: string[] };
      if (options.replay) return roles()[1];
      if (body.retire_slot_ids) kids = kids.map(slot => body.retire_slot_ids!.includes(slot.id) ? { ...slot, archived: true } : slot);
      else kids = [...kids, { id: 'k-new', label: 'Kids 4', role_id: 'r2', sort_order: kids.length, row_version: 1, archived: false }];
      kidsVersion += 1; return roles()[1];
    },
    get_workspace: () => ({ row_version: 11 }),
    reorder_workspace: () => ({ id: W }),
    list_copies: () => ({ copies: options.copy ? [{ id: 'c1', slot_ids: options.copy }] : [] }),
    set_copy_slots: () => ({}),
    cast_slot_bulk: input => {
      if (options.failCast) throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Central casting is unavailable.', 503);
      const people = (input.body as { people: { workspace_candidate_id: string }[] }).people;
      return { slot: { id: 'k-new', role_id: 'r2', label: 'Kids 4', row_version: 2 }, changed: true, removed_assignment_ids: [], demoted_assignment_ids: [],
        people: people.map((person, index) => ({ index, candidate_id: `c-${person.workspace_candidate_id}`, workspace_candidate_id: person.workspace_candidate_id, assignment_id: `new-${person.workspace_candidate_id}`, outcome: 'created', added_to_presentation: false })),
        assignments: people.map(person => ({ id: `new-${person.workspace_candidate_id}`, slot_id: 'k-new', workspace_candidate_id: person.workspace_candidate_id, position: 'option', shortlist_included: false, final_included: false, presentation_notes: null, internal_notes: null, row_version: 1 })) };
    },
    update_assignment: () => ({}),
  };
  return { handlers, slots: () => kids };
}

test('planSlotInsert puts the new slot just before or after the source', () => {
  const slots = [{ id: 'a', sort_order: 0, archived: false }, { id: 'b', sort_order: 1, archived: false }, { id: 'x', sort_order: 1, archived: true }, { id: 'c', sort_order: 2, archived: false }];
  assert.deepEqual(planSlotInsert(slots, 'b', 'n', 'before'), ['a', 'n', 'b', 'c']);
  assert.deepEqual(planSlotInsert(slots, 'b', 'n', 'after'), ['a', 'b', 'n', 'c']);
  assert.deepEqual(planSlotInsert(slots, 'c', 'n', 'after'), ['a', 'b', 'c', 'n']);
  assert.deepEqual(planSlotInsert(slots, 'a', 'n', 'before'), ['n', 'a', 'b', 'c']);
  assert.throws(() => planSlotInsert(slots, 'x', 'n', 'after'), /no longer/u);
});

test('castOnSlide lists the slide cast once each, in slide order, by library person', () => {
  const rows = [{ id: 'a1', slot_id: 's', workspace_candidate_id: 'p1', sort_order: 2 }, { id: 'a2', slot_id: 's', workspace_candidate_id: 'p2', sort_order: 1 },
    { id: 'a3', slot_id: 's', workspace_candidate_id: 'p3', sort_order: 0, archived: true }, { id: 'a4', slot_id: 'other', workspace_candidate_id: 'p4' }, { id: 'a5', slot_id: 's', workspace_candidate_id: 'gone' }];
  const pool = [{ id: 'p1', candidate_id: 'c1' }, { id: 'p2', candidate_id: 'c2' }, { id: 'p3', candidate_id: 'c3' }, { id: 'p4', candidate_id: 'c4' }];
  assert.deepEqual(castOnSlide('s', rows, pool).map(row => [row.assignmentId, row.candidateId]), [['a2', 'c2'], ['a1', 'c1']]);
  assert.deepEqual(castOnSlide('empty', rows, pool), []);
  assert.match(insertWords('Kids', 'Kids 2', 'before', 0).label, /Add a Kids slide above Kids 2$/u);
  assert.match(insertWords('Kids', 'Kids 2', 'after', 2).done, /below Kids 2 with 2 people in the Selection/u);
});

test('an empty slide below: one more slot for the role, placed right after the source, nobody carried', async () => {
  const world = workspace(); const run = fake(world.handlers);
  const result = await organiseSlides(run.ctx, W, { duplicate_slot_id: 'k2', duplicate_position: 'after' }, KEY) as Record<string, unknown>;
  assert.equal(result.status, 'applied');
  assert.deepEqual(result.slide, { slot_id: 'k-new', role_id: 'r2', label: 'Kids 4', position: 'after', source_slot_id: 'k2' });
  assert.deepEqual(result.carried, []);
  const writes = run.writes();
  assert.deepEqual(writes.map(row => row.name), ['resize_role_slots', 'reorder_workspace']);
  assert.deepEqual(writes[0].input.body, { row_version: 5, desired_count: 4 }, 'headcount 3 → 4, nothing retired');
  assert.deepEqual(writes[1].input.body, { row_version: 11, slot_ids_by_role: { r2: ['k1', 'k2', 'k-new', 'k3'] } });
  assert.ok(!run.names().includes('list_assignments'), 'nothing to carry, so the cast is not even read');
  assert.equal(new Set(writes.map(row => row.input.idempotency_key)).size, writes.length, 'one key per step');
  // Undo is the slide deletion of the new slot.
  assert.deepEqual((result.next_actions as { arguments: { body: unknown } }[])[0].arguments.body, { delete_slot_ids: ['k-new'] });
});

test('a slide added after the last slot needs no reorder; one in a copy joins that copy', async () => {
  const last = fake(workspace().handlers);
  await organiseSlides(last.ctx, W, { duplicate_slot_id: 'k3' }, KEY);
  assert.deepEqual(last.writes().map(row => row.name), ['resize_role_slots'], 'default position is after; the new slot is already last');
  const inCopy = fake(workspace({ copy: ['k2', 'f'] }).handlers);
  const result = await organiseSlides(inCopy.ctx, W, { duplicate_slot_id: 'k2', duplicate_position: 'before' }, KEY) as Record<string, unknown>;
  const writes = inCopy.writes();
  assert.deepEqual(writes.map(row => row.name), ['resize_role_slots', 'reorder_workspace', 'set_copy_slots']);
  assert.deepEqual((writes[1].input.body as Record<string, unknown>).slot_ids_by_role, { r2: ['k1', 'k-new', 'k2', 'k3'] });
  assert.deepEqual(writes[2].input, { copy_id: 'c1', idempotency_key: writes[2].input.idempotency_key, body: { row_version: 11, slot_ids: ['k2', 'f', 'k-new'] } });
  assert.match(String(result.summary), /in the same copy/u);
});

test('carried cast: one bulk step into the Selection with their notes, then their slide wording; picture stays with the person', async () => {
  const run = fake(workspace().handlers);
  const result = await organiseSlides(run.ctx, W, { duplicate_slot_id: 'k2', duplicate_position: 'after', carry_assignment_ids: ['a1', 'a2'] }, KEY) as Record<string, unknown>;
  const bulk = run.calls.find(row => row.name === 'cast_slot_bulk')!;
  assert.deepEqual(bulk.input.body, { slot_id: 'k-new', lane: 'pool', people: [
    { workspace_candidate_id: 'p2', sort_order: 0 },
    { workspace_candidate_id: 'p1', sort_order: 1, presentation_notes: 'Strong read' }] }, 'slide order kept; Final/Main are not carried (they start in the Selection)');
  const wording = run.calls.filter(row => row.name === 'update_assignment');
  assert.deepEqual(wording.map(row => [row.input.assignment_id, row.input.body]), [['new-p1', { row_version: 1, slide_wording: { name_or_id: 'Lina A.' } }]], 'only people with wording are updated');
  assert.deepEqual(result.carried, [
    { from_assignment_id: 'a2', assignment_id: 'new-p2', workspace_candidate_id: 'p2' },
    { from_assignment_id: 'a1', assignment_id: 'new-p1', workspace_candidate_id: 'p1' }]);
  assert.ok(!run.names().includes('set_picture'), 'the picture belongs to the person in this project, so nothing is copied');
});

test('cast that are not on the slide, or a mixed body, are refused before any write', async () => {
  const run = fake(workspace().handlers);
  await assert.rejects(organiseSlides(run.ctx, W, { duplicate_slot_id: 'k2', carry_assignment_ids: ['a3'] }, KEY), /not on that slide: a3/u);
  assert.equal(run.writes().length, 0);
  await assert.rejects(organiseSlides(fake(workspace().handlers).ctx, W, { duplicate_slot_id: 'k2', hide_slot_ids: ['k1'] }, KEY), /on its own/u);
  await assert.rejects(organiseSlides(fake(workspace().handlers).ctx, W, { duplicate_slot_id: 'k2', duplicate_position: 'middle' }, KEY), /before or after/u);
  await assert.rejects(organiseSlides(fake(workspace().handlers).ctx, W, { duplicate_slot_id: 'nope' }, KEY), /not an active slide/u);
});

test('a failure after the slot was added takes the new slide out again, then reports the failure', async () => {
  const world = workspace({ failCast: true }); const run = fake(world.handlers);
  await assert.rejects(organiseSlides(run.ctx, W, { duplicate_slot_id: 'k2', carry_assignment_ids: ['a1'] }, KEY), /unavailable/u);
  const resizes = run.calls.filter(row => row.name === 'resize_role_slots');
  assert.equal(resizes.length, 2);
  assert.deepEqual(resizes[1].input.body, { row_version: 6, desired_count: 3, retire_slot_ids: ['k-new'] }, 'headcount back to 3');
  assert.deepEqual(world.slots().filter(slot => !slot.archived).map(slot => slot.id), ['k1', 'k2', 'k3']);
});

test('a replayed key that already added the slide says so instead of adding another', async () => {
  const run = fake(workspace({ replay: true }).handlers);
  await assert.rejects(organiseSlides(run.ctx, W, { duplicate_slot_id: 'k2' }, KEY), (error: unknown) => error instanceof DomainError && error.code === 'DUPLICATE_ALREADY_APPLIED');
  assert.deepEqual(run.writes().map(row => row.name), ['resize_role_slots']);
});

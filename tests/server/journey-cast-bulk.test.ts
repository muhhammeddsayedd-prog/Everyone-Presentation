import test from 'node:test';
import { slotsBulkFrom } from './slots-bulk-fake.ts';
import assert from 'node:assert/strict';
import { DomainError } from '@eps/domain';
import { assertOperationInput } from './journey-contract.ts';
import type { JourneyContext, OperationCall } from '../../apps/web/lib/journey/context.ts';
import { castSlot, setNotes } from '../../apps/web/lib/journey/cast-bulk.ts';
import { castPeople } from '../../apps/web/lib/journey/writes-casting.ts';
import { addPerson } from '../../apps/web/lib/journey/writes-setup.ts';
import { handleCastingRequest, isCastingRoute } from '../../apps/web/lib/casting-http.ts';
import { castingBulkError } from '../../packages/central/src/casting.ts';
import { parseAssignmentNotesBulk, parseCastSlotBulk } from '../../packages/domain/src/casting-bulk.ts';
import type { CastingOperations } from '../../packages/domain/src/casting-types.ts';

// Cycle 14 bulk casting (m66): a whole slot, or many notes, in one operation call.
const KEY = 'cast-bulk-key-0123456789'; const W = 'workspace-1';
type Handler = (input: Record<string, unknown>) => unknown;
function fake(handlers: Record<string, Handler>) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const call: OperationCall = async (name, input = {}) => {
    calls.push({ name, input });
    assertOperationInput(name, input); // every internal call must match the schema of the operation it names
    const handler = handlers[name] ?? (name === 'cast_slots_bulk' && handlers.cast_slot_bulk ? slotsBulkFrom(handlers.cast_slot_bulk as never, single => calls.push({ name: 'cast_slot_bulk', input: single })) : undefined);
    if (!handler) throw new Error(`unexpected operation ${name}`);
    const value = handler(input) as { data?: unknown };
    return (value && typeof value === 'object' && 'data' in value ? value : { data: value, page: { next_cursor: null } }) as never;
  };
  const ctx: JourneyContext = { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() } };
  return { ctx, calls, count: (name: string) => calls.filter(row => row.name === name).length, find: (name: string) => calls.filter(row => row.name === name) };
}
type Person = { candidate_id?: string; workspace_candidate_id?: string; position?: string; lane?: string; presentation_notes?: string | null };
/** Stands in for eps_cast_slot_bulk: answers the shape the database returns for the people it was sent. */
function slotBulk(options: { unfit?: (person: Person) => boolean } = {}): Handler {
  return input => {
    const body = input.body as { slot_id?: string; role_id?: string; people: Person[]; remove_assignment_ids?: string[] };
    const unfit = body.people.flatMap((person, index) => options.unfit?.(person) && !(person as { override_requirements?: boolean }).override_requirements ? [index] : []);
    if (unfit.length) throw new DomainError('ROLE_REQUIREMENTS_NOT_MET', `${unfit.length} of ${body.people.length} people do not fit the Mother requirements, so nothing was changed.`, 409, { people: unfit });
    const slot = body.slot_id ?? `slot-of-${body.role_id}`;
    const pool = (person: Person) => person.workspace_candidate_id ?? `wc-${person.candidate_id}`;
    return { slot: { id: slot, role_id: 'r1', label: `Label ${slot}`, sort_order: 0, row_version: 2, archived: false }, changed: true,
      people: body.people.map((person, index) => ({ index, candidate_id: person.candidate_id ?? 'c-known', workspace_candidate_id: pool(person), assignment_id: `a-${slot}-${index}`,
        outcome: 'created', added_to_presentation: !person.workspace_candidate_id })),
      removed_assignment_ids: body.remove_assignment_ids ?? [], demoted_assignment_ids: [],
      assignments: body.people.map((person, index) => ({ id: `a-${slot}-${index}`, workspace_id: W, slot_id: slot, workspace_candidate_id: pool(person), position: person.position ?? 'option',
        // m69d: Main/Backup or lane final put the person in Final (which implies picked).
        shortlist_included: person.lane !== undefined && person.lane !== 'shortlist' || person.position === 'main' || person.position === 'backup',
        final_included: person.lane === 'final' || person.position === 'main' || person.position === 'backup', presentation_notes: person.presentation_notes ?? null, internal_notes: null, slide_wording: {}, sort_order: index, row_version: 1, archived: false })) };
  };
}
const summary = () => ({ assignment_count: { shortlist: 10, selection: 6, final: 3 } });

test('cast_slot places a whole role of 10 people with notes in ONE bulk call (plus one lane count), and a retry sends the same key', async () => {
  const people = Array.from({ length: 10 }, (_, i) => ({ candidate_id: `c${i}`, position: i === 0 ? 'main' : i < 3 ? 'backup' : 'option',
    lane: i < 3 ? 'final' : i < 6 ? 'selection' : 'shortlist', presentation_notes: `Note ${i}`, internal_notes: `Internal ${i}` }));
  const first = fake({ cast_slot_bulk: slotBulk(), get_workspace_summary: summary });
  const result = await castSlot(first.ctx, W, { role_id: 'r1', people }, KEY);
  assert.deepEqual(first.calls.map(row => row.name), ['cast_slot_bulk', 'get_workspace_summary']);
  assert.deepEqual((first.calls[0].input.body as { people: unknown[] }).people, people, 'the people go through unchanged');
  assert.equal(result.status, 'applied'); assert.equal(result.people.length, 10);
  assert.equal(result.people[0].position, 'main'); assert.equal(result.people[0].lane, 'final'); assert.equal(result.people[9].lane, 'pool'); assert.equal(result.people[9].position, null);
  assert.match(result.summary, /10 placed/u); assert.match(result.summary, /Selection 10, Shortlist 6, Final 3/u); assert.deepEqual(result.lanes, { pool: 10, picked: 6, final: 3 });
  const retry = fake({ cast_slot_bulk: slotBulk(), get_workspace_summary: summary });
  await castSlot(retry.ctx, W, { role_id: 'r1', people }, KEY);
  assert.equal(retry.calls[0].input.idempotency_key, first.calls[0].input.idempotency_key, 'a retry replays the same transaction');
  await assert.rejects(castSlot(first.ctx, W, { people }, KEY), { code: 'VALIDATION_FAILED' });
  await assert.rejects(castSlot(first.ctx, W, { role_id: 'r1', people: Array.from({ length: 51 }, (_, i) => ({ candidate_id: `c${i}` })) }, KEY), { code: 'VALIDATION_FAILED' });
});

test('cast_slot changes nothing when people do not fit, names them, and offers the override for exactly those people', async () => {
  const run = fake({ cast_slot_bulk: slotBulk({ unfit: person => person.candidate_id === 'c2' || person.candidate_id === 'c4' }), get_workspace_summary: summary });
  const people = ['c1', 'c2', 'c3', 'c4'].map(id => ({ candidate_id: id }));
  const result = await castSlot(run.ctx, W, { slot_id: 's1', people }, KEY);
  assert.equal(result.status, 'needs_confirmation'); assert.deepEqual(result.unfit_people, [1, 3]);
  assert.match(result.summary, /^Nothing was changed\./u);
  assert.equal(run.count('get_workspace_summary'), 0);
  const again = (result.next_actions[0].arguments.body as { people: { override_requirements?: boolean }[] }).people;
  assert.deepEqual(again.map(person => person.override_requirements === true), [false, true, false, true]);
});

test('cast_people reads the presentation once and writes every slot in one call, one transaction per slot (not 6-12 calls per move)', async () => {
  const assignments = [{ id: 'old', slot_id: 's1', workspace_candidate_id: 'wc1', position: 'main', shortlist_included: true, row_version: 2 }];
  const run = fake({ list_assignments: () => assignments, list_workspace_candidates: () => [{ id: 'wc1', candidate_id: 'c1', row_version: 1 }],
    list_slots: input => input.role_id === 'r2' ? [{ id: 's3', role_id: 'r2', label: 'Son 1', row_version: 1, archived: false }, { id: 's4', role_id: 'r2', label: 'Son 2', row_version: 1, archived: false }] : [],
    cast_slot_bulk: slotBulk(), get_workspace_summary: summary });
  const moves = [
    ...Array.from({ length: 10 }, (_, i) => ({ candidate_id: `m${i}`, slot_id: 's1', lane: 'selection' })),
    { candidate_id: 'm0', slot_id: 's1', position: 'main' }, // same person again: merged, not sent twice
    { candidate_id: 'm1', slot_id: 's1', position: 'main' }, // a later Main in the same batch: m0 stays Main (m69d: several Mains)
    { candidate_id: 'k1', role_id: 'r2' }, { candidate_id: 'k2', role_id: 'r2' }, // fill the empty slots of the role, one each
    { remove: true, assignment_id: 'old' },
  ];
  const result = await castPeople(run.ctx, W, { moves }, KEY);
  assert.equal(run.count('cast_slot_bulk'), 3, 'one slot write each: s1, s3, s4');
  assert.equal(run.count('cast_slots_bulk'), 1, 'cycle 15: the three slots go in one call');
  assert.equal(run.count('list_assignments'), 1); assert.equal(run.count('list_workspace_candidates'), 1); assert.equal(run.count('list_slots'), 1);
  assert.equal(run.calls.filter(row => row.name !== 'cast_slot_bulk').length, 5, '3 reads + 1 call for every slot + 1 lane count, for 15 moves');
  for (const forbidden of ['create_assignment', 'update_assignment', 'set_slot_main', 'remove_assignment', 'add_workspace_candidate']) assert.equal(run.count(forbidden), 0, forbidden);
  const s1 = run.find('cast_slot_bulk').find(row => (row.input.body as { slot_id: string }).slot_id === 's1')!.input.body as { people: Person[]; remove_assignment_ids: string[] };
  assert.equal(s1.people.length, 10); assert.deepEqual(s1.remove_assignment_ids, ['old']);
  assert.deepEqual(s1.people.filter(person => person.position).map(person => [person.candidate_id, person.position]), [['m0', 'main'], ['m1', 'main']]);
  assert.deepEqual(run.find('cast_slot_bulk').slice(1).map(row => [(row.input.body as { slot_id: string }).slot_id, (row.input.body as { people: Person[] }).people[0].candidate_id]), [['s3', 'k1'], ['s4', 'k2']]);
  assert.equal(new Set(run.find('cast_slot_bulk').map(row => row.input.idempotency_key)).size, 3, 'each slot has its own derived key');
  assert.deepEqual(result.results.map(row => row.status), [...Array(14).fill('placed'), 'removed']);
  assert.match(result.summary, /15 of 15 moves applied in 3 slots/u);
});

test('cast_people applies the people who fit and asks about the rest of that slot only', async () => {
  const run = fake({ list_assignments: () => [], list_workspace_candidates: () => [], cast_slot_bulk: slotBulk({ unfit: person => person.candidate_id === 'x2' }), get_workspace_summary: summary });
  const result = await castPeople(run.ctx, W, { moves: [{ candidate_id: 'x1', slot_id: 's1' }, { candidate_id: 'x2', slot_id: 's1' }, { candidate_id: 'x3', slot_id: 's1' }] }, KEY);
  assert.equal(run.count('cast_slot_bulk'), 2);
  const retry = run.find('cast_slot_bulk')[1].input;
  assert.deepEqual((retry.body as { people: Person[] }).people.map(person => person.candidate_id), ['x1', 'x3']);
  assert.notEqual(retry.idempotency_key, run.find('cast_slot_bulk')[0].input.idempotency_key);
  assert.deepEqual(result.results.map(row => row.status), ['placed', 'needs_confirmation', 'placed']);
  assert.match(String(result.results[1].reason), /override_requirements/u);
});

test('cast_people sends the role with a given slot (the database refuses a slot of another role) and refuses one slot given with two roles', async () => {
  const handlers = { list_assignments: () => [], list_workspace_candidates: () => [], cast_slot_bulk: slotBulk(), get_workspace_summary: summary };
  const run = fake(handlers);
  await castPeople(run.ctx, W, { moves: [{ candidate_id: 'x1', slot_id: 's1', role_id: 'r1' }, { candidate_id: 'x2', slot_id: 's1' }] }, KEY);
  assert.deepEqual(run.find('cast_slot_bulk').map(row => row.input.body), [{ slot_id: 's1', role_id: 'r1', people: [{ candidate_id: 'x1' }, { candidate_id: 'x2' }] }]);
  const mixed = fake(handlers);
  await assert.rejects(castPeople(mixed.ctx, W, { moves: [{ candidate_id: 'x1', slot_id: 's1', role_id: 'r1' }, { candidate_id: 'x2', slot_id: 's1', role_id: 'r2' }] }, KEY),
    (error: DomainError) => error.code === 'VALIDATION_FAILED' && /two different role_id/u.test(error.message));
  assert.equal(mixed.count('cast_slot_bulk'), 0, 'nothing is written');
});

test('set_notes saves many notes in one call', async () => {
  const notes = Array.from({ length: 40 }, (_, i) => ({ assignment_id: `a${i}`, presentation_notes: `Note ${i}`, internal_notes: null }));
  const run = fake({ set_assignment_notes_bulk: input => ({ workspace_id: W, changed_count: 38,
    assignments: (input.body as { notes: { assignment_id: string }[] }).notes.map(row => ({ id: row.assignment_id, slot_id: 's1', presentation_notes: 'x', internal_notes: null, row_version: 2 })) }) });
  const result = await setNotes(run.ctx, W, { notes }, KEY);
  assert.deepEqual(run.calls.map(row => row.name), ['set_assignment_notes_bulk']);
  assert.equal(result.assignments.length, 40); assert.match(result.summary, /38 of 40/u);
  await assert.rejects(setNotes(run.ctx, W, { notes: [] }, KEY), { code: 'VALIDATION_FAILED' });
});

test('add_person with a slot or role really places the person (one bulk call), and still asks before overriding requirements', async () => {
  const created = () => ({ id: 'c9', possible_duplicate: false, facts: { name: 'Omar' } });
  const placed = fake({ create_candidate: created, cast_slot_bulk: slotBulk() });
  const result = await addPerson(placed.ctx, W, { facts: { name: 'Omar' }, slot_id: 's7' }, KEY);
  assert.equal(placed.count('add_workspace_candidate'), 0);
  assert.deepEqual(placed.find('cast_slot_bulk')[0].input.body, { slot_id: 's7', people: [{ candidate_id: 'c9' }] });
  assert.equal(result.status, 'added'); assert.equal(result.assignment_id, 'a-s7-0'); assert.equal(result.workspace_candidate_id, 'wc-c9');
  assert.match(result.summary, /placed in Label s7/u);
  const refused = fake({ create_candidate: created, cast_slot_bulk: slotBulk({ unfit: () => true }) });
  const asked = await addPerson(refused.ctx, W, { facts: { name: 'Omar' }, role_id: 'r2' }, KEY);
  assert.equal(asked.status, 'needs_confirmation'); assert.equal(asked.assignment_id, null);
  const confirmed = fake({ create_candidate: created, cast_slot_bulk: slotBulk({ unfit: () => true }) });
  const forced = await addPerson(confirmed.ctx, W, { facts: { name: 'Omar' }, role_id: 'r2', override_requirements: true }, KEY);
  assert.equal(forced.status, 'added');
  assert.deepEqual(confirmed.find('cast_slot_bulk')[0].input.body, { role_id: 'r2', people: [{ candidate_id: 'c9', override_requirements: true }] });
  const loose = fake({ create_candidate: created, add_workspace_candidate: () => ({ id: 'wc9' }) });
  const plain = await addPerson(loose.ctx, W, { facts: { name: 'Omar' } }, KEY);
  assert.equal(plain.assignment_id, null); assert.equal(loose.count('cast_slot_bulk'), 0); assert.doesNotMatch(plain.summary, /placed/u);
});

test('the bulk parsers refuse two Mains, more than 50 people and repeated notes before any database call', () => {
  // m69d: several Mains are allowed; Main/Backup in the everyone lane are refused (they put a person in Final).
  assert.doesNotThrow(() => parseCastSlotBulk({ slot_id: 's', people: [{ candidate_id: 'a', position: 'main' }, { candidate_id: 'b', position: 'main' }] }));
  assert.throws(() => parseCastSlotBulk({ slot_id: 's', people: [{ candidate_id: 'a', position: 'main', lane: 'pool' }] }), /Main and Backup are only in Final/u);
  assert.equal(parseCastSlotBulk({ slot_id: 's', lane: 'picked', people: [{ candidate_id: 'a' }] }).lane, 'selection');
  assert.throws(() => parseCastSlotBulk({ slot_id: 's', people: Array.from({ length: 51 }, (_, i) => ({ candidate_id: `c${i}` })) }), /at most 50/u);
  assert.throws(() => parseCastSlotBulk({ people: [{ candidate_id: 'a' }] }), /slot_id or role_id/u);
  assert.throws(() => parseCastSlotBulk({ slot_id: 's', people: [{ candidate_id: 'a', workspace_candidate_id: 'b' }] }), /exactly one/u);
  assert.throws(() => parseAssignmentNotesBulk({ notes: [{ assignment_id: 'a', presentation_notes: 'x' }, { assignment_id: 'a', internal_notes: 'y' }] }), /same assignment twice/u);
  assert.throws(() => parseAssignmentNotesBulk({ notes: [{ assignment_id: 'a' }] }), /presentation_notes or internal_notes/u);
  assert.deepEqual(parseCastSlotBulk({ role_id: 'r', replace: true, people: [] }), { role_id: 'r', replace: true, people: [] });
});

test('bulk refusals from the database keep their plain message; other errors fall through', () => {
  const detail = (value: Record<string, unknown>) => JSON.stringify(value);
  const fit = castingBulkError({ code: 'P0001', message: 'ROLE_REQUIREMENTS_NOT_MET', details: detail({ status: 409, message: '2 of 10 people do not fit the Mother requirements.', people: [1, 4] }) });
  assert.equal(fit?.code, 'ROLE_REQUIREMENTS_NOT_MET'); assert.equal(fit?.status, 409); assert.deepEqual(fit?.details, { people: [1, 4] });
  assert.match(fit!.message, /2 of 10 people/u);
  const mains = castingBulkError({ code: 'P0001', message: 'VALIDATION_FAILED', details: detail({ status: 400, message: 'A slot has at most one Main: people[0] and people[3] are both main.' }) });
  assert.equal(mains?.status, 400); assert.match(mains!.message, /people\[3\]/u);
  const stale = castingBulkError({ code: 'P0001', message: 'STALE_RESOURCE_VERSION', details: detail({ status: 409, message: 'Slot changed.', current_row_version: 9 }) });
  assert.deepEqual(stale?.details, { current_row_version: 9 });
  assert.match(castingBulkError({ code: 'P0001', message: 'IDEMPOTENCY_KEY_REUSED', details: '{}' })!.message, /new key/u);
  assert.equal(castingBulkError({ code: 'P0001', message: 'SOMETHING_ELSE', details: '{}' }), null);
  assert.equal(castingBulkError({ code: '42501', message: 'permission denied' }), null);
});

test('the bulk routes reach the casting service with the acting user and the key; a composition without them says so', async () => {
  const actor = { principal_id: 'verified-acting-user' }; const context = { requestId: 'r1', clientType: 'mcp' as const, idempotencyKey: 'stable-bulk-intent-key' };
  const request = (path: string, body: unknown) => new Request(`http://127.0.0.1/api/v1/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const calls: unknown[][] = [];
  const service = { castSlotBulk: async (...args: unknown[]) => { calls.push(['castSlotBulk', ...args]); return {}; },
    setAssignmentNotesBulk: async (...args: unknown[]) => { calls.push(['setAssignmentNotesBulk', ...args]); return {}; } } as unknown as CastingOperations;
  for (const path of ['workspaces/w/assignment-batches', 'workspaces/w/assignment-notes']) assert.equal(isCastingRoute(path.split('/')), true);
  const slot = { slot_id: 's', people: [{ candidate_id: 'c', position: 'main', presentation_notes: 'Strong read' }] };
  await handleCastingRequest(request('workspaces/w/assignment-batches', slot), ['workspaces', 'w', 'assignment-batches'], actor, service, context);
  await handleCastingRequest(request('workspaces/w/assignment-notes', { notes: [{ assignment_id: 'a', internal_notes: null }] }), ['workspaces', 'w', 'assignment-notes'], actor, service, context);
  assert.deepEqual(calls, [['castSlotBulk', actor, 'w', slot, context], ['setAssignmentNotesBulk', actor, 'w', { notes: [{ assignment_id: 'a', internal_notes: null }] }, context]]);
  await assert.rejects(handleCastingRequest(request('workspaces/w/assignment-batches', slot), ['workspaces', 'w', 'assignment-batches'], actor, {} as CastingOperations, context), { code: 'FEATURE_NOT_IMPLEMENTED' });
  await assert.rejects(handleCastingRequest(request('workspaces/w/assignment-batches', { ...slot, forged: true }), ['workspaces', 'w', 'assignment-batches'], actor, service, context), DomainError);
  // Cycle 15: many slots in one call.
  const many = { groups: [{ body: slot, idempotency_key: 'slot-group-key-0001' }], stop_on_error: false };
  const batch = { castSlotsBulk: async (...args: unknown[]) => { (calls as unknown[][]).push(['castSlotsBulk', ...args]); return {}; } } as unknown as CastingOperations;
  assert.equal(isCastingRoute(['workspaces', 'w', 'slot-batches']), true);
  await handleCastingRequest(request('workspaces/w/slot-batches', many), ['workspaces', 'w', 'slot-batches'], actor, batch, context);
  assert.deepEqual((calls as unknown[][]).at(-1), ['castSlotsBulk', actor, 'w', many, context] as unknown[]);
  await assert.rejects(handleCastingRequest(request('workspaces/w/slot-batches', many), ['workspaces', 'w', 'slot-batches'], actor, {} as CastingOperations, context), { code: 'FEATURE_NOT_IMPLEMENTED' });
  await assert.rejects(handleCastingRequest(request('workspaces/w/slot-batches', { groups: [] }), ['workspaces', 'w', 'slot-batches'], actor, batch, context), DomainError);
});

// Package I (Add to role): add_only places people only where they are not yet, and reports each person on its own.
test('cast_people add_only leaves someone already on the slide exactly as they are and places the rest', async () => {
  const assignments = [{ id: 'on-s1', slot_id: 's1', workspace_candidate_id: 'wc1', position: 'option', shortlist_included: false, final_included: false, row_version: 3 }];
  const run = fake({ list_assignments: () => assignments, list_workspace_candidates: () => [{ id: 'wc1', candidate_id: 'c1', row_version: 1 }], cast_slot_bulk: slotBulk(), get_workspace_summary: summary });
  // c1 is on s1 already (refused there, even with a lane that would have changed them) but may join s2; c2 is new.
  const result = await castPeople(run.ctx, W, { add_only: true, moves: [{ candidate_id: 'c1', slot_id: 's1', lane: 'picked' }, { candidate_id: 'c1', slot_id: 's2' }, { candidate_id: 'c2', slot_id: 's1' }] }, KEY);
  const bodies = run.find('cast_slot_bulk').map(row => row.input.body as { slot_id: string; people: Person[] });
  assert.deepEqual(bodies.map(body => [body.slot_id, body.people.map(person => person.candidate_id)]).sort(), [['s1', ['c2']], ['s2', ['c1']]], 'c1 is never sent for s1');
  assert.deepEqual(result.results.map(row => row.status), ['already_on_slide', 'placed', 'placed']);
  assert.match(result.summary, /2 of 3 moves applied in 2 slots \(1 already on that slide\)/u);
});

test('cast_people add_only reports one person listed twice for the same slide once, and a role whose every slide has them', async () => {
  const assignments = [{ id: 'a', slot_id: 's3', workspace_candidate_id: 'wc1', position: 'option', shortlist_included: false, final_included: false, row_version: 1 }];
  const run = fake({ list_assignments: () => assignments, list_workspace_candidates: () => [{ id: 'wc1', candidate_id: 'c1', row_version: 1 }],
    list_slots: () => [{ id: 's3', role_id: 'r2', label: 'Son 1', row_version: 1, archived: false }], cast_slot_bulk: slotBulk(), get_workspace_summary: summary });
  const result = await castPeople(run.ctx, W, { add_only: true, moves: [{ candidate_id: 'x', slot_id: 's1' }, { candidate_id: 'x', slot_id: 's1' }, { candidate_id: 'c1', role_id: 'r2' }] }, KEY);
  assert.deepEqual(result.results.map(row => row.status), ['placed', 'already_on_slide', 'already_on_slide']);
  assert.equal(run.count('cast_slot_bulk'), 1);
});

test('cast_people add_only with only a role leaves someone already in that role where they are (a second slide needs slot_id)', async () => {
  const assignments = [{ id: 'a', slot_id: 's3', workspace_candidate_id: 'wc1', position: 'option', shortlist_included: false, final_included: false, row_version: 1 }];
  const run = fake({ list_assignments: () => assignments, list_workspace_candidates: () => [{ id: 'wc1', candidate_id: 'c1', row_version: 1 }],
    list_slots: () => [{ id: 's3', role_id: 'r2', label: 'Son 1', row_version: 1, archived: false }, { id: 's4', role_id: 'r2', label: 'Son 2', row_version: 1, archived: false }],
    cast_slot_bulk: slotBulk(), get_workspace_summary: summary });
  const result = await castPeople(run.ctx, W, { add_only: true, moves: [{ candidate_id: 'c1', role_id: 'r2' }] }, KEY);
  assert.equal(run.count('cast_slot_bulk'), 0);
  assert.equal(result.results[0].status, 'already_on_slide'); assert.equal(result.results[0].slot_id, 's3');
  // Naming the other slide still adds them there.
  const second = fake({ list_assignments: () => assignments, list_workspace_candidates: () => [{ id: 'wc1', candidate_id: 'c1', row_version: 1 }], cast_slot_bulk: slotBulk(), get_workspace_summary: summary });
  const placed = await castPeople(second.ctx, W, { add_only: true, moves: [{ candidate_id: 'c1', role_id: 'r2', slot_id: 's4' }] }, KEY);
  assert.equal(placed.results[0].status, 'placed'); assert.equal(placed.results[0].slot_id, 's4');
});

// Cycle 15 (A9): a retry of the same request after its slot was committed must not place the person on a second slide.
test('cast_people add_only retried with the same key after a committed slot places each person once', async () => {
  const assignments: { id: string; slot_id: string; workspace_candidate_id: string; position: string; shortlist_included: boolean; final_included: boolean; row_version: number }[] = [];
  const keys: string[] = []; const bulk = slotBulk();
  let failSecond = true;
  const handlers = { list_assignments: () => assignments, list_workspace_candidates: () => [{ id: 'wc1', candidate_id: 'c1', row_version: 1 }, { id: 'wc2', candidate_id: 'c2', row_version: 1 }],
    list_slots: (input: Record<string, unknown>) => input.role_id === 'r2'
      ? [{ id: 's3', role_id: 'r2', label: 'Son 1', row_version: 1, archived: false }, { id: 's4', role_id: 'r2', label: 'Son 2', row_version: 1, archived: false }]
      : [{ id: 's9', role_id: 'r9', label: 'Mother', row_version: 1, archived: false }],
    get_workspace_summary: summary,
    cast_slot_bulk: (input: Record<string, unknown>) => {
      const body = input.body as { slot_id: string; people: Person[] };
      // The second slot of the first run fails (the answer is lost); the first slot's write stays committed.
      if (body.slot_id === 's9' && failSecond) { failSecond = false; throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Lost answer.', 503); }
      keys.push(`${body.slot_id}:${input.idempotency_key as string}`);
      const answer = bulk(input) as { assignments: { id: string; slot_id: string; workspace_candidate_id: string }[] };
      for (const row of answer.assignments) assignments.push({ ...row, workspace_candidate_id: row.workspace_candidate_id.replace('wc-c', 'wc'), position: 'option', shortlist_included: false, final_included: false, row_version: 1 });
      return answer;
    } };
  const moves = [{ candidate_id: 'c1', role_id: 'r2' }, { candidate_id: 'c2', role_id: 'r9' }];
  const first = await castPeople(fake(handlers).ctx, W, { add_only: true, moves }, KEY);
  assert.deepEqual(first.results.map(row => row.status), ['placed', 'failed']);
  const retry = await castPeople(fake(handlers).ctx, W, { add_only: true, moves }, KEY);
  assert.deepEqual(retry.results.map(row => row.status), ['already_on_slide', 'placed']);
  const c1 = assignments.filter(row => row.workspace_candidate_id === 'wc1');
  assert.equal(c1.length, 1, `c1 is on exactly one slide of the role, got ${c1.map(row => row.slot_id).join(', ')}`);
  assert.deepEqual(keys.map(entry => entry.split(':')[0]), ['s3', 's9']);
});

test('cast_people add_only keeps going when one slide cannot be written and reports it on its own people', async () => {
  const bulk = slotBulk();
  const run = fake({ list_assignments: () => [], list_workspace_candidates: () => [], get_workspace_summary: summary,
    cast_slot_bulk: input => { if ((input.body as { slot_id: string }).slot_id === 's1') throw new DomainError('STALE_RESOURCE_VERSION', 'Slot changed.', 409); return bulk(input); } });
  const result = await castPeople(run.ctx, W, { add_only: true, moves: [{ candidate_id: 'a', slot_id: 's1' }, { candidate_id: 'b', slot_id: 's2' }] }, KEY);
  assert.deepEqual(result.results.map(row => [row.status, row.code ?? null]), [['failed', 'STALE_RESOURCE_VERSION'], ['placed', null]]);
  // Without add_only the same failure ends the call, as before.
  const plain = fake({ list_assignments: () => [], list_workspace_candidates: () => [], get_workspace_summary: summary,
    cast_slot_bulk: () => { throw new DomainError('STALE_RESOURCE_VERSION', 'Slot changed.', 409); } });
  await assert.rejects(castPeople(plain.ctx, W, { moves: [{ candidate_id: 'a', slot_id: 's1' }] }, KEY), (error: DomainError) => error.code === 'STALE_RESOURCE_VERSION');
});

test('cast_people add_only refuses removals and a non-boolean flag before anything is read', async () => {
  const run = fake({});
  await assert.rejects(castPeople(run.ctx, W, { add_only: true, moves: [{ remove: true, assignment_id: 'a' }] }, KEY), /add_only places people/u);
  await assert.rejects(castPeople(run.ctx, W, { add_only: 'yes', moves: [{ candidate_id: 'a', slot_id: 's1' }] }, KEY), /add_only must be true or false/u);
  assert.equal(run.calls.length, 0);
});

// Cycle 15: before the database has eps_cast_slots_bulk the operation answers FEATURE_NOT_IMPLEMENTED and the slots go one
// call each, exactly as in cycle 14 (same step keys, so a retry after the migration replays the same slot writes).
test('cast_people falls back to one call per slot when casting many slots at once is not available yet', async () => {
  const keys: string[] = [];
  const single = slotBulk();
  const run = fake({ list_assignments: () => [], list_workspace_candidates: () => [], cast_slot_bulk: input => { keys.push(input.idempotency_key as string); return single(input); },
    cast_slots_bulk: () => { throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Casting many slots in one call is not available yet.', 503); }, get_workspace_summary: summary });
  const result = await castPeople(run.ctx, W, { moves: [{ candidate_id: 'a1', slot_id: 's1' }, { candidate_id: 'a2', slot_id: 's2' }] }, KEY);
  assert.deepEqual(result.results.map(row => row.status), ['placed', 'placed']);
  assert.equal(run.count('cast_slots_bulk'), 1); assert.equal(run.count('cast_slot_bulk'), 2);
  // The same per-slot keys the batch sends.
  const batch = fake({ list_assignments: () => [], list_workspace_candidates: () => [], cast_slot_bulk: slotBulk(), get_workspace_summary: summary });
  await castPeople(batch.ctx, W, { moves: [{ candidate_id: 'a1', slot_id: 's1' }, { candidate_id: 'a2', slot_id: 's2' }] }, KEY);
  assert.deepEqual(batch.find('cast_slots_bulk')[0].input.body && (batch.find('cast_slots_bulk')[0].input.body as { groups: { idempotency_key: string }[] }).groups.map(group => group.idempotency_key), keys);
});

test('cast_people without add_only: a refused slot ends the call after the earlier slots, and later slots are not written', async () => {
  const single = slotBulk();
  const run = fake({ list_assignments: () => [], list_workspace_candidates: () => [], get_workspace_summary: summary,
    cast_slot_bulk: input => { if ((input.body as { slot_id: string }).slot_id === 's2') throw new DomainError('STALE_RESOURCE_VERSION', 'The slot changed.', 409); return single(input); } });
  await assert.rejects(castPeople(run.ctx, W, { moves: [{ candidate_id: 'a1', slot_id: 's1' }, { candidate_id: 'a2', slot_id: 's2' }, { candidate_id: 'a3', slot_id: 's3' }] }, KEY),
    { code: 'STALE_RESOURCE_VERSION' });
  assert.deepEqual(run.find('cast_slot_bulk').map(row => (row.input.body as { slot_id: string }).slot_id), ['s1', 's2'], 's3 is skipped after the refusal');
  assert.equal((run.find('cast_slots_bulk')[0].input.body as { stop_on_error: boolean }).stop_on_error, true);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DomainError } from '../../domain/src/types.ts';
import { parseCopyCreate, parseCopyPatch, parseCopySlotsSet, parseCopyUngroup, copyListDto, parseSlidesHiddenSet, slidesHiddenDto } from '../../domain/src/copies.ts';
import { createBearerUserClient } from '../src/client.ts';
import { createCentralCopies } from '../src/copies.ts';

// Synthetic user, ids and transport only.
const principal = 'c4100000-0000-4000-8000-0000000000a1';
const actor = { principal_id: principal };
const token = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: principal, role: 'authenticated' })).toString('base64url')}.synthetic`;
const code = (expected: string) => (error: unknown) => error instanceof DomainError && error.code === expected;
const ws = 'c4100000-0000-4000-8000-00000000d001';
const slotA = 'c4100000-0000-4000-8000-0000000e0201'; const slotB = 'c4100000-0000-4000-8000-0000000e0202';
const copyId = 'c4100000-0000-4000-8000-0000000c0001';
const copy = { id: copyId, workspace_id: ws, title: 'Opening', subtitle: null, slot_ids: [slotA, slotB], row_version: 1,
  created_at: '2026-12-04T15:02:37.241764+00:00', updated_at: '2026-12-04T15:02:37.241764+00:00' };
const list = (version: number, copies: unknown[] = [copy]) => ({ workspace_id: ws, workspace_row_version: version, copies });

function fixture(reply: () => { data?: unknown; error?: unknown; status?: number }) {
  const calls: { name: string; args: unknown; requestId: string | null; clientType: string | null }[] = [];
  const fetcher: typeof fetch = async (supplied, init) => {
    const url = new URL(typeof supplied === 'string' ? supplied : supplied instanceof URL ? supplied.href : supplied.url);
    if (url.pathname === '/auth/v1/user') return Response.json({ id: principal, role: 'authenticated', is_anonymous: false });
    const headers = new Headers(init?.headers);
    calls.push({ name: url.pathname.split('/').at(-1)!, args: JSON.parse(String(init?.body)), requestId: headers.get('X-EPS-Request-ID'), clientType: headers.get('X-EPS-Client-Type') });
    const { data, error, status } = reply();
    return error ? Response.json(error, { status: status ?? 400 }) : Response.json(data);
  };
  return { client: createBearerUserClient({ url: 'https://synthetic-copies.example.invalid', publishableKey: 'sb_publishable_synthetic-copies', accessToken: token }, { fetch: fetcher }), calls };
}

test('copy parsers: trimmed titles, blank = automatic, bounded distinct slots, workspace row_version required', () => {
  assert.deepEqual(parseCopyCreate({ row_version: 3, slot_ids: [slotA], title: '  Opening  ', subtitle: '   ' }), { row_version: 3, slot_ids: [slotA], title: 'Opening', subtitle: null });
  assert.deepEqual(parseCopyCreate({ row_version: 3, slot_ids: [slotA, slotB] }), { row_version: 3, slot_ids: [slotA, slotB] });
  assert.throws(() => parseCopyCreate({ row_version: 3, slot_ids: [] }), code('VALIDATION_FAILED'));
  assert.throws(() => parseCopyCreate({ row_version: 3, slot_ids: [slotA, slotA] }), code('VALIDATION_FAILED'));
  assert.throws(() => parseCopyCreate({ row_version: 3, slot_ids: ['not-a-slot'] }), code('VALIDATION_FAILED'));
  assert.throws(() => parseCopyCreate({ row_version: 0, slot_ids: [slotA] }), code('VALIDATION_FAILED'));
  assert.throws(() => parseCopyCreate({ row_version: 3, slot_ids: [slotA], colour: 'red' }), code('VALIDATION_FAILED'));
  assert.throws(() => parseCopyCreate({ row_version: 3, slot_ids: [slotA], title: 't'.repeat(121) }), code('VALIDATION_FAILED'));
  assert.throws(() => parseCopyCreate({ row_version: 3, slot_ids: [slotA], title: 'two\nlines' }), code('VALIDATION_FAILED'));
  assert.throws(() => parseCopyCreate({ row_version: 3, slot_ids: Array.from({ length: 201 }, (_, n) => `c4100000-0000-4000-8000-${String(n).padStart(12, '0')}`) }), code('VALIDATION_FAILED'));
  assert.deepEqual(parseCopyPatch({ row_version: 4, title: null }), { row_version: 4, title: null });
  assert.deepEqual(parseCopyPatch({ row_version: 4, subtitle: ' Night ' }), { row_version: 4, subtitle: 'Night' });
  assert.throws(() => parseCopyPatch({ row_version: 4 }), code('VALIDATION_FAILED'));
  assert.deepEqual(parseCopySlotsSet({ row_version: 5, slot_ids: [] }), { row_version: 5, slot_ids: [] });
  assert.throws(() => parseCopySlotsSet({ row_version: 5 }), code('VALIDATION_FAILED'));
  assert.deepEqual(parseCopyUngroup({ row_version: 6 }), { row_version: 6 });
  assert.throws(() => parseCopyUngroup({ row_version: 6, slot_ids: [] }), code('VALIDATION_FAILED'));
});

test('copy DTO: exact keys, one copy per slot, copy_id must be listed', () => {
  assert.deepEqual(copyListDto(list(2), ws), list(2));
  assert.deepEqual(copyListDto({ ...list(2), copy_id: copyId }, ws, true), { ...list(2), copy_id: copyId });
  assert.throws(() => copyListDto({ ...list(2), copy_id: 'c4100000-0000-4000-8000-0000000c0009' }, ws, true), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => copyListDto(list(2), 'c4100000-0000-4000-8000-00000000d002'), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => copyListDto(list(2, [copy, { ...copy, id: 'c4100000-0000-4000-8000-0000000c0002', slot_ids: [slotB] }]), ws), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => copyListDto(list(2, [{ ...copy, created_by: principal }]), ws), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => copyListDto(list(2, [{ ...copy, slot_ids: [] }]), ws), code('CENTRAL_RESPONSE_INVALID'));
});

test('copies central facade: acting user, stable idempotency, RPC names and arguments, acknowledged revision', async () => {
  let reply: { data?: unknown; error?: unknown; status?: number } = { data: list(1, []) };
  const { client, calls } = fixture(() => reply);
  const service = await createCentralCopies(client);
  const trace = { idempotencyKey: 'synthetic-copies-key-000001', requestId: 'synthetic-request-1', clientType: 'mcp' as const };
  assert.deepEqual(await service.listCopies(actor, ws), list(1, []));
  reply = { data: { ...list(2), copy_id: copyId } };
  assert.deepEqual(await service.createCopy(actor, ws, { row_version: 1, slot_ids: [slotA, slotB], title: ' Opening ' }, trace), { ...list(2), copy_id: copyId });
  reply = { data: list(3) };
  await service.updateCopy(actor, copyId, { row_version: 2, title: null }, trace);
  reply = { data: list(4) };
  await service.setCopySlots(actor, copyId, { row_version: 3, slot_ids: [slotA] }, trace);
  reply = { data: list(5, []) };
  await service.ungroupCopy(actor, copyId, { row_version: 4 }, trace);
  assert.deepEqual(calls.map(call => [call.name, call.args]), [
    ['eps_list_copies', { p_workspace_id: ws }],
    ['eps_create_copy', { p_workspace_id: ws, p_input: { row_version: 1, slot_ids: [slotA, slotB], title: 'Opening' }, p_idempotency_key: trace.idempotencyKey }],
    ['eps_update_copy', { p_copy_id: copyId, p_input: { row_version: 2, title: null }, p_idempotency_key: trace.idempotencyKey }],
    ['eps_set_copy_slots', { p_copy_id: copyId, p_input: { row_version: 3, slot_ids: [slotA] }, p_idempotency_key: trace.idempotencyKey }],
    ['eps_ungroup_copy', { p_copy_id: copyId, p_input: { row_version: 4 }, p_idempotency_key: trace.idempotencyKey }],
  ]);
  assert.deepEqual(calls.slice(1).map(call => [call.requestId, call.clientType]), Array(4).fill(['synthetic-request-1', 'mcp']));

  await assert.rejects(service.listCopies({ principal_id: 'someone-else' }, ws), code('ACCESS_DENIED'));
  await assert.rejects(service.updateCopy(actor, copyId, { row_version: 2, title: 'x' }, {}), code('IDEMPOTENCY_KEY_REQUIRED'));
  await assert.rejects(service.createCopy(actor, ws, { row_version: 1, slot_ids: [] }, trace), code('VALIDATION_FAILED'));
  // The answer must acknowledge a newer workspace revision and belong to the workspace.
  reply = { data: list(2) };
  await assert.rejects(service.updateCopy(actor, copyId, { row_version: 2, title: 'x' }, trace), code('CENTRAL_RESPONSE_INVALID'));
  reply = { data: { ...list(2), copy_id: copyId, workspace_id: 'c4100000-0000-4000-8000-00000000d002' } };
  await assert.rejects(service.createCopy(actor, ws, { row_version: 1, slot_ids: [slotA] }, trace), code('CENTRAL_RESPONSE_INVALID'));
  // Central refusals keep their code; the stale revision carries the current one.
  reply = { error: { code: 'P0001', message: 'STALE_RESOURCE_VERSION', details: '{"message":"Workspace changed.","status":409,"current_row_version":9}' }, status: 400 };
  await assert.rejects(service.ungroupCopy(actor, copyId, { row_version: 4 }, trace), (error: unknown) => error instanceof DomainError && error.code === 'STALE_RESOURCE_VERSION' && error.status === 409 && error.details.current_row_version === 9);
  reply = { error: { code: 'P0001', message: 'COPY_SLOTS_INVALID', details: '{"status":409}' }, status: 400 };
  await assert.rejects(service.setCopySlots(actor, copyId, { row_version: 4, slot_ids: [slotA] }, trace), (error: unknown) => error instanceof DomainError && error.code === 'COPY_SLOTS_INVALID' && error.status === 409);
  reply = { error: { code: 'PGRST202', message: 'Could not find the function' }, status: 404 };
  await assert.rejects(service.listCopies(actor, ws), code('FEATURE_NOT_IMPLEMENTED'));
});

// Hidden slides (m49): the slot DTO as central answers it (current client: hidden + presentation_note).
const slotRow = (id: string, hidden: boolean, version = 2) => ({ id, role_id: 'c4100000-0000-4000-8000-0000000e0101', label: 'Slot 1', presentation_note: null, sort_order: 0, row_version: version, archived: false, hidden });
const hiddenAnswer = (version: number, hidden: boolean, ids = [slotA, slotB]) => ({ workspace_id: ws, workspace_row_version: version, hidden, slots: ids.map(id => slotRow(id, hidden)) });

test('hidden slides: parser and strict answer', () => {
  assert.deepEqual(parseSlidesHiddenSet({ row_version: 3, slot_ids: [slotA], hidden: true }), { row_version: 3, slot_ids: [slotA], hidden: true });
  assert.throws(() => parseSlidesHiddenSet({ row_version: 3, slot_ids: [slotA] }), code('VALIDATION_FAILED'));
  assert.throws(() => parseSlidesHiddenSet({ row_version: 3, slot_ids: [slotA], hidden: 1 }), code('VALIDATION_FAILED'));
  assert.throws(() => parseSlidesHiddenSet({ row_version: 3, slot_ids: [], hidden: true }), code('VALIDATION_FAILED'));
  assert.throws(() => parseSlidesHiddenSet({ row_version: 3, slot_ids: [slotA, slotA], hidden: true }), code('VALIDATION_FAILED'));
  assert.throws(() => parseSlidesHiddenSet({ slot_ids: [slotA], hidden: true }), code('VALIDATION_FAILED'));
  const input = { row_version: 3, slot_ids: [slotA, slotB], hidden: true };
  assert.equal(slidesHiddenDto(hiddenAnswer(4, true), ws, input).slots.length, 2);
  // Wrong state, missing or extra slot, foreign workspace, unknown key: a contract break.
  assert.throws(() => slidesHiddenDto(hiddenAnswer(4, false), ws, input), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => slidesHiddenDto({ ...hiddenAnswer(4, true), slots: [slotRow(slotA, false), slotRow(slotB, true)] }, ws, input), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => slidesHiddenDto(hiddenAnswer(4, true, [slotA]), ws, input), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => slidesHiddenDto(hiddenAnswer(4, true), 'c4100000-0000-4000-8000-00000000d002', input), code('CENTRAL_RESPONSE_INVALID'));
  assert.throws(() => slidesHiddenDto({ ...hiddenAnswer(4, true), extra: 1 }, ws, input), code('CENTRAL_RESPONSE_INVALID'));
});

test('hidden slides central facade: RPC name, arguments, idempotency and acknowledged revision', async () => {
  let reply: { data?: unknown; error?: unknown; status?: number } = { data: hiddenAnswer(4, true) };
  const { client, calls } = fixture(() => reply);
  const service = await createCentralCopies(client);
  const trace = { idempotencyKey: 'synthetic-hidden-key-000001', requestId: 'synthetic-request-2', clientType: 'browser' as const };
  const result = await service.setSlidesHidden(actor, ws, { row_version: 3, slot_ids: [slotA, slotB], hidden: true }, trace);
  assert.equal(result.workspace_row_version, 4); assert.ok(result.slots.every(slot => slot.hidden === true));
  assert.deepEqual(calls.map(call => [call.name, call.args]), [['eps_set_slots_hidden', { p_workspace_id: ws, p_input: { row_version: 3, slot_ids: [slotA, slotB], hidden: true }, p_idempotency_key: trace.idempotencyKey }]]);
  await assert.rejects(service.setSlidesHidden(actor, ws, { row_version: 3, slot_ids: [slotA], hidden: true }, {}), code('IDEMPOTENCY_KEY_REQUIRED'));
  reply = { data: hiddenAnswer(3, true) };
  await assert.rejects(service.setSlidesHidden(actor, ws, { row_version: 3, slot_ids: [slotA, slotB], hidden: true }, trace), code('CENTRAL_RESPONSE_INVALID'));
  reply = { error: { code: 'PGRST202', message: 'Could not find the function' }, status: 404 };
  await assert.rejects(service.setSlidesHidden(actor, ws, { row_version: 3, slot_ids: [slotA], hidden: true }, trace), (error: unknown) => error instanceof DomainError && error.code === 'FEATURE_NOT_IMPLEMENTED' && /Hiding slides is not available/u.test(error.message));
});

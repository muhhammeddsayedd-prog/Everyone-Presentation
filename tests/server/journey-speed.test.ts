// Cycle 15 (WP2): fewer Claude round-trips. Synthetic data only.
import test from 'node:test';
import { slotsBulkFrom } from './slots-bulk-fake.ts';
import assert from 'node:assert/strict';
import type { JourneyContext, OperationCall } from '../../apps/web/lib/journey/context.ts';
import { findPeople, findPeopleForRoles, findPeopleQuery } from '../../apps/web/lib/journey/people.ts';
import { exportPresentation } from '../../apps/web/lib/journey/export.ts';
import { validateOperationInput } from '../../apps/web/lib/mcp.ts';
import { assertOperationInput } from './journey-contract.ts';

const KEY = 'speed-key-0123456789'; const W = 'workspace-1';
type Handler = (input: Record<string, unknown>) => unknown;
function fake(handlers: Record<string, Handler>, extra: Partial<JourneyContext> = {}) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const call: OperationCall = async (name, input = {}) => {
    calls.push({ name, input });
    assertOperationInput(name, input);
    const handler = handlers[name] ?? (name === 'cast_slots_bulk' && handlers.cast_slot_bulk ? slotsBulkFrom(handlers.cast_slot_bulk as never, single => calls.push({ name: 'cast_slot_bulk', input: single })) : undefined);
    if (!handler) throw new Error(`unexpected operation ${name}`);
    const value = handler(input) as { data?: unknown };
    return (value && typeof value === 'object' && 'data' in value ? value : { data: value, page: { next_cursor: null } }) as never;
  };
  return { ctx: { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() }, ...extra } as JourneyContext, calls };
}
const row = (id: string, member = false) => ({ id, facts: { name: `Person ${id}`, age_or_range: '30', stated_gender: 'Female', city: 'Cairo', languages: ['Arabic'] },
  tape_count: 1, review_status: 'reviewed', age_kind: 'exact', age_span: [30, 30], role_fit: { fits: true, failed: [], unknown: [] },
  membership: member ? { workspace_candidate_id: `wc-${id}`, state: 'in_project' } : null });
const roles = [{ id: 'r1', name: 'Mother', archived: false, cast_filters: { gender: ['female'] } }, { id: 'r2', name: 'Son', archived: false, cast_filters: {} }];

test('find_people passes the new filters and paging through, and says who is already in the project and how many the filters hid', async () => {
  assert.deepEqual(findPeopleQuery({ workspace_id: W, cursor: 'next', gender: 'Female', language: ' Arabic ', skill: 'dance', city: 'Cairo', review_status: 'reviewed', limit: 40 }),
    { workspace_id: W, limit: 40, age_reliability: true, cursor: 'next', stated_gender: 'female', language: 'Arabic', skill: 'dance', city: 'Cairo', review_status: 'reviewed' });
  assert.throws(() => findPeopleQuery({ workspace_id: W, gender: 'other' }), /gender is female or male/u);
  const { ctx } = fake({ list_roles: () => roles,
    search_candidates: () => ({ data: [row('c1', true), row('c2')], page: { next_cursor: 'page-2' }, role_filter: { hidden_count: 7, show_all: false } }) });
  const found = await findPeople(ctx, { workspace_id: W, role_id: 'r1' });
  assert.equal(found.next_cursor, 'page-2'); assert.equal(found.hidden_count, 7);
  assert.deepEqual(found.people.map(person => [person.candidate_id, person.in_project, 'workspace_candidate_id' in person ? person.workspace_candidate_id : null]), [['c1', true, 'wc-c1'], ['c2', false, null]]);
  assert.match(found.summary, /7 more match the search but not the role's filters/u);
  assert.deepEqual(found.next_actions.find(action => action.tool === 'find_people')?.arguments, { workspace_id: W, role_id: 'r1', cursor: 'page-2' });
});

test('find_people with role_ids searches every role in one call, 3 at a time, each with its own fit', async () => {
  let active = 0; let most = 0;
  const { ctx, calls } = fake({ list_roles: () => [...roles, { id: 'r3', name: 'Father', archived: false, cast_filters: { gender: ['male'] } }, { id: 'r4', name: 'Aunt', archived: false, cast_filters: { gender: ['female'] } }],
    search_candidates: input => { active++; most = Math.max(most, active); queueMicrotask(() => active--); return { data: [row(`for-${String(input.role_id)}`)], page: { next_cursor: null } }; } });
  const found = await findPeopleForRoles(ctx, { workspace_id: W, role_ids: ['r1', 'r2', 'r3', 'r4'], limit: 5 });
  assert.deepEqual(found.roles.map(role => [role.role_id, role.role, role.people[0].candidate_id, role.filters_set]),
    [['r1', 'Mother', 'for-r1', true], ['r2', 'Son', 'for-r2', false], ['r3', 'Father', 'for-r3', true], ['r4', 'Aunt', 'for-r4', true]]);
  assert.equal(found.roles[1].people[0].role_fit, 'no filters set');
  assert.equal(calls.filter(call => call.name === 'list_roles').length, 1);
  assert.ok(calls.filter(call => call.name === 'search_candidates').every(call => call.input.limit === 5));
  assert.ok(most <= 3);
  await assert.rejects(findPeopleForRoles(ctx, { workspace_id: W, role_ids: ['r1'], role_id: 'r1' }), /role_id or role_ids/u);
  await assert.rejects(findPeopleForRoles(ctx, { workspace_id: W, role_ids: ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'] }), /up to 6 roles/u);
  await assert.rejects(findPeopleForRoles(ctx, { workspace_id: W, role_ids: ['gone'] }), /not an active role/u);
});

test('export with no lane exports the most advanced lane that has people', async () => {
  const lanes: string[] = [];
  const run = (count: { shortlist: number; selection: number; final: number }) => fake({ get_workspace_summary: () => ({ assignment_count: count }), get_workspace: () => ({ draft_revision: 1 }),
    list_presentation_series: input => { lanes.push(String((input as Record<string, unknown>).workspace_id)); return [{ id: 's-shortlist', output_type: 'shortlist', archived: false }, { id: 's-selection', output_type: 'selection', archived: false }, { id: 's-final', output_type: 'final', archived: false }]; } },
  { packageLane: async seriesId => ({ state: 'ready', series_id: seriesId, version_id: `v-${seriesId}`, version_no: 1, job_id: null, download: { filename: 'x.pdf' }, blocking: [] }), appOrigin: 'https://studio' }).ctx;
  assert.equal((await exportPresentation(run({ shortlist: 9, selection: 4, final: 2 }), W, {}, KEY)).lane, 'final');
  assert.equal((await exportPresentation(run({ shortlist: 9, selection: 4, final: 0 }), W, {}, KEY)).lane, 'picked');
  assert.equal((await exportPresentation(run({ shortlist: 9, selection: 0, final: 0 }), W, {}, KEY)).lane, 'pool');
  assert.equal((await exportPresentation(run({ shortlist: 9, selection: 4, final: 2 }), W, { lane: 'pool' }, KEY)).lane, 'pool', 'a given lane wins');
});

test('the MCP schemas accept the new inputs and refuse a link without a lane', () => {
  assert.equal(validateOperationInput('find_people', { workspace_id: W, role_ids: ['r1', 'r2'], gender: 'female', limit: 50 }).ok, true);
  assert.equal(validateOperationInput('find_people', { workspace_id: W, limit: 51 }).ok, false);
  assert.equal(validateOperationInput('project_status', { project_id: 'p1', roster: 'names' }).ok, true);
  assert.equal(validateOperationInput('wait_for_job', { job_id: 'j1', wait_seconds: 120 }).ok, true);
  assert.equal(validateOperationInput('wait_for_job', { job_id: 'j1', wait_seconds: 121 }).ok, false);
  const picture = (body: unknown) => validateOperationInput('set_picture', { workspace_id: W, idempotency_key: KEY, body }).ok;
  assert.equal(picture({ pictures: [{ candidate_id: 'c1', photo_id: 'p1' }, { candidate_id: 'c2', frame_asset_id: 'f2', crop: 'head_to_chest' }] }), true);
  assert.equal(picture({ candidate_id: 'c1', photo_id: 'p1' }), true, 'one person as before');
  assert.equal(picture({ photo_id: 'p1' }), false, 'a person or a list is needed');
  const share = (body: unknown) => validateOperationInput('share_with_client', { workspace_id: W, idempotency_key: KEY, body }).ok;
  assert.equal(share({ lane: 'picked' }), true);
  assert.equal(share({}), false, 'creating a link needs lane');
  assert.equal(share({ action: 'revoke', link_id: 'l1' }), true);
});

import test from 'node:test';
import { slotsBulkFrom } from './slots-bulk-fake.ts';
import { assertOperationInput } from './journey-contract.ts';
import assert from 'node:assert/strict';
import { DomainError } from '@eps/domain';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import type { JourneyContext, OperationCall, PackageState } from '../../apps/web/lib/journey/context.ts';
import { addPerson, adjustRoles } from '../../apps/web/lib/journey/writes-setup.ts';
import { castPeople } from '../../apps/web/lib/journey/writes-casting.ts';
import { invitePeople } from '../../apps/web/lib/journey/writes-sharing.ts';
import { projectStatus } from '../../apps/web/lib/journey/projects.ts';
import { reviewDigest } from '../../apps/web/lib/journey/feedback.ts';
import { exportPresentation, checkExport } from '../../apps/web/lib/journey/export.ts';
import { waitForJob } from '../../apps/web/lib/journey/jobs.ts';
import { mcpErrorText } from '../../apps/web/lib/mcp-error-text.ts';
import { centralRpcError } from '../../packages/central/src/errors.ts';
import { mcpToolCounts } from '../../apps/web/lib/server-info.ts';
import { createStudioMcpServer, JOURNEY_TOOLS, type McpServices } from '../../apps/web/lib/mcp.ts';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

// Regression tests for the MCP/API audit (docs/MCP_API_AUDIT.md): each test names the finding it covers.
const KEY = 'audit-fixes-key-0123456789'; const W = 'workspace-1';
type Handler = (input: Record<string, unknown>) => unknown;
function fake(handlers: Record<string, Handler>, extra: Partial<JourneyContext> = {}) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const call: OperationCall = async (name, input = {}) => {
    calls.push({ name, input });
    assertOperationInput(name, input); // EPS-02: every internal call must match the schema of the operation it names
    const handler = handlers[name] ?? (name === 'cast_slots_bulk' && handlers.cast_slot_bulk ? slotsBulkFrom(handlers.cast_slot_bulk as never, single => calls.push({ name: 'cast_slot_bulk', input: single })) : undefined);
    if (!handler) throw new Error(`unexpected operation ${name}`);
    const value = handler(input) as { data?: unknown };
    return (value && typeof value === 'object' && 'data' in value ? value : { data: value, page: { next_cursor: null } }) as never;
  };
  const ctx: JourneyContext = { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() }, ...extra };
  return { ctx, calls, names: () => calls.map(row => row.name), find: (name: string) => calls.filter(row => row.name === name) };
}

test('A1 invite_people hands back each single-use invite_url and says when its email did not go out (c25)', async () => {
  const run = fake({ invite_to_project: input => ({ invitation: { id: `inv-${(input.body as { email: string }).email}` }, invite_url: `https://studio/invite/${(input.body as { email: string }).email}` }) });
  const result = await invitePeople(run.ctx, 'p1', { emails: ['A@x.com', 'b@y.com'], role: 'editor', access_days: 30 }, KEY);
  assert.deepEqual(result.results.map(row => row.invite_url), ['https://studio/invite/a@x.com', 'https://studio/invite/b@y.com']);
  assert.equal(result.results[0].invitation_id, 'inv-a@x.com');
  assert.match(result.summary, /2 invite email\(s\) could not be sent: give each of those people their own invite_url/);
});

function castingHandlers(state: { assignments: Record<string, unknown>[]; slots: Record<string, unknown>[] }): Record<string, Handler> {
  return {
    list_assignments: () => state.assignments,
    list_workspace_candidates: () => [{ id: 'wc1', candidate_id: 'c1', row_version: 1 }, { id: 'wc2', candidate_id: 'c2', row_version: 1 }],
    list_slots: () => state.slots,
    // Cycle 14: a slot is written by one bulk call; the Main rules (demote before promote, Option after clearing) are in m66.
    cast_slot_bulk: input => {
      const body = input.body as { slot_id: string; people: { candidate_id: string; position?: string }[] };
      return { slot: { id: body.slot_id, role_id: 'r1', label: 'Slot', sort_order: 0, row_version: 2, archived: false }, changed: true,
        people: body.people.map((person, index) => ({ index, candidate_id: person.candidate_id, workspace_candidate_id: `wc-${person.candidate_id}`, assignment_id: `a-${index}`, outcome: 'updated', added_to_presentation: false })),
        removed_assignment_ids: [], demoted_assignment_ids: [], assignments: [] };
    },
    get_workspace_summary: () => ({ assignment_count: { shortlist: state.assignments.length, selection: 0, final: 0 } }),
  };
}

test('A3 cast_people sends a new position for the Main to the slot bulk operation (which demotes through the Main rule) in one call', async () => {
  const state = { slots: [{ id: 's1', role_id: 'r1', label: 'Mother 1', row_version: 7, archived: false }],
    assignments: [{ id: 'a1', slot_id: 's1', workspace_candidate_id: 'wc1', position: 'main', shortlist_included: true, row_version: 3 }] as Record<string, unknown>[] };
  for (const position of ['backup', 'option']) {
    const run = fake(castingHandlers(state));
    const result = await castPeople(run.ctx, W, { moves: [{ candidate_id: 'c1', slot_id: 's1', role_id: 'r1', position }] }, `audit-fixes-key-${position}-0001`);
    assert.equal(result.results[0].status, 'placed');
    assert.deepEqual(run.find('cast_slot_bulk').map(row => row.input.body), [{ slot_id: 's1', role_id: 'r1', people: [{ candidate_id: 'c1', position }] }]);
    assert.deepEqual(run.names().filter(name => ['set_slot_main', 'update_assignment', 'create_assignment'].includes(name)), []);
  }
});

test('A3 cast_people refuses Option in Final and fills an empty slot before stacking people on the first one', async () => {
  const state = { slots: [{ id: 's1', role_id: 'r1', label: 'Waiter 1', row_version: 1, archived: false }, { id: 's2', role_id: 'r1', label: 'Waiter 2', row_version: 1, archived: false }],
    assignments: [{ id: 'a1', slot_id: 's1', workspace_candidate_id: 'wc1', position: 'option', shortlist_included: false, row_version: 1 }] as Record<string, unknown>[] };
  await assert.rejects(castPeople(fake(castingHandlers(state)).ctx, W, { moves: [{ candidate_id: 'c2', role_id: 'r1', lane: 'final', position: 'option' }] }, KEY), { code: 'VALIDATION_FAILED' });
  const run = fake(castingHandlers(state));
  const placed = await castPeople(run.ctx, W, { moves: [{ candidate_id: 'c2', role_id: 'r1' }] }, KEY);
  assert.equal(placed.results[0].slot_id, 's2');
});

test('A6 adjust_roles previews a cut below the active slots even when the stored headcount is missing', async () => {
  const handlers: Record<string, Handler> = {
    list_roles: () => [{ id: 'r1', name: 'Waiter', headcount: null, row_version: 2, archived: false, clarifications: [] }],
    list_slots: () => [{ id: 'sl1', label: 'Waiter 1', archived: false }, { id: 'sl2', label: 'Waiter 2', archived: false }],
    list_assignments: () => [{ id: 'a9', slot_id: 'sl2', workspace_candidate_id: 'p1', position: 'option', shortlist_included: false }],
    list_workspace_candidates: () => [{ id: 'p1', candidate_id: 'c1' }],
    get_candidate: () => ({ facts: { name: 'Omar' } }),
    resize_role_slots: () => ({}),
  };
  const run = fake(handlers);
  const result = await adjustRoles(run.ctx, W, { changes: [{ action: 'set_headcount', role_id: 'r1', headcount: 1 }] }, KEY);
  assert.equal(result.status, 'needs_confirmation');
  assert.ok(!run.names().includes('resize_role_slots'));
});

test('A12 add_person stores the trimmed name', async () => {
  const run = fake({ create_candidate: () => ({ id: 'c9', possible_duplicate: false, facts: { name: 'Omar' } }), add_workspace_candidate: () => ({ id: 'wc9' }) });
  await addPerson(run.ctx, W, { facts: { name: '  Omar  ' } }, KEY);
  assert.equal(((run.find('create_candidate')[0].input.body as { facts: { name: string } }).facts.name), 'Omar');
});

test('A8 project_status lists slots, leaves out expired links, counts feedback from every series and suggests start_presentation without a workspace', async () => {
  const now = Date.parse('2026-12-06T12:00:00Z');
  const project = { id: 'p1', name: 'Juice', client_name: 'Acme', casting_workspace_id: W, can_edit: true };
  const run = fake({
    get_project: () => project,
    get_workspace: () => ({ id: W, title: 'Juice', active_output: 'selection', row_version: 3, draft_revision: 5, has_unpublished_changes: false }),
    get_workspace_summary: () => ({ roles_needing_clarification: 0, project_candidate_count: 2, unreviewed_candidate_count: 0, open_slot_count: 1, assignment_count: { shortlist: 1, selection: 1, final: 0 } }),
    list_roles: () => [{ id: 'r1', name: 'Mother', headcount: 1, clarifications: [], archived: false }, { id: 'r2', name: 'Son', headcount: 1, clarifications: [], archived: false }],
    list_slots: input => input.role_id === 'r1' ? [{ id: 's1', label: 'Mother 1', archived: false }] : [{ id: 's2', label: 'Son 1', archived: false }],
    list_assignments: () => [{ id: 'a1', slot_id: 's1', position: 'main', final_included: true, shortlist_included: true, workspace_candidate_id: 'wc1' }],
    list_workspace_candidates: () => [{ id: 'wc1', candidate_id: 'c1', portrait_asset_id: 'ph1', media_selection_state: 'pinned' }],
    get_candidate: () => ({ id: 'c1', facts: { name: 'Mona' } }),
    list_presentation_series: () => [{ id: 'ser1', output_type: 'selection', archived: false, audience_snapshot: { scope: 'external' } }, { id: 'ser2', output_type: 'selection', archived: false, audience_snapshot: { scope: 'external' } }],
    list_review_links: () => [
      { id: 'l1', series_id: 'ser1', label: 'Acme', expires_at: '2026-12-20T00:00:00Z', revoked_at: null },
      { id: 'l2', series_id: 'ser2', label: 'Agency', expires_at: null, never_expires: true, revoked_at: null },
      { id: 'l3', series_id: 'ser1', label: 'Old', expires_at: '2026-11-01T00:00:00Z', revoked_at: null }],
    list_jobs: () => [],
    list_person_feedback: input => ({ people: [{ likes: input.series_id === 'ser1' ? 2 : 1, dislikes: 0, comment_count: 1, unresolved_count: 1 }] }),
  }, { now: () => now });
  const status = await projectStatus(run.ctx, { project_id: 'p1' });
  const selection = status.lanes.find(lane => lane.lane === 'picked')!;
  assert.deepEqual(selection.live_links.map((link: { id: string }) => link.id), ['l1', 'l2']);
  assert.deepEqual(selection.feedback, { likes: 3, dislikes: 0, comments: 2, unresolved: 2 });
  // Cycle 15 (A3): who is on each slide, by id (no extra reads); names only when asked.
  const cast = { assignment_id: 'a1', candidate_id: 'c1', workspace_candidate_id: 'wc1', lane: 'final', position: 'main', picture_chosen: true };
  assert.deepEqual(status.roles[0].slots, [{ slot_id: 's1', label: 'Mother 1', people: 1, main_assignment_ids: ['a1'], open: false, cast: [cast] }]);
  assert.equal(run.find('get_candidate').length, 0);
  const named = await projectStatus(run.ctx, { project_id: 'p1', roster: 'names' });
  assert.deepEqual(named.roles[0].slots?.[0].cast, [{ ...cast, name: 'Mona' }]);
  const bare = await projectStatus(run.ctx, { project_id: 'p1', roster: 'none' });
  assert.equal('cast' in bare.roles[0].slots![0], false);
  assert.equal(status.live_links_readable, true);
  const find = status.next_actions.find(action => action.tool === 'find_people')!;
  assert.equal(find.arguments.role_id, 'r2', 'points at the role whose slot is open');

  const empty = fake({ get_project: () => ({ ...project, casting_workspace_id: null }) });
  const none = await projectStatus(empty.ctx, { project_id: 'p1' });
  assert.deepEqual(none.next_actions[0], { tool: 'start_presentation', arguments: { body: { project_id: 'p1' } }, why: none.next_actions[0].why });
});

test('A9/A10 review_digest suggests reply_to_client and says since limits comments only', async () => {
  const run = fake({
    list_presentation_series: () => [{ id: 'ser1', output_type: 'selection', archived: false }],
    list_person_feedback: () => ({ series_id: 'ser1', people: [{ assignment_id: 'a1', likes: 1, dislikes: 0, comment_count: 1, unresolved_count: 1, picks: [], availability: null }],
      comments: [{ id: 'cm1', assignment_id: 'a1', parent_comment_id: null, author_display_name: 'Dana', company: null, from_team: false, visibility: 'external', link_label: 'Acme', body: 'Love her', resolved: false, created_at: '2026-12-06T10:00:00Z', from_earlier_snapshot: false }] }),
    list_assignments: () => [{ id: 'a1', workspace_candidate_id: 'wc1', slot_id: 's1', position: 'main' }],
    list_workspace_candidates: () => [{ id: 'wc1', candidate_id: 'c1' }],
    get_candidate: () => ({ facts: { name: 'Mona' } }),
  });
  const digest = await reviewDigest(run.ctx, { workspace_id: W, since: '2026-12-01T00:00:00Z' });
  assert.equal(digest.next_actions[0].tool, 'reply_to_client');
  assert.deepEqual(digest.next_actions[0].arguments, { series_id: 'ser1', body: { assignment_id: 'a1', reply_to: 'cm1' } });
  assert.equal(digest.since_applies_to, 'comments');
  assert.deepEqual(digest.lane_series, [{ lane: 'picked', series_id: 'ser1' }]);
  assert.match(digest.summary, /Only comments are limited/);
});

test('A9 wait_for_job sends a finished brief reading to find_people (cycle 15) and a finished render to check_export', async () => {
  const job = (kind: string) => ({ id: 'j1', workspace_id: W, kind, status: 'succeeded', stage: null, attempt: 1, progress_completed: null, progress_total: null, resource_id: 'v1', error: null, row_version: 2 });
  const specs = await waitForJob(fake({ get_job: () => job('specs_extract'), list_roles: () => [{ id: 'r1', name: 'Mother', archived: false, clarifications: [] }], list_slots: () => [],
    // c19: without m82 the slide ids come from list_slots per role.
    get_workspace_slide_roster: () => { throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Needs m82.', 501); }, get_workspace: () => ({ id: W, project_id: 'p1', active_output: 'final' }) }).ctx, { job_id: 'j1', wait_seconds: 0 });
  assert.deepEqual(specs.next_actions[0], { tool: 'find_people', arguments: { workspace_id: W, role_ids: ['r1'] }, why: specs.next_actions[0].why });
  const render = await waitForJob(fake({ get_job: () => job('presentation_render') }).ctx, { job_id: 'j1', wait_seconds: 0 });
  assert.deepEqual(render.next_actions[0], { tool: 'check_export', arguments: { version_id: 'v1' }, why: render.next_actions[0].why });
});

test('A7 export keys its packaging by the draft, so the same key after an edit packages the edited presentation', async () => {
  let draft = 4; const keys: string[] = [];
  const handlers: Record<string, Handler> = { list_presentation_series: () => [{ id: 'ser1', output_type: 'selection', archived: false, audience_snapshot: { scope: 'internal' } }],
    get_workspace: () => ({ draft_revision: draft }), get_workspace_summary: () => ({ assignment_count: { shortlist: 4, selection: 2, final: 0 } }), };
  const ready = (key: string): PackageState => { keys.push(key); return { state: 'ready', series_id: 'ser1', version_id: `v${draft}`, version_no: draft, job_id: null, download: { filename: 'x.pdf' }, blocking: [] }; };
  await exportPresentation(fake(handlers, { packageLane: async (_s, _f, key) => ready(key), appOrigin: 'https://studio' }).ctx, W, {}, KEY);
  draft = 5;
  const second = await exportPresentation(fake(handlers, { packageLane: async (_s, _f, key) => ready(key), appOrigin: 'https://studio' }).ctx, W, {}, KEY);
  assert.notEqual(keys[0], keys[1]);
  assert.equal(second.version_id, 'v5');
});

test('A7 export stops when its job waits for input instead of polling until the deadline', async () => {
  let clock = 0;
  const run = fake({ list_presentation_series: () => [{ id: 'ser1', output_type: 'selection', archived: false }], get_workspace: () => ({ draft_revision: 1 }), get_workspace_summary: () => ({ assignment_count: { shortlist: 4, selection: 2, final: 0 } }), 
    get_job: () => ({ status: 'waiting_for_input', error: null }) },
  { packageLane: async () => ({ state: 'rendering', series_id: 'ser1', version_id: null, version_no: null, job_id: 'job-1', download: null, blocking: [] }), sleep: async ms => { clock += ms; }, now: () => clock });
  const result = await exportPresentation(run.ctx, W, {}, KEY);
  assert.equal(result.status, 'failed');
  assert.equal(run.find('get_job').length, 1);
});

test('A9 check_export suggests export for the lane that was checked', async () => {
  const run = fake({
    get_version: () => ({ id: 'v1', series_id: 'ser9', version_no: 2, status: 'ready', input_fingerprint: 'old', template_version: '1.4.5', created_at: '2026-12-06T00:00:00Z', slides: [] }),
    get_presentation_series: () => ({ id: 'ser9', workspace_id: W, output_type: 'final' }),
    get_workspace_review: () => ({ input_fingerprint: 'new', issues: [], fit: { status: 'ok', overflows: [] } }),
  });
  const result = await checkExport(run.ctx, { version_id: 'v1', pictures: false });
  assert.deepEqual(result.next_actions[0].arguments, { workspace_id: W, body: { lane: 'final', format: 'pdf' } });
});

test('A4 permanent database refusals keep their code and are not retryable', () => {
  const error = centralRpcError({ code: 'P0001', message: 'IMMUTABLE_VERSION', details: null });
  assert.equal(error.code, 'IMMUTABLE_VERSION'); assert.equal(error.status, 409); assert.equal(error.retryable, false);
  assert.equal(centralRpcError({ code: 'P0001', message: 'SERIES_SCOPE_EXISTS' }).status, 409);
  assert.equal(centralRpcError({ code: 'P0001', message: 'SOMETHING_UNKNOWN' }).code, 'DEPENDENCY_UNAVAILABLE');
});

test('an unmapped central error names its database code: a raised exception is a refusal (not retryable); its message never passes', () => {
  const refused = centralRpcError({ code: 'P0001', message: 'M07_DELEGATION_INACTIVE', details: 'row 42 for someone@example.com' });
  assert.equal(refused.code, 'DEPENDENCY_UNAVAILABLE'); assert.equal(refused.retryable, false);
  assert.deepEqual(refused.details, { database_code: 'P0001' }); assert.doesNotMatch(refused.message, /M07_|row 42/u);
  const outage = centralRpcError({ code: '42883', message: 'function eps.x(uuid) does not exist' });
  assert.equal(outage.retryable, true); assert.deepEqual(outage.details, { database_code: '42883' }); assert.match(outage.message, /42883/u);
  const text = JSON.parse(mcpErrorText({ request_id: 'r1', error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'x', retryable: false,
    details: { database_code: 'P0001', reason: 'M07_DELEGATION_INACTIVE', rpc: 'eps_create_project', error_name: 'TypeError', capabilities: ['projects.read AND projects.write'], operations: ['create_project'], leak: 'secret' } } }));
  assert.deepEqual(text.error.details, { database_code: 'P0001', rpc: 'eps_create_project', error_name: 'TypeError',
    capabilities: ['projects.read AND projects.write'], operations: ['create_project'] });
  assert.deepEqual(JSON.parse(mcpErrorText({ error: { code: 'X', details: { database_code: 'nope', rpc: 'drop table', operations: ['A B'] } } })).error.details, {});
});

test('A5 error text keeps schema field errors, the missing capability and the retry delay, but never values', () => {
  const text = JSON.parse(mcpErrorText({ request_id: 'r1', error: { code: 'VALIDATION_FAILED', message: 'bad', retryable: false,
    details: { fields: [{ path: '/body', keyword: 'required', message: 'must have required property', property: 'row_version', secret: 'x' }], capability: 'cast.write', retry_after_seconds: 60, token: 'hidden' } } }));
  assert.deepEqual(text.error.details, { fields: [{ path: '/body', keyword: 'required', message: 'must have required property', property: 'row_version' }], capability: 'cast.write', retry_after_seconds: 60 });
});

test('A12 server info reports the default toolset size next to the full one', () => {
  const counts = mcpToolCounts();
  assert.equal(counts.default, JOURNEY_TOOLS.size + 3);
  assert.ok(counts.full > counts.default);
});

test('A5 a call that does not match the schema says which field is wrong; an unknown operation is not found; find_operations caps its limit', async () => {
  const actor = { principal_id: '60000000-0000-4000-8000-000000000001' };
  const services = { studio: syntheticMcpStudio(actor.principal_id) } as unknown as McpServices;
  const server = createStudioMcpServer(actor, services, { toolset: 'default' });
  const client = new Client({ name: 'eps-audit-test', version: '1.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair(); await server.connect(b); await client.connect(a);
  try {
    const wrong = await client.callTool({ name: 'read_operation', arguments: { name: 'get_project', arguments: { project: 'x' } } });
    assert.equal(wrong.isError, true);
    const error = JSON.parse((wrong.content as { text: string }[])[0].text).error;
    assert.equal(error.code, 'VALIDATION_FAILED');
    assert.ok(error.details.fields.length > 0, 'the failing fields are listed');
    const unknown = await client.callTool({ name: 'no_such_operation', arguments: {} });
    assert.equal(JSON.parse((unknown.content as { text: string }[])[0].text).error.code, 'RESOURCE_NOT_FOUND');
    const many = (await client.callTool({ name: 'find_operations', arguments: { limit: 50 } })).structuredContent as { operations: unknown[] };
    assert.ok(many.operations.length <= 20);
  } finally { await client.close(); await server.close(); }
});

void DomainError;

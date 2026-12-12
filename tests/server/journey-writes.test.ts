import test from 'node:test';
import { slotsBulkFrom } from './slots-bulk-fake.ts';
import { assertOperationInput } from './journey-contract.ts';
import assert from 'node:assert/strict';
import { DomainError } from '@eps/domain';
import type { JourneyContext, OperationCall } from '../../apps/web/lib/journey/context.ts';
import { addPerson, adjustRoles, startPresentation } from '../../apps/web/lib/journey/writes-setup.ts';
import { castPeople, organiseSlides, setPicture } from '../../apps/web/lib/journey/writes-casting.ts';
import { invitePeople, replyToClient, shareWithClient } from '../../apps/web/lib/journey/writes-sharing.ts';
import { handleJourneyRequest } from '../../apps/web/lib/journey-http.ts';

const KEY = 'journey-key-0123456789'; const W = 'workspace-1';
type Handler = (input: Record<string, unknown>) => unknown;
function fake(handlers: Record<string, Handler>) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const call: OperationCall = async (name, input = {}) => {
    calls.push({ name, input });
    assertOperationInput(name, input); // EPS-02: every internal call must match the schema of the operation it names
    const handler = handlers[name] ?? (name === 'cast_slots_bulk' && handlers.cast_slot_bulk ? slotsBulkFrom(handlers.cast_slot_bulk as never, single => calls.push({ name: 'cast_slot_bulk', input: single })) : undefined);
    if (!handler) throw new Error(`unexpected operation ${name}`);
    const value = handler(input) as { data?: unknown };
    return (value && typeof value === 'object' && 'data' in value ? value : { data: value, page: { next_cursor: null } }) as never;
  };
  const ctx: JourneyContext = { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() } };
  return { ctx, calls, names: () => calls.map(row => row.name) };
}
const keys = (calls: { input: Record<string, unknown> }[]) => calls.map(row => row.input.idempotency_key).filter(Boolean);

test('start_presentation creates the project, workspace and brief reading; a retry follows the running job instead of resubmitting', async () => {
  let processing: string | null = null;
  const handlers: Record<string, Handler> = {
    create_project: () => ({ id: 'p1', name: 'Juice ad', casting_workspace_id: null }),
    create_workspace: () => ({ id: W, project_id: 'p1', row_version: 1 }),
    get_specs: () => ({ id: 's1', row_version: 3, processing_job_id: processing }),
    submit_specs: () => { processing = 'job-1'; return { job_id: 'job-1', resource_id: 's1', poll_url: '/x', status: 'queued' }; },
  };
  const first = fake(handlers);
  const started = await startPresentation(first.ctx, { name: 'Juice ad', brief_text: 'Mother, 40s. Son, 10.' }, KEY);
  assert.equal(started.job_id, 'job-1'); assert.equal(started.next_actions[0].tool, 'wait_for_job');
  assert.deepEqual(first.calls.find(row => row.name === 'submit_specs')!.input.body, { source_text: 'Mother, 40s. Son, 10.', row_version: 3 });
  assert.equal(new Set(keys(first.calls)).size, 3, 'each step has its own derived key');
  const retry = fake(handlers);
  assert.equal((await startPresentation(retry.ctx, { name: 'Juice ad', brief_text: 'Mother, 40s. Son, 10.' }, KEY)).job_id, 'job-1');
  assert.ok(!retry.names().includes('submit_specs'));
  assert.deepEqual(keys(retry.calls), keys(first.calls).slice(0, 2), 'the same steps replay with the same keys');
  await assert.rejects(startPresentation(first.ctx, { brief_text: 'x' }, KEY), { code: 'VALIDATION_FAILED' });
  await assert.rejects(startPresentation(first.ctx, { name: 'x' }, 'short'), { code: 'VALIDATION_FAILED' });
});

test('adjust_roles previews a removal with a token, applies it only with that token, and resolves open questions', async () => {
  let roleVersion = 4;
  const handlers: Record<string, Handler> = {
    list_roles: () => [{ id: 'r1', name: 'Mother', headcount: 2, row_version: roleVersion, archived: false,
      clarifications: [{ field_path: 'age', reason: 'unclear', source: null, resolved: false }, { field_path: 'city', reason: 'unclear', source: null, resolved: false }] }],
    list_slots: () => [{ id: 'sl1', label: 'Mother 1', archived: false }, { id: 'sl2', label: 'Mother 2', archived: false }],
    list_assignments: () => [{ id: 'a1', slot_id: 'sl2', workspace_candidate_id: 'p1', position: 'main', shortlist_included: true }],
    list_workspace_candidates: () => [{ id: 'p1', candidate_id: 'c1' }],
    get_candidate: () => ({ facts: { name: 'Mona' } }),
    resize_role_slots: () => ({}), update_role: () => ({}), archive_role: () => ({}),
  };
  const first = fake(handlers);
  const preview = await adjustRoles(first.ctx, W, { changes: [{ action: 'set_headcount', role_id: 'r1', headcount: 1 }] }, KEY);
  assert.equal(preview.status, 'needs_confirmation');
  assert.deepEqual(preview.preview!.removes[0].people.map(person => person.name), ['Mona']);
  assert.ok(!first.names().includes('resize_role_slots'));
  const apply = fake(handlers);
  const applied = await adjustRoles(apply.ctx, W, { changes: [{ action: 'set_headcount', role_id: 'r1', headcount: 1 }], confirm_token: preview.confirm_token }, KEY);
  assert.equal(applied.status, 'applied');
  assert.deepEqual(apply.calls.find(row => row.name === 'resize_role_slots')!.input.body, { row_version: 4, desired_count: 1, retire_slot_ids: ['sl2'] });
  roleVersion = 5; // someone edited the role: the old token no longer applies
  const stale = await adjustRoles(fake(handlers).ctx, W, { changes: [{ action: 'set_headcount', role_id: 'r1', headcount: 1 }], confirm_token: preview.confirm_token }, KEY);
  assert.equal(stale.status, 'needs_confirmation');
  const resolve = fake(handlers);
  await adjustRoles(resolve.ctx, W, { changes: [{ action: 'resolve_questions', role_id: 'r1', field_paths: ['age'] }] }, KEY);
  const body = resolve.calls.find(row => row.name === 'update_role')!.input.body as { clarifications: { field_path: string; resolved: boolean }[] };
  assert.deepEqual(body.clarifications.map(item => [item.field_path, item.resolved]), [['age', true], ['city', false]]);
});

test('add_person fills unknown facts with nulls, asks before overriding role requirements, and passes the override when confirmed', async () => {
  let refuse = true;
  const handlers: Record<string, Handler> = {
    create_candidate: () => ({ id: 'c9', possible_duplicate: true, facts: { name: 'Omar' } }),
    // Cycle 14: with a role the person is added and placed by one bulk casting call.
    cast_slot_bulk: input => {
      const body = input.body as { people: { override_requirements?: boolean }[] };
      if (refuse && !body.people[0].override_requirements) throw new DomainError('ROLE_REQUIREMENTS_NOT_MET', 'no', 409, { people: [0] });
      return { slot: { id: 'sl1', role_id: 'r2', label: 'Son 1', sort_order: 0, row_version: 2, archived: false }, changed: true,
        people: [{ index: 0, candidate_id: 'c9', workspace_candidate_id: 'p9', assignment_id: 'a9', outcome: 'created', added_to_presentation: true }],
        removed_assignment_ids: [], demoted_assignment_ids: [], assignments: [] };
    },
  };
  const first = fake(handlers);
  const asked = await addPerson(first.ctx, W, { facts: { name: 'Omar', city: 'Giza' }, role_id: 'r2' }, KEY);
  assert.equal(asked.status, 'needs_confirmation');
  const facts = (first.calls[0].input.body as { facts: Record<string, unknown> }).facts;
  assert.equal(facts.city, 'Giza'); assert.equal(facts.age_or_range, null); assert.deepEqual(facts.languages, []);
  const second = fake(handlers);
  const added = await addPerson(second.ctx, W, { facts: { name: 'Omar' }, role_id: 'r2', override_requirements: true }, KEY);
  assert.equal(added.status, 'added'); assert.equal((added.next_actions[0].arguments as Record<string, unknown>).name, 'list_duplicate_matches');
  assert.equal(added.assignment_id, 'a9');
  refuse = false;
  await assert.rejects(addPerson(second.ctx, W, { facts: {} }, KEY), { code: 'VALIDATION_FAILED' });
});

test('cast_people adds a library person to the project, places them in the Selection as Main, and removes a choice, in one slot call', async () => {
  const pool = [{ id: 'p1', candidate_id: 'c1', row_version: 1 }];
  const assignments = [{ id: 'old', slot_id: 'sl1', workspace_candidate_id: 'p1', position: 'option', shortlist_included: false, row_version: 2 }];
  const handlers: Record<string, Handler> = {
    list_assignments: () => assignments, list_workspace_candidates: () => pool,
    list_slots: () => [{ id: 'sl1', role_id: 'r1', label: 'Son 1', row_version: 7, archived: false }],
    cast_slot_bulk: () => ({ slot: { id: 'sl1', role_id: 'r1', label: 'Son 1', sort_order: 0, row_version: 8, archived: false }, changed: true,
      people: [{ index: 0, candidate_id: 'c2', workspace_candidate_id: 'p2', assignment_id: 'new', outcome: 'created', added_to_presentation: true }],
      removed_assignment_ids: ['old'], demoted_assignment_ids: [],
      assignments: [{ id: 'new', slot_id: 'sl1', workspace_candidate_id: 'p2', position: 'main', shortlist_included: true, final_included: true, row_version: 1 }] }),
    get_workspace_summary: () => ({ assignment_count: { shortlist: 2, selection: 1, final: 1 } }),
  };
  const { ctx, calls } = fake(handlers);
  const result = await castPeople(ctx, W, { moves: [{ candidate_id: 'c2', role_id: 'r1', lane: 'selection', position: 'main' }, { remove: true, assignment_id: 'old' }] }, KEY);
  assert.deepEqual(calls.find(row => row.name === 'cast_slot_bulk')!.input.body, { slot_id: 'sl1', people: [{ candidate_id: 'c2', lane: 'selection', position: 'main' }], remove_assignment_ids: ['old'] });
  assert.deepEqual(calls.map(row => row.name).sort(), ['cast_slot_bulk', 'cast_slots_bulk', 'get_workspace_summary', 'list_assignments', 'list_slots', 'list_workspace_candidates']);
  assert.deepEqual(result.results.map(row => row.status), ['placed', 'removed']);
  assert.equal(result.results[0].lane, 'final'); assert.equal(result.results[0].position, 'main');
  await assert.rejects(castPeople(ctx, W, { moves: [{ candidate_id: 'c2' }] }, KEY), { code: 'VALIDATION_FAILED' });
});

test('set_picture extracts the frame at a tape moment, matches it within 40 ms, and pins it with the framing', async () => {
  let extracted = false; let jobReads = 0; let clock = 0;
  const handlers: Record<string, Handler> = {
    list_workspace_candidates: () => [{ id: 'p1', candidate_id: 'c1', row_version: 3 }],
    get_candidate_media: () => [{ id: 'm1', source_asset_id: 'video-1', available_frames: extracted ? [{ asset_id: 'f-new', timestamp_ms: 12_020 }] : [] }],
    extract_candidate_frames: () => ({ job_id: 'job-f' }),
    get_job: () => { if (++jobReads >= 2) extracted = true; return { status: extracted ? 'succeeded' : 'running', error: null }; },
    update_workspace_candidate: () => ({}),
  };
  const { ctx, calls } = fake(handlers); ctx.sleep = async ms => { clock += ms; }; ctx.now = () => clock;
  const pinned = await setPicture(ctx, W, { candidate_id: 'c1', candidate_media_id: 'm1', timestamp_ms: 12_000, crop: { focal_x: 0.5, focal_y: 0.3, zoom: 1.2 } }, KEY);
  assert.equal(pinned.status, 'pinned');
  assert.deepEqual(calls.find(row => row.name === 'extract_candidate_frames')!.input.body, { source_asset_id: 'video-1', timestamps_ms: [12_000] });
  assert.deepEqual(calls.find(row => row.name === 'update_workspace_candidate')!.input.body, { row_version: 3, portrait_asset_id: 'f-new', portrait_source: 'frame',
    media_selection_state: 'pinned', portrait_crop: { focal_x: 0.5, focal_y: 0.3, zoom: 1.2 } });
  await assert.rejects(setPicture(ctx, W, { candidate_id: 'c1', photo_id: 'x', frame_asset_id: 'y' }, KEY), { code: 'VALIDATION_FAILED' });
  await assert.rejects(setPicture(ctx, W, { candidate_id: 'nobody', frame_asset_id: 'y' }, KEY), { code: 'VALIDATION_FAILED' });
});

test('share_with_client creates the lane series with an external audience when needed and returns the link URL; hold uses the link row version', async () => {
  const handlers: Record<string, Handler> = {
    list_presentation_series: () => [{ id: 'internal', output_type: 'selection', archived: false, audience_snapshot: { scope: 'internal' }, template_version: '1.4.5' }],
    list_audience_presets: () => [{ id: 'aud-ext', label: 'Client', scope: 'external', archived: false }],
    create_presentation_series: () => ({ id: 'ext-series' }),
    create_review_link: () => ({ link: { id: 'l1', label: null, expires_at: '2027-01-05T00:00:00Z' }, url: 'https://studio.example/r/abc', token: 't' }),
    list_review_links: () => [{ id: 'l1', series_id: 'ext-series', label: null, expires_at: null, revoked_at: null, row_version: 6 }],
    hold_review_link: () => ({}),
  };
  const { ctx, calls } = fake(handlers);
  const shared = await shareWithClient(ctx, W, { lane: 'selection', expires_in_days: 7, downloads: true }, KEY);
  assert.equal(shared.url, 'https://studio.example/r/abc');
  assert.equal((calls.find(row => row.name === 'create_presentation_series')!.input.body as Record<string, unknown>).audience_preset_id, 'aud-ext');
  const link = calls.find(row => row.name === 'create_review_link')!.input.body as Record<string, unknown>;
  assert.equal(link.series_id, 'ext-series'); assert.equal(link.download_enabled, true); assert.equal(link.feedback_visibility, 'private');
  await shareWithClient(ctx, W, { action: 'hold', link_id: 'l1' }, KEY);
  assert.deepEqual(calls.find(row => row.name === 'hold_review_link')!.input.body, { held: true, row_version: 6 });
  await assert.rejects(shareWithClient(ctx, W, { lane: 'selection', expires_in_days: 400 }, KEY), { code: 'VALIDATION_FAILED' });
});

// Cycle 15 (N2): the database replays a link or an invitation only for the same body. A retry in the same hour, or in
// the next hour, must send what the first call sent, so the time-based expiry does not refuse the replay.
test('share_with_client and invite_people send the same body when retried later (the replay check hashes it)', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-10T10:05:00Z') });
  const seen = new Map<string, string>();
  const replay = (body: unknown, key: string, answer: unknown) => {
    const text = JSON.stringify(body); const first = seen.get(key);
    if (first !== undefined && first !== text) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Different request for this key.', 409);
    seen.set(key, text); return answer;
  };
  const handlers: Record<string, Handler> = {
    list_presentation_series: () => [{ id: 'ext', output_type: 'selection', archived: false, audience_snapshot: { scope: 'external' }, template_version: '1.4.6' }],
    create_review_link: input => replay(input.body, input.idempotency_key as string, { link: { id: 'l1', label: null, expires_at: null }, url: 'https://studio.example/r/abc', token: 't' }),
    invite_to_project: input => replay(input.body, input.idempotency_key as string, { invite_url: 'https://studio.example/i/x' }) };
  const { ctx, calls } = fake(handlers);
  await shareWithClient(ctx, W, { lane: 'selection' }, KEY);
  assert.equal('expires_at' in (calls.find(row => row.name === 'create_review_link')!.input.body as object), false, 'the default 30 days is left to the database');
  await shareWithClient(ctx, W, { lane: 'selection', expires_in_days: 7 }, 'share-seven-days-key-0001');
  await invitePeople(ctx, 'p1', { emails: ['a@everyone.film'], role: 'viewer', access_days: 14 }, 'invite-key-000000000001');
  t.mock.timers.setTime(Date.parse('2026-12-10T10:50:00Z'));
  await shareWithClient(ctx, W, { lane: 'selection', expires_in_days: 7 }, 'share-seven-days-key-0001');
  t.mock.timers.setTime(Date.parse('2026-12-10T11:20:00Z'));
  const again = await shareWithClient(ctx, W, { lane: 'selection', expires_in_days: 7 }, 'share-seven-days-key-0001');
  assert.equal(again.url, 'https://studio.example/r/abc');
  const invited = await invitePeople(ctx, 'p1', { emails: ['a@everyone.film'], role: 'viewer', access_days: 14 }, 'invite-key-000000000001');
  assert.equal(invited.results[0].status, 'invited');
});

test('invite_people reports each address; reply_to_client sends a reply, a staff pick and an availability answer', async () => {
  const invite = fake({ invite_to_project: input => { if ((input.body as { email: string }).email === 'bad@x.io') throw new DomainError('VALIDATION_FAILED', 'Enter a valid email address.', 400); return {}; } });
  const invited = await invitePeople(invite.ctx, 'p1', { emails: ['A@everyone.film', 'bad@x.io', 'a@everyone.film'], role: 'editor', access_never_expires: true }, KEY);
  assert.deepEqual(invited.results.map(row => [row.email, row.status]), [['a@everyone.film', 'invited'], ['bad@x.io', 'not_invited']]);
  assert.equal((invite.calls[0].input.body as { access_expires_at: unknown }).access_expires_at, null);
  const reply = fake({ create_person_comment: () => ({}), set_staff_pick: () => ({}), answer_availability: () => ({}) });
  const done = await replyToClient(reply.ctx, 's1', { assignment_id: 'a1', comment: 'She is free in May.', reply_to: 'cm1', visibility: 'external', staff_pick: 'like', availability: 'available' }, KEY);
  assert.equal(done.applied.length, 3);
  assert.deepEqual(reply.calls[0].input.body, { assignment_id: 'a1', body: 'She is free in May.', parent_comment_id: 'cm1', visibility: 'external' });
  await assert.rejects(replyToClient(reply.ctx, 's1', { assignment_id: 'a1' }, KEY), { code: 'VALIDATION_FAILED' });
});

test('one path serves a read (GET) and a change (POST); changes need a key and a JSON body', async () => {
  const { ctx } = fake({ search_candidates: () => [], create_candidate: () => ({ id: 'c1', possible_duplicate: false, facts: { name: 'A' } }), add_workspace_candidate: () => ({ id: 'p1' }) });
  const read = await handleJourneyRequest(new Request('http://x/api/v1/workspaces/w/people'), ['workspaces', 'w', 'people'], ctx, 'r');
  assert.equal(read.status, 200);
  const post = (key?: string) => handleJourneyRequest(new Request('http://x/api/v1/workspaces/w/people', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ facts: { name: 'A' } }) }), ['workspaces', 'w', 'people'], ctx, 'r', key);
  assert.equal((await post(KEY)).status, 200);
  assert.equal((await post()).status, 400);
  assert.equal((await handleJourneyRequest(new Request('http://x/api/v1/workspaces/w/people', { method: 'DELETE' }), ['workspaces', 'w', 'people'], ctx, 'r', KEY)).status, 405);
  await organiseSlides(fake({ get_workspace: () => ({ row_version: 2 }), set_slides_hidden: () => ({}) }).ctx, W, { hide_slot_ids: ['s1'] }, KEY);
});

test('organise_slides deletes slides like the editor: preview, ask about a role left empty, apply with the token, then restore', async () => {
  const roles = [{ id: 'r1', name: 'Father', sort_order: 0, archived: false, row_version: 3, headcount: 1 }, { id: 'r2', name: 'Kids', sort_order: 1, archived: false, row_version: 5, headcount: 3 }];
  const slots: Record<string, unknown[]> = { r1: [{ id: 'f', role_id: 'r1', sort_order: 0, archived: false }], r2: ['k1', 'k2', 'k3'].map((id, n) => ({ id, role_id: 'r2', sort_order: n, archived: false })) };
  const handlers: Record<string, Handler> = {
    list_roles: () => roles, list_slots: input => slots[input.role_id as string],
    list_assignments: () => [{ id: 'a1', slot_id: 'f', workspace_candidate_id: 'p1' }, { id: 'a2', slot_id: 'k1', workspace_candidate_id: 'p2' }, { id: 'a3', slot_id: 'k3', workspace_candidate_id: 'p3' }],
    archive_role: () => ({}), resize_role_slots: () => ({}),
    get_casting_retirement: input => ({ undo_event_id: `e-${String(input.resource_id)}`, expected_workspace_row_version: 9, can_undo: true, unavailable_reason: null }), undo_casting_retirement: () => ({}),
  };
  // Father loses its last slide: ask first, no token yet, nothing written.
  const asking = fake(handlers);
  const ask = await organiseSlides(asking.ctx, W, { delete_slot_ids: ['f', 'k1'] }, KEY) as Record<string, unknown>;
  assert.equal(ask.status, 'needs_confirmation'); assert.equal(ask.confirm_token, null);
  assert.deepEqual((ask.preview as Record<string, unknown>).roles_left_without_slides, ['Father']);
  assert.ok(!asking.names().some(name => name === 'archive_role' || name === 'resize_role_slots'));
  // The answer gives a token for exactly this removal; a wrong token applies nothing.
  const body = { delete_slot_ids: ['f', 'k1'], delete_empty_roles: true };
  const preview = await organiseSlides(fake(handlers).ctx, W, body, KEY) as Record<string, unknown>;
  assert.equal((preview.preview as Record<string, unknown>).casting_choices, 2); assert.match(String(preview.confirm_token), /^confirm-/u);
  const wrong = fake(handlers); assert.equal((await organiseSlides(wrong.ctx, W, { ...body, confirm_token: 'confirm-x' }, KEY) as Record<string, unknown>).status, 'needs_confirmation');
  const applying = fake(handlers);
  const applied = await organiseSlides(applying.ctx, W, { ...body, confirm_token: preview.confirm_token }, KEY) as Record<string, unknown>;
  assert.equal(applied.status, 'applied'); assert.deepEqual(applied.deleted_role_ids, ['r1', 'r2']);
  const writes = applying.calls.filter(row => row.name === 'archive_role' || row.name === 'resize_role_slots');
  assert.deepEqual(writes.map(row => [row.name, row.input.role_id]), [['archive_role', 'r1'], ['resize_role_slots', 'r2']]);
  assert.deepEqual((writes[1].input.body as Record<string, unknown>), { row_version: 5, desired_count: 2, retire_slot_ids: ['k1'] });
  assert.equal(new Set(keys(writes)).size, 2);
  // Undo: newest removal first, each from its recorded restoration choice.
  const restoring = fake(handlers);
  await organiseSlides(restoring.ctx, W, { restore_role_ids: ['r1', 'r2'] }, 'journey-key-restore-0123');
  assert.deepEqual(restoring.calls.filter(row => row.name === 'undo_casting_retirement').map(row => row.input.event_id), ['e-r2', 'e-r1']);
});

// Cycle 15 (A11): adjust_roles reads the roles once; a role is read again only when an earlier change in the same call
// touched it (its row_version moved on), and a headcount change reuses the slots it read for the preview.
test('adjust_roles reads the roles once and again only for a role it already changed', async () => {
  let version = 1;
  const roleRow = (id: string) => ({ id, name: id, headcount: 2, archived: false, row_version: id === 'r1' ? version : 1, clarifications: [], requirements: null });
  const { ctx, names, calls } = fake({
    list_roles: () => [roleRow('r1'), roleRow('r2'), roleRow('r3')],
    list_slots: () => [{ id: 's1', label: '1', archived: false }, { id: 's2', label: '2', archived: false }],
    update_role: input => { if (input.role_id === 'r1') version++; return {}; }, resize_role_slots: () => ({}) });
  await adjustRoles(ctx, W, { changes: [{ action: 'update', role_id: 'r1', name: 'Mother' }, { action: 'update', role_id: 'r2', name: 'Son' },
    { action: 'set_headcount', role_id: 'r3', headcount: 3 }, { action: 'update', role_id: 'r1', presentation_note: 'Warm' }] }, KEY);
  assert.equal(names().filter(name => name === 'list_roles').length, 2, 'once up front, once more for r1 changed twice');
  assert.equal(names().filter(name => name === 'list_slots').length, 1, 'the headcount change reuses its preview read');
  const updates = calls.filter(row => row.name === 'update_role').map(row => (row.input.body as { row_version: number }).row_version);
  assert.deepEqual(updates, [1, 1, 2], 'the second change to r1 uses its new row_version');
});

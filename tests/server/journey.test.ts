import test from 'node:test';
import { assertOperationInput } from './journey-contract.ts';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { DomainError } from '@eps/domain';
import type { JourneyContext, OperationCall } from '../../apps/web/lib/journey/context.ts';
import { projectStatus, findProject } from '../../apps/web/lib/journey/projects.ts';
import { contactSheet, findPeople, viewPerson } from '../../apps/web/lib/journey/people.ts';
import { reviewDigest } from '../../apps/web/lib/journey/feedback.ts';
import { waitForJob } from '../../apps/web/lib/journey/jobs.ts';
import { handleJourneyRequest } from '../../apps/web/lib/journey-http.ts';

const W = 'workspace-1', P = 'project-1';
type Handler = (input: Record<string, unknown>) => unknown;
function fake(handlers: Record<string, Handler>, images: Partial<JourneyContext['images']> = {}) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const call: OperationCall = async (name, input = {}) => {
    calls.push({ name, input });
    assertOperationInput(name, input); // EPS-02: every internal call must match the schema of the operation it names
    const handler = handlers[name];
    if (!handler) throw new DomainError('CAPABILITY_REQUIRED', `not permitted: ${name}`, 403);
    const value = handler(input) as { data?: unknown; page?: unknown };
    return (value && typeof value === 'object' && 'data' in value ? value : { data: value, page: { next_cursor: null } }) as never;
  };
  const tile = sharp({ create: { width: 300, height: 400, channels: 3, background: '#557799' } }).jpeg().toBuffer();
  const ctx: JourneyContext = { call, images: { photo: async () => tile, media: async () => tile, ...images } };
  return { ctx, calls };
}
const role = (id: string, name: string, open = 0) => ({ id, name, headcount: 1, archived: false, clarifications: Array.from({ length: open }, () => ({ resolved: false })) });
const person = (id: string, name: string) => ({ id, facts: { name, age_or_range: '30', stated_gender: null, city: 'Cairo', languages: ['ar'] }, review_status: 'reviewed', possible_duplicate: false, row_version: 1 });

test('project_status: one read of roles, open questions, lanes, live links, feedback and running jobs, with next steps', async () => {
  const { ctx } = fake({
    get_project: () => ({ id: P, name: 'Juice ad', client_name: 'Acme', casting_workspace_id: W, can_edit: true, presentation_type: 'casting' }),
    get_workspace: () => ({ id: W, title: 'Juice ad', active_output: 'shortlist', row_version: 4, draft_revision: 2, has_unpublished_changes: true }),
    get_workspace_summary: () => ({ roles_needing_clarification: 1, project_candidate_count: 9, unreviewed_candidate_count: 2, open_slot_count: 3,
      assignment_count: { shortlist: 6, selection: 2, final: 1 } }),
    list_roles: () => [role('r1', 'Mother', 2), role('r2', 'Son')],
    list_presentation_series: () => [{ id: 's1', output_type: 'selection', archived: false, audience_snapshot: { scope: 'external' }, template_version: '1.4.5' }],
    list_review_links: () => [{ id: 'l1', series_id: 's1', label: 'Client', expires_at: '2027-01-01T00:00:00Z', revoked_at: null, held: false }],
    list_jobs: input => input.status === 'running' ? [{ id: 'j1', kind: 'candidate_scan', status: 'running', stage: 'transcribe', progress_completed: 1, progress_total: 4 }] : [],
    list_person_feedback: () => ({ people: [{ assignment_id: 'a1', likes: 2, dislikes: 1, comment_count: 3, unresolved_count: 1 }], comments: [] }),
  });
  const status = await projectStatus(ctx, { project_id: P });
  assert.equal(status.roles.find(row => row.name === 'Mother')?.open_questions, 2);
  const selection = status.lanes.find(row => row.lane === 'picked')!;
  assert.equal(selection.series_id, 's1'); assert.equal(selection.live_links.length, 1);
  assert.deepEqual(selection.feedback, { likes: 2, dislikes: 1, comments: 3, unresolved: 1 });
  assert.equal(status.lanes.find(row => row.lane === 'pool')!.series_id, null);
  assert.deepEqual(status.active_jobs.map(job => job.progress), ['1/4']);
  const tools = status.next_actions.map(action => action.tool);
  for (const tool of ['wait_for_job', 'find_people', 'review_digest', 'contact_sheet']) assert.ok(tools.includes(tool), tool);
  assert.match(status.summary, /Selection 6, Shortlist 2, Final 1/u);
});

test('project_status without a workspace says so and points at starting one; missing optional reads do not fail it', async () => {
  const { ctx } = fake({ get_project: () => ({ id: P, name: 'New', client_name: null, casting_workspace_id: null, can_edit: true }) });
  const status = await projectStatus(ctx, { project_id: P });
  assert.equal(status.workspace, null);
  assert.equal(status.next_actions[0].tool, 'start_presentation'); assert.deepEqual(status.next_actions[0].arguments, { body: { project_id: status.project.id } });
  const found = await findProject(fake({ list_project_folders: () => [{ id: P, name: 'New', client_name: null, casting_workspace_id: null, can_edit: true, folder: { archived: false }, labels: [] }] }).ctx, { q: 'new' });
  assert.equal(found.projects[0].client, 'Not provided');
});

test('find_people reports role fit and suggests a contact sheet of the results', async () => {
  const { ctx, calls } = fake({ search_candidates: () => [{ ...person('c1', 'Mona'), tape_count: 2, portrait_photo: null, portrait_frame_asset_id: 'f1',
    role_fit: { fits: false, failed: ['age'], unknown: ['height'] } }] });
  const result = await findPeople(ctx, { workspace_id: W, role_id: 'r1', fits_role: false });
  assert.equal(calls[0].input.show_all, true);
  assert.deepEqual(result.people[0].role_fit, { fits: false, missing: ['age'], unknown: ['height'] });
  assert.deepEqual(result.next_actions[0].arguments, { workspace_id: W, candidate_ids: ['c1'] });
});

test('contact_sheet for a lane numbers the cast people, prefers the pinned picture, and returns one image', async () => {
  const seen: string[] = [];
  const { ctx } = fake({
    list_assignments: () => [{ id: 'a1', slot_id: 'sl1', workspace_candidate_id: 'p1', position: 'main', shortlist_included: true, final_included: true },
      { id: 'a2', slot_id: 'sl2', workspace_candidate_id: 'p2', position: 'option', shortlist_included: false, final_included: false }],
    list_workspace_candidates: () => [{ id: 'p1', candidate_id: 'c1', portrait_asset_id: 'frame-9', portrait_source: 'frame', media_selection_state: 'pinned' },
      { id: 'p2', candidate_id: 'c2', portrait_asset_id: null, portrait_source: null, media_selection_state: 'unset' }],
    list_roles: () => [role('r1', 'Mother'), role('r2', 'Son')],
    list_slots: input => [{ id: input.role_id === 'r1' ? 'sl1' : 'sl2', label: input.role_id === 'r1' ? 'Mother 1' : 'Son 1', archived: false }],
    get_candidate: input => person(input.candidate_id as string, input.candidate_id === 'c1' ? 'Mona' : 'Omar'),
    list_candidate_photos: () => [{ id: 'ph1', position: 1, cover: true, asset_id: 'photo-1', thumb_asset_id: 'thumb-1' }],
  }, { media: async id => { seen.push(`media:${id}`); return sharp({ create: { width: 200, height: 250, channels: 3, background: '#aa3300' } }).jpeg().toBuffer(); },
    photo: async id => { seen.push(`photo:${id}`); return sharp({ create: { width: 200, height: 250, channels: 3, background: '#0033aa' } }).jpeg().toBuffer(); } });
  const sheet = await contactSheet(ctx, { workspace_id: W, lane: 'shortlist' });
  assert.deepEqual(sheet.legend.map(row => [row.number, row.title, row.role, row.position]), [[1, 'Mona', 'Mother', 'main'], [2, 'Omar', 'Son', null]]);
  assert.deepEqual(seen.sort(), ['media:frame-9', 'photo:thumb-1']);
  assert.ok(sheet.image && sheet.image.base64.length > 100);
  await assert.rejects(contactSheet(ctx, { workspace_id: W, lane: 'shortlist', candidate_id: 'c1' }), { code: 'VALIDATION_FAILED' });
  await assert.rejects(contactSheet(ctx, { candidate_ids: Array.from({ length: 17 }, (_v, i) => `c${i}`) }), { code: 'VALIDATION_FAILED' });
});

test('view_person keeps provided profile values with their source and tolerates a profile it may not read', async () => {
  const handlers: Record<string, Handler> = {
    get_candidate: () => person('c1', 'Mona'),
    get_candidate_profile: () => ({ fields: [{ key: 'height_cm', effective: { value: 170, source: 'staff' } }, { key: 'eye_colour', effective: null }, { key: 'skills', effective: { value: [], source: 'video' } }] }),
    list_candidate_photos: () => [], get_candidate_media: () => [{ id: 'm1', available_frames: [{ asset_id: 'f1', timestamp_ms: 1500 }], languages: ['ar'] }],
  };
  const full = await viewPerson(fake(handlers).ctx, { candidate_id: 'c1' });
  assert.deepEqual(full.profile, { height_cm: { value: 170, source: 'staff' } });
  assert.deepEqual(full.picture, { kind: 'frame', asset_id: 'f1' }); assert.ok(full.image);
  const withoutProfile = await viewPerson(fake({ ...handlers, get_candidate_profile: undefined as unknown as Handler }).ctx, { candidate_id: 'c1' });
  assert.equal(withoutProfile.profile, null);
});

// Cycle 15: view_person reads photos and media once (N4) and starts auto frames only for someone in the project whose
// tape has no frames yet (owner decision, A7).
test('view_person reads pictures once and asks for auto frames only for a project person with an unframed tape', async () => {
  const framed = [{ id: 'm1', available_frames: [{ asset_id: 'f1', timestamp_ms: 1500 }] }];
  const unframed = [{ id: 'm2', available_frames: [] }];
  for (const [media, inProject, expected] of [[framed, true, 0], [unframed, false, 0], [unframed, true, 1]] as const) {
    const f = fake({ get_candidate: () => person('c1', 'Mona'), get_candidate_profile: () => ({ fields: [] }), list_candidate_photos: () => [], get_candidate_media: () => [...media],
      list_workspace_candidates: () => inProject ? [{ id: 'p1', candidate_id: 'c1', portrait_asset_id: null, portrait_source: null, media_selection_state: 'library' }] : [],
      request_auto_frames: () => ({ items: [] }) });
    await viewPerson(f.ctx, { candidate_id: 'c1', workspace_id: 'w1' });
    const count = (name: string) => f.calls.filter(row => row.name === name).length;
    assert.equal(count('request_auto_frames'), expected, `in project ${inProject}, frames ${media === framed}`);
    assert.equal(count('list_candidate_photos'), 1); assert.equal(count('get_candidate_media'), 1);
  }
});

test('review_digest merges people across a lane\'s series, filters comments by date and offers a ready reply', async () => {
  const comment = (id: string, at: string, team = false) => ({ id, assignment_id: 'a1', parent_comment_id: null, author_display_name: team ? 'Staff' : 'Client', company: 'Acme',
    from_team: team, visibility: 'external', link_label: 'Client', body: `note ${id}`, resolved: false, created_at: at, from_earlier_snapshot: false });
  const { ctx } = fake({
    list_presentation_series: () => [{ id: 's1', output_type: 'selection', archived: false }, { id: 's2', output_type: 'selection', archived: false }, { id: 's3', output_type: 'final', archived: false }],
    list_person_feedback: input => ({ series_id: input.series_id, people: [{ assignment_id: 'a1', likes: 1, dislikes: 0, comment_count: 1, unresolved_count: 1, picks: [], availability: null }],
      comments: input.series_id === 's1' ? [comment('old', '2026-11-01T00:00:00Z'), comment('new', '2026-12-05T00:00:00Z')] : [] }),
    list_assignments: () => [{ id: 'a1', workspace_candidate_id: 'p1', slot_id: 'sl1', position: 'main' }],
    list_workspace_candidates: () => [{ id: 'p1', candidate_id: 'c1' }],
    get_candidate: () => person('c1', 'Mona'),
  });
  const digest = await reviewDigest(ctx, { workspace_id: W, lane: 'selection', since: '2026-12-01T00:00:00Z' });
  assert.deepEqual(digest.series_ids, ['s1', 's2']);
  assert.equal(digest.people[0].name, 'Mona'); assert.equal(digest.people[0].likes, 2);
  assert.deepEqual(digest.people[0].comments.map(row => row.comment_id), ['new']);
  const reply = digest.next_actions.find(action => action.tool === 'reply_to_client')!;
  assert.deepEqual(reply.arguments, { series_id: 's1', body: { assignment_id: 'a1', reply_to: 'new' } });
  await assert.rejects(reviewDigest(ctx, { workspace_id: W, lane: 'everything' }), { code: 'VALIDATION_FAILED' });
});

test('wait_for_job polls until done, explains a brief reading, and offers a retry only when allowed', async () => {
  let reads = 0; let clock = 0;
  const job = (status: string, extra: Record<string, unknown> = {}) => ({ id: 'j1', workspace_id: W, kind: 'specs_extract', status, stage: 'extract_specs', attempt: 1,
    progress_completed: null, progress_total: null, resource_id: 'spec', error: null, row_version: 3, ...extra });
  const { ctx } = fake({ get_job: () => (++reads < 3 ? job('running') : job('succeeded')), list_roles: () => [role('r1', 'Mother', 1), role('r2', 'Son')], list_slots: input => [{ id: `s-${String(input.role_id)}`, label: '1', archived: false }] });
  ctx.sleep = async ms => { clock += ms; }; ctx.now = () => clock;
  const done = await waitForJob(ctx, { job_id: 'j1', wait_seconds: 30 });
  assert.equal(done.job.status, 'succeeded'); assert.deepEqual(done.outcome, { workspace_id: W, open_questions: 1, roles: [
    { role_id: 'r1', name: 'Mother', headcount: 1, slot_ids: ['s-r1'], open_questions: 1, cast_filters_set: false },
    { role_id: 'r2', name: 'Son', headcount: 1, slot_ids: ['s-r2'], open_questions: 0, cast_filters_set: false }] });
  const failing = fake({ get_job: () => job('failed', { error: { code: 'X', message: 'Provider down', retryable: true }, can_retry: true }) }).ctx;
  const failed = await waitForJob(failing, { job_id: 'j1', wait_seconds: 0 });
  assert.equal(failed.next_actions[0].arguments.name, 'retry_job');
  const stuck = fake({ get_job: () => job('running') }).ctx; let t = 0; stuck.sleep = async ms => { t += ms; }; stuck.now = () => t;
  const still = await waitForJob(stuck, { job_id: 'j1', wait_seconds: 5 });
  assert.equal(still.outcome, null); assert.equal(still.next_actions[0].tool, 'wait_for_job');
  await assert.rejects(waitForJob(stuck, { job_id: 'j1', wait_seconds: 121 }), { code: 'VALIDATION_FAILED' });
});

test('journey HTTP routes take only their own query parameters and GET', async () => {
  const { ctx } = fake({ list_project_folders: () => [] });
  const ok = await handleJourneyRequest(new Request('http://x/api/v1/journey/projects?q=juice'), ['journey', 'projects'], ctx, 'r');
  assert.equal(ok.status, 200);
  assert.equal((await handleJourneyRequest(new Request('http://x/api/v1/journey/projects?owner=me'), ['journey', 'projects'], ctx, 'r')).status, 400);
  assert.equal((await handleJourneyRequest(new Request('http://x/api/v1/journey/projects', { method: 'POST' }), ['journey', 'projects'], ctx, 'r')).status, 405);
  assert.equal((await handleJourneyRequest(new Request('http://x/api/v1/contact-sheets?candidate_ids=a,b%2Fc'), ['contact-sheets'], ctx, 'r')).status, 400);
});

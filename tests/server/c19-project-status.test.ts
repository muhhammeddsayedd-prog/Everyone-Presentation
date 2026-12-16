import test from 'node:test';
import assert from 'node:assert/strict';
import { DomainError, parseWorkspaceRoleCounts, parseWorkspaceSlideRoster, type WorkspaceRoleCounts, type WorkspaceSlideRoster } from '@eps/domain';
import { findProject, projectStatus, statusView, STATUS_FULL_MAX_PEOPLE } from '../../apps/web/lib/journey/projects.ts';
import { waitForJob } from '../../apps/web/lib/journey/jobs.ts';
import { startPresentation } from '../../apps/web/lib/journey/writes-setup.ts';
import { studioUrl, type JourneyContext, type OperationCall } from '../../apps/web/lib/journey/context.ts';
import { handleWorkspaceSummaryRequest, isWorkspaceSummaryRoute } from '../../apps/web/lib/workspace-summary-http.ts';
import { assertOperationInput } from './journey-contract.ts';

// c19 (S3 light project status, S7.4 studio_url).
const ORIGIN = 'https://studio.example.test';
const P = '11111111-1111-4111-8111-111111111111'; const W = '22222222-2222-4222-8222-222222222222';
const R1 = '33333333-3333-4333-8333-333333333331'; const R2 = '33333333-3333-4333-8333-333333333332';
const S1 = '44444444-4444-4444-8444-444444444441'; const S2 = '44444444-4444-4444-8444-444444444442'; const S3 = '44444444-4444-4444-8444-444444444443';
const id = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`;
type Handler = (input: Record<string, unknown>) => unknown;
function fake(handlers: Record<string, Handler>, extra: Partial<JourneyContext> = {}) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const call: OperationCall = async (name, input = {}) => {
    calls.push({ name, input });
    assertOperationInput(name, input);
    const handler = handlers[name];
    if (!handler) throw new Error(`unexpected operation ${name}`);
    const value = handler(input) as { data?: unknown };
    return (value && typeof value === 'object' && 'data' in value ? value : { data: value, page: { next_cursor: null } }) as never;
  };
  const ctx: JourneyContext = { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() }, appOrigin: ORIGIN, now: () => Date.parse('2026-12-16T12:00:00Z'), ...extra };
  return { ctx, calls, names: () => calls.map(row => row.name) };
}
const notYet = () => { throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'This needs database migration 20261216200000 (m82), which is not installed yet.', 501); };
const project = () => ({ id: P, name: 'Floward NY', client_name: 'Floward', casting_workspace_id: W, can_edit: true, presentation_type: 'casting' });
const workspace = () => ({ id: W, project_id: P, title: 'Floward NY', active_output: 'final', row_version: 3, draft_revision: 9, has_unpublished_changes: false });
const summary = (people: number) => ({ workspace_id: W, row_version: 3, draft_revision: 9, roles_needing_clarification: 1, project_candidate_count: people, unreviewed_candidate_count: 4,
  open_slot_count: 1, assignment_count: { shortlist: people - 2, selection: 40, final: 20 }, latest_ready_versions: [], review_issue_count: null });
const roleCounts = (): WorkspaceRoleCounts => ({ workspace_id: W, roles: [
  { role_id: R1, name: 'Mother', headcount: 2, open_questions: 1, slots: 2, open_slots: 0, hidden_slots: 0, people: { pool: 100, picked: 30, final: 15 }, mains: 2 },
  { role_id: R2, name: 'Son', headcount: 1, open_questions: 0, slots: 1, open_slots: 1, hidden_slots: 1, people: { pool: 0, picked: 0, final: 0 }, mains: 0 }] });
const person = (n: number, lane: 'pool' | 'picked' | 'final', extra: Record<string, unknown> = {}) => ({ assignment_id: id(100 + n), candidate_id: id(n), workspace_candidate_id: id(200 + n),
  name: `Person ${n}`, lane, position: lane === 'final' ? 'main' : null, picture_chosen: n % 2 === 0, picture_state: n % 2 === 0 ? 'pinned' : 'unset',
  portrait_source: n % 2 === 0 ? 'frame' : null, framed: n === 2, ...extra });
const roster = (names = true): WorkspaceSlideRoster => ({ workspace_id: W, names_readable: names, slides: [
  { role_id: R1, role: 'Mother', slot_id: S1, label: 'Option 1', hidden: false, people: [person(1, 'final'), person(2, 'picked')].map(row => ({ ...row, name: names ? row.name : null })) as never },
  { role_id: R1, role: 'Mother', slot_id: S2, label: 'Option 2', hidden: false, people: [person(3, 'pool')].map(row => ({ ...row, name: names ? row.name : null })) as never },
  { role_id: R2, role: 'Son', slot_id: S3, label: 'Option 1', hidden: true, people: [] }] });
const jobs = { list_jobs: (input: Record<string, unknown>) => input.status === 'running' ? [{ id: id(900), kind: 'portrait_framing', status: 'running', stage: 'detect_subjects',
  progress_completed: 3, progress_total: 9, created_at: '2026-12-16T11:59:00Z', updated_at: '2026-12-16T11:59:30Z' }] : [] };
/** Every read the full view makes, for a small project. */
const fullHandlers = (people: number): Record<string, Handler> => ({ get_project: project, get_workspace: workspace, get_workspace_summary: () => summary(people),
  list_roles: () => [{ id: R1, name: 'Mother', headcount: 2, clarifications: [{ resolved: false }], archived: false }], list_presentation_series: () => [], list_review_links: () => [],
  list_assignments: () => [{ id: id(101), slot_id: S1, position: 'main', final_included: true, shortlist_included: true, workspace_candidate_id: id(201) }],
  list_workspace_candidates: () => [{ id: id(201), candidate_id: id(1), portrait_asset_id: id(301), media_selection_state: 'pinned' }],
  list_slots: () => [{ id: S1, label: 'Option 1', archived: false }], get_candidate: () => ({ facts: { name: 'Person 1' } }), list_export_attempts: () => [], ...jobs });

test('statusView: full up to 60 people, counts above, an asked view always wins, anything else is refused', () => {
  assert.equal(STATUS_FULL_MAX_PEOPLE, 60);
  assert.deepEqual(statusView(undefined, 60), { view: 'full', defaulted: true });
  assert.deepEqual(statusView(undefined, 61), { view: 'counts', defaulted: true });
  assert.deepEqual(statusView('full', 162), { view: 'full', defaulted: false });
  assert.deepEqual(statusView('slides', 3), { view: 'slides', defaulted: false });
  assert.throws(() => statusView('names', 3), (error: unknown) => error instanceof DomainError && error.code === 'VALIDATION_FAILED');
});

test('studioUrl: the presentation in its lane, else the project page; absolute only', () => {
  assert.equal(studioUrl(ORIGIN, P, { id: W, active_output: 'final' }), `${ORIGIN}/projects/${P}/casting/${W}/final`);
  assert.equal(studioUrl(ORIGIN, P, { id: W, active_output: 'nonsense' }), `${ORIGIN}/projects/${P}/casting/${W}/shortlist`);
  assert.equal(studioUrl(ORIGIN, P), `${ORIGIN}/projects/${P}`);
  assert.equal(studioUrl(ORIGIN, 'a b/c'), `${ORIGIN}/projects/a%20b%2Fc`);
  assert.equal(studioUrl(undefined, P), null);
  assert.equal(studioUrl('', P), null);
  assert.equal(studioUrl('studio.example.test', P), null, 'never a relative link');
  assert.equal(studioUrl(`${ORIGIN}/path`, P), null, 'an origin, not a page');
});

test('view counts (default above 60 people): a handful of reads, nothing per role or per person, and says how to ask for more', async () => {
  const run = fake({ get_project: project, get_workspace: workspace, get_workspace_summary: () => summary(162), get_workspace_role_counts: () => roleCounts(), ...jobs });
  const status = await projectStatus(run.ctx, { project_id: P });
  assert.equal(status.view, 'counts');
  assert.deepEqual(run.names().sort(), ['get_project', 'get_workspace', 'get_workspace_role_counts', 'get_workspace_summary', 'list_jobs', 'list_jobs']);
  assert.deepEqual(run.calls.filter(row => row.name === 'list_jobs').map(row => row.input.status).sort(), ['queued', 'running']);
  assert.equal(status.studio_url, `${ORIGIN}/projects/${P}/casting/${W}/final`);
  assert.deepEqual(status.roles[1], { id: R2, name: 'Son', headcount: 1, open_questions: 0, slots: 1, open_slots: 1, hidden_slots: 1, people: { pool: 0, picked: 0, final: 0 }, mains: 0 });
  assert.deepEqual(status.lanes, [{ lane: 'pool', people: 160 }, { lane: 'picked', people: 40 }, { lane: 'final', people: 20 }]);
  assert.deepEqual(status.counts, { people_in_project: 162, unreviewed_people: 4, open_slots: 1, roles_with_open_questions: 1 });
  assert.match(status.summary, /Counts only \(162 people\)\. Ask project_status with view: "slides"/u);
  assert.match(status.summary, /1 job running/u);
  assert.deepEqual(status.active_jobs.map(job => job.job_id), [id(900)]);
  const tools = status.next_actions.map(action => action.tool);
  assert.deepEqual(tools, ['wait_for_job', 'read_operation', 'find_people', 'project_status']);
  assert.deepEqual(status.next_actions[2].arguments, { workspace_id: W, role_id: R2 });
  assert.deepEqual(status.next_actions[3].arguments, { project_id: P, view: 'slides' });
});

test('view counts asked for on a small project, and on a database without m82 (roles only, no per-role reads)', async () => {
  const asked = await projectStatus(fake({ get_project: project, get_workspace: workspace, get_workspace_summary: () => summary(10), get_workspace_role_counts: () => roleCounts(), ...jobs }).ctx,
    { project_id: P, view: 'counts' });
  assert.equal(asked.view, 'counts');
  assert.doesNotMatch(asked.summary, /Counts only/u, 'the size note is only for the default');
  const run = fake({ get_project: project, get_workspace: workspace, get_workspace_summary: () => summary(162), get_workspace_role_counts: notYet, ...jobs,
    list_roles: () => [{ id: R1, name: 'Mother', headcount: 2, clarifications: [{ resolved: false }, { resolved: true }], archived: false }, { id: R2, name: 'Old', headcount: 1, clarifications: [], archived: true }] });
  const old = await projectStatus(run.ctx, { project_id: P });
  assert.equal(old.view, 'counts');
  assert.deepEqual(old.roles, [{ id: R1, name: 'Mother', headcount: 2, open_questions: 1, slots: null, open_slots: null, hidden_slots: null, people: null, mains: null }]);
  assert.ok(!run.names().includes('list_slots') && !run.names().includes('list_assignments'));
});

test('view slides: one roster read, slides numbered in order with people, names and picture state', async () => {
  const run = fake({ get_project: project, get_workspace: workspace, get_workspace_summary: () => summary(162), get_workspace_slide_roster: () => roster(), ...jobs });
  const status = await projectStatus(run.ctx, { project_id: P, view: 'slides' });
  assert.equal(status.view, 'slides');
  assert.deepEqual(run.names().sort(), ['get_project', 'get_workspace', 'get_workspace_slide_roster', 'get_workspace_summary', 'list_jobs', 'list_jobs']);
  assert.equal(status.studio_url, `${ORIGIN}/projects/${P}/casting/${W}/final`);
  assert.deepEqual(status.slides!.map(slide => [slide.slide, slide.slot_id, slide.people.length, slide.hidden]), [[1, S1, 2, false], [2, S2, 1, false], [3, S3, 0, true]]);
  assert.deepEqual(status.slides![0].people[0], { candidate_id: id(1), name: 'Person 1', lane: 'final', position: 'main', picture_chosen: false, picture_state: 'unset', portrait_source: null,
    framed: false, assignment_id: id(101), workspace_candidate_id: id(201) });
  assert.deepEqual(status.roles, [{ id: R1, name: 'Mother', slot_ids: [S1, S2] }, { id: R2, name: 'Son', slot_ids: [S3] }]);
  assert.match(status.summary, /3 slides with 3 people cast, 1 empty\./u);
  assert.match(status.summary, /2 without a chosen picture\./u);
  assert.deepEqual(status.next_actions.find(action => action.tool === 'find_people')?.arguments, { workspace_id: W, role_id: R2 });
  const hidden = await projectStatus(fake({ get_project: project, get_workspace: workspace, get_workspace_summary: () => summary(162), get_workspace_slide_roster: () => roster(false), ...jobs }).ctx,
    { project_id: P, view: 'slides' });
  assert.ok(hidden.slides!.every(slide => slide.people.every((row: { name: string | null }) => row.name === null)));
  assert.match(hidden.summary, /Names are hidden/u);
});

test('view slides on a database without m82: the older reads reshaped into slides', async () => {
  const run = fake({ ...fullHandlers(10), get_workspace_slide_roster: notYet });
  const status = await projectStatus(run.ctx, { project_id: P, view: 'slides' });
  assert.equal(status.view, 'slides');
  assert.deepEqual(status.slides!.map(slide => [slide.slide, slide.slot_id]), [[1, S1]]);
  assert.equal(status.slides![0].people[0].name, 'Person 1');
  assert.equal(status.slides![0].people[0].lane, 'final');
  assert.match(status.summary, /older reads/u);
});

test('view full: the default up to 60 people, and on request above; it keeps its fields and gains view and studio_url', async () => {
  const small = fake(fullHandlers(60));
  const status = await projectStatus(small.ctx, { project_id: P });
  assert.equal(status.view, 'full');
  assert.equal(status.studio_url, `${ORIGIN}/projects/${P}/casting/${W}/final`);
  assert.ok(small.names().includes('list_slots') && small.names().includes('list_assignments'));
  for (const field of ['workspace', 'roles', 'counts', 'lanes', 'live_links_readable', 'active_jobs', 'jobs', 'failed_last_24h', 'recent_exports']) assert.ok(field in status, field);
  assert.equal(status.roles[0].slots[0].cast[0].candidate_id, id(1));
  const big = await projectStatus(fake(fullHandlers(162)).ctx, { project_id: P, view: 'full' });
  assert.equal(big.view, 'full');
  assert.doesNotMatch(big.summary, /Counts only/u);
});

test('a project without a presentation links to its project page; an unknown origin gives null, never a relative link', async () => {
  const none = await projectStatus(fake({ get_project: () => ({ ...project(), casting_workspace_id: null }) }).ctx, { project_id: P });
  assert.equal(none.studio_url, `${ORIGIN}/projects/${P}`);
  const unknown = await projectStatus(fake({ get_project: () => ({ ...project(), casting_workspace_id: null }) }, { appOrigin: undefined }).ctx, { project_id: P });
  assert.equal(unknown.studio_url, null);
  await assert.rejects(projectStatus(fake({}).ctx, { project_id: P, view: 'everything' }), /view is counts, slides or full/u);
});

test('find_project rows and start_presentation carry studio_url', async () => {
  const found = await findProject(fake({ list_project_folders: () => [{ ...project(), folder: { archived: false }, labels: [] }] }).ctx, { q: 'floward' });
  assert.equal(found.projects[0].studio_url, `${ORIGIN}/projects/${P}`);
  const started = await startPresentation(fake({ get_project: project, create_workspace: () => workspace() }).ctx, { project_id: P }, 'c19-start-key-0123456789');
  assert.equal(started.studio_url, `${ORIGIN}/projects/${P}/casting/${W}/final`);
  assert.match(started.summary, new RegExp(`Open it in the Studio: ${ORIGIN}/projects/${P}/casting/${W}/final`, 'u'));
});

test('wait_for_job: a finished brief reading takes slide ids from one roster read and answers studio_url', async () => {
  const job = { id: id(900), workspace_id: W, kind: 'specs_extract', status: 'succeeded', stage: null, attempt: 3, progress_completed: null, progress_total: null, resource_id: null, error: null, row_version: 4 };
  const run = fake({ get_job: () => job, get_workspace: workspace, get_workspace_slide_roster: () => roster(),
    list_roles: () => [{ id: R1, name: 'Mother', headcount: 2, clarifications: [], archived: false }, { id: R2, name: 'Son', headcount: 1, clarifications: [{ resolved: false }], archived: false }] });
  const done = await waitForJob(run.ctx, { job_id: job.id, wait_seconds: 0 });
  assert.ok(!run.names().includes('list_slots'), 'no read per role');
  assert.deepEqual((done.outcome as { roles: { slot_ids: string[] }[] }).roles.map(role => role.slot_ids), [[S1, S2], [S3]]);
  assert.equal('studio_url' in done ? done.studio_url : undefined, `${ORIGIN}/projects/${P}/casting/${W}/final`);
  assert.match(done.summary, /Open it in the Studio: /u);
  // Another kind of job, or a running one, has no link.
  const render = await waitForJob(fake({ get_job: () => ({ ...job, kind: 'presentation_render', resource_id: id(5) }) }).ctx, { job_id: job.id, wait_seconds: 0 });
  assert.equal('studio_url' in render, false);
});

test('parsers: the m82 reads are checked at the database boundary', () => {
  assert.deepEqual(parseWorkspaceRoleCounts(roleCounts(), W), roleCounts());
  assert.deepEqual(parseWorkspaceSlideRoster(roster(), W), roster());
  const bad = (value: unknown, parse: (value: unknown, id?: string) => unknown) => assert.throws(() => parse(value, W), (error: unknown) => error instanceof DomainError && error.code === 'CENTRAL_RESPONSE_INVALID');
  bad({ ...roleCounts(), workspace_id: id(1) }, parseWorkspaceRoleCounts);
  bad({ ...roleCounts(), extra: 1 }, parseWorkspaceRoleCounts);
  bad({ workspace_id: W, roles: [{ ...roleCounts().roles[0], open_slots: 5 }] }, parseWorkspaceRoleCounts);
  bad({ workspace_id: W, roles: [{ ...roleCounts().roles[0], people: { pool: 1, picked: 2, final: 0 } }] }, parseWorkspaceRoleCounts);
  const slides = roster();
  bad({ ...slides, slides: [{ ...slides.slides[0], people: [{ ...slides.slides[0].people[0], position: null }] }] }, parseWorkspaceSlideRoster);
  bad({ ...slides, slides: [{ ...slides.slides[0], people: [{ ...slides.slides[0].people[1], lane: 'shortlist' }] }] }, parseWorkspaceSlideRoster);
  bad({ ...slides, names_readable: false }, parseWorkspaceSlideRoster); // a name without cast.read
  bad({ ...slides, slides: [{ ...slides.slides[0], people: [{ ...slides.slides[0].people[0], picture_state: 'chosen' }] }] }, parseWorkspaceSlideRoster);
});

test('HTTP: GET /workspaces/{id}/role-counts and /slide-roster go to the shared service, accept no parameters', async () => {
  assert.ok(isWorkspaceSummaryRoute(['workspaces', W, 'role-counts']) && isWorkspaceSummaryRoute(['workspaces', W, 'slide-roster']) && isWorkspaceSummaryRoute(['workspaces', W, 'summary']));
  assert.ok(!isWorkspaceSummaryRoute(['workspaces', W, 'roster']));
  const asked: string[] = [];
  const service = { getWorkspaceSummary: async () => { asked.push('summary'); return summary(1) as never; },
    getWorkspaceRoleCounts: async (_actor: unknown, workspaceId: string) => { asked.push(`counts:${workspaceId}`); return roleCounts(); },
    getWorkspaceSlideRoster: async (_actor: unknown, workspaceId: string) => { asked.push(`roster:${workspaceId}`); return roster(); } };
  const actor = { principal_id: id(1) };
  const counts = await handleWorkspaceSummaryRequest(new Request(`http://127.0.0.1/api/v1/workspaces/${W}/role-counts`), ['workspaces', W, 'role-counts'], actor, service, 'req-1');
  assert.deepEqual((await counts.json() as { data: unknown }).data, roleCounts());
  const slides = await handleWorkspaceSummaryRequest(new Request(`http://127.0.0.1/api/v1/workspaces/${W}/slide-roster`), ['workspaces', W, 'slide-roster'], actor, service, 'req-2');
  assert.equal((await slides.json() as { data: WorkspaceSlideRoster }).data.slides.length, 3);
  assert.deepEqual(asked, [`counts:${W}`, `roster:${W}`]);
  await assert.rejects(handleWorkspaceSummaryRequest(new Request(`http://127.0.0.1/api/v1/workspaces/${W}/role-counts?x=1`), ['workspaces', W, 'role-counts'], actor, service, 'req-3'),
    (error: unknown) => error instanceof DomainError && error.code === 'VALIDATION_FAILED');
  await assert.rejects(handleWorkspaceSummaryRequest(new Request(`http://127.0.0.1/api/v1/workspaces/forged/slide-roster`), ['workspaces', 'forged', 'slide-roster'], actor, service, 'req-4'),
    (error: unknown) => error instanceof DomainError && error.status === 400);
});

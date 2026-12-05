import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composeHomeOverview, HOME_ATTENTION_LIMIT, workspaceHref, type HomeSources } from '../../packages/domain/src/home.ts';
import { applyOnboardingPatch, EMPTY_ONBOARDING, onboardingDto, parseOnboardingPatch } from '../../packages/domain/src/onboarding.ts';
import type { Project, Workspace } from '../../packages/domain/src/types.ts';
import type { WorkspaceSummary } from '../../packages/domain/src/workspace-summary.ts';
import type { ReviewLink } from '../../packages/domain/src/guest-types.ts';

// Synthetic records only.
const now = new Date('2026-12-03T10:00:00Z');
const id = (n: number) => `c1200000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const project = (n: number, name: string): Project => ({ id: id(n), name, client_id: null, client_name: 'Synthetic Client', client_logo_asset_id: null, row_version: 1, client_row_version: null, casting_workspace_id: id(n + 100), can_edit: true });
const workspace = (n: number, updated: string, extra: Partial<Workspace> = {}): Workspace => ({ id: id(n + 100), project_id: id(n), module: 'casting', title: `Workspace ${n}`, logo_asset_id: null, agency_logo_asset_id: null,
  logo_placement: 'cover', active_output: 'selection', row_version: 1, draft_revision: 1, has_unpublished_changes: false, created_at: updated, updated_at: updated, ...extra });
const summary = (n: number, extra: Partial<WorkspaceSummary> = {}): WorkspaceSummary => ({ workspace_id: id(n + 100), row_version: 1, draft_revision: 1, roles_needing_clarification: 0, project_candidate_count: 4,
  unreviewed_candidate_count: 1, open_slot_count: 2, assignment_count: { shortlist: 5, selection: 3, final: 2 }, latest_ready_versions: [], review_issue_count: null, ...extra });
const link = (n: number, expires: string, extra: Partial<ReviewLink> = {}): ReviewLink => ({ id: id(n + 200), series_id: id(n + 300), label: `Link ${n}`, expires_at: expires, download_enabled: false,
  revoked_at: null, latest_ready_version_id: id(n + 400), row_version: 1, created_at: '2026-11-20T00:00:00Z', never_expires: false, feedback_visibility: 'shared', held: false, held_snapshot_id: null, ...extra });
const job = (n: number, status: string, updated: string) => ({ id: id(n + 500), workspace_id: null, kind: 'candidate_scan', status, stage: 'transcribe', progress_completed: 1, progress_total: 4, updated_at: updated });

function sources(extra: Partial<HomeSources> = {}): HomeSources {
  return { now, projects: { items: [project(1, 'Spring'), project(2, 'Autumn')], more: false },
    workspaces: [workspace(1, '2026-12-02T09:00:00Z'), workspace(2, '2026-12-03T09:00:00Z', { has_unpublished_changes: true, active_output: 'final' })],
    summaries: new Map([[id(101), summary(1)], [id(102), summary(2, { roles_needing_clarification: 3, open_slot_count: 0, latest_ready_versions: [{ series_id: id(301), output_type: 'selection', version_no: 2 }] })]]),
    jobs: [job(1, 'failed', '2026-12-02T00:00:00Z'), job(2, 'failed', '2026-11-01T00:00:00Z'), job(3, 'running', '2026-12-03T09:59:00Z'), job(4, 'waiting_for_input', '2026-12-03T08:00:00Z')],
    links: [link(1, '2026-12-05T00:00:00Z'), link(2, '2026-12-30T00:00:00Z'), link(3, '2026-12-01T00:00:00Z'), link(4, '2026-12-20T00:00:00Z', { revoked_at: '2026-12-01T00:00:00Z' })],
    feedback: new Map([[id(401), { preferred: 2, maybe: 1, not_preferred: 0, comment_count: 3, unresolved_count: 2 }]]), ...extra };
}

test('Home ranks what needs you: failures first, then warnings, then information; history stays out', () => {
  const home = composeHomeOverview(sources());
  assert.deepEqual(home.attention.map(item => item.kind), ['job_failed', 'job_waiting', 'link_expiring', 'roles_unclear', 'feedback_unresolved', 'open_slots', 'cast_unreviewed', 'cast_unreviewed']);
  assert.equal(home.attention[0].count, 1, 'a month-old failure is history, not something waiting on you');
  assert.equal(home.attention[0].href, '/processing?status=failed');
  const roles = home.attention.find(item => item.kind === 'roles_unclear')!;
  assert.equal(roles.title, '3 roles need clarification'); assert.equal(roles.project_name, 'Autumn');
  assert.equal(roles.href, `/projects/${id(2)}/casting/${id(102)}/final`);
  const expiring = home.attention.find(item => item.kind === 'link_expiring')!;
  assert.equal(expiring.title, 'Guest link expires in 2 days');
  assert.ok(home.attention.length <= HOME_ATTENTION_LIMIT);
});

test('Home lists the newest workspaces first with their lanes; links only while live, soonest expiry first', () => {
  const home = composeHomeOverview(sources());
  assert.deepEqual(home.workspaces.map(item => item.project_name), ['Autumn', 'Spring']);
  assert.deepEqual(home.workspaces[1].lanes, { shortlist: 5, selection: 3, final: 2 });
  assert.deepEqual(home.links.map(item => item.label), ['Link 1', 'Link 2'], 'expired and revoked links are not shown');
  assert.deepEqual(home.links[0].feedback, { preferred: 2, maybe: 1, not_preferred: 0, comment_count: 3, unresolved_count: 2 });
  assert.equal(home.links[1].feedback, null, 'unread feedback stays null');
  assert.deepEqual(home.jobs.map(item => item.status), ['running', 'waiting_for_input', 'failed']);
  assert.deepEqual(home.pulse, { projects: 2, open_slots: 2, unreviewed_candidates: 2, ready_versions: 1, active_links: 2, jobs_running: 1 });
});

test('an unavailable source never becomes zero', () => {
  const home = composeHomeOverview(sources({ jobs: null, links: null, summaries: new Map([[id(101), summary(1)], [id(102), null]]), projects: { items: [project(1, 'Spring')], more: true } }));
  assert.deepEqual(home.available, { projects: true, workspaces: true, jobs: false, sharing: false });
  assert.deepEqual(home.pulse, { projects: null, open_slots: null, unreviewed_candidates: null, ready_versions: null, active_links: null, jobs_running: null });
  assert.equal(home.workspaces.find(item => item.id === id(102))!.lanes, null);
  assert.equal(home.workspaces.find(item => item.id === id(102))!.project_name, 'Workspace 2', 'a project outside the first page falls back to the workspace title');
  const nothing = composeHomeOverview({ now, projects: null, workspaces: null, summaries: new Map(), jobs: null, links: null, feedback: new Map() });
  assert.deepEqual(nothing.attention, []); assert.deepEqual(nothing.workspaces, []);
  assert.equal(Object.values(nothing.pulse).every(value => value === null), true);
});

test('workspace addresses open the user\'s presentation lane and escape identifiers', () => {
  assert.equal(workspaceHref({ id: 'a/b', project_id: 'p q', active_output: 'shortlist' }), '/projects/p%20q/casting/a%2Fb/shortlist');
});

test('onboarding changes are strict: known tutorials, short tip keys, reset alone, something must change', () => {
  assert.deepEqual(parseOnboardingPatch({ row_version: 0, welcome_completed: true, complete_tours: ['workspace'] }), { row_version: 0, welcome_completed: true, complete_tours: ['workspace'] });
  for (const bad of [{}, { row_version: 0 }, { row_version: -1, welcome_completed: true }, { row_version: 1, complete_tours: ['unknown'] }, { row_version: 1, complete_tours: ['cast', 'cast'] },
    { row_version: 1, complete_tours: ['cast'], reset_tours: ['cast'] }, { row_version: 1, dismiss_tips: ['Bad Tip'] }, { row_version: 1, reset: true, welcome_completed: true },
    { row_version: 1, reset: false }, { row_version: 1, welcome_completed: 'yes' }, { row_version: 1, extra: true }]) {
    assert.throws(() => parseOnboardingPatch(bad), { code: 'INVALID_REQUEST' }, JSON.stringify(bad));
  }
});

test('onboarding progress: first save, tours keep their first time, replays, stale versions refused, reset', () => {
  const first = applyOnboardingPatch(EMPTY_ONBOARDING, parseOnboardingPatch({ row_version: 0, welcome_completed: true, complete_tours: ['workspace'] }), '2026-12-03T10:00:00.000Z');
  assert.equal(first.is_new, false); assert.equal(first.row_version, 1); assert.equal(first.tours.workspace, '2026-12-03T10:00:00.000Z');
  const second = applyOnboardingPatch(first, parseOnboardingPatch({ row_version: 1, complete_tours: ['workspace', 'cast'], dismiss_tips: ['lanes'] }), '2026-12-03T11:00:00.000Z');
  assert.equal(second.tours.workspace, '2026-12-03T10:00:00.000Z'); assert.equal(second.tours.cast, '2026-12-03T11:00:00.000Z');
  const replay = applyOnboardingPatch(second, parseOnboardingPatch({ row_version: 2, welcome_completed: false, reset_tours: ['cast'], dismiss_tips: ['lanes'] }), '2026-12-03T12:00:00.000Z');
  assert.equal(replay.welcome_completed_at, null); assert.equal(replay.tours.cast, undefined); assert.deepEqual(replay.dismissed_tips, ['lanes']);
  assert.throws(() => applyOnboardingPatch(replay, parseOnboardingPatch({ row_version: 1, checklist_dismissed: true }), '2026-12-03T13:00:00.000Z'), { code: 'STALE_RESOURCE_VERSION', status: 409 });
  const reset = applyOnboardingPatch(replay, parseOnboardingPatch({ row_version: 3, reset: true }), '2026-12-03T13:00:00.000Z');
  assert.deepEqual({ ...reset, updated_at: null }, { ...EMPTY_ONBOARDING, is_new: false, row_version: 4, updated_at: null });
  assert.deepEqual(onboardingDto(reset), reset);
});

test('the onboarding projection accepts the central timestamp format and rejects anything unexpected', () => {
  const central = { is_new: false, welcome_completed_at: '2026-12-03T09:03:56.974038+00:00', checklist_dismissed_at: null, tours: { workspace: '2026-12-03T09:03:56.974038+00:00' }, dismissed_tips: ['lanes'], row_version: 1, updated_at: '2026-12-03T09:03:56.974038+00:00' };
  assert.deepEqual(onboardingDto(central), central);
  for (const bad of [{ ...central, row_version: 0 }, { ...central, tours: { unknown: central.updated_at } }, { ...central, extra: 1 }, { ...central, dismissed_tips: ['Bad'] }, { ...central, updated_at: 'yesterday' }]) {
    assert.throws(() => onboardingDto(bad), { code: 'CENTRAL_RESPONSE_INVALID' }, JSON.stringify(bad));
  }
});

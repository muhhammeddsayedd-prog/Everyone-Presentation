import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DomainError, type Actor, type ReviewLink, type Workspace } from '@eps/domain';
import { createHomeOperations, type HomeReads } from '../../apps/web/lib/home';
import { handleHomeRequest, handleOnboardingRequest, isHomeRoute, isOnboardingRoute } from '../../apps/web/lib/home-http';
import { createFixtureOnboarding } from '../../apps/web/lib/onboarding';
import { implementedMcpTools, invokeMcpTool, type McpServices } from '../../apps/web/lib/mcp';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

// Synthetic records and users only.
const actor: Actor = { principal_id: 'c1200000-0000-4000-8000-0000000000a1' };
const now = new Date('2026-12-03T10:00:00Z');
const workspace = (n: number): Workspace => ({ id: `c1200000-0000-4000-8000-00000000010${n}`, project_id: `c1200000-0000-4000-8000-00000000000${n}`, module: 'casting', title: `Synthetic ${n}`,
  logo_asset_id: null, agency_logo_asset_id: null, logo_placement: 'cover', active_output: 'selection', row_version: 1, draft_revision: 1, has_unpublished_changes: false,
  created_at: '2026-12-01T00:00:00Z', updated_at: `2026-12-0${n}T00:00:00Z` });

function reads(overrides: Partial<HomeReads> = {}): HomeReads & { calls: string[] } {
  const calls: string[] = [];
  return { calls,
    async listProjects() { calls.push('projects'); return { items: [], more: false }; },
    async listWorkspaces() { calls.push('workspaces'); return [workspace(1), workspace(2)]; },
    async getWorkspaceSummary(_actor, id) { calls.push(`summary:${id}`); throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Synthetic', 503); },
    async listJobs(_actor, status) { calls.push(`jobs:${status}`); return []; },
    async listReviewLinks() { calls.push('links'); return [] as ReviewLink[]; },
    async getFeedbackCounts() { calls.push('feedback'); return { preferred: 0, maybe: 0, not_preferred: 0, comment_count: 0, unresolved_count: 0 }; },
    ...overrides };
}

test('Home composes the user\'s existing reads; a refused or missing source is unavailable, never zero', async () => {
  const source = reads({ async listJobs() { throw new DomainError('CAPABILITY_REQUIRED', 'Synthetic', 403); } });
  const home = await createHomeOperations(source, () => now).getHomeOverview(actor);
  assert.equal(home.available.jobs, false); assert.equal(home.pulse.jobs_running, null);
  assert.equal(home.available.sharing, true); assert.equal(home.pulse.active_links, 0);
  assert.deepEqual(home.workspaces.map(item => item.lanes), [null, null]);
  assert.ok(source.calls.includes(`summary:${workspace(2).id}`));
  // A malformed central response is a real failure, not an unavailable section.
  await assert.rejects(createHomeOperations(reads({ async listWorkspaces() { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Synthetic', 500); } }), () => now).getHomeOverview(actor),
    { code: 'CENTRAL_RESPONSE_INVALID' });
  await assert.rejects(createHomeOperations(reads({ async listProjects() { throw new TypeError('synthetic bug'); } }), () => now).getHomeOverview(actor), TypeError);
});

test('Home and onboarding HTTP mappings accept only their documented shapes', async () => {
  assert.equal(isHomeRoute(['home']), true); assert.equal(isHomeRoute(['home', 'x']), false);
  assert.equal(isOnboardingRoute(['me', 'onboarding']), true); assert.equal(isOnboardingRoute(['me']), false);
  const home = createHomeOperations(reads(), () => now);
  const ok = await handleHomeRequest(new Request('http://127.0.0.1/api/v1/home'), ['home'], actor, home, 'synthetic-request');
  assert.equal(ok.status, 200); assert.equal((await ok.json()).data.generated_at, now.toISOString());
  assert.equal(ok.headers.get('cache-control')?.includes('no-store'), true);
  const query = await handleHomeRequest(new Request('http://127.0.0.1/api/v1/home?all=1'), ['home'], actor, home, 'synthetic-request');
  assert.equal(query.status, 400);
  const post = await handleHomeRequest(new Request('http://127.0.0.1/api/v1/home', { method: 'POST' }), ['home'], actor, home, 'synthetic-request');
  assert.equal(post.status, 405);
});

test('fixture guide progress: new-user default, idempotent replay, key reuse and stale versions refused, per user', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'eps-onboarding-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createFixtureOnboarding(dir, () => now);
  const context = { requestId: 'synthetic-request', idempotencyKey: 'synthetic-onboarding-key-0001', clientType: 'browser' as const };
  const read = await handleOnboardingRequest(new Request('http://127.0.0.1/api/v1/me/onboarding'), ['me', 'onboarding'], actor, store, context);
  assert.deepEqual((await read.json()).data, { is_new: true, welcome_completed_at: null, checklist_dismissed_at: null, tours: {}, dismissed_tips: [], row_version: 0, updated_at: null });
  const patch = (body: unknown, key = context.idempotencyKey, who = actor) => handleOnboardingRequest(new Request('http://127.0.0.1/api/v1/me/onboarding', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    ['me', 'onboarding'], who, store, { ...context, idempotencyKey: key });
  const first = await patch({ row_version: 0, welcome_completed: true });
  assert.equal(first.status, 200); const saved = (await first.json()).data;
  assert.equal(saved.row_version, 1); assert.equal(saved.welcome_completed_at, now.toISOString());
  assert.deepEqual((await (await patch({ row_version: 0, welcome_completed: true })).json()).data, saved, 'a retry with the same key returns the saved answer');
  assert.equal((await (await patch({ row_version: 0, checklist_dismissed: true })).json()).error.code, 'IDEMPOTENCY_KEY_REUSED');
  const stale = await patch({ row_version: 0, checklist_dismissed: true }, 'synthetic-onboarding-key-0002');
  assert.equal(stale.status, 409); assert.equal((await stale.json()).error.code, 'STALE_RESOURCE_VERSION');
  const missingKey = await patch({ row_version: 1, checklist_dismissed: true }, '');
  assert.equal((await missingKey.json()).error.code, 'IDEMPOTENCY_KEY_REQUIRED');
  const other = await patch({ row_version: 0, complete_tours: ['library'] }, context.idempotencyKey, { principal_id: 'c1200000-0000-4000-8000-0000000000a2' });
  assert.equal(other.status, 200, 'the same key from another user is independent');
  assert.equal((await store.getOnboarding(actor)).tours.library, undefined, 'one user never changes another user\'s progress');
  const invalid = await patch({ row_version: 1, complete_tours: ['nowhere'] }, 'synthetic-onboarding-key-0003');
  assert.equal(invalid.status, 400);
});

test('MCP advertises Home and guide progress and runs them through the same handlers', async t => {
  const names = implementedMcpTools(true, true, true, true, true).map(tool => tool.name);
  for (const name of ['get_home_overview', 'get_onboarding', 'update_onboarding']) assert.ok(names.includes(name), name);
  const dir = await mkdtemp(path.join(tmpdir(), 'eps-onboarding-mcp-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const services = { studio: syntheticMcpStudio(actor.principal_id), home: createHomeOperations(reads(), () => now), onboarding: createFixtureOnboarding(dir, () => now) } as unknown as McpServices;
  const home = await invokeMcpTool('get_home_overview', {}, actor, services);
  assert.equal(home.isError, undefined, JSON.stringify(home.structuredContent));
  assert.equal((home.structuredContent as { data: { generated_at: string } }).data.generated_at, now.toISOString());
  const update = await invokeMcpTool('update_onboarding', { body: { row_version: 0, complete_tours: ['workspace'] }, idempotency_key: 'synthetic-mcp-onboarding-0001' }, actor, services);
  assert.equal(update.isError, undefined, JSON.stringify(update.structuredContent));
  const read = await invokeMcpTool('get_onboarding', {}, actor, services);
  assert.equal((read.structuredContent as { data: { tours: Record<string, string> } }).data.tours.workspace, now.toISOString());
  const missing = await invokeMcpTool('get_home_overview', {}, actor, { studio: services.studio } as unknown as McpServices);
  assert.equal(missing.isError, true);
});

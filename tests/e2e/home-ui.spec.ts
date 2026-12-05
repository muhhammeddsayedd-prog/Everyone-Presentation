import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Synthetic browser acceptance for Home + onboarding (cycle 12). Every record is invented; responses follow the
// published contracts (HomeOverview, Onboarding). Mocked responses are not live-backend evidence.
const id = (n: number) => `c1200000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const projectHref = `/projects/${id(1)}/casting/${id(101)}/selection`;
const overview = {
  generated_at: '2026-12-03T10:00:00.000Z',
  available: { projects: true, workspaces: true, jobs: true, sharing: true },
  pulse: { projects: 7, open_slots: 4, unreviewed_candidates: 3, ready_versions: 2, active_links: 1, jobs_running: null },
  attention: [
    { kind: 'job_failed', tone: 'danger', count: 1, title: '1 processing job failed this week', project_name: null, href: '/processing?status=failed' },
    { kind: 'roles_unclear', tone: 'warning', count: 2, title: '2 roles need clarification', project_name: 'Synthetic Spring Campaign', href: projectHref },
    { kind: 'feedback_unresolved', tone: 'info', count: 3, title: '3 guest comments are unresolved', project_name: 'Client review', href: `/presentations/versions/${id(401)}` },
  ],
  workspaces: [{ id: id(101), project_id: id(1), project_name: 'Synthetic Spring Campaign', client_name: 'Synthetic Client', logo_asset_id: null, active_output: 'selection',
    updated_at: '2026-12-03T09:00:00.000Z', has_unpublished_changes: true, href: projectHref, lanes: { shortlist: 8, selection: 5, final: 2 }, open_slots: 4,
    roles_needing_clarification: 2, unreviewed_candidates: 3, cast_count: 8, latest_ready: [{ series_id: id(301), output_type: 'selection', version_no: 3 }] }],
  jobs: [{ id: id(501), kind: 'candidate_scan', status: 'running', stage: 'transcribe', progress_completed: 2, progress_total: 5, updated_at: '2026-12-03T09:59:00.000Z', href: `/processing?job=${id(501)}` }],
  links: [{ id: id(201), series_id: id(301), label: 'Client review', expires_at: '2026-12-05T00:00:00.000Z', expires_in_days: 2, latest_ready_version_id: id(401),
    href: `/presentations/series/${id(301)}/sharing`, feedback: { preferred: 3, maybe: 1, not_preferred: 1, comment_count: 4, unresolved_count: 3 } }],
};
const fresh = { is_new: true, welcome_completed_at: null, checklist_dismissed_at: null, tours: {}, dismissed_tips: [], row_version: 0, updated_at: null };

async function mock(page: Page, options: { onboarding?: Record<string, unknown>; home?: 'fail' } = {}) {
  const errors: string[] = []; const patches: unknown[] = [];
  let progress: Record<string, unknown> = { ...(options.onboarding ?? fresh) };
  const state = { homeFails: options.home === 'fail' };
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async (route: Route) => {
    const url = new URL(route.request().url()); const path = url.pathname;
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-home', data } });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-home-producer', name: 'alex.producer@everyone.film', capabilities: ['projects.read', 'projects.write', 'workspaces.read', 'cast.read'], upload_purposes: [] }, actors: [] });
    if (path === '/api/v1/home') {
      if (state.homeFails) return route.fulfill({ status: 503, json: { request_id: 'synthetic-home', error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'The Studio could not be reached. Try again.', details: {}, retryable: true } } });
      return ok(overview);
    }
    if (path === '/api/v1/me/onboarding' && route.request().method() === 'GET') return ok(progress);
    if (path === '/api/v1/me/onboarding' && route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>; patches.push(body);
      expect(route.request().headers()['idempotency-key']).toBeTruthy();
      const now = '2026-12-03T10:00:00.000Z';
      progress = { ...progress, is_new: false, row_version: Number(progress.row_version) + 1, updated_at: now,
        ...(body.welcome_completed !== undefined ? { welcome_completed_at: body.welcome_completed ? now : null } : {}),
        ...(body.checklist_dismissed !== undefined ? { checklist_dismissed_at: body.checklist_dismissed ? now : null } : {}) };
      return ok(progress);
    }
    return route.fulfill({ status: 404, json: { request_id: 'synthetic-home', error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable', details: {}, retryable: false } } });
  });
  return { errors, patches, state };
}

test('signing in lands on Home; Home is the first, current destination in the navigation pill', async ({ page }) => {
  const { errors } = await mock(page, { onboarding: { ...fresh, is_new: false, row_version: 1, welcome_completed_at: '2026-12-01T00:00:00.000Z' } });
  await page.goto('/');
  await expect(page).toHaveURL(/\/home$/u);
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav.getByRole('link').first()).toHaveAccessibleName('Home');
  await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'Everyone Presentation Studio home' })).toHaveAttribute('href', '/home');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Alex.');
  expect(errors).toEqual([]);
});

test('Home puts what needs you first, then the pulse, recent work, guest review and processing', async ({ page }) => {
  const { errors } = await mock(page, { onboarding: { ...fresh, is_new: false, row_version: 1, welcome_completed_at: '2026-12-01T00:00:00.000Z' } });
  await page.goto('/home');
  const needs = page.getByRole('list', { name: 'Needs you now' });
  await expect(needs.getByRole('link')).toHaveCount(3);
  await expect(needs.getByRole('link').first()).toContainText('1 processing job failed this week');
  await expect(needs.getByRole('link', { name: /2 roles need clarification/u })).toHaveAttribute('href', projectHref);
  await expect(page.getByRole('status').filter({ hasText: '3 things need you · 1 guest link live.' })).toBeVisible();
  const pulse = page.getByRole('region', { name: 'Pulse' });
  await expect(pulse.getByRole('definition').filter({ hasText: '7' })).toBeVisible();
  await expect(pulse.getByText('Not available')).toHaveCount(1);
  const recent = page.getByRole('list', { name: 'Recent workspaces' });
  await expect(recent.getByRole('link', { name: 'Synthetic Spring Campaign', exact: true })).toHaveAttribute('href', projectHref);
  await expect(recent.getByText('v3 ready')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Guest review' }).getByText('2 days left')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Processing' }).getByText('2 of 5')).toBeVisible();
  const axe = await new AxeBuilder({ page }).include('.home-page').disableRules(['color-contrast']).analyze();
  expect(axe.violations.map(item => item.id)).toEqual([]);
  expect(errors).toEqual([]);
});

test('the welcome guide opens once for a new user, steps through, and Skip records it', async ({ page }) => {
  const { errors, patches } = await mock(page);
  await page.goto('/home');
  const guide = page.getByRole('dialog', { name: /Welcome to Presentation Studio, Alex\./u });
  await expect(guide).toBeVisible();
  await guide.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('dialog', { name: 'From a brief to a shared presentation' })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => patches).toEqual([{ row_version: 0, welcome_completed: true }]);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Help → Welcome guide replays it without recording anything new.
  await page.getByRole('button', { name: 'Help and guides' }).click();
  await page.getByRole('menuitem', { name: /Welcome guide/u }).click();
  await expect(page.getByRole('dialog', { name: /Welcome to Presentation Studio/u })).toBeVisible();
  const replay = page.getByRole('dialog');
  for (let step = 0; step < 3; step++) await replay.getByRole('button', { name: 'Next' }).click();
  await replay.getByRole('button', { name: 'Start working' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(patches).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('ⓘ tips explain on hover and stay open on click until Escape', async ({ page }) => {
  await mock(page, { onboarding: { ...fresh, is_new: false, row_version: 1, welcome_completed_at: '2026-12-01T00:00:00.000Z' } });
  await page.goto('/home');
  const button = page.getByRole('button', { name: 'About Pulse' });
  await button.hover();
  await expect(page.getByRole('tooltip').filter({ hasText: 'A dash means the count could not be read' })).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(page.getByRole('tooltip').filter({ hasText: 'A dash means' })).toBeHidden();
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('tooltip').filter({ hasText: 'A dash means' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip').filter({ hasText: 'A dash means' })).toBeHidden();
});

test('the getting-started checklist ticks from real work and can be hidden', async ({ page }) => {
  const { patches } = await mock(page, { onboarding: { ...fresh, is_new: false, row_version: 1, welcome_completed_at: '2026-12-01T00:00:00.000Z' } });
  await page.goto('/home');
  const checklist = page.getByRole('region', { name: 'Getting started' });
  await expect(checklist.getByRole('img', { name: '5 of 6 steps done' })).toBeVisible();
  await expect(checklist.getByText('Take the workspace tour (to do)')).toBeAttached();
  await checklist.getByRole('button', { name: 'Hide checklist' }).click();
  await expect(page.getByRole('region', { name: 'Getting started' })).toHaveCount(0);
  expect(patches).toEqual([{ row_version: 1, checklist_dismissed: true }]);
});

test('an unavailable overview says so and recovers on Retry', async ({ page }) => {
  const { state } = await mock(page, { home: 'fail', onboarding: { ...fresh, is_new: false, row_version: 1, welcome_completed_at: '2026-12-01T00:00:00.000Z' } });
  await page.goto('/home');
  await expect(page.getByText('The Studio could not be reached. Try again.')).toBeVisible();
  state.homeFails = false;
  await page.getByRole('alert').getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('list', { name: 'Needs you now' }).getByRole('link')).toHaveCount(3);
});

test('Needs you now is as tall as Pulse and scrolls when the list is longer (owner, 2026-12-06)', async ({ page }) => {
  const many = Array.from({ length: 8 }, (_, index) => ({ kind: 'roles_unclear', tone: 'warning', count: index + 2, title: `${index + 2} roles need clarification`, project_name: `Synthetic project ${index + 1}`, href: projectHref }));
  await page.setViewportSize({ width: 1600, height: 1000 });
  const { errors } = await mock(page, { onboarding: { ...fresh, is_new: false, row_version: 1, welcome_completed_at: '2026-12-01T00:00:00.000Z' } });
  await page.route('**/api/v1/home', route => route.fulfill({ json: { request_id: 'synthetic-home', data: { ...overview, attention: many } } }));
  await page.goto('/home');
  const list = page.getByRole('list', { name: 'Needs you now' });
  await expect(list.getByRole('link')).toHaveCount(8);
  const needs = page.getByRole('region', { name: 'Needs you now' }); const pulse = page.getByRole('region', { name: 'Pulse' });
  await expect.poll(async () => Math.abs((await needs.boundingBox())!.height - (await pulse.boundingBox())!.height)).toBeLessThan(1.5);
  const scroll = await list.evaluate(node => ({ client: node.clientHeight, full: node.scrollHeight, overflow: getComputedStyle(node).overflowY }));
  expect(scroll.overflow).toBe('auto');
  expect(scroll.full).toBeGreaterThan(scroll.client);
  await list.getByRole('link').last().scrollIntoViewIfNeeded();
  await expect(list.getByRole('link').last()).toBeInViewport();
  await page.screenshot({ path: 'test-results/home-needs-equal-height.png' });
  expect(errors).toEqual([]);
});

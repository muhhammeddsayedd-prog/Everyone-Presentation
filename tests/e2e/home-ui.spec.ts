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
// c18: the signed-in user's own profile (m51) and Claude connection (m81). Synthetic values only.
const savedProfile = { display_name: 'Alex Producer', full_name: 'Alex Synthetic Producer', job_title: 'Casting producer', department: 'Casting', phone: null, location: null, bio: null,
  email: 'alex.producer@everyone.film', provider: 'google', last_sign_in_at: '2026-12-03T09:00:00.000Z', google_picture_url: null, has_photo: false, photo_updated_at: null,
  is_prefilled: false, row_version: 2, updated_at: '2026-12-02T09:00:00.000Z' };
const googleOnly = { ...savedProfile, display_name: 'Alex Producer', full_name: 'Alex Producer', job_title: null, department: null, is_prefilled: true, row_version: 0, updated_at: null };
const done = { ...fresh, is_new: false, row_version: 1, welcome_completed_at: '2026-12-01T00:00:00.000Z' };

/** claude: the Claude connection answer; 'missing' answers 404 (the Studio cannot check, as before m81 is live). */
async function mock(page: Page, options: { onboarding?: Record<string, unknown>; home?: 'fail'; profile?: Record<string, unknown>; claude?: { connected: boolean; sessions: number } | 'missing' } = {}) {
  const errors: string[] = []; const patches: unknown[] = []; const profilePatches: Record<string, unknown>[] = [];
  let progress: Record<string, unknown> = { ...(options.onboarding ?? fresh) };
  let profile: Record<string, unknown> = { ...(options.profile ?? savedProfile) };
  const state = { homeFails: options.home === 'fail', claude: options.claude ?? 'missing' as { connected: boolean; sessions: number } | 'missing' };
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
    if (path === '/api/v1/me/profile' && route.request().method() === 'GET') return ok(profile);
    if (path === '/api/v1/me/profile' && route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>; profilePatches.push(body);
      if (body.row_version !== profile.row_version) return route.fulfill({ status: 409, json: { request_id: 'synthetic-home', error: { code: 'STALE_RESOURCE_VERSION', message: 'Changed in another tab.', details: {}, retryable: false } } });
      const { row_version: _version, ...fields } = body;
      profile = { ...profile, ...fields, is_prefilled: false, row_version: Number(profile.row_version) + 1, updated_at: '2026-12-03T10:00:00.000Z' };
      return ok(profile);
    }
    if (path === '/api/v1/me/claude-connection' && state.claude !== 'missing') return ok(state.claude);
    if (path === '/api/v1/me/onboarding' && route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>; patches.push(body);
      expect(route.request().headers()['idempotency-key']).toBeTruthy();
      const now = '2026-12-03T10:00:00.000Z';
      progress = { ...progress, is_new: false, row_version: Number(progress.row_version) + 1, updated_at: now,
        ...(body.welcome_completed !== undefined ? { welcome_completed_at: body.welcome_completed ? now : null } : {}),
        ...(body.checklist_dismissed !== undefined ? { checklist_dismissed_at: body.checklist_dismissed ? now : null } : {}),
        ...(Array.isArray(body.dismiss_tips) ? { dismissed_tips: [...(progress.dismissed_tips as string[]), ...body.dismiss_tips as string[]] } : {}) };
      return ok(progress);
    }
    return route.fulfill({ status: 404, json: { request_id: 'synthetic-home', error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable', details: {}, retryable: false } } });
  });
  return { errors, patches, profilePatches, state };
}

test('signing in lands on Home; Home is the middle, current destination in the navigation pill', async ({ page }) => {
  const { errors } = await mock(page, { onboarding: done });
  await page.goto('/');
  await expect(page).toHaveURL(/\/home$/u);
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav.getByRole('link').nth(1)).toHaveAccessibleName('Home');
  await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'Everyone Presentation Studio home' })).toHaveAttribute('href', '/home');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Alex.');
  expect(errors).toEqual([]);
});

test('Home puts what needs you first, then the pulse, recent work, guest review and processing', async ({ page }) => {
  const { errors } = await mock(page, { onboarding: done });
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

test('a new user confirms their profile, connects Claude, then sees the tour (owner 2026-12-16)', async ({ page }) => {
  const { errors, patches, profilePatches, state } = await mock(page, { profile: googleOnly, claude: { connected: false, sessions: 0 } });
  await page.goto('/home');
  const you = page.getByRole('dialog', { name: 'First, confirm who you are' });
  await expect(you).toBeVisible();
  await expect(you.getByText('alex.producer@everyone.film')).toBeVisible();
  await expect(you.getByText('Filled from your Google account', { exact: false })).toBeVisible();
  // Required: no close button, Escape does nothing, and saving without a job title is refused.
  await expect(you.getByRole('button', { name: 'Close the welcome guide' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(you).toBeVisible();
  await you.getByRole('button', { name: 'Save and continue' }).click();
  await expect(you.getByRole('alert')).toContainText('job title and department');
  expect(profilePatches).toEqual([]);
  await you.getByLabel('Job title').fill('Casting producer');
  await you.getByLabel('Department').fill('Casting');
  await you.getByRole('button', { name: 'Save and continue' }).click();
  await expect.poll(() => profilePatches).toEqual([{ row_version: 0, display_name: 'Alex Producer', full_name: 'Alex Producer', job_title: 'Casting producer', department: 'Casting' }]);

  const claude = page.getByRole('dialog', { name: 'Next, connect your Claude' });
  await expect(claude).toBeVisible();
  await expect(claude.getByRole('status').filter({ hasText: 'Not connected yet' })).toBeVisible();
  await expect(claude.getByText('https://', { exact: false }).first()).toBeVisible();
  await expect(claude.getByRole('button', { name: 'Next' })).toBeDisabled();
  // Claude finishes connecting in another window: the step ticks itself.
  state.claude = { connected: true, sessions: 1 };
  await expect(claude.getByRole('status').filter({ hasText: 'Claude is connected' })).toBeVisible({ timeout: 10_000 });
  await claude.getByRole('button', { name: 'Next' }).click();

  const tour = page.getByRole('dialog', { name: /Welcome to Presentation Studio, Alex\./u });
  await expect(tour).toBeVisible();
  // 2026-12-17: each tour step plays a screen recording with its steps beside it.
  await expect(tour.locator('video')).toHaveAttribute('src', '/guides/flows/02-create-a-project.mp4');
  await expect(tour.getByRole('list', { name: /Steps in this recording/u }).getByRole('button')).toHaveCount(7);
  await page.screenshot({ path: 'test-results/c21-welcome-tour-video.png' });
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/c21-welcome-tour-video-mobile.png' });
  await page.setViewportSize(size);
  await tour.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('dialog', { name: 'From a brief to roles and slides' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip tour' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => patches).toEqual([{ row_version: 0, welcome_completed: true }]);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Help → Welcome guide replays every step without recording anything new.
  await page.getByRole('button', { name: 'Help and guides' }).click();
  await page.getByRole('menuitem', { name: /Welcome guide/u }).click();
  const replay = page.getByRole('dialog', { name: 'First, confirm who you are' });
  await expect(replay).toBeVisible();
  await expect(replay.getByRole('button', { name: 'Close the welcome guide' })).toBeVisible();
  await replay.getByRole('button', { name: 'Save and continue' }).click();
  const step2 = page.getByRole('dialog', { name: 'Next, connect your Claude' });
  await expect(step2).toBeVisible();
  await step2.getByRole('button', { name: 'Next', exact: true }).click();
  const again = page.getByRole('dialog');
  for (let step = 0; step < 5; step++) await again.getByRole('button', { name: 'Next' }).click();
  await expect(again.locator('video')).toHaveAttribute('src', '/guides/flows/05-build-with-claude.mp4');
  await again.getByRole('button', { name: 'Start working' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(patches).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('later visits ask only for what is missing; Later puts Claude on the checklist', async ({ page }) => {
  const { patches } = await mock(page, { onboarding: done, claude: { connected: false, sessions: 0 } });
  await page.goto('/home');
  const claude = page.getByRole('dialog', { name: 'Next, connect your Claude' });
  await expect(claude).toBeVisible();
  await expect(claude.getByText('Step 1 of 1')).toBeVisible();
  await claude.getByRole('button', { name: 'Later' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => patches).toEqual([{ row_version: 1, dismiss_tips: ['claude-later'] }]);
  const checklist = page.getByRole('region', { name: 'Getting started' });
  await expect(checklist.getByText('Connect Claude (to do)')).toBeAttached();
  await checklist.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByRole('dialog', { name: 'Connect Claude to the Studio' })).toBeVisible();
  await page.screenshot({ path: 'test-results/c21-connect-dialog.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/c21-connect-dialog-mobile.png' });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('an existing user without a job title is asked once, on the You step only', async ({ page }) => {
  const { profilePatches } = await mock(page, { onboarding: done, profile: { ...savedProfile, job_title: null }, claude: { connected: true, sessions: 1 } });
  await page.goto('/home');
  const you = page.getByRole('dialog', { name: 'First, confirm who you are' });
  await expect(you).toBeVisible();
  await expect(you.getByText('Step 1 of 1')).toBeVisible();
  await you.getByLabel('Job title').fill('Producer');
  await you.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(profilePatches).toEqual([{ row_version: 2, display_name: 'Alex Producer', full_name: 'Alex Synthetic Producer', job_title: 'Producer', department: 'Casting' }]);
});

test('the account menu has a Claude button beside the photo that opens Connect Claude', async ({ page }) => {
  const { errors, state } = await mock(page, { onboarding: done, claude: { connected: true, sessions: 1 } });
  await page.goto('/home');
  await page.getByRole('button', { name: /^Account:/u }).click();
  const button = page.getByRole('button', { name: 'Claude is connected' });
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute('data-state', 'connected');
  await expect(page.getByRole('menuitem', { name: 'Claude · connected' })).toBeVisible();
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'Claude is connected' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Open Claude prompts' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  state.claude = 'missing';
  expect(errors).toEqual([]);
});

test('ⓘ tips explain on hover and stay open on click until Escape', async ({ page }) => {
  await mock(page, { onboarding: done });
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
  const { patches } = await mock(page, { onboarding: done });
  await page.goto('/home');
  const checklist = page.getByRole('region', { name: 'Getting started' });
  await expect(checklist.getByRole('img', { name: '5 of 7 steps done' })).toBeVisible();
  await expect(checklist.getByText('Connect Claude (to do)')).toBeAttached();
  await expect(checklist.getByText('Take the workspace tour (to do)')).toBeAttached();
  await checklist.getByRole('button', { name: 'Hide checklist' }).click();
  await expect(page.getByRole('region', { name: 'Getting started' })).toHaveCount(0);
  expect(patches).toEqual([{ row_version: 1, checklist_dismissed: true }]);
});

test('an unavailable overview says so and recovers on Retry', async ({ page }) => {
  const { state } = await mock(page, { home: 'fail', onboarding: done });
  await page.goto('/home');
  await expect(page.getByText('The Studio could not be reached. Try again.')).toBeVisible();
  state.homeFails = false;
  await page.getByRole('alert').getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('list', { name: 'Needs you now' }).getByRole('link')).toHaveCount(3);
});

test('Needs you now is as tall as Pulse and scrolls when the list is longer (owner, 2026-12-06)', async ({ page }) => {
  const many = Array.from({ length: 8 }, (_, index) => ({ kind: 'roles_unclear', tone: 'warning', count: index + 2, title: `${index + 2} roles need clarification`, project_name: `Synthetic project ${index + 1}`, href: projectHref }));
  await page.setViewportSize({ width: 1600, height: 1000 });
  const { errors } = await mock(page, { onboarding: done });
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

test('Help → Video tutorials plays the recorded flows, step by step (2026-12-17)', async ({ page }) => {
  const { errors } = await mock(page, { onboarding: done, claude: { connected: true, sessions: 1 } });
  await page.goto('/home');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Help and guides' }).click();
  await page.getByRole('menuitem', { name: /Video tutorials/u }).click();
  const dialog = page.getByRole('dialog', { name: 'Video tutorials' });
  await expect(dialog).toBeVisible();
  const list = dialog.getByRole('navigation', { name: 'Tutorials' });
  await expect(list.getByRole('button')).toHaveCount(20);
  await list.getByRole('button', { name: /Share for client review/u }).click();
  await expect(dialog.locator('video')).toHaveAttribute('src', '/guides/flows/17-share-and-client-review.mp4');
  const steps = dialog.getByRole('list', { name: 'Steps in Share for client review' });
  await steps.getByRole('button', { name: /They like a person/u }).click();
  await expect(steps.getByRole('button', { name: /They like a person/u })).toHaveAttribute('aria-current', 'step');
  await page.screenshot({ path: 'test-results/c21-video-tutorials.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/c21-video-tutorials-mobile.png' });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** c23 (owner 2026-12-23): no video covers anything. Scrolls the dialog's body through its whole height and checks the
 * recording's box never meets a step or a copy field. EPS_VIDEO_SHOTS=<dir> saves screenshots. */
async function expectVideoClear(page: Page, dialog: ReturnType<Page['getByRole']>, body: string, shot: string) {
  await expect(dialog.locator('.ps-connect-video')).toBeVisible();
  await page.waitForTimeout(400); // the step's slide-in settles
  const scroller = dialog.locator(body);
  const height = await scroller.evaluate(element => element.scrollHeight - element.clientHeight);
  for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
    await scroller.evaluate((element, top) => { element.scrollTop = top; }, Math.round(height * fraction));
    await page.waitForTimeout(60);
    const overlaps = await dialog.evaluate(root => {
      const video = root.querySelector('.ps-connect-video')!.getBoundingClientRect();
      const view = (root.querySelector('.wg-setup-body, .claude-dialog-body') as HTMLElement).getBoundingClientRect();
      return [...root.querySelectorAll('.ps-connect-step, .ps-connect-field, .ps-connect-more details')].map(element => element.getBoundingClientRect())
        .filter(box => box.bottom > view.top && box.top < view.bottom)
        .filter(box => box.left < video.right - 1 && box.right > video.left + 1 && box.top < video.bottom - 1 && box.bottom > video.top + 1).length;
    });
    expect(overlaps, `${shot} at ${fraction * 100}% scroll`).toBe(0);
    if (process.env.EPS_VIDEO_SHOTS && (fraction === 0 || fraction === 0.5)) await page.screenshot({ path: `${process.env.EPS_VIDEO_SHOTS}/${shot}-${fraction * 100}.png` });
  }
}

for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }, { width: 900, height: 1100 }, { width: 390, height: 844 }]) {
  test(`Connect Claude: the recording never covers the steps at ${size.width}px (c23)`, async ({ page }) => {
    await page.setViewportSize(size);
    const { errors } = await mock(page, { claude: { connected: false, sessions: 0 } });
    await page.goto('/home');
    const you = page.getByRole('dialog', { name: 'First, confirm who you are' });
    const welcome = page.getByRole('dialog', { name: 'Next, connect your Claude' });
    await expect(you.or(welcome)).toBeVisible();
    if (await you.isVisible()) await expect(async () => {
      if (await you.isVisible()) await you.getByRole('button', { name: 'Save and continue' }).click({ timeout: 2000 });
      await expect(welcome).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 20_000 });
    await expect(welcome).toBeVisible();
    await expectVideoClear(page, welcome, '.wg-setup-body', `welcome-claude-${size.width}`);
    expect(errors).toEqual([]);
  });

  test(`Connect Claude dialog: the recording never covers the steps at ${size.width}px (c23)`, async ({ page }) => {
    await page.setViewportSize(size);
    // 'missing': the Studio cannot check, so the welcome guide stays closed and the dialog opens from the account menu.
    const { errors } = await mock(page, { onboarding: done, claude: 'missing' });
    await page.goto('/home');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.getByRole('button', { name: /^Account:/u }).click();
    await page.getByRole('menuitem', { name: 'Connect Claude' }).click();
    const dialog = page.getByRole('dialog', { name: 'Connect Claude to the Studio' });
    await expect(dialog).toBeVisible();
    await expectVideoClear(page, dialog, '.claude-dialog-body', `claude-dialog-${size.width}`);
    if (process.env.EPS_VIDEO_SHOTS && size.width === 1440) {
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
      await dialog.locator('.claude-dialog-body').evaluate(element => { element.scrollTop = 0; });
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${process.env.EPS_VIDEO_SHOTS}/claude-dialog-light-1440.png` });
    }
    expect(errors).toEqual([]);
  });
}

test('video popups have room: welcome tour and Video tutorials screenshots (c23)', async ({ page }) => {
  test.skip(!process.env.EPS_VIDEO_SHOTS, 'screenshots only');
  const dir = process.env.EPS_VIDEO_SHOTS!;
  await page.setViewportSize({ width: 1440, height: 900 });
  await mock(page, { onboarding: done, claude: { connected: true, sessions: 1 } });
  await page.goto('/home');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Help and guides' }).click();
  await page.getByRole('menuitem', { name: /Video tutorials/u }).click();
  await expect(page.getByRole('dialog', { name: 'Video tutorials' })).toBeVisible();
  for (const width of [1440, 1280, 1024]) { await page.setViewportSize({ width, height: 900 }); await page.waitForTimeout(150); await page.screenshot({ path: `${dir}/tutorials-${width}.png` }); }
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Help and guides' }).click();
  await page.getByRole('menuitem', { name: /Welcome guide/u }).click();
  for (let step = 0; step < 4 && !(await page.locator('.wg-stage-video').isVisible().catch(() => false)); step += 1) {
    await page.locator('.wg-actions .button-primary').click(); await page.waitForTimeout(400);
  }
  await expect(page.locator('.wg-stage-video')).toBeVisible();
  for (const width of [1440, 1280, 1100]) { await page.setViewportSize({ width, height: 900 }); await page.waitForTimeout(150); await page.screenshot({ path: `${dir}/tour-${width}.png` }); }
});

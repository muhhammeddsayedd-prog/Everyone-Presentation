import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Synthetic browser acceptance for the everyone. frame: top bar, white navigation pill and recent workspaces.
const workspace = { href: '/projects/97700000-0000-4000-8000-000000000001/casting/97700000-0000-4000-8000-000000000002/project', projectId: '97700000-0000-4000-8000-000000000001', workspaceId: '97700000-0000-4000-8000-000000000002', name: 'Synthetic recent campaign' };

async function mock(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-frame', data } });
    if (url.pathname === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-frame-producer', name: 'Synthetic Producer', capabilities: ['projects.read', 'projects.write', 'workspaces.read', 'cast.read'], upload_purposes: [] }, actors: [] });
    if (url.pathname === '/api/v1/projects' || url.pathname === '/api/v1/clients') return route.fulfill({ json: { request_id: 'synthetic-frame', data: [], page: { next_cursor: null } } });
    if (url.pathname === '/api/v1/presentation-types') return ok([{ key: 'casting', label: 'Casting', status: 'available' }]);
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable.' } } });
  });
  return errors;
}

test('the navigation pill holds Projects, Home and Library, and marks the current one', async ({ page }) => {
  const errors = await mock(page);
  await page.goto('/projects');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  // Owner reference 2026-12-06: Projects on the left, Home (icon) in the middle, Library on the right.
  await expect(nav.getByRole('link')).toHaveText(['Projects', 'Home', 'Library']);
  await expect(nav.getByRole('link', { name: 'Library', exact: true })).toHaveAttribute('href', '/library');
  await expect(nav.getByRole('link', { name: 'Projects', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Library', exact: true })).not.toHaveAttribute('aria-current', /.*/);
  // Labels are visible text on desktop; Home is the round icon; the current destination is the green fill.
  await expect(nav.getByRole('link', { name: 'Library', exact: true }).locator('.rail-label')).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Home', exact: true }).locator('.rail-label')).not.toBeInViewport();
  await expect(nav.getByRole('link', { name: 'Projects', exact: true }).locator('.rail-current')).toHaveCSS('background-color', 'rgb(0, 205, 109)');
  await expect(page.getByRole('link', { name: 'Everyone Presentation Studio home', exact: true })).toHaveAttribute('href', '/home');
  const audit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(audit.violations).toEqual([]);
  expect(errors).toEqual([]);
});

test('the navigation pill sits on the page centre at desktop widths', async ({ page }) => {
  const errors = await mock(page);
  await page.addInitScript(entry => { window.localStorage.setItem('eps.recent-workspaces.v1', JSON.stringify([entry])); }, workspace);
  for (const width of [1920, 1440, 1280, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/projects');
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    const pill = nav.locator('.rail-group');
    await expect(pill).toBeVisible();
    const viewport = await page.evaluate(() => document.documentElement.clientWidth);
    const box = await pill.boundingBox();
    expect(Math.abs(box!.x + box!.width / 2 - viewport / 2), `pill centre offset at ${width}px`).toBeLessThanOrEqual(1);
    // The Home circle itself sits on the page centre, larger than the pill around it.
    const home = await nav.getByRole('link', { name: 'Home', exact: true }).boundingBox();
    expect(Math.abs(home!.x + home!.width / 2 - viewport / 2), `home centre offset at ${width}px`).toBeLessThanOrEqual(1);
    expect(home!.height).toBeGreaterThan(box!.height - 10);
  }
  expect(errors).toEqual([]);
});

test('recent workspaces open from the top bar as a keyboard menu below it', async ({ page }) => {
  const errors = await mock(page);
  await page.addInitScript(entry => { window.localStorage.setItem('eps.recent-workspaces.v1', JSON.stringify([entry])); }, workspace);
  await page.goto('/projects');
  const trigger = page.getByRole('button', { name: 'Recent workspaces', exact: true });
  await trigger.click();
  const menu = page.getByRole('menu', { name: 'Recent workspaces' });
  const item = menu.getByRole('menuitem', { name: workspace.name, exact: true });
  await expect(item).toBeFocused();
  const [anchor, box] = await Promise.all([trigger.boundingBox(), menu.boundingBox()]);
  expect(box!.y).toBeGreaterThanOrEqual(anchor!.y + anchor!.height);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(errors).toEqual([]);
});

test('on a phone the navigation pill floats at the bottom without page overflow', async ({ page }) => {
  const errors = await mock(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/projects');
  const box = await page.getByRole('navigation', { name: 'Main navigation' }).boundingBox();
  expect(Math.round(box!.y + box!.height)).toBe(844 - 12);
  expect(Math.round(box!.width)).toBe(390 - 24);
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link')).toHaveCount(3);
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Library', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await page.setViewportSize({ width: 320, height: 760 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  expect(errors).toEqual([]);
});

test('the bell sits where Settings was and the account button opens Profile, Settings, Processing and Sign out', async ({ page }) => {
  const errors = await mock(page);
  await page.goto('/projects');
  // Package B: Settings moved into the account menu; the top bar holds the notifications bell instead.
  await expect(page.locator('.frame-top').getByRole('link', { name: 'Settings', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Sign out/u })).toHaveCount(0);
  const account = page.getByRole('button', { name: 'Account: Synthetic Producer', exact: true });
  await expect(account).toBeVisible();
  await account.click();
  const menu = page.getByRole('menu', { name: 'Account: Synthetic Producer' });
  // c18: staff also get Connect Claude (the same as the Claude button beside the photo).
  await expect(menu.getByRole('menuitem')).toHaveText(['Profile', 'Connect Claude', 'Settings', 'Processing', 'Sign out']);
  await expect(menu.getByRole('menuitem', { name: 'Profile' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Connect Claude' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Settings' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(account).toBeFocused();
  await account.click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings$/u);
  await account.click();
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toHaveAttribute('aria-current', /.+/u);
  await page.keyboard.press('Escape');
  await account.click();
  await page.getByRole('menuitem', { name: 'Profile' }).click();
  await expect(page).toHaveURL(/\/profile$/u);
  const audit = await new AxeBuilder({ page }).include('.frame-top').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(audit.violations).toEqual([]);
  expect(errors).toEqual([]);
});

test('the bell shows a running breakdown with its ring, then its result, and opening the list marks it read', async ({ page }) => {
  const errors = await mock(page);
  const jobId = '92900000-0000-4000-8000-000000000201';
  const workspaceId = '93900000-0000-4000-8000-000000000201';
  let status = 'running';
  await page.route(`**/api/v1/jobs/${jobId}`, route => route.fulfill({ json: { request_id: 'synthetic-bell', data: { id: jobId, workspace_id: workspaceId, kind: 'specs_extract', status,
    stage: status === 'succeeded' ? 'apply_specs' : 'extract_specs', attempt: 1, progress_completed: 0, progress_total: 0, batch_id: null, input_asset_id: null, resource_id: null,
    error: null, row_version: 2, created_at: '2026-12-07T00:00:00Z', updated_at: '2026-12-07T00:00:00Z' } } }));
  await page.route(`**/api/v1/workspaces/${workspaceId}/roles?*`, route => route.fulfill({ json: { request_id: 'synthetic-bell', page: { next_cursor: null }, data: [
    { clarifications: [{ resolved: false }, { resolved: true }] }, { clarifications: [] }, { clarifications: [{ resolved: false }] }] } }));
  await page.addInitScript(([id, workspace]) => {
    if (sessionStorage.getItem('seeded')) return; sessionStorage.setItem('seeded', '1');
    localStorage.setItem('eps.jobs.v1.synthetic-frame-producer', JSON.stringify([{ id, source: 'job', jobKind: 'specs_extract', title: 'Breakdown', fileName: 'Synthetic brief.pdf',
      projectName: 'Synthetic coffee campaign', href: '/projects/p/start?step=breakdown', workspaceId: workspace, startedAt: Date.now() - 5000, state: 'active', percent: null,
      step: 'Waiting to start', message: null, canRetry: false, finishedAt: null, read: true, rowVersion: null, stage: null, stageSince: null }]));
  }, [jobId, workspaceId]);
  await page.goto('/projects');
  const bell = page.getByRole('button', { name: 'Notifications, 1 running', exact: true });
  await expect(bell).toBeVisible();
  await expect(bell.locator('.progress-ring')).toBeVisible();
  await bell.click();
  const list = page.getByRole('dialog', { name: 'Notifications' });
  await expect(list.getByText('Breakdown · Synthetic brief.pdf')).toBeVisible();
  await expect(list.getByText('Synthetic coffee campaign')).toBeVisible();
  await expect(list.getByText(/^Finding roles · \d+%$/u)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(bell).toBeFocused();
  status = 'succeeded';
  const done = page.getByRole('button', { name: 'Notifications, 1 new', exact: true });
  await expect(done).toBeVisible({ timeout: 10_000 });
  await expect(done.locator('.note-badge')).toHaveText('1');
  await done.click();
  await expect(page.getByRole('dialog', { name: 'Notifications' }).getByText('Breakdown read: 3 roles, 2 open questions')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
  // The result survives a reload; it is no longer new.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Notifications', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Notifications' }).getByText('Breakdown read: 3 roles, 2 open questions')).toBeVisible();
  const audit = await new AxeBuilder({ page }).include('.note-panel').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(audit.violations).toEqual([]);
  expect(errors).toEqual([]);
});

test('Library is current on the hub and inside the Cast Library', async ({ page }) => {
  const errors = await mock(page);
  await page.goto('/library');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav.getByRole('link', { name: 'Library', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.goto('/library/cast');
  await expect(nav.getByRole('link', { name: 'Library', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(errors).toEqual([]);
});

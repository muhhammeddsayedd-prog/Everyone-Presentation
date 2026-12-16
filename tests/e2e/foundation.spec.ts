import { test, expect, type Page } from '@playwright/test';
import sharp from 'sharp';

const browserDiagnostics = new Map<object, string[]>();
test.beforeEach(({ page }) => {
  const diagnostics: string[] = [];
  browserDiagnostics.set(page, diagnostics);
  page.on('pageerror', error => diagnostics.push(error.message));
  // The synthetic development adapter this journey runs on answers 503 FEATURE_NOT_IMPLEMENTED by design for features
  // that need the central business connection: project teams (m53), shared presentations, presentation series, workspace
  // summaries, scenes, studio settings and processing jobs. Pages read them and carry on without; only those reads' console lines are expected.
  const centralOnly = /\/api\/v1\/(project-teams|shared-presentations|presentation-series|settings|jobs|workspaces\/[^/?]+\/(summary|scenes))(\?|$)/u;
  page.on('console', message => { if (message.type() === 'error' && !(message.text().includes('status of 503') && centralOnly.test(message.location().url))) diagnostics.push(message.text()); });
});
test.afterEach(async ({ page }) => {
  expect(browserDiagnostics.get(page)).toEqual([]);
  await expect(page.locator('[data-nextjs-dialog-overlay]')).toHaveCount(0);
  browserDiagnostics.delete(page);
});

const producer = '10000000-0000-4000-8000-000000000001';
const contributor = '10000000-0000-4000-8000-000000000002';
const libraryViewer = '10000000-0000-4000-8000-000000000003';
const projectId = '20000000-0000-4000-8000-000000000001';

// The workspace has no steps since 4f0894e1 (2026-12-02): a project opens from its overview ('Resume casting'). The slides
// need the central business connection, so on this development adapter the workspace shows a note and the shared project
// details and branding in place of the slides (in the connected Studio they are the Project & logos panel).
async function openFirstWorkspace(page: Page) {
  await page.getByRole('link', { name: /^Open project / }).first().click();
  // A project without a workspace yet (a fresh development store) starts it by hand first.
  const open = page.getByRole('link', { name: /Resume casting|Open the workspace/ }).first(); const start = page.getByRole('link', { name: 'Start cast presentation', exact: true });
  await expect(open.or(start).first()).toBeVisible();
  if (await open.count()) await open.click(); else { await start.click(); await page.getByRole('button', { name: /Fully manual/u }).click(); }
  await expect(page).toHaveURL(/\/casting\/[^/?]+\/(shortlist|selection|final)(\?open=brief)?$/u);
  await expect(page.getByText('The slides use the central business connection', { exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Shared project details' })).toBeVisible();
}

test('persistent M01 development journey: shared edits, real logo bytes and accessible steps', async ({ page }, testInfo) => {
  await page.goto('/projects');
  await page.getByLabel('Development identity').selectOption(producer);
  await page.getByRole('button', { name: 'Enter development workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  await expect(page.getByText('Synthetic Restricted Project', { exact: true })).toHaveCount(0);
  await openFirstWorkspace(page);
 
  const currentProject = /\/projects\/([^/]+)\//.exec(page.url())![1];
  const workspaceId = /\/casting\/([^/]+)\//.exec(page.url())![1];
  const project = (await (await page.request.get(`/api/v1/projects/${currentProject}`)).json()).data;
  const changedName = `${project.name} · browser check`;
  const saveRequest = page.waitForRequest(request => request.method() === 'PATCH' && request.url().endsWith(`/api/v1/projects/${currentProject}`));
  await page.getByLabel('Project name', { exact: true }).fill(changedName);
  expect((await saveRequest).postDataJSON()).not.toHaveProperty('client_name');
  await expect(page.getByRole('status').filter({ hasText: 'Saved to the shared project' })).toBeVisible();
  expect((await (await page.request.get(`/api/v1/projects/${currentProject}`)).json()).data.name).toBe(changedName);
  await page.reload();
  await expect(page.getByLabel('Project name', { exact: true })).toHaveValue(changedName);
  await page.getByLabel('Project name', { exact: true }).fill(project.name);
  await expect(page.getByRole('status').filter({ hasText: 'Saved to the shared project' })).toBeVisible();

  const transparentLogo = await sharp({ create: { width: 96, height: 48, channels: 4, background: { r: 255, g: 255, b: 255, alpha: .7 } } }).png().toBuffer();
  await page.locator('#client-logo').setInputFiles({ name: 'synthetic-logo.png', mimeType: 'image/png', buffer: transparentLogo });
  await expect(page.getByRole('status').filter({ hasText: 'Logo saved' })).toBeVisible();
  await expect(page.getByAltText('Selected client logo')).toBeVisible();
  await expect.poll(() => page.getByAltText('Selected client logo').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(96);
  if (await page.getByLabel('Every slide', { exact: true }).isChecked()) {
    await page.getByLabel('Cover only', { exact: true }).check();
    await expect(page.getByRole('status').filter({ hasText: 'Branding saved' })).toBeVisible();
  }
  await page.getByLabel('Every slide', { exact: true }).check();
  await expect(page.getByRole('status').filter({ hasText: 'Branding saved' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Every slide', { exact: true })).toBeChecked();
  await expect(page.getByAltText('Selected client logo')).toBeVisible();
  const oldAsset = (await (await page.request.get(`/api/v1/workspaces/${workspaceId}`)).json()).data.logo_asset_id;

  const replacement = await sharp({ create: { width: 144, height: 32, channels: 4, background: { r: 0, g: 205, b: 109, alpha: 1 } } }).png().toBuffer();
  await page.locator('#client-logo').setInputFiles({ name: 'synthetic-replacement.png', mimeType: 'image/png', buffer: replacement });
  await expect(page.getByRole('status').filter({ hasText: 'Logo saved' })).toBeVisible();
  await expect.poll(() => page.getByAltText('Selected client logo').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(144);
  const headers = () => ({ Origin: new URL(page.url()).origin, 'Idempotency-Key': crypto.randomUUID() });
  const current = (await (await page.request.get(`/api/v1/projects/${currentProject}`)).json()).data;
  const setDefault = await page.request.patch(`/api/v1/projects/${currentProject}`, { headers: headers(), data: {
    row_version: current.row_version, expected_client_row_version: current.client_row_version, client_logo_asset_id: oldAsset,
  } });
  expect(setDefault.status()).toBe(200);
  try {
    await page.reload();
    await expect(page.getByRole('button', { name: 'Use client logo', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByText('No client logo selected', { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('client-logo-reuse.png'), fullPage: true });
    const reuse = page.waitForRequest(request => request.method() === 'PATCH' && request.url().endsWith(`/api/v1/workspaces/${workspaceId}`));
    await page.getByRole('button', { name: 'Use client logo', exact: true }).click();
    expect((await reuse).postDataJSON()).toEqual({ row_version: expect.any(Number), logo_asset_id: oldAsset });
    await expect(page.getByRole('status').filter({ hasText: 'Branding saved' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Use client logo', exact: true })).toHaveCount(0);
    await page.reload();
    await expect.poll(() => page.getByAltText('Selected client logo').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(96);
    expect((await (await page.request.get(`/api/v1/workspaces/${workspaceId}`)).json()).data.logo_asset_id).toBe(oldAsset);
    expect((await (await page.request.get(`/api/v1/projects/${currentProject}`)).json()).data.client_logo_asset_id).toBe(oldAsset);
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByText('No client logo selected', { exact: true })).toBeVisible();
  } finally {
    const latest = (await (await page.request.get(`/api/v1/projects/${currentProject}`)).json()).data;
    const restore = await page.request.patch(`/api/v1/projects/${currentProject}`, { headers: headers(), data: {
      row_version: latest.row_version, expected_client_row_version: latest.client_row_version, client_logo_asset_id: project.client_logo_asset_id,
    } });
    expect(restore.status()).toBe(200);
  }
  await page.reload();
  await expect(page.getByText('No client logo selected', { exact: true })).toBeVisible();
  expect((await page.request.get(`/api/v1/media/${oldAsset}/content`)).status()).toBe(200);
  await page.getByLabel('Cover only', { exact: true }).check();
  await expect(page.getByRole('status').filter({ hasText: 'Branding saved' })).toBeVisible();

  await page.screenshot({ path: testInfo.outputPath('project-desktop.png'), fullPage: true });
  // The M01 placeholder steps ('Implementation pending') are long gone; the panel keeps the restored name.
  await expect(page.getByLabel('Project name', { exact: true })).toHaveValue(project.name);
  await page.setViewportSize({ width: 320, height: 760 });
  await expect(page.getByRole('heading', { name: 'Shared project details' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await page.screenshot({ path: testInfo.outputPath('project-mobile.png'), fullPage: true });
});

test('acting-user scope is enforced in UI and direct requests', async ({ page }) => {
  await page.goto('/projects');
  await page.getByLabel('Development identity').selectOption(contributor);
  await page.getByRole('button', { name: 'Enter development workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  expect((await page.request.patch(`/api/v1/projects/${projectId}`, { data: { row_version: 1, name: 'Unauthorized edit' }, headers: { 'Idempotency-Key': crypto.randomUUID() } })).status()).toBe(403);
  expect((await page.request.get('/api/v1/projects/20000000-0000-4000-8000-000000000003')).status()).toBe(404);
  await openFirstWorkspace(page);
  await expect(page.getByLabel('Project name', { exact: true })).toHaveAttribute('readonly', '');
  // Sign out lives in the account menu (owner 2026-12-06).
  await page.getByRole('button', { name: /^Account: /u }).click();
  await page.getByRole('menuitem', { name: 'Sign out of development session' }).click();
  await page.getByLabel('Development identity').selectOption(libraryViewer);
  await page.getByRole('button', { name: 'Enter development workspace' }).click();
  // Signing in lands on Home (cycle 12); the narrower identity then finds no projects.
  await expect(page).toHaveURL(/\/home$/u);
  // A first sign-in opens the welcome guide over Home (1c2f8acd); a returning one (the store persists) does not.
  // c18: it first asks the person to confirm their profile (required), then to connect Claude (Later), then the tour.
  const guide = page.locator('.wg-layer');
  const save = guide.getByRole('button', { name: /^Save( and continue)?$/u });
  if (await save.waitFor({ timeout: 5000 }).then(() => true, () => false)) {
    for (const [label, value] of [['Job title', 'Synthetic role'], ['Department', 'Synthetic team']]) {
      const field = guide.getByLabel(label); if (!(await field.inputValue())) await field.fill(value);
    }
    await save.click();
    const later = guide.getByRole('button', { name: 'Later', exact: true });
    await later.waitFor({ timeout: 5000 }).then(() => later.click(), () => undefined);
    const skipTour = guide.getByRole('button', { name: 'Skip tour', exact: true });
    await skipTour.waitFor({ timeout: 5000 }).then(() => skipTour.click(), () => undefined);
  }
  await expect(page.locator('.wg-layer')).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Projects', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No accessible projects.' })).toBeVisible();
});

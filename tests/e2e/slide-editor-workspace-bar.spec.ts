import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { P, SERIES, studio, VERSION, W } from './slide-editor-model';

// Owner decision 2026-12-04 ("cleaning UI workspace"): the workspace header band is gone. One breadcrumb line stays
// above the editor (Projects › Client › Presentations › Project). The slide bar centres Shortlist · Selection · Final,
// shows the save state as a dot only, and ends with two menus: Project settings and Share. Synthetic data only.
test.use({ actionTimeout: 10000 });
const lane = (name: string) => `/projects/${P}/casting/${W}/${name}`;
const bar = (page: Page) => page.getByRole('toolbar', { name: 'Project and sharing' });
const crumbs = (page: Page) => page.getByRole('navigation', { name: 'Breadcrumb' });

test('the band is gone: a breadcrumb line, the lanes centred in the slide bar, and a dot-only save state', async ({ page }) => {
  const model = await studio(page); await page.goto(lane('shortlist'));
  // The stored lane 'shortlist' is the Cast Selection since m69d (27231051).
  await expect(page.getByRole('region', { name: /Cast Selection · slides/ })).toBeVisible();
  // Breadcrumb: four crumbs; the client opens its projects; the project is this page. No visible big title.
  await expect(crumbs(page).getByRole('listitem')).toHaveText(['Projects', 'Synthetic Client', 'Presentations', 'Synthetic Summer Campaign']);
  await expect(crumbs(page).getByRole('link', { name: 'Projects' })).toHaveAttribute('href', '/projects');
  await expect(crumbs(page).getByRole('link', { name: 'Synthetic Client' })).toHaveAttribute('href', '/projects?q=Synthetic%20Client');
  await expect(crumbs(page).getByRole('link', { name: 'Presentations' })).toHaveAttribute('href', '/presentations');
  await expect(crumbs(page).getByText('Synthetic Summer Campaign')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { level: 1, name: 'Synthetic Summer Campaign' })).toHaveClass(/sr-only/);
  await expect(page.locator('.workspace-title, .lane-actions, .workspace-tools')).toHaveCount(0);
  // The lanes sit in the middle of the slide bar at common desktop widths.
  for (const width of [1920, 1440, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(async () => {
      const slideBar = await page.locator('.se-bar').boundingBox(); const lanes = await page.getByRole('navigation', { name: 'Presentations' }).boundingBox();
      return slideBar && lanes ? Math.abs((lanes.x + lanes.width / 2) - (slideBar.x + slideBar.width / 2)) : Infinity;
    }, { message: `lanes centred at ${width}px` }).toBeLessThan(8);
  }
  // The save state is a dot and an arrow; its words are its name.
  const status = page.locator('.se-status');
  await expect(status).toHaveAccessibleName(/Live · every change saves as you go|All changes saved|Updating…/);
  await expect(status).toHaveText('');
  const axe = await new AxeBuilder({ page }).include('.slide-editor').include('.frame-top-slot').analyze();
  expect(axe.violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
  expect(model.errors).toEqual([]);
});

test('without a client the client crumb is plain text', async ({ page }) => {
  await studio(page);
  await page.route(url => url.pathname === `/api/v1/projects/${P}`, route => route.request().method() !== 'GET' ? route.fallback()
    : route.fulfill({ json: { request_id: 'synthetic-c11', data: { id: P, name: 'Synthetic Summer Campaign', client_id: null, client_name: null, client_logo_asset_id: null, row_version: 1, client_row_version: null, casting_workspace_id: W, can_edit: true, presentation_type: 'casting' } } }));
  await page.goto(lane('shortlist'));
  await expect(crumbs(page).getByText('Client not provided')).toBeVisible();
  await expect(crumbs(page).getByRole('link')).toHaveText(['Projects', 'Presentations']);
});

test('Project settings: the popup traps focus, closes on Escape and outside clicks, and each tile opens its panel', async ({ page }) => {
  const model = await studio(page); await page.goto(lane('shortlist'));
  const trigger = bar(page).getByRole('button', { name: 'Project settings' });
  await trigger.click();
  const menu = page.getByRole('dialog', { name: 'Project settings' });
  await expect(menu).toBeVisible(); await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  // Tab stays inside.
  for (let n = 0; n < 5; n++) await page.keyboard.press('Tab');
  await expect.poll(() => menu.evaluate(node => node.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape'); await expect(menu).toHaveCount(0); await expect(trigger).toBeFocused();
  await trigger.click(); await expect(menu).toBeVisible();
  await page.locator('.se-title').click(); await expect(menu).toHaveCount(0);
  for (const [tile, sheet] of [['People & uploads', 'People in this project'], ['Brief & sources', 'Brief & sources'], ['Project & logos', 'Project & logos']]) {
    await trigger.click(); await menu.getByRole('button', { name: new RegExp(`^${tile}`) }).click();
    await expect(menu).toHaveCount(0); await expect(page.getByRole('dialog', { name: sheet })).toBeVisible();
    // Side panels cover the window (as they covered the old band); close it before the next one.
    await page.getByRole('dialog', { name: sheet }).getByRole('button', { name: 'Close', exact: true }).click(); await expect(page.getByRole('dialog', { name: sheet })).toHaveCount(0);
  }
  expect(model.errors).toEqual([]);
});

test('Share: last download, changed since download, Download, review link and guest feedback in one popup', async ({ page }) => {
  const model = await studio(page, { series: true });
  // The lane's last download (v3) holds older content than the lane now (review fingerprint): changed since last download.
  await page.route(`**/api/v1/presentation-series/${SERIES}/versions**`, route => route.fulfill({ json: { request_id: 'synthetic-c12', data: [{ id: VERSION, series_id: SERIES, version_no: 3, status: 'ready', input_draft_revision: 0, input_fingerprint: 'a'.repeat(64) }], page: { next_cursor: null } } }));
  await page.route(`**/api/v1/workspaces/${W}/review?series_id=*`, route => route.fulfill({ json: { request_id: 'synthetic-c12', data: { input_fingerprint: 'b'.repeat(64) } } }));
  // The stored lane 'selection' (the model's saved series) is printed Cast Shortlist since m69d (27231051).
  await page.goto(lane('selection'));
  const trigger = bar(page).getByRole('button', { name: /^Share the Cast Shortlist/ });
  await expect(trigger).toHaveAccessibleName('Share the Cast Shortlist, changed since last download');
  await expect(trigger.locator('.se-bar-tool-dot')).toBeVisible();
  await trigger.click();
  const menu = page.getByRole('dialog', { name: 'Share options · Cast Shortlist' });
  await expect(menu.getByText('Last downloaded as v3')).toBeVisible();
  await expect(menu.getByText('Changed since last download')).toBeVisible();
  await expect(menu.getByRole('switch', { name: /Guest feedback on the slides/ })).toBeChecked();
  await expect(menu.getByRole('button', { name: /^Generate/ })).toHaveCount(0);
  await menu.getByRole('button', { name: /^Download/ }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Download · Cast Shortlist' })).toBeVisible();
  expect(model.errors).toEqual([]);
});

test('reduced motion: the popups appear at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await studio(page); await page.goto(lane('shortlist'));
  await bar(page).getByRole('button', { name: 'Project settings' }).click();
  const menu = page.getByRole('dialog', { name: 'Project settings' });
  await expect(menu).toBeVisible();
  const style = await menu.evaluate(node => { const computed = getComputedStyle(node); return { opacity: computed.opacity, transform: computed.transform, filter: computed.filter }; });
  expect(style).toEqual({ opacity: '1', transform: 'none', filter: 'none' });
});

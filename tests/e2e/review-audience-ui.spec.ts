import { expect, test, type Page } from '@playwright/test';
import { P, SERIES, studio, W } from './slide-editor-model';

// Cycle 7 audience flow. Ordinary series use the Studio's default audience (no everyday Audience select), a missing
// default gives an actionable recovery path, an internal audience never gets guest links, and Settings saves the
// default. Since the step bar went (owner decision 2026-12-02, 4f0894e1) a lane's series is created on first use from
// the slide bar (Share → Review link → Start sharing; also Download and cover notes), always without an audience: the
// server applies the Studio default. Every record is synthetic.
const client = { id: '9a000000-0000-4000-8000-000000000011', key: 'client', label: 'Client', scope: 'external', settings: {}, archived: false, row_version: 1 };
const agency = { id: '9a000000-0000-4000-8000-000000000012', key: 'agency', label: 'Agency', scope: 'internal', settings: {}, archived: false, row_version: 1 };
const lane = `/projects/${P}/casting/${W}/shortlist`;
async function startSharing(page: Page) {
  await page.getByRole('button', { name: 'Share the Cast Selection' }).click();
  await page.getByRole('button', { name: /^Review link/u }).click();
  return page.getByRole('dialog', { name: 'Share the Cast Selection' });
}
const seriesPosts = (writes: { method: string; path: string; body: Record<string, unknown> }[]) => writes.filter(write => write.method === 'POST' && write.path === '/api/v1/presentation-series').map(write => write.body);

test('sharing a lane creates its series without an audience; a missing default shows the recovery path, never a bare error', async ({ page }) => {
  const model = await studio(page); const posts: Record<string, unknown>[] = [];
  await page.route('**/api/v1/presentation-series', route => route.request().method() === 'POST' && posts.push(route.request().postDataJSON())
    ? route.fulfill({ status: 409, json: { request_id: 'synthetic-audience', error: { code: 'AUDIENCE_DEFAULT_REQUIRED', message: 'Choose the default review audience in Settings, or choose a review context in Share.', details: {}, retryable: false } } })
    : route.fallback());
  await page.goto(lane);
  const share = await startSharing(page);
  await expect(share.getByLabel(/Audience/u)).toHaveCount(0);
  await share.getByRole('button', { name: 'Start sharing' }).click();
  // The ordinary series is requested without an audience: the server applies the default.
  await expect.poll(() => posts).toEqual([{ workspace_id: W, output_type: 'shortlist' }]);
  await expect(page.getByText('Choose the default review audience in Settings', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('AUDIENCE_DEFAULT_REQUIRED')).toHaveCount(0);
  // A missing default is a rule to fix in Settings, not a conflict with someone else's change.
  await expect(page.getByText(/changed elsewhere/u)).toHaveCount(0);
  // Nothing was created, so the lane still offers to start sharing and no link controls appear.
  await expect(share.getByRole('button', { name: 'Start sharing' })).toBeVisible();
  expect(model.writes.filter(write => write.path.includes('review-links'))).toEqual([]);
  expect(model.errors).toEqual([]);
});

test('sharing a lane creates an ordinary series with the configured default audience', async ({ page }) => {
  const model = await studio(page); await page.goto(lane);
  const share = await startSharing(page);
  await share.getByRole('button', { name: 'Start sharing' }).click();
  await expect.poll(() => seriesPosts(model.writes)).toHaveLength(1);
  expect(seriesPosts(model.writes)[0]).toEqual({ workspace_id: W, output_type: 'shortlist' });
  // The default audience is external, so the lane's link controls replace the start card; no link was created yet.
  await expect(share.getByRole('button', { name: 'Start sharing' })).toHaveCount(0);
  expect(model.writes.filter(write => write.path.includes('review-links'))).toEqual([]);
  expect(model.errors).toEqual([]);
});

test('a lane whose series has an internal audience offers no guest link and points to Settings', async ({ page }) => {
  const model = await studio(page, { activeOutput: 'selection' });
  // The Shortlist lane's saved series was made for the internal Agency audience.
  const internal = { id: SERIES, workspace_id: W, title: 'Cast Shortlist', output_type: 'selection', audience_preset_id: agency.id, audience_snapshot: agency, template_key: 'everyone-casting', template_version: '1.4.6',
    template_content_sha256: 'x', font_key: 'x', latest_ready_version_id: null, latest_ready_version_no: null, archived: false, cover_note: null, row_version: 1 };
  await page.route('**/api/v1/presentation-series**', route => {
    const path = new URL(route.request().url()).pathname; if (route.request().method() !== 'GET') return route.fallback();
    if (path === '/api/v1/presentation-series') return route.fulfill({ json: { request_id: 'synthetic-audience', data: [internal], page: { next_cursor: null } } });
    if (path === `/api/v1/presentation-series/${SERIES}`) return route.fulfill({ json: { request_id: 'synthetic-audience', data: internal } });
    return route.fallback();
  });
  await page.goto(`/projects/${P}/casting/${W}/selection`);
  await page.getByRole('button', { name: 'Share the Cast Shortlist' }).click();
  await page.getByRole('button', { name: /^Review link/u }).click();
  const share = page.getByRole('dialog', { name: 'Share the Cast Shortlist' });
  await expect(share.getByRole('heading', { name: 'Internal audience' })).toBeVisible();
  await expect(share).toContainText('Review links are for external audiences: choose an external audience preset in Settings, then share again.');
  await expect(share.getByRole('button', { name: 'Start sharing' })).toHaveCount(0);
  await expect(share.getByRole('button', { name: /Create .*link/iu })).toHaveCount(0);
  expect(seriesPosts(model.writes)).toEqual([]); expect(model.writes.filter(write => write.path.includes('review-links'))).toEqual([]);
  expect(model.errors).toEqual([]);
});

// The template offered for new series is 1.4.7 since cycle 15 (owner request 2026-12-10; 1.4.6 since package E); earlier saved defaults stay selectable.
test('Settings saves the default review audience and offers template 1.4.7', async ({ page }) => {
  const patches: Record<string, unknown>[] = []; let saved: Record<string, unknown> = { template_version: '1.3.0', default_timezone: 'Africa/Cairo', default_review_expiry_days: 30, models: {}, row_version: 1, default_audience_preset_id: null };
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-settings', data, page: { next_cursor: null } } });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-producer', name: 'Synthetic operator', capabilities: ['settings.manage', 'workspaces.read'] }, actors: [] });
    if (path === '/api/v1/audience-presets') return ok([client, agency]);
    if (path === '/api/v1/settings' && request.method() === 'GET') return ok(saved);
    if (path === '/api/v1/settings' && request.method() === 'PATCH') { const body = request.postDataJSON(); patches.push(body); saved = { ...saved, ...body, row_version: 2 }; return ok(saved); }
    return route.fulfill({ status: 404, json: { error: { code: 'RESOURCE_NOT_FOUND', message: 'Unexpected synthetic operation.' } } });
  });
  await page.goto('/settings');
  await expect(page.getByLabel('Default review audience')).toHaveValue('');
  await expect(page.getByText('The saved default is an earlier template. Choose Everyone Film Editorial 1.4.7 and save.')).toBeVisible();
  await expect(page.getByLabel('Default presentation template').locator('option')).toHaveText(['Everyone Film Editorial 1.3.0 (earlier template)', 'Everyone Film Editorial 1.4.7']);
  await page.getByLabel('Default presentation template').selectOption('1.4.7');
  await page.getByLabel('Default review audience').selectOption(client.id);
  await page.getByRole('button', { name: 'Save defaults', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Studio defaults saved.' })).toBeVisible();
  expect(patches).toEqual([{ row_version: 1, default_timezone: 'Africa/Cairo', template_version: '1.4.7', default_audience_preset_id: client.id }]);
  await expect(page.getByLabel('Default review audience')).toHaveValue(client.id);
});

test('a saved 1.4.2 default stays selectable with the earlier-template warning; Settings offers 1.4.7 as the only new template', async ({ page }) => {
  const patches: Record<string, unknown>[] = []; let saved: Record<string, unknown> = { template_version: '1.4.2', default_timezone: 'Africa/Cairo', default_review_expiry_days: 30, models: {}, row_version: 1, default_audience_preset_id: client.id };
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-settings', data, page: { next_cursor: null } } });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-producer', name: 'Synthetic operator', capabilities: ['settings.manage', 'workspaces.read'] }, actors: [] });
    if (path === '/api/v1/audience-presets') return ok([client, agency]);
    if (path === '/api/v1/settings' && request.method() === 'GET') return ok(saved);
    if (path === '/api/v1/settings' && request.method() === 'PATCH') { const body = request.postDataJSON(); patches.push(body); saved = { ...saved, ...body, row_version: 2 }; return ok(saved); }
    return route.fulfill({ status: 404, json: { error: { code: 'RESOURCE_NOT_FOUND', message: 'Unexpected synthetic operation.' } } });
  });
  await page.goto('/settings');
  const select = page.getByLabel('Default presentation template');
  await expect(select).toHaveValue('1.4.2');
  await expect(select.locator('option')).toHaveText(['Everyone Film Editorial 1.4.2', 'Everyone Film Editorial 1.4.7']);
  await expect(page.getByText('The saved default is an earlier template. Choose Everyone Film Editorial 1.4.7 and save.')).toBeVisible();
  await expect(page.getByText(/each person's first and last name and age under their portrait/u)).toBeVisible();
  await select.selectOption('1.4.7');
  await page.getByRole('button', { name: 'Save defaults', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Studio defaults saved.' })).toBeVisible();
  // Only the template changes; the saved default audience is kept.
  expect(patches).toEqual([{ row_version: 1, default_timezone: 'Africa/Cairo', template_version: '1.4.7' }]);
  await expect(page.getByText('The saved default is an earlier template.', { exact: false })).toHaveCount(0);
});

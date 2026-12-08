import { expect, test, type Page } from '@playwright/test';
import { P, studio, W } from './slide-editor-model';

// Controlled browser/HTTP regressions only. No actual Storage, user or provider.
// The Project step was removed with the step bar (owner decision 2026-12-02, 4f0894e1): the logos are cards in the
// "Project & logos" sheet (Project settings in the slide bar). The cards keep the same recovery rules: one upload,
// no cancel, no second transfer, and a stored logo that is resumed or explicitly applied over a newer branding.
// The slides come from the shared synthetic workspace model; this file answers the workspace and upload routes.
const uploadId = '91200000-0000-4000-8000-000000000003';
const assetId = '91200000-0000-4000-8000-000000000004';
const view = `/projects/${P}/casting/${W}/shortlist`;
type Mode = 'complete-error' | 'lost-completion' | 'patch-error' | 'lost-patch' | 'unknown-put';
async function model(page: Page, mode: Mode) {
  await studio(page, { uploadDelayMs: 0 });
  const calls: { method: string; path: string; key?: string; body?: unknown }[] = [];
  let completed = false, chosen: string | null = null, version = 11, failed = false, closed = 'open';
  const workspace = () => ({ id: W, project_id: P, module: 'casting', title: 'Synthetic Logo Project',
    logo_asset_id: chosen, agency_logo_asset_id: null, logo_placement: 'cover', active_output: 'shortlist', row_version: version, draft_revision: 1,
    has_unpublished_changes: true, created_at: '2026-10-28T00:00:00Z', updated_at: '2026-10-28T00:00:00Z' });
  const session = () => ({ id: uploadId, asset_id: assetId, protocol: 'signed_put', status: completed ? 'completed' : closed,
    upload_url: completed ? null : `/api/dev/uploads/${uploadId}/bytes`, upload_headers: completed ? {} : { 'Content-Type': 'image/png', 'x-upsert': 'false' },
    expires_at: '2099-10-28T00:00:00Z', maximum_bytes: 5 * 1024 * 1024 });
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname, method = request.method();
    const mine = path === `/api/v1/workspaces/${W}` || path.startsWith('/api/v1/uploads') || path.startsWith('/api/dev/uploads/');
    if (!mine) return route.fallback();
    calls.push({ method, path, key: request.headers()['idempotency-key'], ...(request.postData() && method !== 'PUT' ? { body: request.postDataJSON() } : {}) });
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-logo-recovery', data } });
    const fail = () => route.fulfill({ status: 503, json: { request_id: 'synthetic-logo-recovery', error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Synthetic interrupted response.', retryable: true } } });
    if (path === `/api/v1/workspaces/${W}`) {
      if (method === 'PATCH') {
        if (!failed && mode === 'patch-error') { failed = true; return fail(); }
        chosen = request.postDataJSON().logo_asset_id; version++;
        if (!failed && mode === 'lost-patch') { failed = true; return fail(); }
      }
      return ok(workspace());
    }
    if (path === '/api/v1/uploads' || path === `/api/v1/uploads/${uploadId}`) return ok(session());
    if (path.endsWith('/bytes')) { if (mode === 'unknown-put') return route.abort('failed'); return route.fulfill({ status: 200, body: '' }); }
    if (path.endsWith('/complete')) {
      if (!failed && mode === 'complete-error') { failed = true; return fail(); }
      completed = true;
      if (!failed && mode === 'lost-completion') { failed = true; return fail(); }
      return ok({ asset: { id: assetId, status: 'ready', purpose: 'client_logo' }, processing_job_id: null, status: 'ready' });
    }
    if (path.endsWith('/cancel')) return ok({ success: true, affected_ids: [uploadId, assetId] });
    return ok({});
  });
  return { calls, chosen: () => chosen, close: (status: 'expired' | 'cancelled') => { closed = status; }, concurrentLogo: () => { chosen = '91200000-0000-4000-8000-000000000009'; version++; } };
}
/** The client logo card in the Project & logos sheet (the sheet is reopened after a reload when it did not stay open). */
async function clientCard(page: Page) {
  const sheet = page.getByRole('dialog', { name: 'Project & logos' });
  await expect(page.getByRole('button', { name: 'Project settings' })).toBeVisible();
  if (!await sheet.isVisible()) {
    await page.getByRole('button', { name: 'Project settings' }).click();
    await page.getByRole('dialog', { name: 'Project settings' }).getByRole('button', { name: /^Project & logos/u }).click();
  }
  return sheet.locator('[data-logo-target="client"]');
}
const logoPatches = (calls: { method: string; path: string; body?: unknown }[]) => calls.filter(row => row.method === 'PATCH' && row.path === `/api/v1/workspaces/${W}` && typeof row.body === 'object' && row.body !== null && 'logo_asset_id' in row.body);
async function choose(page: Page) {
  await page.goto(view);
  const card = await clientCard(page);
  await card.locator('#client-logo').setInputFiles({ name: 'synthetic-logo.png', mimeType: 'image/png', buffer: Buffer.from([1, 2, 3]) });
  return card;
}
for (const mode of ['complete-error', 'lost-completion', 'patch-error', 'lost-patch', 'unknown-put'] as const) test(`logo ${mode} retains one upload and reconciles without cancelling or retransferring`, async ({ page }) => {
  const state = await model(page, mode); const first = await choose(page);
  await expect(first.getByRole('alert')).toBeVisible();
  await expect(first.getByRole('button', { name: 'Reload saved branding', exact: true })).toBeEnabled();
  expect(state.calls.filter(row => row.path.endsWith('/cancel'))).toHaveLength(0);
  page.on('dialog', dialog => dialog.accept());
  await page.reload();
  const card = await clientCard(page);
  await expect(card.getByText('Upload paused')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Resume the client logo upload', exact: true })).toBeEnabled();
  await card.getByRole('button', { name: 'Resume the client logo upload', exact: true }).click();
  await expect(card.getByRole('status').filter({ hasText: 'Logo saved' })).toBeAttached();
  await expect(card.getByRole('img', { name: 'Selected client logo' })).toBeVisible();
  expect(state.chosen()).toBe(assetId);
  expect(state.calls.filter(row => row.path === '/api/v1/uploads')).toHaveLength(1);
  expect(state.calls.filter(row => row.method === 'PUT')).toHaveLength(1);
  expect(state.calls.filter(row => row.path.endsWith('/cancel'))).toHaveLength(0);
  const completions = state.calls.filter(row => row.path.endsWith('/complete'));
  expect(completions).toHaveLength(mode === 'complete-error' || mode === 'lost-completion' ? 2 : 1);
  if (completions.length === 2) expect(completions[1]).toEqual(completions[0]);
  const patches = logoPatches(state.calls);
  expect(patches).toHaveLength(mode === 'patch-error' ? 2 : 1);
  if (patches.length === 2) expect(patches[1]).toEqual(patches[0]);
  if (mode === 'unknown-put' || mode === 'lost-completion') expect(state.calls.some(row => row.method === 'GET' && row.path === `/api/v1/uploads/${uploadId}`)).toBe(true);
});

test('a concurrent branding change survives until the user reviews and explicitly applies the verified logo', async ({ page }) => {
  const state = await model(page, 'complete-error'); const first = await choose(page); await expect(first.getByRole('alert')).toBeVisible();
  state.concurrentLogo(); page.on('dialog', dialog => dialog.accept()); await page.reload();
  const card = await clientCard(page);
  await card.getByRole('button', { name: 'Resume the client logo upload', exact: true }).click();
  await expect(card.getByRole('alert')).toContainText('Saved branding changed');
  expect(logoPatches(state.calls)).toHaveLength(0);
  await card.getByRole('button', { name: 'Reload saved branding', exact: true }).click();
  state.concurrentLogo();
  await card.getByRole('button', { name: 'Apply it', exact: true }).click();
  await expect(card.getByRole('alert')).toContainText('Saved branding changed');
  expect(logoPatches(state.calls)).toHaveLength(0);
  await card.getByRole('button', { name: 'Reload saved branding', exact: true }).click();
  await card.getByRole('button', { name: 'Apply it', exact: true }).click();
  await expect(card.getByRole('status').filter({ hasText: 'Logo saved' })).toBeAttached();
  expect(logoPatches(state.calls)).toHaveLength(1);
  expect(state.calls.filter(row => row.method === 'PUT')).toHaveLength(1);
  expect(state.calls.filter(row => row.path.endsWith('/cancel'))).toHaveLength(0);
});

for (const status of ['expired', 'cancelled'] as const) test(`a ${status} stored logo cannot be revived after reload`, async ({ page }) => {
  const state = await model(page, 'complete-error'); const first = await choose(page);
  await expect(first.getByRole('alert')).toBeVisible();
  state.close(status); page.on('dialog', dialog => dialog.accept()); await page.reload();
  const card = await clientCard(page);
  await card.getByRole('button', { name: 'Resume the client logo upload', exact: true }).click();
  await expect(card.getByRole('alert')).toContainText('cancelled or expired');
  await expect(card.getByText('Upload expired')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Resume the client logo upload', exact: true })).toHaveCount(0);
  expect(state.calls.filter(row => row.path.endsWith('/complete'))).toHaveLength(1);
  expect(logoPatches(state.calls)).toHaveLength(0);
  expect(state.calls.filter(row => row.method === 'PUT')).toHaveLength(1);
  expect(state.calls.filter(row => row.path.endsWith('/cancel'))).toHaveLength(0);
  await card.getByRole('button', { name: 'Choose another', exact: true }).click();
  await expect(card.getByRole('button', { name: 'Upload client logo or drop a file here' })).toBeEnabled();
});

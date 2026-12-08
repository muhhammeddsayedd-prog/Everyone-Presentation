import { expect, test, type Page, type Route } from '@playwright/test';
import type { CentralJob } from '@eps/central';
import { P, studio, W } from './slide-editor-model';

// Synthetic HTTP/DOM checks for the counts the workspace shows and the job batch filter (dependency 3).
// Owner decision 2026-12-02 (4f0894e1): the workspace has no step bar, no "Working output" group and no "Next up"
// panel, so nothing reads the workspace summary any more. The only counts left in the workspace are the people per
// presentation on the lane tabs, taken from the saved assignments the slides are drawn from. Unknown is never zero.
// Mocked responses follow the deployed contracts; they are not live-backend evidence.
const stamp = '2026-11-01T00:00:00Z';
const notFound = (route: Route) => route.fulfill({ status: 404, json: { request_id: 'synthetic-summary', error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable', details: {}, retryable: false } } });
const lanes = (page: Page) => page.getByRole('navigation', { name: 'Presentations' });
// The slide bar hides the lane counts when it is narrow (slide-editor.css, container se-bar <= 906px): measure on a wide screen.
test.use({ viewport: { width: 1600, height: 900 } });

test('the lane tabs count the people in each presentation from the saved assignments', async ({ page }) => {
  // The model: one person picked and in Final, one person on the slide only.
  const model = await studio(page); await page.goto(`/projects/${P}/casting/${W}/shortlist`);
  await expect(page.getByRole('heading', { name: 'Synthetic Summer Campaign', level: 1 })).toBeAttached();
  await expect(lanes(page).getByRole('link', { name: /^Selection\s*,\s*2 people$/u })).toHaveAttribute('aria-current', 'page');
  await expect(lanes(page).getByRole('link', { name: /^Shortlist\s*,\s*1 person$/u })).toBeVisible();
  await expect(lanes(page).getByRole('link', { name: /^Final\s*,\s*1 person$/u })).toBeVisible();
  expect(model.errors).toEqual([]);
});

test('an unreadable draft shows no counts at all, never zeros, and Try again brings the saved counts', async ({ page }) => {
  const model = await studio(page); let fail = true;
  await page.route(`**/api/v1/workspaces/${W}/assignments*`, route => fail ? route.fulfill({ status: 503, json: { request_id: 'synthetic-summary', error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Synthetic unavailable.', details: {}, retryable: true } } }) : route.fallback());
  await page.goto(`/projects/${P}/casting/${W}/shortlist`);
  const slides = page.getByRole('region', { name: 'Slides' });
  await expect(slides.getByRole('alert')).toContainText('The slides could not be opened.');
  await expect(page.locator('.segment-count')).toHaveCount(0);
  await expect(page.getByText(/^0 (people|person)$/u)).toHaveCount(0);
  fail = false; await slides.getByRole('button', { name: 'Try again' }).click();
  await expect(lanes(page).getByRole('link', { name: /^Selection\s*,\s*2 people$/u })).toBeVisible();
  expect(model.errors).toEqual([]);
});

test('while the draft is still being read the lane tabs show no count, then the saved counts', async ({ page }) => {
  const model = await studio(page);
  let release: () => void = () => undefined; const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**/api/v1/workspaces/${W}/assignments*`, async route => { await held; await route.fallback(); });
  const asked = page.waitForRequest(request => request.url().includes(`/workspaces/${W}/assignments`));
  await page.goto(`/projects/${P}/casting/${W}/shortlist`); await asked;
  // Loading is unknown, not zero: the slides wait for the saved draft and no count is drawn anywhere.
  await expect(page.getByRole('region', { name: 'Slides' }).getByRole('status')).toHaveText('Opening the slides…');
  await expect(page.locator('.segment-count')).toHaveCount(0);
  await expect(page.getByText(/^0 (people|person)$/u)).toHaveCount(0);
  release();
  await expect(lanes(page).getByRole('link', { name: /^Selection\s*,\s*2 people$/u })).toBeVisible();
  await expect(lanes(page).getByRole('link', { name: /^Final\s*,\s*1 person$/u })).toBeVisible();
  expect(model.errors).toEqual([]);
});

// Guest feedback counts: the version-summary guest test was removed in cycle 12 Phase 5. Live review links show
// person feedback (Like / Dislike, comments, availability); the staff summary keeps its own test above.

const workspaceId = '96900000-0000-4000-8000-000000000002';
const batchId = '97900000-0000-4000-8000-000000000001';
const otherBatch = '97900000-0000-4000-8000-000000000002';
const job = (n: number, batch: string, status: CentralJob['status']): CentralJob => ({ id: `98900000-0000-4000-8000-00000000000${n}`, workspace_id: workspaceId, kind: 'candidate_scan', status, stage: 'transcribe', attempt: 1,
  progress_completed: 0, progress_total: null, batch_id: batch, input_asset_id: null, resource_id: null,
  error: status === 'failed' ? { code: 'SOURCE_UNREADABLE', message: 'synthetic', details: {}, retryable: false } : null, row_version: 1, created_at: stamp, updated_at: stamp }) as CentralJob;

test('Open batch filters by batch_id, keeps the filter across pages and shows non-retryable guidance', async ({ page }) => {
  const errors: string[] = []; const queries: string[] = []; let foreign = false;
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url()); const path = url.pathname;
    const ok = (data: unknown, extra: Record<string, unknown> = {}) => route.fulfill({ json: { request_id: 'synthetic-batch', data, ...extra } });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-operator', name: 'Synthetic Operator', capabilities: ['workspaces.read', 'operations.retry'], upload_purposes: [] }, actors: [] });
    if (path === '/api/v1/jobs') {
      queries.push(url.search);
      if (!url.searchParams.has('batch_id')) return ok([job(1, batchId, 'succeeded')], { page: { next_cursor: null } });
      expect(url.searchParams.get('batch_id')).toBe(batchId);
      if (foreign) return ok([job(5, otherBatch, 'running')], { page: { next_cursor: null } });
      if (!url.searchParams.has('cursor')) return ok([job(1, batchId, 'succeeded'), job(2, batchId, 'failed')], { page: { next_cursor: job(2, batchId, 'failed').id } });
      return ok([job(3, batchId, 'running')], { page: { next_cursor: null } });
    }
    const found = [1, 2, 3].map(n => job(n, batchId, n === 2 ? 'failed' : 'succeeded')).find(row => path === `/api/v1/jobs/${row.id}`); if (found) return ok(found);
    return notFound(route);
  });
  await page.goto('/processing');
  await page.getByRole('link', { name: 'Open batch', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Processing batch', level: 1 })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`batch=${batchId}`));
  await expect(page.getByText('2 loaded jobs', { exact: true })).toBeVisible();
  // A non-retryable source error shows the replacement guidance and no Retry.
  await page.getByRole('link', { name: 'Candidate scan', exact: true }).nth(1).click();
  const drawer = page.getByRole('dialog', { name: 'Processing details' });
  await expect(drawer.getByText('The supplied source could not be read. Replace it with a valid supported file, or enter the available information manually.', { exact: true })).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'Retry failed processing' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(new RegExp(`batch=${batchId}`));
  await page.getByRole('link', { name: 'Next jobs', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`batch=${batchId}.*cursor=`));
  await expect(page.getByText('1 loaded job', { exact: true })).toBeVisible();
  expect(queries.filter(query => query.includes('batch_id')).every(query => query.includes(`batch_id=${batchId}`))).toBe(true);
  // A row from another batch is refused rather than shown under this batch.
  foreign = true;
  await page.getByRole('button', { name: 'Refresh jobs', exact: true }).click();
  await expect(page.getByText('Processing could not be refreshed. Try again to read the saved state.', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: '← All processing jobs', exact: true }).click();
  await expect(page).not.toHaveURL(/batch=/);
  expect(errors).toEqual([]);
});

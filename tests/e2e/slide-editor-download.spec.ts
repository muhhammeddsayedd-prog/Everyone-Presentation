import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { P, SERIES, studio, VERSION, W } from './slide-editor-model';

// Cycle 12, download anytime: Share → Download → PDF / PowerPoint / Keynote packages the lane as it is now (measuring the
// layout first when needed), shows progress, saves a real file and explains what blocks it. Synthetic data only.
test.use({ actionTimeout: 10000 });
const lane = (name: string) => `/projects/${P}/casting/${W}/${name}`;
const FILE = '%PDF-1.7 synthetic'; const ATTEMPT = '7a7a7a7a-0000-4000-8000-000000000001';

// The stored lane 'selection' is printed Cast Shortlist since m69d (27231051); its URL and file names keep the id.
// c22: the dialog checks the lane when it opens (check_only, no version). Answered here as clear unless a test answers it
// itself, so each test's own route sees only the download rounds. Registered last, so it is asked first.
const checked = new WeakSet<Page>();
async function answerChecks(page: Page, answer: Record<string, unknown> = { state: 'measuring', checked: true }) {
  checked.add(page);
  await page.route(`**/api/v1/presentation-series/${SERIES}/packages`, route => {
    if (!route.request().postDataJSON()?.check_only) return route.fallback();
    return route.fulfill({ json: { request_id: 'synthetic-check', data: { format: 'pdf', series_id: SERIES, version_id: null, version_no: null, job_id: null, download: null, blocking: [], ...answer } } });
  });
}
async function openDownload(page: Page) {
  if (!checked.has(page)) await answerChecks(page);
  await page.getByRole('toolbar', { name: 'Project and sharing' }).getByRole('button', { name: /^Share the Cast Shortlist/ }).click();
  await page.getByRole('dialog', { name: 'Share options · Cast Shortlist' }).getByRole('button', { name: /^Download/ }).click();
  return page.getByRole('dialog', { name: 'Download · Cast Shortlist' });
}

test('PDF: the layout is measured, the version renders, and the file downloads with its project, lane and day name', async ({ page }) => {
  await studio(page, { series: true });
  const calls: string[] = []; let packages = 0; const bodies: Record<string, unknown>[] = [];
  await page.route(`**/api/v1/presentation-series/${SERIES}/packages`, async route => {
    const body = route.request().postDataJSON(); calls.push(`package:${body.format}:${Boolean(route.request().headers()['idempotency-key'])}`); packages++; bodies.push(body);
    const base = { format: body.format, series_id: SERIES, version_id: null, version_no: null, job_id: null, download: null, blocking: [], attempt_id: ATTEMPT };
    const data = packages === 1 ? { ...base, state: 'measuring', job_id: 'fit-job' } : packages === 2 ? { ...base, state: 'rendering', version_id: VERSION, version_no: 4, job_id: 'render-job' }
      : { ...base, state: 'ready', version_id: VERSION, version_no: 4, job_id: 'render-job', download: { content_url: `/api/v1/versions/${VERSION}/pdf/content`, filename: 'everyone-synthetic-summer-campaign-selection-2026-12-05.pdf' } };
    return route.fulfill({ json: { request_id: 'synthetic-download', data } });
  });
  await page.route('**/api/v1/jobs/*', route => { calls.push(`job:${route.request().url().split('/').pop()}`); return route.fulfill({ json: { request_id: 'synthetic-download', data: { id: 'job', status: 'succeeded', stage: 'done' } } }); });
  const hash = createHash('sha256').update(FILE).digest('hex');
  await page.route(`**/api/v1/versions/${VERSION}/pdf/content`, route => route.fulfill({ body: FILE, headers: { 'Content-Type': 'application/pdf', 'X-Content-SHA256': hash, 'Content-Disposition': 'attachment; filename="x.pdf"' } }));
  await page.goto(lane('selection'));
  const dialog = await openDownload(page);
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: /^PDF/ }).click();
  expect((await download).suggestedFilename()).toBe('everyone-synthetic-summer-campaign-selection-2026-12-05.pdf');
  await expect(dialog.getByRole('status')).toContainText('Downloaded everyone-synthetic-summer-campaign-selection-2026-12-05.pdf');
  expect(calls).toEqual(['package:pdf:true', 'job:fit-job', 'package:pdf:true', 'job:render-job', 'package:pdf:true']);
  // c15: later rounds carry the attempt record, and after the render started only that version is followed.
  expect(bodies).toEqual([{ format: 'pdf' }, { format: 'pdf', attempt_id: ATTEMPT }, { format: 'pdf', follow_version_id: VERSION, attempt_id: ATTEMPT }]);
  await expect(page).toHaveURL(new RegExp(`/casting/${W}/selection$`)); // no tab navigation
});

test('PowerPoint and Keynote download from the same packaged version', async ({ page }) => {
  await studio(page, { series: true });
  await page.route(`**/api/v1/presentation-series/${SERIES}/packages`, route => { const format = route.request().postDataJSON().format;
    return route.fulfill({ json: { request_id: 'synthetic-download', data: { state: 'ready', format, series_id: SERIES, version_id: VERSION, version_no: 4, job_id: 'render-job', blocking: [],
      download: { content_url: `/api/v1/versions/${VERSION}/pptx/content${format === 'keynote' ? '?variant=keynote' : ''}`, filename: `everyone-synthetic-summer-campaign-selection-2026-12-05${format === 'keynote' ? '-keynote' : ''}.pptx` } } } }); });
  const requested: string[] = [];
  await page.route(`**/api/v1/versions/${VERSION}/pptx/content**`, route => { requested.push(new URL(route.request().url()).search); return route.fulfill({ body: 'PK synthetic', headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation' } }); });
  await page.goto(lane('selection'));
  const dialog = await openDownload(page);
  let download = page.waitForEvent('download'); await dialog.getByRole('button', { name: /^PowerPoint/ }).click();
  expect((await download).suggestedFilename()).toBe('everyone-synthetic-summer-campaign-selection-2026-12-05.pptx');
  await expect(dialog.getByRole('button', { name: /^Keynote/ })).toBeEnabled();
  download = page.waitForEvent('download'); await dialog.getByRole('button', { name: /^Keynote/ }).click();
  expect((await download).suggestedFilename()).toBe('everyone-synthetic-summer-campaign-selection-2026-12-05-keynote.pptx');
  await expect(dialog.getByText('Opens in Keynote', { exact: false })).toBeVisible();
  expect(requested).toEqual(['', '?variant=keynote']);
});

test('blocked: what stops a file is listed in place; a definite failure is not "may still be running"', async ({ page }) => {
  await studio(page, { series: true }); let round = 0;
  await page.route(`**/api/v1/presentation-series/${SERIES}/packages`, route => { round++;
    if (round === 1) return route.fulfill({ json: { request_id: 'synthetic-download', data: { state: 'blocked', format: 'pdf', series_id: SERIES, version_id: null, version_no: null, job_id: null, download: null,
      blocking: [{ code: 'LAYOUT_OVERFLOW', message: '2 texts do not fit on the slides. Shorten them to download.', entity_id: null }] } } });
    return route.fulfill({ status: 503, json: { request_id: 'synthetic-download', error: { code: 'PRESENTATION_PROCESSING_UNAVAILABLE', message: 'Presentation rendering is not enabled.', retryable: false } } }); });
  await page.goto(lane('selection'));
  const dialog = await openDownload(page);
  await dialog.getByRole('button', { name: /^PDF/ }).click();
  await expect(dialog.getByText('2 texts do not fit on the slides. Shorten them to download.')).toBeVisible();
  await dialog.getByRole('button', { name: /^PDF/ }).click();
  await expect(dialog.getByText('Presentation rendering is not enabled.')).toBeVisible();
  await expect(dialog.getByText(/may still be running/u)).toHaveCount(0);
});

test('background: closing the dialog keeps the download running; the file still saves and a toast says it is ready', async ({ page }) => {
  await studio(page, { series: true });
  let release!: () => void; const rendered = new Promise<void>(resolve => { release = resolve; }); let packages = 0;
  await page.route(`**/api/v1/presentation-series/${SERIES}/packages`, route => { packages++;
    const base = { format: 'pptx', series_id: SERIES, version_id: VERSION, version_no: 4, job_id: 'render-job', blocking: [] };
    return route.fulfill({ json: { request_id: 'synthetic-download', data: packages === 1 ? { ...base, state: 'rendering', download: null }
      : { ...base, state: 'ready', download: { content_url: `/api/v1/versions/${VERSION}/pptx/content`, filename: 'everyone-synthetic-summer-campaign-selection-2026-12-05.pptx' } } } }); });
  await page.route('**/api/v1/jobs/*', async route => { await rendered; return route.fulfill({ json: { request_id: 'synthetic-download', data: { id: 'render-job', status: 'succeeded', stage: 'done' } } }); });
  await page.route(`**/api/v1/versions/${VERSION}/pptx/content`, route => route.fulfill({ body: 'PK synthetic', headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation' } }));
  await page.goto(lane('selection'));
  let dialog = await openDownload(page);
  await dialog.getByRole('button', { name: /^PowerPoint/ }).click();
  await expect(dialog.getByText('You can close this window', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('PowerPoint keeps downloading in the background', { exact: false })).toBeVisible();
  // Reopened while it runs: the tile shows it is still working and cannot be started twice.
  dialog = await openDownload(page);
  await expect(dialog.getByRole('button', { name: /^PowerPoint/ })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Close' }).click();
  const download = page.waitForEvent('download'); release();
  expect((await download).suggestedFilename()).toBe('everyone-synthetic-summer-campaign-selection-2026-12-05.pptx');
  await expect(page.getByText(/PowerPoint downloaded — everyone-synthetic-summer-campaign-selection-2026-12-05\.pptx is in your browser's downloads\./u)).toBeVisible();
  expect(packages).toBe(2);
});

test('a job the rendering service never starts is reported plainly instead of spinning forever', async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install();
  await studio(page, { series: true });
  await page.route(`**/api/v1/presentation-series/${SERIES}/packages`, route => route.fulfill({ json: { request_id: 'synthetic-download',
    data: { state: 'measuring', format: 'pdf', series_id: SERIES, version_id: null, version_no: null, job_id: 'fit-job', download: null, blocking: [] } } }));
  await page.route('**/api/v1/jobs/*', route => route.fulfill({ json: { request_id: 'synthetic-download', data: { id: 'fit-job', status: 'queued', stage: 'measure_review_fit' } } }));
  await page.goto(lane('selection'));
  const dialog = await openDownload(page);
  await dialog.getByRole('button', { name: /^PDF/ }).click();
  await expect(dialog.getByRole('status')).toContainText('Checking the layout');
  for (let n = 0; n < 4; n++) await page.clock.runFor(8_000);
  await expect(dialog.getByRole('status')).toContainText('Waiting for the rendering service to start');
  // c15: three minutes for a job nobody has claimed (a busy lane can take more than 90 s to start one).
  await page.clock.runFor(100_000);
  await expect(dialog.getByRole('status')).not.toContainText('The rendering service has not started this download');
  await page.clock.runFor(60_000);
  await expect(dialog.getByRole('status')).toContainText('The rendering service has not started this download');
  await expect(dialog.getByRole('button', { name: /^PDF/ })).toBeEnabled();
});

test('c15: a ready PDF downloads straight from its signed Storage link, checked against its hash; a bad link falls back to the app', async ({ page }) => {
  await studio(page, { series: true });
  const hash = createHash('sha256').update(FILE).digest('hex'); let storage = 0; let app = 0; let broken = false;
  await page.route(`**/api/v1/presentation-series/${SERIES}/packages`, route => route.fulfill({ json: { request_id: 'synthetic-download', data: { state: 'ready', format: 'pdf', series_id: SERIES,
    version_id: VERSION, version_no: 4, job_id: null, blocking: [], attempt_id: ATTEMPT, download: { content_url: `/api/v1/versions/${VERSION}/pdf/content`, filename: 'everyone-synthetic-summer-campaign-selection-2026-12-05.pdf',
      download_url: 'https://storage.synthetic.invalid/storage/v1/object/sign/eps-presentation-outputs/x.pdf?token=t', sha256: hash, size_bytes: FILE.length } } } }));
  await page.route('https://storage.synthetic.invalid/**', route => { storage++; return broken ? route.abort() : route.fulfill({ body: FILE, headers: { 'Content-Type': 'application/pdf', 'Access-Control-Allow-Origin': '*' } }); });
  await page.route(`**/api/v1/versions/${VERSION}/pdf/content`, route => { app++; return route.fulfill({ body: FILE, headers: { 'Content-Type': 'application/pdf', 'X-Content-SHA256': hash } }); });
  await page.goto(lane('selection'));
  let dialog = await openDownload(page);
  let download = page.waitForEvent('download'); await dialog.getByRole('button', { name: /^PDF/ }).click();
  expect((await download).suggestedFilename()).toBe('everyone-synthetic-summer-campaign-selection-2026-12-05.pdf');
  expect({ storage, app }).toEqual({ storage: 1, app: 0 });
  await dialog.getByRole('button', { name: /^(Done|Close)$/ }).click();
  broken = true; dialog = await openDownload(page);
  download = page.waitForEvent('download'); await dialog.getByRole('button', { name: /^PDF/ }).click();
  expect((await download).suggestedFilename()).toBe('everyone-synthetic-summer-campaign-selection-2026-12-05.pdf');
  expect({ storage, app }).toEqual({ storage: 2, app: 1 });
});

test('c22: opening the dialog shows which texts do not fit before a format is chosen; no version is made', async ({ page }) => {
  await studio(page, { series: true });
  const blocking = [{ code: 'LAYOUT_OVERFLOW', entity_id: null, message: '2 texts do not fit on the slides. Shorten them to download.' },
    { code: 'LAYOUT_OVERFLOW', entity_id: 'a-1', message: 'Mother · Sara Adel: Name under the portrait is too long (about 30 px over).' },
    { code: 'LAYOUT_OVERFLOW', entity_id: null, message: 'Cover: Cover title is too long (about 3 px over).' }];
  const bodies: Record<string, unknown>[] = [];
  await answerChecks(page, { state: 'blocked', blocking });
  await page.route(`**/api/v1/presentation-series/${SERIES}/packages`, route => { bodies.push(route.request().postDataJSON()); return route.fallback(); });
  await page.goto(lane('selection'));
  const dialog = await openDownload(page);
  await expect(dialog.getByText('Fix these first, then download:')).toBeVisible();
  for (const item of blocking) await expect(dialog.getByText(item.message)).toBeVisible();
  // Development React runs the opening effect twice (the first is aborted); every request is a check, none a download.
  expect(bodies.length).toBeGreaterThan(0); expect(bodies.every(body => JSON.stringify(body) === JSON.stringify({ format: 'pdf', check_only: true }))).toBe(true);
});

test('c22: a layout check stopped by an edit (waiting_for_input) is measured again, not waited on for minutes', async ({ page }) => {
  await studio(page, { series: true });
  let round = 0; const jobs: string[] = [];
  const base = { format: 'pptx', series_id: SERIES, version_id: null, version_no: null, download: null, blocking: [], attempt_id: ATTEMPT };
  await page.route(`**/api/v1/presentation-series/${SERIES}/packages`, route => { round++;
    const data = round === 1 ? { ...base, state: 'measuring', job_id: 'fit-old' } : round === 2 ? { ...base, state: 'measuring', job_id: 'fit-new' }
      : { ...base, state: 'ready', version_id: VERSION, version_no: 5, job_id: null, download: { content_url: `/api/v1/versions/${VERSION}/pptx/content`, filename: 'everyone-synthetic-summer-campaign-selection-2026-12-05.pptx' } };
    return route.fulfill({ json: { request_id: 'synthetic-download', data } }); });
  await page.route('**/api/v1/jobs/*', route => { const id = route.request().url().split('/').pop()!; jobs.push(id);
    return route.fulfill({ json: { request_id: 'synthetic-download', data: id === 'fit-old' ? { id, status: 'waiting_for_input', attempt: 1, error_code: 'INPUT_CHANGED' } : { id, status: 'succeeded', attempt: 1 } } }); });
  await page.route(`**/api/v1/versions/${VERSION}/pptx/content`, route => route.fulfill({ body: 'PK synthetic', headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation' } }));
  await page.goto(lane('selection'));
  const dialog = await openDownload(page);
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: /^PowerPoint/ }).click();
  expect((await download).suggestedFilename()).toBe('everyone-synthetic-summer-campaign-selection-2026-12-05.pptx');
  expect(jobs).toEqual(['fit-old', 'fit-new']); expect(round).toBe(3);
});

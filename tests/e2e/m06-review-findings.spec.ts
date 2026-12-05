import { expect, test, type Page, type Request } from '@playwright/test';
import { presentationFixture, presentationId } from '../fixtures/presentation';
import { liveLegacy } from '../fixtures/guest-live';

// Cycle 12: a review link shows the lane live (snapshots), so the old "Open version N" offer is gone. What these
// findings still guard: an unconfirmed PDF request locks navigation and unload; a delayed older update can never
// replace a newer snapshot; the same snapshot never swaps its frozen slides; a cancelled export stays terminal.
const sessionId = presentationId(950), nextId = presentationId(951), exportId = presentationId(952);
const snapshot = presentationFixture({ frames: 0 });
const external = (number = 1) => liveLegacy({ snapshot: number === 1 ? snapshot.version_id : nextId });
function access() { return { expires_at: '2026-11-29T00:00:00Z', series_id: snapshot.series_id, version_id: snapshot.version_id, download_enabled: true, display_name: null, guest_session_id: sessionId }; }
function queued() { return { id: exportId, version_id: snapshot.version_id, review_link_id: presentationId(953), template_version: '1.1.0', export_revision: 1,
  status: 'queued', pdf_asset_id: null, job_id: presentationId(954), created_at: snapshot.created_at, ready_at: null, failure_code: null }; }
function deferred() { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve; }); return { promise, release }; }
async function beforeUnloadPrevented(page: Page) {
  return page.evaluate(() => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; });
}
async function allSlideButtonsDisabled(page: Page) { return page.getByRole('navigation', { name: 'Shared presentation slides', exact: true }).getByRole('button').evaluateAll(buttons => buttons.length > 0 && buttons.every(button => (button as HTMLButtonElement).disabled)); }
const entry = `/r/${Buffer.alloc(32, 23).toString('base64url')}`;
const sessionRoute = (path: string) => path.endsWith('/review/open') || path.endsWith('/review/session') || path.endsWith('/review/reviewer');
const settle = (page: Page) => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

test('PDF busy and uncertain intent locks slide and unload navigation until the same request is acknowledged', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const first = deferred(); const attempts: { key: string | undefined; path: string; body: string | null }[] = []; let newer = false, allocations = 0;
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-pdf-navigation', data } });
    if (sessionRoute(path)) return ok(access());
    if (path.endsWith('/review/live')) return ok(external(newer ? 2 : 1));
    if (path.endsWith('/pdf-exports') && request.method() === 'POST') {
      attempts.push({ key: request.headers()['idempotency-key'], path, body: request.postData() });
      if (attempts.length === 1) { allocations++; await first.promise; return route.fulfill({ status: 503, json: { error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Synthetic lost PDF acknowledgement' } } }); }
      if (attempts.length === 2) return route.fulfill({ status: 403, json: { error: { code: 'ACCESS_DENIED', message: 'Synthetic temporary PDF denial' } } });
      return ok({ export: queued(), job_id: presentationId(954), cached: false });
    }
    if (path === `/api/v1/review/pdf-exports/${exportId}`) return ok(queued());
    return route.fulfill({ status: 404, json: { error: { code: 'RESOURCE_NOT_FOUND', message: 'Synthetic unavailable route' } } });
  });
  try {
    await page.goto(entry); await expect(page.getByText('Slide 1 of 3', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Prepare PDF', exact: true }).click(); await expect.poll(() => attempts.length).toBe(1);
    await expect.soft.poll(() => allSlideButtonsDisabled(page)).toBe(true);
    await expect.soft.poll(() => beforeUnloadPrevented(page)).toBe(true);
    first.release(); await expect(page.getByRole('button', { name: 'Confirm PDF request', exact: true })).toBeVisible();
    // A live update while the request is unconfirmed waits: the shown snapshot does not change underneath it.
    newer = true; await page.getByRole('button', { name: 'Check for updates', exact: true }).click(); await settle(page);
    await expect(page.getByText('Updated just now', { exact: true })).toHaveCount(0);
    await expect.soft.poll(() => allSlideButtonsDisabled(page)).toBe(true);
    await expect.soft.poll(() => beforeUnloadPrevented(page)).toBe(true);
    await page.getByRole('button', { name: 'Confirm PDF request', exact: true }).click(); await expect(page.getByText(/Synthetic temporary PDF denial/u)).toBeVisible();
    await expect.soft.poll(() => allSlideButtonsDisabled(page)).toBe(true);
    await page.getByRole('button', { name: 'Confirm PDF request', exact: true }).click();
    await expect(page.getByText('Preparing this version’s PDF. You can continue reviewing.', { exact: true })).toBeVisible();
    await expect.poll(() => allSlideButtonsDisabled(page)).toBe(false); await expect.poll(() => beforeUnloadPrevented(page)).toBe(false);
    // The waiting update is applied once the request is acknowledged.
    await expect(page.getByText('Updated just now', { exact: true })).toBeVisible();
    expect(attempts).toHaveLength(3); expect(attempts[0]).toEqual(attempts[1]); expect(attempts[0]).toEqual(attempts[2]); expect(allocations).toBe(1);
    await page.getByRole('button', { name: 'Next slide', exact: true }).click(); await expect(page.getByRole('status').filter({ hasText: /^Slide 2 of /u })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally { first.release(); }
});

test('a delayed older update response cannot replace a newer snapshot', async ({ page }) => {
  const old = deferred(); let holdNext = false, newer = false; let delayedRequest: Request | null = null;
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-update-order', data } });
    if (sessionRoute(path)) return ok(access());
    if (path.endsWith('/review/live')) {
      if (holdNext) { holdNext = false; delayedRequest = request; await old.promise; return ok(external(1)); }
      return ok(external(newer ? 2 : 1));
    }
    return route.fulfill({ status: 404, json: { error: { code: 'RESOURCE_NOT_FOUND', message: 'Synthetic unavailable route' } } });
  });
  try {
    await page.goto(entry); await expect(page.getByText('Slide 1 of 3', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Next slide', exact: true }).click();
    holdNext = true; await page.getByRole('button', { name: 'Check for updates', exact: true }).click(); await expect.poll(() => delayedRequest !== null).toBe(true);
    newer = true;
    await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
    await expect(page.getByText('Updated just now', { exact: true })).toBeVisible();
    await expect(page.getByText('Slide 2 of 3', { exact: true })).toBeVisible(); // same person kept
    const response = page.waitForResponse(value => value.request() === delayedRequest); old.release(); await (await response).finished(); await settle(page);
    // Act on the shown person: the write goes to the newer snapshot, so the old response was not adopted.
    const reaction = page.waitForRequest(value => value.url().endsWith('/reaction'));
    await page.route('**/reaction', route => route.fulfill({ json: { request_id: 'x', data: { person_key: external().slides[1].person_key, my_reaction: 'like', likes: 1, dislikes: 0, comment_count: 0, availability: null } } }));
    await page.evaluate(() => localStorage.setItem('eps-review-label', JSON.stringify({ display_name: 'Synthetic Reviewer', company: '' })));
    await page.route('**/review/identity', route => route.fulfill({ json: { request_id: 'x', data: { ...access(), display_name: 'Synthetic Reviewer' } } }));
    await page.getByRole('button', { name: 'Like Synthetic Candidate', exact: true }).click();
    expect(new URL((await reaction).url()).pathname).toContain(`/snapshots/${nextId}/`);
  } finally { old.release(); }
});

test('checking the same snapshot identity never swaps already viewed frozen content', async ({ page }) => {
  let changed = false;
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-fixed-content', data } });
    if (sessionRoute(path)) return ok(access());
    if (path.endsWith('/review/live')) {
      const value = structuredClone(external());
      if (changed) {
        value.cover.project_name = 'Unexpected mutable project'; value.title = value.cover.title = 'Unexpected mutable title';
        if (value.slides[1].fields) value.slides[1].fields.name_or_id = 'Unexpected mutable candidate';
      }
      return route.fulfill({ headers: { 'X-Synthetic-Frozen-Check': changed ? 'changed' : 'original' }, json: { request_id: 'synthetic-fixed-content', data: value } });
    }
    return route.fulfill({ status: 404, json: { error: { code: 'RESOURCE_NOT_FOUND', message: 'Synthetic unavailable route' } } });
  });
  await page.goto(entry); await expect(page.getByRole('heading', { level: 1, name: snapshot.cover.project_name, exact: true })).toBeVisible();
  changed = true; const response = page.waitForResponse(value => value.headers()['x-synthetic-frozen-check'] === 'changed');
  await page.getByRole('button', { name: 'Check for updates', exact: true }).click(); await (await response).finished(); await settle(page);
  await expect(page.getByRole('heading', { level: 1, name: snapshot.cover.project_name, exact: true })).toBeVisible();
  await expect(page.getByText('Unexpected mutable title', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Updated just now', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Next slide', exact: true }).click(); await expect(page.locator('.saved-casting-fields').getByText('Synthetic Candidate', { exact: true })).toBeVisible();
  await expect(page.getByText('Unexpected mutable candidate', { exact: true })).toHaveCount(0);
});

test('a cancelled export is terminal and offers no failed-job retry action', async ({ page }) => {
  let prepares = 0;
  await page.route('**/api/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-cancelled-export', data } });
    if (sessionRoute(path)) return ok(access());
    if (path.endsWith('/review/live')) return ok(external());
    if (path.endsWith('/pdf-exports') && request.method() === 'POST') { prepares++; return ok({ export: queued(), job_id: presentationId(954), cached: false }); }
    if (path === `/api/v1/review/pdf-exports/${exportId}`) return ok({ ...queued(), status: 'failed', failure_code: 'JOB_CANCELLED' });
    return route.fulfill({ status: 404, json: { error: { code: 'RESOURCE_NOT_FOUND', message: 'Synthetic unavailable route' } } });
  });
  await page.goto(entry); await expect(page.getByText('Slide 1 of 3', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Prepare PDF', exact: true }).click();
  await expect(page.getByText(/PDF preparation (?:was )?cancelled/iu)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry PDF preparation', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Prepare PDF', exact: true })).toHaveCount(0);
  expect(prepares).toBe(1); await expect.poll(() => allSlideButtonsDisabled(page)).toBe(false); await expect.poll(() => beforeUnloadPrevented(page)).toBe(false);
});

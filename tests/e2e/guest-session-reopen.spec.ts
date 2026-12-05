import { expect, test } from '@playwright/test';
import { presentationFixture } from '../fixtures/presentation';

/** m42: an ended guest session is replaced by reopening the tab's link; only a dead link shows "no longer available". */
const first = '00000000-0000-4000-8000-000000000a01', second = '00000000-0000-4000-8000-000000000a02';
const token = 'b'.repeat(43);

async function mock(page: import('@playwright/test').Page, state: { sessions: Set<string>; linkLive: boolean; opens: number; named?: boolean }) {
  const snapshot = presentationFixture({ frames: 0 });
  const external = { id: snapshot.version_id, series_id: snapshot.series_id, version_no: 1, title: snapshot.cover.title, cover: snapshot.cover, output_type: 'selection',
    template_version: '1.1.0', template_content_hash: snapshot.template.content_sha256, status: 'ready', slides: snapshot.slides, created_at: snapshot.created_at, download_enabled: false };
  const access = (id: string) => ({ expires_at: '2026-12-31T00:00:00Z', series_id: snapshot.series_id, version_id: snapshot.version_id, download_enabled: false, display_name: state.named ? 'Synthetic Reviewer' : null, guest_session_id: id });
  const gone = () => ({ status: 404, json: { error: { code: 'REVIEW_UNAVAILABLE', message: 'Review access is unavailable.' } } });
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname, context = request.headers()['x-review-context'] ?? '';
    const ok = (data: unknown) => route.fulfill({ json: { data, request_id: 'synthetic-reopen' } });
    if (path === '/api/v1/review/open') {
      expect(request.headers()['x-review-token']).toBe(token);
      if (!state.linkLive) return route.fulfill(gone());
      const id = state.opens++ === 0 ? first : second; state.sessions.add(id); return ok(access(id));
    }
    if (path === '/api/v1/review/reopen') {
      // The page never holds the link token: reopening is keyed by the ended session only.
      expect(request.headers()['x-review-token']).toBeUndefined(); expect(request.method()).toBe('POST');
      if (!state.linkLive) return route.fulfill(gone());
      const id = state.opens++ === 0 ? first : second; state.sessions.add(id); return ok(access(id));
    }
    if (path === '/api/v1/review/session') return state.sessions.has(context) ? ok(access(context)) : route.fulfill(gone());
    if ((path === '/api/v1/review/presentation' || path === '/api/v1/review/live')) return state.sessions.has(context) ? ok(external) : route.fulfill(gone());
    if (path === '/api/v1/review/identity') { state.named = true; return ok(access(context)); }
    if (path.endsWith('/feedback')) return ok({ version_id: snapshot.version_id, comments: [], preferences: [], page: { next_cursor: null } });
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable' } } });
  });
}

test('reload after the session ended reopens the same link quietly', async ({ page }) => {
  const state = { sessions: new Set<string>(), linkLive: true, opens: 0 };
  await mock(page, state);
  await page.goto(`/r/${token}`);
  await expect(page).toHaveURL(new RegExp(`/r/review\\?session=${first}`));
  await expect(page.getByText('Slide 1 of', { exact: false }).first()).toBeVisible();
  state.sessions.delete(first); // the session ends (idle tab, hours later)
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/r/review\\?session=${second}`));
  await expect(page.getByText('Slide 1 of', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('This review link is no longer available.')).toHaveCount(0);
  expect(state.opens).toBe(2);
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('eps-review-entry')))).toEqual([]);
});

test('a revoked link still ends access: reopening fails and the guest sees the ended state', async ({ page }) => {
  const state = { sessions: new Set<string>(), linkLive: true, opens: 0 };
  await mock(page, state);
  await page.goto(`/r/${token}`);
  await expect(page).toHaveURL(new RegExp(`/r/review\\?session=${first}`));
  state.sessions.clear(); state.linkLive = false; // revoke: sessions and the link die together
  await page.reload();
  await expect(page.getByText('This review link is no longer available.')).toBeVisible();
});

test('an unsent comment survives a reload that reopens the session', async ({ page }) => {
  const state = { sessions: new Set<string>(), linkLive: true, opens: 0, named: true };
  await mock(page, state);
  await page.goto(`/r/${token}`);
  await page.getByRole('button', { name: /Slide 2:/ }).click();
  await page.getByRole('button', { name: 'Add feedback', exact: true }).click();
  await page.getByRole('textbox', { name: 'Comment', exact: true }).fill('Synthetic unsent thought.');
  state.sessions.delete(first);
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/r/review\\?session=${second}`));
  await page.getByRole('button', { name: /Slide 2:/ }).click();
  await expect(page.getByRole('textbox', { name: 'Comment', exact: true })).toHaveValue('Synthetic unsent thought.');
});

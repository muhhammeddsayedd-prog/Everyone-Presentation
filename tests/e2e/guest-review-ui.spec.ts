import { expect, test } from '@playwright/test';
import { presentationId } from '../fixtures/presentation';
import { liveLegacy, personKey } from '../fixtures/guest-live';
import { guestMock, routeGuest } from './guest-live-mock';

test('guest opens without internal sign-in, names themselves at the first action, and feedback goes to the snapshot shown', async ({ page }) => {
  const first = liveLegacy(), next = presentationId(902);
  const state = guestMock(first, '00000000-0000-4000-8000-000000000901'); await routeGuest(page, state);
  await page.goto(`/r/${'a'.repeat(43)}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Synthetic Project', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/r/review\\?session=${state.session}`));
  await page.getByRole('button', { name: 'Next slide', exact: true }).click();
  await page.getByRole('button', { name: 'Like Synthetic Candidate', exact: true }).click();
  await expect(page.getByLabel('Your name', { exact: true })).toBeVisible();
  await page.getByLabel('Your name', { exact: true }).fill('Synthetic Reviewer');
  await page.getByRole('button', { name: 'Continue to feedback', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Like Synthetic Candidate', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(state.writes.find(write => write.path.endsWith('/reaction'))).toMatchObject({ path: `/api/v1/review/snapshots/${first.snapshot_id}/people/${personKey(1)}/reaction`, body: { value: 'like' }, context: state.session });
  await page.getByRole('button', { name: 'Comments on Synthetic Candidate', exact: true }).click();
  await page.getByRole('textbox', { name: 'Comment', exact: true }).fill('Synthetic live feedback.');
  // The producer edits meanwhile: the live link moves to a new snapshot, the guest stays on the person and keeps the draft.
  state.live = liveLegacy({ snapshot: next, people: state.live!.people });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByText('Updated just now', { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Comment', exact: true })).toHaveValue('Synthetic live feedback.');
  await page.getByRole('button', { name: 'Post comment', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Synthetic Candidate' }).getByText('Synthetic live feedback.', { exact: true })).toBeVisible();
  expect(state.writes.filter(write => write.path.endsWith('/comments'))).toEqual([expect.objectContaining({ path: `/api/v1/review/snapshots/${next}/people/${personKey(1)}/comments`,
    body: { body: 'Synthetic live feedback.' }, context: state.session })]);
  await page.keyboard.press('Escape');
  await expect(page.getByText('Slide 2 of 3', { exact: true })).toBeVisible();
});

test('invalid guest link is neutral and mobile Preparing requires no identity', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let ready = false;
  await page.route('**/api/v1/review/**', route => {
    if (!ready) return route.fulfill({ status: 404, json: { error: { code: 'REVIEW_UNAVAILABLE', message: 'Unavailable' } } });
    const data = /\/(presentation|live)$/u.test(new URL(route.request().url()).pathname) ? null : {
      expires_at: '2026-11-29T00:00:00Z', series_id: '00000000-0000-4000-8000-000000000910', version_id: null,
      download_enabled: true, display_name: null, guest_session_id: '00000000-0000-4000-8000-000000000911' };
    return route.fulfill({ json: { data, request_id: 'synthetic-preparing' } });
  });
  await page.goto(`/r/${'b'.repeat(43)}`);
  await expect(page.getByRole('heading', { name: 'This review link is no longer available.', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Synthetic Project/ })).toHaveCount(0);
  ready = true;
  await page.goto(`/r/${'c'.repeat(43)}`);
  await expect(page.getByRole('heading', { name: 'Your presentation is being prepared', exact: true })).toBeVisible();
  await expect(page.getByLabel('Your name', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

import { expect, test, type Page } from '@playwright/test';
import { liveLegacy } from '../fixtures/guest-live';
import { guestMock, routeGuest } from './guest-live-mock';

// Synthetic HTTP/DOM checks for the guest's reactions on a person (Like / Dislike, cycle 12; they replace the
// Preferred / Maybe / Not preferred radio group) and the unsent-comment guard. Token handling is in guest-review-ui.
async function guest(page: Page, options: { failFirstSave?: boolean } = {}) {
  const state = guestMock(liveLegacy(), '00000000-0000-4000-8000-000000000951'); state.displayName = 'Synthetic Reviewer';
  let failNext = options.failFirstSave ?? false; const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  state.before = route => {
    if (!failNext || !route.request().url().endsWith('/reaction')) return false;
    failNext = false; state.writes.push({ method: 'PUT', path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() });
    void route.fulfill({ status: 409, json: { request_id: 'synthetic-guest-reaction', error: { code: 'STALE_RESOURCE_VERSION', message: 'Synthetic conflict: this changed, reload and try again.', details: {}, retryable: false } } });
    return true;
  };
  await routeGuest(page, state);
  await page.goto(`/r/${'p'.repeat(43)}`);
  await page.getByRole('button', { name: 'Next slide', exact: true }).click();
  return { state, errors, values: () => state.writes.filter(write => write.path.endsWith('/reaction')).map(write => (write.body as { value: unknown }).value) };
}

test('reactions save by keyboard, are exclusive, show the saved choice and can be cleared', async ({ page }) => {
  const model = await guest(page);
  const like = page.getByRole('button', { name: 'Like Synthetic Candidate', exact: true }), dislike = page.getByRole('button', { name: 'Dislike Synthetic Candidate', exact: true });
  await expect(like).toHaveAttribute('aria-pressed', 'false'); await expect(dislike).toHaveAttribute('aria-pressed', 'false');
  await like.focus(); await page.keyboard.press('Space');
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  await dislike.focus(); await page.keyboard.press('Enter');
  await expect(dislike).toHaveAttribute('aria-pressed', 'true'); await expect(like).toHaveAttribute('aria-pressed', 'false');
  await dislike.click();
  await expect(dislike).toHaveAttribute('aria-pressed', 'false');
  expect(model.values()).toEqual(['like', 'dislike', null]);
  expect(model.errors).toEqual([]);
});

test('a refused reaction leaves the saved state unchanged and can be chosen again', async ({ page }) => {
  const model = await guest(page, { failFirstSave: true });
  const like = page.getByRole('button', { name: 'Like Synthetic Candidate', exact: true });
  await like.click();
  await expect(page.getByRole('alert').filter({ hasText: /changed|reload|conflict/i })).toBeVisible();
  await expect(like).toHaveAttribute('aria-pressed', 'false');
  await like.click();
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  expect(model.values()).toEqual(['like', 'like']);
  expect(model.errors).toEqual([]);
});

test('changing slide with an unsent comment keeps it for that person (no discard prompt)', async ({ page }) => {
  const model = await guest(page);
  await page.getByRole('button', { name: 'Comments on Synthetic Candidate', exact: true }).click();
  await page.getByRole('textbox', { name: 'Comment', exact: true }).fill('Unsent synthetic note.');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Next slide', exact: true }).click();
  await expect(page.getByText(/Slide 3 of/)).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Previous slide', exact: true }).click();
  await page.getByRole('button', { name: 'Comments on Synthetic Candidate', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Comment', exact: true })).toHaveValue('Unsent synthetic note.');
  expect(model.errors).toEqual([]);
});

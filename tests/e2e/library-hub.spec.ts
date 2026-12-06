import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Synthetic browser acceptance for the Library hub (owner 2026-12-06): Cast Library is live; the others are planned.
async function mock(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-library', data } });
    if (url.pathname === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-library-producer', name: 'Synthetic Producer', capabilities: ['projects.read', 'cast.read'], upload_purposes: [] }, actors: [] });
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable.' } } });
  });
  return errors;
}

test('the Library hub opens the Cast Library and shows planned libraries greyed out', async ({ page }) => {
  const errors = await mock(page);
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible();
  const list = page.getByRole('list', { name: 'Libraries' });
  await expect(list.getByRole('listitem')).toHaveCount(5);
  // Only the live library is a link; planned ones are not reachable.
  await expect(list.getByRole('link')).toHaveCount(1);
  for (const name of ['Wardrobe', 'Locations', 'Props', 'Crew']) {
    const card = list.getByRole('listitem').filter({ hasText: name });
    await expect(card).toHaveAttribute('data-state', 'planned');
    await expect(card.getByText('Planned')).toBeVisible();
  }
  const audit = await new AxeBuilder({ page }).include('.library-hub').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(audit.violations).toEqual([]);
  await list.getByRole('link', { name: /Cast Library/u }).click();
  await expect(page).toHaveURL(/\/library\/cast$/u);
  await expect(page.getByRole('link', { name: 'Library', exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('on a phone the hub stacks without page overflow', async ({ page }) => {
  const errors = await mock(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/library');
  await expect(page.getByRole('list', { name: 'Libraries' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  expect(errors).toEqual([]);
});

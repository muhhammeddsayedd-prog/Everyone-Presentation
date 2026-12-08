import { expect, test, type Page } from '@playwright/test';
import { P, studio, W } from './slide-editor-model';

// Synthetic acceptance for the workspace tutorial (cycle 12): first visit starts it once the slides are on screen,
// each step rings its landmark, Done records it, Skip/Escape does not, and Help replays it.
test.use({ actionTimeout: 10000 });
const lane = `/projects/${P}/casting/${W}/shortlist`;

async function progress(page: Page, tours: Record<string, string> = {}) {
  const patches: Record<string, unknown>[] = [];
  let value: Record<string, unknown> = { is_new: false, welcome_completed_at: '2026-12-01T00:00:00.000Z', checklist_dismissed_at: null, tours, dismissed_tips: [], row_version: 1, updated_at: '2026-12-01T00:00:00.000Z' };
  await page.route('**/api/v1/me/onboarding', async route => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>; patches.push(body);
      value = { ...value, row_version: Number(value.row_version) + 1, tours: { ...(value.tours as object), ...Object.fromEntries(((body.complete_tours as string[]) ?? []).map(tour => [tour, '2026-12-03T10:00:00.000Z'])) } };
    }
    return route.fulfill({ json: { request_id: 'synthetic-tour', data: value } });
  });
  return patches;
}

test('the workspace tutorial starts on the first visit, rings each landmark, and Done records it once', async ({ page }) => {
  const model = await studio(page); const patches = await progress(page);
  await page.goto(lane);
  const card = page.getByRole('dialog', { name: 'This is your presentation' });
  await expect(card).toBeVisible({ timeout: 15000 });
  await expect(card.getByText('The casting workspace · 1 of 6')).toBeVisible();
  await card.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('dialog', { name: 'Project settings' })).toBeVisible();
  await expect(page.locator('.tour-spot')).toBeVisible();
  // The ring settles around the Project settings button (it follows the landmark while the bar finishes laying out).
  await expect.poll(async () => {
    const tools = await page.getByRole('button', { name: 'Project settings' }).boundingBox(); const spot = await page.locator('.tour-spot').boundingBox();
    return Boolean(spot && tools && spot.x <= tools.x && spot.y <= tools.y && spot.x + spot.width >= tools.x + tools.width && spot.y + spot.height >= tools.y + tools.height);
  }).toBe(true);
  // The lanes step reads Selection · Shortlist · Final since m69d (27231051).
  for (const title of ['Selection · Shortlist · Final', 'Edit on the slide', 'Every slide, in print order']) {
    await page.getByRole('dialog').getByRole('button', { name: 'Next' }).click();
    await expect(page.getByRole('dialog', { name: title })).toBeVisible();
  }
  await page.getByRole('dialog').getByRole('button', { name: 'Next' }).click();
  const last = page.getByRole('dialog', { name: 'Download and share' });
  await last.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => patches).toEqual([{ row_version: 1, complete_tours: ['workspace'] }]);
  await page.reload();
  await expect(page.getByRole('toolbar', { name: 'Project and sharing' })).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(model.errors).toEqual([]);
});

test('Escape skips without recording; Help replays the tutorial on demand', async ({ page }) => {
  await studio(page); const patches = await progress(page);
  await page.goto(lane);
  await expect(page.getByRole('dialog', { name: 'This is your presentation' })).toBeVisible({ timeout: 15000 });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(patches).toEqual([]);
  await page.getByRole('button', { name: 'Help and guides' }).click();
  await page.getByRole('menuitem', { name: /Sharing for review/u }).click();
  await expect(page.getByRole('dialog', { name: 'Create a guest link' })).toBeVisible();
  await expect(page.locator('.tour-spot')).toBeVisible();
});

test('a user who finished the tutorial is not interrupted', async ({ page }) => {
  await studio(page); await progress(page, { workspace: '2026-12-02T00:00:00.000Z' });
  await page.goto(lane);
  await expect(page.getByRole('toolbar', { name: 'Project and sharing' })).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

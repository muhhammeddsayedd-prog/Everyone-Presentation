import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { P, R2, R3, S2, S3, S4, studio, W } from './slide-editor-model';

// Work package E, item 20: Delete for one slide, several slides and a copy (slide group), with a confirmation that
// counts what goes, a question when a role loses its last slide, and a 10-second Undo that survives a reload.
// Synthetic data only.
test.use({ actionTimeout: 10000 });
const url = `/projects/${P}/casting/${W}/shortlist`;
const rail = (page: Page) => page.getByRole('navigation', { name: 'Slides' });
const thumb = (page: Page, name: RegExp) => rail(page).getByRole('button', { name }).first();
const ctrl = process.platform === 'darwin' ? 'Meta' : 'Control';
const serious = async (page: Page) => (await new AxeBuilder({ page }).include('.modal').analyze()).violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''));

test('one slide: the confirmation counts the slide and its casting choices; Undo in the toast brings it back', async ({ page }) => {
  const model = await studio(page, { slides: true }); await page.goto(url);
  await thumb(page, /Kid 2/).click({ button: 'right' });
  await page.getByRole('button', { name: 'Delete slide…' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete this slide?' });
  await expect(dialog).toContainText('This removes 0 casting choices from this slide. People stay in the cast library.');
  await expect(dialog.getByRole('radio')).toHaveCount(0);
  expect(await serious(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Delete slide' }).click();
  await expect.poll(() => model.writes.find(item => item.path === `/api/v1/roles/${R2}/slots/resize`)?.body).toMatchObject({ retire_slot_ids: [S4] });
  await expect(thumb(page, /Kid 2/)).toHaveCount(0);
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => model.writes.some(item => item.method === 'POST' && /\/retirements\/[^/]+\/undo$/u.test(item.path))).toBe(true);
  await expect(thumb(page, /Kid 2/)).toBeVisible();
  expect(model.errors).toEqual([]);
});

test('slides of two roles: Mother loses its last slide, so the person chooses; deleting the role too can be undone after a reload', async ({ page }) => {
  const model = await studio(page, { slides: true }); await page.goto(url);
  await thumb(page, /Kid 1/).click();
  await thumb(page, /Mother/).click({ modifiers: [ctrl] });
  await page.getByRole('toolbar', { name: '2 slides' }).getByRole('button', { name: 'Delete 2 slides…' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete 2 slides?' });
  await expect(dialog.getByRole('group', { name: 'This is the last slide of Mother.' })).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'Delete the role too' })).toBeChecked();
  // Keeping the role keeps Mother's slide: only Kid 1 goes.
  await dialog.getByRole('radio', { name: 'Keep the role and its first slide' }).check();
  await expect(dialog).toContainText('from this slide');
  await dialog.getByRole('radio', { name: 'Delete the role too' }).check();
  await expect(dialog).toContainText('from these 2 slides');
  await dialog.getByRole('button', { name: 'Delete 2 slides' }).click();
  await expect.poll(() => model.writes.some(item => item.path === `/api/v1/roles/${R3}/archive`)).toBe(true);
  expect(model.writes.find(item => item.path === `/api/v1/roles/${R2}/slots/resize`)?.body).toMatchObject({ retire_slot_ids: [S2] });
  await expect(thumb(page, /Mother/)).toHaveCount(0);

  // Reload within ten seconds: the Undo is offered again and restores both roles' slides (newest first).
  await page.reload();
  const toast = page.locator('.toast', { hasText: 'you can still undo this' });
  await expect(toast).toBeVisible();
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(thumb(page, /Mother/)).toBeVisible(); await expect(thumb(page, /Kid 1/)).toBeVisible();
  expect(model.writes.filter(item => /\/retirements\/[^/]+\/undo$/u.test(item.path))).toHaveLength(2);
  expect(model.errors).toEqual([]);
});

test('a copy offers Ungroup or Delete group and slides', async ({ page }) => {
  const model = await studio(page, { slides: true }); await page.goto(url);
  await thumb(page, /Kid 2/).click();
  await thumb(page, /Mother/).click({ modifiers: [ctrl] });
  await page.getByRole('toolbar', { name: '2 slides' }).getByRole('button', { name: 'Group 2 slides into a copy' }).click();
  await expect(thumb(page, /Copy 1/)).toBeVisible();
  await thumb(page, /Copy 1/).click({ button: 'right' });
  await page.getByRole('button', { name: 'Delete Copy 1…' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete Copy 1?' });
  await expect(dialog.getByRole('button', { name: 'Ungroup' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete group and slides' }).click();
  await expect.poll(() => model.writes.some(item => item.path === `/api/v1/roles/${R3}/archive`)).toBe(true);
  expect(model.writes.find(item => item.path === `/api/v1/roles/${R2}/slots/resize`)?.body).toMatchObject({ retire_slot_ids: [S4] });
  await expect(thumb(page, /Copy 1/)).toHaveCount(0); await expect(thumb(page, /Kid 1/)).toBeVisible();
  void S3; expect(model.errors).toEqual([]);
});

test('viewers never see Delete', async ({ page }) => {
  await studio(page, { slides: true, readOnly: true }); await page.goto(url);
  await thumb(page, /Kid 2/).click({ button: 'right' });
  await expect(page.locator('.se-actionbar').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Delete/ })).toHaveCount(0);
});

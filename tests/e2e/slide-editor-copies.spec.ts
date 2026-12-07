import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { P, R1, R2, R3, S2, S3, S4, studio, W } from './slide-editor-model';

// Cycle 11 (2026-12-04): choosing slides, the slide action bars and copies (grouped slides with a title slide), in the
// strip and in All pages. Synthetic data only.
test.use({ actionTimeout: 10000 });
const url = `/projects/${P}/casting/${W}/shortlist`;
const rail = (page: Page) => page.getByRole('navigation', { name: 'Slides' });
const thumb = (page: Page, name: RegExp) => rail(page).getByRole('button', { name }).first();
const ctrl = process.platform === 'darwin' ? 'Meta' : 'Control';
const serious = async (page: Page) => (await new AxeBuilder({ page }).include('.slide-editor').analyze()).violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''));
const keysInRail = (page: Page) => rail(page).locator('.se-thumb').evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.key));

test('Ctrl click chooses slides, the docked bar groups them into Copy 1 before the first one, and the copy can be renamed', async ({ page }) => {
  const model = await studio(page, { slides: true }); await page.goto(url);
  await thumb(page, /Kid 1/).click();
  await thumb(page, /Mother/).click({ modifiers: [ctrl] });
  const bar = page.getByRole('toolbar', { name: '2 slides' });
  await expect(bar).toBeVisible();
  await expect(rail(page).locator('.se-thumb[data-selected]')).toHaveCount(2);
  expect(await serious(page)).toEqual([]);
  await bar.getByRole('button', { name: 'Group 2 slides into a copy' }).click();
  await expect(thumb(page, /Copy 1/)).toBeVisible();
  const create = model.writes.find(item => item.method === 'POST' && item.path === `/api/v1/workspaces/${W}/copies`);
  expect(create?.body.slot_ids).toEqual([S2, S3]); expect(create?.key).toBeTruthy();
  // The copy title slide comes first and pulls Mother up beside Kid 1; Kid 2 follows the copy.
  const keys = await keysInRail(page);
  const at = (prefix: string) => keys.findIndex(key => key?.startsWith(prefix));
  expect(at('c:')).toBeLessThan(keys.findIndex(key => key?.includes(S2)));
  expect(keys.findIndex(key => key?.includes(S3))).toBeLessThan(keys.findIndex(key => key?.includes(S4)));
  await expect(rail(page).locator('.se-copy .se-copy-members')).toContainText('Mother');

  // Rename on the copy title slide itself.
  await thumb(page, /Copy 1/).click();
  await page.getByRole('button', { name: /^Copy title: Copy 1\. Edit$/ }).click();
  const card = page.getByRole('dialog', { name: 'Name Copy 1' });
  await card.getByLabel('Title', { exact: true }).fill('Opening scene'); await card.getByLabel(/Subtitle/).fill('Day one');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(thumb(page, /Opening scene/)).toBeVisible();
  const rename = model.writes.find(item => item.method === 'PATCH' && item.path.startsWith('/api/v1/copies/'));
  expect(rename?.body).toMatchObject({ title: 'Opening scene', subtitle: 'Day one' });
  expect(await serious(page)).toEqual([]); expect(model.errors).toEqual([]);
});

test('right click opens the slide action bar: take a slide out, ungroup, and Undo brings the copy back', async ({ page }) => {
  const model = await studio(page, { slides: true }); await page.goto(url);
  await thumb(page, /Kid 1/).click(); await thumb(page, /Kid 2/).click({ modifiers: ['Shift'] });
  await thumb(page, /Mother/).click({ modifiers: [ctrl, 'Shift'] });
  await page.getByRole('toolbar', { name: '3 slides' }).getByRole('button', { name: 'Group 3 slides into a copy' }).click();
  await expect(thumb(page, /Copy 1/)).toBeVisible();
  expect(model.writes.find(item => item.method === 'POST' && item.path.endsWith('/copies'))?.body.slot_ids).toEqual([S2, S4, S3]);

  // Right click on a slide outside the choice acts on that slide alone (a plain click first makes it the only choice).
  await thumb(page, /Mother/).click(); await thumb(page, /Mother/).click({ button: 'right' });
  const context = page.locator('.se-actionbar:not([data-docked])');
  await expect(context).toBeVisible();
  await context.getByRole('button', { name: 'Take out of the copy' }).click();
  await expect.poll(() => model.writes.find(item => item.method === 'PUT' && item.path.endsWith('/slots'))?.body.slot_ids).toEqual([S2, S4]);
  await expect(rail(page).locator('.se-copy .se-copy-members')).not.toContainText('Mother');

  await thumb(page, /Copy 1/).click({ button: 'right' });
  await page.getByRole('button', { name: 'Ungroup' }).click();
  await expect(rail(page).locator('.se-copy')).toHaveCount(0);
  // Ctrl Z undoes the last change (the toast's Undo does the same).
  await page.keyboard.press(`${ctrl}+z`);
  await expect(thumb(page, /Copy 1/)).toBeVisible();
  expect(model.errors).toEqual([]);
});

test('a copy folds away and opens under the pointer; a click on it keeps it open', async ({ page }) => {
  const model = await studio(page, { slides: true }); await page.goto(url);
  await thumb(page, /Kid 1/).click(); await thumb(page, /Mother/).click({ modifiers: [ctrl] });
  await page.getByRole('toolbar', { name: '2 slides' }).getByRole('button', { name: 'Group 2 slides into a copy' }).click();
  const copy = rail(page).locator('li.se-copy');
  await expect(copy).toHaveAttribute('data-pinned');
  // Keep it closed and look elsewhere: it folds; hovering opens it; leaving folds it again.
  await thumb(page, /Copy 1/).click({ button: 'right' });
  await page.getByRole('button', { name: 'Keep closed in the strip' }).click();
  await thumb(page, /Father/).click(); await page.mouse.move(900, 500);
  await expect(copy).not.toHaveAttribute('data-open');
  await thumb(page, /Copy 1/).hover();
  await expect(copy).toHaveAttribute('data-open');
  await page.mouse.move(900, 500);
  await expect(copy).not.toHaveAttribute('data-open');
  await thumb(page, /Copy 1/).click(); await page.mouse.move(900, 500);
  await expect(copy).toHaveAttribute('data-open');
  expect(model.errors).toEqual([]);
});

test('All pages: copies are bands, Ctrl click chooses there too, and the same actions dock under the gallery', async ({ page }) => {
  const model = await studio(page, { slides: true }); await page.goto(url);
  await page.getByRole('button', { name: 'All pages' }).click();
  const gallery = page.getByRole('list', { name: 'All pages in print order' });
  await gallery.getByRole('button', { name: /Father/ }).click({ modifiers: [ctrl] });
  await gallery.getByRole('button', { name: /Kid 2/ }).click({ modifiers: [ctrl] });
  const dock = page.locator('.se-dock-pages').getByRole('toolbar', { name: '2 slides' });
  await expect(dock).toBeVisible();
  await dock.getByRole('button', { name: 'Group 2 slides into a copy' }).click();
  await expect(page.locator('.se-pages-copy')).toHaveCount(1);
  await expect(page.locator('.se-pages-copy-head')).toContainText('Copy 1');
  await page.locator('.se-pages-copy-head').click();
  await expect(page.locator('.se-pages-copy')).not.toHaveAttribute('data-open');
  expect(await serious(page)).toEqual([]); expect(model.errors).toEqual([]);
});

test('move and delete from the action bar reuse the order and slot retirement endpoints', async ({ page }) => {
  const model = await studio(page, { slides: true }); await page.goto(url);
  await thumb(page, /Father/).click({ button: 'right' });
  await page.getByRole('button', { name: 'Move down' }).click();
  await expect.poll(() => model.writes.find(item => item.method === 'PUT' && item.path === `/api/v1/workspaces/${W}/order`)?.body.role_ids).toEqual([R2, R1, R3]);

  await thumb(page, /Kid 2/).click({ button: 'right' });
  await page.getByRole('button', { name: 'Delete slide…' }).click();
  await page.getByRole('alertdialog', { name: 'Delete this slide?' }).getByRole('button', { name: 'Delete slide' }).click();
  await expect.poll(() => model.writes.find(item => item.path === `/api/v1/roles/${R2}/slots/resize`)?.body).toMatchObject({ desired_count: 1, retire_slot_ids: [S4] });
  await expect(thumb(page, /Kid 2/)).toHaveCount(0);
  // Keyboard: Shift+F10 on the strip opens the bar for the focused slide.
  await thumb(page, /Mother/).focus(); await page.keyboard.press('Shift+F10');
  await expect(page.locator('.se-actionbar:not([data-docked])').getByRole('button', { name: 'Group into a copy' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(model.errors).toEqual([]);
});

import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { P, S2, S3, studio, W } from './slide-editor-model';

// Cycle 11 (2026-12-06): Hide / Show slides. The eye button in the slide action bars hides a slide (open eye) or shows
// it again (closed eye). A hidden slide stays in the strip, All pages and on the canvas, greyed and marked "Hidden";
// the generated PDF leaves it out (central snapshot, proven in tests/db/cycle11/m49-hidden-slides.sql). Synthetic data.
test.use({ actionTimeout: 10000 });
const url = `/projects/${P}/casting/${W}/shortlist`;
const rail = (page: Page) => page.getByRole('navigation', { name: 'Slides' });
const thumb = (page: Page, name: RegExp) => rail(page).getByRole('button', { name }).first();
const ctrl = process.platform === 'darwin' ? 'Meta' : 'Control';
const serious = async (page: Page) => (await new AxeBuilder({ page }).include('.slide-editor').analyze()).violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''));
const hiddenWrites = (model: Awaited<ReturnType<typeof studio>>) => model.writes.filter(item => item.method === 'POST' && item.path === `/api/v1/workspaces/${W}/slides/hidden`);

test('right click → Hide greys the slide and marks it Hidden; the closed eye shows it again; Undo works', async ({ page }) => {
  const model = await studio(page, { slides: true }); await page.goto(url);
  await thumb(page, /Kid 1/).click(); await thumb(page, /Kid 1/).click({ button: 'right' });
  const context = page.locator('.se-actionbar:not([data-docked])');
  await expect(context).toBeVisible();
  // The eye is the first button; Open is gone.
  await expect(context.locator('.se-actionbar-btn').first()).toHaveAccessibleName('Hide slide');
  await expect(context.getByRole('button', { name: 'Open' })).toHaveCount(0);
  await context.getByRole('button', { name: 'Hide slide' }).click();

  await expect.poll(() => hiddenWrites(model).length).toBe(1);
  expect(hiddenWrites(model)[0].body).toMatchObject({ slot_ids: [S2], hidden: true }); expect(hiddenWrites(model)[0].key).toBeTruthy();
  const kid = rail(page).locator(`.se-thumb[data-key*="${S2}"]`);
  await expect(kid).toHaveAttribute('data-hidden', 'true');
  await expect(kid).toContainText('Hidden');
  // The canvas shows the hidden slide greyed with a Show button.
  const chip = page.locator('.se-hidden-chip');
  await expect(chip).toContainText('Hidden'); await expect(page.locator('.se-canvas')).toHaveAttribute('data-hidden', '');
  expect(await serious(page)).toEqual([]);

  // Right click again: the bar now offers Show with the closed eye.
  await kid.click({ button: 'right' });
  await expect(context.locator('.se-actionbar-btn').first()).toHaveAccessibleName('Show slide');
  await context.getByRole('button', { name: 'Show slide' }).click();
  await expect.poll(() => hiddenWrites(model).length).toBe(2);
  expect(hiddenWrites(model)[1].body).toMatchObject({ slot_ids: [S2], hidden: false });
  await expect(kid).not.toHaveAttribute('data-hidden', /.*/);
  await expect(chip).toHaveCount(0);

  // Undo (Ctrl Z) hides it again: it flips back exactly the slot the last change flipped.
  await page.locator('.se-canvas').focus(); await page.keyboard.press(`${ctrl}+z`);
  await expect.poll(() => hiddenWrites(model).length).toBe(3);
  expect(hiddenWrites(model)[2].body).toMatchObject({ slot_ids: [S2], hidden: true });
  await expect(kid).toHaveAttribute('data-hidden', 'true');
  expect(model.errors).toEqual([]);
});

test('several chosen slides: the docked bar hides them together; a mixed choice offers Hide; All pages and the canvas chip show it', async ({ page }) => {
  const model = await studio(page, { slides: true }); await page.goto(url);
  await thumb(page, /Kid 1/).click(); await thumb(page, /Mother/).click({ modifiers: [ctrl] });
  const bar = page.getByRole('toolbar', { name: '2 slides' });
  await expect(bar.locator('.se-actionbar-btn').first()).toHaveAccessibleName('Hide 2 slides');
  await bar.getByRole('button', { name: 'Hide 2 slides' }).click();
  await expect.poll(() => hiddenWrites(model).length).toBe(1);
  expect(hiddenWrites(model)[0].body).toMatchObject({ slot_ids: [S2, S3], hidden: true });
  await expect(rail(page).locator('.se-thumb[data-hidden]')).toHaveCount(2);
  // Both hidden: the same bar now shows them again.
  await expect(bar.locator('.se-actionbar-btn').first()).toHaveAccessibleName('Show 2 slides');

  // A mixed choice (one hidden, one shown) offers Hide.
  await thumb(page, /Kid 2/).click({ modifiers: [ctrl] });
  const three = page.getByRole('toolbar', { name: '3 slides' });
  await expect(three.locator('.se-actionbar-btn').first()).toHaveAccessibleName('Hide 3 slides');

  // All pages: the hidden cards are greyed and marked.
  await page.getByRole('button', { name: 'All pages' }).click();
  await expect(page.locator('.se-page[data-hidden]')).toHaveCount(2);
  await expect(page.locator(`.se-page[data-key*="${S3}"]`)).toContainText('Hidden');
  expect(await serious(page)).toEqual([]);

  // The canvas chip's Show button brings a slide back.
  await page.locator(`.se-page[data-key*="${S3}"]`).click();
  await page.getByRole('button', { name: 'Slide', exact: true }).click();
  await page.locator('.se-hidden-chip').getByRole('button', { name: 'Show slide' }).click();
  await expect.poll(() => hiddenWrites(model).at(-1)?.body).toMatchObject({ slot_ids: [S3], hidden: false });
  await expect(rail(page).locator('.se-thumb[data-hidden]')).toHaveCount(1);
  expect(model.errors).toEqual([]);
});

test('Ctrl Shift H hides the chosen slide; the cover cannot be hidden; a viewer cannot hide', async ({ page }) => {
  const model = await studio(page, { slides: true }); await page.goto(url);
  await thumb(page, /Mother/).click(); await thumb(page, /Mother/).focus();
  await page.keyboard.press(`${ctrl}+Shift+H`);
  await expect.poll(() => hiddenWrites(model).at(-1)?.body).toMatchObject({ slot_ids: [S3], hidden: true });
  await expect(rail(page).locator(`.se-thumb[data-key*="${S3}"]`)).toHaveAttribute('data-hidden', 'true');

  // The cover keeps the eye in the same place, disabled with its reason.
  await thumb(page, /Cover/).click({ button: 'right' });
  const context = page.locator('.se-actionbar:not([data-docked])');
  const eye = context.locator('.se-actionbar-btn').first();
  await expect(eye).toHaveAttribute('aria-disabled', 'true');
  await expect(eye).toHaveAccessibleName(/Hide slide \(The cover always prints first\)/);
  await page.keyboard.press('Escape');
});

test('read only: the eye is disabled with the reason', async ({ page }) => {
  const model = await studio(page, { slides: true, readOnly: true }); await page.goto(url);
  await thumb(page, /Kid 1/).click(); await thumb(page, /Kid 1/).click({ button: 'right' });
  const eye = page.locator('.se-actionbar:not([data-docked]) .se-actionbar-btn').first();
  await expect(eye).toHaveAttribute('aria-disabled', 'true');
  await expect(eye).toHaveAccessibleName(/Hide slide \(You can view this workspace, but not change it\)/);
  await eye.dispatchEvent('click');
  expect(hiddenWrites(model)).toEqual([]);
});

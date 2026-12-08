import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { NAMES, P, POOL, studio, W } from './slide-editor-model';

// Package N (item 21): the project cast panel in the slide editor's right-hand panel. Synthetic model, invented people.
test.use({ actionTimeout: 10000 });
const selection = `/projects/${P}/casting/${W}/shortlist`;

async function openCast(page: Page) {
  await page.getByRole('group', { name: 'Right panel' }).getByRole('button', { name: 'Cast' }).click();
  const panel = page.getByRole('region', { name: 'Cast in this project' });
  await expect(panel).toBeVisible(); return panel;
}
const row = (panel: ReturnType<Page['getByRole']>, name: string) => panel.locator('.pc-row').filter({ has: panel.page().getByRole('button', { name, exact: true }) });
/** The strip number of the slide whose label starts with `label`. */
async function stripNumber(page: Page, label: RegExp) {
  // The strip button's name is its text ("Slide 2 of 6: Father").
  const text = await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: label }).first().textContent();
  return Number(/Slide\s*(\d+)\s*of/u.exec(text ?? '')?.[1]);
}

test('lists only the project people, with lanes, counts and slide numbers that match the strip', async ({ page }) => {
  const model = await studio(page, { slides: true }); await page.goto(selection);
  const panel = await openCast(page);
  await expect(panel.locator('.pc-row')).toHaveCount(3);
  // People on no slide come last.
  await expect(panel.locator('.pc-row').last()).toContainText(NAMES[2]);
  await expect(row(panel, NAMES[2])).toContainText('No slides');
  await expect(row(panel, NAMES[0])).toContainText('1 slide');
  await expect(row(panel, NAMES[0]).locator('.pc-lane')).toHaveText(['Selection', 'Shortlist', 'Final']);
  await expect(row(panel, NAMES[1]).locator('.pc-lane')).toHaveText(['Selection']);
  const father = await stripNumber(page, /: Father/);
  await expect(row(panel, NAMES[0]).getByRole('button', { name: /^Go to slide/ })).toHaveText([String(father)]);
  await expect(row(panel, NAMES[1]).getByRole('button', { name: /^Go to slide/ })).toHaveText([String(father)]);
  const axe = await new AxeBuilder({ page }).include('.pc-panel').analyze();
  expect(axe.violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
  expect(model.errors).toEqual([]);
});

test('a slide number jumps to that slide and briefly rings the person on it', async ({ page }) => {
  const model = await studio(page, { slides: true }); await page.goto(selection);
  const panel = await openCast(page);
  // Start somewhere else: the last slide of the strip.
  await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: /^Slide \d+ of/ }).last().click();
  await expect(page.locator('.se-title b')).not.toHaveText('Father');
  await row(panel, NAMES[1]).getByRole('button', { name: /^Go to slide \d+: Father/ }).click();
  await expect(page.locator('.se-title b')).toHaveText('Father');
  const ring = page.locator('.se-layer > .pc-flash');
  await expect(ring).toHaveCount(1);
  // The ring sits over the person's card on the slide.
  const card = await page.getByRole('button', { name: new RegExp(`^${NAMES[1]}(, (Main|Option|Backup))?\\. Open actions$`) }).boundingBox();
  const box = await ring.boundingBox();
  expect(card && box && Math.abs(card.x + card.width / 2 - (box.x + box.width / 2)) < 30).toBe(true);
  await expect(ring).toHaveCount(0, { timeout: 4000 });
  await expect(row(panel, NAMES[1]).getByRole('button', { name: /^Go to slide/ })).toHaveAttribute('aria-current', 'true');
  // From All pages, a number opens that slide too.
  await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: /^Slide 1 of/ }).click();
  await page.getByRole('button', { name: 'All pages' }).click();
  await row(panel, NAMES[0]).getByRole('button', { name: /^Go to slide \d+: Father/ }).click();
  await expect(page.locator('.se-title b')).toHaveText('Father');
  await expect(page.locator('.se-layer > .pc-flash')).toHaveCount(1);
  expect(model.errors).toEqual([]);
});

test('search, lane and role filters, and sort by count', async ({ page }) => {
  await studio(page, { slides: true }); await page.goto(selection);
  const panel = await openCast(page);
  await panel.getByRole('searchbox', { name: 'Search the cast of this project' }).fill('Two');
  await expect(panel.locator('.pc-row')).toHaveCount(1); await expect(panel.locator('.pc-row')).toContainText(NAMES[1]);
  await expect(panel.locator('.pc-row mark.cast-search-hit')).toHaveText('Two');
  // Casting ID matches too (package F's rules).
  await panel.getByRole('searchbox', { name: 'Search the cast of this project' }).fill('EPS-3');
  await expect(panel.locator('.pc-row')).toHaveCount(1); await expect(panel.locator('.pc-row')).toContainText(NAMES[2]);
  await panel.getByRole('searchbox', { name: 'Search the cast of this project' }).fill('');
  await panel.getByRole('combobox', { name: 'Show people in' }).selectOption({ label: 'Final' });
  await expect(panel.locator('.pc-row')).toHaveCount(1); await expect(panel.locator('.pc-row')).toContainText(NAMES[0]);
  await panel.getByRole('combobox', { name: 'Show people in' }).selectOption({ label: 'Every presentation' });
  await panel.getByRole('combobox', { name: 'Role' }).selectOption({ label: 'Father' });
  await expect(panel.locator('.pc-row')).toHaveCount(2);
  await panel.getByRole('combobox', { name: 'Role' }).selectOption({ label: 'Every role' });
  await panel.getByRole('group', { name: 'Sort by' }).getByRole('button', { name: 'Slides' }).click();
  await expect(panel.locator('.pc-row').last()).toContainText(NAMES[2]);
  await panel.getByRole('searchbox', { name: 'Search the cast of this project' }).fill('nobody like this');
  await panel.getByRole('button', { name: 'Clear search and filters' }).click();
  await expect(panel.locator('.pc-row')).toHaveCount(3);
});

test('row actions: availability (package K) and Add to role (package I); the view choice is kept', async ({ page }) => {
  await studio(page, { slides: true, availability: { [POOL[2]]: 'checking' } }); await page.goto(selection);
  const panel = await openCast(page);
  await expect(row(panel, NAMES[2]).locator('.avail-dot[data-status="checking"]')).toHaveCount(1);
  await row(panel, NAMES[0]).getByRole('button', { name: `Set availability · ${NAMES[0]}` }).click();
  const avail = page.getByRole('dialog', { name: `Availability · ${NAMES[0]}` });
  await avail.getByRole('radio', { name: 'Available', exact: true }).click(); await avail.getByRole('button', { name: 'Save' }).click();
  await expect(avail).toHaveCount(0);
  await expect(row(panel, NAMES[0]).locator('.avail-dot[data-status="available"]')).toHaveCount(1);
  await row(panel, NAMES[2]).getByRole('button', { name: `Add ${NAMES[2]} to a role` }).click();
  await expect(page.getByRole('dialog').filter({ hasText: NAMES[2] })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Cast in this project' })).toBeVisible();
});

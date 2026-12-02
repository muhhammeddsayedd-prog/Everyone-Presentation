import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { P, R1, R2, studio, W } from './slide-editor-model';

// Cycle 11 (C11-001): role names and requirements are edited where the role prints. Synthetic data only.
test.use({ actionTimeout: 10000 });
const specs = `/projects/${P}/casting/${W}/shortlist`;
async function openSlot(page: Page, slot: RegExp) { await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: slot }).first().click(); }

test('the role name is editable on its slide and its requirements show where people are added', async ({ page }) => {
  const model = await studio(page); await page.goto(specs);
  await expect(page.locator('.config-panel')).toHaveCount(0);
  await openSlot(page, /Father/);
  await expect(page.getByRole('button', { name: 'Role: Father. Edit' })).toBeVisible();
  // One workspace: no band over the cards; the requirements show in the people picker (and the role sheet).
  await expect(page.locator('.se-band')).toHaveCount(0);
  await page.getByRole('button', { name: 'Add person to Father' }).click();
  const line = page.getByRole('dialog', { name: 'Add person to Father' }).locator('.se-req-line');
  await expect(line).toContainText('Who fits'); await page.keyboard.press('Escape');
  const axe = await new AxeBuilder({ page }).include('.slide-editor').analyze();
  expect(axe.violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
  expect(model.errors).toEqual([]);
});

test('rename a role on its slide, then undo', async ({ page }) => {
  const model = await studio(page); await page.goto(specs); await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Role: Father. Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Role Father' });
  await dialog.getByLabel('Name on every slide of this role').fill('Young father');
  await dialog.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByRole('button', { name: 'Role: Young father. Edit' })).toBeVisible();
  expect(model.roles.find(role => role.id === R1)?.name).toBe('Young father');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: 'Role: Father. Edit' })).toBeVisible();
});

test('move a role later in the deck from its slide', async ({ page }) => {
  const model = await studio(page); await page.goto(specs); await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Role: Father. Edit' }).click();
  await page.getByRole('dialog', { name: 'Role Father' }).getByRole('button', { name: 'Later' }).click();
  await expect.poll(() => model.writes.find(write => write.method === 'PUT' && write.path.endsWith('/order'))?.body.role_ids).toEqual([R2, R1]);
});

test('+ Role adds a role with its slides at the end', async ({ page }) => {
  const model = await studio(page); await page.goto(specs);
  await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: 'Role', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a role' });
  await dialog.getByLabel('Role name').fill('Neighbour'); await dialog.getByRole('button', { name: 'Add role' }).click();
  await expect(page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: /Neighbour/ })).toBeVisible();
  expect(model.roles.some(role => role.name === 'Neighbour')).toBe(true);
});

test('Brief & sources opens the brief beside the deck', async ({ page }) => {
  await studio(page); await page.goto(specs);
  await page.getByRole('button', { name: 'Brief & sources' }).click();
  await expect(page.getByRole('dialog', { name: 'Brief & sources' })).toBeVisible();
});
